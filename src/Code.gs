// ═══════════════════════════════════════════════════════════════
// WT CLAN TRACKER — Code.gs
// Ядро: схема листов и колонок, снимок клана, пересчёт очков, Report,
// Player Detail, лист Config, меню и триггеры. Модули — через wtModule_*().
// ═══════════════════════════════════════════════════════════════

const SHEETS = {
  SNAPSHOTS:     '📥 Snapshots',
  ACTIVITY_LOG:  '📋 Activity Log',
  REPORT:        '📊 Report',
  DETAIL:        '👤 Player Detail',
  ALUMNI:        '🗂️ Alumni',
  CONFIG:        '⚙️ Config',
  REPLAY_TEST:   '🧪 Replay Test',   // заполняется только вручную (wt_manual.gs)
  POINTS_REVIEW: '📋 Points Review', // officer review for pending/conflict points
};

// ═══════════════════════════════════════════════════════════════
//  COLUMN SCHEMA — SINGLE SOURCE OF TRUTH
//
//  Позиция в массиве = индекс колонки (0-based). Чтобы добавить колонку —
//  дописать ОДНУ строку в конец нужного массива; AL / SC и *_COLS
//  выведутся автоматически.
//
//  Зачем: раньше индексы (AL) и длина строки (AL_COLS) задавались
//  раздельно, а buildALogRow_ собирал строку позиционным литералом из 24
//  элементов. Добавление ON_VACATION потребовало синхронной правки в пяти
//  местах; одно забыли → "The data has 23 but the range has 24". Теперь
//  длина строки выводится из схемы, а поля пишутся по имени, поэтому такой
//  рассинхрон невозможен по построению.
//
//  ПРАВИЛО: существующие записи НИКОГДА не переставлять и не удалять —
//  только дописывать в конец. Эти индексы уже лежат в продакшен-таблице.
// ═══════════════════════════════════════════════════════════════

// ── Snapshots (v2 schema) ──
const SC_SCHEMA = ['TS', 'CYCLE', 'NICK', 'TOTAL', 'ROLE', 'JOIN', 'RATING'];
const SC = SC_SCHEMA.reduce(function (m, n, i) { m[n] = i; return m; }, {});
const SC_COLS = SC_SCHEMA.length;

// Минимальный префикс Snapshots, нужный движку очков (TS..TOTAL).
// Snapshots — самый большой лист (~33k строк), поэтому чтение 4 колонок
// вместо 7 экономит ~43% ячеек на полном проходе.
const SC_CORE_COLS = 4; // SC.TOTAL + 1

// ── Activity Log (v3 schema) ──
// '_UNUSED_13' сохраняет исторически пропущенный индекс 13, чтобы все
// последующие индексы остались на своих местах в существующей таблице.
const AL_SCHEMA = [
  'NICK',                //  0
  'ID',                  //  1
  'MISSIONS',            //  2
  'PLAYTIME',            //  3
  'UPDATED',             //  4
  'SEEN',                //  5
  'STATUS',              //  6
  'C0',                  //  7
  'C1',                  //  8
  'C2',                  //  9
  'SPEC',                // 10
  'LAST_REPLAY_ID',      // 11
  'REPLAY_BATTLES',      // 12
  '_UNUSED_13',          // 13  зарезервированный пробел (исторический)
  'POINTS_HISTORY',      // 14  "11:360|10:360|..." — очки по циклам
  'POINTS_LIFETIME',     // 15  накопленный итог (не Total30d от Gaijin)
  'LAST_PROC_CYCLE',     // 16  последний полностью разрешённый цикл
  'LAST_PROC_TOTAL',     // 17  Total30d на момент разрешения
  'POINTS_STATUS',       // 18  ok | pending | estimated | conflict | manual
  'POINTS_CYCLE_STATUS', // 19  "11:manual|10:ok|9:estimated"
  'START_CYCLE',         // 20  первый наблюдённый цикл (якорь)
  'INITIAL_TOTAL',       // 21  total_activity в первом снимке
  'CYCLES_LIFETIME',     // 22  подтверждённые активные циклы за всё время
  'ON_VACATION',         // 23  офицерский флаг отпуска (TRUE/FALSE)
  'REPLAY_SEEN_CYCLES',  // 24  персистентный аккумулятор Replay-подтверждений:
                         //     окно REPLAY_BATTLES скользит (5 циклов) и стирает
                         //     старые записи, а адресу вливания нужен факт «был онлайн»
                         //     спустя произвольное время. Копится, не перезаписывается.
  'BATTLES_MODES',       // 25  бои по режимам и циклам: "31:2/9/1|30:0/5/0"
                         //     тройка = АБ/РБ/СБ. Косая черта, потому что ':' и '|'
                         //     уже заняты кодировкой циклов. Формат '@' обязателен:
                         //     без него "31:2/9/1" Sheets прочитает как дату.
  'BATTLES_TYPES',       // 26  бои по технике и циклам: "31:40/2/0/0"
                         //     четвёрка = танки/авиация/флот/вертолёты, порядок
                         //     SPEC_ICONS. Из неё считается значок специализации.
                         //     Хранится ТОЛЬКО окно C-3..C: иконка считается по
                         //     нему, старое не нужно. Этим колонка отличается от
                         //     REPLAY_SEEN_CYCLES, который копится вечно — он
                         //     доказывает «был онлайн» для адреса вливания (knowledge.md §5).
  'ALT_OF',              // 27  чей твинк: '' | ALT_COMMON | UID хозяина (текстом)
  'NOTE',                // 28  заметка офицера, ни на что не влияет
];
const AL = AL_SCHEMA.reduce(function (m, n, i) { m[n] = i; return m; }, {});
const AL_COLS = AL_SCHEMA.length;

// Колонки, которые заполняет офицер, по возрастанию: скан их не перезаписывает
// (writeALogRow_), склейка строк переносит (keepOfficerMarks_).
const AL_OFFICER = [AL.ON_VACATION, AL.ALT_OF, AL.NOTE];

// Общий твинк полка: хозяин — тот, кто сейчас командир.
const ALT_COMMON = '%Commander%';
const ALT_LOOK   = { bg: '#e0f2f1', fg: '#00695c' };

// Непрерывный блок «очковых» колонок (14..23) — при необходимости его можно
// читать отдельным getRange, не трогая профильные поля.
const AL_POINTS_FIRST = 14; // AL.POINTS_HISTORY
const AL_POINTS_LAST  = 23; // AL.ON_VACATION
const AL_POINTS_SPAN  = AL_POINTS_LAST - AL_POINTS_FIRST + 1;

const REPLAY_BATTLES_MAX_CYCLES = 5;
const POINTS_HISTORY_CYCLES     = 11; // 33d window = 11 cycles of 3 days (empirically measured)

// Строка нужной ширины, заполненная ''. Использовать вместо позиционных
// литералов — длина гарантирована схемой.
function newRow_(width) {
  const r = new Array(width);
  for (let i = 0; i < width; i++) r[i] = '';
  return r;
}

// Points status values
const PS_OK        = 'ok';        // computed from confirmed ΔTotal + points[C-11]
const PS_PENDING   = 'pending';   // player hasn't logged in yet this cycle
const PS_ESTIMATED = 'estimated'; // best-effort (initial total non-zero, C-11 unclear)
const PS_CONFLICT  = 'conflict';  // result outside [0, MAX_PER_CYCLE] — needs review
const PS_MANUAL    = 'manual';    // officer set this value by hand

// Alumni column indices (0-based) — v3 schema: +LEFT_CYCLE (Block 4.2 rename-detection v2)
const AA = { NICK:0, ID:1, ROLE:2, JOIN:3, EXIT:4, TOTAL:5, CYCLES:6, AVG:7, LAST_TS:8, LEFT_CYCLE:9 };
const AA_COLS = 10;

// Vehicle-type specialization icons (Block 1.3)
const SPEC_ICONS = { Tanks:'🚜', Aircraft:'✈️', Fleet:'⚓', Helicopters:'🚁' };
const SPEC_UNIVERSAL   = '🎲'; // no type >60% — genuine mixed play
const SPEC_UNAVAILABLE = '📴'; // Replay API unavailable — NOT the same as "universal"

// Battle-count cache (Block 2.2 "Кэширование Плана А") — PropertiesService,
// not sheet columns: avoids an Activity Log schema change, low risk, small
// footprint (well under the 9KB/property and 500KB total quota for 122 players).
// Populated ONLY by runDailyReplayAnalysis_ (the ~1x/day full pass, which runs
// via a genuine installable time trigger with full permissions) — Player
// Detail reads this cache but NEVER performs a live fetch itself, since it's
// invoked via onEdit (a Simple Trigger), and Simple Triggers are hard-blocked
// by Google from calling UrlFetchApp. TTL set to ~30h: comfortably outlives
// the ~24h daily cadence (so Player Detail always has yesterday's data to
// show) while still expiring if the daily pass stops running entirely
// (e.g. cookies permanently dead) rather than showing indefinitely-stale data.
const BATTLE_CACHE_TTL_MS = 30 * 3600 * 1000;

// ╔══════════════════════════════════════╗
// ║              SETUP                  ║
// ╚══════════════════════════════════════╝

function setup() {
  const ss = SpreadsheetApp.getActiveSpreadsheet();

  Object.values(SHEETS).forEach(name => {
    if (!ss.getSheetByName(name)) ss.insertSheet(name);
  });

  // Snapshots
  const snapSh = ss.getSheetByName(SHEETS.SNAPSHOTS);
  if (snapSh.getLastRow() === 0) {
    const h = ['timestamp_utc','cycle_number','nick','total_activity','role','join_date','clan_rating'];
    snapSh.appendRow(h);
    snapSh.getRange(1,1,1,h.length).setFontWeight('bold')
      .setBackground('#1a1a2e').setFontColor('#ffffff');
    snapSh.setFrozenRows(1);
    snapSh.setColumnWidth(1,175); snapSh.setColumnWidth(3,160);
  }

  // Activity Log — v2 schema with id + specialization + durable replay data (13 cols)
  const alogSh = ss.getSheetByName(SHEETS.ACTIVITY_LOG);
  if (alogSh.getLastRow() === 0) {
    const h = ['nick','id','missions_now (a|r|s)','play_time_h','last_updated',
               'last_seen','status','missions_c0','missions_c1','missions_c2',
               'specialization (~3ц)','last_replay_id','battles_by_cycle (~5ц)',
               '(gap)','points_by_cycle (~10ц)','points_lifetime',
               'last_proc_cycle','last_proc_total','points_status','points_cycle_status',
               'start_cycle','initial_total','cycles_lifetime','on_vacation',
               'replay_seen (накопительно)','battles_modes (АБ/РБ/СБ)',
               'battles_types (танк/авиа/флот/верт)',
               'alt_of (UID хозяина)','note'];
    alogSh.appendRow(h);
    alogSh.getRange(1,1,1,h.length).setFontWeight('bold')
      .setBackground('#1a1a2e').setFontColor('#ffffff');
    alogSh.setFrozenRows(1);
    alogSh.setColumnWidth(1,170); alogSh.setColumnWidth(2,90);
    alogSh.setColumnWidth(3,110); alogSh.setColumnWidth(4,80);
    alogSh.setColumnWidth(5,140); alogSh.setColumnWidth(6,140);
    alogSh.setColumnWidth(7,50);  alogSh.setColumnWidth(11,150);
    alogSh.setColumnWidth(12,110); alogSh.setColumnWidth(13,180);
    alogSh.setColumnWidth(15,180); alogSh.setColumnWidth(19,90);
    alogSh.setColumnWidth(20,200);
    // Force plain-text format on compact string columns to prevent
    // Sheets from interpreting "11:360" or "9:17|8:3" as times/dates.
    [12,13,15,20,25,26,27,28,29].forEach(c => alogSh.getRange(2, c, 1000, 1).setNumberFormat('@'));
  } else {
    migrateActivityLogSchema_(ss); // self-heal old sheets on setup()
  }

  // Points Review — officer review sheet for pending/conflict/estimated points
  if (!ss.getSheetByName(SHEETS.POINTS_REVIEW)) {
    const prSh = ss.insertSheet(SHEETS.POINTS_REVIEW);
    const ph = ['nick','cycle','status','reason','delta_total',
                'points_c11_stored','suggested_points','manual_input','applied'];
    prSh.appendRow(ph);
    prSh.getRange(1,1,1,ph.length).setFontWeight('bold')
      .setBackground('#e67e22').setFontColor('#ffffff');
    prSh.setFrozenRows(1);
    prSh.setColumnWidth(1,160); prSh.setColumnWidth(3,90);
    prSh.setColumnWidth(4,260); prSh.setColumnWidth(8,110); prSh.setColumnWidth(9,70);
    // manual_input must be plain text to avoid misinterpreting "360" as a date
    prSh.getRange(2, 8, 1000, 1).setNumberFormat('@');
  }

  // Alumni — v2 schema with id column (Block 4.2)
  const alumSh = ss.getSheetByName(SHEETS.ALUMNI);
  if (alumSh.getLastRow() === 0) {
    const h = ['nick','id','role','join_date','exit_date','total_activity_at_exit',
               'cycles_completed','avg_per_cycle','last_seen_snapshot','left_cycle'];
    alumSh.appendRow(h);
    alumSh.getRange(1,1,1,h.length).setFontWeight('bold')
      .setBackground('#c27ba0').setFontColor('#ffffff');
    alumSh.setFrozenRows(1);
  } else {
    migrateAlumniSchema_(ss); // self-heal old sheets on setup()
  }

  // Config
  const cfgSh = ss.getSheetByName(SHEETS.CONFIG);
  if (cfgSh.getLastRow() === 0) {
    cfgSh.appendRow(['key','value','description']);
    cfgSh.appendRow(['goal_target',     CONFIG.GOAL_TARGET,                   'Цель полка за цикл, очков']);
    cfgSh.appendRow(['last_prof_cycle', '0',                                  'Цикл последнего обновления профилей']);
    cfgSh.appendRow(['kick_keff_threshold', CONFIG.KICK_KEFF_THRESHOLD,        'Порог K.эфф для кик-листа; пусто = дефолт из wt_config.gs']);
    configCoreSettings_().filter(s => /^kick_sqb_/.test(s[0])).forEach(s => cfgSh.appendRow([s[0], s[2], s[1]]));
    cfgSh.getRange(1,1,1,3).setFontWeight('bold');
    cfgSh.setColumnWidth(1,160); cfgSh.setColumnWidth(2,300); cfgSh.setColumnWidth(3,280);
  }

  initReportLayout_(ss.getSheetByName(SHEETS.REPORT));
  initDetailLayout_(ss.getSheetByName(SHEETS.DETAIL));

  ['Sheet1','Лист1'].forEach(name => {
    const s = ss.getSheetByName(name);
    if (s && ss.getSheets().length > 1) ss.deleteSheet(s);
  });

  setupTriggers_();

  SpreadsheetApp.getUi().alert(
    '✅ Setup complete!\n\n' +
    'Triggers:\n' +
    '  • Clan snapshot — every 6 hours\n' +
    '  • Profile fetch — daily ~06:00 UTC\n\n' +
    '⚠️ IMPORTANT: run "🚀 Первый снимок (baseline)" NOW\n' +
    'before the next cycle starts!'
  );
}

function initReportLayout_(sheet) {
  sheet.setColumnWidth(1, 35);   // #
  sheet.setColumnWidth(2, 110);  // Роль
  sheet.setColumnWidth(3, 22);   // D — значок Discord (вписывается в ячейку
                                 // по меньшей стороне, поэтому ширина тоже
                                 // задаёт его размер)
  sheet.setColumnWidth(4, 170);  // Ник
  sheet.setColumnWidth(5, 82);   // Вступил
  sheet.setColumnWidth(6, 78);   // Цикл. — «11 (34)»
  sheet.setColumnWidth(7, 75);   // Total
  sheet.setColumnWidth(8, 60);   // Ср/ц
  sheet.setColumnWidth(9, 48);   // пр-3
  sheet.setColumnWidth(10, 48);  // пр-2
  sheet.setColumnWidth(11, 48);  // пр-1
  sheet.setColumnWidth(12, 80);  // K.эфф — по подписи «🐣 молодые» над ней
  sheet.setColumnWidth(13, 155); // Бои — «🚜 132 (4|128|0)» не влезает в узкую
  sheet.setColumnWidth(14, 120); // Полковые — «8 / 512 (+47)»
  sheet.setColumnWidth(15, 95);  // Онлайн
  sheet.setColumnWidth(16, 200); // График (вверху) / Цена кика (внизу)
}

// ── Переключатели вида Report ────────────────────────────────────────────
// Галочки в L2:P2 работают как радиогруппа: включение одной снимает
// остальные. Радиокнопок в Sheets нет — ближайшее, что есть, это чекбокс
// с проверкой данных; исключительность даёт обработчик, а не ячейка.
// Вид временный: см. applyReportView_.
const REPORT_VIEW_ROW = 2;
const REPORT_VIEWS = [
  { key: 'young',     col: 12, label: '🐣 молодые' },  // меньше всего циклов в полку
  { key: 'sqb',       col: 13, label: '⚔️ только полковые' },
  { key: 'noprivate', col: 14, label: '🎖️ Старший состав' },  // все, кроме рядовых
  { key: 'online',    col: 15, label: '🕓 по Онлайн' },
  { key: 'default',   col: 16, label: '↩️ сброс' },
];

// Границы таблицы игроков: с какой строки и сколько. Считается по колонке
// «#» — ниже идёт блок кика, там нумерации листа нет.
function reportDataRange_(sheet) {
  const first = 6;
  const maxRows = sheet.getLastRow() - first + 1;
  if (maxRows <= 0) return { first: first, count: 0 };
  const col = sheet.getRange(first, 1, maxRows, 1).getValues();
  let n = 0;
  while (n < col.length && typeof col[n][0] === 'number') n++;
  return { first: first, count: n };
}

// Места строк в виде «молодые»: 1 — сверху. «Цикл.» — текст «11 (30)», и
// сортировка самой колонки поставила бы 11 раньше 2.
function reportYoungRanks_(data) {
  const keys = data.map(function (row, i) {
    const cyc = /^\s*(\d+)\s*\((\d+)\)\s*$/.exec(String(row[5]));
    // Нераспознанное — вниз своей группы: Infinity у циклов, 0 у даты.
    return { i: i, key: [
      cyc ? +cyc[1] : Infinity,
      cyc ? +cyc[2] : Infinity,
      -(joinDateMs_(row[4]) || 0),
      row[0],
    ] };
  });
  keys.sort(function (a, b) {
    for (let k = 0; k < a.key.length; k++) {
      if (a.key[k] !== b.key[k]) return a.key[k] < b.key[k] ? -1 : 1;
    }
    return 0;
  });
  const ranks = [];
  keys.forEach(function (x, place) { ranks[x.i] = [place + 1]; });
  return ranks;
}

// range.sort умеет только по значениям колонок самого диапазона, а
// перезапись строк из кода потеряла бы картинки, заметки и цвета. Поэтому
// места пишутся в колонку справа от таблицы на время сортировки.
function reportSortByRanks_(sheet, first, ranks) {
  const col = 17;
  if (sheet.getMaxColumns() < col) sheet.insertColumnsAfter(col - 1, 1);
  const helper = sheet.getRange(first, col, ranks.length, 1);
  try {
    helper.setNumberFormat('0').setValues(ranks);
    sheet.getRange(first, 1, ranks.length, col).sort({ column: col, ascending: true });
    // Запись в лист отложенная: без flush ошибка сортировки всплыла бы уже
    // после finally, вместе с несделанной очисткой.
    SpreadsheetApp.flush();
  } finally {
    helper.clearContent();
  }
}

// Применяет вид к уже записанной таблице: прячет строки или сортирует
// диапазон. Пересборки не делает — она стоит десятки секунд и пишет в тот
// же лист, куда пишет снимок.
//
// Вид временный по построению: ближайшая пересборка открывает все строки
// и возвращает порядок по K.эфф. Держать его между пересборками значило бы
// хранить состояние, которое семь раз в сутки надо восстанавливать.
function applyReportView_(sheet, mode) {
  const r = reportDataRange_(sheet);
  if (!r.count) return 0;

  sheet.showRows(r.first, r.count);
  const data = sheet.getRange(r.first, 1, r.count, 16).getValues();

  if (mode === 'online' || mode === 'default') {
    // Порядок по «#» восстанавливает исходную сортировку по K.эфф: номера
    // проставлены при записи и с строками переезжают.
    const col = (mode === 'online') ? 15 : 1;
    sheet.getRange(r.first, 1, r.count, 16)
      .sort({ column: col, ascending: mode !== 'online' });
    return r.count;
  }

  if (mode === 'young') {
    reportSortByRanks_(sheet, r.first, reportYoungRanks_(data));
    return r.count;
  }

  // Прячем пачками подряд идущих строк: по одной это r.count обращений.
  const hide = data.map(function (row) {
    if (mode === 'sqb')       return String(row[13]) === '—';
    if (mode === 'noprivate') return /Private\s*$/.test(String(row[1]));
    return false;
  });
  let hidden = 0, i = 0;
  while (i < hide.length) {
    if (!hide[i]) { i++; continue; }
    let j = i;
    while (j + 1 < hide.length && hide[j + 1]) j++;
    sheet.hideRows(r.first + i, j - i + 1);
    hidden += j - i + 1;
    i = j + 1;
  }
  return hidden;
}

// Рисует подписи и галочки режимов. Зовётся после clearContents.
function reportViewButtons_(sheet, mode) {
  REPORT_VIEWS.forEach(function (v) {
    sheet.getRange(1, v.col).setValue(v.label)
      .setFontSize(9).setFontColor('#ffffff').setBackground('#1a1a2e')
      .setHorizontalAlignment('center');
    const cell = sheet.getRange(REPORT_VIEW_ROW, v.col);
    cell.insertCheckboxes().setValue(v.key === (mode || 'default'));
    cell.setHorizontalAlignment('center').setBackground('#2d2d5a');
  });
}

function initDetailLayout_(sheet) {
  sheet.setColumnWidth(1, 120);  sheet.setColumnWidth(2, 160);
  sheet.setColumnWidth(3, 110);  sheet.setColumnWidth(4, 65);
  sheet.setColumnWidth(5, 80);   sheet.setColumnWidth(6, 80);
  sheet.setColumnWidth(7, 80);   sheet.setColumnWidth(8, 110);
  // Vacation toggle — persistent checkbox at H2, off to the side of the
  // main A-G layout so nothing else needs to shift. Set once here rather
  // than on every updatePlayerDetail_ refresh (validation itself is durable).
  sheet.getRange('H2').insertCheckboxes();
}

// ╔══════════════════════════════════════╗
// ║              МОДУЛИ                  ║
// ╚══════════════════════════════════════╝
// Модуль — файл, без которого ядро работает: очки, Report и кандидаты на
// кик от него не зависят. Модуль описывает себя функцией wtModule_<имя>().
// Ядро ищет её при вызове, а не при загрузке, поэтому файл можно убрать
// из проекта или выключить строкой module_<имя> в Config (нет строки или
// пусто — включён).
//
// Поля описания:
//   name, title, version, order — order задаёт порядок в меню и триггерах
//   menuTop(menu)          — пункты верхнего уровня меню
//   menu(ui, diag)         — подменю модуля; может дописать в «Диагностику»
//   installTriggers()      — ставит свои триггеры (из setupTriggers_)
//   onEdit(e)              — true, если событие обработано
//   configActions(withLock) — галочки блока «Действия» в Config
//   configSettings         — строки блока «Настройки» в Config: [[ключ, описание,
//                            умолчание], ...] или функция, которая их вернёт. Берутся
//                            и у выключенного модуля: иначе его выключатель уехал бы в
//                            «Состояние». Умолчание — строка, число или true / false;
//                            пишется, только если строки в листе ещё нет. Без него
//                            строка сама не появляется
//   systemSheets           — служебные листы: прячутся (hideIfSystem_, tidySheets)
//   propPrefixes           — префиксы его Script Properties, для справки
//   seasonSchedule         — чтение и запись расписания БР полковых
//   clanStanding           — { read() }: место полка в рейтинге полков и границы
//                            топов, { place, below, at, cut } или null. place —
//                            место, null — ниже места below; at — мс чтения; cut —
//                            {топ: рейтинг, который надо превышать, чтобы быть в нём}
//                            или null — место есть, границы ещё не читались
//   postSeasonSchedule, notifyAdmins(text) — отправка расписания и сообщения
//                            админам (их даёт Discord)
//   seasonFinal            — { read(ss, season) }: итог сезона полковых после
//                            сброса рейтингов или null. { season, ratings: {ник:
//                            рейтинг до сброса}, zeroMs, confirmedMs, order: [ник] }.
//                            season — вид 2026S6; order — места, от первого;
//                            confirmedMs и order — null, пока сброс не подтверждён
//   kickProtected(ss)      — { uid: причина }: этих игроков в кик-листе нет
//   deliver(req)           — своя доставка сообщения вебхука. req — { hook, url,
//                            msgId, method: 'post' | 'patch', body, files: [{ name,
//                            blob }] }. Ответ { ok, id, retry, fatal, reason }; null —
//                            не отправлял, пусть уйдёт обычным путём
//   discordApi(method, path, body) — свой путь к Bot API, path от /api. Ответ
//                            { code, json, text, fromTarget: true }; null — обычный путь
//   nickDecor              — строка или массив значков, которые убираются из имени
//                            Discord до сопоставления с ником
//   onDiscordHour(ss, now) — раз в час, после скана и кик-листа, под их замком
//   onSnapshot(ss)         — после записи снимка клана
//   onRename(ss, old, new) — переименование игрока. Зовётся и у выключенного
//                            модуля: иначе его листы разойдутся с остальными.
//
// Выключенный модуль: нет меню, триггеров, галочек и обработки правок; его
// триггеры, оставшиеся от прежней установки, выходят сразу (проверка в
// точке входа модуля). Колонки Report под модуль остаются на месте и
// прячутся — номера колонок держат форматы и переключатели вида.

// Колонки Report, которые заполняет модуль. Список в ядре, а не в описании:
// колонку надо спрятать и тогда, когда файла модуля нет вовсе.
const REPORT_MODULE_COLS = { discord: [3] };

var WT_MODULE_ON_ = null;   // кэш на одно выполнение: Config читается один раз

// Все модули, файлы которых есть в проекте, включённые и выключенные.
function wtModulesPresent_() {
  return Object.getOwnPropertyNames(globalThis)
    .filter(function (k) { return k.indexOf('wtModule_') === 0 && typeof globalThis[k] === 'function'; })
    .map(function (k) { return globalThis[k](); })
    .sort(function (a, b) { return (a.order || 0) - (b.order || 0); });
}

// Модули, которые есть в проекте и не выключены в Config.
function wtModules_() {
  return wtModulesPresent_().filter(function (m) { return wtModuleOn_(m.name); });
}

// Включённые модули с полем field. Поле проверяется раньше Config: если его не
// даёт никто, лишних чтений листа нет.
function wtModulesWith_(field) {
  return wtModulesPresent_().filter(function (m) { return m[field] && wtModuleOn_(m.name); });
}

// Включён ли модуль name ('squadron', 'discord'): файл есть в проекте и
// строка module_<имя> в Config не выключает его.
function wtModuleOn_(name) {
  if (!WT_MODULE_ON_) WT_MODULE_ON_ = {};
  if (!(name in WT_MODULE_ON_)) {
    let on = typeof globalThis['wtModule_' + name] === 'function';
    if (on) {
      let v = null;
      // Нет листа Config (первый запуск) — значение по умолчанию, «вкл».
      try { v = getConfig_(SpreadsheetApp.getActiveSpreadsheet(), 'module_' + name); } catch (e) { v = null; }
      on = !/^(false|0|off|нет|выкл)/i.test(String(v === null ? '' : v).trim());
    }
    WT_MODULE_ON_[name] = on;
  }
  return WT_MODULE_ON_[name];
}

// Переименование доходит до всех модулей, файлы которых есть в проекте, —
// и до выключенных: их листы не должны разойтись с остальными.
function wtModulesRename_(ss, oldNick, newNick) {
  wtModulesPresent_().forEach(function (m) {
    if (m.onRename) m.onRename(ss, oldNick, newNick);
  });
}

// Прячет колонки Report выключенных и отсутствующих модулей, показывает
// колонки включённых.
function reportModuleColumns_(sheet) {
  Object.keys(REPORT_MODULE_COLS).forEach(function (name) {
    const on = wtModuleOn_(name);
    REPORT_MODULE_COLS[name].forEach(function (col) {
      if (on) sheet.showColumns(col); else sheet.hideColumns(col);
    });
  });
}

/** Показывает версию проекта и модулей. */
function showVersion() {
  const lines = ['WT Clan Tracker ' + VERSION, '', 'Модули:'];
  const present = wtModulesPresent_();
  present.forEach(function (m) {
    lines.push(m.title + ' ' + m.version + ' — ' + (wtModuleOn_(m.name) ? 'включён' : 'выключен (module_' + m.name + ' в Config)'));
  });
  if (!present.length) lines.push('нет');
  SpreadsheetApp.getUi().alert(lines.join('\n'));
}

function setupTriggers_() {
  ScriptApp.getProjectTriggers().forEach(t => ScriptApp.deleteTrigger(t));

  // ── Clan page snapshot ──────────────────────────────────────────────────
  // Cycle boundaries always land at 00:00 UTC (CYCLE_ANCHOR is midnight-
  // aligned, CYCLE_DAYS is a whole number).
  //
  // 02:00/06:00/10:00/14:00/18:00/22:00 — regular daily checkpoints, fire
  // every day unconditionally (ordinary roster/total tracking).
  //
  // 01:00 and 23:50 are boundary-PRECISION checkpoints — their whole purpose
  // is capturing the exact moment right after/before an actual cycle
  // transition. That's only meaningful on real boundary days (every 3rd
  // day); firing them daily would waste 2/3 of their calls. GAS trigger
  // scheduling itself can't be reliably phase-locked to a 3-day cycle (an
  // everyDays(3) trigger counts from its OWN creation time, not from
  // CONFIG.CYCLE_ANCHOR — fragile). Instead: the trigger fires daily
  // (reliable), but calls a thin wrapper that checks isCycleBoundaryDay_()
  // against the real clock and no-ops on non-boundary days — so scheduling
  // stays simple/reliable while the "once per cycle" behavior is exact.
  [2, 6, 10, 14, 18, 22].forEach(h => {
    ScriptApp.newTrigger('runClanSnapshot').timeBased().everyDays(1).atHour(h).create();
  });
  ScriptApp.newTrigger('runClanSnapshotAtCycleStart_')
    .timeBased().everyDays(1).atHour(1).create();
  ScriptApp.newTrigger('runClanSnapshotAtCycleEnd_')
    .timeBased().everyDays(1).atHour(23).nearMinute(50).create();

  // ── 00:40 — наблюдаемость границы цикла ────────────────────────────────
  // Между 00:00 и снимком 01:00 (фактически ~01:32 из-за дрейфа) нет ни
  // одной точки. Если граница цикла сместится — например на переводе часов
  // 25.10.2026, когда сервер Gaijin может уйти в локальное время, а наш
  // CYCLE_ANCHOR остаётся в UTC — этого НЕ БУДЕТ ВИДНО: оба соседних снимка
  // лежат после обеих возможных границ, и вычитание в них выглядит одинаково.
  //
  //   спад в 00:40 есть  → граница на месте (00:00)
  //   спада нет, но есть в 01:32 → граница уехала на час ИЛИ страница
  //   запоздала: с 07.12.2026 она обновляется позже 00:44
  //
  // Снимок без спада не записывается (snapshotStaleGate_): время, когда
  // страница обновилась, пишет журнал, а не лист.
  //
  // Ежедневный, не только в граничные дни: в обычные дни это просто лишняя
  // точка ряда, а условный запуск лишил бы нас базовой линии для сравнения.
  ScriptApp.newTrigger('runClanSnapshot')
    .timeBased().everyDays(1).atHour(0).nearMinute(40).create();

  // ── Profile fetch — 06:15, offset from the 06:00 snapshot checkpoint ──
  // Actual scan only runs once per cycle (isCycleShift gate inside
  // runProfileFetch) — this bounds Firecrawl credit usage to ~1 scan/player
  // per 3-day cycle instead of every day.
  ScriptApp.newTrigger('runProfileFetch')
    .timeBased().everyDays(1).atHour(6).nearMinute(15).create();

  // ── last_seen Signal 2 (Replay API) — every 6h, same cadence as before ──
  // The handler itself decides light (last_seen only) vs full (+
  // specialization + catch-up pagination) per firing. Silently no-ops if
  // CONFIG.GAIJIN_COOKIES is empty or expired.
  ScriptApp.newTrigger('runLastSeenRefresh')
    .timeBased().everyHours(6).create();

  // Триггеры модулей (Discord — почасовой, полковые — тик раз в 30 минут).
  // Удаление всех триггеров выше иначе молча выключило бы и их.
  const modules = wtModules_();
  modules.forEach(function (m) { if (m.installTriggers) m.installTriggers(); });

  if (typeof maintenanceInstallIfEnabled_ === 'function') maintenanceInstallIfEnabled_();

  // Переключатели Report и доступ Player Detail к архиву снимков.
  ScriptApp.newTrigger('onEditInstallable')
    .forSpreadsheet(SpreadsheetApp.getActiveSpreadsheet()).onEdit().create();

  log_('Triggers: snapshot 00:40/02/06/10/14/18/22 daily + 01:00/23:50 once-per-cycle, ' +
       'profile fetch 06:15, last_seen every 6h, ' +
       'модули: ' + (modules.map(function (m) { return m.name; }).join(', ') || 'нет') + ', ' +
       'onEdit вида Report, ' +
       'обслуживание v5 — только вручную');
}

