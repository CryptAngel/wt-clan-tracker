'use strict';

const assert = require('node:assert/strict');
const crypto = require('node:crypto');
const vm = require('node:vm');
const { load } = require('./harness');

const harness = load({ secrets: 'example' });
assert.deepEqual(harness.loadErrors, []);
if (typeof harness.ctx.sqrsMaybeRebuild_ !== 'function') {
  console.log('SqR отсутствует в публичной поставке; локальный стенд пропущен.');
  process.exit(0);
}
harness.call('setup');
harness.ctx.Utilities.computeDigest = (_, value) => Array.from(crypto.createHash('sha256').update(value).digest());
const run = source => vm.runInContext(source, harness.ctx);

run(`
  var ss = SpreadsheetApp.getActiveSpreadsheet(), props = PropertiesService.getScriptProperties();
  var target = SQRS.SHOWCASE, day = '2026-11-28|evening', minute = 60000;
  var NativeDate = Date, base = Date.parse('2026-11-28T17:35:00Z'), clock = base;
  Date = class extends NativeDate {
    constructor(...args) { super(...(args.length ? args : [clock])); }
    static now() { return clock; }
  };
  var clan = 21928, writes = 0, rebuilds = 0;
  var names = Array.from({length: 10}, (_, i) => 'Player' + (i + 1));
  var home = {nicks: Object.fromEntries(names.map(nick => [nick, true])), ratings: {}};
  sqrsTarget_ = () => target;
  sqrSqb_ = () => false;
  sqrRoster_ = () => home;
  sqrOurRatingsAt_ = () => ({});
  sqrClanRating_ = () => clan;
  sqrBrWeek_ = () => ({from: '2026-11-24', to: '2026-11-30', br: 10.7});
  var originalWrite = sqrsWrite_, originalRebuild = sqrsRebuild_;
  sqrsWrite_ = (...args) => { writes++; return originalWrite(...args); };
  sqrsRebuild_ = (...args) => { rebuilds++; return originalRebuild(...args); };
  var battleSheet = sqrSheet_(ss, SQR.BATTLES, SQR.BATTLES_HDR);
  var playerSheet = sqrSheet_(ss, SQR.PLAYERS, SQR.PLAYERS_HDR);
  var append = (sheet, header, entries) => {
    sheet.getRange(sheet.getLastRow() + 1, 1, entries.length, header.length)
      .setValues(entries.map(entry => header.map(key => entry[key] ?? '')));
  };
  var addBattle = (number, result, offset, roster) => {
    var sid = 'battle-' + number;
    append(battleSheet, SQR.BATTLES_HDR, [{session_id: sid, day, result,
      ended_utc: new Date(base + offset * minute).toISOString(), map: '[Domination] Alaska', duration_s: 300}]);
    append(playerSheet, SQR.PLAYERS_HDR, roster.map(nick => ({session_id: sid, day, side: 'our', nick})));
    sqrReadReset_();
  };
  var cards = () => {
    var sheet = ss.getSheetByName(target);
    return [sheet.getRange(3, 3).getValue(), sheet.getRange(4, 5).getValue(),
      sheet.getRange(3, 7).getValue(), sheet.getRange(3, 9).getValue()];
  };
  var idle = () => sqrTick_(ss, new Date(), false);
  var check = (changed, periodic, room, hardRoom) => {
    var state = sqrState_();
    var costs = JSON.parse(props.getProperty('WT_SQR_OPERATION_COST_V1') || '{}');
    var context = {deadline: clock + room, costs};
    if (hardRoom !== undefined) context.hardDeadline = clock + hardRoom;
    var result = sqrsTickShowcase_(ss, state, new Date(), context, changed, periodic);
    sqrSaveState_(state);
    return result;
  };
  wtSqbScheduleTick_ = () => '';
  sqrsTurnover_ = () => '';
  sqrPrevWeekMeta_ = () => '';
  sqrPhase_ = () => null;
  sqrEveningFinalize_ = () => '';
  sqrEveningFileRetry_ = () => '';
  sqrRefreshEvenings_ = () => '';
  sqrRecoveryTick_ = () => '';
  sqrRecoveryMaintain_ = () => {};
  sqrPoll_ = () => { throw Error('idle retry must not poll for replays'); };
  SQR_RUNTIME_ = {automatic: true, automaticMs: 46 * minute, started: clock};
  props.setProperty('WT_SQR_OPERATION_COST_V1', JSON.stringify({showcase: {samples: [157087], estimate: 157087}}));
  addBattle(1, 'loss', -16, names.slice(0, 8));
  addBattle(2, 'loss', -5, names.slice(0, 8));
  sqrsRebuild_(ss, new Date(), target, true);
  sqrSaveState_({mode: 'idle', live: {}, pend: {}, seasonAt: base,
    lastDay: day, eveningPosted: day, eveningN: {[day]: 6}, lastBattleEnd: base + 22 * minute,
    fix16: [], fixRate: [], fix17: true, fix18: true, fix20: true, fix23: true, fix31: true, fix37: true, fix30: true});
  addBattle(3, 'win', 1, names.slice(2));
  addBattle(4, 'win', 7, names.slice(2));
  addBattle(5, 'loss', 14, names.slice(2));
  addBattle(6, 'loss', 22, names.slice(2));
  clan = 22062;
`);

