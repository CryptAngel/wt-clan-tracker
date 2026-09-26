// ═══════════════════════════════════════════════════════════════
// WT CLAN TRACKER — wt_backfill_once.gs (разовый добор, вне проекта)
// Лежит в tools/ и в Google не отправляется. Запустить снова — скопировать
// файл в редактор Apps Script, после завершения удалить оттуда.
// ═══════════════════════════════════════════════════════════════

// Версия файла: растёт при каждой правке.
const BACKFILL_VERSION = '4.2.2';

// Зачем. Бои за циклы, собранные до v3.2.0, посчитаны без разреза по
// режимам, а часть посчитана слиянием «по максимуму» и потому занижена.
// Ежедневный проход это не починит: он копает только до метки RSEEN_,
// то есть во вчера уже не полезет.
//
// Что делает. По каждому игроку читает реплеи ВГЛУБЬ до начала нужного
// цикла, считает бои и режимы заново и пишет их ПОВЕРХ накопленного —
// прочитанный до начала цикл авторитетен, приближения ему не нужны.
// Заодно выбрасывает циклы старше окна: у новичков там лежат бои,
// сыгранные до вступления в клан, — их набрал первый проход, когда
// глубина ещё не ограничивалась циклом вступления.
//
// Докуда копать:  max(текущий − 3, цикл вступления)
//   • дальше трёх циклов данные не нужны никому — окно «Боёв» ровно такое;
//   • у новичка нет смысла заходить за его первый цикл;
//   • API отдаёт около 37 страниц (~740 реплеев), так что три цикла
//     поднимаются даже у самых играющих.
//
// Как запускать:
//   startBackfillOnce()   — первый батч сейчас, остальные триггером
//   backfillOnceStatus()  — где идём
//   stopBackfillOnce()    — прервать и убрать за собой
//
// После завершения: удалить этот файл и убедиться, что триггера
// backfillOnceBatch не осталось (stopBackfillOnce делает это сам).
// ═══════════════════════════════════════════════════════════════

const BF = {
  BATCH:        13,      // игроков за прогон
  EVERY_MIN:    5,       // пауза между батчами
  MAX_PAGES:    40,      // предохранитель: столько страниц отдаёт API
  PAGE_SIZE:    20,
  TIME_BUDGET:  240000,  // 4 мин из шести — остальное на запись и замок
  PAGE_PAUSE_MS: 400,    // Gaijin отвечает 429 после десятка глубоких чтений подряд
  PROP_NICKS:   'BF_NICKS',
  PROP_INDEX:   'BF_INDEX',
  TRIGGER:      'backfillOnceBatch',
};

// Ники ТЕКУЩЕГО состава, а не весь Activity Log. В логе лежат и ушедшие:
// на 14.09 там 221 строка против 126 человек в клане. Добирать им бои
// незачем — их не видит ни Report, ни кик-лист, а запросы к Gaijin стоят
// времени и расходуют одни и те же куки.
//
// Состав = ники из САМОГО СВЕЖЕГО снимка: он пишется одним батчем, поэтому
// метка времени у всех строк одна и состав получается целиком.
function rosterNicks_() {
  const ss   = SpreadsheetApp.getActiveSpreadsheet();
  const sh   = ss.getSheetByName(SHEETS.SNAPSHOTS);
  const lr   = sh.getLastRow();
  if (lr < 2) return [];
  const rows = sh.getRange(2, 1, lr - 1, 7).getValues();

  let latest = 0;
  rows.forEach(function (r) {
    const d = parseSnapTs_(r[SC.TS]);
    if (d && d.getTime() > latest) latest = d.getTime();
  });
  if (!latest) return [];

  const seen = {};
  rows.forEach(function (r) {
    const d = parseSnapTs_(r[SC.TS]);
    if (d && d.getTime() === latest && r[SC.NICK]) seen[r[SC.NICK]] = true;
  });
  return Object.keys(seen);
}

