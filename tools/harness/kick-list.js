// Кик-лист с ценой для рейтинга полковых: состав, группы и порядок, цена, цель,
// инструкция, старые объединения, сообщение Discord. Рейтинги — снимок полка
// 25.12.2026 без ников. Код выхода 0 — всё прошло. KICK_SRC — папка с мутациями.
'use strict';
const fs = require('fs'), path = require('path'), vm = require('vm');
const { load } = require('./harness');
const { styled } = require('./styled');

let failed = 0;
function check(cond, label) { console.log((cond ? '   ✅ ' : '   ❌ ') + label); if (!cond) failed++; }

const RATINGS = [1526, 1521, 1520, 1508, 1507, 1506, 1505, 1500, 1500, 1492, 1478, 1448, 1446, 1432, 1432, 1401, 1375, 1371, 1342, 1320, 1319,
  1221, 1182, 1138, 1122, 935, 916, 779, 777, 770, 735, 685, 678, 675, 656, 639, 602, 510, 501, 498, 398, 384, 320, 311, 310, 302, 235, 191, 189,
  122, 95, 90, 64, 62, 32, 29];
// Кандидаты: ник, пр-3, пр-2, пр-1, рейтинг.
const KICKS = [['K1', 360, 15, 0, 0], ['K2', 360, 0, 0, 1432], ['K3', 0, 0, 0, 1319], ['K4', 0, 0, 0, 1448], ['K5', 81, 0, 0, 498], ['K6', 66, 0, 0, 1478],
  ['K7', 105, 0, 0, 0], ['K8', 0, 0, 7, 32], ['K9', 0, 0, 0, 1320], ['K10', 0, 0, 0, 384], ['K11', 0, 0, 0, 311]];
const CUTS = { 1: 47051, 2: 46743, 3: 46000, 5: 44500, 10: 40400, 20: 39100, 50: 33511, 100: 29003 };

