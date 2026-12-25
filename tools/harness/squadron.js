// Синтетика полковых: записи без профиля (userId -1) в составах боя.
// Наши — кандидат прячется до следующего снимка и возвращается или
// убирается; соперники — в опознание не идут. Код выхода 0 — всё прошло.
'use strict';
const vm = require('vm');
const { load } = require('./harness');

let failed = 0;
function check(cond, label) { console.log((cond ? '   ✅ ' : '   ❌ ') + label); if (!cond) failed++; }

const p = load({ secrets: 'example' });
check(!p.loadErrors.length, 'загрузка ' + p.loadErrors.join('; '));
const run = code => vm.runInContext(code, p.ctx);
p.call('setup');

const MEMBERS = ['A1', 'A2', 'A3', 'A4', 'A5', 'A6', 'A7', 'A8'];
run(`var T = {
  ss: SpreadsheetApp.getActiveSpreadsheet(),
  snapshot: function (nicks, ts) {
    const sh = T.ss.getSheetByName(SHEETS.SNAPSHOTS);
    const rows = nicks.map(function (n) {
      const r = new Array(SC_COLS).fill('');
      r[SC.TS] = ts.toISOString(); r[SC.CYCLE] = getCycleNumber(ts); r[SC.NICK] = n;
      r[SC.TOTAL] = 100; r[SC.ROLE] = 'Private'; r[SC.JOIN] = '01.01.2026'; r[SC.RATING] = 1000;
      return r;
    });
    sh.getRange(sh.getLastRow() + 1, 1, rows.length, SC_COLS).setValues(rows);
    SQB_ROSTER_ = null;
  },
  pl: function (name, id) { return { name: name, userId: id }; },
  row: function (sid) {
    const sh = sqbBattlesSheet_(T.ss);
    const d = sh.getRange(2, 1, sh.getLastRow() - 1, SQB.HDR.length).getValues();
    const r = d.filter(function (x) { return x[0] === sid; })[0];
    const o = {}; SQB.HDR.forEach(function (k, i) { o[k] = r ? r[i] : undefined; });
    return o;
  },
};`);

// Ростер до боя: восемь наших. Новичка в нём ещё нет.
run(`T.snapshot(${JSON.stringify(MEMBERS)}, new Date(Date.now() - 2 * 3600000));
     ensureActivityLogRows_(T.ss, ${JSON.stringify(MEMBERS)});`);

// S1: восемь наших + Phantom без профиля; у соперника Ghost без профиля.
// S2: шестеро наших, A7 со скрытым id (ник в ростере), новичок Newbie без
// профиля; у соперника Sys с id -6.
run(`(function () {
  const ended = Math.floor((Date.now() - 3600000) / 1000);
  const ours1 = ${JSON.stringify(MEMBERS)}.map(function (n, i) { return T.pl(n, String(100 + i)); }).concat([T.pl('Phantom', '-6')]);
  const enemy = ['E1','E2','E3','E4','E5','E6','E7','E8'].map(function (n, i) { return T.pl(n, String(200 + i)); });
  enemy.splice(3, 0, T.pl('Ghost', '-1'));
  const ours2 = ['A1','A2','A3','A4','A5','A6'].map(function (n, i) { return T.pl(n, String(100 + i)); })
    .concat([T.pl('A7', '-1'), T.pl('Newbie', '-1')]);
  const enemy2 = ['F1','F2','F3','F4','F5','F6','F7','F8'].map(function (n, i) { return T.pl(n, String(300 + i)); })
    .concat([T.pl('Sys', '-6')]);
  const it = function (sid, a, b, dt) {
    return { sessionIdHex: sid, clanBattle: true, isCompleted: true, startTime: ended - 600 + dt, endTime: ended + dt,
             title: '[Domination] Test', players: { '1': a, '2': b } };
  };
  const roster = sqbRoster_(T.ss), batch = sqbNewBatch_();
  T.r1 = sqbCollect_(batch, it('s1', ours1, enemy, 0), 'A1', '100', roster);
  T.r2 = sqbCollect_(batch, it('s2', ours2, enemy2, 60), 'A1', '100', roster);
  T.written = sqbFlush_(T.ss, batch);
})()`);

