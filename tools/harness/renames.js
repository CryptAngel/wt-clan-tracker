// Синтетика переименований внутри клана: пара «ушёл — пришёл» в одном снимке
// с той же датой вступления применяется сразу (Type A), ложные пары — нет.
// Код выхода 0 — всё прошло.
'use strict';
const vm = require('vm');
const { load } = require('./harness');

let failed = 0;
function check(cond, label) { console.log((cond ? '   ✅ ' : '   ❌ ') + label); if (!cond) failed++; }

const BASE = [['A1', 1000, '01.06.2026'], ['A2', 800, '01.06.2026'], ['A3', 500, '15.06.2026'],
              ['A4', 0, '15.06.2026'], ['Renamed#1234', 3960, '20.07.2026']];
// Середина цикла: на его границе снимок без падений total отбрасывается как
// устаревший, и стенд зависел бы от часа запуска.
const NOW = '2026-09-30T12:00:00Z', today = '30.09.2026';

// Три прежних снимка (-50 ч, -26 ч, -2 ч); в первом — ещё и Seen (неполный
// ростер тех времён), в последнем — extraPrev. Затем runClanSnapshot с
// ростером cur вместо страницы полка.
function scenario(title, extraPrev, cur) {
  console.log('\n== ' + title);
  const p = load({ secrets: 'example' });
  if (p.loadErrors.length) check(false, 'загрузка ' + p.loadErrors.join('; '));
  const run = code => vm.runInContext(code, p.ctx);
  run(`var NativeDate = Date;
    Date = class extends NativeDate {
      constructor(...a) { super(...(a.length ? a : [NativeDate.parse('${NOW}')])); }
      static now() { return NativeDate.parse('${NOW}'); }
      static [Symbol.hasInstance](v) { return v instanceof NativeDate; }
    };`);
  p.call('setup');
  run(`var T = { ss: SpreadsheetApp.getActiveSpreadsheet() };
    T.snap = function (players, ts) {
      const sh = T.ss.getSheetByName(SHEETS.SNAPSHOTS);
      const rows = players.map(function (pl) {
        const r = new Array(SC_COLS).fill('');
        r[SC.TS] = ts.toISOString(); r[SC.CYCLE] = getCycleNumber(ts); r[SC.NICK] = pl[0];
        r[SC.TOTAL] = pl[1]; r[SC.ROLE] = 'Sergeant'; r[SC.JOIN] = pl[2]; r[SC.RATING] = 100;
        return r;
      });
      sh.getRange(sh.getLastRow() + 1, 1, rows.length, SC_COLS).setValues(rows);
    };
    T.col = function (sheet, col) {
      const sh = T.ss.getSheetByName(sheet);
      return sh.getLastRow() > 1 ? sh.getRange(2, col + 1, sh.getLastRow() - 1, 1).getValues().map(function (r) { return r[0]; }) : [];
    };
    const base = ${JSON.stringify(BASE)}, now = Date.now();
    T.snap(base.concat([['Seen', 3960, '20.07.2026']]), new Date(now - 50 * 3600000));
    T.snap(base, new Date(now - 26 * 3600000));
    T.snap(base.concat(${JSON.stringify(extraPrev)}), new Date(now - 2 * 3600000));
    ensureActivityLogRows_(T.ss, base.map(function (pl) { return pl[0]; }).concat(['Seen']));
    saveUidMap_({ 'Renamed#1234': '28000001' });
    T.members = ${JSON.stringify(cur)}.map(function (pl) {
      return { nick: pl[0], totalActivity: pl[1], role: 'Sergeant', joinDate: pl[2], clanRating: 100 };
    });
    fetchClanPage_ = function () { return T.members; };
    runClanSnapshot();`);
  const snaps = run(`T.col(SHEETS.SNAPSHOTS, SC.NICK)`);
  const al = run(`T.col(SHEETS.ACTIVITY_LOG, AL.NICK)`);
  const alumni = run(`T.col(SHEETS.ALUMNI, AA.NICK)`);
  const rc = run(`(function () { const sh = T.ss.getSheetByName('🔀 Rename Candidates');
    return sh && sh.getLastRow() > 1 ? sh.getRange(2, 1, sh.getLastRow() - 1, 6).getValues() : []; })()`);
  const logs = p.gas.state.logs.join('\n');
  check(!/downstream processing FAILED|runClanSnapshot ERROR/.test(logs), 'снимок и разбор без ошибок');
  return { run, snaps, al, alumni, rc, uid: run(`getUidMap_()`), logs };
}

const others = BASE.slice(0, 4);
const count = (arr, n) => arr.filter(x => x === n).length;

let r = scenario('переименование: тот же тотал', [], others.concat([['NewNick', 3960, '20.07.2026']]));
check(count(r.snaps, 'Renamed#1234') === 0 && count(r.snaps, 'NewNick') === 4, 'история снимков переехала целиком');
check(count(r.al, 'NewNick') === 1 && count(r.al, 'Renamed#1234') === 0, 'одна строка Activity Log под новым ником');
check(!r.alumni.includes('Renamed#1234') && !r.alumni.includes('NewNick'), 'в Alumni никого');
check(r.rc.length === 1 && r.rc[0][0] === 'Renamed#1234' && r.rc[0][1] === 'NewNick' &&
      r.rc[0][5] === 'applied' && String(r.rc[0][2]) === '28000001', 'в Rename Candidates строка applied с UID');
check(r.uid.NewNick === '28000001' && !r.uid['Renamed#1234'], 'UID переехал на новый ник');
check(/applyInClanRenames_: Renamed#1234 → NewNick/.test(r.logs), 'строка в журнале');

r = scenario('переименование и бой между снимками', [], others.concat([['NewNick', 3980, '20.07.2026']]));
check(count(r.snaps, 'Renamed#1234') === 0 && r.rc.length === 1, 'применено');

r = scenario('тотал упал — не переименование', [], others.concat([['NewNick', 3000, '20.07.2026']]));
check(r.rc.length === 0 && r.alumni.includes('Renamed#1234') && count(r.snaps, 'Renamed#1234') === 3, 'ушёл и пришёл');

r = scenario('ник уже был в снимках (неполный ростер)', [], others.concat([['Seen', 3960, '20.07.2026']]));
check(r.rc.length === 0 && r.alumni.includes('Renamed#1234'), 'не склеено');

r = scenario('двое пришли с той же датой', [], others.concat([['X1', 3960, '20.07.2026'], ['X2', 3960, '20.07.2026']]));
check(r.rc.length === 0 && r.alumni.includes('Renamed#1234'), 'не угадываем');

// Ростер не меньше MIN_MEMBERS_SANITY (5), иначе снимок отбрасывается.
r = scenario('двое ушли с той же датой', [], BASE.slice(0, 2).concat([BASE[4], ['N', 600, '15.06.2026'], ['B9', 0, today]]));
check(r.rc.length === 0 && r.alumni.includes('A3') && r.alumni.includes('A4'), 'A3 и A4 — оба под N, не угадываем');

r = scenario('новичок ушёл в день вступления, другой пришёл', [['Fresh', 0, today]],
             BASE.concat([['Fresh2', 0, today]]));
check(r.rc.length === 0 && r.alumni.includes('Fresh') && r.al.includes('Fresh2'), 'дата вступления сегодня — не переименование');

console.log(failed ? '\n❌ провалено: ' + failed : '\n✅ всё прошло');
process.exit(failed ? 1 : 0);