function world(o) {
  o = Object.assign({ at: '2026-12-25T22:05:00.000Z', page: 30135, cfg: {}, standing: { place: 84, below: 300, at: Date.parse('2026-12-25T22:05:00Z'), cut: CUTS } }, o);
  const mut = process.env.KICK_SRC ? fs.readdirSync(process.env.KICK_SRC) : [];
  const p = load({ secrets: 'example', exclude: (o.exclude || []).concat(mut) });
  mut.forEach(f => new vm.Script(fs.readFileSync(path.join(process.env.KICK_SRC, f), 'utf8'), { filename: f }).runInContext(p.ctx));
  if (p.loadErrors.length) throw new Error(p.loadErrors.join('; '));
  const X = p.ctx, run = code => vm.runInContext(code, X);
  // Модули не из этого репозитория могли бы сами отвечать на проверяемые поля.
  Object.keys(X).filter(k => /^wtModule_/.test(k) && !/_(squadron|discord)$/.test(k)).forEach(k => { X[k] = undefined; });
  p.call('setup');
  run('var ss = SpreadsheetApp.getActiveSpreadsheet();');
  X.setConfig_(X.ss, 'kick_keff_threshold', 0.24);
  Object.entries(o.cfg).forEach(([k, v]) => X.setConfig_(X.ss, k, v));
  run('WT_MODULE_ON_ = null');   // setup уже запомнил модули включёнными
  if (o.standing !== undefined) X.wtModule_fake = () => ({ name: 'fake', title: 'F', version: '1', clanStanding: { read: () => { if (o.standing === 'сбой') throw new Error('сбой'); return o.standing; } } });
  (o.guards || []).forEach((g, i) => { X['wtModule_guard' + i] = () => ({ name: 'guard' + i, title: 'G', version: '1', kickProtected: g }); });
  const cyc = X.getCycleNumber(new Date(o.at)), rest = RATINGS.slice();
  const kicks = (o.kicks || KICKS).slice();
  kicks.forEach(k => { const i = rest.indexOf(k[4]); if (i >= 0) rest.splice(i, 1); });
  const players = kicks.map(k => ({ nick: k[0], pts: k.slice(1, 4), r: o.zero ? 0 : k[4], start: k[5] }))
    .concat(Array.from({ length: o.n || 114 }, (_, i) => ({ nick: 'P' + i, pts: [360, 360, 360], r: o.zero ? 0 : rest[i] || 0 })));
  const setPlayers = list => {
    X.LIST = list; X.CYC = cyc; X.AT = o.at; X.HIST = o.hist || {};
    run(`(function () {
      const sh = ss.getSheetByName(SHEETS.SNAPSHOTS), al = ss.getSheetByName(SHEETS.ACTIVITY_LOG), rows = [];
      if (sh.getLastRow() > 1) sh.getRange(2, 1, sh.getLastRow() - 1, SC_COLS).clearContent();
      const row = function (at, c, n, r, join) { const x = new Array(SC_COLS).fill(''); x[SC.TS] = at; x[SC.CYCLE] = c; x[SC.NICK] = n; x[SC.TOTAL] = 100;
        x[SC.ROLE] = 'Private'; x[SC.JOIN] = join || '01.06.2026'; x[SC.RATING] = r; return x; };
      LIST.forEach(function (p) { (HIST[p.nick] || []).forEach(function (h) { rows.push(row(h[0], h[1], p.nick, h[2], h[3])); }); });
      LIST.forEach(function (p) { rows.push(row(AT, CYC, p.nick, p.r)); });
      sh.getRange(2, 1, rows.length, SC_COLS).setValues(rows);
      ensureActivityLogRows_(ss, LIST.map(function (p) { return p.nick; }));
      const by = {}; LIST.forEach(function (p) { by[p.nick] = p; });
      const d = al.getRange(2, 1, al.getLastRow() - 1, AL_COLS).getValues();
      d.forEach(function (r) { const p = by[r[AL.NICK]]; if (!p) return;
        r[AL.POINTS_HISTORY] = p.start ? (CYC - 1) + ':0' : [200].concat(p.pts).map(function (v, i) { return (CYC - 4 + i) + ':' + v; }).join('|');
        r[AL.POINTS_CYCLE_STATUS] = p.pend ? (CYC - 1) + ':pending' : ''; r[AL.START_CYCLE] = p.start || 1; r[AL.ON_VACATION] = !!p.vac; });
      al.getRange(2, 1, d.length, AL_COLS).setValues(d);
    })()`);
  };
  setPlayers(players);
  if (o.page) run(`CLAN_PAGE_META_ = { rating: ${o.page} }; clanRatingRemember_(${JSON.stringify(o.pageTs || o.at)});`);
  const rep = p.gas.state.ss._sheets['📊 Report'], S = styled(rep);
  const rebuild = () => run('rebuildReport_(ss)');
  const block = () => {
    const v = rep.getRange(1, 1, 400, 16).getValues(), k = v.findIndex(r => /^🚨/.test(r[0])), h = v.findIndex((r, i) => i > k && r[0] === '#');
    const rows = {};
    if (h >= 0) for (let i = h + 1; i < v.length && v[i][0] !== ''; i++) rows[v[i][3]] = Object.assign(v[i].slice(), { row: i + 1 });
    const guide = [], end = h + 1 + Object.keys(rows).length; let guideRow = 0;   // легенда — после списка и пустой строки
    if (h >= 0) for (let i = end + 1; i < v.length && v[i][0] !== ''; i++) { guide.push(v[i][0]); guideRow = guideRow || i + 1; }
    return { title: v[k][0], kickRow: k + 1, guide, guideRow, head: h >= 0 ? v[h][15] : '', rows };
  };
  rebuild();
  return { p, X, run, S, rep, rebuild, block, players, setPlayers, cyc, cache: () => JSON.parse(p.gas.state.props.get('DISCORD_KICK_CACHE')), said: re => p.gas.state.logs.some(l => re.test(l)) };
}
const cost = (b, n) => b.rows[n] && b.rows[n][15];
const whole = b => b.guide.join(' ');