// True only on an actual cycle-boundary day (every CONFIG.CYCLE_DAYS'th day
// counting from CONFIG.CYCLE_ANCHOR at 00:00 UTC) — pure date arithmetic,
// no dependency on trigger phase/timing, so it's robust regardless of when
// the caller actually fires.
function isCycleBoundaryDay_(date) {
  const dayMs = 86400000;
  const daysSinceAnchor = Math.floor((date.getTime() - cycleAnchorMs_()) / dayMs);
  return ((daysSinceAnchor % CONFIG.CYCLE_DAYS) + CONFIG.CYCLE_DAYS) % CONFIG.CYCLE_DAYS === 0;
}

//  01:00 daily trigger target — only runs the real snapshot on days a cycle boundary just happened (~1h ago).
function runClanSnapshotAtCycleStart_() {
  return wtPerfRun_('runClanSnapshotAtCycleStart_', runClanSnapshotAtCycleStartMeasured_);
}

function runClanSnapshotAtCycleStartMeasured_() {
  if (!isCycleBoundaryDay_(new Date())) {
    wtPerfFields_({ outcome: 'notCycleBoundary' });
    log_('runClanSnapshotAtCycleStart_: not a boundary day, skipping (once-per-cycle checkpoint)');
    return;
  }
  runClanSnapshot();
}

// 23:50 daily trigger target — only runs the real snapshot when TOMORROW is a
// cycle-boundary day.
// ДРЕЙФ РАСПИСАНИЯ. Фактическое время этого снимка уехало с 23:40 к 23:56 за
// шесть недель (джиттер GAS накапливается). Когда оно перейдёт полночь,
// getCycleNumber(now) отдаст уже СЛЕДУЮЩИЙ цикл, а страница Gaijin ещё не
// обновится (docs/knowledge.md §1) — снимок станет «первым снимком» следующего
// цикла с до-вычитательным значением. Это ломает floor в ветке fc.
// Поэтому цикл вычисляется по намерению: если запуск произошёл в первые
// BOUNDARY_GRACE_MIN минут после границы, снимок принадлежит предыдущему циклу.
function runClanSnapshotAtCycleEnd_() {
  return wtPerfRun_('runClanSnapshotAtCycleEnd_', runClanSnapshotAtCycleEndMeasured_);
}

function runClanSnapshotAtCycleEndMeasured_() {
  const BOUNDARY_GRACE_MIN = 30; // наименьшее окно, где страница почти наверняка ещё старая

  const now = new Date();
  const tomorrow = new Date(now.getTime() + 86400000);

  const wallCycle = getCycleNumber(now);
  const cycleStartMs = cycleAnchorMs_() +
                       (wallCycle - 1) * CONFIG.CYCLE_DAYS * 86400000;
  const minsIntoWall = (now.getTime() - cycleStartMs) / 60000;
  const driftedPastMidnight = (minsIntoWall >= 0 && minsIntoWall < BOUNDARY_GRACE_MIN);

  // Проверку «завтра граница» тоже надо считать от намерения: если запуск
  // уже переехал полночь, граница была СЕГОДНЯ, и обычная проверка отсеяла бы
  // валидный снимок.
  const boundaryOk = driftedPastMidnight
    ? isCycleBoundaryDay_(now)
    : isCycleBoundaryDay_(tomorrow);

  if (!boundaryOk) {
    wtPerfFields_({ outcome: 'notCycleBoundary' });
    log_('runClanSnapshotAtCycleEnd_: not a boundary transition, skipping (once-per-cycle checkpoint)');
    return;
  }

  if (driftedPastMidnight) {
    log_('runClanSnapshotAtCycleEnd_: запуск уехал за полночь (+' +
         minsIntoWall.toFixed(1) + ' мин) — снимок относим к циклу ' + (wallCycle - 1) +
         ' вместо ' + wallCycle);
    runClanSnapshot(wallCycle - 1);
  } else {
    runClanSnapshot(wallCycle);
  }
}

function onOpen() {
  const ui = SpreadsheetApp.getUi();
  const menu = ui.createMenu('🎮 WT Tracker')
    .addItem('📸 Снимок клана сейчас',          'runClanSnapshotManual')
    .addItem('📊 Пересчитать очки и отчёт',     'runPointsRecalculationManual');
  const modules = wtModules_();
  modules.forEach(function (m) { if (m.menuTop) m.menuTop(menu); });
  if (typeof manualFixDialog === 'function')    menu.addItem('✍️ Ручная правка цикла', 'manualFixDialog');
  menu.addSeparator();

  menu.addSubMenu(ui.createMenu('📋 Очки')
    .addItem('✅ Принять все estimated',        'acceptAllEstimated')
    .addItem('✏️ Применить ручные коррекции',  'applyManualPointsCorrections')
    .addItem('🔀 Применить переименования',     'applyRenameCandidates'));

  const diag = ui.createMenu('🔬 Диагностика');
  modules.forEach(function (m) {
    const sub = m.menu ? m.menu(ui, diag) : null;
    if (sub) menu.addSubMenu(sub);
  });

  menu.addSubMenu(ui.createMenu('📥 Сбор')
    .addItem('🔄 Обновить last_seen (Replay API)', 'runLastSeenRefresh')
    .addItem('👤 Скан профилей: запустить',         'initProfileScan')
    .addItem('📋 Скан профилей: статус',            'initProfileScanStatus')
    .addItem('🛑 Скан профилей: отменить',          'cancelInitScan'));

  const svc = ui.createMenu('🧰 Обслуживание');
  if (typeof maintenanceMenuItems_ === 'function') maintenanceMenuItems_(svc, diag);
  if (modules.some(function (m) { return m.seasonSchedule; })) svc.addSeparator().addItem('📅 Расписание БР…', 'sqbScheduleDialog');
  svc.addSeparator()
    .addItem('🙈 Листы и Config: прибраться', 'tidySheets')
    .addItem('👁 Листы: показать все',        'showAllSheets')
    .addSeparator()
    .addItem('🔁 Пересоздать триггеры',       'resetTriggers')
    .addItem('⚙️ Первоначальная настройка',   'setup');
  menu.addSubMenu(svc);
  menu.addSubMenu(diag);
  menu.addSeparator().addItem('ℹ️ Версия ' + VERSION, 'showVersion');

  menu.addToUi();
  // Диагностика и ремонт, которые ПИШУТ в таблицу, в меню НАМЕРЕННО не
  // вынесены: они живут в wt_manual.gs и запускаются из редактора.
  // «Первый снимок (baseline)» и «Пересчитать отчёт» из меню убраны: первое
  // — разовая загрузка проекта, второе делает любой снимок и пересчёт.
}

/**
 * Recreates all time-based triggers and clears any stuck batch state
 * (from a crashed init/profile-fetch/last-seen batch run).
 * Does NOT touch sheets or data — safe to run anytime.
 */
function resetTriggers() {
  stopInitTrigger_();
  stopProfBatchTrigger_();
  stopLastSeenBatchTrigger_();

  const props = PropertiesService.getScriptProperties();
  ['INIT_NICKS', 'INIT_INDEX', 'INIT_TOTAL',
   'PROF_NICKS', 'PROF_INDEX', 'PROF_CYCLE_SHIFT', 'PROF_TARGET_CYCLE',
   'LASTSEEN_NICKS', 'LASTSEEN_INDEX', 'LASTSEEN_MODE',
   'SQB_SCAN_RUNNING', 'SQB_SCAN_OFFSET'
  ].forEach(k => props.deleteProperty(k));

  setupTriggers_();

  SpreadsheetApp.getUi().alert(
    '✅ Триггеры пересозданы.\n\n' +
    'Зависшие batch-процессы (init/profile/last_seen) очищены.\n' +
    'Если что-то из них было в процессе — запусти заново вручную.'
  );
}

// ╔══════════════════════════════════════╗
// ║         MAIN ENTRY POINTS           ║
// ╚══════════════════════════════════════╝

/**
 * @param {number} [forcedCycle] Явный номер цикла для записи в Snapshots.
 *   Нужен триггеру конца цикла: если джиттер GAS увёл запуск за полночь,
 *   часы показывают уже следующий цикл, но снимок по смыслу принадлежит
 *   предыдущему (страница Gaijin обновляется с задержкой, значит в ней
 *   всё ещё до-вычитательное значение). См. runClanSnapshotAtCycleEnd_.
 *
 *   ОСТОРОЖНО: эта функция — цель time-based триггеров, а GAS передаёт
 *   таким целям объект события первым аргументом. Поэтому значение
 *   принимается ТОЛЬКО если это конечное число; всё остальное (включая
 *   объект события) игнорируется.
 * @returns {{written: boolean, outcome: string, reason: string}} Записан ли снимок и почему нет.
 */
function runClanSnapshot(forcedCycle) {
  return wtPerfRun_('runClanSnapshot', () => runClanSnapshotMeasured_(forcedCycle));
}

/** Снимок из меню: итог виден сразу, пропуск не выглядит выполненным. */
function runClanSnapshotManual() {
  const text = snapshotResultText_(runClanSnapshot());
  // toast, а не alert: окно ждёт ответа и тратит время выполнения.
  SpreadsheetApp.getActiveSpreadsheet().toast(text, '📸 Снимок клана', 10);
}

function snapshotResultText_(r) {
  if (r.outcome === 'ok') return '✅ выполнено';
  if (r.written) return '⚠️ снимок записан, но ' + r.reason;
  return (r.outcome === 'stalePage' ? '⏭ пропущен: ' : '❌ снимок не сделан: ') + r.reason;
}

function runClanSnapshotMeasured_(forcedCycle) {
  const cycleOverride =
    (typeof forcedCycle === 'number' && isFinite(forcedCycle)) ? forcedCycle : null;

  // Снимок ждёт замок долго, батчи — 5 с. Батч Replay держит замок
  // 20–70 с (потолок REPLAY_BATCH_BUDGET_MS), и полные серии (06:17 и
  // 18:17 UTC) попадают на часы снимков: при 5 с ожидания снимок молча
  // пропускался. Батчу пропуск безвреден, его подхватит следующий триггер,
  // снимку — нет. Три минуты плюс обычная работа снимка (до 2 мин)
  // укладываются в 6-минутный лимит. Снимку конца цикла ожидание тоже не
  // вредит: номер цикла уже выбран по намерению, а страница Gaijin
  // отстаёт от полуночи.
  const SNAPSHOT_LOCK_WAIT_MS = 180000;
  const lock = LockService.getScriptLock();
  const waitStart = Date.now();
  if (!wtPerfSpan_('scriptLock', () => lock.tryLock(SNAPSHOT_LOCK_WAIT_MS))) {
    wtPerfFields_({ outcome: 'lockBusy' });
    log_('runClanSnapshot: СНИМОК ПРОПУЩЕН — замок занят дольше ' +
         (SNAPSHOT_LOCK_WAIT_MS / 1000) + ' с');
    return { written: false, outcome: 'lockBusy', reason: 'трекер занят другой работой, повторите позже' };
  }
  const acquired = Date.now();
  const waitedSec = (acquired - waitStart) / 1000;
  if (waitedSec >= 5) log_('runClanSnapshot: ждал замок ' + waitedSec.toFixed(0) + ' с');

  try {
    const now     = new Date();
    const members = wtPerfSpan_('snapshotClanPage', fetchClanPage_);
    if (!validateMembers_(members)) {
      wtPerfFields_({ outcome: 'invalidRoster' });
      log_('runClanSnapshot: validation failed, skipping');
      return { written: false, outcome: 'invalidRoster', reason: 'страница полка не прочитана' };
    }
    const ss = SpreadsheetApp.getActiveSpreadsheet();
    const currentNicks = members.map(m => m.nick);

    // Снимок конца цикла проверку не проходит: он сознательно несёт
    // до-вычитательный total и записывается в прошлый цикл.
    const stale = cycleOverride === null ? snapshotStaleGate_(ss, members, now, 'runClanSnapshot') : null;
    if (stale) {
      wtPerfFields_({ outcome: 'stalePage' });
      log_('runClanSnapshot: СНИМОК ПРОПУЩЕН — ' + stale + '; ' + snapshotRetrySchedule_(now));
      return { written: false, outcome: 'stalePage', reason: stale };
    }

    // ── CRITICAL: the write itself must never be skipped or half-done ──────
    // If this throws, we want a loud failure — no snapshot is better than a
    // silently-corrupt one. Not wrapped in the try/catch below.
    wtPerfSpan_('snapshotWrite', () => writeToSnapshots_(ss, members, now, cycleOverride));
    wtPerfCount_('snapshotMembersWritten', members.length);

    // Рейтинг и название полка лежат на той же странице, что ростер:
    // запрос уже сделан.
    wtModules_().forEach(function (m) {
      if (!m.onSnapshot) return;
      try { m.onSnapshot(ss); } catch (e) { log_(m.name + '.onSnapshot: ' + e); }
    });
    if (typeof CLAN_PAGE_META_ !== 'undefined' && CLAN_PAGE_META_ && CLAN_PAGE_META_.title &&
        CLAN_PAGE_META_.title !== getConfig_(ss, 'clan_title')) {
      setConfig_(ss, 'clan_title', CLAN_PAGE_META_.title);
    }

    // ── DERIVED: everything past this point reads Snapshots and updates
    // downstream sheets (Alumni, Rename Candidates, Report, Dropdown). If any
    // of these throws, the Snapshot write above is already safely committed —
    // we log the specific failure instead of silently leaving Report/AL/Dropdown
    // stale with no visible error (previously all of this shared one try/catch
    // with the write itself).
    try {
      wtPerfSpan_('snapshotRosterEffects', () => snapshotRosterEffects_(ss, members, now, lock));

      // Пересчёт очков прямо здесь, а не раз в сутки руками. Report он
      // пересобирает сам, поэтому отдельный rebuildReport_ не нужен — иначе
      // отчёт строился бы дважды за прогон.
      //
      // Снимок и пересчёт идут под одним замком: между ними не должно
      // вклиниться ничего, что пишет в Activity Log. Ради этого пересчёт
      // стоит ДО снятия замка, а не после, и в тихом режиме своего замка
      // не берёт — вложенный releaseLock снял бы этот.
      //
      // Плата известна и принята: Points Review перестраивается целиком,
      // и набранный, но не применённый manual_input стирается. Значения
      // применять сразу (🔧 Применить ручные коррекции), а не копить.
      wtPerfSpan_('snapshotPointsReport', () => runPointsRecalculation(true));

      updateDetailDropdown_(ss, currentNicks.slice().sort());
      log_('runClanSnapshot OK: ' + members.length + ' members, cycle ' +
           (cycleOverride !== null ? cycleOverride + ' (forced)' : getCycleNumber(now)));
      return { written: true, outcome: 'ok', reason: '' };
    } catch (derivedErr) {
      wtPerfFields_({ outcome: 'derivedError' });
      // Snapshot is safely written; only downstream processing failed.
      log_('runClanSnapshot: snapshot written OK, but downstream processing FAILED: ' + derivedErr +
           ' | Report/ActivityLog/Dropdown may be stale until next successful run.');
      return { written: true, outcome: 'derivedError', reason: 'пересчёт очков и отчёта не завершён (см. журнал)' };
    }
  } catch (e) {
    wtPerfFields_({ outcome: 'error' });
    log_('runClanSnapshot ERROR (snapshot write or fetch failed): ' + e);
    return { written: false, outcome: 'error', reason: String(e).slice(0, 120) };
  } finally {
    wtPerfSpan_('releaseLock', () => lock.releaseLock());
    wtPerfFields_({ lockHeldMs: Math.max(0, Date.now() - acquired) });
  }
}

// ── Устаревшая страница после границы цикла ─────────────────────────────
// Вычитание приходит в 00:00 UTC, а страница Gaijin показывает его позже, и
// задержка меняется: до декабря 2026 минуты, с 07.12 — больше 44 минут. Снимок
// со старой страницы записал бы ceil прошлого цикла как floor нового, и
// движок выдал бы фантомные очки. Поэтому решают данные, а не часы: на
// обновлённой странице total падает у десятков игроков сразу.
//
// Повторы — до 3 часов: дальше страницу проверяют плановые снимки.
//
// Насколько верить нулю падений, зависит от числа игроков в сравнении. Когда их
// мало, законно может не упасть ни у кого: через 12 часов, до вечерних
// полковых, снимок принимается. Когда их от 20, ноль означает старую
// страницу, и принятый снимок дал бы фантомные очки всему полку; 48 часов —
// только чтобы трекер не встал навсегда, если изменится сама игра.
// По той же причине одно-два падения среди многих — ещё не новая страница:
// на настоящих границах их было не меньше 19.
const SNAP_STALE = {
  RETRY_MIN: 15,
  RETRY_UNTIL_MIN: 180,
  MANY: 20,
  MIN_DROPPED_MANY: 3,
  ACCEPT_AFTER_MIN: 720,
  ACCEPT_AFTER_MANY_MIN: 2880,
  HANDLER: 'runClanSnapshotStaleRetry_',
  PROP: 'SNAP_STALE_PAGE',
  // Предел GAS — 20 триггеров на пользователя. Повтор необязателен, а
  // порции профилей и частая проверка полковых без триггера встанут:
  // последние два места оставляем им.
  TRIGGERS_MAX: 18,
};

// Под замком вызывающего. null — писать как обычно, строка — причина пропуска.
function snapshotStaleGate_(ss, members, now, who) {
  let c;
  // Сбой самой проверки не повод терять снимок.
  try { c = wtPerfSpan_('snapshotFreshness', () => snapshotPageFreshness_(ss, members, now)); }
  catch (e) { log_(who + ': свежесть страницы не проверена: ' + e); return null; }
  if (!c) return null;

  const after = '+' + c.minutes + ' мин после границы цикла ' + c.cycle;
  if (!c.compared) {
    log_(who + ': ' + after + ' — сравнить total не с чем, снимок принят без проверки');
    return null;
  }
  const props = PropertiesService.getScriptProperties();
  let seen = null;
  try { seen = JSON.parse(props.getProperty(SNAP_STALE.PROP) || 'null'); } catch (e) { seen = null; }
  if (!seen || seen.cycle !== c.cycle) seen = null;

  const many = c.compared >= SNAP_STALE.MANY;
  const need = many ? SNAP_STALE.MIN_DROPPED_MANY : 1, fresh = c.dropped >= need;
  const limit = many ? SNAP_STALE.ACCEPT_AFTER_MANY_MIN : SNAP_STALE.ACCEPT_AFTER_MIN;
  const fell = 'total упал у ' + c.dropped + ' из ' + c.compared + (fresh ? '' : ', нужно не меньше ' + need);
  if (!fresh && c.minutes < limit) {
    const next = { cycle: c.cycle, last: c.minutes, count: (seen ? seen.count : 0) + 1 };
    try { props.setProperty(SNAP_STALE.PROP, JSON.stringify(next)); }
    catch (e) { log_(who + ': отметка об устаревшей странице не сохранена: ' + e); }
    if (c.minutes >= SNAP_STALE.ACCEPT_AFTER_MIN) {
      log_(who + ': ⚠️ СТРАНИЦА НЕ ОБНОВЛЯЕТСЯ УЖЕ ' + Math.floor(c.minutes / 60) + ' Ч: очки цикла ' + c.cycle +
           ' не считаются; без подтверждения снимок будет принят через ' + limit / 60 + ' ч после границы');
    }
    return 'страница полка ещё не обновилась (' + after + ', ' + fell + ')';
  }

  wtPerfFields_({ pageFreshAfterMin: fresh ? c.minutes : null, pageStaleLastMin: seen ? seen.last : null });
  // Настоящая задержка лежит между последним устаревшим и первым свежим чтением.
  const before = seen ? 'последнее устаревшее чтение на +' + seen.last + ' мин, пропущено снимков: ' + seen.count
                      : 'устаревших чтений не было';
  log_(who + ': ' + (fresh
    ? 'СТРАНИЦА СВЕЖАЯ, ' + after + ': ' + fell + '; ' + before
    : '⚠️ СНИМОК ПРИНЯТ БЕЗ ПОДТВЕРЖДЕНИЯ, ' + after + ': ' + fell +
      ', ждать дольше ' + limit / 60 + ' ч нельзя; ' + before));
  try { props.deleteProperty(SNAP_STALE.PROP); } catch (e) { /* отметка другого цикла не учитывается */ }
  return null;
}

// null — снимок текущего цикла уже есть. compared — у скольких общих игроков
// total мог упасть, dropped — у скольких упал. Читается только хвост
// рабочего листа: последний снимок в архив не уходит (docs/retention.md §2).
function snapshotPageFreshness_(ss, members, now) {
  const cycle = getCycleNumber(now), startMs = getCycleDates_(cycle).start.getTime();
  const out = { cycle: cycle, minutes: Math.floor((now.getTime() - startMs) / 60000), compared: 0, dropped: 0 };
  const sh = ss.getSheetByName(SHEETS.SNAPSHOTS), lr = sh.getLastRow();
  if (lr <= 1) return out;
  if (snapshotLastCycle_(sh) >= cycle) return null;

  // Снимок конца цикла, уехавший за полночь, базой быть не может: он мог
  // застать уже обновлённую страницу, и падения относительно него не будет.
  // Хвост растёт, пока перед базой не покажется предыдущий снимок: по обрезку
  // базы свежая страница сошла бы за старую — в него могли не попасть упавшие.
  let rows = [], lastTs = '';
  for (let n = members.length * 2 + 50; ; n *= 2) {
    const take = Math.min(n, lr - 1);
    const tail = sh.getRange(lr - take + 1, 1, take, SC_COLS).getValues();
    if (tail.some(r => parseInt(r[SC.CYCLE]) >= cycle)) return null;
    rows = tail.filter(r => { const t = parseSnapTs_(r[SC.TS]); return t && t.getTime() < startMs; });
    if (rows.length) lastTs = tsToStr_(rows[rows.length - 1][SC.TS]);
    if (take === lr - 1 || (rows.length && tsToStr_(rows[0][SC.TS]) !== lastTs)) break;
  }
  // Пропущен целый цикл — падение могло случиться на прошлой границе.
  if (!rows.length || parseInt(rows[rows.length - 1][SC.CYCLE]) !== cycle - 1) return out;

  const base = Object.create(null);
  rows.forEach(r => { if (tsToStr_(r[SC.TS]) === lastTs) base[String(r[SC.NICK])] = r; });
  members.forEach(m => {
    const r = base[String(m.nick)], was = r ? parseInt(r[SC.TOTAL]) || 0 : 0;
    if (!was) return;
    const total = parseInt(m.totalActivity) || 0;
    // Уход обнуляет total: падение у вернувшегося говорит о нём, а не о странице.
    const joinWas = joinDateMs_(r[SC.JOIN]), joinNow = joinDateMs_(m.joinDate);
    if (joinWas !== null && joinNow !== null ? joinNow > joinWas : total === 0) return;
    out.compared++;
    if (total < was) out.dropped++;
  });
  return out;
}

function snapshotLastCycle_(sh) {
  const lr = sh.getLastRow();
  return lr > 1 ? parseInt(sh.getRange(lr, SC.CYCLE + 1).getValue()) || 0 : 0;
}

// Ставит единственный повтор вместо прежнего. Ошибка триггера только
// журналируется: страницу проверит следующий плановый снимок.
function snapshotRetrySchedule_(now) {
  const minutes = (now.getTime() - getCycleDates_(getCycleNumber(now)).start.getTime()) / 60000;
  if (minutes + SNAP_STALE.RETRY_MIN > SNAP_STALE.RETRY_UNTIL_MIN) return 'повторов больше нет, проверит плановый снимок';
  try {
    if (snapshotRetryClear_() >= SNAP_STALE.TRIGGERS_MAX) return 'повтор не поставлен: мало свободных триггеров';
    ScriptApp.newTrigger(SNAP_STALE.HANDLER).timeBased().after(SNAP_STALE.RETRY_MIN * 60000).create();
    return 'повтор через ' + SNAP_STALE.RETRY_MIN + ' мин';
  } catch (e) { return 'повтор не поставлен: ' + e; }
}

// Сработавший разовый триггер GAS сам не удаляет. Возвращает, сколько
// триггеров осталось.
function snapshotRetryClear_() {
  const all = ScriptApp.getProjectTriggers();
  const own = all.filter(t => t.getHandlerFunction() === SNAP_STALE.HANDLER);
  own.forEach(t => ScriptApp.deleteTrigger(t));
  return all.length - own.length;
}

// Цель разового триггера. Объект события, который GAS передаёт первым
// аргументом, в снимок не уходит.
function runClanSnapshotStaleRetry_() {
  return wtPerfRun_('runClanSnapshotStaleRetry_', runClanSnapshotStaleRetryMeasured_);
}

function runClanSnapshotStaleRetryMeasured_() {
  try { snapshotRetryClear_(); }
  catch (e) { log_('runClanSnapshotStaleRetry_: триггер не убран: ' + e); }
  const now = new Date();
  let failed = '';
  try {
    // Свежий снимок уже сделал плановый запуск: лишний пересчёт стёр бы
    // набранный, но не применённый manual_input.
    const sh = SpreadsheetApp.getActiveSpreadsheet().getSheetByName(SHEETS.SNAPSHOTS);
    if (snapshotLastCycle_(sh) >= getCycleNumber(now)) {
      wtPerfFields_({ outcome: 'retryNotNeeded' });
      log_('runClanSnapshotStaleRetry_: снимок текущего цикла уже есть, повтор не нужен');
      return;
    }
    const r = runClanSnapshot();
    if (!r.written && r.outcome !== 'stalePage') failed = r.reason;
  } catch (e) {
    wtPerfFields_({ outcome: 'error' });
    failed = String(e);
  }
  // Свой триггер уже удалён: занятый замок, сбой страницы или листа не должны
  // оборвать цепочку повторов.
  if (failed) log_('runClanSnapshotStaleRetry_: ' + failed + '; ' + snapshotRetrySchedule_(now));
}

// Последствия нового снимка для состава: уходы, переименования, last_seen,
// строки Activity Log новичков. Общие для полного и лёгкого снимка.
function snapshotRosterEffects_(ss, members, now, lock) {
  const currentNicks = members.map(m => m.nick);
  const hot = wtPerfSpan_('snapshotRosterHotRead', () => snapshotArchiveHotRows_(ss));
  // Roster diff (after write — matches original indexing) feeds BOTH
  // Alumni detection AND rename-candidate detection (Block 4.1) from a
  // single snapshot read instead of two.
  const diff = wtPerfSpan_('snapshotRosterDiff', () => diffRoster_(ss, currentNicks, hot));
  const renamed = applyInClanRenames_(ss, diff, members);
  // Type A меняет сами снимки. Такой путь перечитывает лист; обычный
  // использует одну выборку для состава, ухода и сигнала активности.
  const unchangedHot = renamed.length ? undefined : hot;
  detectAlumni_(ss, diff.departed, diff.prevTs, now, unchangedHot, lock);

  if (diff.departed.length && diff.arrived.length) {
    const departedNicks = diff.departed.map(r => r[SC.NICK]);
    const candidates = detectRenameCandidates_(departedNicks, diff.arrived);
    if (candidates.length) recordRenameCandidates_(ss, candidates);
  }

  // Signal 1: update last_seen for players whose total_activity changed
  wtPerfSpan_('snapshotLastSeen', () => updateLastSeenFromTotal_(ss, members, now, unchangedHot));

  // Новичок получает строку Activity Log СЕЙЧАС, а не через цикл, когда
  // дойдёт профиль-скан. Без строки его не видит ни движок очков, ни
  // проход по реплеям: последний читает бои и молча их выбрасывает,
  // потому что писать некуда.
  ensureActivityLogRows_(ss, currentNicks);
}

// Лёгкий снимок — для частого чтения рейтингов модулями (во время
// полковых). Та же запись в Snapshots и те же последствия для состава, но
// без пересчёта очков: пересчёт перестраивает Points Review и стирает
// набранный, но не применённый manual_input, а раз в 10 минут вечером это
// недопустимо. Очки и Report подхватит следующий обычный снимок.
// Замок короткий: занят — пропуск, модуль спросит в следующий раз.
// Снимок, где не изменилось ничего (состав, total, рейтинги), не пишется.
// Возвращает { ok, written, ts, ratings: {ник: рейтинг}, clanRating, reason }.
function runClanSnapshotLight_() {
  const now = new Date();
  // Первые полчаса после границы страница почти наверняка старая: не тратим
  // запрос. Дальше решает сравнение total (snapshotStaleGate_).
  if (now.getUTCHours() * 60 + now.getUTCMinutes() < 30 && isCycleBoundaryDay_(now)) {
    return { ok: false, reason: 'окно задержки после границы цикла' };
  }
  const lock = LockService.getScriptLock();
  if (!wtPerfSpan_('snapshotLightLock', () => lock.tryLock(10000))) {
    wtPerfCount_('snapshotLightLockBusy');
    return { ok: false, reason: 'замок занят' };
  }
  try {
    const members = wtPerfSpan_('snapshotClanPage', fetchClanPage_);
    if (!validateMembers_(members)) return { ok: false, reason: 'страница полка не прочитана',
      sourceResult: { ok: false, httpStatus: CLAN_PAGE_RESULT_ && CLAN_PAGE_RESULT_.httpStatus || 0,
        reason: CLAN_PAGE_RESULT_ && CLAN_PAGE_RESULT_.reason || 'ростер не распознан' } };
    const ss = SpreadsheetApp.getActiveSpreadsheet();
    // Повтор не ставим: модуль и так спросит снова на следующей проверке.
    const stale = snapshotStaleGate_(ss, members, now, 'runClanSnapshotLight_');
    if (stale) {
      wtPerfCount_('snapshotLightStalePage');
      log_('runClanSnapshotLight_: СНИМОК ПРОПУЩЕН — ' + stale);
      return { ok: false, reason: stale };
    }
    const ratings = {};
    members.forEach(m => { ratings[m.nick] = parseInt(m.clanRating) || 0; });
    const clanRating = (typeof CLAN_PAGE_META_ !== 'undefined' && CLAN_PAGE_META_) ? CLAN_PAGE_META_.rating : null;
    const out = { ok: true, written: false, ts: now, ratings: ratings, clanRating: clanRating };

    if (wtPerfSpan_('snapshotCompare', () => snapshotUnchanged_(ss, members))) {
      wtPerfCount_('snapshotLightUnchanged');
      return out;
    }
    wtPerfSpan_('snapshotWrite', () => writeToSnapshots_(ss, members, now));
    wtPerfCount_('snapshotMembersWritten', members.length);
    out.written = true;
    wtModules_().forEach(function (m) {
      if (!m.onSnapshot) return;
      try { m.onSnapshot(ss); } catch (e) { log_(m.name + '.onSnapshot: ' + e); }
    });
    try { wtPerfSpan_('snapshotRosterEffects', () => snapshotRosterEffects_(ss, members, now, lock)); }
    catch (e) { log_('runClanSnapshotLight_: снимок записан, но разбор состава упал: ' + e); }
    log_('runClanSnapshotLight_: ' + members.length + ' members, без пересчёта очков');
    return out;
  } catch (e) {
    log_('runClanSnapshotLight_ ERROR: ' + e);
    return { ok: false, reason: String(e).slice(0, 120) };
  } finally {
    wtPerfSpan_('releaseLock', () => lock.releaseLock());
  }
}

