// ═══════════════════════════════════════════════════════════════
// WT CLAN TRACKER — wt_collector.gs
// Сбор данных: все запросы UrlFetchApp — страница полка, профили через пул
// прокси, Replay API. Прокси — docs/knowledge.md §12, Replay — §5.
// ═══════════════════════════════════════════════════════════════

// ╔══════════════════════════════════════════════════════════════╗
// ║  СЕКЦИЯ 0. ПУЛ КЛЮЧЕЙ ПРОКСИ И РОТАЦИЯ                       ║
// ╚══════════════════════════════════════════════════════════════╝
// Пул — CONFIG.PROXY_KEYS (ключи в wt_secrets.gs): плоский список, у каждой
// записи свой сервис, порядок массива = порядок обхода. Состояние — строки
// Config proxy_active_key (id текущего) и proxy_key_state (JSON: кто в
// остывании, почему, до какого времени).
//
// Ключ меняется по прямой улике (402/401/403, «кредиты кончились») или по
// мёртвому батчу (ни одного профиля ни в проходе, ни в ретрае). Единичный
// промах ключ не жжёт: так же выглядят битый ник и лежащий Gaijin.
// Подробно — docs/knowledge.md §12.

const PROXY = {
  // Остывание по причине, минуты.
  //   quota — сервис сказал «кредиты кончились». Дата сброса у каждого
  //           ключа своя (от регистрации или от начала месяца) и нам не
  //           известна, поэтому сутки: если кредитов всё ещё нет, завтра
  //           ключ потратит на это один запрос и снова уйдёт в остывание.
  //           Месячное остывание держало вернувшийся ключ без дела неделями
  //           (#1: пометка до 14.10, а 25.09 он уже работал)
  //   auth  — ключ отозван/невалиден, сам не починится
  //   batch — на этом ключе батч не дал ничего дважды. Улики против ключа
  //           нет, поэтому 6 часов: сбор ходит раз в цикл (3 дня), к
  //           следующему прогону ключ снова в строю
  COOLDOWN_MIN: {
    quota: 60 * 24,
    auth:  60 * 24 * 365,
    batch: 60 * 6,
  },

  STATE_KEY:  'proxy_key_state',
  ACTIVE_KEY: 'proxy_active_key',
};

// Кэш на время одного выполнения: лист Config не читается на каждого игрока.
var PROXY_RT_ = { loaded:false, state:{}, active:null };

// ╔══════════════════════════════════════╗
// ║  ПУЛ И СОСТОЯНИЕ                     ║
// ╚══════════════════════════════════════╝

function proxyPool_() {
  const pool = (CONFIG.PROXY_KEYS || []).filter(function (e) { return e && e.key && e.service; });
  const only = CONFIG.PROFILE_SERVICE;
  if (only && only !== 'auto') {
    const f = pool.filter(function (e) { return e.service === only; });
    if (f.length) return f;
    log_('proxy: PROFILE_SERVICE=' + only + ', но таких ключей в пуле нет — беру весь пул');
  }
  return pool;
}

function proxyLoad_() {
  if (PROXY_RT_.loaded) return;
  const raw = String(getConfig_(SpreadsheetApp.getActive(), PROXY.STATE_KEY) || '').trim();
  let st = {};
  if (raw) {
    try { st = JSON.parse(raw); }
    catch (e) { log_('proxy: не разобрал ' + PROXY.STATE_KEY + ', состояние сброшено: ' + e); }
  }
  PROXY_RT_.state  = st;
  PROXY_RT_.loaded = true;
}

function proxySaveState_() {
  setConfig_(SpreadsheetApp.getActive(), PROXY.STATE_KEY, JSON.stringify(PROXY_RT_.state));
}

//  Запись об остывании, если ключ ещё не отмок. Иначе null.
function proxyBurned_(id) {
  proxyLoad_();
  const rec = PROXY_RT_.state[String(id)];
  if (!rec) return null;
  if (Date.now() >= (rec.until_ms || 0)) return null;
  return rec;
}

function proxyBurn_(id, reason) {
  proxyLoad_();
  const mins  = PROXY.COOLDOWN_MIN[reason] || PROXY.COOLDOWN_MIN.batch;
  let until = Date.now() + mins * 60000;
  // Дата сброса известна — ждём ровно до неё (resetDay в wt_config.gs).
  if (reason === 'quota') {
    const e = (CONFIG.PROXY_KEYS || []).filter(function (k) { return k && k.id === id; })[0];
    const r = e && e.resetDay ? proxyNextReset_(e.resetDay, Date.now()) : null;
    if (r) until = r;
  }
  PROXY_RT_.state[String(id)] = {
    until_ms: until,                     // epoch ms — не зависит от формата меток
    until_h:  fmtTs_(new Date(until)),   // то же глазами
    why:      reason,
    at:       fmtTs_(new Date()),
  };
  proxySaveState_();
  log_('proxy: ключ #' + id + ' в остывании (' + reason + ') до ' +
       PROXY_RT_.state[String(id)].until_h);
}

// Ближайшее наступление дня месяца day (01:00 UTC — час запаса на сдвиг
// часового пояса сервиса). Если в месяце нет такого дня — последний день.
function proxyNextReset_(day, nowMs) {
  const d = parseInt(day, 10);
  if (!(d >= 1 && d <= 31)) return null;
  const now = new Date(nowMs);
  for (let add = 0; add < 3; add++) {
    const y = now.getUTCFullYear(), m = now.getUTCMonth() + add;
    const last = new Date(Date.UTC(y, m + 1, 0)).getUTCDate();
    const t = Date.UTC(y, m, Math.min(d, last), 1, 0, 0);
    if (t > nowMs) return t;
  }
  return null;
}

function proxyActiveId_() {
  if (PROXY_RT_.active != null) return PROXY_RT_.active;
  const v = parseInt(getConfig_(SpreadsheetApp.getActive(), PROXY.ACTIVE_KEY) || '', 10);
  PROXY_RT_.active = isNaN(v) ? null : v;
  return PROXY_RT_.active;
}

function proxySetActive_(id) {
  setConfig_(SpreadsheetApp.getActive(), PROXY.ACTIVE_KEY, id);
  PROXY_RT_.active = id;
}

// ╔══════════════════════════════════════╗
// ║  ВЫБОР КЛЮЧА                         ║
// ╚══════════════════════════════════════╝

//  Текущий рабочий ключ: { id, service, key, note }. null — живых нет.
function proxyCurrent_() {
  const pool = proxyPool_();
  if (!pool.length) { log_('proxy: пул ключей пуст'); return null; }

  const wantId = proxyActiveId_();
  let start = 0;
  if (wantId != null) {
    const i = pool.map(function (e) { return e.id; }).indexOf(wantId);
    if (i >= 0) start = i;
    else log_('proxy: ключ #' + wantId + ' не найден в пуле, беру первый живой');
  }

  for (let step = 0; step < pool.length; step++) {
    const e = pool[(start + step) % pool.length];
    if (proxyBurned_(e.id)) continue;
    if (e.id !== wantId) proxySetActive_(e.id);
    return e;
  }

  log_('proxy: ВСЕ ключи в остывании: ' + JSON.stringify(PROXY_RT_.state));
  return null;
}

//  Есть ли вообще живой ключ — для решения «продолжать ли батчи».
function proxyHasLiveKey_() {
  return proxyPool_().some(function (e) { return !proxyBurned_(e.id); });
}

//  Сжечь текущий ключ и вернуть следующий живой (null — живых нет).
function proxyAdvance_(reason) {
  const cur = proxyActiveId_();
  if (cur != null) proxyBurn_(cur, reason);
  const nx = proxyCurrent_();
  if (nx) log_('proxy: перехожу на ключ #' + nx.id + ' (' + nx.service + ')');
  return nx;
}

// Батч не дал НИ ОДНОГО профиля ни в основном проходе, ни в ретрае.
// Вызывается коллектором; жжёт активный ключ коротким остыванием и
// переходит на следующий. Возвращает новый ключ или null.
//
// Два мёртвых батча подряд на РАЗНЫХ ключах — улика уже не против ключа, а
// против того, что за ним: сайт профилей лёг или отдаёт страницу входа.
// Жечь дальше значит оставить без прокси всё остальное на шесть часов,
// поэтому второй ключ не жжём, а первый возвращаем.
const PROXY_DEAD_KEY = 'PROXY_LAST_DEAD';
const PROXY_DEAD_WINDOW_MS = 30 * 60000;

function proxyBatchFailed_(size) {
  const props = PropertiesService.getScriptProperties();
  const cur = proxyActiveId_();
  let prev = null;
  try { prev = JSON.parse(props.getProperty(PROXY_DEAD_KEY) || 'null'); } catch (e) { prev = null; }
  if (prev && prev.id !== cur && Date.now() - prev.ms < PROXY_DEAD_WINDOW_MS) {
    props.deleteProperty(PROXY_DEAD_KEY);
    proxyLoad_();
    if (PROXY_RT_.state[String(prev.id)] && PROXY_RT_.state[String(prev.id)].why === 'batch') {
      delete PROXY_RT_.state[String(prev.id)];
      proxySaveState_();
    }
    log_('proxy: батч пуст второй раз подряд, теперь на ключе #' + cur + ' — сбой не в ключах. ' +
         'Ключ #' + prev.id + ' возвращён, #' + cur + ' не трогаю');
    return proxyCurrent_();
  }
  props.setProperty(PROXY_DEAD_KEY, JSON.stringify({ id: cur, ms: Date.now() }));
  log_('proxy: батч из ' + size + ' игроков пуст в обоих проходах — меняю ключ');
  return proxyAdvance_('batch');
}

// ╔══════════════════════════════════════╗
// ║  ВЫБОРКА ЧЕРЕЗ КЛЮЧ                  ║
// ╚══════════════════════════════════════╝

//  Диспетчер по сервису ключа.
function proxyFetch_(nick, entry) {
  let r;
  switch (entry.service) {
    case 'firecrawl':  r = fetchProfileFirecrawl_(nick, entry); break;
    case 'scraperapi': r = fetchProfileScraperApi_(nick, entry); break;
    default:
      log_('proxy: у ключа #' + entry.id + ' неизвестный сервис: ' + entry.service);
      return { ok:false, status:'\u274c' };
  }
  r = r || { ok:false, status:'\u26a0\ufe0f' };
  r.provider = entry.service;
  return r;
}

// Точка входа коллектора на одного игрока.
// Единственная причина сменить ключ прямо здесь — прямая улика в ответе.
// Всё остальное решается на уровне батча (proxyBatchFailed_).
function proxyFetchProfile_(nick, options) {
  if (options && options.allowedServices) {
    const active = proxyActiveId_();
    const pool = proxyPool_().filter(function (e) { return options.allowedServices.indexOf(e.service) >= 0 && !proxyBurned_(e.id); });
    pool.sort(function (a, b) { return Number(b.id === active) - Number(a.id === active); });
    let last = null;
    for (let i = 0; i < Math.min(2, pool.length); i++) {
      const r = proxyFetch_(nick, pool[i]);
      last = r;
      if (r.ok || (options.stopOnRateLimit && r.httpStatus === 429)) return r;
      if (r.keyFault !== 'quota' && r.keyFault !== 'auth') return r;
      // Ограниченный проход охлаждает использованный ключ, но не меняет общий выбор.
      proxyBurn_(pool[i].id, r.keyFault);
    }
    if (last && pool.some(function (e) { return !proxyBurned_(e.id); })) return Object.assign({}, last, { deferred: true });
    return { ok:false, status:'\ud83d\udd11', deferred:true };
  }
  const entry = proxyCurrent_();
  if (!entry) return { ok:false, status:'\ud83d\udd11' };

  const r = proxyFetch_(nick, entry);
  if (r.ok) return r;
  if (options && options.stopOnRateLimit && r.httpStatus === 429) return r;

  if (r.keyFault === 'quota' || r.keyFault === 'auth') {
    const nx = proxyAdvance_(r.keyFault);
    if (!nx) return { ok:false, status:'\ud83d\udd11' };
    return proxyFetch_(nick, nx);
  }
  return r;
}

// ╔══════════════════════════════════════╗
// ║  КЛАССИФИКАЦИЯ ОТКАЗА                ║
// ╚══════════════════════════════════════╝

// Прямая улика в ответе сервиса: 'quota' | 'auth' | null.
// Только она жжёт ключ немедленно, поэтому список намеренно узкий.
// Тело ответа пишется в лог при каждом не-200 — таблицу уточнять по
// реальным ответам продакшена, а не по догадкам.
function classifyProxyFailure_(service, code, body) {
  const b = String(body || '').substring(0, 400).toLowerCase();
  const creditish = /credit|quota|insufficient|limit reached|out of/.test(b);

  if (code === 402) return 'quota';
  if (code === 401) return 'auth';
  if (code === 403) return (service === 'scraperapi' || creditish) ? 'quota' : 'auth';
  if (code === 429) return creditish ? 'quota' : null;   // частота — не улика на ключ
  if (code === 200 && creditish) return 'quota';         // success:false про кредиты
  return null;
}

// ╔══════════════════════════════════════╗
// ║  ДИАГНОСТИКА                         ║
// ╚══════════════════════════════════════╝