console.log('\n== 25.12: цены, группы, инструкция');
const HIST = {   // пр-3 — смена видна на границе; остальные — внутри цикла
  K2: [['2026-12-19T02:00:00.000Z', 65, 1432], ['2026-12-15T21:00:00.000Z', 63, 1400]],   // строки листа не по времени
  K4: [['2026-12-17T10:00:00.000Z', 64, 1430], ['2026-12-24T10:00:00.000Z', 66, 1440], ['2026-12-24T22:00:00.000Z', 66, 1448]],
  K6: [['2026-12-25T02:00:00.000Z', 67, 1470]],
  K9: [['2026-12-01T02:00:00.000Z', 59, 1300], ['2026-12-01T22:00:00.000Z', 59, 1320]],
  K10: [['2026-12-20T02:00:00.000Z', 65, 384], ['2026-12-21T02:00:00.000Z', 65, 0], ['2026-12-21T06:00:00.000Z', 65, 384]],
  K11: [['2026-12-24T22:00:00.000Z', 66, 200]],
};
{
  const w = world({ hist: HIST }), b = w.block();
  check(Object.keys(b.rows).length === 11 && w.cyc === 67, 'состав списка прежний, 11 кандидатов');
  const want = { K2: '🛡️ −179 · ⚔️ пр-3', K4: '🛡️ −195 · ⚔️ пр-1', K6: '🛡️ −225 · ⚔️ сейчас', K3: '−66 · ⚔️ давно', K5: '−25 · ⚔️ давно', K8: '−2 · ⚔️ давно',
    K9: '−67 · ⚔️ давно', K10: '−19 · ⚔️ давно', K11: '−16 · ⚔️ пр-1' };
  Object.keys(want).forEach(n => check(cost(b, n) === want[n], n + ': ' + cost(b, n)));
  check(/угасает|падает|мертв/.test(cost(b, 'K1')) && cost(b, 'K1') === 'без потерь · ' + w.X.calcTrend_(200, 360, 15, 0), 'рейтинг 0 — без потерь и тренд: ' + cost(b, 'K1'));
  check(b.head === 'Цена · ⚔️ последние полковые', 'подпись колонки');
  check(b.guide[0] === 'Место 84, цель топ-100, запас 1 132 (граница на 25.12 22:05 UTC). До конца сезона 6 дней. Решает офицер.', b.guide[0]);
  check(b.guide[1] === 'Без потерь: 2. Рейтинга полковых у них нет, полк ничего не теряет.' && b.guide[2] === 'Дёшево: 6. Все сразу: −287.' &&
        b.guide[3] === '🛡️ Дорого: 3. Каждый — от −100. Весь список: −1 375, вылет из топ-100.' && b.guide.length === 4, b.guide.slice(1).join(' | '));
  check(Object.keys(b.rows).join() === 'K7,K1,K11,K10,K3,K9,K8,K5,K4,K6,K2', 'порядок: без потерь, дёшево, дорого; внутри — от самых неактивных: ' + Object.keys(b.rows));
  check(Object.values(b.rows).map(r => r[0]).join() === '1,2,3,4,5,6,7,8,9,10,11', 'номера по порядку');
  const st = n => { const c = w.S.cell(b.rows[n].row, 16), a = w.S.cell(b.rows[n].row, 1); return [a.background, c.background, c.fontColor].join(); };
  check(st('K7') === '#ffcdd2,#ffcdd2,#000000' && st('K8') === '#fff3e0,#fff3e0,#000000' && st('K2') === '#fafafa,#fafafa,#808080', 'три вида строк: ' + [st('K7'), st('K8'), st('K2')].join(' | '));
  const look = i => { const c = w.S.cell(b.guideRow + i, 16); return c.background + ',' + c.fontColor; };
  check([0, 1, 2, 3].map(look).join(' ') === '#ffffff,#000000 #ffcdd2,#000000 #fff3e0,#000000 #fafafa,#808080', 'строка инструкции окрашена как её группа');
  const g = b.guideRow;
  check(b.rows.K7.row === b.kickRow + 2 && g === b.kickRow + 2 + 11 + 1, 'шапка сразу под заголовком, легенда — под списком через строку');
  check(!w.S.merges.some(m => m[0] === g || m[0] === g + 1) && w.S.cell(g, 1).horizontalAlignment === 'left' && w.S.cell(g, 1).wrapStrategy === 'OVERFLOW', 'инструкция не объединена, текст влево поверх соседних');
}

console.log('\n== объединения прежней пересборки');
{
  const w = world({}), k0 = w.block().kickRow;
  w.setPlayers(w.players.concat(Array.from({ length: 9 }, (_, i) => ({ nick: 'N' + i, pts: [360, 360, 360], r: 0 }))));
  w.rebuild();
  const b = w.block();
  check(b.kickRow === k0 + 9 && w.S.merges.filter(m => m[0] > 4).length === 1 && w.S.merged(b.kickRow).length === 1, 'список сдвинулся — остался один заголовок');
  check(w.rep.getRange(k0, 2).getValue() !== '' && w.run('reportDataRange_(ss.getSheetByName(SHEETS.REPORT)).count') === 134, 'строка игрока на месте прежнего заголовка целая');
  w.setPlayers(w.players.slice(0, 40)); w.rebuild();
  const b2 = w.block();
  check(w.S.merges.filter(m => m[0] > 4).length === 1 && Object.keys(b2.rows).length === 11 && b2.guide.length === 4, 'и когда состав уменьшился');
}

