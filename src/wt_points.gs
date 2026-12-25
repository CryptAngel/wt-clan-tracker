// ═══════════════════════════════════════════════════════════════
// WT CLAN TRACKER — wt_points.gs
// Очки игрока: вход и результат расчёта, сверка баланса окна, накопитель Replay.
// Сам расчёт — wt_points_ledger.gs, модель игры — docs/knowledge.md §1 и §4.
// ═══════════════════════════════════════════════════════════════


// ───────────────────────────────────────────────────────────────
//  1. НОРМАЛИЗАЦИЯ REPLAY_BATTLES после автопарсинга Sheets
// ───────────────────────────────────────────────────────────────

// Sheets парсит одиночную запись "29:20" как время (29ч20м) и превращает
// текст в Date. Записи с несколькими циклами ("30:20|29:5") содержат '|'
// и не страдают — поэтому поражена только REPLAY_BATTLES.
// Разбор однозначно обратим: бои всегда < 60, иначе Sheets не распознал бы
// значение как время. Проверено на всех 31 испорченных строках продакшена.
function normalizeReplayBattles_(v) {
  if (v === null || v === undefined || v === '') return '';

  // Форма 1: Apps Script вернул Date (ячейка ещё в числовом формате времени)
  if (Object.prototype.toString.call(v) === '[object Date]') {
    const epoch = new Date(1899, 11, 30);          // эпоха Sheets
    const hours = (v.getTime() - epoch.getTime()) / 3600000;
    const cycle = Math.floor(hours + 1e-6);
    const battles = Math.round((hours - cycle) * 60);
    if (cycle <= 0 && battles <= 0) return '';     // 12/30/1899 — восстанавливать нечего
    return cycle + ':' + battles;
  }

  const str = v.toString().trim();
  if (!str) return '';

  // Форма 2: дата-строка ("12/30/1899", "30.12.1899") — информации не осталось
  if (str.indexOf('/') !== -1 || /^\d{1,2}\.\d{1,2}\.\d{4}/.test(str)) return '';

  // Форма 3: время как текст "29:20:00" — секунды лишние, отбрасываем.
  // Именно эту форму даёт setNumberFormat('@') поверх уже испорченной ячейки,
  // поэтому проверки на Date недостаточно.
  return str.split('|').map(function (seg) {
    const p = seg.split(':');
    if (p.length === 3 && parseInt(p[2]) === 0) return p[0] + ':' + p[1];
    return seg;
  }).join('|');
}

//  Декодер, устойчивый к порче. Использовать вместо decodeReplayBattles_.
function decodeReplayBattlesSafe_(raw) {
  const result = {};
  const str = normalizeReplayBattles_(raw);
  if (!str) return result;
  str.split('|').forEach(function (pair) {
    const p = pair.split(':');
    if (p.length === 2) {
      const cn = parseInt(p[0]), cnt = parseInt(p[1]);
      if (!isNaN(cn) && !isNaN(cnt)) result[cn] = cnt;
    }
  });
  return result;
}

// ───────────────────────────────────────────────────────────────
//  2. СНИМКИ ПО ЦИКЛАМ
// ───────────────────────────────────────────────────────────────

/**
 * Грубая прикидка очков за бой для НЕПРОВЕДЁННЫХ циклов.
 *
 * Взята с потолка и точной быть не может: активность считается как
 * опыт/200, а опыт за бой гуляет от ~50 до ~15000 (аркада в среднем ~1500,
 * реализм ~3000). Замер по 20 циклам, где известны и очки из игры, и число
 * боёв из Replay, дал разброс 1.0–72.0 очка за бой — предсказательной силы
 * ноль. Поэтому значение существует только чтобы строка не выглядела
 * нулевой, и ВСЕГДА помечается как мнимое (PS_PENDING).
 */
const PENDING_PTS_PER_BATTLE = 15;

