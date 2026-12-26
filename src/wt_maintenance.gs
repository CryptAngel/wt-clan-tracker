// Хранение и чистка: сжатие Snapshots, ушедшие, карантин, граница цикла.
// Правила и их причины — docs/retention.md.

const MAINT = {
  // Задержка обновления страницы Gaijin после границы цикла, как её видели до
  // декабря 2026: 2–20 мин. Более поздние устаревшие снимки не записываются
  // (snapshotStaleGate_), порог нужен старым циклам.
  // 30 = 20 наблюдаемых + запас на джиттер триггера.
  BOUNDARY_DELAY_MIN: 30,

  // Окно вокруг границы, которое сохраняется целиком для свежих циклов.
  // −30 мин до конца цикла, +150 мин после начала. Покрывает 23:30–02:30
  // и обе возможные границы на случай перевода часов (00:00 и 01:00).
  BOUNDARY_KEEP_BEFORE_MIN: 30,
  BOUNDARY_KEEP_AFTER_MIN: 150,

  // Пограничные строки сохраняются до передачи цикла в архив.
  get RECENT_AGE() { return CONFIG.SNAPSHOT_ARCHIVE_HOT_AGE; },

  // Purge ушедших: ушёл столько циклов назад и более. Уход обнуляет total
  // сразу (проверено 25.09), так что ждать выгорания нечего; 3 — решение
  // офицера, с запасом на быстрый возврат.
  DEPART_AGE: 3,
  // Пришёл, ничего не набрал, ушёл: total на выходе 0 и в полку меньше
  // QUICK_CYCLES циклов — удаляется уже через QUICK_AGE (решение 25.09).
  QUICK_CYCLES: 4,
  QUICK_AGE:    1,

  // Лимит Apps Script 6 мин. 4.5 — с запасом на финальный setValues,
  // который на десятках тысяч строк сам идёт секунды.
  TIME_BUDGET_MS: 4.5 * 60 * 1000,

  CHECKPOINT_KEY: 'MAINT_V5_CHECKPOINT',
  DONE_KEY:       'MAINT_V5_DONE_CYCLE',   // последний цикл, в котором чистка прошла
  AUTO_KEY:       'MAINT_V5_AUTO',
  QUARANTINE_SHEET: '🗄 Snapshot Quarantine',
  REPORT_SHEET: '🧹 Maintenance Report',
};


// ───────────────────────────────────────────────────────────────
//  1. ВРЕМЯ И ГРАНИЦЫ
// ───────────────────────────────────────────────────────────────

//  Начало цикла n в мс UTC.
function cycleStartMs_(n) {
  const anchor = (typeof cycleAnchorMs_ === 'function') ? cycleAnchorMs_() : CONFIG.CYCLE_ANCHOR.getTime();
  return anchor + (n - 1) * CONFIG.CYCLE_DAYS * 86400000;
}

// Разбор метки времени из Snapshots.
// НЕ использовать parseTs_ — у неё свой контракт: она читает формат
// fmtTs_ ("2026-09-12 00:42 UTC", через ПРОБЕЛ) и на ISO-строке
// "2026-06-19T00:06:35.325Z" возвращает null молча. В Snapshots лежит
// именно ISO, а колонка может отдавать как строку, так и Date.
// Тихий null здесь особенно опасен: он не роняет расчёт, а бесшумно
// отключает проверки границы цикла.
function parseSnapTs_(val) {
  if (!val) return null;
  if (val instanceof Date) return isNaN(val.getTime()) ? null : val;
  const s = String(val).trim();
  // ISO: 2026-06-19T00:06:35.325Z
  let m = s.match(/^(\d{4})-(\d{2})-(\d{2})[T ](\d{2}):(\d{2})(?::(\d{2}))?/);
  if (m) {
    return new Date(Date.UTC(+m[1], +m[2] - 1, +m[3], +m[4], +m[5], +(m[6] || 0)));
  }
  const d = new Date(s);
  return isNaN(d.getTime()) ? null : d;
}

// Минут от начала цикла до момента снимка.
// Отрицательное значение = снимок помечен циклом, которому не принадлежит
// по часам (признак того, что триггер конца цикла уехал за полночь).
function minutesIntoCycle_(tsStr, cycle) {
  const t = parseSnapTs_(tsStr);
  if (!t) return null;
  return (t.getTime() - cycleStartMs_(cycle)) / 60000;
}

//  Снимок попал в окно задержки обновления страницы — floor недостоверен.
function isInDelayWindow_(tsStr, cycle) {
  const m = minutesIntoCycle_(tsStr, cycle);
  return m !== null && m >= 0 && m < MAINT.BOUNDARY_DELAY_MIN;
}

//  Снимок в окне вокруг границы — хранится целиком для свежих циклов.
function isInBoundaryKeepWindow_(tsStr, cycle) {
  const m = minutesIntoCycle_(tsStr, cycle);
  if (m === null) return false;
  const cycleLenMin = CONFIG.CYCLE_DAYS * 24 * 60;
  return (m < MAINT.BOUNDARY_KEEP_AFTER_MIN) ||
         (m > cycleLenMin - MAINT.BOUNDARY_KEEP_BEFORE_MIN);
}


// ───────────────────────────────────────────────────────────────
//  2. ОТБОР СТРОК ВНУТРИ ЦИКЛА
// ───────────────────────────────────────────────────────────────