/** Что в пуле, кто активен, кто в остывании и до какого времени. */
function reportProxyKeys() {
  proxyLoad_();
  const active = proxyActiveId_();
  const out = (CONFIG.PROXY_KEYS || []).map(function (e) {
    const rec = proxyBurned_(e.id);
    const svc = (e.service + '           ').substring(0, 12);
    return (e.id === active ? '\u25b6 ' : '  ') + '#' + e.id + '  ' + svc +
           e.key.substring(0, 10) + '\u2026  ' +
           (rec ? '\ud83d\udd25 ' + rec.why + ' до ' + rec.until_h : '\u2705 живой') +
           (e.note ? '   ' + e.note : '');
  });
  const txt = out.join('\n') || '(пул пуст)';
  log_('reportProxyKeys:\n' + txt);
  try { SpreadsheetApp.getUi().alert('Пул ключей', txt, SpreadsheetApp.getUi().ButtonSet.OK); } catch (e) {}
  return txt;
}

/** Снять все пометки об остывании. */
function resetProxyKeyState() {
  PROXY_RT_.state  = {};
  PROXY_RT_.loaded = true;
  proxySaveState_();
  log_('proxy: состояние ключей очищено');
}

/** Ручное переключение: setActiveProxyKey(4) */
function setActiveProxyKey(id) {
  proxySetActive_(id);
  log_('proxy: активный ключ выставлен вручную = #' + id);
}

/**
 * Остаток кредитов по каждому ключу — прямой опрос сервиса.
 * ВНИМАНИЕ: адреса эндпоинтов не проверены на живом API. Функция ничего не
 * меняет, только печатает сырой ответ: при неверном адресе в логе будет 404.
 */
function reportProxyQuota() {
  const lines = (CONFIG.PROXY_KEYS || []).map(function (e) {
    try {
      const res = e.service === 'firecrawl'
        ? UrlFetchApp.fetch('https://api.firecrawl.dev/v2/team/credit-usage',
            { headers: { 'Authorization': 'Bearer ' + e.key }, muteHttpExceptions: true })
        : UrlFetchApp.fetch('https://api.scraperapi.com/account?api_key=' + e.key,
            { muteHttpExceptions: true });
      return '#' + e.id + ' ' + e.service + ' HTTP ' + res.getResponseCode() + ' ' +
             res.getContentText().substring(0, 200);
    } catch (err) { return '#' + e.id + ' ' + e.service + ' ERR ' + err; }
  });
  const txt = lines.join('\n');
  log_('reportProxyQuota:\n' + txt);
  return txt;
}


function runProfileFetch() {
  return wtPerfRun_('runProfileFetch', runProfileFetch_);
}

// Цикл, за который профили уже прочитаны: { cycle, lost }. lost — в Config не номер
// цикла (пусто — тоже: setup пишет 0); тогда номер берётся по времени последнего
// удачного прохода, а нет и его — cycle = null.
function lastProfCycle_(ss, currentCycle) {
  const v = getConfig_(ss, 'last_prof_cycle'), raw = v === null ? '' : String(v).trim(), n = Number(raw);
  if (raw && Number.isInteger(n) && n >= 0 && n <= currentCycle) return { cycle: n, lost: false };
  const done = parseTs_(getConfig_(ss, 'profile_last_success_utc'));
  return { cycle: done ? getCycleNumber(done) : null, lost: true };
}

function runProfileFetch_() {
  try {
    const ss           = SpreadsheetApp.getActiveSpreadsheet();
    const now          = new Date();
    const currentCycle = getCycleNumber(now);
    const last         = lastProfCycle_(ss, currentCycle);
    // Номер неизвестен совсем: текущий цикл считается прочитанным. Потерять один цикл
    // дешевле, чем второй раз сдвинуть C0/C1/C2 и потратить кредиты; следующий пойдёт сам.
    const lastCycle    = last.cycle === null ? currentCycle : last.cycle;
    if (last.lost) {
      log_('runProfileFetch: last_prof_cycle в Config не читается, беру цикл ' + lastCycle +
           (last.cycle === null ? ' (текущий)' : ' по времени последнего прохода') + ' и записываю его');
      setConfig_(ss, 'last_prof_cycle', lastCycle);
    }
    const isCycleShift = currentCycle > lastCycle;

    // ── CRITICAL: only scan once per cycle, not every day ──────────
    // Trigger fires daily, but Firecrawl credits are precious (1000/mo).
    // 122 players × daily = ~3660 credits/mo. 122 × once/cycle (10 cycles/mo)
    // = ~1220 credits/mo — fits in one account with margin.
    if (!isCycleShift) {
      wtPerfFields_({ outcome: 'alreadyScanned' });
      log_('runProfileFetch: cycle ' + currentCycle + ' already scanned (last_prof_cycle=' +
           lastCycle + '), skipping — runs once per cycle');
      return;
    }

    log_('runProfileFetch: cycle shift ' + lastCycle + '→' + currentCycle);

    const props = PropertiesService.getScriptProperties();
    let queued = []; try { queued = JSON.parse(props.getProperty('PROF_NICKS') || '[]'); } catch (e) {}
    if (props.getProperty('PROF_TARGET_CYCLE') === String(currentCycle) &&
        queued.length > (parseInt(props.getProperty('PROF_INDEX')) || 0)) {
      // Пауза может пережить суточный старт: повтор начала сдвинул бы C0/C1/C2 дважды.
      stopProfBatchTrigger_();
      ScriptApp.newTrigger('runProfileFetchBatch').timeBased().everyMinutes(5).create();
      log_('runProfileFetch: продолжаем незавершённый пакет текущего цикла');
      runProfileFetchBatch();
      return;
    }

    const nicks = wtPerfSpan_('latestRoster', () => getLatestNicks_(ss));
    if (!nicks.length) { wtPerfFields_({ outcome: 'noRoster' }); log_('runProfileFetch: no members in Snapshots'); return; }

    log_('runProfileFetch: queuing ' + nicks.length + ' profiles, batch=' + CONFIG.PROF_BATCH_SIZE);

    // Clear any stale batch from a previous failed run
    stopProfBatchTrigger_();

    // Save full batch state to PropertiesService
    PropertiesService.getScriptProperties().setProperties({
      'PROF_NICKS':        JSON.stringify(nicks),
      'PROF_INDEX':        '0',
      'PROF_CYCLE_SHIFT':  isCycleShift ? '1' : '0',
      'PROF_TARGET_CYCLE': currentCycle.toString(),
    });

    // Recurring trigger: fires every 5 min, self-destructs when all done
    ScriptApp.newTrigger('runProfileFetchBatch')
      .timeBased().everyMinutes(5).create();

    // Kick off first batch immediately (no lock conflict: we hold none)
    runProfileFetchBatch();
  } catch (e) {
    wtPerfFields_({ outcome: 'error' });
    log_('runProfileFetch ERROR: ' + e);
  }
}

const PROF_GUARD_KEY = 'WT_PROFILE_BATCH_GUARD_V1';
function profileBatchGuard_() {
  try { return JSON.parse(PropertiesService.getScriptProperties().getProperty(PROF_GUARD_KEY) || '{}'); }
  catch (e) { return {}; }
}

function profileBatchObserve_(r, nick) {
  const props = PropertiesService.getScriptProperties(), state = profileBatchGuard_();
  if (r && r.ok) { props.deleteProperty(PROF_GUARD_KEY); return false; }
  const reason = String(r && r.reason || ''), code = Number(r && r.httpStatus) || 0;
  const unavailable = code === 429 || code >= 500 || /login wall|Address unavailable|timed? ?out|timeout|network/i.test(reason);
  const ambiguous = /no profile data/i.test(reason);
  if (!unavailable && !ambiguous) return false;
  state.objects = (state.objects || []).filter(function (x) { return x !== nick; }).concat([nick]).slice(-3);
  if (unavailable || state.objects.length >= 3) {
    const delay = code === 429 && r.retryAfterMs > 0 ? r.retryAfterMs :
      Math.min(CONFIG.PROFILE_FAILURE_MAX_PAUSE_MS, Math.max(CONFIG.PROFILE_FAILURE_PAUSE_MS, (state.delay || 0) * 2));
    state.delay = delay; state.until = Date.now() + delay;
    // Не сохраняем тело ответа, URL или ключи в состоянии/журнале.
    state.reason = code === 429 ? 'HTTP 429' : unavailable ? 'источник недоступен' : 'три неоднозначных профиля';
    log_('profile defer: ' + state.reason + ', до ' + new Date(state.until).toISOString());
  }
  props.setProperty(PROF_GUARD_KEY, JSON.stringify(state));
  return state.until > Date.now();
}

/**
 * Processes one batch of CONFIG.PROF_BATCH_SIZE profiles.
 * Called every 5 min by trigger AND once directly by runProfileFetch.
 * Self-destructs the trigger when all players are processed.
 */
function runProfileFetchBatch() {
  return wtPerfRun_('runProfileFetchBatch', runProfileFetchBatch_);
}

function runProfileFetchBatch_() {
  const pause = wtPerfSpan_('profileGuard', profileBatchGuard_);
  if (pause.until > Date.now()) {
    wtPerfFields_({ outcome: 'sourcePause' });
    log_('runProfileFetchBatch: пауза источника до ' + new Date(pause.until).toISOString());
    return;
  }
  const lock = LockService.getScriptLock();
  if (!wtPerfSpan_('scriptLock', () => lock.tryLock(5000))) {
    wtPerfFields_({ outcome: 'lockBusy' });
    log_('runProfileFetchBatch: locked, will retry next trigger');
    return;
  }
  const acquired = Date.now();
  try {
    wtPerfSpan_('underScriptLock', runProfileFetchBatchLocked_);
  } finally {
    wtPerfSpan_('releaseLock', () => lock.releaseLock());
    wtPerfFields_({ lockHeldMs: Math.max(0, Date.now() - acquired) });
  }
}

function runProfileFetchBatchLocked_() {
  try {
    const props     = PropertiesService.getScriptProperties();
    if (wtPerfSpan_('profileGuard', profileBatchGuard_).until > Date.now()) {
      wtPerfFields_({ outcome: 'sourcePause' });
      return;
    }
    const nicksJson = props.getProperty('PROF_NICKS');

    if (!nicksJson) {
      wtPerfFields_({ outcome: 'noQueue' });
      stopProfBatchTrigger_();
      log_('runProfileFetchBatch: no batch state, stopping');
      return;
    }

    const nicks        = JSON.parse(nicksJson);
    const total        = nicks.length;
    const idx          = parseInt(props.getProperty('PROF_INDEX') || '0');
    const isCycleShift = props.getProperty('PROF_CYCLE_SHIFT') === '1';
    const targetCycle  = props.getProperty('PROF_TARGET_CYCLE');
    wtPerfFields_({ mode: isCycleShift ? 'cycleShift' : 'profile', cycle: Number(targetCycle) || null,
      total: total, cursorBefore: idx, cursorAfter: idx });

    if (idx >= total) {
      wtPerfFields_({ outcome: 'complete' });
      stopProfBatchTrigger_();
      log_('runProfileFetchBatch: already complete, cleaning up');
      return;
    }

    const batch = nicks.slice(idx, idx + CONFIG.PROF_BATCH_SIZE);
    wtPerfCount_('playersScheduled', batch.length);
    const end   = Math.min(idx + CONFIG.PROF_BATCH_SIZE, total);
    log_('runProfileFetchBatch: ' + (idx+1) + '–' + end + ' of ' + total
         + (isCycleShift ? ' [cycle shift]' : ''));

    const ss = SpreadsheetApp.getActiveSpreadsheet();
    const processedCount = fetchAndUpdateActivityLog_(ss, batch, new Date(), isCycleShift, CONFIG.BATCH_TIME_BUDGET_MS, true);

    // Батч не сдвинулся и живых ключей не осталось — дальше триггер будет
    // молотить вхолостую каждые 5 минут. Останавливаемся с записью в лог.
    if (processedCount === 0 && !proxyHasLiveKey_()) {
      wtPerfFields_({ outcome: 'noLiveKey' });
      stopProfBatchTrigger_();
      setConfig_(SpreadsheetApp.getActiveSpreadsheet(), 'proxy_status',
                 'сбор остановлен ' + fmtTs_(new Date()) + ' — живых ключей нет');
      log_('runProfileFetchBatch: живых ключей нет, сбор остановлен на ' + idx + '/' + total);
      return;
    }

    const newIdx = idx + processedCount; // advance only by what actually completed
    wtPerfSpan_('cursorWrite', () => props.setProperty('PROF_INDEX', newIdx.toString()));
    wtPerfFields_({ cursorAfter: newIdx, outcome: newIdx >= total ? 'complete' : processedCount < batch.length ? 'partial' : 'ok' });
    log_('runProfileFetchBatch: batch done, next at ' + newIdx +
         (processedCount < batch.length ? ' (partial — time budget reached)' : ''));

    if (newIdx >= total) {
      stopProfBatchTrigger_();
      ['PROF_NICKS','PROF_INDEX','PROF_CYCLE_SHIFT'].forEach(k => props.deleteProperty(k));

      // Update cycle marker only AFTER all batches complete.
      // If a batch crashes mid-run, next daily trigger will retry the whole cycle.
      setConfig_(ss, 'last_prof_cycle', targetCycle);
      setConfig_(ss, 'profile_last_success_utc', fmtTs_(new Date()));
      props.deleteProperty('PROF_TARGET_CYCLE');

      wtPerfSpan_('report', () => rebuildReport_(ss));
      log_('runProfileFetchBatch: ALL DONE — ' + total + ' players, cycle ' + targetCycle);
    }
  } catch (e) {
    wtPerfFields_({ outcome: 'error' });
    log_('runProfileFetchBatch ERROR: ' + e);
  }
}