function startBackfillOnce() {
  const ss    = SpreadsheetApp.getActiveSpreadsheet();
  const sh    = ss.getSheetByName(SHEETS.ACTIVITY_LOG);
  const lr    = sh.getLastRow();
  if (lr < 2) { Logger.log('Activity Log пуст'); return; }

  const nicks = rosterNicks_();
  if (!nicks.length) { Logger.log('backfill: не удалось определить состав по снимкам'); return; }
  Logger.log('backfill: в составе ' + nicks.length + ', строк в Activity Log ' + (lr - 1));

  const props = PropertiesService.getScriptProperties();
  props.setProperty(BF.PROP_NICKS, JSON.stringify(nicks));
  props.setProperty(BF.PROP_INDEX, '0');

  stopBackfillTrigger_();
  ScriptApp.newTrigger(BF.TRIGGER).timeBased().everyMinutes(BF.EVERY_MIN).create();

  log_('backfill: старт, игроков ' + nicks.length + ', батч ' + BF.BATCH);
  backfillOnceBatch();
}

function backfillOnceBatch() {
  const props = PropertiesService.getScriptProperties();
  const raw   = props.getProperty(BF.PROP_NICKS);
  if (!raw) { stopBackfillTrigger_(); return; }

  // Тот же замок, что у снимка и пересчёта: добор пишет в те же строки.
  const lock = LockService.getScriptLock();
  if (!lock.tryLock(5000)) { log_('backfill: занято другим процессом, жду следующего триггера'); return; }

  try {
    const nicks = JSON.parse(raw);
    const idx   = parseInt(props.getProperty(BF.PROP_INDEX)) || 0;
    if (idx >= nicks.length) {
      log_('backfill: ВСЁ — обработано ' + nicks.length + ' игроков. Удали файл wt_backfill_once.gs');
      stopBackfillOnce();
      return;
    }

    const ss     = SpreadsheetApp.getActiveSpreadsheet();
    const sh     = ss.getSheetByName(SHEETS.ACTIVITY_LOG);
    const lr     = sh.getLastRow();
    const data   = sh.getRange(2, 1, lr - 1, AL_COLS).getValues();
    const rowOf  = {};
    data.forEach(function (r, i) { rowOf[r[AL.NICK]] = i; });

    const currentCycle = getCycleNumber(new Date());
    const batch   = nicks.slice(idx, idx + BF.BATCH);
    const started = Date.now();
    let done = 0, authFail = 0, rated = false;

    for (let i = 0; i < batch.length; i++) {
      if (Date.now() - started > BF.TIME_BUDGET) {
        log_('backfill: бюджет времени, остановился на ' + (idx + done));
        break;
      }
      const nick = batch[i];
      const row  = rowOf[nick];
      if (row === undefined) { done++; continue; }

      const res = backfillOnePlayer_(sh, data[row], row, nick, currentCycle);
      if (res === 'auth') { authFail++; break; }
      // 429 — Gaijin просит остановиться. Игрок НЕ засчитан: следующий
      // триггер через EVERY_MIN минут начнёт с него же.
      if (res === 'rate') { rated = true; break; }
      done++;
    }

    if (authFail) {
      // Куки протухли — дальше молоть бессмысленно, 126 игроков дадут
      // 126 одинаковых ошибок и сожгут время впустую.
      log_('backfill: ОСТАНОВЛЕН — Replay не авторизуется. Обнови GAIJIN_COOKIES в wt_secrets.gs и запусти заново.');
      stopBackfillOnce();
      return;
    }

    props.setProperty(BF.PROP_INDEX, String(idx + done));
    log_('backfill: ' + (idx + done) + ' / ' + nicks.length +
         (rated ? ' · Gaijin ответил 429, продолжу со следующим триггером' : ''));

    if (idx + done >= nicks.length) {
      log_('backfill: ВСЁ — обработано ' + nicks.length + ' игроков. Удали файл wt_backfill_once.gs');
      stopBackfillOnce();
    }
  } finally {
    lock.releaseLock();
  }
}

