// Форматы ячеек Config: поломка last_prof_cycle при упорядочивании, лечение при
// чтении, записи и повторном упорядочивании, чтение профилей при потерянном номере
// цикла. Код выхода 0 — всё прошло. CFG_SRC — папка с другой версией файлов src.
'use strict';
const fs = require('fs'), path = require('path'), vm = require('vm');
const { load } = require('./harness');
const { typed, AUTO } = require('./cells');

let failed = 0;
function check(cond, label) { console.log((cond ? '   ✅ ' : '   ❌ ') + label); if (!cond) failed++; }

function world(rows, o) {
  o = Object.assign({ tz: 'Etc/UTC' }, o);
  const other = process.env.CFG_SRC ? fs.readdirSync(process.env.CFG_SRC) : [];
  const p = load({ secrets: 'example', exclude: other }), X = p.ctx, run = code => vm.runInContext(code, X);
  other.forEach(f => new vm.Script(fs.readFileSync(path.join(process.env.CFG_SRC, f), 'utf8'), { filename: f }).runInContext(X));
  // Модули не из этого репозитория могли бы сами отвечать на проверяемые поля.
  Object.keys(X).filter(k => /^wtModule_/.test(k) && !/_(squadron|discord)$/.test(k)).forEach(k => { X[k] = undefined; });
  p.call('setup');
  run('var ss = SpreadsheetApp.getActiveSpreadsheet(); WT_MODULE_ON_ = null;');
  if (o.module) X.wtModule_t = () => ({ name: 't', title: 'T', version: '1', order: 100, configSettings: o.module });
  const sh = p.gas.state.ss._sheets['⚙️ Config'];
  if (rows) sh.getRange(2, 1, sh.getLastRow() - 1, 3).clearContent();
  const T = typed(p, sh, o.tz);
  if (rows) rows.forEach((r, i) => { if (r[3]) sh.getRange(i + 2, 2).setNumberFormat(r[3]); sh.getRange(i + 2, 1, 1, 3).setValues([[r[0], r[1], r[2] || '']]); });
  const row = k => sh.getDataRange().getValues().findIndex(r => r[0] === k) + 1;
  return { p, X, run, sh, T, row, get: k => X.getConfig_(X.ss, k), set: (k, v) => X.setConfig_(X.ss, k, v), raw: k => T.raw(row(k), 2), format: k => T.format(row(k), 2),
           value: k => sh.getRange(row(k), 2).getValue(), tidy: () => { run('WT_MODULE_ON_ = null; tidyConfig_(ss)'); }, said: re => p.gas.state.logs.some(l => re.test(l)),
           dump: () => JSON.stringify(sh.getDataRange().getValues().map((r, i) => [r, T.format(i + 1, 2)])) };
}
const isDate = v => Object.prototype.toString.call(v) === '[object Date]';

// Лист до 25.12: настроек kick_sqb_* ещё нет, дата прохода на три строки ниже номера цикла.
const NEW = ['kick_sqb_cost', 'kick_sqb_weeks', 'kick_sqb_target'];
const ID = '123456789012345678';
function before(o) {
  const w = world(null, o);
  w.set('last_prof_cycle', '67'); w.set('replay_cookies_status', 'ok'); w.set('replay_last_success_utc', '2026-12-25 19:02 UTC');
  w.set('last_replay_full_date', '2026-12-25'); w.set('profile_last_success_utc', '2026-12-25 06:46 UTC'); w.set('proxy_active_key', 8);
  w.sh.appendRow(['discord_guild_id', '', '']); w.sh.getRange(w.row('discord_guild_id'), 2).setNumberFormat('@').setValue(ID);
  w.tidy();
  w.sh.deleteRows(w.row(NEW[0]), 3);
  // deleteRows сдвигает только значения: переносим форматы, как в настоящем листе.
  const v = w.sh.getDataRange().getValues();
  w.sh.getRange(2, 2, 200, 1).setNumberFormat(AUTO);
  v.forEach((r, i) => { if (typeof r[1] === 'string' && /^\d+$/.test(r[1])) w.sh.getRange(i + 1, 2).setNumberFormat('@'); });
  const at = v.findIndex(r => r[0] === 'last_replay_full_date') + 1;
  w.sh.getRange(at, 2).setNumberFormat(AUTO).setValue('2026-12-25');
  return w;
}

