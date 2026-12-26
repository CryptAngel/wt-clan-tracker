// Discord: связи игроков, значки в Report, кик-лист и отчёты через вебхуки.
// Настройки доступа и публикаций — docs/discord.md.
const DISCORD_VERSION = '4.2.17';

// Секреты не в коде, а в свойствах скрипта: архивы проекта уходят в
// переписку, и токен в .gs уехал бы с ними. Задаются в меню «💬 Discord»:
// «🔑 Токен и вебхук admin-chat» (discordSetSecrets) и «📣 Вебхук полковых».
//   DISCORD_BOT_TOKEN     — токен бота
//   DISCORD_KICK_WEBHOOK  — вебхук admin-chat
//   DISCORD_SQB_WEBHOOK   — вебхук канала полка: ежедневные карточки полковых
//   DISCORD_GUILD_ID      — нужен, только если бот стоит на нескольких серверах
//
// Доступ к API — только через прокси. Discord режет Bot-запросы с
// браузерным User-Agent (40333), а GAS свой User-Agent не отдаёт. Вебхуки
// фильтр не трогает — кик-лист уходит напрямую.
// ═══════════════════════════════════════════════════════════════

const DISCORD = {
  API: 'https://discord.com/api/v10',
  UA:  'DiscordBot (https://github.com/14flm/tracker, 3.2.14)',
  SHEET: 'D',
  // Пусто намеренно: замер 17.09 показал, что роль «Друзья - Friends»
  // носят и игроки клана (5 из 18), исключение отбрасывало своих.
  EXCLUDED_ROLES: [],
  PAGE_SIZE: 1000,
  MAX_PAGES: 10,
  ROLES_EVERY_H: 24,
  RELAY_BUDGET_MS: 200000,  // ScraperAPI на отказе ждёт ~55 с на ключ
  RELAY_SKIP_H:  6,     // ключ, не довёзший до Discord, — в конец очереди Discord
  RELAY_PROP:    'DISCORD_RELAY',
  STALE_H:       13,    // два пропущенных скана — Report показывает баннер
  NICK_MAX:      16,    // предельная длина ника War Thunder (правило Gaijin)
  // Имя без декора по краям («🦊 Ник», «⭐Ник⭐») — форма по правилу, только
  // если остаток не короче: короткий ник («Ян 🔥») слишком легко совпадает
  // с чужим именем, там остаётся found с ⚠️.
  DECOR_MIN:     5,
  // Системные хвосты ника: «#N» (Tank#5, Renamed#NNNN) и консольные
  // «@psn» / «@live». Игрок их не вводит, на сервере пишет ник без них. Но
  // ник без хвоста в игре — другой аккаунт, поэтому совпадение без хвоста,
  // даже по правилу сервера, — только подсказка офицеру (DISCORD_RANK.hint).
  // Связь — по нику целиком, с хвостом.
  NICK_TAIL:     /#\d+$|@(psn|live)$/i,
  // Окно кик-листа до полуночи границы: почасовой триггер GAS срабатывает
  // в любую минуту часа, «23:xx» может досчитать уже в чужом цикле.
  KICK_FROM_MIN: 180,
  KICK_TO_MIN:   30,
  NEWCOMER_WARN: 5,     // столько «новичков без боёв» — скорее протухли куки
  MSG_LIMIT:     1900,  // у Discord 2000, запас на склейку
  BADGE: { ok: '💬', mismatch: '⚠️', left: '🚪', ambiguous: '❓', none: '✖', notclan: '·' },
  ICON_DEFAULT: '#5865F2',
  // Эталонная ячейка со значком: из неё колонка заполняется копированием,
  // а не поячеечной вставкой (поячеечные записи уже стоили нам тайм-аута
  // Sheets на пересчёте, см. knowledge.md §8, п. 5).
  ICON_CELL: { sheet: 'D', row: 1, col: 14 },
};

// Сила улики «этот участник — этот игрок». rule — имя по правилу сервера
// («Ник», «Ник (Имя)», «(Имя) Ник»); found — ник стоит внутри имени, но имя
// не по правилу («-Nick_42- 野呂»): связь есть, статус mismatch, чтобы
// ложное совпадение было видно, а не тихо; manual — связь офицера в листе D.
// hint — имя указывает на ник без системного хвоста: связи нет, строка D
// готова для офицера, в admin-chat — сообщение (discordPostHints_).
const DISCORD_RANK = { hint: 1, found: 2, rule: 3, manual: 4 };

// Значок Discord как PNG 32×32 в base64, по одному на цвет: перекрасить
// картинку в GAS нечем, графики в нём нет. Круг — цвет, знак — белый.
//
// Почему не ссылка и не SVG. Формула IMAGE() не принимает ни data:-строку
// (проверено 17.09: «parameter 1 value … is not a valid URL»), ни SVG, ни
// адреса с drive.google.com. А вот значение-картинка Apps Script
// (newCellImage + setSourceUrl) data:-строку принимает — на этом всё и
// держится. Предел ячейки 50 000 символов, тут ~1800.
const DISCORD_ICON_PNG = {
  '#5865F2':  // фирменный Discord
    'iVBORw0KGgoAAAANSUhEUgAAACAAAAAgCAYAAABzenr0AAAHcElEQVR42u1XaWxcVxX+znlv3ixeZuzxEm9x4saJnJKQpS42' +
    'aZuQpSRNSCoEQmIRAopIEUsCP5BI+QMilF8lIBWQSqWiAq3SsqREKWRz2oQsTSALCU7cBJzGjh3bsT0eP7957757+PFmxuPY' +
    'QQl/4UpPmnn33XvO+c75zgL8ry/6j5tkQMQHAFjhOMXL31da37hxZbJy+YaieNMjEat8nobojDN0JZ3qOjzQf2pfb/e+46mR' +
    'znHPHZPgDoaIvn8FiE2IVrDCCaqbvaFpwaKv/CBZ3fpx0Qoikr1U8tcQMYgYIEZ/71s/u3z+J9/r6zl4U3njQmRCRN27Ajnh' +
    '8bKWyJK2nd9pbHry255y4CtHMREHp5inntIaAmgRbZpR0zDDuNr50vYLZ77//NhIl5u7885l3A32WXWrk+2rX/xddc0jn3Wc' +
    'YVvEJ2bDBBEBRDM5DERExOz7rtLehFtZ07apsrp9yfDQhb12+nqGiAtQmwGBnPDq2sfKVqx75WQkWtGs3JTNhhX7bwJM+64d' +
    'skpj6dFrZ44e/PSqoVun04VxNQWBXLAkyhdGPrjqxb1FpQ3LPHfMNgqEiwRP1t6pwmbYIzZCStl2tLimsSy5uLmv5/Dv3cyw' +
    'LkSiwAUCM1SEZe3Pfr2mYd0X3cxIXrjvB1gZDFRVEIgI4+PBO62D/WQZobSYYE8EimgBmABmI+QrO11atmApgMt9Nw5eKGQF' +
    'FXqjpmFtxZpN+wY8N+UQm5Gc8GQZ4cNrLLQtM1FVyTh91sOhowphK9hnBjaus9DcZOC9Xh9vHVc4fNTDuC1gCgJURJRhRK39' +
    'e9YkBm4eG52mgGnG8Nj63c/V1K/d5nnjitk0RYBYlLBjexQPzDXuy//nL/l4dpcNLYEQEeWGrFLraudL2052bN2ltQcAyFOp' +
    'ONEcm1W3epvn2YrZNImAjCvYvN7CA3ONvH8LY6HwKVwiwOKFBh5eakKpXFyYlvLGdcPczc9Ei2rN3Ld5BWrrH18KQOdA0Rqo' +
    'rCCsbDchMhlYhYFW+ExRJPt/yxMWQsYkzFprHbISFZWz2uqnKVBR+dAqEc3MYGbAcQQfWmEhHucpwgsFFlpc+J6yCtbXGniw' +
    'xYCrBMwAM7FoV5dXtT48TYHixJz2gBrMRAAxYekiE8wBGjmr/3HFR98tPYWGREBvn8Y/u/0pypoG0N4aQiYzBUEuLZ23JB97' +
    'uR+WVdYgIiACXBeYXcdIlgenmAHXFfzqNReH3vbALPjal6JYvjg4vr/Dw8uvOVAK+MQWC5s3hANTCJjbwIiEqQAxQSicmO4C' +
    'nSUnUUCtmmpCNDxpZm+fYO8BFyKCtA3s2edC+YBtC179g4tMBlAK2PNnDzf7dZZ+QEkJYXY9w/MQZPE7Vl4B1x3uJiIQAUoJ' +
    'kklGNDp5IBYFaqsZwymB4wjmNjAMAgwTaJrDGEsLxtKCxjpGLDJpcSxKqK5iKCUgEgCEjHO7e5oL0iNXT5SVL9oCiNYCLo4R' +
    'DGPSn1WVjKc/F8abhzyUFhM+tiUMYiBsEZ76VBiJEoJSwJNPWIjHCb4GDAJMk1AUJeg8e0SPpa7+bZoCQwOnOxrnfVSLaA0w' +
    'G0YQfMSTAdQy30TLfDOf+3PBWVXB+PLnI1OhzTKCCQhHANGAiGg2I+bt/hOnp7mg98aBc1prBsAGAyMjAXUoi8C4Leg45uFa' +
    't84LCKhVkP0uKvzlHQXXlTw7tAhu9GiEQgARs2MP9gz2n+qdVg09L6XKK5ZE42WLHmV23J4+MkZSggXzTFghwGDChC14/Y0M' +
    'jhxX6Lulcb1Ho7PLx9GTHnbvcTEwpNG2PISyRJA7+gc0fvHrDM7/3YdBvmOGEqFrl3+5vfvd3WcAPdUFWjnoPLfrh/WNG78F' +
    'gXYcX+87KHzmnMLalSFsXBdCLEa4fNXHaEpwsZPAHKDj+0B6XLBgnoFIOEBrz5suDh/1MJISGKw1sWE57tDIu5deeKWwPZvC' +
    'C8OMovXRH29tXvjUTzMTQzYbVkypIA6KY4SwBdweEZhmtkQXJCImQPlAaQnB8yRflk0T0NpNR6LJ4vPv7Nx89uSON7KOnd6Q' +
    'aO1hdLjzfOWstmVFJXMeVMq2TdMIcTY5TTjIW11YB5C9jghwMoEiRjY+fN+1w+FEUV9PxwtnT+z4kafGdJAPZmhIiE1knEF/' +
    'eOjCH2sbH/9INFJVp5RtExuhu3WCM3SG2e+09n1vwgrHYyPDl46c7Nj6mbHRrkzQkum7NKWiQWTATr+XuT3w19+UVSxpKYk3' +
    'LfKV7QRp+s5O+C69oPYVRLxwtDx66+axl08defqTw4Nn7Tv7wRm74hwS46l/OX09h34bCieGklWtmww22fddRQBAhQUaBcVW' +
    'fBHRIavYZCNidl38+RfOHPvmd1PDnZlgNvDvYzDJDhNmqAhVs1ZUtbz/G89U1636KjA5lIjk+E7Z4SSwsPfGn3ZeufD8c7d6' +
    '3x70/QxmsvweR7PJscoMlVBpojlWO3t9a7LqoXUl8aYPhK2K+QKtMs7g5dRo17HB/hMHbl7ffzY9ds1Rno17Gc3+v/4NVsWa' +
    'FCCKDjIAAAAASUVORK5CYII=',

  '#99AAB5':  // серый
    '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',

  '#57F287':  // зелёный
    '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',

  '#ED4245':  // красный
    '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',

  '#FEE75C':  // жёлтый
    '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' +
    'rkJggg==',

  '#23272A':  // тёмный
    'iVBORw0KGgoAAAANSUhEUgAAACAAAAAgCAYAAABzenr0AAAG0ElEQVR42u1XbYxcVRl+3nPu19x7p7uzO7jr7OxurZZ+2G26' +
    'mK2IRGsUY4FUsCJKKpVSPoofBf+YGNQIKGIjVX8IuJuqKEEsbSpVSQwEjBQlVrSxmpQW213abfeTndmdO/frnOOP2Xs729mF' +
    'Fn/qSW7mZO657/Oc53nfc98L/K8POt+FjHEyLHOR42Y/aFmZ9ZquX84YfxcAKYV8JQyD54Kg+nRlZvpPURBUpJTqvyJARFBK' +
    'gXFOtuMuybW03G9a9nUAoJRa8BmAUPVmHp56feJer1I5raRUIAIWeuaN2BmmabXm277mLmr6qlISSqkYAEtEOWe5TH6JSAMx' +
    'TJdev2tyfPRHURiGF6yAbTutF7UXntBN88Mijj3GmAFAO0/HYiVlzDXN8n1v/9iZM5v8qld+cwKzUmVsJ9dW6HxJ0/hSKYRH' +
    'jNlvJcGklJ6maXYQBn8dHT65zq9WZxJrk8Hnk72tUPytruuXSDkXXCkFKWWd33PAIKUEEaX3iEgXQniGbnQbprm0WvH2CSFk' +
    '/b7nEGBEaL2obbvjurcIITzGmE1EiOO4tphzdBaLIMYwVSqBAAghEMcx2tvakGvJoTw9kxJljCUkZkzT6gXUkapX+Qeg5rfA' +
    'dtx8obN7TEjhM2IWgDT45s9uwvr1H0NXZxG/f+ZZ/Gr3HmQyFuI4Bucabv7cjejtXYMjrxzFvn2/xhNP7kG5XAZjLEnQmIiM' +
    'U4PHm6tVr9RAgIjQ3tG103Gzdyol4yThXNfFoz8ZwOqengvy/4UDL2LL1tsgpAQRAKVCxrlRKk3dOXr61A+SsmR13tuO66bg' +
    'jDF4nodbt27B6p6eOYmTSFx/nXv/8vdfho9e8RFEYQhGBBAZUkrpOu7dmqan1cTq5O9NapmIIKRER0cHNl577WziUZpstZOR' +
    'zbnq7yXzbbffCt3U6xyHZJznLTtTbCBgmtY6pRSrxWaozMzguo0bkc/nUwClVJJYDTsmIjDG5syXvnMJLrv0UgRBkMRgAKRl' +
    '2WsbCOim8b6zxVAL8KF1HwDnbLa8asq89JeDGBwamkOCiHD8xHEcPvyvtASVUtB0HVdfuR6e59Vvgum6vqaBACPemUgbBAGW' +
    'LbsY7e3tKUAQBPjmvfdh801bcNWGa/Dsc8+nYI89/ktsuOaT+MSnrscj/f1QdWq9e+VK2Bl7jj2c8UYLAEr9D6MIi7u7kc26' +
    'KYFjr76KXbt+BqWAqakS+vsHEEURyuVpPPj9H6LieYjjGD/u34UTJ06kO87lcli+fDnCMEz/m3P2JBMhxWACFkUROgpvh2Of' +
    'PYEXZbNYvOQdGB8fQ8XzsGLlSmiaBsPQsHrVKpRKJUxOTmLFsmXIum5qTzbroru7C2EYporFMh5M4qblEAX+n03T+vjs+50t' +
    'amqCruupn52dndjxnW/h0Z8/hpaWFmz/wh0gIlhWBvfd8w3k860IowjbbrsF+XweQghwzmEYBrJZp/4Il3EY/a2BQBD4z2cJ' +
    'slaKkmma1nC2r+3rw9q+vrTMhBAAgEKhgB0P3H9OA3O2IhzHgazNJUCa73sHGyyoViqHoBQDFOOajrGx8TklVyqVsXvPXhw+' +
    '/M8UgHMOznlK8I8vvIjf/O5p+L6fgkspcfToMRiGASUlEyI+5Verww0KhFFQ9SqVB2w3+xXXccKnntpvWKaBL9+1HVk3C8ex' +
    'UezowI7v7YSQEu+5ZA2am5oRC4Gh117DoUOH0NXVhS99/g6YpgkiwuDQEL6740EcfPllWKbhK8Cani59PY6ieP6Xke3kCp2L' +
    'JxWUH8exQUSsWCzihk9fj603bcaRo8fwmU03Ymx8HK7jpDLHcYxyuYze3jX46UA/XNfFI/0D2P3kHoyNj4NzLmtrUT419O+O' +
    'wPe9eQkwIuTbC7c3NeceEkJ4RGSHYQTGCLlcDqZpYmRkBIauIxYilZmIwDlHGIZobW1FEAQol2sNkK7rkFLOaJruTk6MbZgY' +
    'PbN/gY6IACjohmG0dxT3mmbmKimlxxiz6xuR+Wr53MYkWTebAx7n3PYqlYHR4ZPbovis/Au2ZFbGXtReKB7QDWNVXOsH7bfW' +
    'kUmfc80OQ/8PI8Mnrwx833vTlqzWhERBEPiPm6a1wjDNHimEP5vp7LybUiUjTdMyvu/9YvT08A0132sq1w++YIQo8j2vspdz' +
    'PmHa9tVUA0/kU/N01BKASNpyIq6VpyZuHhs5c08UBsF84Of3YcIYrIz9tuaWlrttJ/vF2smIxmBEKUR1evrbU1OTO6teZbwm' +
    '9/zgF/hpxkg3TNt2s32WaV2hGfp7Na5dDKViIeSRMAoO+NXqM15l+u9xFPn1b7//jzca/wF6TlOnlwdTmAAAAABJRU5ErkJg' +
    'gg==',

  '#FFFFFF':  // белый
    'iVBORw0KGgoAAAANSUhEUgAAACAAAAAgCAYAAABzenr0AAADLUlEQVR42uVXz0sbQRSe2SRqNtHmh/ZQWkXyYy/+aCNJjCk2' +
    'CpUELYLXggdPvVno3yD0IBR6qVDIJZeol1KLDSLEgE1yCDRQDTYhgpCD2MWiZUljMvN6mhCyRqMmltLvuDs73zfvvX3vG4T+' +
    'd+CLXioUCkQIQQghpNPp8MDAQMf09PQTp9PpM5vNj41GoxkAqCiK6b29vXAsFvu8trYWS6VS0unpKVTvcSUolUqEEEIGgwHP' +
    'zs6aksnkCtSJ7e3tdzMzM/e0Wi2u3OvK5H19fW2hUGiBbUwIKVJKCaWUVJOy54SQInu2vLz8UhCEliuJUCgUCCGEJiYmjJlM' +
    'ZhMA4OzsTKrc+DIQQorFYjEPALC7u/vR7XZ3IIQQx3H1kY+NjelFUUwzcrgm2Le5XC7hdDq1lRwyMHX9/f1t+/v7kZuSV4tI' +
    'JpMrJpNJhTGuHQmNRoNWV1dfNYqcoVAo/AIAWFpaeq5SqRDG5/x8GGPk9Xo7AQBY/hoFSikplUoFAIDR0dE7556e53kUDoff' +
    'sCKCBoMJCAaD8yqVSi7AZrPxzSKvjIQkST96e3vL/2S5Gnw+3yMAoM1suwBAeZ7vHBkZuS8T4HA4PBhjDmPMNa3vY8wBAHW5' +
    'XA6ZAIvF4mKLmjp8MOYsFstDmQC9Xv/gtiagwWCQp6DZ+a+FsoDj4+OD2yIVRfFAJiCTycRvIxIAQNPp9FeZgHg8vgUAtJkC' +
    'AIBijLloNJqQvRwcHFSzZtHMRnRycpLr6emRmwO1Wo02NjZeV7bNRoLNF7/fP1fTnIyPj+vZ4kZGgrmlfD7/c2hoiK+ZI57n' +
    'USAQeNGscby4uPiMTd6ahsRqtbakUqlPjTYksVjsfXd3t/JCQ8Jy43a7Ow4PD7/dRASllLBvs9nsls1m4y+0ZNW+0OPx6HZ2' +
    'dj6wmriuKU0kEgG73a6pi7w6EoIgtASDwfl6bTkhpFgp1O/3z7HZf+27gUajQZOTk3cjkcjbeiMQCoUWvF5vZ2trK7rs5HVf' +
    'zdrb27EgCPzU1JR9eHj4qclkcnZ1dVkppaWjo6Pv6XT6SzQa3VxfX09ms9nfkiSVi5vSvzLn/hH8Ad7hTSlVp973AAAAAElF' +
    'TkSuQmCC',
};

