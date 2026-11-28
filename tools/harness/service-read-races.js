'use strict';

const assert = require('node:assert/strict');
const crypto = require('node:crypto');
const vm = require('node:vm');
const { load } = require('./harness');

function fixture() {
  const p = load({ secrets: 'example' });
  assert.deepEqual(p.loadErrors, []);
  p.ctx.Utilities.computeDigest = (_, value) => [...crypto.createHash('sha256').update(value).digest()];
  const run = source => vm.runInContext(source, p.ctx);
  run(`setup();
    var ss = SpreadsheetApp.getActiveSpreadsheet();
    var cfg = ss.getSheetByName(SHEETS.CONFIG);
    var configCell = key => cfg.getRange(1 + cfg.getDataRange().getValues().findIndex(r => r[0] === key), 2);
    var props = PropertiesService.getScriptProperties();
    var clock, RealDate = Date;
    Date = class extends RealDate {
      constructor(...args) { super(...(args.length ? args : [clock])); }
      static now() { return clock; }
    };
    clock = getCycleDates_(42).start.getTime() + 86400000;
    var makeLock = (onAcquire = () => true) => {
      let held = false;
      return {
        tryLock: () => (held = onAcquire()),
        hasLock: () => held,
        releaseLock: () => { held = false; },
      };
    };
    var scriptLock = makeLock(), documentLock = makeLock();
    LockService.getScriptLock = () => scriptLock;
    LockService.getDocumentLock = () => documentLock;`);
  return { run, logs: p.gas.state.logs };
}

{
  const { run } = fixture();
  run(`setConfig_(ss, 'module_discord', true);
    discordEnsureConfig_(ss);
    setConfig_(ss, DKEY.DEAD_HOURS, '');
    setConfig_(ss, DKEY.SCAN_AT, '2020-01-01T00:00:00Z');
    setConfig_(ss, DKEY.KICK_POSTED, 0);
    WT_MODULE_ON_ = null;
    clock = getCycleDates_(43).start.getTime() - 90 * 60000;
    var scanCell = configCell(DKEY.SCAN_AT), kickCell = configCell(DKEY.KICK_POSTED);
    var scans = 0, posts = 0;
    discordScanCore_ = () => { scans++; };
    discordPostKickList_ = () => { posts++; };
    scriptLock = makeLock(() => {
      // Пока другой запуск ждал замок после чтения module_discord,
      // предыдущий скан и отправка успели записать отметки.
      if (!WT_PERF_.info.counts.configSheetReads) throw Error('Config не был прочитан до замка');
      scanCell.setValue(new Date().toISOString());
      kickCell.setValue(getCycleNumber(new Date()));
      return true;
    });
    runDiscordHourly();`);
  assert.equal(run('scans'), 0, 'отметка после ожидания замка подавляет второй скан');
  assert.equal(run('posts'), 0, 'отметка после ожидания замка подавляет второй кик-лист');

  run(`scanCell.setValue('2020-01-01T00:00:00Z');
    kickCell.setValue(0);
    scriptLock = makeLock();
    runDiscordHourly();`);
  assert.equal(run('scans'), 1, 'просроченный скан по-прежнему запускается');
  assert.equal(run('posts'), 1, 'публикация в прежнем окне по-прежнему запускается');
}

{
  const { run } = fixture();
  const observed = run(`setConfig_(ss, 'replay_cookies_status', 'before');
    setConfig_(ss, 'future_module_state', 'before');
    JSON.stringify(wtPerfRun_('readConcurrentConfig', () => {
      if (!documentLock.tryLock(0)) throw Error('documentLock');
      try {
        getConfig_(ss, 'goal_target');
        // Независимый writer под ScriptLock пишет после чтения ручной настройки.
        if (!scriptLock.tryLock(0)) throw Error('scriptLock');
        try {
          configCell('replay_cookies_status').setValue('after');
          configCell('future_module_state').setValue('after');
        } finally { scriptLock.releaseLock(); }
        return [
          getConfig_(ss, 'replay_cookies_status'),
          getConfig_(ss, 'future_module_state'),
        ];
      } finally { documentLock.releaseLock(); }
    }));`);
  assert.deepEqual(JSON.parse(observed), ['after', 'after'], 'DocumentLock не замораживает известное и новое состояние');
}

