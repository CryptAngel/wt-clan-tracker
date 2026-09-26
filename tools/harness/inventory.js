// Инвентаризация src/: объявления верхнего уровня каждого файла и
// обращения верхнего уровня (вне функций) к именам из других файлов.
// Запуск: node inventory.js [--refs]
const fs = require('fs');
const path = require('path');
const acorn = require('acorn');
const walk = require('acorn-walk');

const SRC = path.resolve(__dirname, '../../src');
const files = fs.readdirSync(SRC).filter(f => f.endsWith('.gs'));
const decl = {};   // file -> Set(names)
const owner = {};  // name -> file
const asts = {};

for (const f of files) {
  const code = fs.readFileSync(path.join(SRC, f), 'utf8');
  const ast = acorn.parse(code, { ecmaVersion: 2022, sourceType: 'script' });
  asts[f] = ast;
  decl[f] = new Set();
  for (const n of ast.body) {
    if (n.type === 'FunctionDeclaration') decl[f].add(n.id.name);
    else if (n.type === 'VariableDeclaration') n.declarations.forEach(d => d.id.name && decl[f].add(d.id.name));
    else if (n.type === 'ClassDeclaration') decl[f].add(n.id.name);
  }
  for (const nm of decl[f]) {
    if (owner[nm]) console.log(`ДУБЛЬ: ${nm} в ${owner[nm]} и ${f}`);
    owner[nm] = f;
  }
}

for (const f of files) {
  const ast = asts[f];
  const topNonFn = ast.body.filter(n => n.type !== 'FunctionDeclaration');
  const kinds = topNonFn.map(n => n.type === 'VariableDeclaration'
    ? `${n.kind} ${n.declarations.map(d => d.id.name).join(',')}` : n.type);
  console.log(`\n== ${f}: ${decl[f].size} имён; не-функции: ${kinds.join('; ')}`);
  // Обращения на верхнем уровне, не заходя в тела функций.
  const foreign = new Set();
  for (const n of topNonFn) {
    walk.recursive(n, null, {
      Function() {},  // не заходим в функции (включая геттеры и стрелки)
      Identifier(id) { const o = owner[id.name]; if (o && o !== f) foreign.add(`${id.name}←${o}`); },
    });
  }
  if (foreign.size) console.log(`   ВЕРХНИЙ УРОВЕНЬ ссылается на: ${[...foreign].join(', ')}`);
}

if (process.argv.includes('--refs')) {
  // Кто из какого файла вызывает имена какого файла (внутри функций тоже).
  const m = {};
  for (const f of files) {
    walk.full(asts[f], n => {
      if (n.type !== 'Identifier') return;
      const o = owner[n.name];
      if (o && o !== f) { const k = `${f} -> ${o}`; (m[k] = m[k] || new Set()).add(n.name); }
    });
  }
  for (const k of Object.keys(m).sort()) console.log(`${k}: ${[...m[k]].sort().join(', ')}`);
}
