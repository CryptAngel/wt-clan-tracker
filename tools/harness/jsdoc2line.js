// JSDoc у приватных функций (имя на «_») → обычные строчные комментарии
// (правило CLAUDE.md: JSDoc только у публичных). Текст не меняется.
// node jsdoc2line.js <файл>...
'use strict';
const fs = require('fs');
const path = require('path');
const acorn = require('acorn');

const root = path.resolve(__dirname, '../..');
for (const rel of process.argv.slice(2)) {
  const file = path.join(root, rel);
  let code = fs.readFileSync(file, 'utf8');
  const comments = [];
  const ast = acorn.parse(code, { ecmaVersion: 2022, onComment: comments });
  const edits = [];
  for (const n of ast.body) {
    if (n.type !== 'FunctionDeclaration' || !/_$/.test(n.id.name)) continue;
    const c = comments.filter(c => c.type === 'Block' && c.value.startsWith('*') && c.end <= n.start).pop();
    if (!c || code.slice(c.end, n.start).replace(/\/\/.*$/gm, '').trim() !== '') continue;
    const indent = code.slice(code.lastIndexOf('\n', c.start) + 1, c.start);
    const lines = c.value.replace(/^\*/, '').split('\n')
      .map(l => l.replace(/^\s*\*? ?/, '').replace(/\s+$/, ''));
    while (lines.length && !lines[0]) lines.shift();
    while (lines.length && !lines[lines.length - 1]) lines.pop();
    const out = lines.map((l, i) => (i ? indent : '') + (l ? '// ' + l : '//')).join('\n');
    edits.push({ start: c.start, end: c.end, text: out, name: n.id.name });
  }
  edits.sort((a, b) => b.start - a.start).forEach(e => { code = code.slice(0, e.start) + e.text + code.slice(e.end); });
  fs.writeFileSync(file, code);
  console.log(rel + ': ' + (edits.map(e => e.name).reverse().join(', ') || '—'));
}
