// Report: виды по галочкам L2:P2, ширина шапки, числовой формат «#».
// Оформление в gas.js — заглушки, поэтому лист Report здесь получает свои
// форматы, заметки, объединения и сортировку. Поведение взято худшее из
// возможных: clearFormats() не трогает числовой формат и объединения, число
// в ячейке '@' становится текстом. Код выхода 0 — всё прошло.
'use strict';
const vm = require('vm');
const { load } = require('./harness');

let failed = 0;
function check(cond, label) { console.log((cond ? '   ✅ ' : '   ❌ ') + label); if (!cond) failed++; }

function styled(sheet) {
  const S = { st: {}, merges: [], hidden: new Set(), failSort: false, sorts: 0 };
  const cell = (r, c) => S.st[r + ':' + c] || (S.st[r + ':' + c] = {});
  const getRange0 = sheet.getRange;
  const covered = (r, c) => S.merges.some(m => r >= m[0] && r <= m[2] && c >= m[1] && c <= m[3] && !(r === m[0] && c === m[1]));
  sheet.getRange = function (...a) {
    const R = getRange0(...a);
    const r1 = R.getRow(), c1 = R.getColumn(), nr = R.getNumRows(), nc = R.getNumColumns(), r2 = r1 + nr - 1, c2 = c1 + nc - 1;
    const each = fn => { for (let r = r1; r <= r2; r++) for (let c = c1; c <= c2; c++) fn(r, c); return R; };
    const set = k => v => each((r, c) => { cell(r, c)[k] = v; });
    const touching = () => S.merges.filter(m => m[0] <= r2 && m[2] >= r1 && m[1] <= c2 && m[3] >= c1);
    const whole = () => touching().forEach(m => {
      if (m[0] < r1 || m[2] > r2 || m[1] < c1 || m[3] > c2) throw new Error('You must select all cells in a merged range to merge or unmerge them.');
    });
    const setValues0 = R.setValues;
    R.setValues = v => {
      setValues0(v.map((row, i) => row.map((x, j) => {
        const r = r1 + i, c = c1 + j;
        if (covered(r, c)) return '';
        return typeof x === 'number' && cell(r, c).numberFormat === '@' ? String(x) : x;
      })));
      return R;
    };
    R.setValue = v => R.setValues(Array.from({ length: nr }, () => Array(nc).fill(v)));
    R.setFormula = R.setValue;
    ['numberFormat', 'horizontalAlignment', 'background', 'fontColor', 'fontStyle', 'fontSize'].forEach(k => {
      R['set' + k[0].toUpperCase() + k.slice(1)] = set(k);
    });
    R.insertCheckboxes = () => set('checkbox')(true);
    R.merge = () => {
      whole(); S.merges = S.merges.filter(m => !touching().includes(m));
      S.merges.push([r1, c1, r2, c2]);
      return R;
    };
    R.breakApart = () => { whole(); const t = touching(); S.merges = S.merges.filter(m => !t.includes(m)); return R; };
    R.sort = spec => {
      S.sorts++;
      if (S.failSort) throw new Error('сортировка не удалась');
      if (touching().length) throw new Error('объединённые ячейки в сортировке');
      const values = R.getValues();
      const rows = values.map((v, i) => ({ v, st: v.map((_, j) => S.st[(r1 + i) + ':' + (c1 + j)] || {}) }));
      const k = spec.column - c1, cmp = (a, b) => {
        // Как в Sheets: пустые внизу, числа раньше текста, текст — лексически.
        const t = x => x === '' ? 2 : typeof x === 'number' ? 0 : 1;
        if (t(a) === 2 || t(b) === 2) return t(a) - t(b);
        const d = t(a) - t(b) || (a < b ? -1 : a > b ? 1 : 0);
        return spec.ascending ? d : -d;
      };
      rows.sort((a, b) => cmp(a.v[k], b.v[k]));
      setValues0(rows.map(x => x.v));
      rows.forEach((x, i) => x.st.forEach((s, j) => { S.st[(r1 + i) + ':' + (c1 + j)] = s; }));
      return R;
    };
    return R;
  };
  sheet.clearFormats = () => {
    Object.keys(S.st).forEach(k => { S.st[k] = { numberFormat: S.st[k].numberFormat, checkbox: S.st[k].checkbox }; });
    return sheet;
  };
  sheet.showRows = (r, n) => { for (let i = 0; i < n; i++) S.hidden.delete(r + i); return sheet; };
  sheet.hideRows = (r, n) => { for (let i = 0; i < n; i++) S.hidden.add(r + i); return sheet; };
  S.cell = cell;
  S.merged = row => S.merges.filter(m => m[0] === row).map(m => m.join());
  return S;
}