console.log('\n== запись боя');
check(run('T.r1') === 'ours' && run('T.r2') === 'ours' && run('T.written') === 2, 'оба боя наши и записаны');
const s1 = run(`T.row('s1')`), s2 = run(`T.row('s2')`);
check(s1.our_players === MEMBERS.join(', '), 'S1: Phantom не в our_players — ' + s1.our_players);
check(s1.pending_ours === 'Phantom', 'S1: Phantom в pending_ours');
check(s2.our_players.split(', ').includes('A7'), 'S2: A7 с -1, но из ростера — сразу наш');
check(!s2.our_players.includes('Newbie') && s2.pending_ours === 'Newbie', 'S2: новичок скрыт в pending_ours');
const prop = JSON.parse(p.gas.state.props.get('SQB_PENDING_OURS') || '{}');
check(prop.s1 && prop.s1.nicks[0] === 'Phantom' && prop.s2 && prop.s2.nicks[0] === 'Newbie', 'кандидаты в SQB_PENDING_OURS');
check(s1.enemy_names.split('|').length === 9 && s1.enemy_ids.split(',')[3] === '-1', 'S1: Ghost остаётся в строке боя');
const logs = p.gas.state.logs.join('\n');
check(/без профиля и не в ростере: Phantom \(id -6\)/.test(logs) && /у соперника без профиля: Ghost \(id -1\)/.test(logs), 'строки в журнале');

console.log('\n== опознание соперника');
run(`(function () {
  T.teams = [];
  sqbResolveTeam_ = function (ctx, team) {
    T.teams.push(team);
    const ratings = {}; team.all.forEach(function (n, i) { ratings[n] = i + 1; });
    return { clan: { name: 'Enemy', tagRaw: '[EN]', rating: 1, activity: 1, ratings: ratings, lastMetMs: 0 },
             m: team.names.length, n: team.names.length, method: 'roster' };
  };
  sqbIdentify_(T.ss, Date.now() + 60000, 'tick');
})()`);
const t1 = run(`T.teams.filter(function (t) { return t.all.indexOf('Ghost') >= 0; })[0]`);
check(t1 && t1.names.length === 8 && !t1.names.includes('Ghost'), 'Ghost не в пуле проб и порога (n = 8)');
const t2 = run(`T.teams.filter(function (t) { return t.all.indexOf('Sys') >= 0; })[0]`);
check(t2 && t2.names.length === 8 && !t2.names.includes('Sys'), 'Sys (id -6) не в пуле проб и порога');
check(run(`sqbThreshold_(8)`) === 5, 'порог для восьми — 5');
check(run(`['-1','-6','0','',undefined,'abc'].every(sqbNoProfile_) && !sqbNoProfile_('26513961') && !sqbNoProfile_(100)`),
  'sqbNoProfile_: не положительное — без профиля');
const s1b = run(`T.row('s1')`);
const er = String(s1b.enemy_ratings).split(',');
check(er.length === 9 && er[3] === '4', 'enemy_ratings выровнены с enemy_names (9, Ghost на 4-м месте)');

console.log('\n== снимок до записи кандидатов ничего не решает');
run(`T.snapshot(${JSON.stringify(MEMBERS)}, new Date(Date.now() - 60000)); sqbOnSnapshot_(T.ss);`);
check(p.gas.state.props.has('SQB_PENDING_OURS'), 'кандидаты ждут следующего снимка');

console.log('\n== следующий снимок: Newbie вступил, Phantom нет');
run(`T.snapshot(${JSON.stringify(MEMBERS.concat(['Newbie']))}, new Date(Date.now() + 60000)); sqbOnSnapshot_(T.ss);`);
const s1c = run(`T.row('s1')`), s2c = run(`T.row('s2')`);
check(s1c.our_players === MEMBERS.join(', ') && s1c.pending_ours === '', 'S1: Phantom убран окончательно');
check(s2c.our_players.split(', ').includes('Newbie') && s2c.pending_ours === '', 'S2: Newbie возвращён в бой');
check(!p.gas.state.props.has('SQB_PENDING_OURS'), 'SQB_PENDING_OURS снят');
const logs2 = p.gas.state.logs.join('\n');
check(/Phantom в ростере так и не появился, убран/.test(logs2) && /Newbie появился в ростере, возвращён в бой/.test(logs2), 'строки в журнале');

