// Имена из docs (в `обратных кавычках`), которых нет в коде: функции,
// константы, файлы. node docnames.js [docs/файл.md ...]
'use strict';
const fs = require('fs');
const path = require('path');
const acorn = require('acorn');
const walk = require('acorn-walk');

const root = path.resolve(__dirname, '../..');
const codeFiles = fs.readdirSync(path.join(root, 'src')).filter(f => f.endsWith('.gs')).map(f => 'src/' + f)
  .concat(['tools/wt_backfill_once.gs']);
const known = new Set();
const allText = [];
for (const rel of codeFiles) {
  const code = fs.readFileSync(path.join(root, rel), 'utf8');
  allText.push(code);
  const ast = acorn.parse(code, { ecmaVersion: 2022 });
  walk.full(ast, n => {
    if (n.type === 'Identifier') known.add(n.name);
    if (n.type === 'Literal' && typeof n.value === 'string') known.add(n.value);
    if (n.type === 'Property' && n.key.type === 'Identifier') known.add(n.key.name);
  });
}
const text = allText.join('\n');
const fileNames = new Set(fs.readdirSync(path.join(root, 'src')).concat(fs.readdirSync(path.join(root, 'docs')),
  fs.readdirSync(path.join(root, 'tools')), fs.readdirSync(root)));

const docs = process.argv.slice(2).length ? process.argv.slice(2)
  : ['CLAUDE.md', 'docs/knowledge.md', 'docs/retention.md'];
for (const d of docs) {
  const lines = fs.readFileSync(path.join(root, d), 'utf8').split('\n');
  const miss = {};
  lines.forEach((l, i) => {
    for (const m of l.matchAll(/`([^`\n]+)`/g)) {
      let s = m[1].trim();
      const file = s.match(/^[\w.\/-]+\.(gs|md|json)$/);
      if (file) { if (!fileNames.has(path.basename(s))) (miss[s] = miss[s] || []).push(i + 1); continue; }
      const id = s.replace(/\(.*\)$/, '').replace(/^CONFIG\./, '').replace(/^[A-Z]{1,5}\./, '');
      if (!/^[A-Za-z_$][\w$]*$/.test(id)) continue;
      // только то, что похоже на имя из кода: с «_», CamelCase-функция со скобками или КОНСТАНТА
      const looksCode = /_/.test(id) || /\(\)$/.test(s) || /^[A-Z][A-Z0-9_]{3,}$/.test(id);
      if (!looksCode) continue;
      if (known.has(id) || text.includes(id)) continue;
      (miss[s] = miss[s] || []).push(i + 1);
    }
  });
  const keys = Object.keys(miss);
  console.log(`== ${d}: не найдено в коде ${keys.length}`);
  keys.forEach(k => console.log(`  ${k} — стр. ${miss[k].slice(0, 8).join(', ')}${miss[k].length > 8 ? ', …' : ''}`));
}
