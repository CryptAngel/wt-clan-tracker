// Синтетика сопоставления Discord ↔ ростер: улика из имени (rule / found /
// спорно) и разбор заявок в discordReconcile_ (сильнейшая улика, действующая
// связь при равенстве, липкость, ручная). Код выхода 0 — всё прошло.
'use strict';
const { load } = require('./harness');

let failed = 0;
function check(cond, label) { console.log((cond ? '   ✅ ' : '   ❌ ') + label); if (!cond) failed++; }

const p = load({ secrets: 'example' });
// Модули не из этого репозитория могли бы сами отвечать на проверяемые поля.
Object.keys(p.ctx).filter(k => /^wtModule_/.test(k) && !/_(squadron|discord)$/.test(k)).forEach(k => { p.ctx[k] = undefined; });
check(!p.loadErrors.length, 'загрузка ' + p.loadErrors.join('; '));
const R = JSON.parse(require('vm').runInContext('JSON.stringify(DISCORD_RANK)', p.ctx));

// ── Улика из имени ───────────────────────────────────────────────
const ROSTER = ['-Nick_42-', 'Grey', 'Grey Fox', 'Wolf_D', 'Hawk', 'Tank#1', 'Tank',
  'Nick_42', 'старый лис', 'Ёжик', 'Ежик', 'Red Moon1362@live', 'Ян',
  'Longnick12345678', 'Owl', 'Owl@psn', 'Voltrix#5', 'Куки#3'];
const index = p.call('discordRosterIndex_', ROSTER);
const ev = name => p.call('discordEvidence_', name, index);

const RULE = 'rule', FOUND = 'found', HINT = 'hint', AMB = 'amb', NONE = 'none';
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
  ['Grey Fox 🔥',               'Grey Fox',      RULE],  // вложенное «Grey» не мешает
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
  ['Red Moon1362',              'Red Moon1362@live', HINT],   // без хвоста — другой ник: офицеру
  ['Red Moon1362 (Вася)',       'Red Moon1362@live', HINT],
  ['Red Moon1362@live',         'Red Moon1362@live', RULE],
  ['Катя Red Moon1362',         'Red Moon1362@live', HINT],
  ['Voltrix',                   'Voltrix#5',     HINT],   // хвост «#N» пишет система
  ['Voltrix [Никита]',          'Voltrix#5',     HINT],
  ['куки',                      'Куки#3',        HINT],
  ['Voltrix#5',                 'Voltrix#5',     RULE],
  ['Voltrix#5 [Никита]',        'Voltrix#5',     RULE],
  ['Voltrix | Саша',            'Voltrix#5',     HINT],
  ['Voltrix 野呂',              'Voltrix#5',     HINT],
  ['Voltrix5',                  undefined,       NONE],
  ['Voltrix#55',                undefined,       NONE],
  ['Red Moon13620',             undefined,       NONE],   // хвост не отменяет границу
  ['Owl',                       'Owl',           RULE],   // ник целиком бьёт «Owl@psn» без хвоста
  ['Tank',                      'Tank',          RULE],   // и «Tank#1» без хвоста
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
  const got = e.why ? AMB : !e.nick ? NONE : e.rank === R.rule ? RULE : e.rank === R.found ? FOUND :
              e.rank === R.hint ? HINT : '?';
  check(got === kind && e.nick === nick,
    `«${name}» → ${kind}${nick ? ' ' + nick : ''}; получено ${JSON.stringify(e)}`);
});

// ── Разбор заявок ────────────────────────────────────────────────
const D = require('vm').runInContext('D_SCHEMA', p.ctx);
const row = o => D.map(k => String(o[k] || ''));
const member = (id, name) => ({ user: { id: id, username: 'u' + id }, nick: name, roles: [] });
const RS = ['Grey', 'Hawk', 'Nick_42', 'NewNick', 'Voltrix#5', 'Owl@psn'];
const UID = { Grey: '101', Hawk: '102', Nick_42: '103', NewNick: '555', 'Voltrix#5': '113646165', 'Owl@psn': '777' };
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
  check(byId(res, '9').nick === 'Nick_42' && byId(res, '9').link === 'manual' && byId(res, '9').status === 'ok',
    'ручная держит ник и подтверждает личность независимо от имени');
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