console.log('\n== диагностика: только чтение');
const before = JSON.stringify(run(`sqbBattlesSheet_(T.ss).getDataRange().getValues()`));
let diagErr = '';
try { p.call('diagSqbPhantoms'); } catch (e) { diagErr = e.message; }
check(!diagErr, 'diagSqbPhantoms без ошибок ' + diagErr);
check(JSON.stringify(run(`sqbBattlesSheet_(T.ss).getDataRange().getValues()`)) === before, 'лист не изменён');
const dlog = p.gas.state.logs.join('\n');
check(/Ghost · id -1/.test(dlog) && /Sys · id -6/.test(dlog), 'соперники Ghost (-1) и Sys (-6) найдены');

console.log('\n== отчёт дня: выключатель sqb_daily_report');
const dr = JSON.parse(run(`(function () {
  const ss = T.ss, sent = [];
  sqbEnsureConfig_(ss);
  const def = getConfig_(ss, SQB.DAILY_REPORT);
  const keep = [sqbSendEmbed_, sqbDayData_, sqbDailyEmbed_, sqbSeasonBattles_];
  let keys = [];
  sqbSeasonBattles_ = function () { return keys.map(function (k) { return { day: { key: k, window: 'evening' } }; }); };
  sqbDayData_ = function (ss, k) { return { key: k, label: k, n: 1 }; };
  sqbDailyEmbed_ = function (d) { return { title: d.label }; };
  sqbSendEmbed_ = function (e) { sent.push(e.title); return { ok: true, id: 'x', hook: 'DISCORD_KICK_WEBHOOK' }; };
  setConfig_(ss, SQB.DAILY_REPORT, 'FALSE');
  keys = ['2026-10-01|evening'];
  const off = sqbMaybePostDaily_(ss, new Date(), '2026-10-01|evening');
  const postedOff = getConfig_(ss, SQB.DAILY_POSTED);
  setConfig_(ss, SQB.DAILY_REPORT, 'TRUE');
  keys = ['2026-10-01|evening', '2026-10-02|evening'];
  const on = sqbMaybePostDaily_(ss, new Date(), '2026-10-02|evening');
  sqbSendEmbed_ = keep[0]; sqbDayData_ = keep[1]; sqbDailyEmbed_ = keep[2]; sqbSeasonBattles_ = keep[3];
  return JSON.stringify({ def: def, off: off.ok, postedOff: postedOff, on: on.ok, sent: sent });
})()`));
check(dr.def === 'TRUE', 'строка sqb_daily_report появляется со значением TRUE: ' + dr.def);
check(dr.off && dr.postedOff === '2026-10-01|evening' && dr.on && JSON.stringify(dr.sent) === '["2026-10-02|evening"]',
      'выключен — день отмечен и не отправлен; включили — уходит только новый: ' + JSON.stringify(dr));

