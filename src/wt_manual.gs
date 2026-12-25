// ═══════════════════════════════════════════════════════════════
// WT CLAN TRACKER — wt_manual.gs
// Инструменты, которые запускает человек из редактора: диагностика,
// ремонт данных, проверка внешних сервисов, окно ручной правки цикла.
// ═══════════════════════════════════════════════════════════════
// Триггеры сюда не ходят; продакшен-код зовёт только окно ручной правки
// цикла (manualFixDialog, пункт меню). Остальные имена отсюда не должны
// встречаться в других файлах и в списке триггеров.
//
//   1. Диагностика — только читает
//   2. Ремонт и ручные правки — ПИШУТ В ТАБЛИЦУ
//   3. Проверка внешних сервисов
//
// Разделы 2 и 3 меняют данные или расходуют кредиты прокси. Часть функций
// имеет собственный флаг подтверждения, часть — нет: смотреть описание
// каждой перед запуском.
// ═══════════════════════════════════════════════════════════════
// Параметры инструментов. В публичной копии пусты — впиши своё перед запуском;
// если пусто, инструмент пишет об этом в лог и ничего не делает.
//   GAME_REFS    — эталоны из окна «Активность — ник» в игре, формат
//                  { 'ник': { цикл: очки, ... }, ... }; нужен только
//                  verifyAgainstGameRefs. Награда датируется концом цикла.
//   MANUAL_NICKS — ники для инструментов, которые смотрят нескольких игроков.
//   MANUAL_NICK  — ник для инструментов, которые смотрят одного игрока.
// manuallyCreditCycles и insertManualSnapshotRows хранят ник и данные у себя
// в теле: там стоит пример, его нужно заменить.
const GAME_REFS    = {};
const MANUAL_NICKS = [];
const MANUAL_NICK  = '';
// ╔══════════════════════════════════════════════════════════════╗
// ║  1. ДИАГНОСТИКА — ТОЛЬКО ЧИТАЕТ                              ║
// ╚══════════════════════════════════════════════════════════════╝
// Запускать можно в любой момент: ни одна не пишет в таблицу.
/** Пишет в журнал расход лимита ячеек файла и сетку каждого листа. */
function reportSpreadsheetCellUsage() {
  const ss = SpreadsheetApp.getActiveSpreadsheet();
  // Лимит расходует выделенная сетка, в том числе пустые и скрытые листы.
  const sheets = ss.getSheets().map(function (sh) {
    const rows = sh.getMaxRows(), columns = sh.getMaxColumns();
    return { name: sh.getName(), rows: rows, columns: columns, cells: rows * columns };
  }).sort(function (a, b) { return b.cells - a.cells || a.name.localeCompare(b.name); });
  const cells = sheets.reduce(function (sum, sh) { return sum + sh.cells; }, 0);
  const limit = CONFIG.SPREADSHEET_CELL_LIMIT;
  const result = {
    timestampUtc: new Date().toISOString(),
    spreadsheetId: ss.getId(),
    title: ss.getName(),
    sheets: sheets,
    cells: cells,
    limitCells: limit,
    percent: cells / limit * 100,
    remainingCells: limit - cells,
  };
  Logger.log('Ячейки: ' + cells + ' / ' + limit + ' (' + result.percent.toFixed(3) +
    '%), свободно ' + result.remainingCells + ', листов ' + sheets.length);
  sheets.forEach(function (sh) {
    Logger.log(sh.name + ': ' + sh.rows + ' × ' + sh.columns + ' = ' + sh.cells);
  });
  Logger.log('cell_usage ' + JSON.stringify(result));
  return result;
}

// Сверка кэша points_by_cycle с историей наград из игры.
//
// Эталоны собираются вручную из окна «Активность — ник» и кладутся в
// GAME_REFS в начале файла. Копия вне таблицы устаревает: обновлять обе
// разом, иначе сверка начнёт врать в ту сторону, которую труднее заметить.
//
// Сравниваются только циклы ВНУТРИ окна: кэш обрезан POINTS_HISTORY_CYCLES,
// и отсутствие старого цикла — не расхождение, а устройство хранения.
// Циклы со статусом pending исключены осознанно: заработанное-но-не-
// проведённое в total отсутствует по построению (knowledge.md §8, п. 1), и в
// игровой истории наград его тоже нет.
function verifyAgainstGameRefs() {
  if (!Object.keys(GAME_REFS).length) {
    Logger.log('GAME_REFS пуст — впиши эталоны в начале wt_manual.gs.');
    return;
  }
  const ss   = SpreadsheetApp.getActiveSpreadsheet();
  const sh   = ss.getSheetByName(SHEETS.ACTIVITY_LOG);
  const lr   = sh.getLastRow();
  if (lr < 2) { Logger.log('Activity Log пуст'); return; }
  const data = sh.getRange(2, 1, lr - 1, AL_COLS).getValues();
  const byNick = {};
  data.forEach(function (r) { byNick[r[AL.NICK]] = r; });
  const current = getCycleNumber(new Date());
  const oldest  = current - POINTS_HISTORY_CYCLES;
  let compared = 0, ok = 0;
  const diffs = [], absent = [], outside = [];
  Object.keys(GAME_REFS).forEach(function (nick) {
    const row = byNick[nick];
    if (!row) { absent.push(nick); return; }
    const hist = decodePointsHistory_(sanitizePointsHistory_(row[AL.POINTS_HISTORY]));
    const stat = decodeCycleStatus_(row[AL.POINTS_CYCLE_STATUS] || '');
    Object.keys(GAME_REFS[nick]).forEach(function (cs) {
      const c = parseInt(cs);
      if (c < oldest || c >= current) { outside.push(nick + ' c' + c); return; }
      const want = GAME_REFS[nick][c];
      const got  = hist[c];
      const st   = stat[c] || '';
      if (st === PS_PENDING) return;
      compared++;
      if (got === want) { ok++; return; }
      diffs.push({ nick: nick, cycle: c, game: want,
                   engine: (got === undefined ? '(нет)' : got), status: st });
    });
  });
  Logger.log('СВЕРКА С ИГРОЙ — цикл ' + current + ', окно c' + oldest + '..c' + (current - 1));
  Logger.log('════════════════════════════════════════');
  Logger.log('сошлось ' + ok + ' из ' + compared +
             (compared ? ' (' + Math.round(ok / compared * 1000) / 10 + '%)' : ''));
  if (diffs.length) {
    Logger.log('');
    Logger.log('РАСХОЖДЕНИЯ (' + diffs.length + '):');
    diffs.sort(function (a, b) { return a.nick < b.nick ? -1 : 1; });
    diffs.forEach(function (d) {
      Logger.log('  ' + d.nick + ' c' + d.cycle + ': игра ' + d.game +
                 ' / движок ' + d.engine + (d.status ? '  [' + d.status + ']' : ''));
    });
    Logger.log('');
    Logger.log('Расхождение — это либо ошибка движка, либо устаревший эталон.');
    Logger.log('Проверять в таком порядке: сначала свежесть эталона в references.md,');
    Logger.log('потом строку игрока в Points Review, и только потом код.');
  }
  if (absent.length) {
    Logger.log('');
    Logger.log('нет строки в Activity Log (' + absent.length + '): ' + absent.join(', '));
  }
  Logger.log('вне окна, не сверялись: ' + outside.length + ' цикло-значений');
  return { compared: compared, ok: ok, diffs: diffs };
}
/**
 * Разовая самопроверка схемы после Этапа 0. Ничего не пишет.
 */
function verifySchemaStage0() {
  const ss = SpreadsheetApp.getActiveSpreadsheet();
  let problems = 0;
  // Число колонок НЕ хардкодим — оно выводится из схемы и растёт при
  // добавлении колонок. Проверяем то, что действительно должно держаться:
  // (1) индексы существующих колонок не сдвинулись — в таблице уже лежат
  //     данные по этим позициям; (2) ширина листа не меньше схемы.
  Logger.log('AL_COLS = ' + AL_COLS + ', SC_COLS = ' + SC_COLS);
  const expect = {
    NICK: 0, ID: 1, MISSIONS: 2, PLAYTIME: 3, UPDATED: 4, SEEN: 5, STATUS: 6,
    C0: 7, C1: 8, C2: 9, SPEC: 10, LAST_REPLAY_ID: 11, REPLAY_BATTLES: 12,
    POINTS_HISTORY: 14, POINTS_LIFETIME: 15, LAST_PROC_CYCLE: 16,
    LAST_PROC_TOTAL: 17, POINTS_STATUS: 18, POINTS_CYCLE_STATUS: 19,
    START_CYCLE: 20, INITIAL_TOTAL: 21, CYCLES_LIFETIME: 22, ON_VACATION: 23,
  };
  Object.keys(expect).forEach(function (k) {
    if (AL[k] !== expect[k]) {
      Logger.log('❌ AL.' + k + ' = ' + AL[k] + ', ожидалось ' + expect[k] +
                 ' — существующие колонки НЕЛЬЗЯ переставлять');
      problems++;
    }
  });
  const scExpect = { TS: 0, CYCLE: 1, NICK: 2, TOTAL: 3, ROLE: 4, JOIN: 5, RATING: 6 };
  Object.keys(scExpect).forEach(function (k) {
    if (SC[k] !== scExpect[k]) { Logger.log('❌ SC.' + k + ' сдвинулся'); problems++; }
  });
  const alSh = ss.getSheetByName(SHEETS.ACTIVITY_LOG);
  if (alSh) {
    const w = alSh.getMaxColumns();
    Logger.log('Activity Log ширина: ' + w + ' (нужно ≥ ' + AL_COLS + ')');
    if (w < AL_COLS) {
      Logger.log('❌ лист уже схемы — запустите migrateActivityLogToV4()');
      problems++;
    }
  }
  const snSh = ss.getSheetByName(SHEETS.SNAPSHOTS);
  if (snSh) {
    const w = snSh.getMaxColumns();
    Logger.log('Snapshots ширина: ' + w + ' (нужно ≥ ' + SC_COLS + ')');
    if (w < SC_COLS) { Logger.log('❌ лист Snapshots уже схемы'); problems++; }
  }
  if (newRow_(AL_COLS).length !== AL_COLS) { Logger.log('❌ newRow_ сломан'); problems++; }
  Logger.log(problems === 0
    ? '✅ Схема согласована — можно деплоить.'
    : '❌ Проблем: ' + problems);
}
/**
 * COMPREHENSIVE AUDIT: for each target nick, dumps and cross-checks every
 * layer of the pipeline so we can see EXACTLY where cached/displayed data
 * diverges from a from-scratch recomputation — without writing anything.
 *
 * Layers compared:
 *   1. Raw Snapshots (cycle → max total), sorted
 *   2. Cached Activity Log fields (start_cycle, initial_total, last_proc_cycle,
 *      points_history, cycles_lifetime, status)
 *   3. FRESH recompute via computePointsHistoryV4_(snaps, {}, {}, replaySeen) — i.e.
 *      what the engine calculates RIGHT NOW from raw Snapshots alone, totally
 *      ignoring whatever is cached in Activity Log
 *   4. Side-by-side: cached history vs fresh history for the last 6 cycles
 *   5. What 📊 Report's c0/c1/c2 extraction (rebuildReport_ logic, replicated
 *      here exactly) would show using EACH of the two histories — this
 *      isolates whether a mismatch is a STALE CACHE (fresh recompute matches
 *      what officer expects, cached doesn't → just re-run "Пересчёт очков")
 *      vs a REAL ENGINE BUG (fresh recompute itself is wrong too).
 *
 * Nothing here writes to any sheet. Safe to run anytime.
 */
