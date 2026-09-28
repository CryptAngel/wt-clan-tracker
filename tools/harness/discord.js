// Синтетика сопоставления Discord ↔ ростер: улика из имени (rule / found /
// спорно) и разбор заявок в discordReconcile_ (сильнейшая улика, действующая
// связь при равенстве, липкость, ручная). Код выхода 0 — всё прошло.
'use strict';
const { load } = require('./harness');

let failed = 0;
function check(cond, label) { console.log((cond ? '   ✅ ' : '   ❌ ') + label); if (!cond) failed++; }

const p = load({ secrets: 'example' });
check(!p.loadErrors.length, 'загрузка ' + p.loadErrors.join('; '));
const R = JSON.parse(require('vm').runInContext('JSON.stringify(DISCORD_RANK)', p.ctx));

// ── Улика из имени ───────────────────────────────────────────────
const ROSTER = ['-Nick_42-', 'Grey', 'Grey Fox', 'Wolf_D', 'Hawk', 'Tank#1', 'Tank',
  'Nick_42', 'старый лис', 'Ёжик', 'Ежик', 'Red Moon1362@live', 'Ян',
  'Longnick12345678', 'Owl', 'Owl@psn'];
const index = p.call('discordRosterIndex_', ROSTER);
const ev = name => p.call('discordEvidence_', name, index);

const RULE = 'rule', FOUND = 'found', AMB = 'amb', NONE = 'none';
const CASES = [
  // имя в Discord              ник              улика
  ['Grey',                      'Grey',          RULE],
  ['Grey (Катя)',               'Grey',          RULE],
  ['Grey(Катя)',                'Grey',          RULE],
  ['(Катя) Grey',               'Grey',          RULE],
  ['Катя (Grey)',               'Grey',          RULE],
  ['Grey (Катя',                'Grey',          RULE],   // незакрытая скобка
  ['Grey Fox (Богдан)',         'Grey Fox',      RULE],
  ['grey fox (Богдан)',         'Grey Fox',      RULE],   // регистр
  ['GREY FOX',                  'Grey Fox',      RULE],
  ['Ｇｒｅｙ',                  'Grey',          RULE],   // полноширинные — NFKC
  ['старый лис (Василий).',   'старый лис',  RULE],
  ['Tank#1',                  'Tank#1',      RULE],
  ['Tank (Вася)',             'Tank',        RULE],
  ['-Nick_42- 野呂',           '-Nick_42-',   FOUND],
  ['-nick_42- | Вася',        '-Nick_42-',   FOUND],
  ['Катя Grey',                 'Grey',          FOUND],
  ['🔥Grey🔥',                  'Grey',          FOUND],
  ['Grey|🔥',                   'Grey',          FOUND],
  ['Grey/Катя',                 'Grey',          FOUND],
  ['Grey • Вася',               'Grey',          FOUND],
  ['Grey — Вася',               'Grey',          FOUND],
  ['Grey Fox 🔥',               'Grey Fox',      FOUND],  // вложенное «Grey» не мешает
  ['старый лис / Вася',     'старый лис',  FOUND],
  ['Ян Петров',                 'Ян',            FOUND],  // короткий ник: связь с ⚠️
  ['Grey (Катя) Hawk',         'Grey',          RULE],   // по правилу бьёт вхождение
  ['Grey猫',                    undefined,       NONE],   // иероглиф — буква
  ['猫Grey',                    undefined,       NONE],
  ['-Nick_42-野呂',            undefined,       NONE],
  ['Grey2',                     undefined,       NONE],
  ['2Grey',                     undefined,       NONE],
  ['Grey_test',                 undefined,       NONE],
  ['test_Grey',                 undefined,       NONE],
  ['Grey-test',                 undefined,       NONE],
  ['test-Grey',                 undefined,       NONE],
  ['Wolf_Dog',                 undefined,       NONE],
  ['Hawk-2',                   undefined,       NONE],
  ['Tank#12',                 undefined,       NONE],
  ['Red Moon1362',              'Red Moon1362@live', RULE],   // хвост платформы пишет система
  ['Red Moon1362 (Вася)',       'Red Moon1362@live', RULE],
  ['Red Moon1362@live',         'Red Moon1362@live', RULE],
  ['Катя Red Moon1362',         'Red Moon1362@live', FOUND],
  ['Red Moon13620',             undefined,       NONE],   // хвост не отменяет границу
  ['Owl',                       undefined,       AMB],    // «Owl@psn» без хвоста = «Owl»
  ['Longnick12345678',          'Longnick12345678', RULE],   // ник предельной длины (16)
  ['Longnick123456789 (Вася)',  'Longnick12345678', FOUND],  // обрезан при создании
  ['XLongnick12345678',         undefined,       NONE],   // слева граница нужна
  ['Nick_420',                  undefined,       NONE],   // не предельный — справа граница нужна
  ['Вася',                      undefined,       NONE],
  ['Grey и Hawk',              undefined,       AMB],
  ['Grey / Grey Fox',           undefined,       AMB],    // два разных вхождения
  ['Grey (Hawk)',              undefined,       AMB],    // оба по правилу
  ['Ёжик',                      undefined,       AMB],    // два ника с одним ключом
];
console.log('\n== discordEvidence_');
CASES.forEach(([name, nick, kind]) => {
  const e = ev(name);
  const got = e.why ? AMB : !e.nick ? NONE : e.rank === R.rule ? RULE : e.rank === R.found ? FOUND : '?';
  check(got === kind && e.nick === nick,
    `«${name}» → ${kind}${nick ? ' ' + nick : ''}; получено ${JSON.stringify(e)}`);
});