// Один игрок: читает вглубь ровно до нужного цикла и переписывает его циклы.
// Возвращает 'ok' | 'skip' | 'auth' | 'rate'.
function backfillOnePlayer_(sh, alRow, row, nick, currentCycle) {
  const startCycle = parseInt(alRow[AL.START_CYCLE]) || 0;
  const fromCycle  = Math.max(currentCycle - 3, startCycle || currentCycle - 3);

  const boundary = getCycleDates_(fromCycle).start;

  const items = [];
  let reachedStart = false;

  for (let page = 1; page <= BF.MAX_PAGES; page++) {
    if (page > 1) Utilities.sleep(BF.PAGE_PAUSE_MS);
    const res = fetchReplaysForPlayer_(nick, BF.PAGE_SIZE, page);
    if (!res.ok) {
      if (String(res.error || '').indexOf('cookies') >= 0) return 'auth';
      if (String(res.error || '').indexOf('429') >= 0) { log_('backfill: ' + nick + ' — HTTP 429'); return 'rate'; }
      log_('backfill: ' + nick + ' — ' + res.error);
      return 'skip';
    }
    if (!res.items.length) { reachedStart = true; break; }   // реплеи кончились

    items.push.apply(items, res.items);

    const oldest = new Date(res.items[res.items.length - 1].startTime * 1000);
    if (oldest < boundary)          { reachedStart = true; break; }  // дошли куда нужно
    if (res.items.length < BF.PAGE_SIZE) { reachedStart = true; break; }
  }

  if (!items.length) return 'skip';

  // Считаем заново только то, что внутри окна.
  const counts = {}, modes = {}, types = {};
  items.forEach(function (it) {
    const cn = getCycleNumber(new Date(it.startTime * 1000));
    if (cn < fromCycle || cn > currentCycle) return;
    counts[cn] = (counts[cn] || 0) + 1;

    const m = classifyBattleMode_(it);
    if (m !== null) {
      if (!modes[cn]) modes[cn] = [0, 0, 0];
      modes[cn][m]++;
    }

    const ty = classifyVehicleType_(it);
    const slot = ty ? TYPE_SLOTS.indexOf(ty) : -1;
    if (slot >= 0) {
      if (!types[cn]) types[cn] = [0, 0, 0, 0];
      types[cn][slot]++;
    }
  });

  // Циклы, прочитанные до их начала, авторитетны — пишем поверх. Если до
  // границы не дошли, самый старый цикл мог остаться неполным: его не
  // трогаем вовсе, чтобы не заменить накопленное худшим числом.
  const full = {};
  Object.keys(counts).forEach(function (c) {
    if (reachedStart || parseInt(c) > fromCycle) full[c] = true;
  });
  Object.keys(counts).forEach(function (c) { if (!full[c]) delete counts[c]; });
  Object.keys(modes).forEach(function (c)  { if (!full[c]) delete modes[c]; });
  Object.keys(types).forEach(function (c)  { if (!full[c]) delete types[c]; });

  // Старое содержимое — только циклы внутри окна: всё, что раньше, мусор.
  // У новичков там бои, сыгранные до вступления в клан.
  const keepInWindow = function (map) {
    const out = {};
    Object.keys(map).forEach(function (c) {
      if (+c >= fromCycle && +c <= currentCycle) out[c] = map[c];
    });
    return out;
  };

  const prevSeen  = keepInWindow(decodeReplayBattlesSafe_(alRow[AL.REPLAY_SEEN_CYCLES]));
  const prevModes = keepInWindow(decodeBattleModes_(alRow[AL.BATTLES_MODES]));

  const seenStr = mergeReplaySeen_(
    Object.keys(prevSeen).map(function (c) { return c + ':' + prevSeen[c]; }).join('|'),
    counts, full);
  const modesStr = mergeBattleModes_(
    Object.keys(prevModes).map(function (c) { return c + ':' + prevModes[c].join('/'); }).join('|'),
    modes, full);

  sh.getRange(row + 2, AL.REPLAY_SEEN_CYCLES + 1).setNumberFormat('@').setValue(seenStr);
  if (sh.getMaxColumns() >= AL_COLS) {
    sh.getRange(row + 2, AL.BATTLES_MODES + 1).setNumberFormat('@').setValue(modesStr);

    // Типы техники: та же запись поверх при полном покрытии, плюс обрезка
    // окном. Значок специализации пересчитывается здесь же, иначе он остался
    // бы от последнего ежедневного прохода и разошёлся бы с числами.
    const typesStr = mergeBattleTypes_(
      String(alRow[AL.BATTLES_TYPES] || ''), types, full, fromCycle);
    sh.getRange(row + 2, AL.BATTLES_TYPES + 1).setNumberFormat('@').setValue(typesStr);

    const spec = computeSpecialization_(decodeBattleTypes_(typesStr));
    if (spec) sh.getRange(row + 2, AL.SPEC + 1).setValue(spec.icon + ' ' + spec.label);
  }

  log_('backfill: ' + nick + ' c' + fromCycle + '..c' + currentCycle +
       ' | ' + seenStr + ' | ' + modesStr + (reachedStart ? '' : ' [до начала окна не дошли]'));
  return 'ok';
}

