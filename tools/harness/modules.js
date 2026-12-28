// Синтетика модулей: ядро работает при любом наборе модулей.
// Сценарии — все 9 сочетаний «включён / выключен в Config / файла нет» для
// двух модулей. Код выхода 0 — всё прошло.
'use strict';
const vm = require('vm');
const { load } = require('./harness');
const { runGolden } = require('./golden');

const SQ = 'wt_squadron.gs', DC = 'wt_discord.gs';
const SCENARIOS = [
  { name: 'все включены',              exclude: [],       off: [] },
  { name: 'squadron выключен в Config', exclude: [],       off: ['squadron'] },
  { name: 'discord выключен в Config',  exclude: [],       off: ['discord'] },
  { name: 'оба выключены в Config',     exclude: [],       off: ['squadron', 'discord'] },
  { name: 'нет файла squadron',         exclude: [SQ],     off: [] },
  { name: 'нет файла discord',          exclude: [DC],     off: [] },
  { name: 'нет обоих файлов',           exclude: [SQ, DC], off: [] },
  { name: 'squadron выкл, нет discord', exclude: [DC],     off: ['squadron'] },
  { name: 'нет squadron, discord выкл', exclude: [SQ],     off: ['discord'] },
];

// Снимки трёх игроков за последние шесть циклов: хватает, чтобы движок
// посчитал историю, а Report собрал таблицу и блок кика.
function seed(p) {
  const run = code => vm.runInContext(code, p.ctx);
  run(`(function () {
    const ss = SpreadsheetApp.getActiveSpreadsheet();
    const sh = ss.getSheetByName(SHEETS.SNAPSHOTS);
    const cur = getCycleNumber(new Date());
    const rows = [];
    const players = [['Alpha', 'Commander', 360], ['Bravo', 'Private', 120], ['Charlie', 'Private', 0]];
    for (let c = cur - 5; c <= cur; c++) {
      const d = getCycleDates_(c).start;
      [0, 12].forEach(function (h) {
        const ts = new Date(d.getTime() + (h + 1) * 3600000).toISOString();
        players.forEach(function (pl, i) {
          const row = new Array(SC_COLS).fill('');
          row[SC.TS] = ts; row[SC.CYCLE] = c; row[SC.NICK] = pl[0];
          row[SC.TOTAL] = pl[2] * (c - cur + 6) + (h ? pl[2] : 0);
          row[SC.ROLE] = pl[1]; row[SC.JOIN] = '01.01.2026';
          // clan_rating: число, ноль и пусто — все три случая колонки «Полковые»
          row[SC.RATING] = [100, 0, ''][i];
          rows.push(row);
        });
      });
    }
    sh.getRange(2, 1, rows.length, SC_COLS).setValues(rows);
    ensureActivityLogRows_(ss, players.map(function (pl) { return pl[0]; }));
  })()`);
}

// Модули не из этого репозитория могли бы сами отвечать на проверяемые поля.
const ownOnly = X => Object.keys(X).filter(k => /^wtModule_/.test(k) && !/_(squadron|discord)$/.test(k)).forEach(k => { X[k] = undefined; });

function menuOf(p) {
  const m = p.gas.state.uiCalls.filter(c => c[0] === 'menu').pop();
  const flat = [];
  (function walk(items) { items.forEach(i => { if (i[0] === 'item') flat.push(i[2]); if (i[0] === 'sub') { flat.push('[' + i[1] + ']'); walk(i[2]); } }); })(m ? m[2] : []);
  return flat;
}

let failed = 0;
function check(cond, label) { if (!cond) { failed++; console.log('   ❌ ' + label); } }

// Статическая проверка: globalThis в src — только для поиска функций
// wtModule_*. Константы модулей проверяются через typeof X !== 'undefined'.
{
  const fs = require('fs'), path = require('path');
  const src = path.resolve(__dirname, '../../src');
  fs.readdirSync(src).filter(f => f.endsWith('.gs')).forEach(f => {
    fs.readFileSync(path.join(src, f), 'utf8').split('\n').forEach((l, i) => {
      if (/globalThis/.test(l) && !/wtModule_|globalThis\[k\]|getOwnPropertyNames\(globalThis\)/.test(l)) check(false, `${f}:${i + 1}: globalThis не для wtModule_*`);
    });
  });
}