// Тот же состав с теми же total и рейтингами, что в последнем снимке.
// Последний снимок — в конце листа (хронологический порядок — инвариант),
// поэтому читается только хвост.
function snapshotUnchanged_(ss, members) {
  const sh = ss.getSheetByName(SHEETS.SNAPSHOTS);
  const lr = sh.getLastRow();
  if (lr <= 1) return false;
  const n = Math.min(lr - 1, members.length + 50);
  const tail = sh.getRange(lr - n + 1, 1, n, SC_COLS).getValues();
  const lastTs = tsToStr_(tail[tail.length - 1][SC.TS]);
  const last = {};
  tail.forEach(r => { if (tsToStr_(r[SC.TS]) === lastTs) last[r[SC.NICK]] = r; });
  if (Object.keys(last).length !== members.length) return false;
  return members.every(m => {
    const r = last[m.nick];
    return r && String(r[SC.TOTAL]) === String(m.totalActivity) &&
      (parseInt(r[SC.RATING]) || 0) === (parseInt(m.clanRating) || 0);
  });
}

/**
 * Daily trigger entry point (06:00 UTC).
 * Detects cycle shift, saves batch state, spawns runProfileFetchBatch trigger.
 * Does NOT do the actual fetching — split across multiple 5-min batches
 * to stay within GAS's 6-minute execution limit.
 */
function takeBaselineSnapshot() {
  const ui = SpreadsheetApp.getUi();
  const lock = LockService.getScriptLock();
  if (!lock.tryLock(10000)) {
    ui.alert('Трекер занят. Повторите создание снимка.');
    return;
  }
  const now = new Date();
  let members, valid;
  try {
    members = fetchClanPage_();
    valid = validateMembers_(members);
    if (valid) writeToSnapshots_(SpreadsheetApp.getActiveSpreadsheet(), members, now);
  } finally {
    try { SpreadsheetApp.flush(); } finally { lock.releaseLock(); }
  }
  if (!valid) {
    ui.alert('❌ Не удалось получить данные. Попробуйте ещё раз.');
    return;
  }
  ui.alert(
    '✅ Baseline snapshot: ' + members.length + ' игроков\n' +
    'Цикл: ' + getCycleNumber(now) + '\n' +
    'Время: ' + now.toISOString().substring(0,16) + ' UTC\n\n' +
    '⚠️ Теперь запустите "👤 Init: запустить скан профилей" для заполнения Activity Log.'
  );
}

function rebuildReportManual() {
  rebuildReport_(SpreadsheetApp.getActiveSpreadsheet());
  SpreadsheetApp.getUi().alert('✅ Отчёт обновлён');
}

// ╔══════════════════════════════════════╗
// ║            INIT SCAN                ║
// ╚══════════════════════════════════════╝

// Start batched init scan of all player profiles.
// Processes CONFIG.INIT_BATCH_SIZE players per run.
// Creates a trigger that fires every 5 minutes until all done.
// Safe for 119+ players: ~30 per batch × 4 batches = done in ~20 min.
function writeToSnapshots_(ss, members, now, cycleOverride) {
  const sheet  = ss.getSheetByName(SHEETS.SNAPSHOTS);
  const tsStr  = now.toISOString();

  // cycle_number присваивается по НАМЕРЕНИЮ вызывающего, если оно задано.
  // Раньше он всегда брался с часов — и снимок конца цикла, уехавший за
  // полночь, получал номер СЛЕДУЮЩЕГО цикла, становясь его «первым»
  // снимком с до-вычитательным значением. Именно такие строки удалялись
  // вручную (00:06 в цикле 4, 00:15 в цикле 1).
  // timestamp_utc остаётся реальным временем съёма — от него зависит
  // хронологическая сортировка листа.
  const cycNum = (typeof cycleOverride === 'number' && isFinite(cycleOverride))
    ? cycleOverride
    : getCycleNumber(now);

  const lastRow = sheet.getLastRow();
  if (lastRow > 1) {
    const lastTs = sheet.getRange(lastRow, SC.TS + 1).getValue();
    if (tsToStr_(lastTs) === tsStr) {
      log_('writeToSnapshots_: duplicate ts, skip');
      return;
    }
  }

  const rows = members.map(m => [
    tsStr, cycNum, m.nick, m.totalActivity, m.role, m.joinDate, m.clanRating
  ]);

  ensureSnapshotRows_(sheet, lastRow + rows.length);
  sheet.getRange(lastRow + 1, 1, rows.length, rows[0].length).setValues(rows);
  log_('writeToSnapshots_: +' + rows.length + ' rows, cycle ' + cycNum);
  clanRatingRemember_(tsStr);
}

// Рейтинг полка со страницы этого снимка. Нужен и при пересборке Report позже, а
// sqb_clan_rating в Config ведёт только модуль «Полковые» и без него устаревает.
function clanRatingRemember_(tsStr) {
  if (typeof CLAN_PAGE_META_ === 'undefined' || !CLAN_PAGE_META_ || CLAN_PAGE_META_.rating === null || CLAN_PAGE_META_.rating === undefined) return;
  try { PropertiesService.getScriptProperties().setProperty('WT_CLAN_RATING', JSON.stringify({ ts: tsStr, rating: CLAN_PAGE_META_.rating })); }
  catch (e) { log_('clanRatingRemember_: ' + e); }
}

function ensureSnapshotRows_(sheet, needed) {
  const available = sheet.getMaxRows();
  if (needed > available) sheet.insertRowsAfter(available, needed - available);
}

// ╔══════════════════════════════════════╗
// ║   ACTIVITY LOG  (update in-place)   ║
// ╚══════════════════════════════════════╝

// One-time migration: brings any older Activity Log schema up to the current
// layout, one step at a time (id → specialization → replay columns).
// Idempotent — each step detects via header text before acting, so it's safe
// to call on every touch of the sheet regardless of which version a given
// spreadsheet is currently on.
function migrateActivityLogSchema_(ss) {
  const sh = ss.getSheetByName(SHEETS.ACTIVITY_LOG);
  if (!sh || sh.getLastRow() === 0) return;

  const lr = sh.getLastRow();
  // Лист шириной в прежнюю схему: getRange за его краем бросает исключение.
  const width = sh.getMaxColumns();
  if (width < AL_COLS) sh.insertColumnsAfter(width, AL_COLS - width);
  // Обычный путь не должен делать отдельный запрос за каждым заголовком.
  // При вставке id сдвигаем и прочитанный массив: старые схемы мигрируют
  // теми же шагами, а следующий вызов снова проверит фактический лист.
  const headers = sh.getRange(1, 1, 1, AL_COLS).getValues()[0];

  // Each column's name is checked at its OWN fixed position (AL layout), not
  // as "is the LAST column named X?": once a later column is appended, X is
  // no longer last, and that check re-appends X (plus everything after it)
  // on every call — duplicates grew 3 → 10 copies. The position check is
  // idempotent regardless of call count.
  if (headers[AL.ID] !== 'id') {
    sh.insertColumnAfter(1);
    headers.splice(AL.ID, 0, 'id');
    if (lr > 1) {
      const nicks = sh.getRange(2, 1, lr-1, 1).getValues().map(r => r[0]);
      const map   = getUidMap_();
      sh.getRange(2, 2, lr-1, 1).setValues(nicks.map(n => [map[n] || '']));
    }
    sh.getRange(1, AL.ID + 1).setValue('id');
    log_('migrateActivityLogSchema_: id column inserted');
  }

  if (headers[AL.SPEC] !== 'specialization (~3ц)') {
    sh.getRange(1, AL.SPEC + 1).setValue('specialization (~3ц)');
    log_('migrateActivityLogSchema_: specialization column set at position ' + (AL.SPEC+1));
  }

  if (headers[AL.LAST_REPLAY_ID] !== 'last_replay_id') {
    sh.getRange(1, AL.LAST_REPLAY_ID + 1).setValue('last_replay_id');
    log_('migrateActivityLogSchema_: last_replay_id column set at position ' + (AL.LAST_REPLAY_ID+1));
  }

  if (headers[AL.REPLAY_BATTLES] !== 'battles_by_cycle (~5ц)') {
    sh.getRange(1, AL.REPLAY_BATTLES + 1).setValue('battles_by_cycle (~5ц)');
    sh.getRange(2, AL.REPLAY_BATTLES + 1, Math.max(1, lr-1), 1).setNumberFormat('@');
    log_('migrateActivityLogSchema_: battles_by_cycle column set at position ' + (AL.REPLAY_BATTLES+1));
  }

  // v3: gap column at index 13 (placeholder so old rows don't shift)
  if (sh.getLastColumn() < AL.POINTS_HISTORY + 1) {
    sh.getRange(1, 14).setValue('(gap)');
  }

  if (headers[AL.POINTS_HISTORY] !== 'points_by_cycle (~10ц)') {
    sh.getRange(1, AL.POINTS_HISTORY + 1).setValue('points_by_cycle (~10ц)');
    if (lr > 1) sh.getRange(2, AL.POINTS_HISTORY + 1, lr-1, 1).setNumberFormat('@');
    log_('migrateActivityLogSchema_: points_by_cycle column set');
  }

  if (headers[AL.POINTS_LIFETIME] !== 'points_lifetime') {
    sh.getRange(1, AL.POINTS_LIFETIME + 1).setValue('points_lifetime');
    log_('migrateActivityLogSchema_: points_lifetime column set');
  }

  if (headers[AL.LAST_PROC_CYCLE] !== 'last_proc_cycle') {
    sh.getRange(1, AL.LAST_PROC_CYCLE + 1).setValue('last_proc_cycle');
    log_('migrateActivityLogSchema_: last_proc_cycle column set');
  }

  if (headers[AL.LAST_PROC_TOTAL] !== 'last_proc_total') {
    sh.getRange(1, AL.LAST_PROC_TOTAL + 1).setValue('last_proc_total');
    log_('migrateActivityLogSchema_: last_proc_total column set');
  }

  if (headers[AL.POINTS_STATUS] !== 'points_status') {
    sh.getRange(1, AL.POINTS_STATUS + 1).setValue('points_status');
    log_('migrateActivityLogSchema_: points_status column set');
  }

  if (headers[AL.POINTS_CYCLE_STATUS] !== 'points_cycle_status') {
    sh.getRange(1, AL.POINTS_CYCLE_STATUS + 1).setValue('points_cycle_status');
    if (lr > 1) {
      sh.getRange(2, AL.POINTS_CYCLE_STATUS + 1, lr-1, 1).setNumberFormat('@');
      // Sanitize any existing points_history that may contain _status NaN garbage
      const histCol = sh.getRange(2, AL.POINTS_HISTORY + 1, lr-1, 1).getValues();
      const cleaned = histCol.map(r => [sanitizePointsHistory_(r[0])]);
      sh.getRange(2, AL.POINTS_HISTORY + 1, lr-1, 1).setNumberFormat('@').setValues(cleaned);
    }
    log_('migrateActivityLogSchema_: points_cycle_status column set (+ history sanitized)');
  }

  // anchor + lifetime columns
  [
    { idx: AL.START_CYCLE,     name: 'start_cycle'     },
    { idx: AL.INITIAL_TOTAL,   name: 'initial_total'   },
    { idx: AL.CYCLES_LIFETIME, name: 'cycles_lifetime' },
  ].forEach(col => {
    const cur = headers[col.idx] || '';
    if (cur !== col.name) {
      sh.getRange(1, col.idx + 1).setValue(col.name);
      if (lr > 1) sh.getRange(2, col.idx + 1, lr-1, 1).setValue(0);
      log_('migrateActivityLogSchema_: v3.0.4 added ' + col.name);
    }
  });

  // vacation flag — officer-set, excludes from kick list
  {
    const cur = headers[AL.ON_VACATION] || '';
    if (cur !== 'on_vacation') {
      sh.getRange(1, AL.ON_VACATION + 1).setValue('on_vacation');
      if (lr > 1) sh.getRange(2, AL.ON_VACATION + 1, lr-1, 1).setValue(false);
      log_('migrateActivityLogSchema_: v3.0.21 added on_vacation');
    }
  }

  [[AL.ALT_OF, 'alt_of (UID хозяина)'], [AL.NOTE, 'note']].forEach(col => {
    if (headers[col[0]] === col[1]) return;
    sh.getRange(1, col[0] + 1).setValue(col[1]);
    sh.getRange(2, col[0] + 1, Math.max(1, sh.getMaxRows() - 1), 1).setNumberFormat('@');
    log_('migrateActivityLogSchema_: added ' + col[1]);
  });
}

// Signal 1 for last_seen: runs after every Snapshots write.
// If a player's total_activity changed vs. the previous snapshot →
// they logged in to receive a cycle credit → candidate last_seen = now.
// This is a coarse upper-bound (login could've happened any time between
// snapshots) — merged against Signal 2 (Replay API, exact) via mergeLastSeen_,
// keeping whichever timestamp is more recent.
function updateLastSeenFromTotal_(ss, currentMembers, now, hotRows) {
  // Миграция без своего замка: единственный вызов — из runClanSnapshot,
  // который уже держит скриптовый замок. Замок в GAS один на скрипт:
  // повторный tryLock в том же выполнении проходит сразу, а releaseLock
  // снимает его целиком, вместе с замком снимка. Раньше здесь стоял
  // такой «защитный» замок, и снимок терял защиту на 20-й секунде — батчи
  // Replay шли параллельно с пересчётом.
  // Под замком миграция нужна: две параллельные уже дублировали колонки
  // заголовка (last_replay_id / battles_by_cycle / specialization втрое).
  migrateActivityLogSchema_(ss);

  const snapSh = ss.getSheetByName(SHEETS.SNAPSHOTS);
  const alogSh = ss.getSheetByName(SHEETS.ACTIVITY_LOG);
  const tsStr  = fmtTs_(now);

  const snapLR = snapSh.getLastRow();
  if (snapLR <= 2) return; // need at least 2 data rows

  // Read TS + CYCLE + NICK + TOTAL columns
  const allRows = hotRows === undefined ? snapSh.getRange(2, 1, snapLR-1, 4).getValues() : hotRows;

  // Get all unique timestamps, find the previous one.
  // Sort explicitly — ISO 8601 strings sort lexicographically = chronologically.
  // Set() only preserves insertion (physical row) order, which is NOT
  // guaranteed to be chronological (e.g. after a manual backup-recovery
  // append puts older-dated rows physically after newer ones).
  const allTs = [...new Set(allRows.map(r => tsToStr_(r[SC.TS])))].sort();
  if (allTs.length < 2) return;
  const prevTs = allTs[allTs.length - 2];

  // Build nick → {total, cycle} map from PREVIOUS snapshot
  const prevState = {};
  allRows.filter(r => tsToStr_(r[SC.TS]) === prevTs)
         .forEach(r => { prevState[r[SC.NICK]] = { total: parseInt(r[SC.TOTAL])||0, cycle: r[SC.CYCLE] }; });

  const nowCycle = getCycleNumber(now);

  // Load Activity Log once for anchor/history lookup (needed for peek-exit below)
  const alogLR = alogSh.getLastRow();
  if (alogLR <= 1) return;
  const alogData = alogSh.getRange(2, 1, alogLR-1, AL_COLS).getValues();
  const alogByNick = {};
  alogData.forEach((r, i) => { alogByNick[r[AL.NICK]] = { row: r, idx: i }; });

  // Find players who genuinely earned points this transition.
  // A raw rise (cur > prev) always proves play — expiry alone cannot increase
  // the counter. But a raw fall or no-change does NOT prove absence: expiry
  // (automatic, no login needed) can co-occur with real earnings and mask
  // them, e.g. -360 expiry + 180 earned = -180 raw delta, even though the
  // player played. So for cur <= prev we peek at what SHOULD be expiring this
  // cycle boundary (та же оконная арифметика: выпадает points[C-11]) and net it out
  // before concluding "no activity".
  const changed = currentMembers.filter(m => {
    const prev = prevState[m.nick];
    if (!prev) return false;
    const cur = parseInt(m.totalActivity) || 0;

    if (cur > prev.total) return true; // definite rise = definite play

    // Only worth peeking if we've actually crossed a cycle boundary since the
    // last snapshot — within the same cycle, expiry hasn't fired yet, so a
    // fall/no-change here really does mean no activity.
    if (nowCycle <= prev.cycle) return false;

    const alEntry = alogByNick[m.nick];
    if (!alEntry) return false;
    const startCycle   = parseInt(alEntry.row[AL.START_CYCLE])   || 0;
    const initialTotal = parseInt(alEntry.row[AL.INITIAL_TOTAL]) || 0;
    const history      = decodePointsHistory_(alEntry.row[AL.POINTS_HISTORY]);

    const exitCycle = nowCycle - 12;
    // ВАЖНАЯ АСИММЕТРИЯ (против расчёта ОЧКОВ): здесь, для оценки ухода,
    // anchor (exitCycle===startCycle) legitimately contributes initialTotal
    // as exitingPoints — that's our best available estimate, and if it's
    // wrong the sanity clamp catches it as PS_CONFLICT for manual review.
    // For ONLINE-DETECTION there is no such review step — a false "seen"
    // here silently hides a genuinely inactive player with zero visibility.
    // So here we deliberately do NOT trust the anchor assumption: only Zone
    // 3 (history[exitCycle], actually computed from real tracked snapshots)
    // counts as verified evidence that something was expiring. Confirmed bug:
    // two players both showed AL.SEEN stamped exactly at
    // a cycle boundary despite a fully flat total (real inactivity) — their
    // exitCycle happened to land exactly on their own startCycle that cycle,
    // and initialTotal alone was enough to flip a zero raw delta positive.
    let peekExit = 0;
    if (exitCycle > startCycle) peekExit = history[exitCycle] || 0;

    const rawDelta = cur - prev.total;
    return (rawDelta + peekExit) > 0; // net of expiry — real earnings this cycle
  });
  if (!changed.length) return;

  changed.forEach(m => {
    const idx = alogData.findIndex(r => r[AL.NICK] === m.nick);
    if (idx >= 0) {
      const existing = alogData[idx][AL.SEEN];
      const merged   = mergeLastSeen_(existing, tsStr);
      if (merged !== existing) {
        alogSh.getRange(idx + 2, AL.SEEN + 1).setValue(merged);
        log_('last_seen (total Δ): ' + m.nick + ' ' + prevState[m.nick].total + '→' + m.totalActivity);
      }
    }
  });
}

// ╔══════════════════════════════════════╗
// ║        ALUMNI  (append-only)        ║
// ╚══════════════════════════════════════╝

// One-time migration: old Alumni schema (8 cols, no id) → new schema (9 cols,
// id inserted right after nick). Idempotent — detects via header row B1.
// Existing rows get an explicitly EMPTY id (backward compatibility, per spec).
// Called defensively from detectAlumni_ so it self-heals even if the user
// doesn't re-run setup() after updating the code.
// Two-step self-healing migration for the Alumni sheet.
// Step 1 (v2): insert 'id' column after nick if missing.
// Step 2 (v3): append 'left_cycle' column if missing.
// Idempotent — safe to call repeatedly.
function migrateAlumniSchema_(ss) {
  const sh = ss.getSheetByName(SHEETS.ALUMNI);
  if (!sh || sh.getLastRow() === 0) return;

  const ncols  = sh.getLastColumn();
  const header = sh.getRange(1, 1, 1, Math.min(10, ncols)).getValues()[0];

  // Step 1: v2 migration — insert 'id' column after nick
  if (header[1] !== 'id') {
    const lr = sh.getLastRow();
    sh.insertColumnAfter(1);
    if (lr > 1) sh.getRange(2, 2, lr-1, 1).setValue('');
    sh.getRange('B1').setValue('id');
    log_('migrateAlumniSchema_: migrated to v2 (id column inserted)');
    // Re-read header for step 2 check
    header.splice(1, 0, 'id');
  }

  // Step 2: v3 migration — append 'left_cycle' column if missing
  const lastCol = sh.getLastColumn();
  const lastHeader = sh.getRange(1, lastCol, 1, 1).getValue();
  if (lastHeader !== 'left_cycle') {
    sh.getRange(1, lastCol + 1).setValue('left_cycle');
    // Existing rows: leave left_cycle blank — getPurgeableAlumniNicks_ will
    // fall back to exit_date for old rows.
    log_('migrateAlumniSchema_: migrated to v3 (left_cycle column appended, col ' + (lastCol+1) + ')');
  }
}

// Compare current roster to the previous snapshot's roster.
// Called AFTER writeToSnapshots_ — mirrors the original indexing (the newly-
// written snapshot is now "latest", the one before it is "previous").
// Feeds BOTH detectAlumni_ (departed) and rename detection (departed+arrived).
function diffRoster_(ss, currentNicks, hotRows) {
  const snapSh = ss.getSheetByName(SHEETS.SNAPSHOTS);
  const lr = snapSh.getLastRow();
  if (lr <= 1) return { departed: [], arrived: [], prevTs: null };

  const data = hotRows === undefined ? snapSh.getRange(2, 1, lr-1, 7).getValues() : hotRows;
  // Sort explicitly — see updateLastSeenFromTotal_ for why Set insertion
  // order alone isn't safe (broken by the backup-recovery append incident).
  const timestamps = [...new Set(data.map(r => tsToStr_(r[SC.TS])))].sort();
  if (timestamps.length < 2) return { departed: [], arrived: [], prevTs: null };

  const prevTs   = timestamps[timestamps.length - 2];
  const prevRows = data.filter(r => tsToStr_(r[SC.TS]) === prevTs);
  const prevNicks = new Set(prevRows.map(r => r[SC.NICK]));
  const curSet    = new Set(currentNicks);

  const departed = prevRows.filter(r => !curSet.has(r[SC.NICK]));
  const arrived  = currentNicks.filter(n => !prevNicks.has(n));

  const lastTs = timestamps[timestamps.length - 1];
  const seen = new Set();
  data.forEach(r => { if (tsToStr_(r[SC.TS]) !== lastTs) seen.add(r[SC.NICK]); });

  return { departed, arrived, prevTs, seen };
}

// Переименование внутри клана видно по самому снимку: пришедший ник со
// старой датой вступления. Новичок вступает в день прихода, вернувшийся
// получает новую дату; старую дату приносит только смена ника. UID тут не
// помощник: у нового ника его не будет до первого боя (28.09: игрок после
// принудительной смены ника висел новичком с 3960 «из ниоткуда»).
// Защиты:
//   • дата вступления раньше дня прошлого снимка (минус сутки на часовые
//     пояса Gaijin) — иначе ушедший в день вступления новичок сошёлся бы с
//     пришедшим в тот же день;
//   • нового ника не было ни в одном прежнем снимке — ранние неполные
//     ростеры давали «ушёл один ник, пришёл другой» с одной датой;
//   • тотал нового не меньше: между снимками он мог сыграть, а уход обнулил бы;
//   • пара одна в обе стороны — иначе не угадываем.
// Не пойманное здесь ловит UID после боя (rememberUid_, Type B).
function findInClanRenames_(diff, members, ss) {
  if (!diff.departed.length || !diff.arrived.length || !diff.prevTs) return [];
  const prevDay = new Date(diff.prevTs);
  const cutoff = Date.UTC(prevDay.getUTCFullYear(), prevDay.getUTCMonth(), prevDay.getUTCDate()) - 86400000;

  const byNick = {};
  members.forEach(m => { byNick[m.nick] = m; });
  const fresh = diff.arrived.filter(n => byNick[n] && !diff.seen.has(n));

  const candidates = diff.departed.map(r => {
    const join = joinDateMs_(r[SC.JOIN]);
    if (join === null || join >= cutoff) return [];
    const total = Number(r[SC.TOTAL]) || 0;
    return fresh.filter(n => joinDateMs_(byNick[n].joinDate) === join &&
                             (Number(byNick[n].totalActivity) || 0) >= total);
  });
  const possible = [...new Set(candidates.flat())];
  if (!possible.length) return [];
  const seen = new Set();
  if (ss && snapshotArchiveConfigured_()) {
    snapshotArchiveRows_(ss, { nicks: possible, toMs: snapshotArchiveTsMs_(diff.prevTs) })
      .forEach(r => seen.add(r[SC.NICK]));
  }
  const pairs = [];
  candidates.forEach((hits, i) => {
    const newNicks = hits.filter(n => !seen.has(n));
    if (newNicks.length === 1) pairs.push({ oldNick: diff.departed[i][SC.NICK], newNick: newNicks[0] });
  });
  const taken = {};
  pairs.forEach(p => { taken[p.newNick] = (taken[p.newNick] || 0) + 1; });
  return pairs.filter(p => taken[p.newNick] === 1);
}

// Применяет переименования по снимку сразу, до detectAlumni_: старый ник ещё
// не ушёл в Alumni, строка Activity Log одна — это Type A, история переезжает
// целиком. Офицер не нужен: в отличие от UID (куки, реплеи), дата вступления
// приходит со страницы полка и ошибиться не может. Пары убираются из diff —
// игрок не попадает ни в Alumni, ни в 🆕. В 🔀 Rename Candidates — строка
// `applied` для истории.
function applyInClanRenames_(ss, diff, members) {
  const pairs = findInClanRenames_(diff, members, ss);
  if (!pairs.length) return [];
  const map = getUidMap_();
  pairs.forEach(p => {
    const uid = map[p.oldNick] || '';
    // Если архив недоступен при записи, офицер сможет повторить перенос:
    // следующий снимок уже не увидит этот переход ростера.
    const row = recordRenameCandidates_(ss, [{
      oldNick: p.oldNick, newNick: p.newNick, uid: uid, status: 'pending',
      note: 'Type A (снимок: дата вступления)',
    }]);
    if (snapshotArchiveConfigured_()) SpreadsheetApp.flush();
    renameNickEverywhere_(ss, p.oldNick, p.newNick);
    ss.getSheetByName('🔀 Rename Candidates').getRange(row, 6).setValue('applied');
    log_('applyInClanRenames_: ' + p.oldNick + ' → ' + p.newNick + (uid ? ' (UID ' + uid + ')' : ''));
  });
  const oldSet = new Set(pairs.map(p => p.oldNick)), newSet = new Set(pairs.map(p => p.newNick));
  diff.departed = diff.departed.filter(r => !oldSet.has(r[SC.NICK]));
  diff.arrived  = diff.arrived.filter(n => !newSet.has(n));
  return pairs;
}

function detectAlumni_(ss, departedRows, prevTs, now, hotRows, lock) {
  migrateAlumniSchema_(ss); // self-heal — cheap no-op once already migrated
  if (!departedRows.length) return;

  const alumSh = ss.getSheetByName(SHEETS.ALUMNI);
  const alumLR = alumSh.getLastRow();
  // Уход — это пара «ник + последний снимок, где он был». Один ник может
  // уходить много раз, и каждый уход нужен: правило возврата смотрит на
  // последний. Пропускаем только повтор того же самого ухода.
  const existingAlum = new Set();
  if (alumLR > 1) {
    const w = Math.max(AA.LAST_TS + 1, 1);
    alumSh.getRange(2, 1, alumLR - 1, Math.min(w, alumSh.getLastColumn())).getValues()
      .forEach(r => existingAlum.add(r[AA.NICK] + '|' + tsToStr_(r[AA.LAST_TS])));
  }

  const departing = departedRows.filter(r => !existingAlum.has(r[SC.NICK] + '|' + tsToStr_(prevTs)));
  if (!departing.length) return;
  const snapsByNick = snapshotsByNick_(snapshotHistoryRows_(ss, { nicks: departing.map(r => r[SC.NICK]) }, hotRows, lock));

  const newAlum = [];
  departing.forEach(row => {
    const nick = row[SC.NICK];
    const acts     = calcDeltas_(snapsByNick[nick]);
    const avgCycle = acts.length > 0
      ? Math.round(acts.reduce((s,v)=>s+v,0) / acts.length) : 0;

    const currentCycle = getCycleNumber(now);
    newAlum.push([
      nick, getKnownUid_(nick) || '', row[SC.ROLE], row[SC.JOIN],
      now.toISOString().split('T')[0],
      row[SC.TOTAL], acts.length, avgCycle, prevTs,
      currentCycle   // left_cycle — enables LRU 40-cycle Alumni window (rename-detection v2)
    ]);
    log_('Alumni: ' + nick + ' (left cycle ' + currentCycle + ')');
  });

  if (newAlum.length > 0) {
    alumSh.getRange(alumSh.getLastRow()+1, 1, newAlum.length, AA_COLS).setValues(newAlum);
  }
}

// ╔══════════════════════════════════════╗
// ║           CALCULATIONS              ║
// ╚══════════════════════════════════════╝

function getCycleNumber(date) {
  date = date || new Date();
  const ms = CONFIG.CYCLE_DAYS * 86400000;
  return Math.max(1, Math.floor((date.getTime() - cycleAnchorMs_()) / ms) + 1);
}

function getCycleDates_(n) {
  const ms    = CONFIG.CYCLE_DAYS * 86400000;
  const start = new Date(cycleAnchorMs_() + (n-1)*ms);
  const end   = new Date(start.getTime() + ms);
  return {start, end};
}

function calcDeltas_(rows) {
  if (!rows || rows.length < 2) return [];

  const byCycle = {};
  rows.forEach(r => {
    const c = parseInt(r[SC.CYCLE]);
    const t = parseInt(r[SC.TOTAL]) || 0;
    if (byCycle[c] === undefined || t > byCycle[c]) byCycle[c] = t;
  });

  const cycles = Object.keys(byCycle).map(Number).sort((a,b)=>a-b);
  if (cycles.length < 2) return [];

  const deltas = [];
  for (let i = 1; i < cycles.length; i++) {
    const d = byCycle[cycles[i]] - byCycle[cycles[i-1]];
    deltas.push(Math.max(0, Math.min(CONFIG.MAX_PER_CYCLE, d)));
  }
  return deltas;
}

function snapshotsByNick_(rows) {
  const byNick = Object.create(null);
  rows.forEach(r => {
    const nick = r[SC.NICK];
    if (!byNick[nick]) byNick[nick] = [];
    byNick[nick].push(r);
  });
  return byNick;
}

// Calculate K.eff from corrected points history.
// Primary: use points_history map from Activity Log (30d-window corrected).
// Fallback: use acts[] array from calcDeltas_ (old behaviour, used during
// migration before runPointsRecalculation has been run).
// KEY DIFFERENCE from v2: цикл, ОТСУТСТВУЮЩИЙ в истории, пропускается (а не
// считается нулём) — игрок без снимков не получает ложный ноль и не уезжает
// в кик-лист.
// ВНИМАНИЕ, фактическое поведение: цикл со статусом PS_PENDING в истории
// ПРИСУТСТВУЕТ и в расчёт ВХОДИТ — вместе со своим мнимым значением
// (PENDING_PTS_PER_BATTLE = 15/бой, разброс по замерам 1.0–72.0).
// Параметр pointsStatus сюда передаётся, но не используется. Это осознанное
// решение, а не недосмотр: мнимые числа оставлены видимыми. Помнить об этом
// при чтении кик-листа — шесть боёв дают 90 очков из воздуха.
// Бои по циклам из Replay: окно battles_by_cycle и накопитель replay_seen
// склеиваются ПО МАКСИМУМУ, а не перезаписью.
//
// Окно перезаписывается каждым проходом тем, что попало в последние
// REPLAY_MAX_PAGES страниц, и у активного игрока оно короче накопителя.
// Перезапись выбрасывала бы как раз то, ради чего накопитель заведён:
// у активного игрока за цикл 30 накопитель помнил 12 боёв, окно после прохода — 7.
//
// Склейка живёт здесь одной функцией, потому что читателей у неё двое —
// Report и Player Detail, — и написанная дважды она разъезжается: именно так
// и появился этот баг.
function replayBattlesMerged_(al) {
  const seen = decodeReplayBattlesSafe_(al[AL.REPLAY_SEEN_CYCLES]);
  const win  = decodeReplayBattlesSafe_(al[AL.REPLAY_BATTLES]);
  const out  = {};
  Object.keys(seen).forEach(function (c) { out[c] = seen[c]; });
  Object.keys(win).forEach(function (c) {
    out[c] = Math.max(out[c] || 0, win[c]);
  });
  return out;
}