// Колонки листа D. Правило knowledge.md §3: только дописывать в конец.
const D_SCHEMA = ['discord_id', 'name', 'username', 'roles', 'joined_at', 'first_seen',
                  'left_at', 'wt_uid', 'nick', 'link', 'status', 'note'];
const DC = D_SCHEMA.reduce(function (m, k, i) { m[k.toUpperCase()] = i; return m; }, {});

const DKEY = {
  GUILD:       'discord_guild_id',
  ROLES:       'discord_roles_json',
  ROLES_AT:    'discord_roles_at',
  SCAN_AT:     'discord_last_scan_utc',
  SCAN_STATUS: 'discord_scan_status',
  MEMBERS:     'discord_members_count',
  KICK_POSTED: 'discord_kick_posted_cycle',
  NOTIFY:      'discord_notify_changes',
  EVERY_H:     'discord_scan_every_h',
  DEAD_HOURS:  'discord_dead_hours_utc',
  BADGE_COLOR: 'discord_badge_color',
};

// Параметры в листе Config: [ключ, значение по умолчанию, описание].
// Мёртвые часы по умолчанию (UTC) — 01–02 и 05–11; в UTC+3 это 04–05 и 08–14.
const DISCORD_CONFIG_DEFAULTS = [
  [DKEY.EVERY_H,    1,          'Скан Discord: раз в столько часов (1 — каждый час)'],
  [DKEY.DEAD_HOURS, '1-2,5-11', 'Скан Discord не идёт в эти часы UTC: «1-2,5-11». Кик-лист не затрагивает'],
  [DKEY.NOTIFY,     'нет',      'да — слать в admin-chat: ушёл / вернулся / связан (только игроки клана)'],
  [DKEY.BADGE_COLOR, DISCORD.ICON_DEFAULT, 'Цвет значка Discord в колонке D. Доступны: ' + Object.keys(DISCORD_ICON_PNG).join(' ')],
];
const DISCORD_KICK_CACHE = 'DISCORD_KICK_CACHE';

// ── Меню и точки входа ───────────────────────────────────────────

/** Описание модуля для ядра (Code.gs, раздел «Модули»). */
function wtModule_discord() {
  return {
    name: 'discord', title: '💬 Discord', version: DISCORD_VERSION, order: 20,
    postSeasonSchedule: discordSeasonSchedule_,
    notifyAdmins: function (text) { return discordHookSend_('DISCORD_KICK_WEBHOOK', { content: text }); },
    menu: function (ui, diag) { return discordMenuItems_(ui.createMenu('💬 Discord'), diag); },
    installTriggers: discordInstallTrigger_,
    configActions: function (withLock) {
      return [
        { key: 'act_kick_list', label: '📣 Отправить кик-лист сейчас',
          run: function () {
            return withLock(function () {
              const r = discordPostKickList_(SpreadsheetApp.getActiveSpreadsheet(), new Date(), true);
              return r.ok ? '✅ отправлено: ' + r.count + ' кандидатов' : '❌ ' + r.reason;
            });
          } },
        { key: 'act_discord_scan', label: '💬 Скан Discord сейчас',
          run: function () {
            return withLock(function () {
              const ss = SpreadsheetApp.getActiveSpreadsheet();
              discordEnsureConfig_(ss);
              const r = discordScanCore_(ss, new Date());
              return r.ok ? '✅ ' + discordScanSummary_(r).split('\n')[0] : '❌ ' + r.reason;
            });
          } },
      ];
    },
    systemSheets: [],
    propPrefixes: ['DISCORD_'],
  };
}

// sub — подменю «Discord», diag — «Диагностика» (из wtModule_discord).
// Пункта «включить автоскан» в меню нет: триггер ставит «Пересоздать
// триггеры», discordInstallTrigger — для запуска из редактора.
function discordMenuItems_(sub, diag) {
  sub.addItem('💬 Скан сейчас', 'discordScanNow')
     .addItem('📣 Отправить кик-лист сейчас', 'discordPostKickListNow')
     .addItem('ℹ️ Статус', 'reportDiscordStatus')
     .addSeparator()
     .addItem('🔑 Токен и вебхук admin-chat', 'discordSetSecrets')
     .addItem('📣 Вебхук полковых', 'discordSetSqbWebhook');
  if (diag) {
    diag.addItem('🖼 Discord: значок', 'testDiscordIcon')
        .addItem('🔌 Discord: замер прокси', 'probeDiscordProxy')
        .addItem('👥 Discord: замер сопоставления', 'dryRunDiscordMatch');
  }
  return sub;
}

/** Цель почасового триггера: скан раз в SCAN_EVERY_H и кик-лист в окне. */
function runDiscordHourly() {
  return wtPerfRun_('runDiscordHourly', runDiscordHourlyMeasured_);
}

function runDiscordHourlyMeasured_() {
  // Триггер мог остаться от прежней установки: выключенный модуль молчит.
  if (!wtModuleOn_('discord')) { wtPerfFields_({ outcome: 'disabled' }); log_('discord: модуль выключен (module_discord в Config), час пропущен'); return; }
  // Замок короткий: скан дешёвый, пропуск часа безвреден, а ждать снимок
  // незачем. Ядро скана своего замка не берёт — вложенный releaseLock
  // снял бы этот (так снимок уже терял замок на миграции).
  const lock = LockService.getScriptLock();
  if (!wtPerfSpan_('scriptLock', () => lock.tryLock(5000))) { wtPerfFields_({ outcome: 'lockBusy' }); log_('discord: замок занят, час пропущен'); return; }
  const failed = function (e) { wtPerfFields_({ outcome: 'error' }); log_('runDiscordHourly: ' + e); };
  try {
    const ss  = SpreadsheetApp.getActiveSpreadsheet();
    const now = new Date();
    // Сбой скана или кик-листа не отменяет час другим модулям.
    try {
      discordEnsureConfig_(ss);
      if (discordScanDue_(ss, now)) wtPerfSpan_('discordScan', () => discordScanCore_(ss, now));
      if (discordKickDue_(ss, now)) wtPerfSpan_('discordKickList', () => discordPostKickList_(ss, now, false));
    } catch (e) { failed(e); }
    wtModulesWith_('onDiscordHour').forEach(function (m) {
      try { wtPerfSpan_('discordHourModules', () => m.onDiscordHour(ss, now)); }
      catch (e) { log_(m.name + '.onDiscordHour: ' + e); }
    });
  } catch (e) {
    failed(e);
  } finally {
    wtPerfSpan_('releaseLock', () => lock.releaseLock());
  }
}

/** Скан из меню, с итогом в окне. */
function discordScanNow() {
  const ui   = SpreadsheetApp.getUi();
  const lock = LockService.getScriptLock();
  if (!lock.tryLock(30000)) { ui.alert('⏳ Идёт снимок или проход по реплеям. Повтори через пару минут.'); return; }
  let res;
  try {
    const ss = SpreadsheetApp.getActiveSpreadsheet();
    discordEnsureConfig_(ss);
    res = discordScanCore_(ss, new Date());
  }
  finally { lock.releaseLock(); }
  ui.alert('💬 Скан Discord', res.ok ? discordScanSummary_(res) : '❌ ' + res.reason, ui.ButtonSet.OK);
}

