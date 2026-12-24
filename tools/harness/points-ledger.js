// «Книга вливаний» (wt_points_ledger.gs): сценарии реальных ошибок прежнего
// расчёта, случайные игроки по модели игры и сравнение в журнале, которое не
// трогает листы. Код выхода 0 — всё прошло. LEDGER_SRC — файл с мутацией.
'use strict';
const fs = require('fs');
const vm = require('vm');
const { load } = require('./harness');

let failed = 0;
function check(cond, label) { console.log((cond ? '   ✅ ' : '   ❌ ') + label); if (!cond) failed++; }
const J = JSON.stringify;

const p = load({ secrets: 'example', exclude: process.env.LEDGER_SRC ? ['wt_points_ledger.gs'] : [] });
if (process.env.LEDGER_SRC) new vm.Script(fs.readFileSync(process.env.LEDGER_SRC, 'utf8')).runInContext(p.ctx);
check(!p.loadErrors.length, 'загрузка ' + p.loadErrors.join('; '));
const X = p.ctx;

// Ряд снимков по модели игры: очки цикла k видны с захода в цикле post и
// выпадают на границе k+12. when: mid — между снимками цикла, pre — до
// первого снимка, late — после последнего.
function snaps(lots, from, to) {
  const out = [];
  const sum = (c, seenPre, seenMid) => lots.reduce((s, l) => {
    if (c >= l.k + 12) return s;
    const when = l.when || 'mid';
    const posted = l.post < c || (l.post === c && ((when === 'pre' && seenPre) || (when === 'mid' && seenMid)));
    return posted ? s + l.amt : s;
  }, 0);
  for (let c = from; c <= to; c++) {
    out.push({ cycle: c, total: sum(c, true, false) }, { cycle: c, total: sum(c, true, true) });
  }
  return out;
}
const full = (from, to, amt) => { const r = []; for (let k = from; k <= to; k++) r.push({ k, amt, post: k + 1 }); return r; };
const seenOf = lots => lots.reduce((s, l) => { s[l.k] = 5; return s; }, {});
const ledger = (pts, seen, T, man, join, settled) => X.computePointsLedger_(pts, seen, T, man || {}, join === undefined ? 1 : join, settled);
const bal = (pts, r, T) => { const it = []; X.checkWindowBalance_(pts, r.history, r.statusMap, T, it); return it.length; };
const win = (r, a, b) => { const o = []; for (let k = a; k <= b; k++) o.push(X.pointsLedgerCell_(r, k)); return o.join(','); };