function backfillOnceStatus() {
  const props = PropertiesService.getScriptProperties();
  const raw   = props.getProperty(BF.PROP_NICKS);
  if (!raw) { Logger.log('backfill: не запущен'); return; }
  const total = JSON.parse(raw).length;
  const idx   = parseInt(props.getProperty(BF.PROP_INDEX)) || 0;
  Logger.log('backfill: ' + idx + ' из ' + total);
}

function stopBackfillOnce() {
  stopBackfillTrigger_();
  const props = PropertiesService.getScriptProperties();
  props.deleteProperty(BF.PROP_NICKS);
  props.deleteProperty(BF.PROP_INDEX);
  log_('backfill: остановлен, триггер и состояние убраны');
}

function stopBackfillTrigger_() {
  ScriptApp.getProjectTriggers().forEach(function (t) {
    if (t.getHandlerFunction() === BF.TRIGGER) ScriptApp.deleteTrigger(t);
  });
}

// ═══════════════════════════════════════════════════════════════
// РАЗОВАЯ ПОЧИНКА: режимы и типы поменялись местами
// ═══════════════════════════════════════════════════════════════
// В v3.2.6 колонка BATTLES_TYPES была вставлена в AL_SCHEMA ПЕРЕД
// BATTLES_MODES, из-за чего режимы уехали с индекса 25 на 26. В v3.2.7
// порядок восстановлен, и у строк, записанных под v3.2.6, содержимое двух
// колонок оказалось переставлено.
//
// Перегонять данные через Replay заново незачем — они целы. Различаем по
// ФОРМЕ значения, а не по тому, кого когда обрабатывали: у режимов тройка
// (33:2/9/1), у типов четвёрка (33:40/2/0/0). Поэтому функция идемпотентна:
// после починки в колонке режимов лежит тройка, и второй запуск ничего не
// делает. Строки ушедших, которых добор не касался, опознаются как уже
// правильные и не трогаются.
function fixSwappedBattleColumns() {
  const ss = SpreadsheetApp.getActiveSpreadsheet();
  const sh = ss.getSheetByName(SHEETS.ACTIVITY_LOG);
  const lr = sh.getLastRow();
  if (lr < 2) { Logger.log('Activity Log пуст'); return; }
  if (sh.getMaxColumns() < AL_COLS) { Logger.log('Лист уже, чем AL_COLS — сперва migrateActivityLogToV4()'); return; }

  const modesCol = AL.BATTLES_MODES + 1;
  const typesCol = AL.BATTLES_TYPES + 1;
  const modes = sh.getRange(2, modesCol, lr - 1, 1).getValues();
  const types = sh.getRange(2, typesCol, lr - 1, 1).getValues();

  const slots = function (v) {
    const m = String(v || '').match(/^\d+:(\d+(?:\/\d+)+)/);
    return m ? m[1].split('/').length : 0;
  };

  let swapped = 0, ok = 0, empty = 0, odd = 0;
  for (let i = 0; i < modes.length; i++) {
    const a = slots(modes[i][0]), b = slots(types[i][0]);
    if (!a && !b) { empty++; continue; }
    if (a === 4 || b === 3) {                 // перепутаны местами
      const tmp = modes[i][0];
      modes[i][0] = types[i][0];
      types[i][0] = tmp;
      swapped++;
    } else if (a === 3 || b === 4) { ok++; }  // уже на своих местах
    else { odd++; }                           // ни то ни другое — не трогаем
  }

  if (swapped) {
    sh.getRange(2, modesCol, lr - 1, 1).setNumberFormat('@').setValues(modes);
    sh.getRange(2, typesCol, lr - 1, 1).setNumberFormat('@').setValues(types);
  }
  Logger.log('fixSwappedBattleColumns: переставлено ' + swapped +
             ', уже верных ' + ok + ', пустых ' + empty + ', непонятных ' + odd);
  log_('fixSwappedBattleColumns: переставлено ' + swapped);
}

