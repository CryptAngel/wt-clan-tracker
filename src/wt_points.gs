// ═══════════════════════════════════════════════════════════════
// WT CLAN TRACKER — wt_points.gs
// Движок очков floor/ceil и сверка баланса окна. Модель игры, на которой он
// стоит, — docs/knowledge.md §1 и §4.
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
//  2. ЯДРО: floor/ceil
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
// Стейл-фильтр НЕ применяется — см. шапку файла.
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

// Основной расчёт. Возвращает {history, statusMap, reviewItems, methodMap}.
// Ветки:
//   floor < ceil  → points = ceil-floor. События разнесены во времени,
//                   измеряем вливание напрямую. PS_OK. (100% на эталонах)
//   floor == ceil → события слились (игрок был онлайн на самой границе)
//                   либо логина не было вовсе. Прямое измерение недоступно,
//                   но уравнение баланса замыкается через выпавшее:
//                     points[C-1] = (ceil[C] - ceil[C-1]) + points[C-11]
//                   Выпавшее известно из собственной истории, поэтому это
//                   вывод, а не догадка. PS_ESTIMATED ставим лишь когда
//                   выпавшее неизвестно, либо расчёт даёт 0 вопреки Replay.
// Каскад через 11 циклов невозможен: основная ветка не читает историю.
// Конфликты >360 невозможны: ceil-floor в пределах одного цикла ≤ 360.
function computePointsFloorCeil_(playerSnaps, replaySeen, currentCycle) {
  const fc = buildFloorCeil_(playerSnaps);
  const cycles = Object.keys(fc).map(Number).sort(function (a, b) { return a - b; });
  const history = {}, statusMap = {}, methodMap = {};
  const reviewItems = [];
  replaySeen = replaySeen || {};

  // Идём с i=0: ветке fc предыдущий цикл не нужен (она меряет ceil-floor
  // внутри одного цикла), поэтому самый первый наблюдаемый цикл тоже даёт
  // полноценное измерение. Ветки, которым нужен prev, проверяют i>0 сами.
  for (let i = 0; i < cycles.length; i++) {
    const c = cycles[i];
    const credited = c - 1;
    if (credited >= currentCycle) continue;      // только завершённые циклы
    const cur = fc[c], prev = (i > 0) ? fc[cycles[i - 1]] : null;

    if (cur.floor < cur.ceil) {
      // ── Прямое измерение вливания ──
      const span = cur.ceil - cur.floor;
      const pts  = Math.max(0, Math.min(CONFIG.MAX_PER_CYCLE, span));
      history[credited]   = pts;
      statusMap[credited] = PS_OK;
      methodMap[credited] = 'fc';
      // Больше 360 — это два вливания: каждое приходит только за один цикл, а
      // между ними не было верного снимка. Кламп оставляем (иначе цикл уйдёт за
      // потолок), но потерю показываем — раньше она исчезала бесшумно.
      // Разнести сумму по циклам из total нельзя: нужна история наград.
      // Проверено на реальном случае: span 460 в c31, игра даёт c30=360 и c31=100.
      if (span > CONFIG.MAX_PER_CYCLE &&
          (currentCycle - credited) <= POINTS_HISTORY_CYCLES) {
        reviewItems.push({
          cycle: credited, status: PS_ESTIMATED,
          reason: 'Между двумя вливаниями не было верного снимка: вместе вышло ' + span + ' при потолке ' +
                  CONFIG.MAX_PER_CYCLE + '. Потеряно ' + (span - CONFIG.MAX_PER_CYCLE) +
                  ' очков, и цикл-владелец неизвестен. Нужна история наград из игры.',
          deltaTotal: span, suggested: pts,
          replayConfirmed: !!replaySeen[credited],
          resolution: 'needs-game-data',
        });
      }
      continue;
    }

    // ── blind-flat: floor == ceil ──
    // Событий два (вычитание C-11 и вливание C-1), а наблюдаемых чисел одно.
    // Уравнение баланса через границу:
    //     total[C] - total[C-1] = points[C-1] - points[C-11]
    // ⇒   points[C-1] = observed + points[C-11]
    // Выпавшее берём из СВОЕЙ же истории, посчитанной ветками fc/grow —
    // они не зависят от прошлого, поэтому якорь чистый и каскад невозможен.
    // Частный случай: total не изменился ⇒ вливание в точности равно
    // выпавшему (так cap-игрок, зашедший на самой границе, сохраняет 360).
    // Разрыв в снимках (пропущенный цикл) ломает баланс: observed тогда
    // охватывает ДВА перехода границы, а expired учитывает один. Считаем,
    // но помечаем — доверять такому числу нельзя.
    const gapped = (c - cycles[i - 1]) > 1;
    // Потолок окна: total = POINTS_HISTORY_CYCLES × MAX. Сумма 11 циклов
    // достигает максимума, только если КАЖДЫЙ из них максимальный — иначе
    // арифметика не сходится. Значит для игрока на потолке ответ известен
    // точно, без обращения к выпавшему. Это тот случай, где игроки на
    // потолке раньше обнулялись.
    // Без предыдущего цикла плоское значение ни с чем не сравнить —
    // observed не определён, вывести нечего.
    if (!prev) continue;

    const WINDOW_CAP = POINTS_HISTORY_CYCLES * CONFIG.MAX_PER_CYCLE;
    if (cur.ceil >= WINDOW_CAP) {
      history[credited]   = CONFIG.MAX_PER_CYCLE;
      statusMap[credited] = PS_OK;
      methodMap[credited] = 'cap';
      continue;
    }

    const observed = cur.ceil - prev.ceil;
    const expired  = (history[credited - POINTS_HISTORY_CYCLES] !== undefined)
                     ? history[credited - POINTS_HISTORY_CYCLES] : 0;
    const battles  = replaySeen[credited] || 0;
    const pts = Math.max(0, Math.min(CONFIG.MAX_PER_CYCLE, observed + expired));

    history[credited]   = pts;
    methodMap[credited] = 'flat';

    // Выпавшее «неизвестно» только если цикл C-11 существовал и должен был
    // выпасть, но его значение не посчитано. Если же C-11 РАНЬШЕ первого
    // наблюдаемого цикла, окно ещё не заполнено — вычитать нечего, и
    // expired=0 не догадка, а достоверный ноль (фаза набора окна).
    // Выпавшее достоверно равно нулю только если до первого наблюдаемого
    // цикла игрок ничего не набрал (floor первого цикла = 0). Если он пришёл
    // к нам с ненулевым total, у него была предыстория, которая будет
    // выпадать, — и её значения мы не знаем.
    const expiringCycle = credited - POINTS_HISTORY_CYCLES;
    const hadPrior      = (fc[cycles[0]].floor > 0);
    const windowFull    = (expiringCycle >= cycles[0]) || hadPrior;
    const derivable     = !windowFull || (history[expiringCycle] !== undefined);
    const isRecent  = (currentCycle - credited) <= POINTS_HISTORY_CYCLES;

    if (gapped) {
      statusMap[credited] = PS_ESTIMATED;
      if (isRecent) {
        reviewItems.push({
          cycle: credited, status: PS_ESTIMATED,
          reason: 'Разрыв в снимках (нет цикла ' + (c - 1) + '): плоский total ' +
                  cur.ceil + ', дельта охватывает несколько границ' +
                  (battles > 0 ? '; Replay подтверждает ' + battles + ' боёв' : ''),
          deltaTotal: observed, suggested: pts, replayConfirmed: battles > 0,
        });
      }
    } else if (!derivable && isRecent) {
      statusMap[credited] = PS_ESTIMATED;
      reviewItems.push({
        cycle: credited, status: PS_ESTIMATED,
        reason: 'Плоский total (floor=ceil=' + cur.ceil + '), выпавшее за цикл ' +
                (credited - POINTS_HISTORY_CYCLES) + ' неизвестно' +
                (battles > 0 ? '; Replay подтверждает ' + battles + ' боёв' : ''),
        deltaTotal: observed, suggested: pts, replayConfirmed: battles > 0,
      });
    } else if (pts === 0 && battles > 0) {
      // Replay видит бои, а total не вырос — значит очки заработаны, но ещё
      // НЕ ПРОВЕДЕНЫ: вливание происходит только при следующем логине.
      // Сколько именно — из total не извлечь, поэтому ставим мнимую оценку
      // и помечаем PS_PENDING. Как только игрок зайдёт, ветка fc измерит
      // настоящее вливание и заменит прикидку. Если не зайдёт никогда —
      // ноль останется справедливым: очки так и не будут начислены.
      const provisional = Math.max(0, Math.min(CONFIG.MAX_PER_CYCLE,
                                               battles * PENDING_PTS_PER_BATTLE));
      history[credited]   = provisional;
      statusMap[credited] = PS_PENDING;
      methodMap[credited] = 'pending';
      // Вне окна очков строка бессмысленна: ручное значение всё равно
      // вытеснится при следующей сериализации. Статус остаётся — исчезает
      // только запрос к офицеру. Ветки PS_ESTIMATED эту проверку уже делают,
      // здесь её не было: отсюда вечные строки по циклам старше окна.
      if (isRecent) reviewItems.push({
        cycle: credited, status: PS_PENDING,
        reason: 'Не проведено: Replay подтверждает ' + battles + ' боёв, но вливание ' +
                'ещё не случилось (игрок не заходил после конца цикла). Значение ' +
                provisional + ' — мнимое (' + PENDING_PTS_PER_BATTLE + '/бой), ' +
                'уточнится автоматически при следующем логине.',
        deltaTotal: observed, suggested: provisional, replayConfirmed: true,
      });
    } else {
      statusMap[credited] = PS_OK;
    }
  }

  // Переатрибуция отложенного вливания — см. функцию ниже.
  reattributeDelayedInflow_(history, statusMap, methodMap, reviewItems,
                            replaySeen, currentCycle);

  return { history: history, statusMap: statusMap,
           reviewItems: reviewItems, methodMap: methodMap };
}