// Сводка боёв за окно C-3..C для колонки «Бои»: "🚜 12 (2|9|1)".
//
// Иконка — из specialization (тип техники), скобки — режимы АБ|РБ|СБ.
// Оси независимые: «танкист, из 12 боёв 9 в реализме».
//
// ИСТОЧНИК ВЫБИРАЕТСЯ ПОЦИКЛЬНО, И ЦЕЛИКОМ ОДИН.
//
// Replay — основной: он свежий (запись появляется через 1–4 минуты после
// боя), стабильный и даёт число и режим ОДНИМ замером. Профиль-скан —
// вспомогательный: ходит раз в цикл, обновляется лениво (7–20 минут, иногда
// час) и может вообще не пройти.
//
// Смешивать их внутри одного цикла нельзя: раньше число бралось по максимуму
// из двух источников, а разрез — только из Replay, и скобки не сходились с
// общим числом. Теперь за цикл берётся один источник целиком, поэтому сумма
// скобок РАВНА числу боёв всегда, и никаких «примерно» не требуется.
//
// (?|?|?) — единственная честная неопределённость: бои за цикл посчитаны, а
// режимы не сохранены. Так у циклов, посчитанных до разреза по режимам: он тогда не
// писался, и задним числом его взять неоткуда.
function buildBattlesSummary_(al, currentCycle) {
  // Окно обрезается снизу циклом вступления: бои до вступления к активности
  // В КЛАНЕ отношения не имеют. Кламп именно по циклу, а не по дате — всё,
  // что человек отыграл внутри своего первого цикла, наше, в какую бы минуту
  // он ни вступил. У новичка первого дня окно вырождается в один цикл.
  const startCycle = parseInt(al[AL.START_CYCLE]) || 0;
  const from = Math.max(currentCycle - 3, startCycle || currentCycle - 3);
  const cycles = [];
  for (let c = from; c <= currentCycle; c++) cycles.push(c);

  const replay = replayBattlesMerged_(al);
  const modes  = decodeBattleModes_(al[AL.BATTLES_MODES]);
  const miss   = missionDeltasByCycle_(al, currentCycle);

  let total = 0, known = 0, unsplit = 0;
  const sum = [0, 0, 0];
  cycles.forEach(function (c) {
    const r = replay[c], m = miss[c];
    if (r === undefined && !m) return;                  // источников за цикл нет
    known++;

    if (r !== undefined) {                              // основной источник
      total += r;
      const md = modes[c];
      if (md) {
        sum[0] += md[0]; sum[1] += md[1]; sum[2] += md[2];
        // Разрез может покрывать МЕНЬШЕ боёв, чем их насчитано: число берётся
        // из накопителя, а режимы пишутся только теми проходами, что видели
        // бой своими глазами. Остаток — не ноль в скобках, а неизвестность.
        const covered = md[0] + md[1] + md[2];
        if (covered < r) unsplit += r - covered;
      } else {
        unsplit += r;                                   // цикл считался до разреза по режимам
      }
    } else {                                            // вспомогательный
      total += m[0] + m[1] + m[2];
      sum[0] += m[0]; sum[1] += m[1]; sum[2] += m[2];
    }
  });

  if (!known) return { text: '—', total: 0 };

  const spec  = String(al[AL.SPEC] || '');
  const icon  = spec ? spec.split(' ')[0] : '';

  // Разрез известен не для всех посчитанных боёв — показываем сколько именно
  // осталось без режима, вместо того чтобы прятать это за значком. Полностью
  // неизвестен — «(?|?|?)».
  let parts;
  if (unsplit >= total)                 parts = '?|?|?';
  else if (unsplit > 0)                 parts = sum.join('|') + ' +' + unsplit + '?';
  else                                  parts = sum.join('|');

  return { text: (icon ? icon + ' ' : '') + total + ' (' + parts + ')', total: total };
}

// Приросты счётчика миссий по циклам: C0/C1/C2 — накопительные снимки на
// границах, поэтому дельта цикла = следующий снимок минус предыдущий, а для
// текущего — текущее значение минус C0. Формат ячеек "a|r|s".
function missionDeltasByCycle_(al, currentCycle) {
  const parse = function (v) {
    const p = String(v || '').split('|').map(function (x) { return parseInt(x) || 0; });
    return p.length === 3 ? p : null;
  };
  const now = parse(al[AL.MISSIONS]);
  const s0  = parse(al[AL.C0]), s1 = parse(al[AL.C1]), s2 = parse(al[AL.C2]);
  const diff = function (a, b) {
    if (!a || !b) return null;
    const d = [a[0]-b[0], a[1]-b[1], a[2]-b[2]];
    return d.every(function (x) { return x >= 0; }) ? d : null;
  };
  const out = {};
  const cur = diff(now, s0); if (cur) out[currentCycle]     = cur;
  const p1  = diff(s0, s1);  if (p1)  out[currentCycle - 1] = p1;
  const p2  = diff(s1, s2);  if (p2)  out[currentCycle - 2] = p2;
  return out;
}

function calcKeff_(pointsHistory, currentCycle, pointsStatus, acts) {
  const w   = CONFIG.KEFF_WEIGHTS;
  const max = CONFIG.MAX_PER_CYCLE;

  // Use corrected history if available
  if (pointsHistory && Object.keys(pointsHistory).length > 0) {
    // Последние 3 цикла, ПРИСУТСТВУЮЩИЕ в истории (pending среди них тоже)
    const known = [];
    for (let c = currentCycle - 1; c >= 1 && known.length < 3; c--) {
      if (pointsHistory[c] !== undefined) {
        known.push(pointsHistory[c]);
      }
      // Stop looking back if we've gone 5 cycles without finding anything
      if (currentCycle - 1 - c > 5) break;
    }

    if (!known.length) return CONFIG.NEW_PLAYER_KEFF;
    const c0 = known[0];
    if (known.length === 1) return c0 / max;
    const c1 = known[1];
    if (known.length === 2) return (c0*0.6 + c1*0.4) / max;
    const c2 = known[2];
    return (c0*w[0] + c1*w[1] + c2*w[2]) / max;
  }

  // Fallback: old acts[] array (pre-recalculation state)
  if (!acts || acts.length === 0) return CONFIG.NEW_PLAYER_KEFF;
  const n  = acts.length;
  const c0 = acts[n-1];
  if (n === 1) return c0 / max;
  const c1 = acts[n-2];
  if (n === 2) return (c0*0.6 + c1*0.4) / max;
  const c2 = acts[n-3];
  return (c0*w[0] + c1*w[1] + c2*w[2]) / max;
}

// Trend over last 4 completed cycles (c3=oldest, c0=most recent).
// пр-4 | пр-3 | пр-2 | пр-1
function calcTrend_(c3, c2, c1, c0) {
  const known = [c3, c2, c1, c0].filter(v => v !== null);
  if (known.length === 0) return '—';
  if (known.every(v => v === 0)) return '💀 мертв';

  const recent = (c0 || 0) + (c1 || 0);   // last 2 cycles
  const older  = (c2 || 0) + (c3 || 0);   // 2 cycles before that

  // Last 2 completed cycles are both zero → actively dying
  if ((c0 || 0) === 0 && (c1 || 0) === 0) return '↘↘ угасает';

  if (known.length < 3) {
    // Only 2 data points: simple comparison
    if ((c0 || 0) > (c1 || 0) + 40) return '↗ растёт';
    if ((c0 || 0) < (c1 || 0) - 40) return '↘ падает';
    return '→ стабильно';
  }

  if (recent > older + 60)  return '↗ растёт';
  if (recent < older - 60)  return '↘ падает';
  return '→ стабильно';
}

// ╔══════════════════════════════════════╗
// ║           REPORT BUILDER            ║
// ╚══════════════════════════════════════╝

// Строка колонки «Полковые»: «8 / 512 (+47)».
//
// Бои — из листа ⚔️SqB за текущий сезон. Рейтинг и дельта —
// из снимков (SC.RATING): после сжатия в каждом цикле остаётся последняя
// строка, то есть значение на конец цикла. Отдельно ничего не хранится.
//
// Дельта считается от предыдущего ЦИКЛА, а не от начала сезона: рейтинг
// ходит в обе стороны, и «+47 за цикл» отвечает на вопрос офицера «что было
// на этой неделе», тогда как абсолютное число отвечает «кто сильнее вообще».
// Показываем оба, потому что это разные вопросы.
function squadronCell_(nick, stats, ratings, currentCycle) {
  const battles = stats.byPlayer[nick] || 0;
  const byCycle = ratings[nick] || {};

  let cur = null, prev = null;
  for (let c = currentCycle; c >= currentCycle - 11 && cur === null; c--) {
    if (byCycle[c] !== undefined) cur = byCycle[c];
  }
  for (let c = currentCycle - 1; c >= currentCycle - 11 && prev === null; c--) {
    if (byCycle[c] !== undefined && byCycle[c] !== cur) prev = byCycle[c];
  }

  if (!battles && !cur) return '—';
  const delta = (cur !== null && prev !== null) ? (cur - prev) : null;
  return battles + ' / ' + (cur === null ? '—' : cur) +
         (delta === null ? '' : ' (' + (delta > 0 ? '+' : '') + delta + ')');
}

// ── Кик-лист: во что обойдётся кик рейтингу полка ───────────────────────

// Чем ярче строка, тем безболезненнее кик. Дорогие бледные: взгляд должен их
// пропускать, а не цепляться за них.
const KICK_LOOK = {
  free:  { bg: '#ffcdd2', fg: '#000000' },
  cheap: { bg: '#fff3e0', fg: '#000000' },
  dear:  { bg: '#fafafa', fg: '#808080' },
  none:  { bg: '#ffebee', fg: '#000000' },   // цены не посчитаны
};

// Настройки кик-листа из ⚙️ Config; пусто или непонятно — дефолт из CONFIG.
// Офицеры пишут и «топ-50», «31 000», «3 недели»: очевидное понимаем. targetBad —
// непонятая цель: о ней скажет сама инструкция, журнал офицер не читает.
function kickSettings_(ss) {
  const raw = getSettings_(ss, ['kick_keff_threshold', 'kick_sqb_cost', 'kick_sqb_weeks', 'kick_sqb_target']);
  const keff = parseFloat(raw.kick_keff_threshold);
  const plain = function (key) { return raw[key].toLowerCase().replace(/(\d)[\s.,](?=\d{3}(?!\d))/g, '$1'); };
  const num = function (key, def, unit) {
    const text = plain(key), m = text.match(/^(\d+(?:[.,]\d+)?)\s*(\D*)$/);
    if (m && (!m[2] || unit && unit.test(m[2]))) return Number(m[1].replace(',', '.'));
    if (text) log_(key + ' в Config: «' + raw[key] + '» — не число от 0, беру ' + def);
    return def;
  };
  const out = { keff: isFinite(keff) ? keff : CONFIG.KICK_KEFF_THRESHOLD, cost: num('kick_sqb_cost', CONFIG.KICK_SQB_COST),
                weeks: num('kick_sqb_weeks', CONFIG.KICK_SQB_WEEKS, /^нед[а-я.]*$/), top: CONFIG.KICK_SQB_TARGET, rating: null, targetBad: '' };
  const m = plain('kick_sqb_target').match(/^(?:(топ|top)[\s-]*)?(\d+)$/), t = m ? Number(m[2]) : 0;
  if (CONFIG.KICK_SQB_TOPS.indexOf(t) >= 0) out.top = t;
  else if (t >= 1000 && !m[1]) { out.top = null; out.rating = t; }
  else if (raw.kick_sqb_target) {
    out.targetBad = raw.kick_sqb_target.slice(0, 20);
    log_('kick_sqb_target в Config: «' + raw.kick_sqb_target + '» — не место из списка и не рейтинг от 1000, беру топ-' + out.top);
  }
  return out;
}

function groupDigits_(n) { return String(n).replace(/\B(?=(\d{3})+$)/g, ' '); }

function daysText_(n) {
  const a = n % 10, b = n % 100;
  return n + ' ' + (a === 1 && b !== 11 ? 'день' : a >= 2 && a <= 4 && (b < 12 || b > 14) ? 'дня' : 'дней');
}

// Место и границы топов от модуля, который их читает. null — неизвестны: нет
// такого модуля, чтение из прошлого сезона или старое.
function clanStanding_(nowMs) {
  let s = null;
  wtModules_().forEach(function (m) {
    if (s || !m.clanStanding) return;
    try { s = m.clanStanding.read(); } catch (e) { log_(m.name + '.clanStanding: ' + e); }
  });
  if (!s || !(s.at > 0) || nowMs - s.at > CONFIG.SQB_STANDING_MAX_DAYS * 86400000 ||
      wtSqbRatingSeason_(s.at).id !== wtSqbRatingSeason_(nowMs).id) return null;
  return s;
}

// Кого модули просят не показывать в кик-листе: { byUid, failed }. Сбой любого —
// защиты нет ни у кого: половина списка выглядела бы как целый.
function kickProtected_(ss) {
  const byUid = Object.create(null);
  try {
    wtModulesWith_('kickProtected').forEach(function (m) { Object.assign(byUid, m.kickProtected(ss)); });
  } catch (e) {
    log_('kickProtected_: ' + e);
    return { byUid: {}, failed: true };
  }
  return { byUid: byUid, failed: false };
}

// Рейтинг полка на снимок ts: со страницы, если снимок тот же, иначе по формуле.
function clanRatingAt_(ts, formula) {
  try {
    const x = JSON.parse(PropertiesService.getScriptProperties().getProperty('WT_CLAN_RATING') || 'null');
    if (x && x.ts === ts && x.rating !== null && isFinite(x.rating)) return x.rating;
  } catch (e) { /* по формуле */ }
  return Math.round(formula);
}

// Дописывает кандидатам kickCost (число | null — рейтинг 0 или неизвестен), kickDark,
// kickSqb («−179 · ⚔️ пр-3» | 'без потерь' | '') и kickGroup, раскладывает их по группам
// и возвращает строки инструкции [{ group, text }]; пусто — о цене говорить не о чем,
// порядок прежний. Всё — на время снимка ts: рейтинги, срок и место сравнимы.
// Групповая потеря считается сразу: на место каждого ушедшего из двадцатки
// встаёт следующий, и цены по одному не складываются.
function kickSqbPrices_(players, kicks, snaps, currentCycle, ts, cfg) {
  const rated = players.map(function (p) { return { nick: p.nick, r: p.rating > 0 ? p.rating : 0 }; });
  const all = wtSqbClanFormula_(rated.map(function (x) { return x.r; }));
  const loss = function (list) {
    const gone = {};
    list.forEach(function (p) { gone[p.nick] = true; });
    return Math.round(all - wtSqbClanFormula_(rated.filter(function (x) { return !gone[x.nick]; }).map(function (x) { return x.r; })));
  };
  const nowMs = parseSnapTs_(ts).getTime(), season = wtSqbRatingSeason_(nowMs);
  const late = cfg.weeks > 0 && nowMs >= season.to - cfg.weeks * 7 * 86400000;
  const minus = function (n) { return n > 0 ? '−' + groupDigits_(n) : '0'; };

  const own = Object.create(null);
  kicks.forEach(function (p) { if (p.rating > 0) own[p.nick] = []; });
  snaps.forEach(function (r) { if (own[r[SC.NICK]]) own[r[SC.NICK]].push(r); });
  kicks.forEach(function (p) {
    p.kickCost = null; p.kickDark = false; p.kickSqb = ''; p.kickGroup = '';
    if (p.rating === null) { p.kickSqb = 'рейтинг неизвестен'; return; }
    if (!(p.rating > 0)) return;
    p.kickCost = loss([p]);
    p.kickDark = late && cfg.cost > 0 && p.kickCost >= cfg.cost;
    const rows = own[p.nick].sort(function (a, b) { const x = tsToStr_(a[SC.TS]), y = tsToStr_(b[SC.TS]); return x < y ? -1 : x > y ? 1 : 0; });
    const m = wtSqbRatingMoves_(rows).pop(), ago = m ? currentCycle - m.cycle + (m.crossed ? 1 : 0) : 99;
    p.kickFought = ago <= 0 ? 'сейчас' : ago <= 3 ? 'пр-' + ago : 'давно';
    p.kickSqb = minus(p.kickCost) + ' · ⚔️ ' + p.kickFought;
  });

  const priced = kicks.filter(function (p) { return p.kickCost !== null; });
  if (!priced.length) return [];
  const dear = priced.filter(function (p) { return p.kickDark; }), cheap = priced.filter(function (p) { return !p.kickDark; });
  const free = kicks.filter(function (p) { return p.rating !== null && !(p.rating > 0); });
  free.forEach(function (p) { p.kickSqb = 'без потерь'; });
  // Сверху те, чей кик полку ничего не стоит; внутри группы — самые неактивные.
  kicks.forEach(function (p) { p.kickGroup = p.kickDark ? 'dear' : p.kickSqb === 'без потерь' ? 'free' : 'cheap'; });
  const rank = { free: 0, cheap: 1, dear: 2 };
  kicks.sort(function (a, b) {
    return rank[a.kickGroup] - rank[b.kickGroup] || a.keff - b.keff || (a.kickCost || 0) - (b.kickCost || 0);
  });

  const st = clanStanding_(nowMs), cut = cfg.rating !== null ? cfg.rating : st && st.cut && st.cut[cfg.top];
  const spare = cut > 0 ? clanRatingAt_(ts, all) - cut : null;
  const place = !st ? (cfg.rating === null ? 'Место неизвестно' : '') : st.place ? 'Место ' + st.place : 'Место ниже ' + st.below + '-го';
  const goal = cfg.rating !== null ? 'цель — рейтинг ' + groupDigits_(cfg.rating) : 'цель топ-' + cfg.top;
  let where = place ? place + ', ' + goal : goal.charAt(0).toUpperCase() + goal.slice(1);
  if (spare !== null) {
    where += spare >= 0 ? ', запас ' + groupDigits_(spare) : ', ниже цели на ' + groupDigits_(-spare);
    if (cfg.rating === null) where += ' (граница на ' + Utilities.formatDate(new Date(st.at), 'UTC', 'dd.MM HH:mm') + ' UTC)';
  } else if (st) {
    // Границы читаются вместе с местами в начале и в конце вечера полковых.
    where += st.cut ? ', граница неизвестна' : ', запас станет известен после вечера полковых';
  }

  // Полк уже ниже цели — выпадать неоткуда.
  const verdict = function (n) {
    if (spare === null || spare < 0 || n <= spare) return '';
    return cfg.rating !== null ? ', ниже цели на ' + groupDigits_(n - spare) : ', вылет из топ-' + cfg.top;
  };
  const total = function (label, list) { const n = loss(list); return label + ': ' + minus(n) + verdict(n) + '.'; };
  const days = Math.floor((season.to - nowMs) / 86400000);
  const line = function (group, text) { return { group: group, text: text }; };
  const out = [line('', where + '. ' + (days > 0 ? 'До конца сезона ' + daysText_(days) + '.' : 'Сегодня последний день сезона.') + ' Решает офицер.')];
  if (cfg.targetBad) out.push(line('', '⚠️ Цель в Config не понята: «' + cfg.targetBad + '». Взят топ-' + cfg.top + '.'));
  if (free.length) out.push(line('free', 'Без потерь: ' + free.length + '. Рейтинга полковых у них нет, полк ничего не теряет.'));
  if (cheap.length) out.push(line('cheap', (late && cfg.cost > 0 ? 'Дёшево: ' : 'С потерей рейтинга: ') + cheap.length + '. ' + total('Все сразу', cheap)));
  if (dear.length) out.push(line('dear', '🛡️ Дорого: ' + dear.length + '. Каждый — от −' + groupDigits_(cfg.cost) + '. ' + total('Весь список', kicks)));
  return out;
}