// ═══════════════════════════════════════════════════════════════
// РАЗОВЫЙ СБОР ПОЛКОВЫХ ЗА ТЕКУЩИЙ СЕЗОН
// ═══════════════════════════════════════════════════════════════
// Отдельный проход, потому что вид боя в запросе — переключатель: ответ на
// randomBattle полковых не содержит вовсе. Читаем с gameType='clanBattle'
// вглубь до начала сезона, насколько отдаёт API.
//
// Кого опрашиваем: тех, у кого есть персональный рейтинг (SC.RATING > 0).
// Рейтинг начисляется только за полковые, значит нулевой рейтинг = человек
// в них не играл, и запрос по нему заведомо вернёт пусто. Список берётся из
// последнего снимка — то есть на сегодняшний состав.
//
// Один бой лежит в выгрузке каждого из восьмерых, дубли схлопываются по
// session_id. Поэтому пропустить бой можно только если НИ ОДИН его участник
// не попал в опрос — с отбором по рейтингу это маловероятно.
const SQBF = {
  BATCH:      10,
  EVERY_MIN:  5,
  MAX_PAGES:  10,   // полковых за сезон немного: 15 в вечер, 20 на странице
  PAGE_SIZE:  20,
  PROP_NICKS: 'SQBF_NICKS',
  PROP_INDEX: 'SQBF_INDEX',
  TRIGGER:    'squadronBackfillBatch',
};

function startSquadronBackfill() {
  const ss = SpreadsheetApp.getActiveSpreadsheet();
  const sh = ss.getSheetByName(SHEETS.SNAPSHOTS);
  const lr = sh.getLastRow();
  if (lr < 2) { Logger.log('Snapshots пуст'); return; }

  // Последний снимок = текущий состав; берём из него тех, у кого рейтинг > 0.
  const rows = sh.getRange(2, 1, lr - 1, SC_COLS).getValues();
  let latest = 0;
  rows.forEach(function (r) {
    const d = parseSnapTs_(r[SC.TS]);
    if (d && d.getTime() > latest) latest = d.getTime();
  });
  const nicks = [];
  rows.forEach(function (r) {
    const d = parseSnapTs_(r[SC.TS]);
    if (!d || d.getTime() !== latest) return;
    if ((parseInt(r[SC.RATING]) || 0) > 0 && r[SC.NICK]) nicks.push(r[SC.NICK]);
  });
  if (!nicks.length) { Logger.log('Никого с рейтингом > 0 в последнем снимке'); return; }

  const props = PropertiesService.getScriptProperties();
  props.setProperty(SQBF.PROP_NICKS, JSON.stringify(nicks));
  props.setProperty(SQBF.PROP_INDEX, '0');
  stopSquadronBackfillTrigger_();
  ScriptApp.newTrigger(SQBF.TRIGGER).timeBased().everyMinutes(SQBF.EVERY_MIN).create();

  log_('полковые: старт, игроков с рейтингом ' + nicks.length + ', сезон ' + seasonId_(new Date()));
  squadronBackfillBatch();
}