console.log('\n== сценарии');
{ // Позднее вливание за c5 пришло в c8: выпасть должно один раз, на границе c17.
  const lots = [{ k: 1, amt: 100, post: 2 }, { k: 5, amt: 360, post: 8 }], pts = snaps(lots, 1, 20), r = ledger(pts, seenOf(lots), 20);
  check(win(r, 5, 19) === '360' + ',0'.repeat(14) && !bal(pts, r, 20), 'перенесённые 360 не выпадают второй раз: ' + win(r, 5, 19));
}
{ // Бои в c3 были, очки ещё не проведены: прикидка не участвует в вычитании.
  const lots = full(1, 2, 200).concat([{ k: 14, amt: 50, post: 15 }]), pts = snaps(lots, 1, 16), r = ledger(pts, Object.assign(seenOf(lots), { 3: 4, 15: 9 }), 16);
  check(r.history[14] === 50 && r.history[15] === 135 && r.statusMap[15] === 'pending' && r.history[13] === 0 && r.history[3] === 0 && !bal(pts, r, 16),
    'pending не выпадает и показан отдельно: ' + win(r, 13, 15));
}
{ // Бой в текущем цикле доказал вход, а total не вырос: за прошлый цикл очков не было.
  const lots = full(1, 14, 200), pts = snaps(lots, 1, 16), seen = Object.assign(seenOf(lots), { 15: 1, 16: 9 });
  const wait = ledger(pts, seen, 16, {}, 1, false), done = ledger(pts, seen, 16, {}, 1, true);
  check(win(wait, 14, 15) === '200,15?' && wait.reviewItems.length === 1, 'бой свежее снимка — прикидка пока остаётся: ' + win(wait, 14, 15));
  check(win(done, 14, 15) === '200,0' && !done.reviewItems.length && !bal(pts, done, 16), 'бой учтён снимком — вместо прикидки ноль: ' + win(done, 14, 15));
  // Вливание всё же пришло позже: ноль не мешает ему встать на свой цикл.
  const late = pts.concat([{ cycle: 16, total: pts[pts.length - 1].total + 70 }]);
  check(win(ledger(late, seen, 16, {}, 1, true), 14, 15) === '200,70', 'очки пришли после нуля — встали на место');
}
{ // Непроведённых циклов с боями два: ждать входа может только последний.
  const lots = full(1, 12, 200), pts = snaps(lots, 1, 16), r = ledger(pts, Object.assign(seenOf(lots), { 13: 4, 15: 2 }), 16);
  check(win(r, 12, 15) === '200,0,0,30?', 'прикидка только у последнего сыгранного цикла: ' + win(r, 12, 15));
}
{ // Долгое отсутствие: прикидка держится, пока игрок не вернётся.
  const lots = full(1, 8, 200), pts = snaps(lots, 1, 18), r = ledger(pts, Object.assign(seenOf(lots), { 9: 6 }), 18, {}, 1, true);
  check(win(r, 8, 17) === '200,90?,0,0,0,0,0,0,0,0', 'игрока нет 8 циклов — прикидка на месте: ' + win(r, 8, 17));
}
{ // Вливание видно на странице не сразу после боя.
  const at = h => new Date(X.getCycleDates_(66).start.getTime() + h * 3600000), txt = d => d.toISOString().slice(0, 16).replace('T', ' ') + ' UTC';
  const settled = (snapH, battle) => { const s = []; s[vm.runInContext('SC.TS', X)] = at(snapH).toISOString(); s[vm.runInContext('SC.CYCLE', X)] = 66;
    try { return X.pointsLedgerSettled_({ snaps: [s], lastSeen: battle }); } catch (e) { return e; } };
  check(settled(5, txt(at(3))) === true && settled(4, txt(at(3))) === false && settled(2, txt(at(3))) === false, 'снимок должен быть не раньше двух часов после боя');
  check(settled(5, txt(at(-1))) === false && settled(5, '') === false && settled(5, '—') === false, 'бой прошлого цикла или без времени ничего не доказывает');
}
{ // Последний бой за 7 циклов до захода.
  const lots = [{ k: 1, amt: 90, post: 2 }, { k: 4, amt: 43, post: 11 }], pts = snaps(lots, 1, 12), r = ledger(pts, seenOf(lots), 12);
  check(win(r, 2, 11) === '0,0,43,0,0,0,0,0,0,0' && !r.reviewItems.length, 'адрес по бою дальше трёх циклов: ' + win(r, 2, 11));
}
{ // Боёв Replay нет: последний доказанный заход и пометка.
  const lots = [{ k: 1, amt: 90, post: 2 }, { k: 2, amt: 239, post: 5 }], pts = snaps(lots, 1, 6), r = ledger(pts, { 1: 5 }, 6);
  check(win(r, 1, 5) === '90,239~,0,0,0' && r.reviewItems.length === 1 && r.reviewItems[0].resolution === 'needs-game-data',
    'нет боёв — адрес предположительный: ' + win(r, 1, 5));
}
{ // Истинный адрес позже предположенного: на границе c14 ничего не выпало.
  const lots = [{ k: 1, amt: 90, post: 2 }, { k: 4, amt: 239, post: 5 }, { k: 13, amt: 10, post: 14 }], pts = snaps(lots, 1, 16);
  const early = ledger(pts.filter(s => s.cycle <= 13), { 1: 5 }, 13), r = ledger(pts, { 1: 5, 13: 2 }, 16);
  check(early.history[2] === 239 && r.history[2] === 0 && r.history[4] === 239 && !bal(pts, r, 16), 'не выпало в срок — адрес сдвинут позже: ' + win(r, 1, 5));
}
{ // Ряд начался с ненулевого total: заход не доказан, адрес взят последний, а выпало раньше.
  const lots = [{ k: 3, amt: 50, post: 4 }, { k: 5, amt: 80, post: 9 }, { k: 16, amt: 10, post: 17 }], pts = snaps(lots, 5, 18);
  const early = ledger(pts.filter(s => s.cycle <= 16), { 16: 2 }, 16, {}, 1), r = ledger(pts, { 16: 2 }, 18, {}, 1);
  check(early.history[8] === 80 && early.statusMap[8] === 'estimated' && r.history[5] === 80 && r.history[8] === 0 && !bal(pts, r, 18),
    'выпало раньше — адрес сдвинут назад: ' + win(early, 5, 8) + ' → ' + win(r, 5, 8));
}
{ // Боёв в Replay нет, адрес вписал офицер; падение на границе c14 это подтверждает.
  const lots = [{ k: 1, amt: 90, post: 2 }, { k: 2, amt: 239, post: 5 }, { k: 13, amt: 10, post: 14 }], pts = snaps(lots, 1, 16);
  const r = ledger(pts, { 1: 5, 13: 2 }, 16, { 2: 239 });
  check(r.history[2] === 239 && !r.notes.length && !bal(pts, r, 16), 'верная правка: без возражений и с балансом');
  const w = ledger(pts, { 1: 5, 13: 2 }, 16, { 2: 100 });
  check(w.notes.some(n => n.kind === 'manual-mismatch' && n.cycle === 2 && n.amt === -139), 'правка, которая спорит с падением, названа');
}
{ // Заход раньше первого снимка цикла и позже последнего.
  const lots = full(1, 14, 200).concat([{ k: 15, amt: 150, post: 16, when: 'pre' }, { k: 16, amt: 120, post: 17, when: 'late' }, { k: 17, amt: 130, post: 18 }]);
  const pts = snaps(lots, 1, 19), r = ledger(pts, seenOf(lots), 19);
  check(win(r, 14, 18) === '200,150,120,130,0' && !bal(pts, r, 19), 'заход на самой границе: ' + win(r, 14, 18));
}
{ // Бой до вступления очков полку не дал.
  const lots = [{ k: 6, amt: 70, post: 9 }], pts = snaps(lots, 5, 10), r = ledger(pts, { 3: 9, 4: 7 }, 10, {}, 5);
  check(r.history[3] === undefined && r.history[4] === undefined && r.history[5] + r.history[6] + r.history[7] + r.history[8] === 70, 'бои до вступления не считаются');
}
{ // Два цикла пришли одной суммой.
  const lots = [{ k: 1, amt: 50, post: 2 }, { k: 3, amt: 340, post: 5 }, { k: 4, amt: 360, post: 5 }], pts = snaps(lots, 1, 6), r = ledger(pts, seenOf(lots), 6);
  check(r.history[4] === 360 && r.history[3] === 340 && !bal(pts, r, 6), 'сумма больше 360 разложена с конца: ' + win(r, 1, 5));
}

