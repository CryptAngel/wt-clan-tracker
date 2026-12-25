// Новый расчёт очков «книга вливаний»: пока только сравнивается с основным в журнале.
// В листы не пишет; план переключения — docs/knowledge.md §4.

// Одно вливание = одна запись (лот): сумма, цикл появления, диапазон возможных
// адресов. Очки цикла — это лоты по его адресу. Вычитание на границе C обязано
// забрать лот цикла C-12 (в коде e = C-1-N); если забрало другое — адрес неверен.
//   manual    — {цикл: очки} офицера: участвует в вычитании и выборе адреса;
//   joinCycle — цикл вступления: более ранние бои полку очков не дали;
//   settled   — total последнего снимка уже учитывает вход, который доказан
//               боями последнего цикла (pointsLedgerSettled_);
//   rated     — {цикл: мс} из pointsLedgerRated_: бой полковых, даже если
//               Replay его не видел.
function computePointsLedger_(playerSnaps, replaySeen, currentCycle, manual, joinCycle, settled, rated) {
  const N = POINTS_HISTORY_CYCLES, MAX = CONFIG.MAX_PER_CYCLE;
  const fc = buildFloorCeil_(playerSnaps);
  const cycles = Object.keys(fc).map(Number).filter(function (c) { return c <= currentCycle; })
    .sort(function (a, b) { return a - b; });
  const seen = replaySeen || {}, sqb = rated || {}, man = manual || {}, join = joinCycle || 0;
  const lots = [], notes = [];
  const out = { history: {}, statusMap: {}, methodMap: {}, reviewItems: [], lots: lots, notes: notes };
  if (!cycles.length) return out;

  const first = cycles[0];
  let opening = fc[first].floor;             // набрано до наблюдений: сумма есть, адресов нет
  let login = Math.max(first - 1, join);     // последний доказанный заход
  let proven = opening === 0 && join >= first - 1;
  // Только по Replay: рейтинг ловит одни полковые и не доказывает, что Replay уже вёлся.
  const replayFrom = Object.keys(seen).map(Number).filter(function (k) { return seen[k] > 0; })
    .reduce(function (a, b) { return Math.min(a, b); }, Infinity);

  function fought(k) { return seen[k] > 0 || !!sqb[k]; }
  function at(k) { return lots.filter(function (l) { return l.k === k; })[0] || null; }
  function due(k) { return man[k] !== undefined ? man[k] : (at(k) || { amt: 0 }).amt; }
  function note(kind, cycle, extra) { notes.push(Object.assign({ kind: kind, cycle: cycle }, extra)); }

  // Адрес: последний цикл с доказанным заходом — бой (Replay или рейтинг
  // полковых) либо прошлое вливание. Будь заход позже, он сам провёл бы эти очки.
  function address(lo, hi, amt) {
    const ok = [];
    for (let k = hi; k >= lo; k--) if (!at(k) && (man[k] === undefined || man[k] === amt)) ok.push(k);
    if (!ok.length) return null;
    const exact = ok.filter(function (k) { return man[k] === amt; })[0];
    if (exact !== undefined) return { k: exact, sure: true };
    const played = ok.filter(fought)[0];
    if (played !== undefined) return { k: played, sure: true };
    return { k: proven ? ok[ok.length - 1] : ok[0], sure: ok.length === 1 };
  }

  function post(total, c, hi, how) {
    const lo = Math.min(login, hi);
    if (how === 'flat' && fc[c].ceil >= N * MAX) how = 'cap';     // на потолке ответ один
    if (total > MAX) proven = false;                               // слиплось: заполняем с конца
    let rest = total, top = hi;
    while (rest > 0) {
      const amt = Math.min(MAX, rest), a = address(lo, top, amt);
      if (!a) break;
      lots.push({ k: a.k, amt: amt, post: c, lo: lo, hi: hi, how: how, sure: a.sure && total <= MAX, split: total > MAX });
      rest -= amt; top = a.k - 1;
    }
    if (total > MAX) note('collapse', hi, { amt: total, lost: rest });
    login = c; proven = true;
  }

  function boundary(c, p, J) {
    const e = c - 1 - N, B = fc[c].floor - fc[p].ceil;
    let d = 0, unknown = false;
    for (let k = p - N; k <= e; k++) {
      d += due(k);
      if (k < first && opening > 0 && man[k] === undefined) unknown = true;
    }
    let r = B + d;                           // 0 — граница объяснена целиком
    if (unknown || c - p > 1) {
      // Сколько выпало — неизвестно: r лишь нижняя граница вливания.
      const flatCap = J === 0 && fc[c].ceil >= N * MAX;
      if (flatCap) { post(MAX, c, c - 1, 'flat'); opening = Math.max(0, opening - (MAX - r)); }
      else {
        if (r > 0) post(r, c, c - 1, 'flat'); else opening = Math.max(0, opening + r);
        if (J === 0) note(c - p > 1 ? 'gap' : 'unknown-drop', c - 1, { amt: r });
      }
      return;
    }
    if (r !== 0 && J > 0 && man[e] !== undefined) {   // измерение спорит с офицером
      note('manual-mismatch', e, { amt: r }); return;
    }
    if (r < 0) {                             // выпало больше: чужой адрес вскрылся
      const l = lots.filter(function (l) { return !l.sure && l.k > e && l.lo <= e && l.amt === -r; })[0];
      if (l) { note('moved', e, { from: l.k, amt: l.amt }); l.k = e; l.sure = true; }
      else note('extra-drop', e, { amt: r });
      return;
    }
    const l = at(e);
    if (r === 0) { if (l) l.sure = true; return; }

    // Выпало меньше: лот лежал не в e, либо игрок зашёл до первого снимка.
    let played = c - 1 < replayFrom;         // Replay ещё не вёлся — улик нет
    for (let k = Math.max(login, e + 1); k < c; k++) if (fought(k)) played = true;
    if (l && !l.sure && (l.amt === r || (J === 0 && l.amt < r)) && (J > 0 || !played || r > MAX)) {
      let to = null;
      for (let k = l.hi; k > e; k--) if (!at(k) && (to === null || (fought(k) && !fought(to)))) to = k;
      if (to !== null) {
        note('later', to, { from: e, amt: l.amt });
        l.k = to; l.lo = e + 1; l.sure = l.lo === l.hi; r -= l.amt;
      }
    }
    if (r === 0) return;
    if (J === 0) { post(r, c, c - 1, 'flat'); return; }
    const twoSeen = fc[p].ceil > fc[p].floor;   // вливание бывает одно за цикл
    if (!twoSeen && (!l || l.sure)) { post(r, p, p - 1, 'late'); return; }
    note('less-drop', e, { amt: r });           // чистое измерение: верим падению
    if (l) l.amt -= r;
  }

  cycles.forEach(function (c, i) {
    const J = fc[c].ceil - fc[c].floor;
    if (i) boundary(c, cycles[i - 1], J);
    if (J > 0) post(J, c, c - 1, 'fc');
  });

  // ── Книга → очки ──
  const end = cycles[cycles.length - 1];
  const recent = function (k) { return k < currentCycle && currentCycle - k <= N; };
  for (let k = first; k < end; k++) { out.history[k] = 0; out.statusMap[k] = PS_OK; out.methodMap[k] = 'none'; }
  lots.forEach(function (l) {
    out.history[l.k] = l.amt;
    out.statusMap[l.k] = l.sure ? PS_OK : PS_ESTIMATED;
    out.methodMap[l.k] = l.how + (l.post - 1 === l.k ? '' : '←' + (l.post - 1));
    if (!l.sure && !l.split && (recent(l.k) || recent(l.hi))) out.reviewItems.push({
      cycle: l.k, status: PS_ESTIMATED, deltaTotal: l.amt, suggested: l.amt, replayConfirmed: false,
      reason: 'Адрес предположительный: вливание ' + l.amt + ' пришло в цикле ' + l.post +
              ', принадлежит одному из циклов ' + l.lo + '–' + l.hi + ', боёв там не видно.',
      resolution: 'needs-game-data' });
  });
  // Не проведено: бои после последнего вливания есть, самого вливания ещё нет.
  // Ждать входа может только последний сыгранный цикл: любой более поздний бой
  // сам доказывает вход, и раз total не вырос — за прежний цикл очков не было.
  let entered = 0;
  for (let k = first; k <= end; k++) if (fought(k) && (k < end || settled)) entered = k;
  for (let k = Math.max(login, first); k < end; k++) {
    if (!fought(k) || out.history[k]) continue;
    if (k < entered) { out.methodMap[k] = 'entered'; continue; }
    // Рейтинг говорит, что бой был, но не сколько их: прикидывать не от чего.
    if (!(seen[k] > 0)) {
      out.statusMap[k] = PS_PENDING; out.methodMap[k] = 'waiting';
      if (recent(k)) out.reviewItems.push({
        cycle: k, status: PS_PENDING, deltaTotal: 0, suggested: '', replayConfirmed: false,
        reason: 'Ждёт входа: рейтинг полковых менялся, значит бой был, но вливания ещё не было. Сколько очков — неизвестно.' });
      continue;
    }
    out.history[k] = Math.min(MAX, seen[k] * PENDING_PTS_PER_BATTLE);
    out.statusMap[k] = PS_PENDING; out.methodMap[k] = 'pending';
    if (recent(k)) out.reviewItems.push({
      cycle: k, status: PS_PENDING, deltaTotal: 0, suggested: out.history[k], replayConfirmed: true,
      reason: 'Не проведено: Replay подтверждает ' + seen[k] + ' боёв, но вливания ещё не было.' });
  }
  notes.forEach(function (n) {
    if ((n.kind === 'gap' || n.kind === 'unknown-drop') && out.statusMap[n.cycle] === PS_OK) out.statusMap[n.cycle] = PS_ESTIMATED;
    if (!recent(n.cycle)) return;
    const text = {
      gap: 'Разрыв в снимках (нет цикла ' + n.cycle + '): граница не наблюдалась',
      'unknown-drop': 'Выпавшее за цикл ' + (n.cycle - N) + ' неизвестно',
      collapse: 'Между вливаниями не было верного снимка: вместе вышло ' + n.amt + ', разбивка по циклам неизвестна' }[n.kind];
    if (text) out.reviewItems.push({ cycle: n.cycle, status: PS_ESTIMATED, deltaTotal: n.amt,
      suggested: Math.min(MAX, Math.max(0, n.amt)), replayConfirmed: !!seen[n.cycle], reason: text,
      resolution: n.kind === 'collapse' ? 'needs-game-data' : undefined });
  });
  return out;
}