/** Кик-лист в admin-chat вне расписания — для проверки вида сообщения. */
function discordPostKickListNow() {
  const ui = SpreadsheetApp.getUi();
  const c  = ui.alert('📣 Кик-лист', 'Отправить текущий кик-лист в admin-chat сейчас?\n' +
                      'Вечерняя автоматическая отправка после этого не отменяется.', ui.ButtonSet.YES_NO);
  if (c !== ui.Button.YES) return;
  const lock = LockService.getScriptLock();
  if (!lock.tryLock(30000)) { ui.alert('⏳ Идёт снимок. Повтори через пару минут.'); return; }
  let res;
  try { res = discordPostKickList_(SpreadsheetApp.getActiveSpreadsheet(), new Date(), true); }
  finally { lock.releaseLock(); }
  ui.alert(res.ok ? '✅ Отправлено: ' + res.count + ' кандидатов, сообщений ' + res.parts
                  : '❌ ' + res.reason);
}

/** Ставит почасовой триггер Discord, не трогая остальные. */
function discordInstallTrigger() {
  discordInstallTrigger_();
  try { SpreadsheetApp.getUi().alert('⏰ Автоскан Discord включён: триггер раз в час.'); }
  catch (e) { /* из редактора окна нет */ }
}

// setupTriggers_ удаляет все триггеры и зовёт это (installTriggers в описании
// модуля), чтобы Discord не выпал.
function discordInstallTrigger_() {
  ScriptApp.getProjectTriggers()
    .filter(function (t) { return t.getHandlerFunction() === 'runDiscordHourly'; })
    .forEach(function (t) { ScriptApp.deleteTrigger(t); });
  ScriptApp.newTrigger('runDiscordHourly').timeBased().everyHours(1).create();
}

// ── Запрос через общую ротацию ───────────────────────────────────

// Discord ходит через тот же пул, что и профили. Прямая улика от прокси
// (кредиты, авторизация) жжёт ключ, как и везде. А запрос, который прокси
// не довёз до Discord, ключ НЕ жжёт: прокси бывает не пускают к Discord,
// а к профилям пускают (25.09: через #2–#7 Discord не отвечал, профили
// читались). Раньше такой отказ считался «мёртвым батчем», и один плохой
// час Discord выжигал пул для всех. Теперь просто пробуем следующий
// живой ключ, не меняя активный. Отказ самого Discord ключу не вина и
// возвращается вызывающему как есть.
//
// Ключ, не довёзший до Discord, так и не довозит часами (28.09: #5 каждый
// час ждал ~60 с и отдавал 500, а следующий ключ отвечал сразу — ~12 мин
// триггеров в сутки). Поэтому помним ключ, через который Discord ответил,
// и начинаем с него, а не довёзший откладываем для Discord на
// RELAY_SKIP_H — в самый конец очереди, запасным. Прямая улика жжёт
// именно этот ключ: первым теперь бывает не активный ключ пула.
//
// Модуль со своим путём к Bot API (поле discordApi) спрашивается первым; отказ
// или сбой — пул: это чтение, повторить его безопасно.
function discordRelay_(token, path) {
  const modules = wtModulesWith_('discordApi');
  for (let i = 0; i < modules.length; i++) {
    try {
      const r = modules[i].discordApi('GET', path, null);
      if (r && r.fromTarget) return r;
    } catch (e) { log_(modules[i].name + '.discordApi: ' + discordErrorText_(e)); }
  }
  const started = Date.now();
  let last = { code: 0, json: null, text: 'нет живых ключей прокси', fromTarget: false };
  const st = discordRelayState_();
  const order = discordRelayOrder_(st);
  for (let i = 0; i < order.length && Date.now() - started < DISCORD.RELAY_BUDGET_MS; i++) {
    const key = order[i];
    if (proxyBurned_(key.id)) continue;
    const r = discordApiViaProxy_(token, path, key);
    if (r.fromTarget) {
      if (st.ok !== key.id || st.skip[key.id]) {
        st.ok = key.id; delete st.skip[key.id];
        discordRelaySave_(st);
      }
      return r;
    }
    last = r;
    const fault = classifyProxyFailure_(key.service, r.proxyCode || r.code, r.text);
    log_('discord: ключ #' + key.id + ' ' + key.service + ' не довёз запрос (' +
         (r.proxyCode || r.code) + ', ' + (fault || 'без улики') + '): ' + String(r.text).slice(0, 120));
    if (fault === 'quota' || fault === 'auth') { proxyBurn_(key.id, fault); continue; }
    st.skip[key.id] = Date.now() + DISCORD.RELAY_SKIP_H * 3600000;
    if (st.ok === key.id) st.ok = null;
    discordRelaySave_(st);
  }
  return last;
}

// { ok: id ключа, через который Discord ответил последним,
//   skip: { id: до какого ms ключ для Discord отложен } }
function discordRelayState_() {
  let st = null;
  try { st = JSON.parse(PropertiesService.getScriptProperties().getProperty(DISCORD.RELAY_PROP) || 'null'); }
  catch (e) { st = null; }
  st = st || {};
  const skip = {}, now = Date.now();
  Object.keys(st.skip || {}).forEach(function (id) { if (st.skip[id] > now) skip[id] = st.skip[id]; });
  return { ok: st.ok != null ? st.ok : null, skip: skip };
}

function discordRelaySave_(st) {
  PropertiesService.getScriptProperties().setProperty(DISCORD.RELAY_PROP, JSON.stringify(st));
}

// Удачный в прошлый раз → остальные по пулу, начиная с активного →
// отложенные (раньше отложен — раньше пробуем).
function discordRelayOrder_(st) {
  const pool = proxyPool_();
  const act = proxyActiveId_();
  const a = Math.max(0, pool.map(function (e) { return e.id; }).indexOf(act));
  const ring = pool.slice(a).concat(pool.slice(0, a));
  const first = ring.filter(function (e) { return e.id === st.ok && !st.skip[e.id]; });
  const rest = ring.filter(function (e) { return e.id !== st.ok && !st.skip[e.id]; });
  const later = ring.filter(function (e) { return st.skip[e.id]; })
    .sort(function (x, y) { return st.skip[x.id] - st.skip[y.id]; });
  return first.concat(rest, later);
}

function discordToken_() {
  return PropertiesService.getScriptProperties().getProperty('DISCORD_BOT_TOKEN');
}

// ID сервера: из свойства, из Config или один запрос (и запомнить).
function discordGuildId_(ss, token) {
  const fixed = PropertiesService.getScriptProperties().getProperty('DISCORD_GUILD_ID');
  if (fixed) return { id: fixed };
  const cached = getConfig_(ss, DKEY.GUILD);
  if (cached) return { id: cached };
  const r = discordRelay_(token, '/users/@me/guilds');
  if (r.code !== 200 || !Array.isArray(r.json)) return { error: r };
  if (r.json.length !== 1) {
    return { error: { code: 0, json: null, text: 'бот на ' + r.json.length +
      ' серверах — задай DISCORD_GUILD_ID: ' + r.json.map(function (g) { return g.id + ' ' + g.name; }).join('; ') } };
  }
  setConfig_(ss, DKEY.GUILD, r.json[0].id);
  return { id: r.json[0].id, name: r.json[0].name };
}

// Имена ролей по ID. Роли меняются редко — кэш в Config на сутки.
function discordRolesMap_(ss, token, guildId, now) {
  const at = Date.parse(getConfig_(ss, DKEY.ROLES_AT) || '') || 0;
  const cached = discordTryJson_(getConfig_(ss, DKEY.ROLES) || '');
  if (cached && now.getTime() - at < DISCORD.ROLES_EVERY_H * 3600000) return cached;
  const r = discordRelay_(token, '/guilds/' + guildId + '/roles');
  if (r.code !== 200 || !Array.isArray(r.json)) return cached || {};
  const byId = {};
  r.json.forEach(function (x) { byId[x.id] = x.name; });
  setConfig_(ss, DKEY.ROLES, JSON.stringify(byId));
  setConfig_(ss, DKEY.ROLES_AT, now.toISOString());
  return byId;
}

// Неполный список опаснее ошибки: ушедшими выглядели бы все, кого не
// дочитали. Поэтому оборванная пагинация — ошибка, а не то, что успели.
function discordFetchMembers_(token, guildId) {
  const all = [];
  let after = '0';
  for (let page = 0; page < DISCORD.MAX_PAGES; page++) {
    const r = discordRelay_(token, '/guilds/' + guildId + '/members?limit=' +
                            DISCORD.PAGE_SIZE + '&after=' + after);
    if (r.code !== 200 || !Array.isArray(r.json)) return { error: r };
    r.json.forEach(function (m) { all.push(m); });
    if (r.json.length < DISCORD.PAGE_SIZE) return { members: all };
    after = r.json[r.json.length - 1].user.id;
  }
  return { error: { code: 0, json: null, text: 'больше ' + DISCORD.MAX_PAGES + ' страниц — не дочитано' } };
}

// ── Скан ─────────────────────────────────────────────────────────

function discordScanDue_(ss, now) {
  if (discordDeadHours_(getConfig_(ss, DKEY.DEAD_HOURS))[now.getUTCHours()]) return false;
  const every = parseFloat(getConfig_(ss, DKEY.EVERY_H)) || 1;
  const at = Date.parse(getConfig_(ss, DKEY.SCAN_AT) || '') || 0;
  // Пять минут допуска: почасовой триггер плавает внутри часа.
  return now.getTime() - at >= every * 3600000 - 5 * 60000;
}

// «1-2,5-11» → { 1:true, 2:true, 5:true, … }. Непонятные куски
// пропускаются: опечатка в Config не должна глушить скан целиком.
function discordDeadHours_(text) {
  const out = {};
  String(text || '').split(',').forEach(function (part) {
    const m = part.trim().match(/^(\d{1,2})(?:\s*-\s*(\d{1,2}))?$/);
    if (!m) return;
    const a = parseInt(m[1], 10), b = m[2] === undefined ? a : parseInt(m[2], 10);
    if (a > 23 || b > 23) return;
    for (let h = a; ; h = (h + 1) % 24) { out[h] = true; if (h === b) break; }
  });
  return out;
}

// Строки параметров появляются в Config сами, с описанием.
function discordEnsureConfig_(ss) {
  const sh = ss.getSheetByName(SHEETS.CONFIG);
  if (!sh) return;
  DISCORD_CONFIG_DEFAULTS.forEach(function (d) {
    if (getConfig_(ss, d[0]) === null) sh.appendRow(d);
  });
}

// Скан без замка — его держит вызывающий. Возвращает итог или { ok:false }.
function discordScanCore_(ss, now) {
  const token = discordToken_();
  if (!token) return discordScanFailed_(ss, now, 'нет DISCORD_BOT_TOKEN');

  const g = discordGuildId_(ss, token);
  if (g.error) return discordScanFailed_(ss, now, 'сервер: ' + discordErrText_(g.error));
  const fetched = discordFetchMembers_(token, g.id);
  if (fetched.error) return discordScanFailed_(ss, now, 'участники: ' + discordErrText_(fetched.error));

  const members = fetched.members.filter(function (m) { return !(m.user && m.user.bot); });
  // Пустой или резко усохший список — сбой источника, а не массовый уход.
  const prev = parseInt(getConfig_(ss, DKEY.MEMBERS) || '0', 10) || 0;
  if (!members.length) return discordScanFailed_(ss, now, 'Discord вернул пустой список');
  if (prev >= 10 && members.length < prev / 2)
    return discordScanFailed_(ss, now, 'участников ' + members.length + ' против ' + prev + ' в прошлый раз');

  const roles  = discordRolesMap_(ss, token, g.id, now);
  const roster = discordRoster_(ss);
  const sheet  = discordSheet_(ss);
  const old    = discordReadRows_(sheet);
  const res    = discordReconcile_(old, members, roles, roster, now);

  discordPostHints_(res);
  discordWriteRows_(sheet, old, res.rows);
  setConfig_(ss, DKEY.SCAN_AT, now.toISOString());
  setConfig_(ss, DKEY.MEMBERS, members.length);
  const wasFailed = String(getConfig_(ss, DKEY.SCAN_STATUS) || '').indexOf('сбой') === 0;
  setConfig_(ss, DKEY.SCAN_STATUS, 'ok');
  if (wasFailed) discordWebhookPost_('✅ Скан Discord снова работает.');

  if (res.events.length && String(getConfig_(ss, DKEY.NOTIFY) || '').toLowerCase() === 'да') {
    discordSendChunks_(['🔔 **Изменения в Discord**'].concat(res.events));
  }
  res.ok = true;
  res.members = members.length;
  log_('discord: скан — ' + discordScanSummary_(res).replace(/\n/g, '; '));
  return res;
}

function discordScanFailed_(ss, now, reason) {
  log_('discord: скан не удался — ' + reason);
  const prevStatus = String(getConfig_(ss, DKEY.SCAN_STATUS) || '');
  setConfig_(ss, DKEY.SCAN_STATUS, 'сбой: ' + reason);
  // Одно сообщение на смену статуса, а не каждые шесть часов.
  if (prevStatus.indexOf('сбой') !== 0) {
    discordWebhookPost_('⚠️ Скан Discord не удался: ' + reason +
                        '\nЛист D не обновлён, значки в Report — с прошлого скана.');
  }
  return { ok: false, reason: reason };
}

