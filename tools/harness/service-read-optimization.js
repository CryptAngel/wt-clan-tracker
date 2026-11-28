'use strict';

const assert = require('node:assert/strict');
const crypto = require('node:crypto');
const vm = require('node:vm');
const { load } = require('./harness');

const p = load({ secrets: 'example' });
assert.deepEqual(p.loadErrors, []);
const run = source => vm.runInContext(source, p.ctx);
p.call('setup');

// Кэш конфигурации живёт лишь внутри корневого выполнения; запись ищет
// актуальную строку и видит изменение другого обработчика.
run(`var ss = SpreadsheetApp.getActiveSpreadsheet();
  var cfg = ss.getSheetByName(SHEETS.CONFIG);
  setConfig_(ss, 'goal_target', 1); setConfig_(ss, 'module_discord', false);`);
const cfg = run('cfg');
const originalRange = cfg.getDataRange;
let reads = 0;
cfg.getDataRange = () => { reads++; return originalRange(); };
run(`wtPerfRun_('config', () => {
  if (getConfig_(ss, 'goal_target') !== '1' || getConfig_(ss, 'module_discord') !== 'false') throw Error('values');
  getConfig_(ss, 'goal_target');
});`);
assert.equal(reads, 1, 'одна выборка для нескольких существующих ключей');
run(`wtPerfRun_('config-next', () => getConfig_(ss, 'goal_target'));`);
assert.equal(reads, 2, 'новое выполнение читает заново');
run(`wtPerfRun_('config-write', () => {
  getConfig_(ss, 'goal_target');
  cfg.insertRowBefore(2);
  cfg.getRange(2, 1, 1, 3).setValues([['foreign', 'keep', 'officer']]);
  setConfig_(ss, 'goal_target', 2);
  if (getConfig_(ss, 'goal_target') !== '2' || getConfig_(ss, 'foreign') !== 'keep') throw Error('write/read');
  if (getConfig_(ss, 'sqr_poll_sergeant') !== null) throw Error('missing');
  cfg.appendRow(['sqr_poll_sergeant', true, '']);
  if (getConfig_(ss, 'sqr_poll_sergeant') !== 'true') throw Error('direct append');
});`);
assert.equal(run(`cfg.getRange(2,2).getValue()`), 'keep', 'не затёрта вставленная чужая строка');
run(`cfg.getRange(2,2).setValue('external');`);
assert.equal(p.call('getConfig_', run('ss'), 'foreign'), 'external', 'вне выполнения нет старого кэша');
assert.throws(() => run(`wtPerfRun_('failed', () => { getConfig_(ss,'goal_target'); throw Error('stop'); });`), /stop/);
assert.equal(run('WT_PERF_'), null);

// Штатная схема читается одной строкой; повреждение заголовка чинится и
// при повторной проверке, данные соседних полей не переписываются.
run(`ensureActivityLogRows_(ss, ['A']); migrateActivityLogSchema_(ss);`);
const alog = run('ss.getSheetByName(SHEETS.ACTIVITY_LOG)');
const alRange = alog.getRange;
let headerReads = 0;
alog.getRange = function (...args) {
  const r = alRange(...args), read = r.getValues;
  r.getValues = () => { if (r.getRow() === 1) headerReads++; return read(); };
  return r;
};
p.call('migrateActivityLogSchema_', run('ss'));
assert.equal(headerReads, 1, 'один запрос заголовка вместо поячеечных чтений');
run(`var al = ss.getSheetByName(SHEETS.ACTIVITY_LOG);
  al.getRange(2, AL.ON_VACATION+1).setValue(true);
  al.getRange(1, AL.SPEC+1).setValue('broken');
  migrateActivityLogSchema_(ss);`);
assert.equal(run('al.getRange(1, AL.SPEC+1).getValue()'), 'specialization (~3ц)');
assert.equal(run('al.getRange(2, AL.ON_VACATION+1).getValue()'), true);
run(`al.deleteColumn(AL.ID+1); migrateActivityLogSchema_(ss);`);
assert.equal(run('al.getRange(1, AL.ID+1).getValue()'), 'id', 'старая схема с вставкой id');
assert.equal(run('al.getRange(2, AL.ON_VACATION+1).getValue()'), true, 'после вставки флаг остаётся на своей позиции');

// Полная матрица перечитывается всегда. Отметка позволяет убрать только
// повторные Utilities-вызовы; любой сдвиг/изменение снова проверяет подписи.
let hashes = 0;
p.ctx.Utilities.computeDigest = (_, value) => {
  hashes++;
  return [...crypto.createHash('sha256').update(value).digest()];
};
const cache = new Map();
p.ctx.CacheService = { getScriptCache: () => ({
  get: k => cache.get(k) || null,
  put: (k, v) => cache.set(k, v),
}) };
run(`var cold = ss.insertSheet(SNAPSHOT_ARCHIVE.SHEET);
  cold.getRange(1,1,1,6).setValues([snapshotArchiveHeader_(ss)]);
  var entries = Array.from({length: 836}, (_, i) => ['chunk', 1, JSON.stringify('N'+i), 1,
    JSON.stringify([['2026-06-11T10:00:00.000Z',1,360,'Private','04.06.2026',0]]), '']);
  entries.forEach((e,i) => e[5] = snapshotArchiveDigest_(e,i+2));
  cold.getRange(2,1,entries.length,6).setValues(entries);
  PropertiesService.getScriptProperties().setProperties({
    [SNAPSHOT_ARCHIVE.ID_KEY]: ss.getId(), [SNAPSHOT_ARCHIVE.LAST_ROW_KEY]: '837',
    [SNAPSHOT_ARCHIVE.MAX_TS_KEY]: String(Date.parse('2026-06-11T10:00:00.000Z')),
  });`);
