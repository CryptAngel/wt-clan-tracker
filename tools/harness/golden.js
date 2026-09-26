// Прогон runGoldenScenariosV4 на стенде. Код выхода 0 — все проверки прошли.
'use strict';
const { load } = require('./harness');

function runGolden(opts) {
  const p = load(Object.assign({ secrets: 'example' }, opts));
  if (p.loadErrors.length) return { ok: false, error: 'загрузка: ' + p.loadErrors.join('; ') };
  p.call('runGoldenScenariosV4');
  const logs = p.gas.state.logs;
  const pass = logs.filter(l => l.startsWith('  ✅')).length;
  const fail = logs.filter(l => l.startsWith('  ❌')).length;
  const total = logs.find(l => l.startsWith('ИТОГО')) || '';
  return { ok: fail === 0 && pass > 0, pass, fail, total, failed: logs.filter(l => l.startsWith('  ❌')) };
}

if (require.main === module) {
  let bad = false;
  for (const order of ['alpha', 'reverse']) {
    const r = runGolden({ order });
    console.log(`Golden [${order}]: ${r.error || `${r.pass}/${r.pass + r.fail}`} ${r.total}`);
    (r.failed || []).forEach(l => console.log(l));
    if (!r.ok) bad = true;
  }
  process.exit(bad ? 1 : 0);
}

module.exports = { runGolden };