function squadronBackfillBatch() {
  const props = PropertiesService.getScriptProperties();
  const raw   = props.getProperty(SQBF.PROP_NICKS);
  if (!raw) { stopSquadronBackfillTrigger_(); return; }

  const lock = LockService.getScriptLock();
  if (!lock.tryLock(5000)) { log_('полковые: занято другим процессом'); return; }

  try {
    const nicks = JSON.parse(raw);
    const idx   = parseInt(props.getProperty(SQBF.PROP_INDEX)) || 0;
    if (idx >= nicks.length) { stopSquadronBackfill(); return; }

    const ss   = SpreadsheetApp.getActiveSpreadsheet();
    const alSh = ss.getSheetByName(SHEETS.ACTIVITY_LOG);
    const alLr = alSh.getLastRow();
    const al   = alLr > 1 ? alSh.getRange(2, 1, alLr - 1, AL_COLS).getValues() : [];
    const uidOf = {};
    al.forEach(function (r) { if (r[AL.NICK]) uidOf[r[AL.NICK]] = r[AL.ID]; });

    const seasonFrom = seasonStart_(new Date());
    const roster     = sqbRoster_(ss);
    const batch = nicks.slice(idx, idx + SQBF.BATCH);
    const sqbBatch = sqbNewBatch_();
    let done = 0, found = 0;

    for (let i = 0; i < batch.length; i++) {
      const nick = batch[i];
      let reached = false;

      for (let page = 1; page <= SQBF.MAX_PAGES; page++) {
        const res = fetchReplaysForPlayer_(nick, SQBF.PAGE_SIZE, page, 'clanBattle');
        if (!res.ok) {
          if (String(res.error || '').indexOf('cookies') >= 0) {
            log_('полковые: ОСТАНОВЛЕН — Replay не авторизуется, обнови куки');
            stopSquadronBackfill();
            return;
          }
          log_('полковые: ' + nick + ' — ' + res.error);
          break;
        }
        if (!res.items.length) { reached = true; break; }

        res.items.forEach(function (it) {
          if (it.endTime * 1000 >= seasonFrom.getTime()) {
            sqbCollect_(sqbBatch, it, nick, uidOf[nick], roster);
            found++;
          }
        });

        const oldest = new Date(res.items[res.items.length - 1].endTime * 1000);
        if (oldest < seasonFrom)             { reached = true; break; }
        if (res.items.length < SQBF.PAGE_SIZE) { reached = true; break; }
      }
      if (!reached) log_('полковые: ' + nick + ' — до начала сезона не дочитали');
      done++;
    }

    const written = sqbFlush_(ss, sqbBatch);
    props.setProperty(SQBF.PROP_INDEX, String(idx + done));
    log_('полковые: ' + (idx + done) + ' / ' + nicks.length +
         ', в батче встречено ' + found + ' боёв, новых записано ' + written);

    if (idx + done >= nicks.length) stopSquadronBackfill();
  } finally {
    lock.releaseLock();
  }
}

function squadronBackfillStatus() {
  const props = PropertiesService.getScriptProperties();
  const raw = props.getProperty(SQBF.PROP_NICKS);
  if (!raw) { Logger.log('полковые: не запущен'); return; }
  Logger.log('полковые: ' + (parseInt(props.getProperty(SQBF.PROP_INDEX)) || 0) +
             ' из ' + JSON.parse(raw).length);
}

function stopSquadronBackfill() {
  stopSquadronBackfillTrigger_();
  const props = PropertiesService.getScriptProperties();
  props.deleteProperty(SQBF.PROP_NICKS);
  props.deleteProperty(SQBF.PROP_INDEX);
  log_('полковые: сбор завершён, триггер и состояние убраны');
}

function stopSquadronBackfillTrigger_() {
  ScriptApp.getProjectTriggers().forEach(function (t) {
    if (t.getHandlerFunction() === SQBF.TRIGGER) ScriptApp.deleteTrigger(t);
  });
}


// ═══════════════════════════════════════════════════════════════
// v4.2.0: ДОЗАПОЛНЕНИЕ СОПЕРНИКОВ в боях, собранных до опознания
// ═══════════════════════════════════════════════════════════════
// Зачем. Тик опознаёт соперника только в свежих боях — позже название
// полка могло смениться. Бои, записанные до v4.2.0, остались без полка и
// даже без ников соперников (хранились только id), а профиль и ростер
// работают по никам.
//
// Что делает, в два этапа:
//   names    — перечитывает полковые реплеи наших игроков от начала сезона
//              (бесплатно) и дописывает ники соперников в строки без них;
//   identify — опознаёт полк тем же sqbIdentify_, что и тик, в режиме
//              'retro'. Бюджет проб общий с тиком (sqb_probe_budget в
//              сутки): кончился — продолжит завтра сам, в 04:30 UTC.
// Опознанное так помечается в витрине ≈: identified_utc отстоит от боя
// больше чем на 12 часов, и название — нынешнее, а не на момент игры.
//
// Как запускать:
//   startSquadronOpponentsBackfill()  — первый батч сейчас, дальше триггером
//   squadronOpponentsBackfillStatus() — где идём
//   stopSquadronOpponentsBackfill()   — прервать и убрать за собой