const cold = run('cold');
const coldRange = cold.getRange;
let coldReads = 0;
cold.getRange = function (...args) {
  if (args[0] === 2) coldReads++;
  return coldRange(...args);
};
hashes = 0;
const before = run('JSON.stringify(snapshotArchiveRows_(ss))');
assert.equal(hashes, 837, 'первый запрос: общий отпечаток и все 836 подписей');
hashes = 0;
assert.equal(run('JSON.stringify(snapshotArchiveRows_(ss))'), before);
assert.equal(hashes, 1, 'повтор: одна подпись всей матрицы');
assert.equal(coldReads, 2, 'исходные ячейки прочитаны в каждом запросе');
assert.equal(cache.size, 1);
assert.deepEqual([...cache.values()], ['verified'], 'кэш не содержит снимков/справочника ников');

hashes = 0;
run('snapshotArchiveRead_(cold)');
assert.equal(hashes, 836, 'обслуживание и пишущие пути сохраняют полный валидатор');
run(`cold.getRange(837,5).setValue('[]');`);
assert.throws(() => run(`snapshotArchiveRows_(ss,{nick:'N0'})`), /повреждена строка 837/, 'проверен и чужой блок');
run(`cold.getRange(837,1,1,6).setValues([entries[835]]);
  cold.getRange(2,1,2,6).setValues([entries[1],entries[0]]);`);
assert.throws(() => run('snapshotArchiveRows_(ss)'), /повреждена строка 2/, 'перестановка обнаружена');
run(`cold.getRange(2,1,2,6).setValues(entries.slice(0,2)); cold.deleteRow(837);`);
assert.throws(() => run('snapshotArchiveRows_(ss)'), /подтверждённые блоки/, 'транкация не скрыта кэшем');
run(`cold.getRange(837,1,1,6).setValues([entries[835]]);
  cold.getRange(2,2).setValue(new Date(0));`);
assert.throws(() => run('snapshotArchiveRows_(ss)'), /повреждена строка 2/, 'нештатный тип не получает доверие');
run('cold.getRange(2,1,1,6).setValues([entries[0]])');
run(`snapshotArchiveRename_(ss,'N0','Renamed');`);
assert.equal(run(`snapshotArchiveRows_(ss,{nick:'N0'}).length`), 0);
assert.equal(run(`snapshotArchiveRows_(ss,{nick:'Renamed'}).length`), 1, 'новый rename меняет отпечаток и применяется');
run(`snapshotArchivePurge_(ss,['Renamed'],[]);`);
assert.equal(run(`snapshotArchiveRows_(ss,{nick:'Renamed'}).length`), 0, 'новый purge применяется после тёплого кэша');
run(`cold.deleteRows(838,2);
  PropertiesService.getScriptProperties().setProperty(SNAPSHOT_ARCHIVE.LAST_ROW_KEY,'837');`);
cache.clear();
p.ctx.CacheService.getScriptCache = () => { throw Error('cache unavailable'); };
hashes = 0;
assert.equal(run('JSON.stringify(snapshotArchiveRows_(ss))'), before);
assert.equal(hashes, 837, 'нет CacheService: полноценная проверка работает');
p.ctx.CacheService.getScriptCache = () => ({ get: () => null, put: () => { throw Error('put failed'); } });
assert.equal(run('JSON.stringify(snapshotArchiveRows_(ss))'), before);
const digest = p.ctx.Utilities.computeDigest;
p.ctx.Utilities.computeDigest = (algorithm, text) => {
  if (text.startsWith('[[')) throw Error('large fingerprint unavailable');
  return digest(algorithm,text);
};
assert.equal(run('JSON.stringify(snapshotArchiveRows_(ss))'), before, 'ошибка общего отпечатка не блокирует полный валидатор');

// Один массив горячих снимков обслуживает все последствия обычной записи.
// Переименование сбрасывает его до потребителей изменённой истории.
run(`var hot = ss.getSheetByName(SHEETS.SNAPSHOTS);
  hot.getRange(2,1,3,SC_COLS).setValues([
    ['2026-11-26T10:00:00Z',57,'A',100,'Private','04.06.2026',0],
    ['2026-11-26T10:00:00Z',57,'B',100,'Private','05.06.2026',0],
    ['2026-11-26T11:00:00Z',57,'A',120,'Private','04.06.2026',0]
  ]);
  var mergedRead = snapshotHistoryRows_, seenRead = updateLastSeenFromTotal_, received = [];
  var lock = LockService.getScriptLock();
  if (!lock.tryLock(1)) throw Error('test lock');
  snapshotHistoryRows_ = (book,opts,rows,owner) => {
    if (owner !== lock) throw Error('lock was not passed');
    received.push(rows);
    return rows;
  };
  updateLastSeenFromTotal_ = (book,members,now,rows) => received.push(rows);
  snapshotRosterEffects_(ss,[{nick:'A',totalActivity:120}],new Date('2026-11-26T11:00:00Z'),lock);`);
assert.equal(run('received.length'),2);
assert.equal(run('received[0] === received[1] && received[0].length === 3'),true);
run(`var originalRename = applyInClanRenames_;
  applyInClanRenames_ = () => [{oldNick:'A',newNick:'NewA'}];
  received=[];
  snapshotRosterEffects_(ss,[{nick:'A',totalActivity:120}],new Date('2026-11-26T11:00:00Z'),lock);
  lock.releaseLock();`);
assert.equal(run('received[0]'),undefined,'после rename передан запрос на свежие строки');
run(`snapshotHistoryRows_=mergedRead; updateLastSeenFromTotal_=seenRead; applyInClanRenames_=originalRename;`);

console.log('Config, схема Activity Log, проверка архива: сохранность, свежесть и сокращение RPC — OK');
