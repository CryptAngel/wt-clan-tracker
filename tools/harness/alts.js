// Твинки и заметки: карточка игрока, отметки офицера во время скана и при склейке
// строк, Report, кик-лист, карточки полковых. Код выхода 0 — всё прошло.
'use strict';
const vm = require('vm');
const { load } = require('./harness');
const { styled } = require('./styled');

let failed = 0;
function check(cond, label) { console.log((cond ? '   ✅ ' : '   ❌ ') + label); if (!cond) failed++; }

const UID = { Boss: '900000001', Main: '900000002', Second: '900000003', Third: '900000004', Idle: '900000005', Zero_1: '900000006' };
// Ник, очки за три цикла. У NoUid нет UID; Idle и Zero_1 — кандидаты на кик.
const LIST = [['Boss', 360], ['Main', 300], ['Second', 240], ['Third', 200], ['NoUid', 180], ['Idle', 0], ['Zero_1', 0]];

function world() {
  const p = load({ secrets: 'example' }), X = p.ctx, run = code => vm.runInContext(code, X);
  if (p.loadErrors.length) throw new Error(p.loadErrors.join('; '));
  // Остальные модули здесь не нужны.
  Object.keys(X).filter(k => /^wtModule_/.test(k) && !/_(squadron|discord)$/.test(k)).forEach(k => { X[k] = undefined; });
  p.call('setup');
  X.LIST = LIST; X.UIDS = UID;
  run(`var ss = SpreadsheetApp.getActiveSpreadsheet(), NOW = new Date(), CYC = getCycleNumber(NOW);
    var AL_ = ss.getSheetByName(SHEETS.ACTIVITY_LOG), CARD = ss.getSheetByName(SHEETS.DETAIL);
    function snap(nicks, at) {
      const sh = ss.getSheetByName(SHEETS.SNAPSHOTS);
      const rows = nicks.map(function (n) { const r = newRow_(SC_COLS); r[SC.TS] = at.toISOString(); r[SC.CYCLE] = getCycleNumber(at); r[SC.NICK] = n;
        r[SC.TOTAL] = 1000; r[SC.ROLE] = n === 'Boss' ? 'clan/commander' : 'Private'; r[SC.JOIN] = '01.06.2026'; r[SC.RATING] = 500; return r; });
      sh.getRange(sh.getLastRow() + 1, 1, rows.length, SC_COLS).setValues(rows);
    }
    function rowOf(n) { return AL_.getRange(1, AL.NICK + 1, AL_.getLastRow(), 1).getValues().findIndex(function (r) { return r[0] === n; }) + 1; }
    function al(n, col) { return AL_.getRange(rowOf(n), col + 1).getValue(); }
    snap(LIST.map(function (x) { return x[0]; }), new Date(NOW - 3600000));
    ensureActivityLogRows_(ss, LIST.map(function (x) { return x[0]; }));
    LIST.forEach(function (x) {
      AL_.getRange(rowOf(x[0]), AL.ID + 1).setValue(UIDS[x[0]] || '');
      AL_.getRange(rowOf(x[0]), AL.POINTS_HISTORY + 1).setValue([1, 2, 3].map(function (i) { return (CYC - i) + ':' + x[1]; }).join('|'));
      AL_.getRange(rowOf(x[0]), AL.START_CYCLE + 1).setValue(1);
    });`);
  // Как в Sheets: диапазон за краем листа — ошибка, а не пустые ячейки.
  const strict = name => {
    const sh = p.gas.state.ss._sheets[name], get0 = sh.getRange;
    sh.getRange = (...a) => {
      const R = get0(...a);
      if (R.getLastColumn() > sh.getMaxColumns()) throw new Error('The coordinates of the range are outside the dimensions of the sheet.');
      return R;
    };
    return sh;
  };
  strict('📋 Activity Log'); strict('👤 Player Detail');
  const rep = p.gas.state.ss._sheets['📊 Report'], S = styled(rep);
  const card = a1 => run(`CARD.getRange('${a1}').getValue()`);
  const edit = (a1, v) => { X.V = v; run(`CARD.getRange('${a1}').setValue(V); onEdit({ source: ss, range: CARD.getRange('${a1}'), value: typeof V === 'boolean' ? String(V).toUpperCase() : V || undefined });`); };
  const open = n => edit('B2', n);
  const report = () => {
    run('rebuildReport_(ss)');
    const v = rep.getRange(1, 1, 60, 16).getValues(), k = v.findIndex(r => /^🚨/.test(r[0]));
    const table = v.slice(5, 5 + v.slice(5).findIndex(r => r[0] === '')), kicks = [];
    for (let i = k + 2; k >= 0 && v[i][0] !== ''; i++) kicks.push(v[i]);
    return { table, kicks, title: v[k][0], cell: n => S.cell(6 + table.findIndex(r => String(r[3]).indexOf(n) >= 0), 4) };
  };
  return { p, X, run, card, edit, open, report, al: (n, c) => { X.N = n; return run(`al(N, AL.${c})`); } };
}

