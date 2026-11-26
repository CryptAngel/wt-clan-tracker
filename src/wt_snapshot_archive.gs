// Холодный архив Snapshots: копирование с проверкой и чтение общей истории.
// Старые строки уходят в отдельную таблицу без повторного сжатия.

const SNAPSHOT_ARCHIVE = {
  ID_KEY: 'WT_SNAPSHOT_ARCHIVE_ID_V1',
  LAST_ROW_KEY: 'WT_SNAPSHOT_ARCHIVE_LAST_ROW_V1',
  MAX_TS_KEY: 'WT_SNAPSHOT_ARCHIVE_MAX_TS_V1',
  AUTO_KEY: 'WT_SNAPSHOT_ARCHIVE_AUTO_V1',
  SHEET: 'Snapshot chunks',
  VERSION: 'WT Snapshot Archive v1',
  COLS: 6,
  MAX_PAYLOAD: 40000,
  BATCH_CHARS: 1000000,
  BATCH_CHUNKS: 250,
};

function snapshotArchiveConfigured_() {
  return !!PropertiesService.getScriptProperties().getProperty(SNAPSHOT_ARCHIVE.ID_KEY);
}

function snapshotArchiveAutoEnabled_() {
  return snapshotArchiveConfigured_() &&
    PropertiesService.getScriptProperties().getProperty(SNAPSHOT_ARCHIVE.AUTO_KEY) === '1';
}

function snapshotArchiveMayContain_(fromMs) {
  const props = PropertiesService.getScriptProperties();
  if (!props.getProperty(SNAPSHOT_ARCHIVE.ID_KEY)) return false;
  const limit = props.getProperty(SNAPSHOT_ARCHIVE.MAX_TS_KEY);
  return !Number.isFinite(fromMs) || !limit || !Number.isFinite(Number(limit)) || fromMs <= Number(limit);
}

function snapshotArchiveOpen_(ss, create) {
  const props = PropertiesService.getScriptProperties();
  const id = props.getProperty(SNAPSHOT_ARCHIVE.ID_KEY);
  const header = [SNAPSHOT_ARCHIVE.VERSION, 'source:' + ss.getId(), 'subject', 'count', 'payload', 'sha256'];
  let archive;
  if (id) {
    archive = SpreadsheetApp.openById(id);
  } else {
    if (!create) return null;
    archive = SpreadsheetApp.create(ss.getName() + ' — Snapshot Archive', 1000, SNAPSHOT_ARCHIVE.COLS);
    archive.getSheets()[0].setName(SNAPSHOT_ARCHIVE.SHEET)
      .getRange(1, 1, 1, SNAPSHOT_ARCHIVE.COLS).setValues([header]);
    SpreadsheetApp.flush();
  }
  const sheet = archive.getSheetByName(SNAPSHOT_ARCHIVE.SHEET);
  const actual = sheet && sheet.getRange(1, 1, 1, SNAPSHOT_ARCHIVE.COLS).getValues()[0];
  if (!actual || header.some(function (v, i) { return v !== actual[i]; })) {
    throw new Error('Snapshot Archive: неверная версия или исходная таблица');
  }
  if (!id) {
    props.setProperty(SNAPSHOT_ARCHIVE.MAX_TS_KEY, '-8640000000000000');
    props.setProperty(SNAPSHOT_ARCHIVE.LAST_ROW_KEY, '1');
    props.setProperty(SNAPSHOT_ARCHIVE.ID_KEY, archive.getId());
  }
  return sheet;
}

function snapshotArchiveTsMs_(value) {
  if (value instanceof Date) return value.getTime();
  // parseSnapTs_ отбрасывает миллисекунды. Они отличают отдельные запуски.
  const iso = typeof value === 'string' && value.trim().replace(' ', 'T');
  if (iso) {
    const utc = /^\d{4}-\d\d-\d\dT\d\d:\d\d(?::\d\d(?:\.\d+)?)?$/.test(iso) ? iso + 'Z' : iso;
    const ms = Date.parse(utc);
    if (Number.isFinite(ms)) return ms;
  }
  const date = parseSnapTs_(value);
  return date ? date.getTime() : NaN;
}

