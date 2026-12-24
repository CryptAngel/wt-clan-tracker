// Граница цикла: снимок со страницы, где total ещё не упал, не записывается
// и ставит один повтор; решают данные, а не часы. Код выхода 0 — всё прошло.
'use strict';
const vm = require('vm');
const { load } = require('./harness');

let failed = 0;
function check(cond, label) { console.log((cond ? '   ✅ ' : '   ❌ ') + label); if (!cond) failed++; }

const RETRY = 'runClanSnapshotStaleRetry_';
// 07.12.2026 — граница цикла 61: та самая ночь, когда в 00:44 страница была старой.
const at = min => Date.parse('2026-12-07T00:00:00Z') + min * 60000;
const player = (nick, total, join, rating) => ({ nick, totalActivity: total, role: 'Private', joinDate: join || '01.07.2026', clanRating: rating || 100 });
const OLD = Array.from({ length: 60 }, (_, i) => player('P' + i, 1000 + i));
// Свежая страница: у трети вычитание, у части вливание, остальные без изменений.
const FRESH = OLD.map((m, i) => i % 3 === 0 ? player(m.nick, m.totalActivity - 200) : i % 3 === 1 ? player(m.nick, m.totalActivity + 50) : m);

const small = n => OLD.slice(0, n), drop = (list, k) => list.map((m, i) => i < k ? player(m.nick, m.totalActivity - 200) : m);

// Проект с часами стенда; base — снимки до границы: [минута, цикл, ростер].
function project(base) {
  const p = load({ secrets: 'example' });
  if (p.loadErrors.length) check(false, 'загрузка ' + p.loadErrors.join('; '));
  const run = code => vm.runInContext(code, p.ctx);
  run(`var NativeDate = Date, clock = ${at(-600)};
    Date = class extends NativeDate {
      constructor(...a) { super(...(a.length ? a : [clock])); }
      static now() { return clock; }
      static [Symbol.hasInstance](v) { return v instanceof NativeDate; }
    };
    var recalcs = 0, effects = 0, page = [], fetches = 0, hooks = 0, reads = 0, freshReads = 0;`);
  p.call('setup');
  run(`var ss = SpreadsheetApp.getActiveSpreadsheet(), snaps = ss.getSheetByName(SHEETS.SNAPSHOTS);
    fetchClanPage_ = function () { fetches++; return page; };
    runPointsRecalculation = function () { recalcs++; };
    var effects0 = snapshotRosterEffects_;
    snapshotRosterEffects_ = function () { effects++; return effects0.apply(null, arguments); };
    wtModules_ = function () { return [{ name: 'стенд', onSnapshot: function () { hooks++; } }]; };
    var getRange0 = snaps.getRange;`);
  const S = {
    p, run, logs: p.gas.state.logs, triggers: p.gas.state.triggers, props: p.gas.state.props,
    rows: () => run('Math.max(0, snaps.getLastRow() - 1)'),
    lastCycle: () => run('snapshotLastCycle_(snaps)'),
    retries: () => p.gas.state.triggers.filter(t => t.fn === RETRY),
    time(min) { run('clock = ' + at(min)); return S; },
    page(members) { p.ctx.page_ = members; run('page = page_'); return S; },
    side: () => run('[recalcs, effects, hooks].join()'),
    said: re => p.gas.state.logs.some(l => re.test(l)),
    // Триггер GAS передаёт объект события первым аргументом.
    snap: () => run(`runClanSnapshot({ triggerUid: 'x', authMode: 'FULL' })`),
    light: () => run('runClanSnapshotLight_()'),
    retry: () => run(RETRY + `({ triggerUid: 'x', hour: 1 })`),
    outcome: () => JSON.parse(p.gas.state.logs.filter(l => /perf\.v1/.test(l)).pop().replace(/^.*?perf\.v1 /, '')),
  };
  (base || []).forEach(b => {
    p.ctx.b_ = b[2]; run(`writeToSnapshots_(ss, b_, new Date(${at(b[0])}), ${b[1]})`);
  });
  p.gas.state.logs.length = 0;
  return S;
}
const standard = () => project([[-240, 60, OLD], [-10, 60, OLD]]);