const cards = () => Array.from(run('cards()'));
assert.deepEqual(cards(), [2, '0–2 · вечер 0–2', 8, 21928]);
assert.equal(run('sqrState_().seasonPending'), undefined, 'старое состояние без признака пересборки');
run('clock = base + 22 * minute; idle()');
assert.equal(run('sqrState_().seasonPending'), true, 'пропущенная пересборка подхватывается после обновления кода');
assert.equal(run('rebuilds'), 1, 'недавняя сборка ограничивает частоту');

run('clock = base + 33 * minute; idle()');
assert.deepEqual(cards(), [6, '2–4 · вечер 2–4', 10, 22062]);
assert.equal(run('sqrState_().seasonPending'), false, 'простой тик догоняет витрину при бюджете 60 с и старой оценке 157 с');
assert.equal(run('rebuilds'), 2);
assert.equal(run('writes'), 2);

run('clock = base + 66 * minute; idle()');
assert.equal(run('rebuilds'), 2, 'догнавшая витрина не проверяется в простое');
run('check(false, true, 240000)');
assert.equal(run('rebuilds'), 2, 'обычная периодическая сверка откладывается в лёгком режиме');

run('clan = 22080; check(true, false, 30000, 90000)');
assert.equal(run('sqrState_().seasonPending'), true, 'поздняя сборка переносится, когда не помещается в безопасный остаток выполнения');
assert.equal(run('rebuilds'), 2);
assert.match(run('SQR_LOG_BUF_.map(entry => entry[4]).join("\\n")'), /157087 мс до безопасного предела/);

run('check(false, false, 20000, 300000)');
assert.equal(run('sqrState_().seasonPending'), true, 'изменение переживает тик с недостаточным остатком времени');
assert.equal(run('rebuilds'), 2);

run(`
  var flush = SpreadsheetApp.flush;
  var interruptFlush = () => {
    var saved = sqrState_();
    if (!saved.seasonPending || saved.seasonAttemptAt !== clock) throw Error('attempt was not persisted');
    throw Error('write interrupted');
  };
  SpreadsheetApp.flush = interruptFlush;
  clock = base + 96 * minute;
  var failed = idle();
`);
assert.match(run('failed.summary'), /витрина не собрана/);
assert.equal(run('sqrState_().seasonPending'), true, 'сбой записи не подтверждает обновление');
assert.equal(run("props.getProperty('WT_SQR_VIEW_SIG_' + target)"), null, 'после сбоя подпись не подтверждена');
assert.match(run('SQR_LOG_BUF_.map(entry => entry[4]).join("\\n")'), /write interrupted/);
assert.equal(run('rebuilds'), 3);

run('SpreadsheetApp.flush = flush; clock = base + 101 * minute; idle()');
assert.equal(run('rebuilds'), 3, 'повтор через 5 минут ограничен сохранённой попыткой');
assert.equal(run('sqrState_().seasonPending'), true);
run('clock = base + 126 * minute; idle()');
assert.equal(run('rebuilds'), 4);
assert.equal(cards()[3], 22080);
assert.equal(run('sqrState_().seasonPending'), false);
assert.equal(run('writes'), 4, 'после сбоя лист записан заново');

run('clock = base + 156 * minute; check(true, false, 60000)');
assert.equal(run('rebuilds'), 5);
assert.equal(run('writes'), 4, 'совпавший отпечаток не переписывает таблицу');
assert.equal(run('sqrState_().seasonPending'), false, 'совпавший отпечаток подтверждает актуальность');

run(`
  clock = base + 186 * minute;
  SQR_RUNTIME_.automaticMs = 0;
  SQR_RUNTIME_.started = clock;
  clan = 22100;
  SpreadsheetApp.flush = interruptFlush;
  var failedPeriodic = check(false, true, 240000, 300000);
`);
assert.match(run('failedPeriodic'), /витрина не собрана/);
assert.equal(run('sqrState_().seasonPending'), true, 'начатая периодическая сборка тоже оставляет отметку при сбое');
assert.equal(run("props.getProperty('WT_SQR_VIEW_SIG_' + target)"), null);
run(`
  SpreadsheetApp.flush = flush;
  SQR_RUNTIME_.automaticMs = 46 * minute;
  clock = base + 216 * minute;
  idle();
`);
assert.equal(cards()[3], 22100, 'простой тик в лёгком режиме восстанавливает прерванную периодическую сборку');
assert.equal(run('sqrState_().seasonPending'), false);