function snapshotArchiveCell_(cell) {
  return cell instanceof Date ? [cell.toISOString()] : cell;
}

function snapshotArchiveKey_(row) {
  return JSON.stringify(row.map(snapshotArchiveCell_));
}

function snapshotArchiveDigest_(entry, rowNumber) {
  const serialized = JSON.stringify([rowNumber, ...entry.slice(0, -1)]);
  return 'sha256:' + Utilities.base64Encode(Utilities.computeDigest(
    Utilities.DigestAlgorithm.SHA_256, serialized, Utilities.Charset.UTF_8));
}

function snapshotArchiveRead_(sheet) {
  const byNick = new Map();
  const purgedThrough = new Map();
  if (!sheet) return { byNick, purgedThrough, lastRow: 0 };
  const committed = Number(PropertiesService.getScriptProperties().getProperty(SNAPSHOT_ARCHIVE.LAST_ROW_KEY));
  const lastRow = sheet.getLastRow();
  if (!Number.isInteger(committed) || committed < 1 || lastRow < committed) {
    throw new Error('Snapshot Archive: отсутствуют подтверждённые блоки');
  }
  if (lastRow === 1) return { byNick, purgedThrough, lastRow };
  const cells = sheet.getRange(2, 1, lastRow - 1, SNAPSHOT_ARCHIVE.COLS).getValues();
  wtPerfCount_('snapshotArchiveColdRows', cells.length);
  wtPerfCount_('snapshotArchiveColdCells', cells.length * SNAPSHOT_ARCHIVE.COLS);
  cells.forEach(function (entry, i) {
    const [kind, cycle, subject, count, payload, hash] = entry;
    const invalid = 'Snapshot Archive: повреждена строка ' + (i + 2);
    if (typeof payload !== 'string' || snapshotArchiveDigest_(entry, i + 2) !== hash) throw new Error(invalid);
    const name = JSON.parse(subject);
    if (kind === 'chunk' && typeof name === 'string' && name && Number.isInteger(cycle) && cycle > 0 &&
        Number.isInteger(count) && count > 0) {
      const chunks = byNick.get(name) || [];
      chunks.push({ cycle, count, payload });
      byNick.set(name, chunks);
    } else if (kind === 'rename' && typeof name === 'string' && name && cycle === '' && count === '') {
      const newNick = JSON.parse(payload);
      if (typeof newNick !== 'string' || !newNick || newNick === name) throw new Error(invalid);
      const moved = byNick.get(name);
      if (moved) {
        byNick.set(newNick, (byNick.get(newNick) || []).concat(moved));
        byNick.delete(name);
      }
    } else if (kind === 'purge' && name === null && cycle === '' && count === '') {
      const targets = JSON.parse(payload);
      if (!Array.isArray(targets)) throw new Error(invalid);
      targets.forEach(function (target) {
        if (!Array.isArray(target) || typeof target[0] !== 'string' || !target[0] || !Number.isFinite(target[1])) {
          throw new Error(invalid);
        }
        const [nick, through] = target;
        byNick.delete(nick);
        purgedThrough.set(nick, Math.max(purgedThrough.get(nick) ?? -Infinity, through));
      });
    } else {
      throw new Error(invalid);
    }
  });
  return { byNick, purgedThrough, lastRow };
}