console.log('\n== устаревшая страница: пропуск, один повтор, затем свежая');
let s = standard(), n0 = s.rows();
s.triggers.push({ fn: 'other', id: 'o', kind: 'clock', spec: {} });
const others = s.triggers.length;
let r = s.time(44).page(OLD).snap();
check(s.rows() === n0 && s.side() === '0,0,0', 'не записано, без последствий: строк ' + s.rows() + ', пересчёт/состав/модули ' + s.side());
check(r.written === false && r.outcome === 'stalePage' && /\+44 мин/.test(r.reason), 'возвращён пропуск: ' + r.reason);
check(s.outcome().outcome === 'stalePage', 'perf: outcome stalePage');
check(s.retries().length === 1 && s.retries()[0].spec.after === 15 * 60000 && s.triggers.length === others + 1, 'один повтор через 15 минут, чужие триггеры целы');
check(s.said(/СНИМОК ПРОПУЩЕН.*\+44 мин.*повтор через 15 мин/), 'строка пропуска в журнале');
s.time(50).snap(); s.time(52).snap();
check(s.retries().length === 1, 'ещё два пропуска — повтор по-прежнему один');
s.time(67).retry();
check(s.rows() === n0 && s.retries().length === 1, 'повтор на старой странице: сработавший триггер убран, поставлен следующий');
s.time(99).page(FRESH).retry();
check(s.rows() === n0 + 60 && s.lastCycle() === 61 && s.side() === '1,1,1' && s.retries().length === 0, 'свежая страница записана в цикл 61, повторов не осталось');
check(s.said(/СТРАНИЦА СВЕЖАЯ, \+99 мин.*упал у 20 из 60.*на \+67 мин, пропущено снимков: 4/), 'задержка в журнале: ' + s.logs.filter(l => /СВЕЖАЯ/.test(l)));
check(s.outcome().pageFreshAfterMin === 99 && s.outcome().pageStaleLastMin === 67 && s.outcome().outcome === 'ok', 'perf: +99, последний устаревший +67');
check(!s.props.has('SNAP_STALE_PAGE'), 'отметка о пропусках снята');
s.time(120).snap();
check(s.rows() === n0 + 120 && s.logs.filter(l => /СВЕЖАЯ/.test(l)).length === 1, 'второй снимок цикла — без проверки, хотя total не менялся');

console.log('\n== повтор не нужен: свежий снимок сделал плановый запуск');
s = standard(); s.time(44).page(OLD).snap(); s.time(55).page(FRESH).snap();
n0 = s.rows(); s.time(59).retry();
check(s.rows() === n0 && s.side() === '1,1,1' && s.outcome().outcome === 'retryNotNeeded' && s.retries().length === 0, 'лишнего снимка и пересчёта нет, триггер убран');

console.log('\n== повтор не обрывается на занятом замке и сбое страницы');
s = standard(); s.time(44).page(OLD).snap();
s.run(`var lock0 = LockService.getScriptLock().tryLock; LockService.getScriptLock().tryLock = function () { return false; };`);
r = s.time(59).snap();
check(r.outcome === 'lockBusy' && !r.written, 'занятый замок возвращён как пропуск');
s.retry();
check(s.retries().length === 1 && s.side() === '0,0,0', 'замок занят — следующий повтор поставлен');
s.run('LockService.getScriptLock().tryLock = lock0;'); s.time(74).page([]).retry();
check(s.retries().length === 1, 'страница не прочитана — следующий повтор поставлен');

s = standard(); s.time(44).page(OLD).snap();
s.run(`var last0 = snapshotLastCycle_; snapshotLastCycle_ = function () { throw new Error('лист недоступен'); };`);
s.time(59).retry();
check(s.retries().length === 1 && s.retries()[0].id !== undefined && s.said(/лист недоступен; повтор через 15 мин/) && s.outcome().outcome === 'error', 'исключение на чтении листа — следующий повтор поставлен');
s.run('snapshotLastCycle_ = last0;'); s.time(74).page(FRESH).retry();
check(s.lastCycle() === 61 && s.retries().length === 0, 'и следующий повтор доводит дело до снимка');

console.log('\n== возврат игрока со сбросом total не считается свежестью');
const rejoined = OLD.map((m, i) => i === 5 ? player(m.nick, 0, '06.12.2026') : m);
s = standard(); n0 = s.rows(); r = s.time(44).page(rejoined).snap();
check(!r.written && s.rows() === n0, 'дата вступления позже — пропуск');
const three = (join) => OLD.map((m, i) => i < 3 ? player(m.nick, 0, join) : m);
s = standard(); r = s.time(44).page(three('06.12.2026')).snap();
check(!r.written, 'трое вернувшихся — тоже пропуск');
s = standard(); n0 = s.rows(); r = s.time(44).page(three()).snap();
check(r.written && s.rows() === n0 + 60, 'те же падения без смены даты — страница свежая');
s = standard(); r = s.time(44).page(OLD.slice(1).concat([player('New', 0, '06.12.2026')])).snap();
check(!r.written, 'ушедший и новичок падением не считаются');