console.log('\n== случайные игроки по модели игры');
function rng(seed) { return () => { seed = (seed * 1664525 + 1013904223) >>> 0; return seed / 4294967296; }; }
{
  const R = rng(20261224);
  let cells = 0, errors = 0, unbalanced = 0, runs = 0, nowErrors = 0;
  for (let i = 0; i < 150; i++) {
    const play = 0.3 + R() * 0.6, login = 0.4 + R() * 0.6, lots = [], seen = {};
    let wait = null;
    for (let c = 1; c <= 36; c++) {
      const enters = R() < login;
      if (enters && wait && wait.k > c - 12) lots.push({ k: wait.k, amt: wait.amt, post: c });
      if (enters) wait = null;
      // Бой требует входа, поэтому прошлые очки к нему уже проведены.
      if (enters && R() < play) { const amt = R() < 0.4 ? 360 : 1 + Math.floor(R() * 359); wait = { k: c, amt }; seen[c] = 1 + Math.floor(R() * 20); }
    }
    [15, 24, 36].forEach(T => {
      const pts = snaps(lots.filter(l => l.post <= T), 1, T), sn = {};
      Object.keys(seen).forEach(k => { if (+k <= T) sn[k] = seen[k]; });
      const r = ledger(pts, sn, T), old = X.computePointsFloorCeil_(pts, sn, T);
      for (let k = Math.max(1, T - 11); k < T; k++) {
        const l = lots.find(q => q.k === k && q.post <= T), t = l ? l.amt : 0;
        const val = q => (q.statusMap[k] === 'pending' ? 0 : q.history[k] || 0);
        cells++; if (val(r) !== t) errors++; if (val(old) !== t) nowErrors++;
      }
      runs++; if (bal(pts, r, T)) unbalanced++;
    });
  }
  check(errors === 0 && unbalanced === 0, 'Replay полный: ошибок ' + errors + ' из ' + cells + ' (прежний расчёт — ' + nowErrors + '), баланс не сошёлся ' + unbalanced + ' из ' + runs);
}

