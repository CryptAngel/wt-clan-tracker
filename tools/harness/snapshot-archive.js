'use strict';

const assert = require('node:assert/strict');
const crypto = require('node:crypto');
const vm = require('node:vm');
const { makeGas } = require('./gas');
const { load } = require('./harness');

function fixture() {
  const project = load({ secrets: 'example' });
  assert.deepEqual(project.loadErrors, []);
  const run = source => vm.runInContext(source, project.ctx);
  const data = source => JSON.parse(run(`JSON.stringify(${source})`));
  const books = new Map();
  let creates = 0;
  project.ctx.SpreadsheetApp.create = () => {
    const book = makeGas().state.ss.api;
    const id = 'cold-' + ++creates;
    book.getId = () => id;
    book.insertSheet('Sheet1');
    books.set(id, book);
    return book;
  };
  project.ctx.SpreadsheetApp.openById = id => {
    if (!books.has(id)) throw new Error('archive unavailable');
    return books.get(id);
  };
  project.ctx.Utilities.computeDigest = (_algorithm, value) => [...crypto.createHash('sha256').update(value).digest()];

  project.call('setup');
  run(`
    var NativeDate = Date;
    var now = NativeDate.parse('2026-11-26T12:00:00Z');
    Date = class FixtureDate extends NativeDate {
      constructor(...args) { super(...(args.length ? args : [now])); }
      static now() { return now; }
      static [Symbol.hasInstance](value) { return value instanceof NativeDate; }
    };
    var ss = SpreadsheetApp.getActiveSpreadsheet();
    var hot = ss.getSheetByName(SHEETS.SNAPSHOTS);
    var alog = ss.getSheetByName(SHEETS.ACTIVITY_LOG);
    var alumni = ss.getSheetByName(SHEETS.ALUMNI);
    var current = getCycleNumber(new Date());
    function snap(cycle, minute, nick, total = 25, rating = 0) {
      const ts = new Date(cycleStartMs_(cycle) + minute * 60000 + 125).toISOString();
      return [ts, cycle, nick, total, 'Private', '2026-07-01', rating];
    }
    function appendSnapshot(row) {
      const first = hot.getLastRow() + 1;
      ensureSnapshotRows_(hot, first);
      hot.getRange(first, 1, 1, SC_COLS).setValues([row]);
    }
    function departure(nick) {
      const al = new Array(AL_COLS).fill('');
      al[AL.NICK] = nick;
      alog.appendRow(al);
      const aa = new Array(AA_COLS).fill('');
      aa[AA.NICK] = nick;
      aa[AA.LEFT_CYCLE] = current - 4;
      alumni.appendRow(aa);
    }
    var duplicate = snap(current - 17, 11, '=legacy', 25);
    var dateVariant = duplicate.slice();
    dateVariant[SC.TS] = new Date(duplicate[SC.TS]);
    appendSnapshot(snap(0, 9, 'cycle-zero'));
    appendSnapshot(duplicate);
    appendSnapshot(duplicate);
    appendSnapshot(dateVariant);
    appendSnapshot(snap(current - 17, 22, '=legacy', 1));
    appendSnapshot(snap(current - 16, 7, 'departed'));
    appendSnapshot(snap(current - 16, 8, 'rated-departed', 25, 95));
    [100, 180].forEach(minute => ['Alpha', 'Bravo', 'Charlie', 'Delta'].forEach(nick => {
      appendSnapshot(snap(current - 16, minute, nick));
    }));
    appendSnapshot(snap(current - 15, 130, 'cutoff'));
    appendSnapshot(snap(current - 1, 10, 'Partial'));
    appendSnapshot(snap(current, 10, 'Partial'));
    var props = PropertiesService.getScriptProperties();
    var originalKeys = snapshotArchiveHotRows_(ss).map(snapshotArchiveKey_).sort();
  `);
  return { project, books, run, data, get creates() { return creates; } };
}

function assertOriginal({ data }) {
  assert.deepEqual(data('snapshotHistoryRows_(ss).map(snapshotArchiveKey_).sort()'), data('originalKeys'));
}