const SQBO = {
  EVERY_MIN:   5,
  MAX_PAGES:   40,
  PAGE_SIZE:   20,
  TIME_BUDGET: 240000,
  RESUME_HOUR: 4,          // 04:30 UTC — в стороне от снимков и окон полковых
  PROP_PHASE:  'SQBO_PHASE',
  PROP_INDEX:  'SQBO_INDEX',
  TRIGGER:     'squadronOpponentsBackfillBatch',
};

/** Запускает дозаполнение соперников в уже собранных полковых боях. */
function startSquadronOpponentsBackfill() {
  const props = PropertiesService.getScriptProperties();
  props.setProperty(SQBO.PROP_PHASE, 'names');
  props.setProperty(SQBO.PROP_INDEX, '0');
  sqboSetTrigger_('every');
  log_('SQBO: старт — этап names');
  squadronOpponentsBackfillBatch();
}

/** Показывает этап и сколько боёв сезона ещё без ников и без полка. */
function squadronOpponentsBackfillStatus() {
  const props = PropertiesService.getScriptProperties();
  const s = sqboPending_(SpreadsheetApp.getActiveSpreadsheet());
  Logger.log('SQBO: этап ' + (props.getProperty(SQBO.PROP_PHASE) || 'не запущен') +
             ', игрок #' + (props.getProperty(SQBO.PROP_INDEX) || '0') +
             ' · без ников ' + s.noNames + ' · без полка ' + s.noClan);
}

/** Прерывает дозаполнение и убирает триггер и свойства. */
function stopSquadronOpponentsBackfill() {
  sqboSetTrigger_(null);
  const props = PropertiesService.getScriptProperties();
  props.deleteProperty(SQBO.PROP_PHASE);
  props.deleteProperty(SQBO.PROP_INDEX);
  log_('SQBO: остановлено');
}

function squadronOpponentsBackfillBatch() {
  const ss = SpreadsheetApp.getActiveSpreadsheet();
  const props = PropertiesService.getScriptProperties();
  const phase = props.getProperty(SQBO.PROP_PHASE);
  if (!phase) { sqboSetTrigger_(null); return; }

  // Флаг скана общий с тиком: пока идёт одно, другое ждёт. Иначе оба
  // писали бы в одни строки ⚔️SqB.
  const running = parseInt(props.getProperty(SQB.PROP_RUNNING)) || 0;
  if (running && Date.now() - running < SQB.SCAN_STALE_MS) { log_('SQBO: идёт скан полковых — следующий батч'); return; }
  props.setProperty(SQB.PROP_RUNNING, String(Date.now()));
  try {
    if (phase === 'names') sqboNamesBatch_(ss, props);
    else sqboIdentifyBatch_(ss, props);
  } finally {
    props.deleteProperty(SQB.PROP_RUNNING);
  }
}

function sqboPending_(ss) {
  const sh = sqbBattlesSheet_(ss);
  const out = { noNames: 0, noClan: 0, sessions: {} };
  if (!sh || sh.getLastRow() < 2) return out;
  ensureSquadronSheets_(ss);
  const H = SQB.HDR, season = seasonId_(new Date());
  sh.getRange(2, 1, sh.getLastRow() - 1, H.length).getValues().forEach(function (r, i) {
    if (String(r[H.indexOf('season')]) !== season) return;
    if (!String(r[H.indexOf('enemy_names')] || '')) { out.noNames++; out.sessions[String(r[0])] = i; }
    if (!String(r[H.indexOf('enemy_clan')] || '')) out.noClan++;
  });
  return out;
}

