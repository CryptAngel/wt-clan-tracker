// Для каждой функции верхнего уровня файла — какие имена из указанных
// файлов она использует. node fnrefs.js <файл> <файл-модуль>...
'use strict';
const fs = require('fs');
const path = require('path');
const acorn = require('acorn');
const walk = require('acorn-walk');

const SRC = path.resolve(__dirname, '../../src');
const [target, ...mods] = process.argv.slice(2);
const parse = f => acorn.parse(fs.readFileSync(path.join(SRC, f), 'utf8'), { ecmaVersion: 2022, locations: true });
const names = {};
for (const m of mods) for (const n of parse(m).body) {
  if (n.id) names[n.id.name] = m;
  else if (n.declarations) n.declarations.forEach(d => { names[d.id.name] = m; });
}
for (const n of parse(target).body) {
  if (n.type !== 'FunctionDeclaration') continue;
  const used = new Set();
  walk.full(n, x => { if (x.type === 'Identifier' && names[x.name]) used.add(x.name); });
  if (used.size) console.log(`${n.id.name} (стр. ${n.loc.start.line}): ${[...used].join(', ')}`);
}