{
  const test = fixture();
  const { run, data } = test;
  const dryRun = data('dryRunSnapshotArchive()');
  assert.equal(test.creates, 0);
  assert.equal(dryRun.candidateRows, 6);
  assert.equal(dryRun.removedRows, 0);
  assertOriginal(test);

  // Имитация обрыва после записи всех блоков, до фиксации хвоста и prune.
  run(`var appendArchive = snapshotArchiveAppend_;
    snapshotArchiveAppend_ = function (sheet, entries) {
      const checkpoint = props.getProperty(SNAPSHOT_ARCHIVE.LAST_ROW_KEY);
      appendArchive(sheet, entries);
      props.setProperty(SNAPSHOT_ARCHIVE.LAST_ROW_KEY, checkpoint);
      throw new Error('after-copy interruption');
    };`);
  assert.throws(() => run('runSnapshotArchive()'), /after-copy interruption/);
  assert.equal(run('hot.getLastRow() - 1'), dryRun.hotRows);
  assert.equal(run('props.getProperty(SNAPSHOT_ARCHIVE.LAST_ROW_KEY)'), '1');
  assertOriginal(test);
  run('snapshotArchiveAppend_ = appendArchive;');

  const retry = data('runSnapshotArchive()');
  assert.equal(retry.newChunks, 0);
  assert.equal(retry.removedRows, 6);
  const noChanges = data('runSnapshotArchive()');
  assert.equal(noChanges.removedRows, 0);
  assert.equal(test.creates, 1);
  assert.deepEqual(data('snapshotArchiveHotRows_(ss).map(r => r[SC.NICK])'),
    ['cycle-zero', 'Alpha', 'Bravo', 'Charlie', 'Delta', 'Alpha', 'Bravo', 'Charlie', 'Delta', 'cutoff', 'Partial', 'Partial']);
  assert.equal(run('snapshotHistoryRows_(ss, { nick: "=legacy" }).length'), 4);
  assertOriginal(test);

  const bound = run('snapshotArchiveOpen_(ss, false)');
  const last = bound.getLastRow();
  const tail = bound.getRange(last, 1, 1, 6).getValues();
  bound.deleteRow(last);
  assert.throws(() => run('snapshotHistoryRows_(ss)'), /отсутствуют подтверждённые блоки/);
  bound.getRange(last, 1, 1, 6).setValues(tail);
  const rows = bound.getRange(2, 1, 2, 6).getValues();
  bound.getRange(2, 1, 2, 6).setValues(rows.slice().reverse());
  assert.throws(() => run('snapshotHistoryRows_(ss)'), /повреждена строка/);
  bound.getRange(2, 1, 2, 6).setValues(rows);
  bound.getRange(2, 5).setValue('[]');
  assert.throws(() => run('snapshotHistoryRows_(ss)'), /повреждена строка/);
  bound.getRange(2, 1, 2, 6).setValues(rows);
  bound.getRange(1, 2).setValue('source:OTHER');
  assert.throws(() => run('runSnapshotArchive()'), /неверная версия или исходная таблица/);
  bound.getRange(1, 2).setValue('source:' + run('ss.getId()'));

  const id = run('props.getProperty(SNAPSHOT_ARCHIVE.ID_KEY)');
  const savedBook = test.books.get(id);
  test.books.delete(id);
  assert.throws(() => run('snapshotHistoryRows_(ss)'), /archive unavailable/);
  assert.equal(run('snapshotHistoryRows_(ss, { fromMs: cycleStartMs_(current - 1) }).length'), 2);
  test.books.set(id, savedBook);

  const hot = run('hot');
  const getRange = hot.getRange;
  hot.getRange = function (row, col, height, width) {
    if (height === dryRun.hotRows) throw new Error('restore write interrupted');
    return getRange(row, col, height, width);
  };
  assert.throws(() => run('restoreSnapshotArchive()'), /restore write interrupted/);
  assert.equal(run('snapshotArchiveAutoEnabled_()'), false);
  assert.equal(run('snapshotArchiveConfigured_()'), true);
  assertOriginal(test);

  let literalEscaped = false;
  hot.getRange = function (row, col, height, width) {
    const range = getRange(row, col, height, width);
    if (height !== dryRun.hotRows) return range;
    const setValues = range.setValues;
    range.setValues = values => setValues(values.map(cells => cells.map(cell => {
      if (typeof cell === 'string' && cell.startsWith("'=")) {
        literalEscaped = true;
        return cell.slice(1);
      }
      assert.ok(typeof cell !== 'string' || !cell.startsWith('='));
      return cell;
    })));
    return range;
  };
  const restored = data('restoreSnapshotArchive()');
  assert.equal(restored.restoredRows, 6);
  assert.equal(run('snapshotArchiveConfigured_()'), false);
  assert.equal(literalEscaped, true);
  assert.equal(test.books.has(id), true);
  assertOriginal(test);
}

{
  const test = fixture();
  const { project, run, data } = test;
  let flushes = 0;
  project.ctx.SpreadsheetApp.flush = () => {
    if (++flushes === 2) run('snapshotArchiveOpen_(ss, false).getRange(2, 5).setValue("[]")');
  };
  assert.throws(() => run('runSnapshotArchive()'), /записанные блоки не прошли сверку/);
  assert.equal(run('snapshotArchiveAutoEnabled_()'), false);
  assert.deepEqual(data('snapshotArchiveHotRows_(ss).map(snapshotArchiveKey_).sort()'), data('originalKeys'));
}

{
  const test = fixture();
  const { run, data } = test;
  run(`runSnapshotArchive();
    snapshotArchiveRename_(ss, '=legacy', 'Renamed');
    appendSnapshot(snap(current - 16, 7, 'departed'));
    snapshotArchivePurge_(ss, ['departed']);`);
  assert.equal(run('snapshotHistoryRows_(ss, { nick: "=legacy" }).length'), 0);
  assert.equal(run('snapshotHistoryRows_(ss, { nick: "Renamed" }).length'), 4);
  assert.equal(run('snapshotArchiveRows_(ss, { nick: "departed" }).length'), 0);
  assert.equal(run('runSnapshotArchive().removedRows'), 0);
  run(`var rejoined = snap(current - 16, 9, 'departed');
    rejoined[SC.JOIN] = '2026-10-01';
    appendSnapshot(rejoined);
    runSnapshotArchive();`);
  assert.deepEqual(data('snapshotArchiveRows_(ss, { nick: "departed" })'), data('[rejoined]'));
}

{
  const { run, data } = fixture();
  run(`departure('departed');
    departure('rated-departed');
    runSnapshotArchive();
    now += 3 * 86400000;`);
  assert.equal(run('runMaintenanceV5()'), true);
  assert.equal(run('snapshotHistoryRows_(ss, { nick: "departed" }).length'), 0);
  assert.equal(run('snapshotHistoryRows_(ss, { nick: "rated-departed" }).length'), 1);
  assert.equal(run('snapshotArchiveRows_(ss, { nick: "cutoff" }).length'), 1);
  assert.deepEqual(data('alog.getRange(2, AL.NICK + 1, 1, 1).getValues()'), [['rated-departed']]);
  assert.equal(run(`ss.getSheetByName(MAINT.QUARANTINE_SHEET).getDataRange().getValues()
    .some(r => r.some(cell => cell === '=legacy'))`), true);
}

console.log('Архив Snapshots: перенос, контроль целостности, возобновление, purge, карантин и откат — OK');