// Этап names: бесплатно, только Replay API.
function sqboNamesBatch_(ss, props) {
  const pend = sqboPending_(ss);
  if (!pend.noNames) { sqboNext_(props, 'identify'); return; }

  SQB_ROSTER_ = null;
  const roster  = sqbRoster_(ss);
  const targets = sqbScanTargets_(ss, roster);
  const seasonFrom = seasonStart_(new Date()).getTime();
  const sh = sqbBattlesSheet_(ss);
  const col = SQB.HDR.indexOf('enemy_names') + 1;
  const t0 = Date.now();
  let idx = parseInt(props.getProperty(SQBO.PROP_INDEX)) || 0, filled = 0;

  for (; idx < targets.length && Object.keys(pend.sessions).length; idx++) {
    if (Date.now() - t0 > SQBO.TIME_BUDGET) break;
    const nick = targets[idx];
    for (let page = 1; page <= SQBO.MAX_PAGES; page++) {
      const res = fetchReplaysForPlayer_(nick, SQBO.PAGE_SIZE, page, 'clanBattle');
      if (!res.ok) {
        if (String(res.error || '').indexOf('cookies') >= 0) { log_('SQBO: Replay не авторизуется — обнови куки'); return; }
        break;
      }
      const items = res.items || [];
      let past = false;
      items.forEach(function (it) {
        if (it.endTime * 1000 < seasonFrom) { past = true; return; }
        const i = pend.sessions[it.sessionIdHex];
        if (i === undefined) return;
        const b = sqbNewBatch_();
        if (sqbCollect_(b, it, nick, roster.uidByNick[nick], roster) !== 'ours') return;
        sh.getRange(i + 2, col).setValue(sqbText_(b.bySession[it.sessionIdHex].enemyNames.join('|')));
        delete pend.sessions[it.sessionIdHex];
        filled++;
      });
      if (past || items.length < SQBO.PAGE_SIZE) break;
    }
  }
  props.setProperty(SQBO.PROP_INDEX, String(idx));
  const left = Object.keys(pend.sessions).length;
  log_('SQBO names: игроков ' + idx + '/' + targets.length + ', ников дописано ' + filled + ', осталось ' + left);
  // Все игроки пройдены — то, что не нашлось, не найдётся: бой мог уйти из
  // выгрузок (у всех восьмерых новые бои вытеснили его за предел страниц).
  if (!left || idx >= targets.length) sqboNext_(props, 'identify');
}

// Этап identify: платные пробы в пределах суточного бюджета.
function sqboIdentifyBatch_(ss, props) {
  const r = sqbIdentify_(ss, Date.now() + SQB.IDENT_DEADLINE_MS, 'retro');
  if (!r.left) {
    log_('SQBO: готово — опознано ' + r.done + ', бои без ников остались без полка');
    stopSquadronOpponentsBackfill();
    sqbRebuildAnalytics_(ss);
    return;
  }
  // Ни одной пробы и ни одного опознания при живом бюджете — делать больше
  // нечего: у оставшихся боёв все соперники уже в отказах или без ников.
  if (!r.done && !r.probes && !r.budgetOut) {
    log_('SQBO: дальше не продвинуться — осталось без полка ' + r.left + ', завершаю');
    stopSquadronOpponentsBackfill();
    return;
  }
  if (r.budgetOut) {
    log_('SQBO: бюджет проб на сегодня исчерпан, осталось ' + r.left + ' — продолжу завтра в 0' + SQBO.RESUME_HOUR + ':30 UTC');
    sqboSetTrigger_('tomorrow');
  }
  if (r.done) sqbRebuildAnalytics_(ss);
}

function sqboNext_(props, phase) {
  props.setProperty(SQBO.PROP_PHASE, phase);
  props.setProperty(SQBO.PROP_INDEX, '0');
  log_('SQBO: этап ' + phase);
}

// 'every' — каждые 5 минут; 'tomorrow' — один раз завтра в 04:30 UTC, а
// там снова каждые 5 минут, пока бюджет не кончится; null — снять всё.
function sqboSetTrigger_(kind) {
  ScriptApp.getProjectTriggers()
    .filter(function (t) { return t.getHandlerFunction() === SQBO.TRIGGER; })
    .forEach(function (t) { ScriptApp.deleteTrigger(t); });
  if (kind === 'every') {
    ScriptApp.newTrigger(SQBO.TRIGGER).timeBased().everyMinutes(SQBO.EVERY_MIN).create();
  } else if (kind === 'tomorrow') {
    const now = new Date();
    const at = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate() + 1, SQBO.RESUME_HOUR, 30));
    ScriptApp.newTrigger('squadronOpponentsBackfillResume').timeBased().at(at).create();
  }
}

function squadronOpponentsBackfillResume() {
  ScriptApp.getProjectTriggers()
    .filter(function (t) { return t.getHandlerFunction() === 'squadronOpponentsBackfillResume'; })
    .forEach(function (t) { ScriptApp.deleteTrigger(t); });
  if (!PropertiesService.getScriptProperties().getProperty(SQBO.PROP_PHASE)) return;
  sqboSetTrigger_('every');
  squadronOpponentsBackfillBatch();
}
