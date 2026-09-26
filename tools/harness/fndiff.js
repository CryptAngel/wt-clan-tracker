// Какие объявления верхнего уровня изменились в коде между ref и рабочей
// копией (по всем файлам src/ вместе, без комментариев и позиций).
// node fndiff.js <ref>
'use strict';
const fs = require('fs');
const path = require('path');
const { execFileSync } = require('child_process');
const acorn = require('acorn');

const root = path.resolve(__dirname, '../..');
const ref = process.argv[2] || 'main';
const DROP = new Set(['start', 'end', 'loc', 'range', 'raw']);
function decls(code) {
  const out = {};
  for (const n of acorn.parse(code, { ecmaVersion: 2022 }).body) {
    const name = n.id ? n.id.name : (n.declarations ? n.declarations.map(d => d.id.name).join(',') : n.type);
    out[name] = JSON.stringify(n, (k, v) => (DROP.has(k) ? undefined : v));
  }
  return out;
}
const git = (...a) => execFileSync('git', a, { cwd: root, encoding: 'utf8', maxBuffer: 64 << 20 });
const oldFiles = git('ls-tree', '--name-only', ref, 'src/').split('\n').filter(f => f.endsWith('.gs') && !/wt_secrets|backfill/.test(f));
const newFiles = fs.readdirSync(path.join(root, 'src')).filter(f => f.endsWith('.gs') && !/wt_secrets/.test(f)).map(f => 'src/' + f);
const before = {}, after = {}, whereOld = {}, whereNew = {};
oldFiles.forEach(f => { const d = decls(git('show', `${ref}:${f}`)); Object.assign(before, d); Object.keys(d).forEach(k => { whereOld[k] = f; }); });
newFiles.forEach(f => { const d = decls(fs.readFileSync(path.join(root, f), 'utf8')); Object.assign(after, d); Object.keys(d).forEach(k => { whereNew[k] = f; }); });
const added = Object.keys(after).filter(k => !(k in before));
const removed = Object.keys(before).filter(k => !(k in after));
const changed = Object.keys(after).filter(k => k in before && before[k] !== after[k]);
const moved = Object.keys(after).filter(k => k in before && before[k] === after[k] &&
  path.basename(whereOld[k]).replace(/_v\d+/, '') !== path.basename(whereNew[k]));
console.log('добавлено: ' + added.map(k => k + ' (' + path.basename(whereNew[k]) + ')').join(', '));
console.log('удалено:   ' + (removed.join(', ') || '—'));
console.log('изменено:  ' + changed.map(k => k + ' (' + path.basename(whereNew[k]) + ')').join(', '));
console.log('перенесено без изменений: ' + moved.map(k => k + ' (' + path.basename(whereOld[k]) + ' → ' + path.basename(whereNew[k]) + ')').join(', '));