console.log('\n== числа не мигают: по одному снимку');
{
  const lots = full(1, 13, 200).concat([{ k: 14, amt: 360, post: 17 }, { k: 17, amt: 90, post: 18 }]), pts = snaps(lots, 1, 20), seen = seenOf(lots);
  const last = {}; let flips = 0;
  for (let i = 2; i <= pts.length; i++) {
    const T = pts[i - 1].cycle, sn = {}; Object.keys(seen).forEach(k => { if (+k <= T) sn[k] = 5; });
    const r = ledger(pts.slice(0, i), sn, T);
    for (let k = 1; k < T; k++) { const v = r.statusMap[k] === 'pending' ? 0 : r.history[k]; if (last[k] && last[k] !== v) flips++; last[k] = v; }
  }
  check(flips === 0, 'показанное число не меняется: ' + flips);
}

console.log('\n== сравнение в журнале');
{
  p.call('setup');
  const now = new Date(), cyc = X.getCycleNumber(now);
  vm.runInContext(`var L = { ss: SpreadsheetApp.getActiveSpreadsheet() };`, X);
  X.LR = [];
  const player = (nick, lots) => snaps(lots, cyc - 20, cyc).forEach((s, i) => X.LR.push([s.cycle, nick, s.total, i % 2]));
  // Kick: 360 пришли поздно, прежний расчёт отдаёт их ещё и последнему циклу.
  player('Kick', full(cyc - 20, cyc - 15, 360).concat([{ k: cyc - 13, amt: 360, post: cyc - 11 }, { k: cyc - 5, amt: 30, post: cyc - 4 }]));
  player('Same', full(cyc - 20, cyc - 1, 200));
  // Enter: бой прошлого цикла очков не дал, вход доказан боем текущего.
  // Fresh: то же, но бой слишком близко к снимку.
  ['Enter', 'Fresh'].forEach(n => { player(n, full(cyc - 20, cyc - 2, 200)); X.LR.push([cyc, n, 11 * 200 - 200, 5]); });
  vm.runInContext(`(function () {
    const sh = L.ss.getSheetByName(SHEETS.SNAPSHOTS);
    const rows = LR.map(function (x) {
      const r = new Array(SC_COLS).fill(''), at = new Date(getCycleDates_(x[0]).start.getTime() + (x[3] === 5 ? 10800 : x[3] ? 2000 : 1000) * 1000);
      r[SC.TS] = at.toISOString(); r[SC.CYCLE] = x[0]; r[SC.NICK] = x[1]; r[SC.TOTAL] = x[2]; r[SC.ROLE] = 'Private'; r[SC.JOIN] = '01.06.2026'; r[SC.RATING] = 0;
      return r;
    }).sort(function (a, b) { return a[SC.TS] < b[SC.TS] ? -1 : a[SC.TS] > b[SC.TS] ? 1 : 0; });
    sh.getRange(2, 1, rows.length, SC_COLS).setValues(rows);
    ensureActivityLogRows_(L.ss, ['Kick', 'Same', 'Enter', 'Fresh']);
    const al = L.ss.getSheetByName(SHEETS.ACTIVITY_LOG), c = getCycleNumber(new Date());
    al.getRange(2, 1, al.getLastRow() - 1, AL_COLS).getValues().forEach(function (r, i) {
      if (r[AL.NICK] === 'Enter' || r[AL.NICK] === 'Fresh') {
        al.getRange(i + 2, AL.SEEN + 1).setValue(new Date(getCycleDates_(c).start.getTime() + (r[AL.NICK] === 'Enter' ? 600000 : 7200000)).toISOString().slice(0, 16).replace('T', ' ') + ' UTC');
        const k = []; for (let j = c - 20; j <= c; j++) k.push(j + ':1');
        al.getRange(i + 2, AL.REPLAY_SEEN_CYCLES + 1).setValue(k.join('|'));
      }
      if (r[AL.NICK] === 'Kick') al.getRange(i + 2, AL.REPLAY_SEEN_CYCLES + 1).setValue([c - 20, c - 19, c - 18, c - 17, c - 16, c - 15, c - 13, c - 5].map(function (k) { return k + ':5'; }).join('|'));
    });
  })()`, X);
  const sheets = () => vm.runInContext(`JSON.stringify([SHEETS.ACTIVITY_LOG, SHEETS.POINTS_REVIEW, SHEETS.REPORT].map(function (n) {
    const s = L.ss.getSheetByName(n); return s && s.getLastRow() ? s.getDataRange().getValues() : null; }))`, X);
  const logs = p.gas.state.logs, strip = s => s.replace(/\d{4}-\d\d-\d\d[T ]\d\d:\d\d(:\d\d(\.\d+)?)?Z?|\d\d:\d\d(:\d\d)?/g, '');
  const keep = X.pointsLedgerShadow_;
  X.pointsLedgerShadow_ = () => {};
  vm.runInContext('recalcAllPoints_(true)', X);
  const without = strip(sheets());
  X.pointsLedgerShadow_ = keep;
  let at = logs.length;
  const ret = vm.runInContext('recalcAllPoints_(true)', X);
  let said = logs.slice(at).filter(l => /книга вливаний/.test(l));
  check(ret && ret.updatedCount === 4 && strip(sheets()) === without, 'листы с сравнением и без него одинаковы');
  const head = said.find(l => /сравнение: \{/.test(l)), sum = head ? JSON.parse(head.slice(head.indexOf('{'))) : {};
  check(sum.players === 4 && sum.errors === 0 && sum.cells === 44 && sum.balanceLedger === 0 && J(sum.kickOnlyLedger) === '["Kick"]' && !sum.kickOnlyNow.length, 'итог в журнале: ' + J(sum));
  check(sum.changed > 0 && said.some(l => /книга вливаний: Kick: /.test(l)) && !said.some(l => /: Same: /.test(l)),
    'отличия перечислены только у того, у кого они есть: ' + said.slice(1).join(' | '));

  check(said.some(l => /: Enter: .*15\?→0$/.test(l)), 'время боя доходит до книги с листа');
  check(!said.some(l => /: Fresh: /.test(l)), 'бой за час до снимка прикидку в журнале не снимает');

  X.computePointsLedger_ = () => { throw new Error('поломка'); };
  at = logs.length;
  const r2 = vm.runInContext('recalcAllPoints_(true)', X);
  said = logs.slice(at).filter(l => /книга вливаний/.test(l));
  check(r2 && r2.updatedCount === 4 && strip(sheets()) === without && said.some(l => /"errors":4/.test(l)), 'поломка книги пересчёт не срывает и видна в журнале');
}

console.log('\n' + (failed ? 'ПРОВАЛОВ: ' + failed : 'ВСЕ ПРОВЕРКИ ПРОШЛИ'));
process.exit(failed ? 1 : 0);