function snapshotArchiveDecode_(chunk, nick) {
  const packed = JSON.parse(chunk.payload);
  if (!Array.isArray(packed) || packed.length !== chunk.count) {
    throw new Error('Snapshot Archive: число строк в блоке не совпадает');
  }
  return packed.map(function (cells) {
    if (!Array.isArray(cells) || cells.length !== SC_COLS - 1) throw new Error('Snapshot Archive: неверная ширина строки');
    const row = cells.map(function (cell) {
      if (Array.isArray(cell) && cell.length === 1 && typeof cell[0] === 'string') {
        const d = new Date(cell[0]);
        if (!isNaN(d.getTime())) return d;
      }
      if (typeof cell === 'string' || typeof cell === 'number' || typeof cell === 'boolean') return cell;
      throw new Error('Snapshot Archive: неверное значение ячейки');
    });
    row.splice(SC.NICK, 0, nick);
    if (Number(row[SC.CYCLE]) !== chunk.cycle || !Number.isFinite(snapshotArchiveTsMs_(row[SC.TS]))) {
      throw new Error('Snapshot Archive: неверные цикл или время снимка');
    }
    return row;
  });
}

function snapshotArchiveHotRows_(ss) {
  const sheet = ss.getSheetByName(SHEETS.SNAPSHOTS);
  if (!sheet) throw new Error('Snapshots: лист отсутствует');
  const last = sheet.getLastRow();
  const rows = last > 1 ? sheet.getRange(2, 1, last - 1, SC_COLS).getValues() : [];
  wtPerfCount_('snapshotArchiveHotRows', rows.length);
  wtPerfCount_('snapshotArchiveHotCells', rows.length * SC_COLS);
  return rows;
}

function snapshotArchivePreflight_(ss) {
  const sheet = ss.getSheetByName(SHEETS.SNAPSHOTS);
  const expected = ['timestamp_utc', 'cycle_number', 'nick', 'total_activity', 'role', 'join_date', 'clan_rating'];
  const header = sheet && sheet.getRange(1, 1, 1, SC_COLS).getValues()[0];
  if (!header || sheet.getLastColumn() !== SC_COLS || expected.some(function (value, i) { return value !== header[i]; })) {
    throw new Error('Snapshot Archive: неверная схема Snapshots');
  }
  return sheet;
}

function snapshotArchiveMerge_(hot, state, options) {
  const nicks = options.nick !== undefined ? new Set([options.nick]) : (options.nicks ? new Set(options.nicks) : null);
  const rows = [];
  const hotCounts = new Map();
  function add(row, isHot) {
    if (nicks && !nicks.has(row[SC.NICK])) return;
    const ms = snapshotArchiveTsMs_(row[SC.TS]);
    if ((options.fromMs !== undefined && !(ms >= options.fromMs)) ||
        (options.toMs !== undefined && !(ms <= options.toMs))) return;
    if (state) {
      const key = snapshotArchiveKey_(row);
      const count = hotCounts.get(key) || 0;
      if (isHot) hotCounts.set(key, count + 1);
      else if (count > 0) {
        hotCounts.set(key, count - 1);
        return;
      }
    }
    rows.push({ row, ms });
  }
  hot.forEach(function (row) { add(row, true); });
  if (state) {
    state.byNick.forEach(function (chunks, nick) {
      if (!nicks || nicks.has(nick)) chunks.forEach(function (chunk) {
        snapshotArchiveDecode_(chunk, nick).forEach(function (row) { add(row, false); });
      });
    });
  }
  return rows.sort(function (a, b) { return a.ms - b.ms; }).map(function (entry) { return entry.row; });
}

function snapshotHistoryRows_(ss, options) {
  options = options || {};
  const hadArchive = snapshotArchiveConfigured_();
  // Читаем горячий лист первым: прерванный перенос может дать дубль,
  // а при обратном порядке копия может ещё не попасть ни в одно чтение.
  const readHot = function () {
    return wtPerfSpan_('snapshotArchiveHotRead', function () { return snapshotArchiveHotRows_(ss); });
  };
  let hot = readHot();
  const state = snapshotArchiveState_(ss, options);
  // Восстановление отвязывает архив только после проверки горячей копии.
  if (!state && hadArchive && !snapshotArchiveConfigured_()) hot = readHot();
  return snapshotArchiveMerge_(hot, state, options);
}

