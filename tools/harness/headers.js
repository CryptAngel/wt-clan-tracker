// Печатает шапку каждого файла: все строки до первого оператора кода.
// node headers.js [файл...]  (по умолчанию — src/*.gs и tools/*.gs)
'use strict';
const fs = require('fs');
const path = require('path');
const acorn = require('acorn');

const root = path.resolve(__dirname, '../..');
let files = process.argv.slice(2);
if (!files.length) {
  files = fs.readdirSync(path.join(root, 'src')).filter(f => f.endsWith('.gs')).map(f => 'src/' + f)
    .concat(fs.readdirSync(path.join(root, 'tools')).filter(f => f.endsWith('.gs')).map(f => 'tools/' + f));
}
for (const rel of files) {
  const code = fs.readFileSync(path.join(root, rel), 'utf8');
  const ast = acorn.parse(code, { ecmaVersion: 2022 });
  const first = ast.body.length ? ast.body[0].start : code.length;
  const head = code.slice(0, first);
  console.log(`===== ${rel}: шапка ${head.split('\n').length - 1} строк`);
  if (process.env.FULL) console.log(head);
}
