// «Перед публикацией»: где в коде и docs лежат ники, ID, адреса и почты.
// Печатает файл, строки и тип данных — без самих значений.
// Список ников — известные по коду и docs; новые дописывать в NICKS.
// node pii.js [--values] — со значениями, только для локальной проверки.
'use strict';
const fs = require('fs');
const path = require('path');

const root = path.resolve(__dirname, '../..');
const NICKS = ['_Hagen_', 'Рыбак_сталин', 'YBunnywrote', 'Bisma', 'Lex_L', 'StormCrow_', 'Changmen Shark',
  'ChaosBoi420', 'ozols81', 'leowpold', 'bigosik1', 'f1lot', 'Angry_D', 'Khamyak', 'PersonalJesus44',
  'Дядя Фёдор', 'mft888', 'Тысяча сакур', 'SpawnUROPPantsir', 'TechnoFalcon', 'вазелиновый хач',
  'Na_Zle', 'KasKuBii', 'Renamed#8567', 'BABKIN_PUK'];
const CLANS = ['14FLM', 'Fourteen Flames', 'Fourteen%20Flames', 'PROSTO DRUGOY', 'RuSHP', 'RUSSIAN SAILORS'];
const RULES = [
  ['ник игрока', new RegExp(NICKS.map(n => n.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')).join('|'))],
  ['ник игрока (вида «ник cNN»)', /[A-Za-zА-Яа-яЁё][\wА-Яа-яЁё#]{2,}\s+c\d{2}\b/],
  ['название / тег полка', new RegExp(CLANS.join('|'))],
  ['URL', /https?:\/\/[^\s'"`)]+/],
  ['почта', /[\w.+-]+@[\w-]+\.[\w.]+/],
  ['длинный ID (таблица / скрипт / ключ)', /\b[A-Za-z0-9_-]{33,60}\b/],
  ['числовой ID (Gaijin / Discord)', /\b(uid|userId|user_id|guild|discord_id|id)\b\W{0,6}\d{6,20}|\b\d{17,20}\b/i],
];

function walk(dir, out) {
  for (const e of fs.readdirSync(path.join(root, dir), { withFileTypes: true })) {
    const rel = path.posix.join(dir, e.name);
    if (e.isDirectory()) { if (!/node_modules|\.git|\.data/.test(e.name)) walk(rel, out); }
    else if (/\.(gs|md|json|js)$/.test(e.name)) out.push(rel);
  }
  return out;
}
const skip = new Set(['docs/references.md', 'src/wt_secrets.gs', 'tools/harness/pii.js',
                      'tools/harness/package-lock.json']);
const files = ['.clasp.json', '.clasp.example.json', 'CLAUDE.md', 'README.md', 'README.ru.md', 'CHANGELOG.md'].concat(walk('src', []), walk('tools', []), walk('docs', []))
  .filter(f => fs.existsSync(path.join(root, f)) && !skip.has(f));
const showValues = process.argv.includes('--values');

for (const f of files) {
  const lines = fs.readFileSync(path.join(root, f), 'utf8').split('\n');
  const hits = {};
  lines.forEach((l, i) => {
    // base64-картинки значков — не данные
    if (/^\s*'[A-Za-z0-9+/=]{60,}'/.test(l)) return;
    for (const [type, re] of RULES) {
      const m = l.match(re);
      if (m) (hits[type] = hits[type] || []).push((i + 1) + (showValues ? '=' + m[0] : ''));
    }
  });
  const keys = Object.keys(hits);
  if (!keys.length) continue;
  console.log(f);
  keys.forEach(k => {
    const v = hits[k];
    console.log('  ' + k + ' — ' + v.length + ' стр.: ' + (v.length > 25 ? v.slice(0, 25).join(', ') + ', …' : v.join(', ')));
  });
}
