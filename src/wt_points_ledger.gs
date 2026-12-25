// Расчёт очков «книга вливаний». Правила — docs/knowledge.md §4; зовётся только
// через computePlayerPoints_ (wt_points.gs).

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
  const real = {};   // {цикл: сколько измерено} там, где офицер поставил другое число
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

  let last = null;   // последнее вливание, пока его ещё можно пересмотреть

  function fought(k) { return seen[k] > 0 || !!sqb[k]; }
  function at(k) { return lots.filter(function (l) { return l.k === k; })[0] || null; }
  // Выпадет то, что начислила игра, а не то, что вписал офицер.
  function due(k) { return real[k] !== undefined ? real[k] : man[k] !== undefined ? man[k] : (at(k) || { amt: 0 }).amt; }
  function note(kind, cycle, extra) { notes.push(Object.assign({ kind: kind, cycle: cycle }, extra)); }

  // Адрес: последний цикл с доказанным заходом — бой (Replay или рейтинг
  // полковых) либо прошлое вливание. Будь заход позже, он сам провёл бы эти очки.
  // own — адрес занят другим числом офицера: показываем его, а измеренное помним.
  function address(lo, hi, amt) {
    const ok = [], own = [];
    for (let k = hi; k >= lo; k--) {
      if (at(k)) continue;
      if (man[k] === undefined || man[k] === amt) ok.push(k); else if (real[k] === undefined) own.push(k);
    }
    const exact = ok.filter(function (k) { return man[k] === amt; })[0];
    if (exact !== undefined) return { k: exact, sure: true };
    const played = ok.filter(fought)[0], theirs = own.filter(fought)[0];
    // Правка мешает, только если стоит на более позднем бою: иначе адрес и так доказан.
    const rival = theirs !== undefined && theirs > played;
    if (played !== undefined) return { k: played, sure: !rival, denied: rival };
    if (theirs !== undefined) return { own: theirs };
    if (!ok.length) return own.length ? { own: own[0] } : null;
    return { k: proven ? ok[ok.length - 1] : ok[0], sure: ok.length === 1 && !own.length };
  }

  function post(total, c, hi, how) {
    const lo = Math.min(login, hi);
    last = { c: c, total: total, how: how, login: login, proven: proven, own: [] };
    if (how === 'flat' && fc[c].ceil >= N * MAX) how = 'cap';     // на потолке ответ один
    if (total > MAX) proven = false;                               // слиплось: заполняем с конца
    let rest = total, top = hi;
    while (rest > 0) {
      const amt = Math.min(MAX, rest), a = address(lo, top, amt);
      if (!a) break;
      if (a.own !== undefined) { real[a.own] = amt; last.own.push(a.own); rest -= amt; top = a.own - 1; continue; }
      lots.push({ k: a.k, amt: amt, post: c, lo: lo, hi: hi, how: how, sure: a.sure && total <= MAX, split: total > MAX, denied: a.denied });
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
    if (r !== 0 && man[e] !== undefined && !at(e)) {   // измерение спорит с офицером
      note('manual-mismatch', e, { amt: r });
      // Из-за правки вливание записали другому циклу, а выпало оно из этого.
      const gone = due(e) - r, i = lots.findIndex(function (l) { return !l.sure && l.lo <= e && l.hi >= e && l.amt === gone; });
      if (i >= 0) { lots.splice(i, 1); return; }
      // Ряд виден с нуля — все вливания измерены, и остаток создала сама правка.
      if (opening === 0 && real[e] === undefined) r -= man[e];
      let entered = false;
      for (let k = Math.max(login, e + 1); k < c; k++) if (fought(k)) entered = true;
      if (J > 0 || r <= 0 || !entered) return;
    }
    if (r < 0) {                             // выпало больше: чужой адрес вскрылся
      const l = lots.filter(function (l) { return !l.sure && l.k > e && l.lo <= e && l.amt === -r; })[0];
      if (l) { note('moved', e, { from: l.k, amt: l.amt }); l.k = e; l.sure = true; return; }
      // Лишнее равно тому, что должно было выпасть на прошлой границе: страница
      // показала вычитание с опозданием. «Пришло» тогда на столько же меньше.
      if (!last || last.c !== p || last.how !== 'flat' || last.total < -r || due(e - 1) !== -r) { note('extra-drop', e, { amt: r }); return; }
      const came = last.total + r;
      for (let i = lots.length - 1; i >= 0; i--) if (lots[i].post === p) lots.splice(i, 1);
      for (let i = notes.length - 1; i >= 0; i--) if (notes[i].kind === 'collapse' && notes[i].cycle === p - 1) notes.splice(i, 1);
      last.own.forEach(function (k) { delete real[k]; });
      login = last.login; proven = last.proven;
      note('stale-read', p - 1, { amt: -r });
      if (came > 0) post(came, p, p - 1, 'flat');
      return;
    }
    const l = at(e);
    if (r === 0) { if (l) l.sure = true; return; }

    // Выпало меньше: лот лежал не в e, либо игрок зашёл до первого снимка.
    let played = c - 1 < replayFrom;         // Replay ещё не вёлся — улик нет
    for (let k = Math.max(login, e + 1); k < c; k++) if (fought(k)) played = true;
    if (l && !l.sure && (l.amt === r || (J === 0 && l.amt < r)) && (J > 0 || !played || r > MAX || l.denied)) {
      let to = null, own = null;
      for (let k = l.hi; k > e; k--) {
        if (at(k)) continue;
        if (man[k] !== undefined && man[k] !== l.amt) { if (own === null || (fought(k) && !fought(own))) own = k; continue; }
        if (to === null || (fought(k) && !fought(to))) to = k;
      }
      if (to === null && own !== null) {     // остался только цикл, где число поставил офицер
        real[own] = l.amt; r -= l.amt; lots.splice(lots.indexOf(l), 1);
      } else if (to !== null) {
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
      out.statusMap[k] = PS_WAITING; out.methodMap[k] = 'waiting';
      if (recent(k)) out.reviewItems.push({
        cycle: k, status: PS_WAITING, deltaTotal: 0, suggested: '', replayConfirmed: false, resolution: 'journal',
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

// Доказан ли вход боем текущего цикла; x — из playerPointsInput_. Бой раньше первого снимка цикла не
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