function auditPlayersDeep() {
  const TARGET_NICKS = MANUAL_NICKS;   // например, из списка конфликтов Points Review
  if (!TARGET_NICKS.length) { Logger.log('MANUAL_NICKS пуст — впиши ники в начале wt_manual.gs.'); return; }
  const ss     = SpreadsheetApp.getActiveSpreadsheet();
  const alSh   = ss.getSheetByName(SHEETS.ACTIVITY_LOG);
  const allSnaps = snapshotHistoryRows_(ss);
  const alLR = alSh.getLastRow();
  const alData = alLR > 1 ? alSh.getRange(2, 1, alLR-1, AL_COLS).getValues() : [];
  const alByNick = {};
  alData.forEach(r => { alByNick[r[AL.NICK]] = r; });
  // Determine currentCycle the same way rebuildReport_ does — from the
  // latest snapshot's own cycle value, not wall-clock time. Sort explicitly —
  // Set() alone only preserves physical row order, not chronological order.
  const timestamps = [...new Set(allSnaps.map(r => tsToStr_(r[SC.TS])))].sort();
  const latestTs   = timestamps[timestamps.length - 1];
  const currentRows = allSnaps.filter(r => tsToStr_(r[SC.TS]) === latestTs);
  const currentCycle = currentRows.length > 0
    ? currentRows[0][SC.CYCLE]
    : getCycleNumber(new Date());
  Logger.log('════════════════════════════════════════');
  Logger.log('AUDIT — currentCycle (as Report видит) = ' + currentCycle);
  Logger.log('════════════════════════════════════════');
  // Replicates rebuildReport_'s exact c0/c1/c2/c3 extraction logic from a
  // given points_history object, so we can apply it to BOTH cached and fresh.
  function extractRecent_(ptsHist) {
    const completed = Object.keys(ptsHist).map(Number)
      .filter(c => c < currentCycle)
      .sort((a,b) => b-a);
    return {
      cycles: completed.length,
      c0: completed.length >= 1 ? ptsHist[completed[0]] : null,
      c1: completed.length >= 2 ? ptsHist[completed[1]] : null,
      c2: completed.length >= 3 ? ptsHist[completed[2]] : null,
      c3: completed.length >= 4 ? ptsHist[completed[3]] : null,
    };
  }
  TARGET_NICKS.forEach(nick => {
    Logger.log('\n──────────────────────────────────────');
    Logger.log('🔍 ' + nick);
    Logger.log('──────────────────────────────────────');
    // 1. Raw Snapshots
    const snaps = allSnaps.filter(r => r[SC.NICK] === nick);
    if (!snaps.length) {
      Logger.log('❌ Нет строк в Snapshots вообще.');
      return;
    }
    const byCycle = {};
    snaps.forEach(r => {
      const c = parseInt(r[SC.CYCLE]), t = parseInt(r[SC.TOTAL]) || 0;
      if (byCycle[c] === undefined || t > byCycle[c]) byCycle[c] = t;
    });
    const cycles = Object.keys(byCycle).map(Number).sort((a,b) => a-b);
    Logger.log('1. Snapshots: ' + snaps.length + ' строк, циклы ' +
               cycles[0] + '–' + cycles[cycles.length-1] + ' (' + cycles.length + ' уникальных)');
    Logger.log('   По циклам: ' + cycles.map(c => c + ':' + byCycle[c]).join(', '));
    // 2. Cached AL fields
    const al = alByNick[nick];
    if (!al) {
      Logger.log('2. ❌ Строки в Activity Log НЕТ.');
      return;
    }
    const cachedHist = decodePointsHistory_(al[AL.POINTS_HISTORY]);
    Logger.log('2. Activity Log (кэш):');
    Logger.log('   status=' + al[AL.STATUS] + ', startCycle=' + al[AL.START_CYCLE] +
               ', initialTotal=' + al[AL.INITIAL_TOTAL] + ', lastProcCycle=' + al[AL.LAST_PROC_CYCLE] +
               ', cyclesLifetime=' + al[AL.CYCLES_LIFETIME]);
    Logger.log('   points_history (raw): ' + (al[AL.POINTS_HISTORY] || '(пусто)'));
    // 3. Свежий пересчёт — кэш points_history игнорируется полностью, считаем
    //    боевым ядром floorceil. Replay берём из строки AL: без него ветка
    //    pending не сработает, и «свежий» разошёлся бы с продакшеном там, где
    //    расхождения нет — инструмент показывал бы ложную тревогу.
    const replaySeenFresh = Object.assign(
      decodeReplayBattlesSafe_(al[AL.REPLAY_BATTLES]),
      decodeReplayBattlesSafe_(al[AL.REPLAY_SEEN_CYCLES]));
    const fresh = computePointsHistoryV4_(snaps, {}, {}, replaySeenFresh);
    Logger.log('3. Свежий пересчёт (игнорируя кэш):');
    Logger.log('   startCycle=' + fresh.startCycle + ', initialTotal=' + fresh.initialTotal +
               ', lastProcCycle=' + fresh.lastProcCycle + ', cyclesLifetime=' + fresh.cyclesLifetime +
               ', status=' + fresh.status);
    Logger.log('   history: ' + JSON.stringify(fresh.history));
    if (fresh.reviewItems.length) {
      Logger.log('   ⚠️ review items: ' + JSON.stringify(fresh.reviewItems));
    }
    // 4. Side-by-side last 6 cycles
    Logger.log('4. Сравнение по циклам (кэш vs свежий пересчёт):');
    const allCyclesSeen = new Set([...Object.keys(cachedHist), ...Object.keys(fresh.history)].map(Number));
    const sortedCyclesSeen = Array.from(allCyclesSeen).sort((a,b) => b-a).slice(0, 6);
    sortedCyclesSeen.forEach(c => {
      const cached = cachedHist[c] !== undefined ? cachedHist[c] : '—';
      const freshV = fresh.history[c] !== undefined ? fresh.history[c] : '—';
      const flag   = (cached !== freshV) ? '  ⚠️ РАСХОЖДЕНИЕ' : '';
      Logger.log('   cycle ' + c + ': кэш=' + cached + ', свежий=' + freshV + flag);
    });
    // 5. What Report's c0/c1/c2 would show for each
    const fromCached = extractRecent_(cachedHist);
    const fromFresh  = extractRecent_(fresh.history);
    Logger.log('5. Что покажет отчёт (пр-3/пр-2/пр-1, cycles):');
    Logger.log('   из кэша:   c2=' + fromCached.c2 + ', c1=' + fromCached.c1 + ', c0=' + fromCached.c0 +
               ', cycles=' + fromCached.cycles);
    Logger.log('   из свежего: c2=' + fromFresh.c2 + ', c1=' + fromFresh.c1 + ', c0=' + fromFresh.c0 +
               ', cycles=' + fromFresh.cycles);
    if (fromCached.c0 !== fromFresh.c0 || fromCached.c1 !== fromFresh.c1 ||
        fromCached.c2 !== fromFresh.c2 || fromCached.c3 !== fromFresh.c3) {
      Logger.log('   🔴 ВЫВОД: пр-3/пр-2/пр-1 РАСХОДЯТСЯ — нужен runPointsRecalculation() ' +
                 'или это указывает на баг в самой формуле (если свежий расчёт тоже выглядит неверно).');
    } else if (fromCached.cycles !== fromFresh.cycles) {
      Logger.log('   ℹ️ Значения пр-3/пр-2/пр-1 совпадают; "cycles" отличается (' +
                 fromCached.cycles + ' vs ' + fromFresh.cycles + ') — это ОЖИДАЕМО: кэш ' +
                 'урезан до ' + POINTS_HISTORY_CYCLES + ' циклов по дизайну, свежий расчёт не урезан. Не баг.');
    } else {
      Logger.log('   ✅ Кэш и свежий расчёт совпадают полностью — данные консистентны сейчас.');
    }
  });
  Logger.log('\n════════════════════════════════════════');
  Logger.log('✅ Аудит завершён. Ничего не записано в таблицы.');
  Logger.log('════════════════════════════════════════');
}
function floorCeilAudit() {
  const NICK = MANUAL_NICK;
  if (!NICK) { Logger.log('MANUAL_NICK пуст — впиши ник в начале wt_manual.gs.'); return; }
  const ss = SpreadsheetApp.getActiveSpreadsheet();
  const snaps = snapshotHistoryRows_(ss, { nick: NICK });
  // Группируем по циклу, ИГНОРИРУЯ первый час после границы (стейл-зона)
  const byCycle = {};
  snaps.forEach(r => {
    const c = parseInt(r[SC.CYCLE]);
    const t = parseInt(r[SC.TOTAL])||0;
    const ts = new Date(tsToStr_(r[SC.TS]));
    // час от начала цикла C
    const {start} = getCycleDates_(c);
    const hoursIntoCycle = (ts.getTime() - start.getTime()) / 3600000;
    const isStale = hoursIntoCycle < 1; // первый час — игнор
    if (!byCycle[c]) byCycle[c] = {floor: Infinity, ceil: -Infinity, n: 0, staleN: 0};
    if (isStale) { byCycle[c].staleN++; return; }
    byCycle[c].n++;
    if (t < byCycle[c].floor) byCycle[c].floor = t;
    if (t > byCycle[c].ceil)  byCycle[c].ceil  = t;
  });
  const game = {20:349,21:360,22:360,23:360,24:289,25:280,26:313,27:107,28:62,29:137,30:233};
  Logger.log('cycle | floor  ceil  | ceil-floor | игра(C-1) | снимков(стейл)');
  Object.keys(byCycle).map(Number).sort((a,b)=>a-b).forEach(c => {
    const b = byCycle[c];
    if (b.n === 0) { Logger.log('cycle '+c+': ТОЛЬКО стейл-снимки ('+b.staleN+'), нет надёжных'); return; }
    const delta = b.ceil - b.floor;
    const g = game[c-1] !== undefined ? game[c-1] : '—'; // ceil-floor цикла C = очки за C-1
    const flag = (g !== '—' && Math.abs(delta - g) > 15) ? ' ⚠️' : (g !== '—' ? ' ✓' : '');
    Logger.log('cycle '+c+': floor='+b.floor+' ceil='+b.ceil+' | Δ='+delta+
               ' | игра[C-1]='+g+flag+' | n='+b.n+'(стейл '+b.staleN+')');
  });
}
/**
 * ЭТАП 0 — валидация плана правок Points Review. READ-ONLY.
 *
 * Ничего не пишет: ни в листы, ни в Activity Log. Только Logger.
 *
 * Повторяет цикл runPointsRecalculation один в один — тот же отбор снимков,
 * тот же replaySeen, та же боевая computePointsHistoryV4_ — и отвечает на три
 * вопроса, ради которых план ждёт данных:
 *
 *   1. сколько строк Review закрывает каждое правило и сколько остаётся;
 *   2. где кламп ceil-floor > MAX_PER_CYCLE реально теряет очки;
 *   3. выдерживает ли правило passed-by проверку глазами.
 *
 * Движок здесь не воспроизводится — он вызывается. Поэтому расхождение
 * между этой проверкой и продакшеном структурно невозможно.
 */
function validateReviewPlan() {
  const ss      = SpreadsheetApp.getActiveSpreadsheet();
  const alogSh  = ss.getSheetByName(SHEETS.ACTIVITY_LOG);
  const alogLR  = alogSh.getLastRow();
  const allSnaps = snapshotHistoryRows_(ss);
  if (!allSnaps.length || alogLR <= 1) { Logger.log('нет данных'); return; }
  const alogData = alogSh.getRange(2, 1, alogLR - 1, AL_COLS).getValues();
  const roster   = {};
  getLatestNicks_(ss).forEach(function (n) { roster[n] = true; });
  const currentCycle = getCycleNumber(new Date());
  // Снимки по никам одним проходом: filter внутри цикла по игрокам давал бы
  // O(n·m) на 8k строк и 122 игроках.
  const snapsByNick = {};
  allSnaps.forEach(function (r) {
    const n = r[SC.NICK];
    if (!snapsByNick[n]) snapsByNick[n] = [];
    snapsByNick[n].push(r);
  });
  const tally  = { open: 0, stale: 0, left: 0, passedBy: 0, journal: 0, needsGame: 0 };
  const clamps = [], passed = [], open = [];
  alogData.forEach(function (alRow) {
    const nick  = alRow[AL.NICK];
    const snaps = (snapsByNick[nick] || []).sort(function (a, b) {
      return tsToStr_(a[SC.TS]).localeCompare(tsToStr_(b[SC.TS]));
    });
    if (snaps.length < 2) return;
    const existingHist    = decodePointsHistory_(sanitizePointsHistory_(alRow[AL.POINTS_HISTORY]));
    const existingStatMap = decodeCycleStatus_(alRow[AL.POINTS_CYCLE_STATUS] || '');
    const manualHistory   = {}, manualStatusMap = {};
    Object.keys(existingStatMap).forEach(function (c) {
      if (existingStatMap[c] === PS_MANUAL && existingHist[c] !== undefined) {
        manualHistory[parseInt(c)]   = existingHist[parseInt(c)];
        manualStatusMap[parseInt(c)] = PS_MANUAL;
      }
    });
    const replaySeen = Object.assign(
      decodeReplayBattlesSafe_(alRow[AL.REPLAY_BATTLES]),
      decodeReplayBattlesSafe_(alRow[AL.REPLAY_SEEN_CYCLES]));
    const pts = snaps.map(function (r) {
      return { cycle: parseInt(r[SC.CYCLE]), total: parseInt(r[SC.TOTAL]) || 0,
               ts: tsToStr_(r[SC.TS]) };
    }).filter(function (s) { return !isNaN(s.cycle); });
    const res = computePointsFloorCeil_(pts, replaySeen, currentCycle);
    const fc  = buildFloorCeil_(pts);
    Object.keys(fc).map(Number).forEach(function (c) {
      const span = fc[c].ceil - fc[c].floor;
      if (span > CONFIG.MAX_PER_CYCLE && (c - 1) < currentCycle) {
        clamps.push(nick + ' c' + (c - 1) + ': span=' + span +
                    ' потеряно ' + (span - CONFIG.MAX_PER_CYCLE));
      }
    });
    // Последний цикл с прямым измерением вливания — опора правила passed-by.
    let lastFc = null;
    Object.keys(res.statusMap).map(Number).sort(function (a, b) { return a - b; })
      .forEach(function (c) { if ((res.methodMap || {})[c] === 'fc') lastFc = c; });
    (res.reviewItems || []).forEach(function (it) {
      const stale = (currentCycle - it.cycle) > POINTS_HISTORY_CYCLES;
      if (it.status === PS_OK)                      { tally.journal++;  return; }
      if (stale)                                    { tally.stale++;    return; }
      if (!roster[nick])                            { tally.left++;     return; }
      if (it.status === PS_PENDING && lastFc !== null && lastFc > it.cycle + 3) {
        tally.passedBy++;
        passed.push(nick + ' c' + it.cycle + ' → позднее fc на c' + lastFc);
        return;
      }
      if (it.status === PS_ESTIMATED && String(it.reason).indexOf('выпавшее') >= 0) {
        tally.needsGame++;
        open.push(nick + ' c' + it.cycle + ' [нужна история наград]');
        return;
      }
      tally.open++;
      open.push(nick + ' c' + it.cycle + ' [' + it.status + '] ' + it.suggested);
    });
  });
  Logger.log('─── ЭТАП 0. цикл ' + currentCycle + ', ростер ' + Object.keys(roster).length);
  Logger.log('всего строк Review: ' +
    (tally.open + tally.stale + tally.left + tally.passedBy + tally.journal + tally.needsGame));
  Logger.log('закрывается: stale=' + tally.stale + ' left=' + tally.left +
             ' passed-by=' + tally.passedBy + ' journal=' + tally.journal);
  Logger.log('остаётся открытыми: ' + tally.open + ' + нужна игра: ' + tally.needsGame);
  Logger.log('\n─── КЛАМПЫ (' + clamps.length + ')\n' + clamps.join('\n'));
  Logger.log('\n─── PASSED-BY (' + passed.length + ')\n' + passed.join('\n'));
  Logger.log('\n─── ОСТАЮТСЯ В ЛИСТЕ (' + open.length + ')\n' + open.join('\n'));
}
function probePassedBy() {
  const nick = MANUAL_NICK;
  if (!nick) { Logger.log('MANUAL_NICK пуст — впиши ник в начале wt_manual.gs.'); return; }
  const ss = SpreadsheetApp.getActiveSpreadsheet();
  const snaps = snapshotHistoryRows_(ss, { nick });
  const pts = snaps.map(function (r) {
    return { cycle: parseInt(r[SC.CYCLE]), total: parseInt(r[SC.TOTAL]) || 0,
             ts: tsToStr_(r[SC.TS]) };
  }).filter(function (s) { return !isNaN(s.cycle); });
  const fc  = buildFloorCeil_(pts);
  const res = computePointsFloorCeil_(pts, {}, getCycleNumber(new Date()));
  Logger.log('methodMap есть: ' + !!res.methodMap);
  Object.keys(fc).map(Number).sort(function (a, b) { return a - b; }).forEach(function (c) {
    Logger.log('c' + c + ' floor=' + fc[c].floor + ' ceil=' + fc[c].ceil +
               '  → credited c' + (c - 1) +
               ' pts=' + res.history[c - 1] +
               ' method=' + (res.methodMap || {})[c - 1] +
               ' status=' + res.statusMap[c - 1]);
  });
}
/**
 * Validates whether the new 01:00 snapshot checkpoint (see setupTriggers_,
 * plan item 1а) is early enough for Gaijin's backend to have registered
 * cycle-boundary expiry, or whether it's STILL catching a stale pre-expiry
 * value (same failure mode we found with the old 00:05 trigger — three
 * players all showed a same-cycle drop 6h AFTER the boundary, meaning the
 * boundary-adjacent read was stale).
 *
 * Picks the 5 highest-K.эфф players (highest efficiency = most likely to
 * have a genuinely full, actively-decaying window, so an expiry event is
 * expected and its absence is meaningful) from the Report sheet, compares
 * their 23:50 → 01:00 snapshot pair around the most recent boundary, and
 * flags whether the expected drop is visible yet.
 *
 * Also fetches each player's most recent replay (best-effort — gracefully
 * reports "no response" rather than failing, since Replay API coverage is
 * never guaranteed) to show when they last actually played, for context.
 *
 * Two-step: Step 1 (CONFIRM_QUARANTINE=false) only reports findings. Step 2
 * (CONFIRM_QUARANTINE=true) moves any flagged-stale 01:00 rows to a
 * "🗄 Snapshot Quarantine" sheet (created if needed) instead of deleting them
 * outright — kept in case they're useful later, never lost.
 */
