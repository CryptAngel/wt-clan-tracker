'use strict';
const assert = require('assert');
const vm = require('vm');
const { load } = require('./harness');
const p = load({ secrets: 'example' });
assert.deepStrictEqual(p.loadErrors, []);
const run = code => vm.runInContext(code, p.ctx);
const date = s => `new Date('${s}')`;
for (const [time, season] of [
  ['2026-11-01T00:00:00Z', '2026S5'], ['2026-11-01T13:59:59Z', '2026S5'],
  ['2026-11-01T14:00:00Z', '2026S6'], ['2027-01-01T13:59:59Z', '2026S6'],
  ['2027-01-01T14:00:00Z', '2027S1'],
]) {
  assert.strictEqual(run(`wtSqbSeasonId_(${date(time)})`), season, time);
  assert.strictEqual(run(`seasonId_(${date(time)})`), season, time);
  if (typeof p.ctx.sqrSeasonId_ === 'function') assert.strictEqual(run(`sqrSeasonId_(${date(time)})`), season, time);
}
assert.strictEqual(run(`seasonStart_(${date('2026-11-01T07:00:00Z')}).toISOString()`), '2026-09-01T14:00:00.000Z');
assert.strictEqual(run(`maintSeasonStartMs_(Date.parse('2026-11-01T07:00:00Z'))`), Date.parse('2026-09-01T14:00:00Z'));
assert.strictEqual(run(`wtSqbScheduleTarget_(${date('2026-11-01T03:00:00Z')})`), '2026S6');
const text = 'Сезон 01.11.2026 — 31.12.2026\n' + [
  '1 неделя мах БР 14.7 (01.11 — 08.11)', '2 неделя мах БР 12.0 (09.11 — 15.11)',
  '3 неделя мах БР 10.7 (16.11 — 22.11)', '4 неделя мах БР 9.7 (23.11 — 29.11)',
  '5 неделя мах БР 8.7 (30.11 — 06.12)', '6 неделя мах БР 7.3 (07.12 — 13.12)',
  '7 неделя мах БР 6.3 (14.12 — 20.12)', '8 неделя мах БР 5.7 (21.12 — 27.12)',
  'До конца сезона мах БР 4.7 (28.12 — 31.12)',
].join('\n');
const schedule = JSON.parse(run(`JSON.stringify(wtSqbScheduleParse_(${JSON.stringify(text)}))`));
assert.strictEqual(schedule.season, '2026S6');
assert.strictEqual(schedule.weeks.length, 9);
assert.strictEqual(run(`wtSqbScheduleParse_(${JSON.stringify(text.replace('09.11 — 15.11', '10.11 — 15.11'))})`), null);
assert.strictEqual(run(`wtSqbScheduleWeek_(${JSON.stringify(schedule)}, '2026-11-08').br`), '14.7');
assert.strictEqual(run(`wtSqbScheduleWeek_(${JSON.stringify(schedule)}, '2026-11-09').br`), '12.0');
assert.strictEqual(run(`wtSqbScheduleWeek_(${JSON.stringify(schedule)}, '2026-12-31').br`), '4.7');

let attempts = 0, ready = false;
p.ctx.UrlFetchApp.fetch = () => { attempts++; return {
  getResponseCode: () => ready ? 200 : 503,
  getContentText: () => JSON.stringify({ post_stream: { posts: [{ cooked: text.replace(/\n/g, '<br>') }] } }),
}; };
run(`wtSqbScheduleRead_(${date('2026-11-01T01:00:00Z')}, null)`);
const failedAttempts = attempts;
run(`wtSqbScheduleRead_(${date('2026-11-01T01:59:59Z')}, null)`);
assert.strictEqual(attempts, failedAttempts, 'не чаще часа после сбоя');
ready = true;
assert.strictEqual(run(`wtSqbScheduleRead_(${date('2026-11-01T02:00:00Z')}, null, '2026S6').season`), '2026S6');
const got = attempts;
run(`wtSqbScheduleRead_(${date('2026-11-01T23:59:59Z')}, null, '2026S6')`);
assert.strictEqual(attempts, got, 'после успеха не чаще суток');
run(`wtSqbScheduleRead_(${date('2026-11-02T02:00:00Z')}, null, '2026S6')`);
assert(attempts > got, 'ежесуточное обновление');