function initProfileScan() {
  const ss    = SpreadsheetApp.getActiveSpreadsheet();
  const nicks = getLatestNicks_(ss);
  const ui    = SpreadsheetApp.getUi();

  if (!nicks.length) {
    ui.alert('❌ Сначала сделай baseline snapshot клана.');
    return;
  }

  const batches = Math.ceil(nicks.length / CONFIG.INIT_BATCH_SIZE);
  const confirm = ui.alert(
    '👤 Init: скан профилей',
    `Игроков: ${nicks.length}\n` +
    `Пакетов: ${batches} по ~${CONFIG.INIT_BATCH_SIZE} чел. каждые 5 мин.\n` +
    `Кредитов Firecrawl: ~${nicks.length}\n` +
    `Время: ~${batches * 5} мин.\n\n` +
    'Продолжить?',
    ui.ButtonSet.YES_NO
  );
  if (confirm !== ui.Button.YES) return;

  // Cancel any existing init trigger
  stopInitTrigger_();

  // Save progress state
  const props = PropertiesService.getScriptProperties();
  props.setProperty('INIT_NICKS',  JSON.stringify(nicks));
  props.setProperty('INIT_INDEX',  '0');
  props.setProperty('INIT_TOTAL',  nicks.length.toString());

  // Create trigger: every 5 minutes
  ScriptApp.newTrigger('initProfileScanBatch')
    .timeBased().everyMinutes(5).create();

  // Run first batch right now (don't wait 5 minutes)
  initProfileScanBatch();

  // toast, а не alert: диалог ЖДЁТ клика, и выполнение висит до лимита GAS.
  // Первый пакет к этому моменту уже отработал, триггер создан — но в списке
  // выполнений запуск помечался «Timed Out», то есть отчёт врал про сбой.
  ss.toast('Следующие пакеты — автоматически каждые 5 мин. Прогресс: меню → ' +
           '«Init: статус прогресса».', '✅ Первый пакет обработан', 8);
}

/**
 * Processes one batch of INIT_BATCH_SIZE players.
 * Called automatically by trigger every 5 minutes.
 * Self-destructs when all players processed.
 */
function initProfileScanBatch() {
  // Prevent collision with runProfileFetch triggered at same time
  const lock = LockService.getScriptLock();
  if (!lock.tryLock(5000)) {
    log_('initProfileScanBatch: locked by another process, will retry next trigger');
    return;
  }
  try {
    const props = PropertiesService.getScriptProperties();
    const nicks = JSON.parse(props.getProperty('INIT_NICKS') || '[]');
    const idx   = parseInt(props.getProperty('INIT_INDEX')  || '0');
    const total = parseInt(props.getProperty('INIT_TOTAL')  || '0');

    // Nothing to do → clean up stray trigger
    if (!nicks.length || idx >= total) {
      stopInitTrigger_();
      log_('initProfileScanBatch: already complete or no data');
      return;
    }

    const batch = nicks.slice(idx, idx + CONFIG.INIT_BATCH_SIZE);
    const end   = Math.min(idx + CONFIG.INIT_BATCH_SIZE, total);
    log_(`initProfileScanBatch: processing ${idx+1}–${end} of ${total}`);

    const ss = SpreadsheetApp.getActiveSpreadsheet();
    const processedCount = fetchAndUpdateActivityLog_(ss, batch, new Date(), false, CONFIG.BATCH_TIME_BUDGET_MS);

    if (processedCount === 0 && !proxyHasLiveKey_()) {
      stopInitTrigger_();
      log_('initProfileScanBatch: живых ключей нет, скан остановлен на ' + idx + '/' + total);
      return;
    }

    const newIdx = idx + processedCount; // advance only by what actually completed
    props.setProperty('INIT_INDEX', newIdx.toString());
    log_(`initProfileScanBatch: done, next batch starts at ${newIdx}` +
         (processedCount < batch.length ? ' (partial — time budget reached)' : ''));

    if (newIdx >= total) {
      stopInitTrigger_();
      props.deleteProperty('INIT_NICKS');
      props.deleteProperty('INIT_INDEX');
      props.deleteProperty('INIT_TOTAL');
      rebuildReport_(ss);
      log_('initProfileScanBatch: ALL DONE — ' + total + ' players processed');
    }
  } finally {
    lock.releaseLock();
  }
}

/** Show current init progress */
function initProfileScanStatus() {
  const props = PropertiesService.getScriptProperties();
  const idx   = props.getProperty('INIT_INDEX');
  const total = props.getProperty('INIT_TOTAL');

  if (!idx || !total) {
    SpreadsheetApp.getUi().alert('Init scan не запущен или уже завершён.');
    return;
  }

  const pct = Math.round(parseInt(idx) / parseInt(total) * 100);
  SpreadsheetApp.getUi().alert(
    `📋 Init прогресс: ${idx} / ${total} игроков (${pct}%)\n\n` +
    `Следующий пакет: автоматически через ≤5 мин.\n` +
    `Осталось пакетов: ~${Math.ceil((parseInt(total)-parseInt(idx)) / CONFIG.INIT_BATCH_SIZE)}`
  );
}

/** Cancel init scan and clean up trigger + state */
function cancelInitScan() {
  stopInitTrigger_();
  const props = PropertiesService.getScriptProperties();
  const idx   = props.getProperty('INIT_INDEX') || '0';
  const total = props.getProperty('INIT_TOTAL') || '?';
  props.deleteProperty('INIT_NICKS');
  props.deleteProperty('INIT_INDEX');
  props.deleteProperty('INIT_TOTAL');
  SpreadsheetApp.getUi().alert(
    `🛑 Init отменён.\nОбработано ${idx} из ${total} игроков.\n\n` +
    'Можно запустить заново через "Init: запустить скан профилей".'
  );
}

function stopInitTrigger_() {
  ScriptApp.getProjectTriggers()
    .filter(t => t.getHandlerFunction() === 'initProfileScanBatch')
    .forEach(t => ScriptApp.deleteTrigger(t));
}

function stopProfBatchTrigger_() {
  ScriptApp.getProjectTriggers()
    .filter(t => t.getHandlerFunction() === 'runProfileFetchBatch')
    .forEach(t => ScriptApp.deleteTrigger(t));
}

// ╔══════════════════════════════════════╗
// ║        CLAN PAGE FETCH & PARSE      ║
// ╚══════════════════════════════════════╝

// Рейтинг и активность нашего полка из последней загрузки страницы в этом
// выполнении — снимок читает его после fetchClanPage_ (wt_squadron.gs).
var CLAN_PAGE_META_ = null;
var CLAN_PAGE_RESULT_ = null;

function fetchClanPage_() {
  const r = fetchClanHtml_((typeof clanUrl_ === 'function') ? clanUrl_() : CONFIG.CLAN_URL);
  CLAN_PAGE_RESULT_ = { ok: r.ok, httpStatus: r.httpStatus || 0, reason: r.error || '' };
  if (!r.ok) { log_('fetchClanPage_: ' + r.error); return null; }
  CLAN_PAGE_META_ = parseClanRating_(r.html);
  const t = parseClanTitle_(r.html);
  CLAN_PAGE_META_.title = t.tagRaw ? '[' + t.tagRaw + '] ' + t.name : t.name;
  return parseClanHTML_(r.html);
}