for (const sc of SCENARIOS) {
  console.log('\n== ' + sc.name);
  const g = runGolden({ exclude: sc.exclude });
  check(g.ok, 'Golden ' + (g.error || g.pass + '/' + (g.pass + g.fail)));

  const p = load({ secrets: 'example', exclude: sc.exclude });
  ownOnly(p.ctx);
  check(!p.loadErrors.length, 'загрузка: ' + p.loadErrors.join('; '));
  const run = code => vm.runInContext(code, p.ctx);
  const errors = [];
  const step = (label, fn) => { try { fn(); } catch (e) { errors.push(label + ': ' + e.message); } };
  const hasSq = !sc.exclude.includes(SQ), hasDc = !sc.exclude.includes(DC);
  const onSq = hasSq && !sc.off.includes('squadron'), onDc = hasDc && !sc.off.includes('discord');

  step('setup', () => p.call('setup'));
  step('seed', () => seed(p));
  sc.off.forEach(n => step('config ' + n, () => run(`setConfig_(SpreadsheetApp.getActiveSpreadsheet(), 'module_${n}', false); WT_MODULE_ON_ = null;`)));

  step('onOpen', () => p.call('onOpen'));
  const menu = menuOf(p);
  check(menu.includes('sqbCloseEveningNow') === onSq, 'меню: «Закрыть вечер» ' + (onSq ? 'нет' : 'есть'));
  check(menu.includes('[⚔️ Полковые]') === onSq, 'меню: подменю полковых ' + (onSq ? 'нет' : 'есть'));
  check(menu.includes('[💬 Discord]') === onDc, 'меню: подменю Discord ' + (onDc ? 'нет' : 'есть'));
  check(menu.includes('manualFixDialog') && menu.includes('showVersion'), 'меню: пункты ядра на месте');

  step('resetTriggers', () => p.call('resetTriggers'));
  const trig = p.gas.state.triggers.map(t => t.fn);
  check(trig.includes('runSquadronTick') === onSq, 'триггер полковых ' + (onSq ? 'не поставлен' : 'поставлен'));
  check(trig.includes('runDiscordHourly') === onDc, 'триггер Discord ' + (onDc ? 'не поставлен' : 'поставлен'));
  check(trig.includes('runClanSnapshot') && trig.includes('onEditInstallable'), 'триггеры ядра на месте');

  step('runPointsRecalculation', () => p.call('runPointsRecalculation', true));
  step('rebuildReport_', () => run('rebuildReport_(SpreadsheetApp.getActiveSpreadsheet())'));
  const rep = p.gas.state.ss._sheets['📊 Report'];
  check(rep._s.hiddenCols.has(3) === !onDc, 'колонка D ' + (onDc ? 'спрятана' : 'не спрятана'));
  check(rep.getLastRow() >= 8, 'Report построен (строк ' + rep.getLastRow() + ')');

  // Колонка «Полковые» (N): без модуля — clan_rating из последней строки
  // игрока в Snapshots как есть; с модулем — ячейка модуля «бои / рейтинг».
  const hdrN = rep.getRange(5, 14).getValue();
  check(hdrN === 'Полковые', 'заголовок колонки N: ' + hdrN);
  const sqCol = {};
  rep.getRange(6, 1, 3, 16).getValues().forEach(r => { sqCol[String(r[3]).replace(/^🏖️ /, '')] = String(r[13]); });
  if (onSq) {
    check(!['100', '0'].includes(sqCol.Alpha) && !['100', '0'].includes(sqCol.Bravo),
      'с модулем в N не сырой рейтинг: ' + JSON.stringify(sqCol));
  } else {
    check(sqCol.Alpha === '100' && sqCol.Bravo === '0' && sqCol.Charlie === '—',
      'без модуля N = clan_rating как есть (100 / 0 / —): ' + JSON.stringify(sqCol));
  }

  step('tidySheets', () => p.call('tidySheets'));
  const cfg = p.gas.state.ss._sheets['⚙️ Config'].getDataRange().getValues().map(r => String(r[0]));
  check(cfg.includes('module_squadron') && cfg.includes('module_discord'), 'Config: переключатели модулей есть');
  check(cfg.includes('act_sqb_scan') === onSq, 'Config: галочки полковых ' + (onSq ? 'нет' : 'есть'));
  check(cfg.includes('act_kick_list') === onDc, 'Config: галочки Discord ' + (onDc ? 'нет' : 'есть'));

  step('onEditInstallable', () => {
    const sh = rep;
    p.call('onEditInstallable', { source: p.gas.state.ss.api, range: sh.getRange(2, 15), value: 'TRUE' });
  });
  // Галочка Config: окно с «OK» в конце держало бы выполнение, поэтому итог — toast.
  const tick = key => {
    const ui = p.gas.state.uiCalls, from = ui.length;
    step(key, () => run(`(function () {
      const real = SpreadsheetApp.getUi;
      SpreadsheetApp.getUi = function () { const u = real(); return Object.assign({}, u, { alert: function () { u.alert.apply(u, arguments); return u.Button.YES; } }); };
      try { configActions_().filter(function (x) { return x.key === '${key}'; })[0].run(); } finally { SpreadsheetApp.getUi = real; }
    })()`));
    return ui.slice(from).map(c => c[0]);
  };
  const recalc = tick('act_recalc');
  check(recalc.filter(k => k === 'alert').length === 1 && recalc[recalc.length - 1] === 'toast', 'пересчёт галочкой: окно после вопроса ' + recalc);
  if (onSq) { const scan = tick('act_sqb_scan').concat(tick('act_close_evening')); check(!scan.includes('alert') && scan.includes('toast'), 'полковые галочкой: окна ' + scan); }
  step('showVersion', () => p.call('showVersion'));
  const ver = p.gas.state.uiCalls.filter(c => c[0] === 'alert').pop();
  const version = vm.runInContext('VERSION', p.ctx);
  check(ver && ver[1].includes('WT Clan Tracker ' + version), 'showVersion: ' + (ver ? ver[1].replace(/\n/g, ' | ') : 'нет окна'));

  // Константы модуля (const) в globalThis не попадают — как в Apps Script;
  // поэтому ядро проверяет их через typeof, а globalThis годится только для
  // функций wtModule_*. Стенд должен вести себя так же.
  check(run(`'SQB' in globalThis || 'CONFIG' in globalThis`) === false, 'const видна через globalThis — стенд не похож на Apps Script');
  check(run(`typeof wtModule_squadron === 'function'`) === hasSq, 'wtModule_squadron: typeof не совпал с наличием файла');
  let order = [], sys = [];
  step('sheetOrder_/systemSheets_', () => { order = run('sheetOrder_()'); sys = run('systemSheets_()'); });
  check(order.includes('⚔️SqB') === hasSq && order.includes('🏆 Squadron Seasons') === hasSq, 'порядок вкладок: листы полковых ' + (hasSq ? 'пропали' : 'есть без файла'));
  check(sys.includes('⚔️SqB Ratings') === hasSq, 'служебные листы полковых ' + (hasSq ? 'пропали' : 'есть без файла'));
  step('maintSeasonSqbNicks_', () => run('maintSeasonSqbNicks_(SpreadsheetApp.getActiveSpreadsheet())'));
  step('snapshotAnchors_', () => run('snapshotAnchors_([], Date.now())'));

  // Точки входа модулей: выключенный модуль выходит сразу.
  if (hasSq) {
    const before = p.gas.state.logs.length;
    step('runSquadronTick', () => p.call('runSquadronTick'));
    const said = p.gas.state.logs.slice(before).some(l => /модуль выключен/.test(l));
    check(said === !onSq, 'runSquadronTick: ' + (onSq ? 'молчит о выключении' : 'не сказал, что выключен'));
  }
  if (hasDc) {
    const before = p.gas.state.logs.length;
    step('runDiscordHourly', () => p.call('runDiscordHourly'));
    const said = p.gas.state.logs.slice(before).some(l => /модуль выключен/.test(l));
    check(said === !onDc, 'runDiscordHourly: ' + (onDc ? 'молчит о выключении' : 'не сказал, что выключен'));
  }

  // Переименование: доходит до файла модуля и у выключенного.
  step('renameNickEverywhere_', () => run(`renameNickEverywhere_(SpreadsheetApp.getActiveSpreadsheet(), 'Bravo', 'Bravo2')`));

  // Лёгкий снимок: строки и разбор состава — да, пересчёт очков — нет;
  // ничего не изменилось — не пишет.
  let light = null;
  step('runClanSnapshotLight_', () => { light = JSON.parse(run(`(function () {
    const sh = SpreadsheetApp.getActiveSpreadsheet().getSheetByName(SHEETS.SNAPSHOTS);
    const members = ['L1', 'L2', 'L3', 'L4', 'L5'].map(function (n, i) {
      return { nick: n, totalActivity: 100 + i, role: 'Private', joinDate: '01.01.2026', clanRating: 500 }; });
    const fetch0 = fetchClanPage_, recalc0 = runPointsRecalculation, boundary0 = isCycleBoundaryDay_;
    let recalcs = 0;
    fetchClanPage_ = function () { return members; };
    runPointsRecalculation = function () { recalcs++; };
    // Этот сценарий проверяет запись и дедупликацию вне задержки Gaijin.
    isCycleBoundaryDay_ = function () { return false; };
    const wait = function () { const t = Date.now(); while (Date.now() - t < 3) { /* разные метки времени */ } };
    const n0 = sh.getLastRow(), a = runClanSnapshotLight_(), n1 = sh.getLastRow();
    wait(); const b = runClanSnapshotLight_(), n2 = sh.getLastRow();
    members[0].clanRating = 520;
    wait(); const c = runClanSnapshotLight_(), n3 = sh.getLastRow();
    fetchClanPage_ = fetch0; runPointsRecalculation = recalc0; isCycleBoundaryDay_ = boundary0;
    return JSON.stringify({ w: [a.written, b.written, c.written], rows: [n1 - n0, n2 - n1, n3 - n2], recalcs: recalcs, r: c.ratings.L1 });
  })()`)); });
  check(light && JSON.stringify(light.w) === '[true,false,true]' && JSON.stringify(light.rows) === '[5,0,5]' &&
        light.recalcs === 0 && light.r === 520, 'лёгкий снимок: ' + JSON.stringify(light));

  if (process.env.DUMP && sc.name.includes(process.env.DUMP)) console.log(p.gas.state.logs.join('\n'));
  const refErr = p.gas.state.logs.filter(l => /is not defined|ReferenceError|TypeError/.test(l));
  errors.push(...refErr.map(l => 'журнал: ' + l));
  errors.forEach(e => check(false, e));
  if (!errors.length) console.log('   ✅ без ошибок; меню: ' + menu.filter(x => x[0] === '[').join(' ') + '; модульные триггеры: ' +
    trig.filter(t => /Squadron|Discord/.test(t)).join(', '));
}
// Поля, которые ядро и Discord спрашивают у модулей: только у включённых; если
// поля нет ни у кого, Config ради этого не читается.
console.log('\n== поля других модулей');
{
  const p = load({ secrets: 'example' }), X = p.ctx, run = code => vm.runInContext(code, X), calls = [], state = {};
  ownOnly(X);
  p.call('setup'); run('var ss = SpreadsheetApp.getActiveSpreadsheet(); WT_MODULE_ON_ = null;');
  const reads = run(`(function () { const keep = configRead_; let n = 0; configRead_ = function (s) { n++; return keep(s); };
    ['kickProtected', 'deliver', 'discordApi', 'nickDecor', 'onDiscordHour'].forEach(function (f) { if (wtModulesWith_(f).length) n += 100; });
    kickProtected_(ss); configRead_ = keep; return n; })()`);
  check(reads === 0, 'поля нет ни у кого — чтений Config: ' + reads);

  run(`discordScanDue_ = function () { return true; }; discordKickDue_ = function () { return true; };`);
  X.discordScanCore_ = () => { calls.push('скан'); return { ok: true }; };
  X.discordPostKickList_ = () => { calls.push('кик-лист'); return { ok: true }; };
  run(`LockService = { getScriptLock: function () { return { tryLock: function () { SETLOCK(true); return true; }, releaseLock: function () { SETLOCK(false); }, hasLock: function () { return true; } }; } };`);
  X.SETLOCK = v => { state.lock = v; };
  X.wtModule_a = () => ({ name: 'a', title: 'A', version: '1', order: 1, onDiscordHour: () => { calls.push('a'); throw new Error('поломка'); } });
  X.wtModule_b = () => ({ name: 'b', title: 'B', version: '1', order: 2, onDiscordHour: (ss, now) => { calls.push('b' + (state.lock && ss === X.ss && now.getTime() > 0 ? ' под замком' : ' ?')); } });
  p.call('runDiscordHourly');
  check(calls.join() === 'скан,кик-лист,a,b под замком', 'onDiscordHour после скана и кик-листа, сбой одного другому не мешает: ' + calls.join());
  check(state.lock === false && p.gas.state.logs.some(l => /a\.onDiscordHour: .*поломка/.test(l)), 'замок снят, сбой в журнале');
  ['discordScanCore_', 'discordPostKickList_'].forEach(fn => {
    const keep = X[fn]; X[fn] = () => { throw new Error('упал ' + fn); }; calls.length = 0;
    p.call('runDiscordHourly'); X[fn] = keep;
    check(calls.slice(-2).join() === 'a,b под замком' && state.lock === false && p.gas.state.logs.some(l => l.includes('runDiscordHourly: Error: упал ' + fn)), fn + ' бросил — поле вызвано, замок снят: ' + calls.join());
  });
  run(`setConfig_(ss, 'module_b', false); WT_MODULE_ON_ = null;`); calls.length = 0;
  p.call('runDiscordHourly');
  check(calls.join() === 'скан,кик-лист,a', 'выключенный модуль не зовётся: ' + calls.join());
  if (!failed) console.log('   ✅ поля спрашиваются только у включённых');
}
console.log('\n== configSettings: строки модуля в блоке «Настройки»');
{
  const before = failed;
  const world = mods => {
    const p = load({ secrets: 'example' }), X = p.ctx, run = code => vm.runInContext(code, X);
    ownOnly(X);
    const add = (m, i) => { X['wtModule_t' + i] = () => Object.assign({ name: 't' + i, title: 'T', version: '1', order: 100 + i }, m); };
    mods.forEach(add);
    p.call('setup'); run('var ss = SpreadsheetApp.getActiveSpreadsheet(); WT_MODULE_ON_ = null;');
    const sheet = () => {
      const out = { set: {}, state: {}, keys: [] }; let block = '';
      p.gas.state.ss._sheets['⚙️ Config'].getDataRange().getValues().forEach(r => {
        const k = String(r[0]); out.keys.push(k);
        if (k[0] === '▌') block = /НАСТРОЙКИ/.test(k) ? 'set' : /СОСТОЯНИЕ/.test(k) ? 'state' : '';
        else if (block && k) out[block][k] = r;
      });
      return out;
    };
    return { p, X, run, add, sheet, set: (k, v) => X.setConfig_(X.ss, k, v), tidy: () => { run('WT_MODULE_ON_ = null; tidyConfig_(ss)'); return sheet(); },
             said: re => p.gas.state.logs.filter(l => re.test(l)).length };
  };
  const ROWS = [['module_t0', 'Модуль T: FALSE — выключен.', true], ['t_limit', 'Порог.', 1500], ['t_mode', 'Режим.', 'сухо'], ['t_zero', 'Ноль.', 0], ['t_off', 'Нет.', false], ['t_empty', 'Пусто.', ''], ['t_later', 'Без умолчания.']];
  const show = (s, k) => JSON.stringify(s.set[k] || null);

  const none = world([]), base = JSON.stringify(none.tidy());
  let w = world([{ configSettings: ROWS }]);
  check(!w.sheet().keys.some(k => /^t_|module_t0/.test(k)), 'новый лист Config строк модуля сам не получает');
  let s = w.tidy();
  check(show(s, 'module_t0') === '["module_t0",true,"Модуль T: FALSE — выключен."]' && show(s, 't_limit') === '["t_limit",1500,"Порог."]' && s.set.t_mode[1] === 'сухо' &&
        s.set.t_zero[1] === 0 && s.set.t_off[1] === false && s.set.t_empty[1] === '', 'строки с описанием и умолчанием, в том числе 0, false и пусто: ' + JSON.stringify(s.set.t_limit));
  check(!s.keys.includes('t_later'), 'без умолчания строка сама не появляется');
  const cut = Object.assign({}, s, { keys: s.keys.filter(k => !/^t_|module_t0/.test(k)), set: Object.fromEntries(Object.entries(s.set).filter(([k]) => !/^t_|module_t0/.test(k))) });
  check(JSON.stringify(cut) === base, 'остальной лист тот же, что без модуля');

  w.set('module_t0', false); w.set('t_limit', 1700); w.set('t_mode', ''); w.set('t_later', 5);
  s = w.tidy();
  check(w.run(`wtModuleOn_('t0')`) === false && s.set.module_t0[1] === false && !s.state.module_t0, 'выключенный модуль: выключатель остался в «Настройках»');
  check(s.set.t_limit[1] === 1700 && s.set.t_mode[1] === '' && s.set.t_later[1] === 5 && s.set.t_later[2] === 'Без умолчания.', 'значения офицера, и пустое тоже, умолчанием не затёрты');
  check(JSON.stringify(w.tidy()) === JSON.stringify(s) && s.keys.filter(k => k === 't_limit').length === 1, 'повтор ничего не меняет');

  w = world([{ configSettings: [['goal_target', 'чужое', 1], ['sqb_windows', 'чужое', 'x'], ['last_prof_cycle', 'чужое', 9], ['cycle_days', 'чужое', 9], ['t_one', 'Первый.', 1], ['t_one', 'Дубль.', 2]] }, { configSettings: [['t_one', 'Второй модуль.', 3], ['t_two', 'Свой.', 4]] }]);
  s = w.tidy();
  check(s.set.goal_target[2] !== 'чужое' && !s.set.last_prof_cycle && s.state.last_prof_cycle && !s.keys.includes('sqb_windows') && !s.keys.includes('cycle_days'), 'ключи ядра, состояния и устаревшие модуль не перехватывает');
  check(s.set.t_one[1] === 1 && s.set.t_one[2] === 'Первый.' && s.set.t_two[1] === 4 && w.said(/configSettings, строка \d+: ключ \w+ уже занят/) === 6, 'повтор ключа — первый остаётся, остальные в журнале');

  w = world([{ configSettings: 'строка' }, { configSettings: () => { throw new Error('поломка'); } }, { configSettings: [null, 'x', [], ['act_t', 'Действие.', 1], ['▌ t', 'x', 1], ['T пробел', 'x', 1], ['t_nodesc'], ['t_null', 'x', null], ['t_obj', 'x', {}], ['t_nan', 'x', NaN], ['t_good', 'Годная.', 7]] },
    { configSettings: () => [['t_fn', 'Из функции.', 8]] }]);
  s = w.tidy();
  check(s.set.t_good[1] === 7 && s.set.t_fn[1] === 8 && !s.keys.some(k => /act_t$|t_n|t_obj|T пробел|▌ t/.test(k)), 'неверные строки и сбой одного модуля остальным не мешают');
  check(w.said(/t0\.configSettings: .*не массив/) === 1 && w.said(/t1\.configSettings: .*поломка/) === 1 && w.said(/t2\.configSettings, строка/) === 10, 'каждая причина в журнале');
  if (failed === before) console.log('   ✅ строки модуля на месте, лист без него прежний');
}
console.log('\n' + (failed ? 'ПРОВАЛОВ: ' + failed : 'ВСЕ СЦЕНАРИИ ПРОШЛИ'));
process.exit(failed ? 1 : 0);