const sent = [];
p.ctx.discordHookSend_ = (hook, payload, opts) => {
  sent.push({ hook, payload, opts }); return { ok: true, id: opts.msgId || 'schedule1' };
};
run(`discordSeasonSchedule_(${JSON.stringify(schedule)}, 'DAILY', ${date('2026-11-01T02:00:00Z')})`);
assert.strictEqual(sent.length, 1, 'публикация сразу после получения, раньше 17 МСК');
assert.strictEqual(sent[0].hook, 'DAILY');
run(`discordSeasonSchedule_(${JSON.stringify(schedule)}, 'DAILY', ${date('2026-11-01T14:30:00Z')})`);
assert.strictEqual(sent.length, 1, 'повтор тика не дублирует пост');
const revised = JSON.parse(JSON.stringify(schedule)); revised.weeks[0].br = '14.3';
run(`discordSeasonSchedule_(${JSON.stringify(revised)}, 'DAILY', ${date('2026-11-02T15:00:00Z')})`);
assert.strictEqual(sent.length, 2);
assert.strictEqual(sent[1].opts.msgId, 'schedule1', 'изменения правят тот же пост');
assert.strictEqual(sent[1].payload.embeds[0].fields.length, 9);
run(`PropertiesService.getScriptProperties().deleteProperty('DISCORD_SEASON_SCHEDULE')`);
run(`discordSeasonSchedule_(${JSON.stringify(schedule)}, 'DAILY', ${date('2026-11-05T15:00:00Z')})`);
assert.strictEqual(sent.length, 2, 'установка посреди сезона не шлёт старое объявление');
// Оба модуля получают исправление; канал выбирается по приоритету одного отправителя.
const stores = [null, null], rebuilt = [0, 0], dispatched = [];
p.ctx.wtModules_ = () => stores.map((_, i) => ({ seasonSchedule: {
  read: () => stores[i], write: (ss, s) => { stores[i] = s; },
  changed: () => rebuilt[i]++, hook: () => 'DAILY' + i,
} })).concat([{ postSeasonSchedule: (s, hook) => dispatched.push({ s, hook }) }]);
run(`wtSqbScheduleTick_(null, ${date('2026-11-05T15:00:00Z')})`);
assert.deepStrictEqual(rebuilt, [1, 1]);
assert(stores.every(s => s.season === '2026S6'));
assert.strictEqual(dispatched[0].hook, 'DAILY1');
run(`wtSqbScheduleTick_(null, ${date('2026-11-05T15:30:00Z')})`);
assert.deepStrictEqual(rebuilt, [1, 1], 'неизменившееся расписание не пересобирает витрину');

// Английский текст: год только в конце дат сезона; заголовка в теле поста нет.
const en = text.replace(/^.*\n/, '').replace(/неделя/g, 'week').replace('До конца сезона', 'Until the end of season,').replace(/БР/g, 'BR');
const parse = (t, s) => JSON.parse(run(`JSON.stringify(wtSqbScheduleParse_(${JSON.stringify(t)}, ${JSON.stringify(s || '')}))`));
assert.deepStrictEqual(parse('Season Schedule for Squadron Battles (01.11 - 31.12.2026)\n' + en), schedule);
assert.deepStrictEqual(parse(en, '2026S6'), schedule);
assert.strictEqual(parse(en), null, 'без заголовка и сезона год неизвестен');
assert.strictEqual(parse(en, '2027S1'), null, 'недели чужого сезона');
assert.strictEqual(parse(text.replace('мах БР 9.7 (23.11 — 29.11)', '')), null, 'пропущена неделя');
assert.deepStrictEqual(parse(text.replace(/\n/g, '')), schedule, 'поле ввода склеивает строки');

// Ввод через меню и напоминание — чистый стенд.
const q = load({ secrets: 'example' });
const qrun = code => vm.runInContext(code, q.ctx);
const prop = k => qrun(`PropertiesService.getScriptProperties().getProperty('${k}')`);
const RealDate = qrun('Date');
const at = iso => { q.ctx.__now = Date.parse(iso); qrun(`Date = class extends __RealDate { constructor(...a) { a.length ? super(...a) : super(__now); } static now() { return __now; } }`); };
q.ctx.__RealDate = RealDate;
const s1 = ['Сезон 01.01.2027 — 28.02.2027', '1 неделя мах БР 14.7 (01.01 — 10.01)', '2 неделя мах БР 12.0 (11.01 — 31.01)', 'До конца сезона мах БР 4.7 (01.02 — 28.02)'].join('\n');
let answer = '', confirm = 'YES', alerts = [], fetches = 0, page = text;
q.ctx.SpreadsheetApp.getUi = () => ({
  Button: { OK: 'OK', YES: 'YES' }, ButtonSet: {},
  prompt: () => ({ getSelectedButton: () => 'OK', getResponseText: () => answer }),
  alert: (t, m) => { alerts.push(m); return confirm; },
});
q.ctx.UrlFetchApp.fetch = () => { fetches++; return { getResponseCode: () => 200,
  getContentText: () => JSON.stringify({ post_stream: { posts: [{ cooked: page.replace(/\n/g, '<br>') }] } }) }; };