// Классифицирует один player-cycle.
//   keep:       Array<row>  — строки к сохранению
//   quarantine: boolean     — цикл не трогать вообще
//   flags:      Array<string>
// }
// ratingFromMs — с какого момента хранятся смены рейтинга (maintRecentFromMs_).
function classifyPlayerCycle_(rows, cycle, currentCycle, anchors, ratingFromMs) {
  if (cycle === 0) return { keep: rows, quarantine: false, flags: [] };
  const sorted = rows.slice().sort(function (a, b) {
    const ta = tsToStr_(a[SC.TS]), tb = tsToStr_(b[SC.TS]);
    return ta < tb ? -1 : (ta > tb ? 1 : 0);
  });

  const vals = sorted.map(function (r) { return parseInt(r[SC.TOTAL]) || 0; });
  const flags = [];

  // ── Карантин 1: нарушение монотонности ──
  // Ряд внутри цикла обязан быть неубывающим: вычитание проходит ДО первого
  // снимка, вливание только растит. Падение = снимок несёт значение,
  // которому в этом цикле не место (чаще всего до-вычитательное).
  // Это тот же сигнал, что и «ранний снимок», увиденный с другой стороны.
  // Исключение — возврат в полк: уход обнуляет total, и падение вместе со
  // сменой даты вступления законно (эксперимент 25.09: 48 → кик → возврат → 0).
  for (let i = 1; i < vals.length; i++) {
    if (vals[i] < vals[i - 1]) {
      if (typeof joinDateMs_ === 'function') {
        const ja = joinDateMs_(sorted[i - 1][SC.JOIN]), jb = joinDateMs_(sorted[i][SC.JOIN]);
        if (ja !== null && jb !== null && jb > ja) continue;
      }
      flags.push('падение total внутри цикла: ' + vals[i - 1] + '→' + vals[i] +
                 ' в ' + tsToStr_(sorted[i][SC.TS]));
      return { keep: sorted, quarantine: true, flags: flags };
    }
  }

  // ── Карантин 2: span > MAX_PER_CYCLE ──
  // Вливание всегда за один цикл и не может превышать максимум. Превышение =
  // два вливания, между которыми не было верного снимка; разбивка суммы по
  // циклам — догадка. Такой цикл должен увидеть офицер.
  const span = vals[vals.length - 1] - vals[0];
  if (span > CONFIG.MAX_PER_CYCLE) {
    flags.push('span=' + span + ' > ' + CONFIG.MAX_PER_CYCLE +
               ' (floor=' + vals[0] + ', ceil=' + vals[vals.length - 1] + ')');
    return { keep: sorted, quarantine: true, flags: flags };
  }

  // ── Карантин 3: единственный снимок в окне задержки ──
  // Нечем проверить, прошло ли вычитание: сравнить не с чем.
  const firstInDelay = isInDelayWindow_(tsToStr_(sorted[0][SC.TS]), cycle);
  if (firstInDelay && sorted.length === 1) {
    flags.push('единственный снимок в окне задержки (' +
               Math.round(minutesIntoCycle_(tsToStr_(sorted[0][SC.TS]), cycle)) +
               ' мин после границы) — floor недостоверен');
    return { keep: sorted, quarantine: true, flags: flags };
  }
  if (firstInDelay) {
    // Есть более поздние снимки и падения среди них нет, значит либо
    // вычитание уже прошло, либо выпадать было нечему. Вреда не доказано —
    // помечаем, но не изолируем.
    flags.push('первый снимок в окне задержки, падения дальше нет — ок, но под наблюдением');
  }

  // ── Текущий цикл: не трогаем, он ещё собирается ──
  if (cycle >= currentCycle) {
    return { keep: sorted, quarantine: false, flags: flags };
  }

  const age = currentCycle - cycle;
  const keepIdx = {};

  // ── Все переходы значения (RLE) ──
  // Строка несёт информацию, если она на краю «плато»: первая, последняя,
  // либо соседнее значение отличается. Середина плато — чистый повтор.
  for (let i = 0; i < sorted.length; i++) {
    const isFirst = (i === 0);
    const isLast  = (i === sorted.length - 1);
    const diffPrev = !isFirst && vals[i] !== vals[i - 1];
    const diffNext = !isLast  && vals[i] !== vals[i + 1];
    if (isFirst || isLast || diffPrev || diffNext) keepIdx[i] = true;
    if (!isFirst && (String(sorted[i][SC.ROLE]) !== String(sorted[i - 1][SC.ROLE]) ||
        String(sorted[i][SC.JOIN]) !== String(sorted[i - 1][SC.JOIN]))) keepIdx[i] = true;
  }

  // ── Свежие циклы: плюс всё окно границы ──
  // Нужно, чтобы отследить смещение границы (перевод часов 25.10.2026).
  // Без этих строк сдвиг границы на час просто не будет виден: между
  // 00:00 и 01:32 в текущем расписании нет ни одного снимка.
  if (age <= MAINT.RECENT_AGE) {
    for (let i = 0; i < sorted.length; i++) {
      if (isInBoundaryKeepWindow_(tsToStr_(sorted[i][SC.TS]), cycle)) keepIdx[i] = true;
    }
  }

  // ── Смена рейтинга полковых: первая строка с новым значением ──
  // Рейтинг на любой момент — последняя оставшаяся строка игрока не позже
  // него, поэтому строка до смены, как у total, не нужна. Только за два
  // сезона: дальше хватает опорных снимков.
  let rated = 0;
  if (ratingFromMs) {
    const rating = function (i) { return parseInt(sorted[i][SC.RATING]) || 0; };
    for (let i = 1; i < sorted.length; i++) {
      if (keepIdx[i] || rating(i) === rating(i - 1)) continue;
      const t = parseSnapTs_(sorted[i][SC.TS]);
      if (t && t.getTime() >= ratingFromMs) { keepIdx[i] = true; rated++; }
    }
  }

  // ── Опорные снимки: целиком, по всем игрокам (см. snapshotAnchors_) ──
  let anchored = 0;
  if (anchors) {
    for (let i = 0; i < sorted.length; i++) {
      if (!keepIdx[i] && anchors[tsToStr_(sorted[i][SC.TS])]) { keepIdx[i] = true; anchored++; }
    }
  }

  const keep = [];
  for (let i = 0; i < sorted.length; i++) if (keepIdx[i]) keep.push(sorted[i]);

  return { keep: keep, quarantine: false, flags: flags, anchored: anchored, rated: rated };
}


// ───────────────────────────────────────────────────────────────
//  2а. ОПОРНЫЕ СНИМКИ — полные срезы, которые сжатие не трогает
// ───────────────────────────────────────────────────────────────
// Сжатие хранит строки игрока, где сменился total, а за два сезона — и где
// сменился личный рейтинг полковых. Но это строки отдельных игроков, а не
// срез полка. А после свёртки сезона полковых (строки ⚔️SqB Ratings
// удаляются) Snapshots — единственная история рейтингов.
//
// Поэтому часть снимков сохраняется ЦЕЛИКОМ, по всем игрокам:
//   • дневной срез — последний полный снимок перед вечерним окном. Он же
//     «рейтинг до вечера». Заодно снимок снова отвечает на вопрос «кто
//     был в полку в этот день» — по сжатому этого не понять;
//   • итог окна — первый снимок после конца окна с хвостом, если за окно
//     у кого-то изменился рейтинг, то есть были бои. И для вечера, и для
//     утра — по постоянным определениям окон, независимо от sqb_windows;
//   • смена сезона — последний снимок до неё и первый после: сброс
//     рейтингов виден всегда.
// Дневные срезы и итоги — только за текущий и прошлый сезон полковых:
// дальше хватает начала и конца цикла, иначе лист растёт без конца, а
// движок очков читает его целиком при каждом снимке.

const MAINT_WINDOWS_DEFAULT = {
  evening: { startMin: 14 * 60, endMin: 22 * 60 },
  morning: { startMin: 1 * 60,  endMin: 7 * 60 },
};
const MAINT_WINDOW_TAIL_MIN = 30;
const MAINT_SLICE_FULL_SHARE = 0.8;   // полный — не меньше 80% строк самого полного снимка дня

function maintSeasonStartMs_(ms) {
  return wtSqbSeasonRange_(wtSqbSeasonId_(new Date(ms))).from;
}

// Начало прошлого сезона полковых: с него хранятся дневные срезы, итоги
// окон и смены рейтинга.
function maintRecentFromMs_(nowMs) {
  return maintSeasonStartMs_(maintSeasonStartMs_(nowMs) - 86400000);
}

