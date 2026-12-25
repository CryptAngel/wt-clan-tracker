// Версия и настройки кода; переопределения — в ⚙️ Config, секреты — в wt_secrets.gs.
// Растёт при изменении ядра — вместе с git-тегом и записью в CHANGELOG.md.
const VERSION = '4.2.29';

const CONFIG = {
  // Только ручные настройки. Состояние могут одновременно менять
  // обработчики с разными замками, поэтому оно всегда читается из листа.
  RUN_CACHED_SHEET_KEYS: new Set([
    'clan_url', 'cycle_anchor', 'goal_target', 'kick_keff_threshold',
    'kick_sqb_cost', 'kick_sqb_weeks', 'kick_sqb_target',
    'module_discord', 'module_squadron', 'module_sqbreplay',
    'sqb_windows', 'sqb_probe_budget', 'sqb_daily_report', 'sqr_poll_sergeant',
    'discord_scan_every_h', 'discord_dead_hours_utc', 'discord_notify_changes', 'discord_badge_color',
  ]),
  SPREADSHEET_CELL_LIMIT: 20000000,
  // Текущий цикл и 15 завершённых остаются в рабочем листе; полная история — в архиве.
  SNAPSHOT_ARCHIVE_HOT_AGE: 15,
  SQB_IDLE_TICK_MAX_MS: 60000,
  SQB_WORK_TICK_MAX_MS: 240000,
  SQB_TRIGGER_DAY_MAX_MIN: 70,
  SQB_REPLAY_PASS_MAX_H: 6,
  SQR_POLL_SERGEANT: false, // Дополнительные кандидаты по рангу; включается отдельно для полка.
  SQB_SEASON_START_HOUR_UTC: 14,
  SQB_BR_RETRY_HOURS: 1,
  SQB_BR_REFRESH_HOURS: 24,
  SQB_BR_REMIND_HOURS: 4,
  // CLAN_URL, CYCLE_ANCHOR, GOAL_TARGET — умолчания: живые значения в листе
  // ⚙️ Config (clan_url, cycle_anchor, goal_target), отсюда — если там пусто.
  CLAN_URL:        'https://warthunder.com/en/community/claninfo/Fourteen%20Flames',
  PLAYER_URL_BASE: 'https://warthunder.com/en/community/userinfo/?nick=',
  CYCLE_ANCHOR:        new Date('2026-06-10T00:00:00Z'),
  CYCLE_DAYS:          3,
  MAX_PER_CYCLE:       360,
  GOAL_TARGET:         20000,
  MAX_MEMBERS:         128,
  KEFF_WEIGHTS:        [0.5, 0.3, 0.2],
  // Дефолт порога кик-листа. Рабочее значение можно переопределить строкой
  // kick_keff_threshold в листе ⚙️ Config — без деплоя. Порог ловит только
  // ровную слабую игру: при весах выше даже [0,0,360] даёт 20% или 50%,
  // смотря где стоит максимум, и мимо порога проходит. Основную работу
  // делает правило двух нулей подряд.
  KICK_KEFF_THRESHOLD: 0.18,
  // Кик-лист и полковые. Затемнение только в конце сезона: до него ещё есть время
  // набрать потерянное. Цель — последнее место топа, выпадать из которого нельзя.
  KICK_SQB_COST:       100,
  KICK_SQB_WEEKS:      3,
  KICK_SQB_TARGET:     100,
  KICK_SQB_TOPS:       [1, 2, 3, 5, 10, 20, 50, 100],
  SQB_STANDING_MAX_DAYS: 7,
  NEW_PLAYER_KEFF:     0.5,
  PROFILE_DELAY_MS:    230,
  // Меньше PROF_BATCH_SIZE при той же работе на игрока: 30 × 10–12 с
  // (Firecrawl waitFor 2 с + сеть + PROFILE_DELAY_MS) подходят к лимиту GAS
  // 360 с сами, и один медленный ответ (Cloudflare) валил батч по таймауту.
  INIT_BATCH_SIZE:     15,
  MIN_MEMBERS_SANITY:  5,
  MAX_MEMBERS_SANITY:  130,
  FETCH_TIMEOUT_MS:    12000,

  // Safety bailout for the profile-fetch loop: GAS hard-kills at 360s, so
  // stop starting new players once we're this far in, leaving margin for
  // sheet I/O, LockService overhead, and the final write. A slow/hanging
  // response (Cloudflare-challenge-style) then costs only the rest of that
  // one batch instead of silently eating the whole 6 minutes with nothing
  // to show for it.
  BATCH_TIME_BUDGET_MS: 270000, // 4.5 min

  // ── Proxy services ──────────────────────────────────────────
  // 'auto' — весь пул по порядку; 'firecrawl' / 'scraperapi' — только этот сервис
  PROFILE_SERVICE:   'auto',

  // Пул ключей — единый для обоих сервисов. Порядок массива = порядок
  // обхода, `id` = номер ключа, который пишется в ⚙️ Config и в логи.
  // Номера НЕ переиспользовать: выбывший ключ удалять, новому давать
  // следующий свободный, иначе пометка об остывании сядет на чужой ключ.
  //
  // Firecrawl идёт первым: 1–5 кредитов на страницу против ~12 у
  // ScraperAPI, поэтому дешёвые ключи выбираются раньше дорогих.
  //
  // resetDay — день месяца, когда сервис обновляет кредиты (смотреть в
  // кабинете: Firecrawl «Resets …», ScraperAPI «Plan renews on …»). Нет
  // поля — после «кредиты кончились» ключ отдыхает сутки и пробует снова.
  get PROXY_KEYS() { return WT_SECRETS.PROXY_KEYS; },   // wt_secrets.gs

  // Profile fetch batching — GAS hard limit is 6 min per execution.
  // 20 players × ~10s avg (Firecrawl + delay) = ~200s — safe margin.
  // Profile fetch runs once per cycle — see runProfileFetch isCycleShift gate.
  PROF_BATCH_SIZE:   20,
  PROFILE_FAILURE_PAUSE_MS: 30 * 60000,
  PROFILE_FAILURE_MAX_PAUSE_MS: 4 * 3600000,

  // ── Replay API — Signal 2 for last_seen, also powers Player Detail battle counts ──
  // Requires manually-refreshed cookies (session expires after days/weeks),
  // they live in wt_secrets.gs. If empty, Signal 2 and Player Detail battle
  // counts silently degrade to "—" / total-activity-only — nothing breaks.
  get GAIJIN_COOKIES() { return WT_SECRETS.GAIJIN_COOKIES; },

  // Replay API is lightweight (no Firecrawl waitFor) — larger batch is safe
  // for the LIGHT pass (1 request/player). The FULL pass (daily, with
  // catch-up pagination) does up to REPLAY_MAX_PAGES requests/player,
  // so it needs a smaller batch to stay within the 6-min execution limit.
  LASTSEEN_BATCH_SIZE:      30,
  LASTSEEN_FULL_BATCH_SIZE: 15,
  // Предохранитель от бесконечного листания, а НЕ способ уложиться в лимит
  // GAS: малый предел одинаково бьёт по тем, кому нужны две страницы, и по
  // новичку, которому нужно двадцать. Сколько копать на самом деле, решает
  // метка RSEEN_ (или цикл вступления у новичка), а время ограничивает
  // REPLAY_BATCH_BUDGET_MS.
  REPLAY_MAX_PAGES:         20,  // ~400 реплеев на игрока, API отдаёт ~37 страниц
  REPLAY_BATCH_BUDGET_MS:   240000, // 4 мин из шести: остальное на запись и замок
};
