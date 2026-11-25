'use strict';
const assert = require('assert');
const vm = require('vm');
const { load } = require('./harness');
const p = load({ secrets: 'example' });
assert.deepStrictEqual(p.loadErrors, []);
const run = code => vm.runInContext(code, p.ctx);
const data = code => JSON.parse(run(`JSON.stringify(${code})`));
run(`var clock = 0; Date.now = function () { return clock; };
  SQR_METRICS_ = {stagesMs:{},stageStack:[]};
  var result = sqrTimed_('parse', function () {
    clock += 10;
    sqrTimed_('opp', function () {
      clock += 20;
      sqrTimed_('context', function () { clock += 5; });
      clock += 7;
    });
    sqrTimed_('discord', function () { clock += 3; });
    clock += 2;
    return 42;
  });
  clock += 11; sqrStageTotals_(SQR_METRICS_, clock);`);
assert.strictEqual(run('result'), 42);
assert.deepStrictEqual(data('SQR_METRICS_.stagesMs'), {
  parse: 12, opp: 27, context: 5, discord: 3,
  poll: 0, retry: 0, ratings: 0, audit: 0, cards: 0, showcase: 0, season: 0
});
assert.strictEqual(run('SQR_METRICS_.unaccountedMs'), 11);
assert.strictEqual(run('SQR_METRICS_.stageStack'), undefined);
run(`SQR_METRICS_ = {stagesMs:{},stageStack:[]};
  var failure = new Error('source failed'), caught;
  try { sqrTimed_('retry', function () {
    clock += 4;
    sqrTimed_('discord', function () { clock += 6; throw failure; });
  }); } catch (e) { caught = e; }
  sqrTimed_('retry', function () { clock += 8; });`);
assert.strictEqual(run('caught === failure'), true, 'ошибка не заменена и не скрыта');
assert.deepStrictEqual(data('SQR_METRICS_.stagesMs'), {discord:6,retry:12});
assert.strictEqual(run('SQR_METRICS_.stageStack.length'), 0, 'стек очищен после ошибки');
run(`SQR_METRICS_ = null; var calls=0;
  var plain=sqrTimed_('poll', function () { calls++; return 'unchanged'; });`);
assert.strictEqual(run('plain'), 'unchanged');
assert.strictEqual(run('calls'), 1, 'вне тика вызов остаётся однократным');
console.log('Этапные метрики: вложенность, остаток, нулевые этапы, ошибки и ручной вызов — OK');

const perfPrefix = '[WTT] perf.v1 ';
const takePerf = () => {
  const lines = p.gas.state.logs.splice(0).filter(line => line.startsWith(perfPrefix));
  assert.strictEqual(lines.length, 1);
  return JSON.parse(lines[0].slice(perfPrefix.length));
};

run(`var measured = wtPerfRun_('starter', function () {
  clock += 5;
  return wtPerfRun_('inline batch', function () {
    return wtPerfSpan_('holder', function () {
      clock += 10;
      try {
        wtPerfSpan_('http', function () { clock += 13; throw failure; });
      } catch (e) { if (e !== failure) throw e; }
      wtPerfSpan_('http', function () { clock += 11; });
      clock += 2;
      return 42;
    });
  });
});`);
assert.strictEqual(run('measured'), 42);
const nested = takePerf();
assert.strictEqual(nested.job, 'starter');
assert.strictEqual(nested.elapsedMs, 41);
assert.strictEqual(nested.unaccountedMs, 5);
assert.deepStrictEqual(nested.stages, { http: { ms: 24, calls: 2 }, holder: { ms: 12, calls: 1 } });
assert.strictEqual(run('WT_PERF_'), null);

run(`wtModuleOn_ = () => true;
  var legacyLog;
  sqrFlushLog_ = () => { clock += 5; legacyLog = SQR_LOG_BUF_.slice(); };
  sqrRuntimeSave_ = () => { clock += 7; };
  sqrRun_('manual-tick', function () {
    sqrTimed_('poll', function () {
      clock += 4;
      wtPerfSpan_('replayHttpHead', function () { clock += 10; });
    });
    return { summary: 'fixture summary' };
  });`);
const sqr = takePerf();
assert.strictEqual(sqr.sqrKind, 'manual-tick');
assert.match(sqr.sqrRun, /^manual-tick-\d{6}$/);
assert.strictEqual(sqr.sqrTickMs, 14);
assert.strictEqual(sqr.elapsedMs, 26);
assert.strictEqual(sqr.stages.sqrJournalFlush.ms, 5);
assert.strictEqual(sqr.stages.sqrRuntimeSave.ms, 7);
assert.strictEqual(sqr.stages['sqrPhase.poll'].ms, 4);
assert.strictEqual(sqr.stages.replayHttpHead.ms, 10);
assert.strictEqual(data(`JSON.parse(legacyLog.find(row => row[2] === 'metrics')[4].split(' · tick_ms=')[0]).stagesMs.poll`), 14);
assert.ok(!JSON.stringify(sqr).includes('fixture summary'));

run(`LockService.getDocumentLock = () => ({ hasLock: () => false, tryLock: () => { clock += 1000; return false; } });
  sqrRun_('tick', () => { throw Error('lock failure must skip this'); });`);
const blocked = takePerf();
assert.strictEqual(blocked.outcome, 'lockBusy');
assert.strictEqual(blocked.stages.sqrDocumentLock.ms, 1000);
assert.strictEqual(blocked.stages.sqrRuntimeSave.ms, 7);
assert.strictEqual(blocked.sqrRun, undefined);

p.call('setup');
run(`var perfSheet = SpreadsheetApp.getActiveSpreadsheet().getSheetByName(SHEETS.ACTIVITY_LOG);
  var perfRow = new Array(AL_COLS).fill('');
  perfRow[AL.NICK] = 'fixture-player';
  perfRow[AL.LAST_REPLAY_ID] = 'known-replay';
  perfSheet.getRange(2, 1, 1, AL_COLS).setValues([perfRow]);
  getLatestNicks_ = () => ['fixture-player'];
  WT_SECRETS.GAIJIN_COOKIES = 'fixture-cookie';
  UrlFetchApp.fetch = () => {
    clock += 8;
    return { getResponseCode: () => 200, getContentText: () => '{"items":[{"sessionIdHex":"known-replay"}]}' };
  };
  runLastSeenRefresh();`);
const lastSeen = takePerf();
assert.strictEqual(lastSeen.job, 'runLastSeenRefresh');
assert.strictEqual(lastSeen.mode, 'full');
assert.strictEqual(lastSeen.cursorBefore, 0);
assert.strictEqual(lastSeen.cursorAfter, 1);
assert.deepStrictEqual(lastSeen.stages.replayHttpHead, { ms: 8, calls: 1 });
assert.strictEqual(lastSeen.counts.playersUnchanged, 1);
assert.ok(!/fixture-(cookie|player)|known-replay/.test(JSON.stringify(lastSeen)));

run(`fetchPlayerProfile_ = () => { clock += 9; return { ok: true, status: 'ok' }; };
  runProfileFetch();`);
const profiles = takePerf();
assert.strictEqual(profiles.job, 'runProfileFetch');
assert.strictEqual(profiles.mode, 'cycleShift');
assert.strictEqual(profiles.cursorAfter, 1);
assert.deepStrictEqual(profiles.stages.profileFirst, { ms: 9, calls: 1 });
assert.strictEqual(profiles.counts.profilesSavedOk, 1);
assert.strictEqual(profiles.stages.activityWrite.calls, 1);
console.log('Сводка perf.v1: исключительное время, вложенная порция, старая метрика, обёртка SqR и занятый замок — OK');
