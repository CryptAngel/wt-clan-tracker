// Ручной импорт игрового состава при недоступности сайта; не устанавливает триггеры.
// CSV содержит полный состав на момент снимка, а не только изменившихся игроков.

/** Проверяет CSV и, при APPLY=true, дописывает один снимок без сетевых запросов. */
function wtManualSnapshotCsv() {
  const SNAPSHOT_AT = 'YYYY-MM-DDTHH:mm:ss+02:00'; // Время изображения, с часовым поясом.
  const EXPECTED_MEMBERS = 0; // После дополнения CSV: точное число игроков в игре.
  const CONFIRMED_COMPLETE = false; // true только после проверки полного состава.
  const APPLY = false; // false: только журнал; true: запись в Snapshots.
  // Вставить CSV с заголовком или скопированные из Excel шесть колонок (Tab).
  const CSV = `n;nick;clan_rating;total_activity;role;join_date`;

  if (!/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(Z|[+-]\d{2}:\d{2})$/.test(SNAPSHOT_AT)) {
    throw new Error('SNAPSHOT_AT: нужна ISO-дата со временем и часовым поясом.');
  }
  const at = new Date(SNAPSHOT_AT);
  if (!isFinite(at.getTime()) || at.getTime() > Date.now() + 60000) throw new Error('Некорректное или будущее время снимка.');
  let text = CSV.replace(/^\uFEFF/, '').trim();
  text = text.replace(/^sep=.[\r\n]+/i, '');
  const first = text.split(/\r?\n/)[0];
  const delimiter = first.indexOf('\t') >= 0 ? '\t' : first.indexOf(';') >= 0 ? ';' : ',';
  const table = Utilities.parseCsv(text, delimiter).filter(function (r) { return r.some(function (v) { return String(v).trim(); }); });
  const header = ['n', 'nick', 'clan_rating', 'total_activity', 'role', 'join_date'];
  if (!table.length || table.shift().map(function (s) { return s.trim(); }).join('|') !== header.join('|')) {
    throw new Error('Нужны колонки: ' + header.join(';'));
  }
  const roles = { Sergeant: 'Sergeant', Private: 'Private', Commander: 'Commander', Deputy: 'Deputy', Officer: 'Officer', Rookie: 'Rookie',
    'Сержант': 'Sergeant', 'Рядовой': 'Private', 'Командир': 'Commander', 'Заместитель': 'Deputy', 'Офицер': 'Officer', 'Новобранец': 'Rookie' };
  const seen = new Set();
  const sourceDay = SNAPSHOT_AT.slice(0, 10);
  const members = table.map(function (r, i) {
    const fail = function (s) { throw new Error('Строка CSV ' + (i + 2) + ': ' + s); };
    if (r.length !== 6) fail('ожидалось 6 колонок');
    r = r.map(function (s) { return s.trim(); });
    if (!/^\d+$/.test(r[0]) || Number(r[0]) !== i + 1) fail('номер должен быть ' + (i + 1));
    if (!r[1] || /[\r\n\t]/.test(r[1]) || seen.has(r[1].toLowerCase())) fail('пустой или повторяющийся ник');
    seen.add(r[1].toLowerCase());
    if (!/^\d+$/.test(r[2]) || !Number.isSafeInteger(Number(r[2]))) fail('рейтинг должен быть целым числом от 0');
    if (!/^\d+$/.test(r[3]) || Number(r[3]) > 3960) fail('активность должна быть целым числом 0..3960');
    if (!Object.prototype.hasOwnProperty.call(roles, r[4])) fail('неизвестное звание ' + r[4]);
    const m = r[5].match(/^(\d{1,2})\.(\d{1,2})\.(\d{4})$/);
    const iso = r[5].match(/^(\d{4})-(\d{2})-(\d{2})$/);
    if (!m && !iso) fail('дата вступления: ДД.ММ.ГГГГ или ГГГГ-ММ-ДД');
    const y = Number(m ? m[3] : iso[1]), mo = Number(m ? m[2] : iso[2]), d = Number(m ? m[1] : iso[3]);
    const date = new Date(Date.UTC(y, mo - 1, d));
    if (date.getUTCFullYear() !== y || date.getUTCMonth() !== mo - 1 || date.getUTCDate() !== d || date.toISOString().slice(0, 10) > sourceDay) fail('неверная дата вступления');
    return { nick: r[1], clanRating: Number(r[2]), totalActivity: Number(r[3]), role: roles[r[4]],
      joinDate: String(d).padStart(2, '0') + '.' + String(mo).padStart(2, '0') + '.' + y };
  });
  if (!validateMembers_(members)) throw new Error('Число игроков вне допустимых границ проекта.');
  const cycle = getCycleNumber(at);
  const ss = SpreadsheetApp.getActiveSpreadsheet();
  const previous = new Set(getLatestNicks_(ss));
  const current = new Set(members.map(function (m) { return m.nick; }));
  const arrived = members.filter(function (m) { return !previous.has(m.nick); }).map(function (m) { return m.nick; });
  const departed = Array.from(previous).filter(function (n) { return !current.has(n); });
  Logger.log('Ручной снимок: ' + at.toISOString() + ', цикл ' + cycle + ', игроков ' + members.length + ', сумма активности ' + members.reduce(function (n, m) { return n + m.totalActivity; }, 0));
  Logger.log('Нет в предыдущем составе (проверить новые ники / суффиксы): ' + (arrived.join(', ') || 'нет'));
  Logger.log('Нет в CSV (проверить полноту): ' + (departed.join(', ') || 'нет'));
  if (!APPLY) { Logger.log('ПРОСМОТР: ничего не записано. Для записи нужны EXPECTED_MEMBERS, CONFIRMED_COMPLETE=true и APPLY=true.'); return; }
  if (!CONFIRMED_COMPLETE || !Number.isInteger(EXPECTED_MEMBERS) || EXPECTED_MEMBERS !== members.length) {
    throw new Error('Подтвердите полный состав и точное EXPECTED_MEMBERS. Сейчас строк: ' + members.length);
  }
  const lock = LockService.getScriptLock();
  if (!lock.tryLock(10000)) throw new Error('Замок занят, повторите позже.');
  try {
    const sh = ss.getSheetByName(SHEETS.SNAPSHOTS);
    const times = sh.getLastRow() > 1 ? sh.getRange(2, SC.TS + 1, sh.getLastRow() - 1, 1).getValues() : [];
    const ts = at.toISOString();
    let latest = '';
    times.forEach(function (r) {
      const value = tsToStr_(r[0]);
      if (value === ts) throw new Error('Снимок с этим временем уже существует; повторная запись отменена.');
      if (value > latest) latest = value;
    });
    // Чтение хвоста в ядре предполагает хронологический порядок снимков.
    if (latest > ts) throw new Error('Уже есть более поздний снимок ' + latest + '. Этот импорт не вставляет историю задним числом.');
    writeToSnapshots_(ss, members, at);
    SpreadsheetApp.flush();
    Logger.log('ЗАПИСАНО: ' + members.length + ' строк, ' + ts + ', цикл ' + cycle + '. Пересчёт очков и обработка уходов не запускались.');
  } finally { lock.releaseLock(); }
}