// Возвращает { tsKey: причина } для снимков, которые сохраняются целиком.
function snapshotAnchors_(data, nowMs) {
  const windows = (typeof SQB_WINDOWS !== 'undefined') ? SQB_WINDOWS : MAINT_WINDOWS_DEFAULT;
  const tail = (typeof SQB_TAIL_MIN !== 'undefined') ? SQB_TAIL_MIN : MAINT_WINDOW_TAIL_MIN;

  // Снимки по времени: сколько строк и рейтинги.
  const byTs = {};
  data.forEach(function (r) {
    const d = parseSnapTs_(r[SC.TS]);
    if (!d) return;
    const key = tsToStr_(r[SC.TS]);
    const s = byTs[key] || (byTs[key] = { ms: d.getTime(), n: 0, rating: {} });
    s.n++;
    s.rating[r[SC.NICK]] = parseInt(r[SC.RATING]) || 0;
  });
  const list = Object.keys(byTs).map(function (k) { return { key: k, s: byTs[k] }; })
    .sort(function (a, b) { return a.s.ms - b.s.ms; });
  if (!list.length) return {};

  const anchors = {};
  const mark = function (item, why) { if (item) anchors[item.key] = anchors[item.key] || why; };
  // diffRoster_ читает предпоследний ростер как полный снимок.
  list.slice(-2).forEach(function (item) { mark(item, 'свежий ростер'); });
  const maxRoster = list.reduce(function (max, item) { return Math.max(max, Object.keys(item.s.rating).length); }, 0);
  list.filter(function (item) { return Object.keys(item.s.rating).length >= maxRoster * MAINT_SLICE_FULL_SHARE; })
    .slice(-2).forEach(function (item) { mark(item, 'полный ростер'); });
  const lastBefore = function (ms, fromMs) {
    let best = null;
    list.forEach(function (x) { if (x.s.ms < ms && x.s.ms >= fromMs) best = x; });
    return best;
  };
  const firstAfter = function (ms, toMs) {
    for (let i = 0; i < list.length; i++) if (list[i].s.ms >= ms && list[i].s.ms < toMs) return list[i];
    return null;
  };
  const ratingChanged = function (a, b) {
    if (!a || !b) return false;
    return Object.keys(b.s.rating).some(function (n) {
      return a.s.rating[n] !== undefined && a.s.rating[n] !== b.s.rating[n];
    });
  };

  // Смена сезона — на всю историю.
  const firstMs = list[0].s.ms, lastMs = list[list.length - 1].s.ms;
  for (let b = maintSeasonStartMs_(firstMs); b <= lastMs; ) {
    if (b > firstMs) {
      mark(lastBefore(b, b - 7 * 86400000), 'сезон: до сброса');
      mark(firstAfter(b, b + 7 * 86400000), 'сезон: после сброса');
    }
    const d = new Date(b);
    b = Date.UTC(d.getUTCFullYear(), d.getUTCMonth() + 2, 1, CONFIG.SQB_SEASON_START_HOUR_UTC);
  }

  // Дневные срезы и итоги окон — за текущий и прошлый сезон.
  const recentFrom = maintRecentFromMs_(nowMs);
  const DAY = 86400000;
  for (let day = Math.floor(Math.max(firstMs, recentFrom) / DAY) * DAY; day <= lastMs; day += DAY) {
    const eveStart = day + windows.evening.startMin * 60000;
    const sameDay = list.filter(function (x) { return x.s.ms >= day && x.s.ms < eveStart; });
    if (sameDay.length) {
      const maxN = Math.max.apply(null, sameDay.map(function (x) { return x.s.n; }));
      const full = sameDay.filter(function (x) { return x.s.n >= maxN * MAINT_SLICE_FULL_SHARE; });
      mark(full[full.length - 1], 'дневной срез');
    }
    Object.keys(windows).forEach(function (w) {
      const start = day + windows[w].startMin * 60000;
      const end   = day + windows[w].endMin * 60000 + tail * 60000;
      const pre  = lastBefore(start, start - DAY);
      const post = firstAfter(end, end + DAY);
      if (ratingChanged(pre, post)) {
        mark(pre, 'до окна: ' + w);
        mark(post, 'итог окна: ' + w);
      }
    });
  }
  return anchors;
}


// ───────────────────────────────────────────────────────────────
//  3. PURGE: КОГО УДАЛЯТЬ ЦЕЛИКОМ
// ───────────────────────────────────────────────────────────────

//  Кто играл полковые в текущем сезоне: их снимки нужны витрине до свёртки.
function maintSeasonSqbNicks_(ss) {
  const out = {};
  if (typeof SQB === 'undefined' || typeof seasonId_ !== 'function') return out;
  const sh = ss.getSheetByName(SQB.SHEET);
  if (!sh || sh.getLastRow() < 2) return out;
  const H = SQB.HDR, iS = H.indexOf('season'), iO = H.indexOf('our_players');
  const season = seasonId_(new Date());
  sh.getRange(2, 1, sh.getLastRow() - 1, H.length).getValues().forEach(function (r) {
    if (String(r[iS]) !== season) return;
    String(r[iO] || '').split(',').forEach(function (n) { n = n.trim(); if (n) out[n] = true; });
  });
  return out;
}

//  Ники, участвующие в незакрытых кандидатах на переименование.
function pendingRenameNicks_(ss) {
  const set = {};
  const sh = ss.getSheetByName('🔀 Rename Candidates');
  if (!sh) return set;
  const lr = sh.getLastRow();
  if (lr <= 1) return set;
  const data = sh.getRange(2, 1, lr - 1, Math.max(4, sh.getLastColumn())).getValues();
  data.forEach(function (r) {
    const status = String(r[3] || '').toLowerCase();
    if (status && status !== 'pending') return;
    if (r[1]) set[String(r[1])] = true;  // old nick
    if (r[2]) set[String(r[2])] = true;  // new nick
  });
  return set;
}

// Кого удалять из Snapshots И Activity Log: ушёл MAINT.DEPART_AGE и более
// циклов назад (по последнему уходу в Alumni). Уход обнуляет total, и
// вернувшийся считается с нуля — старые снимки ему не нужны.
// Не удаляются никогда:
//   • активный ник (getLatestNicks_ — истина);
//   • ник в незакрытом переименовании — иначе рвётся связь старого и нового;
//   • кто играл полковые в текущем сезоне — по его снимкам витрина
//     показывает рейтинг ушедшего; уйдёт после свёртки сезона.
function buildPurgeList_(ss, currentCycle, snapshots, anchors, ratingFrom) {
  const alumSh = ss.getSheetByName(SHEETS.ALUMNI);
  const result = { purge: [], reasons: {}, skippedRename: [] };
  if (!alumSh) return result;

  const lr = alumSh.getLastRow();
  if (lr <= 1) return result;

  const currentNicks = Object.create(null);
  snapshots.forEach(function (r) {
    if (anchors[tsToStr_(r[SC.TS])] === 'свежий ростер') currentNicks[r[SC.NICK]] = true;
  });
  const renameNicks = pendingRenameNicks_(ss);

  const sqbNicks = maintSeasonSqbNicks_(ss);
  snapshots.forEach(function (r) {
    if (Number(r[SC.CYCLE]) === 0 ||
        (Number(r[SC.RATING]) > 0 && parseSnapTs_(r[SC.TS]).getTime() >= ratingFrom)) {
      sqbNicks[r[SC.NICK]] = true;
    }
  });

  const ncols = Math.min(AA_COLS, alumSh.getLastColumn());
  const data = alumSh.getRange(2, 1, lr - 1, ncols).getValues();

  const departed = {};
  data.forEach(function (r) {
    const nick = r[AA.NICK];
    if (!nick || currentNicks[nick]) return; // активен сейчас — не ушедший

    let leftCycle = parseInt(r[AA.LEFT_CYCLE]) || 0;
    if (!leftCycle && r[AA.EXIT]) {
      const d = new Date(r[AA.EXIT]);
      if (!isNaN(d.getTime())) leftCycle = getCycleNumber(d);
    }
    if (!leftCycle) return; // нет даты ухода — не трогаем

    if (!departed[nick] || leftCycle > departed[nick].leftCycle) {
      departed[nick] = {
        leftCycle: leftCycle,
        total:  (r[AA.TOTAL]  === '' || r[AA.TOTAL]  == null) ? null : Number(r[AA.TOTAL]),
        cycles: (r[AA.CYCLES] === '' || r[AA.CYCLES] == null) ? null : Number(r[AA.CYCLES]),
      };
    }
  });

  Object.keys(departed).forEach(function (nick) {
    const d = departed[nick];
    if (renameNicks[nick]) { result.skippedRename.push(nick); return; }
    const age = currentCycle - d.leftCycle;
    // Пустой total или число циклов в строке Alumni — правило «быстрого»
    // ухода не применяем: без данных ждём общий порог.
    const quick = d.total === 0 && d.cycles !== null && d.cycles < MAINT.QUICK_CYCLES;
    if (age < (quick ? MAINT.QUICK_AGE : MAINT.DEPART_AGE)) return;
    if (sqbNicks[nick]) { (result.skippedSqb = result.skippedSqb || []).push(nick); return; }
    result.purge.push(nick);
    result.reasons[nick] = quick
      ? 'ушёл с нулём после ' + d.cycles + ' цикл. в полку, ' + age + ' цикл. назад'
      : 'ушёл ' + age + ' циклов назад';
  });

  return result;
}