console.log('\n== сальдо вечера: уход, приход, смена ника');
// Рейтинг полка в тестах считается по формуле: 20 лучших + остальные / 20.
const sal = JSON.parse(run(`(function () {
  const base = {}; for (let i = 0; i < 25; i++) base['P' + i] = 1000 - i * 20;
  const uids = { P0: '1', P24: '25', New: '900', Renamed: '1' };
  const mk = function (edit, extra) {
    const post = Object.assign({}, base); edit(post);
    const sum = function (m) { return Math.round(wtSqbClanFormula_(Object.keys(m).map(function (n) { return m[n]; }))); };
    const w = Object.assign({ pre: base, post: post, clanPre: sum(base), clanPost: sum(post) }, extra);
    const r = sqbSaldo_(w, function (n) { return uids[n] || null; });
    return { moves: r.moves, gone: r.gone.map(function (g) { return g.nick + ':' + g.r; }).join(), cost: r.goneCost, game: r.clanGame, full: w.clanPost - w.clanPre };
  };
  return JSON.stringify({
    top: mk(function (m) { delete m.P0; }),
    tail: mk(function (m) { delete m.P24; }),
    came: mk(function (m) { m.New = 310; }),
    rename: mk(function (m) { delete m.P0; m.Renamed = 1030; }),
    both: mk(function (m) { delete m.P24; m.New = 310; }),
    unknown: mk(function (m) { delete m.P0; m.Who = 310; m.P1 += 10; }),
    partial: mk(function (m) { delete m.P0; m.New = 310; }, { postFrom: new Date() }),
    none: sqbSaldo_({ pre: base }, null),
  });
})()`));
const J = JSON.stringify;
check(sal.top.cost === 430 && sal.top.game === 0 && sal.top.gone === 'P0:1000', 'ушёл первый без боёв: цена 430, а не 1000; игра 0: ' + J(sal.top));
check(sal.tail.cost === 26 && sal.tail.game === 0, 'ушёл из хвоста: цена 1/20: ' + J(sal.tail));
check(J(sal.came.moves) === '{"New":310}' && sal.came.game === sal.came.full && sal.came.game > 0, 'пришедший 0→310: в ± и в игре полка: ' + J(sal.came));
check(J(sal.rename.moves) === '{"Renamed":30}' && sal.rename.gone === '' && sal.rename.game === 30, 'смена ника по uid: ±30, без ухода: ' + J(sal.rename));
check(sal.both.moves.New === 310 && sal.both.gone === 'P24:520' && sal.both.game - sal.both.cost === sal.both.full, 'ушёл один, пришёл другой: ' + J(sal.both));
check(sal.unknown.game === null && J(sal.unknown.moves) === '{"P1":10}' && sal.unknown.gone === 'P0:1000', 'uid неизвестен — игры полка нет, спорный не в ±: ' + J(sal.unknown));
check(sal.partial.gone === '' && J(sal.partial.moves) === '{}' && sal.partial.game === sal.partial.full, 'неполный снимок — без ушедших и пришедших: ' + J(sal.partial));
check(sal.none === null, 'нет снимка «после» — сальдо нет');

// Настоящие листы: день целиком через отчёт и витрину.
const day = JSON.parse(run(`(function () {
  const ss = T.ss, key = T.row('s1').day_utc || '', wr = {}, keep = [sqbSeasonBattles_, sqbWindowRatings_];
  const b = keep[0](ss, seasonId_(new Date()))[0];
  const pre = { A1: 500, A2: 400, Left: 300 }, post = { A1: 520, A2: 400 };
  sqbSeasonBattles_ = function () { return [Object.assign({}, b, { day: { key: '2026-10-02|evening', label: 'd' } })]; };
  sqbWindowRatings_ = function () { return { '2026-10-02|evening': { pre: pre, post: post, clanPre: 1200, clanPost: 920 } }; };
  try {
    const d = sqbDayData_(ss, '2026-10-02|evening');
    const f = sqbDailyEmbed_(d, '').fields;
    sqbRebuildAnalytics_(ss);
    const text = ss.getSheetByName(SQB.ANALYTICS).getDataRange().getValues().map(function (r) { return r.join('|'); }).join('\\n');
    return JSON.stringify({ clan: f.filter(function (x) { return x.name === 'Рейтинг полка'; })[0].value,
      gone: f.some(function (x) { return /Ушли из полка/.test(x.name) && /Left/.test(x.value); }),
      card: /за вечер \\+20 · уход −300/.test(text), tail: /ушли: Left −300/.test(text) });
  } finally { sqbSeasonBattles_ = keep[0]; sqbWindowRatings_ = keep[1]; }
})()`));
check(day.clan === '920 (игра +20 · ушли −300)' && day.gone, 'отчёт дня: ' + J(day));
check(day.card && day.tail, 'витрина: игра и уход в карточке, ушедший в хвосте дня');

const bad = p.gas.state.logs.filter(l => /is not defined|ReferenceError|TypeError/.test(l));
check(!bad.length, 'журнал без ошибок ' + bad.join(' | '));
if (process.env.DUMP) console.log(p.gas.state.logs.join('\n'));
console.log('\n' + (failed ? 'ПРОВАЛОВ: ' + failed : 'ВСЕ ПРОВЕРКИ ПРОШЛИ'));
process.exit(failed ? 1 : 0);