// Группирует снимки игрока по циклам: floor (min) и ceil (max).
// Стейл-фильтра нет: ранний снимок цикла — это и есть floor.
function buildFloorCeil_(playerSnaps) {
  const by = {};
  playerSnaps.forEach(function (s) {
    const c = s.cycle, t = s.total;
    if (isNaN(c)) return;
    if (!by[c]) by[c] = { floor: t, ceil: t, n: 0 };
    if (t < by[c].floor) by[c].floor = t;
    if (t > by[c].ceil)  by[c].ceil  = t;
    by[c].n++;
  });
  return by;
}

// ───────────────────────────────────────────────────────────────
//  3. REPLAY_SEEN_CYCLES — персистентный аккумулятор
// ───────────────────────────────────────────────────────────────

// Окно REPLAY_BATTLES скользит (5 циклов) и стирает старые подтверждения.
// Аккумулятор копит их навсегда: к моменту, когда цикл станет спорным,
// доказательство «игрок был онлайн» ещё будет на месте.
//
// СЛОЖЕНИЕ, А НЕ МАКСИМУМ. Проход читает реплеи от новых к старым и
// останавливается на метке RSEEN_ — то есть видит ОТРЕЗОК, появившийся со
// времени прошлого прохода, а не весь цикл заново. Отрезки соседние, ни один
// не содержит другого: ночной проход принёс 5 боёв, дневной ещё 3 — за цикл
// их 8. Максимум давал 5 и молча занижал каждую ячейку.
//
// fullyCovered — циклы, прочитанные ДО ИХ НАЧАЛА (глубокий проход, первое
// знакомство с новичком). Там прибавлять нечего: проход видел всё, и его
// число — истина, которая пишется ПОВЕРХ. Это же чинит задвоение, если
// прошлый проход упал между записью метки и записью значений.
function mergeReplaySeen_(prevStr, freshMap, fullyCovered) {
  const acc  = decodeReplayBattlesSafe_(prevStr);
  const full = fullyCovered || {};
  Object.keys(freshMap || {}).forEach(function (c) {
    const cn = parseInt(c), v = parseInt(freshMap[c]) || 0;
    if (isNaN(cn)) return;
    acc[cn] = full[cn] ? v : (acc[cn] || 0) + v;
  });
  return Object.keys(acc).map(Number).sort(function (a, b) { return b - a; })
    .map(function (cn) { return cn + ':' + acc[cn]; }).join('|');
}


// ───────────────────────────────────────────────────────────────
//  4. ОЧКИ ИГРОКА — единственный вход для таблицы, карточки и ручного разбора
// ───────────────────────────────────────────────────────────────

// Сверка баланса окна. total обязан равняться сумме POINTS_HISTORY_CYCLES
// последних завершённых циклов — это тождество, а не эвристика.
// Почему прежняя реализация давала 10.6% шума и промахивалась мимо цели:
// она считала PS_PENDING полноценным слагаемым. Эти очки заработаны, но не
// проведены — в total их нет по построению, и расхождением они не являются.
// После вычета: 4 срабатывания на 127 игроков, все четыре истинные,
// подтверждены игровыми эталонами (потеря на клампе, опоздавшее вычитание,
// вливание за цикл вне окна, перенесённая пустышка).
// Знак разделяет классы, но НЕ указывает виновный цикл:
//   минус — по циклам меньше, чем в total (заниженная ручная правка,
//           неразложенный остаток слипшихся вливаний);
//   плюс  — по циклам больше, чем в total (завышенная ручная правка,
//           вливание за цикл вне окна).
// Различить без Replay и эталона нельзя, поэтому suggested не выставляем:
// выдуманное число здесь хуже видимого пробела (knowledge.md §10, п. 5).
// Слепое пятно: сдвиг атрибуции внутри окна суммы не меняет — перенос очков
// с цикла на соседний детектор не увидит.
function checkWindowBalance_(pts, history, statusMap, currentCycle, reviewItems) {
  const fc = buildFloorCeil_(pts);
  const cycles = Object.keys(fc).map(Number).sort(function (a, b) { return a - b; });
  if (!cycles.length) return;

  const last = cycles[cycles.length - 1];
  if (last < currentCycle) return;   // ряд оборван (ушедший игрок) — сравнивать не с чем

  const total = fc[last].ceil;
  let wsum = 0, pending = 0;
  for (let c = last - POINTS_HISTORY_CYCLES; c < last; c++) {
    const v = history[c] || 0;
    wsum += v;
    if (statusMap[c] === PS_PENDING) pending += v;
  }

  const residual = wsum - total - pending;
  if (residual === 0) return;

  reviewItems.push({
    cycle: last - 1, status: PS_ESTIMATED,
    reason: 'ОКНО ЦЕЛИКОМ (циклы ' + (last - POINTS_HISTORY_CYCLES) + '–' + (last - 1) +
            '), не про один цикл. Баланс не сходится на ' + Math.abs(residual) + ' очков: сумма ' +
            POINTS_HISTORY_CYCLES + ' циклов ' + (wsum - pending) + ' против total ' +
            total + '. ' +
            (residual < 0
              ? 'Часть очков не разложена по циклам: ручная правка меньше настоящего значения либо между вливаниями не было верного снимка.'
              : 'По циклам вышло больше, чем в total: ручная правка больше настоящего значения либо очки относятся к циклу вне окна.') +
            ' Виновный цикл из суммы не выводится: нужна история наград из игры.',
    deltaTotal: residual, suggested: '', replayConfirmed: false,
    // Отдельный resolution, а не needs-game-data: строка относится ко ВСЕМУ
    // окну, и в поле cycle у неё метка последнего цикла, а не адрес
    // виновника. Рядом с клампом на том же числе это читалось как дубль.
    resolution: 'window-balance',
    scope: 'window',
  });
}