function validateBoundarySnapshotTiming() {
  const CONFIRM_QUARANTINE = false; // ← flip to true after reviewing the log, then re-run
  manualSnapshotRepair_(CONFIRM_QUARANTINE, () => checkBoundarySnapshotTiming_(CONFIRM_QUARANTINE));
}

function checkBoundarySnapshotTiming_(confirmQuarantine) {
  const ss = SpreadsheetApp.getActiveSpreadsheet();
  const repSh = ss.getSheetByName(SHEETS.REPORT);
  const repLR = repSh.getLastRow();
  if (repLR <= 5) { Logger.log('Report пуст — нечего анализировать.'); return; }
  // Report layout: row 5 = header, data from row 6. Ник=col3, K.эфф=col12(text "NN%").
  const repData = repSh.getRange(6, 1, repLR - 5, 12).getValues();
  const ranked = repData
    .map(r => ({ nick: r[2], keffStr: r[11] }))
    .filter(p => p.nick && /^\d+%$/.test(String(p.keffStr).trim()))
    .map(p => ({ nick: p.nick, keff: parseInt(p.keffStr) }))
    .sort((a, b) => b.keff - a.keff)
    .slice(0, 5);
  if (!ranked.length) {
    Logger.log('Не нашлось игроков с числовым K.эфф в отчёте.');
    return;
  }
  Logger.log('Топ-5 по K.эфф: ' + ranked.map(p => p.nick + '(' + p.keff + '%)').join(', '));
  const snapSh = ss.getSheetByName(SHEETS.SNAPSHOTS);
  const allSnaps = snapshotHistoryRows_(ss, { nicks: ranked.map(p => p.nick) });
  const toQuarantine = [];
  ranked.forEach(p => {
    Logger.log('\n──────────────────────────────────────');
    Logger.log('🔍 ' + p.nick + ' (K.эфф=' + p.keff + '%)');
    Logger.log('──────────────────────────────────────');
    const playerSnaps = allSnaps.filter(r => r[SC.NICK] === p.nick)
      .sort((a, b) => tsToStr_(b[SC.TS]).localeCompare(tsToStr_(a[SC.TS]))); // newest first
    // Find the most recent 01:00-ish row and the 23:50-ish row immediately before it in time
    const row0100 = playerSnaps.find(r => tsToStr_(r[SC.TS]).substring(11, 13) === '01');
    const row2350 = playerSnaps.find(r =>
      tsToStr_(r[SC.TS]).substring(11, 16) >= '23:45' && tsToStr_(r[SC.TS]).substring(11, 16) <= '23:59');
    if (!row0100 || !row2350) {
      Logger.log('⚠️ Нет обеих контрольных точек (23:50 и 01:00) в данных ещё — рано проверять, накопится после деплоя нового расписания.');
      return;
    }
    const t2350 = parseInt(row2350[SC.TOTAL]) || 0;
    const t0100 = parseInt(row0100[SC.TOTAL]) || 0;
    Logger.log('23:50 (' + tsToStr_(row2350[SC.TS]) + '): total=' + t2350 + ', cycle=' + row2350[SC.CYCLE]);
    Logger.log('01:00 (' + tsToStr_(row0100[SC.TS]) + '): total=' + t0100 + ', cycle=' + row0100[SC.CYCLE]);
    if (t0100 < t2350) {
      Logger.log('✅ Падение уже зарегистрировано к 01:00 — данные свежие, ' + row0100[SC.CYCLE] + ' цикл ОК.');
    } else {
      Logger.log('🔴 Падения ЕЩЁ НЕТ к 01:00 (total не упал) — подозрение на устаревшее значение (тот же паттерн что и с 00:05).');
      toQuarantine.push(row0100);
    }
    // Best-effort replay lookup — never fails the whole function
    try {
      const result = fetchReplaysForPlayer_(p.nick, 1, 1);
      if (result.ok && result.items.length) {
        const lastBattle = new Date(result.items[0].startTime * 1000);
        Logger.log('Последний бой (Replay API): ' + fmtTs_(lastBattle));
      } else {
        Logger.log('Replay API: нет ответа / нет боёв (' + (result.error || 'unknown') + ')');
      }
    } catch (e) {
      Logger.log('Replay API: ошибка запроса — ' + e + ' (не блокирует остальной анализ)');
    }
  });
  if (!toQuarantine.length) {
    Logger.log('\n✅ Все проверенные 01:00-снимки выглядят надёжно — карантин не требуется.');
    return;
  }
  Logger.log('\n🔴 Подозрительных 01:00-строк: ' + toQuarantine.length);
  if (!confirmQuarantine) {
    Logger.log('ℹ️ Это был dry-run (CONFIRM_QUARANTINE=false) — ничего не перемещено.');
    Logger.log('   Поставь CONFIRM_QUARANTINE=true и запусти снова, чтобы перенести их в карантин.');
    return;
  }
  if (toQuarantine.some(r => snapshotArchiveMayContain_(snapshotArchiveTsMs_(r[SC.TS])))) {
    Logger.log('Сначала восстанови архив в Snapshots, затем повтори карантин этих снимков.');
    return;
  }
  // Холодные строки участвуют только в диагностике: переписываем рабочий лист.
  const hot = snapshotArchiveHotRows_(ss);
  let qSh = ss.getSheetByName('🗄 Snapshot Quarantine');
  if (!qSh) {
    qSh = ss.insertSheet('🗄 Snapshot Quarantine');
    qSh.appendRow(['ts','cycle','nick','total','role','join','rating','quarantined_at']);
    qSh.getRange(1,1,1,8).setFontWeight('bold').setBackground('#7f7f7f').setFontColor('#ffffff');
    qSh.setFrozenRows(1);
  }
  const now = fmtTs_(new Date());
  qSh.getRange(qSh.getLastRow()+1, 1, toQuarantine.length, 7).setValues(toQuarantine);
  qSh.getRange(qSh.getLastRow()-toQuarantine.length+1, 8, toQuarantine.length, 1)
    .setValue(now);
  SpreadsheetApp.flush();
  const quarantinedSet = new Set(toQuarantine.map(r => tsToStr_(r[SC.TS]) + '|' + r[SC.NICK]));
  const remaining = hot.filter(r => !quarantinedSet.has(tsToStr_(r[SC.TS]) + '|' + r[SC.NICK]));
  if (remaining.length) snapSh.getRange(2, 1, remaining.length, SC_COLS).setValues(remaining);
  if (remaining.length < hot.length) {
    snapSh.getRange(remaining.length + 2, 1, hot.length - remaining.length, SC_COLS).clearContent();
  }
  Logger.log('✅ Перенесено в карантин: ' + toQuarantine.length + ' строк. Живой Snapshots очищен от них.');
}
/**
 * Identifies sheets that current code neither reads from nor writes to —
 * most likely leftovers from an older tracker version/schema. Shows a
 * confirmation dialog listing them; only deletes on explicit confirmation.
 * Never runs automatically, never deletes without the person seeing the
 * exact list first.
 * Wired to menu: "🗑️ Найти неиспользуемые листы"
 */
function findLegacySheets() {
  const CONFIRM_DELETE = false; // ← flip to true after reviewing the log, then re-run
  const ss = SpreadsheetApp.getActiveSpreadsheet();
  const knownNames = new Set(Object.values(SHEETS));
  systemSheets_().forEach(function (name) { knownNames.add(name); });
  knownNames.add('🔀 Rename Candidates'); // created dynamically, not in SHEETS
  const allSheets = ss.getSheets().map(s => s.getName());
  const unknown = allSheets.filter(name => !knownNames.has(name));
  if (!unknown.length) {
    Logger.log('✅ Лишних листов не найдено. Все листы используются текущим кодом.');
    return;
  }
  Logger.log('🗑️ Найдены неиспользуемые листы (код их не читает и не пишет в них):');
  unknown.forEach(n => Logger.log('  • ' + n));
  Logger.log('Похоже на остатки старой версии трекера (другая схема колонок).');
  if (!CONFIRM_DELETE) {
    Logger.log('\nℹ️ Это был dry-run (CONFIRM_DELETE=false) — ничего не удалено.');
    Logger.log('   ⚠️ Удаление необратимо. Проверь список выше, затем поставь');
    Logger.log('   CONFIRM_DELETE=true в первой строке функции и запусти снова.');
    return;
  }
  unknown.forEach(name => {
    const sh = ss.getSheetByName(name);
    if (sh) ss.deleteSheet(sh);
  });
  Logger.log('✅ Удалено листов: ' + unknown.length);
}
/**
 * Investigated: several players missing from
 * Activity Log entirely despite appearing in Report (i.e. present in
 * Snapshots). Checks every stage of the pipeline that should have created
 * their AL row: latest-snapshot roster membership, current AL rows (exact
 * match), UID map, and any stuck runProfileFetchBatch state.
 */
function debugMissingFromActivityLog() {
  const TARGET_NICKS = MANUAL_NICKS;
  if (!TARGET_NICKS.length) { Logger.log('MANUAL_NICKS пуст — впиши ники в начале wt_manual.gs.'); return; }
  const ss = SpreadsheetApp.getActiveSpreadsheet();
  // 1. Are they in the latest Snapshot (i.e. current roster per our own data)?
  const latestNicks = getLatestNicks_(ss);
  Logger.log('=== 1. Latest snapshot roster (' + latestNicks.length + ' nicks) ===');
  TARGET_NICKS.forEach(nick => {
    const exact = latestNicks.includes(nick);
    Logger.log('  ' + nick + ': ' + (exact ? '✅ найден точным совпадением' : '❌ НЕ найден'));
    if (!exact) {
      // Look for near-matches (whitespace/case/hidden-char issues)
      const near = latestNicks.filter(n => n.trim().toLowerCase() === nick.trim().toLowerCase());
      if (near.length) Logger.log('     ⚠️ похожий ник в ростере: ' + JSON.stringify(near));
    }
  });
  // 2. Are they in Activity Log (exact match)?
  const alSh  = ss.getSheetByName(SHEETS.ACTIVITY_LOG);
  const alLR  = alSh.getLastRow();
  const alData = alLR > 1 ? alSh.getRange(2, 1, alLR-1, AL_COLS).getValues() : [];
  const alNicks = alData.map(r => r[AL.NICK]);
  Logger.log('\n=== 2. Activity Log (' + alNicks.length + ' rows) ===');
  TARGET_NICKS.forEach(nick => {
    const exact = alNicks.includes(nick);
    Logger.log('  ' + nick + ': ' + (exact ? '✅ есть строка' : '❌ строки НЕТ'));
    if (!exact) {
      const near = alNicks.filter(n => String(n).trim().toLowerCase() === nick.trim().toLowerCase());
      if (near.length) Logger.log('     ⚠️ похожий ник в Activity Log: ' + JSON.stringify(near));
    }
  });
  // 3. UID map status
  const map = getUidMap_();
  Logger.log('\n=== 3. UID map ===');
  TARGET_NICKS.forEach(nick => {
    Logger.log('  ' + nick + ': uid=' + (map[nick] || 'НЕТ'));
  });
  // 4. Stuck runProfileFetchBatch state?
  Logger.log('\n=== 4. Состояние batch-обработки профилей ===');
  const props = PropertiesService.getScriptProperties();
  const profNicksRaw = props.getProperty('PROF_NICKS');
  const profIndex     = props.getProperty('PROF_INDEX');
  const profTargetCyc = props.getProperty('PROF_TARGET_CYCLE');
  if (profNicksRaw) {
    const profNicks = JSON.parse(profNicksRaw);
    Logger.log('  PROF_NICKS: ' + profNicks.length + ' ников в очереди, PROF_INDEX=' + profIndex +
               ', PROF_TARGET_CYCLE=' + profTargetCyc);
    Logger.log('  → batch ещё НЕ завершён (обычно это поле удаляется, когда всё готово)');
    TARGET_NICKS.forEach(nick => {
      const idx = profNicks.indexOf(nick);
      Logger.log('  ' + nick + ': позиция в очереди = ' + (idx === -1 ? 'НЕ НАЙДЕН в очереди' : idx) +
                 (idx !== -1 && idx < parseInt(profIndex||0) ? ' (уже должен быть обработан)' : ''));
    });
  } else {
    Logger.log('  Нет активного batch — последний прогон завершился (или ещё не начинался).');
  }
  // 5. Cycle-shift gate status
  Logger.log('\n=== 5. Cycle-shift gate ===');
  const currentCycle = getCycleNumber(new Date());
  const lastProfCycle = parseInt(getConfig_(ss, 'last_prof_cycle') || '0');
  Logger.log('  currentCycle=' + currentCycle + ', last_prof_cycle=' + lastProfCycle +
             ' → ' + (currentCycle > lastProfCycle ? 'должен запуститься при следующем триггере' : 'уже сканировали этот цикл'));
  Logger.log('\n✅ Диагностика завершена.');
}
/**
 * Investigated: a zone-1 misclassification (initialTotal=0 case),
 * and general per-player Snapshot/Activity Log cross-check. Read-only.
 */
