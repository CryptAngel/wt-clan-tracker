// Один набор снимков до и после переноса строк на архивный лист.
'use strict';
const assert = require('node:assert/strict');
const crypto = require('node:crypto');
const vm = require('node:vm');
const { load } = require('./harness');

const p = load({ secrets: 'example' });
const run = code => vm.runInContext(code, p.ctx);
assert.deepEqual(p.loadErrors, []);

p.ctx.SpreadsheetApp.create = () => { throw new Error('создание внешнего архива'); };
p.ctx.SpreadsheetApp.openById = () => { throw new Error('чтение внешнего архива'); };
p.ctx.Utilities.computeDigest = (_, value) => Array.from(crypto.createHash('sha256').update(value).digest());
p.ctx.Charts = { ChartType: { LINE: 'line' } };
p.call('setup');

run(`
  var T = { ss: SpreadsheetApp.getActiveSpreadsheet(), now: new Date() };
  T.cycle = getCycleNumber(T.now);
  T.sheet = name => T.ss.getSheetByName(name);
  T.ts = age => new Date(getCycleDates_(T.cycle - age).start.getTime() + 12 * 3600000).toISOString();
  T.row = (age, nick, total, join, rating) => [T.ts(age), T.cycle - age, nick, total, 'Private', join, rating];
  T.add = rows => {
    const sh = T.sheet(SHEETS.SNAPSHOTS);
    sh.getRange(sh.getLastRow() + 1, 1, rows.length, SC_COLS).setValues(rows);
  };
  T.values = name => T.sheet(name).getDataRange().getValues();
  T.baseline = [];
  for (let age = 23; age >= 1; age--) {
    T.baseline.push(T.row(age, 'Steady', 980 - age * 30, '01.06.2026', 1000 + age));
    if (age >= 17) T.baseline.push(T.row(age, 'Gone', 800 - age * 30, '20.06.2026', 585 + age));
    else T.baseline.push(T.row(age, 'Companion', 200, '01.06.2026', 400));
    T.baseline.push(T.row(age, 'Rejoin', age > 15 ? 1050 - age * 30 : (15 - age) * 20,
      age > 15 ? '20.06.2026' : T.ts(15).slice(0, 10).split('-').reverse().join('.'), 200 + age));
  }
  T.add(T.baseline);
  ensureActivityLogRows_(T.ss, ['Steady', 'Gone', 'Rejoin', 'Companion']);
  T.activityBefore = T.values(SHEETS.ACTIVITY_LOG);
  T.detailEdit = nick => ({ source: T.ss, range: T.sheet(SHEETS.DETAIL).getRange('B2'), value: nick });
  T.alumni = () => {
    const sh = T.sheet(SHEETS.ALUMNI);
    if (sh.getLastRow() > 1) sh.getRange(2, 1, sh.getLastRow() - 1, AA_COLS).clearContent();
    detectAlumni_(T.ss, [T.row(17, 'Gone', 290, '20.06.2026', 602)], T.ts(17), T.now);
    return T.values(SHEETS.ALUMNI);
  };
  T.derived = () => {
    const al = T.sheet(SHEETS.ACTIVITY_LOG);
    al.getRange(1, 1, T.activityBefore.length, AL_COLS).setValues(T.activityBefore);
    runPointsRecalculation(true);
    return [T.values(SHEETS.ACTIVITY_LOG), T.values(SHEETS.POINTS_REVIEW), T.values(SHEETS.REPORT)];
  };
  T.reportFallback = () => {
    rebuildReport_(T.ss);
    return T.values(SHEETS.REPORT);
  };
  T.sqb = () => [
    sqbSnapRatings_(T.ss, Date.parse(T.ts(17)) + 1000, 'before'),
    sqbSnapRatings_(T.ss, Date.parse(T.ts(17)) - 1000, 'after'),
    sqbLastKnownRating_(T.ss, 'Gone'),
  ];
`);

const json = expression => run(`JSON.stringify(${expression})`);
const alumniBefore = json('T.alumni()');
assert.match(alumniBefore, /"Gone"/);
const fallbackBefore = json('T.reportFallback()');
run(`onEdit(T.detailEdit('Steady'))`);
const detailBefore = json('T.values(SHEETS.DETAIL)');
assert.match(detailBefore, new RegExp('"#' + run('T.cycle - 20') + '"'));
const pointsBefore = json('T.derived()');
assert.match(pointsBefore, /Rejoin/);
const sqbBefore = json('T.sqb()');
const hasSqR = run(`typeof sqrOurRatingsAt_ === 'function'`);
const sqrBefore = hasSqR ? json(`[sqrOurRatingsAt_(T.ss, Date.parse(T.ts(17))),
  sqrOurRatingsAt_(T.ss, T.now.getTime())]`) : '';

const moved = p.call('runSnapshotArchive');
assert.ok(moved.removedRows > 0);
const cold = run('T.sheet(SNAPSHOT_ARCHIVE.SHEET)');
const readCold = cold.getRange;
let coldReads = 0;
cold.getRange = function (row, ...rest) {
  if (row === 2) coldReads++;
  return readCold(row, ...rest);
};
assert.equal(run(`snapshotArchiveHotRows_(T.ss).some(r => r[SC.NICK] === 'Gone')`), false);
run(`T.sheet(SHEETS.ACTIVITY_LOG).getRange(1, 1, T.activityBefore.length, AL_COLS).setValues(T.activityBefore);
     SQB_SNAPS_ = null;`);