console.log('\n== отметка и снятие');
{
  const w = world();
  w.open('Second');
  check(w.card('I1') === '👥 Чей твинк' && w.card('J1') === '📝 Заметка' && w.card('I2') === '—' && w.card('I3') === '', 'поля есть, по умолчанию ничей');
  w.edit('I2', 'Main');
  check(w.al('Second', 'ALT_OF') === UID.Main && w.card('I2') === 'Main' && w.card('I3') === 'alt: Main', 'хранится UID текстом, видно ник: ' + w.card('I3'));
  w.open('Third'); check(w.card('I2') === '—' && w.card('I3') === '', 'у другого игрока поле своё');
  w.edit('I2', 'Main');
  w.open('Main'); check(w.card('I2') === '—' && w.card('I3') === 'твинки: Second, Third', 'у хозяина: ' + w.card('I3'));
  w.open('Third'); w.edit('I2', '—');
  check(w.al('Third', 'ALT_OF') === '' && w.card('I3') === '', 'снято');
  w.edit('I2', '%Commander%');
  check(w.al('Third', 'ALT_OF') === '%Commander%' && w.card('I2') === '%Commander%' && w.card('I3') === 'общий, сейчас: Boss', w.card('I3'));
  w.edit('I2', ''); check(w.al('Third', 'ALT_OF') === '' && w.card('I2') === '—', 'пустая ячейка — тоже снятие');
  w.edit('J2', '=1-2 смотреть'); check(w.al('Third', 'NOTE') === '1-2 смотреть', 'заметка записана, формулой не стала');
  w.open('Main'); check(w.card('J2') === '', 'у другого игрока заметка пустая');
  w.open('Third'); check(w.card('J2') === '1-2 смотреть', 'заметка вернулась в карточку');
}

console.log('\n== отказы');
{
  const w = world();
  w.open('Second'); w.edit('I2', 'Main');
  const refused = (n, pick, re, keep) => {
    w.open(n); const was = w.al(n, 'ALT_OF');
    w.edit('I2', pick);
    check(re.test(w.card('I3')) && w.card('I2') === keep && w.al(n, 'ALT_OF') === was, n + ' → ' + pick + ': ' + w.card('I3'));
  };
  refused('Second', 'Second', /^⛔ нельзя выбрать самого/, 'Main');
  refused('Third', 'Second', /^⛔ Second сам твинк/, '—');
  refused('Main', 'Third', /^⛔ у игрока есть свои твинки: Second/, '—');
  refused('Main', '%Commander%', /^⛔ у игрока есть свои твинки/, '—');
  refused('NoUid', 'Main', /^⛔ у игрока ещё нет UID/, '—');
  refused('Third', 'NoUid', /^⛔ у NoUid ещё нет UID/, '—');
  refused('Third', 'Stranger', /^⛔ нет в полку/, '—');
  w.open('Third'); check(w.card('I3') === '', 'при новом открытии карточки отказа уже нет');
}

