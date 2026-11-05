// Календарь и расписание полковых: общие правила для независимых модулей.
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

function wtSqbScheduleTarget_(now) {
  const local = new Date(now.getTime() + 3 * 3600000);
  return local.getUTCDate() === 1 && local.getUTCMonth() % 2 === 0
    ? local.getUTCFullYear() + 'S' + (Math.floor(local.getUTCMonth() / 2) + 1) : wtSqbSeasonId_(now);
}

function wtSqbScheduleParse_(text) {
  const t = String(text || ''), sm = t.match(/Сезон\s+(\d{2})\.(\d{2})\.(\d{4})\s*[—–-]\s*(\d{2})\.(\d{2})\.(\d{4})/);
  if (!sm) return null;
  const from = sm[3] + '-' + sm[2] + '-' + sm[1], to = sm[6] + '-' + sm[5] + '-' + sm[4];
  const year = Number(sm[3]), month = Number(sm[2]);
  const iso = function (d, m) { return (Number(m) < month ? year + 1 : year) + '-' + m + '-' + d; };
  const re = /(?:\d+\s*[- ]?\s*неделя|До конца сезона)[^\n(]*?[мm][аa][хx][^\n(\d]*?(\d+(?:[.,]\d+)?)\s*\((\d{2})\.(\d{2})\s*[—–-]\s*(\d{2})\.(\d{2})\)/gi;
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
  const target = wtSqbScheduleTarget_(now), have = state.schedules[target], ms = now.getTime();
  const interval = (have ? CONFIG.SQB_BR_REFRESH_HOURS : CONFIG.SQB_BR_RETRY_HOURS) * 3600000;
  if (!state.tries[target] || ms - state.tries[target] >= interval) {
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
  if (discord) discord.postSeasonSchedule(wtSqbScheduleRead_(now, null, target), provider.hook(), now);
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
