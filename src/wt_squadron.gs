// Полковые бои: сбор, рейтинги, витрина и отчёты.
// Устройство — docs/knowledge.md §13; модуль работает без разбора реплеев.
const SQUADRON_VERSION = '4.13.8';

// Ники для diagRatingModel(), п. 4 «динамика»: чей личный рейтинг проследить
// по снимкам. Впиши игроков своего полка; пусто — берутся три сильнейших по
// последнему снимку, то есть вписывать ничего не обязательно.
const RATING_TRACK_NICKS = [];

const SQB = {
  SHEET:        '⚔️SqB',
  OLD_SHEET:    '⚔️ Squadron Battles',   // прежнее имя листа, переименовывается само
  RATINGS:      '⚔️SqB Ratings',
  ARCHIVE:      '⚔️SqB Archive',
  CLANS:        '⚔️SqB Clans',
  PROBES:       '⚔️SqB Probes',
  ANALYTICS:    '🏆 Squadron Seasons',

  // Строки ⚙️ Config
  LAST_SEASON:  'sqb_last_season',
  WINDOWS:      'sqb_windows',
  LAST_SCAN:    'sqb_last_scan_utc',
  PROBE_BUDGET: 'sqb_probe_budget',
  CLAN_RATING:  'sqb_clan_rating',
  BR_SCHEDULE:  'sqb_br_schedule',
  DAILY_POSTED: 'sqb_daily_posted',
  DAILY_MSG:    'sqb_daily_msg',      // {key, id, n} последней карточки
  DAILY_REPORT: 'sqb_daily_report',   // отчёт дня в Discord: FALSE — не слать

  // Script Properties
  PROP_RUNNING: 'SQB_SCAN_RUNNING',
  PROP_OFFSET:  'SQB_SCAN_OFFSET',
  PROP_FORCED:  'SQB_FORCED_LAST',
  PROP_BR_TRY:  'SQB_BR_LAST_TRY',
  PROP_PENDING: 'SQB_PENDING_OURS',   // {sid: {nicks, at}} — кандидаты в фантомы до снимка

  MIN_OURS: 4,   // сколько своих в команде, чтобы считать бой нашим

  SCAN_BUDGET_MS:   240000,  // 4 мин из шести — остальное на запись и витрину
  SCAN_STALE_MS:    600000,  // флаг «скан идёт» старше 10 мин — упавшее выполнение
  SCAN_PAGE_SIZE:   20,
  SCAN_MAX_PAGES:   20,       // добор после простоя ограничен временем скана, а не тремя страницами
  IDENT_DEADLINE_MS: 300000, // опознание — на остаток выполнения после скана;
                             // минута до лимита GAS — на запись кэша и витрину

  PROBE_BUDGET_DEFAULT: 15,  // платных проб в сутки (UTC), строка в Config
  PROBES_PER_TEAM:  3,
  PROBE_NEG_DAYS:   7,       // ник без полка или с упавшим профилем не пробуем неделю
  PROBE_MIN_LEFT_MS: 150000, // проба может висеть минутами: Firecrawl 500 на
                             // профиле соперника 19.09 пришёл через 146 с
  ROSTER_FRESH_H:   12,      // вердикт — только по ростеру не старше этого
  ID_MAX_AGE_H:     12,      // тик опознаёт бои не старше этого
  CLAN_KEEP_DAYS:   120,     // полк без встреч два сезона уходит из кэша
  SEASON_POST_WAIT_DAYS: 3,  // сколько свёртка ждёт удачной отправки итога

  // Только дописывать в конец: индексы уже лежат в листе.
  HDR: ['session_id', 'ended_utc', 'cycle', 'season', 'map', 'duration_sec',
        'our_players', 'enemy_clan', 'enemy_rating', 'enemy_ids',
        'enemy_names', 'enemy_name', 'enemy_tag_raw', 'enemy_activity',
        'enemy_match', 'id_method', 'identified_utc', 'enemy_ratings',
        'pending_ours'],

  CLANS_HDR: ['name', 'tag_raw', 'tag', 'rating', 'activity', 'members',
              'roster_json', 'fetched_utc', 'last_met_utc', 'ratings_json'],

  PROBES_HDR: ['utc', 'nick', 'result', 'clan_name', 'seconds', 'mode'],

  RATINGS_HDR: ['snapshot_utc', 'day', 'window', 'phase', 'season', 'ratings_json', 'clan_rating'],

  SEASONS_HDR: ['season', 'kind', 'key', 'battles', 'rating_final', 'note'],
};

// Игровые окна в UTC. Время Москвы без перевода часов (UTC+3 круглый год),
// поэтому окна фиксированы — в отличие от границы цикла, которой 25.10
// грозит сдвиг (retention.md §7).
//   evening — 17:00–01:00 МСК, morning — 04:00–10:00 МСК.
// Определения постоянны: sqb_windows только включает скан, а подпись
// игрового дня у старых боёв от настройки не зависит.
const SQB_WINDOWS = {
  evening: { label: 'вечер', startMin: 14 * 60, endMin: 22 * 60 },
  morning: { label: 'утро',  startMin: 1 * 60,  endMin: 7 * 60 },
};

// Хвост после окна: бой, начатый в последнюю секунду, идёт до 25 минут —
// всё, что закончилось до конца окна + 30, принадлежит этому окну.
const SQB_TAIL_MIN = 30;
// Повтор неушедшего отчёта в фазе закрытия.
const SQB_RETRY_MIN = 10;
// Закрытие начинается через 5 минут после окна: реплей боя появляется
// через 30 с — 3 мин после его начала, и бой, начатый в последнюю минуту,
// к этому времени уже виден.
const SQB_CLOSE_DELAY_MIN = 5;
// Ширина слота снимка «до» = период триггера: в него попадает ровно один тик.
const SQB_SLOT_MIN = 30;

const SQB_WINDOW_MODES = {
  off:     [],
  evening: ['evening'],
  morning: ['morning'],
  both:    ['evening', 'morning'],
};
const SQB_WINDOWS_DEFAULT = 'evening';


// ╔══════════════════════════════════════════════════════════════╗
// ║  СЕЗОНЫ И ИГРОВЫЕ ДНИ                                         ║
// ╚══════════════════════════════════════════════════════════════╝

// Сезон полковых — два месяца, шесть в году, начало в нечётных месяцах.
// Якорь не нужен: граница задана игрой и привязана к календарю, в отличие
// от границы цикла активности, выбранной произвольно.
function seasonId_(date) { return wtSqbSeasonId_(date); }

function seasonStart_(date) { return new Date(wtSqbSeasonRange_(seasonId_(date)).from); }

function seasonEnd_(date) { return new Date(wtSqbSeasonRange_(seasonId_(date)).to); }

function sqbMinOfDay_(d) {
  return d.getUTCHours() * 60 + d.getUTCMinutes();
}

function sqbDateKey_(d) {
  return d.toISOString().substring(0, 10);
}

// Игровой день боя: окно, в котором он сыгран, с датой начала окна.
// Вечер 19.09 заканчивается в 01:00 МСК 20.09, но это всё ещё «19.09 вечер»
// — ровно так его и помнят игроки.
function sqbGameDay_(date) {
  const m = sqbMinOfDay_(date);
  const keys = Object.keys(SQB_WINDOWS);
  for (let i = 0; i < keys.length; i++) {
    const w = SQB_WINDOWS[keys[i]];
    const rel = (m - w.startMin + 1440) % 1440;
    if (rel < (w.endMin - w.startMin) + SQB_TAIL_MIN) {
      const start = new Date(date.getTime() - rel * 60000);
      return sqbDayObj_(sqbDateKey_(start), keys[i]);
    }
  }
  return sqbDayObj_(sqbDateKey_(date), 'other');
}

function sqbDayObj_(dateKey, win) {
  const label = (win === 'other') ? 'вне окна' : SQB_WINDOWS[win].label;
  return { key: dateKey + '|' + win, date: dateKey, window: win,
           label: dateKey.substring(8, 10) + '.' + dateKey.substring(5, 7) + ' ' + label };
}

// Какие окна включены. Незнакомое значение — не повод молчать: скан
// работает по умолчанию, а в логе видно, что строка в Config с опечаткой.
function sqbActiveWindows_(ss) {
  const raw = String(getConfig_(ss, SQB.WINDOWS) || '').trim().toLowerCase();
  if (SQB_WINDOW_MODES[raw]) return SQB_WINDOW_MODES[raw];
  if (raw) log_('squadron: sqb_windows=«' + raw + '» не распознано, работаю как ' + SQB_WINDOWS_DEFAULT);
  return SQB_WINDOW_MODES[SQB_WINDOWS_DEFAULT];
}

// Фаза тика относительно включённых окон:
//   pre   — [start−30, start)          снимок до окна
//   scan  — [start, end+5)             скан реплеев
//   close — [end+5, end+60)            последний скан и, когда все бои
//                                      закончены, снимок после окна + отчёт
// endMs — конец окна, от него считает закрытие. Отсчёт от начала pre по
// модулю суток, поэтому окно через полночь UTC тоже считается верно.
function sqbPhase_(now, windows) {
  const m = sqbMinOfDay_(now);
  for (let i = 0; i < windows.length; i++) {
    const key = windows[i], w = SQB_WINDOWS[key];
    const from = w.startMin - SQB_SLOT_MIN;
    const rel = (m - from + 1440) % 1440;
    const scanLen = (w.endMin - w.startMin) + SQB_CLOSE_DELAY_MIN;
    let phase = null;
    if (rel < SQB_SLOT_MIN) phase = 'pre';
    else if (rel < SQB_SLOT_MIN + scanLen) phase = 'scan';
    else if (rel < SQB_SLOT_MIN + (w.endMin - w.startMin) + 60) phase = 'close';
    if (!phase) continue;
    const start = new Date(now.getTime() - (rel - SQB_SLOT_MIN) * 60000);
    const endMs = Math.floor(start.getTime() / 60000) * 60000 + (w.endMin - w.startMin) * 60000;
    return { window: key, phase: phase, day: sqbDayObj_(sqbDateKey_(start), key), endMs: endMs };
  }
  return null;
}


// ╔══════════════════════════════════════════════════════════════╗
// ║  ЛИСТЫ                                                       ║
// ╚══════════════════════════════════════════════════════════════╝

// Хроника под новым именем. Старое имя переименовывается на месте, а не
// заводится пустой лист рядом: иначе накопленное осталось бы сиротой.
function sqbBattlesSheet_(ss) {
  const sh = ss.getSheetByName(SQB.SHEET);
  if (sh) return sh;
  const old = ss.getSheetByName(SQB.OLD_SHEET);
  if (!old) return null;
  old.setName(SQB.SHEET);
  log_('squadron: лист «' + SQB.OLD_SHEET + '» переименован в «' + SQB.SHEET + '»');
  return old;
}

function sqbNewSheet_(ss, name, hdr) {
  const sh = ss.insertSheet(name);
  sh.getRange(1, 1, 1, hdr.length).setValues([hdr])
    .setFontWeight('bold').setBackground('#1a1a2e').setFontColor('#ffffff');
  sh.setFrozenRows(1);
  log_('squadron: создан лист ' + name);
  return (typeof hideIfSystem_ === 'function') ? hideIfSystem_(sh) : sh;
}

function ensureSquadronSheets_(ss) {
  let sh = sqbBattlesSheet_(ss);
  if (!sh) {
    sh = sqbNewSheet_(ss, SQB.SHEET, SQB.HDR);
    // session_id — шестнадцатеричная строка, enemy_ids — числа через
    // запятую: без формата '@' Sheets превратит их в числа и потеряет нули.
    sh.getRange(2, 1, sh.getMaxRows() - 1, 1).setNumberFormat('@');
    sh.getRange(2, SQB.HDR.indexOf('enemy_ids') + 1, sh.getMaxRows() - 1, 1).setNumberFormat('@');
  }
  // Лист из прежней версии уже есть — дописать недостающие колонки шапки.
  const hw = sh.getLastColumn();
  if (hw < SQB.HDR.length) {
    sh.getRange(1, hw + 1, 1, SQB.HDR.length - hw).setValues([SQB.HDR.slice(hw)])
      .setFontWeight('bold').setBackground('#1a1a2e').setFontColor('#ffffff');
    sh.getRange(2, hw + 1, sh.getMaxRows() - 1, SQB.HDR.length - hw).setNumberFormat('@');
    log_('squadron: в ' + SQB.SHEET + ' дописаны колонки ' + SQB.HDR.slice(hw).join(', '));
  }

  // Ранняя версия подписала эти колонки как «место» — переименовать, данных
  // там ещё не было.
  sqbRenameHeader_(sh, 'enemy_place', 'enemy_activity');
  sqbRenameHeader_(ss.getSheetByName(SQB.CLANS), 'place', 'activity');

  if (!ss.getSheetByName(SQB.CLANS)) {
    const c = sqbNewSheet_(ss, SQB.CLANS, SQB.CLANS_HDR);
    c.getRange(2, 1, c.getMaxRows() - 1, SQB.CLANS_HDR.length).setNumberFormat('@');
  }
  if (!ss.getSheetByName(SQB.PROBES)) {
    const p = sqbNewSheet_(ss, SQB.PROBES, SQB.PROBES_HDR);
    p.getRange(2, 1, p.getMaxRows() - 1, SQB.PROBES_HDR.length).setNumberFormat('@');
  }

  const rsh = ss.getSheetByName(SQB.RATINGS);
  if (!rsh) {
    const r = sqbNewSheet_(ss, SQB.RATINGS, SQB.RATINGS_HDR);
    r.getRange(2, 1, r.getMaxRows() - 1, SQB.RATINGS_HDR.length - 1).setNumberFormat('@');
  } else if (rsh.getLastColumn() < SQB.RATINGS_HDR.length) {
    const rw = rsh.getLastColumn();
    rsh.getRange(1, rw + 1, 1, SQB.RATINGS_HDR.length - rw).setValues([SQB.RATINGS_HDR.slice(rw)])
      .setFontWeight('bold').setBackground('#1a1a2e').setFontColor('#ffffff');
  }

  let ar = ss.getSheetByName(SQB.ARCHIVE);
  if (!ar) ar = sqbNewSheet_(ss, SQB.ARCHIVE, SQB.SEASONS_HDR);

  // Раньше свёртка жила в 🏆. Теперь там витрина, которая стирается при
  // каждой пересборке, поэтому строки итогов переезжают в архив ДО первой
  // пересборки. Признак старого листа — его шапка.
  const old = ss.getSheetByName(SQB.ANALYTICS);
  if (old && String(old.getRange(1, 1).getValue()) === SQB.SEASONS_HDR[0]) {
    const lr = old.getLastRow();
    if (lr > 1) {
      const rows = old.getRange(2, 1, lr - 1, SQB.SEASONS_HDR.length).getValues();
      ar.getRange(ar.getLastRow() + 1, 1, rows.length, SQB.SEASONS_HDR.length).setValues(rows);
      log_('squadron: ' + rows.length + ' строк итогов перенесено из ' + SQB.ANALYTICS +
           ' в ' + SQB.ARCHIVE);
    }
    old.clear();
  }
  return sh;
}

function sqbRenameHeader_(sh, from, to) {
  if (!sh || sh.getLastColumn() < 1) return;
  const hdr = sh.getRange(1, 1, 1, sh.getLastColumn()).getValues()[0];
  const i = hdr.indexOf(from);
  if (i >= 0) sh.getRange(1, i + 1).setValue(to);
}

// Строка появляется в Config сама, с описанием — как у Discord.
function sqbEnsureConfig_(ss) {
  const sh = ss.getSheetByName(SHEETS.CONFIG);
  if (!sh) return;
  if (getConfig_(ss, SQB.WINDOWS) === null) sh.appendRow([SQB.WINDOWS, SQB_WINDOWS_DEFAULT,
    'Скан полковых раз в 30 мин: off | evening (17–01 МСК) | morning (04–10 МСК) | both']);
  if (getConfig_(ss, SQB.PROBE_BUDGET) === null) sh.appendRow([SQB.PROBE_BUDGET, SQB.PROBE_BUDGET_DEFAULT,
    'Платных проб профиля на опознание соперника в сутки (UTC); 0 — не пробовать']);
  if (getConfig_(ss, SQB.DAILY_REPORT) === null) sh.appendRow([SQB.DAILY_REPORT, 'TRUE',
    'Отчёт полковых за вечер в Discord; FALSE — не слать (его заменяет другой отчёт)']);
}

// Отчёт дня включён: нет строки или пусто — да; FALSE / 0 / off / нет / выкл — нет.
function sqbDailyReportOn_(ss) {
  const v = String(getConfig_(ss, SQB.DAILY_REPORT) || '').trim().toLowerCase();
  return ['false', '0', 'off', 'нет', 'выкл'].indexOf(v) < 0;
}


// ╔══════════════════════════════════════════════════════════════╗
// ║  ТИК: точка входа триггера раз в 30 минут                     ║
// ╚══════════════════════════════════════════════════════════════╝

// Вне окон тик почти ничего не делает и молчит: смотрит смену сезона и
// неотправленный отчёт дня. 48 запусков в сутки, лог пустых был бы шумом.
function runSquadronTick() {
  // Триггер мог остаться от прежней установки: выключенный модуль молчит.
  if (!wtModuleOn_('squadron')) { log_('squadron: модуль выключен (module_squadron в Config), тик пропущен'); return; }
  const tickStart = Date.now();
  let tickLimit = CONFIG.SQB_IDLE_TICK_MAX_MS;
  try {
    const ss  = SpreadsheetApp.getActiveSpreadsheet();
    const now = new Date();
    sqbEnsureConfig_(ss);
    sqbSeasonTurnover_(ss);
    wtSqbScheduleTick_(ss, now);
    const ph = sqbPhase_(now, sqbActiveWindows_(ss));
    if (ph && ph.phase === 'scan') {
      tickLimit = CONFIG.SQB_WORK_TICK_MAX_MS;
      sqbScan_(ss, now);
      sqbScheduleClose_(now, ph);
    } else if (ph && ph.phase === 'pre') {
      tickLimit = CONFIG.SQB_WORK_TICK_MAX_MS;
      sqbForcedSnapshot_(ss, now, ph);
    } else if (ph && ph.phase === 'close') {
      tickLimit = CONFIG.SQB_WORK_TICK_MAX_MS;
      sqbClose_(ss, now, ph);
    }
    // Отчёт закрытого вечера, который не ушёл (сбой вебхука), повторяется
    // любым тиком — в том числе внутри окна, если вечер закрыли досрочно.
    sqbRetryClosedReport_(ss, now);
    // Дни, закрытые по расписанию: догоняем в пустых тиках.
    if (!ph) sqbMaybePostDaily_(ss, now);
  } finally {
    const elapsed = Date.now() - tickStart;
    log_('squadron: metrics tick_ms=' + elapsed + ' · limit_ms=' + tickLimit + ' · ' + (elapsed <= tickLimit ? 'OK' : 'OVER'));
  }
}

// Вечер закрыт (снимок «после» сделан), а карточка не ушла — пробуем
// снова. Закрытый день помнит PROP_FORCED, отправленный — sqb_daily_posted.
function sqbRetryClosedReport_(ss, now) {
  const tag = PropertiesService.getScriptProperties().getProperty(SQB.PROP_FORCED) || '';
  if (tag.slice(-5) !== '|post') return;
  const key = tag.slice(0, -5);
  if (sqbDayEndMs_(key) <= sqbDayEndMs_(getConfig_(ss, SQB.DAILY_POSTED) || '')) return;
  sqbMaybePostDaily_(ss, now, key);
}

/** Разовый запуск закрытия окна — ставит его sqbScheduleClose_. */
function runSquadronClose() {
  ScriptApp.getProjectTriggers()
    .filter(function (t) { return t.getHandlerFunction() === 'runSquadronClose'; })
    .forEach(function (t) { ScriptApp.deleteTrigger(t); });
  runSquadronTick();
}

// Последний тик окна (за 30 минут до конца) ставит разовый запуск на конец
// окна + 5 минут. Иначе закрытие ждало бы следующего обычного тика, а их
// фаза фиксирована триггером (:24 и :54) — до получаса лишнего ожидания.
function sqbScheduleClose_(now, ph) {
  const at = ph.endMs + SQB_CLOSE_DELAY_MIN * 60000;
  if (now.getTime() < ph.endMs - SQB_SLOT_MIN * 60000 || now.getTime() >= at) return;
  sqbCloseAt_(at, 'закрытие окна ' + ph.day.label);
}

