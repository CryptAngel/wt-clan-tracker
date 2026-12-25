// Очки игрока: книга вливаний (сценарии, случайные игроки по модели игры, ручные
// правки) и её путь в листы — пересчёт, Report, карточка, ручной разбор. Код
// выхода 0 — всё прошло. LEDGER_SRC — папка с мутациями файлов src/.
'use strict';
const fs = require('fs');
const path = require('path');
const vm = require('vm');
const { load, projectFiles } = require('./harness');
const { styled } = require('./styled');

let failed = 0;
function check(cond, label) { console.log((cond ? '   ✅ ' : '   ❌ ') + label); if (!cond) failed++; }
const J = JSON.stringify;

const MUT = process.env.LEDGER_SRC ? fs.readdirSync(process.env.LEDGER_SRC) : [];
const p = load({ secrets: 'example', exclude: projectFiles().filter(f => /^wt_sqbreplay|^wt_vendor/.test(f)).concat(MUT) });
MUT.forEach(f => new vm.Script(fs.readFileSync(path.join(process.env.LEDGER_SRC, f), 'utf8'), { filename: f }).runInContext(p.ctx));
check(!p.loadErrors.length, 'загрузка ' + p.loadErrors.join('; '));
const X = p.ctx;
const SC = vm.runInContext('SC', X);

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
const ledger = (pts, seen, T, man, join, settled, rated) => X.computePointsLedger_(pts, seen, T, man || {}, join === undefined ? 1 : join, settled, rated);
const bal = (pts, r, T) => { const it = []; X.checkWindowBalance_(pts, r.history, r.statusMap, T, it); return it.length; };
// «15?» — не проведено, «ждёт» — бой был, очков неизвестно сколько, «31~» —
// адрес предположительный, «50!» — правка.
const cell = (r, k) => r.history[k] === undefined ? '—' : r.statusMap[k] === 'waiting' && r.history[k] === 0 ? 'ждёт'
  : r.history[k] + ({ pending: '?', estimated: '~', manual: '!' }[r.statusMap[k]] || '');