console.log('\n== смена ника и уход хозяина');
{
  const w = world();
  w.open('Second'); w.edit('I2', 'Main');
  w.run(`renameNickEverywhere_(ss, 'Main', 'Main2')`);
  w.open('Second'); check(w.card('I2') === 'Main2' && w.card('I3') === 'alt: Main2', 'ник хозяина сменился: ' + w.card('I3'));
  w.run(`snap(['Boss', 'Second', 'Third', 'NoUid', 'Idle', 'Zero_1'], NOW)`);
  w.open('Second');
  check(w.al('Second', 'ALT_OF') === UID.Main && w.card('I2') === 'Main2' && w.card('I3') === '⚠️ alt: Main2, его нет в полку', w.card('I3'));
  check(w.run(`altTag_(wtAlts_(ss), 'Second')`) === ' (alt)', 'и без хозяина остаётся твинком');
  // Вернулся под новым ником, строки ещё не склеены: UID один на две строки.
  w.run(`snap(['Boss', 'Second', 'Third', 'NoUid', 'Idle', 'Zero_1', 'Main3'], new Date(NOW.getTime() + 60000));
    ensureActivityLogRows_(ss, ['Main3']); AL_.getRange(rowOf('Main3'), AL.ID + 1).setValue(UIDS.Main);`);
  w.open('Second'); check(w.card('I2') === 'Main3' && w.card('I3') === 'alt: Main3', 'хозяин вернулся под новым ником: ' + w.card('I3'));
  w.run(`AL_.getRange(rowOf('Main2'), 1).setValue('tmp'); AL_.getRange(rowOf('Main3'), 1).setValue('Main2'); AL_.getRange(rowOf('tmp'), 1).setValue('Main3');`);
  w.open('Second'); check(w.card('I3') === 'alt: Main3', 'и при обратном порядке строк');
}

console.log('\n== правка, пока идёт скан профилей');
{
  const w = world();
  w.open('Second'); w.edit('I2', 'Main'); w.edit('H2', true);
  w.run(`fetchPlayerProfile_ = function (nick) {
      if (nick === 'Third') {
        setOfficerMark_('Third', AL.ON_VACATION, true); setPlayerAlt_(ss, 'Third', 'Main'); setOfficerMark_('Third', AL.NOTE, 'во время скана');
        setOfficerMark_('Second', AL.ON_VACATION, false); setPlayerAlt_(ss, 'Second', '—');
      }
      return { ok: true, status: 'active', play_time_hours: 77, missions_arcade: 1, missions_realistic: 2, missions_sim: 3 };
    };
    AL_.getRange(rowOf('Third'), AL.BATTLES_TYPES + 1).setValue('60:1/0/0/0');
    T_DONE = fetchAndUpdateActivityLog_(ss, ['Second', 'Third', 'Rookie'], new Date(), false, 0);`);
  check(w.al('Third', 'ON_VACATION') === true && w.al('Third', 'ALT_OF') === UID.Main && w.al('Third', 'NOTE') === 'во время скана', 'поставленные отметки целы');
  check(w.al('Second', 'ON_VACATION') === false && w.al('Second', 'ALT_OF') === '', 'снятые не вернулись');
  check(w.run('T_DONE') === 3 && w.al('Third', 'PLAYTIME') === 77 && w.al('Third', 'MISSIONS') === '1|2|3' && w.al('Third', 'BATTLES_TYPES') === '60:1/0/0/0' && w.al('Rookie', 'PLAYTIME') === 77, 'профили при этом записаны');
}

console.log('\n== склейка строк');
{
  const marks = `AL_.getRange(rowOf('Old'), AL.ID + 1).setValue('900000009'); setOfficerMark_('Old', AL.ON_VACATION, true); setOfficerMark_('Old', AL.ALT_OF, UIDS.Main); setOfficerMark_('Old', AL.NOTE, 'старая');`;
  let w = world();
  w.run(`ensureActivityLogRows_(ss, ['Old']); ${marks} setOfficerMark_('Third', AL.NOTE, 'новая'); mergeActivityLogTypeB_(ss, 'Old', 'Third');`);
  check(w.al('Third', 'ON_VACATION') === true && w.al('Third', 'ALT_OF') === UID.Main && w.al('Third', 'NOTE') === 'новая', 'отметки перенесены, заполненная новая не затёрта');
  check(w.run(`wtAlts_(ss).alts.Main.join()`) === 'Third', 'склеенная старая строка твинком не считается');
  w = world();
  w.run(`ensureActivityLogRows_(ss, ['Old']); ${marks} AL_.getRange(rowOf('Old'), AL.STATUS + 1).setValue('left'); AL_.getRange(rowOf('Third'), AL.STATUS + 1).setValue('active');
    AL_.getRange(rowOf('Old'), AL.NICK + 1).setValue('[OLD→Third] Old'); MANUAL_NICK_FN = repairTypeBActivityLog.toString().replace('NICK = MANUAL_NICK', "NICK = 'Third'"); (0, eval)('(' + MANUAL_NICK_FN + ')')();`);
  check(w.al('Third', 'ALT_OF') === UID.Main && w.al('Third', 'NOTE') === 'старая' && w.al('Third', 'ON_VACATION') === true, 'ручная склейка переносит так же');
}