function sqbCloseAt_(at, what) {
  const exists = ScriptApp.getProjectTriggers().some(function (t) { return t.getHandlerFunction() === 'runSquadronClose'; });
  if (exists) return;
  ScriptApp.newTrigger('runSquadronClose').timeBased().at(new Date(at)).create();
  log_('squadron: ' + what + ' назначено на ' + fmtTs_(new Date(at)));
}

// Закрытие окна: последний скан; если незаконченных боёв нет — снимок
// «после», витрина и отчёт сразу. Бой ещё идёт — ждём следующего тика, но
// не дольше конца окна + 30 минут: самый длинный бой — 25, и дольше может
// «висеть» только сбой в данных, а не бой.
function sqbClose_(ss, now, ph) {
  const props = PropertiesService.getScriptProperties();
  if (props.getProperty(SQB.PROP_FORCED) === ph.day.key + '|post') {   // уже закрыто
    // Вечер могли закрыть досрочно кнопкой. Если после карточки сыграли
    // ещё, делаем новый снимок и переписываем её — иначе сальдо и состав
    // остались бы на момент нажатия.
    sqbScan_(ss, now);
    const msg = sqbParseJson_(getConfig_(ss, SQB.DAILY_MSG));
    const d = sqbDayData_(ss, ph.day.key);
    if (msg.key === ph.day.key && d && d.n > (msg.n || 0)) {
      log_('squadron: после досрочного закрытия ' + ph.day.label + ' сыграли ещё ' + (d.n - msg.n) +
           ' — обновляю карточку');
      sqbForcedSnapshot_(ss, now, { window: ph.window, phase: 'post', day: ph.day }, true);
      sqbEditDaily_(ss, ph.day.key, msg);
      return;
    }
    sqbPostClosed_(ss, now, ph);
    return;
  }
  const r = sqbScan_(ss, now) || {};
  const late = now.getTime() >= ph.endMs + SQB_TAIL_MIN * 60000;
  if (!late && (r.skipped || r.incomplete)) {
    log_('squadron: окно ' + ph.day.label + ' не закрыто — ' +
         (r.skipped ? 'скан не прошёл' : 'идёт боёв: ' + r.incomplete) + ', жду следующего тика');
    return;
  }
  sqbForcedSnapshot_(ss, now, { window: ph.window, phase: 'post', day: ph.day });
  sqbPostClosed_(ss, now, ph);
}

// Переписывает уже отправленную карточку дня. Если править нечего или не
// вышло (сообщение удалили, id потерян) — уходит новая, с пометкой.
function sqbEditDaily_(ss, dayKey, msg) {
  const d = sqbDayData_(ss, dayKey);
  if (!d) return { ok: false };
  // Править тем вебхуком, каким карточка ушла: сообщение принадлежит ему.
  let r = (wtModuleOn_('discord') && msg && msg.id)
    ? discordWebhookEdit_(msg.id, { embeds: [sqbDailyEmbed_(d)] }, msg.hook || 'DISCORD_KICK_WEBHOOK') : { ok: false };
  if (!r.ok) r = sqbSendEmbed_(sqbDailyEmbed_(d, 'уточнение: после закрытия сыграли ещё'));
  if (r.ok) setConfig_(ss, SQB.DAILY_MSG, JSON.stringify({
    key: dayKey, id: r.id || (msg && msg.id) || '', n: d.n, hook: r.hook || (msg && msg.hook) || sqbDailyHook_() }));
  else log_('squadron: карточку ' + d.label + ' обновить не удалось — ' + r.reason);
  return r;
}

// Отчёт закрытого окна. Не ушёл — повтор через 10 минут разовым запуском,
// пока идёт фаза закрытия; дальше подхватит пустой тик.
function sqbPostClosed_(ss, now, ph) {
  const r = sqbMaybePostDaily_(ss, now, ph.day.key);
  if (r.ok || r.fatal) return;
  const at = now.getTime() + SQB_RETRY_MIN * 60000;
  if (at < ph.endMs + 60 * 60000) sqbCloseAt_(at, 'повтор отчёта ' + ph.day.label);
}

// Снимок до или после окна. Полный runClanSnapshot, а не чтение одних
// рейтингов: так он виден в Snapshots наравне с остальными и Report
// обновляется тем же ходом. Цена — ещё два пересчёта очков в сутки.
//
// Рейтинги окна после снимка кладутся ОТДЕЛЬНО, в ⚔️SqB Ratings: чистка
// Snapshots хранит строки только там, где меняется total (retention.md
// §2), и снимок, где сдвинулся лишь рейтинг, она выбросит. Лист с
// рейтингами ей не принадлежит.
function sqbForcedSnapshot_(ss, now, ph, force) {
  const tag = ph.day.key + '|' + ph.phase;
  const props = PropertiesService.getScriptProperties();
  if (!force && props.getProperty(SQB.PROP_FORCED) === tag) return;   // этот слот уже сделан

  // Первые 30 минут после полуночи в день границы — окно задержки
  // страницы Gaijin: снимок принёс бы до-вычитательный total, и это
  // ломает ceil нового цикла. Нынешние окна сюда не попадают, проверка —
  // на случай, если их когда-нибудь сдвинут.
  if (sqbMinOfDay_(now) < 30 && isCycleBoundaryDay_(now)) {
    log_('squadron: снимок ' + tag + ' отменён — окно задержки после границы цикла');
    return;
  }

  props.setProperty(SQB.PROP_FORCED, tag);
  log_('squadron: снимок ' + (ph.phase === 'pre' ? 'ДО' : 'ПОСЛЕ') + ' окна ' + ph.day.label);

  // Рейтинги пишутся только если снимок действительно состоялся: при
  // занятом замке или ошибке сбора runClanSnapshot пропускает запись, и
  // последним окажется чужой снимок из середины окна — сальдо по нему было
  // бы враньём. Одна повторная попытка: 21.09 снимок «до» пропал из-за
  // разового HTTP 404 на странице полка, а следующий тик был уже внутри
  // окна и повторить не мог.
  let latest = null;
  for (let attempt = 0; attempt < 2; attempt++) {
    if (attempt) { Utilities.sleep(30000); log_('squadron: снимок ' + tag + ' — повторная попытка'); }
    runClanSnapshot();
    SQB_ROSTER_ = null;   // снимок только что сменил ростер
    SQB_SNAPS_ = null;
    const r = sqbRoster_(ss);
    if (r.ts && now.getTime() - r.ts.getTime() <= 10 * 60000) { latest = r; break; }
  }
  if (!latest) {
    log_('squadron: снимок ' + tag + ' не состоялся — рейтинги возьмём из обычных снимков');
    return;
  }
  ensureSquadronSheets_(ss);
  const sh = ss.getSheetByName(SQB.RATINGS);
  const clan = (typeof CLAN_PAGE_META_ !== 'undefined' && CLAN_PAGE_META_ && CLAN_PAGE_META_.rating !== null)
    ? CLAN_PAGE_META_.rating : '';
  sh.getRange(sh.getLastRow() + 1, 1, 1, SQB.RATINGS_HDR.length).setValues([[
    fmtTs_(latest.ts), ph.day.date, ph.window, ph.phase, seasonId_(new Date(Date.parse(ph.day.date + 'T00:00:00Z') + SQB_WINDOWS[ph.window].startMin * 60000)),
    JSON.stringify(latest.ratings), clan,
  ]]);
  if (ph.phase === 'post') sqbRebuildAnalytics_(ss);
}


// ╔══════════════════════════════════════════════════════════════╗
// ║  СКАН                                                        ║
// ╚══════════════════════════════════════════════════════════════╝

// Кого опрашиваем: у кого есть персональный рейтинг (он начисляется только
// за полковые) плюс все, кто связан с Discord, — новичок полковых рейтинга
// ещё не имеет, а на полковые ходят из голосового канала.
function sqbScanTargets_(ss, roster) {
  const set = {};
  Object.keys(roster.ratings).forEach(function (n) {
    if (roster.ratings[n] > 0) set[n] = true;
  });
  if (wtModuleOn_('discord')) {
    try {
      const dm = discordBadgeMap_(ss);
      Object.keys(roster.nicks).forEach(function (n) {
        const st = discordStatusFor_(dm, roster.uidByNick[n], n);
        if (st === 'ok' || st === 'mismatch') set[n] = true;
      });
    } catch (e) { log_('squadron: Discord недоступен (' + e + '), опрашиваю только по рейтингу'); }
  }
  return Object.keys(set).sort();
}

// Глобальный замок скан не берёт: Activity Log он не пишет, а держать
// замок по минуте-две шестнадцать раз за вечер значило бы душить батчи
// Replay. От наложения двух тиков — свой флаг. Дублей нет по построению:
// запись идёт только для session_id, которых в хронике ещё нет.
//
// Метка «последний прочитанный» не нужна: новый бой — это session_id,
// которого нет в хронике; незавершённый добор продолжается следующим тиком.
function sqbScan_(ss, now) {
  const props = PropertiesService.getScriptProperties();
  const running = parseInt(props.getProperty(SQB.PROP_RUNNING)) || 0;
  if (running && now.getTime() - running < SQB.SCAN_STALE_MS) {
    log_('squadron: предыдущий скан ещё идёт — пропуск');
    return { skipped: true };
  }
  if (!CONFIG.GAIJIN_COOKIES) { log_('squadron: GAIJIN_COOKIES пусты — скан невозможен'); return { skipped: true }; }

  props.setProperty(SQB.PROP_RUNNING, String(now.getTime()));
  try {
    ensureSquadronSheets_(ss);
    SQB_ROSTER_ = null;
    const roster  = sqbRoster_(ss);
    const targets = sqbScanTargets_(ss, roster);
    if (!targets.length) { log_('squadron: опрашивать некого'); return { players: 0 }; }

    const known = sqbKnownSessions_(ss);
    const seasonFrom = seasonStart_(now).getTime();
    const batch = sqbNewBatch_();
    const t0 = Date.now();

    // Новый сезон не превращает оперативную очередь в полный пересмотр истории.
    const offset = (parseInt(props.getProperty(SQB.PROP_OFFSET)) || 0) % targets.length;
    const recentDeadline = t0 + CONFIG.SQB_IDLE_TICK_MAX_MS - 5000;
    let done = 0, stopped = '';
    for (; done < targets.length; done++) {
      if (Date.now() >= recentDeadline) { stopped = 'оперативный бюджет'; break; }
      const nick = targets[(offset + done) % targets.length];
      const r = sqbScanPlayer_(nick, roster, known, seasonFrom, batch, recentDeadline, { recent: true, maxPages: 1 });
      if (r === 'cookies') { stopped = 'Replay не авторизуется — обнови куки'; break; }
      if (r === 'budget') { stopped = 'оперативный бюджет'; break; }
    }
    props.setProperty(SQB.PROP_OFFSET, String(done < targets.length ? (offset + done) % targets.length : 0));
    // Один фоновый шаг после оперативной очереди; свой курсор не блокирует хвост.
    const background = (parseInt(props.getProperty('SQB_HISTORY_OFFSET')) || 0) % targets.length;
    if (stopped.indexOf('куки') < 0 && Date.now() - t0 < CONFIG.SQB_WORK_TICK_MAX_MS - 60000) {
      sqbScanPlayer_(targets[background], roster, known, seasonFrom, batch, t0 + CONFIG.SQB_WORK_TICK_MAX_MS - 60000, { maxPages: 2 });
      props.setProperty('SQB_HISTORY_OFFSET', String((background + 1) % targets.length));
    }

    const written = sqbFlush_(ss, batch);
    const id = sqbIdentify_(ss, t0 + SQB.IDENT_DEADLINE_MS, 'tick');
    const foreign = Object.keys(batch.foreign).map(function (n) { return n + ' ' + batch.foreign[n]; });
    const summary = fmtTs_(now) + ' · опрошено ' + done + '/' + targets.length +
                    ' · новых боёв ' + written +
                    (id.done || id.left ? ' · соперник опознан ' + id.done + '/' + (id.done + id.left) : '') +
                    (foreign.length ? ' · за другой полк пропущено: ' + foreign.join(', ') : '') +
                    (Object.keys(batch.incomplete).length ? ' · идёт боёв: ' + Object.keys(batch.incomplete).length : '') +
                    (stopped ? ' · прервано: ' + stopped : '');
    setConfig_(ss, SQB.LAST_SCAN, summary);
    log_('squadron: скан ' + summary + ' · scan_ms=' + (Date.now() - t0) + ' · recent_players=' + done + ' · deep_offset=' + background);
    if (written || id.done) sqbRebuildAnalytics_(ss);
    return { players: done, of: targets.length, written: written, stopped: stopped, identified: id.done,
             incomplete: Object.keys(batch.incomplete).length };
  } finally {
    props.deleteProperty(SQB.PROP_RUNNING);
  }
}

// Незавершённый добор хранит страницу. Знакомый бой не доказывает, что глубже нет пропуска.
function sqbScanPlayer_(nick, roster, known, seasonFrom, batch, deadline, options) {
  options = options || {};
  const props = PropertiesService.getScriptProperties(), key = (options.recent ? 'SQB_RECENT_' : 'SQB_HISTORY_') + encodeURIComponent(nick);
  let history; try { history = JSON.parse(props.getProperty(key) || '{}'); } catch (e) { history = {}; }
  if (history.seasonFrom !== seasonFrom) history = { seasonFrom: seasonFrom };
  const min = options.recent ? Math.max(seasonFrom, Date.now() - 2 * 3600000) : Math.max(seasonFrom, (history.covered || seasonFrom) - 30 * 60000);
  const resume = history.page || 1;
  let page = 1, steps = 0;
  if (!history.until) history.until = Date.now();
  while (steps < (options.maxPages || SQB.SCAN_MAX_PAGES)) {
    if (deadline && Date.now() >= deadline) { history.page = page; props.setProperty(key, JSON.stringify(history)); return 'budget'; }
    if (steps++) Utilities.sleep(1500);
    const res = fetchReplaysForPlayer_(nick, SQB.SCAN_PAGE_SIZE, page, 'clanBattle');
    if (!res.ok) {
      history.page = page; props.setProperty(key, JSON.stringify(history));
      if (String(res.error || '').indexOf('cookies') >= 0) return 'cookies';
      log_('squadron: ' + nick + ' — ' + res.error); return 'error';
    }
    const items = res.items || []; let boundary = false;
    items.forEach(function (it) {
      if (it.isCompleted === false) {
        if (Date.now() - it.startTime * 1000 < SQB_TAIL_MIN * 60000) batch.incomplete[it.sessionIdHex] = true;
        return;
      }
      if (it.endTime * 1000 < min) { boundary = true; return; }
      if (known[it.sessionIdHex]) return;
      if (sqbCollect_(batch, it, nick, roster.uidByNick[nick], roster) === 'foreign') batch.foreign[nick] = (batch.foreign[nick] || 0) + 1;
    });
    if (boundary || items.length < SQB.SCAN_PAGE_SIZE) {
      props.setProperty(key, JSON.stringify({ seasonFrom: seasonFrom, covered: history.until })); return 'ok';
    }
    page = page === 1 && resume > 1 ? resume : page + 1;
  }
  history.page = page; props.setProperty(key, JSON.stringify(history));
  return 'pages';
}

function sqbKnownSessions_(ss) {
  const known = {};
  const sh = sqbBattlesSheet_(ss);
  if (!sh || sh.getLastRow() < 2) return known;
  sh.getRange(2, 1, sh.getLastRow() - 1, 1).getValues()
    .forEach(function (r) { if (r[0]) known[String(r[0])] = true; });
  return known;
}


// ╔══════════════════════════════════════════════════════════════╗
// ║  РАЗБОР И ЗАПИСЬ БОЯ                                          ║
// ╚══════════════════════════════════════════════════════════════╝

// Накопитель на один проход: собирается по всем игрокам разом, пишется один
// раз в конце. Иначе на каждый бой приходилось бы читать лист заново — а
// один и тот же бой встретится до восьми раз.
function sqbNewBatch_() {
  return { bySession: {}, foreign: {}, incomplete: {} };
}

// Наша команда — та, в которой нашёлся игрок, чью выгрузку мы читаем.
// Опознаём по userId, а не по нику: ник меняется, id — нет.
//
// НО «в команде есть наш игрок» — недостаточное условие. Человек мог прийти
// из другого полка и сыграть за него в тот же день: в его выгрузке лежат
// полковые бои, где вся команда чужая, а он один — «наш». По дате вступления
// такое не отсечь, она известна с точностью до дня.
//
// Поэтому проверяем СОСТАВ: в нашей команде должно быть не меньше MIN_OURS
// человек из текущего ростера. Четыре взяты с запасом: восемь своих дают
// восемь совпадений, и порог остаётся верным, даже если у половины отряда
// ещё не заполнен userId или кто-то только что переименовался. Чужой отряд
// с нашим новичком даёт одно.
//
// Возвращает 'ours' | 'foreign' | 'skip'. Про чужие бои пишет вызывающий,
// одной строкой на скан: по строке на бой каждые полчаса — это шум.
function sqbCollect_(batch, item, nick, uid, roster) {
  if (!item || !item.clanBattle || !item.players || item.isCompleted === false) return 'skip';

  let ours = null, theirs = null;
  Object.keys(item.players).forEach(function (team) {
    const list = item.players[team] || [];
    const mine = list.some(function (p) {
      return (uid && String(p.userId) === String(uid)) || p.name === nick;
    });
    if (mine) ours = list; else theirs = list;
  });
  if (!ours) return 'skip';   // нас в бою нет — в своей выгрузке так не бывает

  if (roster) {
    const known = ours.filter(function (p) {
      return roster.ids[String(p.userId)] || roster.nicks[p.name];
    }).length;
    if (known < SQB.MIN_OURS) return 'foreign';
  }

  // Запись без профиля (sqbNoProfile_) и не из ростера — кандидат в фантомы:
  // 26.09 в нашей команде оказалось девять, девятый — с id -6, в полку его
  // не было. Но так же выглядит и новичок, вступивший после последнего
  // снимка, поэтому кандидата не выбрасываем, а прячем до следующего снимка
  // (sqbResolvePending_). Без профиля, но с ником из ростера — наш.
  const pending = [], pendingIds = [], shown = [];
  ours.forEach(function (p) {
    if (roster && sqbNoProfile_(p.userId) && !roster.nicks[p.name]) {
      pending.push(p.name); pendingIds.push(String(p.userId)); return;
    }
    // Ник — текущий, по userId из Activity Log: реплей хранит имя на момент
    // боя, и после переименования оно разошлось бы с остальными листами.
    shown.push((roster && roster.nickByUid[String(p.userId)]) || p.name);
  });

  batch.bySession[item.sessionIdHex] = {
    session:   item.sessionIdHex,
    ended:     new Date(item.endTime * 1000),
    duration:  Math.max(0, item.endTime - item.startTime),
    map:       String(item.title || '').trim(),
    ours:      shown,
    pending:   pending,
    pendingIds: pendingIds,
    enemyIds:  (theirs || []).map(function (p) { return String(p.userId); }),
    enemyNames:(theirs || []).map(function (p) { return p.name; }),
  };
  return 'ours';
}

// Реплей отдаёт у части записей отрицательный userId. Рабочая версия (одно
// наблюдение, 26.09): -1 — закрытый профиль, прочие < 0 — служебная запись
// без игрока. Поведение на этой версии не строится: любой не положительный
// id обрабатывается одинаково, а в журнал идёт само значение.
function sqbNoProfile_(id) {
  return !(Number(id) > 0);
}