const win = (r, a, b) => { const o = []; for (let k = a; k <= b; k++) o.push(cell(r, k)); return o.join(','); };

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
  const row = (h, cycle, rating, join) => { const r = []; r[SC.TS] = at(h).toISOString(); r[SC.CYCLE] = cycle || 66; r[SC.RATING] = rating === undefined ? '' : rating; r[SC.JOIN] = join || '01.06.2026'; return r; };
  const settled = (hours, battle) => X.pointsLedgerSettled_({ snaps: [row(-3, 65)].concat(hours.map(h => row(h))), lastSeen: battle }, {});
  check(settled([1.5, 5], txt(at(3))) === true && settled([1.5, 4], txt(at(3))) === false && settled([1.5, 2], txt(at(3))) === false, 'снимок должен быть не раньше двух часов после боя');
  check(settled([1.5, 5], txt(at(-1))) === false && settled([1.5, 5], '') === false && settled([1.5, 5], '—') === false, 'бой прошлого цикла или без времени ничего не доказывает');
  // 25.12: граница 00:00, окно сдвинулось в 01:27, первый снимок в 01:31, бой в 00:42.
  check(settled([1.52, 22], txt(at(0.7))) === false && settled([1.52, 22], txt(at(1.6))) === true, 'бой до первого снимка цикла вход не доказывает, после — доказывает');

  const rated = rows => J(X.pointsLedgerRated_(rows)), one = h => J({ 66: at(h).getTime() });
  check(rated([row(1, 66, 100), row(5, 66, 120), row(9, 66, 130)]) === one(5), 'смена рейтинга внутри цикла — бой, время первой смены');
  check(rated([row(1, 66, 100), row(5, 66, 80)]) === one(5) && rated([row(1, 66, 0), row(5, 66, 30)]) === one(5), 'рейтинг упал или поднялся с нуля — тоже бой');
  check(rated([row(-2, 65, 100), row(1, 66, 120), row(5, 66, 120)]) === '{}', 'смена через границу цикла не считается');
  check(rated([row(1, 66, 1400), row(5, 66, 0), row(9, 66, 0)]) === '{}', 'обнуление не бой');
  check(rated([row(1, 66, 1400), row(5, 66, 0), row(9, 66, 1400)]) === '{}' && rated([row(1, 66, 1400), row(5, 66, 0), row(9, 66, 25)]) === one(9), 'нули на один снимок — не бой, новый счёт после сброса — бой');
  check(rated([row(1, 66, 100), row(5, 66, ''), row(9, 66, 'нет')]) === '{}' && rated([row(1, 66, 100), row(5, 66, ''), row(9, 66, 120)]) === one(9), 'пустой и нечисловой рейтинг пропускаются');
  check(rated([row(1, 66, 100), row(5, 66, 40, '25.12.2026')]) === '{}', 'другое членство не сравнивается');
  const viaRating = (h, last) => X.pointsLedgerSettled_({ snaps: [row(1, 66, 100), row(h, 66, 120), row(last, 66, 120)], lastSeen: '' }, X.pointsLedgerRated_([row(1, 66, 100), row(h, 66, 120)]));
  const rows = [row(-60, 64, 100), row(-30, 65, 100), row(1, 66, 100), row(5, 66, 120), row(9, 66, 120)].map(r => { r[SC.TOTAL] = 0; return r; });
  const upToCell = upTo => cell(X.computePlayerPoints_({ snaps: rows.slice(0, upTo), seen: { 65: 1 }, lastSeen: '', manual: {} }, 66), 65);
  check(upToCell(4) === '15?' && upToCell(5) === '0', 'смена рейтинга текущего цикла доходит до книги: ' + upToCell(4) + ' → ' + upToCell(5));
  check(viaRating(5, 7) === true && viaRating(5, 6.9) === false, 'рейтинг доказывает вход через те же два часа');
}
{ // Replay боёв не видел, но рейтинг полковых менялся.
  const lots = [{ k: 1, amt: 90, post: 2 }, { k: 4, amt: 31, post: 7 }], pts = snaps(lots, 1, 8);
  const without = ledger(pts, { 1: 5 }, 8), r = ledger(pts, { 1: 5 }, 8, {}, 1, false, { 4: 1 });
  check(win(without, 1, 7) === '90,31~,0,0,0,0,0' && win(r, 1, 7) === '90,0,0,31,0,0,0' && !r.reviewItems.length, 'адрес — цикл смены рейтинга: ' + win(without, 1, 7) + ' → ' + win(r, 1, 7));
  const early = ledger(pts, { 1: 5, 3: 2 }, 8, {}, 1, false, { 4: 1 });
  check(win(early, 1, 4) === '90,0,0,31', 'рейтинг свежее боя Replay — адрес по рейтингу');
}
{ // Рейтинг на границе: total не изменился, потому что 50 выпали и новые 50 пришли до первого снимка.
  const lots = [{ k: 1, amt: 90, post: 2 }, { k: 2, amt: 50, post: 4 }, { k: 13, amt: 50, post: 14, when: 'pre' }], pts = snaps(lots, 1, 14);
  const r = ledger(pts, { 1: 5 }, 14, {}, 1, false, { 13: 1 });
  check(r.history[2] === 50 && r.history[3] === 0 && r.history[13] === 50, 'играл по рейтингу — это новое вливание, а не переезд старого: ' + win(r, 1, 13));
}
{ // Слипшиеся 460: 360 за c3 и 100 за c5. Книга ставит их на c5 и c4 и исправляется по выпавшему.
  const lots = [{ k: 1, amt: 90, post: 2 }, { k: 3, amt: 360, post: 7 }, { k: 5, amt: 100, post: 7 }, { k: 15, amt: 10, post: 16 }], pts = snaps(lots, 1, 16);
  const r = ledger(pts, { 1: 5 }, 16, {}, 1, false, { 4: 1, 5: 1 });
  check(r.history[3] === 360 && r.history[5] === 100 && r.history[6] === 0, 'переезд — на цикл с боем по рейтингу: ' + win(r, 1, 6));
}
{ // Последний сыгранный цикл известен только по рейтингу, вливания нет.
  const lots = full(1, 12, 200), pts = snaps(lots, 1, 16), r = ledger(pts, seenOf(lots), 16, {}, 1, false, { 15: 1 });
  check(win(r, 12, 15) === '200,0,0,ждёт' && r.history[15] === 0 && !bal(pts, r, 16) && r.reviewItems.length === 1, 'ждёт входа, число не выдумано: ' + win(r, 12, 15));
  const big = full(1, 12, 200).concat([{ k: 13, amt: 360, post: 14 }]), rk = ledger(snaps(big, 1, 16), seenOf(big), 16, {}, 1, false, { 15: 1 });
  check(win(rk, 13, 15) === '360,0,ждёт' && rk.history[14] === 0 && rk.history[15] === 0, 'два нуля остаются двумя нулями');
  check(r.reviewItems[0].resolution === 'journal' && X.PR_IS_OPEN_('journal') === false, 'решения офицера «ждёт» не просит');
  check(win(ledger(pts, seenOf(lots), 16, {}, 1, true, { 15: 1, 16: 1 }), 14, 15) === '0,0', 'смена рейтинга в текущем цикле доказала вход — ноль');
  check(win(ledger(pts, Object.assign(seenOf(lots), { 13: 3 }), 16, {}, 1, false, { 15: 1 }), 12, 15) === '200,0,0,ждёт', 'более поздний цикл по рейтингу снимает прикидку у раннего');
}
{ // Рейтинг не двигает начало Replay: до него отсутствие боёв ничего не значит.
  // На границе c14 выпали 50 и до первого снимка пришли новые 50: total не изменился.
  const lots = [{ k: 1, amt: 90, post: 2 }, { k: 2, amt: 50, post: 4 }, { k: 13, amt: 50, post: 14, when: 'pre' }, { k: 16, amt: 10, post: 17 }], pts = snaps(lots, 1, 17);
  const a = ledger(pts, { 16: 2 }, 17), b = ledger(pts, { 16: 2 }, 17, {}, 1, false, { 1: 1 });
  check(a.history[2] === 50 && J(a.history) === J(b.history), 'начало Replay от рейтинга не сдвигается: ' + win(b, 1, 13));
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
{ // Страница показала вычитание на цикл позже: на границе казалось, что пришли новые 170.
  const pts = [{ cycle: 1, total: 0 }, { cycle: 1, total: 0 }, { cycle: 2, total: 0 }];
  for (let c = 2; c <= 13; c++) pts.push({ cycle: c, total: 170 });
  const seen = { 1: 4, 11: 2 }, a = ledger(pts, seen, 13), b = ledger(pts.concat([{ cycle: 14, total: 0 }]), seen, 14);
  check(win(a, 9, 12) === '0,0,170,0' && win(b, 9, 13) === '0,0,30?,0,0' && !bal(pts.concat([{ cycle: 14, total: 0 }]), b, 14), 'мнимое вливание снято, прикидка вернулась: ' + win(a, 9, 12) + ' → ' + win(b, 9, 13));
}
{ // Два цикла пришли одной суммой.
  const lots = [{ k: 1, amt: 50, post: 2 }, { k: 3, amt: 340, post: 5 }, { k: 4, amt: 360, post: 5 }], pts = snaps(lots, 1, 6), r = ledger(pts, seenOf(lots), 6);
  check(r.history[4] === 360 && r.history[3] === 340 && !bal(pts, r, 6), 'сумма больше 360 разложена с конца: ' + win(r, 1, 5));
}

console.log('\n== случайные игроки по модели игры');
function rng(seed) { return () => { seed = (seed * 1664525 + 1013904223) >>> 0; return seed / 4294967296; }; }
{
  const R = rng(20261224);
  let cells = 0, errors = 0, unbalanced = 0, runs = 0;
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
      const r = ledger(pts, sn, T);
      for (let k = Math.max(1, T - 11); k < T; k++) {
        const l = lots.find(q => q.k === k && q.post <= T), t = l ? l.amt : 0;
        const val = q => (q.statusMap[k] === 'pending' ? 0 : q.history[k] || 0);
        cells++; if (val(r) !== t) errors++;
      }
      runs++; if (bal(pts, r, T)) unbalanced++;
    });
  }
  check(errors === 0 && unbalanced === 0, 'Replay полный: ошибок ' + errors + ' из ' + cells + ', баланс не сошёлся ' + unbalanced + ' из ' + runs);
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