// Подсказки — в admin-chat всегда, без discord_notify_changes: это просьба
// решить, а не лента событий. Не ушло — строки не остаются в hint, и
// следующий скан предложит снова.
function discordPostHints_(res) {
  if (!res.hints.length) return;
  const col = function (i) { return String.fromCharCode(65 + i); };
  const lines = ['💡 **Discord: похоже на игрока полка — решает офицер**',
    'Имя на сервере совпадает с ником без системного хвоста (#N, @psn, @live). В игре это ' +
    'другой ник, поэтому сам не связываю. Строка в листе D готова:'];
  res.hints.forEach(function (h) {
    lines.push('• строка ' + h.row + ': «' + discordMd_(h.name) + '» (@' + discordMd_(h.username) + ') → `' + h.nick + '`');
  });
  lines.push('Это он — впишите `manual` в колонку ' + col(DC.LINK) + ' (link). Не он — `manual` и очистите ' +
             col(DC.NICK) + ' (nick): больше не предложу.');
  const sent = discordSendChunks_(lines);
  if (sent.ok) return;
  log_('discord: подсказки офицеру не отправлены — ' + sent.reason);
  res.hints.forEach(function (h) {
    const r = res.rows[h.i];
    r[DC.STATUS] = 'none';
    r[DC.NICK] = '';
    r[DC.NOTE] = 'подсказка ' + h.nick + ' не отправлена, повтор при следующем скане';
  });
  res.counts.hint -= res.hints.length;
  res.counts.none = (res.counts.none || 0) + res.hints.length;
}

function discordErrText_(r) {
  const dc = r.json && r.json.code ? '/' + r.json.code : '';
  return 'HTTP ' + r.code + dc + ' ' + String(r.text || '').slice(0, 120);
}

function discordScanSummary_(res) {
  const c = res.counts || {};
  return 'участников ' + res.members + '\n' +
    'связано ' + ((c.ok || 0) + (c.mismatch || 0)) + ' (имя не совпадает у ' + (c.mismatch || 0) + ')\n' +
    'неоднозначно ' + (c.ambiguous || 0) + ', без пары ' + (c.none || 0) +
    ', на решение офицеру ' + (c.hint || 0) + '\n' +
    'ушли ' + res.leftNow + ', вернулись ' + res.returned + ', новых ' + res.added + '\n' +
    'гостей и других игроков (в D не пишутся): ' + res.guests;
}

// Ростер последнего снимка и UID игроков из Activity Log. UID не меняется
// при переименовании — по нему связь переживает смену ника.
function discordRoster_(ss) {
  const nicks = getLatestNicks_(ss).map(String);
  const inRoster = {};
  nicks.forEach(function (n) { inRoster[n] = true; });
  const uidByNick = {}, nickByUid = {};
  const al = ss.getSheetByName(SHEETS.ACTIVITY_LOG);
  const lr = al.getLastRow();
  if (lr > 1) {
    al.getRange(2, 1, lr - 1, 2).getValues().forEach(function (r) {
      const nick = String(r[AL.NICK]), uid = String(r[AL.ID] || '');
      if (!uid || !inRoster[nick]) return;
      uidByNick[nick] = uid;
      nickByUid[uid] = nick;
    });
  }
  return { nicks: nicks, inRoster: inRoster, uidByNick: uidByNick, nickByUid: nickByUid };
}

// ── Лист D ───────────────────────────────────────────────────────

function discordSheet_(ss) {
  let sh = ss.getSheetByName(DISCORD.SHEET);
  if (!sh) {
    sh = ss.insertSheet(DISCORD.SHEET);
    // Формат @ до первой записи: ID длиннее, чем Sheets хранит числом, а
    // имя вида «29:20» уехало бы во время.
    sh.getRange(1, 1, sh.getMaxRows(), D_SCHEMA.length).setNumberFormat('@');
    sh.getRange(1, 1, 1, D_SCHEMA.length).setValues([D_SCHEMA]).setFontWeight('bold');
    sh.setFrozenRows(1);
  }
  return sh;
}

function discordReadRows_(sh) {
  const lr = sh.getLastRow();
  if (lr < 2) return [];
  return sh.getRange(2, 1, lr - 1, D_SCHEMA.length).getValues()
    .map(function (r) { return r.map(function (v) { return v === null ? '' : String(v); }); });
}

// Строки не удаляются и не переставляются: меняются только те, что
// изменились, новые дописываются в конец. Так правка офицера в соседней
// строке не затирается сканом.
function discordWriteRows_(sh, oldRows, newRows) {
  const n = D_SCHEMA.length;
  for (let i = 0; i < oldRows.length; i++) {
    if (oldRows[i].join('\u0001') !== newRows[i].join('\u0001'))
      sh.getRange(i + 2, 1, 1, n).setValues([newRows[i]]);
  }
  const added = newRows.slice(oldRows.length);
  if (added.length) {
    const start = oldRows.length + 2;
    sh.getRange(start, 1, added.length, n).setNumberFormat('@').setValues(added);
  }
}

// ── Сверка: участники + прошлые связи → новые строки D ──────────

// Однозначность в обе стороны: у участника один игрок, у игрока один
// участник. Ник достаётся сильнейшей улике (discordEvidence_): ручная связь
// главнее автоматики, действующая связь держит ник при равенстве, auto
// липкая. Возвращает и то, что пишет скан, и то, что показывает сухой прогон.
function discordReconcile_(oldRows, members, rolesById, roster, now) {
  const nowIso = now.toISOString();
  const excl = {};
  DISCORD.EXCLUDED_ROLES.forEach(function (n) { excl[n] = true; });
  const index = discordRosterIndex_(roster.nicks);

  const rows = oldRows.map(function (r) { return r.slice(); });
  const rowById = {};
  rows.forEach(function (r, i) { rowById[r[DC.DISCORD_ID]] = i; });

  // Ручная связь без ID: офицер вписал логин Discord, скан допишет ID.
  const pendingByLogin = {};
  rows.forEach(function (r, i) {
    if (!r[DC.DISCORD_ID] && r[DC.USERNAME])
      pendingByLogin[discordLogin_(r[DC.USERNAME])] = i;
  });

  const present = {};
  const events = [];
  const hints = [];
  let added = 0, returned = 0, leftNow = 0, guests = 0;
  const guestNames = [];

  // 1. Поля участника: имя, роли, вход; новые строки; возвращения.
  //    Гости и игроки других игр в D не пишутся — только те, чьё имя
  //    указывает на игрока клана (однозначно или спорно), в том числе
  //    подсказкой офицеру (шаг 6).
  members.forEach(function (m) {
    const u = m.user || {};
    const id = String(u.id);
    present[id] = true;
    let i = rowById[id];
    if (i === undefined && pendingByLogin[discordLogin_(u.username)] !== undefined) {
      i = pendingByLogin[discordLogin_(u.username)];
      rows[i][DC.DISCORD_ID] = id;
      rows[i][DC.FIRST_SEEN] = rows[i][DC.FIRST_SEEN] || nowIso;
      rowById[id] = i;
    }
    if (i === undefined) {
      const hit = discordEvidence_(discordDisplayName_(m), index);
      if (!hit.nick && !hit.why) { guests++; guestNames.push(discordDisplayName_(m)); return; }
      const r = D_SCHEMA.map(function () { return ''; });
      r[DC.DISCORD_ID] = id;
      r[DC.FIRST_SEEN] = nowIso;
      rows.push(r);
      i = rows.length - 1;
      rowById[id] = i;
      added++;
    }
    const r = rows[i];
    if (r[DC.LEFT_AT]) {
      r[DC.LEFT_AT] = '';
      returned++;
      if (r[DC.NICK] && roster.inRoster[r[DC.NICK]])
        events.push('↩️ ' + discordMd_(r[DC.NICK]) + ' вернулся в Discord');
    }
    r[DC.NAME]      = discordDisplayName_(m);
    r[DC.USERNAME]  = u.username || '';
    r[DC.ROLES]     = (m.roles || []).map(function (x) { return rolesById[x] || x; }).join(', ');
    r[DC.JOINED_AT] = m.joined_at || r[DC.JOINED_AT];
    r[DC.NOTE]      = '';
  });

  // 2. Ушедшие с сервера. Строка остаётся — свидетельство и путь назад.
  rows.forEach(function (r) {
    if (!r[DC.DISCORD_ID] || present[r[DC.DISCORD_ID]] || r[DC.LEFT_AT]) return;
    r[DC.LEFT_AT] = nowIso;
    leftNow++;
    if (r[DC.NICK] && roster.inRoster[r[DC.NICK]])
      events.push('🚪 ' + discordMd_(r[DC.NICK]) + ' покинул Discord');
  });

  // 3. Текущий ник связанного игрока — по UID, иначе по сохранённому нику.
  const curNick = function (r) {
    if (r[DC.WT_UID] && roster.nickByUid[r[DC.WT_UID]]) return roster.nickByUid[r[DC.WT_UID]];
    return roster.inRoster[r[DC.NICK]] ? r[DC.NICK] : '';
  };

  // 4. Заявки: каждый присутствующий заявляется на один ник. Ручная строка —
  //    на свой; остальные — на ник, на который указывает имя, с рангом улики;
  //    связанный, чьё имя больше ни на кого не указывает, — на свой ник как
  //    по правилу: связь переживает смену имени в Discord (липкость).
  const ev = {}, bids = {}, holder = {};
  const bid = function (nick, i, rank) { (bids[nick] = bids[nick] || []).push({ i: i, rank: rank }); };
  rows.forEach(function (r, i) {
    if (!present[r[DC.DISCORD_ID]]) return;
    const cn = curNick(r);
    if (r[DC.LINK] === 'manual') { if (cn) bid(cn, i, DISCORD_RANK.manual); return; }
    if (discordHasRole_(r[DC.ROLES], excl)) {
      if (r[DC.LINK] === 'auto') { r[DC.LINK] = ''; r[DC.NICK] = ''; r[DC.WT_UID] = ''; }
      return;
    }
    const e = ev[i] = discordEvidence_(r[DC.NAME], index);
    // Связь по нику без хвоста (4.2.1 для консольных, 4.2.3) — назад в
    // подсказку: иначе липкость держала бы её как по правилу.
    if (r[DC.LINK] === 'auto' && cn && e.nick === cn && e.rank === DISCORD_RANK.hint) {
      r[DC.LINK] = ''; r[DC.NICK] = ''; r[DC.WT_UID] = '';
    }
    const held = r[DC.LINK] === 'auto' ? cn : '';
    if (held) holder[held] = i;
    if (e.why) r[DC.NOTE] = e.why;
    if (e.nick && e.rank > DISCORD_RANK.hint) bid(e.nick, i, e.rank);
    else if (held) bid(held, i, DISCORD_RANK.rule);
  });

  // 5. Ник уходит к сильнейшей заявке. Ручная бьёт всех; действующая связь
  //    держит ник при равенстве. Поэтому связь по вхождению уступает
  //    претенденту по правилу, а связь по правилу и липкая — только ручной.
  //    Равные сильнейшие без действующей связи — спорно, ник ничей.
  const winner = {}, won = {};
  Object.keys(bids).forEach(function (nick) {
    const list = bids[nick];
    const top = Math.max.apply(null, list.map(function (b) { return b.rank; }));
    const best = list.filter(function (b) { return b.rank === top; });
    let w = -1;
    if (top === DISCORD_RANK.manual) w = best[0].i;
    else if (best.some(function (b) { return b.i === holder[nick]; })) w = holder[nick];
    else if (best.length === 1) w = best[0].i;
    if (w >= 0) { winner[nick] = w; won[w] = nick; }
    list.forEach(function (b) {
      if (b.i !== w) rows[b.i][DC.NOTE] = w >= 0 ? 'ник ' + nick + ' уже связан' : 'на ' + nick + ' претендуют ' + best.length;
    });
  });
  // Ничей ник остаётся у прежней связи, если та не ушла к другому нику.
  Object.keys(holder).forEach(function (nick) {
    const i = holder[nick];
    if (winner[nick] === undefined && won[i] === undefined) { winner[nick] = i; won[i] = nick; }
  });

  Object.keys(winner).forEach(function (nick) {
    const i = winner[nick], r = rows[i];
    if (r[DC.LINK] === 'manual') return;
    const before = r[DC.LINK] === 'auto' ? curNick(r) : '';
    if (before === nick) return;
    const h = holder[nick];
    if (h !== undefined && h !== i) {
      events.push('🔀 ' + discordMd_(nick) + ': ' + discordMd_(rows[h][DC.NAME]) + ' → ' + discordMd_(r[DC.NAME]));
    } else if (before) {
      r[DC.NOTE] = 'перепривязан ' + before + ' → ' + nick;
      events.push('🔀 ' + discordMd_(r[DC.NAME]) + ': ' + discordMd_(before) + ' → ' + discordMd_(nick));
    } else {
      events.push('🔗 ' + discordMd_(r[DC.NAME]) + ' ↔ ' + discordMd_(nick) +
                  (ev[i].rank === DISCORD_RANK.found ? ' ⚠️ имя не по правилу' : ''));
    }
    // UID — от нового ника (ниже, в статусе): по старому curNick вернул бы прежний.
    r[DC.LINK] = 'auto'; r[DC.NICK] = nick; r[DC.WT_UID] = '';
  });
  // Auto-связь, чей ник ушёл к более сильной улике.
  rows.forEach(function (r, i) {
    if (r[DC.LINK] !== 'auto' || !present[r[DC.DISCORD_ID]] || won[i] !== undefined) return;
    const cn = curNick(r);
    if (!cn || winner[cn] === undefined) return;
    r[DC.NOTE] = 'ник ' + cn + ' перешёл к ' + rows[winner[cn]][DC.NAME];
    r[DC.LINK] = ''; r[DC.NICK] = ''; r[DC.WT_UID] = '';
  });

  // Ручное подтверждение устанавливает личность независимо от оформления имени.
  const counts = {};
  rows.forEach(function (r, i) {
    const id = r[DC.DISCORD_ID];
    let status;
    const cn = curNick(r);
    if (!id) {
      status = 'none';
      r[DC.NOTE] = 'логин ' + r[DC.USERNAME] + ' не найден на сервере';
    } else if (!present[id]) {
      status = 'left';
    } else if (r[DC.LINK] === 'manual' && !r[DC.NICK]) {
      status = 'none';
      r[DC.NOTE] = 'не сопоставлять (ручное)';
    } else if (r[DC.LINK]) {
      if (cn) {
        r[DC.NICK] = cn;
        r[DC.WT_UID] = roster.uidByNick[cn] || r[DC.WT_UID];
        const e = ev[i] || discordEvidence_(r[DC.NAME], index);
        if (r[DC.LINK] === 'manual' || (e.nick === cn && e.rank === DISCORD_RANK.rule)) {
          status = 'ok';
        } else {
          status = 'mismatch';
          if (!r[DC.NOTE]) r[DC.NOTE] = e.nick === cn
            ? 'ник в имени есть, но не по правилу «Ник (Имя)»' : 'имя в Discord не совпадает с ником';
        }
      } else {
        status = 'notclan';
        r[DC.NOTE] = r[DC.NOTE] || 'игрока нет в ростере';
      }
    } else if (discordHasRole_(r[DC.ROLES], excl)) {
      status = 'excluded';
    } else {
      status = String(r[DC.NOTE]).indexOf('претендуют') >= 0 ? 'ambiguous' : 'none';
      // Подсказка, если ник ничей. Ник уже стоит в строке — офицеру остаётся
      // вписать manual. Сообщение одно: пока строка в hint с тем же ником,
      // повторов нет.
      const e = ev[i] || {};
      if (status === 'none' && e.rank === DISCORD_RANK.hint && winner[e.nick] === undefined) {
        status = 'hint';
        r[DC.NICK] = e.nick;
        r[DC.NOTE] = 'похоже на ' + e.nick + ': это он — link = manual; не он — manual и пустой nick';
        const o = oldRows[i];
        if (!o || o[DC.STATUS] !== 'hint' || o[DC.NICK] !== e.nick) hints.push(i);
      } else if (r[DC.STATUS] === 'hint') {
        r[DC.NICK] = '';
      }
    }
    r[DC.STATUS] = status;
    counts[status] = (counts[status] || 0) + 1;
  });

  return { rows: rows, events: events, counts: counts,
           hints: hints.map(function (i) {
             return { i: i, row: i + 2, name: rows[i][DC.NAME], username: rows[i][DC.USERNAME], nick: rows[i][DC.NICK] };
           }),
           added: added, returned: returned, leftNow: leftNow, guests: guests, guestNames: guestNames };
}