run(`
  addBattle(7, 'win', 60, names.slice(0, 8));
  var playing = sqrState_(); playing.lastBattleEnd = clock; sqrSaveState_(playing);
  SQR_DIRTY_DAYS_ = {[day]: true};
  clock += 35 * minute; idle();
`);
assert.equal(cards()[0], 6, 'новый бой сам по себе не запускает обязательную пересборку витрины');
assert.equal(run('sqrState_().seasonPending'), false);

run(`
  var afterEvening = sqrState_(); afterEvening.live = {}; afterEvening.pend = {};
  sqrNoteEvening_(afterEvening, day, 'same-report-id', 'same-file-id', true, 7, 'updated-evening');
`);
assert.equal(run('sqrState_().seasonPending'), true, 'публикация итога сохраняет обязательство немедленно');
run('SQR_DIRTY_DAYS_ = {}; idle()');
assert.equal(cards()[0], 7, 'сохранённый итог вечера обновляет витрину и при исчерпанном фоновом бюджете');
assert.equal(run('sqrState_().eveningMsg[day]'), 'same-report-id');
assert.equal(run('sqrState_().eveningFile[day]'), 'same-file-id');
assert.equal(run('sqrState_().seasonPending'), false);

// Простой в окне: без новых боёв периодическая сборка нужна раз в сутки.
const due = (state, changed) => run(`sqrsPeriodicDue_(${JSON.stringify(state)}, new Date(100 * 3600000), ${JSON.stringify(changed)})`);
const hour = 3600000, quiet = { mode: 'idle', seasonAt: 99 * hour, lastBattleEnd: 80 * hour };
assert.equal(due(quiet, ''), false, 'простой без боёв витрину не собирает');
assert.equal(due(quiet, 'соперник опознан'), true, 'новые данные собирают сразу');
assert.equal(due({ ...quiet, mode: 'active' }, ''), true, 'во время боёв — как раньше');
assert.equal(due({ ...quiet, lastBattleEnd: 99.5 * hour }, ''), true, 'бой новее витрины');
assert.equal(due({ ...quiet, seasonAt: 77 * hour, lastBattleEnd: 70 * hour }, ''), false, '23 часа — рано');
assert.equal(due({ ...quiet, seasonAt: 76 * hour, lastBattleEnd: 70 * hour }, ''), true, 'сутки прошли');
assert.equal(due({ mode: 'idle' }, ''), true, 'витрины ещё не было');

// То же через тик в окне: место вызова, отложенный признак, удачная сборка.
run(`
  var asked = 0, realShow = sqrsTickShowcase_, places = '';
  sqrsTickShowcase_ = (a, st, now, ctx, changed, periodic) => { if (periodic) asked++; return ''; };
  sqrPhase_ = () => ({phase: 'pre', window: 'evening', endMs: clock + 3600000});
  sqrPoll_ = () => ({nicks: [], items: []});
  sqrReadRatings_ = () => ({ok: true}); sqrPageDiff_ = () => null; sqrWindowSnapshot_ = () => ''; sqroIdentify_ = () => '';
  sqrsPlacesTick_ = () => places;
  var calm = () => {
    var st = sqrState_(); st.mode = 'idle'; st.live = {}; st.pend = {}; st.seasonPending = false; st.lastCheck = 0;
    st.eveningPosted = st.lastDay; st.seasonAt = clock - 3600000; st.lastBattleEnd = clock - 9 * 3600000; sqrSaveState_(st);
  };
  var windowTick = () => { asked = 0; clock += 31 * minute; sqrTick_(ss, new Date(), false); return asked; };
  calm();
`);
assert.equal(run('windowTick()'), 0, 'тик окна без новостей сборку не просит');
assert.equal(run("places = 'места записаны'; windowTick()"), 1, 'перед окном шапка обновляется');
assert.equal(run("places = ''; windowTick()"), 1, 'отложенная сборка не теряет признак');
run('sqrsRebuild_ = () => \'собрана\'; var done = sqrState_(); sqrsMaybeRebuild_(ss, done, new Date(), true); sqrSaveState_(done)');
assert.equal(run('windowTick()'), 0, 'удачная сборка признак снимает');

console.log('Витрина SqR: 2 → 6 боёв, отложенная пересборка, бюджет и восстановление после обрыва — OK');