console.log('\n== «прибраться» со сдвигом на три строки');
{
  const w = before(), was = w.row('last_prof_cycle'), date = w.row('last_replay_full_date');
  check(w.raw('last_prof_cycle') === 67 && isDate(w.value('last_replay_full_date')) && date === was + 3, 'исходный лист: 67 — число, дата тремя строками ниже');
  w.tidy();
  check(w.row('last_prof_cycle') === date, 'номер цикла встал на строку, где была дата');
  check(w.value('last_prof_cycle') === 67 && w.get('last_prof_cycle') === '67', 'и остался числом 67: ' + w.value('last_prof_cycle'));
  const d = w.value('last_replay_full_date');
  check(isDate(d) && d.toISOString() === '2026-12-25T00:00:00.000Z' && w.format('last_replay_full_date') === 'yyyy-mm-dd', 'настоящая дата осталась той же датой');
  check(w.value('discord_guild_id') === ID, 'ID сервера цел до последней цифры: ' + w.value('discord_guild_id'));
  check(w.value('kick_sqb_cost') === 100 && w.value('module_discord') === true && w.value('act_snapshot') === false && w.value('kick_sqb_target') === '', 'умолчания, выключатели, флажки и пустая настройка на месте');
  const once = w.dump(); w.tidy();
  check(w.dump() === once, 'повтор ничего не меняет: ни значений, ни форматов');
}

console.log('\n== уже испорченный лист');
for (const tz of ['Etc/UTC', 'Europe/Riga', 'Europe/Moscow', 'America/New_York']) {
  const w = before({ tz });
  const spoil = (k, n) => { w.set(k, n); w.sh.getRange(w.row(k), 2).setNumberFormat('m/d/yyyy').setValue(n); };
  spoil('last_prof_cycle', 67); spoil('kick_keff_threshold', 0.24); spoil('goal_target', 40000); spoil('proxy_active_key', 1);
  const got = () => ['last_prof_cycle', 'kick_keff_threshold', 'goal_target', 'proxy_active_key'].map(w.get).join();
  check(isDate(w.value('last_prof_cycle')) && got() === '67,0.24,40000,1', tz + ': дата читается числом: ' + got());
  check(w.run(`getSettings_(ss, ['kick_keff_threshold', 'goal_target']).goal_target`) === '40000' && w.run('goalTarget_(ss)') === 40000, tz + ': и через getSettings_');
  w.set('last_prof_cycle', '68');
  check(w.value('last_prof_cycle') === 68, tz + ': запись возвращает ячейке числовой формат');
  w.tidy();
  check(w.value('kick_keff_threshold') === 0.24 && w.value('goal_target') === 40000 && w.value('proxy_active_key') === 1 && isDate(w.value('last_replay_full_date')), tz + ': «прибраться» лечит числа, дату не трогает');
}

console.log('\n== что ещё не должно измениться');
{
  const w = world([['kick_keff_threshold', 0.24, '', '0%'], ['discord_dead_hours_utc', '1-2', '', '@'], ['sqb_daily_msg', '{"id":"' + ID + '"}'], ['clan_url', 'https://warthunder.com/x'],
    ['discord_scan_every_h', ''], ['note_x', '+5'], ['date_x', '2026-11-01'], ['sqb_daily_posted', '2026-12-25|evening'], ['cycle_days', 3], ['kick_sqb_cost', 'много']]);
  const at = w.row('date_x'); w.sh.getRange(at, 2).setNumberFormat('dd.mm.yyyy');
  w.tidy();
  check(w.value('kick_keff_threshold') === 0.24 && w.format('kick_keff_threshold') === '0%', 'формат, выбранный офицером, едет вместе со строкой');
  check(w.value('discord_dead_hours_utc') === '1-2' && w.value('sqb_daily_posted') === '2026-12-25|evening' && w.value('sqb_daily_msg') === '{"id":"' + ID + '"}', 'текст, похожий на дату, остался текстом');
  check(isDate(w.value('date_x')) && w.format('date_x') === 'dd.mm.yyyy', 'дата в незнакомом ключе — дата в своём формате');
  check(w.value('note_x') === '+5', 'строка с «+» не стала формулой');
  check(w.format('kick_sqb_cost') === AUTO && w.format('discord_scan_every_h') === AUTO, 'в числовую настройку можно вписать число');
  w.sh.getRange(w.row('discord_scan_every_h'), 2).setValue(2); check(w.value('discord_scan_every_h') === 2, 'и оно остаётся числом');
  w.sh.getRange(w.sh.getLastRow() + 1, 2).setNumberFormat('yyyy-mm-dd'); w.tidy(); w.set('sqb_clan_rating', 30135);
  check(w.value('sqb_clan_rating') === 30135, 'новая строка в конце чужого формата не получает');
}