// Запись накопленного. Дубли отсекаются по session_id: строка боя пишется
// один раз, сколько бы участников её ни принесли.
function sqbFlush_(ss, batch) {
  const sessions = Object.keys(batch.bySession);
  if (!sessions.length) return 0;

  const sh = ensureSquadronSheets_(ss);
  sqbSeasonTurnover_(ss);

  const known = sqbKnownSessions_(ss);
  const rows = [], pending = {};
  sessions.forEach(function (sid) {
    if (known[sid]) return;
    const b = batch.bySession[sid];
    const tag = 'squadron: бой ' + fmtTs_(b.ended) + ' ' + sid;
    if (b.pending && b.pending.length) {
      pending[sid] = { nicks: b.pending, at: Date.now() };
      log_(tag + ' — без профиля и не в ростере: ' + b.pending.map(function (n, k) {
        return n + ' (id ' + (b.pendingIds || [])[k] + ')';
      }).join(', ') + ', скрыт до следующего снимка');
    }
    const noId = [];
    b.enemyNames.forEach(function (n, k) { if (sqbNoProfile_(b.enemyIds[k])) noId.push(n + ' (id ' + b.enemyIds[k] + ')'); });
    if (noId.length) log_(tag + ' — у соперника без профиля: ' + noId.join(', ') + ' — в опознании не участвует');
    rows.push([
      b.session,
      fmtTs_(b.ended),
      getCycleNumber(b.ended),
      seasonId_(b.ended),
      b.map,
      b.duration,
      b.ours.join(', '),
      '',                       // полк соперника — заполняет sqbIdentify_
      '',
      b.enemyIds.join(','),
      b.enemyNames.join('|'),   // ники: профиль и ростер работают по нику, не по id
      '', '', '', '', '', '', '',
      (b.pending || []).join(', '),
    ].map(function (v) { return typeof v === 'string' ? sqbText_(v) : v; }));
  });
  if (!rows.length) return 0;

  // Сортируем по времени, чтобы лист читался как хроника вечера, а не как
  // порядок, в котором игроки попались проходу.
  rows.sort(function (a, b) { return String(a[1]) < String(b[1]) ? -1 : 1; });
  sh.getRange(sh.getLastRow() + 1, 1, rows.length, SQB.HDR.length).setValues(rows);
  if (Object.keys(pending).length) {
    const props = PropertiesService.getScriptProperties();
    const all = sqbParseJson_(props.getProperty(SQB.PROP_PENDING));
    Object.keys(pending).forEach(function (sid) { all[sid] = pending[sid]; });
    props.setProperty(SQB.PROP_PENDING, JSON.stringify(all));
  }
  log_('sqbFlush_: записано новых полковых боёв: ' + rows.length +
       ' (всего в выгрузке прохода ' + sessions.length + ')');
  return rows.length;
}


// ╔══════════════════════════════════════════════════════════════╗
// ║  СВЁРТКА СЕЗОНА                                              ║
// ╚══════════════════════════════════════════════════════════════╝

// На смене сезона детальные строки сворачиваются в итог и удаляются.
//
// Почему не просто удалить: строка боя — свидетельство, а итог сезона —
// то, ради чего он собирался. Удаление без свёртки уже дважды стоило
// проекту неверных выводов (knowledge.md §9). Почему не хранить всё: очки
// лидерства обнуляются игрой, и детали прошлого сезона перестают отвечать
// на любой вопрос, который задают о текущем.
//
// Итог пишется в ⚔️SqB Archive, а не в 🏆: витрина пересобирается целиком
// и стёрла бы единственную копию прошлых сезонов.
function sqbRollupSeasonIfNeeded_(ss) {
  const cur  = seasonId_(new Date());
  const last = String(getConfig_(ss, SQB.LAST_SEASON) || '');
  if (last === cur) return;

  const sh = sqbBattlesSheet_(ss);
  if (sh && last) {
    const lr = sh.getLastRow();
    const data = lr > 1 ? sh.getRange(2, 1, lr - 1, SQB.HDR.length).getValues() : [];
    const iOurs   = SQB.HDR.indexOf('our_players');
    const iEnemy  = SQB.HDR.indexOf('enemy_clan');

    const byPlayer = {}, byEnemy = {};
    let closed = 0;
    data.forEach(function (r) {
      const ended = parseSnapTs_(r[SQB.HDR.indexOf('ended_utc')]);
      if (!ended || seasonId_(ended) !== last) return;
      closed++;
      String(r[iOurs] || '').split(',').forEach(function (n) {
        n = n.trim(); if (n) byPlayer[n] = (byPlayer[n] || 0) + 1;
      });
      const e = String(r[iEnemy] || '').trim();
      if (e) byEnemy[e] = (byEnemy[e] || 0) + 1;
    });

    // Финальный рейтинг — из последнего снимка после окна в закрытом сезоне.
    const rsh = ss.getSheetByName(SQB.RATINGS);
    const rData = (rsh && rsh.getLastRow() > 1)
      ? rsh.getRange(2, 1, rsh.getLastRow() - 1, SQB.RATINGS_HDR.length).getValues() : [];
    let finalRatings = {};
    rData.forEach(function (r) {
      if (sqbRatingsSeason_(r) === last) finalRatings = sqbParseJson_(r[5]);
    });

    if (closed) {
      const ar = ss.getSheetByName(SQB.ARCHIVE);
      const out = [];
      Object.keys(byPlayer).sort(function (a, b) { return byPlayer[b] - byPlayer[a]; })
        .forEach(function (n) {
          out.push([last, 'player', n, byPlayer[n],
                    finalRatings[n] !== undefined ? finalRatings[n] : '', '']);
        });
      Object.keys(byEnemy).sort(function (a, b) { return byEnemy[b] - byEnemy[a]; })
        .forEach(function (n) { out.push([last, 'opponent', n, byEnemy[n], '', '']); });
      out.push([last, 'total', 'боёв полка', closed, '', 'свёрнуто ' + fmtTs_(new Date())]);
      ar.getRange(ar.getLastRow() + 1, 1, out.length, SQB.SEASONS_HDR.length).setValues(out);

      // Удаляем снизу вверх — иначе индексы поедут под собственной правкой.
      for (let i = data.length - 1; i >= 0; i--) {
        const ended = parseSnapTs_(data[i][SQB.HDR.indexOf('ended_utc')]);
        if (ended && seasonId_(ended) === last) sh.deleteRow(i + 2);
      }
      log_('sqbRollupSeasonIfNeeded_: сезон ' + last + ' свёрнут (' + closed +
           ' боёв, ' + Object.keys(byPlayer).length + ' игроков) и удалён из деталей');
    }
    // Рейтинги окон закрытого сезона нужны были только для итога выше.
    for (let i = rData.length - 1; i >= 0; i--) {
      const day = String(rData[i][1]), window = SQB_WINDOWS[String(rData[i][2])];
      const at = window ? new Date(Date.parse(day + 'T00:00:00Z') + window.startMin * 60000) : parseSnapTs_(rData[i][0]);
      if (at && seasonId_(at) === last) rsh.deleteRow(i + 2);
    }
  }
  sqbPruneClans_(ss);
  setConfig_(ss, SQB.LAST_SEASON, cur);
}

function sqbParseJson_(s) {
  try { return JSON.parse(String(s || '')) || {}; } catch (e) { return {}; }
}


// ╔══════════════════════════════════════════════════════════════╗
// ║  ОПОЗНАНИЕ СОПЕРНИКА                                          ║
// ╚══════════════════════════════════════════════════════════════╝
// Полк соперника — снимок на момент опознания, а не сущность, которую мы
// ведём во времени: и название, и оформление тега полк меняет когда
// хочет, отследить это достоверно нельзя. Поэтому строка боя хранит, как
// полк назывался, когда его опознали, а группировка идёт по ядру тега.
// Опознание идёт в тике скана, через минуты после боя, — это и есть
// название на момент игры. identified_utc показывает, насколько свежо.
//
// Откуда что:
//   • ники соперников — из реплея, бесплатно;
//   • полк игрока — из его профиля: ссылка [тег](…/claninfo/название)
//     сразу после ника. Профиль платный (прокси), это единственная трата;
//   • ростер полка, рейтинг и активность — со страницы полка, бесплатно.
//
// Кэшируем ростеры встреченных полков, а не «игрок → полк»: полк
// выставляет разные восьмёрки, и один ростер покрывает любую следующую без
// новой пробы. Кэш только выдвигает кандидата, вердикт выносится по
// ростеру не старше SQB.ROSTER_FRESH_H — полки переходят группами, и
// старый ростер может показать пятерых, которые уже ушли.

const SQB_CLAN_URL = 'https://warthunder.com/en/community/claninfo/';

// Тег по правилам игры — 1–5 латинских букв и цифр; всё остальное —
// оформление, которое полк меняет по желанию (┾ABCD┿, -123-, [14FLM]).
function sqbTagCore_(raw) {
  const core = String(raw || '').replace(/[^A-Za-z0-9]/g, '');
  return core || String(raw || '');
}

// Значение, которое Sheets не примет за формулу или число. Ник, тег или
// «+20», начинающиеся с = + - @, иначе превращаются в #ERROR! или теряют
// знак.
function sqbText_(v) {
  const s = String(v === null || v === undefined ? '' : v);
  return /^[=+\-@]/.test(s) ? "'" + s : s;
}

// Полк из текста профиля. Firecrawl отдаёт markdown, ScraperAPI — HTML;
// в обоих ссылка на страницу полка идёт сразу после ника.
function sqbParseProfileClan_(raw) {
  const s = String(raw || '');
  let tagRaw = null, url = null;
  const md = s.match(/\[(.{1,16}?)\]\((https?:\/\/warthunder\.com\/\w{2}\/community\/claninfo\/[^)\s]+)\)/);
  if (md) { tagRaw = md[1]; url = md[2]; }
  else {
    const h = s.match(/href="([^"]*\/community\/claninfo\/[^"]+)"[^>]*>\s*([^<]{1,16}?)\s*</);
    if (h) { url = h[1]; tagRaw = h[2]; }
  }
  if (!url) return null;
  tagRaw = tagRaw.replace(/\\(.)/g, '$1');   // Firecrawl экранирует markdown: \[RuSHP\]
  let name = url.replace(/^.*\/claninfo\//, '').replace(/[?#].*$/, '').replace(/\+/g, ' ');
  try { name = decodeURIComponent(name); } catch (e) { /* уже раскодировано */ }
  return { name: name.trim(), tagRaw: tagRaw.trim() };
}

// Страница полка: «[тег] Название», рейтинг и активность (parseClanRating_,
// wt_collector.gs), ростер. Разметку сайт может менять, поэтому разбор идёт
// по тексту, а не по классам: тег и название могут оказаться в одном
// элементе или в двух соседних.
function sqbParseClanPage_(html) {
  const rt = parseClanRating_(html);
  const t = parseClanTitle_(html);
  const out = { tagRaw: t.tagRaw, name: t.name, rating: rt.rating, activity: rt.activity, roster: {}, ratings: {}, size: 0 };
  parseClanHTML_(html).forEach(function (m) {
    out.roster[m.nick] = m.joinDate;
    out.ratings[m.nick] = m.clanRating || 0;   // личный рейтинг: сила состава
  });
  out.size = Object.keys(out.roster).length;
  return out;
}

// «dd.mm.yyyy» → «yyyy-mm-dd», чтобы сравнивать строками.
function sqbIsoDay_(ddmmyyyy) {
  const m = String(ddmmyyyy || '').match(/^(\d{2})\.(\d{2})\.(\d{4})$/);
  return m ? m[3] + '-' + m[2] + '-' + m[1] : '';
}

// Вступил ли игрок не позже боя. Дата вступления известна с точностью до
// дня, а в каком поясе её пишет сайт — неизвестно. Поэтому допуск в сутки:
// вступивший в день боя (утром вступил — вечером сыграл) и на следующий
// день по чужому поясу считается «до». Цена допуска — полк, куда игрок
// перешёл назавтра после боя, тоже пройдёт; проверка составом это ловит.
function sqbJoinedBy_(joinDate, battleDay) {
  const j = sqbIsoDay_(joinDate);
  if (!j) return true;   // даты нет — не повод отвергать
  const lim = new Date(Date.parse(battleDay + 'T00:00:00Z') + 86400000).toISOString().substring(0, 10);
  return j <= lim;
}

// Сколько соперников есть в ростере и вступили не позже боя.
function sqbMatchCount_(names, roster, battleDay) {
  return names.filter(function (n) {
    return roster[n] !== undefined && sqbJoinedBy_(roster[n], battleDay);
  }).length;
}

// 5 из 8 и пропорционально при неполной команде, не меньше трёх.
function sqbThreshold_(n) {
  return Math.max(3, Math.ceil(n * 5 / 8));
}

// ── Кэш и учёт проб ──────────────────────────────────────────────

function sqbOppContext_(ss, deadline, mode) {
  ensureSquadronSheets_(ss);
  const ctx = {
    ss: ss, deadline: deadline, mode: mode,
    clans: {}, index: {}, dirty: false,
    fetchedNow: {}, probedNow: {}, negative: {}, newProbes: [],
    probesToday: 0, budget: sqbProbeBudget_(ss), stats: { rosters: 0, probes: 0 },
  };
  const sh = ss.getSheetByName(SQB.CLANS);
  if (sh.getLastRow() > 1) {
    const H = SQB.CLANS_HDR;
    sh.getRange(2, 1, sh.getLastRow() - 1, H.length).getValues().forEach(function (r) {
      const name = String(r[H.indexOf('name')] || '');
      if (!name) return;
      sqbCachePut_(ctx, {
        name: name,
        tagRaw: String(r[H.indexOf('tag_raw')] || ''),
        rating: r[H.indexOf('rating')] === '' ? null : Number(r[H.indexOf('rating')]),
        activity: r[H.indexOf('activity')] === '' ? null : Number(r[H.indexOf('activity')]),
        roster: sqbParseJson_(r[H.indexOf('roster_json')]),
        ratings: sqbParseJson_(r[H.indexOf('ratings_json')]),
        fetchedMs: (parseSnapTs_(r[H.indexOf('fetched_utc')]) || new Date(0)).getTime(),
        lastMetMs: (parseSnapTs_(r[H.indexOf('last_met_utc')]) || new Date(0)).getTime(),
      });
    });
  }
  const today = sqbDateKey_(new Date());
  const negFrom = Date.now() - SQB.PROBE_NEG_DAYS * 86400000;
  const psh = ss.getSheetByName(SQB.PROBES);
  if (psh.getLastRow() > 1) {
    psh.getRange(2, 1, psh.getLastRow() - 1, SQB.PROBES_HDR.length).getValues().forEach(function (r) {
      const ts = parseSnapTs_(r[0]);
      if (!ts) return;
      if (sqbDateKey_(ts) === today) ctx.probesToday++;
      if (String(r[2]) !== 'ok' && ts.getTime() >= negFrom) ctx.negative[String(r[1])] = true;
    });
  }
  return ctx;
}

function sqbProbeBudget_(ss) {
  const v = parseInt(getConfig_(ss, SQB.PROBE_BUDGET));
  return isNaN(v) ? SQB.PROBE_BUDGET_DEFAULT : Math.max(0, v);
}

function sqbCachePut_(ctx, rec) {
  const old = ctx.clans[rec.name];
  if (old) Object.keys(old.roster).forEach(function (n) {
    if (ctx.index[n]) delete ctx.index[n][rec.name];
  });
  ctx.clans[rec.name] = rec;
  Object.keys(rec.roster).forEach(function (n) {
    (ctx.index[n] || (ctx.index[n] = {}))[rec.name] = true;
  });
}

// Ростер полка не старше ROSTER_FRESH_H: из кэша, иначе — со страницы.
// Страница не открылась или пуста — полк переименован или распущен:
// кандидат отпадает, кэш не трогаем.
function sqbFreshClan_(ctx, name) {
  const c = ctx.clans[name];
  if (c && (ctx.fetchedNow[name] || Date.now() - c.fetchedMs < SQB.ROSTER_FRESH_H * 3600000)) return c;
  if (ctx.fetchedNow[name] === false) return null;
  const r = fetchClanHtml_(SQB_CLAN_URL + encodeURIComponent(name));
  ctx.stats.rosters++;
  if (!r.ok) { ctx.fetchedNow[name] = false; log_('соперник: страница полка «' + name + '» — ' + r.error); return null; }
  const p = sqbParseClanPage_(r.html);
  if (!p.size) { ctx.fetchedNow[name] = false; log_('соперник: у полка «' + name + '» ростер пуст'); return null; }
  const rec = {
    name: name, tagRaw: p.tagRaw || (c ? c.tagRaw : ''), rating: p.rating, activity: p.activity,
    roster: p.roster, ratings: p.ratings, fetchedMs: Date.now(), lastMetMs: c ? c.lastMetMs : 0,
  };
  sqbCachePut_(ctx, rec);
  ctx.fetchedNow[name] = true;
  ctx.dirty = true;
  return rec;
}

function sqbProbe_(ctx, nick) {
  const t0 = Date.now();
  const prof = fetchPlayerProfile_(nick);
  const sec = Math.round((Date.now() - t0) / 1000);
  let result = 'fail', clan = null;
  if (prof && prof.ok && prof.raw) {
    clan = sqbParseProfileClan_(prof.raw);
    result = clan ? 'ok' : 'noclan';
  }
  ctx.probesToday++; ctx.stats.probes++;
  ctx.probedNow[nick] = true;
  if (result !== 'ok') ctx.negative[nick] = true;
  ctx.newProbes.push([fmtTs_(new Date()), nick, result, clan ? clan.name : '', sec, ctx.mode]);
  return clan;
}

function sqbCanProbe_(ctx) {
  return ctx.probesToday < ctx.budget && ctx.deadline - Date.now() >= SQB.PROBE_MIN_LEFT_MS;
}

function sqbSaveOppContext_(ctx) {
  const ss = ctx.ss;
  if (ctx.newProbes.length) {
    const p = ss.getSheetByName(SQB.PROBES);
    p.getRange(p.getLastRow() + 1, 1, ctx.newProbes.length, SQB.PROBES_HDR.length)
      .setValues(ctx.newProbes.map(function (r) { return r.map(sqbText_); }));
  }
  if (!ctx.dirty) return;
  const H = SQB.CLANS_HDR;
  const rows = Object.keys(ctx.clans).sort().map(function (name) {
    const c = ctx.clans[name];
    const r = new Array(H.length).fill('');
    r[H.indexOf('name')]         = sqbText_(c.name);
    r[H.indexOf('tag_raw')]      = sqbText_(c.tagRaw);
    r[H.indexOf('tag')]          = sqbTagCore_(c.tagRaw);
    r[H.indexOf('rating')]       = c.rating === null ? '' : c.rating;
    r[H.indexOf('activity')]     = c.activity === null ? '' : c.activity;
    r[H.indexOf('members')]      = Object.keys(c.roster).length;
    r[H.indexOf('roster_json')]  = JSON.stringify(c.roster);
    r[H.indexOf('ratings_json')] = JSON.stringify(c.ratings || {});
    r[H.indexOf('fetched_utc')]  = fmtTs_(new Date(c.fetchedMs));
    r[H.indexOf('last_met_utc')] = c.lastMetMs ? fmtTs_(new Date(c.lastMetMs)) : '';
    return r;
  });
  const sh = ss.getSheetByName(SQB.CLANS);
  const lr = sh.getLastRow();
  if (rows.length) sh.getRange(2, 1, rows.length, H.length).setValues(rows);
  if (lr - 1 > rows.length) sh.getRange(rows.length + 2, 1, lr - 1 - rows.length, H.length).clearContent();
}

// ── Опознание одной команды ──────────────────────────────────────

// team: { names, day, ended }. Возвращает { clan, m, n, method } или
// { clan:null, best, m, n } — лучший кандидат для строки unresolved.
function sqbResolveTeam_(ctx, team, allowProbe, freq) {
  const n = team.names.length, thr = sqbThreshold_(n);
  let best = null, bestM = 0;

  // 1. Кандидаты из кэша ростеров — голосами соперников.
  const votes = {};
  team.names.forEach(function (nk) {
    Object.keys(ctx.index[nk] || {}).forEach(function (c) { votes[c] = (votes[c] || 0) + 1; });
  });
  const cands = Object.keys(votes).sort(function (a, b) { return votes[b] - votes[a]; }).slice(0, 2);
  for (let i = 0; i < cands.length; i++) {
    const c = sqbFreshClan_(ctx, cands[i]);
    if (!c) continue;
    const m = sqbMatchCount_(team.names, c.roster, team.day);
    if (m >= thr) return { clan: c, m: m, n: n, method: 'roster' };
    if (m > bestM) { best = c; bestM = m; }
  }
  if (!allowProbe) return { clan: null, best: best, m: bestM, n: n };

  // 2. Пробы профиля. Первым — тот, кто чаще всех встречается в
  // неопознанных командах: одна проба закроет больше боёв. После отказа
  // полку K — тот, кого в ростере K нет: кто в нём есть, скорее всего
  // перешёл вместе с опробованным и укажет туда же.
  const rejected = {};
  let weak = null, probes = 0;
  while (probes < SQB.PROBES_PER_TEAM && sqbCanProbe_(ctx)) {
    const pool = team.names.filter(function (nk) { return !ctx.probedNow[nk] && !ctx.negative[nk]; });
    if (!pool.length) break;
    pool.sort(function (a, b) {
      const ra = Object.keys(rejected).some(function (k) { return rejected[k][a] !== undefined; }) ? 1 : 0;
      const rb = Object.keys(rejected).some(function (k) { return rejected[k][b] !== undefined; }) ? 1 : 0;
      return ra - rb || (freq[b] || 0) - (freq[a] || 0);
    });
    const nk = pool[0];
    probes++;
    const pc = sqbProbe_(ctx, nk);
    if (!pc) continue;
    const c = sqbFreshClan_(ctx, pc.name);
    if (!c) continue;
    // Опробованный мог вступить в нынешний полк уже после боя. Отдельной
    // проверки не нужно: счёт совпадений берёт только вступивших не позже
    // боя, включая его самого, и такой полк получит m ≤ 1. Ростер при этом
    // сохранён — встречи с этим полком потом опознаются бесплатно.
    const m = sqbMatchCount_(team.names, c.roster, team.day);
    if (m >= thr) return { clan: c, m: m, n: n, method: 'probe' };
    // Два независимых профиля указали на один полк — это он, даже если
    // из ростера многие успели уйти (старые бои, разовое дозаполнение).
    if (weak && weak.name === c.name && m >= 2) return { clan: c, m: m, n: n, method: '2probe' };
    if (m >= 2) weak = c; else rejected[c.name] = c.roster;
    if (m > bestM) { best = c; bestM = m; }
  }
  return { clan: null, best: best, m: bestM, n: n };
}