function maintPreflight_(ss, data) {
  migrateActivityLogSchema_(ss);
  if (!data.length) throw new Error('Snapshots: пустой лист');
  data.forEach(function (r, i) {
    const cycle = Number(r[SC.CYCLE]);
    const invalid = [
      [!parseSnapTs_(r[SC.TS]), 'timestamp_utc'], [!r[SC.NICK], 'nick'],
      [r[SC.CYCLE] === '' || !Number.isInteger(cycle) || cycle < 0, 'cycle_number'],
      [r[SC.TOTAL] === '' || !Number.isFinite(Number(r[SC.TOTAL])), 'total_activity'],
    ].filter(function (x) { return x[0]; }).map(function (x) { return x[1]; });
    if (invalid.length) throw new Error('Snapshots, строка ' + (i + 2) + ': ' + invalid.join(', '));
  });
  const schemas = [
    [SHEETS.SNAPSHOTS, SC_COLS, [[SC.TS, 'timestamp_utc'], [SC.NICK, 'nick'], [SC.RATING, 'clan_rating']]],
    [SHEETS.ACTIVITY_LOG, AL_COLS, [[AL.ID, 'id'], [AL.LAST_REPLAY_ID, 'last_replay_id']]],
    [SHEETS.ALUMNI, AA_COLS, [[AA.ID, 'id'], [AA.LEFT_CYCLE, 'left_cycle']]],
  ];
  schemas.forEach(function (schema) {
    const sh = ss.getSheetByName(schema[0]);
    if (!sh || sh.getLastColumn() !== schema[1]) {
      throw new Error('Неожиданная схема ' + schema[0]);
    }
    const header = sh.getRange(1, 1, 1, schema[1]).getValues()[0];
    if (schema[2].some(function (field) { return header[field[0]] !== field[1]; })) {
      throw new Error('Неожиданные заголовки ' + schema[0]);
    }
  });
}


// ───────────────────────────────────────────────────────────────
//  4. БЕЗОПАСНАЯ ЗАПИСЬ
// ───────────────────────────────────────────────────────────────

// Переписывает лист без момента, когда данных нет.
// kept — подмножество исходных строк В ТОМ ЖЕ ПОРЯДКЕ, поэтому запись
// поверх начала не может затереть ничего, что ещё не обработано:
// строка i из kept пришла из позиции >= i. Хвост чистится последним.
// Обрыв между шагами оставляет сверху валидные сжатые строки, снизу —
// необработанный хвост. Повторный запуск доедет (компрессия идемпотентна).
function safeRewriteSheet_(sheet, kept, origRowCount, width) {
  if (kept.length > 0) {
    sheet.getRange(2, 1, kept.length, width).setValues(kept);
  }
  const tail = origRowCount - kept.length;
  if (tail > 0) {
    sheet.getRange(kept.length + 2, 1, tail, width).clearContent();
  }
  return tail;
}


// ───────────────────────────────────────────────────────────────
//  5. DRY-RUN
// ───────────────────────────────────────────────────────────────

/**
 * Прогоняет все правила и пишет отчёт. НИЧЕГО НЕ МЕНЯЕТ.
 * Запускать из редактора или из меню перед первым боевым прогоном.
 */