console.log('\n== Report, кик-лист, Discord');
{
  const w = world(), a = w.report();
  check(!/alt/.test(JSON.stringify([a.table, a.kicks])) && a.kicks.length === 2 && !w.p.gas.state.props.get('DISCORD_KICK_CACHE').includes('"alt"'), 'никто не отмечен — вид прежний');
  w.open('Second'); w.edit('I2', 'Main'); w.open('Idle'); w.edit('I2', 'Zero_1'); w.open('Third'); w.edit('I2', '%Commander%');
  let b = w.report();
  const names = b.table.map(r => r[3]);
  check(['Second (alt)', 'Idle (alt)', 'Third (alt)', 'Main', 'Boss'].every(n => names.includes(n)), 'ники в таблице: ' + names.join(', '));
  check(b.cell('Second').fontColor === '#00695c' && b.cell('Idle').background === '#e0f2f1' && b.cell('Main').fontColor !== '#00695c', 'красится ячейка ника твинка, и на строке с двумя нулями тоже');
  // Строками: от второй пересборки формат '@' кик-листа делает числа текстом.
  const bare = t => JSON.stringify(t.map(r => r.map((v, i) => i === 3 ? String(v).replace(/ \(alt.*\)$/, '') : String(v))));
  check(bare(a.table) === bare(b.table) && bare(a.kicks) === bare(b.kicks) && a.title === b.title, 'числа, состав и порядок обоих списков прежние');
  check(b.kicks.some(r => r[3] === 'Idle (alt: Zero_1)') && b.kicks.some(r => r[3] === 'Zero_1'), 'кик-лист: ' + b.kicks.map(r => r[3]).join(', '));
  const lines = () => w.run(`discordKickLines_(ss, JSON.parse(PropertiesService.getScriptProperties().getProperty(DISCORD_KICK_CACHE)), NOW).join('\\n')`);
  check(lines().includes('`Idle` (alt: Zero\\_1) —') && lines().includes('`Zero_1` —'), 'Discord: разметка в нике хозяина экранирована');
  w.open('Idle'); w.edit('I2', '%Commander%'); b = w.report();
  check(b.kicks.some(r => r[3] === 'Idle (alt: общий)') && lines().includes('`Idle` (alt: общий) —'), 'общий твинк в кик-листе и в Discord');
  w.edit('H2', true); b = w.report();
  check(b.table.some(r => r[3] === '🏖️ Idle (alt)') && b.kicks.length === 1, 'отпуск и твинк вместе');
}

console.log('\n== полковые');
{
  const w = world();
  w.run(`(function () {
      const sh = ss.getSheetByName(SQB.SHEET) || ss.insertSheet(SQB.SHEET), end = new Date(NOW - 7200000), col = function (r, k, v) { r[SQB.HDR.indexOf(k)] = v; };
      const r = new Array(SQB.HDR.length).fill(''); col(r, 'session_id', 's1'); col(r, 'ended_utc', fmtTs_(end)); col(r, 'our_players', 'Main, Second');
      sh.getRange(1, 1, 2, r.length).setValues([SQB.HDR, r]);
      if (!sqbSeasonBattles_(ss, seasonId_(end)).length) throw new Error('бой не прочитан');
    })()`);
  const look = () => { w.run('SQB_ROSTER_ = null; sqbRebuildAnalytics_(ss)'); return w.run('JSON.stringify(ss.getSheetByName(SQB.ANALYTICS).getDataRange().getValues())'); };
  w.run('sqbRebuildAnalytics_(ss)');
  const S = styled(w.p.gas.state.ss._sheets[w.run('SQB.ANALYTICS')]), before = look();
  w.open('Second'); w.edit('I2', 'Main');
  check(look() === before, 'таблица сезона: значения и порядок прежние');
  const rows = JSON.parse(before), at = n => S.cell(rows.findIndex((r, i) => r[0] === n) + 1, 1);
  check(at('Second').fontColor === '#00695c' && at('Main').fontColor !== '#00695c', 'ник твинка своим цветом, хозяина — нет');
  const text = w.run(`sqbEmbedText_(sqbDailyEmbed_({ label: 'x', n: 1, dur: 600, who: { Main: 1, Second: 1 }, vs: {}, unknown: 0, clanPost: null, clanDelta: null, strength: '',
    gone: [], moves: { Second: 5, Main: -3 }, alts: wtAlts_(ss) }))`);
  check(text.includes('Main, Second (alt)') && text.includes('▲ Second (alt) +5') && text.includes('▼ Main -3'), 'карточка дня');
  const season = w.run(`sqbSeasonLines_(ss, seasonId_(NOW)).join('\\n')`);
  check(season.includes('`Second` (alt) — 500') && season.includes('`Main` — 500'), 'итог сезона');
}

