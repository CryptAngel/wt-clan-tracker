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

const bad = p.gas.state.logs.filter(l => /is not defined|ReferenceError|TypeError/.test(l));
check(!bad.length, 'журнал без ошибок ' + bad.join(' | '));
if (process.env.DUMP) console.log(p.gas.state.logs.join('\n'));
console.log('\n' + (failed ? 'ПРОВАЛОВ: ' + failed : 'ВСЕ ПРОВЕРКИ ПРОШЛИ'));
process.exit(failed ? 1 : 0);