function debugPlayerSnapshots() {
  const NICK = MANUAL_NICK;
  if (!NICK) { Logger.log('MANUAL_NICK пуст — впиши ник в начале wt_manual.gs.'); return; }
  const ss     = SpreadsheetApp.getActiveSpreadsheet();
  const alSh   = ss.getSheetByName(SHEETS.ACTIVITY_LOG);
  const all = snapshotHistoryRows_(ss, { nick: NICK });
  Logger.log('=== Snapshots для ' + NICK + ' ===');
  Logger.log('Строк всего: ' + all.length);
  if (all.length === 0) {
    Logger.log('НОЛЬ строк в Snapshots.');
  } else {
    const cycles = [...new Set(all.map(r => r[SC.CYCLE]))].sort((a,b)=>a-b);
    Logger.log('Диапазон циклов: ' + cycles[0] + ' – ' + cycles[cycles.length-1]);
    Logger.log('Уникальных циклов: ' + cycles.length);
    const byCycle = {};
    all.forEach(r => {
      const c = r[SC.CYCLE], t = r[SC.TOTAL];
      if (!(c in byCycle) || t > byCycle[c]) byCycle[c] = t;
    });
    cycles.forEach(c => Logger.log('  cycle ' + c + ' → total=' + byCycle[c]));
  }
  Logger.log('\n=== Activity Log для ' + NICK + ' ===');
  const alLr = alSh.getLastRow();
  const alData = alSh.getRange(2,1,alLr-1,AL_COLS).getValues();
  alData.filter(r => r[AL.NICK] === NICK || String(r[AL.NICK]).includes(NICK))
    .forEach(r => Logger.log(
      'nick=' + r[AL.NICK] + ' status=' + r[AL.STATUS] +
      ' startCycle=' + r[AL.START_CYCLE] + ' initialTotal=' + r[AL.INITIAL_TOTAL] +
      ' lifetime=' + r[AL.POINTS_LIFETIME] +
      ' lastProcCycle=' + r[AL.LAST_PROC_CYCLE] +
      ' history=' + r[AL.POINTS_HISTORY]
    ));
}
/**
 * Investigated: a points calculation discrepancy for specific players.
 * Dumps raw Snapshot rows, per-cycle max totals, and the resulting deltas
 * exactly as calcDeltas_ would compute them — read-only, no sheet writes.
 */
function debugSpecificPlayers() {
  const TARGET_PLAYERS = MANUAL_NICKS;
  if (!TARGET_PLAYERS.length) { Logger.log('MANUAL_NICKS пуст — впиши ники в начале wt_manual.gs.'); return; }
  const ss = SpreadsheetApp.getActiveSpreadsheet();
  const allSnaps = snapshotHistoryRows_(ss, { nicks: TARGET_PLAYERS });
  if (!allSnaps.length) {
    Logger.log('Нет данных в Snapshots');
    return;
  }
  TARGET_PLAYERS.forEach(nick => {
    Logger.log('==================================================');
    Logger.log('🔍 АНАЛИЗ ИГРОКА: ' + nick);
    // Фильтруем и сортируем по номеру цикла (SC.CYCLE)
    const snaps = allSnaps
      .filter(r => r[SC.NICK] === nick)
      .sort((a, b) => a[SC.CYCLE] - b[SC.CYCLE]);
    if (snaps.length === 0) {
      Logger.log('❌ Снимки не найдены.');
      return;
    }
    Logger.log('📸 Найдено снимков: ' + snaps.length);
    // 1. Собираем максимальный Total для каждого цикла (как это делает calcDeltas_)
    const byCycle = {};
    Logger.log('--- Сырые данные снимков ---');
    snaps.forEach(r => {
      const c = parseInt(r[SC.CYCLE]);
      const t = parseInt(r[SC.TOTAL]) || 0;
      const ts = typeof r[SC.TS] === 'string' ? r[SC.TS].substring(0, 16) : r[SC.TS];
      Logger.log(`Цикл #${c} | Total: ${t} | Дата снимка: ${ts} UTC`);
      if (byCycle[c] === undefined || t > byCycle[c]) {
        byCycle[c] = t;
      }
    });
    Logger.log('\n--- Базовые значения для расчета (Макс. Total по циклам) ---');
    const cycles = Object.keys(byCycle).map(Number).sort((a, b) => a - b);
    cycles.forEach(c => Logger.log(`Цикл #${c}: ${byCycle[c]}`));
    // 2. Считаем дельты (очки за циклы)
    Logger.log('\n--- Вычисление дельт (Очки за цикл) ---');
    const deltas = [];
    for (let i = 1; i < cycles.length; i++) {
      const currentCycle = cycles[i];
      const prevCycle = cycles[i-1];
      const rawDelta = byCycle[currentCycle] - byCycle[prevCycle];
      // Ограничиваем значение до CONFIG.MAX_PER_CYCLE (360)
      const finalAct = Math.max(0, Math.min(CONFIG.MAX_PER_CYCLE, rawDelta));
      deltas.push(finalAct);
      Logger.log(`Переход #${prevCycle} ➔ #${currentCycle}:`);
      Logger.log(`   ${byCycle[currentCycle]} - ${byCycle[prevCycle]} = ${rawDelta}`);
      if (rawDelta > CONFIG.MAX_PER_CYCLE) {
        Logger.log(`   ⚠️ Урезано лимитом (${CONFIG.MAX_PER_CYCLE}) до: ${finalAct}`);
      } else if (rawDelta < 0) {
        Logger.log(`   ⚠️ Отрицательное значение, сброшено до: ${finalAct}`);
      }
    }
    // 3. Распределяем по переменным отчета (c0, c1, c2 = пр-1, пр-2, пр-3)
    const n = deltas.length;
    const c0 = n >= 1 ? deltas[n-1] : null; // самый свежий завершенный цикл (пр-1)
    const c1 = n >= 2 ? deltas[n-2] : null; // пр-2
    const c2 = n >= 3 ? deltas[n-3] : null; // пр-3
    const c3 = n >= 4 ? deltas[n-4] : null; // пр-4
    Logger.log('\n--- Итоговые переменные, которые идут в rebuildReport_ ---');
    Logger.log(`Массив acts: [${deltas.join(', ')}]`);
    Logger.log(`[пр-1] (c0): ${c0 !== null ? c0 : '—'}`);
    Logger.log(`[пр-2] (c1): ${c1 !== null ? c1 : '—'}`);
    Logger.log(`[пр-3] (c2): ${c2 !== null ? c2 : '—'}`);
    Logger.log(`[пр-4] (c3): ${c3 !== null ? c3 : '—'}`);
  });
  Logger.log('==================================================');
  Logger.log('✅ Отладка завершена. Таблицы не обновлялись.');
}
/**
 * Investigated: "Онлайн" column in Report looking disconnected from reality
 * ("погода на Марсе"). Both known signals (updateLastSeenFromTotal_ via
 * total_activity peek-exit logic, updateLastSeenFromReplay_ via Replay API)
 * look correct in code review — this dumps their actual current state
 * side-by-side per player to find where the real discrepancy originates
 * (e.g. confused with AL.UPDATED, a genuinely stale replay boundary marker,
 * profile-fetch failures masking real signals, etc). Read-only.
 */
function debugLastSeenSignals() {
  const TARGET_NICKS = []; // ← fill in a few nicks whose "Онлайн" looks wrong
  const ss = SpreadsheetApp.getActiveSpreadsheet();
  const alSh = ss.getSheetByName(SHEETS.ACTIVITY_LOG);
  const alLR = alSh.getLastRow();
  const alData = alLR > 1 ? alSh.getRange(2, 1, alLR-1, AL_COLS).getValues() : [];
  const nicksToCheck = TARGET_NICKS.length ? TARGET_NICKS : alData.slice(0, 5).map(r => r[AL.NICK]);
  const allSnaps = snapshotHistoryRows_(ss, { nicks: nicksToCheck });
  nicksToCheck.forEach(nick => {
    const row = alData.find(r => r[AL.NICK] === nick);
    Logger.log('\n──────────────────────────────────────');
    Logger.log('🔍 ' + nick);
    Logger.log('──────────────────────────────────────');
    if (!row) { Logger.log('❌ Не найден в Activity Log.'); return; }
    Logger.log('AL.SEEN (Онлайн в отчёте):     ' + (row[AL.SEEN] || '(пусто)'));
    Logger.log('AL.UPDATED (last profile scan): ' + (row[AL.UPDATED] || '(пусто)'));
    Logger.log('AL.STATUS (fetch health):       ' + row[AL.STATUS]);
    Logger.log('AL.LAST_REPLAY_ID:               ' + (row[AL.LAST_REPLAY_ID] || '(пусто)'));
    const replayBoundary = getReplaySeenBoundary_(nick);
    Logger.log('Replay-only boundary marker:    ' + (replayBoundary || '(пусто)'));
    const snaps = allSnaps.filter(r => r[SC.NICK] === nick)
      .sort((a,b) => tsToStr_(b[SC.TS]).localeCompare(tsToStr_(a[SC.TS])));
    if (snaps.length) {
      Logger.log('Последний снимок:                ' + tsToStr_(snaps[0][SC.TS]) +
                 ' (cycle=' + snaps[0][SC.CYCLE] + ', total=' + snaps[0][SC.TOTAL] + ')');
      if (snaps.length > 1) {
        Logger.log('Предыдущий снимок:               ' + tsToStr_(snaps[1][SC.TS]) +
                   ' (cycle=' + snaps[1][SC.CYCLE] + ', total=' + snaps[1][SC.TOTAL] + ')');
      }
    } else {
      Logger.log('❌ Нет снимков вообще.');
    }
  });
  Logger.log('\n✅ Диагностика завершена. Впиши конкретные ники в TARGET_NICKS и запусти снова для точечной проверки.');
}
// ╔══════════════════════════════════════════════════════════════╗
// ║  2. РЕМОНТ И РУЧНЫЕ ПРАВКИ — ПИШУТ                           ║
// ╚══════════════════════════════════════════════════════════════╝
// Каждая меняет данные. Сперва dry-run там, где он есть.
/**
 * Manually credit specific cycles directly in a player's cached points
 * history — for cycles the peekExit guard silently skipped ("cannot derive"),
 * which never surface in 📋 Points Review at all (that guard's `continue`
 * doesn't push a reviewItem), so the normal manual_input correction flow has
 * no row to correct. Typical case: a large initialTotal (several cycles'
 * worth of pre-tracking activity lumped into one anchor bucket) masks real
 * expiry during the Zone 1 period, making genuine positive earnings show up
 * as a net-zero or negative raw delta and get silently dropped.
 *
 * Writes with status=PS_MANUAL, using the SAME preservation mechanism Points
 * Review's manual corrections already rely on — движок очков
 * reads existing PS_MANUAL entries and keeps them across every future
 * runPointsRecalculation() run, they are never silently recomputed away.
 *
 * Two-step, same pattern as the other repair tools in this file:
 *   Step 1: CONFIRM_WRITE=false (default) — logs exactly what WOULD be
 *           written, changes nothing.
 *   Step 2: review the log, flip CONFIRM_WRITE=true, run again to commit.
 */
function manuallyCreditCycles() {
  const CONFIRM_WRITE = false; // ← flip to true after reviewing the log, then re-run
  const NICK = 'ExampleNick';   // ← пример: впиши ник игрока
  // Пример данных — замени на свои. cycle → verified points, read off the player's real in-game reward
  // history (date → cycle mapping: a reward dated D credits the cycle whose
  // window ENDS on D — e.g. reward "10.07" credits the cycle spanning 07-10.07).
  const MANUAL_CREDITS = {
   26: 313,
   30: 233,
  };
  const ss = SpreadsheetApp.getActiveSpreadsheet();
  const alSh = ss.getSheetByName(SHEETS.ACTIVITY_LOG);
  const alLR = alSh.getLastRow();
  const alData = alLR > 1 ? alSh.getRange(2, 1, alLR-1, AL_COLS).getValues() : [];
  const idx = alData.findIndex(r => r[AL.NICK] === NICK);
  if (idx === -1) {
    Logger.log('❌ ' + NICK + ' не найден в Activity Log.');
    return;
  }
  const row = alData[idx];
  const history   = decodePointsHistory_(sanitizePointsHistory_(row[AL.POINTS_HISTORY]));
  const statusMap = decodeCycleStatus_(row[AL.POINTS_CYCLE_STATUS]);
  Logger.log('Текущий кэш для ' + NICK + ':');
  Logger.log('  history: ' + JSON.stringify(history));
  Logger.log('  status:  ' + JSON.stringify(statusMap));
  Logger.log('\nБудет записано вручную (PS_MANUAL):');
  Object.entries(MANUAL_CREDITS).forEach(([c, pts]) => {
    const old = history[c] !== undefined ? history[c] : '(нет)';
    Logger.log('  цикл ' + c + ': ' + old + ' → ' + pts);
  });
  if (!CONFIRM_WRITE) {
    Logger.log('\nℹ️ Это был dry-run (CONFIRM_WRITE=false) — ничего не изменено.');
    Logger.log('   Проверь список выше, затем поставь CONFIRM_WRITE=true и запусти снова.');
    return;
  }
  Object.entries(MANUAL_CREDITS).forEach(([c, pts]) => {
    const cn = parseInt(c);
    history[cn]   = pts;
    statusMap[cn] = PS_MANUAL;
  });
  // Recompute lifetime totals to reflect the manual additions
  const pointsLifetime = Object.values(history).reduce((s, v) => s + (Number(v)||0), 0);
  const newlyCredited  = Object.keys(MANUAL_CREDITS).filter(c => history[c] !== undefined).length;
  alSh.getRange(idx + 2, AL.POINTS_HISTORY      + 1).setNumberFormat('@').setValue(encodePointsHistory_(history));
  alSh.getRange(idx + 2, AL.POINTS_CYCLE_STATUS + 1).setNumberFormat('@').setValue(encodeCycleStatus_(statusMap));
  alSh.getRange(idx + 2, AL.POINTS_LIFETIME     + 1).setValue(pointsLifetime);
  alSh.getRange(idx + 2, AL.POINTS_STATUS       + 1).setValue(PS_MANUAL);
  // CYCLES_LIFETIME: only increase, never let a manual credit lower it below
  // whatever the engine already confirmed (same Math.max floor policy as
  // runPointsRecalculation).
  const oldCyclesLifetime = parseInt(row[AL.CYCLES_LIFETIME]) || 0;
  alSh.getRange(idx + 2, AL.CYCLES_LIFETIME + 1).setValue(Math.max(oldCyclesLifetime, oldCyclesLifetime + newlyCredited));
  Logger.log('✅ Записано ' + Object.keys(MANUAL_CREDITS).length + ' ручных значений для ' + NICK + '.');
  Logger.log('   Эти значения переживут runPointsRecalculation() (PS_MANUAL сохраняется).');
  rebuildReport_(ss);
  Logger.log('✅ Отчёт пересчитан.');
}
/**
 * Manually inject verified per-cycle total_activity values (read off the
 * player's real in-game reward history, same source as an earlier screenshot
 * verification) as SYNTHETIC Snapshot rows — for cycles where BOTH
 * live Snapshots AND the backup are permanently empty (e.g. a real case:
 * cycles 2-13, lost to the Alumni-purge bug before any backup existed).
 *
 * Deliberately works through the SAME Snapshots pipeline as everything else
 * — no special AL-field hacking, no bypassing движка очков.
 * A synthetic row is indistinguishable from a real one once written, so the
 * whole engine (anchor detection, gap logic, points calc) treats it exactly
 * like organic data. This keeps Snapshots as the single source of truth.
 *
 * Uses the same merge+sort+full-rewrite approach as recoverFromSnapshotsBackup
 * — rows are inserted at their correct chronological position, never appended
 * to the end (see that function's docblock for why blind append is unsafe).
 *
 * Two-step, same pattern as the other repair tools in this file:
 *   Step 1: CONFIRM_MERGE=false (default) — logs exactly what WOULD be
 *           inserted, changes nothing.
 *   Step 2: review the log, flip CONFIRM_MERGE=true, run again to commit.
 */