// Текст HTML-страницы строками: без тегов, скриптов и сущностей.
function htmlTextLines_(html) {
  return String(html || '')
    .replace(/<script[\s\S]*?<\/script>/gi, '\n')
    .replace(/<style[\s\S]*?<\/style>/gi, '\n')
    .replace(/<[^>]+>/g, '\n')
    .replace(/&nbsp;/g, ' ').replace(/&amp;/g, '&').replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&#39;/g, "'")
    .replace(/&#x([0-9a-f]+);/gi, function (m, h) { return String.fromCharCode(parseInt(h, 16)); })
    .replace(/&#(\d+);/g, function (m, d) { return String.fromCharCode(parseInt(d, 10)); })
    .split('\n').map(function (l) { return l.replace(/\s+/g, ' ').trim(); }).filter(String);
}

// «[тег] Название» в начале страницы полка. Тег и название могут стоять в
// одном элементе или в двух соседних, поэтому разбор по тексту.
function parseClanTitle_(html) {
  const lines = htmlTextLines_(html);
  const out = { tagRaw: '', name: '' };
  let iProf = 0;
  for (let i = 0; i < lines.length; i++) if (/^Clan profile$/i.test(lines[i])) { iProf = i; break; }
  for (let i = iProf; i < Math.min(lines.length, iProf + 8); i++) {
    const both = lines[i].match(/^\[(.+)\]\s+(.+)$/);
    if (both) { out.tagRaw = both[1]; out.name = both[2]; break; }
    const tagOnly = lines[i].match(/^\[(.+)\]$/);
    if (tagOnly && lines[i + 1]) { out.tagRaw = tagOnly[1]; out.name = lines[i + 1]; break; }
  }
  return out;
}

// Под «Squadron rating (RB)» два числа. Первое — рейтинг полка, второе —
// его суммарная активность, а не место в таблице, хотя так выглядит: у
// PROSTO DRUGOY (19.09) 23337 — ровно сумма Activity всех 37 участников.
function parseClanRating_(html) {
  const lines = htmlTextLines_(html);
  const out = { rating: null, activity: null };
  let iRat = -1;
  for (let i = 0; i < lines.length; i++) if (/^Squadron rating/i.test(lines[i])) { iRat = i; break; }
  if (iRat < 0) return out;
  const nums = [];
  for (let i = iRat + 1; i < lines.length && nums.length < 2; i++) {
    if (/^\d[\d,\s]*$/.test(lines[i])) nums.push(parseInt(lines[i].replace(/[,\s]/g, ''), 10));
    else if (nums.length || i > iRat + 4) break;
  }
  if (nums.length) out.rating = nums[0];
  if (nums.length > 1) out.activity = nums[1];
  return out;
}

// Страница полка напрямую, без прокси: она собирается на сервере и
// бесплатна. Возвращает { ok, html } или { ok:false, error }.
function fetchClanHtml_(url) {
  try {
    const res = UrlFetchApp.fetch(url, {
      muteHttpExceptions: true,
      headers: {
        'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36',
        'Accept-Language': 'en-US,en;q=0.9',
      }
    });
    if (res.getResponseCode() !== 200) return { ok:false, httpStatus: res.getResponseCode(), error: 'HTTP ' + res.getResponseCode() };
    return { ok:true, httpStatus: 200, html: res.getContentText() };
  } catch (e) {
    return { ok:false, error: String(e) };
  }
}

function parseClanHTML_(html) {
  const members = [];

  // Split on player profile links to isolate each member's block
  const chunks = html.split(/\/community\/userinfo\//i);

  // First chunk is page header — skip it
  for (let i = 1; i < chunks.length; i++) {
    const chunk = chunks[i];

    // Nick follows immediately after the profile link
    const nickMatch = chunk.match(/^[^"']*["'][^>]*>([^<]+)<\/a>/i);
    if (!nickMatch) continue;
    const nick = nickMatch[1].trim();

    // Roles appear as "Commander", "Deputy", "clan/deputy", "clan/sergeant" etc.
    const dataMatches = chunk.match(
      /<[^>]+>\s*([\d,]+|Commander|Deputy|Officer|Sergeant|Private|Rookie|clan\/commander|clan\/deputy|clan\/officer|clan\/sergeant|clan\/private|clan\/rookie|\d{2}\.\d{2}\.\d{4})\s*<\/[^>]+>/gi
    );

    if (dataMatches && dataMatches.length >= 4) {
      const c = dataMatches.map(m => m.replace(/<[^>]+>/g, '').trim());

      members.push({
        nick:          nick,
        clanRating:    parseInt(c[0].replace(/,/g, '')) || 0,
        totalActivity: parseInt(c[1].replace(/,/g, '')) || 0,
        role:          normalizeRole_(c[2]),
        joinDate:      c[3] || ''
      });
    }
  }

  log_('parseClanHTML_: found ' + members.length + ' members');
  return members;
}

// ╔══════════════════════════════════════╗
// ║      PLAYER PROFILE FETCH & PARSE   ║
// ╚══════════════════════════════════════╝

// Точка входа коллектора. Выбор сервиса и ключа — секция 0 этого файла:
// ключи обоих сервисов лежат в одном пуле, ротация идёт по правилу
// «два промаха подряд → проба соседним ключом на том же игроке».
function fetchPlayerProfile_(nick, options) {
  return proxyFetchProfile_(nick, options);
}

function profileRetryAfter_(response, body) {
  const headers = typeof response.getAllHeaders === 'function' ? response.getAllHeaders() : {};
  const key = Object.keys(headers).filter(function (k) { return k.toLowerCase() === 'retry-after'; })[0];
  const value = key ? String(headers[key]) : '';
  if (/^\d+(\.\d+)?$/.test(value)) return Number(value) * 1000;
  const date = Date.parse(value);
  if (isFinite(date)) return Math.max(0, date - Date.now());
  const match = String(body || '').match(/retry after\s+(\d+(?:\.\d+)?)\s*s/i);
  return match ? Number(match[1]) * 1000 : 0;
}

// Firecrawl API v2 — markdown format.
// maxAge:1000ms = always fetch fresh (bypass 2-day cache).
// onlyMainContent:true = Firecrawl recommendation for markdown.
// waitFor:2000ms = wait for JS-rendered stat tabs.
// keyEntry — { id, service, key, note } из пула, см. секцию 0.
// keyFault в ответе — ПРЯМАЯ улика против ключа (кредиты/авторизация).
// Всё остальное остаётся обычным промахом: жечь ключ по нему нельзя,
// так же выглядит лежащий Gaijin.
function fetchProfileFirecrawl_(nick, keyEntry) {
  const targetUrl = CONFIG.PLAYER_URL_BASE + encodeURIComponent(nick);
  const tag       = ' [#' + keyEntry.id + ' fc]';
  try {
    const res = wtPerfSpan_('profileHttpFirecrawl', () => UrlFetchApp.fetch('https://api.firecrawl.dev/v2/scrape', {
      method:      'post',
      contentType: 'application/json',
      headers:     { 'Authorization': 'Bearer ' + keyEntry.key },
      payload:     JSON.stringify({
        url:             targetUrl,
        formats:         ['markdown'],
        onlyMainContent: true,
        waitFor:         2000,
        maxAge:          1000,
      }),
      muteHttpExceptions: true,
    }));

    const code = res.getResponseCode();
    const body = wtPerfSpan_('profileResponse', () => res.getContentText());

    if (code !== 200) {
      // Тело пишем всегда: таблица кодов в classifyProxyFailure_ — гипотеза,
      // уточнить её можно только по реальным ответам продакшена.
      const fault = classifyProxyFailure_('firecrawl', code, body);
      log_('Firecrawl HTTP ' + code + tag + ' for ' + nick + ' | ' + (fault || 'no-verdict') +
           ' | ' + body.substring(0, 200).replace(/\n/g, ' '));
      return { ok:false, status:'\u26a0\ufe0f', keyFault: fault, httpStatus: code, reason: 'HTTP ' + code, retryAfterMs: profileRetryAfter_(res, body) };
    }

    let json;
    try { json = JSON.parse(body); }
    catch(e) { log_('Firecrawl: invalid JSON for ' + nick + tag); return { ok:false, status:'\u26a0\ufe0f' }; }

    if (!json.success || !json.data || !json.data.markdown) {
      // 200 с success:false бывает и при кончившихся кредитах.
      const fault = classifyProxyFailure_('firecrawl', 200, JSON.stringify(json.error || json));
      log_('Firecrawl: no markdown for ' + nick + tag + ' | success=' + json.success +
           ' | ' + String(json.error || '').substring(0, 200));
      return { ok:false, status:'\u26a0\ufe0f', keyFault: fault };
    }

    const md = json.data.markdown;
    if (!md.includes('Completed missions')) {
      // Страница пришла, профиля в ней нет — ключ отработал, виноват не он.
      log_('Firecrawl: no profile data for ' + nick + tag +
           ' | snippet: ' + md.substring(0, 150).replace(/\n/g,' '));
      return { ok:false, status:'\u26a0\ufe0f', httpStatus: 200, reason: /login\.gaijin\.|sign in.*gaijin|gaijin.*sign in/i.test(md) ? 'login.gaijin.net: login wall' : 'no profile data' };
    }

    const out = wtPerfSpan_('profileParse', () => parsePlayerProfileMd_(md));
    out.httpStatus = 200;
    out.raw = md;   // полк игрока парсер не извлекает; сырой текст — для диагностики
    return out;
  } catch (e) {
    log_('Firecrawl error for ' + nick + tag + ': ' + e);
    return { ok:false, status:'\u26a0\ufe0f', reason: String(e && e.message || e) };
  }
}

// ScraperAPI — второй сервис в том же пуле (HTML parsing).
// keyEntry — { id, service, key, note }, см. секцию 0.
function fetchProfileScraperApi_(nick, keyEntry) {
  const targetUrl = CONFIG.PLAYER_URL_BASE + encodeURIComponent(nick);
  const proxyUrl  = 'http://api.scraperapi.com'
                  + '?api_key=' + keyEntry.key
                  + '&url='     + encodeURIComponent(targetUrl);
  const tag = ' [#' + keyEntry.id + ' sa]';
  try {
    const res  = wtPerfSpan_('profileHttpScraperApi', () => UrlFetchApp.fetch(proxyUrl, { muteHttpExceptions: true }));
    const code = res.getResponseCode();
    if (code !== 200) {
      const body  = wtPerfSpan_('profileResponse', () => res.getContentText());
      const fault = classifyProxyFailure_('scraperapi', code, body);
      log_('ScraperAPI HTTP ' + code + tag + ' for ' + nick + ' | ' + (fault || 'no-verdict') +
           ' | ' + body.substring(0, 200).replace(/\n/g, ' '));
      return { ok:false, status:'\u26a0\ufe0f', keyFault: fault, httpStatus: code, reason: 'HTTP ' + code, retryAfterMs: profileRetryAfter_(res, body) };
    }
    const html = wtPerfSpan_('profileResponse', () => res.getContentText());
    if (!html.includes('user-stat__list')) {
      log_('ScraperAPI: no profile structure for ' + nick + tag);
      return { ok:false, status:'\u26a0\ufe0f', httpStatus: 200, reason: /login\.gaijin\.|sign in.*gaijin|gaijin.*sign in/i.test(html) ? 'login.gaijin.net: login wall' : 'no profile data' };
    }
    const out = wtPerfSpan_('profileParse', () => parsePlayerProfileHtml_(html));
    if (out) out.httpStatus = 200;
    if (out && out.ok) out.raw = html;
    return out;
  } catch (e) {
    log_('ScraperAPI error for ' + nick + tag + ': ' + e);
    return { ok:false, status:'\u26a0\ufe0f', reason: String(e && e.message || e) };
  }
}

function parsePlayerProfileMd_(md) {
  // Extract up to 9 list items following a given mode header.
  // Uses lastIndexOf to skip navigation tabs that appear earlier in the page.
  function section(header) {
    const idx = md.lastIndexOf('- ' + header);
    if (idx === -1) return [];
    const items = [];
    const lines = md.slice(idx + header.length + 3).split('\n');
    for (const line of lines) {
      const t = line.trim();
      if (t.startsWith('- ') || t.startsWith('* ')) {
        const val = t.slice(2).trim();
        if (val) items.push(val);
      } else if (items.length > 0 && t !== '') {
        break; // non-list line ends the section
      }
      if (items.length >= 9) break;
    }
    return items;
  }

  const arc = section('Arcade battles');
  const rea = section('Realistic battles');
  const sim = section('Simulation battles');

  // Index 1 = missions, Index 5 = play time (0-indexed after header)
  const mArc = safeInt_(arc[1]);
  const mRea = safeInt_(rea[1]);
  const mSim = safeInt_(sim[1]);

  // Sum play time across ALL modes (player may only play arcade)
  const ptArc = parsePlayTime_(arc[5]);
  const ptRea = parsePlayTime_(rea[5]);
  const ptSim = parsePlayTime_(sim[5]);
  const totalPt = (ptArc || 0) + (ptRea || 0) + (ptSim || 0);

  if (mArc === 0 && mRea === 0 && mSim === 0) {
    log_('parsePlayerProfileMd_: all missions=0, possible parse error');
    log_('  arc=' + JSON.stringify(arc) + ' rea=' + JSON.stringify(rea));
  }

  return {
    ok:                 true,
    status:             '✅',
    missions_arcade:    mArc,
    missions_realistic: mRea,
    missions_sim:       mSim,
    play_time_hours:    Math.round(totalPt),
  };
}

// Parse HTML (used by ScraperAPI fallback).
function parsePlayerProfileHtml_(html) {
  const arc = extractStatList_(html, 'arcadeFightTab');
  const rea = extractStatList_(html, 'historyFightTab');
  const sim = extractStatList_(html, 'simulationFightTab');
  const ptArc = parsePlayTime_(arc[6]);
  const ptRea = parsePlayTime_(rea[6]);
  const ptSim = parsePlayTime_(sim[6]);
  return {
    ok:                 true,
    status:             '✅',
    missions_arcade:    safeInt_(arc[2]),
    missions_realistic: safeInt_(rea[2]),
    missions_sim:       safeInt_(sim[2]),
    play_time_hours:    Math.round((ptArc||0) + (ptRea||0) + (ptSim||0)),
  };
}

function extractStatList_(html, tabClass) {
  const re    = new RegExp('class="user-stat__list ' + tabClass + '[^"]*"[^>]*>([\\s\\S]*?)<\\/ul>');
  const match = html.match(re);
  if (!match) return [];
  const items = [];
  const liRe  = /<li[^>]*>([\s\S]*?)<\/li>/g;
  let m;
  while ((m = liRe.exec(match[1])) !== null) {
    items.push(m[1].replace(/<[^>]+>/g,'').replace(/,/g,'').trim());
  }
  return items;
}

// ╔══════════════════════════════════════╗
// ║    SNAPSHOTS  (append-only)         ║
// ╚══════════════════════════════════════╝

// Один батч профилей: основной проход, ретрай по промахам, запись строк.
// Два прохода:
//   1) все ники батча;
//   2) ретрай ТОЛЬКО тех, кто не открылся — одна попытка на игрока.
// Если после обоих проходов не открылся НИ ОДИН игрок батча — это сигнал
// на смену ключа (proxyBatchFailed_). Строки в таком случае не пишутся, а
// функция возвращает 0: индекс батча не двигается, и следующий триггер
// берёт тех же игроков уже на новом ключе.
// Возвращает количество ОБРАБОТАННЫХ игроков (успех или нет) — им
// вызывающая сторона двигает PROF_INDEX / INIT_INDEX.
function fetchAndUpdateActivityLog_(ss, nicks, now, isCycleShift, maxDurationMs, guarded) {
  wtPerfSpan_('activitySchema', () => migrateActivityLogSchema_(ss));
  const sheet   = ss.getSheetByName(SHEETS.ACTIVITY_LOG);
  const lastRow = sheet.getLastRow();
  const tsStr   = fmtTs_(now);

  const existing = lastRow > 1
    ? wtPerfSpan_('activityRead', () => sheet.getRange(2, 1, lastRow - 1, AL_COLS).getValues())
    : [];
  wtPerfCount_('activityRowsRead', existing.length);

  const nickIdx = {};
  existing.forEach((r, i) => { nickIdx[r[AL.NICK]] = i; });

  const startedAt  = Date.now();
  const outOfTime  = function () { return maxDurationMs && (Date.now() - startedAt) > maxDurationMs; };
  const result     = {};   // ник → профиль
  const attempted  = [];
  let sourcePaused = false;

  // ── Проход 1 ──────────────────────────────────────────────────
  for (let i = 0; i < nicks.length; i++) {
    if (outOfTime()) {
      wtPerfCount_('profileBudgetStops');
      log_('fetchAndUpdateActivityLog_: time budget reached at ' + attempted.length + '/' + nicks.length +
           ' — remainder deferred to next batch trigger');
      break;
    }
    const nick = nicks[i];
    result[nick] = wtPerfSpan_('profileFirst', () => fetchPlayerProfile_(nick));
    if (guarded && wtPerfSpan_('profileGuard', () => profileBatchObserve_(result[nick], nick))) { sourcePaused = true; break; }
    attempted.push(nick);
    if (i < nicks.length - 1) wtPerfSleep_(CONFIG.PROFILE_DELAY_MS);
  }

  if (sourcePaused) wtPerfCount_('profileSourcePauses');
  if (!attempted.length) return 0;

  // ── Проход 2: ретрай по промахам, одна попытка ────────────────
  const failed = attempted.filter(function (n) { return !(result[n] && result[n].ok); });
  if (failed.length && !sourcePaused) {
    log_('fetchAndUpdateActivityLog_: ретрай ' + failed.length + ' из ' + attempted.length);
    for (let j = 0; j < failed.length; j++) {
      if (outOfTime()) { wtPerfCount_('profileBudgetStops'); log_('ретрай прерван по времени на ' + j + '/' + failed.length); break; }
      const r = wtPerfSpan_('profileRetry', () => fetchPlayerProfile_(failed[j]));
      if (guarded && wtPerfSpan_('profileGuard', () => profileBatchObserve_(r, failed[j]))) {
        wtPerfCount_('profileSourcePauses');
        sourcePaused = true;
        break;
      }
      if (r && r.ok) result[failed[j]] = r;   // промах второго прохода первый не портит
      if (j < failed.length - 1) wtPerfSleep_(CONFIG.PROFILE_DELAY_MS);
    }
  }

  // При паузе сохраняем только непрерывный успешный префикс: курсор не
  // должен перепрыгнуть ошибки, а C0/C1/C2 нельзя сдвинуть повторно.
  if (sourcePaused) {
    const firstFailed = attempted.findIndex(function (n) { return !(result[n] && result[n].ok); });
    if (firstFailed >= 0) attempted.splice(firstFailed);
    if (!attempted.length) return 0;
  }
  const okCount = attempted.filter(function (n) { return result[n] && result[n].ok; }).length;

  // ── Мёртвый батч: никто не открылся дважды ────────────────────
  // Ничего не пишем и не двигаем индекс — те же игроки пойдут на новом
  // ключе. Строки со статусом ⚠️ здесь были бы ложным свидетельством:
  // данные не «не изменились», их просто не удалось прочитать.
  if (okCount === 0) {
    if (!sourcePaused) proxyBatchFailed_(attempted.length);
    return 0;
  }

  // ── Запись ────────────────────────────────────────────────────
  const toUpdate = {};
  const toAppend = [];
  wtPerfSpan_('profileBuildRows', () => attempted.forEach(function (nick) {
    const row = buildALogRow_(nick, result[nick], tsStr, existing[nickIdx[nick]], isCycleShift);
    if (nickIdx[nick] !== undefined) toUpdate[nickIdx[nick]] = row;
    else                            toAppend.push(row);
  }));

  Object.keys(toUpdate).forEach(idx => {
    wtPerfSpan_('activityWrite', () => writeALogRow_(sheet, parseInt(idx) + 2, toUpdate[idx]));
    wtPerfCount_('playersWritten');
  });

  if (toAppend.length > 0) {
    wtPerfSpan_('activityWrite', () => sheet.getRange(sheet.getLastRow() + 1, 1, toAppend.length, AL_COLS).setValues(toAppend));
    wtPerfCount_('playersWritten', toAppend.length);
  }
  wtPerfCount_('profilesSavedOk', okCount);

  log_('ActivityLog: updated=' + Object.keys(toUpdate).length + ', new=' + toAppend.length +
       ', успешных ' + okCount + ' из ' + attempted.length);
  return attempted.length;
}

// Пишет только колонки до отметок офицера: между чтением листа и записью проходят
// минуты, и отметка, поставленная за это время, затёрлась бы старым значением.
// Правее ON_VACATION скан ничего своего не пишет.
function writeALogRow_(sheet, rowNo, row) {
  sheet.getRange(rowNo, 1, 1, AL.ON_VACATION).setValues([row.slice(0, AL.ON_VACATION)]);
}

// Собирает строку Activity Log для профиль-скана.
// Поведение идентично прежней версии — изменилась только механика сборки:
// вместо трёх позиционных литералов из 24 элементов строка создаётся
// фиксированной ширины AL_COLS и заполняется ПО ИМЕНИ колонки.
// Что это даёт:
//   • длина строки всегда равна AL_COLS — ошибка вида "The data has 23 but
//     the range has 24" невозможна по построению;
//   • забытая колонка остаётся '', а НЕ сдвигает все последующие значения
//     на одну позицию (молчаливая порча данных);
//   • добавление колонки в AL_SCHEMA не требует правок здесь.
// Профиль-скан НИКОГДА не трогает очковые/якорные колонки
// (POINTS_* / START_CYCLE / INITIAL_TOTAL / CYCLES_LIFETIME / ON_VACATION) —
// они проходят транзитом из existing.
function buildALogRow_(nick, profile, tsStr, existing, isCycleShift) {
  const isOk = profile && profile.ok;
  const row  = newRow_(AL_COLS);
  const set  = function (name, val) {
    row[AL[name]] = (val === undefined || val === null) ? '' : val;
  };

  // ── Новый игрок ────────────────────────────────────────────────
  // Очковые/якорные колонки остаются '' — их заполняет пересчёт очков или
  // Replay-проход; профиль-скан их не создаёт.
  if (!existing) {
    const mNow = isOk ? fmtM_(profile) : '';
    set('NICK',     nick);
    set('ID',       getKnownUid_(nick) || '');
    set('MISSIONS', mNow);
    set('PLAYTIME', isOk ? profile.play_time_hours : 0);
    set('UPDATED',  isOk ? tsStr : '');
    set('STATUS',   profile ? profile.status : '❌');
    set('C0',       isOk ? mNow : '');
    return row;
  }

  // ── Существующий игрок ─────────────────────────────────────────
  // Строка — копия прежней, поверх пишутся только поля профиля. Сборка с
  // нуля с переносом колонок по списку стирала каждым сканом колонку,
  // дописанную в схему позже списка (так терялись режимы и типы боёв). Явные
  // set() ниже оставлены там, где на транзите что-то делается: нормализация,
  // сброс, выбор источника.
  for (let i = 0; i < AL_COLS; i++) {
    row[i] = (existing[i] === undefined || existing[i] === null) ? '' : existing[i];
  }
  const id = existing[AL.ID] || getKnownUid_(nick) || '';
  let c0 = existing[AL.C0], c1 = existing[AL.C1], c2 = existing[AL.C2];

  set('NICK', nick);
  set('ID',   id);

  // Нормализуем на транзите: если ячейка успела превратиться в Date/время,
  // запись обратно как есть законсервировала бы порчу, а decode вернул бы {}.
  set('REPLAY_BATTLES',      normalizeReplayBattles_(existing[AL.REPLAY_BATTLES]));
  // Числовые поля и ON_VACATION копия переносит как есть: ноль и false
  // законны. Прежний перенос через '||' превращал ноль в пустоту и затирал
  // якорь у 110 игроков на каждом скане — не возвращать.

  // Неудачный скан: сохраняем прежние данные, деградируем статус.
  if (!isOk) {
    set('MISSIONS', existing[AL.MISSIONS]);
    set('PLAYTIME', existing[AL.PLAYTIME]);
    set('UPDATED',  existing[AL.UPDATED]);
    set('SEEN',     existing[AL.SEEN]);
    set('STATUS',   profile ? profile.status : '⚠️');
    set('C0', c0); set('C1', c1); set('C2', c2);
    return row;
  }

  // Успешный скан.
  const mNow = fmtM_(profile);
  if (isCycleShift) { c2 = c1; c1 = c0; c0 = mNow; }

  set('MISSIONS', mNow);
  set('PLAYTIME', profile.play_time_hours || 0);
  set('UPDATED',  tsStr);
  set('SEEN',     existing[AL.SEEN]);
  set('STATUS',   '✅');
  set('C0', c0); set('C1', c1); set('C2', c2);
  return row;
}

// Fetch recent replays for a player via POST /en/api/replay.
// Returns { ok, items, totalCount } or { ok:false, error }.
// gameType — вид боя, и это ПЕРЕКЛЮЧАТЕЛЬ, а не набор: один запрос отдаёт
// либо случайные бои, либо полковые. Поэтому полковые собираются отдельным
// проходом с gameType='clanBattle', а не «заодно» — в ответе на randomBattle
// их нет вовсе, и флаг clanBattle там не встретится ни разу.
function fetchReplaysForPlayer_(nick, limit, page, gameType) {
  const url = 'https://warthunder.com/en/api/replay';

  const payload = {
    gameMode:         ['arcade', 'realistic', 'simulation'],
    gameType:         gameType || 'randomBattle',
    techType:         'all',
    findMissionValue: '',
    findUserType:     'USERNAME',
    findUserValue:    nick,
    isUserOwnReplays: false,
    limit:            limit || 20,
    page:             page || 1,
    rankRange:        '',
    // Wide-open date range — items are already sorted most-recent-first,
    // so this just needs to not exclude anything.
    timeRangeFrom:     '', timeRangeFromDay: 1,  timeRangeFromMonth: 1,  timeRangeFromTime: '00:00',
    timeRangeTo:       '', timeRangeToDay:   31, timeRangeToMonth:   12, timeRangeToTime:   '23:59',
  };

  try {
    const res = wtPerfSpan_(page > 1 ? 'replayHttpDeep' : 'replayHttpHead', () => UrlFetchApp.fetch(url, {
      method:      'post',
      contentType: 'application/json',
      headers: {
        'Cookie':     CONFIG.GAIJIN_COOKIES,
        'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36',
      },
      payload:            JSON.stringify(payload),
      muteHttpExceptions: true,
    }));

    const code = res.getResponseCode();
    if (code !== 200) return { ok:false, error: 'HTTP ' + code };

    let json;
    try { json = wtPerfSpan_('replayResponse', () => JSON.parse(res.getContentText())); }
    catch(e) { return { ok:false, error: 'Invalid JSON response' }; }

    if (!json.items) {
      return { ok:false, error: 'No "items" field — cookies likely expired or invalid' };
    }

    return { ok:true, items: json.items, totalCount: json.total_count || json.items.length };
  } catch (e) {
    return { ok:false, error: e.toString() };
  }
}

/**
 * Every-6h trigger entry point for Signal 2. Self-decides which of today's
 * ~4 firings should be the FULL pass (last_seen + specialization + catch-up
 * pagination for active players) vs a LIGHT pass (last_seen only, limit=1,
 * cheapest possible request) — whichever fires first after UTC midnight
 * each day becomes the full one, tracked via Config 'last_replay_full_date'.
 * Same batching pattern as runProfileFetch/runProfileFetchBatch.
 * Silently no-ops if GAIJIN_COOKIES is empty (nothing to do, no error).
 */
function runLastSeenRefresh() {
  return wtPerfRun_('runLastSeenRefresh', runLastSeenRefresh_);
}

function runLastSeenRefresh_() {
  try {
    if (!CONFIG.GAIJIN_COOKIES) {
      wtPerfFields_({ outcome: 'disabled' });
      log_('runLastSeenRefresh: GAIJIN_COOKIES empty, skipping (Signal 2 disabled)');
      return;
    }

    const ss    = SpreadsheetApp.getActiveSpreadsheet();
    const nicks = wtPerfSpan_('latestRoster', () => getLatestNicks_(ss));
    if (!nicks.length) { wtPerfFields_({ outcome: 'noRoster' }); log_('runLastSeenRefresh: no members in Snapshots'); return; }

    const today         = fmtDateOnly_(new Date());
    const lastFullDate  = getConfig_(ss, 'last_replay_full_date') || '';
    const isFullPass     = today !== lastFullDate;
    const batchSize      = isFullPass ? CONFIG.LASTSEEN_FULL_BATCH_SIZE : CONFIG.LASTSEEN_BATCH_SIZE;

    log_('runLastSeenRefresh: queuing ' + nicks.length + ' players, mode=' +
         (isFullPass ? 'FULL (daily analysis)' : 'light (last_seen only)') +
         ', batch=' + batchSize);

    if (isFullPass) setConfig_(ss, 'last_replay_full_date', today);

    stopLastSeenBatchTrigger_();
    PropertiesService.getScriptProperties().setProperties({
      'LASTSEEN_NICKS': JSON.stringify(nicks),
      'LASTSEEN_INDEX': '0',
      'LASTSEEN_MODE':  isFullPass ? 'full' : 'light',
    });

    ScriptApp.newTrigger('runLastSeenRefreshBatch')
      .timeBased().everyMinutes(5).create();

    runLastSeenRefreshBatch();
  } catch (e) {
    wtPerfFields_({ outcome: 'error' });
    log_('runLastSeenRefresh ERROR: ' + e);
  }
}

/**
 * Processes one batch of players — LIGHT mode (limit=1, last_seen only) or
 * FULL mode (catch-up pagination + specialization), per LASTSEEN_MODE.
 * Batch size differs accordingly (full pass does more work per player).
 */
function runLastSeenRefreshBatch() {
  return wtPerfRun_('runLastSeenRefreshBatch', runLastSeenRefreshBatch_);
}

function runLastSeenRefreshBatch_() {
  const lock = LockService.getScriptLock();
  if (!wtPerfSpan_('scriptLock', () => lock.tryLock(5000))) {
    wtPerfFields_({ outcome: 'lockBusy' });
    log_('runLastSeenRefreshBatch: locked, will retry next trigger');
    return;
  }
  const acquired = Date.now();
  try {
    wtPerfSpan_('underScriptLock', runLastSeenRefreshBatchLocked_);
  } finally {
    wtPerfSpan_('releaseLock', () => lock.releaseLock());
    wtPerfFields_({ lockHeldMs: Math.max(0, Date.now() - acquired) });
  }
}

function runLastSeenRefreshBatchLocked_() {
  try {
    const props     = PropertiesService.getScriptProperties();
    const nicksJson = props.getProperty('LASTSEEN_NICKS');

    if (!nicksJson) {
      wtPerfFields_({ outcome: 'noQueue' });
      stopLastSeenBatchTrigger_();
      log_('runLastSeenRefreshBatch: no batch state, stopping');
      return;
    }

    const nicks     = JSON.parse(nicksJson);
    const total     = nicks.length;
    const idx       = parseInt(props.getProperty('LASTSEEN_INDEX') || '0');
    const mode      = props.getProperty('LASTSEEN_MODE') || 'light';
    const batchSize = mode === 'full' ? CONFIG.LASTSEEN_FULL_BATCH_SIZE : CONFIG.LASTSEEN_BATCH_SIZE;
    wtPerfFields_({ mode: mode === 'full' ? 'full' : 'light', total: total, cursorBefore: idx, cursorAfter: idx });

    if (idx >= total) {
      wtPerfFields_({ outcome: 'complete' });
      stopLastSeenBatchTrigger_();
      log_('runLastSeenRefreshBatch: already complete, cleaning up');
      return;
    }

    const batch = nicks.slice(idx, idx + batchSize);
    wtPerfCount_('playersScheduled', batch.length);
    const end   = Math.min(idx + batchSize, total);
    log_('runLastSeenRefreshBatch [' + mode + ']: ' + (idx+1) + '–' + end + ' of ' + total);

    const ss = SpreadsheetApp.getActiveSpreadsheet();
    let done = batch.length;
    if (mode === 'full') {
      // Дедлайн, а не потолок страниц: полный проход у новичка может
      // потребовать десяток страниц, у старожила хватит одной. Кто не успел
      // — достанется следующему триггеру, индекс двигается по факту.
      const deadline = Date.now() + CONFIG.REPLAY_BATCH_BUDGET_MS;
      done = runDailyReplayAnalysis_(ss, batch, deadline);
      if (done <= 0) done = 1;   // не топтаться на месте, если не успели вовсе
    } else {
      updateLastSeenFromReplay_(ss, batch);
    }

    const newIdx = idx + done;
    wtPerfSpan_('cursorWrite', () => props.setProperty('LASTSEEN_INDEX', newIdx.toString()));
    wtPerfFields_({ cursorAfter: Number.isFinite(newIdx) ? newIdx : null,
      outcome: newIdx >= total ? 'complete' : done < batch.length ? 'partial' : 'ok' });

    if (newIdx >= total) {
      stopLastSeenBatchTrigger_();
      props.deleteProperty('LASTSEEN_NICKS');
      props.deleteProperty('LASTSEEN_INDEX');
      props.deleteProperty('LASTSEEN_MODE');
      log_('runLastSeenRefreshBatch: ALL DONE [' + mode + '] — ' + total + ' players');
    }
  } catch (e) {
    wtPerfFields_({ outcome: 'error' });
    log_('runLastSeenRefreshBatch ERROR: ' + e);
  }
}

function stopLastSeenBatchTrigger_() {
  ScriptApp.getProjectTriggers()
    .filter(t => t.getHandlerFunction() === 'runLastSeenRefreshBatch')
    .forEach(t => ScriptApp.deleteTrigger(t));
}

// LIGHT pass (3 of ~4 daily firings): last_seen only, cheapest possible
// request (limit=1). Also advances the replay-only boundary (RSEEN_<nick>)
// so the FULL pass's catch-up pagination has the freshest possible starting
// point regardless of which pass last successfully saw a given player.
// Метка при этом сдвигается без счёта боёв, и по коду это выглядит как
// потеря. Добор 21.09 её не нашёл: накопитель совпал с авторитетным
// перечитыванием. Механизм не понят — не «чинить» без замера.
// Tracks cookie health in Config sheet so expiry is visible without digging
// through execution logs.
function updateLastSeenFromReplay_(ss, nicks) {
  wtPerfSpan_('activitySchema', () => migrateActivityLogSchema_(ss));
  const alogSh  = ss.getSheetByName(SHEETS.ACTIVITY_LOG);
  const lastRow = alogSh.getLastRow();
  if (lastRow <= 1) return;

  const alogData = wtPerfSpan_('activityRead', () => alogSh.getRange(2, 1, lastRow-1, AL_COLS).getValues());
  wtPerfCount_('activityRowsRead', alogData.length);
  const nickIdx  = {};
  alogData.forEach((r, i) => { nickIdx[r[AL.NICK]] = i; });

  let failures = 0;
  let updated  = 0;

  wtPerfSpan_('replayPlayers', () => nicks.forEach((nick, i) => {
    const result = fetchReplaysForPlayer_(nick, 1, 1); // cheapest possible request
    if (!result.ok) {
      failures++;
    } else if (result.items.length) {
      const idx = nickIdx[nick];
      const candidate = fmtTs_(new Date(result.items[0].endTime * 1000));

      if (idx !== undefined) {
        const existing = alogData[idx][AL.SEEN];
        const merged   = mergeLastSeen_(existing, candidate);
        if (merged !== existing) {
          wtPerfSpan_('activityWrite', () => alogSh.getRange(idx + 2, AL.SEEN + 1).setValue(merged));
          updated++;
        }
      }
      wtPerfSpan_('replayBoundary', () => setReplaySeenBoundary_(nick, candidate));
      // ⚠️ Deliberately NOT touching AL.LAST_REPLAY_ID here. That field gates
      // whether the FULL pass thinks "nothing changed, skip classification".
      // If the light pass advanced it too, the full pass could see a match
      // and skip a battle that was never actually classified/encoded into
      // battles_by_cycle — only runDailyReplayAnalysis_ may write this field.

      const uid = extractUidFromReplay_(result.items[0], nick);
      if (uid) {
        wtPerfSpan_('replayIdentity', () => rememberUid_(nick, uid));
        if (idx !== undefined && !alogData[idx][AL.ID]) {
          wtPerfSpan_('activityWrite', () => alogSh.getRange(idx + 2, AL.ID + 1).setValue(uid));
        }
      }
    } else wtPerfCount_('playersEmpty');
    if (i < nicks.length - 1) wtPerfSleep_(150);
  }));
  wtPerfCount_('playersFailed', failures);
  wtPerfCount_('playersSeenWritten', updated);

  if (failures === nicks.length) {
    setConfig_(ss, 'replay_cookies_status', 'expired? (' + failures + '/' + nicks.length + ' failed)');
    log_('updateLastSeenFromReplay_: ALL ' + failures + ' requests failed — cookies likely expired');
  } else if (failures > 0) {
    setConfig_(ss, 'replay_cookies_status', 'partial (' + failures + '/' + nicks.length + ' failed)');
    log_('updateLastSeenFromReplay_: ' + updated + ' updated, ' + failures + ' failed');
  } else {
    setConfig_(ss, 'replay_cookies_status', 'ok');
    setConfig_(ss, 'replay_last_success_utc', fmtTs_(new Date()));
    log_('updateLastSeenFromReplay_: ' + updated + '/' + nicks.length + ' updated');
  }
}

// FULL pass (1 of ~4 daily firings): last_seen + specialization + per-cycle
// battle counts, written DURABLY into Activity Log (not just a hidden cache).
// Cheap-first design: always fetch page 1 (1 request). If its newest replay's
// ID matches what we already recorded (last_replay_id), NOTHING has changed
// for this player since the last check — skip classification/encoding/writes
// entirely. Only when something's genuinely new do we do catch-up pagination
// (до CONFIG.REPLAY_MAX_PAGES) using the RSEEN_ boundary to decide
// how many pages are needed to cover the full gap since last time.
// Создаёт ПУСТЫЕ строки Activity Log для ников, которых там ещё нет.
//
// Раньше строку заводил только профиль-скан, а он ходит раз в цикл. До его
// прихода новичок существовал лишь в снимках: очков нет, K.эфф падает в
// дефолт 50%, а проход по реплеям честно читает его бои и ВЫБРАСЫВАЕТ —
// пишет он только при наличии строки (if (idx !== undefined)). Приняли
// десятерых — десять дней данных в никуда.
//
// Профиль здесь намеренно НЕ запрашивается: это кредиты Firecrawl и время.
// Строка нужна как адрес, куда писать; миссии и play_time подтянет ближайший
// профиль-скан, бои и last_seen — ближайший проход по реплеям.
function ensureActivityLogRows_(ss, nicks) {
  const sh = ss.getSheetByName(SHEETS.ACTIVITY_LOG);
  if (!sh) return 0;
  migrateActivityLogSchema_(ss);

  const lr = sh.getLastRow();
  const have = {};
  if (lr > 1) {
    sh.getRange(2, AL.NICK + 1, lr - 1, 1).getValues()
      .forEach(function (r) { if (r[0]) have[r[0]] = true; });
  }

  const fresh = (nicks || []).filter(function (n) { return n && !have[n]; });
  if (!fresh.length) return 0;

  const rows = fresh.map(function (n) {
    const row = newRow_(AL_COLS);
    row[AL.NICK]   = n;
    row[AL.STATUS] = '🆕';
    return row;
  });
  sh.getRange(sh.getLastRow() + 1, 1, rows.length, AL_COLS).setValues(rows);
  log_('ensureActivityLogRows_: заведены строки для ' + fresh.length +
       ' новых: ' + fresh.join(', '));
  return fresh.length;
}

function runDailyReplayAnalysis_(ss, nicks, deadlineMs) {
  wtPerfSpan_('activitySchema', () => migrateActivityLogSchema_(ss));
  const alogSh  = ss.getSheetByName(SHEETS.ACTIVITY_LOG);
  const lastRow = alogSh.getLastRow();
  if (lastRow <= 1) return;

  const alogData = wtPerfSpan_('activityRead', () => alogSh.getRange(2, 1, lastRow-1, AL_COLS).getValues());
  wtPerfCount_('activityRowsRead', alogData.length);
  const nickIdx  = {};
  alogData.forEach((r, i) => { nickIdx[r[AL.NICK]] = i; });

  let failures    = 0;
  let updated     = 0;
  let modesWarned = false; // предупреждение про узкий лист — один раз на прогон
  let caughtUpQty = 0; // needed >1 page today
  let cappedQty   = 0; // из них оборвались на пределе страниц, не дойдя до границы
  let skippedQty  = 0; // last_replay_id matched — confirmed unchanged, nothing to recompute
  let processed   = 0; // сколько ников реально обработали — по нему двигается батч

  wtPerfSpan_('replayPlayers', () => nicks.forEach((nick, i) => {
    // Бюджет времени вместо жёсткого потолка страниц. Потолок страниц —
    // предохранитель от бесконечного листания, а не способ уложиться в
    // лимит GAS: он одинаково бил и по тем, кому нужно две страницы, и по
    // тем, кому двадцать. Ограничение по времени бьёт ровно туда, где болит,
    // а недообработанные ники достаются следующему триггеру.
    if (deadlineMs && Date.now() > deadlineMs) return;
    processed++;

    const idx          = nickIdx[nick];
    const prevReplayId = idx !== undefined ? alogData[idx][AL.LAST_REPLAY_ID] : '';

    const firstPage = fetchReplaysForPlayer_(nick, 20, 1);
    if (!firstPage.ok) {
      failures++;
      if (i < nicks.length - 1) wtPerfSleep_(150);
      return;
    }
    if (!firstPage.items.length) {
      wtPerfCount_('playersEmpty');
      if (i < nicks.length - 1) wtPerfSleep_(150);
      return; // genuinely no replays ever for this player
    }

    const newestId = firstPage.items[0].sessionIdHex;
    if (prevReplayId && newestId === prevReplayId) {
      skippedQty++;
      if (i < nicks.length - 1) wtPerfSleep_(150);
      return; // confirmed unchanged since last check — nothing to update
    }

    // Something's new — collect the full picture via catch-up pagination.
    // Докуда копать. Обычно — до последнего прочитанного реплея (RSEEN_).
    // У новичка его нет, и раньше это означало «рой на максимум страниц».
    // Осмысленный предел для него — начало цикла, в котором он появился:
    // бои до вступления в клан активности не дают, и читать их незачем.
    // START_CYCLE пишет движок очков, а он теперь считает после каждого
    // снимка — так что у новичка якорь появляется в первые же минуты.
    const boundaryStr  = wtPerfSpan_('replayBoundary', () => getReplaySeenBoundary_(nick));
    let   boundaryDate = boundaryStr ? parseTs_(boundaryStr) : null;
    let   firstPass    = false;
    if (!boundaryDate) {
      firstPass = true;
      const sc = (idx !== undefined) ? (parseInt(alogData[idx][AL.START_CYCLE]) || 0) : 0;
      // Без якоря копаем только текущий цикл: это нижняя оценка, следующий
      // проход уйдёт глубже уже от настоящей границы.
      boundaryDate = getCycleDates_(sc || getCycleNumber(new Date())).start;
    }

    const allItems = [...firstPage.items];
    let pagesUsed  = 1;
    let closedGap  = false; // разрыв дочитан до известной границы

    if (firstPage.items.length === 20) {
      const oldestInFirst = firstPage.items[firstPage.items.length - 1];
      const oldestEnd     = new Date(oldestInFirst.endTime * 1000);
      const needsMore     = !boundaryDate || oldestEnd > boundaryDate;

      if (needsMore) {
        for (let page = 2; page <= CONFIG.REPLAY_MAX_PAGES; page++) {
          const result = fetchReplaysForPlayer_(nick, 20, page);
          if (!result.ok || !result.items.length) { closedGap = true; break; }
          pagesUsed = page;
          allItems.push(...result.items);

          const oldest     = result.items[result.items.length - 1];
          const oldestEnd2  = new Date(oldest.endTime * 1000);
          if (boundaryDate && oldestEnd2 <= boundaryDate) { closedGap = true; break; }
          if (result.items.length < 20)                   { closedGap = true; break; }
        }
      } else {
        closedGap = true;
      }
    }

    if (pagesUsed > 1) {
      caughtUpQty++;
      // «Хватило N страниц» и «оборвались на N-й» в логе выглядели одинаково,
      // а значат разное: во втором случае часть боёв не прочитана, и
      // battles_by_cycle (он перезаписывается целиком) окажется занижен.
      // Молчаливое занижение хуже пробела — отсюда отдельная пометка.
      if (closedGap) {
        log_('runDailyReplayAnalysis_: ' + nick + ' needed ' + pagesUsed + ' page(s) to catch up' +
             (firstPass ? ' [первый проход, копали до начала цикла вступления]' : ''));
      } else {
        cappedQty++;
        log_('runDailyReplayAnalysis_: ' + nick + ' УПЁРСЯ в предел ' +
             CONFIG.REPLAY_MAX_PAGES + ' страниц' +
             (firstPass ? ' на ПЕРВОМ проходе — история игрока глубже ~80 реплеев не видна и не будет'
                        : ' — разрыв закрыт НЕ полностью, бои за раннюю часть разрыва не посчитаны'));
      }
    }

    const latestEnd = fmtTs_(new Date(allItems[0].endTime * 1000));

    if (idx !== undefined) {
      const existing = alogData[idx][AL.SEEN];
      const merged   = mergeLastSeen_(existing, latestEnd);
      if (merged !== existing) wtPerfSpan_('activityWrite', () => alogSh.getRange(idx + 2, AL.SEEN + 1).setValue(merged));
    }
    // Метка сдвигается ДО записи боёв, и порядок теперь принципиален.
    // Слияние стало сложением: если упасть между записью значений и записью
    // метки, следующий проход прочитает тот же отрезок ещё раз и прибавит
    // его повторно — задвоение, которое ничем не видно. При нынешнем порядке
    // падение теряет отрезок: недосчёт, который чинится глубоким проходом.
    wtPerfSpan_('replayBoundary', () => setReplaySeenBoundary_(nick, latestEnd));

    const uid = extractUidFromReplay_(allItems[0], nick);
    if (uid) {
      wtPerfSpan_('replayIdentity', () => rememberUid_(nick, uid));
      if (idx !== undefined && !alogData[idx][AL.ID]) {
        wtPerfSpan_('activityWrite', () => alogSh.getRange(idx + 2, AL.ID + 1).setValue(uid));
      }
    }

    // Classify every collected item — feeds specialization AND the durable
    // per-cycle battle-count column (Activity Log itself, not just a cache —
    // Player Detail reads this directly, no network/cache dependency at all).
    // Цикл прочитан ПОЛНОСТЬЮ, если он начался позже самого старого
    // прочитанного реплея: значит ни один его бой не остался за кадром.
    // Для таких циклов результат авторитетен и пишется поверх накопленного,
    // для остальных — прибавляется как очередной отрезок.
    const oldestRead = allItems.length
      ? new Date(allItems[allItems.length - 1].startTime * 1000) : null;
    const fullyCovered = {};

    // Считаем ДВА набора, и это главное в этом блоке.
    //
    // allByCycle — всё прочитанное. Годится только там, где цикл прочитан до
    // его начала: тогда это полный счёт, и он пишется поверх накопленного.
    //
    // freshByCycle — только то, что НОВЕЕ метки RSEEN_. Метка управляет тем,
    // когда прекратить листать, но страница приходит целиком: двадцать
    // реплеев, включая уже посчитанные вчера. Пока слияние было по максимуму,
    // это было безвредно (20 против 20 давало 20), а после перехода на
    // сложение те же двадцать прибавлялись заново — 40 боёв там, где их 30.
    //
    // Метка хранится с точностью до минуты, поэтому бой, закончившийся в ту
    // же минуту, отбрасывается: он уже посчитан. Потерять при этом можно
    // только второй бой той же минуты — недосчёт, который лечится глубоким
    // проходом, тогда как задвоение не лечится ничем.
    const boundaryMin = boundaryDate ? Math.floor(boundaryDate.getTime() / 60000) : 0;
    const isFresh = function (it) {
      if (!boundaryMin) return true;
      return Math.floor((it.endTime * 1000) / 60000) > boundaryMin;
    };

    const allByCycle = {}, allModes = {}, allTypes = {};
    const byCycle    = {}, modesByCycle = {}, typesByCycle = {};

    allItems.forEach(it => {
      const cn   = getCycleNumber(new Date(it.startTime * 1000));
      const type = classifyVehicleType_(it);
      const slot = type ? TYPE_SLOTS.indexOf(type) : -1;
      const mode = classifyBattleMode_(it);
      const fresh = isFresh(it);

      allByCycle[cn] = (allByCycle[cn] || 0) + 1;
      if (fresh) byCycle[cn] = (byCycle[cn] || 0) + 1;

      if (slot >= 0) {
        if (!allTypes[cn]) allTypes[cn] = [0, 0, 0, 0];
        allTypes[cn][slot]++;
        if (fresh) {
          if (!typesByCycle[cn]) typesByCycle[cn] = [0, 0, 0, 0];
          typesByCycle[cn][slot]++;
        }
      }
      if (mode !== null) {
        if (!allModes[cn]) allModes[cn] = [0, 0, 0];
        allModes[cn][mode]++;
        if (fresh) {
          if (!modesByCycle[cn]) modesByCycle[cn] = [0, 0, 0];
          modesByCycle[cn][mode]++;
        }
      }
    });

    // Полностью прочитанный цикл авторитетен — для него берём ВЕСЬ счёт и
    // пишем поверх. Для остальных — только новый отрезок, он прибавляется.
    Object.keys(allByCycle).forEach(function (c) {
      if (oldestRead && getCycleDates_(parseInt(c)).start >= oldestRead) {
        fullyCovered[c] = true;
        byCycle[c]      = allByCycle[c];
        if (allModes[c]) modesByCycle[c] = allModes[c];
        if (allTypes[c]) typesByCycle[c] = allTypes[c];
      }
    });

    if (idx !== undefined) {
      // Типы копятся по циклам и обрезаются окном C-3..C (у новичка — от его
      // цикла вступления). Значок считается из НАКОПЛЕННОГО, а не из выборки
      // одного прохода: раньше «три последних цикла» на деле означало «что
      // попало в последнее чтение», и у активного игрока иконка отражала
      // вчерашний вечер, а не привычку.
      const curCycle  = getCycleNumber(new Date());
      const startCyc  = parseInt(alogData[idx][AL.START_CYCLE]) || 0;
      const fromCycle = Math.max(curCycle - 3, startCyc || curCycle - 3);

      let typesStr = String(alogData[idx][AL.BATTLES_TYPES] || '');
      if (alogSh.getMaxColumns() >= AL_COLS) {
        typesStr = mergeBattleTypes_(typesStr, typesByCycle, fullyCovered, fromCycle);
        wtPerfSpan_('activityWrite', () => alogSh.getRange(idx + 2, AL.BATTLES_TYPES + 1).setNumberFormat('@').setValue(typesStr));
      }

      const spec = computeSpecialization_(decodeBattleTypes_(typesStr));
      const specStr = spec ? (spec.icon + ' ' + spec.label) : (SPEC_UNAVAILABLE + ' нет данных');
      wtPerfSpan_('activityWrite', () => alogSh.getRange(idx + 2, AL.SPEC + 1).setValue(specStr));
      wtPerfSpan_('activityWrite', () => alogSh.getRange(idx + 2, AL.LAST_REPLAY_ID + 1).setNumberFormat('@').setValue(newestId));
      const prevBattles = wtPerfSpan_('activityRead', () => alogSh.getRange(idx + 2, AL.REPLAY_BATTLES + 1).getValue());
      // В окно кладём ВСЁ прочитанное, а не только свежий отрезок: окно —
      // это «что видно за последние циклы», и по нему же Player Detail и
      // Report сверяются с накопителем. Отрезок здесь сделал бы окно
      // заведомо меньше правды.
      wtPerfSpan_('activityWrite', () => alogSh.getRange(idx + 2, AL.REPLAY_BATTLES + 1).setNumberFormat('@').setValue(encodeReplayBattles_(allByCycle)));
      // Аккумулятор: сливаем свежие подтверждения с накопленными. Окно
      // REPLAY_BATTLES хранит 5 циклов и стирает остальное, а blind-flat
      // может потребовать доказательство «был онлайн» много циклов спустя.
      //
      // Вливаем ТРИ источника, а не два. byCycle — это не прирост, а полная
      // перезапись: в нём только то, что попало в последние REPLAY_MAX_PAGES
      // страниц реплеев. У активного игрока они покрывают пару дней, и всё, что
      // лежало в REPLAY_BATTLES за прошлые циклы, строкой выше затирается
      // безвозвратно. Поэтому прежнее значение окна забираем ДО перезаписи и
      // кладём в накопитель — иначе история боёв живёт ровно до следующего
      // прохода и тем короче, чем больше человек играет.
      // Окно вливается ПО МАКСИМУМУ, затем свежий отрезок прибавляется по
      // правилам слияния (mergeReplaySeen_). Окно тоже хранит лишь последний
      // отрезок, а не полный счёт за цикл. Пока слияние было по максимуму, вливать его
      // «как авторитетное» было безвредно; после перехода на сложение это
      // стало ЗАТИРАТЬ накопленное: пока цикл текущий, потери не видно, а на
      // смене цикла закрытый схлопывался до огрызка последнего прохода —
      // 30 боёв превращались в 10. Максимум не теряет и не задваивает.
      const prevSeen   = wtPerfSpan_('activityRead', () => alogSh.getRange(idx + 2, AL.REPLAY_SEEN_CYCLES + 1).getValue());
      const prevWinMap = decodeReplayBattlesSafe_(prevBattles);
      const accMap     = decodeReplayBattlesSafe_(prevSeen);
      Object.keys(prevWinMap).forEach(function (c) {
        accMap[c] = Math.max(accMap[c] || 0, prevWinMap[c]);
      });
      const withWindow = Object.keys(accMap).map(Number)
        .sort(function (a, b) { return b - a; })
        .map(function (c) { return c + ':' + accMap[c]; }).join('|');
      wtPerfSpan_('activityWrite', () => alogSh.getRange(idx + 2, AL.REPLAY_SEEN_CYCLES + 1)
        .setNumberFormat('@').setValue(mergeReplaySeen_(withWindow, byCycle, fullyCovered)));

      // Разрез по режимам. Пишем только если колонка в листе уже есть:
      // схема расширяется migrateActivityLogToV4(), и до его запуска
      // getRange за границей листа бросает исключение, которое утащило бы
      // за собой весь проход. Пропуск виден в логе, данные не теряются —
      // следующий проход допишет.
      if (alogSh.getMaxColumns() >= AL_COLS) {
        const prevModes = wtPerfSpan_('activityRead', () => alogSh.getRange(idx + 2, AL.BATTLES_MODES + 1).getValue());
        wtPerfSpan_('activityWrite', () => alogSh.getRange(idx + 2, AL.BATTLES_MODES + 1)
          .setNumberFormat('@').setValue(mergeBattleModes_(prevModes, modesByCycle, fullyCovered)));
      } else if (!modesWarned) {
        modesWarned = true;
        log_('runDailyReplayAnalysis_: лист уже, чем AL_COLS — разрез по режимам ' +
             'не пишется. Запусти migrateActivityLogToV4().');
      }
      wtPerfCount_('playersWritten');
    }

    updated++;
    if (i < nicks.length - 1) wtPerfSleep_(150);
  }));
  wtPerfCount_('playersProcessed', processed);
  wtPerfCount_('playersUnchanged', skippedQty);
  wtPerfCount_('playersFailed', failures);
  wtPerfCount_('playersCaughtUp', caughtUpQty);
  wtPerfCount_('playersCapped', cappedQty);

  if (failures === nicks.length) {
    setConfig_(ss, 'replay_cookies_status', 'expired? (' + failures + '/' + nicks.length + ' failed)');
    log_('runDailyReplayAnalysis_: ALL ' + failures + ' requests failed — cookies likely expired');
  } else if (failures > 0) {
    setConfig_(ss, 'replay_cookies_status', 'partial (' + failures + '/' + nicks.length + ' failed)');
    log_('runDailyReplayAnalysis_: ' + updated + ' updated, ' + skippedQty + ' unchanged, ' +
         (processed < nicks.length ? ', отложено по времени ' + (nicks.length - processed) : '') +
         ', ' + failures + ' failed, ' + caughtUpQty + ' needed catch-up' +
         (cappedQty ? ', ИЗ НИХ ' + cappedQty + ' обрезано пределом страниц' : ''));
  } else {
    setConfig_(ss, 'replay_cookies_status', 'ok');
    setConfig_(ss, 'replay_last_success_utc', fmtTs_(new Date()));
    log_('runDailyReplayAnalysis_: ' + updated + '/' + nicks.length + ' updated, ' +
         skippedQty + ' unchanged, ' + caughtUpQty + ' needed catch-up');
  }

  return processed;
}

// Classify a replay's vehicle category (Block 1.3 / 2.1).
// Primary signal: statisticGroup (structured field from Gaijin's API).
// Fallback: keyword parsing on title/missionDescription.
// ⚠️ CAVEAT: we've only observed statisticGroup:"tank" (and "") in real data
// so far — the exact strings Gaijin uses for aircraft/fleet/helicopter modes
// are UNVERIFIED. The fallback keyword list is a best-effort guess and should
// be corrected once real examples of non-tank replays are seen. Also note:
// even tank-mode missionDescriptions mention "aviation" as background text
// ("...includes both ground vehicles and aviation") — so "Ground Vehicle" is
// checked FIRST and wins over any later aircraft-sounding keyword match.
// Режим боя: 'arcade' | 'realistic' | 'simulator' → 0 | 1 | 2 (АБ/РБ/СБ).
// null — режим неизвестен; в тройку такой бой не попадает, но в общем счёте
// боёв остаётся. Молчаливый дефолт в АБ запрещён по той же причине, что и
// в classifyVehicleType_: выдуманный режим неотличим от наблюдённого.
//
// Значения взяты из живого ответа API (лист 🧪 Replay Test). Поле gameMode
// приходит строкой в нижнем регистре. Подтверждены все три: 'arcade' и
// 'realistic' — 13.09.2026, 'simulation' — 14.09.2026 на живом ответе.
// 'simulator' оставлен как допустимый синоним: он ничего не стоит, а если
// Gaijin когда-нибудь переименует режим обратно, разрез не осыпется молча.
function classifyBattleMode_(item) {
  const gm = String((item && item.gameMode) || '').toLowerCase().trim();
  if (gm === 'arcade')                          return 0;
  if (gm === 'realistic')                       return 1;
  if (gm === 'simulator' || gm === 'simulation') return 2;
  if (gm) log_('classifyBattleMode_: неизвестный режим «' + gm + '» — не учтён в разрезе');
  return null;
}

// Кодек разреза по режимам: { 31:[2,9,1] } ↔ "31:2/9/1|30:0/5/0".
function encodeBattleModes_(byCycle) {
  return Object.keys(byCycle)
    .map(Number).sort(function (a, b) { return b - a; })
    .slice(0, REPLAY_BATTLES_MAX_CYCLES)
    .map(function (c) { return c + ':' + byCycle[c].join('/'); })
    .join('|');
}

function decodeBattleModes_(str) {
  const out = {};
  if (!str) return out;
  String(str).split('|').forEach(function (part) {
    const m = part.match(/^(\d+):(\d+)\/(\d+)\/(\d+)$/);
    if (m) out[+m[1]] = [+m[2], +m[3], +m[4]];
  });
  return out;
}

// Порядок слотов в четвёрке типов — как в SPEC_ICONS, и менять его нельзя:
// в ячейках уже лежат записанные значения.
const TYPE_SLOTS = ['Tanks', 'Aircraft', 'Fleet', 'Helicopters'];

function encodeBattleTypes_(byCycle) {
  return Object.keys(byCycle).map(Number).sort(function (a, b) { return b - a; })
    .map(function (c) { return c + ':' + byCycle[c].join('/'); }).join('|');
}

function decodeBattleTypes_(str) {
  const out = {};
  if (!str) return out;
  String(str).split('|').forEach(function (part) {
    const m = part.match(/^(\d+):(\d+)\/(\d+)\/(\d+)\/(\d+)$/);
    if (m) out[+m[1]] = [+m[2], +m[3], +m[4], +m[5]];
  });
  return out;
}

// Слияние типов — те же правила, что у режимов: отрезок прибавляется, цикл,
// прочитанный до начала, пишется поверх. Плюс обрезка по окну: всё старше
// fromCycle выбрасывается, потому что иконка считается только по окну.
//
// Пустой freshMap НЕ затирает накопленное: у того, кто перестал играть,
// иконка замораживается на последнем окне, где бои были. Офицеру в кик-листе
// полезно знать, на чём человек ездил, а прочерк в колонке «Бои» и так
// говорит, что сейчас он не играет.
function mergeBattleTypes_(prevStr, freshMap, fullyCovered, fromCycle) {
  const prev = decodeBattleTypes_(prevStr);
  const full = fullyCovered || {};
  const fresh = freshMap || {};
  Object.keys(fresh).forEach(function (c) {
    const a = prev[c] || [0, 0, 0, 0], b = fresh[c];
    prev[c] = full[c] ? b.slice() : [a[0]+b[0], a[1]+b[1], a[2]+b[2], a[3]+b[3]];
  });
  if (Object.keys(fresh).length) {
    Object.keys(prev).forEach(function (c) { if (+c < fromCycle) delete prev[c]; });
  }
  return encodeBattleTypes_(prev);
}

// Слияние разрезов — по тому же правилу, что и счёт боёв (mergeReplaySeen_):
// обычный проход ПРИБАВЛЯЕТ свой отрезок, глубокий (цикл прочитан до начала)
// пишет ПОВЕРХ. Максимум здесь был бы вдвойне неверен: он и занижает, и
// смешивает слоты из разных отрезков — 5/0/0 и 3/2/0 дали бы 5/2/0, то есть
// семь боёв там, где их восемь, и ни одна из двух троек не наблюдалась.
function mergeBattleModes_(prevStr, freshMap, fullyCovered) {
  const prev = decodeBattleModes_(prevStr);
  const full = fullyCovered || {};
  Object.keys(freshMap).forEach(function (c) {
    const a = prev[c] || [0, 0, 0], b = freshMap[c];
    prev[c] = full[c] ? b.slice()
                      : [a[0] + b[0], a[1] + b[1], a[2] + b[2]];
  });
  return encodeBattleModes_(prev);
}

// Returns null (not "Tanks") when genuinely unclassifiable — callers should
// exclude nulls from specialization %, never silently default to Tanks.
function classifyVehicleType_(item) {
  const sg = (item.statisticGroup || '').toLowerCase();
  if (sg === 'tank')                          return 'Tanks';
  if (sg === 'aircraft' || sg === 'air')       return 'Aircraft';
  if (sg === 'fleet' || sg === 'ship' || sg === 'naval') return 'Fleet';
  if (sg === 'heli' || sg === 'helicopter')    return 'Helicopters';

  const text = ((item.title||'') + ' ' + (item.missionDescription||'')).toLowerCase();
  if (text.includes('ground vehicle') || text.includes('tank assault')) return 'Tanks';
  if (text.includes('fleet') || text.includes('naval') || text.includes('warship')) return 'Fleet';
  if (text.includes('helicopter'))             return 'Helicopters';
  if (text.includes('aircraft'))               return 'Aircraft';

  return null; // genuinely unknown — excluded from specialization tally
}

// Значок специализации: >60% боёв одного типа за НАКОПЛЕННОЕ окно → его
// иконка, иначе 🎲 «Универсал». null — данных по игроку нет вообще, и
// вызывающий ставит 📴: это «ещё ничего не собрано», а не «играет вразнобой».
//
// На вход карта из decodeBattleTypes_: { цикл: [танки, авиация, флот, верт] }.
// Окно обрезается при записи, поэтому здесь просто складываем всё, что есть.
//
// Раньше на вход шла выборка ОДНОГО прохода, и правило «три последних цикла»
// на деле означало «что попало в последнее чтение»: у активного игрока значок
// отражал вчерашний вечер, у неактивного — размазанный месяц.
function computeSpecialization_(typesByCycle) {
  if (!typesByCycle) return null;
  const tally = [0, 0, 0, 0];
  let total = 0;
  Object.keys(typesByCycle).forEach(function (c) {
    const v = typesByCycle[c];
    for (let i = 0; i < 4; i++) { tally[i] += v[i]; total += v[i]; }
  });
  if (!total) return null;

  for (let i = 0; i < 4; i++) {
    if (tally[i] / total > 0.6) {
      return { icon: SPEC_ICONS[TYPE_SLOTS[i]], label: TYPE_SLOTS[i] };
    }
  }
  return { icon: SPEC_UNIVERSAL, label: 'Универсал' };
}

// ╔══════════════════════════════════════╗
// ║   UID IDENTITY  (Block 4.1 — core)   ║
// ╚══════════════════════════════════════╝
// Captures the internal Gaijin player ID (userId) opportunistically whenever
// we already have replay data for a nick — zero extra API calls. Stored as a
// single JSON dict in ScriptProperties (fast lookups, tiny footprint for
// ~122 players). This mapping is what powers rename detection below.
// NOTE: UID capture only happens when cookies are valid AND that specific
// player's replay lookup succeeds — coverage is opportunistic, not guaranteed
// for every player at all times.

function getUidMap_() {
  try {
    const raw = PropertiesService.getScriptProperties().getProperty('UID_MAP');
    return raw ? JSON.parse(raw) : {};
  } catch (e) { return {}; }
}

function saveUidMap_(map) {
  try {
    PropertiesService.getScriptProperties().setProperty('UID_MAP', JSON.stringify(map));
  } catch (e) { log_('saveUidMap_ error: ' + e); }
}

function getKnownUid_(nick) {
  return getUidMap_()[nick] || null;
}

function rememberUid_(nick, uid) {
  if (!nick || !uid) return;
  const map = getUidMap_();
  if (map[nick] === uid) return; // already known, skip a write
  map[nick] = uid;
  saveUidMap_(map);

  // ── Type B rename detection ───────────────────────────────────────────────
  // Check Alumni for this UID under a DIFFERENT nick within the last 40 cycles.
  // NOT gated on isNew — covers the case where the UID was captured before v3
  // was deployed (known bug class: UID already in map, isNew=false).
  // De-duplication via isRenameCandidatePending_() prevents duplicate rows on
  // every replay-refresh cycle.
  try {
    const currentCycle = getCycleNumber(new Date());
    const alumRow = findAlumniByUid_(uid, currentCycle - 40);
    if (alumRow && alumRow[AA.NICK] !== nick) {
      const ss = SpreadsheetApp.getActiveSpreadsheet();
      if (!isRenameCandidatePending_(ss, alumRow[AA.NICK], nick)) {
        recordRenameCandidates_(ss, [{
          oldNick: alumRow[AA.NICK], newNick: nick, uid,
          note: 'Type B (rejoin+rename) — UID matched Alumni; left cycle ' +
                (parseInt(alumRow[AA.LEFT_CYCLE]) || '?')
        }]);
        log_('rememberUid_: Type B candidate ' + alumRow[AA.NICK] + ' → ' + nick +
             ' (UID ' + uid + ')');
      }
    }
  } catch (e) {
    log_('rememberUid_: Type B check error: ' + e);
  }
}

// userId игрока nick из состава реплея; null — его там нет или id скрыт (-1).
function extractUidFromReplay_(item, nick) {
  if (!item || !item.players) return null;
  for (const team of Object.values(item.players)) {
    const found = team.find(p => p.name === nick);
    if (found && found.userId && found.userId !== '-1') return found.userId;
  }
  return null;
}

// ── Replay-only "seen" boundary (per-nick, ScriptProperties) ────────────
// Deliberately SEPARATE from the sheet's blended last_seen column. The sheet
// value can be advanced by Signal 1 (total_activity delta from the clan
// page) — a coarse, non-replay timestamp. If the catch-up pagination logic
// below used that blended value as its "have we already seen this far"
// cutoff, a Signal-1-only bump would make it think battles were covered when
// they were never actually fetched from Replay API. This boundary only ever
// moves forward from a CONFIRMED replay endTime, from either the light or
// full pass — keeping the catch-up check honest regardless of which pass
// last touched a given player.

function getReplaySeenBoundary_(nick) {
  try {
    return PropertiesService.getScriptProperties().getProperty('RSEEN_' + nick) || null;
  } catch (e) { return null; }
}

function setReplaySeenBoundary_(nick, tsStr) {
  try {
    const existing = getReplaySeenBoundary_(nick);
    const merged   = mergeLastSeen_(existing, tsStr); // reuse "keep the later one" logic
    if (merged !== existing) {
      PropertiesService.getScriptProperties().setProperty('RSEEN_' + nick, merged);
    }
  } catch (e) { log_('setReplaySeenBoundary_ error: ' + e); }
}

// ╔══════════════════════════════════════╗
// ║            UTILITIES                ║
// ╚══════════════════════════════════════╝

//  Compact per-cycle battle-count encoding for Activity Log's REPLAY_BATTLES column.
function encodeReplayBattles_(byCycle) {
  const cycles = Object.keys(byCycle).map(Number).sort((a,b) => b-a)
    .slice(0, REPLAY_BATTLES_MAX_CYCLES);
  return cycles.map(cn => cn + ':' + byCycle[cn]).join('|');
}

//  Decode "9:17|8:3|7:20" → {9:17, 8:3, 7:20}. Returns {} for empty/invalid input.
function decodeReplayBattles_(str) {
  const result = {};
  if (!str) return result;
  str.toString().split('|').forEach(pair => {
    const parts = pair.split(':');
    if (parts.length === 2) {
      const cn = parseInt(parts[0]), cnt = parseInt(parts[1]);
      if (!isNaN(cn) && !isNaN(cnt)) result[cn] = cnt;
    }
  });
  return result;
}