console.log('\n== ручные правки против вычитания');
const rowsOf = pts => pts.map((s, i) => { const r = new Array(vm.runInContext('SC_COLS', X)).fill('');
  r[SC.TS] = new Date(X.getCycleDates_(s.cycle).start.getTime() + (i % 2 ? 8 : 2) * 3600000).toISOString(); r[SC.CYCLE] = s.cycle; r[SC.TOTAL] = s.total; r[SC.JOIN] = '01.06.2026'; return r; });
const points = (pts, seen, T, manual) => X.computePlayerPoints_({ snaps: rowsOf(pts), seen, lastSeen: '', manual: manual || {} }, T);
const only = (r, a, b, but) => { const o = []; for (let k = a; k <= b; k++) if (k !== but) o.push(cell(r, k)); return o.join(); };
{
  const lots = full(1, 20, 200).filter(l => l.k !== 8 && l.k !== 19 && l.k !== 20).concat([{ k: 8, amt: 239, post: 9 }]).sort((a, b) => a.k - b.k);
  const pts = snaps(lots, 1, 22), seen = seenOf(lots), upTo = T => pts.filter(s => s.cycle <= T);
  // c8 = 239 по игре; падает на границе c20. Офицер вписал другое число.
  [100, 300, 0, 360].forEach(v => {
    const base = points(upTo(18), seen, 18), w = points(upTo(18), seen, 18, { 8: v }), bal18 = w.reviewItems.filter(i => i.scope === 'window');
    check(cell(w, 8) === v + '!' && only(w, 2, 17, 8) === only(base, 2, 17, 8), 'правка ' + v + ' вместо 239: остальные циклы на месте');
    check(bal18.length === 1 && bal18[0].deltaTotal === v - 239 && w.pointsLifetime === base.pointsLifetime - 239 + v, 'расхождение ровно на ошибку правки: ' + (bal18[0] || {}).deltaTotal);
    for (const T of [20, 21, 22]) {
      const a = points(upTo(T), seen, T), b = points(upTo(T), seen, T, { 8: v });
      check(only(b, T - 11, T - 1, 8) === only(a, T - 11, T - 1, 8) && !b.reviewItems.some(i => i.scope === 'window'), 'c8 вышел из окна к c' + T + ': лишних очков нет, баланс сошёлся');
    }
  });
  const ok = points(upTo(22), seen, 22, { 8: 239 });
  check(!ok.notes.length && !ok.reviewItems.some(i => i.scope === 'window') && ok.statusMap[8] === 'manual', 'верная правка: возражений нет');
}
{ // Офицер вписал c5 = 100, а игра провела 239. Боёв больше нигде нет: это очки c5.
  const lots = [{ k: 1, amt: 90, post: 2 }, { k: 5, amt: 239, post: 6 }, { k: 16, amt: 10, post: 17 }], pts = snaps(lots, 1, 18), upTo = T => pts.filter(s => s.cycle <= T);
  const early = points(upTo(16), { 1: 5, 5: 3, 16: 2 }, 16, { 5: 100 }), late = points(pts, { 1: 5, 5: 3, 16: 2 }, 18, { 5: 100 });
  check(win(early, 1, 5) === '90,0,0,0,100!' && early.reviewItems.filter(i => i.scope === 'window').map(i => i.deltaTotal).join() === '-139', 'чужому циклу разница не досталась, её видно в балансе: ' + win(early, 1, 5));
  check(!late.reviewItems.some(i => i.scope === 'window') && win(late, 7, 17) === '0,0,0,0,0,0,0,0,0,10,0', 'c5 выпал — баланс сошёлся');
  // Бои были и в c3: пока правка в силе, вливание стоит там предположительно.
  const seen = { 1: 5, 3: 1, 5: 3, 16: 2 }, a = points(upTo(14), seen, 14, { 5: 100 }), b = points(pts, seen, 18, { 5: 100 });
  check(win(a, 1, 5) === '90,0,239~,0,100!', 'есть другой цикл с боем — адрес предположительный: ' + win(a, 1, 5));
  check(win(b, 1, 5) === '90,0,0,0,100!' && !b.reviewItems.some(i => i.scope === 'window') && win(b, 7, 17) === '0,0,0,0,0,0,0,0,0,10,0', 'выпало не из c3 — догадка снята, лишних очков нет: ' + win(b, 1, 17));
  check(!b.notes.some(n => n.kind === 'extra-drop'), 'падение c5 объяснено измеренной суммой');
  // То же, но на границе c15, где догадка снимается, пришли и новые очки.
  const more = lots.concat([{ k: 13, amt: 40, post: 15, when: 'pre' }]), d = points(snaps(more, 1, 18), Object.assign({ 13: 2 }, seen), 18, { 5: 100 });
  check(win(d, 7, 17) === '0,0,0,0,0,0,40,0,0,10,0' && !d.reviewItems.some(i => i.scope === 'window'), 'новое вливание отделено от спорного: ' + win(d, 7, 17));
}
{ // Боёв нет, заход не доказан: вливание c6 книга отнесла к c8, офицер вписал в c6 другое число.
  const lots = [{ k: 3, amt: 50, post: 4 }, { k: 6, amt: 80, post: 9 }, { k: 16, amt: 10, post: 17 }], pts = snaps(lots, 5, 18);
  const a = points(pts.filter(s => s.cycle <= 16), { 16: 2 }, 16, { 6: 30 }), b = points(pts, { 16: 2 }, 18, { 6: 30 });
  check(a.history[8] === 80 && b.history[8] === 0 && !b.reviewItems.some(i => i.scope === 'window'), 'выпало из цикла с правкой — чужой адрес снят: ' + win(a, 5, 8) + ' → ' + win(b, 5, 8));
}
[true, false].forEach(battle => { // Офицер подтвердил ноль за отпуск; на границе c20 выпали 360 за c8 и пришли новые 360.
  const lots = full(1, 7, 360).concat([{ k: 8, amt: 360, post: 14 }], full(14, 18, 360), [{ k: 19, amt: 360, post: 20, when: 'pre' }]), pts = snaps(lots, 1, 20), seen = Object.assign(seenOf(lots), { 20: 5 });
  if (!battle) delete seen[8];
  const r = points(pts, seen, 20, { 12: 0 }), want = '0,0,0,0!,0,360,360,360,360,360,360';
  check(win(r, 9, 19) === want && (!battle || r.statusMap[8] === 'ok') && !r.reviewItems.some(i => i.scope === 'window'), 'верный ноль офицера не сдвигает очки' + (battle ? '' : ', даже если боя c8 Replay не видел') + ': ' + win(r, 8, 19));
});
{ // Бой c3 дал ноль, офицер это подтвердил; вливание c5 от этого не сомнительно.
  const lots = [{ k: 1, amt: 90, post: 2 }, { k: 5, amt: 239, post: 6 }], r = points(snaps(lots, 1, 7), { 1: 5, 3: 1, 5: 3 }, 7, { 3: 0 });
  check(win(r, 1, 6) === '90,0,0!,0,239,0' && !r.reviewItems.length, 'правка на более раннем бою адрес не трогает: ' + win(r, 1, 6));
}
[360, 200, 1].forEach(amt => { // Вычитание c1 = 360 страница показала на цикл позже, вместе с ним пришло новое вливание.
  const lots = [{ k: 1, amt: 360, post: 2 }, { k: 2, amt: 40, post: 3 }, { k: 12, amt, post: 13, when: 'pre' }], pts = snaps(lots, 1, 14), seen = seenOf(lots);
  pts.forEach(s => { if (s.cycle === 13) s.total += 360; });
  const b = points(pts, seen, 14), m = points(pts, seen, 14, { 12: amt === 200 ? 200 : 7 });
  check(win(b, 3, 13) === '0,0,0,0,0,0,0,0,0,' + amt + ',0' && !b.reviewItems.length, 'позднее вычитание отделено от вливания ' + amt + ': ' + win(b, 3, 13));
  check(only(m, 3, 13, 12) === '0,0,0,0,0,0,0,0,0,0' && m.reviewItems.map(i => i.deltaTotal).join() === (amt === 200 ? '' : String(7 - amt)), 'то же с правкой c12: ' + win(m, 3, 13));
});
{ // Лишнее падение, не равное прошлому вычитанию, вливание не снимает.
  const lots = [{ k: 1, amt: 300, post: 2 }, { k: 12, amt: 90, post: 13, when: 'pre' }], pts = snaps(lots, 1, 14);
  pts.forEach(s => { if (s.cycle === 14) s.total = 40; });
  const r = points(pts, seenOf(lots), 14);
  check(r.history[12] === 90 && r.notes.some(n => n.kind === 'extra-drop') && r.reviewItems.some(i => i.scope === 'window'), 'необъяснённое падение остаётся видимым');
}
{ // Цикл с правкой в Review не спрашивает: и прикидку, и предположительный адрес.
  const lots = full(1, 12, 200), pts = snaps(lots, 1, 16), seen = Object.assign(seenOf(lots), { 15: 3 });
  const a = points(pts, seen, 16), b = points(pts, seen, 16, { 15: 0 });
  check(a.reviewItems.map(i => i.cycle + i.status).join() === '15pending' && !b.reviewItems.length, 'принятый офицером цикл из Review уходит');
}
[0, 25].forEach(add => { // Завышенная правка цикла до начала снимков; боёв после неё нет.
  const lots = full(1, 6, 200).concat(add ? [{ k: 13, amt: add, post: 14 }] : []), r = points(snaps(lots, 5, 14), add ? { 5: 1, 6: 1, 13: 1 } : { 5: 1, 6: 1 }, 14, { 2: 300 });
  check([7, 8, 9, 10, 11, 12].every(k => r.history[k] === 0) && r.history[13] === add && r.notes.some(n => n.kind === 'manual-mismatch'), 'лишние 100 правки не стали новым вливанием: ' + win(r, 5, 13));
});
{ // Сводная строка окна не прячется за правкой последнего цикла.
  const pts = snaps(full(1, 14, 200), 1, 15), r = points(pts, seenOf(full(1, 14, 200)), 15, { 14: 50 });
  check(r.reviewItems.length === 1 && r.reviewItems[0].deltaTotal === -150, 'правка последнего цикла спорит с total — это видно');
  const one = X.computePlayerPoints_({ snaps: rowsOf(pts).slice(0, 1), seen: {}, lastSeen: '', manual: { 5: 9 } }, 15), none = X.computePlayerPoints_({ snaps: [], seen: {}, lastSeen: '', manual: {} }, 15);
  check(one.status === 'pending' && J(one.history) === '{"5":9}' && one.statusMap[5] === 'manual' && J(none.history) === '{}', 'меньше двух снимков — только правки, без падения');
}
{ // Бой есть, вливание пришло до первого снимка на той же границе, где офицер неправ в большую сторону.
  const lots = full(1, 12, 200).concat([{ k: 16, amt: 70, post: 17, when: 'pre' }]).map(l => l.k === 5 ? Object.assign({}, l, { amt: 239 }) : l), pts = snaps(lots, 1, 17), r = points(pts, seenOf(lots), 17, { 5: 300 });
  check(cell(r, 16) === '70', 'настоящее вливание на границе правкой не съедено: ' + win(r, 12, 16));
}
{ // Правки, совпавшие с игрой, у случайных игроков ничего не портят, и их уход из окна — тоже.
  const R = rng(20261225); let wrong = 0, bad = 0, n = 0;
  for (let i = 0; i < 120; i++) {
    const lots = [], seen = {}; let wait = null;
    for (let c = 1; c <= 30; c++) {
      const enters = R() < 0.75;
      if (enters && wait && wait.k > c - 12) lots.push({ k: wait.k, amt: wait.amt, post: c });
      if (enters) wait = null;
      if (enters && R() < 0.7) { wait = { k: c, amt: R() < 0.4 ? 360 : 1 + Math.floor(R() * 359) }; seen[c] = 3; }
    }
    [16, 23, 30].forEach(T => {
      const pts = snaps(lots.filter(l => l.post <= T), 1, T), sn = {}; Object.keys(seen).forEach(k => { if (+k <= T) sn[k] = 3; });
      const real = k => { const l = lots.find(q => q.k === k && q.post <= T); return l ? l.amt : 0; };
      const man = {}; [T - 3, T - 8, T - 12].forEach(k => { man[k] = real(k); });
      const lie = T - 13 >= 1 ? T - 13 : null; if (lie) man[lie] = Math.floor(R() * 361);
      const r = points(pts, sn, T, man);
      n++; if (r.reviewItems.some(x => x.scope === 'window')) bad++;
      for (let k = T - 11; k < T; k++) if ((r.statusMap[k] === 'pending' ? 0 : r.history[k] || 0) !== real(k)) wrong++;
    });
  }
  check(!wrong && !bad, 'случайные игроки с верными правками и одной неверной, уже выпавшей: ошибок ' + wrong + ', баланс не сошёлся ' + bad + ' из ' + n);
}