{
  // Ник без хвоста — и по правилу, и внутри имени — подсказка, не связь.
  const res = reconcile([], [member('20', 'Voltrix [Никита]'), member('21', 'Катя Owl')]);
  const v = byId(res, '20'), o = byId(res, '21');
  check(v && v.status === 'hint' && v.nick === 'Voltrix#5' && v.link === '' && v.uid === '' && /manual/.test(v.note),
    'Voltrix [Никита] → hint, ник готов, link пуст: ' + JSON.stringify(v));
  check(o && o.status === 'hint' && o.nick === 'Owl@psn' && o.link === '', 'Катя Owl → hint: ' + JSON.stringify(o));
  check(res.hints.length === 2 && res.hints[0].row === 2 && res.hints[1].nick === 'Owl@psn' && !res.events.length,
    'две подсказки, строки листа 2 и 3, связей нет: ' + JSON.stringify(res.hints));
  const again = p.call('discordReconcile_', res.rows, [member('20', 'Voltrix [Никита]'), member('21', 'Катя Owl')], {},
    roster, new Date('2026-09-28T13:00:00Z'));
  check(!again.hints.length && byId(again, '21').status === 'hint', 'следующий скан: hint держится, повтора нет');
  // Связь, которую успела сделать 4.2.3 по нику без хвоста, — назад в подсказку.
  const was = reconcile([{ discord_id: '20', name: 'Voltrix [Никита]', link: 'auto', nick: 'Voltrix#5',
    wt_uid: '113646165', status: 'ok' }], [member('20', 'Voltrix [Никита]')]);
  const w = byId(was, '20');
  check(w.status === 'hint' && w.link === '' && w.nick === 'Voltrix#5' && w.uid === '' && was.hints.length === 1,
    'auto по нику без хвоста → hint и сообщение: ' + JSON.stringify(w));
}
{
  // Офицер принял: manual при готовом нике → связь; отказал: manual и пустой nick.
  const res = reconcile([], [member('22', 'Voltrix | Саша'), member('23', 'Owl 🔥')]);
  check(byId(res, '22').status === 'hint' && byId(res, '23').status === 'hint' && res.hints.length === 2,
    'две подсказки');
  const acc = res.rows.map(r => r.slice());
  acc[0][D.indexOf('link')] = 'manual';
  acc[1][D.indexOf('link')] = 'manual'; acc[1][D.indexOf('nick')] = '';
  const r2 = p.call('discordReconcile_', acc, [member('22', 'Voltrix | Саша'), member('23', 'Owl 🔥')], {}, roster,
    new Date('2026-09-28T14:00:00Z'));
  const a = byId(r2, '22'), n = byId(r2, '23');
  check(a.link === 'manual' && a.nick === 'Voltrix#5' && a.status === 'ok' && a.uid === '113646165' &&
    !/не по правилу/.test(a.note), 'принято → manual с UID и обычным значком: ' + JSON.stringify(a));
  check(n.status === 'none' && n.nick === '' && !r2.hints.length, 'отказ → none, подсказок нет: ' + JSON.stringify(n));
}
{
  // Ник уже связан — подсказки нет; ник ушёл из ростера — hint снимается.
  const res = reconcile([], [member('24', 'Voltrix#5'), member('25', 'Катя Voltrix')]);
  check(byId(res, '24').status === 'ok' && byId(res, '25').status === 'none' && !res.hints.length,
    'Voltrix#5 связан, «Катя Voltrix» без подсказки');
  const prev = reconcile([], [member('26', 'Катя Voltrix')]);
  const gone = p.call('discordReconcile_', prev.rows, [member('26', 'Катя Voltrix')], {},
    Object.assign({}, roster, { nicks: ['Grey'], inRoster: { Grey: true } }), new Date('2026-09-28T15:00:00Z'));
  check(prev.rows[0][D.indexOf('status')] === 'hint' && gone.rows[0][D.indexOf('status')] === 'none' &&
    gone.rows[0][D.indexOf('nick')] === '', 'ник ушёл из ростера → hint снят, ник очищен');
}
{
  // Отправка не удалась — строки не остаются в hint, следующий скан предложит снова.
  const vm = require('vm');
  const out = JSON.parse(vm.runInContext(`(function () {
    const sent = [], keep = discordSendChunks_, R = ${JSON.stringify(roster)};
    const m = [{ user: { id: '30', username: 'volt' }, nick: 'Voltrix 野呂', roles: [] }];
    discordSendChunks_ = function (lines) { sent.push(lines.join('\\n')); return { ok: false, reason: 'HTTP 429' }; };
    const res = discordReconcile_([], m, {}, R, new Date('2026-09-28T12:00:00Z'));
    discordPostHints_(res);
    const failed = { status: res.rows[0][DC.STATUS], nick: res.rows[0][DC.NICK], counts: res.counts };
    discordSendChunks_ = function (lines) { sent.push(lines.join('\\n')); return { ok: true }; };
    const res2 = discordReconcile_(res.rows, m, {}, R, new Date('2026-09-28T13:00:00Z'));
    discordPostHints_(res2);
    discordSendChunks_ = keep;
    return JSON.stringify({ failed: failed, hints2: res2.hints.length, status2: res2.rows[0][DC.STATUS], sent: sent });
  })()`, p.ctx));
  check(out.failed.status === 'none' && out.failed.nick === '' && !out.failed.counts.hint && out.failed.counts.none === 1,
    'сбой отправки → none: ' + JSON.stringify(out.failed));
  check(out.hints2 === 1 && out.status2 === 'hint' && out.sent.length === 2, 'следующий скан — подсказка снова и отправлена');
  check(/строка 2: «Voltrix 野呂» \(@volt\) → `Voltrix#5`/.test(out.sent[1]) && /колонку J \(link\)/.test(out.sent[1]) &&
    /очистите I \(nick\)/.test(out.sent[1]), 'текст: строка, ник, колонки J и I\n' + out.sent[1]);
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

console.log('\n== discordHookSend_: свойство или адрес, правка, файл, 1015');
{
  const vm = require('vm');
  const calls = [];
  let answer = () => ({ code: 200, text: '{"id":"55"}' });
  const fetch0 = p.ctx.UrlFetchApp;
  p.ctx.UrlFetchApp = { fetch(url, o) {
    calls.push({ url, method: o.method, multi: typeof o.payload === 'object', keys: Object.keys(o.payload), names: typeof o.payload === 'object' ? Object.keys(o.payload).filter(k => /^files/.test(k)).map(k => o.payload[k].name) : [],
                 body: JSON.parse(typeof o.payload === 'object' ? o.payload.payload_json : o.payload) });
    const a = answer(); return { getResponseCode: () => a.code, getContentText: () => a.text };
  } };
  const send = (hook, opts) => JSON.parse(vm.runInContext(
    `JSON.stringify(discordHookSend_(${JSON.stringify(hook)}, { embeds: [{ title: 't' }] }, ${JSON.stringify(opts || {})}))`, p.ctx));
  vm.runInContext(`PropertiesService.getScriptProperties().setProperty('HOOK_T', 'https://discord.test/h')`, p.ctx);
  const a = send('HOOK_T');
  const b = send('https://discord.test/direct', { msgId: '77' });
  const c = send('HOOK_T', { file: { name: 'f.md', text: '# x', type: 'text/markdown' } });
  const d = send('NO_SUCH_HOOK');
  const many = JSON.parse(vm.runInContext(`(function () {
    const blob = () => ({ name: 'raw', setName(n) { this.name = n; return this; } });
    return JSON.stringify(discordHookSend_('HOOK_T', { content: 'x' }, { files: [{ name: 'a.png', blob: blob() }, { name: 'b.webp', blob: blob() }] }));
  })()`, p.ctx));
  const f = calls.pop();
  answer = () => ({ code: 429, text: 'error code: 1015' });
  const e = send('HOOK_T');
  p.ctx.UrlFetchApp = fetch0;
  check(a.ok && a.id === '55' && calls[0].url === 'https://discord.test/h?wait=true' && calls[0].method === 'post' &&
        JSON.stringify(calls[0].body.allowed_mentions) === '{"parse":[]}', 'по имени свойства — новое сообщение, без пингов');
  check(b.ok && calls[1].url === 'https://discord.test/direct/messages/77' && calls[1].method === 'patch', 'по адресу — правка сообщения');
  check(c.ok && calls[2].multi && calls[2].body.attachments[0].filename === 'f.md', 'файл — multipart с вложением');
  check(many.ok && f.keys.join() === 'payload_json,files[0],files[1]' && f.names.join() === 'a.png,b.webp' &&
        JSON.stringify(f.body.attachments) === '[{"id":0,"filename":"a.png"},{"id":1,"filename":"b.webp"}]' &&
        JSON.stringify(f.body.allowed_mentions) === '{"parse":[]}', 'несколько картинок — каждая своим вложением, без пингов');
  check(!d.ok && d.fatal && /нет NO_SUCH_HOOK/.test(d.reason), 'нет свойства — отказ без запроса');
  check(!e.ok && e.retry && calls.length === 4, '1015 — retry сразу, без повторов в этом выполнении');
}

console.log('\n== адрес вебхука не выходит наружу при сетевой ошибке');
{
  const vm = require('vm'), fetch0 = p.ctx.UrlFetchApp, from = p.gas.state.logs.length, secret = 'S'.repeat(40);
  vm.runInContext(`PropertiesService.getScriptProperties().setProperty('HOOK_S', 'https://discord.com/api/webhooks/123456/${secret}')`, p.ctx);
  p.ctx.UrlFetchApp = { fetch(url) { throw new Error('Address unavailable: ' + url); } };
  const out = ["discordHookSend_('HOOK_S', { content: 'x' })", "discordWebhookSendPayload_({ content: 'x' }, 'HOOK_S')", "discordWebhookEdit_('5', { content: 'x' }, 'HOOK_S')",
    `{ text: discordErrorText_(new Error('Address unavailable: https://api.scraperapi.com/?api_key=${secret}&url=x')) }`].map(c => vm.runInContext(`(function (r) { return String(r.reason || r.text); })(${c})`, p.ctx));
  p.ctx.UrlFetchApp = fetch0;
  const all = out.concat(p.gas.state.logs.slice(from)).join('\n');
  check(!all.includes(secret) && out.every(x => /Address unavailable/.test(x)), 'ни в ответе, ни в журнале: ' + out.join(' | '));
}

// ── Поля других модулей ──────────────────────────────────────────
const withModule = (fields, fn, name) => {
  const X = p.ctx, key = 'wtModule_' + (name || 'probe');
  const reset = () => require('vm').runInContext('DISCORD_NICK_DECOR_ = null; WT_MODULE_ON_ = null;', X);
  X[key] = () => Object.assign({ name: name || 'probe', title: 'P', version: '1' }, fields); reset();
  try { return fn(); } finally { delete X[key]; reset(); }
};

console.log('\n== nickDecor');
{
  const N = ['Abc', 'Ab c', 'Ян', 'Grey', 'Grey Fox', 'Tank#1', 'Tank', 'Voltrix#5', 'Longnick12345678'], ix = p.call('discordRosterIndex_', N);
  const see = name => { const e = p.call('discordEvidence_', name, ix); return e.why ? 'amb' : e.nick ? e.nick + ':' + e.rank : ''; };
  const T = [['🦊 Abc', 'Abc:3'], ['🦊Abc', 'Abc:3'], ['Abc 🦊', 'Abc:3'], ['🦊⭐❄ Abc', 'Abc:3'], ['🦊 ⭐ ❄ Abc', 'Abc:3'], ['🦊\uFE0F Abc', 'Abc:3'],
    ['\u200B🦊\u200B \u200DAbc', 'Abc:3'], ['🦊\u2060Abc\u200B⭐\uFE0F', 'Abc:3'], ['🦊 Abc (Вася)', 'Abc:3'], ['(Вася) 🦊Abc', 'Abc:3'], ['Вася (🦊 Abc)', 'Abc:3'], ['🦊 Ян', 'Ян:3'],
    ['🦊 Grey Fox', 'Grey Fox:3'], ['🦊 Tank#1', 'Tank#1:3'], ['🦊 Voltrix', 'Voltrix#5:1'], ['🦊 Longnick123456789', 'Longnick12345678:2'],
    ['🦊 Abc Петров', 'Abc:2'], ['🦊 Abc 🔥', 'Abc:2'], ['🔥 Abc', 'Abc:2'], ['Grey🦊野呂', 'Grey:2'], ['Ab🦊c', ''], ['🦊 Ab c ⭐', 'Ab c:3'], ['Grey 🦊 Fox', 'Grey:2'], ['Abc🦊(Вася)', 'Abc:3'], ['🦊 (Вася) ⭐ Abc', 'Abc:3'], ['🔥🦊 Abc', 'Abc:2'], ['🦊', ''], ['🦊 Abc2', '']];
  const old = T.map(t => see(t[0]));
  check(see('🦊 Abc') === 'Abc:2', 'поля нет — короткий ник со значком остаётся found');
  [['массив', ['🦊', '⭐', '❄️']], ['строка', '🦊⭐❄']].forEach(([label, nickDecor]) => withModule({ nickDecor }, () => {
    const wrong = T.filter(t => see(t[0]) !== t[1]).map(t => JSON.stringify(t[0]) + ' → ' + see(t[0]));
    check(!wrong.length, label + ': ' + T.length + ' имён ' + wrong.join('; '));
    const diff = CASES.filter(c => { const e = p.call('discordEvidence_', c[0], index); const k = e.why ? AMB : !e.nick ? NONE : { [R.rule]: RULE, [R.found]: FOUND, [R.hint]: HINT }[e.rank]; return k !== c[2] || e.nick !== c[1]; });
    check(!diff.length, label + ': имена без этих значков читаются как прежде ' + diff.map(c => c[0]).join());
  }));
  withModule({ nickDecor: ['🦊', 'Ab1', '-', '1️⃣'] }, () => check(see('Abc') === 'Abc:3' && see('🦊 Tank#1') === 'Tank#1:3', 'буквы и цифры в поле ник не портят'));
  check(T.map(t => see(t[0])).join() === old.join(), 'модуля снова нет — всё как было');

  const rs = { nicks: ['Abc'], inRoster: { Abc: true }, uidByNick: { Abc: '9' }, nickByUid: { 9: 'Abc' } };
  const scan = (rows, name) => p.call('discordReconcile_', rows.map(row), [member('40', name)], {}, rs, new Date('2026-12-26T12:00:00Z'));
  const was = [{ discord_id: '40', name: 'Abc', link: 'auto', nick: 'Abc', wt_uid: '9', status: 'ok' }];
  check(byId(scan(was, '🦊 Abc'), '40').status === 'mismatch', 'без поля значок портил связь короткого ника');
  withModule({ nickDecor: '🦊' }, () => {
    const a = scan(was, '🦊 Abc'), b = scan([], '🦊\uFE0F Abc');
    check(byId(a, '40').status === 'ok' && byId(a, '40').note === '' && !a.events.length, 'с полем связь ok, событий нет');
    check(a.rows[0][D.indexOf('name')] === '🦊 Abc' && b.rows[0][D.indexOf('name')] === '🦊\uFE0F Abc' && byId(b, '40').status === 'ok', 'в столбце name — настоящее имя; новый участник тоже ok');
  });
}

console.log('\n== deliver');
{
  const vm = require('vm'), fetch0 = p.ctx.UrlFetchApp, hits = [];
  vm.runInContext(`PropertiesService.getScriptProperties().setProperty('HOOK_T', 'https://discord.test/h'); PropertiesService.getScriptProperties().setProperty('DISCORD_KICK_WEBHOOK', 'https://discord.test/kick');`, p.ctx);
  p.ctx.UrlFetchApp = { fetch(url, o) { hits.push(url); return { getResponseCode: () => 200, getContentText: () => '{"id":"55"}' }; } };
  p.ctx.BLOB = { setName() { return this; } };
  const run = c => { hits.length = 0; return JSON.parse(vm.runInContext('JSON.stringify(' + c + ')', p.ctx)); };
  const NEW = [["discordHookSend_('HOOK_T', { content: 'x' })", 'HOOK_T', 'https://discord.test/h'], ["discordHookSend_('https://discord.test/d', { content: 'x' }, { files: [{ name: 'a.png', blob: BLOB }] })", 'https://discord.test/d', 'https://discord.test/d'],
    ["discordHookSend_(null, { content: 'x' })", 'DISCORD_KICK_WEBHOOK', 'https://discord.test/kick'], ["discordWebhookSendPayload_({ content: 'x' }, 'HOOK_T')", 'HOOK_T', 'https://discord.test/h'], ["discordWebhookSendPayload_({ content: 'x' })", 'DISCORD_KICK_WEBHOOK', 'https://discord.test/kick']];
  const EDIT = ["discordHookSend_('HOOK_T', { embeds: [] }, { msgId: '77', files: [{ name: 'a.png', blob: BLOB }] })", "discordWebhookEdit_('77', { embeds: [] }, 'HOOK_T')"];
  const got = [];
  let answer = () => ({ ok: true, id: 88 });
  withModule({ deliver: req => { got.push(req); return answer(req); } }, () => {
    NEW.forEach(([c, hook, url]) => {
      got.length = 0; const r = run(c), q = got[0];
      check(r.ok && r.id === '88' && !hits.length && got.length === 1 && q.hook === hook && q.url === url && q.method === 'post' && q.msgId === '' && Array.isArray(q.files) && JSON.stringify(q.body.allowed_mentions) === '{"parse":[]}',
        'модуль отправил, обычного пути нет: ' + c);
    });
    got.length = 0; answer = () => ({ ok: true });
    EDIT.forEach(c => { const r = run(c), q = got.pop(); check(r.ok && r.id === '77' && !hits.length && q.method === 'patch' && q.msgId === '77', 'правка: id прежний: ' + c); });
    run(EDIT[0]); let q = got.pop();
    check(q.files[0].name === 'a.png' && q.files[0].blob && q.body.attachments[0].filename === 'a.png' && q.body.content === '', 'файлы, attachments и пустая подпись — в запросе');

    answer = req => { req.body.content = 'испорчено'; return null; };
    NEW.map(x => x[0]).concat(EDIT).forEach(c => { got.length = 0; const r = run(c); check(r.ok && hits.length === 1 && got.length === 1, 'null — обычный путь один раз: ' + c); });
    answer = () => ({ ok: false, retry: true, reason: 'неизвестно' });
    NEW.forEach(([c]) => { const r = run(c); check(!r.ok && r.retry && r.reason === 'неизвестно' && !hits.length, 'отказ модуля — ответ вызвавшему, второй отправки нет'); });
    answer = () => { throw new Error('сбой https://discord.com/api/webhooks/1/SECRETKEY'); };
    const from = p.gas.state.logs.length;
    NEW.forEach(([c]) => { const r = run(c); check(!r.ok && r.retry && !hits.length && !/SECRETKEY/.test(r.reason), 'исключение на новом сообщении — retry без отправки'); });
    EDIT.forEach(c => { const r = run(c); check(r.ok && hits.length === 1, 'исключение на правке — обычный путь'); });
    [{ ok: false, retry: true, reason: 'неизвестно' }, { ok: false, fatal: true, reason: 'отказ' }].forEach(no => {
      answer = () => no; const at = p.gas.state.logs.length;
      EDIT.forEach(c => { got.length = 0; const r = run(c); check(r.ok && r.id && hits.length === 1 && got.length === 1, 'любой отказ на правке — обычный путь один раз: ' + no.reason); });
      check(p.gas.state.logs.slice(at).filter(l => l.includes(no.reason + '; правка идёт обычным путём')).length === 2, 'и запись в журнале');
    });
    const said = p.gas.state.logs.slice(from).join('\n');
    check(/доставка \(probe\)/.test(said) && !/SECRETKEY/.test(said), 'сбой в журнале, без адреса вебхука');
    got.length = 0; const none = run("discordHookSend_('NO_SUCH_HOOK', {})");
    check(none.fatal && !got.length, 'вебхука нет — модуль не спрашивается');
    // Лимит Discord: повторов три, модуль спрошен один раз.
    answer = () => null; got.length = 0;
    p.ctx.UrlFetchApp = { fetch(url) { hits.push(url); return { getResponseCode: () => 429, getContentText: () => '{"retry_after":0.1}' }; } };
    const lim = run("discordHookSend_('HOOK_T', { content: 'x' })");
    check(lim.retry && hits.length === 3 && got.length === 1, 'повторы обычного пути модуль заново не спрашивают');
  });
  p.ctx.UrlFetchApp = fetch0;
}

console.log('\n== discordApi');
{
  const vm = require('vm'), calls = [];
  vm.runInContext('RELAY_T_.bad = {}; RELAY_T_.fault = {}; RELAY_T_.burned = {};', p.ctx);
  const ask = () => JSON.parse(vm.runInContext(`(function () { RELAY_T_.calls = []; const r = discordRelay_('t', '/guilds/1/roles'); return JSON.stringify({ r: r, pool: RELAY_T_.calls.length }); })()`, p.ctx));
  let answer = () => ({ code: 403, json: { code: 50001 }, text: '{}', fromTarget: true });
  withModule({ discordApi: (m, path, body) => { calls.push([m, path, body]); return answer(); } }, () => {
    let x = ask(); check(x.r.code === 403 && !x.pool && JSON.stringify(calls) === '[["GET","/guilds/1/roles",null]]', 'ответ Discord от модуля — пул не тратится, отказ Discord тоже ответ');
    answer = () => null; x = ask(); check(x.r.code === 200 && x.pool === 1, 'null — прежний пул');
    answer = () => ({ code: 502, text: 'нет', fromTarget: false }); x = ask(); check(x.r.code === 200 && x.pool === 1, 'ответ не от Discord — прежний пул');
    answer = () => { throw new Error('поломка'); }; x = ask(); check(x.r.code === 200 && x.pool === 1 && p.gas.state.logs.some(l => /probe\.discordApi: .*поломка/.test(l)), 'исключение — журнал и прежний пул');
  });
}

const bad = p.gas.state.logs.filter(l => /is not defined|ReferenceError|TypeError/.test(l));
check(!bad.length, 'журнал без ошибок ' + bad.join(' | '));
console.log('\n' + (failed ? 'ПРОВАЛОВ: ' + failed : 'ВСЕ ПРОВЕРКИ ПРОШЛИ'));
process.exit(failed ? 1 : 0);