function dryRunMaintenanceV5() {
  const ss = SpreadsheetApp.getActiveSpreadsheet();
  const currentCycle = getCycleNumber(new Date());
  const t0 = Date.now();

  const snapSh = ss.getSheetByName(SHEETS.SNAPSHOTS);
  const lr = snapSh.getLastRow();
  if (lr <= 1) { Logger.log('Snapshots пуст.'); return; }

  const data = snapSh.getRange(2, 1, lr - 1, SC_COLS).getValues();
  Logger.log('Текущий цикл: ' + currentCycle + '. Строк в Snapshots: ' + data.length);

  maintPreflight_(ss, data);
  const history = snapshotArchiveMerge_(data, snapshotArchiveState_(ss, {}), {});
  const hotRows = new Set(data);
  const anchors = snapshotAnchors_(history, t0);
  const ratingFrom = maintRecentFromMs_(t0);
  const purgeInfo = buildPurgeList_(ss, currentCycle, history, anchors, ratingFrom);
  const hotNicks = new Set(data.map(function (row) { return row[SC.NICK]; }));
  purgeInfo.purge.forEach(function (nick) {
    if (!hotNicks.has(nick)) delete purgeInfo.reasons[nick];
  });
  purgeInfo.purge = purgeInfo.purge.filter(function (nick) { return hotNicks.has(nick); });
  const purgeSet = Object.create(null);
  purgeInfo.purge.forEach(function (n) { purgeSet[n] = true; });

  // ── Группировка ──
  const groups = {};
  let purgedRows = 0;
  history.forEach(function (row) {
    const nick = row[SC.NICK];
    if (purgeSet[nick]) { if (hotRows.has(row)) purgedRows++; return; }
    const key = nick + '\u0001' + row[SC.CYCLE];
    if (!groups[key]) groups[key] = [];
    groups[key].push(row);
  });

  // ── Классификация ──
  let keptRows = 0, quarantined = 0, cyclesTotal = 0, anchoredRows = 0, ratedRows = 0;
  const flagged = [];
  const byAge = {};

  Object.keys(groups).forEach(function (key) {
    const rows = groups[key];
    const nick = key.split('\u0001')[0];
    const cycle = parseInt(key.split('\u0001')[1]);
    cyclesTotal++;

    const res = classifyPlayerCycle_(rows, cycle, currentCycle, anchors, ratingFrom);
    const hotBefore = rows.filter(function (row) { return hotRows.has(row); }).length;
    const hotAfter = res.keep.filter(function (row) { return hotRows.has(row); }).length;
    keptRows += hotAfter;
    if (hotBefore) {
      anchoredRows += res.anchored || 0;
      ratedRows += res.rated || 0;
    }
    if (res.quarantine) quarantined++;

    const age = currentCycle - cycle;
    const bucket = (cycle >= currentCycle) ? 'текущий'
                 : (age <= MAINT.RECENT_AGE) ? 'свежие (≤' + MAINT.RECENT_AGE + ')'
                 : 'старые';
    if (!byAge[bucket]) byAge[bucket] = { was: 0, now: 0, cycles: 0 };
    byAge[bucket].was += hotBefore;
    byAge[bucket].now += hotAfter;
    byAge[bucket].cycles++;

    if (res.flags.length) {
      flagged.push({
        nick: nick, cycle: cycle, quarantine: res.quarantine,
        rows: rows.length, flags: res.flags.join('; '),
      });
    }
  });

  // ── Activity Log ──
  const alogSh = ss.getSheetByName(SHEETS.ACTIVITY_LOG);
  let alogPurge = 0, alogTotal = 0;
  const stayNicks = {};
  if (alogSh && alogSh.getLastRow() > 1) {
    const a = alogSh.getRange(2, 1, alogSh.getLastRow() - 1, AL_COLS).getValues();
    alogTotal = a.length;
    a.forEach(function (r) { if (purgeSet[r[AL.NICK]]) alogPurge++; else stayNicks[r[AL.NICK]] = true; });
  }
  const house = maintHousekeeping_(ss, stayNicks, false);

  // ── Лог ──
  Logger.log('');
  Logger.log('═══ SNAPSHOTS ═══');
  Logger.log('player-cycles: ' + cyclesTotal + ', в карантине: ' + quarantined);
  Object.keys(byAge).forEach(function (b) {
    const x = byAge[b];
    Logger.log('  ' + b + ': ' + x.cycles + ' циклов, ' + x.was + ' → ' + x.now +
               ' строк (' + (x.was ? Math.round(100 * x.now / x.was) : 0) + '%), ' +
               'в среднем ' + (x.cycles ? (x.now / x.cycles).toFixed(1) : 0) + ' строк/цикл');
  });
  Logger.log('  purge (ушедшие): ' + purgedRows + ' строк, ' + purgeInfo.purge.length + ' игроков');
  Logger.log('  из оставленных — опорных строк (срезы, итоги окон, сезон): ' + anchoredRows +
             ' в ' + Object.keys(anchors).length + ' снимках');
  Logger.log('  из оставленных — по смене рейтинга полковых (с ' + fmtTs_(new Date(ratingFrom)) + '): ' + ratedRows);
  Logger.log('  ИТОГО: ' + data.length + ' → ' + keptRows + ' строк (' +
             Math.round(100 * keptRows / data.length) + '%)');

  Logger.log('');
  Logger.log('═══ ACTIVITY LOG ═══');
  Logger.log('  ' + alogTotal + ' → ' + (alogTotal - alogPurge) + ' строк (удаляется ' + alogPurge + ')');
  Logger.log('');
  Logger.log('═══ СЛУЖЕБНОЕ ═══');
  if (house.skipped) Logger.log('  ⏸ ' + house.skipped);
  else Logger.log('  метки RSEEN_ ушедших: ' + house.rseen + ' · записи UID_MAP: ' + house.uid +
                  ' · пробы старше ' + MAINT_PROBES_KEEP_DAYS + ' дней: ' + house.probes);

  if (purgeInfo.skippedSqb && purgeInfo.skippedSqb.length) {
    Logger.log('⏸ Пропущены до свёртки сезона (играли полковые): ' + purgeInfo.skippedSqb.join(', '));
  }
  if (purgeInfo.skippedRename.length) {
    Logger.log('');
    Logger.log('⏸ Пропущены (незакрытое переименование): ' + purgeInfo.skippedRename.join(', '));
  }

  Logger.log('');
  Logger.log('═══ ПОМЕЧЕННЫЕ ЦИКЛЫ: ' + flagged.length + ' ═══');
  flagged.slice(0, 40).forEach(function (f) {
    Logger.log((f.quarantine ? '🔴 КАРАНТИН ' : '⚠️ ') + f.nick + ' c' + f.cycle +
               ' (' + f.rows + ' строк): ' + f.flags);
  });
  if (flagged.length > 40) Logger.log('… ещё ' + (flagged.length - 40) + ', см. лист отчёта');

  writeMaintenanceReport_(ss, {
    currentCycle: currentCycle, byAge: byAge, flagged: flagged,
    purge: purgeInfo, purgedRows: purgedRows,
    snapWas: data.length, snapNow: keptRows,
    alogWas: alogTotal, alogPurge: alogPurge,
    anchoredRows: anchoredRows, anchorSnaps: Object.keys(anchors).length, house: house,
    ratedRows: ratedRows,
    elapsed: Date.now() - t0,
  });

  writeQuarantineSheet_(ss, flagged.filter(function (f) { return f.quarantine; })
      .map(function (f) {
        return { key: f.nick + '\u0001' + f.cycle, flags: f.flags, rows: f.rows };
      }), 'dry-run');

  Logger.log('');
  Logger.log('✅ DRY-RUN завершён за ' + Math.round((Date.now() - t0) / 1000) + 'с. Ничего не изменено.');
  Logger.log('   Отчёт: лист "' + MAINT.REPORT_SHEET + '"');
}


// Персистит карантин на отдельный лист.
// Зачем отдельный лист, когда есть Maintenance Report: отчёт человекочитаемый
// и перезаписывается целиком при каждом dry-run, а карантин нужен МАШИНЕ —
// движок очков читает его, чтобы показать офицеру, что цикл посчитан по
// подозрительным снимкам. Константа MAINT.QUARANTINE_SHEET была объявлена
// с самого начала, но никто в неё не писал: карантин жил только в логе и
// умирал вместе с ним.
// Пишется и из dry-run, и из боевого прогона — набор изолированных циклов
// в обоих случаях один, а dry-run ничего не меняет и потому безопаснее.
// cycle здесь — номер цикла СНИМКА. Движок кредитует cycle-1; преобразование
// делает читатель, а не мы: здесь лежит то, что наблюдалось.
function writeQuarantineSheet_(ss, quarantine, source) {
  let sh = ss.getSheetByName(MAINT.QUARANTINE_SHEET);
  if (!sh) {
    sh = ss.insertSheet(MAINT.QUARANTINE_SHEET);
    if (typeof hideIfSystem_ === 'function') hideIfSystem_(sh);   // служебный лист
  }
  sh.clear();

  const head = ['nick', 'snapshot_cycle', 'rows_kept', 'flags', 'detected_at', 'source'];
  const stamp = fmtTs_ ? fmtTs_(new Date()) : new Date().toISOString();
  const rows = [head];
  quarantine.forEach(function (q) {
    const parts = String(q.key).split('\u0001');
    rows.push([parts[0], parseInt(parts[1]), q.rows, q.flags, stamp, source]);
  });

  sh.getRange(1, 1, rows.length, head.length).setValues(rows);
  sh.getRange(1, 1, 1, head.length)
    .setFontWeight('bold').setBackground('#5f6368').setFontColor('#ffffff');
  sh.setColumnWidth(1, 180); sh.setColumnWidth(4, 520);
  sh.setFrozenRows(1);
}


