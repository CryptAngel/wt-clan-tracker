// Перенос диапазонов строк из одного файла в конец другого с проверкой:
// набор узлов верхнего уровня обоих файлов вместе до и после совпадает
// (деревья acorn без позиций и комментариев).
// node movefns.js <из> <в> <баннер-файл> <от-до> [<от-до>...]
'use strict';
const fs = require('fs');
const path = require('path');
const acorn = require('acorn');

const root = path.resolve(__dirname, '../..');
const [from, to, bannerFile, ...ranges] = process.argv.slice(2);
const DROP = new Set(['start', 'end', 'loc', 'range', 'raw']);
const nodes = code => acorn.parse(code, { ecmaVersion: 2022 }).body
  .map(n => JSON.stringify(n, (k, v) => (DROP.has(k) ? undefined : v))).sort();

const fromPath = path.join(root, from), toPath = path.join(root, to);
const a0 = fs.readFileSync(fromPath, 'utf8'), b0 = fs.readFileSync(toPath, 'utf8');
const before = nodes(a0).concat(nodes(b0)).sort();

const lines = a0.split('\n');
const take = new Set();
const moved = [];
for (const r of ranges) {
  const [s, e] = r.split('-').map(Number);
  for (let i = s; i <= e; i++) take.add(i - 1);
  moved.push(lines.slice(s - 1, e).join('\n'));
}
const a1 = lines.filter((_, i) => !take.has(i)).join('\n');
const banner = fs.readFileSync(bannerFile, 'utf8').replace(/\n+$/, '');
const b1 = b0.replace(/\n+$/, '') + '\n\n\n' + banner + '\n\n' + moved.join('\n\n') + '\n';

const after = nodes(a1).concat(nodes(b1)).sort();
if (JSON.stringify(before) !== JSON.stringify(after)) { console.log('DIFF — ничего не записано'); process.exit(1); }
fs.writeFileSync(fromPath, a1);
fs.writeFileSync(toPath, b1);
console.log('OK: перенесено ' + ranges.length + ' диапазонов, узлы совпали (' + after.length + ')');