console.log('\n== снимок конца цикла, уехавший за полночь');
s = standard(); n0 = s.rows(); s.time(5).page(OLD); s.run('runClanSnapshotAtCycleEnd_({ triggerUid: "x" })');
check(s.rows() === n0 + 60 && s.lastCycle() === 60 && s.retries().length === 0, 'записан в цикл 60 без проверки');
r = s.time(44).snap();
check(!r.written, 'после него старая страница всё равно распознана');
s = standard(); s.time(5).page(FRESH); s.run('runClanSnapshotAtCycleEnd_()');
r = s.time(44).snap();
check(r.written && s.lastCycle() === 61, 'он застал обновлённую страницу — сравниваем со снимком до полуночи, а не с ним');

// Уехавший снимок занимает конец листа; упавшие стоят в начале базы.
const BIG = Array.from({ length: 120 }, (_, i) => player('B' + i, 1000 + i));
s = project([[-240, 60, BIG], [-10, 60, BIG], [5, 60, drop(BIG, 40)]]);
r = s.time(44).page(drop(BIG, 40)).snap();
check(r.written && s.said(/упал у 40 из 120/), '120 игроков, упали 40 первых: база прочитана целиком — ' + s.logs.filter(l => /СВЕЖАЯ|ПРОПУЩЕН/.test(l)));
s = project([[-240, 60, BIG], [-10, 60, BIG], [5, 60, drop(BIG, 40)]]);
r = s.time(44).page(drop(BIG, 40).slice(0, 45)).snap();
check(r.written && s.said(/упал у 40 из 45/), 'ростер сильно меньше базы: хвост дочитан до её начала');

console.log('\n== порог свежести');
[[60, 0, false], [60, 2, false], [60, 3, true], [20, 2, false], [20, 3, true], [19, 1, true], [19, 0, false]].forEach(([n, k, ok]) => {
  s = project([[-240, 60, small(n)], [-10, 60, small(n)]]);
  r = s.time(44).page(drop(small(n), k)).snap();
  check(r.written === ok, 'сравнили ' + n + ', упали ' + k + ' — ' + (ok ? 'свежая' : 'старая'));
});

console.log('\n== лёгкий снимок');
s = standard(); n0 = s.rows(); r = s.time(44).page(OLD).light();
check(r.ok === false && /не обновилась/.test(r.reason) && s.rows() === n0 && s.side() === '0,0,0' && s.retries().length === 0, 'пропущен без повтора: ' + r.reason);
r = s.time(100).page(FRESH).light();
check(r.ok && r.written && s.rows() === n0 + 60 && s.said(/runClanSnapshotLight_: СТРАНИЦА СВЕЖАЯ, \+100 мин.*на \+44 мин/), 'свежий записан, задержка в журнале');
const f0 = s.run('fetches');
s = standard(); r = s.time(10).page(FRESH).light();
check(r.ok === false && s.run('fetches') === 0 && f0 === 2, 'первые 30 минут страницу не запрашивает, как раньше');

console.log('\n== сравнить не с чем — пишем как раньше');
s = project(); r = s.time(44).page(OLD).snap();
check(r.written && s.rows() === 60, 'пустой лист');
s = project([[-10, 60, OLD.map(m => player(m.nick, 0))]]); r = s.time(44).page(OLD.map(m => player(m.nick, 0))).snap();
check(r.written && s.said(/сравнить total не с чем/), 'новый полк: у всех total 0');
s = project([[-3 * 1440 - 10, 59, OLD]]); r = s.time(44).page(OLD).snap();
check(r.written, 'прошлый цикл пропущен целиком');
s = standard(); s.run(`snapshotPageFreshness_ = function () { throw new Error('сбой чтения'); }`); r = s.time(44).page(OLD).snap();
check(r.written && s.said(/свежесть страницы не проверена/), 'сбой самой проверки снимок не роняет');