//  Пишет человекочитаемый отчёт dry-run на отдельный лист.
function writeMaintenanceReport_(ss, r) {
  let sh = ss.getSheetByName(MAINT.REPORT_SHEET);
  if (!sh) sh = ss.insertSheet(MAINT.REPORT_SHEET);
  sh.clear();

  const rows = [];
  rows.push(['🧹 MAINTENANCE DRY-RUN', '', '', '']);
  rows.push(['Дата', fmtTs_(new Date()), 'Цикл', r.currentCycle]);
  rows.push(['', '', '', '']);

  rows.push(['SNAPSHOTS', 'циклов', 'было строк', 'станет']);
  Object.keys(r.byAge).forEach(function (b) {
    const x = r.byAge[b];
    rows.push([b, x.cycles, x.was, x.now]);
  });
  rows.push(['purge (ушедшие)', r.purge.purge.length, r.purgedRows, 0]);
  rows.push(['ИТОГО', '', r.snapWas, r.snapNow]);
  rows.push(['', '', '', '']);

  if (r.anchoredRows !== undefined) {
    rows.push(['из них опорные (срезы, итоги окон, сезон)', r.anchorSnaps + ' снимков', '', r.anchoredRows]);
  }
  if (r.ratedRows !== undefined) {
    rows.push(['из них по смене рейтинга полковых', 'два сезона', '', r.ratedRows]);
  }
  rows.push(['', '', '', '']);
  rows.push(['ACTIVITY LOG', '', r.alogWas, r.alogWas - r.alogPurge]);
  rows.push(['', '', '', '']);
  if (r.house) {
    rows.push(['СЛУЖЕБНОЕ', 'удалится', '', '']);
    if (r.house.skipped) rows.push([r.house.skipped, '', '', '']);
    else {
      rows.push(['метки RSEEN_ ушедших', r.house.rseen, '', '']);
      rows.push(['записи UID_MAP ушедших', r.house.uid, '', '']);
      rows.push(['⚔️SqB Probes старше ' + MAINT_PROBES_KEEP_DAYS + ' дней', r.house.probes, '', '']);
    }
    rows.push(['', '', '', '']);
  }

  rows.push(['УДАЛЯЕМЫЕ ИГРОКИ', 'основание', '', '']);
  r.purge.purge.forEach(function (n) { rows.push([n, r.purge.reasons[n], '', '']); });
  rows.push(['', '', '', '']);

  rows.push(['ПОМЕЧЕННЫЕ ЦИКЛЫ', 'цикл', 'строк', 'причина']);
  r.flagged.forEach(function (f) {
    rows.push([(f.quarantine ? '🔴 ' : '⚠️ ') + f.nick, f.cycle, f.rows, f.flags]);
  });

  sh.getRange(1, 1, rows.length, 4).setValues(rows);
  sh.getRange(1, 1, 1, 4).setFontWeight('bold').setBackground('#1a73e8').setFontColor('#fff');
  sh.setColumnWidth(1, 220); sh.setColumnWidth(4, 600);
  sh.setFrozenRows(1);
}


// ───────────────────────────────────────────────────────────────
//  6. БОЕВОЙ ПРОГОН
// ───────────────────────────────────────────────────────────────

/**
 * Настоящая чистка. Запускать ТОЛЬКО после разбора dry-run.
 *
 * Порядок намеренный: Snapshots (большой, рискованный) — первым, пока
 * бюджет времени свежий. Activity Log — вторым, он крошечный.
 * Если бюджет кончился на Snapshots, Activity Log не тронут: расхождение
 * «снимки сжаты, строка на месте» безвредно, обратное — нет.
 */
function runMaintenanceV5() {
  const lock = LockService.getScriptLock();
  if (!lock.tryLock(5000)) { log_('runMaintenanceV5: занято другим процессом'); return false; }

  const t0 = Date.now();
  const props = PropertiesService.getScriptProperties();

  try {
    const ss = SpreadsheetApp.getActiveSpreadsheet();
    const currentCycle = getCycleNumber(new Date());

    const snapSh = ss.getSheetByName(SHEETS.SNAPSHOTS);
    let lr = snapSh.getLastRow();
    if (lr <= 1) { log_('runMaintenanceV5: Snapshots пуст'); return false; }

    let data = snapSh.getRange(2, 1, lr - 1, SC_COLS).getValues();
    maintPreflight_(ss, data);
    if (snapshotArchiveAutoEnabled_()) {
      // После пересечения порога сохраняем исходные строки до сжатия.
      const archive = snapshotArchiveProcess_(ss, t0, false, false);
      if (archive.remainingRows > 0) return false;
      if (archive.removedRows) {
        lr = snapSh.getLastRow();
        data = snapSh.getRange(2, 1, lr - 1, SC_COLS).getValues();
      }
    }
    const history = snapshotArchiveMerge_(data, snapshotArchiveState_(ss, {}), {});
    const hotRows = new Set(data);
    const anchors = snapshotAnchors_(history, t0);
    const ratingFrom = maintRecentFromMs_(t0);
    const purgeInfo = buildPurgeList_(ss, currentCycle, history, anchors, ratingFrom);
    const purgeSet = Object.create(null);
    purgeInfo.purge.forEach(function (n) { purgeSet[n] = true; });

    const groups = {};
    const order = [];
    let purgedRows = 0;
    history.forEach(function (row) {
      if (purgeSet[row[SC.NICK]]) { if (hotRows.has(row)) purgedRows++; return; }
      const key = row[SC.NICK] + '\u0001' + row[SC.CYCLE];
      if (!groups[key]) { groups[key] = []; order.push(key); }
      groups[key].push(row);
    });

    const kept = [];
    const quarantine = [];
    for (let i = 0; i < order.length; i++) {
      if (Date.now() - t0 > MAINT.TIME_BUDGET_MS) {
        log_('runMaintenanceV5: бюджет исчерпан до записи, обработано ' + i + '/' + order.length);
        return false;
      }
      const key = order[i];
      const cycle = parseInt(key.split('\u0001')[1]);
      const res = classifyPlayerCycle_(groups[key], cycle, currentCycle, anchors, ratingFrom);
      res.keep.forEach(function (r) { if (hotRows.has(r)) kept.push(r); });
      if (res.quarantine) {
        quarantine.push({ key: key, flags: res.flags.join('; '), rows: res.keep.length });
      }
    }

    // Хронологический порядок — инвариант листа.
    kept.sort(function (a, b) {
      const ta = tsToStr_(a[SC.TS]), tb = tsToStr_(b[SC.TS]);
      return ta < tb ? -1 : (ta > tb ? 1 : 0);
    });

    if (Date.now() - t0 > MAINT.TIME_BUDGET_MS) return false;
    snapshotArchivePurge_(ss, purgeInfo.purge, data);
    const removed = kept.length < data.length ? safeRewriteSheet_(snapSh, kept, lr - 1, SC_COLS) : 0;

    // ── Activity Log ──
    let alogRemoved = 0;
    const stayNicks = {};
    const alogSh = ss.getSheetByName(SHEETS.ACTIVITY_LOG);
    if (alogSh && alogSh.getLastRow() > 1) {
      const alr = alogSh.getLastRow();
      const a = alogSh.getRange(2, 1, alr - 1, AL_COLS).getValues();
      const keptA = a.filter(function (r) { return !purgeSet[r[AL.NICK]]; });
      keptA.forEach(function (r) { stayNicks[r[AL.NICK]] = true; });
      alogRemoved = a.length - keptA.length;
      if (alogRemoved > 0) safeRewriteSheet_(alogSh, keptA, alr - 1, AL_COLS);
    }

    const house = maintHousekeeping_(ss, stayNicks, true);
    props.deleteProperty(MAINT.CHECKPOINT_KEY);

    writeQuarantineSheet_(ss, quarantine, 'run');

    log_('runMaintenanceV5: Snapshots ' + (lr - 1) + ' → ' + kept.length +
         ' (сжато ' + removed + ', purge ' + purgedRows + ' строк / ' +
         purgeInfo.purge.length + ' игроков), карантин ' + quarantine.length +
         ' циклов, Activity Log −' + alogRemoved + ' строк, служебное: ' +
         (house.skipped || ('RSEEN_ −' + house.rseen + ', UID_MAP −' + house.uid + ', пробы −' + house.probes)) +
         ', ' + Math.round((Date.now() - t0) / 1000) + 'с');
    props.setProperty(MAINT.DONE_KEY, String(currentCycle));
    return true;

  } catch (e) {
    log_('runMaintenanceV5 ERROR: ' + e + ' | ' + (e.stack || ''));
    return false;
  } finally {
    lock.releaseLock();
  }
}


