// Календарь, расписание и рейтинг полковых: общие правила для ядра и независимых модулей.
// Утро первого числа завершает старый сезон; расписание нового можно опубликовать заранее.

function wtSqbSeasonId_(date) {
  const d = new Date((date || new Date()).getTime() - CONFIG.SQB_SEASON_START_HOUR_UTC * 3600000);
  return d.getUTCFullYear() + 'S' + (Math.floor(d.getUTCMonth() / 2) + 1);
}

function wtSqbSeasonRange_(season) {
  const y = Number(String(season).slice(0, 4)), n = Number(String(season).slice(5));
  return { from: Date.UTC(y, (n - 1) * 2, 1, CONFIG.SQB_SEASON_START_HOUR_UTC),
           to: Date.UTC(y, n * 2, 1, CONFIG.SQB_SEASON_START_HOUR_UTC) };
}

// Рейтинги обнуляются в полночь UTC первого числа, на 14 часов раньше начала
// нового сезона по расписанию. Для рейтингов границей служит сброс.
function wtSqbRatingSeason_(ms) {
  const shift = CONFIG.SQB_SEASON_START_HOUR_UTC * 3600000;
  const id = wtSqbSeasonId_(new Date(ms + shift)), r = wtSqbSeasonRange_(id);
  return { id: id, from: r.from - shift, to: r.to - shift };
}

// Рейтинг полка по формуле игры: 20 лучших целиком, остальные / 20.
function wtSqbClanFormula_(ratings) {
  return ratings.slice().sort(function (a, b) { return b - a; })
    .reduce(function (sum, r, i) { return sum + (i < 20 ? r : r / 20); }, 0);
}

// Смены личного рейтинга, за которыми стоит бой: [{ cycle, at, crossed }].
// rows — строки Snapshots игрока по времени. crossed — смена видна через границу
// цикла, и бой мог быть ещё в прошлом. Не бой: обнуление (сброс сезона, уход) и
// возврат к прежнему числу после нуля — страница один раз отдала нули.
function wtSqbRatingMoves_(rows) {
  const out = [];
  let cycle = null, join = null, last = null, top = 0;
  rows.forEach(function (r) {
    const c = parseInt(r[SC.CYCLE]), raw = r[SC.RATING], at = parseSnapTs_(r[SC.TS]);
    const v = raw === '' || raw === null || raw === undefined ? NaN : Number(raw);
    if (isNaN(c) || !isFinite(v) || !at) return;
    const j = joinDateMs_(r[SC.JOIN]);
    if (j !== null && join !== null && j !== join) { last = null; top = 0; }
    if (last !== null && v !== last && v > 0 && !(last === 0 && v === top)) out.push({ cycle: c, at: at.getTime(), crossed: c !== cycle });
    cycle = c; last = v;
    if (j !== null) join = j;
    if (v > 0) top = v;
  });
  return out;
}

function wtSqbScheduleTarget_(now) {
  const local = new Date(now.getTime() + 3 * 3600000);
  return local.getUTCDate() === 1 && local.getUTCMonth() % 2 === 0
    ? local.getUTCFullYear() + 'S' + (Math.floor(local.getUTCMonth() / 2) + 1) : wtSqbSeasonId_(now);
}

