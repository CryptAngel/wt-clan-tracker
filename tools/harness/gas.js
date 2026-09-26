// Моки Google Apps Script для прогона src/*.gs в Node.
// Таблица — в памяти, с настоящими значениями ячеек; всё оформление
// (цвета, шрифты, форматы) — заглушки через Proxy, которые возвращают
// сам объект и тем позволяют цепочки вызовов. Неизвестные методы
// собираются в `unknown`, чтобы было видно, чего мокам не хватает.
'use strict';

function makeGas(opts) {
  opts = opts || {};
  const logs = [];
  const unknown = new Set();
  const fetches = [];
  const props = new Map(Object.entries(opts.props || {}));
  const triggers = [];
  const uiCalls = [];

  function stub(name, target) {
    return new Proxy(target, {
      get(t, k) {
        if (k in t) return t[k];
        if (typeof k === 'symbol') return undefined;
        unknown.add(name + '.' + k);
        return function () { return this === undefined ? t : this; };
      },
    });
  }

  // ── Таблица ──────────────────────────────────────────────────
  function colToNum(s) { let n = 0; for (const ch of s) n = n * 26 + ch.charCodeAt(0) - 64; return n; }
  function numToCol(n) { let s = ''; while (n > 0) { const m = (n - 1) % 26; s = String.fromCharCode(65 + m) + s; n = Math.floor((n - 1) / 26); } return s; }

  let sheetSeq = 0;
  function makeSheet(ss, name) {
    const s = { name, data: [], hidden: false, hiddenCols: new Set(), frozenRows: 0, frozenCols: 0,
                maxRows: 1000, maxCols: 26, id: ++sheetSeq, notes: {} };
    function ensure(r, c) {
      while (s.data.length < r) s.data.push([]);
      for (let i = 0; i < s.data.length; i++) while (s.data[i].length < c) s.data[i].push('');
      s.maxRows = Math.max(s.maxRows, r); s.maxCols = Math.max(s.maxCols, c);
    }
    function lastRow() { for (let i = s.data.length - 1; i >= 0; i--) if (s.data[i].some(v => v !== '' && v !== null)) return i + 1; return 0; }
    function lastCol() { let m = 0; for (const row of s.data) for (let j = row.length - 1; j >= m; j--) if (row[j] !== '' && row[j] !== null) { m = j + 1; break; } return m; }

    function range(r, c, nr, nc) {
      nr = nr || 1; nc = nc || 1;
      const R = {
        getRow: () => r, getColumn: () => c, getNumRows: () => nr, getNumColumns: () => nc,
        getLastRow: () => r + nr - 1, getLastColumn: () => c + nc - 1,
        getSheet: () => sheet,
        getA1Notation: () => numToCol(c) + r + (nr > 1 || nc > 1 ? ':' + numToCol(c + nc - 1) + (r + nr - 1) : ''),
        getValues() { const out = []; for (let i = 0; i < nr; i++) { const row = []; for (let j = 0; j < nc; j++) { const v = (s.data[r - 1 + i] || [])[c - 1 + j]; row.push(v === undefined || v === null ? '' : v); } out.push(row); } return out; },
        getDisplayValues() { return R.getValues().map(row => row.map(v => v instanceof Date ? v.toISOString() : String(v))); },
        getValue() { return R.getValues()[0][0]; },
        getDisplayValue() { return R.getDisplayValues()[0][0]; },
        setValues(v) {
          if (v.length !== nr || v.some(row => row.length !== nc)) throw new Error(`setValues: размер ${v.length}x${v[0] && v[0].length} не равен ${nr}x${nc} (${sheet.getName()}!${R.getA1Notation()})`);
          ensure(r + nr - 1, c + nc - 1);
          for (let i = 0; i < nr; i++) for (let j = 0; j < nc; j++) s.data[r - 1 + i][c - 1 + j] = v[i][j];
          return self;
        },
        setValue(v) { ensure(r + nr - 1, c + nc - 1); for (let i = 0; i < nr; i++) for (let j = 0; j < nc; j++) s.data[r - 1 + i][c - 1 + j] = v; return self; },
        setFormula(f) { return R.setValue(f); },
        clearContent() { for (let i = 0; i < nr; i++) for (let j = 0; j < nc; j++) if (s.data[r - 1 + i]) s.data[r - 1 + i][c - 1 + j] = ''; return self; },
        clear() { return R.clearContent(); },
        offset(dr, dc, nr2, nc2) { return range(r + dr, c + dc, nr2 || nr, nc2 || nc); },
        getNote: () => s.notes[r + ':' + c] || '',
        setNote(n) { s.notes[r + ':' + c] = n; return self; },
        getNotes() { const o = []; for (let i = 0; i < nr; i++) { const row = []; for (let j = 0; j < nc; j++) row.push(s.notes[(r + i) + ':' + (c + j)] || ''); o.push(row); } return o; },
        isChecked() { return R.getValue() === true; },
        getFormulas() { return R.getValues().map(row => row.map(v => (typeof v === 'string' && v[0] === '=') ? v : '')); },
        getFormula() { return R.getFormulas()[0][0]; },
        getMergedRanges: () => [],
        getBackgrounds() { return R.getValues().map(row => row.map(() => '#ffffff')); },
        getBackground: () => '#ffffff',
        getFontColors() { return R.getValues().map(row => row.map(() => '#000000')); },
        getRichTextValues() { return R.getValues().map(row => row.map(v => ({ getText: () => String(v), getLinkUrl: () => null, getRuns: () => [] }))); },
        getRichTextValue() { return R.getRichTextValues()[0][0]; },
        getDataValidation: () => null,
        getDataValidations() { return R.getValues().map(row => row.map(() => null)); },
        getNumberFormat: () => '',
        getHorizontalAlignment: () => 'left',
      };
      const self = stub('Range', R);
      return self;
    }

    const sheet = stub('Sheet', {
      getName: () => s.name,
      setName(n) { delete ss._sheets[s.name]; s.name = n; ss._sheets[n] = sheet; return sheet; },
      getSheetId: () => s.id,
      getParent: () => ss.api,
      getIndex: () => ss._order.indexOf(sheet) + 1,
      getRange(a, b, c2, d) {
        if (typeof a === 'string') {
          const m = a.replace(/^.*!/, '').match(/^([A-Z]+)?(\d+)?(?::([A-Z]+)?(\d+)?)?$/);
          if (!m) throw new Error('getRange: ' + a);
          const c1 = m[1] ? colToNum(m[1]) : 1, r1 = m[2] ? +m[2] : 1;
          const cEnd = m[3] ? colToNum(m[3]) : (m[1] && !m[2] && !m[4] ? c1 : (m[3] === undefined && m[4] === undefined ? c1 : s.maxCols));
          const rEnd = m[4] ? +m[4] : (m[2] && m[3] === undefined ? r1 : Math.max(s.maxRows, lastRow()));
          return range(r1, c1, rEnd - r1 + 1, cEnd - c1 + 1);
        }
        if (!(a >= 1) || !(b >= 1)) throw new Error(`getRange: координаты вне листа (${s.name}: ${a},${b},${c2},${d})`);
        if (c2 !== undefined && !(c2 >= 1)) throw new Error(`getRange: число строк ${c2} (${s.name})`);
        if (d !== undefined && !(d >= 1)) throw new Error(`getRange: число столбцов ${d} (${s.name})`);
        return range(a, b, c2, d);
      },
      getRangeList: (list) => stub('RangeList', { getRanges: () => list.map(x => sheet.getRange(x)) }),
      getDataRange: () => range(1, 1, Math.max(1, lastRow()), Math.max(1, lastCol())),
      getLastRow: lastRow, getLastColumn: lastCol,
      getMaxRows: () => Math.max(s.maxRows, s.data.length), getMaxColumns: () => s.maxCols,
      appendRow(row) { const r = lastRow() + 1; ensure(r, row.length); row.forEach((v, j) => { s.data[r - 1][j] = v; }); return sheet; },
      insertRowsAfter(after, n) { s.data.splice(after, 0, ...Array.from({ length: n }, () => [])); s.maxRows += n; return sheet; },
      insertRowsBefore(before, n) { s.data.splice(before - 1, 0, ...Array.from({ length: n }, () => [])); s.maxRows += n; return sheet; },
      insertRowBefore(b) { return sheet.insertRowsBefore(b, 1); },
      insertRowAfter(a) { return sheet.insertRowsAfter(a, 1); },
      insertRows(b, n) { return sheet.insertRowsBefore(b, n || 1); },
      deleteRows(r, n) { s.data.splice(r - 1, n); s.maxRows = Math.max(1, s.maxRows - n); return sheet; },
      deleteRow(r) { return sheet.deleteRows(r, 1); },
      insertColumnsAfter(after, n) { s.data.forEach(row => row.splice(after, 0, ...Array(n).fill(''))); s.maxCols += n; return sheet; },
      insertColumnsBefore(b, n) { return sheet.insertColumnsAfter(b - 1, n); },
      insertColumnAfter(a) { return sheet.insertColumnsAfter(a, 1); },
      insertColumnBefore(b) { return sheet.insertColumnsAfter(b - 1, 1); },
      deleteColumns(c, n) { s.data.forEach(row => row.splice(c - 1, n)); s.maxCols = Math.max(1, s.maxCols - n); return sheet; },
      deleteColumn(c) { return sheet.deleteColumns(c, 1); },
      clear() { s.data = []; return sheet; },
      clearContents() { s.data = []; return sheet; },
      clearFormats: () => sheet, clearNotes: () => sheet, clearConditionalFormatRules: () => sheet,
      hideSheet() { s.hidden = true; return sheet; }, showSheet() { s.hidden = false; return sheet; },
      isSheetHidden: () => s.hidden,
      hideColumns(c, n) { for (let i = 0; i < (n || 1); i++) s.hiddenCols.add(c + i); return sheet; },
      showColumns(c, n) { for (let i = 0; i < (n || 1); i++) s.hiddenCols.delete(c + i); return sheet; },
      hideColumn(r) { return sheet.hideColumns(r.getColumn(), r.getNumColumns()); },
      unhideColumn(r) { return sheet.showColumns(r.getColumn(), r.getNumColumns()); },
      isColumnHiddenByUser: (c) => s.hiddenCols.has(c),
      isRowHiddenByUser: () => false, isRowHiddenByFilter: () => false,
      setFrozenRows(n) { s.frozenRows = n; return sheet; }, getFrozenRows: () => s.frozenRows,
      setFrozenColumns(n) { s.frozenCols = n; return sheet; }, getFrozenColumns: () => s.frozenCols,
      getConditionalFormatRules: () => [], setConditionalFormatRules: () => sheet,
      getFilter: () => null, getBandings: () => [], getCharts: () => [], getImages: () => [],
      getProtections: () => [], getNamedRanges: () => [], getDrawings: () => [],
      getColumnWidth: () => 100, getRowHeight: () => 21,
      activate() { ss._active = sheet; return sheet; },
      getTabColor: () => null,
      _s: s,
    });
    return sheet;
  }

  const ss = { _sheets: {}, _order: [], _active: null };
  ss.api = stub('Spreadsheet', {
    getSheetByName: (n) => ss._sheets[n] || null,
    getSheets: () => ss._order.slice(),
    insertSheet(n, idx) {
      if (typeof n !== 'string') n = 'Лист' + (ss._order.length + 1);
      if (ss._sheets[n]) throw new Error('Лист уже существует: ' + n);
      const sh = makeSheet(ss, n); ss._sheets[n] = sh;
      if (typeof idx === 'number') ss._order.splice(idx, 0, sh); else ss._order.push(sh);
      return sh;
    },
    deleteSheet(sh) { delete ss._sheets[sh.getName()]; ss._order = ss._order.filter(x => x !== sh); },
    getActiveSheet: () => ss._active || ss._order[0] || null,
    setActiveSheet(sh) { ss._active = sh; return sh; },
    moveActiveSheet: () => {}, getId: () => 'TEST_SS_ID', getUrl: () => 'https://example.invalid/ss',
    getSpreadsheetTimeZone: () => 'Etc/UTC', getName: () => 'Test',
    toast(msg) { uiCalls.push(['toast', msg]); },
    getRange(a1) { const m = a1.match(/^'?(.+?)'?!(.+)$/); return ss._sheets[m[1]].getRange(m[2]); },
    getRangeByName: () => null, getNamedRanges: () => [],
    getSheetById: (id) => ss._order.find(x => x.getSheetId() === id) || null,
  });

  // ── Сервисы ─────────────────────────────────────────────────
  const ui = stub('Ui', {
    createMenu(title) {
      const items = [];
      const m = stub('Menu', {
        addItem(label, fn) { items.push(['item', label, fn]); return m; },
        addSeparator() { items.push(['sep']); return m; },
        addSubMenu(sub) { items.push(['sub', sub._title, sub._items]); return m; },
        addToUi() { uiCalls.push(['menu', title, items]); },
        _title: title, _items: items,
      });
      return m;
    },
    alert(...a) { uiCalls.push(['alert', ...a]); return 'OK'; },
    prompt(...a) { uiCalls.push(['prompt', ...a]); return { getSelectedButton: () => 'CANCEL', getResponseText: () => '' }; },
    showModalDialog(...a) { uiCalls.push(['modal', a[1]]); },
    showModelessDialog(...a) { uiCalls.push(['modeless', a[1]]); },
    showSidebar() {},
    Button: { OK: 'OK', CANCEL: 'CANCEL', YES: 'YES', NO: 'NO', CLOSE: 'CLOSE' },
    ButtonSet: { OK: 'OK', OK_CANCEL: 'OK_CANCEL', YES_NO: 'YES_NO', YES_NO_CANCEL: 'YES_NO_CANCEL' },
  });

  function builder(name) {
    const b = new Proxy({}, { get(t, k) { if (k === 'build') return () => ({ _built: name }); if (typeof k === 'symbol') return undefined; return () => b; } });
    return b;
  }

  const SpreadsheetApp = stub('SpreadsheetApp', {
    getActiveSpreadsheet: () => ss.api, getActive: () => ss.api, getUi: () => ui, flush() {},
    newConditionalFormatRule: () => builder('cf'), newCellImage: () => builder('img'),
    newTextStyle: () => builder('ts'), newDataValidation: () => builder('dv'), newRichTextValue: () => builder('rt'),
    BorderStyle: { SOLID: 'SOLID', SOLID_MEDIUM: 'SOLID_MEDIUM', SOLID_THICK: 'SOLID_THICK', DASHED: 'DASHED', DOTTED: 'DOTTED' },
    WrapStrategy: { CLIP: 'CLIP', WRAP: 'WRAP', OVERFLOW: 'OVERFLOW' },
    Dimension: { ROWS: 'ROWS', COLUMNS: 'COLUMNS' },
    ProtectionType: { SHEET: 'SHEET', RANGE: 'RANGE' },
    DataValidationCriteria: {}, BandingTheme: {},
  });

  const scriptProps = stub('Properties', {
    getProperty: (k) => props.has(k) ? props.get(k) : null,
    setProperty(k, v) { props.set(k, String(v)); return scriptProps; },
    setProperties(o) { for (const k of Object.keys(o)) props.set(k, String(o[k])); return scriptProps; },
    deleteProperty(k) { props.delete(k); return scriptProps; },
    getProperties() { return Object.fromEntries(props); },
    getKeys: () => [...props.keys()],
    deleteAllProperties() { props.clear(); return scriptProps; },
  });
  const PropertiesService = { getScriptProperties: () => scriptProps, getDocumentProperties: () => scriptProps, getUserProperties: () => scriptProps };

  let trigSeq = 0;
  function trigBuilder(fn) {
    const t = { fn, id: 't' + (++trigSeq), kind: 'clock', spec: {} };
    const b = new Proxy({}, {
      get(_, k) {
        if (k === 'create') return () => { triggers.push(t); return trigObj(t); };
        if (k === 'forSpreadsheet') return () => { t.kind = 'spreadsheet'; return b; };
        if (typeof k === 'symbol') return undefined;
        return (v) => { t.spec[k] = v; return b; };
      },
    });
    return b;
  }
  function trigObj(t) {
    return { getHandlerFunction: () => t.fn, getUniqueId: () => t.id, getEventType: () => t.kind === 'clock' ? 'CLOCK' : (t.spec.onEdit ? 'ON_EDIT' : 'ON_OPEN'), getTriggerSource: () => t.kind === 'clock' ? 'CLOCK' : 'SPREADSHEETS', _t: t };
  }
  const ScriptApp = stub('ScriptApp', {
    newTrigger: trigBuilder,
    getProjectTriggers: () => triggers.map(trigObj),
    deleteTrigger(tr) { const i = triggers.indexOf(tr._t); if (i >= 0) triggers.splice(i, 1); },
    EventType: { CLOCK: 'CLOCK', ON_EDIT: 'ON_EDIT', ON_OPEN: 'ON_OPEN', ON_CHANGE: 'ON_CHANGE' },
    TriggerSource: { CLOCK: 'CLOCK', SPREADSHEETS: 'SPREADSHEETS' },
    WeekDay: { MONDAY: 'MONDAY' }, getScriptId: () => 'TEST_SCRIPT',
  });

  const lock = { tryLock: () => true, waitLock() {}, releaseLock() {}, hasLock: () => true };
  const LockService = { getScriptLock: () => lock, getDocumentLock: () => lock, getUserLock: () => lock };

  const UrlFetchApp = {
    fetch(url, o) {
      fetches.push({ url, o });
      const resp = opts.fetch ? opts.fetch(url, o) : { code: 599, body: 'offline' };
      return { getResponseCode: () => resp.code, getContentText: () => resp.body, getHeaders: () => resp.headers || {}, getAllHeaders: () => resp.headers || {}, getBlob: () => ({}) };
    },
    fetchAll(reqs) { return reqs.map(r => UrlFetchApp.fetch(r.url || r, r)); },
  };

  const pad = (n, w) => String(n).padStart(w || 2, '0');
  const Utilities = stub('Utilities', {
    sleep() {},
    formatDate(d, tz, fmt) {
      // Только UTC и простые шаблоны — для стенда достаточно.
      const D = new Date(d);
      const map = { yyyy: D.getUTCFullYear(), yy: pad(D.getUTCFullYear() % 100), MM: pad(D.getUTCMonth() + 1), dd: pad(D.getUTCDate()), HH: pad(D.getUTCHours()), mm: pad(D.getUTCMinutes()), ss: pad(D.getUTCSeconds()), d: D.getUTCDate(), M: D.getUTCMonth() + 1, H: D.getUTCHours() };
      return fmt.replace(/'([^']*)'|yyyy|yy|MM|dd|HH|mm|ss|d|M|H/g, (m, lit) => lit !== undefined ? lit : String(map[m]));
    },
    newBlob: (data, type, name) => ({ getBytes: () => [], getDataAsString: () => String(data), setName() { return this; }, getContentType: () => type, _name: name }),
    base64Decode: (s) => Array.from(Buffer.from(s, 'base64')),
    base64Encode: (s) => Buffer.from(s).toString('base64'),
    getUuid: () => 'uuid-' + Math.random().toString(16).slice(2),
    computeDigest: () => [], DigestAlgorithm: { MD5: 'MD5', SHA_256: 'SHA_256' }, Charset: { UTF_8: 'UTF_8' },
  });

  const HtmlService = stub('HtmlService', {
    createHtmlOutput: (h) => stub('HtmlOutput', { setWidth() { return this; }, setHeight() { return this; }, setTitle() { return this; }, getContent: () => h }),
  });

  const Logger = { log(...a) { logs.push(a.map(String).join(' ')); }, clear() {}, getLog: () => logs.join('\n') };
  const Session = { getScriptTimeZone: () => 'Etc/UTC', getActiveUser: () => ({ getEmail: () => '' }), getEffectiveUser: () => ({ getEmail: () => '' }) };
  const CacheService = { getScriptCache: () => { const m = new Map(); return { get: k => m.get(k) || null, put: (k, v) => m.set(k, v), remove: k => m.delete(k), getAll: ks => Object.fromEntries(ks.filter(k => m.has(k)).map(k => [k, m.get(k)])), putAll: o => Object.entries(o).forEach(([k, v]) => m.set(k, v)) }; } };

  return {
    globals: { SpreadsheetApp, PropertiesService, ScriptApp, LockService, UrlFetchApp, Utilities, HtmlService, Logger, Session, CacheService,
               console: { log: Logger.log, warn: Logger.log, error: Logger.log, info: Logger.log } },
    state: { logs, unknown, fetches, props, triggers, uiCalls, ss },
  };
}

module.exports = { makeGas };