function snapshotArchiveState_(ss, options) {
  if (!snapshotArchiveMayContain_(options.fromMs)) return null;
  return wtPerfSpan_('snapshotArchiveColdRead', function () {
    const sheet = snapshotArchiveOpen_(ss, false);
    return sheet ? snapshotArchiveRead_(sheet) : null;
  });
}

function snapshotArchiveRows_(ss, options) {
  options = options || {};
  return snapshotArchiveMerge_([], snapshotArchiveState_(ss, options), options);
}

function snapshotArchiveAppend_(sheet, entries) {
  if (!entries.length) return;
  const first = sheet.getLastRow() + 1;
  entries.forEach(function (entry, i) { entry[entry.length - 1] = snapshotArchiveDigest_(entry, first + i); });
  const extra = first + entries.length - 1 - sheet.getMaxRows();
  if (extra > 0) sheet.insertRowsAfter(sheet.getMaxRows(), Math.max(extra, 250));
  const range = sheet.getRange(first, 1, entries.length, SNAPSHOT_ARCHIVE.COLS);
  range.setValues(entries);
  SpreadsheetApp.flush();
  const copied = range.getValues();
  if (copied.length !== entries.length || copied.some(function (entry, i) {
    return entry.some(function (value, j) { return value !== entries[i][j]; }) ||
      snapshotArchiveDigest_(entry, first + i) !== entries[i][entries[i].length - 1];
  })) throw new Error('Snapshot Archive: записанные блоки не прошли сверку');
  PropertiesService.getScriptProperties().setProperty(SNAPSHOT_ARCHIVE.LAST_ROW_KEY, String(first + entries.length - 1));
}

function snapshotArchiveRename_(ss, oldNick, newNick) {
  if (oldNick === newNick) return;
  const sheet = snapshotArchiveOpen_(ss, false);
  if (!sheet) return;
  const state = snapshotArchiveRead_(sheet);
  if (state.byNick.has(oldNick)) {
    snapshotArchiveAppend_(sheet, [['rename', '', JSON.stringify(oldNick), '', JSON.stringify(newNick), '']]);
  }
}

function snapshotArchivePurge_(ss, nicks, hotRows) {
  if (!nicks.length) return;
  const sheet = snapshotArchiveOpen_(ss, false);
  if (!sheet) return;
  const state = snapshotArchiveRead_(sheet);
  const through = new Map(nicks.map(function (nick) { return [nick, -Infinity]; }));
  (hotRows || snapshotArchiveHotRows_(ss)).forEach(function (row) {
    const nick = row[SC.NICK];
    if (through.has(nick)) {
      const ms = snapshotArchiveTsMs_(row[SC.TS]);
      if (!Number.isFinite(ms)) throw new Error('Snapshot Archive: неверное время снимка при purge');
      through.set(nick, Math.max(through.get(nick), ms));
    }
  });
  const targets = [];
  through.forEach(function (ms, nick) {
    const chunks = state.byNick.get(nick) || [];
    chunks.forEach(function (chunk) {
      snapshotArchiveDecode_(chunk, nick).forEach(function (row) {
        ms = Math.max(ms, snapshotArchiveTsMs_(row[SC.TS]));
      });
    });
    if (chunks.length || ms > (state.purgedThrough.get(nick) ?? -Infinity)) targets.push(JSON.stringify([nick, ms]));
  });
  // Порог блокирует повторное копирование горячего хвоста, если чистка
  // оборвалась после отметки об удалении; новый снимок того же ника допустим.
  const entries = [];
  let batch = [];
  let size = 2;
  targets.forEach(function (target) {
    if (target.length + 2 > SNAPSHOT_ARCHIVE.MAX_PAYLOAD) throw new Error('Snapshot Archive: слишком длинная отметка purge');
    if (size + target.length + 1 > SNAPSHOT_ARCHIVE.MAX_PAYLOAD) {
      entries.push(['purge', '', 'null', '', '[' + batch.join(',') + ']', '']);
      batch = [];
      size = 2;
    }
    batch.push(target);
    size += target.length + 1;
  });
  if (batch.length) entries.push(['purge', '', 'null', '', '[' + batch.join(',') + ']', '']);
  snapshotArchiveAppend_(sheet, entries);
}