console.log('\n== предел времени');
s = standard(); n0 = s.rows(); s.time(165).page(OLD).snap();
check(s.retries().length === 1, '+165 мин: последний повтор придётся на 3 часа');
s.time(180).retry();
check(s.rows() === n0 && s.retries().length === 0 && s.said(/повторов больше нет/), '+180 мин: повторы кончились');
[380, 620, 719].forEach(m => s.time(m).snap());
check(s.rows() === n0 && s.retries().length === 0 && !s.said(/⚠️/), 'плановые 06 и 10 UTC проверяют и пропускают');
s.time(720).snap();
check(s.rows() === n0 && s.said(/⚠️ СТРАНИЦА НЕ ОБНОВЛЯЕТСЯ УЖЕ 12 Ч/), '+12 ч, 60 игроков: пропуск с заметной строкой');
r = s.time(2879).page(drop(OLD, 2)).snap();
check(!r.written && s.rows() === n0, '+47:59, упали двое: ещё пропуск');
r = s.time(2880).snap();
check(r.written && s.rows() === n0 + 60 && s.said(/⚠️ СНИМОК ПРИНЯТ БЕЗ ПОДТВЕРЖДЕНИЯ, \+2880 мин.*упал у 2 из 60.*дольше 48 ч/), '+48 ч: принят с заметной строкой');
check(!s.said(/СТРАНИЦА СВЕЖАЯ/) && s.outcome().pageFreshAfterMin === null, 'за свежую страницу не выдан');
[[19, true], [20, false]].forEach(([n, ok]) => {
  s = project([[-240, 60, small(n)], [-10, 60, small(n)]]);
  const early = s.time(719).page(small(n)).snap(); r = s.time(720).snap();
  check(!early.written && r.written === ok, n + ' игроков: +11:59 пропуск, +12 ч ' + (ok ? 'принят' : 'пропуск'));
});
s = standard(); s.time(800).page(FRESH).snap();
check(s.said(/СТРАНИЦА СВЕЖАЯ, \+800/), 'поздняя, но свежая страница принимается сразу');

console.log('\n== триггеры: сбой и лимит');
s = standard(); s.run(`ScriptApp.newTrigger = function () { throw new Error('too many triggers'); }`);
r = s.time(44).page(OLD).snap();
check(r.outcome === 'stalePage' && s.said(/повтор не поставлен: Error: too many/), 'сбой создания не роняет снимок');
s = standard(); while (s.triggers.length < 18) s.triggers.push({ fn: 'other', id: 'x' + s.triggers.length, kind: 'clock', spec: {} });
s.time(44).page(OLD).snap();
check(s.retries().length === 0 && s.said(/мало свободных триггеров/), '18 чужих триггеров — последние места не занимаем');

console.log('\n== обычный снимок не изменился');
s = project([[-240, 60, OLD], [100, 61, FRESH]]);
s.run(`snaps.getRange = function (a, b, c, d) { reads += (c || 1) * (d || 1); return getRange0(a, b, c, d); };
  writeToSnapshots_ = function () {}; snapshotRosterEffects_ = function () { freshReads = reads; };`);
r = s.time(600).page(FRESH).snap();
check(r.written && r.outcome === 'ok' && s.run('freshReads') === 1 && !s.said(/СВЕЖ|ПРОПУЩЕН/), 'проверка стоит одной ячейки, прочитано ' + s.run('freshReads'));
s = project([[-600, 60, OLD]]); r = s.time(-10).page(OLD).snap();
check(r.written && s.lastCycle() === 60, 'внутри цикла снимок без падений пишется');

console.log('\n== меню и галочка');
const action = `configActions_().filter(function (a) { return a.key === 'act_snapshot'; })[0].run()`;
s = standard(); s.time(44).page(OLD);
let text = s.run(action);
check(/пропущен/.test(text) && !/выполнено/.test(text), 'галочка: ' + text);
s.run('runClanSnapshotManual()');
const toast = s.p.gas.state.uiCalls.filter(c => c[0] === 'toast').pop();
check(toast && /пропущен/.test(toast[1]) && !/выполнено/.test(toast[1]), 'меню: ' + (toast && toast[1]));
s.p.gas.state.uiCalls.length = 0; s.run('onOpen()');
check(JSON.stringify(s.p.gas.state.uiCalls).includes('runClanSnapshotManual'), 'пункт меню зовёт ручной запуск');
s.time(100).page(FRESH);
check(s.run(action) === '✅ выполнено', 'записанный снимок — «выполнено»');
s.run(`runPointsRecalculation = function () { throw new Error('x'); }`); text = s.time(130).run(action);
check(/снимок записан, но/.test(text), 'пересчёт упал: ' + text);

console.log(failed ? '\n❌ провалено: ' + failed : '\n✅ всё прошло');
process.exit(failed ? 1 : 0);