// Всё, что расчёт знает об игроке. alRow — строка Activity Log или null, rows —
// его снимки по возрастанию времени, exit — уход из alumniExits_.
//   cut    — возвращение в полк (rejoinCut_) или null: уход обнуляет total, поэтому
//            в snaps только текущее членство;
//   manual — {цикл: очки} со статусом PS_MANUAL; автоматические значения сюда не
//            входят и считаются заново.
function playerPointsInput_(alRow, rows, exit) {
  const cut = rejoinCut_(rows, exit), al = alRow || [], manual = {};
  const hist = decodePointsHistory_(sanitizePointsHistory_(al[AL.POINTS_HISTORY]));
  const stat = decodeCycleStatus_(al[AL.POINTS_CYCLE_STATUS] || '');
  Object.keys(stat).forEach(function (c) { if (stat[c] === PS_MANUAL && hist[c] !== undefined) manual[c] = hist[c]; });
  return {
    cut: cut, manual: manual, lastSeen: al[AL.SEEN] || '',
    snaps: cut === null ? rows : rows.filter(function (r) { const d = parseSnapTs_(r[SC.TS]); return d && d.getTime() >= cut.ts; }),
    // Накопитель — основной источник; скользящее окно REPLAY_BATTLES — запасной,
    // пока накопитель не наполнился.
    seen: Object.assign(decodeReplayBattlesSafe_(al[AL.REPLAY_BATTLES]), decodeReplayBattlesSafe_(al[AL.REPLAY_SEEN_CYCLES])),
  };
}