function snapshotArchivePlan_(hot, state, currentCycle) {
  const sizes = new Map();
  const data = hot.map(function (row, i) {
    const ms = snapshotArchiveTsMs_(row[SC.TS]);
    const cycle = Number(row[SC.CYCLE]);
    const nick = row[SC.NICK];
    if (!Number.isFinite(ms) || row[SC.CYCLE] === '' || !Number.isInteger(cycle) || cycle < 0 ||
        typeof nick !== 'string' || !nick || row[SC.TOTAL] === '' || !Number.isFinite(Number(row[SC.TOTAL]))) {
      throw new Error('Snapshot Archive: неверные данные Snapshots в строке ' + (i + 2));
    }
    const roster = sizes.get(ms) || new Set();
    roster.add(nick);
    sizes.set(ms, roster);
    return { row, number: i + 2, ms, cycle, nick, key: snapshotArchiveKey_(row) };
  });
  const times = Array.from(sizes.keys()).sort(function (a, b) { return b - a; });
  const maxSize = Array.from(sizes.values()).reduce(function (max, roster) { return Math.max(max, roster.size); }, 0);
  const full = times.filter(function (ms) { return sizes.get(ms).size >= maxSize * MAINT_SLICE_FULL_SHARE; });
  const recent = new Set(times.slice(0, 2).concat(full.slice(0, 2)));
  const candidates = data.filter(function (entry) {
    return entry.cycle > 0 && currentCycle - entry.cycle > CONFIG.SNAPSHOT_ARCHIVE_HOT_AGE &&
      !recent.has(entry.ms) && entry.ms > (state.purgedThrough.get(entry.nick) ?? -Infinity);
  });
  const coldCounts = new Map();
  const nicks = new Set(candidates.map(function (entry) { return entry.nick; }));
  state.byNick.forEach(function (chunks, nick) {
    if (!nicks.has(nick)) return;
    chunks.forEach(function (chunk) {
      snapshotArchiveDecode_(chunk, nick).forEach(function (row) {
        const key = snapshotArchiveKey_(row);
        coldCounts.set(key, (coldCounts.get(key) || 0) + 1);
      });
    });
  });
  return { data, candidates, coldCounts };
}

function snapshotArchiveTakeCopy_(counts, key) {
  const count = counts.get(key) || 0;
  if (!count) return false;
  counts.set(key, count - 1);
  return true;
}

function snapshotArchiveChunks_(plan) {
  const groups = new Map();
  const available = new Map(plan.coldCounts);
  plan.candidates.forEach(function (entry) {
    if (snapshotArchiveTakeCopy_(available, entry.key)) return;
    const groupKey = JSON.stringify([entry.nick, entry.cycle]);
    const group = groups.get(groupKey) || [];
    group.push(entry);
    groups.set(groupKey, group);
  });
  const chunks = [];
  groups.forEach(function (group) {
    let cells = [];
    let keys = [];
    let length = 2;
    const { nick, cycle } = group[0];
    function pack() {
      if (cells.length) chunks.push({
        values: ['chunk', cycle, JSON.stringify(nick), cells.length, '[' + cells.join(',') + ']', ''],
        keys,
      });
      cells = [];
      keys = [];
      length = 2;
    }
    group.forEach(function (entry) {
      const row = entry.row.map(snapshotArchiveCell_);
      row.splice(SC.NICK, 1);
      const serialized = JSON.stringify(row);
      if (serialized.length + 2 > SNAPSHOT_ARCHIVE.MAX_PAYLOAD) {
        throw new Error('Snapshot Archive: строка ' + entry.number + ' не помещается в блок');
      }
      if (length + serialized.length + 1 > SNAPSHOT_ARCHIVE.MAX_PAYLOAD) pack();
      cells.push(serialized);
      keys.push(entry.key);
      length += serialized.length + 1;
    });
    pack();
  });
  return chunks;
}