function rebuildReport_(ss, historyByNick) {
  // Раскладку применяем на каждой пересборке, а не только в setup(): ширины
  // привязаны к НОМЕРУ колонки, и после вставки «Бои» все правые колонки
  // унаследовали чужие ширины — 200 пикселей «Графика» достались пустой
  // колонке, а спарклайны сжались. Вызов дешёвый и идемпотентный, зато
  // раскладка перестаёт зависеть от того, запускал ли кто-то setup().
  initReportLayout_(ss.getSheetByName(SHEETS.REPORT));

  const snapSh = ss.getSheetByName(SHEETS.SNAPSHOTS);
  const alogSh = ss.getSheetByName(SHEETS.ACTIVITY_LOG);
  const repSh  = ss.getSheetByName(SHEETS.REPORT);
  reportModuleColumns_(repSh);
  migrateActivityLogSchema_(ss);
  const alts = wtAlts_(ss);

  // Полковые: читаются один раз на всю пересборку. Лист боёв невелик
  // (сотни строк за сезон), рейтинги — отдельным чтением снимков.
  // Значки Discord: карта читается один раз. Модуль может быть выключен или
  // скан ещё не проходил — тогда колонка D остаётся пустой, а отчёт строится.
  let dmap = null;
  if (wtModuleOn_('discord')) {
    try { dmap = discordBadgeMap_(ss); }
    catch (e) { log_('rebuildReport_: Discord недоступен (' + e + ')'); }
  }

  let sqbStats = { byPlayer: {}, total: 0 }, sqbRatings = {};
  if (wtModuleOn_('squadron')) {
    try {
      sqbStats   = sqbSeasonStats_(ss);
      sqbRatings = sqbRatingByCycle_(ss);
    } catch (e) {
      // Лист ещё не создан — колонка покажет прочерки, отчёт из-за этого
      // падать не должен.
      log_('rebuildReport_: полковые недоступны (' + e + ')');
    }
  }

  const snapLR = snapSh.getLastRow();
  if (snapLR <= 1) { log_('rebuildReport_: no data'); return; }

  const allSnaps = snapSh.getRange(2, 1, snapLR-1, 7).getValues();
  const alogLR   = alogSh.getLastRow();
  const alogMap  = {};
  if (alogLR > 1) {
    alogSh.getRange(2, 1, alogLR-1, AL_COLS).getValues()
      .forEach(r => { alogMap[r[AL.NICK]] = r; });
  }

  // Sort explicitly — Set() only preserves insertion (physical row) order,
  // which broke here in production: appending older-dated backup-recovery
  // rows to the end of Snapshots made a July timestamp look "latest" simply
  // because it was physically the last new entry added to the Set, collapsing
  // the whole report down to just the 2 recovered players. ISO 8601 strings
  // sort lexicographically = chronologically, so .sort() fixes this for good
  // regardless of physical row order.
  const timestamps = [...new Set(allSnaps.map(r => tsToStr_(r[SC.TS])))].sort();
  const latestTs   = timestamps[timestamps.length - 1];
  const current    = allSnaps.filter(r => tsToStr_(r[SC.TS]) === latestTs);

  // Derive currentCycle from the latest snapshot itself (SC.CYCLE), not from
  // wall-clock time. Using new Date() here would drift if the report is
  // rebuilt after a trigger outage (e.g. manual rebuild days after the last
  // successful snapshot) — the snapshot data and the "current cycle" label
  // would then disagree, corrupting keff's "last 3 completed cycles" window.
  const currentCycle = current.length > 0
    ? current[0][SC.CYCLE]
    : getCycleNumber(new Date(latestTs || Date.now())); // fallback: no snapshot rows at all

  const players = current.map(mRow => {
    const nick  = mRow[SC.NICK];
    const total = mRow[SC.TOTAL];
    const role  = mRow[SC.ROLE];
    const join  = mRow[SC.JOIN];

    const al     = alogMap[nick];
    const lastSeen  = al ? (al[AL.SEEN] || '') : '';
    const alStatus  = al ? al[AL.STATUS] : '❌';
    const ptsStatus = al ? (al[AL.POINTS_STATUS] || '') : '';
    // Lifetime cycle count (ALL time, not just the 11-cycle window cache) —
    // written by runPointsRecalculation, independent of window-cap truncation.
    const cyclesLifetime = al ? (parseInt(al[AL.CYCLES_LIFETIME]) || 0) : 0;
    const onVacation = al ? (al[AL.ON_VACATION] === true || al[AL.ON_VACATION] === 'TRUE') : false;

    // v3: use corrected points_history if available
    const ptsHistStr = al ? al[AL.POINTS_HISTORY] : '';
    const ptsHist    = ptsHistStr ? decodePointsHistory_(ptsHistStr) : null;

    let c0, c1, c2, c3, avg, keff, spark, cyclesCount;

    if (ptsHist && Object.keys(ptsHist).length > 0) {
      // Corrected path: use points_history, exclude current in-progress cycle
      const completedCycles = Object.keys(ptsHist).map(Number)
        .filter(c => c < currentCycle)
        .sort((a,b) => b-a); // most recent first

      cyclesCount = completedCycles.length;
      c0 = completedCycles.length >= 1 ? ptsHist[completedCycles[0]] : null;
      c1 = completedCycles.length >= 2 ? ptsHist[completedCycles[1]] : null;
      c2 = completedCycles.length >= 3 ? ptsHist[completedCycles[2]] : null;
      c3 = completedCycles.length >= 4 ? ptsHist[completedCycles[3]] : null;

      // Pending = we know the player played but points not yet credited — don't
      // penalise with zero; use the most recent known value as the c0 estimate
      if (ptsStatus === PS_PENDING && c0 === null && completedCycles.length === 0) {
        c0 = null; // genuinely no data yet
      }

      const vals = completedCycles.map(c => ptsHist[c]).filter(v => v !== undefined);
      avg  = vals.length > 0 ? Math.round(vals.reduce((s,v)=>s+v,0)/vals.length) : null;
      keff = calcKeff_(ptsHist, currentCycle, ptsStatus, null);

      spark = completedCycles.slice(0, 10).reverse().map(c => ptsHist[c] || 0);
      while (spark.length < 2) spark.unshift(0);
    } else {
      // Fallback path: old calcDeltas_ (pre-recalculation)
      if (!historyByNick) {
        const fallbackNicks = current.filter(function (row) {
          const cached = alogMap[row[SC.NICK]];
          const points = cached && decodePointsHistory_(cached[AL.POINTS_HISTORY]);
          return !points || !Object.keys(points).length;
        }).map(row => row[SC.NICK]);
        historyByNick = snapshotsByNick_(snapshotHistoryRows_(ss, { nicks: fallbackNicks }));
      }
      const acts  = calcDeltas_(historyByNick[nick]);
      const n     = acts.length;
      cyclesCount = n;
      c0 = n>=1 ? acts[n-1] : null;
      c1 = n>=2 ? acts[n-2] : null;
      c2 = n>=3 ? acts[n-3] : null;
      c3 = n>=4 ? acts[n-4] : null;
      avg  = n>0 ? Math.round(acts.reduce((s,v)=>s+v,0)/n) : null;
      keff = calcKeff_(null, currentCycle, '', acts);
      spark = acts.slice(-10);
      while (spark.length < 2) spark.unshift(0);
    }

    // ── Новичок, который не играет ──
    // Правило двух нулей ждёт ВТОРОГО нулевого цикла, то есть срабатывает на
    // шестой-седьмой день. Всё это время место в клане занято. Ждать незачем,
    // когда есть прямое доказательство игры: Replay видит бои, а PS_PENDING
    // означает «отыграл, вливание не пришло». Если нет ни того, ни другого —
    // человек вступил и не появлялся.
    //
    // Осторожно (knowledge.md §5): отсутствие боёв НЕ доказывает отсутствие логина
    // (протухли куки, не отработал сбор). Поэтому пометка отдельная и
    // решение остаётся за офицером — это не «два нуля», а «нет подтверждений».
    const startCycle = al ? (parseInt(al[AL.START_CYCLE]) || 0) : 0;
    const newcomerNoShow = (function () {
      if (!al || !startCycle || !ptsHist) return false;
      const since = Object.keys(ptsHist).map(Number)
        .filter(function (c) { return c >= startCycle && c < currentCycle; });
      if (!since.length) return false;                       // полного цикла ещё не было

      const cs = decodeCycleStatus_(al[AL.POINTS_CYCLE_STATUS] || '');
      const battles = Object.assign(
        decodeReplayBattlesSafe_(al[AL.REPLAY_BATTLES]),
        decodeReplayBattlesSafe_(al[AL.REPLAY_SEEN_CYCLES]));

      return since.every(function (c) {
        return !ptsHist[c] && !battles[c] && cs[c] !== PS_PENDING;
      });
    })();

    // Бои за окно C-3..C. По каждому циклу берём БОЛЬШЕЕ из двух источников:
    // Replay (точный счёт, но обрезается пагинацией) и прирост счётчика
    // миссий из профиля (полный за закрытый цикл, но отстаёт на ленивое
    // обновление). Оба умеют только недосчитать, поэтому максимум — это
    // более полное наблюдение, а не смешение разных величин.
    const battles = al ? buildBattlesSummary_(al, currentCycle) : null;

    // Без модуля полковых — личный рейтинг (clan_rating) из последней строки
    // игрока в Snapshots, как есть: он приходит со страницы полка при каждом
    // снимке. Строкой, чтобы 0 не превратился в «—» при записи.
    const rating = mRow[SC.RATING];
    const ratingNum = rating === '' || rating === null || rating === undefined || !isFinite(Number(rating)) ? null : Number(rating);
    const squadron = wtModuleOn_('squadron')
      ? squadronCell_(nick, sqbStats, sqbRatings, currentCycle)
      : (rating === '' || rating === null || rating === undefined ? '—' : String(rating));

    // Статус связи с Discord: ok — связан, mismatch — ник разошёлся,
    // left — вышел с сервера, none — не найден. Значок для ok рисуется
    // картинкой после записи строк, остальные — эмодзи прямо в значении.
    const dStatus = dmap ? discordStatusFor_(dmap, al && al[AL.ID], nick) : '';
    // 'none' — человека в Discord не нашли, и это НЕ факт о нём: он мог не
    // заходить на сервер, мог не совпасть ник. Значок здесь утверждал бы
    // больше, чем известно, поэтому пусто.
    const discord = (dStatus && dStatus !== 'none') ? (DISCORD.BADGE[dStatus] || '') : '';

    return {nick, total, role, join, cycles:cyclesCount, cyclesLifetime, avg, c3, c2, c1, c0, squadron, rating: ratingNum,
            discord, dStatus,
            keff, spark, lastSeen, alStatus, ptsStatus, onVacation, startCycle, newcomerNoShow, battles,
            // Какие из пр-3/пр-2/пр-1 — мнимые (заработано, но не проведено).
            // Нужны, чтобы пометить именно эти ячейки, а не всю строку.
            pendingCols: (function () {
              if (!ptsHist) return {};
              const cs = al ? decodeCycleStatus_(al[AL.POINTS_CYCLE_STATUS] || '') : {};
              const done = Object.keys(ptsHist).map(Number)
                .filter(function (c) { return c < currentCycle; })
                .sort(function (a, b) { return b - a; });
              return { c0: cs[done[0]] === PS_PENDING,
                       c1: cs[done[1]] === PS_PENDING,
                       c2: cs[done[2]] === PS_PENDING };
            })()};
  });

  players.sort((a,b) => b.keff - a.keff);

  // Скрытые строки переживают clearContents: не открыв их, пересборка
  // положила бы новые данные под старый фильтр.
  repSh.showRows(1, repSh.getMaxRows());
  repSh.clearContents();
  repSh.clearFormats();
  // Объединение заголовка кик-листа переживает очистку. Список сдвинулся — оно
  // накрыло бы строку игрока или инструкцию, и от строки осталась бы одна ячейка.
  repSh.getRange(5, 1, repSh.getMaxRows() - 4, repSh.getMaxColumns()).breakApart();
  repSh.setFrozenRows(0);

  const total    = players.length;
  const forecast = Math.round(players.reduce((s,p) => s + p.keff * CONFIG.MAX_PER_CYCLE, 0));
  const prevTot  = players.reduce((s,p) => s + (p.c0||0), 0);
  const goal     = goalTarget_(ss);
  const pct      = Math.min(100, Math.round(forecast / goal * 100));
  const filled   = Math.round(pct/5);
  const bar      = '█'.repeat(filled) + '░'.repeat(20-filled);
  const trend    = forecast > prevTot+500 ? '📈' : forecast < prevTot-500 ? '📉' : '➡️';

  const {start:cs, end:ce} = getCycleDates_(currentCycle);
  const cycLabel = `Цикл #${currentCycle}  |  ${fmtDate_(cs)} – ${fmtDate_(ce)} UTC  |  Снимок: ${latestTs.substring(0,16)} UTC`;

  // «D» — значок присутствия в Discord (модуль Discord). Модуль выключен или
  // не залит — колонка пустая и спрятана (reportModuleColumns_).
  //
  // «Цикл.» — два числа в одном: цикл вступления и всего циклов, «11 (34)».
  // Раздельно они занимали две колонки и читались как одно.
  //
  // «Полковые» — бои за сезон, персональный рейтинг и его дельта за цикл:
  // «8 / 512 (+47)». Стоит рядом с «Бои», потому что это соседняя ось той же
  // величины — сколько человек играл, — а не про очки активности.
  const HDR = ['#','Роль','D','Ник','Вступил','Цикл.','Total','Ср/ц','пр-3','пр-2','пр-1','K.эфф','Бои','Полковые','Онлайн','График'];
  // Шапки объединяются по ширине HDR, а не по букве: диапазоны 'A1:N1'
  // пережили добавление колонки и оставили её за краем заголовка.
  const bannerCols = HDR.length;
  // Строки 1–2 обрезаны до колонки K: справа живут переключатели вида.
  // Строки 3–4 (прогресс и свежесть источников) остаются во всю ширину.
  const bannerNarrow = REPORT_VIEWS[0].col - 1;

  // На листе прежних версий шапка объединена шире, до L: объединение
  // переживает очистку, и переключатель в L2 остался бы под ним. Разбираем во
  // всю ширину: часть объединённой области Sheets разобрать не даёт.
  repSh.getRange(1, 1, 2, bannerCols).breakApart();

  repSh.getRange(1, 1, 1, bannerNarrow).merge()
    .setValue(clanTitle_(ss) + '  —  Activity Report')
    .setFontSize(13).setFontWeight('bold')
    .setBackground('#1a1a2e').setFontColor('#ffffff');

  repSh.getRange(2, 1, 1, bannerNarrow).merge()
    .setValue(cycLabel)
    .setFontSize(10).setBackground('#2d2d5a').setFontColor('#ccccff');

  const barBg = pct>=100?'#d4edda': pct>=75?'#fff3cd':'#f8d7da';
  const barFg = pct>=100?'#155724': pct>=75?'#856404':'#721c24';
  repSh.getRange(3, 1, 1, bannerCols).merge()
    .setValue(`${bar}  ${forecast.toLocaleString()} / ${goal.toLocaleString()} (${pct}%)  ${trend}  |  Прошлый: ${prevTot.toLocaleString()}  |  Игроков: ${total}`)
    .setFontFamily('Courier New').setFontSize(10)
    .setBackground(barBg).setFontColor(barFg);

  const profFresh   = getConfig_(ss, 'profile_last_success_utc') || 'никогда';
  const replayFresh = getConfig_(ss, 'replay_last_success_utc')  || 'никогда';
  let discordFresh = '';
  if (wtModuleOn_('discord')) {
    try {
      const dm = discordBadgeMap_(ss);
      discordFresh = '💬 Discord: ' + (dm.scanAt ? dm.scanAt.substring(0, 16).replace('T', ' ') + ' UTC' : 'никогда') +
                     (dm.stale ? ' ⚠️' : '') + '   ';
    } catch (e) { log_('discordBadgeMap_: ' + e); }
  }

  // Куки Gaijin протухают за недели, и Replay — основной источник боёв.
  // Один раз это уже стоило двух суток данных, потому что статус лежал в
  // Config и туда никто не смотрел. Теперь он в шапке отчёта, красным.
  const cookieStatus = String(getConfig_(ss, 'replay_cookies_status') || '');
  const cookiesBad   = cookieStatus && cookieStatus.indexOf('ok') !== 0;

  const freshLabel = cookiesBad
    ? `🔴 REPLAY НЕ РАБОТАЕТ — ${cookieStatus}. Обнови GAIJIN_COOKIES в wt_secrets.gs: `
      + `DevTools → Network → любой запрос к warthunder.com → Headers → Cookie. `
      + `Пока не обновишь, бои и last_seen считаются по профилям и отстают.`
    : `👤 Профили: ${profFresh}   🎮 Реплеи: ${replayFresh}   ${discordFresh}`
      + `синим курсивом — ожидается начисление (игрок отыграл, вливание при следующем логине)`;

  const banner = repSh.getRange(4, 1, 1, bannerCols).merge().setValue(freshLabel);
  if (cookiesBad) {
    banner.setFontSize(11).setFontWeight('bold')
          .setFontColor('#ffffff').setBackground('#c0392b').setFontStyle('normal');
  } else {
    banner.setFontSize(9).setFontWeight('normal')
          .setFontColor('#888888').setBackground(null).setFontStyle('italic');
  }

  repSh.getRange(5, 1, 1, HDR.length).setValues([HDR])
    .setFontWeight('bold').setBackground('#34a853').setFontColor('#ffffff');
  repSh.setFrozenRows(5);

  // Пересборка всегда отдаёт полный список: вид сбрасывается вместе с ней.
  reportViewButtons_(repSh, 'default');

  const rows = players.map((p,i) => {
    // pending: player played but points not credited yet (waiting for login in next cycle)
    const c0display = p.ptsStatus === PS_PENDING && p.c0 === null ? '?'
                    : p.c0 !== null ? p.c0 : '—';
    return [
      i+1,
      roleIcon_(p.role) + ' ' + p.role,
      p.discord || '',
      (p.onVacation ? '🏖️ ' : '') + p.nick + altTag_(alts, p.nick),
      p.join,
      p.cycles + ' (' + p.cyclesLifetime + ')',
      p.total,
      p.avg  !== null ? p.avg  : '—',
      p.c2   !== null ? p.c2   : '—',
      p.c1   !== null ? p.c1   : '—',
      c0display,
      Math.round(p.keff*100) + '%',
      p.battles ? p.battles.text : '—',
      p.squadron || '—',
      p.lastSeen ? p.lastSeen.toString().substring(0,10) : '—',
      '',
    ];
  });

  if (rows.length > 0) {
    // Формат '@' ставится ДО записи значений, иначе Sheets сам решает, что
    // перед ним: «2026-09-14» в колонке «Онлайн» он распознаёт как дату и
    // выравнивает вправо, а соседнюю такую же ячейку оставляет текстом —
    // строки выглядят по-разному без всякой причины в данных. Та же ловушка,
    // что с «29:20» в Replay-колонке: формат после записи уже не спасает.
    repSh.getRange(6, 12, rows.length, 4).setNumberFormat('@'); // K.эфф, Бои, Полковые, Онлайн
    repSh.getRange(6, 5, rows.length, 1).setNumberFormat('@');  // Вступил
    repSh.getRange(6, 6, rows.length, 1).setNumberFormat('@');  // Цикл. — «11 (34)»

    // Числовым колонкам формат тоже нужен ДО записи: clearFormats() не
    // сбрасывает числовой формат, и на строках, где раньше стоял кик-лист,
    // остаётся его '@'. Номер в такой ячейке прижимается влево и может стать
    // текстом, а reportDataRange_ на первом нечисловом «#» обрывает таблицу.
    // «Цикл.» — текст («11 (34)») и в числовой диапазон не входит.
    repSh.getRange(6, 1, rows.length, 1).setNumberFormat('0').setHorizontalAlignment('right'); // #
    repSh.getRange(6, 7, rows.length, 5).setNumberFormat('0');  // Total, Ср/ц, пр-3, пр-2, пр-1

    repSh.getRange(6, 1, rows.length, HDR.length).setValues(rows);
    // Формат ставится ПОСЛЕ clearFormats: initReportLayout_ отрабатывает в
    // начале пересборки, и очистка смыла бы выравнивание. Ширина колонки
    // очистку переживает, формат — нет.
    repSh.getRange(6, 3, rows.length, 1).setHorizontalAlignment('center');

    // Картинка вместо эмодзи тем, кто связан: эмодзи остаётся как запасной
    // вид, если модуль Discord не залит или рисование не удалось.
    if (dmap) {
      try {
        const okRows = [];
        players.forEach(function (p, i) { if (p.dStatus === 'ok') okRows.push(6 + i); });
        if (okRows.length) discordPaintIcons_(repSh, 3, okRows);
      } catch (e) { log_('rebuildReport_: значки Discord не нарисованы (' + e + ')'); }
    }

    // Мнимые значения (PS_PENDING) — курсивом и серым: игрок отыграл цикл, но
    // очки ещё не проведены, потому что вливание происходит только при
    // следующем логине. Число — прикидка по числу боёв, не измерение.
    // Колонки: пр-3=9, пр-2=10, пр-1=11.
    const pendA1 = [];
    players.forEach(function (p, i) {
      const row = i + 6;
      if (!p.pendingCols) return;
      if (p.pendingCols.c2) pendA1.push('I' + row);
      if (p.pendingCols.c1) pendA1.push('J' + row);
      if (p.pendingCols.c0) pendA1.push('K' + row);
    });
    if (pendA1.length) {
      // Курсив + янтарный текст + светлая заливка: значение должно читаться
      // как «ещё не окончательное» с одного взгляда, не вчитываясь в цифру.
      // Синий/фиолетовый: намеренно вне палитры K.эфф (зелёный/жёлтый/красный),
      // иначе мнимое значение читается как оценка активности.
      repSh.getRangeList(pendA1)
        .setFontStyle('italic')
        .setFontColor('#3f51b5')
        .setBackground('#e8eaf6');
    }

    players.forEach((p,i) => {
      const row = i + 6;

      repSh.getRange(row, 16).setFormula(
        `=SPARKLINE({${p.spark.join(',')}},{"charttype","line";"color","#1a73e8";"linewidth",2;"ymin",0;"ymax",${CONFIG.MAX_PER_CYCLE}})`
      );

      const kCell = repSh.getRange(row, 12);
      if      (p.keff>=0.85) kCell.setBackground('#d4edda').setFontColor('#155724');
      else if (p.keff>=0.60) kCell.setBackground('#cce5ff').setFontColor('#004085');
      else if (p.keff>=0.30) kCell.setBackground('#fff3cd').setFontColor('#856404');
      else                   kCell.setBackground('#f8d7da').setFontColor('#721c24');

      if (p.c0 !== null) {
        const c0Cell = repSh.getRange(row, 11);
        if      (p.c0>=300) c0Cell.setFontWeight('bold').setFontColor('#155724');
        else if (p.c0>=150) c0Cell.setFontColor('#856404');
        else if (p.c0>0)    c0Cell.setFontColor('#dc3545');
        else                c0Cell.setFontColor('#999999');
      }

      if (p.c0===0 && p.c1===0 && p.cycles>=2) {
        repSh.getRange(row, 1, 1, HDR.length).setBackground('#fff5f5');
      }
      if (alts.of[p.nick]) repSh.getRange(row, 4).setBackground(ALT_LOOK.bg).setFontColor(ALT_LOOK.fg);
    });
  }

  // Блок кандидатов на кик.
  //
  // Порог по K.эфф работает только на ровной слабой игре: при весах 0.5/0.3/0.2
  // даже [0, 0, 360] даёт 20% и мимо порога проходит. Основную работу делает
  // правило двух нулей подряд.
  //
  // on_vacation — не только отпуск, но и явный запрет на кик: такие игроки
  // в блок не попадают вообще, по решению офицеров.
  // Порог берётся из листа ⚙️ Config (строка kick_keff_threshold), чтобы его
  // можно было крутить без деплоя. Нет строки или в ней не число — берётся
  // дефолт из CONFIG, который лежит рядом с KEFF_WEIGHTS: это параметры одной
  // формулы, и разносить их по разным местам значит потом искать, какое из
  // чисел настоящее. Третьего места (константы прямо здесь) больше нет.
  const kickCfg = kickSettings_(ss), KICK_KEFF_THRESHOLD_ = kickCfg.keff;

  // +9, а не +7: три пустые строки вместо одной. Данные кончаются на
  // rows.length + 5.
  const kickRow = rows.length + 9;
  const candidates = players.filter(p =>
    !p.onVacation && (
      // Новичок без единого подтверждения игры — на цикл раньше остальных.
      p.newcomerNoShow ||
      (p.cycles >= 2 &&
        ((p.c0 === 0 && p.c1 === 0) || p.keff < KICK_KEFF_THRESHOLD_))
    )
  );

  const guard = kickProtected_(ss);
  const kicks = candidates.filter(function (p) {
    const al = alogMap[p.nick], uid = al ? String(al[AL.ID] || '') : '';
    return !(uid && uid in guard.byUid);
  });
  const hidden = candidates.length - kicks.length;
  const kickNote = guard.failed ? '⚠️ Защита не сработала, список без неё' : hidden ? 'Скрыты: ' + hidden + ', защищены' : '';

  // Полковые состав списка не меняют: цена — сведения офицеру, решает он.
  // Сбой расчёта цены не повод остаться без кик-листа, но и половина цен без
  // инструкции не нужна: список уходит в прежнем виде.
  let kickGuide = [];
  try { kickGuide = kickSqbPrices_(players, kicks, allSnaps, currentCycle, latestTs, kickCfg); }
  catch (e) {
    log_('kickSqbPrices_: ' + e);
    kicks.forEach(function (p) { p.kickDark = false; p.kickSqb = ''; p.kickGroup = ''; });
  }

  // Discord получает ровно этот список, а не пересчитывает свой: сообщение
  // в admin-chat не должно расходиться с Report.
  if (wtModuleOn_('discord')) {
    try {
      discordStoreKickList_(Object.assign({
        cycle: currentCycle, snapTs: latestTs, threshold: KICK_KEFF_THRESHOLD_, guide: kickGuide.map(function (l) { return l.text; }),
        players: kicks.map(function (p) {
          const al = alogMap[p.nick];
          const rb = al ? decodeReplayBattlesSafe_(al[AL.REPLAY_BATTLES]) : {};
          const pc = p.pendingCols || {};
          return {
            nick: p.nick, uid: al ? String(al[AL.ID] || '') : '', alt: altName_(alts, p.nick) || undefined,
            keff: p.keff, c0: p.c0, c1: p.c1, c2: p.c2,
            newcomer: !!p.newcomerNoShow, onZeros: p.c0 === 0 && p.c1 === 0,
            pending: !!(pc.c0 || pc.c1 || pc.c2),
            battlesNow: rb[currentCycle] || 0,
            dark: !!p.kickDark, sqb: p.kickSqb || '', sqbPlays: p.rating > 0,
          };
        }),
      }, kickNote ? { note: kickNote } : {}));
    } catch (e) { log_('discordStoreKickList_: ' + e); }
  }

  // Сколько кандидатов держится на мнимых значениях: у них хотя бы один из
  // трёх последних циклов — прикидка 15/бой, а не измерение. Офицер должен
  // видеть это до того, как примет решение о человеке.
  const kicksWithImaginary = kicks.filter(function (p) {
    return p.pendingCols && (p.pendingCols.c0 || p.pendingCols.c1 || p.pendingCols.c2);
  }).length;

  const kickHdr = repSh.getRange(kickRow, 1, 1, HDR.length);
  kickHdr.merge()
    .setValue(`🚨 Кандидаты на кик  (${kicks.length})  |  только игроки с ≥2 завершёнными циклами` +
      (kicksWithImaginary ? `  |  ⚠️ у ${kicksWithImaginary} есть мнимые значения (курсив)` : ''))
    .setBackground(kicks.length > 0 ? '#c62828' : '#388e3c')
    .setFontColor('#ffffff').setFontWeight('bold');

  const kickTop = kickRow + 1;   // строка шапки, игроки — под ней
  const legend = kickGuide.concat(kickNote ? [{ group: '', text: kickNote }] : []);
  if (legend.length) {
    // Легенда под списком, через пустую строку: каждая строка окрашена как её группа.
    // Она не объединяется: длинный текст и так виден поверх пустых соседних
    // ячеек, а лишнее объединение пришлось бы снимать.
    const guideTop = kicks.length ? kickTop + kicks.length + 2 : kickTop;
    legend.forEach(function (l, i) {
      const look = KICK_LOOK[l.group] || { bg: '#ffffff', fg: '#000000' };
      repSh.getRange(guideTop + i, 1, 1, HDR.length).setNumberFormat('@').setBackground(look.bg).setFontColor(look.fg);
    });
    repSh.getRange(guideTop, 1, legend.length, 1).setHorizontalAlignment('left')
      .setWrapStrategy(SpreadsheetApp.WrapStrategy.OVERFLOW).setValues(legend.map(function (l) { return [l.text]; }));
  }

  if (kicks.length > 0) {
    const KICK_HDR = ['#','Роль','D','Ник','Вступил','Цикл.','Total','Ср/ц','пр-3','пр-2','пр-1','K.эфф','Бои','Полковые','Онлайн',
                      kickGuide.length ? 'Цена · ⚔️ последние полковые' : 'Тренд'];
    repSh.getRange(kickTop, 1, 1, KICK_HDR.length)
      .setValues([KICK_HDR])
      .setFontWeight('bold');

    kicks.forEach((p, i) => {
      // Рейтинг 0 — терять нечего, рядом тренд. У новичка тренд считать не из
      // чего — вместо него причина попадания.
      // Прочерк по боям виден прямо в строке: если Replay просто не отработал,
      // это будет заметно по тому, что пусто у ВСЕХ, а не у одного.
      const price = p.kickSqb ? (p.kickDark ? '🛡️ ' : '') + p.kickSqb : '';
      const why = p.newcomerNoShow
        ? '🆕 вступил в цикле ' + p.startCycle + (p.rating > 0 ? ', обычных боёв нет, полковые есть' : ', боёв нет')
        : '';
      const last = [price, why || (p.kickSqb && p.kickGroup !== 'free' ? '' : calcTrend_(p.c3, p.c2, p.c1, p.c0))].filter(String).join(' · ');
      const look = KICK_LOOK[p.kickGroup] || KICK_LOOK.none;

      repSh.getRange(kickTop+1+i, 12, 1, 4).setNumberFormat('@'); // K.эфф, Бои, Полковые, Онлайн
      repSh.getRange(kickTop+1+i, 6, 1, 1).setNumberFormat('@');  // Цикл.
      repSh.getRange(kickTop+1+i, 1, 1, KICK_HDR.length)
        .setValues([[
          i + 1,
          roleIcon_(p.role) + ' ' + p.role,
          p.discord || '',   // эмодзи как запасной вид; связанным поверх
                             // кладётся картинка сразу после цикла
          p.nick + (alts.of[p.nick] ? ' (alt: ' + altName_(alts, p.nick) + ')' : ''),
          p.join,
          p.cycles + ' (' + p.cyclesLifetime + ')',
          p.total,
          p.avg !== null ? p.avg : '—',
          p.c2  !== null ? p.c2  : '—',
          p.c1  !== null ? p.c1  : '—',
          p.c0  !== null ? p.c0  : '—',
          Math.round(p.keff * 100) + '%',
          p.battles ? p.battles.text : '—',
          p.squadron || '—',
          p.lastSeen ? p.lastSeen.toString().substring(0, 10) : '—',
          last,
        ]])
        .setNumberFormat('@')
        .setBackground(look.bg)
        .setFontColor(look.fg);
    });

    // Та же картинка, что в основной таблице: кик-лист читают вместо неё,
    // и два разных значка у одного человека читаются как разный статус.
    if (dmap) {
      try {
        const kickOk = [];
        kicks.forEach(function (p, i) { if (p.dStatus === 'ok') kickOk.push(kickTop + 1 + i); });
        if (kickOk.length) discordPaintIcons_(repSh, 3, kickOk);
        repSh.getRange(kickTop + 1, 3, kicks.length, 1).setHorizontalAlignment('center');
      } catch (e) { log_('rebuildReport_: значки Discord в кик-листе не нарисованы (' + e + ')'); }
    }

    // Мнимые значения в кик-листе помечаются так же, как в основной таблице:
    // курсив + синий. Фон строки остаётся красным — кандидатность никуда не
    // девается, но число, на котором она держится, читается как прикидка.
    // Без этого офицер видит «пр-2 = 60» и считает, что человек играл, тогда
    // как 60 — это четыре боя × 15, взятые с потолка.
    // На бледной строке яркий синий спорил бы с серым текстом — там он приглушён.
    [[false, '#3f51b5'], [true, '#8c96cf']].forEach(function (x) {
      const a1 = [];
      kicks.forEach(function (p, i) {
        const row = kickTop + 1 + i;
        if (!p.pendingCols || !!p.kickDark !== x[0]) return;
        if (p.pendingCols.c2) a1.push('I' + row);
        if (p.pendingCols.c1) a1.push('J' + row);
        if (p.pendingCols.c0) a1.push('K' + row);
      });
      if (a1.length) repSh.getRangeList(a1).setFontStyle('italic').setFontColor(x[1]);
    });
  }

  log_('rebuildReport_: OK, ' + players.length + ' players, forecast=' + forecast);
}

// ╔══════════════════════════════════════╗
// ║          PLAYER DETAIL              ║
// ╚══════════════════════════════════════╝

function onEdit(e) {
  try {
    if (!e || !e.source || e.range.getSheet().getName() !== SHEETS.DETAIL) return;
    if (!snapshotArchiveConfigured_()) playerDetailOnEdit_(e);
  } catch (err) {
    log_('onEdit error: ' + err);
  }
}

function playerDetailOnEdit_(e) {
  if (e.range.getRow() !== 2) return;
  const col = e.range.getColumn();
  if (col === 2 && e.value) updatePlayerDetail_(e.value);
  if (col === 8) {
    const nick = e.range.getSheet().getRange('B2').getValue();
    if (!nick) return;
    setOfficerMark_(nick, AL.ON_VACATION, e.value === 'TRUE' || e.value === true);
    updatePlayerDetail_(nick);
  }
  if (col === 9 || col === 10) {
    const ss = e.source, nick = String(e.range.getSheet().getRange('B2').getValue());
    if (!nick) return;
    const text = String(e.range.getDisplayValue()).trim();
    if (col === 9) updateDetailAlt_(ss, nick, setPlayerAlt_(ss, nick, text));
    // С «=» в начале Sheets при записи принял бы заметку за формулу.
    else setOfficerMark_(nick, AL.NOTE, text.replace(/^=+/, ''));
  }
}

/**
 * Установочный onEdit для Report, Config, модулей и Player Detail с архивом.
 */
// Установочный, а не простой: простому onEdit дают 30 секунд и урезанные
// права, а сортировка и скрытие строк на полутора сотнях игроков — это
// десятки обращений к листу.
function onEditInstallable(e) {
  try {
    if (!e || !e.source) return;
    const sh = e.range.getSheet();
    if (sh.getName() === SHEETS.DETAIL) {
      // История с архивом проверяет контрольные суммы и может занять больше 30 секунд.
      if (snapshotArchiveConfigured_()) playerDetailOnEdit_(e);
      return;
    }
    // Галочки модулей (например, «Закрыть вечер» в витрине полковых)
    // обрабатывают сами модули; установочный обработчик один на таблицу.
    if (wtModules_().some(function (m) { return m.onEdit && m.onEdit(e); })) return;
    if (configOnEdit_(e)) return;
    if (sh.getName() !== SHEETS.REPORT) return;
    if (e.range.getRow() !== REPORT_VIEW_ROW) return;

    const col = e.range.getColumn();
    const v = REPORT_VIEWS.filter(function (x) { return x.col === col; })[0];
    if (!v) return;

    // Снятая галочка — тот же сброс: вида «ни один не выбран» нет.
    const on = (e.value === 'TRUE' || e.value === true);
    const mode = (on && v.key !== 'default') ? v.key : 'default';

    // Радиогруппа: галочек в Sheets нет исключительных, снимаем соседние.
    REPORT_VIEWS.forEach(function (x) {
      if (x.col !== col) sh.getRange(REPORT_VIEW_ROW, x.col).setValue(x.key === mode);
    });
    if (!on && v.key !== 'default') {
      sh.getRange(REPORT_VIEW_ROW, REPORT_VIEWS[REPORT_VIEWS.length - 1].col).setValue(true);
    }

    const n = applyReportView_(sh, mode);
    log_('report view → ' + mode + ' (' + n + ' строк)');
  } catch (err) {
    log_('onEditInstallable error: ' + err);
  }
}

// Пишет одну офицерскую отметку (AL_OFFICER) игрока в Activity Log.
function setOfficerMark_(nick, col, value) {
  const ss   = SpreadsheetApp.getActiveSpreadsheet();
  migrateActivityLogSchema_(ss);
  const alSh = ss.getSheetByName(SHEETS.ACTIVITY_LOG);
  const lr   = alSh.getLastRow();
  if (lr <= 1) return;
  const data = alSh.getRange(2, 1, lr-1, AL_COLS).getValues();
  const idx  = data.findIndex(r => String(r[AL.NICK]) === String(nick));
  if (idx === -1) return;
  const cell = alSh.getRange(idx + 2, col + 1);
  if (typeof value === 'string') cell.setNumberFormat('@');
  cell.setValue(value);
  log_('setOfficerMark_: ' + nick + ', ' + AL_SCHEMA[col] + ' → ' + value);
}

// Твинки полка по отметкам в Activity Log. Нет колонок или сбой — твинков нет.
// of: {ник твинка: {common, owner, gone}}, alts: {ник хозяина: [ники]},
// uid: {ник: UID или ''} по последнему снимку, commander: ник командира или ''.
function wtAlts_(ss) {
  const blank = () => ({ of: Object.create(null), alts: Object.create(null), uid: Object.create(null), commander: '' });
  const out = blank();
  try {
    getLatestRows_(ss).forEach(r => {
      out.uid[r[SC.NICK]] = '';
      if (normalizeRole_(String(r[SC.ROLE] || '')) === 'Commander') out.commander = String(r[SC.NICK]);
    });
    const sh = ss.getSheetByName(SHEETS.ACTIVITY_LOG), lr = sh.getLastRow();
    if (lr <= 1 || sh.getMaxColumns() <= AL.ALT_OF) return out;
    // У склеенной строки «[OLD→…]» тот же UID, что у действующей.
    const rows = sh.getRange(2, 1, lr - 1, AL.ALT_OF + 1).getValues().filter(r => String(r[AL.NICK]).indexOf('[OLD→') !== 0);
    const nickByUid = Object.create(null);
    rows.forEach(r => {
      const nick = String(r[AL.NICK]), uid = String(r[AL.ID] || '');
      if (!uid) return;
      if (nick in out.uid) out.uid[nick] = uid;
      if (nick in out.uid || !nickByUid[uid]) nickByUid[uid] = nick;
    });
    rows.forEach(r => {
      const nick = String(r[AL.NICK]), mark = String(r[AL.ALT_OF] || '');
      if (!mark || !(nick in out.uid)) return;
      const common = mark === ALT_COMMON, owner = common ? '' : nickByUid[mark] || 'UID ' + mark;
      out.of[nick] = { common: common, owner: owner, gone: !common && !(owner in out.uid) };
      if (owner in out.uid) (out.alts[owner] = out.alts[owner] || []).push(nick);
    });
    return out;
  } catch (e) {
    log_('wtAlts_: ' + e);
    return blank();
  }
}

// Чей твинк: ник хозяина, «общий» или '' — не твинк.
function altName_(alts, nick) {
  const a = alts && alts.of[nick];
  return a ? (a.common ? 'общий' : a.owner) : '';
}

function altTag_(alts, nick) { return altName_(alts, nick) ? ' (alt)' : ''; }

// Записывает выбор из I2. Возвращает причину отказа или ''.
function setPlayerAlt_(ss, nick, pick) {
  const alts = wtAlts_(ss);
  let mark = '';
  if (pick && pick !== '—') {
    if (alts.alts[nick]) return '⛔ у игрока есть свои твинки: ' + alts.alts[nick].join(', ');
    if (!alts.uid[nick]) return '⛔ у игрока ещё нет UID';
    if (pick === nick)   return '⛔ нельзя выбрать самого игрока';
    if (pick !== ALT_COMMON) {
      if (!(pick in alts.uid)) return '⛔ нет в полку: ' + pick;
      if (alts.of[pick])       return '⛔ ' + pick + ' сам твинк';
      if (!alts.uid[pick])     return '⛔ у ' + pick + ' ещё нет UID';
    }
    mark = pick === ALT_COMMON ? pick : alts.uid[pick];
  }
  setOfficerMark_(nick, AL.ALT_OF, mark);
  return '';
}

// Поле «Чей твинк» карточки по данным листа; refusal — причина отказа вместо подписи.
function updateDetailAlt_(ss, nick, refusal) {
  const sh = ss.getSheetByName(SHEETS.DETAIL), alts = wtAlts_(ss), a = alts.of[nick], own = alts.alts[nick];
  sh.getRange('I2').setNumberFormat('@').setValue(a ? (a.common ? ALT_COMMON : a.owner) : '—')
    .setBackground(a ? ALT_LOOK.bg : '#ffffff');
  sh.getRange('I3').setNumberFormat('@').setValue(refusal ||
    (!a ? (own ? 'твинки: ' + own.join(', ') : '')
      : a.common ? 'общий' + (alts.commander ? ', сейчас: ' + alts.commander : '')
      : a.gone ? '⚠️ alt: ' + a.owner + ', его нет в полку' : 'alt: ' + a.owner))
    .setFontSize(9).setFontColor(refusal ? '#c0392b' : ALT_LOOK.fg);
}

function detailWiden_(sh) {
  const width = sh.getMaxColumns();
  if (width < 10) sh.insertColumnsAfter(width, 10 - width);
}

function updateDetailDropdown_(ss, nicks) {
  if (!nicks || !nicks.length) return;
  const sh   = ss.getSheetByName(SHEETS.DETAIL);
  detailWiden_(sh);
  const rule = SpreadsheetApp.newDataValidation()
    .requireValueInList(nicks, true).setAllowInvalid(false).build();
  sh.getRange('B2').setDataValidation(rule);
  // Недопустимое разрешено: ника ушедшего хозяина в списке нет, а запрет не дал бы
  // его показать. Выбор проверяет setPlayerAlt_.
  sh.getRange('I2').setDataValidation(SpreadsheetApp.newDataValidation()
    .requireValueInList(['—', ALT_COMMON].concat(nicks), true).setAllowInvalid(true).build());
}