console.log('\n== дата вместо небольшого числа');
{
  const w = before({ module: [['t_limit', 'Порог.', 1500], ['t_big', 'Цель.', 30000], ['t_text', 'Режим.', '']] });
  w.set('discord_scan_every_h', ''); w.set('sqb_probe_budget', 80); w.tidy();
  const date = (k, n) => w.sh.getRange(w.row(k), 2).setNumberFormat('dd.mm.yyyy').setValue(n);
  const small = ['kick_keff_threshold', 'kick_sqb_cost', 'kick_sqb_weeks', 'discord_scan_every_h', 'sqb_probe_budget', 'proxy_active_key', 't_limit'];
  small.forEach(k => date(k, 46143));
  const read = () => small.filter(k => !isNaN(parseFloat(w.get(k))));
  check(!read().length, '1 мая вместо «1.5» числом не читается: ' + (read().join() || 'ни один ключ'));
  const kick = w.run('kickSettings_(ss)');
  check(kick.keff === w.run('CONFIG.KICK_KEFF_THRESHOLD') && kick.cost === 100 && kick.weeks === 3, 'работают умолчания кик-листа');
  w.tidy();
  check(isDate(w.value('kick_sqb_weeks')) && !read().length, 'после «прибраться» дата не превратилась в 46143');
  const big = { goal_target: 46143, kick_sqb_target: 45000, sqb_clan_rating: 47000, t_big: 45500 };
  w.set('sqb_clan_rating', 1); Object.keys(big).forEach(k => date(k, big[k]));
  check(Object.keys(big).every(k => w.get(k) === String(big[k])), 'цель, рейтинг и большие настройки модуля лечатся без предела');
  date('t_limit', 1200); date('kick_sqb_weeks', 4);
  check(w.get('t_limit') === '1200' && w.get('kick_sqb_weeks') === '4', 'небольшие числа лечатся и в этих ключах');
  // Смещение поясов 1900 года с секундами: номер должен остаться целым.
  const at = w.T.toDate(67).getTime();
  check([-34, 0, 34].every(s => w.X.sheetSerial_(vm.runInContext('new Date(' + (at + s * 1000) + ')', w.X), 'Etc/UTC') === 67), 'лишние секунды пояса не делают 67 дробным');

  w.set('discord_dead_hours_utc', ''); w.set('t_text', ''); w.set('kick_sqb_target', ''); w.tidy();
  check(['discord_dead_hours_utc', 't_text'].every(k => w.format(k) === '@') && w.format('kick_sqb_target') === AUTO, 'пустая текстовая настройка — текст, пустая числовая — число');
  w.sh.getRange(w.row('discord_dead_hours_utc'), 2).setValue('1-2');
  check(w.value('discord_dead_hours_utc') === '1-2', 'вписанное «1-2» осталось текстом');
}

console.log('\n== строки модуля');
{
  const w = before({ module: [['module_t', 'Выключатель.', true], ['t_limit', 'Порог.', 1500], ['t_mode', 'Режим.', 'нет'], ['t_when', 'Когда.', '1-2']] });
  w.tidy();
  check(w.value('t_limit') === 1500 && w.value('module_t') === true && w.value('t_mode') === 'нет' && w.value('t_when') === '1-2' && w.value('last_prof_cycle') === 67, 'новые строки модуля сдвигают лист, форматы верные');
  w.sh.getRange(w.row('t_limit'), 2).setNumberFormat('yyyy-mm-dd');
  check(isDate(w.value('t_limit')) && w.get('t_limit') === '1500', 'числовая настройка модуля лечится при чтении');
  w.X.wtModule_t = () => ({ name: 't', title: 'T', version: '1', order: 100, configSettings: () => [['t_limit', 'Порог ' + w.get('goal_target'), 1500]] });
  const errors = w.p.gas.state.logs.length;
  check(w.get('t_limit') === '1500' && w.p.gas.state.logs.length === errors, 'описание, которое само читает Config, чтение не зацикливает');
  const once = (w.tidy(), w.dump()); w.tidy();
  check(w.value('t_limit') === 1500 && w.dump() === once, 'и при упорядочивании');
}