// ── Опознание по листу ───────────────────────────────────────────

// mode 'tick'  — бои не старше ID_MAX_AGE_H; устаревшие неопознанные
//                помечаются unresolved: опознание позже дало бы нынешнее
//                название, а не то, под которым полк играл.
// mode 'retro' — все бои сезона без полка, включая unresolved (разовое
//                дозаполнение, tools/wt_backfill_once.gs).
// Возвращает { done, left, probes, rosters, budgetOut }.
function sqbIdentify_(ss, deadline, mode) {
  const sh = sqbBattlesSheet_(ss);
  if (!sh || sh.getLastRow() < 2) return { done: 0, left: 0, probes: 0, rosters: 0 };
  const H = SQB.HDR, col = function (k) { return H.indexOf(k); };
  const data = sh.getRange(2, 1, sh.getLastRow() - 1, H.length).getValues();
  const now = Date.now(), season = seasonId_(new Date());

  const pending = [], expire = [];
  data.forEach(function (r, i) {
    if (String(r[col('season')]) !== season || String(r[col('enemy_clan')])) return;
    const all = String(r[col('enemy_names')] || '').split('|').filter(String);
    // Запись без профиля (sqbNoProfile_) ни в чьём ростере не найдётся и пробу
    // не выдержит, а порог по размеру команды подняла бы: девять вместо
    // восьми — шесть совпадений вместо пяти. Ники и id выровнены по месту.
    const ids = String(r[col('enemy_ids')] || '').split(',');
    const names = ids.length === all.length
      ? all.filter(function (n, k) { return !sqbNoProfile_(ids[k].trim()); }) : all;
    if (!names.length) return;
    const ended = parseSnapTs_(r[col('ended_utc')]);
    if (!ended) return;
    const method = String(r[col('id_method')] || '');
    const fresh = now - ended.getTime() <= SQB.ID_MAX_AGE_H * 3600000;
    if (mode === 'tick') {
      if (method === 'unresolved') return;
      if (!fresh) { expire.push(i); return; }
    } else if (fresh && !method) {
      return;   // свежие бои — территория тика; двое на одной строке жгли бы пробы дважды
    }
    pending.push({ i: i, names: names, all: all, day: sqbDateKey_(ended), ended: ended });
  });
  if (!pending.length && !expire.length) return { done: 0, left: 0, probes: 0, rosters: 0 };

  const ctx = sqbOppContext_(ss, deadline, mode);
  const freq = {};
  pending.forEach(function (t) { t.names.forEach(function (n) { freq[n] = (freq[n] || 0) + 1; }); });

  const results = {};
  // Первый проход с пробами, второй — только по кэшу: ростер, добытый
  // пробой для поздней команды, может закрыть и более раннюю.
  [true, false].forEach(function (allowProbe) {
    pending.forEach(function (t) {
      if (results[t.i] && results[t.i].clan) return;
      if (Date.now() > deadline) return;
      results[t.i] = sqbResolveTeam_(ctx, t, allowProbe, freq);
    });
  });

  let done = 0;
  const idNow = fmtTs_(new Date());
  pending.forEach(function (t) {
    const res = results[t.i];
    if (!res || !res.clan) return;
    const c = res.clan;
    c.lastMetMs = Math.max(c.lastMetMs || 0, t.ended.getTime());
    ctx.dirty = true;
    // Рейтинги той восьмёрки, что играла против нас, — на момент
    // опознания. Хранится список, а не среднее: из списка потом считается
    // что угодно, из среднего — ничего. По полному списку: он выровнен с
    // enemy_names.
    const er = t.all.map(function (n) {
      return (c.ratings && c.ratings[n] !== undefined) ? c.ratings[n] : '';
    }).join(',');
    sqbWriteOpp_(sh, t.i, {
      enemy_ratings: er,
      enemy_clan: sqbTagCore_(c.tagRaw), enemy_rating: c.rating === null ? '' : c.rating,
      enemy_name: c.name, enemy_tag_raw: c.tagRaw, enemy_activity: c.activity === null ? '' : c.activity,
      enemy_match: res.m + '/' + res.n, id_method: res.method, identified_utc: idNow,
    });
    done++;
  });
  expire.forEach(function (i) {
    sqbWriteOpp_(sh, i, { id_method: 'unresolved', identified_utc: idNow });
  });
  // Неопознанное в разовом режиме остаётся пустым — его доберёт следующий
  // запуск с новым бюджетом. В тике оно ждёт следующего тика, пока бой не
  // старше ID_MAX_AGE_H.
  sqbSaveOppContext_(ctx);

  const left = pending.length - done;
  log_('соперник: опознано ' + done + ' из ' + pending.length +
       (expire.length ? ', просрочено ' + expire.length : '') +
       ' · проб ' + ctx.stats.probes + ' (сегодня ' + ctx.probesToday + '/' + ctx.budget + ')' +
       ' · страниц полков ' + ctx.stats.rosters);
  return { done: done, left: left, probes: ctx.stats.probes, rosters: ctx.stats.rosters,
           budgetOut: ctx.probesToday >= ctx.budget };
}

// Точечная запись в строку боя: только колонки соперника.
function sqbWriteOpp_(sh, i, values) {
  const H = SQB.HDR;
  const first = H.indexOf('enemy_clan');
  const width = H.length - first;
  const row = sh.getRange(i + 2, first + 1, 1, width).getValues()[0];
  Object.keys(values).forEach(function (k) { row[H.indexOf(k) - first] = values[k]; });
  sh.getRange(i + 2, first + 1, 1, width).setValues([row.map(function (v) {
    return (typeof v === 'string') ? sqbText_(v) : v;
  })]);
}

// Полки, не встречавшиеся два сезона, из кэша уходят при свёртке.
function sqbPruneClans_(ss) {
  const sh = ss.getSheetByName(SQB.CLANS);
  if (!sh || sh.getLastRow() < 2) return;
  const H = SQB.CLANS_HDR, iMet = H.indexOf('last_met_utc'), iF = H.indexOf('fetched_utc');
  const border = Date.now() - SQB.CLAN_KEEP_DAYS * 86400000;
  const data = sh.getRange(2, 1, sh.getLastRow() - 1, H.length).getValues();
  for (let i = data.length - 1; i >= 0; i--) {
    const t = parseSnapTs_(data[i][iMet]) || parseSnapTs_(data[i][iF]);
    if (t && t.getTime() < border) sh.deleteRow(i + 2);
  }
}

// ╔══════════════════════════════════════════════════════════════╗
// ║  ПЕРЕИМЕНОВАНИЕ                                               ║
// ╚══════════════════════════════════════════════════════════════╝

// Зовётся через onRename (wtModule_squadron) из renameNickEverywhere_ /
// renameNickEverywhereTypeB_ (Code.gs)
// вместе с Snapshots, Activity Log и Alumni. Ники соперников и кэш полков
// не трогает: это чужие игроки. Возвращает число изменённых строк.
function sqbRenameNick_(ss, oldNick, newNick) {
  let changed = 0;
  const sh = sqbBattlesSheet_(ss);
  if (sh && sh.getLastRow() > 1) {
    const col = SQB.HDR.indexOf('our_players') + 1;
    const rng = sh.getRange(2, col, sh.getLastRow() - 1, 1);
    const vals = rng.getValues();
    const out = vals.map(function (r) {
      const parts = String(r[0] || '').split(',').map(function (n) { return n.trim(); });
      if (parts.indexOf(oldNick) < 0) return [sqbText_(String(r[0] || ''))];
      changed++;
      return [sqbText_(parts.map(function (n) { return n === oldNick ? newNick : n; }).join(', '))];
    });
    if (changed) rng.setValues(out);
  }
  const rsh = ss.getSheetByName(SQB.RATINGS);
  if (rsh && rsh.getLastRow() > 1) {
    const rng = rsh.getRange(2, SQB.RATINGS_HDR.indexOf('ratings_json') + 1, rsh.getLastRow() - 1, 1);
    let rc = 0;
    const out = rng.getValues().map(function (r) {
      const j = sqbParseJson_(r[0]);
      if (j[oldNick] === undefined) return [r[0]];
      if (j[newNick] === undefined) j[newNick] = j[oldNick];
      delete j[oldNick]; rc++;
      return [JSON.stringify(j)];
    });
    if (rc) { rng.setValues(out); changed += rc; }
  }
  if (changed) log_('sqbRenameNick_: ' + oldNick + ' → ' + newNick + ', строк ' + changed);
  return changed;
}

// ╔══════════════════════════════════════════════════════════════╗
// ║  ЧТЕНИЕ                                                      ║
// ╚══════════════════════════════════════════════════════════════╝

// Текущий ростер по последнему снимку: ники, их рейтинги, id из Activity
// Log. Кэш на выполнение — кто меняет ростер посреди выполнения
// (принудительный снимок), сбрасывает SQB_ROSTER_ сам.
var SQB_ROSTER_ = null;
function sqbRoster_(ss) {
  if (SQB_ROSTER_) return SQB_ROSTER_;
  const out = { ts: null, nicks: {}, ids: {}, ratings: {}, uidByNick: {}, nickByUid: {} };

  const sh = ss.getSheetByName(SHEETS.SNAPSHOTS);
  const lr = sh ? sh.getLastRow() : 0;
  if (lr > 1) {
    const rows = sh.getRange(2, 1, lr - 1, SC_COLS).getValues();
    let latest = 0;
    rows.forEach(function (r) {
      const d = parseSnapTs_(r[SC.TS]);
      if (d && d.getTime() > latest) latest = d.getTime();
    });
    rows.forEach(function (r) {
      const d = parseSnapTs_(r[SC.TS]);
      if (!d || d.getTime() !== latest || !r[SC.NICK]) return;
      out.nicks[r[SC.NICK]] = true;
      out.ratings[r[SC.NICK]] = parseInt(r[SC.RATING]) || 0;
    });
    if (latest) out.ts = new Date(latest);
  }

  const al = ss.getSheetByName(SHEETS.ACTIVITY_LOG);
  const alr = al ? al.getLastRow() : 0;
  if (alr > 1) {
    al.getRange(2, 1, alr - 1, AL.ID + 1).getValues().forEach(function (r) {
      if (!r[AL.NICK] || !out.nicks[r[AL.NICK]] || !r[AL.ID]) return;
      out.ids[String(r[AL.ID])] = true;
      out.uidByNick[r[AL.NICK]] = String(r[AL.ID]);
      out.nickByUid[String(r[AL.ID])] = r[AL.NICK];
    });
  }

  SQB_ROSTER_ = out;
  return out;
}

// Бои текущего сезона строками-объектами.
function sqbSeasonBattles_(ss, season) {
  const sh = sqbBattlesSheet_(ss);
  if (!sh || sh.getLastRow() < 2) return [];
  const H = SQB.HDR;
  return sh.getRange(2, 1, sh.getLastRow() - 1, H.length).getValues()
    .filter(function (r) { const d = parseSnapTs_(r[H.indexOf('ended_utc')]); return d && seasonId_(d) === season; })
    .map(function (r) {
      const ended = parseSnapTs_(r[H.indexOf('ended_utc')]);
      return {
        ended:    ended,
        day:      ended ? sqbGameDay_(ended) : null,
        duration: parseInt(r[H.indexOf('duration_sec')]) || 0,
        // «[Conquest #2] Darwin Hill» → «Darwin Hill»: режим миссии у
        // полковых один, различает бои только карта.
        map:      String(r[H.indexOf('map')] || '').replace(/^\s*\[[^\]]*\]\s*/, '').trim() || '—',
        ours:     String(r[H.indexOf('our_players')] || '').split(',')
                    .map(function (n) { return n.trim(); }).filter(String),
        enemy:    String(r[H.indexOf('enemy_clan')] || '').trim(),
        enemyName: String(r[H.indexOf('enemy_name')] || ''),
        enemyRating: r[H.indexOf('enemy_rating')],
        enemyActivity: r[H.indexOf('enemy_activity')],
        enemyRatings: String(r[H.indexOf('enemy_ratings')] || '').split(',')
          .map(function (x) { return parseInt(x); }).filter(function (x) { return isFinite(x); }),
        retro:    sqbIsRetro_(ended, parseSnapTs_(r[H.indexOf('identified_utc')])),
      };
    });
}

// Опознан позже ID_MAX_AGE_H после боя — название могло уже смениться.
function sqbIsRetro_(ended, identified) {
  return !!(ended && identified && identified - ended > SQB.ID_MAX_AGE_H * 3600000);
}

// Сколько полковых боёв у каждого за текущий сезон: { ник: боёв }.
// Плюс общее число боёв полка — знаменатель, без которого личная цифра
// ничего не значит: восемь из шестидесяти и восемь из десяти это разное.
function sqbSeasonStats_(ss) {
  const out = { byPlayer: {}, total: 0, season: seasonId_(new Date()) };
  sqbSeasonBattles_(ss, out.season).forEach(function (b) {
    out.total++;
    b.ours.forEach(function (n) { out.byPlayer[n] = (out.byPlayer[n] || 0) + 1; });
  });
  return out;
}

// Рейтинг игроков по циклам из Snapshots: { ник: { цикл: рейтинг } }.
// Последняя строка цикла чисткой сохраняется всегда, поэтому значение на
// конец цикла переживает сжатие. Промежуточные замеры для колонки Report
// не нужны; для вечера они лежат в ⚔️SqB Ratings.
function sqbRatingByCycle_(ss) {
  const sh = ss.getSheetByName(SHEETS.SNAPSHOTS);
  const lr = sh.getLastRow();
  const out = {};
  if (lr < 2) return out;

  const data = sh.getRange(2, 1, lr - 1, SC_COLS).getValues();
  data.forEach(function (r) {
    const nick = r[SC.NICK], cyc = parseInt(r[SC.CYCLE]);
    const rating = parseInt(r[SC.RATING]);
    if (!nick || isNaN(cyc) || isNaN(rating)) return;
    if (!out[nick]) out[nick] = {};
    out[nick][cyc] = rating;   // строки идут по времени, последняя перезапишет
  });
  return out;
}

// Старые строки могли иметь календарную метку: принадлежность задаёт окно, не время снимка.
function sqbRatingsSeason_(r) {
  const window = SQB_WINDOWS[String(r[2])];
  const ms = Date.parse(String(r[1]) + 'T00:00:00Z');
  return window && isFinite(ms) ? seasonId_(new Date(ms + window.startMin * 60000)) : String(r[4]);
}

function sqbWindowRatings_(ss, season, fillKeys) {
  const out = {};
  const sh = ss.getSheetByName(SQB.RATINGS);
  if (sh && sh.getLastRow() > 1) {
    sh.getRange(2, 1, sh.getLastRow() - 1, SQB.RATINGS_HDR.length).getValues()
      .forEach(function (r) {
        if (sqbRatingsSeason_(r) !== season) return;
        const key = String(r[1]) + '|' + String(r[2]);
        if (!out[key]) out[key] = {};
        out[key][String(r[3])] = sqbParseJson_(r[5]);   // повтор фазы — берём позднюю
        const c = (r[6] === '' || r[6] === undefined) ? null : Number(r[6]);
        out[key][String(r[3]) === 'pre' ? 'clanPre' : 'clanPost'] = isNaN(c) ? null : c;
      });
  }
  (fillKeys || []).forEach(function (key) { sqbFillFromSnapshots_(ss, out, key); });
  return out;
}

// Запасной путь. Снимок окна — обычный runClanSnapshot, и рейтинги каждого
// игрока лежат в Snapshots в любом снимке. Если строки «до» или «после» в
// ⚔️SqB Ratings нет (снимок не состоялся, тик не сработал), берём их из
// обычных снимков: последний строго ДО начала окна и первый ПОСЛЕ его
// конца. Строго до — плановый снимок «на 14:00» срабатывает в течение
// часа, то есть уже внутри окна, и нёс бы рейтинги после первых боёв.
//
// Это запасной путь, а не замена: чистка Snapshots хранит строки только
// там, где менялся total, и у старых дней такого снимка может не остаться.
// Рейтинг полка отсюда не берётся — в Snapshots его нет.
function sqbFillFromSnapshots_(ss, out, key) {
  const p = String(key).split('|'), w = SQB_WINDOWS[p[1]];
  if (!w) return;
  const w0 = out[key] || (out[key] = {});
  if (w0.pre && w0.post) return;
  const dayMs = Date.parse(p[0] + 'T00:00:00Z');
  const startMs = dayMs + w.startMin * 60000;
  const endMs   = dayMs + w.endMin * 60000;
  if (!w0.pre) {
    const r = sqbSnapRatings_(ss, startMs, 'before');
    if (r) { w0.pre = r.ratings; w0.preFrom = r.ts; }
  }
  // «После» — только когда окно с хвостом уже закрылось: иначе снимок
  // середины вечера выдали бы за итог.
  if (!w0.post && Date.now() >= endMs + SQB_TAIL_MIN * 60000) {
    const r = sqbSnapRatings_(ss, endMs + SQB_TAIL_MIN * 60000, 'after');
    if (r) { w0.post = r.ratings; w0.postFrom = r.ts; }
  }
}

// Снимки Snapshots, сгруппированные по времени: { ts: {ник: рейтинг} }.
// Читается один раз на выполнение — лист большой.
var SQB_SNAPS_ = null;
function sqbSnapsByTs_(ss, history) {
  if (!SQB_SNAPS_) SQB_SNAPS_ = {};
  const key = history ? 'history' : 'hot';
  if (SQB_SNAPS_[key]) return SQB_SNAPS_[key];
  let rows;
  if (history) rows = snapshotHistoryRows_(ss);
  else {
    const sh = ss.getSheetByName(SHEETS.SNAPSHOTS);
    const lr = sh ? sh.getLastRow() : 0;
    rows = lr > 1 ? sh.getRange(2, 1, lr - 1, SC_COLS).getValues() : [];
  }
  const out = {};
  rows.forEach(function (r) {
    const d = parseSnapTs_(r[SC.TS]);
    if (!d || !r[SC.NICK]) return;
    const t = d.getTime();
    (out[t] || (out[t] = {}))[r[SC.NICK]] = parseInt(r[SC.RATING]) || 0;
  });
  SQB_SNAPS_[key] = out;
  return out;
}

// Рейтинг игрока из последнего снимка, где он ещё был в полку.
function sqbLastKnownRating_(ss, nick) {
  const find = function (byTs) {
    let latest = null;
    Object.keys(byTs).forEach(function (t) {
      const ts = Number(t), rating = byTs[t][nick];
      if (rating !== undefined && (!latest || ts > latest.ts)) latest = { ts, rating };
    });
    return latest;
  };
  let best = find(sqbSnapsByTs_(ss));
  if (snapshotArchiveMayContain_(best ? best.ts : undefined)) best = find(sqbSnapsByTs_(ss, true));
  return best ? best.rating : null;
}

function sqbSnapRatings_(ss, ms, dir) {
  const hot = sqbNearestSnapshot_(sqbSnapsByTs_(ss), ms, dir);
  const fromMs = dir === 'before' ? (hot ? hot.ts.getTime() : undefined) : ms;
  return snapshotArchiveMayContain_(fromMs) ? sqbNearestSnapshot_(sqbSnapsByTs_(ss, true), ms, dir) : hot;
}

function sqbNearestSnapshot_(byTs, ms, dir) {
  let best = null;
  Object.keys(byTs).forEach(function (t) {
    const ts = Number(t);
    if (dir === 'before' ? ts >= ms : ts < ms) return;
    if (best === null || (dir === 'before' ? ts > best : ts < best)) best = ts;
  });
  return best === null ? null : { ts: new Date(best), ratings: byTs[best] };
}


// ╔══════════════════════════════════════════════════════════════╗
// ║  ВИТРИНА: 🏆 Squadron Seasons                                  ║
// ╚══════════════════════════════════════════════════════════════╝

