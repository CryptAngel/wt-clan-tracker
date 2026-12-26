// Типы и числовые форматы ячеек поверх заглушек gas.js: число в ячейке с форматом
// даты читается датой, строка в обычной ячейке разбирается, как при вводе,
// clearFormat() числовой формат не трогает.
'use strict';
const vm = require('vm');

const AUTO = '0.###############', DAY = 86400000, EPOCH = Date.UTC(1899, 11, 30);
const isDateFormat = f => /[ymdhs]/i.test(f) && f !== '@';
const isDate = v => Object.prototype.toString.call(v) === '[object Date]';

// Часы пояса tz, в том числе местное время 1900 года с секундами.
function wall(ms, tz) {
  const o = {};
  new Intl.DateTimeFormat('en-US', { timeZone: tz, hourCycle: 'h23', year: 'numeric', month: 'numeric', day: 'numeric', hour: 'numeric', minute: 'numeric', second: 'numeric' })
    .formatToParts(new Date(ms)).forEach(p => { o[p.type] = Number(p.value); });
  return Date.UTC(o.year, o.month - 1, o.day, o.hour, o.minute, o.second);
}

function typed(p, sheet, tz) {
  const D = vm.runInContext('Date', p.ctx), fmt = {}, s = sheet._s;
  const at = (r, c) => fmt[r + ':' + c] || AUTO;
  const toDate = n => { const w = EPOCH + Math.round(n * DAY / 1000) * 1000; if (Math.abs(w) > 8e15) return n; let t = w; for (let i = 0; i < 3; i++) t += w - wall(t, tz); return new D(t); };
  const toSerial = d => (wall(d.getTime(), tz) - EPOCH) / DAY;
  const put = (r, c, v) => {
    const auto = at(r, c) === AUTO, setDate = f => { if (auto) fmt[r + ':' + c] = f; };
    if (v === null || v === undefined) return '';
    if (isDate(v)) { setDate('yyyy-mm-dd'); return toSerial(v); }
    if (at(r, c) === '@') return String(v);
    if (typeof v !== 'string') return v;
    if (v[0] === "'") return v.slice(1);
    if (/^(true|false)$/i.test(v)) return /^t/i.test(v);
    if (/^\d+(\.\d+)?$/.test(v)) return Number(v);
    const m = v.match(/^(\d{4})-(\d\d)-(\d\d)$/) || (/^\d\d?-\d\d?$/.test(v) && [0, 2026].concat(v.split('-')));
    if (m) { setDate('yyyy-mm-dd'); return (Date.UTC(m[1], m[2] - 1, m[3]) - EPOCH) / DAY; }
    return v;
  };
  const wrap = R => {
    const r0 = R.getRow(), c0 = R.getColumn(), nr = R.getNumRows(), nc = R.getNumColumns(), get = R.getValues, set = R.setValues;
    const map = fn => Array.from({ length: nr }, (_, i) => Array.from({ length: nc }, (_, j) => fn(r0 + i, c0 + j, i, j)));
    R.getValues = () => { const v = get(); return map((r, c, i, j) => typeof v[i][j] === 'number' && isDateFormat(at(r, c)) ? toDate(v[i][j]) : v[i][j]); };
    R.setValues = v => { if (v.length !== nr || v.some(x => x.length !== nc)) throw new Error('setValues: размер'); set(map((r, c, i, j) => put(r, c, v[i][j]))); return R; };
    R.setValue = v => R.setValues(map(() => v));
    R.getValue = () => R.getValues()[0][0];
    R.getNumberFormats = () => map(at);
    R.getNumberFormat = () => at(r0, c0);
    R.setNumberFormats = f => { map((r, c, i, j) => { fmt[r + ':' + c] = f[i][j]; }); return R; };
    R.setNumberFormat = f => R.setNumberFormats(map(() => f));
    return R;
  };
  const range = sheet.getRange, data = sheet.getDataRange, old = s.data.map(r => r.slice());
  sheet.getRange = (...a) => wrap(range(...a));
  sheet.getDataRange = () => wrap(data());
  sheet.appendRow = row => { sheet.getRange(sheet.getLastRow() + 1, 1, 1, row.length).setValues([row]); return sheet; };
  old.forEach((r, i) => { if (r.length) sheet.getRange(i + 1, 1, 1, r.length).setValues([r]); });
  p.gas.state.ss.api.getSpreadsheetTimeZone = () => tz;
  const format0 = p.ctx.Utilities.formatDate;
  p.ctx.Utilities.formatDate = (d, zone, f) => format0(new D(wall(d.getTime(), zone)), 'UTC', f);
  return { raw: (r, c) => s.data[r - 1][c - 1], format: at, toDate };
}

module.exports = { typed, AUTO };