console.log('\n== срок');
const dark = w => Object.values(w.block().rows).filter(r => /^🛡️/.test(r[15])).length;
{
  const at = (iso, cfg) => world({ at: iso, cfg: cfg || {}, standing: null });
  let w = at('2026-12-10T23:59:00.000Z');
  check(dark(w) === 0 && cost(w.block(), 'K2') === '−179 · ⚔️ давно' && / С потерей рейтинга: 9\. Все сразу: −1 375\.$/.test(whole(w.block())) && !/🛡️|Дёшево/.test(whole(w.block())), 'раньше трёх недель до сброса — цена без «Дорого»: ' + whole(w.block()));
  w = at('2026-12-11T00:00:00.000Z'); check(dark(w) === 3, 'ровно за три недели — «Дорого»');
  w = at('2026-12-31T23:00:00.000Z'); check(dark(w) === 3 && /Сегодня последний день сезона/.test(w.block().guide[0]), 'последний день: ' + w.block().guide[0]);
  w = at('2027-01-01T05:00:00.000Z'); check(dark(w) === 0 && /До конца сезона 58 дней/.test(w.block().guide[0]), 'после сброса 01.01 — уже новый сезон, хотя расписание меняется в 14:00');
  check(dark(at('2026-11-05T12:00:00.000Z', { kick_sqb_weeks: 9 })) === 3, 'kick_sqb_weeks = 9 — весь сезон');
  check(dark(at('2026-12-25T22:05:00.000Z', { kick_sqb_weeks: 0 })) === 0, 'kick_sqb_weeks = 0 — никогда');
  w = at('2026-12-30T10:00:00.000Z'); check(/До конца сезона 1 день\./.test(w.block().guide[0]), '1 день');
  w = at('2026-12-29T10:00:00.000Z'); check(/До конца сезона 2 дня\./.test(w.block().guide[0]), '2 дня');
}

console.log('\n== kick_sqb_cost');
{
  let w = world({ cfg: { kick_sqb_cost: 0 } });
  check(dark(w) === 0 && cost(w.block(), 'K2') === '−179 · ⚔️ давно' && /С потерей рейтинга: 9/.test(whole(w.block())), '0 — группы «Дорого» нет, цена видна');
  w = world({ cfg: { kick_sqb_cost: 179 } }); check(dark(w) === 3 && /Каждый — от −179\./.test(whole(w.block())), '179 — ровно порог тоже дорогой');
  check(dark(world({ cfg: { kick_sqb_cost: 180 } })) === 2, '180 — строка со 179 дешёвая');
  check(dark(world({ cfg: { kick_sqb_cost: '' } })) === 3 && dark(world({ cfg: { kick_sqb_cost: 'много' } })) === 3, 'пусто и не число — 100');
  w = world({ cfg: { kick_sqb_cost: 1 } });
  check(dark(w) === 9 && !/Дёшево/.test(whole(w.block())) && w.block().guide.length === 3, 'дешёвых нет — без строки о них: ' + whole(w.block()));
}