function discordLogin_(s) {
  return String(s || '').trim().replace(/^@/, '').toLowerCase();
}

function discordHasRole_(rolesText, excl) {
  if (!rolesText) return false;
  return String(rolesText).split(', ').some(function (n) { return excl[n]; });
}

// Ростер по нормализованному ключу. Два ника с одним ключом — оба в списке:
// имя, указывающее на такой ключ, спорно, а не молча отдано последнему.
// Ключи ника предельной длины (DISCORD.NICK_MAX) — в cut: такой ник мог быть
// обрезан при создании, и в имени он бывает началом более длинного.
//
// tail — ключи ников с системным хвостом (DISCORD.NICK_TAIL), но без него:
// «Tank#5» → «tank». Замер 30.09: из 9 ников «#N» и 7 консольных в
// ростере связан один — тот, кто подписан на сервере с хвостом.
function discordRosterIndex_(nicks) {
  const byKey = {}, cut = {}, tail = {};
  const add = function (map, k, nick) {
    if (k && (map[k] = map[k] || []).indexOf(nick) < 0) map[k].push(nick);
  };
  nicks.forEach(function (nick) {
    const k = discordKey2_(nick);
    add(byKey, k, nick);
    if (Array.from(String(nick)).length === DISCORD.NICK_MAX) cut[k] = true;
    if (DISCORD.NICK_TAIL.test(nick)) add(tail, discordKey2_(String(nick).replace(DISCORD.NICK_TAIL, '')), nick);
  });
  return { byKey: byKey, cut: cut, tail: tail };
}

// Улика из имени участника: { nick, rank } | { why } | {}. Ранги
// (DISCORD_RANK): rule — имя по правилу сервера (discordCandidates_),
// found — ник стоит внутри имени (discordFindNicks_), hint — то же для ника
// без системного хвоста. Кто это — решает сильнейшая улика; несколько ников
// на ней — спорно.
function discordEvidence_(name, index) {
  name = String(name || '');
  const rank = {};
  const put = function (nick, r) { if ((rank[nick] || 0) < r) rank[nick] = r; };
  const tail = index.tail || {};
  discordCandidates_(name).forEach(function (c) {
    const k = discordKey2_(c);
    (index.byKey[k] || []).forEach(function (n) { put(n, DISCORD_RANK.rule); });
    (tail[k] || []).forEach(function (n) { put(n, DISCORD_RANK.hint); });
  });
  discordFindNicks_(name, index).forEach(function (n) { put(n, DISCORD_RANK.found); });
  discordFindNicks_(name, { byKey: tail, cut: {} }).forEach(function (n) { put(n, DISCORD_RANK.hint); });
  const nicks = Object.keys(rank);
  if (!nicks.length) return {};
  const top = Math.max.apply(null, nicks.map(function (n) { return rank[n]; }));
  const best = nicks.filter(function (n) { return rank[n] === top; });
  return best.length === 1 ? { nick: best[0], rank: top } : { why: 'претендуют сразу на: ' + best.join(', ') };
}

// Ники, стоящие в имени между разделителями: «-Nick_42- 野呂», «Катя Grey».
// Разделитель — край имени или символ, которого в нике не бывает, иначе
// «Wolf_D» нашёлся бы в «Wolf_Dog», а «Tank» — в «Tank#1». Из
// вложенных вхождений берётся длинное: в «Grey Fox 🔥» стоит и «Grey», но
// имя про «Grey Fox». Ник предельной длины справа границы не требует: он
// мог быть обрезан при создании — в ростере «…1995052», в Discord «…19950521».
function discordFindNicks_(name, index) {
  const hay = discordKey2_(discordPlainName_(name)), found = [];
  Object.keys(index.byKey).forEach(function (k) {
    for (let at = hay.indexOf(k); at >= 0; at = hay.indexOf(k, at + 1)) {
      if (discordNickChar_(hay.charAt(at - 1))) continue;
      if (!index.cut[k] && discordNickChar_(hay.charAt(at + k.length))) continue;
      index.byKey[k].forEach(function (nick) { found.push({ nick: nick, a: at, b: at + k.length }); });
    }
  });
  const out = {};
  found.forEach(function (f) {
    const inner = found.some(function (g) { return g.a <= f.a && g.b >= f.b && g.b - g.a > f.b - f.a; });
    if (!inner) out[f.nick] = true;
  });
  return Object.keys(out);
}

// Символ, который бывает в нике. Правило Gaijin: буквы, цифры, «_», «-» и
// пробел в середине. «#» и «@» игрок не вводит, но они приходят системными
// хвостами — «Renamed#NNNN» после принудительной смены, «…@live»/«…@psn» у
// консольных (замер ростера 28.09). Пробел бывает только внутри ника,
// поэтому на краю он разделитель.
function discordNickChar_(ch) {
  return !!ch && /[\p{L}\p{N}_\-#@]/u.test(ch);
}

// Всё, что не бывает в нике, на краях имени: эмодзи, значки, пунктуация.
const DISCORD_EDGE_DECOR = /^[^\p{L}\p{N}_\-#@]+|[^\p{L}\p{N}_\-#@]+$/gu;

// ── Значок в ячейке ──────────────────────────────────────────────

// Цвет из Config; неизвестный — фирменный, с записью в лог: молчаливая
// подмена цвета хуже видимой.
function discordIconColor_(ss) {
  const raw = String(getConfig_(ss, DKEY.BADGE_COLOR) || '').trim().toUpperCase();
  const color = raw.charAt(0) === '#' ? raw : '#' + raw;
  if (DISCORD_ICON_PNG[color]) return color;
  if (raw) log_('discord: цвет значка ' + raw + ' не подготовлен, беру ' + DISCORD.ICON_DEFAULT);
  return DISCORD.ICON_DEFAULT;
}

// Значение-картинка для ячейки: значок Discord нужного цвета.
function discordIconValue_(color) {
  return SpreadsheetApp.newCellImage()
    .setSourceUrl('data:image/png;base64,' + DISCORD_ICON_PNG[color || DISCORD.ICON_DEFAULT])
    .setAltTextTitle('Discord')
    .build();
}

// Эталонная ячейка: картинка собирается один раз, дальше колонка
// заполняется копированием. Цвет хранится рядом, чтобы понять, когда
// эталон пора пересобрать.
function discordIconTemplate_(ss, color) {
  const sh = discordSheet_(ss);
  const c  = DISCORD.ICON_CELL;
  const markCell = sh.getRange(c.row, c.col + 1);
  const cell     = sh.getRange(c.row, c.col);
  if (String(markCell.getValue()) !== color) {
    cell.setValue(discordIconValue_(color));
    markCell.setValue(color);
  }
  return cell;
}

// Ставит значок Discord в ячейки колонки и возвращает, сколько поставил.
// rows — номера строк листа (в любом порядке); соседние строки копируются
// одним вызовом, поэтому на сплошном списке это 1–2 обращения к Sheets,
// а не по одному на игрока.
function discordPaintIcons_(sheet, col, rows, color) {
  if (!rows || !rows.length) return 0;
  const ss   = sheet.getParent();
  const src  = discordIconTemplate_(ss, color || discordIconColor_(ss));
  const sorted = rows.slice().sort(function (a, b) { return a - b; });
  let painted = 0, i = 0;
  while (i < sorted.length) {
    let j = i;
    while (j + 1 < sorted.length && sorted[j + 1] === sorted[j] + 1) j++;
    const start = sorted[i], count = sorted[j] - start + 1;
    // contentsOnly: не тащим за собой формат эталонной ячейки.
    src.copyTo(sheet.getRange(start, col, count, 1), { contentsOnly: true });
    painted += count;
    i = j + 1;
  }
  return painted;
}

/** Проверка механизма: значок в первые строки колонки D листа D. */
function testDiscordIcon() {
  const ss = SpreadsheetApp.getActiveSpreadsheet();
  const sh = discordSheet_(ss);
  const color = discordIconColor_(ss);
  const rows = [2, 3, 4, 6];
  const n = discordPaintIcons_(sh, DC.STATUS + 1, rows, color);
  Logger.log('Цвет: ' + color + ', значков поставлено: ' + n +
             ' (строки ' + rows.join(', ') + ' листа ' + DISCORD.SHEET + ', колонка status)');
  Logger.log('Эталон — ячейка ' + sh.getRange(DISCORD.ICON_CELL.row, DISCORD.ICON_CELL.col).getA1Notation() +
             '. Если картинки видно — механизм рабочий, дальше колонка в Report.');
}

// ── Статусы для Report ───────────────────────────────────────────

// Статус Discord по игроку: { byUid, byNick, scanAt, stale }. Report
// в Discord не ходит — читает лист D, который пишет скан.
function discordBadgeMap_(ss) {
  const sh = ss.getSheetByName(DISCORD.SHEET);
  const out = { byUid: {}, byNick: {}, scanAt: '', stale: true };
  if (!sh) return out;
  const rank = { ok: 5, mismatch: 4, left: 3, notclan: 2 };
  const put = function (map, key, st) {
    if (!key) return;
    if (!map[key] || (rank[st] || 0) > (rank[map[key]] || 0)) map[key] = st;
  };
  discordReadRows_(sh).forEach(function (r) {
    if (!r[DC.LINK] || !r[DC.NICK]) return;
    // Старый скан мог оставить предупреждение о формате уже подтверждённой связи.
    const status = r[DC.LINK] === 'manual' && r[DC.STATUS] === 'mismatch' ? 'ok' : r[DC.STATUS];
    put(out.byUid, r[DC.WT_UID], status);
    put(out.byNick, r[DC.NICK], status);
  });
  out.scanAt = getConfig_(ss, DKEY.SCAN_AT) || '';
  const at = Date.parse(out.scanAt) || 0;
  out.stale = Date.now() - at > DISCORD.STALE_H * 3600000 ||
              String(getConfig_(ss, DKEY.SCAN_STATUS) || '').indexOf('сбой') === 0;
  return out;
}

function discordStatusFor_(map, uid, nick) {
  return (uid && map.byUid[String(uid)]) || map.byNick[nick] || 'none';
}

// Значок для ячейки Report: ok / mismatch / left / none.
function discordBadgeFor_(map, uid, nick) {
  return DISCORD.BADGE[discordStatusFor_(map, uid, nick)] || DISCORD.BADGE.none;
}

// ── Кик-лист ─────────────────────────────────────────────────────

// Вызывается из rebuildReport_: сохраняет ровно тот список, что лёг в
// Report, чтобы сообщение в Discord с ним не расходилось.
function discordStoreKickList_(data) {
  const json = JSON.stringify(data);
  // Предел значения свойства — 9 КБ, и считаются байты: русская буква — два.
  // Хвост отрезается с пометкой; инструкция остаётся целиком.
  const bytes = function (s) { return encodeURIComponent(s).replace(/%[0-9A-F]{2}/g, 'x').length; };
  let out = json;
  if (bytes(json) > 8500) {
    const copy = JSON.parse(json);
    while (bytes(JSON.stringify(copy)) > 8300 && copy.players.length) copy.players.pop();
    copy.truncated = data.players.length - copy.players.length;
    out = JSON.stringify(copy);
  }
  PropertiesService.getScriptProperties().setProperty(DISCORD_KICK_CACHE, out);
}

function discordKickDue_(ss, now) {
  const next = discordNextMidnight_(now);
  const minsLeft = (next.getTime() - now.getTime()) / 60000;
  if (minsLeft > DISCORD.KICK_FROM_MIN || minsLeft < DISCORD.KICK_TO_MIN) return false;
  const boundary = getCycleNumber(new Date(next.getTime() + 60000)) !==
                   getCycleNumber(new Date(next.getTime() - 60000));
  if (!boundary) return false;
  return String(getConfig_(ss, DKEY.KICK_POSTED) || '') !== String(getCycleNumber(now));
}

function discordNextMidnight_(now) {
  return new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate() + 1));
}