console.log('\n== один расчёт для таблицы, карточки и разбора');
{
  p.call('setup');
  vm.runInContext('WT_MODULE_ON_ = null; Charts = new Proxy({}, { get: () => new Proxy({}, { get: () => 1 }) });', X);
  const now = new Date(), cyc = X.getCycleNumber(now);
  vm.runInContext(`var L = { ss: SpreadsheetApp.getActiveSpreadsheet() };`, X);
  X.LR = [];
  const player = (nick, lots, from) => snaps(lots, from || cyc - 20, cyc).forEach((s, i) => X.LR.push([s.cycle, nick, s.total, i % 2]));
  player('Kick', full(cyc - 20, cyc - 15, 360).concat([{ k: cyc - 13, amt: 360, post: cyc - 11 }, { k: cyc - 5, amt: 30, post: cyc - 4 }]));
  player('Same', full(cyc - 20, cyc - 1, 200));
  // Enter: бой прошлого цикла очков не дал, вход доказан боем текущего. Fresh: то же,
  // но бой слишком близко к снимку. Early: бой до первого снимка цикла. Rate: в
  // прошлом цикле менялся только рейтинг. Newbie: то же у новичка.
  player('Rate', full(cyc - 20, cyc - 2, 200));
  ['Enter', 'Fresh', 'Early'].forEach(n => player(n, full(cyc - 20, cyc - 2, 200)));
  player('Newbie', [], cyc - 1);
  // Back: ушёл с полным окном и вернулся 4 цикла назад с нуля.
  snaps(full(cyc - 20, cyc - 6, 300), cyc - 20, cyc - 6).forEach((s, i) => X.LR.push([s.cycle, 'Back', s.total, i % 2]));
  snaps([{ k: cyc - 3, amt: 77, post: cyc - 2 }], cyc - 4, cyc).forEach((s, i) => X.LR.push([s.cycle, 'Back', s.total, i % 2]));
  const NICKS = ['Kick', 'Same', 'Enter', 'Fresh', 'Early', 'Rate', 'Newbie', 'Back']; X.NICKS = NICKS;
  NICKS.forEach(n => X.LR.push([cyc, n, X.LR.filter(r => r[1] === n).pop()[2], 5]));   // общий последний снимок
  vm.runInContext(`(function () {
    const sh = L.ss.getSheetByName(SHEETS.SNAPSHOTS), c0 = getCycleNumber(new Date());
    const rows = LR.map(function (x) {
      const r = new Array(SC_COLS).fill(''), at = new Date(getCycleDates_(x[0]).start.getTime() + (x[3] === 5 ? 10800 : x[3] ? 2000 : 1000) * 1000);
      r[SC.TS] = at.toISOString(); r[SC.CYCLE] = x[0]; r[SC.NICK] = x[1]; r[SC.TOTAL] = x[2]; r[SC.ROLE] = 'Private'; r[SC.JOIN] = '01.06.2026';
      r[SC.RATING] = (x[1] === 'Rate' || x[1] === 'Newbie') && (x[0] > c0 - 1 || (x[0] === c0 - 1 && x[3])) ? 40 : 0;
      return r;
    }).sort(function (a, b) { return a[SC.TS] < b[SC.TS] ? -1 : a[SC.TS] > b[SC.TS] ? 1 : 0; });
    sh.getRange(2, 1, rows.length, SC_COLS).setValues(rows);
    const gone = new Array(AA_COLS).fill(''); gone[AA.NICK] = 'Back'; gone[AA.LEFT_CYCLE] = c0 - 6;
    gone[AA.LAST_TS] = new Date(getCycleDates_(c0 - 6).start.getTime() + 2000000).toISOString();
    L.ss.getSheetByName(SHEETS.ALUMNI).getRange(2, 1, 1, AA_COLS).setValues([gone]);
    ensureActivityLogRows_(L.ss, NICKS);
    const al = L.ss.getSheetByName(SHEETS.ACTIVITY_LOG), c = getCycleNumber(new Date());
    al.getRange(2, 1, al.getLastRow() - 1, AL_COLS).getValues().forEach(function (r, i) {
      const seenAt = { Enter: 2400000, Fresh: 7200000, Early: 600000 }[r[AL.NICK]];
      if (seenAt) {
        al.getRange(i + 2, AL.SEEN + 1).setValue(new Date(getCycleDates_(c).start.getTime() + seenAt).toISOString().slice(0, 16).replace('T', ' ') + ' UTC');
        const k = []; for (let j = c - 20; j <= c; j++) k.push(j + ':1');
        al.getRange(i + 2, AL.REPLAY_SEEN_CYCLES + 1).setValue(k.join('|'));
      }
      if (r[AL.NICK] === 'Kick') al.getRange(i + 2, AL.REPLAY_SEEN_CYCLES + 1).setValue([c - 20, c - 19, c - 18, c - 17, c - 16, c - 15, c - 13, c - 5].map(function (k) { return k + ':5'; }).join('|'));
    });
  })()`, X);
  const AL = vm.runInContext('AL', X), run = code => vm.runInContext(code, X), logs = p.gas.state.logs;
  const al = () => { const m = {}; run('L.ss.getSheetByName(SHEETS.ACTIVITY_LOG).getDataRange().getValues()').forEach(r => { m[r[AL.NICK]] = r; }); return m; };
  const asRes = r => ({ history: X.decodePointsHistory_(r[AL.POINTS_HISTORY]), statusMap: X.decodeCycleStatus_(r[AL.POINTS_CYCLE_STATUS]) });
  const last = (n, k) => cell(asRes(al()[n]), cyc - (k || 1));
  const setCell = (n, col, v) => { X.SC_ = [n, col, v]; run(`(function () { const s = L.ss.getSheetByName(SHEETS.ACTIVITY_LOG), v = s.getDataRange().getValues();
    v.forEach(function (r, i) { if (r[AL.NICK] === SC_[0]) s.getRange(i + 1, SC_[1] + 1).setNumberFormat('@').setValue(SC_[2]); }); })()`); };
  const ret = run('recalcAllPoints_(true)');
  check(ret && ret.updatedCount === 8 && !ret.failed.length, 'посчитаны все: ' + J(ret));
  check(last('Kick') === '0' && last('Kick', 2) === '0' && last('Same') === '200', 'позднее вливание второй раз не засчитано: ' + win(asRes(al().Kick), cyc - 13, cyc - 1));
  check(last('Enter') === '0' && last('Fresh') === '15?' && last('Early') === '15?', 'last_seen доходит из листа до книги: ' + [last('Enter'), last('Fresh'), last('Early')]);
  check(last('Rate') === 'ждёт', 'рейтинг доходит из листа до книги: ' + last('Rate'));
  check(win(asRes(al().Back), cyc - 4, cyc - 1) === '0,77~,0,0' && last('Back', 7) === '—', 'вернувшийся — только новое членство: ' + win(asRes(al().Back), cyc - 8, cyc - 1));
  const legacy = al().Same;
  check(legacy[AL.LAST_PROC_CYCLE] === cyc - 1 && legacy[AL.LAST_PROC_TOTAL] === 2200 && legacy[AL.START_CYCLE] === cyc - 20 && legacy[AL.INITIAL_TOTAL] === 0 &&
        legacy[AL.CYCLES_LIFETIME] === 20 && legacy[AL.POINTS_LIFETIME] === 4000 && legacy[AL.POINTS_STATUS] === 'ok', 'служебные колонки заполнены');
  check(al().Enter[AL.LAST_PROC_TOTAL] === 2000 && al().Back[AL.POINTS_STATUS] === 'estimated' && al().Back[AL.START_CYCLE] === cyc - 4, 'total — следующего цикла, есть предположительный адрес — статус estimated');

  // Report
  const rep = p.gas.state.ss._sheets['📊 Report'], S = styled(rep);
  run('rebuildReport_(L.ss)');
  const rv = rep.getRange(1, 1, 200, 16).getValues(), kickAt = rv.findIndex(r => /^🚨/.test(r[0]));
  const rowOf = (n, kick) => rv.findIndex((r, i) => String(r[3]) === n && (kick ? i > kickAt : i < kickAt));
  const rate = rowOf('Rate');
  check(rv[rate][10] === 0 && S.cell(rate + 1, 11).numberFormat === '0"⏳"' && S.cell(rowOf('Same') + 1, 11).numberFormat === '0', 'Report: в ячейке число 0 с пометкой ⏳, у соседей пометки нет');
  check(rowOf('Newbie', true) > 0 && /обычных боёв нет, полковые есть/.test(rv[rowOf('Newbie', true)][15]) && rv[rowOf('Newbie', true)][10] === '0⏳', 'новичок со «ждёт» остаётся в кик-листе: ' + rv[rowOf('Newbie', true)][15]);
  check(rowOf('Kick', true) > 0 && rowOf('Rate', true) < 0, 'два нуля — в кик-листе');
  check(!/мнимые/.test(rv[kickAt][0]), '«ждёт» мнимым числом не считается');

  // Карточка без кэша обязана дать то же, что таблица.
  const card = n => { X.CN = n; run('updatePlayerDetail_(CN)'); const m = {}; run('L.ss.getSheetByName(SHEETS.DETAIL).getDataRange().getValues()').forEach(r => { const q = String(r[0]).match(/^#(\d+)$/); if (q) m[q[1]] = r; }); return m; };
  const table = al(); let off = [];
  NICKS.forEach(n => {
    const keep = [table[n][AL.POINTS_HISTORY], table[n][AL.POINTS_CYCLE_STATUS]], want = asRes(table[n]), cached = card(n);
    setCell(n, AL.POINTS_HISTORY, ''); setCell(n, AL.POINTS_CYCLE_STATUS, '');
    const fresh = card(n);
    setCell(n, AL.POINTS_HISTORY, keep[0]); setCell(n, AL.POINTS_CYCLE_STATUS, keep[1]);
    Object.keys(want.history).forEach(c => { if (+c === cyc || !fresh[c]) return; if (J(fresh[c]) !== J(cached[c]) || parseInt(String(fresh[c][3]).replace('≈', '')) !== want.history[c]) off.push(n + ' c' + c + ': ' + fresh[c].join('|') + ' / ' + cached[c].join('|')); });
  });
  check(!off.length, 'карточка с кэшем и без кэша равна таблице: ' + off.slice(0, 4));
  check(card('Rate')[cyc - 1][5] === '⏳ ждёт очков' && card('Rate')[cyc - 1][3] === 0, 'карточка: ' + card('Rate')[cyc - 1].join(' | '));
  check(!logs.some(l => /пересчёт истории по снимкам не удался/.test(l)), 'карточка считается без сбоев');
  const back = card('Back');
  check(Object.keys(back).filter(c => +c < cyc - 4).every(c => /до возвращения/.test(back[c][5])), 'карточка вернувшегося: прошлое членство не смешано');

  // Ручной разбор видит те же числа.
  run('MANUAL_NICKS_ = null'); X.AUD = NICKS;
  let at = logs.length;
  const src = X.auditPlayersDeep.toString().replace('MANUAL_NICKS;', 'AUD;');
  run('(' + src + ')()');
  const aud = logs.slice(at);
  check(aud.filter(l => /Свежий пересчёт \(/.test(l)).length === 8 && !aud.some(l => /РАСХОЖДЕНИЕ/.test(l)), 'auditPlayersDeep: расхождений с таблицей нет');
  at = logs.length; run('validateReviewPlan()');
  check(logs.slice(at).some(l => /всего строк Review/.test(l)), 'validateReviewPlan отрабатывает: ' + logs.slice(at).find(l => /закрывается/.test(l)));

  // Правка офицера переживает пересчёт.
  X.mfxApply('Same', cyc - 3, 111); run('recalcAllPoints_(true)');
  check(last('Same', 3) === '111!' && last('Same', 2) === '200' && last('Same', 4) === '200', 'правка главнее книги, соседние циклы целы');

  // Сбой на одном игроке.
  const before = al();
  const realPts = X.computePlayerPoints_;
  X.computePlayerPoints_ = function (x, c) { if (x.snaps[0][SC.NICK] === 'Kick') throw new Error('поломка'); return realPts(x, c); };
  at = logs.length;
  const r2 = run('recalcAllPoints_(true)'), after = al();
  check(r2.updatedCount === 7 && J(r2.failed) === '["Kick"]' && J(after.Kick) === J(before.Kick) && J(after.Same) === J(before.Same), 'сбой на одном: его строка прежняя, остальные посчитаны');
  check(logs.slice(at).some(l => /Kick не посчитан, оставлены прежние значения: Error: поломка/.test(l)), 'сбой записан в журнал');
  check(run("L.ss.getSheetByName(SHEETS.POINTS_REVIEW).getDataRange().getValues()").some(r => r[0] === 'Kick' && /не посчитаны \(сбой\)/.test(r[3])), 'и виден в Points Review');
  X.computePlayerPoints_ = () => { throw new Error('поломка'); };
  const r3 = run('recalcAllPoints_(true)');
  check(r3.updatedCount === 0 && r3.failed.length === 8 && J(al()) === J(after), 'сбой у всех: ни одно значение не потеряно');
}

console.log('\n' + (failed ? 'ПРОВАЛОВ: ' + failed : 'ВСЕ ПРОВЕРКИ ПРОШЛИ'));
process.exit(failed ? 1 : 0);