function snapshotArchiveVerifyPlan_(plan, chunks) {
  const verified = new Map(plan.coldCounts);
  chunks.forEach(function (chunk) {
    const [, cycle, subject, count, payload] = chunk.values;
    snapshotArchiveDecode_({ cycle, count, payload }, JSON.parse(subject)).forEach(function (row, i) {
      const key = snapshotArchiveKey_(row);
      if (key !== chunk.keys[i]) throw new Error('Snapshot Archive: содержимое блока отличается от исходных строк');
      verified.set(key, (verified.get(key) || 0) + 1);
    });
  });
  if (plan.candidates.some(function (entry) { return !snapshotArchiveTakeCopy_(verified, entry.key); })) {
    throw new Error('Snapshot Archive: исходная и объединённая истории различаются');
  }
}

function snapshotArchivePrune_(ss, plan, deadline) {
  const available = new Map(plan.coldCounts);
  const removable = plan.candidates.filter(function (entry) { return snapshotArchiveTakeCopy_(available, entry.key); });
  if (!removable.length || Date.now() >= deadline) return 0;
  const current = snapshotArchiveHotRows_(ss);
  if (current.length !== plan.data.length || current.some(function (row, i) {
    return snapshotArchiveKey_(row) !== plan.data[i].key;
  })) throw new Error('Snapshot Archive: Snapshots изменился во время переноса');
  const sheet = ss.getSheetByName(SHEETS.SNAPSHOTS);
  let removed = 0;
  for (let i = removable.length - 1; i >= 0 && Date.now() < deadline;) {
    const end = removable[i].number;
    let start = end;
    while (--i >= 0 && removable[i].number === start - 1) start--;
    // Снизу вверх: номера ещё не обработанных строк не меняются.
    sheet.deleteRows(start, end - start + 1);
    removed += end - start + 1;
  }
  SpreadsheetApp.flush();
  return removed;
}

function snapshotArchiveProcess_(ss, t0, dryRun, create) {
  const deadline = t0 + MAINT.TIME_BUDGET_MS;
  snapshotArchivePreflight_(ss);
  const hot = snapshotArchiveHotRows_(ss);
  let archive = snapshotArchiveOpen_(ss, false);
  const state = snapshotArchiveRead_(archive);
  const plan = snapshotArchivePlan_(hot, state, getCycleNumber(new Date(t0)));
  const chunks = snapshotArchiveChunks_(plan);
  snapshotArchiveVerifyPlan_(plan, chunks);
  let removed = 0;
  if (!dryRun && Date.now() < deadline && (archive || create)) {
    archive = archive || snapshotArchiveOpen_(ss, true);
    const props = PropertiesService.getScriptProperties();
    if (state.lastRow > Number(props.getProperty(SNAPSHOT_ARCHIVE.LAST_ROW_KEY))) {
      // После обрыва между записью и отметкой блоки можно переиспользовать,
      // но перед удалением горячих копий отмечаем проверенный хвост.
      props.setProperty(SNAPSHOT_ARCHIVE.LAST_ROW_KEY, String(state.lastRow));
    }
    if (chunks.length) {
      const previous = props.getProperty(SNAPSHOT_ARCHIVE.MAX_TS_KEY);
      if (previous && Number.isFinite(Number(previous))) {
        const max = plan.candidates.reduce(function (ms, entry) { return Math.max(ms, entry.ms); }, Number(previous));
        // Завышенная граница после обрыва лишь вызывает лишнее чтение архива.
        props.setProperty(SNAPSHOT_ARCHIVE.MAX_TS_KEY, String(max));
      }
    }
    for (let i = 0; i < chunks.length && Date.now() < deadline;) {
      const batch = [];
      let chars = 0;
      while (i < chunks.length && batch.length < SNAPSHOT_ARCHIVE.BATCH_CHUNKS && chars < SNAPSHOT_ARCHIVE.BATCH_CHARS) {
        batch.push(chunks[i]);
        chars += chunks[i++].values[4].length;
      }
      snapshotArchiveAppend_(archive, batch.map(function (chunk) { return chunk.values; }));
      batch.forEach(function (chunk) {
        chunk.keys.forEach(function (key) { plan.coldCounts.set(key, (plan.coldCounts.get(key) || 0) + 1); });
      });
    }
    removed = snapshotArchivePrune_(ss, plan, deadline);
    if (create) props.setProperty(SNAPSHOT_ARCHIVE.AUTO_KEY, '1');
  }
  const result = {
    dryRun,
    hotRows: hot.length,
    candidateRows: plan.candidates.length,
    newChunks: chunks.length,
    removedRows: removed,
    remainingRows: plan.candidates.length - removed,
    historyVerified: true,
    archiveUrl: archive ? archive.getParent().getUrl() : null,
  };
  Logger.log('Snapshot Archive ' + JSON.stringify(result));
  return result;
}