// ───────────────────────────────────────────────────────────────
//  7. ДИАГНОСТИКА ГРАНИЦЫ ЦИКЛА
// ───────────────────────────────────────────────────────────────

/**
 * Отслеживает дрейф расписания относительно границы цикла.
 *
 * Зачем: снимок конца цикла (23:50) уехал с 23:40 к 23:56 за шесть недель.
 * Ещё немного — и он пересечёт полночь, получит cycle_number следующего
 * цикла и станет тем самым до-вычитательным снимком.
 * Плюс на переводе часов 25.10.2026 граница может сдвинуться на час;
 * без этой проверки сдвиг не будет виден вообще.
 *
 * Ничего не меняет.
 */
function reportBoundaryDrift() {
  const ss = SpreadsheetApp.getActiveSpreadsheet();
  const data = snapshotHistoryRows_(ss);
  if (!data.length) return;
  const cycleLenMin = CONFIG.CYCLE_DAYS * 24 * 60;

  const byCycle = {};
  data.forEach(function (r) {
    const c = parseInt(r[SC.CYCLE]);
    if (isNaN(c)) return;
    const m = minutesIntoCycle_(tsToStr_(r[SC.TS]), c);
    if (m === null) return;
    if (!byCycle[c]) byCycle[c] = { first: m, last: m };
    if (m < byCycle[c].first) byCycle[c].first = m;
    if (m > byCycle[c].last)  byCycle[c].last  = m;
  });

  const currentCycle = getCycleNumber(new Date());

  Logger.log('Цикл | первый снимок после старта | положение последнего снимка');
  const cycles = Object.keys(byCycle).map(Number).sort(function (a, b) { return a - b; });
  cycles.slice(-20).forEach(function (c) {
    const x = byCycle[c];
    const tail = cycleLenMin - x.last;
    const open = (c >= currentCycle);

    // tail < 0 = снимок лежит ПОЗЖЕ конца своего цикла. После патча
    // runClanSnapshotAtCycleEnd_ это нормальный признак сработавшего фикса:
    // запуск уехал за полночь, и снимок был сознательно отнесён к предыдущему
    // циклу. До патча такого быть не могло — там он уходил в следующий цикл.
    let warn = '';
    if (x.first < MAINT.BOUNDARY_DELAY_MIN && !open) warn = '  🔴 первый снимок в окне задержки';
    else if (open) warn = '  (цикл не закрыт)';
    else if (tail < 0) warn = '  ✅ патч сработал: снимок за полночью отнесён к своему циклу';
    else if (tail < 10) warn = '  ⚠️ хвост вплотную к полуночи';

    // Без знаков: конвенция «минус = запас» путает ровно там, где важнее
    // всего — при сработавшем патче запас отрицателен, и '+6.0' читалось бы
    // как хороший запас вместо пересечения полуночи.
    const tailTxt = (tail >= 0)
      ? ('за ' + tail.toFixed(1) + ' мин до границы')
      : ('ПОСЛЕ границы на ' + Math.abs(tail).toFixed(1) + ' мин');
    Logger.log('c' + c + ' | первый +' + x.first.toFixed(1) + ' мин | последний ' + tailTxt + warn);
  });

  // Закрытые циклы — открытый до границы ещё не дошёл, его запас ничего не значит.
  const closed = cycles.filter(function (c) { return c < currentCycle; });
  const recent = closed.slice(-6);
  if (!recent.length) return;

  const tails = recent.map(function (c) { return cycleLenMin - byCycle[c].last; });
  const minTail = Math.min.apply(null, tails);
  const drifted = tails.filter(function (t) { return t < 0; }).length;

  Logger.log('');
  Logger.log('Запас хвоста за 6 закрытых циклов: ' + tails.map(function (t) {
    return t.toFixed(1);
  }).join(', ') + ' мин');

  if (drifted > 0) {
    Logger.log('✅ Пересечений полуночи: ' + drifted + ' — патч присвоения цикла работает,');
    Logger.log('   снимки остались в своём цикле вместо того, чтобы стать ядовитым floor следующего.');
  } else if (minTail < 10) {
    Logger.log('⚠️ Минимум ' + minTail.toFixed(1) + ' мин — один пересэмпл джиттера до пересечения.');
    Logger.log('   Если патч runClanSnapshotAtCycleEnd_ применён, вреда не будет: снимок');
    Logger.log('   останется в своём цикле. Если нет — применить до следующей границы.');
  } else {
    Logger.log('✅ Запас достаточный (' + minTail.toFixed(1) + ' мин).');
  }

  // ── Проверка патча 2 (триггер 00:40) ──
  const fresh = closed.slice(-2);
  const hasEarly = fresh.some(function (c) { return byCycle[c].first < 60; });
  Logger.log('');
  Logger.log(hasEarly
    ? '✅ Триггер 00:40 виден в свежих циклах — сдвиг границы будет наблюдаем.'
    : 'ℹ️ Снимка в первый час цикла нет. Обычная причина — страница Gaijin ещё не ' +
      'обновилась, и снимок пропущен: фактическая задержка в журнале («СТРАНИЦА СВЕЖАЯ»).');
}


// ───────────────────────────────────────────────────────────────
//  8. МЕНЮ
// ───────────────────────────────────────────────────────────────

//  Добавить в onOpen() в Code.gs (см. записку).
// sub — «Обслуживание», diag — «Диагностика» (onOpen, Code.gs).
function maintenanceMenuItems_(sub, diag) {
  sub.addItem('🔍 Чистка: DRY-RUN (ничего не меняет)', 'dryRunMaintenanceV5')
     .addItem('🧹 Чистка: БОЕВОЙ прогон', 'runMaintenanceV5Manual');
  if (diag) diag.addItem('📐 Граница цикла', 'reportBoundaryDrift');
  return sub;
}