const notes = [], posts = []; let reply = { ok: false, retry: true, reason: 'сбой' }, store = null;
q.ctx.wtModules_ = () => [
  { seasonSchedule: { read: () => store, write: (ss, s) => { store = s; }, hook: () => 'DAILY' } },
  { postSeasonSchedule: s => posts.push(s && s.season), notifyAdmins: t => { notes.push(t); return reply; } },
];
const tick = iso => { at(iso); qrun('wtSqbScheduleTick_(null, new Date())'); };

at('2026-12-28T10:00:00Z');
answer = 'не расписание'; qrun('sqbScheduleDialog()');
assert(/Не разобрал/.test(alerts.pop()) && !prop('WT_SQB_BR_MANUAL'), 'мусор не сохраняется');
answer = s1.replace(/2027/g, '2028'); qrun('sqbScheduleDialog()');
assert(/Не разобрал/.test(alerts.pop()) && !prop('WT_SQB_BR_MANUAL'), 'чужой год не сохраняется');
answer = 'Сезон 01.09.2026 — 31.10.2026\n1 неделя мах БР 14.7 (01.09 — 30.09)\n2 неделя мах БР 9.7 (01.10 — 31.10)'; qrun('sqbScheduleDialog()');
assert(/Не разобрал/.test(alerts.pop()) && !prop('WT_SQB_BR_MANUAL'), 'прошлый сезон не сохраняется');
answer = s1; confirm = 'NO'; qrun('sqbScheduleDialog()');
assert(!prop('WT_SQB_BR_MANUAL'), 'без подтверждения не сохраняется');

tick('2027-01-01T14:30:00Z'); tick('2027-01-01T17:59:00Z');
assert.strictEqual(notes.length, 0, 'до 21:00 МСК молчит');
tick('2027-01-01T18:00:00Z'); assert.strictEqual(notes.length, 1);
reply = { ok: true };
tick('2027-01-01T18:30:00Z'); assert.strictEqual(notes.length, 2, 'после сбоя повтор');
tick('2027-01-01T19:00:00Z'); tick('2027-01-02T19:00:00Z');
assert.strictEqual(notes.length, 2, 'удачное напоминание одно');

confirm = 'YES'; alerts = []; qrun('sqbScheduleDialog()');
assert(/2027S1/.test(alerts[0]) && /БР 14.7 \(01.01 — 10.01\)/.test(alerts[0]), 'показан разбор');
page = s1.replace('14.7', '13.7'); fetches = 0;
tick('2027-01-04T19:00:00Z');
assert.strictEqual(fetches, 0, 'введённый сезон с форума не читается');
assert.strictEqual(store.weeks[0].br, '14.7');
assert.strictEqual(posts.pop(), '2027S1');
tick('2027-03-01T18:00:00Z');
assert.strictEqual(notes.length, 3, 'новый сезон — новое напоминание');
assert(fetches > 0, 'следующий сезон снова ищется на форуме');

// Ввод заранее не трогает текущий сезон.
at('2027-04-28T10:00:00Z');
answer = 'max BR 14.7 (01.05 - 31.05) max BR 9.7 (01.06 - 30.06)'; qrun('sqbScheduleDialog()');
assert(/первый день сезона, 01.05/.test(alerts.pop()));
tick('2027-04-28T10:30:00Z'); assert.notStrictEqual(store.season, '2027S3');
tick('2027-05-01T14:30:00Z'); assert.strictEqual(store.season, '2027S3'); assert.strictEqual(posts.pop(), '2027S3');
console.log('Ввод расписания через меню, английский текст, напоминание: ВСЁ ПРОШЛО');
console.log('Календарь, 9 периодов, часовые/суточные повторы, ранняя публикация и правка: ВСЁ ПРОШЛО');