function snapshotArchiveWithLock_(dryRun) {
  const lock = LockService.getScriptLock();
  if (!lock.tryLock(5000)) throw new Error('Snapshot Archive: занято другим процессом');
  try {
    return snapshotArchiveProcess_(SpreadsheetApp.getActiveSpreadsheet(), Date.now(), dryRun, !dryRun);
  } finally {
    lock.releaseLock();
  }
}

/** Проверяет разбиение и совпадение истории перед переносом. */
function dryRunSnapshotArchive() {
  return snapshotArchiveWithLock_(true);
}

/** Создаёт холодный архив при первом запуске и переносит проверенные строки. */
function runSnapshotArchive() {
  return snapshotArchiveWithLock_(false);
}

/** Возвращает архивные снимки в основной лист и выключает перенос. */
function restoreSnapshotArchive() {
  const lock = LockService.getScriptLock();
  if (!lock.tryLock(5000)) throw new Error('Snapshot Archive: занято другим процессом');
  try {
    const props = PropertiesService.getScriptProperties();
    props.deleteProperty(SNAPSHOT_ARCHIVE.AUTO_KEY);
    if (!snapshotArchiveConfigured_()) return { restoredRows: 0, archiveUrl: null };

    const ss = SpreadsheetApp.getActiveSpreadsheet();
    const sheet = snapshotArchivePreflight_(ss);
    const archive = snapshotArchiveOpen_(ss, false);
    const state = snapshotArchiveRead_(archive);
    const hot = snapshotArchiveHotRows_(ss);
    const rows = snapshotArchiveMerge_(hot, state, {});
    if (rows.length) {
      ensureSnapshotRows_(sheet, rows.length + 1);
      // setValues распознаёт начальный '=' как формулу даже в текстовой колонке.
      const values = rows.map(function (row) {
        return row.map(function (cell) { return typeof cell === 'string' && cell.startsWith('=') ? "'" + cell : cell; });
      });
      sheet.getRange(2, 1, rows.length, SC_COLS).setValues(values);
      SpreadsheetApp.flush();
    }
    const written = snapshotArchiveHotRows_(ss);
    if (written.length !== rows.length || written.some(function (row, i) {
      return snapshotArchiveKey_(row) !== snapshotArchiveKey_(rows[i]);
    })) throw new Error('Snapshot Archive: восстановленный лист не прошёл сверку');

    // Пока ID задан, полная история доступна из объединения обеих таблиц.
    props.deleteProperty(SNAPSHOT_ARCHIVE.ID_KEY);
    props.deleteProperty(SNAPSHOT_ARCHIVE.MAX_TS_KEY);
    props.deleteProperty(SNAPSHOT_ARCHIVE.LAST_ROW_KEY);
    const result = { restoredRows: rows.length - hot.length, hotRows: rows.length, archiveUrl: archive.getParent().getUrl() };
    Logger.log('Snapshot Archive restore ' + JSON.stringify(result));
    return result;
  } finally {
    lock.releaseLock();
  }
}