// Смена личного рейтинга полковых между снимками одного цикла — это бой, даже
// если Replay его пропустил. {цикл: мс первого снимка со сменой}.
function pointsLedgerRated_(rows) {
  const out = {};
  wtSqbRatingMoves_(rows).forEach(function (m) { if (!m.crossed && !out[m.cycle]) out[m.cycle] = m.at; });
  return out;
}

// Бой попадает к нам раньше, чем страница полка покажет вливание от этого входа.
// Пока бой не старше последнего снимка хотя бы на LEDGER_SETTLE_MS, неизменный
// total ничего не доказывает и прикидку снимать нельзя.
const LEDGER_SETTLE_MS = 2 * 3600 * 1000;

// Доказан ли вход боем текущего цикла. Бой раньше первого снимка цикла не
// годится: окно могло ещё не сдвинуться, и начислять игре было нечего. Первый
// снимок пишется только с уже сдвинутой страницы (snapshotStaleGate_).
function pointsLedgerSettled_(x, rated) {
  const last = x.snaps[x.snaps.length - 1], cycle = parseInt(last[SC.CYCLE]), snap = parseSnapTs_(last[SC.TS]);
  if (!snap) return false;
  const old = function (ms) { return snap.getTime() - ms >= LEDGER_SETTLE_MS; };
  if (rated && rated[cycle] && old(rated[cycle])) return true;
  const battle = parseSnapTs_(x.lastSeen);
  if (!battle || getCycleNumber(battle) !== cycle || !old(battle.getTime())) return false;
  const first = parseSnapTs_(x.snaps.filter(function (r) { return parseInt(r[SC.CYCLE]) === cycle; })[0][SC.TS]);
  return !!first && battle.getTime() >= first.getTime();
}