console.log('\n== цель');
{
  const g = (cfg, o) => whole(world(Object.assign({ cfg: { kick_sqb_target: cfg } }, o)).block());
  let s = g('50'); check(/^Место 84, цель топ-50, ниже цели на 3 376 \(граница на 25\.12 22:05 UTC\)\. /.test(s) && !/вылет/.test(s), 'ниже цели: ' + s);
  s = g('30000'); check(/^Место 84, цель — рейтинг 30 000, запас 135\. .*Все сразу: −287, ниже цели на 152\. .*Весь список: −1 375, ниже цели на 1 240\.$/.test(s), 'свой рейтинг: ' + s);
  s = g('30 000', { standing: null }); check(/^Цель — рейтинг 30 000, запас 135\. /.test(s), 'свой рейтинг без модуля мест: ' + s);
  s = g('', { standing: null }); check(/^Место неизвестно, цель топ-100\. До .*Все сразу: −287\. .*Весь список: −1 375\.$/.test(s), 'места нет: ' + s);
  s = g('', { standing: 'сбой' }); check(/^Место неизвестно/.test(s), 'модуль упал — место неизвестно');
  s = g('', { standing: undefined }); check(/^Место неизвестно/.test(s), 'модуля нет');
  const old = { place: 84, below: 300, at: Date.parse('2026-12-18T22:00:00Z'), cut: CUTS };
  check(/^Место неизвестно/.test(g('', { standing: old })), 'чтение старше 7 дней');
  check(/^Место неизвестно/.test(g('', { at: '2027-01-02T10:00:00.000Z', standing: Object.assign({}, old, { at: Date.parse('2026-12-31T22:00:00Z') }) })), 'чтение прошлого сезона');
  s = g('', { standing: Object.assign({}, old, { at: Date.parse('2026-12-25T20:00:00Z'), cut: {} }) }); check(/^Место 84, цель топ-100, граница неизвестна\. /.test(s), 'место есть, границы нет: ' + s);
  s = g('', { standing: Object.assign({}, old, { at: Date.parse('2026-12-25T13:57:00Z'), cut: null }) }); check(/^Место 84, цель топ-100, запас станет известен после вечера полковых\. /.test(s) && !/вылет/.test(s), 'место прочитано без границ: ' + s);
  s = g('', { standing: Object.assign({}, old, { at: Date.parse('2026-12-25T20:00:00Z'), place: null }) }); check(/^Место ниже 300-го, цель топ-100/.test(s), 'ниже глубины чтения');
  s = g('', { standing: Object.assign({}, old, { at: Date.parse('2026-12-25T20:00:00Z'), cut: { 100: 30135 - 1375 } }) }); check(/запас 1 375 .*Весь список: −1 375\.$/.test(s), 'потеря равна запасу — ещё не вылет');
  ['7', '999', 'топ', '-5'].forEach(v => { const w = world({ cfg: { kick_sqb_target: v } }); check(/цель топ-100/.test(w.block().guide[0]) && w.said(/kick_sqb_target в Config/), '«' + v + '» — предупреждение и топ-100'); });
  check(!world({}).said(/kick_sqb_target в Config/), 'пустая цель предупреждения не даёт');
}

console.log('\n== что пишут в Config');
{
  const read = cfg => { const w = world({ cfg }); return Object.assign(w.run('kickSettings_(ss)'), { w }); };
  const goal = v => { const s = read({ kick_sqb_target: v }); return [s.top, s.rating, s.targetBad].join('|'); };
  ['топ-50', 'Топ 50', 'top 50', 'TOP-50', 'топ50', '50', 50].forEach(v => check(goal(v) === '50||', '«' + v + '» — топ-50: ' + goal(v)));
  ['31,000', '31 000', '31\u00a0000', '31.000', '31000', 31000].forEach(v => check(goal(v) === '|31000|', '«' + v + '» — рейтинг 31 000: ' + goal(v)));
  ['топ-31000', 'топ-7', '3,1', '31', '31 00', 'первая сотня'].forEach(v => check(goal(v) === '100||' + v, '«' + v + '» не понято: ' + goal(v)));
  const g = world({ cfg: { kick_sqb_target: 'первая сотня' } }).block().guide;
  check(g.length === 5 && g[1] === '⚠️ Цель в Config не понята: «первая сотня». Взят топ-100.', 'предупреждение в инструкции: ' + g[1]);
  const weeks = v => { const s = read({ kick_sqb_weeks: v }); return [s.weeks, s.w.said(/kick_sqb_weeks в Config/)].join(); };
  ['5 недель', '5 нед.', '5', 5].forEach(v => check(weeks(v) === '5,false', 'недели «' + v + '»: ' + weeks(v)));
  check(weeks('3 недели') === '3,false' && weeks('2,5') === '2.5,false' && weeks(0) === '0,false' && weeks('') === '3,false', '«3 недели», 2,5, 0 и пусто — без предупреждения');
  ['-2', -2, 'три', '3 дня'].forEach(v => check(weeks(v) === '3,true', 'недели «' + v + '» — дефолт и предупреждение: ' + weeks(v)));
}

console.log('\n== сбой расчёта');
{
  const w = world({ hist: HIST });
  w.X.clanRatingAt_ = () => { throw new Error('поломка'); };
  let err = null; try { w.rebuild(); } catch (e) { err = e; }
  const b = w.block(), c = w.cache();
  check(!err && Object.keys(b.rows).length === 11 && !b.guide.length && b.head === 'Тренд' && w.said(/kickSqbPrices_: .*поломка/), 'цена упала после расчёта — кик-лист собран, сбой в журнале');
  check(Object.values(b.rows).every(r => !/⚔️|🛡️|без потерь/.test(r[15]) && w.S.cell(r.row, 1).background === '#ffebee') && c.players.every(p => !p.dark && !p.sqb) && !c.guide.length, 'половины нового вида нет ни в Report, ни в кэше Discord');
}