function insertManualSnapshotRows() {
  const CONFIRM_MERGE = false; // ← flip to true after reviewing the log, then re-run
  // ALLOW_SUPPLEMENT: normally we REFUSE to touch a cycle that already has
  // real snapshots (manual rows are for empty gaps only). But some fixes need
  // to ADD a synthetic snapshot INTO an existing cycle so that byCycle's max()
  // picks it up — e.g. a cycle whose only real snapshot is a stale "tail"
  // value from the previous cycle, where the true end-of-cycle total is higher
  // but was never captured (sparse early-July schedule). Set true ONLY when
  // you've verified the supplement is correct; the old real rows are kept, the
  // synthetic one just raises the max. See the cycle-10 example below.
  const ALLOW_SUPPLEMENT = false; // ← set true together with CONFIRM_MERGE for supplement mode
  const NICK = 'ExampleNick';   // ← пример: впиши ник игрока
  const ROLE = 'Commander';
  const JOIN = '01.06.2026'; // as shown in the live roster — keep consistent
  if (NICK === 'ExampleNick') { Logger.log('NICK — пример: впиши ник игрока, роль и дату вступления в теле функции.'); return; }
  // Fill in from verified real in-game reward-history data (cycle → total
  // total_activity AT THE END of that cycle — same "byCycle max" semantics
  // the rest of the pipeline uses). Use getCycleDates_(cycle) in the Script
  // Editor console if you need exact date boundaries for a cycle number.
  //
  // Example, cycle 10: raw snapshots only show 720 (a stale tail from
  // cycle 9). The true end-of-cycle-10 total is 1080 (verified by the
  // subsequent growth pattern + later game rewards). Supplementing byCycle[10]
  // to 1080 fixes the one-cycle desync that surfaced as the 369 conflict on
  // cycle 21. ts must fall within cycle 10's window (getCycleDates_(10)) and
  // be LATER than the existing 07.07 19:00 snapshot so it reads as end-of-cycle.
  // Пример строки — замени на свои.
  const MANUAL_ROWS = [
    { cycle: 17, total: 3960, ts: '2026-07-28T18:00:00.000Z' },
  ];
  if (!MANUAL_ROWS.length) {
    Logger.log('MANUAL_ROWS пуст — впиши проверенные значения (cycle/total/ts) в тело функции и запусти снова.');
    return;
  }
  manualSnapshotRepair_(CONFIRM_MERGE, () => insertManualSnapshotRows_(
    MANUAL_ROWS, NICK, ROLE, JOIN, ALLOW_SUPPLEMENT, CONFIRM_MERGE));
}

function insertManualSnapshotRows_(manualRows, nick, role, join, allowSupplement, confirmMerge) {
  const ss = SpreadsheetApp.getActiveSpreadsheet();
  const history = snapshotHistoryRows_(ss, { nick });
  // Guard: refuse to insert into a cycle that already has real data for this
  // nick — UNLESS ALLOW_SUPPLEMENT is explicitly enabled (supplement mode).
  const existingByCycle = {};
  history.forEach(r => {
    const c = parseInt(r[SC.CYCLE]);
    const t = parseInt(r[SC.TOTAL]) || 0;
    if (existingByCycle[c] === undefined || t > existingByCycle[c]) existingByCycle[c] = t;
  });
  const conflicts = manualRows.filter(m => existingByCycle[m.cycle] !== undefined);
  if (conflicts.length && !allowSupplement) {
    Logger.log('❌ Отказ: эти циклы уже содержат реальные данные для ' + nick + ': ' +
               conflicts.map(c => c.cycle).join(',') + '.');
    Logger.log('   Если это НАМЕРЕННОЕ дополнение (поднять max цикла), поставь ALLOW_SUPPLEMENT=true.');
    return;
  }
  // In supplement mode, sanity-check we're RAISING the max, not lowering it —
  // a synthetic value below the existing max would be silently ignored by
  // byCycle's max() and is almost certainly a mistake.
  if (allowSupplement) {
    const lowering = manualRows.filter(m =>
      existingByCycle[m.cycle] !== undefined && m.total <= existingByCycle[m.cycle]);
    if (lowering.length) {
      Logger.log('❌ Отказ: для этих циклов synthetic total НЕ выше существующего max — ' +
                 'byCycle возьмёт старый max, дополнение бессмысленно: ' +
                 lowering.map(c => 'cycle ' + c.cycle + ' (new=' + c.total +
                   ' <= existing=' + existingByCycle[c.cycle] + ')').join('; '));
      return;
    }
  }
  const newRows = manualRows.map(m => [m.ts, m.cycle, nick, m.total, role, join, 0]);
  Logger.log('Будет вставлено ' + newRows.length + ' синтетических строк для ' + nick +
             (allowSupplement ? ' (режим ДОПОЛНЕНИЯ — поднимаем max существующих циклов):' : ':'));
  newRows.forEach(r => Logger.log('   cycle=' + r[1] + ' total=' + r[3] + ' ts=' + r[0] +
    (existingByCycle[r[1]] !== undefined ? '  (было max=' + existingByCycle[r[1]] + ')' : '')));
  if (!confirmMerge) {
    Logger.log('\nℹ️ Это был dry-run (CONFIRM_MERGE=false) — ничего не изменено.');
    Logger.log('   Проверь список выше, затем поставь CONFIRM_MERGE=true' +
               (conflicts.length ? ' и ALLOW_SUPPLEMENT=true' : '') + ', и запусти снова.');
    return;
  }
  // Архив участвует в проверке, а дополнение пишем только в рабочий лист.
  const liveSh = ss.getSheetByName(SHEETS.SNAPSHOTS);
  const merged = snapshotArchiveHotRows_(ss).concat(newRows);
  merged.sort((a, b) => {
    const ta = tsToStr_(a[SC.TS]), tb = tsToStr_(b[SC.TS]);
    return ta < tb ? -1 : (ta > tb ? 1 : 0);
  });
  ensureSnapshotRows_(liveSh, merged.length + 1);
  liveSh.getRange(2, 1, merged.length, SC_COLS).setValues(merged);
  Logger.log('✅ Вставлено ' + newRows.length + ' строк, весь диапазон (' + merged.length +
             ' строк) пересортирован по timestamp.');
  Logger.log('   Следующий шаг: запусти "📊 Пересчёт очков" (runPointsRecalculation).');
}

function manualSnapshotRepair_(apply, repair) {
  if (!apply) return repair();
  const lock = LockService.getScriptLock();
  if (!lock.tryLock(10000)) {
    Logger.log('Трекер занят. Повтори ручной ремонт снимков.');
    return;
  }
  try { return repair(); }
  finally {
    try { SpreadsheetApp.flush(); } finally { lock.releaseLock(); }
  }
}
/**
 * Immediate manual backfill for players confirmed in the latest Snapshot
 * roster but missing an Activity Log row (see debugMissingFromActivityLog).
 * Root cause: profile-scan only runs once per cycle-shift, capturing the
 * roster AT THAT MOMENT — a player who (re)appears in the roster after that
 * moment has to wait for the NEXT cycle boundary otherwise. This runs
 * fetchAndUpdateActivityLog_ right now for just the named nicks, without
 * waiting for the next scheduled scan.
 */
function backfillMissingActivityLogRows() {
  const TARGET_NICKS = MANUAL_NICKS;
  if (!TARGET_NICKS.length) { Logger.log('MANUAL_NICKS пуст — впиши ники в начале wt_manual.gs.'); return; }
  const ss = SpreadsheetApp.getActiveSpreadsheet();
  const latestNicks = getLatestNicks_(ss);
  const toProcess = TARGET_NICKS.filter(n => latestNicks.includes(n));
  const skipped   = TARGET_NICKS.filter(n => !latestNicks.includes(n));
  if (skipped.length) {
    Logger.log('⚠️ Пропущены (нет в текущем ростере): ' + skipped.join(', '));
  }
  if (!toProcess.length) {
    Logger.log('Нечего обрабатывать.');
    return;
  }
  Logger.log('Backfill для: ' + toProcess.join(', '));
  const processed = fetchAndUpdateActivityLog_(ss, toProcess, new Date(), false, 5*60*1000);
  Logger.log('✅ Обработано: ' + processed + '/' + toProcess.length);
  rebuildReport_(ss);
  Logger.log('✅ Отчёт пересчитан.');
  try {
    SpreadsheetApp.getUi().alert(
      '✅ Backfill завершён.\n\n' +
      'Обработано: ' + processed + '/' + toProcess.length + '\n' +
      (skipped.length ? 'Пропущено (нет в ростере): ' + skipped.join(', ') : '')
    );
  } catch (e) {
    // Running from Script Editor, not the spreadsheet menu — getUi() unavailable, Logger.log above already has the summary.
  }
}
/**
 * Пересчитывает якоря из Snapshots и записывает их.
 *
 * Правило (то же, что в golden #2 «earliest-vs-max»):
 *   startCycle   = самый ранний цикл игрока в Snapshots
 *   initialTotal = total САМОГО РАННЕГО снимка в этом цикле (не max!)
 *
 * Зачем пересчёт, а не «закрепить текущее»: сверка продакшена показала
 * 110 затёртых якорей (значение 0 гибло на `|| ''`) и 12 расходящихся —
 * из них 5 записаны ДО фикса earliest-vs-max (хранят max вместо earliest),
 * 4 устарели после восстановления ранних снимков, 3 содержат ложный 0
 * от `result.startCycle || 0`. Закрепление текущих значений увековечило
 * бы эти ошибки.
 *
 * dryRun=true — только лог, ничего не пишет.
 */
function recomputeAnchorsFromSnapshots(dryRun) {
  if (dryRun === undefined) dryRun = true;
  const ss = SpreadsheetApp.getActiveSpreadsheet();
  const alSh = ss.getSheetByName(SHEETS.ACTIVITY_LOG);
  const alLR = alSh.getLastRow();
  const snaps = snapshotHistoryRows_(ss);
  if (!snaps.length || alLR < 2) { Logger.log('нет данных'); return; }
  const earliest = {};   // nick -> {cycle, ts, total}
  snaps.forEach(function (r) {
    const nick = r[SC.NICK];
    if (!nick) return;
    const cyc = parseInt(r[SC.CYCLE]);
    const tot = parseInt(r[SC.TOTAL]) || 0;
    const ts = tsToStr_(r[SC.TS]);
    if (isNaN(cyc)) return;
    const cur = earliest[nick];
    // раньше по циклу, при равном цикле — раньше по времени
    if (!cur || cyc < cur.cycle || (cyc === cur.cycle && ts < cur.ts)) {
      earliest[nick] = { cycle: cyc, ts: ts, total: tot };
    }
  });
  const alData = alSh.getRange(2, 1, alLR - 1, AL_COLS).getValues();
  const isBlank = function (v) { return v === '' || v === null || v === undefined; };
  let changes = 0, blanks = 0, same = 0;
  alData.forEach(function (row, i) {
    const nick = row[AL.NICK];
    const e = earliest[nick];
    if (!nick || !e) return;
    const curSc = isBlank(row[AL.START_CYCLE])   ? null : parseInt(row[AL.START_CYCLE]);
    const curIt = isBlank(row[AL.INITIAL_TOTAL]) ? null : parseInt(row[AL.INITIAL_TOTAL]);
    if (curSc === e.cycle && curIt === e.total) { same++; return; }
    if (curSc === null || curIt === null) blanks++;
    changes++;
    Logger.log('  ' + nick + ': start ' + curSc + '→' + e.cycle +
               ', init ' + curIt + '→' + e.total);
    if (!dryRun) {
      alSh.getRange(i + 2, AL.START_CYCLE   + 1).setValue(e.cycle);
      alSh.getRange(i + 2, AL.INITIAL_TOTAL + 1).setValue(e.total);
    }
  });
  Logger.log('recomputeAnchors: совпадает=' + same + ', изменений=' + changes +
             ' (из них пустых=' + blanks + ')' + (dryRun ? ' — DRY RUN' : ' — ЗАПИСАНО'));
}
/**
 * Разово: формат '@' на ВСЮ колонку REPLAY_BATTLES (включая строки,
 * добавленные после миграции — именно у них формата не было) и запись
 * нормализованных значений обратно.
 */
function repairReplayBattlesColumn() {
  const ss = SpreadsheetApp.getActiveSpreadsheet();
  const sh = ss.getSheetByName(SHEETS.ACTIVITY_LOG);
  const lr = sh.getLastRow();
  if (lr < 2) { Logger.log('нет данных'); return; }
  // Читаем ДО смены формата: иначе setNumberFormat('@') сам перегонит
  // время в текст "29:20:00", и исходная форма потеряется.
  const cells = sh.getRange(2, AL.REPLAY_BATTLES + 1, lr - 1, 1).getValues();
  let fixed = 0, cleared = 0;
  const out = cells.map(function (row) {
    const before = (row[0] === null || row[0] === undefined) ? '' : row[0].toString();
    const after  = normalizeReplayBattles_(row[0]);
    if (after !== before) { if (after === '') cleared++; else fixed++; }
    return [after];
  });
  // Формат на ВСЮ колонку, включая строки, добавленные после миграции —
  // именно у них его не было, отсюда и автопарсинг "29:20" как времени.
  sh.getRange(2, AL.REPLAY_BATTLES + 1, sh.getMaxRows() - 1, 1).setNumberFormat('@');
  sh.getRange(2, AL.REPLAY_BATTLES + 1, lr - 1, 1).setValues(out);
  Logger.log('repairReplayBattlesColumn: формат @ на всю колонку, ' +
             'восстановлено=' + fixed + ', очищено (невосстановимо)=' + cleared);
}
/**
 * ONE-TIME REPAIR for the migration-race duplicate-column bug (root cause:
 * parallel migrations; the automatic call in updateLastSeenFromTotal_ now
 * runs under the snapshot's lock). Confirmed
 * pattern from production: the race only ever appended EXTRA header labels
 * past the real data — columns beyond AL_COLS are entirely empty, the
 * actual data (columns 1..AL_COLS) is correctly aligned and untouched.
 *
 * Repeatedly checks the RIGHTMOST column: deletes it only if every data row
 * is genuinely blank there (not just based on header text — actual cell
 * values are checked). Stops the moment either (a) the sheet is back down
 * to AL_COLS width, or (b) a "should be empty" column turns out to have
 * real data — in case (b) it stops immediately and asks for manual review
 * rather than guessing further.
 * Wired to menu: "🔧 Почистить дубли колонок Activity Log"
 */