// Собирается целиком из ⚔️SqB, ⚔️SqB Ratings, последнего снимка и строк
// Config. Своих данных у листа нет, поэтому стирать его безопасно.
//
// Изменение рейтинга за день — «после минус до» по снимкам окна: у полка —
// его рейтинг, у игроков — сумма по тем, кто есть в обоих снимках. Это
// сальдо вечера: победы и поражения поштучно в данных Replay не видны, а
// их итог в рейтинге — виден.
//
// Без объединённых ячеек и без формул: объединения плохо живут на
// телефоне и с пересборкой, формулы здесь не нужны. Изменения рейтинга —
// числа с форматом «+0;-0;0», цвет — условными правилами, которые при
// каждой пересборке заменяются целиком, а не дописываются.
function sqbRebuildAnalytics_(ss) {
  ensureSquadronSheets_(ss);
  const now    = new Date();
  const season = seasonId_(now);
  const from   = seasonStart_(now), to = seasonEnd_(now);
  const battles  = sqbSeasonBattles_(ss, season);
  const roster   = sqbRoster_(ss);
  const sched    = sqbBrSchedule_(ss);
  const schedOk  = sched && sched.season === season;

  const days = {}, players = {}, maps = {};
  battles.forEach(function (b) {
    if (!b.day) return;
    const d = days[b.day.key] || (days[b.day.key] = { day: b.day, n: 0, dur: 0, who: {}, vs: {}, enemyRatings: [], battles: [] });
    d.n++; d.dur += b.duration;
    d.battles.push(b);
    d.enemyRatings = d.enemyRatings.concat(b.enemyRatings);
    const vs = b.enemy ? '[' + b.enemy + ']' : '?';
    d.vs[vs] = (d.vs[vs] || 0) + 1;
    b.ours.forEach(function (n) {
      d.who[n] = (d.who[n] || 0) + 1;
      const p = players[n] || (players[n] = { n: 0, days: {}, lastDay: null });
      p.n++; p.days[b.day.key] = true;
      if (!p.lastDay || sqbDayEndMs_(b.day.key) > sqbDayEndMs_(p.lastDay.key)) p.lastDay = b.day;
    });
    const mp = maps[b.map] || (maps[b.map] = { n: 0, dur: 0 });
    mp.n++; mp.dur += b.duration;
  });
  // Ключи дней известны только теперь — по ним достаём недостающие
  // рейтинги окна из обычных снимков.
  const wr = sqbWindowRatings_(ss, season, Object.keys(days));

  const saldos = {}, uidOf = sqbUidLookup_(ss);
  const saldo = function (key) { return key in saldos ? saldos[key] : (saldos[key] = sqbSaldo_(wr[key], uidOf)); };
  const playersDelta = function (key, nick) {
    const sal = saldo(key);
    if (!sal) return null;
    return nick ? (sal.both[nick] ? sal.moves[nick] || 0 : null) : sqbMovesSum_(sal);
  };
  // Δ полка — только игра: уход игрока с рейтингом показывается отдельно.
  const clanDelta = function (key) { const sal = saldo(key); return sal ? sal.clanGame : null; };
  const num = function (v) { return v === null || v === undefined ? '—' : v; };
  const min1 = function (sec, n) { return n ? Math.round(sec / n / 6) / 10 : '—'; };

  const dayKeys = Object.keys(days).sort(function (a, b) { return sqbDayEndMs_(b) - sqbDayEndMs_(a); });
  const lastKey = dayKeys[0] || null;
  const dayNo  = Math.min(Math.round((to - from) / 86400000), Math.floor((Date.parse(new Date(now.getTime() + 3 * 3600000).toISOString().slice(0, 10)) - Date.parse(from.toISOString().slice(0, 10))) / 86400000) + 1);
  const dayAll = Math.round((to - from) / 86400000);
  const fmtD = function (d) { return Utilities.formatDate(d, 'UTC', 'dd.MM.yyyy'); };
  const lastDay = new Date(to.getTime() - 86400000);
  const totalDur = battles.reduce(function (s, b) { return s + b.duration; }, 0);

  const out = [];   // { row, style, delta: [колонки], rich: { колонка: { runs, color } } }
  const push = function (row, style, deltaCols, rich, brCols) {
    out.push({ row: row, style: style || '', delta: deltaCols || [], rich: rich || null, br: brCols || [] });
  };
  const W = 9;

  // ── Шапка и карточки ──────────────────────────────────────────
  push(['🏆 Полковые бои — сезон ' + season + ' (' + fmtD(from) + ' – ' + fmtD(lastDay) + ')'], 'title');
  const clanNow = getConfig_(ss, SQB.CLAN_RATING);
  const lastClanD = lastKey ? clanDelta(lastKey) : null;
  // Неделя БР меняется по дате МСК (UTC+3 круглый год): в 23:10 UTC в
  // Москве уже следующий день.
  const week = schedOk ? sqbBrWeek_(sched, sqbDateKey_(new Date(now.getTime() + 3 * 3600000)), now) : null;
  const dm = function (iso) { return iso.substring(8, 10) + '.' + iso.substring(5, 7); };
  // Карточки стоят через колонку: ширины здесь общие с таблицей дней, и
  // узкие B, D, F заняты под перелив соседей слева. Порядок колонок:
  // A день · C боёв · E играли · G рейтинг · H БР · I кнопка.
  push(['ДЕНЬ СЕЗОНА', '', 'БОЁВ ПОЛКА', '', 'ИГРАЛИ', '', 'РЕЙТИНГ ПОЛКА', 'БР НЕДЕЛИ', SQB_CLOSE_LABEL], 'cardLabel');
  push([dayNo + ' / ' + dayAll, '', battles.length, '', Object.keys(players).length, '',
        clanNow === null || clanNow === '' ? '—' : Number(clanNow),
        week ? Number(week.br) : '—', ''], 'cardValue', [], null, [7]);
  push([sqbBar_(dayNo / dayAll, 10) + ' ' + Math.round(dayNo / dayAll * 100) + '%', '',
        lastKey ? 'за вечер ' + days[lastKey].n : '', '',
        (lastKey ? 'за вечер ' + Object.keys(days[lastKey].who).length + ' · ' : '') +
          'ср. бой ' + String(min1(totalDur, battles.length)).replace('.', ',') + ' мин', '',
        lastClanD === null ? '' : 'за вечер ' + sqbSigned_(lastClanD) +
          (lastKey && saldo(lastKey) && saldo(lastKey).goneCost ? ' · уход −' + saldo(lastKey).goneCost : ''),
        week ? dm(week.from) + '–' + dm(week.to) + (week.next ? ' · с ' + dm(week.next.from) + ' — ' + week.next.br : '')
             : (sched ? 'расписание БР не обновлено' : 'расписание БР не получено'), ''], 'cardSub');
  push(['Собирается заново после скана. Данные — ⚔️SqB (бои), ⚔️SqB Ratings (рейтинги до и после окна), ' +
        '⚔️SqB Clans (полки соперников), ⚔️SqB Archive (прошлые сезоны). Последний скан: ' +
        (getConfig_(ss, SQB.LAST_SCAN) || 'не было') + '.'], 'note');
  push([''], '');

  // ── Игровые дни ───────────────────────────────────────────────
  push(['По игровым дням'], 'section');
  // «Ср. бой» ушёл в карточку за сезон: в дне полезнее сила восьмёрок —
  // рейтинг полка её не показывает, в нём решают двадцать лучших.
  push(['Игровой день', 'БР', 'Боёв', 'Игроков', 'Сила: мы · они', 'Δ полка', 'Δ игроков', 'Соперники', 'Кто играл'], 'hdr');
  if (!dayKeys.length) push(['боёв в этом сезоне пока нет'], 'note');
  dayKeys.forEach(function (k) {
    const d = days[k];
    const wk = schedOk ? sqbBrWeek_(sched, d.day.date) : null;
    const vs = sqbColored_(Object.keys(d.vs).sort(function (a, b) { return d.vs[b] - d.vs[a] || (a < b ? -1 : 1); })
      .map(function (e) { return { mark: e === '?' ? null : e, rest: (e === '?' ? '?' : '') + '×' + d.vs[e] }; }), ', ');
    const who = sqbWhoByCount_(d.who);
    const dep = saldo(k);
    if (dep && dep.gone.length) {
      const tail = ' · ушли: ' + dep.gone.map(function (g) { return g.nick + ' −' + g.r; }).join(', ');
      who.runs.push([who.text.length, who.text.length + tail.length, SQB_COLOR_GONE]);
      who.text += tail;
    }
    const ourS = sqbStrength_(sqbOurRatings_(wr[k], d)), theirS = sqbStrength_(d.enemyRatings);
    const strength = ourS + ' · ' + theirS;
    push([d.day.label, wk ? Number(wk.br) : '—', d.n, Object.keys(d.who).length,
          strength, num(clanDelta(k)), num(playersDelta(k)), vs.text, who.text], 'day', [5, 6],
         { 4: { runs: [[ourS.length + 3, strength.length]], color: SQB_COLOR_ENEMY_STRENGTH },
           7: { runs: vs.runs, color: SQB_COLOR_ENEMY }, 8: { runs: who.runs, color: SQB_COLOR_OURS } }, [1]);
  });
  push([''], '');

  // ── Игроки сезона ─────────────────────────────────────────────
  const sortKey = 'WT_SEASON_PLAYER_SORT_' + SQB.ANALYTICS;
  const sortMode = PropertiesService.getScriptProperties().getProperty(sortKey) === 'По рейтингу' ? 'По рейтингу' : 'По боям';
  const playerSection = out.length + 1;
  push(['Игроки сезона', sortMode], 'section');
  push(['Ник', 'Боёв', 'Доля', 'Дней', 'Рейтинг', 'Δ за свой день', 'Последний день'], 'hdr');
  // Сначала те, кто в полку, по числу боёв; ушедшие — внизу серым: их
  // бои в сезоне остаются, но в текущий состав они не входят.
  const inClan = function (n) { return roster.ratings[n] !== undefined; };
  const playerRatings = {};
  Object.keys(players).forEach(function (n) {
    playerRatings[n] = inClan(n) ? roster.ratings[n] : sqbLastKnownRating_(ss, n);
  });
  const nicks = Object.keys(players).sort(function (a, b) {
    const ratingOrder = sortMode === 'По рейтингу' ? (Number(playerRatings[b]) || 0) - (Number(playerRatings[a]) || 0) : 0;
    return (inClan(b) - inClan(a)) || ratingOrder || players[b].n - players[a].n || (a < b ? -1 : 1);
  });
  if (!nicks.length) push(['—'], 'note');
  nicks.forEach(function (n) {
    const p = players[n], share = p.n / battles.length;
    push([n, p.n, sqbBar_(share, 10) + ' ' + Math.round(share * 100) + '%', Object.keys(p.days).length,
          playerRatings[n] === null ? '—' : playerRatings[n],
          num(playersDelta(p.lastDay.key, n)), p.lastDay.label], inClan(n) ? '' : 'gone', [5]);
  });
  push([''], '');

  // ── Соперники ─────────────────────────────────────────────────
  // По ядру тега; название, рейтинг и активность — из последней встречи.
  // ≈ — сколько встреч опознано задним числом: название там нынешнее.
  push(['Соперники'], 'section');
  const enemies = {};
  let unknown = 0;
  battles.forEach(function (b) {
    if (!b.enemy) { unknown++; return; }
    const e = enemies[b.enemy] || (enemies[b.enemy] = { n: 0, retro: 0, last: null, ratings: [] });
    e.n++; if (b.retro) e.retro++;
    e.ratings = e.ratings.concat(b.enemyRatings);
    if (!e.last || (b.ended && b.ended > e.last.ended)) e.last = b;
  });
  // По дате последней встречи, новые сверху: чаще всего смотрят «с кем
  // играли вчера», а частоту видно по колонке «Встреч».
  const eKeys = Object.keys(enemies).sort(function (a, b) {
    const ta = enemies[a].last.ended ? enemies[a].last.ended.getTime() : 0;
    const tb = enemies[b].last.ended ? enemies[b].last.ended.getTime() : 0;
    return tb - ta || enemies[b].n - enemies[a].n || (a < b ? -1 : 1);
  });
  if (eKeys.length) {
    // Название длинное, а B узкая — оно переливается в пустую C.
    push(['Полк', 'Название', '', 'Встреч', 'Рейтинг полка', 'Сила восьмёрки', 'Последняя встреча'], 'hdr');
    eKeys.forEach(function (k) {
      const e = enemies[k], l = e.last;
      push(['[' + k + ']', l.enemyName, '', e.retro ? e.n + ' (≈' + e.retro + ')' : e.n,
            l.enemyRating === '' ? '—' : l.enemyRating, sqbStrength_(e.ratings),
            l.day ? l.day.label : ''], '');
    });
  }
  if (unknown) push(['Соперник не опознан в ' + unknown + ' бо' + (unknown === 1 ? 'ю' : 'ях') + '.'], 'note');
  push([''], '');

  // ── Карты ─────────────────────────────────────────────────────
  // Набор карт меняется вместе с БР, раз в неделю, поэтому основная
  // таблица — только текущая неделя: она отвечает на вопрос «что будет
  // сегодня вечером». Сезонная частота остаётся одной строкой: по ней
  // видно карты, которые попадаются на всех БР.
  const weekMaps = {};
  let weekN = 0;
  if (week) {
    battles.forEach(function (b) {
      if (!b.day || b.day.date < week.from || b.day.date > week.to) return;
      weekN++;
      const m = weekMaps[b.map] || (weekMaps[b.map] = { n: 0, dur: 0 });
      m.n++; m.dur += b.duration;
    });
  }
  const useWeek = weekN > 0;
  const src = useWeek ? weekMaps : maps, total = useWeek ? weekN : battles.length;
  push([useWeek ? 'Карты недели — БР ' + week.br + ' (' + dm(week.from) + '–' + dm(week.to) + ')' : 'Карты сезона'], 'section');
  const mKeys = Object.keys(src).sort(function (a, b) { return src[b].n - src[a].n || (a < b ? -1 : 1); });
  if (mKeys.length) {
    push(['Карта', 'Боёв', 'Доля', 'Ср. бой, мин'], 'hdr');
    mKeys.forEach(function (k) {
      const share = src[k].n / total;
      push([k, src[k].n, sqbBar_(share, 10) + ' ' + Math.round(share * 100) + '%', min1(src[k].dur, src[k].n)], '');
    });
  }
  if (useWeek) {
    const all = Object.keys(maps).sort(function (a, b) { return maps[b].n - maps[a].n || (a < b ? -1 : 1); });
    push(['За сезон ' + all.length + ' карт, чаще всего: ' + all.slice(0, 5).map(function (k) {
      return k + ' ' + maps[k].n;
    }).join(' · ')], 'note');
  }

  // ── Запись ────────────────────────────────────────────────────
  const values = out.map(function (o) {
    const r = o.row.slice(0, W).map(function (v) { return typeof v === 'string' ? sqbText_(v) : v; });
    while (r.length < W) r.push('');
    return r;
  });
  let sh = ss.getSheetByName(SQB.ANALYTICS);
  if (!sh) sh = ss.insertSheet(SQB.ANALYTICS);
  sh.clear();
  sh.getRange(1, 1, values.length, W).setValues(values);
  sh.getRange(playerSection, 2).setDataValidation(SpreadsheetApp.newDataValidation()
    .requireValueInList(['По боям', 'По рейтингу'], true).setAllowInvalid(false).build());
  if (nicks.length) sh.getRange(playerSection + 2, 2, nicks.length, 1).setNumberFormat('0');
  if (nicks.length > 20) sh.getRange(playerSection + 21, 1, 1, 8)
    .setBorder(null, null, true, null, null, null, '#999999', SpreadsheetApp.BorderStyle.SOLID);

  const deltaRanges = [];
  out.forEach(function (o, i) {
    const row = i + 1;
    if (o.style === 'title')     sh.getRange(row, 1).setFontSize(14).setFontWeight('bold');
    if (o.style === 'cardLabel') sh.getRange(row, 1, 1, W).setFontSize(8).setFontColor('#b3bc8e').setBackground(SQB_CARD_BG);
    if (o.style === 'cardValue') sh.getRange(row, 1, 1, W).setFontSize(16).setFontWeight('bold').setFontColor('#ffffff').setBackground(SQB_CARD_BG);
    if (o.style === 'cardSub')   sh.getRange(row, 1, 1, W).setFontSize(9).setFontColor('#dfe4cc').setBackground(SQB_CARD_BG);
    if (o.style === 'note')      sh.getRange(row, 1).setFontColor('#888888').setFontStyle('italic');
    if (o.style === 'gone') {
      sh.getRange(row, 1, 1, 7).setFontColor(SQB_COLOR_GONE);
      // Надгробие — картинкой рядом со строкой: в одной ячейке с числом
      // картинка жить не может. Ушедших единицы, поячеечная запись дешёвая.
      sh.getRange(row, 8).setValue(sqbGoneIcon_());
    }
    if (o.style === 'section')   sh.getRange(row, 1).setFontWeight('bold').setFontSize(12);
    if (o.style === 'hdr')       sh.getRange(row, 1, 1, W).setFontWeight('bold').setBackground('#1a1a2e').setFontColor('#ffffff');
    o.delta.forEach(function (c) { deltaRanges.push(sh.getRange(row, c + 1)); });
    o.br.forEach(function (c) { if (typeof values[i][c] === 'number') sh.getRange(row, c + 1).setNumberFormat('0.0'); });
  });
  const alts = wtAlts_(ss);
  nicks.forEach(function (n, i) {
    if (alts.of[n]) sh.getRange(playerSection + 2 + i, 1).setBackground(ALT_LOOK.bg).setFontColor(ALT_LOOK.fg);
  });
  // Линии сетки Sheets не красятся; границы цвета фона поверх них делают
  // карточки одной плашкой. clear() в начале пересборки их снимает.
  const cardRows = [];
  out.forEach(function (o, i) { if (/^card/.test(o.style)) cardRows.push(i + 1); });
  if (cardRows.length) {
    sh.getRange(cardRows[0], 1, cardRows.length, W)
      .setBorder(true, true, true, true, true, true, SQB_CARD_BG, SpreadsheetApp.BorderStyle.SOLID);
    sh.getRange(2, 5).setHorizontalAlignment('center');                  // ИГРАЛИ
    sh.getRange(2, 7, 1, 2).setHorizontalAlignment('center');            // рейтинг полка, БР
    sh.getRange(2, SQB_CLOSE_COL, 2, 1).setHorizontalAlignment('right'); // подпись и галочка
  }
  sh.getRange(SQB_CLOSE_ROW, SQB_CLOSE_COL).insertCheckboxes().setValue(false);
  deltaRanges.forEach(function (r) { r.setNumberFormat('+0;-0;0'); });

  sh.getRange(1, 1, values.length, W).setVerticalAlignment('middle');

  // Игровые дни идут подряд — их оформление одним блоком: высота строк,
  // перенос в двух последних колонках и цвет частей текста в них.
  const dayRows = [];
  out.forEach(function (o, i) { if (o.style === 'day') dayRows.push(i); });
  if (dayRows.length) {
    const r0 = dayRows[0] + 1, n = dayRows.length;
    // Именно Forced: с включённым переносом обычная высота — лишь
    // подсказка, и Sheets растягивает строку под текст.
    sh.setRowHeightsForced(r0, n, 60);
    sh.getRange(r0, 8, n, 2).setWrap(true);
    sh.getRange(r0, 5, n, 1).setWrap(true);   // «Сила: мы · они»
    [4, 7, 8].forEach(function (c) {
      sh.getRange(r0, c + 1, n, 1).setRichTextValues(dayRows.map(function (i) {
        return [sqbRichText_(String(values[i][c]).replace(/^'/, ''), out[i].rich[c])];
      }));
    });
  }
  // Правила — целиком заново: дописывание к старым копило бы дубли с
  // каждой пересборкой, а лист пересобирается после каждого скана.
  const rules = [];
  if (deltaRanges.length) {
    rules.push(SpreadsheetApp.newConditionalFormatRule().whenNumberGreaterThan(0)
      .setFontColor('#27ae60').setBold(true).setRanges(deltaRanges).build());
    rules.push(SpreadsheetApp.newConditionalFormatRule().whenNumberLessThan(0)
      .setFontColor('#c0392b').setBold(true).setRanges(deltaRanges).build());
  }
  sh.setConditionalFormatRules(rules);

  [150, 70, 70, 70, 110, 110, 150, 280, 420].forEach(function (w, i) { sh.setColumnWidth(i + 1, w); });
}

const SQB_CARD_BG     = '#3b4a2c';   // тёмно-оливковый
const SQB_EMBED_COLOR = 0x3b4a2c;    // полоса карточки в Discord — тот же цвет
// Галочка «Закрыть вечер» — в строке значений карточек, справа от них.
const SQB_CLOSE_ROW = 3;
const SQB_CLOSE_COL = 9;
const SQB_CLOSE_LABEL = 'ЗАКРЫТЬ ВЕЧЕР';
const SQB_COLOR_ENEMY = '#c0392b';
const SQB_COLOR_OURS  = '#1c4305';
const SQB_COLOR_ENEMY_STRENGTH = '#85200c';
const SQB_COLOR_GONE  = '#999999';

// Надгробие 32×32, серое под цвет строки ушедшего. Картинка-значение
// (newCellImage), а не IMAGE(): формула не берёт data:-строку, значение —
// берёт (так же сделан значок Discord, wt_discord.gs).
const SQB_GONE_ICON_PNG = 'iVBORw0KGgoAAAANSUhEUgAAACAAAAAgCAYAAABzenr0AAACK0lEQVR42uXXT4hPURQH8M+b35iwmBllIUkYEqEspBArFiJbSSQllJ0yUf5sJBaUPxkLWU1NdmRja6ds0CBGU0JjYYyFYZj52ZxfPa/fz/y8388b5dTtvHvfffd+z/fce855SU9Pj6mUFlMseQBcxHsMYwQfMYB1RQE4iDn4gtFYYxE25AHQmuObMbxDV/S78CrAFMLAtAzw9gaMyQXgW+a7idAjf8MFe2OzCSShO/G5yhqbMR4MjcX4EO7lBXASZ2q8e5t6rvh+Z7SszMebPABmpBYeSjHRhvupef1Yi46wvC30AexCKS8D5dB9dbjyYZWxjaF/5D2ESeiFOYPczMw6fwygQt3rYCPdbqTmzYtomJ3Tnbq2uVzQh6WYHkBL+I4t2JqaNxez4pw8CYvLoV+EAbkAPMKOKuPDcd0q8jV0N24VFQmTKmt0FBUJyzX65amuBwoFkPxLFVHSCKhmMJAU7YJy5hqONsJAniJiPBLO4ghOS+qJ+Y0ysB69EXQ6oyZ8iee4E3Ou4hmONZOBVRHdVkf/Ax5gEJ8i7bZjNlZGZXwu2lmcaATA4bAKruNSxPbJZDvO4zj2YNPv8kEtF1yIzfsjHR+qc3O4i2XYH5lyIMq1uhk4jaN4GsloMA7cRKoAlcp62etZSeM344b0RgV1BFcmA3AqGqwI9M2Sy9gX7XE1AMuxDbfjsMlYnO63VHmu6HKKhVL0W7EgmLyG3cHsLwD6sea/+zv+CbJhfbX/05vWAAAAAElFTkSuQmCC';
var SQB_GONE_ICON_ = null;
function sqbGoneIcon_() {
  if (!SQB_GONE_ICON_) {
    SQB_GONE_ICON_ = SpreadsheetApp.newCellImage()
      .setSourceUrl('data:image/png;base64,' + SQB_GONE_ICON_PNG)
      .setAltTextTitle('ушёл из полка')
      .build();
  }
  return SQB_GONE_ICON_;
}

// Текст из частей, где mark — то, что красится, rest — то, что нет.
// Возвращает текст и отрезки [начало, конец) для окраски.
function sqbColored_(parts, sep) {
  let text = '';
  const runs = [];
  parts.forEach(function (p, i) {
    if (i) text += sep;
    if (p.mark) { runs.push([text.length, text.length + p.mark.length]); text += p.mark; }
    text += p.rest;
  });
  return { text: text, runs: runs };
}

function sqbRichText_(text, spec) {
  const b = SpreadsheetApp.newRichTextValue().setText(text);
  if (spec) {
    const st = SpreadsheetApp.newTextStyle().setForegroundColor(spec.color).build();
    spec.runs.forEach(function (r) {
      if (r[1] > text.length || r[0] >= r[1]) return;
      // Третий элемент — свой цвет отрезка (ушедшие в «Кто играл»).
      b.setTextStyle(r[0], r[1], r[2] ? SpreadsheetApp.newTextStyle().setForegroundColor(r[2]).build() : st);
    });
  }
  return b.build();
}

// Рейтинги НАШИХ, кто играл в этот день, по снимку до окна — по боям, а не
// по людям: кто отыграл пять боёв, весит впятеро против того, кто один.
// Берём «до окна»: это сила состава, с которой вышли, а не результат
// вечера. У соперников симметрии нет — их рейтинг снят при опознании,
// то есть уже с учётом боя; на фоне сотен это единицы очков.
function sqbOurRatings_(w, d) {
  if (!w || !w.pre) return [];
  const out = [];
  d.battles.forEach(function (b) {
    b.ours.forEach(function (n) { if (w.pre[n] !== undefined) out.push(w.pre[n]); });
  });
  return out;
}

// uid ника для сальдо: ростер, UID_MAP, Alumni. Листы читаются только по
// вызову: он нужен лишь в вечер, когда кто-то и ушёл, и пришёл. null —
// неизвестен или неоднозначен.
function sqbUidLookup_(ss) {
  let names = null;
  return function (nick) {
    if (!names) {
      names = {};
      const add = function (n, uid) { if (n && Number(uid) > 0) (names[n] = names[n] || {})[String(uid)] = true; };
      const known = getUidMap_(), roster = sqbRoster_(ss).uidByNick;
      Object.keys(roster).forEach(function (n) { add(n, roster[n]); });
      Object.keys(known).forEach(function (n) { add(n, known[n]); });
      const al = ss.getSheetByName(SHEETS.ALUMNI);
      if (al && al.getLastRow() > 1) al.getRange(2, 1, al.getLastRow() - 1, 2).getValues().forEach(function (r) { add(r[0], r[1]); });
    }
    const ids = Object.keys(names[nick] || {});
    return ids.length === 1 ? ids[0] : null;
  };
}

// Сальдо вечера по рейтингам окна: moves — ±у игроков, both — изменение за
// вечер известно; ушедшие, пришедшие и игра полка — только по строкам
// ⚔️SqB Ratings: снимок из Snapshots после чистки может быть неполным, и там
// «пропал» значило бы «строку сжали». null — нет «до» или «после».
//
// Пришедший вступает с нулём: его рейтинг к концу вечера заработан в наших
// боях. Ушедший стоит полку не весь личный рейтинг: его место в двадцатке
// занимает следующий, а из хвоста пропадает 1/20 (goneCost).
//
// Смена ника выглядит как «ушёл + пришёл» и дала бы полку фантомную игру,
// поэтому такие пары сверяются по uid. Чей uid неизвестен, про того не
// угадываем: игры полка за вечер нет (—), а спорный пришедший в ± не входит.
function sqbSaldo_(w, uidOf) {
  if (!w || !w.pre || !w.post) return null;
  const out = { moves: {}, both: {}, gone: [], goneCost: 0, clanGame: null };
  const move = function (n, from) {
    out.both[n] = true;
    if (w.post[n] !== from) out.moves[n] = w.post[n] - from;
  };
  Object.keys(w.post).forEach(function (n) { if (w.pre[n] !== undefined) move(n, w.pre[n]); });
  let unsure = false;
  if (!w.preFrom && !w.postFrom) {
    let gone = Object.keys(w.pre).filter(function (n) { return w.pre[n] > 0 && w.post[n] === undefined; });
    const came = Object.keys(w.post).filter(function (n) { return w.pre[n] === undefined; });
    const uid = {};
    if (gone.length && came.some(function (n) { return w.post[n] > 0; })) {
      gone.forEach(function (n) { uid['-' + n] = uidOf(n); });
      came.forEach(function (n) { uid['+' + n] = uidOf(n); });
    }
    // Сначала все найденные пары: иначе уже опознанный старый ник сделал бы
    // спорным другого пришедшего.
    const fresh = came.filter(function (n) {
      const id = uid['+' + n], old = id && gone.filter(function (g) { return uid['-' + g] === id; })[0];
      if (!old) return true;
      move(n, w.pre[old]);
      gone = gone.filter(function (g) { return g !== old; });
      return false;
    });
    const known = gone.every(function (g) { return uid['-' + g]; });
    fresh.forEach(function (n) {
      if (!(w.post[n] > 0) || !gone.length || (uid['+' + n] && known)) move(n, 0);
      else unsure = true;
    });
    out.gone = gone.map(function (n) { return { nick: n, r: w.pre[n] }; }).sort(function (a, b) { return b.r - a.r; });
    const post = Object.keys(w.post).map(function (n) { return w.post[n]; });
    if (!unsure) out.goneCost = Math.round(wtSqbClanFormula_(post.concat(gone.map(function (n) { return w.pre[n]; }))) - wtSqbClanFormula_(post));
  }
  if (w.clanPre != null && w.clanPost != null && !unsure) out.clanGame = w.clanPost - w.clanPre + out.goneCost;
  return out;
}

// Сумма ± игроков за вечер.
function sqbMovesSum_(sal) {
  return Object.keys(sal.moves).reduce(function (sum, n) { return sum + sal.moves[n]; }, 0);
}

// Медиана и разброс, а не среднее: восьмёрка с новичком и звездой даёт
// среднее, которое не описывает никого. Пустой список — null.
function sqbMedian_(vals) {
  const a = (vals || []).filter(function (v) { return isFinite(v); }).sort(function (x, y) { return x - y; });
  if (!a.length) return null;
  const m = Math.floor(a.length / 2);
  return a.length % 2 ? a[m] : Math.round((a[m - 1] + a[m]) / 2);
}

// «1000 (200–2100)». Ноль у всех — сезон только начался, рейтинга ещё нет.
function sqbStrength_(vals) {
  const a = (vals || []).filter(function (v) { return isFinite(v); });
  const med = sqbMedian_(a);
  if (med === null) return '—';
  const lo = Math.min.apply(null, a), hi = Math.max.apply(null, a);
  return med + (lo === hi ? '' : ' (' + lo + '–' + hi + ')');
}

// Полоска из десяти клеток: наглядна в ячейке и на телефоне, и её можно
// отправить в Discord — в отличие от SPARKLINE.
function sqbBar_(share, len) {
  const k = Math.max(0, Math.min(len, Math.round((share || 0) * len)));
  return '█'.repeat(k) + '░'.repeat(len - k);
}

// «Кто играл», сжатый по числу боёв: отряд играет вечер восьмёркой, и
// восемь одинаковых чисел подряд — шум. «19: A, B, C (8) · 16: D · 7: E».
// Возвращает { text, runs }: runs — отрезки ников, их красит витрина.
function sqbWhoByCount_(who) {
  const byN = {};
  Object.keys(who).forEach(function (n) { (byN[who[n]] || (byN[who[n]] = [])).push(n); });
  let text = '';
  const runs = [];
  Object.keys(byN).map(Number).sort(function (a, b) { return b - a; }).forEach(function (c, gi) {
    if (gi) text += ' · ';
    text += c + ': ';
    const names = byN[c].sort();
    names.forEach(function (n, i) {
      if (i) text += ', ';
      runs.push([text.length, text.length + n.length]);
      text += n;
    });
    if (names.length > 1) text += ' (' + names.length + ')';
  });
  return { text: text, runs: runs };
}

// ╔══════════════════════════════════════════════════════════════╗
// ║  РАСПИСАНИЕ БР                                                ║
// ╚══════════════════════════════════════════════════════════════╝
// БР полковых меняется раз в неделю внутри сезона. Расписание публикует
// комьюнити-менеджер в закреплённой теме форума — одна тема на все сезоны,
// первый пост правится в начале каждого. Discourse отдаёт тему JSON-ом
// без входа; если нет — берём саму страницу, пост в ней есть целиком.
//
// До получения — часовой повтор, затем суточная проверка исправлений источника.

function sqbBrSchedule_(ss) {
  const s = sqbParseJson_(getConfig_(ss, SQB.BR_SCHEDULE));
  return (s && s.weeks) ? s : null;
}

function sqbEnsureBrSchedule_(ss, now) {
  const s = wtSqbScheduleRead_(now, sqbBrSchedule_(ss));
  if (s) setConfig_(ss, SQB.BR_SCHEDULE, JSON.stringify(s));
  return s;
}

function sqbParseBrSchedule_(text) { return wtSqbScheduleParse_(text); }

// БР на дату игрового дня («yyyy-mm-dd»). Неделя — по дате начала окна:
// вечер 21.09 до 01:00 МСК 22.09 относится к неделе 21.09, как и сам день.
function sqbBrWeek_(schedule, dateKey, now) {
  return wtSqbScheduleWeek_(schedule, dateKey, !!now && !!schedule && seasonId_(now) === schedule.season);
}

// Рейтинг полка из страницы, которую снимок только что загрузил ради
// ростера (fetchClanPage_ → CLAN_PAGE_META_): отдельного запроса нет.
function sqbRememberClanRating_(ss) {
  if (typeof CLAN_PAGE_META_ === 'undefined' || !CLAN_PAGE_META_ || CLAN_PAGE_META_.rating === null) return;
  setConfig_(ss, SQB.CLAN_RATING, CLAN_PAGE_META_.rating);
}

function sqbOnSnapshot_(ss) {
  sqbRememberClanRating_(ss);
  sqbResolvePending_(ss);
}

// Кандидаты в фантомы (sqbCollect_) после первого снимка, сделанного позже
// их записи: ник появился в ростере — это новичок, возвращаем в бой; нет —
// запись без игрока, убираем. Уже ушедшие карточки Discord не правим.
// Зовётся под замком снимка, поэтому без кандидатов выходит сразу.
function sqbResolvePending_(ss) {
  const props = PropertiesService.getScriptProperties();
  const all = sqbParseJson_(props.getProperty(SQB.PROP_PENDING));
  if (!Object.keys(all).length) return;

  SQB_ROSTER_ = null;   // снимок только что сменил ростер
  const roster = sqbRoster_(ss);
  if (!roster.ts) return;
  const due = Object.keys(all).filter(function (sid) { return (all[sid].at || 0) < roster.ts.getTime(); });
  if (!due.length) return;

  const sh = sqbBattlesSheet_(ss);
  const H = SQB.HDR, iOurs = H.indexOf('our_players'), iPend = H.indexOf('pending_ours');
  const lr = sh ? sh.getLastRow() : 0;
  const sids = lr > 1 ? sh.getRange(2, 1, lr - 1, 1).getValues().map(function (r) { return String(r[0]); }) : [];
  let returned = 0;
  due.forEach(function (sid) {
    const nicks = all[sid].nicks || [];
    delete all[sid];
    const i = sids.indexOf(sid);
    if (i < 0) { log_('squadron: бой ' + sid + ' не найден — кандидаты ' + nicks.join(', ') + ' сняты'); return; }
    const cell = sh.getRange(i + 2, iOurs + 1);
    const ours = String(cell.getValue() || '').split(',').map(function (n) { return n.trim(); }).filter(String);
    nicks.forEach(function (n) {
      if (roster.nicks[n]) {
        if (ours.indexOf(n) < 0) ours.push(n);
        returned++;
        log_('squadron: бой ' + sid + ' — ' + n + ' появился в ростере, возвращён в бой');
      } else {
        log_('squadron: бой ' + sid + ' — ' + n + ' в ростере так и не появился, убран');
      }
    });
    cell.setValue(sqbText_(ours.join(', ')));
    sh.getRange(i + 2, iPend + 1).setValue('');
  });
  if (Object.keys(all).length) props.setProperty(SQB.PROP_PENDING, JSON.stringify(all));
  else props.deleteProperty(SQB.PROP_PENDING);
  if (returned) sqbRebuildAnalytics_(ss);
}

// ╔══════════════════════════════════════════════════════════════╗
// ║  ОТЧЁТЫ В DISCORD                                             ║
// ╚══════════════════════════════════════════════════════════════╝
// Ежедневная карточка уходит в канал полка (DISCORD_SQB_WEBHOOK), если он
// задан, иначе в admin-chat; итог сезона — в admin-chat. Отправляет модуль
// Discord: без него отчёты не уходят, а бои считаются. Побед и поражений в
// отчётах нет: в Replay API результата боя нет вовсе. Ближайшая замена —
// сальдо рейтинга за вечер.

// Когда игровой день закончился: конец окна плюс хвост — тот момент, с
// которого начинается слот снимка «после».
function sqbDayEndMs_(dayKey) {
  const p = String(dayKey).split('|'), w = SQB_WINDOWS[p[1]];
  if (!w) return 0;
  return Date.parse(p[0] + 'T00:00:00Z') + (w.endMin + SQB_TAIL_MIN) * 60000;
}

// Сводка игрового дня из хроники и рейтингов окна. null — боёв не было.
function sqbDayData_(ss, dayKey) {
  const parts = String(dayKey).split('|');
  const season = seasonId_(new Date(Date.parse(parts[0] + 'T00:00:00Z') + ((SQB_WINDOWS[parts[1]] || SQB_WINDOWS.evening).startMin * 60000)));
  const battles = sqbSeasonBattles_(ss, season).filter(function (b) { return b.day && b.day.key === dayKey; });
  if (!battles.length) return null;
  const d = { key: dayKey, label: battles[0].day.label, n: battles.length, dur: 0, who: {}, vs: {},
              unknown: 0, enemyRatings: [], battles: battles };
  battles.forEach(function (b) {
    d.dur += b.duration;
    d.enemyRatings = d.enemyRatings.concat(b.enemyRatings);
    b.ours.forEach(function (n) { d.who[n] = (d.who[n] || 0) + 1; });
    if (!b.enemy) { d.unknown++; return; }
    const e = d.vs[b.enemy] || (d.vs[b.enemy] = { n: 0, name: b.enemyName });
    e.n++;
  });
  const w = sqbWindowRatings_(ss, season, [dayKey])[dayKey];
  const sched = sqbBrSchedule_(ss);
  const wk = (sched && sched.season === season) ? sqbBrWeek_(sched, String(dayKey).split('|')[0]) : null;
  d.br = wk ? wk.br : null;
  d.clanPost = w && w.clanPost !== undefined ? w.clanPost : null;
  const sal = sqbSaldo_(w, sqbUidLookup_(ss));
  d.clanDelta = sal ? sal.clanGame : null;   // только игра — уход отдельно
  d.gone = sal ? sal.gone : [];
  d.goneCost = sal ? sal.goneCost : 0;
  const ours = sqbOurRatings_(w, d);
  d.strength = (ours.length || d.enemyRatings.length)
    ? sqbStrength_(ours) + ' · ' + sqbStrength_(d.enemyRatings) : '';
  d.moves = sal ? sal.moves : null;
  d.alts = wtAlts_(ss);
  return d;
}

// Ник для Discord: у связанных — упоминание (без пинга: allowed_mentions
// пуст у вебхука), ник — всегда, в обратных кавычках, чтобы подчёркивания
// в нике не ломали разметку.
function sqbWho_(ss, nick) {
  const id = wtModuleOn_('discord') ? discordIdByNick_(ss, nick) : '';
  return (id ? '<@' + id + '> ' : '') + '`' + String(nick).replace(/`/g, 'ʹ') + '`';
}

function sqbMd_(s) {
  return String(s).replace(/([\\*_~`|>])/g, '\\$1');
}

function sqbSigned_(v) { return v > 0 ? '+' + v : String(v); }

function sqbVsLine_(vs, unknown, limit) {
  const parts = Object.keys(vs).sort(function (a, b) { return vs[b].n - vs[a].n || (a < b ? -1 : 1); })
    .slice(0, limit || 99)
    .map(function (k) { return '[' + k + '] ' + sqbMd_(vs[k].name || '') + ' ×' + vs[k].n; });
  if (unknown) parts.push('не опознан ×' + unknown);
  return parts.join(' · ');
}

// Карточка дня. Упоминаний нет: они показывают имя на сервере, а не
// игровой ник, и рядом с ником были бы шумом. Поля Discord — до 1024
// символов, длинные списки обрезаются с пометкой, сколько не вошло.
function sqbDailyEmbed_(d, footer) {
  const f = [];
  const who = function (n) { return sqbMd_(n) + altTag_(d.alts, n); };
  const inl = function (name, value) { f.push({ name: name, value: String(value), inline: true }); };
  if (d.br) inl('БР', d.br);
  inl('Боёв', d.n);
  inl('Ср. бой', String(Math.round(d.dur / d.n / 6) / 10).replace('.', ',') + ' мин');
  inl('Играли', Object.keys(d.who).length);
  if (d.clanPost !== null) {
    inl('Рейтинг полка', d.clanPost + (d.clanDelta !== null
      ? ' (игра ' + sqbSigned_(d.clanDelta) + (d.goneCost ? ' · ушли −' + d.goneCost : '') + ')' : ''));
  }
  if (d.strength) inl('Сила: мы · они', d.strength);
  if (d.moves) {
    const vals = Object.keys(d.moves).map(function (n) { return d.moves[n]; });
    inl('Сальдо игроков', sqbSigned_(vals.reduce(function (a, b) { return a + b; }, 0)) + ' (↑' +
        vals.filter(function (v) { return v > 0; }).length + ' ↓' + vals.filter(function (v) { return v < 0; }).length + ')');
  } else {
    inl('Сальдо игроков', 'нет снимка до окна');
  }

  const vsKeys = Object.keys(d.vs).sort(function (a, b) { return d.vs[b].n - d.vs[a].n || (a < b ? -1 : 1); });
  const vsLines = vsKeys.map(function (k) { return '`[' + k + ']` ' + sqbMd_(d.vs[k].name || '') + ' ×' + d.vs[k].n; });
  if (d.unknown) vsLines.push('не опознан ×' + d.unknown);
  f.push({ name: '🎯 Соперники (' + vsKeys.length + ')', value: sqbFieldText_(vsLines, '\n') || '—' });

  const byN = {};
  Object.keys(d.who).forEach(function (n) { (byN[d.who[n]] || (byN[d.who[n]] = [])).push(n); });
  const whoLines = Object.keys(byN).map(Number).sort(function (a, b) { return b - a; }).map(function (c) {
    return '**' + c + '** — ' + byN[c].sort().map(who).join(', ');
  });
  f.push({ name: '👥 Играли', value: sqbFieldText_(whoLines, '\n') });
  if (d.gone && d.gone.length) {
    f.push({ name: '🚪 Ушли из полка', value: d.gone.map(function (g) { return sqbMd_(g.nick) + ' (' + g.r + ')'; }).join(' · ') });
  }

  if (d.moves) {
    const m = d.moves, ks = Object.keys(m);
    const up = ks.filter(function (n) { return m[n] > 0; }).sort(function (a, b) { return m[b] - m[a]; }).slice(0, 3);
    const dn = ks.filter(function (n) { return m[n] < 0; }).sort(function (a, b) { return m[a] - m[b]; }).slice(0, 3);
    const fmt = function (n) { return who(n) + ' ' + sqbSigned_(m[n]); };
    const lines = [];
    if (up.length) lines.push('▲ ' + up.map(fmt).join(' · '));
    if (dn.length) lines.push('▼ ' + dn.map(fmt).join(' · '));
    if (lines.length) f.push({ name: '📈 Рейтинг', value: lines.join('\n') });
  }
  const e = { title: '⚔️ Полковые — ' + d.label, color: SQB_EMBED_COLOR, fields: f };
  if (footer) e.footer = { text: footer };
  return e;
}

// Строки в поле карточки, не длиннее лимита Discord: что не влезло —
// «… и ещё N».
function sqbFieldText_(lines, sep) {
  const LIMIT = 1000;
  let out = '';
  for (let i = 0; i < lines.length; i++) {
    const next = (out ? sep : '') + lines[i];
    if ((out + next).length > LIMIT - 20) return out + sep + '… и ещё ' + (lines.length - i);
    out += next;
  }
  return out;
}

// Карточка текстом — для предпросмотра в журнале и для проверок.
function sqbEmbedText_(e) {
  return [e.title].concat(e.fields.map(function (x) { return x.name + ': ' + x.value; }))
    .concat(e.footer ? [e.footer.text] : []).join('\n');
}

// Вебхук ежедневных карточек: канал полка, если задан, иначе admin-chat.
function sqbDailyHook_() {
  return PropertiesService.getScriptProperties().getProperty('DISCORD_SQB_WEBHOOK')
    ? 'DISCORD_SQB_WEBHOOK' : 'DISCORD_KICK_WEBHOOK';
}

function sqbSendEmbed_(embed) {
  if (!wtModuleOn_('discord')) return { ok: false, reason: 'модуль Discord выключен или не залит', fatal: true };
  const hook = sqbDailyHook_();
  const r = discordWebhookSendPayload_({ embeds: [embed] }, hook);
  if (!r.ok && /нет DISCORD_/.test(r.reason || '')) r.fatal = true;
  r.hook = hook;
  return r;
}

function sqbSend_(lines) {
  if (!wtModuleOn_('discord')) return { ok: false, reason: 'модуль Discord выключен или не залит', fatal: true };
  const r = discordSendChunks_(lines);
  if (!r.ok && /нет DISCORD_KICK_WEBHOOK/.test(r.reason || '')) r.fatal = true;
  return r;
}

// Отправляет все законченные игровые дни, которые ещё не ушли. Старше
// суток не отправляет: запоздалый отчёт о позавчерашнем вечере в чате
// скорее путает, чем сообщает. Отметка — конец последнего отправленного
// дня, а не его ключ: «2026-09-20|evening» строкой меньше, чем
// «…|morning», хотя вечер позже утра.
// onlyKey — закрытие окна: этот день отправляется сразу, не дожидаясь
// конца хвоста, — закрытие уже убедилось, что все бои закончены.
function sqbMaybePostDaily_(ss, now, onlyKey, footer) {
  const posted = sqbDayEndMs_(getConfig_(ss, SQB.DAILY_POSTED) || '');
  const season = seasonId_(now);
  const days = {};
  sqbSeasonBattles_(ss, season).forEach(function (b) { if (b.day && b.day.window !== 'other') days[b.day.key] = true; });
  const due = Object.keys(days).filter(function (k) {
    const end = sqbDayEndMs_(k);
    if (end <= posted) return false;
    if (k === onlyKey) return true;
    return end <= now.getTime() && now.getTime() - end < 86400000;
  }).sort(function (a, b) { return sqbDayEndMs_(a) - sqbDayEndMs_(b); });
  // Отчёт выключен — дни отмечаются отправленными: включат снова — не
  // придёт пачка старых.
  if (due.length && !sqbDailyReportOn_(ss)) {
    setConfig_(ss, SQB.DAILY_POSTED, due[due.length - 1]);
    log_('squadron: отчёт дня выключен (' + SQB.DAILY_REPORT + ') — ' + due.join(', ') + ' не отправлены');
    return { ok: true };
  }
  for (let i = 0; i < due.length; i++) {
    const d = sqbDayData_(ss, due[i]);
    if (!d) continue;
    const r = sqbSendEmbed_(sqbDailyEmbed_(d, footer));
    if (!r.ok) {
      log_('squadron: отчёт ' + d.label + ' не отправлен — ' + r.reason + (r.fatal ? '' : ', повторю'));
      return { ok: false, fatal: !!r.fatal };
    }
    setConfig_(ss, SQB.DAILY_POSTED, due[i]);
    // id карточки и число боёв в ней: по ним закрытие окна поймёт, что
    // после досрочного отчёта сыграли ещё, и перепишет её на месте.
    setConfig_(ss, SQB.DAILY_MSG, JSON.stringify({ key: due[i], id: r.id || '', n: d.n, hook: r.hook }));
    log_('squadron: отчёт ' + d.label + ' отправлен в Discord');
  }
  return { ok: true };
}

// Итог сезона. Топ-8 — по финальному личному рейтингу из последнего
// снимка после окна; при равенстве выше тот, у кого больше боёв. Если
// снимков окна в сезоне нет — рейтинг из последнего снимка клана.
function sqbSeasonLines_(ss, season) {
  const battles = sqbSeasonBattles_(ss, season);
  const byPlayer = {}, vs = {}, days = {};
  let unknown = 0;
  battles.forEach(function (b) {
    b.ours.forEach(function (n) { byPlayer[n] = (byPlayer[n] || 0) + 1; });
    if (b.day) days[b.day.key] = b.day.label;
    if (!b.enemy) { unknown++; return; }
    const e = vs[b.enemy] || (vs[b.enemy] = { n: 0, name: b.enemyName });
    e.n++;
  });
  const wr = sqbWindowRatings_(ss, season, Object.keys(days));
  const uidOf = sqbUidLookup_(ss);
  let finalR = null, best = null;
  Object.keys(wr).sort(function (a, b) { return sqbDayEndMs_(a) - sqbDayEndMs_(b); }).forEach(function (k) {
    const w = wr[k];
    if (w.post) finalR = w.post;
    const sal = sqbSaldo_(w, uidOf);
    if (sal) {
      const s = sqbMovesSum_(sal);
      if (!best || s > best.s) best = { k: k, s: s };
    }
  });
  if (!finalR) { SQB_ROSTER_ = null; finalR = sqbRoster_(ss).ratings; }

  const range = wtSqbSeasonRange_(season);
  const from = new Date(range.from), to = new Date(range.to - 86400000);
  const f = function (d) { return Utilities.formatDate(d, 'UTC', 'dd.MM'); };

  const lines = [];
  lines.push('🏆 **Итоги сезона ' + season + '** (' + f(from) + '–' + f(to) + ') · боёв полка ' +
             battles.length + ' · играли ' + Object.keys(byPlayer).length);
  lines.push('**Топ-8 по личному рейтингу:**');
  const top = Object.keys(finalR).filter(function (n) { return finalR[n] > 0; })
    .sort(function (a, b) { return finalR[b] - finalR[a] || (byPlayer[b] || 0) - (byPlayer[a] || 0) || (a < b ? -1 : 1); })
    .slice(0, 8);
  if (!top.length) lines.push('— рейтинга нет ни у кого');
  const alts = wtAlts_(ss);
  top.forEach(function (n, i) {
    lines.push((i + 1) + '. ' + sqbWho_(ss, n) + altTag_(alts, n) + ' — ' + finalR[n] + ' · боёв ' + (byPlayer[n] || 0));
  });
  if (Object.keys(vs).length) lines.push('Чаще всего: ' + sqbVsLine_(vs, 0, 3));
  if (best) lines.push('Лучший вечер: ' + (days[best.k] || best.k) + ', сальдо ' + sqbSigned_(best.s));
  return lines;
}

// Смена сезона: итог в Discord, копия текста в архив, затем свёртка.
// Свёртка удаляет детали, из которых итог собирается, поэтому при сбое
// отправки она ждёт — тик повторит через полчаса. Ждёт не дольше трёх
// дней: вечно держать прошлый сезон ради сообщения незачем.
function sqbSeasonTurnover_(ss) {
  const cur  = seasonId_(new Date());
  const last = String(getConfig_(ss, SQB.LAST_SEASON) || '');
  if (last === cur) return;
  if (last) {
    const lines = sqbSeasonLines_(ss, last);
    const r = sqbSend_(lines);
    const late = Date.now() - seasonStart_(new Date()).getTime() > SQB.SEASON_POST_WAIT_DAYS * 86400000;
    if (!r.ok && !r.fatal && !late) {
      log_('squadron: итог сезона ' + last + ' не отправлен — ' + r.reason + ', свёртка ждёт');
      return;
    }
    log_('squadron: итог сезона ' + last + (r.ok ? ' отправлен в Discord' : ' НЕ отправлен (' + r.reason + '), сворачиваю'));
    ensureSquadronSheets_(ss);
    const ar = ss.getSheetByName(SQB.ARCHIVE);
    ar.getRange(ar.getLastRow() + 1, 1, 1, SQB.SEASONS_HDR.length)
      .setValues([[last, 'report', r.ok ? 'discord' : 'не отправлен', '', '', sqbText_(lines.join('\n'))]]);
  }
  sqbRollupSeasonIfNeeded_(ss);
}

/** Отчёт за последний игровой день с боями — в журнал, без отправки. */
function sqbDailyReportPreview() {
  const ss = SpreadsheetApp.getActiveSpreadsheet();
  const d = sqbDayData_(ss, sqbLastDayKey_(ss));
  Logger.log(d ? sqbEmbedText_(sqbDailyEmbed_(d)) : 'боёв в сезоне нет');
}

/** Отправляет отчёт за последний игровой день с боями. */
function sqbDailyReportPostNow() {
  const ss = SpreadsheetApp.getActiveSpreadsheet();
  const key = sqbLastDayKey_(ss), d = sqbDayData_(ss, key);
  if (!d) { Logger.log('боёв в сезоне нет'); return; }
  const r = sqbSendEmbed_(sqbDailyEmbed_(d));
  if (r.ok && sqbDayEndMs_(key) > sqbDayEndMs_(getConfig_(ss, SQB.DAILY_POSTED) || '')) setConfig_(ss, SQB.DAILY_POSTED, key);
  Logger.log(r.ok ? 'отправлено: ' + d.label : 'не отправлено: ' + r.reason);
}

/** Итог текущего сезона — в журнал, без отправки. */
function sqbSeasonReportPreview() {
  const ss = SpreadsheetApp.getActiveSpreadsheet();
  Logger.log(sqbSeasonLines_(ss, seasonId_(new Date())).join('\n'));
}

function sqbLastDayKey_(ss) {
  let key = '';
  sqbSeasonBattles_(ss, seasonId_(new Date())).forEach(function (b) {
    if (b.day && b.day.window !== 'other' && sqbDayEndMs_(b.day.key) > sqbDayEndMs_(key)) key = b.day.key;
  });
  return key;
}


// ╔══════════════════════════════════════════════════════════════╗
// ║  МЕНЮ И ТРИГГЕР                                               ║
// ╚══════════════════════════════════════════════════════════════╝

/** Описание модуля для ядра (Code.gs, раздел «Модули»). */
function wtModule_squadron() {
  return {
    name: 'squadron', title: '⚔️ Полковые', version: SQUADRON_VERSION, order: 10,
    seasonSchedule: { read: sqbBrSchedule_, write: function (ss, s) { setConfig_(ss, SQB.BR_SCHEDULE, JSON.stringify(s)); }, hook: sqbDailyHook_, changed: function (ss) { sqbRebuildAnalytics_(ss); } },
    menuTop: function (menu) { menu.addItem('🌙 Закрыть вечер (полковые)', 'sqbCloseEveningNow'); },
    menu: function (ui) { return squadronMenuItems_(ui.createMenu('⚔️ Полковые')); },
    installTriggers: squadronInstallTrigger_,
    onEdit: sqbOnEdit_,
    configActions: function () {
      return [
        { key: 'act_close_evening', label: '🌙 Закрыть вечер (полковые)',
          run: function () { sqbCloseEveningNow(); return '✅ выполнено — итог в журнале и в Discord'; } },
        { key: 'act_sqb_scan', label: '⚔️ Скан полковых сейчас',
          run: function () { sqbScanNow(); return '✅ выполнено'; } },
      ];
    },
    systemSheets: [SQB.RATINGS, SQB.CLANS, SQB.PROBES],
    propPrefixes: ['SQB_'],
    onSnapshot: sqbOnSnapshot_,
    onRename: sqbRenameNick_,
  };
}

/**
 * «Закрыть вечер»: отчёт, не дожидаясь конца окна. Штатное закрытие всё
 * равно придёт и перепишет карточку, если после этого сыграли ещё.
 */
function sqbCloseEveningNow() {
  const ss = SpreadsheetApp.getActiveSpreadsheet();
  const now = new Date();
  const ph = sqbPhase_(now, sqbActiveWindows_(ss));
  const key = (ph && ph.phase !== 'pre') ? ph.day.key : sqbLastDayKey_(ss);
  const done = function (msg) {
    log_('squadron: закрыть вечер — ' + msg);
    // toast, а не alert: после галочки окно ждёт ответа и тратит минуты триггеров.
    try { ss.toast(msg, '⚔️ Полковые', 15); } catch (e) { /* из редактора и с триггера показать негде */ }
  };
  if (!key) { done('боёв в сезоне нет'); return; }

  const r = sqbScan_(ss, now) || {};
  if (r.incomplete) { done('идёт бой (' + r.incomplete + ') — попробуй через несколько минут'); return; }

  const d = sqbDayData_(ss, key);
  if (!d) { done('за этот вечер боёв нет'); return; }
  const day = sqbDayObj_(key.split('|')[0], key.split('|')[1]);

  const msg = sqbParseJson_(getConfig_(ss, SQB.DAILY_MSG));
  if (msg.key === key && msg.id) {   // уже закрывали — просто обновляем карточку
    sqbForcedSnapshot_(ss, now, { window: day.window, phase: 'post', day: day }, true);
    const e = sqbEditDaily_(ss, key, msg);
    done(e.ok ? 'карточка ' + d.label + ' обновлена' : 'карточку обновить не удалось');
    return;
  }

  sqbForcedSnapshot_(ss, now, { window: day.window, phase: 'post', day: day }, true);
  const last = sqbLastBattleEnd_(ss, key);
  const p = sqbMaybePostDaily_(ss, now, key,
    'Сессия закрыта' + (last ? ' · последний бой ' + last : ''));
  if (!p.ok && !p.fatal) sqbCloseAt_(now.getTime() + SQB_RETRY_MIN * 60000, 'повтор отчёта ' + d.label);
  done(p.ok ? 'отчёт ' + d.label + ' отправлен' : 'отчёт не ушёл, повторю через ' + SQB_RETRY_MIN + ' мин');
}

// Время последнего боя дня по Москве — подпись досрочной карточки.
function sqbLastBattleEnd_(ss, dayKey) {
  let last = null;
  sqbSeasonBattles_(ss, seasonId_(new Date())).forEach(function (b) {
    if (b.day && b.day.key === dayKey && b.ended && (!last || b.ended > last)) last = b.ended;
  });
  return last ? Utilities.formatDate(new Date(last.getTime() + 3 * 3600000), 'UTC', 'HH:mm') : '';
}

// Галочка «Закрыть вечер» в шапке витрины. Своей кнопки в ячейке Sheets
// нет, а рисунок со скриптом не работает в мобильном приложении — галочка
// работает везде. Снимается сразу, чтобы не висела до пересборки.
function sqbOnEdit_(e) {
  if (!e || !e.source || !e.range) return false;
  const sh = e.range.getSheet();
  if (sh.getName() !== SQB.ANALYTICS) return false;
  if (e.range.getColumn() === 2 && ['По боям', 'По рейтингу'].indexOf(e.value) >= 0 &&
      sh.getRange(e.range.getRow(), 1).getValue() === 'Игроки сезона') {
    PropertiesService.getScriptProperties().setProperty('WT_SEASON_PLAYER_SORT_' + SQB.ANALYTICS, e.value);
    sqbRebuildAnalytics_(e.source);
    return true;
  }
  if (e.range.getRow() !== SQB_CLOSE_ROW || e.range.getColumn() !== SQB_CLOSE_COL) return false;
  if (!(e.value === 'TRUE' || e.value === true)) return true;
  e.range.setValue(false);
  sqbCloseEveningNow();
  return true;
}

// Подменю «Полковые» (из wtModule_squadron). «Закрыть вечер» — на верхнем
// уровне меню, а «включить тик» не нужен: его ставит «Пересоздать триггеры».
function squadronMenuItems_(sub) {
  return sub
    .addItem('⚔️ Скан сейчас', 'sqbScanNow')
    .addItem('🏆 Пересобрать аналитику', 'sqbRebuildAnalyticsNow');
}

/** Скан вне расписания: окна не проверяются. */
function sqbScanNow() {
  const ss = SpreadsheetApp.getActiveSpreadsheet();
  sqbEnsureConfig_(ss);
  sqbSeasonTurnover_(ss);
  const r = sqbScan_(ss, new Date()) || {};
  const msg = r.skipped ? 'Скан не выполнен — подробности в журнале.'
    : 'Опрошено ' + (r.players || 0) + (r.of ? '/' + r.of : '') + ', новых боёв ' + (r.written || 0) +
      (r.stopped ? '\nПрервано: ' + r.stopped : '');
  try { ss.toast(msg, '⚔️ Полковые', 15); } catch (e) { log_('sqbScanNow: ' + msg); }
}

/** Пересобирает 🏆 Squadron Seasons из накопленного. */
function sqbRebuildAnalyticsNow() {
  sqbRebuildAnalytics_(SpreadsheetApp.getActiveSpreadsheet());
}

/** Ставит тик полковых, не трогая остальные триггеры. */
function squadronInstallTrigger() {
  squadronInstallTrigger_();
  try { SpreadsheetApp.getUi().alert('⏰ Тик полковых включён: раз в 30 минут, работает только в окнах sqb_windows.'); }
  catch (e) { /* из редактора окна нет */ }
}

// setupTriggers_ удаляет все триггеры и зовёт это (installTriggers в описании
// модуля), чтобы тик не выпал.
function squadronInstallTrigger_() {
  ScriptApp.getProjectTriggers()
    .filter(function (t) { return t.getHandlerFunction() === 'runSquadronTick'; })
    .forEach(function (t) { ScriptApp.deleteTrigger(t); });
  ScriptApp.newTrigger('runSquadronTick').timeBased().everyMinutes(30).create();
}


// ╔══════════════════════════════════════════════════════════════╗
// ║  РУЧНЫЕ ИНСТРУМЕНТЫ ПОЛКОВЫХ (запуск из редактора)            ║
// ╚══════════════════════════════════════════════════════════════╝
// Жили в wt_manual.gs; без модуля им нечего делать, поэтому они здесь.

/**
 * Диагностика опознания соперника по последнему полковому бою.
 * Расходует ОДИН платный запрос профиля; ростер полка читается бесплатно.
 * Ничего не пишет в таблицу — только в журнал.
 */
// Отвечает на вопросы, от которых зависит этап 2, и отвечает замером, а не
// догадкой: есть ли тег полка прямо в реплее, есть ли там результат боя,
// видна ли в профиле ссылка на полк, отдаёт ли ростер даты вступления.
function diagSquadronOpponent() {
  const ss = SpreadsheetApp.getActiveSpreadsheet();
  const roster = sqbRoster_(ss);
  const nicks = Object.keys(roster.ratings).sort(function (a, b) {
    return roster.ratings[b] - roster.ratings[a];
  });
  if (!nicks.length) { Logger.log('ростер пуст'); return; }

  let it = null, who = '';
  for (let i = 0; i < Math.min(5, nicks.length) && !it; i++) {
    const res = fetchReplaysForPlayer_(nicks[i], 5, 1, 'clanBattle');
    if (res.ok && res.items.length) { it = res.items[0]; who = nicks[i]; }
    else Logger.log('  ' + nicks[i] + ': ' + (res.ok ? 'полковых нет' : res.error));
  }
  if (!it) { Logger.log('❌ полкового боя не нашлось у пятерых с наибольшим рейтингом'); return; }

  const flat = {};
  Object.keys(it).forEach(function (k) { if (k !== 'players') flat[k] = it[k]; });
  Logger.log('1. Бой ' + it.sessionIdHex + ' из выгрузки ' + who);
  Logger.log('   ключи элемента: ' + Object.keys(it).join(', '));
  Logger.log('   поля боя: ' + JSON.stringify(flat).substring(0, 1500));
  Logger.log('   teamNames: ' + JSON.stringify(it.teamNames) + ' — если не null, тег полка приходит бесплатно');

  let enemy = null;
  Object.keys(it.players || {}).forEach(function (team) {
    const list = it.players[team] || [];
    Logger.log('   команда «' + team + '»: ' + list.length + ' игроков; ключи игрока: ' +
               (list[0] ? Object.keys(list[0]).join(', ') : '—'));
    Logger.log('   пример: ' + JSON.stringify(list[0] || {}).substring(0, 600));
    if (!list.some(function (p) { return roster.nicks[p.name]; })) enemy = list;
  });

  const hint = JSON.stringify(flat).match(/"[^"]*(win|result|victor|lose|outcome)[^"]*":[^,}]*/gi);
  Logger.log('2. Похожее на результат боя: ' + (hint ? hint.join(' | ') : 'не найдено'));

  if (!enemy || !enemy.length) { Logger.log('3. ❌ команда соперника не найдена'); return; }

  let prof = null, probe = '';
  for (let i = 0; i < Math.min(3, enemy.length) && !(prof && prof.ok && prof.raw); i++) {
    probe = enemy[i].name;
    const t0 = Date.now();
    Logger.log('4. Профиль соперника ' + probe + ' — платный запрос');
    prof = fetchPlayerProfile_(probe);
    Logger.log('   ' + ((prof && prof.ok) ? 'получен' : 'не получен') + ' за ' +
               Math.round((Date.now() - t0) / 1000) + ' с');
  }
  if (!prof || !prof.ok || !prof.raw) {
    Logger.log('   ❌ ни один профиль не получен: ' + JSON.stringify(prof || {}).substring(0, 200));
    return;
  }
  const pc = sqbParseProfileClan_(prof.raw);
  Logger.log('5. Полк из профиля ' + probe + ': ' + (pc ? 'тег «' + pc.tagRaw + '» (ядро ' +
             sqbTagCore_(pc.tagRaw) + '), название «' + pc.name + '»' : '❌ не разобран'));
  if (!pc) return;

  const r = fetchClanHtml_(SQB_CLAN_URL + encodeURIComponent(pc.name));
  if (!r.ok) { Logger.log('   ❌ страница полка: ' + r.error); return; }
  const cp = sqbParseClanPage_(r.html);
  Logger.log('6. Страница полка: тег «' + cp.tagRaw + '», название «' + cp.name + '», рейтинг ' +
             cp.rating + ', активность ' + cp.activity + ', в ростере ' + cp.size);
  const day = sqbDateKey_(new Date(it.endTime * 1000));
  const names = enemy.map(function (p) { return p.name; });
  Logger.log('   совпало с командой соперника: ' + sqbMatchCount_(names, cp.roster, day) + ' из ' +
             names.length + ' (порог ' + sqbThreshold_(names.length) + ')');
  if (!cp.tagRaw || cp.rating === null) {
    const iR = r.html.indexOf('Squadron rating');
    Logger.log('   ⚠️ разметка не разобрана, фрагмент: ' +
               r.html.substring(Math.max(0, iR - 600), iR + 400).replace(/\s+/g, ' '));
  }
}

/** Полковые: какие старые ники в ⚔️SqB будут заменены текущими — только журнал. */
function sqbRepairRenamedNicksDryRun() { sqbRepairRenamedNicks_(false); }

/** Полковые: заменяет старые ники в ⚔️SqB и ⚔️SqB Ratings текущими. */
function sqbRepairRenamedNicksApply() { sqbRepairRenamedNicks_(true); }

// Разовый ремонт переименований, случившихся, когда полковые переименование
// ещё не видели (до sqbRenameNick_). Два источника пар «старый → новый»:
//   • 🔀 Rename Candidates со статусом applied — подтверждённые офицером;
//   • UID_MAP: ник из состава боя, которого нет в ростере, но чей uid есть
//     у нынешнего игрока, — переименование, до журнала не дошедшее.
// Пара, где новый ник не в ростере, пропускается: переименовывать в
// ушедшего незачем.
function sqbRepairRenamedNicks_(apply) {
  const ss = SpreadsheetApp.getActiveSpreadsheet();
  SQB_ROSTER_ = null;
  const roster = sqbRoster_(ss);
  const pairs = {};

  const rc = ss.getSheetByName('🔀 Rename Candidates');
  if (rc && rc.getLastRow() > 1) {
    rc.getRange(2, 1, rc.getLastRow() - 1, 6).getValues().forEach(function (r) {
      if (String(r[5]) === 'applied' && r[0] && r[1]) pairs[r[0]] = String(r[1]);
    });
  }
  const uidMap = getUidMap_();
  const sh = sqbBattlesSheet_(ss);
  if (sh && sh.getLastRow() > 1) {
    sh.getRange(2, SQB.HDR.indexOf('our_players') + 1, sh.getLastRow() - 1, 1).getValues()
      .forEach(function (r) {
        String(r[0] || '').split(',').map(function (n) { return n.trim(); }).forEach(function (n) {
          if (!n || roster.nicks[n] || pairs[n]) return;
          const now = roster.nickByUid[String(uidMap[n] || '')];
          if (now && now !== n) pairs[n] = now;
        });
      });
  }

  const olds = Object.keys(pairs).filter(function (o) { return roster.nicks[pairs[o]]; });
  if (!olds.length) { Logger.log('переименований для полковых не найдено'); return; }
  olds.forEach(function (o) {
    const n = apply ? sqbRenameNick_(ss, o, pairs[o]) : '—';
    Logger.log((apply ? '✅ ' : '• ') + o + ' → ' + pairs[o] + (apply ? ' (строк ' + n + ')' : ''));
  });
  if (!apply) Logger.log('это только план — применить: sqbRepairRenamedNicksApply()');
  else sqbRebuildAnalytics_(ss);
}

/**
 * Полковые: записи без профиля (userId не > 0) в старых боях ⚔️SqB — только журнал.
 * Ничего не пишет; Replay читается бесплатно, по куки.
 */
// Наши id в хронике не хранятся, поэтому подозрительный ник — тот, кого нет
// ни в одном снимке, ни в Activity Log, ни в UID_MAP; его id берётся из
// реплея того же боя в выгрузке соигрока из ростера. У соперников id лежат
// в enemy_ids. Для каждого находка — в архиве ли уже сезон и попал ли ник
// в свёртку или в отправленный итог.
function diagSqbPhantoms() {
  const ss = SpreadsheetApp.getActiveSpreadsheet();
  SQB_ROSTER_ = null;
  const roster = sqbRoster_(ss), season = seasonId_(new Date());
  const sh = sqbBattlesSheet_(ss);
  if (!sh || sh.getLastRow() < 2) { Logger.log('боёв нет'); return; }
  const H = SQB.HDR, col = function (k) { return H.indexOf(k); };
  const w = Math.min(sh.getLastColumn(), H.length);
  const data = sh.getRange(2, 1, sh.getLastRow() - 1, w).getValues();

  const seen = {};
  snapshotHistoryRows_(ss).forEach(function (r) { if (r[SC.NICK]) seen[String(r[SC.NICK])] = true; });
  const al = ss.getSheetByName(SHEETS.ACTIVITY_LOG);
  if (al && al.getLastRow() > 1) al.getRange(2, AL.NICK + 1, al.getLastRow() - 1, 1).getValues()
    .forEach(function (r) { if (r[0]) seen[String(r[0])] = true; });
  Object.keys(getUidMap_()).forEach(function (n) { seen[n] = true; });

  const ar = ss.getSheetByName(SQB.ARCHIVE);
  const arch = (ar && ar.getLastRow() > 1) ? ar.getRange(2, 1, ar.getLastRow() - 1, SQB.SEASONS_HDR.length).getValues() : [];
  const archNote = function (nick) {
    const hits = [];
    arch.forEach(function (a) {
      if (String(a[1]) === 'player' && String(a[2]) === nick) hits.push('свёртка ' + a[0] + ' (' + a[3] + ' боёв)');
      if (String(a[1]) === 'report' && String(a[5]).indexOf(nick) >= 0) hits.push('итог ' + a[0] + ' (' + a[2] + ')');
    });
    return hits.length ? hits.join('; ') : 'в архиве нет';
  };
  const line = function (r, side, nick, uid) {
    const s = String(r[col('season')]);
    Logger.log([String(r[col('ended_utc')]), String(r[0]), side, nick, 'id ' + uid,
                roster.nicks[nick] ? 'в ростере' : 'не в ростере',
                s === season ? 'сезон текущий' : 'сезон ' + s + ' — ' + archNote(nick)].join(' · '));
  };

  Logger.log('1. Соперники без профиля (userId не > 0)');
  let enemy = 0;
  data.forEach(function (r) {
    const ids = String(r[col('enemy_ids')] || '').split(',');
    const names = String(r[col('enemy_names')] || '').split('|');
    ids.forEach(function (id, k) {
      if (id.trim() && sqbNoProfile_(id.trim())) { enemy++; line(r, 'соперник', names[k] || '?', id.trim()); }
    });
  });
  if (!enemy) Logger.log('   нет');

  Logger.log('2. Наши: ники, которых нет ни в снимках, ни в Activity Log, ни в UID_MAP');
  let ours = 0, fetched = 0;
  data.forEach(function (r) {
    const nicks = String(r[col('our_players')] || '').split(',').map(function (n) { return n.trim(); }).filter(String);
    const odd = nicks.filter(function (n) { return !seen[n] && !roster.nicks[n]; });
    if (!odd.length) return;
    const ended = parseSnapTs_(r[col('ended_utc')]);
    const mates = nicks.filter(function (n) { return roster.nicks[n]; });
    let team = null;
    for (let m = 0; m < Math.min(2, mates.length) && !team && ended; m++) {
      for (let page = 1; page <= SQB.SCAN_MAX_PAGES && !team; page++) {
        const res = fetchReplaysForPlayer_(mates[m], SQB.SCAN_PAGE_SIZE, page, 'clanBattle');
        fetched++;
        if (!res.ok || !(res.items || []).length) break;
        const it = res.items.filter(function (x) { return x.sessionIdHex === String(r[0]); })[0];
        if (it) Object.keys(it.players || {}).forEach(function (t) {
          if ((it.players[t] || []).some(function (p) { return p.name === mates[m]; })) team = it.players[t];
        });
        const last = res.items[res.items.length - 1];
        if (last.endTime * 1000 < ended.getTime() - 3600000) break;
      }
    }
    odd.forEach(function (n) {
      const p = team && team.filter(function (x) { return x.name === n; })[0];
      ours++;
      line(r, 'наши' + (team ? ' (в команде ' + team.length + ')' : ''), n, p ? String(p.userId) : 'реплей не найден');
    });
  });
  if (!ours) Logger.log('   нет');

  Logger.log('3. Кандидаты, ждущие снимка (pending_ours)');
  let pend = 0;
  if (col('pending_ours') < w) data.forEach(function (r) {
    const p = String(r[col('pending_ours')] || '');
    if (p) { pend++; Logger.log('   ' + r[col('ended_utc')] + ' · ' + r[0] + ' · ' + p); }
  });
  Logger.log(pend ? '   в свойстве: ' + (PropertiesService.getScriptProperties().getProperty(SQB.PROP_PENDING) || 'пусто') : '   нет');
  Logger.log('запросов Replay: ' + fetched);
}

// ╔══════════════════════════════════════╗
// ║   МОДЕЛЬ ЛИЧНОГО РЕЙТИНГА (замер)    ║
// ╚══════════════════════════════════════╝
// Разовая проверка утверждений о полковом рейтинге по нашим же снимкам:
// сбрасывается ли он на смене сезона, выгорает ли без боёв, сходится ли
// рейтинг полка с формулой игры. Ничего не пишет.
//
// Снимки есть с июня, прошлый сезон (до 31.08) в них целиком — это
// единственный способ увидеть смену сезона до того, как она случится
// снова 31.10.

/** Замер модели рейтинга по Snapshots: сезонный сброс, выгорание, формула полка. */
function diagRatingModel() {
  const ss = SpreadsheetApp.getActiveSpreadsheet();
  const rows = snapshotHistoryRows_(ss);

  // ── раскладываем снимки по времени ──
  const byTs = {}, nicks = {};
  rows.forEach(function (r) {
    const d = parseSnapTs_(r[SC.TS]);
    if (!d || !r[SC.NICK]) return;
    const t = d.getTime();
    (byTs[t] || (byTs[t] = {}))[r[SC.NICK]] = parseInt(r[SC.RATING]) || 0;
    nicks[r[SC.NICK]] = true;
  });
  const times = Object.keys(byTs).map(Number).sort(function (a, b) { return a - b; });
  if (!times.length) { Logger.log('снимков нет'); return; }
  const iso = function (t) { return new Date(t).toISOString().substring(0, 16).replace('T', ' '); };
  Logger.log('снимков: ' + times.length + ', с ' + iso(times[0]) + ' по ' + iso(times[times.length - 1]));

  // ── 1. смена сезона: где у многих рейтинг упал разом ──
  Logger.log('\n1. СМЕНА СЕЗОНА — где рейтинг падает у многих сразу');
  for (let i = 1; i < times.length; i++) {
    const prev = byTs[times[i - 1]], cur = byTs[times[i]];
    let dropped = 0, kept = 0, sumBefore = 0, nonZero = 0;
    Object.keys(prev).forEach(function (n) {
      if (cur[n] === undefined || prev[n] === 0) return;
      nonZero++;
      sumBefore += prev[n];
      if (cur[n] < prev[n] * 0.5) dropped++; else kept++;
    });
    // Порог низкий намеренно: после чистки в снимке остаются лишь те, у
    // кого менялся total, и «многих сразу» в одном моменте не бывает.
    if (nonZero >= 2 && dropped >= nonZero * 0.7) {
      Logger.log('  ' + iso(times[i - 1]) + ' → ' + iso(times[i]) + ': упало у ' + dropped +
                 ' из ' + nonZero + ' (было в сумме ' + sumBefore + ')');
      const sample = Object.keys(prev).filter(function (n) { return prev[n] > 0 && cur[n] !== undefined; }).slice(0, 8);
      Logger.log('    примеры: ' + sample.map(function (n) { return n + ' ' + prev[n] + '→' + cur[n]; }).join(', '));
    }
  }

  // ── 2. выгорание без боёв ──
  // Считаем только дни, где у игрока НЕ было полковых боёв: бой двигает
  // рейтинг сам, и отличить одно от другого иначе нельзя.
  Logger.log('\n2. ВЫГОРАНИЕ — изменение рейтинга в дни без полковых боёв');
  const played = {};   // 'ник|дата' → был бой
  const bsh = (typeof sqbBattlesSheet_ === 'function') ? sqbBattlesSheet_(ss) : null;
  if (bsh && bsh.getLastRow() > 1) {
    const H = SQB.HDR;
    bsh.getRange(2, 1, bsh.getLastRow() - 1, H.length).getValues().forEach(function (r) {
      const d = parseSnapTs_(r[H.indexOf('ended_utc')]);
      if (!d) return;
      const day = d.toISOString().substring(0, 10);
      String(r[H.indexOf('our_players')] || '').split(',').forEach(function (n) {
        played[n.trim() + '|' + day] = true;
      });
    });
  }
  const daily = {};   // ник → [изменение за сутки без боёв]
  const dayEnd = {};  // 'ник|дата' → последний рейтинг дня
  times.forEach(function (t) {
    const day = new Date(t).toISOString().substring(0, 10);
    Object.keys(byTs[t]).forEach(function (n) { dayEnd[n + '|' + day] = byTs[t][n]; });
  });
  Object.keys(dayEnd).forEach(function (key) {
    const p = key.split('|'), n = p[0], day = p[1];
    const prevDay = new Date(Date.parse(day + 'T00:00:00Z') - 86400000).toISOString().substring(0, 10);
    const was = dayEnd[n + '|' + prevDay];
    if (was === undefined || was <= 0 || played[key] || played[n + '|' + prevDay]) return;
    (daily[n] || (daily[n] = [])).push(dayEnd[key] - was);
  });
  const drops = [];
  Object.keys(daily).forEach(function (n) {
    const neg = daily[n].filter(function (v) { return v < 0; });
    if (neg.length >= 3) {
      drops.push(n + ': дней без боёв ' + daily[n].length + ', из них с падением ' + neg.length +
                 ', среднее падение ' + Math.round(neg.reduce(function (a, b) { return a + b; }, 0) / neg.length));
    }
  });
  Logger.log(drops.length ? '  ' + drops.slice(0, 15).join('\n  ') : '  падений в дни без боёв не найдено');

  // ── 3. рейтинг полка против формулы игры ──
  // Подсказка в игре: 20 лучших целиком плюс остальные / 20. Страница
  // отстаёт от личных на единицы очков, так что округление хвоста не видно.
  Logger.log('\n3. РЕЙТИНГ ПОЛКА — формула игры против значения со страницы');
  const last = byTs[times[times.length - 1]];
  const sorted = Object.keys(last).map(function (n) { return last[n]; })
    .sort(function (a, b) { return b - a; });
  const sum = function (arr) { return arr.reduce(function (a, b) { return a + b; }, 0); };
  const top20 = sum(sorted.slice(0, 20)), tail = sum(sorted.slice(20));
  Logger.log('  топ-20: ' + top20 + ' · остальные: ' + tail + ' (/20 = ' + (tail / 20) + ')' +
             ' · по формуле: ' + (top20 + Math.round(tail / 20)) +
             ' · со страницы полка: ' + (getConfig_(ss, SQB.CLAN_RATING) || '—'));

  // ── 4. динамика по игрокам ──
  Logger.log('\n4. ДИНАМИКА — только точки, где рейтинг менялся');
  const TRACK = RATING_TRACK_NICKS.length ? RATING_TRACK_NICKS
    : Object.keys(last).sort(function (a, b) { return last[b] - last[a]; }).slice(0, 3);
  TRACK.forEach(function (n) {
    const line = [];
    let prev = null, absent = 0;
    times.forEach(function (t) {
      const v = byTs[t][n];
      if (v === undefined) { absent++; prev = null; return; }
      // Отсутствие строки — это чистка Snapshots (хранится только то, где
      // менялся total), а не уход из полка. Уходы смотреть в 🗂️ Alumni.
      if (absent) { line.push('[' + absent + ' снимков без строки]'); absent = 0; }
      if (prev === null || v !== prev) line.push(iso(t) + ' ' + v);
      prev = v;
    });
    Logger.log('  ' + n + ' (' + line.length + ' изменений):');
    Logger.log('    ' + line.join('\n    '));
  });
}