const p = load({ secrets: 'example' });
check(!p.loadErrors.length, 'загрузка ' + p.loadErrors.join('; '));
const run = code => vm.runInContext(code, p.ctx);
p.call('setup');
run('var ss = SpreadsheetApp.getActiveSpreadsheet();');
const rep = p.gas.state.ss._sheets['📊 Report'];
const S = styled(rep);
const col = (c, n, first) => rep.getRange(first || 6, c, n, 1).getValues().map(r => r[0]);
const click = (c, value) => {
  rep.getRange(2, c).setValue(value === 'TRUE');
  p.call('onEditInstallable', { source: ss, range: rep.getRange(2, c), value });
};
const ss = p.gas.state.ss.api;
const boxes = () => rep.getRange(2, 12, 1, 5).getValues()[0].map(v => v === true ? 1 : 0).join('');

console.log('\n== пересборка на листе прежней версии');
const N = 12;
run(`(function () {
  const cur = getCycleNumber(new Date()), rows = [];
  for (let c = cur - 5; c <= cur; c++) for (let i = 0; i < ${N}; i++) {
    const row = new Array(SC_COLS).fill('');
    row[SC.TS] = new Date(getCycleDates_(c).start.getTime() + 3600000).toISOString();
    row[SC.CYCLE] = c; row[SC.NICK] = 'P' + i; row[SC.TOTAL] = (${N} - i) * 25 * (c - cur + 6);
    row[SC.ROLE] = 'Private'; row[SC.JOIN] = '01.01.2026'; row[SC.RATING] = 100;
    rows.push(row);
  }
  ss.getSheetByName(SHEETS.SNAPSHOTS).getRange(2, 1, rows.length, SC_COLS).setValues(rows);
  ensureActivityLogRows_(ss, rows.slice(0, ${N}).map(function (r) { return r[SC.NICK]; }));
})()`);
// Прежняя шапка A:L и кик-лист на строках, где теперь стоят игроки.
rep.getRange(1, 1, 1, 12).merge(); rep.getRange(2, 1, 1, 12).merge();
rep.getRange(12, 1, 6, 16).setNumberFormat('@');
const rebuild = () => run('rebuildReport_(ss)');
let err = null;
try { rebuild(); } catch (e) { err = e; }
check(!err, 'пересборка без ошибки ' + (err ? err.message : ''));
const banner = () => [S.merged(1).join('|'), S.merged(2).join('|'), S.merged(3).join('|'), S.merged(4).join('|')].join(' ');
const BANNER = '1,1,1,11 2,1,2,11 3,1,3,16 4,1,4,16';
check(banner() === BANNER, 'шапка сужена до K, строки 3–4 во всю ширину: ' + banner());
const top = () => [rep.getRange(1, 1).getValue(), rep.getRange(2, 1).getValue(), S.cell(1, 1).background, S.cell(2, 11).background, S.cell(1, 1).fontSize].join('|');
const top0 = top();
check(/Activity Report\|Цикл #\d+.*\|#1a1a2e\|#2d2d5a\|13$/.test(top0), 'текст и цвет шапки на месте');
check(rep.getRange(1, 12).getValue() === '🐣 молодые' && S.cell(2, 12).checkbox && boxes() === '00001', 'L1:L2 — подпись и галочка, выбран сброс: ' + boxes());
let nums = col(1, N);
check(nums.every((v, i) => v === i + 1), '«#» — числа 1…' + N + ': ' + JSON.stringify(nums));
check(nums.every((_, i) => S.cell(6 + i, 1).numberFormat === '0' && S.cell(6 + i, 1).horizontalAlignment === 'right'), '«#»: формат 0, вправо на всех строках');
check(rep.getRange(6, 7, N, 5).getValues().every(r => r.every(v => typeof v === 'number' || v === '—')), 'Total…пр-1: на строках прежнего кик-листа тоже числа');
check(run('reportDataRange_(ss.getSheetByName(SHEETS.REPORT)).count') === N, 'границы таблицы — все ' + N + ' игроков');
rebuild();
check(banner() === BANNER && top() === top0, 'повторная пересборка шапку не меняет');

console.log('\n== вид «молодые»');
// [ник, вступил, цикл.]; порядок в массиве — «#» (по K.эфф).
const LIST = [
  ['A', '01.02.2026', '11 (30)'], ['B', '01.03.2026', '2 (40)'], ['C', '05.03.2026', '2 (5)'],
  ['D', '09.01.2026', '2 (5)'], ['E', '01.01.2026', ''], ['F', '20.12.2026', '0 (0)'],
  ['G', '05.03.2026', '2 (5)'], ['H', '01.01.2026', '—'], ['I', '01.11.2026', '10 (10)'],
  ['J', '', '2 (5)'], ['K', '31.12.2025', '2 (5)'], ['L', '02.01.2026', '1 (12)'],
];
const YOUNG = 'FLCGDKJBIAEH', BY_NUM = LIST.map(x => x[0]).join('');
LIST.forEach((x, i) => {
  const row = 6 + i;
  rep.getRange(row, 4, 1, 3).setValues([x]);
  rep.getRange(row, 14).setValue(i % 2 ? '—' : '1 / 100');
  rep.getRange(row, 15).setValue('2026-12-' + (10 + (i * 5) % 12));
  rep.getRange(row, 16).setFormula('=SPARKLINE({' + i + '})');
  S.cell(row, 4).note = 'заметка ' + x[0]; S.cell(row, 12).background = 'цвет ' + x[0];
});
const order = () => col(4, N).join('');
const whole = () => rep.getRange(6, 1, N, 16).getValues().every((r, i) => {
  const k = BY_NUM.indexOf(r[3]);
  return r[0] === k + 1 && r[5] === LIST[k][2] && r[15] === '=SPARKLINE({' + k + '})' &&
    S.cell(6 + i, 4).note === 'заметка ' + r[3] && S.cell(6 + i, 12).background === 'цвет ' + r[3];
});
const helperEmpty = () => rep.getRange(1, 17, rep.getMaxRows(), 1).getValues().every(r => r[0] === '');
const kickAt = N + 9, kick0 = JSON.stringify(rep.getRange(kickAt, 1, 20, 16).getValues());
click(12, 'TRUE');
check(order() === YOUNG, 'циклы, затем в скобках, дата, «#»; пустые внизу: ' + order());
check(whole(), 'номер, график, заметка и цвет переехали со строкой');
check(helperEmpty(), 'вспомогательная колонка пуста');
check(boxes() === '10000', 'галочка одна: ' + boxes());
check(JSON.stringify(rep.getRange(kickAt, 1, 20, 16).getValues()) === kick0, 'блок кика не тронут');
click(12, 'TRUE');
check(order() === YOUNG && helperEmpty(), 'повторное включение — тот же порядок');

console.log('\n== остальные виды');
click(16, 'TRUE');
check(order() === BY_NUM && boxes() === '00001' && whole(), 'сброс возвращает порядок по «#»: ' + order());
click(12, 'TRUE'); click(13, 'TRUE');
check(boxes() === '01000' && S.hidden.size === 6, 'после «молодых» — «только полковые»: скрыто ' + S.hidden.size);
click(12, 'TRUE');
check(boxes() === '10000' && S.hidden.size === 0 && order() === YOUNG, 'обратно к «молодым»: скрытых нет');
click(15, 'TRUE');
const seen = col(15, N);
check(boxes() === '00010' && seen.every((v, i) => !i || seen[i - 1] >= v), 'по Онлайн — как раньше');
click(12, 'TRUE'); click(12, 'FALSE');
check(boxes() === '00001' && order() === BY_NUM, 'снятая галочка — сброс');

console.log('\n== сбой сортировки');
S.failSort = true; S.sorts = 0;
click(12, 'TRUE');
S.failSort = false;
check(S.sorts === 1 && p.gas.state.logs.some(l => /сортировка не удалась/.test(l)), 'сбой дошёл до журнала');
check(helperEmpty() && order() === BY_NUM && whole(), 'вспомогательная колонка очищена, строки на месте');
// Отложенная ошибка: Sheets отдаёт её на flush, а не на sort.
const flush0 = p.ctx.SpreadsheetApp.flush;
let atFlush = null;
p.ctx.SpreadsheetApp.flush = () => { atFlush = !helperEmpty(); throw new Error('отложенный сбой'); };
click(12, 'TRUE');
p.ctx.SpreadsheetApp.flush = flush0;
check(atFlush === true && helperEmpty(), 'отложенный сбой всплывает до очистки, колонка очищена');

console.log('\n== лист, обрезанный до P');
rep.deleteColumns(17, rep.getMaxColumns() - 16);
check(rep.getMaxColumns() === 16, 'колонок 16');
click(16, 'TRUE');
let inserted = 0;
const insert0 = rep.insertColumnsAfter;
rep.insertColumnsAfter = (a, n) => { inserted++; return insert0(a, n); };
click(12, 'TRUE');
check(inserted === 1 && order() === YOUNG && helperEmpty(), 'колонка добавлена, порядок верный');

console.log('\n== пересборка после вида');
rebuild();
check(boxes() === '00001' && banner() === BANNER && col(1, N).every((v, i) => v === i + 1), 'порядок по K.эфф, выбран сброс');

console.log('\n' + (failed ? 'ПРОВАЛОВ: ' + failed : 'ВСЕ ПРОВЕРКИ ПРОШЛИ'));
process.exit(failed ? 1 : 0);