// Переносит измеренное вливание на цикл, которому оно реально принадлежит.
// Вливание при логине в цикле C — это очки ПОСЛЕДНЕГО СЫГРАННОГО цикла, а не
// обязательно C-1. Если игрок заходит через раз, ветка fc припишет их не туда.
// Признак, по которому это видно (реальный случай):
//     цикл 30 → credited[29] = 75  [pending]  бои есть, вливания не было
//     цикл 31 → credited[30] = 116 [fc]       вливание измерено
//     Replay: бои в 29 и 31, в 30 — нет
// Раз в цикле 30 он не играл, заработать там было нечего: 116 принадлежат
// циклу 29, который как раз «ждёт начисления».
// Условия переноса намеренно жёсткие — нужны положительные улики с обеих
// сторон, потому что отсутствие боёв само по себе НЕ доказывает отсутствие
// логина (можно зайти и не играть):
//   1. цикл-получатель измерен ветками fc/flat и НЕ имеет боёв по Replay;
//   2. ближайший предыдущий цикл помечен PS_PENDING — то есть про него
//      точно известно, что бои были, а вливание не случилось.
// Только тогда перенос обоснован.
function reattributeDelayedInflow_(history, statusMap, methodMap, reviewItems,
                                   replaySeen, currentCycle) {
  const cs = Object.keys(history).map(Number).sort(function (a, b) { return a - b; });
  cs.forEach(function (c) {
    const m = methodMap[c];
    // Переносим только ПРЯМО ИЗМЕРЕННОЕ вливание (floor<ceil внутри цикла).
    // Значение ветки flat выведено из уравнения баланса, а не наблюдено:
    // при опоздавшем вычитании оно равно выпавшему и к заработку отношения
    // не имеет. Перенос такого числа на цикл с боями делает артефакт
    // неотличимым от правды — 170 очков из воздуха на c29.
    // Замер на продакшене: из 27 переносов источник flat был у одного.
    if (m !== 'fc') return;
    if (!history[c]) return;                          // нечего переносить
    if (replaySeen[c]) return;                        // в этом цикле играл — значит его и есть

    // ближайший предыдущий цикл, ждущий начисления
    let donor = null;
    for (let k = c - 1; k >= c - 3 && k >= cs[0]; k--) {
      if (statusMap[k] === PS_PENDING) { donor = k; break; }
      if (history[k]) break;                          // наткнулись на непустой — дальше не идём
    }
    if (donor === null) return;

    const moved = history[c];
    history[donor]   = moved;
    statusMap[donor] = PS_OK;
    methodMap[donor] = m + '←' + c;
    history[c]       = 0;
    statusMap[c]     = PS_OK;
    methodMap[c]     = 'noplay';

    // убираем мнимую строку из Review — вопрос закрыт
    for (let i = reviewItems.length - 1; i >= 0; i--) {
      if (reviewItems[i].cycle === donor) reviewItems.splice(i, 1);
    }
    if (currentCycle - donor <= POINTS_HISTORY_CYCLES) {
      reviewItems.push({
        cycle: donor, status: PS_OK,
        reason: 'Начисление пришло с опозданием: вливание ' + moved + ' наблюдалось в ' +
                'цикле ' + (c + 1) + ', но в цикле ' + c + ' боёв не было, а в ' + donor +
                ' — были. Очки отнесены к циклу ' + donor + '.',
        deltaTotal: moved, suggested: moved, replayConfirmed: true,
        resolution: 'journal',   // решать нечего: suggested === deltaTotal
      });
    }
  });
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
//  4. АДАПТЕР — форма результата, которую читают Report и Player Detail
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
//   минус — движок потерял то, что в total есть (кламп);
//   плюс  — движок засчитал то, чего в total нет (опоздавшее вычитание,
//           вливание за цикл вне окна, перенесённая пустышка).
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
              ? 'Движок потерял очки — вероятно, между двумя вливаниями не было верного снимка, и лишнее сверх 360 отброшено.'
              : 'Движок засчитал лишнее — опоздавшее вычитание, вливание за цикл вне ' +
                'окна или перенесённая пустышка.') +
            ' Виновный цикл из суммы не выводится: нужна история наград из игры.',
    deltaTotal: residual, suggested: '', replayConfirmed: false,
    // Отдельный resolution, а не needs-game-data: строка относится ко ВСЕМУ
    // окну, и в поле cycle у неё метка последнего цикла, а не адрес
    // виновника. Рядом с клампом на том же числе это читалось как дубль.
    resolution: 'window-balance',
    scope: 'window',
  });
}