function discordPostKickList_(ss, now, manual) {
  const cache = discordTryJson_(PropertiesService.getScriptProperties().getProperty(DISCORD_KICK_CACHE) || '');
  if (!cache) return { ok: false, reason: 'кик-лист ещё не собирался — пересобери Report' };
  const lines = discordKickLines_(ss, cache, now);
  const sent = discordSendChunks_(lines);
  if (!sent.ok) return { ok: false, reason: sent.reason };
  if (!manual) setConfig_(ss, DKEY.KICK_POSTED, getCycleNumber(now));
  log_('discord: кик-лист отправлен — ' + cache.players.length + ' кандидатов' + (manual ? ' (вручную)' : ''));
  return { ok: true, count: cache.players.length, parts: sent.parts };
}

function discordKickLines_(ss, cache, now) {
  const badges = discordBadgeMap_(ss);
  const players = cache.players || [];
  const pct = function (v) { return (v === null || v === undefined || v === '') ? '—' : Math.round(v * 100) + '%'; };
  const cell = function (v) { return (v === null || v === undefined || v === '') ? '—' : v; };
  const lines = [];

  lines.push('🚨 **Кандидаты на кик — цикл ' + cache.cycle + '** · ' + players.length);
  lines.push('Снимок: ' + String(cache.snapTs || '').substring(0, 16) + ' UTC · порог K.эфф ' + pct(cache.threshold));
  if (cache.cycle !== getCycleNumber(now))
    lines.push('⚠️ Report давно не пересобирался — список от цикла ' + cache.cycle + '.');
  if (badges.stale)
    lines.push('⚠️ Данные Discord устарели или скан сбоит — значки могут быть неточны.');
  lines.push('');

  if (!players.length) {
    lines.push('✅ Кандидатов нет.');
    if (cache.note) lines.push(cache.note);
    return lines;
  }
  // Полей guide, dark, sqb нет в кэше, собранном до 4.2.27: строки уходят без них.

  players.forEach(function (p, i) {
    const st = discordStatusFor_(badges, p.uid, p.nick);
    const id = (st === 'ok' || st === 'mismatch') ? discordIdByNick_(ss, p.nick) : '';
    const who = (id ? '<@' + id + '> ' : '') + '`' + String(p.nick).replace(/`/g, 'ʹ') + '`' +
      (p.alt ? ' (alt: ' + discordMd_(p.alt) + ')' : '');
    const why = p.newcomer ? (p.sqbPlays ? '🆕 новичок: обычных боёв нет, полковые есть' : '🆕 новичок без боёв')
              : p.onZeros  ? 'два нуля подряд'
              : 'K.эфф ниже порога';
    lines.push((i + 1) + '. ' + (p.dark ? '🛡️ ' : '') + (DISCORD.BADGE[st] || '') + ' ' + who +
      ' — ' + why + ' · K.эфф ' + pct(p.keff) +
      ' · пр: ' + cell(p.c2) + '/' + cell(p.c1) + '/' + cell(p.c0) +
      (p.sqb ? ' · ' + p.sqb : '') +
      (p.battlesNow ? ' · 🎮 в этом цикле боёв: ' + p.battlesNow : '') +
      (p.pending ? ' · _есть мнимые значения_' : ''));
  });
  if (cache.truncated) lines.push('…и ещё ' + cache.truncated + ' — полный список в Report.');
  const legend = (cache.guide || []).concat(cache.note || []);
  if (legend.length) lines.push('', ...legend);

  const newcomers = players.filter(function (p) { return p.newcomer; }).length;
  lines.push('');
  lines.push(DISCORD.BADGE.ok + ' в Discord · ' + DISCORD.BADGE.mismatch + ' имя не совпадает · ' +
             DISCORD.BADGE.left + ' ушёл · ' + DISCORD.BADGE.none + ' нет в Discord' +
             (players.some(function (p) { return /⚔️/.test(p.sqb || ''); }) ? ' · ⚔️ последние полковые' : ''));
  if (newcomers >= DISCORD.NEWCOMER_WARN)
    lines.push('⚠️ Новичков без боёв: ' + newcomers + ' — возможно, протухли куки Replay.');
  return lines;
}

// Кэш на выполнение: лист D читается один раз на всё сообщение.
var DISCORD_ID_BY_NICK_ = null;
function discordIdByNick_(ss, nick) {
  if (!DISCORD_ID_BY_NICK_) {
    DISCORD_ID_BY_NICK_ = {};
    const sh = ss.getSheetByName(DISCORD.SHEET);
    if (sh) discordReadRows_(sh).forEach(function (r) {
      if (r[DC.LINK] && r[DC.NICK] && !r[DC.LEFT_AT]) DISCORD_ID_BY_NICK_[r[DC.NICK]] = r[DC.DISCORD_ID];
    });
  }
  return DISCORD_ID_BY_NICK_[nick] || '';
}

// Markdown Discord ломается на подчёркиваниях в никах (например, «_nick_»).
function discordMd_(s) {
  return String(s).replace(/([\\*_~`|>])/g, '\\$1');
}

// ── Вебхук ───────────────────────────────────────────────────────

function discordSendChunks_(lines) {
  const parts = [];
  let cur = '';
  lines.forEach(function (l) {
    if (cur && (cur.length + l.length + 1) > DISCORD.MSG_LIMIT) { parts.push(cur); cur = ''; }
    cur += (cur ? '\n' : '') + l;
  });
  if (cur) parts.push(cur);
  for (let i = 0; i < parts.length; i++) {
    const r = discordWebhookPost_(parts[i]);
    if (!r.ok) return { ok: false, reason: 'часть ' + (i + 1) + '/' + parts.length + ': ' + r.reason };
    if (i < parts.length - 1) Utilities.sleep(1000);
  }
  return { ok: true, parts: parts.length };
}

// Вебхук — напрямую из GAS: фильтр Discord режет только Bot-запросы.
// 429 бывает двух видов: обычный лимит (JSON с retry_after) и 1015 от
// Cloudflare на общих адресах Google (текст). Оба лечатся паузой.
function discordWebhookPost_(content) {
  return discordWebhookSendPayload_({ content: content });
}

// Сетевая ошибка Google приводит адрес целиком, а в нём — ключ к каналу
// (вебхук) или к прокси: в журнал и в окна они попадать не должны.
function discordErrorText_(e) { return String(e).replace(/(\/webhooks\/)\d+\/[^\s\/?"')]+/g, '$1…').replace(/(api_key=)[^\s&"')]+/g, '$1…'); }

// Единственный выход сообщений вебхука наружу. Сначала их может забрать модуль
// (поле deliver) — один раз, до повторов: повторяет он сам. Иначе запрос идёт
// напрямую. q — { hook, url, msgId, body, files, tries, stop1015 }. Возвращает
// { own: ответ модуля } или { code, text } последней попытки.
function discordWebhookCall_(q) {
  const body = q.body, files = q.files || [];
  body.allowed_mentions = { parse: [] };   // упоминания кликабельны, но никого не пингуют
  const target = q.msgId ? q.url + '/messages/' + q.msgId : q.url + '?wait=true';
  const req = { method: q.msgId ? 'patch' : 'post', muteHttpExceptions: true };
  if (files.length) {
    body.attachments = files.map(function (f, i) { return { id: i, filename: f.name }; });
    if (q.msgId && body.content == null) body.content = '';   // правка: прежняя подпись иначе остаётся
    req.payload = { payload_json: JSON.stringify(body) };
    files.forEach(function (f, i) { req.payload['files[' + i + ']'] = f.blob.setName(f.name); });
  } else {
    req.contentType = 'application/json';
    req.payload = JSON.stringify(body);
  }
  const own = discordDeliver_({ hook: q.hook, url: q.url, msgId: q.msgId ? String(q.msgId) : '', method: req.method, body: body, files: files });
  if (own) return { own: own };

  let code = 0, text = '';
  for (let attempt = 0; attempt < q.tries; attempt++) {
    try {
      const resp = UrlFetchApp.fetch(target, req);
      code = resp.getResponseCode(); text = resp.getContentText();
    } catch (e) { code = 0; text = discordErrorText_(e); }
    if (code !== 429 && code !== 0) break;
    if (q.stop1015 && code === 429 && /1015/.test(text)) break;
    if (q.tries === 1) break;
    const j = discordTryJson_(text);
    Utilities.sleep(Math.min(j && j.retry_after ? Math.ceil(j.retry_after * 1000) + 250 : 1500 * (attempt + 1), 8000));
  }
  return { code: code, text: text };
}

// Ответ первого модуля, взявшего сообщение, или null — отправлять самим.
function discordDeliver_(req) {
  const modules = wtModulesWith_('deliver');
  for (let i = 0; i < modules.length; i++) {
    let r;
    try { r = modules[i].deliver(req); }
    catch (e) { r = { ok: false, retry: true, reason: discordErrorText_(e) }; }
    if (!r) continue;
    if (r.ok) return Object.assign({}, r, { id: r.id ? String(r.id) : req.msgId });
    // Новое сообщение модуль мог успеть отправить, второй путь дал бы дубль.
    // Повтор правки дубля не даёт, поэтому она идёт обычным путём.
    const again = req.method === 'patch';
    log_('discord: доставка (' + modules[i].name + ') — ' + r.reason + (again ? '; правка идёт обычным путём' : ''));
    return again ? null : Object.assign({}, r);
  }
  return null;
}

function discordHttpOk_(code) { return code >= 200 && code < 300; }

// Тело целиком — для карточек (embeds).
function discordWebhookSendPayload_(body, hookKey) {
  const key = hookKey || 'DISCORD_KICK_WEBHOOK';
  const url = PropertiesService.getScriptProperties().getProperty(key);
  if (!url) return { ok: false, reason: 'нет ' + key };
  const r = discordWebhookCall_({ hook: key, url: url, body: body, tries: 3 });
  if (r.own) return r.own;
  if (discordHttpOk_(r.code)) {
    // ?wait=true заставляет Discord вернуть само сообщение — его id
    // нужен, чтобы потом переписать отчёт на месте.
    const m = discordTryJson_(r.text);
    return { ok: true, id: (m && m.id) ? String(m.id) : '' };
  }
  log_('discord: вебхук HTTP ' + r.code + ' ' + String(r.text).slice(0, 150));
  return { ok: false, reason: 'вебхук HTTP ' + r.code + ' ' + String(r.text).slice(0, 100) };
}

// Переписывает сообщение вебхука по его id.
function discordWebhookEdit_(messageId, body, hookKey) {
  const key = hookKey || 'DISCORD_KICK_WEBHOOK';
  const url = PropertiesService.getScriptProperties().getProperty(key);
  if (!url || !messageId) return { ok: false, reason: 'нет вебхука или id сообщения' };
  const r = discordWebhookCall_({ hook: key, url: url, msgId: messageId, body: body, tries: 1 });
  if (r.own) return r.own;
  if (discordHttpOk_(r.code)) return { ok: true, id: messageId };
  if (r.code === 0) return { ok: false, reason: r.text };
  log_('discord: правка сообщения HTTP ' + r.code + ' ' + r.text.slice(0, 150));
  return { ok: false, reason: 'правка HTTP ' + r.code };
}

// Общая отправка вебхуком для модулей: hook — имя свойства с адресом или сам
// адрес https://. opts.msgId — переписать это сообщение; opts.file —
// { name, text, type } вложением (multipart); opts.files — [{ name, blob }],
// несколько вложений, в том числе картинки. allowed_mentions — как везде.
// 1015 (Cloudflare закрыл общий адрес Google) в этом выполнении не лечится:
// возвращается retry — повторить следующим запуском, с другого адреса.
// Возвращает { ok, id, retry, reason }.
function discordHookSend_(hook, body, opts) {
  opts = opts || {};
  const url = /^https:\/\//.test(String(hook || '')) ? String(hook)
    : PropertiesService.getScriptProperties().getProperty(hook || 'DISCORD_KICK_WEBHOOK');
  if (!url) return { ok: false, fatal: true, reason: 'нет ' + (hook || 'DISCORD_KICK_WEBHOOK') };
  const files = opts.files && opts.files.length ? opts.files
    : opts.file ? [{ name: opts.file.name, blob: Utilities.newBlob(opts.file.text, opts.file.type || 'text/plain', opts.file.name) }] : [];
  const r = discordWebhookCall_({ hook: hook || 'DISCORD_KICK_WEBHOOK', url: url, msgId: opts.msgId, body: body, files: files, tries: 3, stop1015: true });
  if (r.own) return r.own;
  if (discordHttpOk_(r.code)) {
    const m = discordTryJson_(r.text);
    return { ok: true, id: (m && m.id) ? String(m.id) : (opts.msgId || '') };
  }
  if (r.code === 429 && /1015/.test(r.text)) return { ok: false, retry: true, reason: 'вебхук 429 / 1015 (Cloudflare)' };
  log_('discord: вебхук HTTP ' + r.code + ' ' + String(r.text).slice(0, 150));
  return { ok: false, retry: r.code === 429 || r.code === 0, reason: 'вебхук HTTP ' + r.code + ' ' + String(r.text).slice(0, 100) };
}

// ── Статус ───────────────────────────────────────────────────────

// Сохранённый ID связывает повторы и исправления с одним сезонным объявлением.
function discordSeasonSchedule_(schedule, hook, now) {
  const props = PropertiesService.getScriptProperties(), target = wtSqbScheduleTarget_(now);
  const today = new Date(now.getTime() + 3 * 3600000).toISOString().slice(0, 10);
  const first = new Date(wtSqbSeasonRange_(target).from).toISOString().slice(0, 10);
  const lock = LockService.getScriptLock(), owned = !lock.hasLock();
  if (owned && !lock.tryLock(1000)) return { ok: false, reason: 'занято' };
  try {
    let all;
    try { all = JSON.parse(props.getProperty('DISCORD_SEASON_SCHEDULE') || '{}'); } catch (e) { all = {}; }
    const state = all[target] || {};
    // Установка посреди сезона не рассылает старые объявления. Неудача первого дня остаётся в очереди.
    if (today === first) state.pending = true;
    if (!state.id && !state.pending) return { ok: false, reason: 'не первый день сезона' };
    all[target] = state;
    Object.keys(all).sort().slice(0, -3).forEach(function (k) { delete all[k]; });
    props.setProperty('DISCORD_SEASON_SCHEDULE', JSON.stringify(all));
    if (!schedule || schedule.season !== target) return { ok: false, retry: true, reason: 'ожидается расписание ' + target };
    const signature = JSON.stringify([schedule.from, schedule.to, schedule.weeks]);
    if (state.id && state.signature === signature) return { ok: true, id: state.id, unchanged: true };
    if (state.tried && now.getTime() - state.tried < CONFIG.SQB_BR_RETRY_HOURS * 3600000) return { ok: false, retry: true, reason: 'ожидается повтор отправки' };
    state.tried = now.getTime();
    props.setProperty('DISCORD_SEASON_SCHEDULE', JSON.stringify(all));
    const date = function (s) { return s.slice(8, 10) + '.' + s.slice(5, 7) + '.' + s.slice(0, 4); };
    const embed = {
      title: '🏆 SQUADRON BATTLES SEASON', color: 0xD4AF37,
      description: '**SEASON DURATION**\n`' + date(schedule.from) + ' — ' + date(schedule.to) +
        '`\nНачало сезона: 17:00 МСК. Утренние бои первого дня — предыдущий сезон.\n\n**📋 WEEKLY BR ROTATION**',
      fields: schedule.weeks.map(function (w, i) {
        return { name: 'WEEK ' + ('0' + (i + 1)).slice(-2),
          value: '**' + Number(w.br).toFixed(1) + ' BR**\n`' + w.from.slice(8, 10) + '.' + w.from.slice(5, 7) + ' — ' +
            w.to.slice(8, 10) + '.' + w.to.slice(5, 7) + '`', inline: true };
      }), footer: { text: 'SQUADRON BATTLES • SEASON SCHEDULE' }
    };
    const r = discordHookSend_(state.hook || hook, { embeds: [embed] }, { msgId: state.id || '' });
    if (r.ok) { state.id = r.id || state.id; state.hook = state.hook || hook; state.signature = signature; state.pending = false; }
    props.setProperty('DISCORD_SEASON_SCHEDULE', JSON.stringify(all));
    log_('discord: расписание ' + target + ' — ' + (r.ok ? 'опубликовано/обновлено ' + state.id : r.reason));
    return r;
  } finally { if (owned) lock.releaseLock(); }
}

/** Сводка: последний скан, статус, число связей по статусам. */
function reportDiscordStatus() {
  const ss = SpreadsheetApp.getActiveSpreadsheet();
  const sh = ss.getSheetByName(DISCORD.SHEET);
  const counts = {};
  if (sh) discordReadRows_(sh).forEach(function (r) { counts[r[DC.STATUS]] = (counts[r[DC.STATUS]] || 0) + 1; });
  const trig = ScriptApp.getProjectTriggers().some(function (t) { return t.getHandlerFunction() === 'runDiscordHourly'; });
  const props = PropertiesService.getScriptProperties();
  const txt =
    'Последний скан: ' + (getConfig_(ss, DKEY.SCAN_AT) || '—') + '\n' +
    'Статус скана: ' + (getConfig_(ss, DKEY.SCAN_STATUS) || '—') + '\n' +
    'Участников: ' + (getConfig_(ss, DKEY.MEMBERS) || '—') + '\n' +
    'Строки D: ' + (Object.keys(counts).map(function (k) { return k + ' ' + counts[k]; }).join(', ') || '—') + '\n' +
    'Кик-лист отправлен за цикл: ' + (getConfig_(ss, DKEY.KICK_POSTED) || '—') + '\n' +
    'Автоскан: ' + (trig ? 'включён' : 'ВЫКЛЮЧЕН') + '\n' +
    'Токен: ' + (props.getProperty('DISCORD_BOT_TOKEN') ? 'задан' : 'нет') +
    ', вебхук admin-chat: ' + (props.getProperty('DISCORD_KICK_WEBHOOK') ? 'задан' : 'нет') +
    ', вебхук полковых: ' + (props.getProperty('DISCORD_SQB_WEBHOOK') ? 'задан' : 'нет — карточки идут в admin-chat') + '\n' +
    'Активный ключ прокси: #' + (getConfig_(ss, 'proxy_active_key') || '—') + '\n' +
    'Скан: раз в ' + (getConfig_(ss, DKEY.EVERY_H) || '1') + ' ч, мёртвые часы UTC: ' +
    (getConfig_(ss, DKEY.DEAD_HOURS) || '—') + ', уведомления: ' + (getConfig_(ss, DKEY.NOTIFY) || 'нет');
  Logger.log(txt);
  try { SpreadsheetApp.getUi().alert('ℹ️ Discord', txt, SpreadsheetApp.getUi().ButtonSet.OK); }
  catch (e) { /* из редактора окна нет */ }
}

/**
 * Диалог: токен бота и вебхук admin-chat в свойства скрипта. Перед
 * сохранением проверяет каждое значение запросом к Discord.
 */
function discordSetSecrets() {
  // Диалог, а не форма «Свойства скрипта»: у проекта больше 50 свойств
  // (метки RSEEN_ по игрокам), и форма становится только для чтения.
  // Значения не пишутся в лог ни при каком исходе.
  const ui    = SpreadsheetApp.getUi();
  const props = PropertiesService.getScriptProperties();
  const done  = [];
  const finish = function (extra) {
    const msg = (done.length ? done.join('\n') : 'Ничего не изменено.') + (extra ? '\n\n' + extra : '');
    ui.alert('🔑 Discord', msg, ui.ButtonSet.OK);
  };

  const token = discordAsk_(ui, props, 'DISCORD_BOT_TOKEN',
    'Токен бота: портал разработчика → Bot → Reset Token.');
  if (token === null) return finish();
  if (token) {
    if (!/^[\w-]+\.[\w-]+\.[\w-]+$/.test(token))
      return finish('❌ Это не похоже на токен бота — не сохранён.');
    const r = discordCheckToken_(token);
    if (!r.ok) return finish(r.msg);
    props.setProperty('DISCORD_BOT_TOKEN', token);
    done.push(r.name ? '✅ Токен сохранён — бот «' + r.name + '».'
                     : '⚠️ Токен сохранён без проверки: ' + r.note);
  }

  const hook = discordAsk_(ui, props, 'DISCORD_KICK_WEBHOOK',
    'URL вебхука: настройки канала admin-chat → Интеграции → Вебхуки → Copy Webhook URL.');
  if (hook === null) return finish();
  if (hook) {
    const r = discordCheckHook_(hook);
    if (!r.ok) return finish(r.msg);
    props.setProperty('DISCORD_KICK_WEBHOOK', hook);
    done.push('✅ Вебхук admin-chat сохранён — «' + r.name + '».');
  }

  const sqbHook = discordAsk_(ui, props, 'DISCORD_SQB_WEBHOOK',
    'URL вебхука канала полка — туда уходят ежедневные карточки полковых. ' +
    'Пусто — карточки идут в admin-chat, как раньше.');
  if (sqbHook === null) return finish();
  if (sqbHook) {
    const r = discordCheckHook_(sqbHook);
    if (!r.ok) return finish(r.msg);
    props.setProperty('DISCORD_SQB_WEBHOOK', sqbHook);
    done.push('✅ Вебхук полковых сохранён — «' + r.name + '».');
  }
  finish();
}

/** Только вебхук канала полка — без токена и вебхука admin-chat. */
function discordSetSqbWebhook() {
  const ui = SpreadsheetApp.getUi();
  const props = PropertiesService.getScriptProperties();
  const hook = discordAsk_(ui, props, 'DISCORD_SQB_WEBHOOK',
    'URL вебхука канала полка — туда уходят ежедневные карточки полковых: ' +
    'настройки канала → Интеграции → Вебхуки → Copy Webhook URL.');
  if (!hook) { ui.alert('📣 Вебхук полковых', 'Ничего не изменено.', ui.ButtonSet.OK); return; }
  const r = discordCheckHook_(hook);
  if (!r.ok) { ui.alert('📣 Вебхук полковых', r.msg, ui.ButtonSet.OK); return; }
  props.setProperty('DISCORD_SQB_WEBHOOK', hook);
  ui.alert('📣 Вебхук полковых', '✅ Сохранён — «' + r.name + '». Карточки полковых пойдут туда.', ui.ButtonSet.OK);
}

// Токен — прямым запросом к /users/@me. Прокси здесь не нужен: вопрос
// только в том, принимает ли Discord токен, и ответ 401 приходит и на
// адрес Google. Если прямой запрос отрезал Cloudflare (403/429) или сеть,
// пробуем через прокси; не вышло и так — сохраняем с предупреждением:
// формат токена уже проверен, а заблокировать ввод из-за чужого сбоя хуже.
function discordCheckToken_(token) {
  let code = 0, json = null;
  try {
    const resp = UrlFetchApp.fetch('https://discord.com/api/v10/users/@me', {
      headers: { Authorization: 'Bot ' + token }, muteHttpExceptions: true,
    });
    code = resp.getResponseCode();
    json = discordTryJson_(resp.getContentText());
  } catch (e) { code = 0; }
  if (code === 200 && json) return { ok: true, name: json.username };
  if (code === 401) return { ok: false, msg: '❌ Discord ответил 401: токен недействителен — не сохранён. ' +
                                              'Проверь, что скопирован последний выданный токен.' };
  const p = (typeof discordApiViaProxy_ === 'function') ? discordApiViaProxy_(token, '/users/@me') : { code: 0 };
  if (p.code === 200 && p.json) return { ok: true, name: p.json.username };
  if (p.code === 401) return { ok: false, msg: '❌ Discord ответил 401: токен недействителен — не сохранён.' };
  return { ok: true, note: 'напрямую HTTP ' + code + ', через прокси HTTP ' + p.code +
                           ' — проверь «ℹ️ Статус» после ближайшего скана.' };
}

// Проверка вебхука без отправки: GET отдаёт только его описание.
function discordCheckHook_(hook) {
  if (!/^https:\/\/(discord|discordapp)\.com\/api\/webhooks\/\d+\/[\w-]+$/.test(hook))
    return { ok: false, msg: '❌ Это не похоже на URL вебхука — не сохранён.' };
  let code = 0, name = '';
  try {
    const resp = UrlFetchApp.fetch(hook, { muteHttpExceptions: true });
    code = resp.getResponseCode();
    if (code === 200) name = JSON.parse(resp.getContentText()).name || '';
  } catch (e) { /* code остаётся 0 */ }
  if (code !== 200) return { ok: false, msg: '❌ Discord не узнал вебхук (HTTP ' + code + ') — не сохранён.' };
  return { ok: true, name: name };
}

// null — отмена; пустая строка — оставить как есть.
function discordAsk_(ui, props, key, hint) {
  const state = props.getProperty(key) ? 'сейчас задано' : 'сейчас пусто';
  const resp = ui.prompt('🔑 ' + key,
    hint + '\n\n' + state + '; пустое поле — оставить как есть.', ui.ButtonSet.OK_CANCEL);
  if (resp.getSelectedButton() !== ui.Button.OK) return null;
  return resp.getResponseText().trim();
}

/**
 * Замер прокси: проходит ли запрос к Discord через каждый ключ пула и во
 * что обходится. Диагностика мимо ротации: ключи перебираются все подряд,
 * ничего не жжётся и не пишется в таблицу.
 */
function probeDiscordProxy() {
  const token = PropertiesService.getScriptProperties().getProperty('DISCORD_BOT_TOKEN');
  if (!token) { Logger.log('❌ Нет DISCORD_BOT_TOKEN — задай через меню.'); return; }

  const pool = (CONFIG.PROXY_KEYS || []).filter(function (e) { return e && e.key && e.service; });
  if (!pool.length) { Logger.log('❌ Пул ключей пуст.'); return; }

  // Сначала узнаём ID сервера — дешёвым запросом через первый живой ключ.
  let guildId = PropertiesService.getScriptProperties().getProperty('DISCORD_GUILD_ID');
  if (!guildId) {
    for (let i = 0; i < pool.length && !guildId; i++) {
      const r = discordApiViaProxy_(token, '/users/@me/guilds', pool[i]);
      if (r.code === 200 && Array.isArray(r.json) && r.json.length) guildId = r.json[0].id;
    }
  }
  if (!guildId) { Logger.log('❌ Ни один ключ не отдал список серверов — см. строки ниже.');
    pool.forEach(function (k) { discordExplain_('guilds [#' + k.id + ']',
      discordApiViaProxy_(token, '/users/@me/guilds', k)); });
    return; }
  Logger.log('Сервер: ' + guildId);
  Logger.log('Проверяю каждый ключ на /guilds/{guild}/members?limit=1 (1 участник):');
  Logger.log('');

  // limit=1 — самый дешёвый непустой запрос к серверу: одна страница,
  // один участник, столько же кредитов, сколько полный список.
  const path = '/guilds/' + guildId + '/members?limit=1';
  pool.forEach(function (key) {
    const r = discordApiViaProxy_(token, path, key);
    const ok = r.code === 200 && Array.isArray(r.json);
    const dc = r.json && r.json.code ? '/' + r.json.code : '';
    const cr = r.credits ? ', кредитов ' + r.credits : '';
    Logger.log('  #' + key.id + ' ' + key.service +
               '  →  HTTP ' + r.code + dc +
               (r.proxyCode && r.proxyCode !== r.code ? ' (прокси ' + r.proxyCode + ')' : '') +
               cr + (ok ? '  ✅' : '  ❌'));
    if (!ok) Logger.log('       ' + String(r.text).slice(0, 200).replace(/\n/g, ' '));
    Utilities.sleep(500);
  });
  Logger.log('');
  Logger.log('Боевой скан берёт активный ключ общей ротации, не этот список.');
  Logger.log('ScraperAPI на отказе ждёт ~55 с на ключ — замер с ним идёт долго.');
}

// ── Замеры ───────────────────────────────────────────────────────

/**
 * Замер: тянет участников, сопоставляет с ростером и пишет итог в журнал.
 * Лист D и связи не трогает — это чистое сопоставление по именам.
 */
function dryRunDiscordMatch() {
  const ss = SpreadsheetApp.getActiveSpreadsheet();
  const token = discordToken_();
  if (!token) { Logger.log('❌ Нет DISCORD_BOT_TOKEN — задай через меню.'); return; }
  const g = discordGuildId_(ss, token);
  if (g.error) { discordExplain_('сервер', g.error); return; }
  Logger.log('Сервер: ' + g.id);
  const roles = discordRolesMap_(ss, token, g.id, new Date());
  const fetched = discordFetchMembers_(token, g.id);
  if (fetched.error) { discordExplain_('участники', fetched.error); return; }

  // Тот же разбор, что у скана, по тем же строкам D — но без записи. Так
  // прогон показывает ровно то, что сделает следующий скан.
  const members = fetched.members.filter(function (m) { return !(m.user && m.user.bot); });
  const sh = ss.getSheetByName(DISCORD.SHEET);
  const old = sh ? discordReadRows_(sh) : [];
  const res = discordReconcile_(old, members, roles, discordRoster_(ss), new Date());
  res.members = members.length;
  Logger.log('');
  Logger.log('═══ ИТОГ (как после скана) ═══');
  Logger.log(discordScanSummary_(res));

  const show = function (r) { return (r[DC.NICK] || '—') + ' · ' + (r[DC.LINK] || '—') + ' · ' + r[DC.STATUS]; };
  const changes = [];
  res.rows.forEach(function (r, i) {
    const o = old[i];
    const note = r[DC.NOTE] ? '  — ' + r[DC.NOTE] : '';
    if (!o) changes.push('+ ' + r[DC.NAME] + '  →  ' + show(r) + note);
    else if (show(o) !== show(r)) changes.push('~ ' + r[DC.NAME] + ':  ' + show(o) + '  ⇒  ' + show(r) + note);
  });
  discordLogSection_('Что изменит скан в листе D', changes);
  discordLogSection_('События', res.events);
  discordLogSection_('Подсказки офицеру (скан отправит в admin-chat)', res.hints.map(function (h) {
    return 'строка ' + h.row + ': ' + h.name + ' (@' + h.username + ')  →  ' + h.nick;
  }));
  discordLogSection_('Имя не по правилу (mismatch)', res.rows.filter(function (r) {
    return r[DC.STATUS] === 'mismatch';
  }).map(function (r) { return r[DC.NAME] + '  ~  ' + r[DC.NICK] + '  — ' + r[DC.NOTE]; }));
  discordLogSection_('Гости: имя ни на кого не указывает (в D не пишутся)', res.guestNames);
}

function discordLogSection_(title, lines) {
  if (!lines.length) return;
  Logger.log('');
  Logger.log('── ' + title + ' (' + lines.length + ') ──');
  lines.forEach(l => Logger.log('  ' + l));
}

// ── HTTP через прокси ────────────────────────────────────────────
// Discord режет прямые Bot-запросы из GAS (40333, см. историю в шапке).
// Запрос к API идёт с серверов прокси, где UA правильный; ветку выбирает
// сервис активного ключа ротации. Токен уходит прокси в заголовке к
// целевому сайту — это цена доступа, у бота нет прав, при утечке максимум
// читается список участников.

// Запрос к Discord через прокси. Возвращает { code, json, text, credits }.
// path — путь от /api, напр. '/users/@me/guilds'. token — Bot-токен.
function discordApiViaProxy_(token, path, key) {
  if (!key) return { code: 0, json: null, text: 'нет ключа прокси', fromTarget: false };
  const target  = DISCORD.API + path;
  const headers = { Authorization: 'Bot ' + token, 'User-Agent': DISCORD.UA };

  let url, opts;
  if (key.service === 'scraperapi') {
    // keep_headers=true пробрасывает наши заголовки цели. render не нужен —
    // это JSON API, а не страница: 1 кредит вместо 11.
    url = 'https://api.scraperapi.com/?api_key=' + encodeURIComponent(key.key) +
          '&keep_headers=true&url=' + encodeURIComponent(target);
    opts = { method: 'get', headers: headers, muteHttpExceptions: true };
  } else {
    // Firecrawl: rawBase64 отдаёт сырой ответ Discord (иначе вернётся
    // отрендеренная страница ошибки). maxAge:0 — список участников не
    // должен браться из кэша, иначе ушедшие «останутся». Формат rawBase64
    // обязан быть единственным.
    url = 'https://api.firecrawl.dev/v2/scrape';
    opts = {
      method: 'post', contentType: 'application/json',
      headers: { Authorization: 'Bearer ' + key.key },
      muteHttpExceptions: true,
      payload: JSON.stringify({
        url: target, formats: ['rawBase64'], onlyMainContent: false,
        maxAge: 0, timeout: 20000, headers: headers,
      }),
    };
  }

  let resp;
  try { resp = UrlFetchApp.fetch(url, opts); }
  catch (e) { return { code: 0, json: null, text: discordErrorText_(e), key: key, fromTarget: false }; }

  const proxyCode = resp.getResponseCode();
  const raw       = resp.getContentText();
  const credits   = resp.getHeaders()['sa-credit-cost'] || resp.getAllHeaders()['sa-credit-cost'];

  // Ошибка самого прокси (не Discord): отдать как есть, вызывающий разберёт.
  const out = discordUnwrapProxy_(key.service, proxyCode, raw);
  out.proxyCode = proxyCode;
  out.credits   = credits;
  out.key       = key;
  return out;
}

// Достаёт из ответа прокси тело, которое вернул Discord, и парсит JSON.
function discordUnwrapProxy_(service, proxyCode, raw) {
  let body = raw;
  if (service === 'firecrawl') {
    // { success, data: { rawBase64, metadata: { statusCode } } }
    try {
      const j = JSON.parse(raw);
      if (j && j.success && j.data) {
        const b64 = j.data.rawBase64 || '';
        body = b64 ? Utilities.newBlob(Utilities.base64Decode(b64)).getDataAsString() : '';
        const sc = j.data.metadata && j.data.metadata.statusCode;
        return { code: sc || proxyCode, json: discordTryJson_(body), text: body, fromTarget: true };
      }
      // success:false — это отказ Firecrawl, а не Discord.
      return { code: proxyCode, json: null, text: raw };
    } catch (e) {
      return { code: proxyCode, json: null, text: raw };
    }
  }
  // ScraperAPI отдаёт тело цели напрямую. Discord всегда отвечает JSON,
  // поэтому текст без JSON — это отказ самого ScraperAPI.
  const j = discordTryJson_(body);
  return { code: proxyCode, json: j, text: body, fromTarget: j !== null };
}

function discordTryJson_(s) {
  try { return JSON.parse(s); } catch (e) { return null; }
}

function discordExplain_(what, r) {
  let hint = '';
  const dc = r.json && r.json.code;
  if (r.code === 401) hint = 'токен неверный или сброшен — задай заново через меню';
  else if (r.code === 403 && dc === 50001)
    hint = 'нет доступа — скорее всего выключен Server Members Intent (вкладка Bot)';
  else if (dc === 40333)
    hint = 'Discord отклонил даже через прокси — проверь User-Agent прокси или смени сервис';
  else if (r.code === 0) hint = 'ошибка прокси, не Discord';
  Logger.log('❌ ' + what + ': HTTP ' + r.code +
             (r.proxyCode && r.proxyCode !== r.code ? ' (прокси ' + r.proxyCode + ')' : '') +
             (r.key ? ' [#' + r.key.id + ' ' + r.key.service + ']' : '') +
             (hint ? ' — ' + hint : '') + '\n   ' + String(r.text).slice(0, 300));
}

// ── Сопоставление ────────────────────────────────────────────────

// Имя, которое видно в списке сервера: его и требует правило №1.
function discordDisplayName_(m) {
  return m.nick || (m.user && (m.user.global_name || m.user.username)) || '';
}

// Как написано, только края и повторные пробелы.
function discordKey1_(s) {
  return String(s).replace(/\s+/g, ' ').trim();
}

// Ключ сравнения: ещё и регистр, ё и совместимые символы (NFKC).
function discordKey2_(s) {
  return discordKey1_(s).normalize('NFKC').toLowerCase().replace(/ё/g, 'е');
}

var DISCORD_NICK_DECOR_ = null;   // кэш на выполнение: { re } — re null, если значков нет

// Имя без значков, которые ставят модули (поле nickDecor): с ними короткий ник
// перестал бы читаться по правилу (DISCORD.DECOR_MIN). Только по краям имени и у
// скобок: внутри значок разделяет слова, и без него «Ab🦊c» совпало бы с чужим
// ником «Ab c». Невидимые символы рядом со значком (U+FE0F, нулевой ширины) уходят
// с ним. Знаки, возможные в нике, значками не считаются.
function discordPlainName_(name) {
  if (!DISCORD_NICK_DECOR_) {
    const skip = '\\s\\u{FE00}-\\u{FE0F}\\u{200B}-\\u{200F}\\u{2060}-\\u{2064}\\u{FEFF}';
    const invisible = new RegExp('[' + skip + ']', 'u');
    const marks = Array.from(wtModulesWith_('nickDecor').map(function (m) { return [].concat(m.nickDecor).join(''); }).join(''))
      .filter(function (ch) { return !discordNickChar_(ch) && !invisible.test(ch); })
      .map(function (ch) { return '\\u{' + ch.codePointAt(0).toString(16) + '}'; }).join('');
    const run = '[' + skip + ']*[' + marks + '][' + marks + skip + ']*', bracket = '[()\\[\\]{}]';
    DISCORD_NICK_DECOR_ = { re: marks ? new RegExp('(^|' + bracket + ')' + run + '|' + run + '(?=$|' + bracket + ')', 'gu') : null };
  }
  return DISCORD_NICK_DECOR_.re ? name.replace(DISCORD_NICK_DECOR_.re, '$1 ') : name;
}

// Формы имени по правилу сервера: ник целиком, части в скобках допустимы.
// Скобки — (), [], {} — ставят с обеих сторон, и ник бывает как снаружи
// («Nick_1 (Имя)»), так и внутри («Имя(Nick_1)»), поэтому берём всё.
// Символ вне набора ника (discordNickChar_, пробел) в нике бывать не может,
// значит, на краю формы это декор («🦊 Ник», «⭐Ник⭐»): форма без него — тоже
// по правилу, но не короче DISCORD.DECOR_MIN. Совпадение формы с ником —
// улика rule; лишние формы безвредны, они сверяются только с ростером.
function discordCandidates_(name) {
  name = discordPlainName_(name);
  const out = {};
  const add = s => {
    const k = discordKey1_(s);
    if (!k) return;
    out[k] = true;
    const bare = discordKey1_(k.replace(DISCORD_EDGE_DECOR, ''));
    if (bare && Array.from(bare).length >= DISCORD.DECOR_MIN) out[bare] = true;
  };
  add(name);
  add(name.replace(/\([^)]*\)|\[[^\]]*\]|\{[^}]*\}/g, ' '));
  add(name.split(/[(\[{]/)[0]);                 // незакрытая скобка
  const re = /\(([^)]*)\)|\[([^\]]*)\]|\{([^}]*)\}/g;
  let m;
  while ((m = re.exec(name)) !== null) add(m[1] !== undefined ? m[1] : m[2] !== undefined ? m[2] : m[3]);
  return Object.keys(out);
}