// Английская тема пишет год один раз, «(01.11 - 31.12.2026)», и только в заголовке. Без
// заголовка сезон задаёт fallbackSeason: даты недель всё равно обязаны его покрыть.
function wtSqbScheduleParse_(text, fallbackSeason) {
  const t = String(text || '');
  const sm = t.match(/Сезон\s+(\d{2})\.(\d{2})\.(\d{4})\s*[—–-]\s*(\d{2})\.(\d{2})\.(\d{4})/) ||
    t.match(/(\d{2})\.(\d{2})(?:\.(\d{4}))?\s*[—–-]\s*(\d{2})\.(\d{2})\.(\d{4})/);
  if (!sm && !fallbackSeason) return null;
  const known = sm ? null : wtSqbSeasonRange_(fallbackSeason);
  const from = sm ? (sm[3] || sm[6]) + '-' + sm[2] + '-' + sm[1] : new Date(known.from).toISOString().slice(0, 10);
  const to = sm ? sm[6] + '-' + sm[5] + '-' + sm[4] : new Date(known.to - 86400000).toISOString().slice(0, 10);
  const year = Number(from.slice(0, 4)), month = Number(from.slice(5, 7));
  const iso = function (d, m) { return (Number(m) < month ? year + 1 : year) + '-' + m + '-' + d; };
  // Подпись недели не проверяется: языки и форматы разные, а от лишних строк защищает непрерывность дат.
  const re = /[мm][аa][хx][^\n(\d]*(\d+(?:[.,]\d+)?)[*\s]*\((\d{2})\.(\d{2})\s*[—–-]\s*(\d{2})\.(\d{2})\)/gi;
  const weeks = []; let m;
  while ((m = re.exec(t))) weeks.push({ from: iso(m[2], m[3]), to: iso(m[4], m[5]), br: m[1].replace(',', '.') });
  const season = year + 'S' + (Math.floor((month - 1) / 2) + 1);
  const range = wtSqbSeasonRange_(season);
  if (from !== new Date(range.from).toISOString().slice(0, 10) ||
      to !== new Date(range.to - 86400000).toISOString().slice(0, 10) || !weeks.length || weeks.length > 25 ||
      weeks[0].from !== from || weeks[weeks.length - 1].to !== to) return null;
  for (let i = 0; i < weeks.length; i++) {
    const w = weeks[i], ms = Date.parse(w.from + 'T00:00:00Z'), end = Date.parse(w.to + 'T00:00:00Z');
    if (!isFinite(ms) || !isFinite(end) || end < ms || Number(w.br) <= 0 || Number(w.br) > 30 ||
        new Date(ms).toISOString().slice(0, 10) !== w.from || new Date(end).toISOString().slice(0, 10) !== w.to) return null;
    if (i && w.from !== new Date(Date.parse(weeks[i - 1].to + 'T00:00:00Z') + 86400000).toISOString().slice(0, 10)) return null;
  }
  return { season: season, from: from, to: to, weeks: weeks };
}

function wtSqbScheduleRead_(now, seed, wantedSeason) {
  const props = PropertiesService.getScriptProperties(); let state;
  try { state = JSON.parse(props.getProperty('WT_SQB_BR_CACHE') || '{}'); } catch (e) { state = {}; }
  state.schedules = state.schedules || {}; state.tries = state.tries || {};
  if (seed && seed.season && seed.weeks && !state.schedules[seed.season]) state.schedules[seed.season] = seed;
  // Введённое админом главнее форума: тот закрывается, и устаревшая тема не должна вернуть старое.
  const manual = wtSqbScheduleManual_(props);
  Object.keys(manual).forEach(function (k) { state.schedules[k] = manual[k]; });
  const target = wtSqbScheduleTarget_(now), have = state.schedules[target], ms = now.getTime();
  const interval = (have ? CONFIG.SQB_BR_REFRESH_HOURS : CONFIG.SQB_BR_RETRY_HOURS) * 3600000;
  if (!manual[target] && (!state.tries[target] || ms - state.tries[target] >= interval)) {
    state.tries[target] = ms;
    const urls = ['https://forum.warthunder.ru/t/2509.json',
      'https://forum.warthunder.ru/t/raspisanie-polkovyh-boyov-rotacziya-br-vnutri-sezonov/2509'];
    for (let i = 0; i < urls.length; i++) {
      try {
        const res = UrlFetchApp.fetch(urls[i], { muteHttpExceptions: true });
        if (res.getResponseCode() !== 200) continue;
        let text = res.getContentText();
        if (!i) { const j = JSON.parse(text); text = (j.post_stream && j.post_stream.posts && j.post_stream.posts[0] && j.post_stream.posts[0].cooked) || ''; }
        const parsed = wtSqbScheduleParse_(htmlTextLines_(text).join('\n'));
        if (!parsed || parsed.season !== target) continue;
        state.schedules[target] = parsed;
        if (!have || JSON.stringify(have.weeks) !== JSON.stringify(parsed.weeks)) log_('полковые: расписание БР ' + target + ' получено/обновлено');
        break;
      } catch (e) { /* Неудача источника сохраняет проверенное расписание и часовой повтор. */ }
    }
  }
  Object.keys(state.schedules).sort().slice(0, -3).forEach(function (k) { delete state.schedules[k]; delete state.tries[k]; });
  props.setProperty('WT_SQB_BR_CACHE', JSON.stringify(state));
  return state.schedules[wantedSeason || wtSqbSeasonId_(now)] || null;
}

// Отдельное свойство, а не WT_SQB_BR_CACHE: тик переписывает кэш целиком и затёр бы ввод из меню.
function wtSqbScheduleManual_(props) {
  try { return JSON.parse(props.getProperty('WT_SQB_BR_MANUAL') || '{}') || {}; } catch (e) { return {}; }
}

/** Ввод расписания БР вставкой текста: новый сезон можно ввести заранее. */
function sqbScheduleDialog() {
  const ui = SpreadsheetApp.getUi(), title = '📅 Расписание БР', now = new Date();
  const target = wtSqbScheduleTarget_(now), next = wtSqbSeasonId_(new Date(wtSqbSeasonRange_(target).to));
  const a = ui.prompt(title, 'Вставьте текст расписания целиком, русский или английский. Подходят сезоны ' +
    target + ' и ' + next + '.\nСтрока недели: «1 неделя мах БР 14.7 (01.11 — 08.11)».', ui.ButtonSet.OK_CANCEL);
  if (a.getSelectedButton() !== ui.Button.OK) return;
  const text = a.getResponseText();
  const s = [target, next].map(function (season) {
    const p = wtSqbScheduleParse_(text, season);
    return p && p.season === season ? p : null;
  }).filter(Boolean)[0];
  if (!s) {
    ui.alert(title, 'Не разобрал, ничего не сохранено. Недели должны идти подряд, без пропусков, от первого до последнего дня сезона ' +
      target + ' или ' + next + ', у каждой — «мах БР» и даты в скобках.', ui.ButtonSet.OK);
    return;
  }
  const day = function (d) { return d.slice(8, 10) + '.' + d.slice(5, 7); };
  const list = s.weeks.map(function (w, i) { return (i + 1) + '. БР ' + w.br + ' (' + day(w.from) + ' — ' + day(w.to) + ')'; });
  const ok = ui.alert(title, 'Сезон ' + s.season + ', ' + day(s.from) + ' — ' + day(s.to) + '.' + s.to.slice(0, 4) + '\n\n' +
    list.join('\n') + '\n\nСохранить? Прежнее расписание этого сезона будет заменено.', ui.ButtonSet.YES_NO);
  if (ok !== ui.Button.YES) return;
  const props = PropertiesService.getScriptProperties(), manual = wtSqbScheduleManual_(props);
  manual[s.season] = s;
  Object.keys(manual).sort().slice(0, -3).forEach(function (k) { delete manual[k]; });
  props.setProperty('WT_SQB_BR_MANUAL', JSON.stringify(manual));
  log_('полковые: расписание БР ' + s.season + ' введено вручную');
  ui.alert(title, s.season === target
    ? 'Сохранено. Отчёты и пост в Discord обновятся при ближайшей проверке, до 30 минут.'
    : 'Сохранено. Начнёт действовать в первый день сезона, ' + day(s.from) + '.', ui.ButtonSet.OK);
}

// Запас после начала сезона даёт форуму обновиться: 01.11.2026 тему правили через 43 минуты.
function wtSqbScheduleRemind_(schedule, notify, target, now) {
  if (schedule || !notify || now.getTime() < wtSqbSeasonRange_(target).from + CONFIG.SQB_BR_REMIND_HOURS * 3600000) return;
  const props = PropertiesService.getScriptProperties();
  if (props.getProperty('WT_SQB_BR_REMINDED') === target) return;
  const r = notify('📅 Расписания БР полковых на сезон ' + target + ' всё ещё нет: на форуме оно не появилось.\n' +
    'Скопируйте его из Discord War Thunder и вставьте в таблице: **🎮 WT Tracker → 🧰 Обслуживание → 📅 Расписание БР…**\n' +
    'Без него не будет поста с расписанием и БР недели в отчётах.');
  // Без вебхука повторять нечего; остальные сбои — на следующем тике.
  if (r && (r.ok || r.fatal)) props.setProperty('WT_SQB_BR_REMINDED', target);
  log_('полковые: напоминание о расписании ' + target + ' — ' + (r && r.ok ? 'отправлено' : (r && r.reason) || 'не отправлено'));
}

// Выбор отправителя через описание модуля не создаёт обратной зависимости «Полковых» от разбора.
function wtSqbScheduleTick_(ss, now) {
  const modules = wtModules_(), providers = modules.filter(function (m) { return m.seasonSchedule && (!m.seasonSchedule.enabled || m.seasonSchedule.enabled()); });
  if (!providers.length) return;
  const provider = providers[providers.length - 1].seasonSchedule;
  let active;
  providers.forEach(function (m) { active = wtSqbScheduleRead_(now, m.seasonSchedule.read(ss)); });
  providers.forEach(function (m) {
    const p = m.seasonSchedule;
    if (active && JSON.stringify(active) !== JSON.stringify(p.read(ss))) {
      p.write(ss, active);
      if (p.changed) p.changed(ss, now);
    }
  });
  const target = wtSqbScheduleTarget_(now), discord = modules.filter(function (m) { return m.postSeasonSchedule; })[0];
  if (!discord) return;
  const schedule = wtSqbScheduleRead_(now, null, target);
  discord.postSeasonSchedule(schedule, provider.hook(), now);
  wtSqbScheduleRemind_(schedule, discord.notifyAdmins, target, now);
}

function wtSqbScheduleWeek_(schedule, dateKey, seasonMorning) {
  if (!schedule || !Array.isArray(schedule.weeks)) return null;
  // В утро смены сезона действуют последний период и БР прежнего сезона.
  const end = Date.parse(schedule.to + 'T00:00:00Z');
  const after = isFinite(end) ? new Date(end + 86400000).toISOString().slice(0, 10) : '';
  const day = seasonMorning && dateKey === after ? schedule.to : dateKey;
  for (let i = 0; i < schedule.weeks.length; i++) {
    const w = schedule.weeks[i];
    if (day >= w.from && day <= w.to) return { br: w.br, from: w.from, to: w.to, next: schedule.weeks[i + 1] || null };
  }
  return null;
}