/** Боевой прогон с подтверждением. */
function runMaintenanceV5Manual() {
  const ui = SpreadsheetApp.getUi();
  const c = ui.alert('🧹 Чистка базы (v5)',
    'Сожмёт Snapshots и удалит ушедших ' + MAINT.DEPART_AGE + ' и более циклов назад.\n\n' +
    'Сначала запусти DRY-RUN и разбери лист "' + MAINT.REPORT_SHEET + '".\n\n' +
    '⚠️ Действие необратимо. Продолжить?', ui.ButtonSet.YES_NO);
  if (c !== ui.Button.YES) return;
  ui.alert(runMaintenanceV5() ? '✅ Готово. Детали — в Executions.' :
    'Прогон не завершён. Проверь журнал Executions.');
}


// ───────────────────────────────────────────────────────────────
//  5а. СЛУЖЕБНЫЕ ХРАНИЛИЩА
// ───────────────────────────────────────────────────────────────
// Чистка должна убирать за собой всё, что копится само, а не только
// Snapshots (17.09 ручная чистка: 527 → 219 меток, 525 → 219 записей словаря).
//   • RSEEN_<ник> — метка Replay-прохода. Ушедшему не нужна: вернувшийся
//     читается как новичок;
//   • UID_MAP — словарь ник → uid. Ушедшему не нужен: uid переписан в
//     Alumni при уходе, и поиск переименований смотрит туда;
//   • ⚔️SqB Probes — журнал платных проб. Бюджет считается по сегодняшним
//     строкам, отказы — по последним семи дням; старше двух месяцев
//     строки ничего не решают.
// Остальные листы чистят себя сами: Report, Points Review и витрина
// пересобираются целиком, ⚔️SqB и ⚔️SqB Ratings сворачиваются на смене
// сезона, ⚔️SqB Clans — там же. Alumni и 🔀 Rename Candidates не
// трогаем: это свидетельства.
const MAINT_PROBES_KEEP_DAYS = 60;

// nicks — ники, которые остаются в Activity Log после purge.
function maintHousekeeping_(ss, nicks, apply) {
  const out = { rseen: 0, uid: 0, probes: 0, skipped: '' };
  // Защита от пустого или сломанного Activity Log: иначе ниже удалилось бы
  // всё. Полк держится около ста двадцати человек.
  if (Object.keys(nicks).length < 50) {
    out.skipped = 'подозрительно мало ников в Activity Log (' + Object.keys(nicks).length + ') — служебное не трогаю';
    return out;
  }

  const props = PropertiesService.getScriptProperties();
  const orphans = Object.keys(props.getProperties()).filter(function (k) {
    return k.indexOf('RSEEN_') === 0 && !nicks[k.slice(6)];
  });
  out.rseen = orphans.length;
  if (apply) orphans.forEach(function (k) { props.deleteProperty(k); });

  if (typeof getUidMap_ === 'function' && typeof saveUidMap_ === 'function') {
    const map = getUidMap_();
    const stale = Object.keys(map).filter(function (n) { return !nicks[n]; });
    out.uid = stale.length;
    if (apply && stale.length) {
      const kept = {};
      Object.keys(map).forEach(function (n) { if (nicks[n]) kept[n] = map[n]; });
      saveUidMap_(kept);
    }
  }

  const psh = ss.getSheetByName('⚔️SqB Probes');
  if (psh && psh.getLastRow() > 1) {
    const w = psh.getLastColumn();
    const rows = psh.getRange(2, 1, psh.getLastRow() - 1, w).getValues();
    const border = Date.now() - MAINT_PROBES_KEEP_DAYS * 86400000;
    const keep = rows.filter(function (r) {
      const d = parseSnapTs_(r[0]);
      return !d || d.getTime() >= border;
    });
    out.probes = rows.length - keep.length;
    if (apply && out.probes) safeRewriteSheet_(psh, keep, rows.length, w);
  }
  return out;
}


// ───────────────────────────────────────────────────────────────
//  8. ПО РАСПИСАНИЮ (триггер пока не ставится — см. setupTriggers_)
// ───────────────────────────────────────────────────────────────
// Раз в цикл. Чаще незачем: сжимаются только закрытые циклы, а новый
// закрывается раз в три дня.
//
// Время — 11:00–12:00 UTC (14–15 МСК), со второго дня цикла:
//   • не во время боёв и после них: вечернее окно 14:00–22:00 UTC плюс
//     закрытие до 23:00, утреннее 01:00–07:00 плюс хвост;
//   • не у границы цикла: там снимки 23:50, 00:40, 01:00 и окно задержки
//     страницы Gaijin, и чистка отняла бы у них замок;
//   • между плановыми снимками 10 и 14 UTC и до снимка «до окна» в 13:30;
//   • со второго дня: первый день цикла — это ещё и вливания после
//     границы, и профиль-скан; ко второму дню всё успокаивается.
// Триггер ежедневный, а не «раз в три дня»: трёхдневный ползёт
// относительно границы цикла. Решает проверка: второй или третий день
// цикла и в этом цикле ещё не чистили. Если замок был занят — завтра
// попробует снова.

/** Чистка по расписанию: раз в цикл, со второго дня, если ещё не было. */
function runMaintenanceScheduled() {
  return wtPerfRun_('runMaintenanceScheduled', runMaintenanceScheduledMeasured_);
}

function runMaintenanceScheduledMeasured_() {
  const now = new Date();
  const cycle = getCycleNumber(now);
  const dayInCycle = Math.floor((now.getTime() - cycleStartMs_(cycle)) / 86400000);
  if (dayInCycle < 1) {
    wtPerfFields_({ outcome: 'skippedDay' });
    return;
  }
  const props = PropertiesService.getScriptProperties();
  if (props.getProperty(MAINT.AUTO_KEY) !== '1') {
    wtPerfFields_({ outcome: 'disabled' });
    return;
  }
  if (props.getProperty(MAINT.DONE_KEY) === String(cycle)) {
    wtPerfFields_({ outcome: 'alreadyDone' });
    return;
  }
  const completed = wtPerfSpan_('maintenance', runMaintenanceV5);
  wtPerfFields_({ outcome: completed ? 'completed' : 'incomplete' });
}

/** Включает автоматическую чистку после успешного боевого прогона в этом цикле. */
function enableMaintenanceAuto() {
  const props = PropertiesService.getScriptProperties();
  if (props.getProperty(MAINT.DONE_KEY) !== String(getCycleNumber(new Date()))) {
    throw new Error('Сначала нужен успешный боевой прогон в текущем цикле');
  }
  maintenanceInstallTrigger_();
  props.setProperty(MAINT.AUTO_KEY, '1');
  log_('Обслуживание: авто включено, 11:00–12:00 UTC');
}

function maintenanceInstallIfEnabled_() {
  if (PropertiesService.getScriptProperties().getProperty(MAINT.AUTO_KEY) === '1') maintenanceInstallTrigger_();
}

function maintenanceInstallTrigger_() {
  ScriptApp.getProjectTriggers()
    .filter(function (t) { return t.getHandlerFunction() === 'runMaintenanceScheduled'; })
    .forEach(function (t) { ScriptApp.deleteTrigger(t); });
  ScriptApp.newTrigger('runMaintenanceScheduled').timeBased().everyDays(1).atHour(11).inTimezone('Etc/UTC').create();
}
