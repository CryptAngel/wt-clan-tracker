// Обзор комментариев: метки версий в теле файла, JSDoc у приватных
// функций, ссылки на файлы и разделы docs. node comments.js [--list]
'use strict';
const fs = require('fs');
const path = require('path');
const acorn = require('acorn');

const root = path.resolve(__dirname, '../..');
const files = fs.readdirSync(path.join(root, 'src')).filter(f => f.endsWith('.gs') && !/^wt_secrets/.test(f))
  .map(f => 'src/' + f).concat(['tools/wt_backfill_once.gs']);
const list = process.argv.includes('--list');
const VER = /\bv\d+\.\d+(\.\d+)?\b/;
const REF = /\b(wt_attic\.gs|discord\.md|rewards\.md|CLAUDE\.md|knowledge\.md|retention\.md|references\.md|history\.md)\b|§\s?\d+(\.\d+)?/g;

for (const rel of files) {
  const code = fs.readFileSync(path.join(root, rel), 'utf8');
  const comments = [];
  const ast = acorn.parse(code, { ecmaVersion: 2022, locations: true, onComment: comments });
  const privJsdoc = [];
  for (const n of ast.body) {
    if (n.type !== 'FunctionDeclaration' || !/_$/.test(n.id.name)) continue;
    const c = comments.filter(c => c.type === 'Block' && c.value.startsWith('*') && c.end <= n.start && code.slice(c.end, n.start).trim().replace(/\/\/.*$/gm, '').trim() === '').pop();
    if (c) privJsdoc.push(n.id.name + ':' + c.loc.start.line);
  }
  const ver = comments.filter(c => VER.test(c.value));
  const refs = [];
  comments.forEach(c => { const m = c.value.match(REF); if (m) m.forEach(x => refs.push(x.replace(/\s/g, '') + ':' + c.loc.start.line)); });
  console.log(`${rel}: комментариев ${comments.length}, с меткой версии ${ver.length}, JSDoc у приватных ${privJsdoc.length}, ссылок ${refs.length}`);
  if (list) {
    if (privJsdoc.length) console.log('   JSDoc: ' + privJsdoc.join(' '));
    if (refs.length) console.log('   ссылки: ' + refs.join(' '));
    ver.forEach(c => console.log('   v ' + c.loc.start.line + ': ' + c.value.trim().split('\n')[0].slice(0, 110)));
  }
}