console.log('\n== рейтинг полка');
{
  const w = world({ page: 0 });
  w.run(`CLAN_PAGE_META_ = { rating: 30135 }; writeToSnapshots_(ss, LIST.map(function (p) { return { nick: p.nick, totalActivity: 100, role: 'Private', joinDate: '01.06.2026', clanRating: p.r }; }), new Date('2026-12-25T22:07:00Z'))`);
  w.rebuild();
  check(/запас 1 132 /.test(w.block().guide[0]), 'снимок сам сохраняет рейтинг со страницы: ' + w.p.gas.state.props.get('WT_CLAN_RATING'));
  const g = o => world(o).block().guide[0];
  check(/запас 1 101 /.test(g({ page: 0 })), 'страницы нет — по формуле: 30 104');
  check(/запас 1 101 /.test(g({ page: 99999, pageTs: '2026-12-24T22:00:00.000Z' })), 'рейтинг другого снимка не берётся');
  check(/запас 1 132 /.test(g({ cfg: { sqb_clan_rating: 11111 } })), 'старый sqb_clan_rating не участвует');
  const off = o => world(Object.assign({}, o)).block();
  const a = JSON.stringify([off({}).guide, cost(off({}), 'K2')]);
  check(JSON.stringify([off({ cfg: { module_squadron: false } }).guide, cost(off({ cfg: { module_squadron: false } }), 'K2')]) === a, 'модуль «Полковые» выключен — то же самое');
  check(JSON.stringify([off({ exclude: ['wt_squadron.gs'] }).guide, cost(off({ exclude: ['wt_squadron.gs'] }), 'K2')]) === a, 'файла модуля нет — то же самое');
}

console.log('\n== рейтинги нулевые, пустые, новичок, отпуск');
{
  let w = world({ zero: true }), b = w.block();
  check(!b.guide.length && b.head === 'Тренд' && Object.values(b.rows).every(r => !/⚔️|−|без потерь/.test(r[15])) && Object.keys(b.rows).length === 11, 'все нули — без цены и инструкции');
  w = world({ kicks: KICKS.concat([['E', 0, 0, 0, '']]) }); b = w.block();
  check(cost(b, 'E') === 'рейтинг неизвестен' && w.S.cell(b.rows.E.row, 1).background === '#fff3e0' && /Без потерь: 2\..*Дёшево: 6\./.test(whole(b)), 'пустой рейтинг назван и не посчитан как «без потерь»');
  const nk = [['New', 0, 0, 0, 40, 66], ['New0', 0, 0, 0, 0, 66]];
  w = world({ kicks: KICKS.concat(nk) }); b = w.block();
  check(cost(b, 'New') === '−2 · ⚔️ давно · 🆕 вступил в цикле 66, обычных боёв нет, полковые есть', cost(b, 'New'));
  check(cost(b, 'New0') === 'без потерь · 🆕 вступил в цикле 66, боёв нет', cost(b, 'New0'));
  w = world({}); w.players.filter(p => p.nick === 'K6')[0].vac = true; w.setPlayers(w.players); w.rebuild(); b = w.block();
  check(!b.rows.K6 && cost(b, 'K2') === '🛡️ −179 · ⚔️ давно', 'отпускник не в списке, но в рейтинге полка остаётся');
  w.players.forEach(p => { if (p.nick === 'K2' || p.nick === 'K3') p.pend = true; }); w.setPlayers(w.players); w.rebuild(); b = w.block();
  check(w.S.cell(b.rows.K2.row, 11).fontColor === '#8c96cf' && w.S.cell(b.rows.K2.row, 11).fontStyle === 'italic' && w.S.cell(b.rows.K3.row, 11).fontColor === '#3f51b5', 'мнимые: приглушены на бледной строке, прежние на остальных');
  const few = world({ n: 3, kicks: KICKS.slice(1, 3) }).block();
  check(cost(few, 'K2') === '🛡️ −1 432 · ⚔️ давно', 'меньше 20 игроков — цена равна личному рейтингу: ' + cost(few, 'K2'));
}

