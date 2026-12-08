// Ручные снимки и восстановление Alumni. Только ручной запуск; вне git.
// Исходные функции сохранены без изменения поведения и имён запуска.

// Временный ручной импорт игрового состава; не устанавливает триггеры.
// CSV содержит полный состав на момент снимка, а не только изменившихся игроков.

/** Проверяет CSV и, при APPLY=true, дописывает один снимок без сетевых запросов. */
function wtManualSnapshotCsv() {
  const SNAPSHOT_AT = '2026-11-08T23:00:00+02:00'; // Время изображения, с часовым поясом.
  const EXPECTED_MEMBERS = 124; // После дополнения CSV: точное число игроков в игре.
  const CONFIRMED_COMPLETE = false; // true только после проверки полного состава.
  const APPLY = false; // false: только журнал; true: запись в Snapshots.
  const IGNORE_DATE_CHECK = false; // true: замечания по датам вступления не блокируют запись. false: блокирует
  const TRUST_BEFORE = '2026-11-05T00:00:00.000Z'; // Снимки позже считаются ручными и базой не служат.
  // Вставить CSV с заголовком или скопированные из Excel шесть колонок (Tab).
  const CSV = `n;nick;clan_rating;total_activity;role;join_date
1;Alya san;1352;3960;Sergeant;26.08.2026
2;даня-_0;1351;2944;Sergeant;14.09.2026
3;YBunnywrote;1296;2695;Commander;04.06.2026
4;k313fx;1292;1440;Sergeant;26.10.2026
5;Na_Zle;1050;3494;Sergeant;13.09.2026
6;KIR_DN;967;635;Sergeant;03.11.2026
7;Bisma;915;3960;Sergeant;01.07.2026
8;Zloi_Bloxastik;818;720;Sergeant;01.11.2026
9;catking_soul;784;1440;Sergeant;28.10.2026
10;Альхим;695;720;Sergeant;03.11.2026
11;Yak-154;668;548;Sergeant;03.11.2026
12;YaeMiko_Panties;650;0;Sergeant;04.11.2026
13;DIMON6241;648;701;Sergeant;02.11.2026
14;Baffy#1;637;1080;Sergeant;31.10.2026
15;Узбек В Чулках;518;509;Sergeant;03.11.2026
16;_ИНКВИЗИТОР_;474;1810;Sergeant;14.10.2026
17;pixel#5;466;360;Sergeant;04.11.2026
18;leleleTYrk;445;1634;Sergeant;15.10.2026
19;Kein1988;438;568;Sergeant;03.11.2026
20;Дегтярёв;418;55;Sergeant;06.11.2026
21;inkvizzzitor;410;720;Sergeant;02.11.2026
22;KEKH03;402;121;Sergeant;02.11.2026
23;pithduck69@live;367;120;Sergeant;03.11.2026
24;MockGora;367;246;Sergeant;06.11.2026
25;Player2h4bm;334;422;Sergeant;03.11.2026
26;Pivo_Rus1864;297;2872;Sergeant;01.10.2026
27;АндрюхаКент;247;3600;Sergeant;24.09.2026
28;Angry_D;247;2855;Sergeant;12.06.2026
29;Fima__Nt;217;93;Sergeant;06.11.2026
30;KSteven2001;184;1440;Sergeant;26.10.2026
31;Lex_L;88;3405;Deputy;04.06.2026
32;Маркушечка 2_0;63;617;Sergeant;02.11.2026
33;Danz2;26;125;Sergeant;05.11.2026
34;чайной_монст;0;2012;Private;29.09.2026
35;данила кочегар;0;720;Private;02.11.2026
36;ШведскиНагибатор;0;3795;Private;27.09.2026
37;Фуфикс;0;1116;Sergeant;10.08.2026
38;Сочные Хенкали;0;1535;Private;12.06.2026
39;Р0вный PUльс;0;2575;Private;30.08.2026
40;Пивоедыч;0;3960;Private;06.10.2026
41;Дитя Хиросимы;0;1080;Private;30.10.2026
42;Yun_MMNF;0;3960;Private;02.09.2026
43;yasyanikita;0;3579;Private;31.08.2026
44;Witowiz;0;360;Private;06.11.2026
45;WiliWT;0;1080;Private;30.10.2026
46;Wayorn;0;1080;Private;31.10.2026
47;VillisSkuja;0;1319;Sergeant;03.10.2026
48;VEXIAI;0;326;Private;06.11.2026
49;ventisdog;0;1080;Private;31.10.2026
50;TOp4iK#1;0;1080;Private;30.10.2026
51;TheRae__@psn;0;3714;Private;24.08.2026
52;TerminatorZ2;0;1363;Private;26.10.2026
53;superswap293;0;720;Private;02.11.2026
54;StormCrow_;0;3600;Private;25.06.2026
55;SpongeBozz4596@live;0;3737;Private;10.06.2026
56;SpielerFeuer61@live;0;1003;Private;31.10.2026
57;spankulov;0;720;Sergeant;30.10.2026
58;SlackToast12;0;277;Private;06.11.2026
59;SammyPro678@psn;0;720;Private;02.11.2026
60;Ru_HOGWARDS;0;720;Private;30.10.2026
61;RolePlayGame;0;3325;Private;18.07.2026
62;reeqqi;0;0;Private;06.11.2026
63;RAIDER_42;0;1250;Sergeant;26.08.2026
64;QFX151;0;1067;Private;31.10.2026
65;pYo_;0;360;Private;06.11.2026
66;pedrobruzadelli;0;1080;Private;30.10.2026
67;Onerekian;0;3240;Private;15.08.2026
68;okokoknonono;0;720;Private;31.10.2026
69;NovaTango;0;412;Private;31.10.2026
70;Nexyrin;0;1080;Private;29.10.2026
71;nekromiys;0;3274;Private;26.09.2026
72;MXbHs29;0;0;Private;08.11.2026
73;MrYeetus77439;0;3960;Private;07.10.2026
74;MrBuubies5613;0;3600;Private;28.06.2026
75;Mr_ananim_3;0;177;Sergeant;10.08.2026
76;moranfr;0;2520;Private;19.10.2026
77;Midloch3;0;1080;Private;30.10.2026
78;merecreature051;0;3960;Private;24.09.2026
79;Meet_Loaf6-4@psn;0;360;Private;04.11.2026
80;MDBA Meteor;0;3960;Private;07.10.2026
81;MC_BAREBUH;0;1080;Private;31.10.2026
82;LukeDaNUKE2503;0;2160;Private;22.10.2026
83;lorenzocaneppele;0;1080;Private;30.10.2026
84;llMEGAll;0;3231;Private;13.08.2026
85;liongYoka;0;2880;Private;15.10.2026
86;Linkist_;0;2520;Private;18.10.2026
87;Lichman_SW;0;2600;Private;15.08.2026
88;lexbawi2;0;2160;Private;20.10.2026
89;L0zenT;0;2296;Private;24.08.2026
90;L-Get-Gaijined;0;2038;Private;01.07.2026
91;Kupyme;0;3757;Private;18.08.2026
92;KToR99;0;1080;Private;30.10.2026
93;kelev-ra_18;0;0;Private;08.11.2026
94;KasKuBii;0;2904;Private;21.06.2026
95;kamilarek0414674;0;1080;Private;31.10.2026
96;Just_Grinding;0;3960;Private;07.06.2026
97;JuspeM;0;1080;Private;31.10.2026
98;JohnnyKracker;0;3240;Sergeant;11.09.2026
99;JigglyDog;0;1080;Private;30.10.2026
100;ImHamza;0;0;Private;06.11.2026
101;IDtimurka_bits;0;1080;Private;27.10.2026
102;Horizon zero200@live;0;2160;Private;22.10.2026
103;Hellboy_1990;0;1766;Sergeant;10.10.2026
104;Hapu_ Jätis;0;0;Sergeant;07.11.2026
105;FLY_PLANE;0;360;Private;06.11.2026
106;Fasil Afton;0;1412;Sergeant;13.10.2026
107;excluuuu;0;2520;Private;18.10.2026
108;EVGENII482007;0;1015;Private;30.10.2026
109;Evan Essence;0;720;Private;02.11.2026
110;Doom_Meking;0;3960;Private;12.08.2026
111;DONBANV2;0;360;Private;06.11.2026
112;DDDaRCeSSS;0;1188;Sergeant;09.10.2026
113;cyberpopka229;0;3258;Private;24.07.2026
114;cruzzzin66;0;210;Sergeant;03.11.2026
115;Chowchow1494;0;0;Private;08.11.2026
116;ChillerOn;0;1080;Private;30.10.2026
117;Cassindopop;0;3240;Private;12.10.2026
118;artyom9_;0;1080;Private;31.10.2026
119;alewqazz__@psn;0;1010;Private;31.10.2026
120;A-1o;0;360;Private;06.11.2026
121;_RE_Excalibur;0;2932;Private;06.10.2026
122;_NoYBERhO_;0;3960;Private;31.08.2026
123;_Hagen_;0;593;Sergeant;25.09.2026
124;-ChN-;0;720;Private;30.10.2026`;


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
  // День по UTC: локальный день SNAPSHOT_AT может быть на сутки впереди.
  const sourceDay = at.toISOString().slice(0, 10);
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

  // Проверка дат вступления: все замечания одним списком, до любой записи.
  const problems = wtCheckJoinDates_(ss, members, at, TRUST_BEFORE);
  if (problems.length) {
    Logger.log('ДАТЫ ВСТУПЛЕНИЯ — подозрительных: ' + problems.length + '\n' + problems.join('\n'));
    if (APPLY && !IGNORE_DATE_CHECK) {
      throw new Error('Даты вступления вызывают сомнения (' + problems.length + '), запись отменена. Исправьте CSV или, если даты верны, поставьте IGNORE_DATE_CHECK = true.');
    }
    Logger.log(APPLY ? 'IGNORE_DATE_CHECK = true: пишем несмотря на замечания.' : 'ПРОСМОТР: при APPLY = true запись была бы отменена.');
  } else {
    Logger.log('Даты вступления: замечаний нет.');
  }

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

// Всё, что в Snapshots позже trustBefore, внесено вручную и могло быть испорчено,
// поэтому базой служат только снимки до границы.
// Колонки берутся по заголовкам листа (timestamp_utc, nick, join_date), а не по SC:
// неверное имя в SC молча отключало бы проверку.
function wtCheckJoinDates_(ss, members, at, trustBefore) {
  const sh = ss.getSheetByName(SHEETS.SNAPSHOTS);
  const lr = sh.getLastRow();
  const head = sh.getRange(1, 1, 1, sh.getLastColumn()).getValues()[0].map(function (h) { return String(h).trim().toLowerCase(); });
  const COL = { ts: head.indexOf('timestamp_utc'), nick: head.indexOf('nick'), join: head.indexOf('join_date') };
  Object.keys(COL).forEach(function (k) {
    if (COL[k] < 0) throw new Error('wtCheckJoinDates_: в заголовке Snapshots нет колонки для "' + k + '". Заголовки: ' + head.join(', '));
  });
  const rows = lr > 1 ? sh.getRange(2, 1, lr - 1, sh.getLastColumn()).getValues() : [];
  const trusted = {}; // ник → последняя дата вступления до границы
  const later = {};   // ник → даты из ручных снимков
  let lastTrustedTs = '', badJoin = 0;
  rows.forEach(function (r) {
    const j = wtJoinKey_(r[COL.join]);
    if (!j) { badJoin++; return; }
    const ts = tsToStr_(r[COL.ts]), nick = String(r[COL.nick]);
    if (ts < trustBefore) {
      if (ts > lastTrustedTs) lastTrustedTs = ts;
      if (!trusted[nick] || ts >= trusted[nick].ts) trusted[nick] = { ts: ts, join: j };
    } else {
      (later[nick] = later[nick] || {})[j] = ts;
    }
  });
  const covered = members.filter(function (m) { return trusted[m.nick]; }).length;
  Logger.log('Проверка дат: строк Snapshots ' + rows.length + ', без разбора даты ' + badJoin +
    ', доверенных ников ' + Object.keys(trusted).length + ', последний доверенный снимок ' + (lastTrustedTs || 'нет') +
    ', игроков CSV с базой ' + covered + ' из ' + members.length);
  if (!lastTrustedTs || covered < members.length / 2) {
    throw new Error('Доверенная база пуста или почти пуста (' + covered + ' из ' + members.length + '): проверка дат не может работать. Проверьте формат даты и ников в Snapshots.');
  }
  const leaves = wtAlumniLeaves_(ss);
  const nowDay = at.toISOString().slice(0, 10);
  const cycleAt = getCycleNumber(at);
  const floorDay = wtShiftDay_(lastTrustedTs.slice(0, 10), -1);
  const out = [];
  members.forEach(function (m) {
    const csv = wtJoinKey_(m.joinDate), why = [];
    const t = trusted[m.nick];
    if (t) {
      // Другая дата допустима только как настоящий возврат: уход в Alumni после
      // прежнего вступления и не позже новой даты.
      if (t.join !== csv && !(leaves[m.nick] || []).some(function (d) { return d >= t.join && csv >= d; })) {
        why.push('в доверенных снимках ' + t.join + ', ухода в Alumni нет');
      }
    } else {
      // Кто вступил после последнего доверенного снимка, тот в нём не мог быть.
      if (csv < floorDay) why.push('ника не было в доверенных снимках, а вступил раньше ' + floorDay + ' (переименование, возврат или опечатка)');
      const other = Object.keys(later[m.nick] || {}).filter(function (d) { return d !== csv; });
      if (other.length) why.push('в ручных снимках другая дата: ' + other.join(', '));
    }
    if (csv > nowDay) why.push('дата в будущем (сейчас по UTC ' + nowDay + ')');
    // В total входят только завершённые циклы с цикла вступления.
    const n = cycleAt - getCycleNumber(new Date(csv + 'T00:00:00Z'));
    const limit = Math.min(3960, 360 * Math.max(n, 0));
    if (m.totalActivity > limit) why.push('total ' + m.totalActivity + ' больше возможного ' + limit + ' за ' + n + ' цикл. с даты вступления');
    if (why.length) out.push('• ' + m.nick + ' | CSV ' + csv + ' | ' + why.join('; '));
  });
  return out;
}

// Уходы из Alumni: ник → дни, когда он ушёл (exit_date) или в последний раз был в снимке
// (last_seen_snapshot). Колонки взяты из заголовков листа Alumni.
function wtAlumniLeaves_(ss) {
  const sh = ss.getSheetByName('🗂️ Alumni');
  const map = {};
  if (!sh || sh.getLastRow() < 2) { Logger.log('Alumni: лист пуст или не найден — доказательств возврата нет.'); return map; }
  const data = sh.getDataRange().getValues();
  const head = data[0].map(function (h) { return String(h).trim().toLowerCase(); });
  const iN = head.indexOf('nick'), iE = head.indexOf('exit_date'), iL = head.indexOf('last_seen_snapshot');
  if (iN < 0 || (iE < 0 && iL < 0)) { // нет колонок — доказательств нет, проверка строже
    Logger.log('Alumni: нет колонок nick и exit_date/last_seen_snapshot, заголовки: ' + head.join(', ') + ' — доказательств возврата нет.');
    return map;
  }
  const cols = [iE, iL].filter(function (i) { return i >= 0; });
  Logger.log('Alumni: уходов ' + (data.length - 1) + ', пример строки: ' + cols.map(function (i) { return head[i] + '=' + data[1][i]; }).join(', '));
  let unparsed = 0;
  data.slice(1).forEach(function (r) {
    const days = cols.map(function (i) { return wtJoinKey_(r[i]); }).filter(Boolean);
    if (!days.length) { unparsed++; return; }
    const arr = map[String(r[iN])] = map[String(r[iN])] || [];
    days.forEach(function (d) { arr.push(d); });
  });
  if (unparsed) Logger.log('Alumni: строк без разобранной даты ухода ' + unparsed);
  return map;
}

function wtJoinKey_(v) {
  if (v instanceof Date) return v.toISOString().slice(0, 10);
  const s = String(v).trim();
  let m = s.match(/^(\d{1,2})\.(\d{1,2})\.(\d{4})$/);
  if (m) return m[3] + '-' + m[2].padStart(2, '0') + '-' + m[1].padStart(2, '0');
  m = s.match(/^\d{4}-\d{2}-\d{2}/);
  return m ? m[0] : '';
}

function wtShiftDay_(day, k) {
  return new Date(Date.parse(day + 'T00:00:00Z') + k * 864e5).toISOString().slice(0, 10);
}

// -----------------------------------------------------------------------------------
// Аудит Snapshots после ручного ввода. Только чтение: ничего не пишет и не удаляет.
// Нужны помощники wtJoinKey_, wtAlumniLeaves_, wtShiftDay_ из wt_manual_snapshot_v3.gs.

/** Ищет в Snapshots с FROM признаки ошибок ручного ввода и печатает находки в журнал. */
function wtAuditManualSnapshots() {
  const FROM = '2026-11-05T00:00:00.000Z'; // Всё раньше считается доверенной базой.
  const MAX_LINES = 300;
  const ss = SpreadsheetApp.getActiveSpreadsheet();
  const sh = ss.getSheetByName(SHEETS.SNAPSHOTS);
  const head = sh.getRange(1, 1, 1, sh.getLastColumn()).getValues()[0].map(function (h) { return String(h).trim().toLowerCase(); });
  const C = {};
  ['timestamp_utc', 'cycle_number', 'nick', 'total_activity', 'role', 'join_date', 'clan_rating'].forEach(function (k) {
    C[k] = head.indexOf(k);
    if (C[k] < 0) throw new Error('В заголовке Snapshots нет колонки ' + k + '. Заголовки: ' + head.join(', '));
  });
  const lr = sh.getLastRow();
  const raw = lr > 1 ? sh.getRange(2, 1, lr - 1, sh.getLastColumn()).getValues() : [];
  const rows = [];
  let badTs = 0, badJoin = 0;
  raw.forEach(function (r) {
    const ts = tsToStr_(r[C.timestamp_utc]);
    if (!ts) { badTs++; return; }
    const join = wtJoinKey_(r[C.join_date]);
    if (!join) badJoin++;
    rows.push({ ts: ts, cycle: Number(r[C.cycle_number]), nick: String(r[C.nick]), total: Number(r[C.total_activity]),
      role: String(r[C.role]), join: join, rating: Number(r[C.clan_rating]) });
  });
  rows.sort(function (a, b) { return a.ts < b.ts ? -1 : a.ts > b.ts ? 1 : 0; });

  const byTs = {}, order = [];
  rows.forEach(function (r) { if (!byTs[r.ts]) { byTs[r.ts] = []; order.push(r.ts); } byTs[r.ts].push(r); });
  const trustedTs = order.filter(function (t) { return t < FROM; });
  const laterTs = order.filter(function (t) { return t >= FROM; });
  const lastTrusted = trustedTs.length ? trustedTs[trustedTs.length - 1] : '';
  Logger.log('Аудит: строк ' + rows.length + ', снимков ' + order.length + ' (до границы ' + trustedTs.length +
    ', с границы ' + laterTs.length + '), без разбора метки ' + badTs + ', без разбора даты вступления ' + badJoin +
    ', последний доверенный снимок ' + (lastTrusted || 'нет'));
  if (!lastTrusted || !laterTs.length) { Logger.log('Нечего проверять: нет доверенной базы или снимков с границы.'); return; }

  // Последнее известное состояние ника из доверенной части — база сравнения.
  const last = {};
  rows.forEach(function (r) { if (r.ts < FROM) last[r.nick] = r; });
  let prevNicks = new Set(byTs[lastTrusted].map(function (r) { return r.nick; }));
  let prevDay = lastTrusted.slice(0, 10);
  const leaves = wtAlumniLeaves_(ss);
  const findings = [];
  const add = function (ts, nick, msg) { findings.push('• ' + ts + ' | ' + nick + ' | ' + msg); };

  laterTs.forEach(function (ts, idx) {
    const snap = byTs[ts], day = ts.slice(0, 10);
    const nowNicks = new Set(snap.map(function (r) { return r.nick; }));
    const cycleByTime = getCycleNumber(new Date(ts));
    snap.forEach(function (r) {
      const p = last[r.nick];
      if (!p) {
        if (r.join > day) add(ts, r.nick, 'новый ник, дата вступления ' + r.join + ' позже дня снимка');
        else if (r.join < wtShiftDay_(prevDay, -1)) add(ts, r.nick, 'новый ник со старой датой вступления ' + r.join + ' (прошлый снимок ' + prevDay + '): переименование, возврат или опечатка');
      } else {
        if (p.join !== r.join) {
          const ok = (leaves[r.nick] || []).some(function (d) { return d >= p.join && r.join >= d; });
          add(ts, r.nick, 'дата вступления ' + p.join + ' → ' + r.join + (ok ? ' (уход в Alumni есть, похоже на возврат)' : ' БЕЗ ухода в Alumni'));
        } else if (p.cycle === r.cycle) {
          if (r.total < p.total) add(ts, r.nick, 'total упал внутри цикла ' + r.cycle + ': ' + p.total + ' → ' + r.total);
          if (r.total - p.total > 360) add(ts, r.nick, 'total вырос внутри цикла ' + r.cycle + ' больше чем на 360: ' + p.total + ' → ' + r.total);
        }
      }
      if (r.join) {
        const n = r.cycle - getCycleNumber(new Date(r.join + 'T00:00:00Z'));
        const limit = Math.min(3960, 360 * Math.max(n, 0));
        if (r.total > limit) add(ts, r.nick, 'total ' + r.total + ' больше возможного ' + limit + ' (вступил ' + r.join + ', цикл ' + r.cycle + ')');
      }
      if (r.cycle !== cycleByTime && !(r.cycle === cycleByTime - 1 && ts.slice(11, 16) <= '00:30')) {
        add(ts, r.nick, 'cycle_number ' + r.cycle + ', по времени снимка ' + cycleByTime);
      }
      last[r.nick] = r;
    });
    // Сравнение составов соседних снимков. Первый снимок с границы сравнивается с доверенным
    // только если тот полный: после сжатия в нём могут быть не все игроки.
    const comparable = idx > 0 || byTs[lastTrusted].length >= 0.8 * snap.length;
    let appeared = [], gone = [];
    if (comparable) {
      appeared = Array.from(nowNicks).filter(function (n) { return !prevNicks.has(n); });
      gone = Array.from(prevNicks).filter(function (n) { return !nowNicks.has(n); });
      appeared.forEach(function (a) {
        gone.forEach(function (g) {
          if (a.toLowerCase() === g.toLowerCase() || wtLev_(a.toLowerCase(), g.toLowerCase()) <= 2) {
            add(ts, a, 'похож на пропавший ник «' + g + '»: возможна опечатка в нике');
          }
        });
      });
    }
    Logger.log('Снимок ' + ts + ': строк ' + snap.length + (comparable ? ', появилось ' + appeared.length + ', пропало ' + gone.length : ', состав с доверенным не сравнивался (тот неполный)') +
      (appeared.length && appeared.length <= 8 ? ' [+ ' + appeared.join(', ') + ']' : '') +
      (gone.length && gone.length <= 8 ? ' [− ' + gone.join(', ') + ']' : ''));
    prevNicks = nowNicks;
    prevDay = day;
  });

  Logger.log('Находок: ' + findings.length + (findings.length > MAX_LINES ? ' (показаны первые ' + MAX_LINES + ')' : ''));
  if (findings.length) Logger.log(findings.slice(0, MAX_LINES).join('\n'));
  Logger.log('Аудит завершён, данные не менялись.');
}

function wtLev_(a, b) {
  if (Math.abs(a.length - b.length) > 2) return 99;
  let prev = [], cur = [];
  for (let j = 0; j <= b.length; j++) prev[j] = j;
  for (let i = 1; i <= a.length; i++) {
    cur = [i];
    for (let j = 1; j <= b.length; j++) {
      cur[j] = Math.min(prev[j] + 1, cur[j - 1] + 1, prev[j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1));
    }
    prev = cur;
  }
  return prev[b.length];
}

// Разовый добор Alumni за уходы, прошедшие между ручными снимками: автосбор их не видел,
// а следующий автоснимок сравнит состав уже с последним ручным.
// Для каждого перехода между соседними снимками делает то же, что делает автосбор:
// ушедшие = строки прошлого снимка, которых нет в следующем, и detectAlumni_ с теми же
// аргументами. Повторный запуск ничего не удвоит: detectAlumni_ отсекает пару «ник + снимок».
// Нужны wtJoinKey_ из wt_manual_snapshot_v4.gs и функции ядра Code.gs.

/** По умолчанию только просмотр; для записи поставить APPLY = true. */
function wtBackfillAlumni() {
  const APPLY = false;
  // Переходы, где прошлый снимок раньше этого времени, пропускаются: до него снимки автоматические,
  // и уходы в них обработал сам автосбор.
  const FROM_PREV = '2026-11-05T10:19:46.877Z';

  const ss = SpreadsheetApp.getActiveSpreadsheet();
  const snapSh = ss.getSheetByName(SHEETS.SNAPSHOTS);
  const lr = snapSh.getLastRow();
  if (lr <= 1) { Logger.log('Snapshots пуст.'); return; }
  const data = snapSh.getRange(2, 1, lr - 1, 7).getValues();
  const byTs = {};
  data.forEach(function (r) { const t = tsToStr_(r[SC.TS]); (byTs[t] = byTs[t] || []).push(r); });
  const order = Object.keys(byTs).sort();

  const alumSh = ss.getSheetByName(SHEETS.ALUMNI);
  const alumLR = alumSh.getLastRow();
  const alumRows = alumLR > 1 ? alumSh.getRange(2, 1, alumLR - 1, AA_COLS).getValues() : [];
  const alumKey = new Set(), alumByNick = {};
  alumRows.forEach(function (r) {
    alumKey.add(r[AA.NICK] + '|' + tsToStr_(r[AA.LAST_TS]));
    (alumByNick[r[AA.NICK]] = alumByNick[r[AA.NICK]] || []).push(wtJoinKey_(r[AA.EXIT]));
  });

  const plan = [];
  const seen = new Set();
  order.forEach(function (ts, i) {
    if (i > 0 && order[i - 1] >= FROM_PREV) {
      const prevTs = order[i - 1];
      const prevRows = byTs[prevTs], curRows = byTs[ts];
      const curSet = new Set(curRows.map(function (r) { return r[SC.NICK]; }));
      const prevSet = new Set(prevRows.map(function (r) { return r[SC.NICK]; }));
      const departed = prevRows.filter(function (r) { return !curSet.has(r[SC.NICK]); });
      const arrived = Array.from(curSet).filter(function (n) { return !prevSet.has(n); });
      if (departed.length) {
        // Переименование видно по дате вступления; такие пары в Alumni не пишем — их надо разобрать вручную.
        const members = curRows.map(function (r) { return { nick: r[SC.NICK], joinDate: r[SC.JOIN], totalActivity: r[SC.TOTAL] }; });
        const pairs = findInClanRenames_({ departed: departed, arrived: arrived, prevTs: prevTs, seen: seen }, members);
        const renamed = new Set(pairs.map(function (p) { return p.oldNick; }));
        plan.push({ prevTs: prevTs, ts: ts, pairs: pairs,
          rows: departed.filter(function (r) { return !renamed.has(r[SC.NICK]); }) });
      }
    }
    curNicksAdd_(seen, byTs[ts]);
  });

  Logger.log('Добор Alumni: снимков ' + order.length + ', переходов с уходами ' + plan.length + ', режим ' + (APPLY ? 'ЗАПИСЬ' : 'ПРОСМОТР'));
  let total = 0, skip = 0;
  plan.forEach(function (p) {
    Logger.log('Переход ' + p.prevTs + ' → ' + p.ts + ': ушло ' + p.rows.length +
      (p.pairs.length ? ', возможных переименований ' + p.pairs.length + ' (НЕ записываются)' : ''));
    p.rows.forEach(function (r) {
      const dup = alumKey.has(r[SC.NICK] + '|' + p.prevTs);
      const old = alumByNick[r[SC.NICK]];
      if (dup) skip++; else total++;
      Logger.log('  • ' + r[SC.NICK] + ' | ' + r[SC.ROLE] + ' | вступил ' + r[SC.JOIN] + ' | total ' + r[SC.TOTAL] +
        ' | exit_date ' + p.ts.slice(0, 10) + ', left_cycle ' + getCycleNumber(new Date(p.ts)) +
        (dup ? ' | УЖЕ В ALUMNI, будет пропущен' : '') +
        (old && !dup ? ' | раньше уже уходил: ' + old.join(', ') : ''));
    });
    p.pairs.forEach(function (pr) { Logger.log('  ? переименование: ' + pr.oldNick + ' → ' + pr.newNick); });
  });
  Logger.log('К записи в Alumni: ' + total + ', уже есть: ' + skip);

  // Справка: у кого из текущего состава нет строки в Activity Log.
  const alSh = ss.getSheetByName(SHEETS.ACTIVITY_LOG);
  const alNicks = new Set(alSh.getLastRow() > 1 ? alSh.getRange(2, AL.NICK + 1, alSh.getLastRow() - 1, 1).getValues().map(function (r) { return String(r[0]); }) : []);
  const latest = byTs[order[order.length - 1]].map(function (r) { return r[SC.NICK]; });
  const noAl = latest.filter(function (n) { return !alNicks.has(n); });
  Logger.log('Нет строки в Activity Log у ' + noAl.length + ' из ' + latest.length + ' текущих' + (noAl.length ? ': ' + noAl.join(', ') : '.'));

  if (!APPLY) { Logger.log('ПРОСМОТР: ничего не записано.'); return; }
  const lock = LockService.getScriptLock();
  if (!lock.tryLock(10000)) throw new Error('Замок занят, повторите позже.');
  try {
    plan.forEach(function (p) { if (p.rows.length) detectAlumni_(ss, p.rows, p.prevTs, new Date(p.ts)); });
    SpreadsheetApp.flush();
    Logger.log('ЗАПИСАНО: проверьте лист Alumni, повторный запуск покажет «УЖЕ В ALUMNI».');
  } finally { lock.releaseLock(); }
}

function curNicksAdd_(set, rows) { rows.forEach(function (r) { set.add(r[SC.NICK]); }); }