// Очки игрока по циклам: x — из playerPointsInput_. Правки офицера главнее
// расчёта, иначе пересчёт затирал бы их каждый прогон.
function computePlayerPoints_(x, currentCycle) {
  const manual = x.manual || {}, manualStatus = {};
  Object.keys(manual).forEach(function (c) { manualStatus[c] = PS_MANUAL; });
  if (!x.snaps || x.snaps.length < 2) {
    return { history: Object.assign({}, manual), statusMap: manualStatus, methodMap: {}, notes: [], pointsLifetime: 0,
             lastProcCycle: 0, lastProcTotal: 0, startCycle: 0, initialTotal: 0,
             cyclesLifetime: 0, status: PS_PENDING, reviewItems: [] };
  }

  const pts = x.snaps.map(function (r) { return { cycle: parseInt(r[SC.CYCLE]), total: parseInt(r[SC.TOTAL]) || 0 }; })
    .filter(function (s) { return !isNaN(s.cycle); });
  const joined = joinDateMs_(x.snaps[x.snaps.length - 1][SC.JOIN]), rated = pointsLedgerRated_(x.snaps);
  const led = computePointsLedger_(pts, x.seen, currentCycle, manual,
    joined === null ? 0 : getCycleNumber(new Date(joined)), pointsLedgerSettled_(x, rated), rated);
  const history = Object.assign({}, led.history, manual), statusMap = Object.assign({}, led.statusMap, manualStatus);

  // После правок: офицерское значение тоже обязано сходиться с total.
  checkWindowBalance_(pts, history, statusMap, currentCycle, led.reviewItems);
  // Цикл с правкой вопросов не вызывает: строка предлагала бы «исправить» уже
  // принятое. У строки баланса cycle — метка окна, поэтому она остаётся.
  const reviewItems = led.reviewItems.filter(function (it) { return it.scope === 'window' || manual[it.cycle] === undefined; });

  // Якорь: самый ранний цикл и total его самого раннего снимка, а не максимум.
  let start = pts[0];
  pts.forEach(function (s) { if (s.cycle < start.cycle) start = s; });
  const cycles = Object.keys(history).map(Number), lastProcCycle = cycles.length ? Math.max.apply(null, cycles) : 0;
  let lastProcTotal = 0;
  pts.forEach(function (s) { if (s.cycle === lastProcCycle + 1) lastProcTotal = Math.max(lastProcTotal, s.total); });

  return { history: history, statusMap: statusMap, methodMap: led.methodMap, notes: led.notes, reviewItems: reviewItems,
           pointsLifetime: cycles.reduce(function (s, c) { return s + (history[c] || 0); }, 0),
           lastProcCycle: lastProcCycle, lastProcTotal: lastProcTotal,
           startCycle: start.cycle, initialTotal: start.total, cyclesLifetime: cycles.length,
           status: cycles.some(function (c) { return statusMap[c] === PS_ESTIMATED; }) ? PS_ESTIMATED : PS_OK };
}


// ───────────────────────────────────────────────────────────────
//  5. МИГРАЦИЯ ЛИСТА под новую колонку
// ───────────────────────────────────────────────────────────────

/**
 * Расширяет Activity Log до AL_COLS и ставит заголовки поздних колонок.
 * Нужна, если в листе меньше колонок, чем AL_COLS: иначе запись строки
 * падает с «The data has N but the range has M». Идемпотентна.
 */
function migrateActivityLogToV4() {
  const ss = SpreadsheetApp.getActiveSpreadsheet();
  const sh = ss.getSheetByName(SHEETS.ACTIVITY_LOG);
  if (!sh) { Logger.log('❌ лист Activity Log не найден'); return; }

  const need = AL_COLS;
  if (sh.getMaxColumns() < need) {
    sh.insertColumnsAfter(sh.getMaxColumns(), need - sh.getMaxColumns());
    Logger.log('добавлено колонок: ' + (need - sh.getMaxColumns()));
  }

  const HEADERS = {};
  HEADERS[AL.REPLAY_SEEN_CYCLES] = 'replay_seen (накопительно)';
  HEADERS[AL.BATTLES_MODES]      = 'battles_modes (АБ/РБ/СБ)';
  HEADERS[AL.BATTLES_TYPES]      = 'battles_types (танк/авиа/флот/верт)';
  Object.keys(HEADERS).forEach(function (i) {
    const col = parseInt(i) + 1;
    if (sh.getRange(1, col).getValue() !== HEADERS[i]) {
      sh.getRange(1, col).setValue(HEADERS[i]);
    }
    // Текстовый формат на всю колонку — иначе "29:20" снова станет временем
    sh.getRange(2, col, sh.getMaxRows() - 1, 1).setNumberFormat('@');
  });

  Logger.log('migrateActivityLogToV4: ширина листа=' + sh.getMaxColumns() +
             ', AL_COLS=' + AL_COLS + ' → ' +
             (sh.getMaxColumns() >= AL_COLS ? '✅ ок' : '❌ всё ещё узко'));
}