function repairDuplicateActivityLogColumns() {
  const ss = SpreadsheetApp.getActiveSpreadsheet();
  const sh = ss.getSheetByName(SHEETS.ACTIVITY_LOG);
  if (!sh || sh.getLastRow() <= 1) {
    Logger.log('Activity Log пуст или не найден — нечего чинить.');
    return;
  }
  const lastRow = sh.getLastRow();
  let removed = 0;
  const removedNames = [];
  while (sh.getLastColumn() > AL_COLS) {
    const col = sh.getLastColumn();
    const colValues = sh.getRange(2, col, lastRow - 1, 1).getValues();
    const hasAnyData = colValues.some(r => r[0] !== '' && r[0] !== null);
    if (hasAnyData) {
      Logger.log(
        '⚠️ Остановлено: колонка ' + col + ' ("' + sh.getRange(1, col).getValue() +
        '") содержит данные, хотя ожидалась пустой.\n' +
        'Удалено пустых колонок до этого: ' + removed + '.\n' +
        'Дальнейшее требует ручного разбора — не удаляю больше автоматически.'
      );
      return;
    }
    removedNames.push(sh.getRange(1, col).getValue() + ' (кол. ' + col + ')');
    sh.deleteColumn(col);
    removed++;
  }
  if (removed === 0) {
    Logger.log('✅ Лишних колонок не найдено — Activity Log уже ровно ' + AL_COLS + ' колонок.');
  } else {
    Logger.log('✅ Удалено пустых дублирующихся колонок: ' + removed + '\n' + removedNames.join('\n'));
  }
}
/**
 * Repair function for already-applied Type B renames where Activity Log ended up
 * with two rows for the same player (both named newNick after renameNickEverywhere_).
 * Identifies the pair by finding a 'superseded'-status or 'left'-status duplicate,
 * then merges POINTS_HISTORY/POINTS_LIFETIME by hand.
 *
 * Usage: set MANUAL_NICK (top of the file) to the affected player and run once from GAS editor.
 * Kept for history + in case a future Type B merge needs the same manual fix.
 */
function repairTypeBActivityLog() {
  const NICK = MANUAL_NICK;
  if (!NICK) { Logger.log('MANUAL_NICK пуст — впиши ник в начале wt_manual.gs.'); return; }
  const ss   = SpreadsheetApp.getActiveSpreadsheet();
  const alSh = ss.getSheetByName(SHEETS.ACTIVITY_LOG);
  const lr   = alSh.getLastRow();
  const data = alSh.getRange(2, 1, lr-1, AL_COLS).getValues();
  // Find all rows matching this nick
  const matches = data.map((r, i) => ({ i, row: r, status: r[AL.STATUS], nick: r[AL.NICK] }))
                      .filter(x => x.nick === NICK || x.nick.startsWith('[OLD→' + NICK + ']'));
  Logger.log('repairTypeBActivityLog: найдено строк для ' + NICK + ': ' + matches.length);
  matches.forEach(x => Logger.log('  row ' + (x.i+2) + ': status=' + x.status +
    ', nick=' + x.nick +
    ', lifetime=' + x.row[AL.POINTS_LIFETIME] +
    ', lastProcCycle=' + x.row[AL.LAST_PROC_CYCLE]));
  // Separate: active (new) vs old (left / superseded / [OLD→...])
  const activeRows = matches.filter(x => x.status === 'active');
  const oldRows    = matches.filter(x => x.status !== 'active');
  if (activeRows.length !== 1 || oldRows.length === 0) {
    Logger.log('ОШИБКА: ожидается 1 active + ≥1 old, нашли active=' + activeRows.length +
               ' old=' + oldRows.length + '. Проверь вручную.');
    return;
  }
  const newRow = activeRows[0];
  const oldRow = oldRows[0]; // if multiple old — take first (rarest edge case)
  // Merge POINTS_HISTORY
  const parseHistory = h => {
    const map = {};
    if (!h) return map;
    String(h).split('|').forEach(part => {
      const [c, p] = part.split(':');
      const cn = parseInt(c), pn = parseInt(p);
      if (!isNaN(cn) && !isNaN(pn)) map[cn] = pn;
    });
    return map;
  };
  const oldHist = parseHistory(oldRow.row[AL.POINTS_HISTORY]);
  const newHist = parseHistory(newRow.row[AL.POINTS_HISTORY]);
  const merged  = Object.assign({}, oldHist, newHist);
  const mergedHistStr = Object.entries(merged)
    .map(([c,p]) => [parseInt(c), parseInt(p)]).sort((a,b) => b[0]-a[0])
    .slice(0, POINTS_HISTORY_CYCLES).map(([c,p]) => c+':'+p).join('|');
  const oldLifetime = parseInt(oldRow.row[AL.POINTS_LIFETIME]) || 0;
  const newLifetime = parseInt(newRow.row[AL.POINTS_LIFETIME]) || 0;
  const mergedLifetime = oldLifetime + newLifetime;
  Logger.log('Merge plan: history cycles old=' + Object.keys(oldHist).length +
    ' new=' + Object.keys(newHist).length + ' merged=' + Object.keys(merged).length);
  Logger.log('Lifetime: ' + oldLifetime + ' + ' + newLifetime + ' = ' + mergedLifetime);
  // Write merged into active row
  const updatedRow = newRow.row.slice();
  updatedRow[AL.POINTS_HISTORY]  = mergedHistStr;
  updatedRow[AL.POINTS_LIFETIME] = mergedLifetime;
  updatedRow[AL.LAST_PROC_CYCLE] = Math.max(
    parseInt(oldRow.row[AL.LAST_PROC_CYCLE]) || 0,
    parseInt(newRow.row[AL.LAST_PROC_CYCLE]) || 0
  );
  updatedRow[AL.LAST_PROC_TOTAL] = Math.max(
    parseInt(oldRow.row[AL.LAST_PROC_TOTAL]) || 0,
    parseInt(newRow.row[AL.LAST_PROC_TOTAL]) || 0
  );
  alSh.getRange(newRow.i + 2, 1, 1, AL_COLS).setValues([updatedRow]);
  // Mark old row superseded
  alSh.getRange(oldRow.i + 2, AL.STATUS + 1).setValue('superseded');
  alSh.getRange(oldRow.i + 2, AL.NICK   + 1).setValue('[OLD→' + NICK + '] ' + oldRow.nick);
  Logger.log('✅ Merge выполнен. Запусти runPointsRecalculation() для полного пересчёта.');
  try {
    SpreadsheetApp.getUi().alert(
      '✅ Repair завершён для ' + NICK + '.\n\n' +
      'Lifetime: ' + oldLifetime + ' + ' + newLifetime + ' = ' + mergedLifetime + '\n' +
      'History cycles в кэше: ' + Object.keys(merged).length + '\n\n' +
      'Следующий шаг: запусти "📊 Пересчёт очков" для полного пересчёта.'
    );
  } catch (e) {
    // Running from Script Editor — Logger.log above already has the summary.
  }
}
/**
 * Catch-up scan for Type B rename candidates.
 * Covers players whose UID was already in the map before rememberUid_ started
 * checking Alumni (its isNew guard misses them); new cases rememberUid_ handles
 * itself. Safe to re-run: de-duplicates against existing pending rows.
 */
function runAlumniRenameRescan() {
  const ss           = SpreadsheetApp.getActiveSpreadsheet();
  const map          = getUidMap_();
  const currentCycle = getCycleNumber(new Date());
  const minCycle     = currentCycle - 40;
  const snapSh = ss.getSheetByName(SHEETS.SNAPSHOTS);
  const lr     = snapSh.getLastRow();
  if (lr <= 1) { log_('runAlumniRenameRescan: Snapshots пусты'); return; }
  // Берём участников из последнего цикла (один TS-снимок на ника — де-дупликация по Map).
  // Без де-дупликации: один цикл содержит N TS-снимков, каждый игрок присутствует N раз,
  // и isRenameCandidatePending_ не успевает «увидеть» предыдущую запись до flush Sheets API.
  const allData  = snapSh.getRange(2, 1, lr-1, 7).getValues(); // 7 = SC columns (TS..RATING)
  const maxCycle = Math.max(...allData.map(r => r[SC.CYCLE]));
  const nickMap  = new Map();
  allData.forEach(r => { if (r[SC.CYCLE] === maxCycle) nickMap.set(r[SC.NICK], r); });
  const current  = Array.from(nickMap.values()); // уникальные ники текущего цикла
  log_('runAlumniRenameRescan: цикл ' + maxCycle + ', уникальных участников ' + current.length);
  // Собираем кандидатов в Map (in-memory де-дупликация) перед любыми записями в шит.
  const candidateMap = new Map();
  current.forEach(row => {
    const nick = row[SC.NICK];
    const uid  = map[nick];
    if (!uid) return;
    const alumRow = findAlumniByUid_(uid, minCycle);
    if (!alumRow) return;
    if (alumRow[AA.NICK] === nick) return; // просто rejoin, не rename
    const key = alumRow[AA.NICK] + '→' + nick; // → символ как разделитель
    if (candidateMap.has(key)) return;
    log_('runAlumniRenameRescan: Type B ' + alumRow[AA.NICK] + ' → ' + nick +
         ' (UID ' + uid + ')');
    candidateMap.set(key, {
      oldNick: alumRow[AA.NICK], newNick: nick, uid,
      note: 'Type B rescan (v3.0.3 catchup) — exit=' + alumRow[AA.EXIT] +
            ', leftCycle=' + (parseInt(alumRow[AA.LEFT_CYCLE]) || '?')
    });
  });
  // Финальная фильтрация: исключаем уже-pending пары (защита от повторного запуска).
  const candidates = Array.from(candidateMap.values())
    .filter(c => !isRenameCandidatePending_(ss, c.oldNick, c.newNick));
  if (candidates.length > 0) {
    recordRenameCandidates_(ss, candidates);
    log_('runAlumniRenameRescan: записано ' + candidates.length +
         ' кандидатов → "🔀 Rename Candidates"');
    try {
      SpreadsheetApp.getUi().alert(
        '🔀 Rename Candidates',
        'Найдено ' + candidates.length + ' кандидат(ов) на переименование.\n' +
        'Проверь лист "🔀 Rename Candidates" и запусти "Применить переименования".',
        SpreadsheetApp.getUi().ButtonSet.OK
      );
    } catch (e) {
      // Running from Script Editor — log_() above already has the summary.
    }
  } else {
    log_('runAlumniRenameRescan: кандидатов не найдено');
    try {
      SpreadsheetApp.getUi().alert('Rescan завершён: новых кандидатов не найдено.');
    } catch (e) {
      // Running from Script Editor.
    }
  }
}
/**
 * One-time cleanup for the renameNickEverywhereTypeB_ Alumni-purge bug
 * (fixed in renameNickEverywhereTypeB_, Code.gs). Finds
 * any Alumni row whose nick is ALSO in the current clan roster — a
 * contradiction, since Alumni should only ever contain departed players.
 * Such a row is residue from an old Type B rename that renamed instead of
 * removed, and its stale left_cycle will keep triggering false-positive
 * purges of an active member's history every night until removed.
 *
 * Two-step by design (no getUi() dependency — works from the Script Editor,
 * not just the spreadsheet menu, which SpreadsheetApp.getUi() cannot):
 *   Step 1: run with CONFIRM_DELETE=false (default) — logs findings only.
 *   Step 2: review the log, flip CONFIRM_DELETE=true, run again to delete.
 * Safe to re-run either way — a no-op once the contamination is cleared.
 */
function cleanupStaleAlumniForActivePlayers() {
  const CONFIRM_DELETE = false; // ← flip to true after reviewing the log, then re-run
  const ss = SpreadsheetApp.getActiveSpreadsheet();
  const currentNicks = new Set(getLatestNicks_(ss));
  const alumSh = ss.getSheetByName(SHEETS.ALUMNI);
  const alumLR = alumSh.getLastRow();
  if (alumLR <= 1) { Logger.log('Alumni пуст — нечего чистить.'); return; }
  const ncols = Math.min(AA_COLS, alumSh.getLastColumn());
  const alumData = alumSh.getRange(2, 1, alumLR-1, ncols).getValues();
  const contaminated = alumData.filter(r => currentNicks.has(r[AA.NICK]));
  if (!contaminated.length) {
    Logger.log('✅ Чисто — ни один активный игрок не числится в Alumni.');
    return;
  }
  Logger.log('🔴 Найдено противоречий: ' + contaminated.length);
  contaminated.forEach(r => Logger.log('  ' + r[AA.NICK] + ': left_cycle=' + r[AA.LEFT_CYCLE] +
                                        ', exit=' + r[AA.EXIT]));
  if (!CONFIRM_DELETE) {
    Logger.log('\nℹ️ Это был dry-run (CONFIRM_DELETE=false) — ничего не удалено.');
    Logger.log('   Проверь список выше. Если всё верно — открой файл, поставь');
    Logger.log('   CONFIRM_DELETE=true в первой строке функции, и запусти снова.');
    return;
  }
  const kept = alumData.filter(r => !currentNicks.has(r[AA.NICK]));
  alumSh.getRange(2, 1, alumLR-1, alumSh.getLastColumn()).clearContent();
  if (kept.length > 0) alumSh.getRange(2, 1, kept.length, kept[0].length).setValues(kept);
  Logger.log('✅ Удалено ' + contaminated.length + ' строк(и) из Alumni. ' +
             'Их история в Snapshots/Activity Log больше не будет стираться ночной чисткой.');
  log_('cleanupStaleAlumniForActivePlayers: removed ' + contaminated.length + ' contaminated rows');
}
// ╔══════════════════════════════════════════════════════════════╗
// ║  3. ПРОВЕРКА ВНЕШНИХ СЕРВИСОВ                                ║
// ╚══════════════════════════════════════════════════════════════╝
// Расходуют кредиты прокси и требуют живых куки Gaijin.
/**
 * Test Firecrawl with a single known player.
 * Works both from menu (with dialog) and from Script Editor (Logger only).
 * Shows HTML diagnostics to debug zero-values.
 * Wired to menu: "🧪 Тест: один профиль (Firecrawl)"
 */