// ── Разбор заявок ────────────────────────────────────────────────
const D = require('vm').runInContext('D_SCHEMA', p.ctx);
const row = o => D.map(k => String(o[k] || ''));
const member = (id, name) => ({ user: { id: id, username: 'u' + id }, nick: name, roles: [] });
const RS = ['Grey', 'Hawk', 'Nick_42', 'NewNick'];
const UID = { Grey: '101', Hawk: '102', Nick_42: '103', NewNick: '555' };
const roster = {
  nicks: RS, inRoster: Object.fromEntries(RS.map(n => [n, true])),
  uidByNick: UID, nickByUid: Object.fromEntries(Object.entries(UID).map(([n, u]) => [u, n])),
};
const reconcile = (rows, members) =>
  p.call('discordReconcile_', rows.map(row), members, {}, roster, new Date('2026-09-28T12:00:00Z'));
const byId = (res, id) => {
  const r = res.rows.find(x => x[0] === id);
  return r && { nick: r[D.indexOf('nick')], link: r[D.indexOf('link')], status: r[D.indexOf('status')],
                uid: r[D.indexOf('wt_uid')], note: r[D.indexOf('note')] };
};

console.log('\n== discordReconcile_');
{
  const res = reconcile([], [member('1', '-Nick_42- 野呂'), member('2', 'Катя Grey'), member('3', 'Гость')]);
  const a = byId(res, '2');
  check(a && a.nick === 'Grey' && a.link === 'auto' && a.status === 'mismatch' && /не по правилу/.test(a.note),
    'новый участник по вхождению → связь auto, mismatch с пометкой: ' + JSON.stringify(a));
  check(!byId(res, '1') && res.guests === 2 && res.guestNames.includes('Гость'),
    '«-Nick_42-» не в этом ростере и «Гость» → гости, в D не пишутся');
  check(res.events.some(e => /⚠️ имя не по правилу/.test(e)), 'событие 🔗 с ⚠️');
}
{
  // Связь по вхождению уступает претенденту по правилу.
  const res = reconcile([{ discord_id: '2', name: 'Катя Grey', link: 'auto', nick: 'Grey', wt_uid: '101' }],
    [member('2', 'Катя Grey'), member('4', 'Grey (Саша)')]);
  const old = byId(res, '2'), neu = byId(res, '4');
  check(neu && neu.nick === 'Grey' && neu.status === 'ok', 'по правилу забирает ник: ' + JSON.stringify(neu));
  check(old.link === '' && old.status === 'none' && /перешёл к Grey \(Саша\)/.test(old.note),
    'связь по вхождению снята с пометкой: ' + JSON.stringify(old));
  check(res.events.some(e => /^🔀 Grey: /.test(e)), 'событие 🔀');
}
{
  // Липкая связь (имя разошлось) держит ник против претендента по правилу.
  const res = reconcile([{ discord_id: '5', name: 'Вася', link: 'auto', nick: 'Hawk', wt_uid: '102' }],
    [member('5', 'Вася'), member('6', 'Hawk')]);
  const old = byId(res, '5'), neu = byId(res, '6');
  check(old.nick === 'Hawk' && old.status === 'mismatch' && /не совпадает/.test(old.note),
    'липкая связь осталась, mismatch: ' + JSON.stringify(old));
  check(neu && neu.link === '' && neu.status === 'none' && /уже связан/.test(neu.note),
    'претендент — «ник уже связан»: ' + JSON.stringify(neu));
}
{
  // Действующая связь по правилу держит ник при равенстве.
  const res = reconcile([{ discord_id: '7', name: 'Hawk (Иван)', link: 'auto', nick: 'Hawk', wt_uid: '102' }],
    [member('7', 'Hawk (Иван)'), member('8', 'Hawk')]);
  check(byId(res, '7').status === 'ok' && /уже связан/.test(byId(res, '8').note), 'равенство — у действующей');
}
{
  // Ручная связь бьёт всех.
  const res = reconcile([
    { discord_id: '9', name: 'Кто-то', link: 'manual', nick: 'Nick_42' },
    { discord_id: '10', name: 'Nick_42', link: 'auto', nick: 'Nick_42', wt_uid: '103' },
  ], [member('9', 'Кто-то'), member('10', 'Nick_42')]);
  check(byId(res, '9').nick === 'Nick_42' && byId(res, '9').link === 'manual' && byId(res, '9').status === 'mismatch',
    'ручная держит ник (имя не по правилу — mismatch)');
  check(byId(res, '10').link === '' && /перешёл/.test(byId(res, '10').note), 'auto уступила ручной');
}
{
  // Два равных претендента без действующей связи — спорно.
  const res = reconcile([], [member('11', 'Grey'), member('12', 'Grey (Катя)')]);
  check(byId(res, '11').status === 'ambiguous' && byId(res, '12').status === 'ambiguous', 'два по правилу — ambiguous');
}
{
  // Переименование в игре: связь по UID, имя в Discord старое.
  const res = reconcile([{ discord_id: '13', name: 'OldNick (Вася)', link: 'auto', nick: 'OldNick', wt_uid: '555' }],
    [member('13', 'OldNick (Вася)')]);
  const r = byId(res, '13');
  check(r.nick === 'NewNick' && r.status === 'mismatch' && /не совпадает/.test(r.note),
    'ник сменился в игре → NewNick, mismatch: ' + JSON.stringify(r));
}
{
  // Имя указало на другого игрока — связь переходит, UID от нового ника.
  const res = reconcile([{ discord_id: '14', name: 'Hawk', link: 'auto', nick: 'Grey', wt_uid: '101' }],
    [member('14', 'Hawk')]);
  const r = byId(res, '14');
  check(r.nick === 'Hawk' && r.uid === '102' && r.status === 'ok' && /перепривязан Grey → Hawk/.test(r.note),
    'перепривязка с новым UID: ' + JSON.stringify(r));
}
{
  // Ушедший с сервера не участвует; его ник свободен для других.
  const res = reconcile([{ discord_id: '15', name: 'Grey', link: 'auto', nick: 'Grey', wt_uid: '101' }],
    [member('16', 'Grey (Катя)')]);
  check(byId(res, '15').status === 'left' && byId(res, '16').nick === 'Grey' && byId(res, '16').status === 'ok',
    'ушедший — left, ник достаётся присутствующему');
}