{
  const { run } = fixture();
  run(`var hot = ss.getSheetByName(SHEETS.SNAPSHOTS);
    hot.getRange(2, 1, 1, SC_COLS).setValues([
      ['2026-11-27T12:00:00Z', 57, 'Sample', 360, 'Private', '01.06.2026', 0]
    ]);
    var cold = ss.insertSheet(SNAPSHOT_ARCHIVE.SHEET);
    var entry = ['chunk', 5, '"Sample"', 1,
      JSON.stringify([['2026-06-22T12:00:00Z', 5, 100, 'Private', '01.06.2026', 0]]), ''];
    entry[5] = snapshotArchiveDigest_(entry, 2);
    cold.getRange(1, 1, 2, 6).setValues([snapshotArchiveHeader_(ss), entry]);
    props.setProperties({
      [SNAPSHOT_ARCHIVE.ID_KEY]: ss.getId(),
      [SNAPSHOT_ARCHIVE.LAST_ROW_KEY]: '2',
      [SNAPSHOT_ARCHIVE.MAX_TS_KEY]: String(Date.parse('2026-06-22T12:00:00Z')),
    });
    var historyBefore = JSON.stringify(snapshotHistoryRows_(ss));
    var hotBefore = snapshotArchiveHotRows_(ss);
    var reportValues = () => JSON.stringify(ss.getSheetByName(SHEETS.REPORT).getDataRange().getValues());
    rebuildReportManual();
    var reportBefore = reportValues();
    var historyReader = snapshotHistoryRows_, reportHistory, restored;
    snapshotHistoryRows_ = function (...args) {
      if (scriptLock.hasLock()) throw Error('Report unexpectedly locked');
      // Report уже взял текущий ростер, архив отвязывается до входа в reader.
      restored = restoreSnapshotArchive().restoredRows;
      const rows = historyReader.apply(this, args);
      reportHistory = JSON.stringify(rows);
      return rows;
    };
    rebuildReportManual();
    snapshotHistoryRows_ = historyReader;`);
  assert.equal(run('restored'), 1);
  assert.equal(run('reportHistory'), run('historyBefore'), 'Report получил все строки после restore');
  assert.equal(run('reportValues()'), run('reportBefore'), 'содержимое Report совпало');
  assert.equal(run('JSON.stringify(snapshotHistoryRows_(ss, {}, hotBefore))'), run('historyBefore'),
    'переданные строки без владельца замка перечитываются');
  assert.equal(run('JSON.stringify(snapshotHistoryRows_(ss, {}, hotBefore, scriptLock))'), run('historyBefore'),
    'переданные строки с отпущенным замком перечитываются');
  run(`scriptLock.tryLock(0);
    var lockedRows = snapshotArchiveHotRows_(ss);
    snapshotArchiveHotRows_ = () => { throw Error('лишнее горячее чтение под замком'); };`);
  assert.equal(run('JSON.stringify(snapshotHistoryRows_(ss, {}, lockedRows, scriptLock))'), run('historyBefore'),
    'под исходным ScriptLock используется переданная выборка');
  assert.equal(run('scriptLock.hasLock()'), true, 'читатель не освобождает замок');
  run('scriptLock.releaseLock()');
}

for (const [outcome, attempted] of [
  ['skippedDay', false], ['disabled', false], ['alreadyDone', false],
  ['incomplete', true], ['completed', true],
]) {
  const { run, logs } = fixture();
  run(`var outcome = '${outcome}';
    if (outcome === 'skippedDay') clock = getCycleDates_(42).start.getTime() + 3600000;
    if (outcome !== 'disabled') props.setProperty(MAINT.AUTO_KEY, '1');
    if (outcome === 'alreadyDone') props.setProperty(MAINT.DONE_KEY, '42');
    var lockAttempts = 0;
    scriptLock = makeLock(() => { lockAttempts++; return outcome !== 'incomplete'; });
    ss.getSheetByName(SHEETS.SNAPSHOTS).getRange(2, 1, 1, SC_COLS).setValues([
      [new Date().toISOString(), 42, 'Sample', 50, 'Private', '01.06.2026', 0]
    ]);`);
  assert.equal(run('runMaintenanceScheduled()'), undefined, 'сохранился контракт триггера');
  const perf = JSON.parse(logs.find(log => log.includes('perf.v1 ')).split('perf.v1 ')[1]);
  assert.equal(perf.outcome, outcome);
  assert.equal(perf.stages.maintenance?.calls ?? 0, Number(attempted));
  assert.equal(run('lockAttempts'), Number(attempted));
  assert.equal(run('props.getProperty(MAINT.DONE_KEY)'), ['alreadyDone', 'completed'].includes(outcome) ? '42' : null);
}

console.log('Config после ожидания замка, restore перед Report и метрики обслуживания — OK');