function testFirecrawlProfile() {
  const testNick = MANUAL_NICK;
  if (!testNick) { Logger.log('MANUAL_NICK пуст — впиши ник в начале wt_manual.gs.'); return; }
  let ui = null;
  try { ui = SpreadsheetApp.getUi(); } catch(e) { /* no UI context */ }
  if (ui) ui.alert('⏳ Запрашиваю профиль ' + testNick + ' через Firecrawl...\n\nМожет занять 5-15 секунд.');
  else Logger.log('⏳ Запрашиваю профиль ' + testNick + ' через Firecrawl...');
  const targetUrl = CONFIG.PLAYER_URL_BASE + encodeURIComponent(testNick);
  // ── Единственный запрос: markdown + html за 1 кредит ──────────
  let rawJson = null;
  let httpCode = 0;
  let fetchError = null;
  try {
    const res = UrlFetchApp.fetch('https://api.firecrawl.dev/v2/scrape', {
      method:      'post',
      contentType: 'application/json',
      headers:     { 'Authorization': 'Bearer ' + CONFIG.FIRECRAWL_KEY },
      payload:     JSON.stringify({
        url:             targetUrl,
        formats:         ['markdown', 'html'],   // оба формата, 1 кредит
        onlyMainContent: false,
        waitFor:         2000,
        maxAge:          1000,
      }),
      muteHttpExceptions: true,
    });
    httpCode = res.getResponseCode();
    if (httpCode === 200) rawJson = JSON.parse(res.getContentText());
  } catch(e) {
    fetchError = e.toString();
  }
  // ── Парсинг markdown ──────────────────────────────────────────
  let parseResult = { ok:false, status:'❌', missions_arcade:0, missions_realistic:0, missions_sim:0, play_time_hours:0 };
  let md = '';
  if (rawJson && rawJson.success && rawJson.data && rawJson.data.markdown) {
    md = rawJson.data.markdown;
    if (md.includes('Completed missions')) {
      parseResult = parsePlayerProfileMd_(md);
    } else {
      parseResult.status = '⚠️ нет "Completed missions" в markdown';
    }
  }
  // ── HTML диагностика ──────────────────────────────────────────
  const diag = { hasUserStat: false, tabs: {} };
  if (rawJson && rawJson.data && rawJson.data.html) {
    const html = rawJson.data.html;
    diag.hasUserStat = html.includes('user-stat__list');
    ['arcadeFightTab', 'historyFightTab', 'simulationFightTab'].forEach(tab => {
      const re    = new RegExp('class="user-stat__list ' + tab + '[^"]*"[^>]*>([\\s\\S]*?)<\\/ul>');
      const match = html.match(re);
      if (match) {
        const items = [];
        const liRe  = /<li[^>]*>([\s\S]*?)<\/li>/g;
        let m;
        while ((m = liRe.exec(match[1])) !== null)
          items.push(m[1].replace(/<[^>]+>/g,'').replace(/,/g,'').trim());
        diag.tabs[tab] = items;
      } else {
        diag.tabs[tab] = null;
      }
    });
  }
  // ── Сборка сообщения ─────────────────────────────────────────
  let msg = '=== Firecrawl тест — ' + testNick + ' ===\n';
  msg += '\n--- 1 запрос / 1 кредит ---\n';
  msg += 'HTTP: ' + httpCode + (fetchError ? '  ERROR: ' + fetchError : '') + '\n';
  msg += '\n--- Парсинг markdown ---\n';
  msg += (parseResult.ok ? '✅ Успех' : '❌ Ошибка') + '  статус=' + parseResult.status + '\n';
  msg += 'Миссии:    аркада=' + parseResult.missions_arcade +
         ' реал=' + parseResult.missions_realistic +
         ' сим=' + parseResult.missions_sim + '\n';
  msg += 'Play time: ' + parseResult.play_time_hours + 'h\n';
  msg += '\nMarkdown (первые 400 симв.):\n' + md.substring(0, 400).replace(/\n/g, '↵') + '\n';
  msg += '\n--- HTML диагностика ---\n';
  msg += 'Has user-stat__list: ' + diag.hasUserStat + '\n';
  ['arcadeFightTab', 'historyFightTab', 'simulationFightTab'].forEach(tab => {
    const items = diag.tabs[tab];
    msg += '[' + tab + ']: ' + (items ? JSON.stringify(items) : 'NOT FOUND') + '\n';
  });
  if (ui) ui.alert('Firecrawl тест — ' + testNick, msg, ui.ButtonSet.OK);
  Logger.log(msg);
}
/**
 * Entry point: menu-triggered test fetch of raw replay data for one player.
 * Writes results to "🧪 Replay Test" sheet for manual inspection.
 * Wired to menu: "🧪 EXPERIMENTAL: Replay API — сырой дамп"
 */
// Запуск конкретного ника из редактора: выбрать в списке Run эту функцию.
// Через список аргумент не передать — GAS всегда вызывает без аргументов,
// поэтому ник берётся из MANUAL_NICK в начале файла.
function testReplayAPIForNick() {
  testReplayAPI(MANUAL_NICK);
}
function testReplayAPI(nick) {
  let ui = null;
  try { ui = SpreadsheetApp.getUi(); } catch(e) { /* no UI context — running from Script Editor */ }
  if (!CONFIG.GAIJIN_COOKIES) {
    const msg = '❌ GAIJIN_COOKIES пустой (wt_secrets.gs).\n' +
      'Открой warthunder.com в браузере (залогинен),\n' +
      'DevTools → Network → любой запрос к warthunder.com →\n' +
      'Headers → Cookie → скопируй всю строку → вставь в GAIJIN_COOKIES в wt_secrets.gs.';
    if (ui) ui.alert(msg); else Logger.log(msg);
    return;
  }
  // Ник берётся из аргумента, если функцию зовут ИЗ КОДА. Из редактора
  // аргумент передать нельзя — для запуска руками есть обёртка
  // testReplayAPIForNick() выше, она берёт MANUAL_NICK.
  const testNick = nick || MANUAL_NICK;
  if (!testNick) { Logger.log('MANUAL_NICK пуст — впиши ник в начале wt_manual.gs.'); return; }
  if (ui) ui.alert('⏳ Запрашиваю реплеи ' + testNick + '...');
  else Logger.log('⏳ Запрашиваю реплеи ' + testNick + '...');
  const result = fetchReplaysForPlayer_(testNick, 20, 1);
  if (!result.ok) {
    const msg = '❌ Ошибка: ' + result.error + '\n' +
      'Если HTTP 401/403 или "no items" — куки протухли, обнови их.';
    if (ui) ui.alert(msg); else Logger.log(msg);
    log_('testReplayAPI: ' + result.error);
    return;
  }
  writeReplayTestSheet_(result.items);
  const doneMsg = `✅ Получено ${result.items.length} реплеев из ${result.totalCount} всего.\n` +
    `Записано в лист "${SHEETS.REPLAY_TEST}".`;
  if (ui) ui.alert(doneMsg); else Logger.log(doneMsg);
  log_('testReplayAPI OK: ' + result.items.length + '/' + result.totalCount + ' for ' + testNick);
}
// Write raw replay results to the test sheet for manual inspection.
// Overwrites the sheet contents each run — this is a scratch/debug sheet.
// Used only by testReplayAPI() above.
function writeReplayTestSheet_(items) {
  const ss = SpreadsheetApp.getActiveSpreadsheet();
  let sh = ss.getSheetByName(SHEETS.REPLAY_TEST);
  if (!sh) sh = ss.insertSheet(SHEETS.REPLAY_TEST);
  sh.clearContents();
  sh.clearFormats();
  const headers = ['session_id', 'title', 'mode', 'start_utc', 'end_utc', 'duration_min', 'players_total', 'url'];
  sh.appendRow(headers);
  sh.getRange(1, 1, 1, headers.length)
    .setFontWeight('bold').setBackground('#1a1a2e').setFontColor('#ffffff');
  sh.setFrozenRows(1);
  const rows = items.map(it => {
    const start    = new Date(it.startTime * 1000);
    const end      = new Date(it.endTime * 1000);
    const durMin   = Math.round((it.endTime - it.startTime) / 60);
    const teamSize = Object.values(it.players || {})
      .reduce((sum, arr) => sum + arr.length, 0);
    return [
      it.sessionIdHex,
      (it.title || '').trim(),
      it.gameMode,
      fmtTs_(start),
      fmtTs_(end),
      durMin,
      teamSize,
      it.url,
    ];
  });
  if (rows.length > 0) {
    sh.getRange(2, 1, rows.length, headers.length).setValues(rows);
  }
  sh.setColumnWidth(1, 130); sh.setColumnWidth(2, 220);
  sh.setColumnWidth(3, 80);  sh.setColumnWidth(4, 140);
  sh.setColumnWidth(5, 140); sh.setColumnWidth(8, 280);
  log_('writeReplayTestSheet_: ' + rows.length + ' rows written');
}

// wt_manual.gs — перепись Script Properties по префиксам, только чтение
function reportScriptPropsByPrefix() {
  const all = PropertiesService.getScriptProperties().getProperties();
  const agg = {};
  Object.keys(all).forEach(k => {
    const m = k.match(/^([A-Za-z]+_)/);
    const p = m ? m[1] : k;
    const a = agg[p] || (agg[p] = { n: 0, b: 0 });
    a.n++; a.b += k.length + String(all[k]).length;
  });
  let total = 0;
  Object.keys(agg).sort((x, y) => agg[y].b - agg[x].b).forEach(p => {
    total += agg[p].b;
    Logger.log('%s  ключей: %s  ~%s КБ', p, String(agg[p].n), String(Math.round(agg[p].b / 1024)));
  });
  Logger.log('всего ~%s КБ из 500', String(Math.round(total / 1024)));
}

// ╔══════════════════════════════════════╗
// ║      РУЧНАЯ ПРАВКА ЦИКЛА (окно)      ║
// ╚══════════════════════════════════════╝
// Правится РЕЗУЛЬТАТ движка, а не снимки. Снимки — наблюдение: total
// действительно вырос, и трогать их нельзя (append-only, knowledge.md §2, «Инварианты»). Неверен
// бывает вывод: вливание пришло за цикл старше окна (реальный случай
// 22.09, c22) или между двумя вливаниями не было верного снимка. Такой цикл
// движок вывести не может в принципе, значение берётся из истории наград в игре.
//
// Статус PS_MANUAL переживает пересчёт — поставленное здесь значение
// движок больше не трогает.

/** Окно ручной правки цикла: ник, цикл, новое значение. */
function manualFixDialog() {
  const html = HtmlService.createHtmlOutput(mfxHtml_()).setWidth(560).setHeight(600);
  SpreadsheetApp.getUi().showModalDialog(html, '✍️ Ручная правка цикла');
}

/** Данные для окна: ники, циклы окна, последние правки. */
function mfxInit() {
  const ss = SpreadsheetApp.getActiveSpreadsheet();
  const sh = ss.getSheetByName(SHEETS.ACTIVITY_LOG);
  const nicks = sh.getRange(2, AL.NICK + 1, sh.getLastRow() - 1, 1).getValues()
    .map(function (r) { return String(r[0] || ''); }).filter(String).sort();
  const cur = getCycleNumber(new Date());
  const cycles = [];
  for (let c = cur; c > cur - POINTS_HISTORY_CYCLES - 1; c--) {
    cycles.push({ n: c, label: c + ' (' + mfxCycleDate_(c) + ')' });
  }
  return { nicks: nicks, cycles: cycles, recent: mfxLog_() };
}

function mfxCycleDate_(c) {
  return Utilities.formatDate(getCycleDates_(c).end, 'UTC', 'dd.MM');
}

/** Что сейчас стоит у игрока в этом цикле. */
function mfxCurrent(nick, cycle) {
  const row = mfxRow_(SpreadsheetApp.getActiveSpreadsheet(), nick);
  if (!row) return { ok: false, msg: 'нет строки в Activity Log' };
  const hist = decodePointsHistory_(sanitizePointsHistory_(row.data[AL.POINTS_HISTORY]));
  const stat = decodeCycleStatus_(row.data[AL.POINTS_CYCLE_STATUS] || '');
  const c = parseInt(cycle);
  return {
    ok: true,
    value: (hist[c] !== undefined) ? hist[c] : null,
    status: stat[c] || '',
  };
}

/** Записывает значение со статусом PS_MANUAL. Возвращает было/стало. */
function mfxApply(nick, cycle, points) {
  const ss = SpreadsheetApp.getActiveSpreadsheet();
  const c = parseInt(cycle), v = parseInt(points);
  if (!isFinite(c)) return { ok: false, msg: 'цикл не выбран' };
  if (!isFinite(v) || v < 0 || v > CONFIG.MAX_PER_CYCLE) return { ok: false, msg: 'значение вне 0…' + CONFIG.MAX_PER_CYCLE };
  const row = mfxRow_(ss, nick);
  if (!row) return { ok: false, msg: 'нет строки в Activity Log' };

  const hist = decodePointsHistory_(sanitizePointsHistory_(row.data[AL.POINTS_HISTORY]));
  const stat = decodeCycleStatus_(row.data[AL.POINTS_CYCLE_STATUS] || '');
  const was = (hist[c] !== undefined) ? hist[c] : null;
  hist[c] = v;
  stat[c] = PS_MANUAL;
  const sh = ss.getSheetByName(SHEETS.ACTIVITY_LOG);
  sh.getRange(row.n, AL.POINTS_HISTORY + 1).setNumberFormat('@').setValue(encodePointsHistory_(hist));
  sh.getRange(row.n, AL.POINTS_CYCLE_STATUS + 1).setNumberFormat('@').setValue(encodeCycleStatus_(stat));

  const rec = { nick: nick, cycle: c, was: (was === null ? '—' : was), now: v, ts: fmtTs_(new Date()) };
  mfxLog_(rec);
  log_('ручная правка: ' + nick + ' c' + c + ': ' + rec.was + ' → ' + v + ' (PS_MANUAL)');
  return { ok: true, rec: rec, recent: mfxLog_() };
}

function mfxRow_(ss, nick) {
  const sh = ss.getSheetByName(SHEETS.ACTIVITY_LOG);
  const data = sh.getRange(2, 1, sh.getLastRow() - 1, AL_COLS).getValues();
  for (let i = 0; i < data.length; i++) {
    if (String(data[i][AL.NICK]) === String(nick)) return { data: data[i], n: i + 2 };
  }
  return null;
}