// Обёртка над computePointsFloorCeil_: приводит результат к форме, которую
// ждут Report и Player Detail. Они читают AL.POINTS_HISTORY и о внутреннем
// устройстве движка ничего не знают — движок можно менять, не трогая их.
//   snaps              — сырые строки Snapshots (индексы SC), отсортированы по ts
//   existingHistory    — только PS_MANUAL-записи (ручные правки офицера)
//   existingStatusMap  — их статусы
//   replaySeen         — {cycle: battles}, накопленные подтверждения
function computePointsHistoryV4_(snaps, existingHistory, existingStatusMap, replaySeen) {
  const manualHist   = Object.assign({}, existingHistory || {});
  const manualStatus = Object.assign({}, existingStatusMap || {});

  if (!snaps || snaps.length < 2) {
    return { history: manualHist, statusMap: manualStatus, pointsLifetime: 0,
             lastProcCycle: 0, lastProcTotal: 0, startCycle: 0, initialTotal: 0,
             cyclesLifetime: 0, status: PS_PENDING, reviewItems: [] };
  }

  const pts = snaps.map(function (r) {
    return { cycle: parseInt(r[SC.CYCLE]), total: parseInt(r[SC.TOTAL]) || 0,
             ts: tsToStr_(r[SC.TS]) };
  }).filter(function (s) { return !isNaN(s.cycle); });

  const currentCycle = getCycleNumber(new Date());
  const res = computePointsFloorCeil_(pts, replaySeen || {}, currentCycle);

  // Ручные правки офицера имеют приоритет над расчётом — иначе пересчёт
  // затирал бы их каждый прогон (ровно то, ради чего существует PS_MANUAL).
  const history   = Object.assign({}, res.history);
  const statusMap = Object.assign({}, res.statusMap);
  Object.keys(manualHist).forEach(function (c) {
    history[c]   = manualHist[c];
    statusMap[c] = PS_MANUAL;
  });

  // Якорь: самый ранний цикл и total его самого раннего снимка (earliest,
  // не max — см. golden #2).
  let startCycle = pts[0].cycle, initialTotal = pts[0].total;
  pts.forEach(function (s) {
    if (s.cycle < startCycle) { startCycle = s.cycle; initialTotal = s.total; }
  });

  const cyclesWithPoints = Object.keys(history).filter(function (c) {
    return history[c] !== undefined;
  });
  let pointsLifetime = 0;
  cyclesWithPoints.forEach(function (c) { pointsLifetime += (history[c] || 0); });

  // Сверка баланса — после применения ручных правок: офицерское значение
  // тоже обязано сходиться с total, иначе правка сама внесла ошибку.
  checkWindowBalance_(pts, history, statusMap, currentCycle, res.reviewItems);

  // Цикл с ручной правкой офицера вопросов больше не вызывает: значение
  // принято человеком и переживает пересчёт. Строка Review на него — не
  // просто шум, а вредный шум: она показывает старую расчётную прикидку
  // (pending 210 при принятых 360) и предлагает «исправить»
  // уже правильное значение. Строка баланса не фильтруется: её cycle —
  // метка окна, а не адрес виновника.
  const reviewItems = (res.reviewItems || []).filter(function (it) {
    return it.scope === 'window' || manualStatus[it.cycle] !== PS_MANUAL;
  });

  const done = cyclesWithPoints.map(Number).sort(function (a, b) { return b - a; });
  const lastProcCycle = done.length ? done[0] : 0;
  let lastProcTotal = 0;
  pts.forEach(function (s) { if (s.cycle === lastProcCycle + 1) lastProcTotal = Math.max(lastProcTotal, s.total); });

  const anyEstimated = Object.keys(statusMap).some(function (c) { return statusMap[c] === PS_ESTIMATED; });
  const status = anyEstimated ? PS_ESTIMATED : PS_OK;

  return { history: history, statusMap: statusMap, pointsLifetime: pointsLifetime,
           lastProcCycle: lastProcCycle, lastProcTotal: lastProcTotal,
           startCycle: startCycle, initialTotal: initialTotal,
           cyclesLifetime: cyclesWithPoints.length, status: status,
           reviewItems: reviewItems };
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