console.log('\n== чтения листов');
{
  const w = world({});
  const n = w.run(`(function () { const keep = configRead_; let n = 0; configRead_ = function (s) { n++; return keep(s); };
    ['kick_sqb_cost', 'kick_sqb_weeks', 'kick_sqb_target'].forEach(function (k) { const sh = ss.getSheetByName(SHEETS.CONFIG), i = sh.getDataRange().getValues().findIndex(function (r) { return r[0] === k; }); sh.deleteRow(i + 1); });
    configReadReset_(); wtPerfRun_('стенд', function () { kickSettings_(ss); kickSettings_(ss); }); configRead_ = keep; return n; })()`);
  check(n === 1, 'строк в Config ещё нет — одно чтение листа, а не по чтению на ключ: ' + n);
  const cfg = w.run(`tidyConfig_(ss); JSON.stringify(ss.getSheetByName(SHEETS.CONFIG).getDataRange().getValues().filter(function (r) { return /^kick_sqb/.test(r[0]); }))`);
  check(JSON.parse(cfg).map(r => r.slice(0, 2).join('=')).join() === 'kick_sqb_cost=100,kick_sqb_weeks=3,kick_sqb_target=', 'после «прибраться» поля есть: ' + cfg);
}

console.log('\n== Discord');
{
  const w = world({ hist: HIST, kicks: KICKS.concat([['New', 0, 0, 0, 40, 66]]) }), cache = w.cache();
  w.X.C = cache;
  const text = () => JSON.parse(w.run(`JSON.stringify(discordKickLines_(ss, C, new Date('2026-12-25T22:30:00Z')))`));
  let l = text();
  check(w.block().guide.every(g => l.indexOf(g) > l.findIndex(x => /^11\. /.test(x))), 'легенда та же, что в Report, и тоже под списком');
  const line = n => l.find(x => x.includes('`' + n + '`'));
  check(/^\d+\. 🛡️ .*`K2` — два нуля подряд · K\.эфф 20% · пр: 360\/0\/0 · −179 · ⚔️ пр-3$/.test(line('K2')), line('K2'));
  check(!/🛡️/.test(line('K3')) && / · −66 · ⚔️ давно$/.test(line('K3')) && /пр: 360\/15\/0 · без потерь$/.test(line('K1')) && /^2\. /.test(line('K1')) && / · ⚔️ последние полковые$/.test(l.join('\n').trim()), line('K3') + ' | ' + line('K1'));
  check(/новичок: обычных боёв нет, полковые есть/.test(line('New')), line('New'));
  delete cache.guide; cache.players.forEach(p => { delete p.dark; delete p.sqb; delete p.sqbPlays; });
  l = text();
  check(l.length > 12 && !l.some(x => /undefined|🛡️|⚔️/.test(x)) && /новичок без боёв/.test(line('New')), 'кэш прежней версии отправляется');
  const many = Array.from({ length: 90 }, (_, i) => ['Длинный_ник_№' + i, 0, 0, 0, 900]);
  const big = world({ kicks: many, n: 5 }), raw = big.p.gas.state.props.get('DISCORD_KICK_CACHE'), c = JSON.parse(raw);
  check(Buffer.byteLength(raw) <= 9000 && c.truncated > 0 && c.truncated + c.players.length === 90 && c.guide.length === 2, 'длинный список обрезан по байтам: ' + Buffer.byteLength(raw) + ', осталось ' + c.players.length);
  const off = world({ cfg: { module_discord: false } });
  check(off.block().guide.length === 4 && !off.p.gas.state.props.has('DISCORD_KICK_CACHE'), 'Discord выключен — Report с ценами работает');
}