function updatePlayerDetail_(nick) {
  const ss      = SpreadsheetApp.getActiveSpreadsheet();
  const alogSh  = ss.getSheetByName(SHEETS.ACTIVITY_LOG);
  const detSh   = ss.getSheetByName(SHEETS.DETAIL);
  migrateActivityLogSchema_(ss);

  const playerSnapsByTs = snapshotHistoryRows_(ss, { nick });
  if (!playerSnapsByTs.length && ss.getSheetByName(SHEETS.SNAPSHOTS).getLastRow() <= 1) return;
  const alogLR   = alogSh.getLastRow();
  const alRow    = alogLR>1
    ? alogSh.getRange(2,1,alogLR-1,AL_COLS).getValues().find(r => r[AL.NICK]===nick)
    : null;

  const lastRow = detSh.getLastRow();
  if (lastRow > 4) detSh.getRange(5,1,lastRow-4,7).clearContent().clearFormat();
  detSh.getCharts().forEach(c => detSh.removeChart(c));

  const latestSnap = playerSnapsByTs[playerSnapsByTs.length - 1];
  const role       = latestSnap ? latestSnap[SC.ROLE] : '';

  // Replay-данные уже записал суточный триггер: простой onEdit может
  // читать Activity Log даже без доступа к Replay API.
  // Окно + накопитель по максимуму, общим помощником (см. replayBattlesMerged_).
  // Detail раньше читал только окно — отсюда были прочерки на всех циклах,
  // кроме последних двух, хотя данные за них лежали в накопителе.
  const replayBattlesByCycle = alRow ? replayBattlesMerged_(alRow) : {};
  const hasReplayData        = Object.keys(replayBattlesByCycle).length > 0;
  const specStr = (alRow && alRow[AL.SPEC]) ? alRow[AL.SPEC] : (SPEC_UNAVAILABLE + ' нет данных');

  detSh.setRowHeight(1, 26); // +25% vs default 21px, to match the larger banner text

  detSh.getRange('A1:G1').merge()
    .setValue(`👤 ${roleIcon_(role)} ${nick}   ${specStr}`)
    .setFontSize(16).setFontWeight('bold') // +25% vs previous 13pt
    .setVerticalAlignment('middle')
    .setBackground('#1a1a2e').setFontColor('#ffffff');

  detSh.getRange('H1').setValue('🏖️ Отпуск')
    .setFontSize(9).setFontColor('#888888').setHorizontalAlignment('center');
  detailWiden_(detSh);
  // Один раз: ширину, которую офицер поставил сам, карточка не сбрасывает.
  if (detSh.getRange('I1').getValue() === '') {
    detSh.getRange('I1:J1').setValues([['👥 Чей твинк', '📝 Заметка']])
      .setFontSize(9).setFontColor('#888888').setHorizontalAlignment('center');
    detSh.setColumnWidth(9, 170); detSh.setColumnWidth(10, 260);
  }
  updateDetailAlt_(ss, nick, '');
  detSh.getRange('J2').setNumberFormat('@').setValue(alRow ? alRow[AL.NOTE] : '');

  // Merged info cells (was: unmerged single narrow cells that overflowed
  // into neighbors and broke on export) — each group now spans enough
  // columns to hold its full text cleanly regardless of context.
  if (latestSnap) {
    detSh.getRange('A2').setValue('Роль: ' + roleIcon_(role) + ' ' + role);
    detSh.getRange('C2:D2').merge().setValue('Вступил: ' + latestSnap[SC.JOIN]);
    detSh.getRange('E2:G2').merge().setValue('Total: ' + latestSnap[SC.TOTAL]);
  }
  if (alRow) {
    // Sync H2 checkbox to the stored value for THIS nick (dropdown may have
    // just switched players — checkbox must reflect the new selection, not
    // whatever was left over from the previous one).
    const onVacation = alRow[AL.ON_VACATION] === true || alRow[AL.ON_VACATION] === 'TRUE';
    const h2 = detSh.getRange('H2');
    h2.setValue(onVacation);
    h2.setBackground(onVacation ? '#fff3cd' : '#ffffff');
    detSh.getRange('H1').setBackground(onVacation ? '#fff3cd' : null).setFontColor(onVacation ? '#856404' : '#888888');
    detSh.getRange('A3:B3').merge().setValue('Last seen: ' + (alRow[AL.SEEN]||'—'));
    detSh.getRange('C3:D3').merge().setValue('Статус профиля: ' + alRow[AL.STATUS]);
    const mNow = parseMStr_(alRow[AL.MISSIONS]);
    let infoLine3 = `Миссии: ${mNow.a}|${mNow.r}|${mNow.s}  (Play time: ${alRow[AL.PLAYTIME]}h)`;
    if (!hasReplayData) {
      infoLine3 += '   |   Бои: план Б (ещё не собрано ежедневным проходом Replay API)';
    }
    detSh.getRange('E3:G3').merge().setValue(infoLine3)
      .setFontColor(hasReplayData ? '#000000' : '#999999');
  }

  detSh.getRange('A4:G4')
    .setValues([['Цикл','Период','Миссии (а|р|с)','Очки','% макс','Статус','Бои']])
    .setFontWeight('bold').setBackground('#34a853').setFontColor('#ffffff');

  if (playerSnapsByTs.length < 2) {
    detSh.getRange('A5').setValue('Недостаточно данных (нужно ≥ 2 снимка с разными циклами)');
    return;
  }

  const byCycle = {};
  playerSnapsByTs.forEach(r => {
    const c = parseInt(r[SC.CYCLE]);
    const t = parseInt(r[SC.TOTAL])||0;
    if (byCycle[c]===undefined || t>byCycle[c]) byCycle[c]=t;
  });

  // Очки (activity points) for a cycle can only be known once that
  // cycle has FULLY ENDED — total_activity keeps growing all the way to the
  // cycle boundary, so any delta computed against the CURRENT, still-open
  // cycle isn't a real score, just "wherever the counter happens to be right
  // now". Showing it in this table (same columns/status icons as completed
  // cycles) made it look like a finished result when it wasn't one. Report
  // already only shows completed cycles here — Player Detail must match.
  const currentCycle = getCycleNumber(new Date());
  const cycles = Object.keys(byCycle).map(Number)
    .filter(c => c < currentCycle)
    .sort((a,b)=>a-b);

  if (!cycles.length) {
    detSh.getRange('A5').setValue('Пока нет ни одного завершённого цикла с данными.');
    return;
  }

  const start  = Math.max(1, cycles.length - 20);

  const mC0 = alRow ? parseMStr_(alRow[AL.C0]) : null;
  const mC1 = alRow ? parseMStr_(alRow[AL.C1]) : null;
  const mC2 = alRow ? parseMStr_(alRow[AL.C2]) : null;

  // Mission-breakdown deltas (c0/c1/c2) only rotate ONCE PER CYCLE,
  // at the ~06:00 UTC profile-scan trigger — but Snapshots' cycle number
  // (used for `cycles`/`cn` here) advances INSTANTLY at 00:00 UTC via the
  // 6-hourly clan snapshot. For up to ~30h at the start of every cycle
  // (after 00:00, before that day's 06:00 scan), the LATEST cn in `cycles`
  // is a cycle that hasn't had its own scan yet — matching by array
  // position (fromEnd) then puts c0-c1's delta on the WRONG row. Hence the
  // anchor on last_prof_cycle (which cycle's shift was actually processed),
  // right regardless of where in that ~30h window we currently are.
  const lastProfCycle = lastProfCycle_(ss, getCycleNumber(new Date())).cycle;

  // Очки берём из POINTS_HISTORY — того же источника, что и Report, чтобы
  // две таблицы не расходились. Раньше здесь считалась голая дельта
  // byCycle[cn]-byCycle[cn-1]: она верна только пока окно не заполнено, а
  // после ~11 циклов total начинает падать от выпадений, и дельта уходила
  // в минус → клампилась в 0 → у активных игроков рисовались '💀'.
  const cachedHist   = alRow ? decodePointsHistory_(sanitizePointsHistory_(alRow[AL.POINTS_HISTORY])) : {};
  const cachedStatus = alRow ? decodeCycleStatus_(alRow[AL.POINTS_CYCLE_STATUS] || '') : {};

  // Кэш points_by_cycle обрезан окном в POINTS_HISTORY_CYCLES — движку старше
  // не нужно. Но СНИМКИ за те циклы лежат целиком (сжатие RLE сохраняет floor
  // и ceil), поэтому историю можно посчитать заново прямо здесь и показать
  // офицеру настоящие значения вместо прочерков.
  //
  // Приоритет у кэша: в пределах окна Player Detail обязан показывать ровно
  // то, что показывает Report и что легло в K.эфф, включая ручные правки.
  // Пересчёт добавляет ТОЛЬКО то, чего в кэше нет.
  //
  // Дорого это не стоит: снимки одного игрока уже отфильтрованы выше.
  let detHist = cachedHist, detStatus = cachedStatus, recomputedFrom = null, returnedIn = null;
  try {
    const x = playerPointsInput_(alRow, playerSnapsByTs, alumniExits_(ss)[nick]);
    if (x.cut) returnedIn = x.cut.cycle;
    const full = computePlayerPoints_(x, getCycleNumber(new Date()));

    detHist   = Object.assign({}, full.history,   cachedHist);
    detStatus = Object.assign({}, full.statusMap, cachedStatus);
    const cachedKeys = Object.keys(cachedHist).map(Number);
    recomputedFrom = cachedKeys.length ? Math.min.apply(null, cachedKeys) : null;
  } catch (e) {
    // Пересчёт — улучшение, а не обязанность: если он упал, показываем кэш,
    // как раньше. Молча падать нельзя, поэтому пишем в лог.
    log_('updatePlayerDetail_: пересчёт истории по снимкам не удался — ' + e);
  }

  // Граница хранения истории. points_by_cycle держит только окно
  // POINTS_HISTORY_CYCLES — всё, что старше, из кэша выкатилось. Это НЕ ноль
  // активности, это отсутствие данных, и рисовать там 💀 нельзя: у игрока
  // циклы 12–20 выглядели мёртвыми, хотя он всё это время играл на максимум.
  //
  // Запасной расчёт (сырая дельта) для таких циклов не годится: у игрока с
  // заполненным окном total падает от выпадений, дельта уходит в минус и
  // клампится в ноль. Он остаётся только для случая, когда истории нет
  // вообще — до первого runPointsRecalculation.
  const detHistKeys = Object.keys(detHist).map(Number);
  const detHistMin  = detHistKeys.length ? Math.min.apply(null, detHistKeys) : null;

  const detRows = [];
  for (let i = start; i < cycles.length; i++) {
    const cn  = cycles[i];
    if (detHistMin !== null && cn < detHistMin && detHist[cn] === undefined) {
      // Циклы, которых нет ни в кэше, ни в пересчёте: снимков за них нет либо
      // они из прошлого членства — уход обнулил total, и к нынешним очкам они
      // не относятся.
      const d = getCycleDates_(cn);
      detRows.push({
        values: ['#'+cn, fmtDate_(d.start)+' – '+fmtDate_(d.end), '—', '—', '—',
                 returnedIn !== null && cn < returnedIn ? '· раньше' : '· вне окна', '—'],
        bg: '#f5f5f5'
      });
      continue;
    }
    // Запасной вариант (сырая дельта) остаётся только для циклов, которых
    // ещё нет в истории — например до первого runPointsRecalculation.
    const fromHist = detHist[cn];
    const act = (fromHist !== undefined)
      ? Math.max(0, Math.min(CONFIG.MAX_PER_CYCLE, fromHist))
      : Math.max(0, Math.min(CONFIG.MAX_PER_CYCLE, byCycle[cn] - byCycle[cycles[i-1]]));
    const pct = Math.round(act/CONFIG.MAX_PER_CYCLE*100);
    const cycStatus = detStatus[cn];
    const {start:ds, end:de} = getCycleDates_(cn);

    let missStr = '—';
    if (cn === lastProfCycle - 1 && mC0 && mC1) missStr = `${mC0.a-mC1.a}|${mC0.r-mC1.r}|${mC0.s-mC1.s}`;
    else if (cn === lastProfCycle - 2 && mC1 && mC2) missStr = `${mC1.a-mC2.a}|${mC1.r-mC2.r}|${mC1.s-mC2.s}`;

    // Приписка к иконке: офицеру важно видеть, что число не измерено, а
    // оценено (адрес предположительный) или проставлено вручную.
    let status = act>=300?'🔥': act>=180?'✅': act>=60?'⚠️': act>0?'🔴':'💀';
    // Значение не из кэша, а восстановлено из снимков: в движок оно не идёт
    // и в K.эфф не входит — офицер должен различать.
    if (recomputedFrom !== null && cn < recomputedFrom) status += ' 🗄';
    if      (cycStatus === PS_MANUAL)    status += ' ✍️';
    else if (cycStatus === PS_PENDING)   status += ' ⏳';  // мнимое, ждём вливания
    else if (cycStatus === PS_ESTIMATED) status += ' ~';
    else if (cycStatus === PS_CONFLICT)  status += ' ⚠';
    const rowBg  = act>=300?'#e8f5e9': act>=180?'#f1f8e9': act>=60?'#fff9c4': act>0?'#ffe0b2':'#ffebee';

    // Hybrid: Plan A (Replay API, exact — read from Activity Log's durable
    // battles_by_cycle column) → Plan B (mission-delta estimate, only
    // possible for the same 2 recent cycles missStr covers) → '—'.
    //
    // ⚠️ KNOWN GAP in Plan B specifically: missStr/battles here assume THIS
    // player's c0/c1/c2 rotated in lockstep with the GLOBAL last_prof_cycle
    // anchor — but buildALogRow_ passes c0/c1/c2 through UNCHANGED whenever
    // a single player's Firecrawl scan fails that cycle (isOk=false), which
    // silently desyncs just that one player's chain from the global anchor.
    // There's no way to detect this from the rendered numbers alone without
    // a per-player cycle-anchor field (a real schema change, not done yet).
    // Until then, Plan-B values are marked "≈" so they're never confused
    // with Plan A's confirmed, per-battle-timestamped numbers.
    let battles  = replayBattlesByCycle[cn];
    let isPlanB  = false;
    if (battles === undefined) {
      if      (cn === lastProfCycle - 1 && mC0 && mC1) { battles = mC0.total - mC1.total; isPlanB = true; }
      else if (cn === lastProfCycle - 2 && mC1 && mC2) { battles = mC1.total - mC2.total; isPlanB = true; }
    }
    const battlesStr = battles !== undefined ? (isPlanB ? '≈' + battles : battles) : '—';
    if (isPlanB && missStr !== '—') missStr = '≈' + missStr;

    // Мнимое значение показываем с «≈»: офицер должен видеть, что это
    // прикидка по числу боёв, а не измеренное вливание.
    const actStr = (cycStatus === PS_PENDING) ? ('≈' + act) : act;

    detRows.push({
      values: ['#'+cn, fmtDate_(ds)+' – '+fmtDate_(de), missStr, actStr, pct+'%', status, battlesStr],
      bg: rowBg
    });
  }

  if (detRows.length>0) {
    detSh.getRange(5, 1, detRows.length, 7).setValues(detRows.map(r=>r.values));
    detRows.forEach((r,i) => detSh.getRange(5+i, 1, 1, 7).setBackground(r.bg));

    if (detRows.length>=2) {
      // Two series, different scales: Очки (0-360, capped) and Бои (open-
      // ended count) — Бои gets its own right-hand axis. Cells with '—'
      // (no data for that cycle) render as gaps in the line, not zeros.
      const labelRange   = detSh.getRange(5, 1, detRows.length, 1).setHorizontalAlignment('center'); // #cycle
      const pointsRange  = detSh.getRange(5, 4, detRows.length, 1); // Очки
      const battlesRange = detSh.getRange(5, 7, detRows.length, 1); // Бои

      const chart = detSh.newChart()
        .setChartType(Charts.ChartType.LINE)
        .addRange(labelRange)
        .addRange(pointsRange)
        .addRange(battlesRange)
        .setPosition(detRows.length+6, 1, 0, 0)
        .setOption('title', nick + ' — очки и бои по циклам')
        .setOption('useFirstColumnAsDomain', true)
        .setOption('series', {
          0: { targetAxisIndex: 0, color: '#1a73e8', labelInLegend: 'Очки' },
          1: { targetAxisIndex: 1, color: '#e67e22', labelInLegend: 'Бои' },
        })
        .setOption('vAxes', {
          0: { title: 'Очки', minValue: 0, maxValue: CONFIG.MAX_PER_CYCLE },
          1: { title: 'Бои',  minValue: 0 },
        })
        .setOption('legend', { position: 'top' })
        .setOption('width', 580).setOption('height', 270)
        .build();
      detSh.insertChart(chart);
    }
  }

  log_('updatePlayerDetail_: ' + nick + ', ' + detRows.length + ' cycles shown');
}

// ╔══════════════════════════════════════╗
// ║   REPLAY API  (core, production)     ║
// ╚══════════════════════════════════════╝
// Powers four things:
//   1. last_seen Signal 2 (runLastSeenRefresh / runLastSeenRefreshBatch)
//      — precise last-battle timestamp, merged against Signal 1 (total delta)
//   2. Player Detail battle counts + vehicle-type specialization badge
//      (classifyVehicleType_, computeSpecialization_; счётчики боёв Detail
//      читает из колонок AL, а не ходит в Replay заново)
//   3. UID capture for rename detection (extractUidFromReplay_, Block 4.1)
// Requires GAIJIN_COOKIES pasted manually into wt_secrets.gs — session expires after
// days/weeks. Everything here degrades gracefully to no-op if cookies are
// empty or expired: last_seen falls back to Signal 1, Player Detail battle
// column falls back to Plan B (mission-delta estimate), specialization badge
// shows 📴, UID capture just doesn't happen that cycle. Nothing breaks.

// Type B rename detection: scan Alumni for a row matching the
// given UID whose departure was recent enough to be worth investigating
// (left_cycle >= minLeftCycle). Returns the Alumni row array or null.
// Falls back gracefully to exit_date for old rows that lack left_cycle.
function findAlumniByUid_(uid, minLeftCycle) {
  if (!uid) return null;
  try {
    const ss     = SpreadsheetApp.getActiveSpreadsheet();
    const alumSh = ss.getSheetByName(SHEETS.ALUMNI);
    const lr     = alumSh.getLastRow();
    if (lr <= 1) return null;

    const ncols = Math.min(AA_COLS, alumSh.getLastColumn());
    const data  = alumSh.getRange(2, 1, lr-1, ncols).getValues();

    for (const row of data) {
      if (String(row[AA.ID]) !== String(uid)) continue;

      // Determine how recent this departure is
      let leftCycle = parseInt(row[AA.LEFT_CYCLE]) || 0;
      if (!leftCycle && row[AA.EXIT]) {
        const d = new Date(row[AA.EXIT]);
        if (!isNaN(d.getTime())) leftCycle = getCycleNumber(d);
      }

      if (leftCycle >= minLeftCycle) return row;
    }
    return null;
  } catch (e) {
    log_('findAlumniByUid_ error: ' + e);
    return null;
  }
}

// Returns true if a rename candidate pair (oldNick→newNick) already exists in
// the Rename Candidates sheet with status 'pending'. Prevents duplicate rows
// when rememberUid_ is called on every replay-refresh cycle.
function isRenameCandidatePending_(ss, oldNick, newNick) {
  const sh = ss.getSheetByName('🔀 Rename Candidates');
  if (!sh || sh.getLastRow() <= 1) return false;
  const data = sh.getRange(2, 1, sh.getLastRow()-1, 6).getValues();
  return data.some(r => r[0] === oldNick && r[1] === newNick && r[5] === 'pending');
}

// Find this player's own userId in a replay's team rosters by exact name match.
//  "YYYY-MM-DD" — used to detect "first Signal-2 run today" for the full pass.
function fmtDateOnly_(date) {
  return date.toISOString().substring(0, 10);
}

// Block 4.1 (safety-gated): detect likely nick renames by UID overlap between
// newly-departed and newly-arrived players in the SAME snapshot.
// ⚠️ DESIGN CHOICE — deliberately does NOT auto-apply the rename. This spec
// asked for automatic history rewriting on UID match, but UID resolution
// depends on manually-refreshed cookies that are known to expire, and a
// false-positive merge would silently corrupt two real players' historical
// activity data with no easy undo. Given those stakes, candidates are
// recorded to a review sheet instead — an officer confirms via
// "🔀 Применить переименования" before anything historical gets rewritten.
function detectRenameCandidates_(departedNicks, arrivedNicks) {
  if (!departedNicks.length || !arrivedNicks.length) return [];
  const map = getUidMap_();
  // Guard: an empty map silently produces zero candidates for every player
  // (map[oldNick] is always undefined), which looks identical to "genuinely
  // no renames this cycle" — impossible to distinguish without this warning.
  if (!map || Object.keys(map).length === 0) {
    log_('detectRenameCandidates_: UID map is empty/stale — rename detection ' +
         'will silently find nothing this run. Check getUidMap_() / PropertiesService.');
  }
  const candidates = [];
  departedNicks.forEach(oldNick => {
    const oldUid = map[oldNick];
    if (!oldUid) return;
    arrivedNicks.forEach(newNick => {
      if (map[newNick] === oldUid) candidates.push({ oldNick, newNick, uid: oldUid });
    });
  });
  return candidates;
}

function recordRenameCandidates_(ss, candidates) {
  let sh = ss.getSheetByName('🔀 Rename Candidates');
  if (!sh) {
    sh = ss.insertSheet('🔀 Rename Candidates');
    sh.setColumnWidth(1,150); sh.setColumnWidth(2,150);
    sh.setColumnWidth(3,110); sh.setColumnWidth(4,150);
    sh.setColumnWidth(5,260); sh.setColumnWidth(6,90);
  }
  // Ensure header in row 1 (idempotent — handles sheets created without header)
  if (sh.getRange(1,1).getValue() !== 'old_nick') {
    if (sh.getLastRow() > 0) sh.insertRowBefore(1); // push existing data down
    sh.getRange(1,1,1,6).setValues([['old_nick','new_nick','uid','detected_at_utc','type_note','status']])
      .setFontWeight('bold').setBackground('#e67e22').setFontColor('#ffffff');
    sh.setFrozenRows(1);
  }
  const nowStr = fmtTs_(new Date());
  const rows = candidates.map(c => [
    c.oldNick, c.newNick, c.uid, nowStr,
    c.note || 'Type A (same-snapshot UID match)',
    c.status || 'pending'
  ]);
  const startRow = sh.getLastRow() + 1;
  sh.getRange(startRow, 1, rows.length, 6).setValues(rows);
  const pending = rows.filter(r => r[5] === 'pending').length;
  if (pending) log_('recordRenameCandidates_: ' + pending +
                    ' candidate(s) — review in "🔀 Rename Candidates" sheet');
  return startRow;
}

/**
 * Menu action: reads all 'pending' rows from "🔀 Rename Candidates", asks for
 * explicit confirmation, then rewrites the nick across Snapshots + Activity
 * Log + Alumni for each. DESTRUCTIVE — only runs on deliberate officer action.
 */
function applyRenameCandidates() {
  const ui = SpreadsheetApp.getUi();
  const ss = SpreadsheetApp.getActiveSpreadsheet();
  const sh = ss.getSheetByName('🔀 Rename Candidates');
  if (!sh || sh.getLastRow() <= 1) {
    ui.alert('Нет кандидатов на переименование.');
    return;
  }

  const pending = sh.getRange(2, 1, sh.getLastRow() - 1, 6).getValues()
    .map((r,i) => ({ row:i + 2, oldNick:r[0], newNick:r[1], uid:r[2], status:r[5] }))
    .filter(c => c.status === 'pending');

  if (!pending.length) {
    ui.alert('Нет ожидающих подтверждения переименований (все обработаны или отклонены).');
    return;
  }

  const list = pending.map(c => `${c.oldNick} → ${c.newNick} (UID ${c.uid})`).join('\n');
  const confirm = ui.alert(
    '🔀 Подтвердить переименования',
    `Будет применено ${pending.length} переименований:\n\n${list}\n\n` +
    '⚠️ Это перепишет ник в Snapshots, архиве снимков, Activity Log и Alumni.\n' +
    'Действие необратимо. Продолжить?',
    ui.ButtonSet.YES_NO
  );
  if (confirm !== ui.Button.YES) return;

  // Подтверждение приостанавливает скрипт, поэтому берём замок после него.
  const lock = LockService.getScriptLock();
  if (!lock.tryLock(10000)) {
    ui.alert('Трекер занят. Повторите применение переименований.');
    return;
  }
  let applied = 0;
  try {
    const count = sh.getLastRow() - 1;
    const current = count > 0 ? sh.getRange(2, 1, count, 6).getValues() : [];
    const active = new Set(getLatestNicks_(ss));
    pending.forEach(c => {
      const r = current[c.row - 2];
      if (!r || r[5] !== 'pending' || r[0] !== c.oldNick || r[1] !== c.newNick || r[2] !== c.uid) return;
      if (active.has(c.oldNick)) {
        log_('applyRenameCandidates: ' + c.oldNick + ' есть в последнем ростере, кандидат оставлен на проверку');
        return;
      }
      if (String(r[4]).includes('Type B')) {
        renameNickEverywhereTypeB_(ss, c.oldNick, c.newNick);
      } else {
        const al = ss.getSheetByName(SHEETS.ACTIVITY_LOG);
        const rows = al.getLastRow() - 1;
        const nicks = rows > 0 ? al.getRange(2, AL.NICK + 1, rows, 1).getValues().flat() : [];
        if (nicks.includes(c.oldNick) && nicks.includes(c.newNick)) {
          log_('applyRenameCandidates: ' + c.oldNick + ' → ' + c.newNick +
               ' оставлен на проверку. В Activity Log есть обе строки, их нужно сверить вручную.');
          return;
        }
        renameNickEverywhere_(ss, c.oldNick, c.newNick);
      }
      sh.getRange(c.row, 6).setValue('applied');
      applied++;
    });
    if (applied) rebuildReport_(ss);
  } finally {
    try { SpreadsheetApp.flush(); } finally { lock.releaseLock(); }
  }

  ui.alert(`✅ Применено переименований: ${applied}.`);
}


// Type B merge: consolidate the two Activity Log rows that exist when a player
// rejoins with a new nick.
//   OLD row: oldNick, status=left  — has full pre-departure history (points cache, lifetime)
//   NEW row: newNick, status=active — has post-rejoin history only (cycles=2, history empty)
// After merge: newNick row gets oldest join date + summed POINTS_LIFETIME. Its
// POINTS_HISTORY stays the new membership's own: leaving resets total, so the
// old nick's cycles are not in it.
// Old row marked 'superseded' so it's excluded from report queries.
function mergeActivityLogTypeB_(ss, oldNick, newNick) {
  const alSh = ss.getSheetByName(SHEETS.ACTIVITY_LOG);
  const lr   = alSh.getLastRow();
  if (lr <= 1) return;

  const data = alSh.getRange(2, 1, lr-1, AL_COLS).getValues();
  let oldIdx = -1, newIdx = -1;
  data.forEach((r, i) => {
    const n = r[AL.NICK];
    if (n === oldNick) oldIdx = i;
    if (n === newNick) newIdx = i;
  });

  if (oldIdx === -1) {
    // Old nick not found — nothing to merge, just ensure status=active
    log_('mergeActivityLogTypeB_: ' + oldNick + ' не найден в Activity Log, пропуск merge');
    return;
  }

  const oldRow = data[oldIdx];

  if (newIdx === -1) {
    // No separate new row — simply rename old row and reactivate
    alSh.getRange(oldIdx + 2, AL.NICK + 1).setValue(newNick);
    alSh.getRange(oldIdx + 2, AL.STATUS + 1).setValue('active');
    log_('mergeActivityLogTypeB_: только переименование (' + oldNick + ' → ' + newNick + ')');
    return;
  }

  const newRow = data[newIdx];

  // Merge POINTS_HISTORY: combine old + new cycle maps, keep last POINTS_HISTORY_CYCLES cycles
  const parseHistory = h => {
    const map = {};
    if (!h) return map;
    String(h).split('|').forEach(part => {
      const [c, p] = part.split(':');
      const cn = parseInt(c), pn = parseInt(p);
      if (!isNaN(cn) && !isNaN(pn)) map[cn] = pn;
    });
    return map;
  };
  const serializeHistory = (map, maxCycles) => {
    return Object.entries(map)
      .map(([c,p]) => [parseInt(c), parseInt(p)])
      .sort((a,b) => b[0]-a[0])
      .slice(0, maxCycles)
      .map(([c,p]) => c + ':' + p)
      .join('|');
  };

  // История очков старого ника НЕ переносится: уход обнуляет total, и
  // заработанное до ухода в нём не отражено (эксперимент 25.09). Пересчёт
  // и так режет вход по возвращению (rejoinCut_, смена даты вступления).
  const merged = parseHistory(newRow[AL.POINTS_HISTORY]);
  const mergedHistStr = serializeHistory(merged, POINTS_HISTORY_CYCLES);

  const oldLifetime = parseInt(oldRow[AL.POINTS_LIFETIME]) || 0;
  const newLifetime = parseInt(newRow[AL.POINTS_LIFETIME]) || 0;
  const mergedLifetime = oldLifetime + newLifetime;

  // Use earlier of the two LAST_PROC_CYCLE values as we want full history recomputed
  const oldProcCycle = parseInt(oldRow[AL.LAST_PROC_CYCLE]) || 0;
  const newProcCycle = parseInt(newRow[AL.LAST_PROC_CYCLE]) || 0;
  const mergedProcCycle = Math.max(oldProcCycle, newProcCycle); // keep highest so recompute only runs forward

  // Write merged data into the new (active) row
  const updateRange = alSh.getRange(newIdx + 2, 1, 1, AL_COLS);
  const updatedRow  = newRow.slice(); // copy
  updatedRow[AL.POINTS_HISTORY]   = mergedHistStr;
  updatedRow[AL.POINTS_LIFETIME]  = mergedLifetime;
  updatedRow[AL.LAST_PROC_CYCLE]  = mergedProcCycle;
  updatedRow[AL.LAST_PROC_TOTAL]  = parseInt(newRow[AL.LAST_PROC_TOTAL]) || 0;   // total нового членства
  keepOfficerMarks_(updatedRow, oldRow);
  updateRange.setValues([updatedRow]);

  // Mark old row superseded
  alSh.getRange(oldIdx + 2, AL.NICK   + 1).setValue('[OLD→' + newNick + '] ' + oldNick);
  alSh.getRange(oldIdx + 2, AL.STATUS + 1).setValue('superseded');

  log_('mergeActivityLogTypeB_: merged ' + oldNick + '→' + newNick +
       ' | lifetime old=' + oldLifetime + ' new=' + newLifetime + ' merged=' + mergedLifetime +
       ' | history cycles=' + Object.keys(merged).length);
}

// Отметки офицера из старой строки — туда, где в новой пусто.
function keepOfficerMarks_(row, oldRow) {
  AL_OFFICER.forEach(c => { if (!row[c]) row[c] = oldRow[c]; });
}

// Type B: merge the two Activity Log rows and REMOVE the matching Alumni
// row entirely (not rename it).
// Why remove, not rename (found via auditPlayersDeep on a real case):
// the intended rule is "remove from Alumni, the player is back", but this function
// used to only RENAME the Alumni row's nick field, leaving its stale
// left_cycle (from the OLD departure) intact. getPurgeableAlumniNicks_ reads
// that left_cycle to decide purge eligibility — an old, long-past left_cycle
// under the player's NEW nick made every nightly maintenance run treat an
// ACTIVE, currently-playing member as "long departed" and wipe their entire
// Snapshots + Activity Log history on repeat, forever, every single night.
// Removing the Alumni row outright (they're not alumni anymore — they
// returned) eliminates the stale left_cycle and the purge trigger with it.
function renameNickEverywhereTypeB_(ss, oldNick, newNick) {
  migrateActivityLogSchema_(ss);
  snapshotArchiveRename_(ss, oldNick, newNick);
  mergeActivityLogTypeB_(ss, oldNick, newNick);
  // Snapshots: rename, same as Type A — this IS this player's own history.
  const snapSh = ss.getSheetByName(SHEETS.SNAPSHOTS);
  const snapLR = snapSh.getLastRow();
  if (snapLR > 1) {
    const range = snapSh.getRange(2, SC.NICK+1, snapLR-1, 1);
    const data  = range.getValues();
    let changed = 0;
    const updated = data.map(r => {
      if (r[0] === oldNick) { changed++; return [newNick]; }
      return r;
    });
    if (changed > 0) range.setValues(updated);
    log_('renameNickEverywhereTypeB_: Snapshots — ' + changed + ' row(s) ' + oldNick + '→' + newNick);
  }

  // Alumni: REMOVE the matching row(s) entirely — the player is active again,
  // they are not "alumni" anymore. Renaming (old behavior) left a stale
  // left_cycle that repeatedly triggered false-positive purges.
  const alumSh = ss.getSheetByName(SHEETS.ALUMNI);
  const alumLR = alumSh.getLastRow();
  if (alumLR > 1) {
    const alumData = alumSh.getRange(2, 1, alumLR-1, Math.min(AA_COLS, alumSh.getLastColumn())).getValues();
    const kept = alumData.filter(r => r[AA.NICK] !== oldNick);
    const removed = alumData.length - kept.length;
    if (removed > 0) {
      alumSh.getRange(2, 1, alumLR-1, alumSh.getLastColumn()).clearContent();
      if (kept.length > 0) alumSh.getRange(2, 1, kept.length, kept[0].length).setValues(kept);
      log_('renameNickEverywhereTypeB_: Alumni — removed ' + removed + ' row(s) for ' + oldNick +
           ' (player returned, no longer alumni — prevents stale left_cycle from triggering false purges)');
    }
  }

  // Migrate UID map entry
  const map = getUidMap_();
  if (map[oldNick]) { map[newNick] = map[oldNick]; delete map[oldNick]; saveUidMap_(map); }
  wtModulesRename_(ss, oldNick, newNick);
}

function renameNickEverywhere_(ss, oldNick, newNick) {
  snapshotArchiveRename_(ss, oldNick, newNick);
  const targets = [
    { name: SHEETS.SNAPSHOTS,    col: SC.NICK },
    { name: SHEETS.ACTIVITY_LOG, col: AL.NICK },
    { name: SHEETS.ALUMNI,       col: AA.NICK },
  ];

  targets.forEach(t => {
    const sh = ss.getSheetByName(t.name);
    const lr = sh.getLastRow();
    if (lr <= 1) return;
    const range = sh.getRange(2, t.col+1, lr-1, 1);
    const data  = range.getValues();
    let changed = 0;
    const updated = data.map(r => {
      if (r[0] === oldNick) { changed++; return [newNick]; }
      return r;
    });
    if (changed > 0) range.setValues(updated);
    log_('renameNickEverywhere_: ' + t.name + ' — ' + changed + ' row(s) ' + oldNick + '→' + newNick);
  });

  // Migrate the UID map entry
  const map = getUidMap_();
  if (map[oldNick]) { map[newNick] = map[oldNick]; delete map[oldNick]; saveUidMap_(map); }
  // Модули, хранящие ники (полковые), переименовывают у себя.
  wtModulesRename_(ss, oldNick, newNick);
}