assert.equal(json('T.reportFallback()'), fallbackBefore, 'Report без кэша очков');
assert.equal(json('T.alumni()'), alumniBefore, 'Alumni использует архив для среднего');
const beforeSimpleEdit = coldReads;
run(`onEdit(T.detailEdit('Steady'))`);
assert.equal(coldReads, beforeSimpleEdit, 'простой onEdit не читает историю архива');
run(`onEditInstallable(T.detailEdit('Steady'))`);
assert.equal(json('T.values(SHEETS.DETAIL)'), detailBefore, 'Player Detail показывает старые циклы');
assert.equal(json('T.derived()'), pointsBefore, 'очковый пересчёт, Points Review и Report');
assert.equal(json('T.sqb()'), sqbBefore, 'полковые окна и последний рейтинг ушедшего игрока');

if (hasSqR) {
  run(`SQR_SNAP_ROWS_ = null;`);
  const beforePolling = coldReads;
  assert.equal(run(`sqrOurRatingsAt_(T.ss, T.now.getTime(), false).Gone`), undefined);
  assert.equal(coldReads, beforePolling, 'текущий опрос читает только рабочие снимки');
  assert.equal(json(`[sqrOurRatingsAt_(T.ss, Date.parse(T.ts(17))), sqrOurRatingsAt_(T.ss, T.now.getTime())]`), sqrBefore);
  assert.equal(coldReads - beforePolling, 1, 'история SqR загружена один раз для обоих запросов');
  assert.equal(json('sqrOurRatingsAt_(T.ss, maintRecentFromMs_(T.now.getTime()) - 1)'), '{}');
}

run(`
  T.diff = arrived => ({
    departed: [T.row(1, 'Rejoin', 280, '20.06.2026', 201)],
    arrived: [arrived], prevTs: T.ts(1), seen: new Set(),
  });
  T.member = nick => ({ nick, joinDate: '20.06.2026', totalActivity: 500 });
`);
assert.equal(json(`findInClanRenames_(T.diff('Gone'), [T.member('Gone')], T.ss)`), '[]', 'ранее виденный архивный ник');
assert.throws(() => run(`
  var originalArchiveRename = snapshotArchiveRename_;
  snapshotArchiveRename_ = () => { throw new Error('ошибка архива'); };
  applyInClanRenames_(T.ss, T.diff('NewNick'), [T.member('NewNick')]);
`), /ошибка архива/);
run(`snapshotArchiveRename_ = originalArchiveRename;
     SpreadsheetApp.getUi().alert = () => 'YES';`);
const candidateStatus = `T.sheet('🔀 Rename Candidates').getRange(2, 6).getValue()`;
assert.equal(run(candidateStatus), 'pending', 'кандидат записан до изменения истории');
p.call('applyRenameCandidates');
assert.equal(run(candidateStatus), 'pending', 'старый ник ещё в ростере');
run(`T.add([T.row(0, 'Steady', 980, '01.06.2026', 1000), T.row(0, 'NewNick', 500, '20.06.2026', 200)]);`);
run(`ensureActivityLogRows_(T.ss, getLatestNicks_(T.ss));`);
const delayedActivity = json('T.values(SHEETS.ACTIVITY_LOG)');
p.call('applyRenameCandidates');
assert.equal(run(candidateStatus), 'pending', 'обе строки Activity Log требуют ручной сверки');
assert.equal(json('T.values(SHEETS.ACTIVITY_LOG)'), delayedActivity);
assert.equal(run(`snapshotArchiveRows_(T.ss, { nick: 'NewNick' }).length`), 0);
assert.ok(p.gas.state.logs.some(log => log.includes('В Activity Log есть обе строки')));
run(`T.sheet(SHEETS.ACTIVITY_LOG).deleteRow(T.values(SHEETS.ACTIVITY_LOG).findIndex(r => r[AL.NICK] === 'NewNick') + 1);`);
p.call('applyRenameCandidates');
assert.equal(run(candidateStatus), 'applied');
assert.equal(run(`snapshotHistoryRows_(T.ss, { nick: 'Rejoin' }).length`), 0);
assert.equal(run(`snapshotArchiveRows_(T.ss, { nick: 'NewNick' }).length`), 8);

const coldRowsBeforeInsert = json('snapshotArchiveRows_(T.ss)');
const hotCount = run('snapshotArchiveHotRows_(T.ss).length');
run(`manualSnapshotRepair_(true, () => insertManualSnapshotRows_(
  [{ cycle: T.cycle - 17, total: 500, ts: T.ts(17) }], 'Gone', 'Private', '20.06.2026', false, true));`);
assert.equal(run('snapshotArchiveHotRows_(T.ss).length'), hotCount, 'архивный цикл проверяется на конфликт');
run(`manualSnapshotRepair_(true, () => insertManualSnapshotRows_(
  [{ cycle: T.cycle - 20, total: 150, ts: T.ts(20) }], 'Synthetic', 'Private', '20.06.2026', false, true));`);
assert.equal(run('snapshotArchiveHotRows_(T.ss).length'), hotCount + 1, 'в рабочий лист добавлена только новая строка');
assert.equal(json('snapshotArchiveRows_(T.ss)'), coldRowsBeforeInsert);
console.log('Читатели, переименования и ручное дополнение истории снимков: всё прошло.');