console.log('\n== чтение профилей');
{
  const cases = (set, o) => {
    const w = before(o), X = w.X, cur = X.getCycleNumber(new Date()), scans = [];
    X.getLatestNicks_ = () => ['A', 'B']; X.runProfileFetchBatch = () => { scans.push(w.p.gas.state.props.get('PROF_TARGET_CYCLE')); };
    const time = c => X.fmtTs_(new Date(X.getCycleDates_(c).start.getTime() + 7 * 3600000));
    set(w, cur, time); X.runProfileFetch();
    const first = scans.length, stored = w.get('last_prof_cycle');
    // Проход текущего цикла закончен — следующий день не должен начать его снова.
    if (first) { w.set('last_prof_cycle', String(cur)); w.set('profile_last_success_utc', time(cur)); ['PROF_NICKS', 'PROF_INDEX', 'PROF_TARGET_CYCLE'].forEach(k => w.p.gas.state.props.delete(k)); }
    X.runProfileFetch();
    const again = scans.length - first;
    X.getCycleNumber = () => cur + 1; X.runProfileFetch();
    return { first, again, next: scans.length - first - again, stored, cur, w };
  };
  const spoil = (w, v) => w.sh.getRange(w.row('last_prof_cycle'), 2).setNumberFormat('m/d/yyyy').setValue(v);
  let r = cases((w, cur, t) => { spoil(w, cur - 1); w.set('profile_last_success_utc', t(cur - 1)); });
  check(r.first === 1 && r.again === 0 && r.next === 1, 'номер стал датой, цикл новый — один проход, потом один на следующий цикл');
  r = cases((w, cur, t) => { spoil(w, cur); w.set('profile_last_success_utc', t(cur)); });
  check(r.first === 0 && r.next === 1, 'номер стал датой, цикл прочитан — лишнего прохода нет');
  // half — половина цикла: дробный номер не должен сойти за целый ни в какой день.
  for (const bad of ['мусор', '', 46381, 'half']) {
    const put = (w, v) => w.sh.getRange(w.row('last_prof_cycle'), 2).setNumberFormat(AUTO).setValue(v);
    const value = cur => bad === 'half' ? cur - 0.5 : bad;
    r = cases((w, cur, t) => { put(w, value(cur)); w.set('profile_last_success_utc', t(cur)); });
    check(r.first === 0 && r.next === 1 && r.stored === String(r.cur) && r.w.said(/last_prof_cycle в Config не читается/), '«' + bad + '», проход в этом цикле был — второго сдвига нет, номер восстановлен, в журнале видно');
    r = cases((w, cur, t) => { put(w, value(cur)); w.set('profile_last_success_utc', t(cur - 1)); });
    check(r.first === 1 && r.again === 0 && r.next === 1, '«' + bad + '», прошлый проход в прошлом цикле — читаем этот один раз');
  }
  r = cases(w => { w.set('last_prof_cycle', 'мусор'); w.set('profile_last_success_utc', ''); });
  check(r.first === 0 && r.next === 1 && r.stored === String(r.cur), 'неизвестно ничего — этот цикл пропущен, следующий читается сам');
  r = cases(w => { w.set('last_prof_cycle', ''); w.set('profile_last_success_utc', ''); });
  check(r.first === 0 && r.next === 1 && r.stored === String(r.cur) && r.w.said(/не читается, беру цикл \d+ \(текущий\)/), 'пусто и пусто — номер потерян: этот цикл пропущен, следующий читается сам');
  r = cases(w => { w.set('last_prof_cycle', 0); w.set('profile_last_success_utc', ''); });
  check(r.first === 1 && r.next === 1, 'первая установка (0) — читаем сразу');
}

console.log('\n' + (failed ? 'ПРОВАЛОВ: ' + failed : 'ВСЕ ПРОВЕРКИ ПРОШЛИ'));
process.exit(failed ? 1 : 0);