//  Normalize any timestamp value (Date or string) to ISO string for consistent comparison.
function tsToStr_(val) {
  if (!val) return '';
  if (val instanceof Date) return val.toISOString();
  return val.toString();
}

//  Get nicks from the most recent snapshot.
function getLatestNicks_(ss) { return getLatestRows_(ss).map(r => r[SC.NICK]); }

// Строки последнего снимка.
function getLatestRows_(ss) {
  const sh = ss.getSheetByName(SHEETS.SNAPSHOTS);
  const lr = sh.getLastRow();
  if (lr <= 1) return [];
  const data = sh.getRange(2, 1, lr-1, 7).getValues();
  const latestTs = data.reduce((mx,r) => tsToStr_(r[SC.TS]) > tsToStr_(mx) ? r[SC.TS] : mx, '');
  return data.filter(r => tsToStr_(r[SC.TS]) === tsToStr_(latestTs));
}

function validateMembers_(members) {
  if (!members || !Array.isArray(members))         { log_('validate: null');        return false; }
  if (members.length < CONFIG.MIN_MEMBERS_SANITY)  { log_('validate: too few');     return false; }
  if (members.length > CONFIG.MAX_MEMBERS_SANITY)  { log_('validate: too many');    return false; }
  if (members.some(m => !m.nick || !m.nick.trim())) { log_('validate: empty nick'); return false; }
  return true;
}

function configReadReset_() {
  if (WT_PERF_) WT_PERF_.configRows = null;
}

function configRead_(ss) {
  const rows = wtPerfSpan_('configRead', () => ss.getSheetByName(SHEETS.CONFIG).getDataRange().getValues());
  wtPerfCount_('configSheetReads');
  return configHeal_(ss, rows);
}

let CONFIG_HEALING_ = false;

// Число в ячейке с форматом даты Sheets отдаёт датой: 67 — это 07.03.1900. Для ключей,
// где ждут число, возвращается само число; r.healed — формат ячейки ещё чужой.
function configHeal_(ss, rows, settings) {
  // Описание модуля может само читать Config — второй раз внутрь не заходим.
  if (CONFIG_HEALING_) return rows;
  CONFIG_HEALING_ = true;
  try { rows.forEach(function (r) {
    if (!(r[1] instanceof Date) || !configIsNumber_(String(r[0]).trim(), settings)) return;
    const n = sheetSerial_(r[1], ss.getSpreadsheetTimeZone());
    if (n > CONFIG_DATE_SERIAL && !configMayBeBig_(String(r[0]).trim(), settings)) return;
    r[1] = n;
    r.healed = true;
  }); } finally { CONFIG_HEALING_ = false; }
  return rows;
}

// Порядковый номер даты в Sheets: дни от 30.12.1899 по часам таблицы. Пояса 1900 года —
// с секундами, и обратный пересчёт может разойтись на них, поэтому почти целое — целое.
function sheetSerial_(date, tz) {
  const p = Utilities.formatDate(date, tz, 'yyyy-MM-dd-HH-mm-ss').split('-').map(Number);
  const n = (Date.UTC(p[0], p[1] - 1, p[2], p[3], p[4], p[5]) - Date.UTC(1899, 11, 30)) / 86400000;
  return Math.abs(n - Math.round(n)) < 0.001 ? Math.round(n) : Number(n.toFixed(5));
}

function getConfig_(ss, key) {
  let row;
  if (WT_PERF_ && CONFIG.RUN_CACHED_SHEET_KEYS.has(key)) {
    const cache = WT_PERF_.configRows || (WT_PERF_.configRows = new Map());
    const id = ss.getId();
    const cached = cache.get(id);
    row = cached && cached.find(r => r[0] === key);
    // Модули дописывают отсутствующие настройки через appendRow.
    if (!row) {
      const rows = configRead_(ss).filter(r => CONFIG.RUN_CACHED_SHEET_KEYS.has(r[0]));
      cache.set(id, rows);
      row = rows.find(r => r[0] === key);
    }
  } else {
    row = configRead_(ss).find(r => r[0] === key);
  }
  return row ? row[1].toString() : null;
}

// Несколько настроек одним чтением листа. В отличие от getConfig_, отсутствие
// строки повторного чтения не вызывает: после обновления новых строк в листе ещё нет.
function getSettings_(ss, keys) {
  let rows;
  if (WT_PERF_) {
    const cache = WT_PERF_.configRows || (WT_PERF_.configRows = new Map()), id = ss.getId();
    rows = cache.get(id);
    if (!rows) cache.set(id, rows = configRead_(ss).filter(r => CONFIG.RUN_CACHED_SHEET_KEYS.has(r[0])));
  } else rows = configRead_(ss);
  const out = {};
  keys.forEach(k => { const r = rows.find(x => x[0] === k); out[k] = r ? String(r[1]).trim() : ''; });
  return out;
}

function setConfig_(ss, key, value) {
  const sh = ss.getSheetByName(SHEETS.CONFIG);
  // Положение строки могло измениться с момента чтения настройки.
  const d  = configRead_(ss);
  const ri = d.findIndex(r => r[0]===key);
  configReadReset_();
  if (ri>=0) {
    const cell = sh.getRange(ri+1, 2);
    if (d[ri].healed) cell.setNumberFormat(CONFIG_PLAIN_FORMAT);
    cell.setValue(value);
  }
  else        sh.appendRow([key, value, '']);
  // Следующее чтение получает значение Sheets: null очищает ячейку,
  // формула вычисляется, а строка может быть приведена к другому типу.
}