// Книга по одному игроку: x — { snaps, seen, lastSeen, manual }, где snaps —
// строки Snapshots одного членства по возрастанию времени.
function pointsLedgerFor_(x, currentCycle) {
  const pts = x.snaps.map(function (r) { return { cycle: parseInt(r[SC.CYCLE]), total: parseInt(r[SC.TOTAL]) || 0 }; })
    .filter(function (s) { return !isNaN(s.cycle); });
  const joined = joinDateMs_(x.snaps[x.snaps.length - 1][SC.JOIN]), rated = pointsLedgerRated_(x.snaps);
  const led = computePointsLedger_(pts, x.seen, currentCycle, x.manual, joined === null ? 0 : getCycleNumber(new Date(joined)),
                                   pointsLedgerSettled_(x, rated), rated);
  Object.keys(x.manual).forEach(function (c) { led.history[c] = x.manual[c]; led.statusMap[c] = PS_MANUAL; });
  led.pts = pts;
  return led;
}

// Сравнение с основным расчётом. entries — { nick, snaps, seen, lastSeen, manual,
// now, vacation }, где now — результат computePointsHistoryV4_. Сбой на одном игроке
// не должен скрыть остальных, а сбой сравнения — сорвать пересчёт.
function pointsLedgerCompare_(entries, currentCycle, kickThreshold) {
  const sum = { cycle: currentCycle, players: 0, cells: 0, changed: 0, balanceNow: 0, balanceLedger: 0,
                kickOnlyNow: [], kickOnlyLedger: [], errors: 0 };
  const lines = [];
  entries.forEach(function (x) {
    try {
      const led = pointsLedgerFor_(x, currentCycle), pts = led.pts;
      sum.players++;

      const diff = [];
      for (let c = currentCycle - POINTS_HISTORY_CYCLES; c < currentCycle; c++) {
        const a = pointsLedgerCell_(x.now, c), b = pointsLedgerCell_(led, c);
        if (a === '—' && b === '—') continue;
        sum.cells++;
        if (a !== b) diff.push(cycleLabel_(c) + ' ' + a + '→' + b);
      }
      sum.changed += diff.length;
      if (pointsLedgerUnbalanced_(pts, x.now, currentCycle)) sum.balanceNow++;
      const off = pointsLedgerUnbalanced_(pts, led, currentCycle);
      if (off) sum.balanceLedger++;
      const kickNow = pointsLedgerKick_(x, x.now, currentCycle, kickThreshold), kickLed = pointsLedgerKick_(x, led, currentCycle, kickThreshold);
      if (kickNow && !kickLed) sum.kickOnlyNow.push(x.nick);
      if (kickLed && !kickNow) sum.kickOnlyLedger.push(x.nick);

      const odd = led.notes.filter(function (n) { return currentCycle - n.cycle <= POINTS_HISTORY_CYCLES && PLEDGER_ODD[n.kind]; })
        .map(function (n) { return PLEDGER_ODD[n.kind] + ' ' + cycleLabel_(n.cycle) + ': ' + n.amt; });
      if (off) odd.push('баланс книги не сошёлся на ' + off);
      if (diff.length || odd.length) lines.push(x.nick + ': ' + diff.concat(odd).join(', '));
    } catch (e) { sum.errors++; lines.push(x.nick + ': сравнение не выполнено: ' + e); }
  });
  return { sum: sum, lines: lines };
}

