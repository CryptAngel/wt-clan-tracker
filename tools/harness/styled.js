// Лист с оформлением поверх заглушек gas.js: форматы, заметки, объединения,
// скрытые строки и сортировка. Поведение взято худшее из возможных: clearFormats()
// не трогает числовой формат и объединения, число в ячейке '@' становится текстом.
'use strict';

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
    ['numberFormat', 'horizontalAlignment', 'background', 'fontColor', 'fontStyle', 'fontSize', 'wrapStrategy'].forEach(k => {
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
  sheet.getRangeList = list => {
    const rs = list.map(x => sheet.getRange(x)), L = {};
    ['setFontStyle', 'setFontColor', 'setBackground'].forEach(k => { L[k] = v => { rs.forEach(r => r[k](v)); return L; }; });
    return L;
  };
  S.cell = cell;
  S.merged = row => S.merges.filter(m => m[0] === row).map(m => m.join());
  return S;
}

module.exports = { styled };