// Normalize role strings from the clan page.
// Handles both "Deputy" and "clan/deputy" formats.
function normalizeRole_(raw) {
  if (!raw) return 'Private';
  const r = raw.toLowerCase().replace(/^clan\//, '').trim();
  if (r === 'commander') return 'Commander';
  if (r === 'deputy')    return 'Deputy';
  if (r === 'officer')   return 'Officer';
  if (r === 'sergeant')  return 'Sergeant';
  if (r === 'private')   return 'Private';
  if (r === 'rookie')    return 'Rookie';
  return raw.trim();
}

// Role badges (Block 1.1): distinct icon per rank. All ranks — including
// Sergeant — are treated identically: icon only, no per-role cell coloring
// (a full-cell font color override for one rank broke the visual design of
// the roster tables; a proper partial-cell rich-text color wasn't worth the
// complexity for a cosmetic detail).
function roleIcon_(role) {
  const r = (role||'').toLowerCase();
  if (r.includes('commander')) return '👑';
  if (r.includes('deputy'))    return '🌟';
  if (r.includes('officer'))   return '🔸';
  if (r.includes('sergeant'))  return '🔺';
  return '·';
}

//  Format missions profile object → "a|r|s" string.
function fmtM_(profile) {
  return `${profile.missions_arcade||0}|${profile.missions_realistic||0}|${profile.missions_sim||0}`;
}

//  Parse "a|r|s" string → {a, r, s, total}.
function parseMStr_(str) {
  if (!str) return {a:0,r:0,s:0,total:0};
  const p = str.split('|').map(v => parseInt(v)||0);
  return {a:p[0]||0, r:p[1]||0, s:p[2]||0, total:(p[0]||0)+(p[1]||0)+(p[2]||0)};
}

// Parse play time string → hours (float).
// Handles:
//   "10d 9h"  → 249
//   "0h 20m"  → 0.33
//   "1.2 M"   → 864  (months: 1.2 × 30 × 24)
//   "N/A"     → null
function parsePlayTime_(str) {
  if (!str || str === 'N/A' || str === '') return null;
  str = str.trim();

  const mthMatch = str.match(/^(\d+\.?\d*)\s*M$/i);
  if (mthMatch) return parseFloat(mthMatch[1]) * 30 * 24;

  let h = 0;
  const d   = str.match(/(\d+)d/);
  const hr  = str.match(/(\d+)h/);
  const min = str.match(/(\d+)m(?!o)/i); // minutes, not months

  if (d)   h += parseInt(d[1]) * 24;
  if (hr)  h += parseInt(hr[1]);
  if (min) h += parseInt(min[1]) / 60;

  return h > 0 ? h : null;
}

function safeInt_(str) {
  if (!str || str === 'N/A') return 0;
  const n = parseInt(str.replace(/[^\d]/g,''));
  return isNaN(n) ? 0 : n;
}

//  Format Date → "YYYY-MM-DD HH:MM UTC" string.
function fmtTs_(date) {
  return date.toISOString().replace('T',' ').substring(0,16) + ' UTC';
}

//  Parse "YYYY-MM-DD HH:MM UTC" (fmtTs_ output) back into a Date. Returns null if unparseable.
function parseTs_(str) {
  if (!str) return null;
  const m = str.toString().match(/^(\d{4})-(\d{2})-(\d{2}) (\d{2}):(\d{2})/);
  if (!m) return null;
  return new Date(Date.UTC(+m[1], +m[2]-1, +m[3], +m[4], +m[5]));
}

// last_seen has two independent write sources (Signal 1: total_activity delta,
// Signal 2: Replay API). Neither should blindly overwrite the other — always
// keep whichever timestamp is chronologically LATER (closer to the truth).
// Falls back gracefully if either value is empty/unparseable.
function mergeLastSeen_(existingStr, candidateStr) {
  const e = parseTs_(existingStr);
  const c = parseTs_(candidateStr);
  if (!c) return existingStr || '';
  if (!e) return candidateStr;
  return c.getTime() > e.getTime() ? candidateStr : existingStr;
}

// Compact per-cycle battle-count encoding for Activity Log's
// battles_by_cycle column: {9:17, 8:3, 7:20} → "9:17|8:3|7:20"
// (most-recent-cycle-first, capped at REPLAY_BATTLES_MAX_CYCLES entries).
// This is precise, Replay-API-derived data — durable in the sheet itself,
// not dependent on the PropertiesService cache surviving.
//  Salvage: remove NaN/undefined garbage generated by the old _status bug.
function sanitizePointsHistory_(str) {
  if (!str) return '';
  return str.toString().split('|').filter(p => {
    const parts = p.split(':');
    if (parts.length !== 2) return false;
    const c = parseInt(parts[0]), v = parseInt(parts[1]);
    return !isNaN(c) && !isNaN(v);
  }).join('|');
}

//  Encode per-cycle status map → "11:manual|10:ok|9:estimated".
function encodeCycleStatus_(map) {
  if (!map || !Object.keys(map).length) return '';
  return Object.entries(map)
    .filter(([k]) => !isNaN(parseInt(k)))
    .sort((a, b) => parseInt(b[0]) - parseInt(a[0]))
    .slice(0, POINTS_HISTORY_CYCLES)
    .map(([c, s]) => c + ':' + s)
    .join('|');
}

//  Decode per-cycle status string → { 11: 'manual', 10: 'ok', ... }.
function decodeCycleStatus_(str) {
  const result = {};
  if (!str) return result;
  str.toString().split('|').forEach(pair => {
    const idx = pair.indexOf(':');
    if (idx === -1) return;
    const c = parseInt(pair.slice(0, idx));
    const v = pair.slice(idx + 1);
    if (!isNaN(c) && v) result[c] = v;
  });
  return result;
}

// Ячейку-приёмник форматировать как '@': иначе Sheets прочитает «11:360»
// как время. Хранится только POINTS_HISTORY_CYCLES последних циклов.
function encodePointsHistory_(byC) {
  if (!byC || !Object.keys(byC).length) return '';
  const cycles = Object.keys(byC)
    .map(Number)
    .filter(c => !isNaN(c))            // PR 5.3: guard against _status keys
    .sort((a, b) => b - a)
    .slice(0, POINTS_HISTORY_CYCLES);
  return cycles.map(c => c + ':' + byC[c]).join('|');
}

// Decode "11:360|10:360|..." → { 11:360, 10:360, ... }
// Returns {} for empty/invalid input.
function decodePointsHistory_(str) {
  const result = {};
  if (!str) return result;
  str.toString().split('|').forEach(pair => {
    const p = pair.split(':');
    if (p.length === 2) {
      const c = parseInt(p[0]), v = parseInt(p[1]);
      if (!isNaN(c) && !isNaN(v)) result[c] = v;
    }
  });
  return result;
}

// Manual trigger: recalculates corrected points history for all current members
// from Snapshots using the 30d-window formula. Writes results to Activity Log
// and populates Points Review sheet with any pending/conflict/estimated cases.
// Сообщает об ошибке тем каналом, который доступен: диалогом или логом.
function fail_(quiet, ui, msg) {
  if (quiet) log_(msg); else ui.alert(msg);
}

// Пункт меню. Отдельная функция, потому что addItem умеет передавать только
// имя — аргумент silent из меню не задать, а вызов runPointsRecalculation
// без аргументов должен остаться разговорчивым для человека.
function runPointsRecalculationManual() {
  runPointsRecalculation(false);
}

// Пересчёт очков по всем игрокам.
//
// silent=true — без единого обращения к UI: подтверждения, ошибки и итог
// уходят только в лог. Нужно для вызова из кода и из триггера: в обоих
// случаях SpreadsheetApp.getUi() бросает исключение, и функция падала бы
// на первой же строке, ничего не посчитав.
//
// Из меню вызывается runPointsRecalculationManual() — обёртка с диалогами.
//
// Замок. Тихий режим своего не берёт: его зовёт runClanSnapshot, который
// уже держит скриптовый замок, а вложенный releaseLock снял бы замок снимка.
// Из меню замок берётся здесь — после подтверждения и до итогового окна,
// чтобы человек, читающий диалог, не задерживал снимок. Без замка ручной
// пересчёт шёл бы параллельно с батчами, а он пишет очковый блок всех
// строк разом.
function runPointsRecalculation(silent) {
  // GAS передаёт триггерам объект события первым аргументом — он истинный,
  // и без этой проверки запуск по расписанию считался бы silent=true
  // случайно, а не по решению. Здесь это безвредно, но полагаться на
  // случайность нельзя: та же ловушка уже стоила нам cycle_number.
  const quiet = (silent === true);
  const ui    = quiet ? null : SpreadsheetApp.getUi();

  if (!quiet) {
    const confirm = ui.alert(
      '📊 Пересчёт очков активности',
      'Выполнит пересчёт очков для всех игроков по формуле 30-дневного окна.\n\n' +
      'Игроки с неопределёнными значениями появятся в листе "📋 Points Review"\n' +
      'для ручной коррекции офицером.\n\n' +
      'Продолжить?',
      ui.ButtonSet.YES_NO
    );
    if (confirm !== ui.Button.YES) return;
  }

  let lock = null;
  if (!quiet) {
    SpreadsheetApp.getActiveSpreadsheet().toast('Жду, пока закончится снимок или проход по реплеям…', '📊 Пересчёт', 5);
    lock = LockService.getScriptLock();
    if (!lock.tryLock(30000)) {
      ui.alert('⏳ Сейчас идёт снимок или проход по реплеям. Повтори через пару минут.');
      return;
    }
  }

  let res;
  try {
    res = recalcAllPoints_(quiet, ui);
  } finally {
    if (lock) lock.releaseLock();
  }
  if (!res) return;

  // toast, а не alert: после галочки в Config окно ждёт ответа и тратит минуты триггеров.
  if (!quiet) SpreadsheetApp.getActiveSpreadsheet().toast(
    `Обновлено игроков: ${res.updatedCount}. ` +
    (res.failed.length ? `⚠️ Не посчитаны, оставлены прежние значения: ${res.failed.join(', ')}. ` : '') +
    (res.openCount
      ? `Требуют проверки: ${res.openCount}. Заполни "manual_input" на листе "${SHEETS.POINTS_REVIEW}" и нажми "🔧 Применить ручные коррекции".`
      : 'Ручная коррекция не требуется.'),
    '✅ Пересчёт завершён', res.openCount || res.failed.length ? 30 : 10
  );
  log_('runPointsRecalculation: updated=' + res.updatedCount +
       ', review_items=' + res.total + ' (открытых ' + res.openCount + ')' +
       (res.failed.length ? ', не посчитаны: ' + res.failed.join(', ') : ''));
}

// Alumni: ник → последний уход { cycle, ts }. ts — last_ts, последний
// снимок, где игрок ещё был в полку; у строк до его появления — null.
function alumniExits_(ss) {
  const sh = ss.getSheetByName(SHEETS.ALUMNI);
  const out = {};
  if (!sh || sh.getLastRow() <= 1) return out;
  sh.getRange(2, 1, sh.getLastRow() - 1, AA_COLS).getValues().forEach(function (r) {
    const n = String(r[AA.NICK] || '').trim();
    const lc = parseInt(r[AA.LEFT_CYCLE]);
    if (!n || !isFinite(lc)) return;
    const d = r[AA.LAST_TS] ? parseSnapTs_(r[AA.LAST_TS]) : null;
    const e = { cycle: lc, ts: d ? d.getTime() : null };
    const o = out[n];
    if (!o || lc > o.cycle || (lc === o.cycle && (e.ts || 0) > (o.ts || 0))) out[n] = e;
  });
  return out;
}

// Вернувшийся после ухода: с какого снимка считать очки.
// Возвращает { ts, cycle, why } первого снимка нового членства или null.
//
// Уход из полка обнуляет total — всегда, даже на полчаса внутри цикла
// (эксперимент 25.09: 48 → кик → возврат → 0; второй случай 16.09 →
// 19.09). Заработанное до ухода в total больше не отражено, и движок,
// продолжая историю по старым снимкам, получил бы сумму окна, которой в
// total нет (knowledge.md §8, п. 3). Поэтому вход движка режется по последнему возвращению.
//
// Возвращение видно двумя способами, берётся самое позднее:
//   запись в Alumni     — первый снимок после last_ts ухода (у старых строк
//                         без last_ts — после цикла ухода);
//   смена даты          — в снимках дата вступления сменилась на более
//   вступления            позднюю. Ловит и уход между двумя снимками,
//                         которого Alumni не видит, и Type B, где строки
//                         Alumni старого ника удалены.
// Разрыв в снимках сам по себе уходом не считается: сбой сбора (цикл 17)
// выглядит так же.
//
// Условия «total == 0 после возвращения» больше нет. Оно оставалось от
// модели «короткий уход total не трогает» и склеило бы историю, если до
// первого снимка после возвращения успело прийти вливание.
//
// Снимки не удаляются — режется только вход расчёта (playerPointsInput_).
function rejoinCut_(playerSnaps, exit) {
  const tsOf = function (r) { const d = parseSnapTs_(r[SC.TS]); return d ? d.getTime() : NaN; };
  const rows = playerSnaps.slice().sort(function (a, b) { return tsOf(a) - tsOf(b); });
  let idx = -1, why = '';

  if (exit && isFinite(exit.cycle)) {
    const i = rows.findIndex(exit.ts
      ? function (r) { return tsOf(r) > exit.ts; }
      : function (r) { return r[SC.CYCLE] > exit.cycle; });
    if (i > 0) { idx = i; why = 'Alumni'; }
  }
  for (let i = 1; i < rows.length; i++) {
    const a = joinDateMs_(rows[i - 1][SC.JOIN]), b = joinDateMs_(rows[i][SC.JOIN]);
    if (a !== null && b !== null && b > a && i > idx) { idx = i; why = 'дата вступления'; }
  }
  if (idx <= 0) return null;
  return { ts: tsOf(rows[idx]), cycle: rows[idx][SC.CYCLE], why: why };
}

// Дата вступления из снимка: «25.09.2026» или Date. null — не разобрать.
function joinDateMs_(v) {
  if (v instanceof Date) return isNaN(v.getTime()) ? null : Date.UTC(v.getFullYear(), v.getMonth(), v.getDate());
  const m = String(v || '').match(/^(\d{2})\.(\d{2})\.(\d{4})$/);
  return m ? Date.UTC(+m[3], +m[2] - 1, +m[1]) : null;
}

// Тело пересчёта. Возвращает итог или ничего, если считать не из чего.
function recalcAllPoints_(quiet, ui) {
  const ss      = SpreadsheetApp.getActiveSpreadsheet();
  const alogSh  = ss.getSheetByName(SHEETS.ACTIVITY_LOG);

  const allSnaps = snapshotHistoryRows_(ss);
  if (!allSnaps.length) { return fail_(quiet, ui, '❌ Нет данных в Snapshots.'); }
  const alogLR   = alogSh.getLastRow();
  if (alogLR <= 1) { return fail_(quiet, ui, '❌ Activity Log пуст.'); }
  migrateActivityLogSchema_(ss);

  const alogData = alogSh.getRange(2, 1, alogLR-1, AL_COLS).getValues();
  // Читается один раз на весь пересчёт: лист маленький, а нужен каждому
  // игроку. См. rejoinCut_.
  const exits = alumniExits_(ss);
  const nickIdx = Object.create(null);
  alogData.forEach((r, i) => { nickIdx[r[AL.NICK]] = i; });
  const snapsByNick = snapshotsByNick_(allSnaps);

  // Колонки 14..22 идут подряд, и пересчёт пишет их одним setValues в
  // конце, а не поячеечно: ~10 записей на игрока давали больше 2000
  // операций, и их сброс при завершении снимка упирался в тайм-аут Sheets.
  // Строки без пересчёта возвращаются в лист такими, какими прочитаны.
  // ON_VACATION (23) в блок не входит — её правит офицер.
  const PB_FIRST = AL.POINTS_HISTORY;
  const PB_LAST  = AL.CYCLES_LIFETIME;
  const pointsBlock = alogData.map(r => r.slice(PB_FIRST, PB_LAST + 1));

  const allReviewItems = [];
  const failed = [], cycleNow = getCycleNumber(new Date());
  let updatedCount = 0;

  Object.keys(nickIdx).forEach(nick => {
    const idx        = nickIdx[nick];
    const alRow      = alogData[idx];
    const allPlayerSnaps = snapsByNick[nick] || [];

    // Сбой на одном игроке не обрывает пересчёт: в его строке остаются прежние
    // значения, а не нули.
    let x, result;
    try {
      x = playerPointsInput_(alRow, allPlayerSnaps, exits[nick]);
      if (x.cut !== null) {
        log_('recalcAllPoints_: ' + nick + ' вернулся в цикле ' + x.cut.cycle +
             ' (видно по: ' + x.cut.why + '), считаем с возвращения: ' +
             x.snaps.length + ' снимков из ' + allPlayerSnaps.length);
      }
      if (x.snaps.length < 2) return;
      result = computePlayerPoints_(x, cycleNow);
    } catch (e) {
      failed.push(nick);
      allReviewItems.push({ nick: nick, cycle: cycleNow - 1, status: PS_CONFLICT, deltaTotal: 0, suggested: '', scope: 'window',
        reason: 'Очки игрока не посчитаны (сбой), в таблице прежние значения. Подробности — в журнале выполнения.' });
      log_('❌ recalcAllPoints_: ' + nick + ' не посчитан, оставлены прежние значения: ' + (e && e.stack || e));
      return;
    }

    const block = pointsBlock[idx];
    const put   = function (col, v) { block[col - PB_FIRST] = v; };
    put(AL.POINTS_HISTORY,      encodePointsHistory_(result.history));
    put(AL.POINTS_CYCLE_STATUS, encodeCycleStatus_(result.statusMap));
    put(AL.POINTS_LIFETIME,     result.pointsLifetime  || 0);
    put(AL.LAST_PROC_CYCLE,     result.lastProcCycle   || 0);
    put(AL.LAST_PROC_TOTAL,     result.lastProcTotal   || 0);
    // Проверка на ПУСТО, а не на falsy: startCycle=0 и initialTotal=0 —
    // законные значения, и '!value' переписывал бы якорь каждый прогон,
    // из-за чего он дрейфовал вслед за ночным сжатием Snapshots.
    const _blank = function (v) { return v === '' || v === null || v === undefined; };
    if (_blank(alogData[idx][AL.START_CYCLE]))   put(AL.START_CYCLE,   result.startCycle   || 0);
    if (_blank(alogData[idx][AL.INITIAL_TOTAL])) put(AL.INITIAL_TOTAL, result.initialTotal || 0);
    // Never DECREASE cyclesLifetime automatically. Some cycles can be
    // permanently unrecoverable from Snapshots (e.g. an early Alumni-purge
    // bug wiped history before any backup existed — seen in a real case),
    // so the computed value is only a proven FLOOR from available data, not
    // the true total. An officer can manually raise this number directly in
    // Activity Log after checking the player's real in-game reward history
    // (warthunder.com profile) — that correction must survive future
    // recalculations. Genuine automatic increases (as new cycles complete)
    // still work fine since the computed value naturally grows over time.
    const existingCyclesLifetime = parseInt(alogData[idx][AL.CYCLES_LIFETIME]) || 0;
    put(AL.CYCLES_LIFETIME, Math.max(existingCyclesLifetime, result.cyclesLifetime || 0));
    put(AL.POINTS_STATUS,   result.status);
    updatedCount++;

    if (result.reviewItems.length) {
      result.reviewItems.forEach(item => {
        allReviewItems.push(Object.assign({ nick }, item));
      });
    }
  });

  if (updatedCount) {
    const n = pointsBlock.length;
    // Формат '@' до записи: одиночное «31:360» иначе станет временем.
    alogSh.getRange(2, AL.POINTS_HISTORY      + 1, n, 1).setNumberFormat('@');
    alogSh.getRange(2, AL.POINTS_CYCLE_STATUS + 1, n, 1).setNumberFormat('@');
    alogSh.getRange(2, PB_FIRST + 1, n, PB_LAST - PB_FIRST + 1).setValues(pointsBlock);
  }

  // Карантин чистки: цикл изолирован, потому что его снимки противоречивы
  // (падение total внутри цикла, span > MAX_PER_CYCLE, единственный снимок
  // в окне задержки Gaijin). Движок про это не знает и считает по тем же
  // данным молча. Сшивка живёт здесь, а не в ядре: иначе ядро получит
  // зависимость от подсистемы хранения.
  // Карта ручных правок: цикл, принятый офицером, вопросов не вызывает даже
  // если его снимки в карантине — человек уже посмотрел и решил. Ядро своим
  // строкам такой фильтр ставит само, карантинным — некому, они рождаются
  // здесь. Без этого цикл с потерей на клампе вернулся бы сразу после того, как его
  // закрыли вручную.
  const manualByNick = {};
  alogData.forEach(function (r) {
    const st = decodeCycleStatus_(r[AL.POINTS_CYCLE_STATUS] || '');
    const set = {};
    Object.keys(st).forEach(function (c) { if (st[c] === PS_MANUAL) set[c] = true; });
    manualByNick[r[AL.NICK]] = set;
  });

  readQuarantineItems_(ss, currentCycleForReview_(), manualByNick).forEach(function (q) {
    allReviewItems.push(q);
  });

  // Классификация строк перед записью. Движку ростер не нужен и не должен
  // быть известен — он считает по снимкам одного игрока. Знание о клане
  // живёт здесь, в оркестрации.
  const rosterSet = {};
  getLatestNicks_(ss).forEach(function (n) { rosterSet[n] = true; });
  allReviewItems.forEach(function (it) {
    // Ник вне ростера: логина не будет, вливание не придёт никогда (knowledge.md §8, п. 1).
    // Строку не удаляем — она свидетельство, но запрос к офицеру снимаем.
    if (!it.resolution && !rosterSet[it.nick]) it.resolution = 'left';
    if (!it.resolution) it.resolution = 'open';
  });
  const openCount = allReviewItems.filter(function (it) {
    return it.resolution === 'open' || it.resolution === 'needs-game-data';
  }).length;

  // Write Points Review sheet
  buildPointsReviewSheet_(ss, allReviewItems);
  rebuildReport_(ss, snapsByNick);

  return { updatedCount: updatedCount, total: allReviewItems.length, openCount: openCount, failed: failed };
}

//  Текущий цикл — в отдельной обёртке, чтобы читатели карантина и Review
//  брали его из одного места.
function currentCycleForReview_() { return getCycleNumber(new Date()); }

// Читает лист карантина и превращает изолированные циклы в строки Review.
// Лист пишет wt_maintenance (writeQuarantineSheet_). Если файла чистки
// в проекте нет или прогон ещё не делался — листа не будет, и это не ошибка:
// возвращаем пусто.
// Преобразование номера: в карантине лежит цикл СНИМКА, движок кредитует
// cycle-1. Снимки цикла C несут вливание за C-1 — см. knowledge.md §1.
function readQuarantineItems_(ss, currentCycle, manualByNick) {
  const sh = ss.getSheetByName('🗄 Snapshot Quarantine');
  if (!sh || sh.getLastRow() <= 1) return [];

  const data = sh.getRange(2, 1, sh.getLastRow() - 1, 6).getValues();
  const out  = [];
  data.forEach(function (r) {
    const nick  = String(r[0] || '').trim();
    const snapC = parseInt(r[1]);
    if (!nick || isNaN(snapC)) return;

    const credited = snapC - 1;
    if (currentCycle - credited > POINTS_HISTORY_CYCLES) return;  // вне окна очков
    const manual = (manualByNick || {})[nick] || {};
    if (manual[credited]) return;                                  // офицер уже решил

    out.push({
      nick: nick, cycle: credited, status: PS_ESTIMATED,
      reason: 'Карантин чистки: снимки цикла ' + snapC + ' противоречивы (' +
              String(r[3] || 'без пояснения') + '). Значение посчитано по этим же ' +
              'снимкам и может быть неверным. Проверять по истории наград.',
      deltaTotal: '', suggested: '', replayConfirmed: false,
      resolution: 'quarantine', resolvedCycle: '',
    });
  });
  return out;
}

// Подпись цикла для офицерских листов: «31 (11.09)».
// В скобках — дата НАЧИСЛЕНИЯ, то есть конец цикла: именно этой датой награда
// подписана во всплывающем окне «Активность — ник» в игре. Сверяя лист с
// игровой историей, офицер читает даты, а не номера, и пересчитывать их в
// уме — лишняя работа и лишний источник ошибок.
// Номер остаётся первым символом не случайно: applyManualPointsCorrections
// берёт цикл через parseInt, а он читает ведущее число и игнорирует хвост.
// Поэтому колонка остаётся машиночитаемой без переиндексации листа.
function cycleLabel_(c) {
  const n = parseInt(c);
  if (isNaN(n)) return String(c);
  const end = getCycleDates_(n).end;
  const dd  = String(end.getUTCDate()).padStart(2, '0');
  const mm  = String(end.getUTCMonth() + 1).padStart(2, '0');
  return n + ' (' + dd + '.' + mm + ')';
}

/** Ширина листа Points Review и признак «строка ждёт решения офицера». */
const PR_COLS = 11;
function PR_IS_OPEN_(resolution) {
  const r = String(resolution || 'open');
  return r === 'open' || r === 'needs-game-data' ||
         r === 'window-balance' || r === 'quarantine';
}

// Populate the Points Review sheet with items needing officer attention.
// Each row = one cycle for one player. Officer fills "manual_input" column
// and clicks "🔧 Применить ручные коррекции" to commit values.
function buildPointsReviewSheet_(ss, reviewItems) {
  let prSh = ss.getSheetByName(SHEETS.POINTS_REVIEW);
  if (!prSh) {
    prSh = ss.insertSheet(SHEETS.POINTS_REVIEW);
  }

  // Ensure header exists in row 1 (idempotent — safe on new and old sheets)
  // resolution / resolved_cycle дописаны В КОНЕЦ: индексы 1..9 не двигаются,
  // manual_input остаётся восьмой колонкой, applyManualPointsCorrections
  // и acceptAllEstimated читают прежние позиции.
  const ph = ['nick','cycle','status','reason','delta_total',
              'points_c11_stored','suggested_points','manual_input','applied',
              'resolution','resolved_cycle'];
  if (prSh.getRange(1, 1).getValue() !== 'nick') {
    if (prSh.getLastRow() > 0) prSh.insertRowBefore(1); // push existing data down
  }
  // Заголовок пишется всегда — иначе лист со старой шапкой из 9 колонок
  // никогда не получит две новые.
  prSh.getRange(1, 1, 1, ph.length).setValues([ph])
    .setFontWeight('bold').setBackground('#e67e22').setFontColor('#ffffff');
  prSh.setFrozenRows(1);
  prSh.getRange(2, 8, 1000, 1).setNumberFormat('@');

  // Clear existing unapplied rows (keep header in row 1)
  const lr = prSh.getLastRow();
  if (lr > 1) prSh.getRange(2, 1, lr-1, PR_COLS).clearContent().clearFormat();

  if (!reviewItems.length) {
    prSh.getRange('A2').setValue('✅ Все значения посчитаны автоматически — ручная коррекция не требуется.');
    return;
  }

  // Открытые вверх. Закрытые остаются в листе: строка — свидетельство,
  // а не мусор. Но решать по ним нечего, и наверху им не место.
  const sorted = reviewItems.slice().sort((a, b) => {
    const ao = PR_IS_OPEN_(a.resolution) ? 0 : 1;
    const bo = PR_IS_OPEN_(b.resolution) ? 0 : 1;
    return ao - bo || (a.cycle - b.cycle) || String(a.nick).localeCompare(String(b.nick));
  });

  const rows = sorted.map(item => [
    item.nick, cycleLabel_(item.cycle), item.status,
    item.reason, item.deltaTotal, item.storedC11 || 0,
    item.suggested, '', 'нет',
    item.resolution || 'open', item.resolvedCycle || ''
  ]);

  // Колонка cycle — текст: «31 (11.09)» иначе будет разобрано как формула
  // или дата. Формат ставится ДО записи значений.
  prSh.getRange(2, 2, rows.length, 1).setNumberFormat('@');
  prSh.getRange(2, 1, rows.length, PR_COLS).setValues(rows);
  prSh.getRange(2, 8, rows.length, 1).setNumberFormat('@'); // manual_input plain text

  // Color rows by status; закрытые приглушены
  rows.forEach((r, i) => {
    const rng = prSh.getRange(i + 2, 1, 1, PR_COLS);
    if (PR_IS_OPEN_(r[9])) {
      rng.setBackground(r[2] === PS_CONFLICT ? '#ffcdd2'
                      : r[2] === PS_PENDING  ? '#fff9c4' : '#ffe0b2');
    } else {
      rng.setBackground('#fafafa').setFontColor('#999999').setFontStyle('italic');
    }
  });
}

/**
 * Mass-accept all PS_ESTIMATED rows in Points Review:
 *   - If suggested ∈ [0,360] → use suggested
 *   - Else → use ΔTotal (conservative)
 *   - Conflict rows are NOT touched — they need manual review
 * After filling manual_input column, call applyManualPointsCorrections() to commit.
 */
function acceptAllEstimated() {
  const ss = SpreadsheetApp.getActiveSpreadsheet();
  const sh = ss.getSheetByName(SHEETS.POINTS_REVIEW);
  if (!sh || sh.getLastRow() <= 1) {
    SpreadsheetApp.getUi().alert('Points Review пуст.');
    return;
  }

  const lr   = sh.getLastRow();
  const data = sh.getRange(2, 1, lr-1, PR_COLS).getValues();
  let filled = 0, skipped = 0, closed = 0;

  data.forEach((r, i) => {
    const status    = String(r[2]).toLowerCase().trim(); // col C
    const deltaTotal = Number(r[4]) || 0;               // col E
    const suggested  = Number(r[6]) || 0;               // col G
    const applied    = String(r[8]).toLowerCase().trim(); // col I

    if (applied === 'да') return; // already committed

    // Закрытая строка решения не ждёт: массовое принятие залило бы значение
    // игроку вне ростера или в цикл вне окна.
    if (!PR_IS_OPEN_(r[9])) { closed++; return; }

    // needs-game-data / window-balance: значение невыводимо, подставлять
    // нечего (knowledge.md §10, п. 5). У строки баланса вдобавок нет адреса — её cycle это
    // метка окна, и запись в него испортила бы верное значение.
    const res9 = String(r[9]);
    if (res9 === 'needs-game-data' || res9 === 'window-balance' ||
        res9 === 'quarantine') { skipped++; return; }

    if (status === 'estimated') {
      const val = (suggested >= 0 && suggested <= 360) ? suggested : Math.max(0, Math.min(360, deltaTotal));
      sh.getRange(i + 2, 8).setValue(val); // col H: manual_input
      filled++;
    } else {
      skipped++; // conflict — don't touch
    }
  });

  SpreadsheetApp.getUi().alert(
    `✅ Заполнено estimated: ${filled}\n` +
    `⚠️ Пропущено: ${skipped} (нужна история наград или conflict)\n` +
    `⚪ Закрытых не тронуто: ${closed}\n\n` +
    `Запусти "Применить исправления очков" для сохранения.`
  );
}

/**
 * Two-step manual correction: officer fills "manual_input" in Points Review,
 * then clicks this menu item to commit. Validates inputs, writes to Activity Log,
 * marks rows as applied, rebuilds report.
 */
function applyManualPointsCorrections() {
  const ui   = SpreadsheetApp.getUi();
  const ss   = SpreadsheetApp.getActiveSpreadsheet();
  const prSh = ss.getSheetByName(SHEETS.POINTS_REVIEW);

  if (!prSh || prSh.getLastRow() <= 1) {
    ui.alert('Лист "📋 Points Review" пуст или не найден.');
    return;
  }

  const lr   = prSh.getLastRow();
  const data = prSh.getRange(2, 1, lr-1, 9).getValues();
  const pending = data
    .map((r,i) => ({ row:i, nick:r[0], cycle:parseInt(r[1]), manual:r[7], applied:r[8] }))
    .filter(r => r.nick && r.manual !== '' && r.applied !== 'да');

  if (!pending.length) {
    ui.alert('Нет строк с заполненным полем "manual_input" для применения.');
    return;
  }

  const invalidRows = pending.filter(r => isNaN(parseInt(r.manual)) ||
    parseInt(r.manual) < 0 || parseInt(r.manual) > 360);
  if (invalidRows.length) {
    ui.alert('❌ Некорректные значения в manual_input:\n' +
      invalidRows.map(r => `${r.nick} цикл ${r.cycle}: "${r.manual}"`).join('\n') +
      '\n\nДолжны быть целые числа от 0 до 360.');
    return;
  }

  const confirm = ui.alert(
    '🔧 Применить ручные коррекции',
    `Будет применено ${pending.length} значений:\n` +
    pending.slice(0, 8).map(r => `${r.nick} цикл ${r.cycle} = ${r.manual}`).join('\n') +
    (pending.length > 8 ? `\n...и ещё ${pending.length-8}` : '') +
    '\n\nПродолжить?',
    ui.ButtonSet.YES_NO
  );
  if (confirm !== ui.Button.YES) return;

  migrateActivityLogSchema_(ss);
  const alogSh = ss.getSheetByName(SHEETS.ACTIVITY_LOG);
  const alogLR = alogSh.getLastRow();
  const alogData = alogSh.getRange(2, 1, alogLR-1, AL_COLS).getValues();
  const nickIdx  = {};
  alogData.forEach((r,i) => { nickIdx[r[AL.NICK]] = i; });

  let applied = 0;
  pending.forEach(item => {
    const idx = nickIdx[item.nick];
    if (idx === undefined) return;

    const alRow = alogData[idx];
    const hist  = decodePointsHistory_(sanitizePointsHistory_(alRow[AL.POINTS_HISTORY]));
    // PR 5.7: read/write statuses from the dedicated column, not as _status keys in hist
    const statMap = decodeCycleStatus_(alRow[AL.POINTS_CYCLE_STATUS] || '');

    hist[item.cycle]     = parseInt(item.manual);
    statMap[item.cycle]  = PS_MANUAL; // mark this specific cycle as manually set

    const rowNum = idx + 2;
    alogSh.getRange(rowNum, AL.POINTS_HISTORY      + 1).setNumberFormat('@').setValue(encodePointsHistory_(hist));
    alogSh.getRange(rowNum, AL.POINTS_CYCLE_STATUS + 1).setNumberFormat('@').setValue(encodeCycleStatus_(statMap));

    // Recompute lifetime from clean numeric-only history
    const lifetime = Object.values(hist).reduce((s, v) => s + (Number(v)||0), 0);
    alogSh.getRange(rowNum, AL.POINTS_LIFETIME + 1).setValue(lifetime);

    // Global status: 'manual' only if at least one cycle is manual, otherwise keep existing
    const hasAnyManual = Object.values(statMap).some(s => s === PS_MANUAL);
    if (hasAnyManual) alogSh.getRange(rowNum, AL.POINTS_STATUS + 1).setValue(PS_MANUAL);

    // Mark row in Points Review as applied
    prSh.getRange(item.row + 2, 9).setValue('да');
    applied++;
  });

  rebuildReport_(ss);
  ui.alert(`✅ Применено: ${applied} значений. Отчёт пересчитан.`);
  log_('applyManualPointsCorrections: applied=' + applied);
}

//  Format Date → "DD.MM" string for cycle period display.
function fmtDate_(d) {
  return d.getUTCDate().toString().padStart(2,'0') + '.' +
         (d.getUTCMonth()+1).toString().padStart(2,'0');
}

function log_(msg) {
  Logger.log('[WTT] ' + msg);
}

var WT_PERF_ = null;

function wtPerfRun_(job, fn) {
  // Первая порция и лёгкий снимок входят в исполнение вызвавшего их триггера.
  if (WT_PERF_) return fn();
  const info = { job: job, startMs: Date.now(), outcome: 'ok', counts: {}, stages: {} };
  WT_PERF_ = { info: info, frame: null };
  try { return fn(); }
  catch (e) { info.outcome = 'error'; throw e; }
  finally {
    WT_PERF_ = null;
    info.elapsedMs = Math.max(0, Date.now() - info.startMs);
    const measured = Object.values(info.stages).reduce((sum, stage) => sum + stage.ms, 0);
    info.unaccountedMs = info.elapsedMs - measured;
    try { log_('perf.v1 ' + JSON.stringify(info)); } catch (e) { /* диагностика не меняет результат */ }
  }
}

function wtPerfSpan_(stage, fn) {
  const perf = WT_PERF_;
  if (!perf) return fn();
  const parent = perf.frame, frame = { started: Date.now(), childMs: 0 };
  perf.frame = frame;
  try { return fn(); }
  finally {
    const elapsed = Math.max(frame.childMs, Date.now() - frame.started);
    const total = perf.info.stages[stage] || (perf.info.stages[stage] = { ms: 0, calls: 0 });
    total.ms += elapsed - frame.childMs;
    total.calls++;
    if (parent) parent.childMs += elapsed;
    perf.frame = parent;
  }
}

function wtPerfFields_(fields) {
  if (WT_PERF_) Object.assign(WT_PERF_.info, fields);
}

function wtPerfCount_(key, count) {
  if (!WT_PERF_) return;
  const counts = WT_PERF_.info.counts;
  counts[key] = (counts[key] || 0) + (count === undefined ? 1 : count);
}

function wtPerfSleep_(ms) {
  wtPerfSpan_('sleep', () => Utilities.sleep(ms));
}


// ╔══════════════════════════════════════╗
// ║        ПОРЯДОК И ВИДИМОСТЬ ЛИСТОВ    ║
// ╚══════════════════════════════════════╝
// Листов шестнадцать, из них половина — хранилища, которые человек не
// читает: JSON рейтингов, кэш чужих ростеров, журнал проб. Скрытый лист
// для скрипта ничем не отличается от обычного, поэтому прячем их, а
// остальные расставляем в рабочем порядке.
//
// Порядок вкладок лежит здесь, а не в модулях: это свойство таблицы
// целиком. Имена листов полковых берутся из SQB, чтобы не разойтись с ним;
// нет файла — их просто нет в списке. Служебные листы модуль называет сам
// (systemSheets в его описании).

function sheetOrder_() {
  const sqb = (typeof SQB !== 'undefined') ? SQB : {};
  return [
    SHEETS.REPORT, sqb.ANALYTICS, SHEETS.DETAIL, SHEETS.POINTS_REVIEW,
    '🔀 Rename Candidates', sqb.SHEET, SHEETS.SNAPSHOTS, SHEETS.ACTIVITY_LOG,
    SHEETS.ALUMNI, 'D', '🧹 Maintenance Report', SHEETS.CONFIG, sqb.ARCHIVE,
  ].filter(String);
}

function systemSheets_() {
  const maint = (typeof MAINT !== 'undefined') ? MAINT : {};
  let list = [maint.QUARANTINE_SHEET, SNAPSHOT_ARCHIVE.SHEET];
  wtModulesPresent_().forEach(function (m) { list = list.concat(m.systemSheets || []); });
  return list.filter(String);
}

/** Прячет служебные листы, расставляет остальные и упорядочивает Config. */
function tidySheets() {
  const ss = SpreadsheetApp.getActiveSpreadsheet();
  tidyConfig();
  const report = ss.getSheetByName(SHEETS.REPORT);
  if (report) report.activate();   // скрывать активный лист нельзя

  let hidden = 0;
  systemSheets_().forEach(function (name) {
    const sh = ss.getSheetByName(name);
    if (sh && !sh.isSheetHidden()) { sh.hideSheet(); hidden++; }
  });

  let pos = 0;
  sheetOrder_().forEach(function (name) {
    const sh = ss.getSheetByName(name);
    if (!sh || sh.isSheetHidden()) return;
    pos++;
    sh.activate();
    ss.moveActiveSheet(pos);
  });
  if (report) report.activate();
  log_('листы: скрыто ' + hidden + ', расставлено ' + pos);
}

/** Показывает все листы, включая служебные. */
function showAllSheets() {
  const ss = SpreadsheetApp.getActiveSpreadsheet();
  ss.getSheets().forEach(function (sh) { if (sh.isSheetHidden()) sh.showSheet(); });
}

// Новый служебный лист прячется сразу: иначе первый же скан вытащил бы
// его обратно на панель.
function hideIfSystem_(sh) {
  if (!sh) return sh;
  if (systemSheets_().indexOf(sh.getName()) >= 0) sh.hideSheet();
  return sh;
}


// ╔══════════════════════════════════════╗
// ║        ЛИСТ CONFIG: ТРИ БЛОКА        ║
// ╚══════════════════════════════════════╝
// Действия — галочки: офицер ставит, скрипт выполняет и снимает её, рядом
// пишет время и итог. Выполняет установленный триггер onEdit, то есть от
// имени того, кто его ставил: офицеру не нужно авторизовать скрипт, и это
// работает с телефона, где меню скриптов нет.
//
// Настройки — только то, что код действительно читает; пусто — значение
// по умолчанию из wt_config.gs. Константы игры (длина цикла, опорная
// граница, 360 за цикл, задержка снимка) сюда не входят намеренно: правка
// в листе тихо переписала бы историю очков.
//
// Состояние — пишут скрипты, людям не править.
//
// getConfig_/setConfig_ ищут ключ в колонке A по всему листу, поэтому
// блоки им не мешают: строки-заголовки начинаются с «▌», действия — с
// «act_», с настоящими ключами они не совпадают. Новый ключ setConfig_
// дописывает в конец — то есть в «Состояние».

const CFG_HEAD = '▌';

// Действия, которые можно выполнять без диалога. Переименования и ручные
// коррекции сюда не входят: у них подтверждение со списком, а диалог из
// триггера не открывается.
function configActions_() {
  const withLock = function (fn) {
    const lock = LockService.getScriptLock();
    if (!lock.tryLock(30000)) return '❌ занято: идёт снимок или проход по реплеям';
    try { return fn(); } finally { lock.releaseLock(); }
  };
  const list = [
    { key: 'act_snapshot', label: '📸 Снимок клана сейчас',
      run: function () { return snapshotResultText_(runClanSnapshot()); } },
    { key: 'act_recalc', label: '📊 Пересчитать очки и отчёт',
      run: function () { runPointsRecalculationManual(); return '✅ выполнено'; } },
  ];
  wtModules_().forEach(function (m) {
    if (m.configActions) m.configActions(withLock).forEach(function (a) { list.push(a); });
  });
  return list;
}

// Настройки ядра и модулей для блока «Настройки».
function configSettings_() {
  const list = configCoreSettings_(), seen = Object.create(null);
  list.forEach(function (s) { seen[s[0]] = true; });
  // Состояние и устаревшие строки пишет и удаляет код: настройкой их не сделать.
  Object.keys(CONFIG_STATE_NOTES).concat(CONFIG_DEAD_KEYS).forEach(function (k) { seen[k] = true; });
  wtModulesPresent_().forEach(function (m) {
    try {
      if (!m.configSettings) return;
      const rows = typeof m.configSettings === 'function' ? m.configSettings() : m.configSettings;
      if (!Array.isArray(rows)) throw new Error('не массив');
      rows.forEach(function (s, i) {
        const why = configSettingBad_(s) || (seen[s[0]] ? 'ключ ' + s[0] + ' уже занят' : '');
        if (why) { log_(m.name + '.configSettings, строка ' + (i + 1) + ': ' + why); return; }
        seen[s[0]] = true;
        list.push([s[0], s[1], s[2]]);
      });
    } catch (e) { log_(m.name + '.configSettings: ' + e); }
  });
  return list;
}

// Чем плоха строка настроек модуля; пусто — годится.
function configSettingBad_(s) {
  if (!Array.isArray(s)) return 'не массив';
  if (typeof s[0] !== 'string' || !/^[a-z][a-z0-9_]*$/.test(s[0]) || s[0].indexOf('act_') === 0) return 'ключ не годится';
  if (typeof s[1] !== 'string') return 'нет описания';
  const t = typeof s[2];
  return t === 'undefined' || t === 'string' || t === 'boolean' || Number.isFinite(s[2]) ? '' : 'умолчание не строка, не число и не true / false';
}

// Настройки ядра, которые правят люди. Описание — в листе рядом со значением.
function configCoreSettings_() {
  return [
    ['clan_url',               'Адрес страницы полка на warthunder.com. Другой полк — другой адрес; ' +
                               'название полка трекер берёт со страницы сам.', CONFIG.CLAN_URL],
    ['cycle_anchor',           'Опорная граница цикла (UTC, полночь). Одна для всех полков — менять, ' +
                               'только если Gaijin сдвинет границу: от неё считаются все циклы истории.',
                               CONFIG.CYCLE_ANCHOR.toISOString()],
    ['goal_target',            'Цель полка за цикл, очков. Пусто — ' + CONFIG.GOAL_TARGET + ' из кода.', CONFIG.GOAL_TARGET],
    ['kick_keff_threshold',    'Порог K.эфф для кик-листа: 0.24 = 24%. Пусто — ' + CONFIG.KICK_KEFF_THRESHOLD + ' из кода.'],
    ['kick_sqb_cost',          'Кик-лист: игрок в группе «Дорого» (бледная строка, 🛡️), если кик отнимет у полка столько рейтинга ' +
                               'полковых или больше. 0 — группы нет. Пусто — ' + CONFIG.KICK_SQB_COST + '.', CONFIG.KICK_SQB_COST],
    ['kick_sqb_weeks',         'Кик-лист: за сколько недель до конца сезона полковых включать группу «Дорого». ' +
                               '9 — весь сезон, 0 — никогда. Цена кика видна всегда. Пусто — ' + CONFIG.KICK_SQB_WEEKS + '.', CONFIG.KICK_SQB_WEEKS],
    ['kick_sqb_target',        'Кик-лист: какое место или рейтинг полк хочет удержать. Место: ' + CONFIG.KICK_SQB_TOPS.join(', ') +
                               '. Рейтинг полка: число от 1000, например 30000. Пусто — топ-' + CONFIG.KICK_SQB_TARGET + '.', ''],
    ['module_squadron',        'Модуль «Полковые»: FALSE — выключен (меню, триггеры, отчёты). ' +
                               'После переключения — «🔁 Пересоздать триггеры».', true],
    ['module_discord',         'Модуль «Discord»: FALSE — выключен (меню, триггеры, значки, кик-лист ' +
                               'и отчёты полковых в Discord). После переключения — «🔁 Пересоздать триггеры».', true],
    ['sqb_windows',            null],
    ['sqb_probe_budget',       null],
    ['discord_scan_every_h',   null],
    ['discord_dead_hours_utc', null],
    ['discord_notify_changes', null],
    ['discord_guild_id',       'Id Discord-сервера полка. Задаётся в «🔑 Токен и вебхук».'],
    ['discord_badge_color',    'Цвет значка Discord в Report, #RRGGBB.'],
  ];
}

// Устаревшие строки: код их не читает (значения берутся из wt_config.gs),
// и правка в листе ничего не меняла. Удаляются при упорядочивании.
const CONFIG_DEAD_KEYS = ['cycle_anchor_utc', 'cycle_days', 'max_per_cycle',
                          'snapshot_delay_min', 'points_engine', 'report_view'];

const CONFIG_STATE_NOTES = {
  last_prof_cycle:          'цикл, за который последний раз читались профили',
  replay_cookies_status:    'куки Replay API: ok — работают, иначе — обновить в wt_secrets.gs',
  replay_last_success_utc:  'последний удачный проход по реплеям',
  last_replay_full_date:    'день последнего полного прохода по реплеям',
  profile_last_success_utc: 'последнее удачное чтение профиля',
  proxy_active_key:         'какой ключ прокси сейчас используется',
  proxy_key_state:          'какие ключи прокси исчерпаны и до когда',
  discord_roles_json:       'роли Discord-сервера (кэш)',
  discord_roles_at:         'когда обновлён кэш ролей',
  discord_last_scan_utc:    'последний скан Discord',
  discord_members_count:    'участников Discord-сервера при последнем скане',
  discord_scan_status:      'итог последнего скана Discord',
  discord_kick_posted_cycle:'цикл, за который кик-лист уже отправлен',
  sqb_last_season:          'сезон полковых, который сейчас собирается',
  sqb_last_scan_utc:        'последний скан полковых и его итог',
  sqb_daily_posted:         'последний игровой день, чья карточка ушла в Discord',
  sqb_daily_msg:            'id последней карточки в Discord — для её правки',
  sqb_br_schedule:          'расписание БР на сезон, с форума',
  sqb_clan_rating:          'рейтинг полка по последнему снимку',
  clan_title:               'название полка со страницы полка — идёт в заголовок Report',
};

// Обычное число: целое без точки, дробное как есть.
const CONFIG_PLAIN_FORMAT = '0.###############';

// Ключи, где ждут число, а умолчания-числа, по которому это видно, нет.
const CONFIG_NUMBER_KEYS = ['last_prof_cycle', 'proxy_active_key', 'kick_keff_threshold', 'kick_sqb_target',
                            'sqb_probe_budget', 'sqb_clan_rating', 'discord_scan_every_h',
                            'discord_members_count', 'discord_kick_posted_cycle'];

// settings — готовый configSettings_(), если он уже есть.
function configIsNumber_(key, settings) {
  if (CONFIG_NUMBER_KEYS.indexOf(key) >= 0) return true;
  if (key in CONFIG_STATE_NOTES) return false;
  return (settings || configSettings_()).some(function (s) { return s[0] === key && typeof s[2] === 'number'; });
}

// «1.5» в русской локали Sheets понимает как 1 мая, а это номер около 46 000. Там, где
// таких больших чисел не бывает, дата остаётся датой, и работает умолчание из кода.
const CONFIG_DATE_SERIAL = 40000;
const CONFIG_BIG_KEYS = ['goal_target', 'kick_sqb_target', 'sqb_clan_rating'];

function configMayBeBig_(key, settings) {
  return CONFIG_BIG_KEYS.indexOf(key) >= 0 ||
    (settings || configSettings_()).some(function (s) { return s[0] === key && s[2] >= 10000; });
}

// Формат ячейки значения при упорядочивании; was — прежний формат этого значения.
// clearFormat() числовой формат не сбрасывает, и без явного строка получила бы формат
// той, что стояла на её месте раньше.
function configFormat_(v, was, isNumber, isText) {
  if (v instanceof Date) return was || 'yyyy-mm-dd';
  if (typeof v === 'number') return was && was !== '@' ? was : CONFIG_PLAIN_FORMAT;
  // Текст: иначе Sheets прочитал бы строку заново, и ID стал бы числом, «1-2» — датой.
  // В числовой настройке остаётся обычный формат: туда впишут число.
  if (typeof v === 'string' && v && !/^[=+\-@]/.test(v) && (!isNumber || was === '@')) return '@';
  // Пустая текстовая настройка: впишут «1-2» — и это не должно стать датой.
  if (v === '' && isText) return '@';
  return CONFIG_PLAIN_FORMAT;
}

/** Упорядочивает лист Config: действия, настройки, состояние. */
function tidyConfig() {
  const lock = LockService.getScriptLock();
  if (!lock.tryLock(30000)) { log_('tidyConfig: занято'); return; }
  try { tidyConfig_(SpreadsheetApp.getActiveSpreadsheet()); }
  finally { lock.releaseLock(); }
}

function tidyConfig_(ss) {
  configReadReset_();
  const sh = ss.getSheetByName(SHEETS.CONFIG);
  if (!sh) return;
  const lr = sh.getLastRow();
  const settings = configSettings_();
  const rows = lr > 1 ? configHeal_(ss, sh.getRange(2, 1, lr - 1, 3).getValues(), settings) : [];
  const formats = lr > 1 ? sh.getRange(2, 2, lr - 1, 1).getNumberFormats() : [];

  // Всё, что лежит сейчас: значения, описания и форматы по ключу.
  const have = {}, actNotes = {};
  rows.forEach(function (r, i) {
    const k = String(r[0] || '').trim();
    if (!k || k.charAt(0) === CFG_HEAD) return;
    if (k.indexOf('act_') === 0) { actNotes[k] = String(r[2] || ''); return; }
    have[k] = { v: r[1], d: String(r[2] || ''), f: r.healed ? '' : formats[i][0] };
  });

  const out = [], style = [];
  const add = function (row, st) { out.push(row); style.push(st); };

  add([CFG_HEAD + ' ДЕЙСТВИЯ — поставь галочку: скрипт выполнит и снимет её', '', ''], 'head');
  configActions_().forEach(function (a) {
    const was = actNotes[a.key] || '';
    const tail = was.indexOf(' · ') >= 0 ? was.slice(was.indexOf(' · ')) : '';
    add([a.key, false, a.label + tail], 'action');
  });

  add(['', '', ''], '');
  add([CFG_HEAD + ' НАСТРОЙКИ — пусто = значение по умолчанию из кода', '', ''], 'head');
  const settingKeys = {}, textKeys = {};
  settings.forEach(function (s) {
    settingKeys[s[0]] = true;
    textKeys[s[0]] = typeof s[2] !== 'boolean' && !configIsNumber_(s[0], settings);
    const h = have[s[0]];
    // Без умолчания здесь — строку дописывает свой модуль, со своим значением.
    if (!h && s[2] === undefined) return;
    add([s[0], h ? h.v : s[2], s[1] || (h ? h.d : '')], 'setting');
  });

  add(['', '', ''], '');
  add([CFG_HEAD + ' СОСТОЯНИЕ — пишут скрипты, не править', '', ''], 'head');
  let dropped = 0;
  Object.keys(have).forEach(function (k) {
    if (settingKeys[k]) return;
    if (CONFIG_DEAD_KEYS.indexOf(k) >= 0) { dropped++; return; }
    add([k, have[k].v, have[k].d || CONFIG_STATE_NOTES[k] || ''], 'state');
  });

  // Переписываем лист целиком: значения, затем оформление.
  configReadReset_();
  if (lr > 1) {
    sh.getRange(2, 1, lr - 1, 3).clearContent().clearFormat().clearDataValidations();
  }
  // Форматы — до значений и до конца листа: новые строки дописываются ниже.
  sh.getRange(2, 2, Math.max(sh.getMaxRows() - 1, out.length), 1).setNumberFormat(CONFIG_PLAIN_FORMAT);
  sh.getRange(2, 2, out.length, 1).setNumberFormats(out.map(function (r) {
    return [configFormat_(r[1], have[r[0]] && have[r[0]].f, configIsNumber_(r[0], settings), textKeys[r[0]])];
  }));
  sh.getRange(2, 1, out.length, 3).setValues(out.map(function (r) {
    return r.map(function (v) { return (typeof v === 'string' && /^[=+\-@]/.test(v)) ? "'" + v : v; });
  }));
  configReadReset_();
  style.forEach(function (st, i) {
    const r = sh.getRange(i + 2, 1, 1, 3);
    if (st === 'head')    r.setFontWeight('bold').setBackground('#1a1a2e').setFontColor('#ffffff');
    if (st === 'action')  { sh.getRange(i + 2, 2).insertCheckboxes(); sh.getRange(i + 2, 1).setFontColor('#999999'); }
    if (st === 'state')   r.setFontColor('#888888');
  });
  log_('tidyConfig: строк ' + out.length + ', удалено устаревших ' + dropped);
}

// Галочка в блоке «Действия». true — событие наше.
function configOnEdit_(e) {
  const sh = e.source.getActiveSheet();
  if (sh.getName() !== SHEETS.CONFIG || e.range.getColumn() !== 2) return false;
  const row = e.range.getRow();
  const key = String(sh.getRange(row, 1).getValue() || '');
  if (key.indexOf('act_') !== 0) return false;
  if (!(e.value === 'TRUE' || e.value === true)) return true;
  e.range.setValue(false);

  const a = configActions_().filter(function (x) { return x.key === key; })[0];
  const cell = sh.getRange(row, 3);
  if (!a) { cell.setValue(key + ' · ❌ такого действия нет'); return true; }
  cell.setValue(a.label + ' · ⏳ выполняется…');
  SpreadsheetApp.flush();
  let res;
  try { res = a.run() || '✅ выполнено'; }
  catch (err) { res = '❌ ' + String(err).slice(0, 120); log_('configOnEdit_ ' + key + ': ' + err); }
  cell.setValue(a.label + ' · ' + res + ' · ' + Utilities.formatDate(new Date(), 'UTC', 'dd.MM HH:mm') + ' UTC');
  return true;
}

// ── Полк и граница цикла: живые настройки, читаются раз за выполнение ──
// getCycleNumber зовётся тысячи раз за пересчёт, поэтому значение кэшируется.
// Неверное значение в листе не ломает расчёт: берётся умолчание из кода и
// пишется в журнал.
var CYCLE_ANCHOR_MS_ = null, CLAN_URL_ = null;

function cycleAnchorMs_() {
  if (CYCLE_ANCHOR_MS_ !== null) return CYCLE_ANCHOR_MS_;
  CYCLE_ANCHOR_MS_ = CONFIG.CYCLE_ANCHOR.getTime();
  try {
    const raw = getConfig_(SpreadsheetApp.getActiveSpreadsheet(), 'cycle_anchor');
    if (raw) {
      const ms = Date.parse(raw);
      if (isFinite(ms) && ms % 86400000 === 0) CYCLE_ANCHOR_MS_ = ms;
      else log_('cycle_anchor в Config не полночь UTC («' + raw + '») — беру из кода');
    }
  } catch (e) { /* листа нет (тесты, первый запуск) — из кода */ }
  return CYCLE_ANCHOR_MS_;
}

function clanUrl_() {
  if (CLAN_URL_ !== null) return CLAN_URL_;
  CLAN_URL_ = CONFIG.CLAN_URL;
  try {
    const raw = String(getConfig_(SpreadsheetApp.getActiveSpreadsheet(), 'clan_url') || '').trim();
    if (/^https:\/\/warthunder\.com\/[a-z]{2}\/community\/claninfo\/.+/.test(raw)) CLAN_URL_ = raw;
    else if (raw) log_('clan_url в Config не похож на страницу полка («' + raw + '») — беру из кода');
  } catch (e) { /* из кода */ }
  return CLAN_URL_;
}

// «[=14FLM=] Fourteen Flames»: со страницы полка (снимок кладёт в
// clan_title), до первого снимка — из адреса полка.
function clanTitle_(ss) {
  const t = getConfig_(ss, 'clan_title');
  if (t) return t;
  return decodeURIComponent(clanUrl_().replace(/^.*\/claninfo\//, '').replace(/[?#].*$/, ''));
}

// Цель полка: живая настройка из Config, пусто — из кода.
function goalTarget_(ss) {
  const v = Number(getConfig_(ss, 'goal_target'));
  return (isFinite(v) && v > 0) ? v : CONFIG.GOAL_TARGET;
}