// Случаи, где измерение спорит с книгой: до переключения их разбирают по игре.
const PLEDGER_ODD = {
  'manual-mismatch': 'правка спорит с вычитанием',
  'extra-drop': 'выпало лишнее',
  'less-drop': 'выпало меньше',
};

// «360», «15?» — не проведено, «ждёт» — бой был, очков неизвестно сколько,
// «31~» — адрес предположительный, «0!» — правка.
function pointsLedgerCell_(res, c) {
  if (res.history[c] === undefined) return '—';
  if (res.methodMap && res.methodMap[c] === 'waiting' && res.statusMap[c] === PS_PENDING) return 'ждёт';
  return res.history[c] + ({ [PS_PENDING]: '?', [PS_ESTIMATED]: '~', [PS_MANUAL]: '!' }[res.statusMap[c]] || '');
}

function pointsLedgerUnbalanced_(pts, res, currentCycle) {
  const items = [];
  checkWindowBalance_(pts, res.history, res.statusMap, currentCycle, items);
  return items.length ? items[0].deltaTotal : 0;
}

// Условия Report без новичков: они от расчёта очков не зависят.
function pointsLedgerKick_(x, res, currentCycle, threshold) {
  const done = Object.keys(res.history).map(Number).filter(function (c) { return c < currentCycle; }).sort(function (a, b) { return b - a; });
  if (x.vacation || done.length < 2) return false;
  return (res.history[done[0]] === 0 && res.history[done[1]] === 0) || calcKeff_(res.history, currentCycle, '', null) < threshold;
}

function pointsLedgerShadow_(ss, entries) {
  try {
    const raw = parseFloat(getConfig_(ss, 'kick_keff_threshold'));
    const r = pointsLedgerCompare_(entries, getCycleNumber(new Date()), isFinite(raw) ? raw : CONFIG.KICK_KEFF_THRESHOLD);
    log_('книга вливаний, сравнение: ' + JSON.stringify(r.sum));
    r.lines.forEach(function (l) { log_('книга вливаний: ' + l); });
  } catch (e) { log_('книга вливаний: сравнение не выполнено: ' + e); }
}
