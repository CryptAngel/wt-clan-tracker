// «Код не изменился»: сравнение деревьев acorn без комментариев и позиций.
// Использование:
//   node astdiff.js <старый.gs> <новый.gs>
//   node astdiff.js --git <ref> [файл...]   — рабочие файлы src/ против ref
//     (файл ищется в ref по тому же имени; переименование: старое=новое)
// Код выхода 0 — деревья совпадают.
'use strict';
const fs = require('fs');
const path = require('path');
const { execFileSync } = require('child_process');
const acorn = require('acorn');

const DROP = new Set(['start', 'end', 'loc', 'range', 'raw']);

function normalize(code) {
  const ast = acorn.parse(code, { ecmaVersion: 2022, sourceType: 'script' });
  return JSON.stringify(ast, (k, v) => (DROP.has(k) ? undefined : v));
}

// Первое место расхождения — для сообщения.
function firstDiff(a, b) {
  let i = 0; while (i < a.length && a[i] === b[i]) i++;
  return '…' + a.slice(Math.max(0, i - 120), i + 80) + '\n  vs\n…' + b.slice(Math.max(0, i - 120), i + 80);
}

function same(oldCode, newCode) {
  const a = normalize(oldCode), b = normalize(newCode);
  return a === b ? { ok: true } : { ok: false, where: firstDiff(a, b) };
}

function fromGit(ref, rel) {
  const root = path.resolve(__dirname, '../..');
  return execFileSync('git', ['show', `${ref}:${rel}`], { cwd: root, encoding: 'utf8', maxBuffer: 64 << 20 });
}

if (require.main === module) {
  const args = process.argv.slice(2);
  let bad = 0;
  if (args[0] === '--git') {
    const ref = args[1];
    const root = path.resolve(__dirname, '../..');
    const pairs = args.slice(2).map(s => s.split('='));  // старый_путь=новый_путь
    for (const [oldRel, newRel0] of pairs) {
      const newRel = newRel0 || oldRel;
      const r = same(fromGit(ref, oldRel), fs.readFileSync(path.join(root, newRel), 'utf8'));
      console.log((r.ok ? 'OK   ' : 'DIFF ') + newRel + (newRel !== oldRel ? ' (было ' + oldRel + ')' : ''));
      if (!r.ok) { bad++; console.log(r.where); }
    }
  } else {
    const r = same(fs.readFileSync(args[0], 'utf8'), fs.readFileSync(args[1], 'utf8'));
    console.log(r.ok ? 'OK' : 'DIFF\n' + r.where);
    if (!r.ok) bad++;
  }
  process.exit(bad ? 1 : 0);
}

module.exports = { same, normalize, fromGit };