console.log('\n== защита от кика: поле kickProtected');
{
  const names = b => Object.keys(b.rows).sort().join();
  const lines = w => { w.X.C = w.cache(); return JSON.parse(w.run(`JSON.stringify(discordKickLines_(ss, C, new Date('2026-12-25T22:30:00Z')))`)); };
  const plain = world({ hist: HIST }), all = names(plain.block());
  const uid = n => 'u-' + n;   // uid — из Activity Log, как в кэше для Discord
  const setUids = w => w.run(`(function () { const al = ss.getSheetByName(SHEETS.ACTIVITY_LOG), d = al.getRange(2, 1, al.getLastRow() - 1, AL_COLS).getValues();
    d.forEach(function (r) { r[AL.ID] = 'u-' + r[AL.NICK]; }); al.getRange(2, 1, d.length, AL_COLS).setValues(d); })()`);
  const with_ = (guards, o) => { const w = world(Object.assign({ hist: HIST, guards }, o)); setUids(w); w.rebuild(); return w; };

  let w = with_([() => ({ [uid('K2')]: 'причина', [uid('K7')]: 'причина', [uid('P1')]: 'не кандидат', [uid('нет')]: 'чужой' })]), b = w.block();
  check(names(b) === all.split(',').filter(n => n !== 'K2' && n !== 'K7').join(), 'двое скрыты, остальные на месте: ' + names(b));
  check(b.guide[b.guide.length - 1] === 'Скрыты: 2, защищены' && /\(9\)/.test(b.title), 'строка под списком, счёт — только кандидаты: ' + b.guide[b.guide.length - 1]);
  check(b.guide.includes('Без потерь: 1. Рейтинга полковых у них нет, полк ничего не теряет.') && /Дорого: 2\./.test(whole(b)) && b.head === 'Цена · ⚔️ последние полковые', 'цены и легенда посчитаны без скрытых');
  let l = lines(w), last = Math.max(...l.map((x, i) => /^\d+\. /.test(x) ? i : -1));
  check(l.indexOf('Скрыты: 2, защищены') > last && !l.some(x => /`K[27]`/.test(x)) && w.cache().note === 'Скрыты: 2, защищены', 'та же строка в сообщении Discord, скрытых в нём нет');

  w = with_([() => ({ [uid('K2')]: 'а' }), () => ({ [uid('K2')]: 'б', [uid('K4')]: 'б' }), () => null]);
  check(whole(w.block()).endsWith('Скрыты: 2, защищены') && !/K[24],|K[24]$/.test(names(w.block())), 'несколько модулей — объединение');

  const everyone = () => Object.fromEntries(KICKS.map(k => [uid(k[0]), 'причина']));
  w = with_([everyone]); b = w.block();
  const under = () => w.rep.getRange(b.kickRow + 1, 1).getValue();
  check(/\(0\)/.test(b.title) && !Object.keys(b.rows).length && under() === 'Скрыты: 11, защищены', 'список пуст — строка всё равно есть: ' + under());
  l = lines(w);
  check(l[l.length - 2] === '✅ Кандидатов нет.' && l[l.length - 1] === 'Скрыты: 11, защищены', 'и в сообщении: ' + l.slice(-2).join(' | '));
  const tail = () => w.rep.getRange(b.kickRow, 1, 60, 16).getValues().filter(r => r.some(x => x !== '')).length;
  check(tail() === 2, 'строк прежнего, длинного списка под заголовком не осталось: ' + tail());
  w.X.wtModule_guard0 = () => ({ name: 'guard0', title: 'G', version: '1' }); w.rebuild(); b = w.block();
  check(Object.keys(b.rows).length === 11 && !/Скрыты/.test(JSON.stringify(w.rep.getRange(1, 1, 400, 16).getValues())) && !('note' in w.cache()), 'защиту убрали — список полный, старая строка стёрта');

  w = with_([() => ({ [uid('K2')]: 'причина' }), () => { throw new Error('поломка'); }]); b = w.block(); l = lines(w);
  const warn = '⚠️ Защита не сработала, список без неё';
  check(names(b) === all && b.guide[b.guide.length - 1] === warn && !/Скрыты/.test(whole(b)) && l.includes(warn) && w.said(/kickProtected_: .*поломка/), 'сбой одного — список прежний, предупреждение в Report, сообщении и журнале');

  w = with_([() => { throw new Error('звать нельзя'); }], { cfg: { module_guard0: false } });
  check(names(w.block()) === all && w.block().guide.length === 4 && !w.said(/kickProtected_/), 'модуль выключен — поле не читается');
  w = with_([() => ({})]);
  check(names(w.block()) === all && w.block().guide.length === 4 && !('note' in w.cache()), 'защищать некого — строки нет');

  const many = Array.from({ length: 90 }, (_, i) => ['Длинный_ник_№' + i, 0, 0, 0, 900]);
  w = with_([() => ({ [uid('Длинный_ник_№5')]: 'причина' })], { kicks: many, n: 5 });
  const raw = w.p.gas.state.props.get('DISCORD_KICK_CACHE'), c = JSON.parse(raw);
  check(Buffer.byteLength(raw) <= 8500 && c.truncated + c.players.length === 89 && lines(w).includes('Скрыты: 1, защищены'), 'обрезка кэша строку не теряет: ' + Buffer.byteLength(raw) + ' байт');
  w = with_([everyone], { cfg: { module_discord: false } });
  check(w.rep.getRange(w.block().kickRow + 1, 1).getValue() === 'Скрыты: 11, защищены' && !w.p.gas.state.props.has('DISCORD_KICK_CACHE'), 'Discord выключен — защита в Report работает');
}

console.log('\n' + (failed ? 'ПРОВАЛОВ: ' + failed : 'ВСЕ ПРОВЕРКИ ПРОШЛИ'));
process.exit(failed ? 1 : 0);