// Последние правки — в свойствах скрипта: в таблице их показать негде, а
// без них непонятно, применилось ли нажатие.
function mfxLog_(rec) {
  const props = PropertiesService.getScriptProperties();
  let list = [];
  try { list = JSON.parse(props.getProperty('MFX_LOG') || '[]'); } catch (e) { list = []; }
  if (rec) {
    list.unshift(rec);
    props.setProperty('MFX_LOG', JSON.stringify(list.slice(0, 20)));
  }
  return list.slice(0, 10);
}

function mfxHtml_() {
  return '' +
'<!DOCTYPE html><html><head><base target="_top"><style>' +
'body{font:13px/1.45 Roboto,Arial,sans-serif;margin:16px;color:#202124}' +
'label{display:block;margin:12px 0 4px;color:#5f6368}' +
'select,input{width:100%;padding:7px;border:1px solid #dadce0;border-radius:4px;font-size:13px}' +
'#now{margin:14px 0;padding:10px;background:#f1f3f4;border-radius:4px}' +
'#now b{font-size:15px}' +
'.row{display:flex;gap:10px}.row>div{flex:1}' +
'button{margin-top:16px;padding:9px 18px;border:0;border-radius:4px;font-size:13px;cursor:pointer}' +
'#apply{background:#3b4a2c;color:#fff}#apply:disabled{background:#c5c9bd;cursor:default}' +
'#msg{margin-top:12px;min-height:18px}.err{color:#c0392b}.ok{color:#1e7e34}' +
'table{width:100%;border-collapse:collapse;margin-top:8px;font-size:12px;color:#5f6368}' +
'td{padding:3px 6px;border-top:1px solid #eee}h4{margin:22px 0 0;color:#5f6368;font-weight:500}' +
'</style></head><body>' +
'<div class="row"><div><label>Игрок</label><select id="nick"></select></div>' +
'<div><label>Цикл</label><select id="cycle"></select></div></div>' +
'<div id="now">Сейчас: <b id="cur">—</b> <span id="st"></span></div>' +
'<label>Новое значение (0…360)</label><input id="val" type="number" min="0" max="360" step="1">' +
'<button id="apply" disabled>Применить</button>' +
'<div id="msg"></div>' +
'<h4>Последние правки</h4><table id="log"></table>' +
'<script>' +
'var S=document.getElementById.bind(document);' +
'function fill(d){var n=S("nick");d.nicks.forEach(function(x){n.add(new Option(x,x))});' +
'var c=S("cycle");d.cycles.forEach(function(x){c.add(new Option(x.label,x.n))});' +
'renderLog(d.recent);load();}' +
'function renderLog(l){S("log").innerHTML=(l||[]).map(function(r){' +
'return "<tr><td>"+r.ts+"</td><td>"+r.nick+"</td><td>c"+r.cycle+"</td><td>"+r.was+" → "+r.now+"</td></tr>"}).join("");}' +
'function load(){S("cur").textContent="…";S("st").textContent="";S("apply").disabled=true;' +
'google.script.run.withSuccessHandler(function(r){' +
'S("cur").textContent=r.ok?(r.value===null?"нет значения":r.value):r.msg;' +
'S("st").textContent=(r.ok&&r.status)?"("+r.status+")":"";' +
'S("apply").disabled=!r.ok;}).mfxCurrent(S("nick").value,S("cycle").value);}' +
'S("nick").onchange=load;S("cycle").onchange=load;' +
'S("apply").onclick=function(){var b=S("apply");b.disabled=true;S("msg").textContent="…";' +
'google.script.run.withSuccessHandler(function(r){' +
'if(!r.ok){S("msg").className="err";S("msg").textContent=r.msg;b.disabled=false;return;}' +
'S("msg").className="ok";S("msg").textContent=r.rec.nick+" c"+r.rec.cycle+": "+r.rec.was+" → "+r.rec.now+" (принято офицером)";' +
'renderLog(r.recent);load();})' +
'.withFailureHandler(function(e){S("msg").className="err";S("msg").textContent=e.message;b.disabled=false;})' +
'.mfxApply(S("nick").value,S("cycle").value,S("val").value);};' +
'google.script.run.withSuccessHandler(fill).mfxInit();' +
'</script></body></html>';
}


/** Ушедшие, чей уход не попал в Alumni (раньше терялся повторный уход) — только журнал. */
function repairMissedDeparturesDryRun() { repairMissedDepartures_(false); }

/** Дописывает в Alumni пропущенные уходы. */
function repairMissedDeparturesApply() { repairMissedDepartures_(true); }

// Раньше detectAlumni_ пропускал ник, уже бывший в Alumni, и
// повторный уход терялся (реальный случай 23.09). Ищем тех, кого нет в
// последнем снимке, чей последний снимок позже последнего записанного
// ухода, и дописываем уход так же, как его записал бы detectAlumni_.
// Смотрим только последние 45 дней: дальше чистка могла унести строки, и
// «последний снимок» перестаёт значить «последний раз в полку».
function repairMissedDepartures_(apply) {
  const ss = SpreadsheetApp.getActiveSpreadsheet();
  const rows = snapshotHistoryRows_(ss);
  const roster = {};
  getLatestNicks_(ss).forEach(function (n) { roster[n] = true; });

  const times = [];
  const last = {};   // ник → последняя строка
  rows.forEach(function (r) {
    const k = tsToStr_(r[SC.TS]);
    times.push(k);
    if (!last[r[SC.NICK]] || k > tsToStr_(last[r[SC.NICK]][SC.TS])) last[r[SC.NICK]] = r;
  });
  const uniq = [...new Set(times)].sort();

  const alumSh = ss.getSheetByName(SHEETS.ALUMNI);
  const alum = alumSh.getLastRow() > 1
    ? alumSh.getRange(2, 1, alumSh.getLastRow() - 1, Math.min(AA_COLS, alumSh.getLastColumn())).getValues() : [];
  const lastExit = {};
  alum.forEach(function (r) {
    const k = tsToStr_(r[AA.LAST_TS]);
    if (!lastExit[r[AA.NICK]] || k > lastExit[r[AA.NICK]]) lastExit[r[AA.NICK]] = k;
  });

  const border = new Date(Date.now() - 45 * 86400000).toISOString();
  const add = [];
  Object.keys(last).forEach(function (nick) {
    if (roster[nick]) return;
    const r = last[nick], lastTs = tsToStr_(r[SC.TS]);
    if (lastTs < border) return;
    if (lastExit[nick] && lastExit[nick] >= lastTs) return;           // уход записан
    const next = uniq.filter(function (t) { return t > lastTs; })[0];
    if (!next) return;
    const nextD = parseSnapTs_(next);
    const own = rows.filter(function (x) { return x[SC.NICK] === nick; })
      .sort(function (a, b) { return a[SC.CYCLE] - b[SC.CYCLE]; });
    const acts = calcDeltas_(own);
    const avg = acts.length ? Math.round(acts.reduce(function (s, v) { return s + v; }, 0) / acts.length) : 0;
    add.push([nick, getKnownUid_(nick) || '', r[SC.ROLE], r[SC.JOIN],
              nextD.toISOString().split('T')[0], r[SC.TOTAL], acts.length, avg, lastTs,
              getCycleNumber(nextD)]);
  });

  if (!add.length) { Logger.log('пропущенных уходов нет'); return; }
  add.forEach(function (a) {
    Logger.log((apply ? '✅ ' : '• ') + a[0] + ': последний снимок ' + a[8] + ', уход в цикле ' + a[9] +
               ', total ' + a[5] + (lastExit[a[0]] ? ' (прошлый уход записан ' + lastExit[a[0]] + ')' : ''));
  });
  if (!apply) { Logger.log('это только план — применить: repairMissedDeparturesApply()'); return; }
  alumSh.getRange(alumSh.getLastRow() + 1, 1, add.length, AA_COLS).setValues(add);
}


/** Ищет бои, начиная с игрока; предназначена для вызова из редактора и кода. */
function sqrFindByNick(seed, hours) {
  seed = String(seed || '').trim();
  hours = Math.min(72, Math.max(1, Number(hours) || 24));
  if (!seed) throw new Error('Укажите ник игрока');
  return sqrRun_('findnick', function (ss, now) {
    const t0 = Date.now(), from = now.getTime() - hours * 3600000;
    const roster = sqrRoster_(ss, true), known = sqrKnownSessions_(ss);
    const found = {}, seen = {}, queue = [seed];
    let requests = 0, errors = 0;
    // Напарников берём из составов найденных боёв: так находится и второй отряд.
    // Пауза и потолок запросов — Replay API отвечает HTML вместо JSON при частых запросах.
    while (queue.length && requests < 20 && Date.now() - t0 < 90000) {
      const nick = queue.shift();
      if (seen[nick]) continue;
      seen[nick] = true;
      for (let page = 1; page <= SQR.POLL_MAX_PAGES; page++) {
        if (requests) Utilities.sleep(2000);
        requests++;
        const res = fetchReplaysForPlayer_(nick, SQR.POLL_LIMIT, page, 'clanBattle');
        if (!res.ok) { errors++; sqrLog_('findnick', 0, nick + ', стр. ' + page + ': ' + res.error); break; }
        const items = res.items || [];
        let oldest = Infinity;
        items.forEach(function (it) {
          if (!it || !it.clanBattle) return;
          const end = (it.endTime || 0) * 1000;
          if (end > 0) oldest = Math.min(oldest, end);
          const x = sqrItem_(it, roster);
          if (!x || !x.completed || x.start < from) return;
          found[x.sid] = x;
          x.ours.forEach(function (n) { if (roster.nicks[n] && !seen[n]) queue.push(n); });
        });
        if (items.length < SQR.POLL_LIMIT || oldest < from) break;
      }
    }
    const todo = Object.keys(found).filter(function (sid) { return !known[sid]; })
      .sort(function (p, q) { return found[p].start - found[q].start; });
    const st = sqrState_(), failed = [];
    let done = 0, cards = 0, cardsBlocked = false, stop = '';
    // Игроки найденных боёв попадают в оперативный опрос (pollRecent) — так же, как после обычного опроса.
    st.pollRecent = st.pollRecent || {};
    Object.keys(found).forEach(function (sid) {
      const f = found[sid], played = f.end || f.start;
      if (played && now.getTime() - played < SQR.LOOKBACK_H * 3600000) {
        (f.ours || []).forEach(function (n) { if (roster.nicks[n]) st.pollRecent[n] = Math.max(st.pollRecent[n] || 0, played); });
      }
    });
    for (let i = 0; i < todo.length; i++) {
      if (Date.now() - t0 > 240000) { stop = 'бюджет времени'; break; }
      const sid = todo[i], f = found[sid];
      const P = { tries: 0, map: f.map, start: f.start, end: f.end, members: f.members, theirs: f.theirs };
      const x = sqrProcess_(ss, sid, P, null, roster, now);
      if (!x.ok) { failed.push(sid + ': ' + x.reason); continue; }
      if (x.queue) sqrQueueCard_(st, sid, x.queue);
      if (x.rate) (st.rate = st.rate || {})[sid] = { at: now.getTime() };
      delete st.pend[sid]; delete st.live[sid];
      sqrRetryDone_(ss, sid);
      done++;
      // Старый бой карточку при разборе не получает (CARD_MAX_AGE_MIN): отправляем сами, по порядку.
      if (!x.posted && !x.queue && !cardsBlocked) {
        const s = (sqrSendCardFromArchive_(ss, sid, now) || {}).summary || '';
        if (/карточка отправлена/.test(s)) cards++;
        else if (/Discord не принял/.test(s)) cardsBlocked = true;
        Utilities.sleep(2000);
      }
    }
    sqrSaveState_(st);
    return { summary: 'ник ' + seed + ', за ' + hours + ' ч: в выдаче ' + Object.keys(found).length + ', новых ' + todo.length +
      ', разобрано ' + done + ', карточек ' + cards + ', ошибок разбора ' + failed.length + ', ошибок запросов ' + errors +
      (cardsBlocked ? ', карточки остановил Discord (429/1015) — повторите' : '') +
      (stop ? ', остановка: ' + stop + ' — запустите ещё раз' : '') +
      (failed.length ? '\n' + failed.slice(0, 5).join('\n') : '') };
  });
}

/** Запускает поиск боёв по нику из меню. */
function sqrFindByNickPrompt() {
  const ui = SpreadsheetApp.getUi();
  const a = ui.prompt('🔎 Найти бои по нику', 'Ник игрока, который точно играл. Через запятую — за сколько часов искать (по умолчанию 24, не больше 72):', ui.ButtonSet.OK_CANCEL);
  if (a.getSelectedButton() !== ui.Button.OK) return;
  const parts = a.getResponseText().split(',');
  const seed = parts[0].trim();
  if (!seed) return;
  const result = sqrFindByNick(seed, parts[1]);
  sqrAlert_('🔎 ' + (result && result.summary || 'см. журнал'));
}

function sqrSendMissingCardsApply() {
  if (typeof sqrRun_ !== 'function') { Logger.log('wt_sqbreplay.gs не найден'); return; }
  const r = sqrRun_('sendmissing', function (ss, now) {
    const t0 = Date.now();
    // От старых к новым: Discord показывает карточки в порядке отправки.
    const rows = sqrReadBattles_(ss, function (b) {
      return String(b.day).indexOf(SQR_SEND_MISSING_DAY) === 0 && !b.msg_id &&
        SQR_SEND_MISSING_SKIP.indexOf(String(b.session_id)) < 0;
    }).sort(function (a, b) {
      const x = parseSnapTs_(a.started_utc), y = parseSnapTs_(b.started_utc);
      return (x ? x.getTime() : 0) - (y ? y.getTime() : 0);
    });
    let sent = 0, skipped = 0, stop = '';
    for (let i = 0; i < rows.length; i++) {
      if (Date.now() - t0 > 200000) { stop = 'бюджет времени'; break; }
      const s = sqrSendCardFromArchive_(ss, String(rows[i].session_id), now).summary || '';
      if (/карточка отправлена/.test(s)) sent++;
      // После отказа Discord остальные пойдут вне порядка и упрутся в тот же 429/1015.
      else if (/Discord не принял/.test(s)) { stop = s; break; }
      else skipped++;
      Utilities.sleep(2500);
    }
    return { summary: 'всего без карточки ' + rows.length + ', отправлено ' + sent + ', пропущено ' + skipped +
      (stop ? ', остановка: ' + stop + ' — запустите ещё раз' : '') };
  });
  sqrAlert_('📨 ' + (r && r.summary || 'см. журнал'));
}