console.log('\n== лист без новых колонок');
{
  const narrow = () => { const w = world(); w.run(`AL_.deleteColumns(AL.ALT_OF + 1, 2); CARD.deleteColumns(9, 18);`); return w; };
  let w = narrow();
  check(w.run(`AL_.getMaxColumns() === AL.ALT_OF && Object.keys(wtAlts_(ss).of).length === 0`), 'помощник: твинков нет, без ошибки');
  check(w.run(`SQB_ROSTER_ = null; sqbRoster_(ss).uidByNick.Main`) === UID.Main, 'полковые читают ростер с узкого листа');
  check(w.report().table.length === 7 && w.run('AL_.getMaxColumns() === AL_COLS'), 'Report собран, лист расширен');
  check(w.run(`AL_.getRange(1, 1, 1, AL_COLS).getValues()[0].slice(-3).join(' | ')`) === 'battles_types (танк/авиа/флот/верт) | alt_of (UID хозяина) | note', 'заголовки на месте');
  w.report(); check(w.run('AL_.getMaxColumns() === AL_COLS'), 'повторно колонки не добавляются');
  w = narrow(); w.open('Second'); w.edit('I2', 'Main');
  check(w.al('Second', 'ALT_OF') === UID.Main && w.card('I3') === 'alt: Main', 'карточка сама добавляет колонки');
  const wide = w => w.run('AL_.getMaxColumns() === AL_COLS');
  w = narrow(); w.run(`{ const sh = ss.getSheetByName(SHEETS.SNAPSHOTS); maintPreflight_(ss, sh.getRange(2, 1, sh.getLastRow() - 1, SC_COLS).getValues()); }`);
  check(wide(w), 'чистка: схема принята');
  w = narrow(); w.run(`AL_.getRange(AL_.getLastRow() + 1, 1, 1, 2).setValues([['Old', '900000009']]); renameNickEverywhereTypeB_(ss, 'Old', 'Third')`);
  check(wide(w) && w.run(`rowOf('Old')`) === 0 && w.al('Third', 'STATUS') !== 'superseded', 'возвращение под новым ником склеено');
  w = narrow(); check(w.run(`mfxRow_(ss, 'Third').data.length === AL_COLS`), 'ручная правка цикла читает строку');
  w = narrow(); w.run(`SpreadsheetApp.getUi().alert = function () { return 'YES'; };
    ss.getSheetByName(SHEETS.POINTS_REVIEW).getRange(2, 1, 1, 9).setValues([['Third', CYC - 1, '', '', '', '', '', '345', '']]); applyManualPointsCorrections();`);
  check(wide(w) && w.al('Third', 'POINTS_HISTORY').includes((w.run('CYC') - 1) + ':345'), 'ручные коррекции применены');
  w = narrow(); w.run(`updateDetailDropdown_(ss, ['Main', 'Second'])`);
  check(w.run('CARD.getMaxColumns()') === 10, 'карточка в 8 колонок расширяется при обновлении списка');
  w = narrow(); w.run('migrateActivityLogToV4()'); check(wide(w), 'ручная миграция расширяет лист');
  w = narrow(); w.run('ss.deleteSheet(ss.getSheetByName(SHEETS.ACTIVITY_LOG))');
  check(w.run(`JSON.stringify(wtAlts_(ss))`) === '{"of":{},"alts":{},"uid":{},"commander":""}', 'сбой чтения — твинков нет');
}

console.log(failed ? '\nПРОВАЛОВ: ' + failed : '\nВСЕ ПРОВЕРКИ ПРОШЛИ');
process.exit(failed ? 1 : 0);