// ── Ключ для Discord: удачный первым, не довёзший — в конец ─────
{
  const vm = require('vm');
  vm.runInContext(`
    var RELAY_T_ = { calls: [], bad: {}, burned: {}, fault: {} };
    proxyPool_ = function () { return [5, 6, 7].map(function (id) { return { id: id, service: 'scraperapi', key: 'k' }; }); };
    proxyActiveId_ = function () { return 5; };
    proxyBurned_ = function (id) { return RELAY_T_.burned[id] || null; };
    proxyBurn_ = function (id, why) { RELAY_T_.burned[id] = { why: why }; };
    discordApiViaProxy_ = function (token, path, key) {
      RELAY_T_.calls.push(key.id);
      if (RELAY_T_.fault[key.id]) return { code: 402, proxyCode: 402, text: 'credits', fromTarget: false };
      if (RELAY_T_.bad[key.id]) return { code: 500, proxyCode: 500, text: 'Request failed', fromTarget: false };
      return { code: 200, json: {}, text: '{}', fromTarget: true };
    };
    PropertiesService.getScriptProperties().deleteProperty(DISCORD.RELAY_PROP);`, p.ctx);
  const run = setup => JSON.parse(vm.runInContext(`(function () {
    RELAY_T_.calls = []; ${setup}
    const r = discordRelay_('t', '/x');
    return JSON.stringify({ ok: r.fromTarget, calls: RELAY_T_.calls, st: discordRelayState_() });
  })()`, p.ctx));

  let r = run('RELAY_T_.bad = { 5: true };');
  check(r.ok && r.calls.join() === '5,6' && r.st.ok === 6 && r.st.skip['5'] > 0,
    '#5 не довёз → #6, #5 отложен: ' + JSON.stringify(r));
  r = run('');
  check(r.ok && r.calls.join() === '6', 'следующий час сразу с #6: ' + r.calls.join());
  r = run('RELAY_T_.bad = { 6: true };');
  check(r.ok && r.calls.join() === '6,7' && r.st.ok === 7, '#6 сломался → #7, отложенный #5 не трогаем: ' + r.calls.join());
  r = run('RELAY_T_.bad = { 7: true };');
  check(r.ok && r.calls.join() === '7,5' && r.st.ok === 5 && !r.st.skip['5'],
    'все отложены — пробуем отложенных, ожил #5 — снова первый: ' + r.calls.join());
  r = run('RELAY_T_.bad = {}; RELAY_T_.fault = { 5: true };');
  check(r.ok && r.calls.join() === '5,6' && r.burned === undefined && vm.runInContext('RELAY_T_.burned[5] && RELAY_T_.burned[5].why', p.ctx) === 'quota',
    'улика про кредиты жжёт именно #5: ' + r.calls.join());
}

const bad = p.gas.state.logs.filter(l => /is not defined|ReferenceError|TypeError/.test(l));
check(!bad.length, 'журнал без ошибок ' + bad.join(' | '));
console.log('\n' + (failed ? 'ПРОВАЛОВ: ' + failed : 'ВСЕ ПРОВЕРКИ ПРОШЛИ'));
process.exit(failed ? 1 : 0);
