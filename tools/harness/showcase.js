'use strict';

const assert = require('assert');
const crypto = require('crypto');
const vm = require('vm');
const { load } = require('./harness');

const harness = load({ secrets: 'example' });
assert.deepStrictEqual(harness.loadErrors, []);
harness.call('setup');
harness.ctx.Utilities.computeDigest = (_, value) => Array.from(crypto.createHash('sha256').update(value).digest());
const run = code => vm.runInContext(code, harness.ctx);

run(`
  var ss = SpreadsheetApp.getActiveSpreadsheet(), state = {}, writes = 0, br = 10.7, clan = 1000;
  var target = '🏆 Squadron Seasons';
  var home = { nicks: { Alpha: true, Bravo: true }, ratings: { Alpha: 100, Bravo: 75 } };
  var battle = {
    ended: new Date('2026-11-16T18:00:00Z'), day: sqrDayObj_('2026-11-16','evening'),
    duration: 300, map: 'Factory', result: 'win', ours: ['Alpha'], ratings: {}, stats: {},
    enemy: 'TAG', enemyRatings: [], identified: false
  };
  var battles = [battle];
  sqrsTarget_ = () => target;
  sqrsBattles_ = () => battles;
  sqrsWindows_ = () => ({});
  sqrRoster_ = () => home;
  sqrOurRatingsAt_ = () => ({});
  sqrClanRating_ = () => clan;
  sqrBrWeek_ = () => ({ from: '2026-11-16', to: '2026-11-22', br: br });
  var originalWrite = sqrsWrite_;
  sqrsWrite_ = (...args) => { writes++; return originalWrite(...args); };
  var base = Date.parse('2026-11-16T19:00:00Z');
  var checkView = (minutes, rewrite) => sqrsMaybeRebuild_(ss, state, new Date(base+minutes*60000), true, rewrite);
`);
const check = (minute, count, description, rewrite = false) => {
  run(`checkView(${minute},${rewrite})`);
  assert.strictEqual(run('writes'), count, description);
};
check(0, 1, 'first paint');
check(30, 1, 'timestamp and forced automatic check alone do not repaint');
run('clan = 1001; home.ratings.Alpha = 120');
check(60, 2, 'rating update at fixed battle count');
run("Object.assign(battle, {identified:true, enemyName:'Example', enemyRating:900, enemyRatings:[120]})");
check(90, 3, 'late opponent identification');
run("battle.ours.push('Bravo')");
check(120, 4, 'changed participation');
run('br = 9.7');
check(150, 5, 'changed BR data');
run("PropertiesService.getScriptProperties().setProperty('WT_SEASON_PLAYER_SORT_'+target,'По рейтингу')");
check(180, 6, 'manual sort preference');
check(185, 7, 'explicit manual formatting repair', true);
run("battles.unshift({...battle, ended:new Date('2026-11-16T17:45:00Z')})");
check(190, 8, 'late archival battle');

run(`
  var props = PropertiesService.getScriptProperties(), key = 'WT_SQR_VIEW_SIG_' + target;
  var successfulWrite = sqrsWrite_;
  sqrsWrite_ = () => {
    if (props.getProperty(key) != null) throw Error('signature still present before clear');
    ss.getSheetByName(target).clear();
    throw Error('interrupted after clear');
  };
`);
assert.throws(() => run('sqrsRebuild_(ss, new Date(base+190*60000), target, true)'), /interrupted after clear/);
assert.strictEqual(run('ss.getSheetByName(target).getLastRow()'), 0);
assert.strictEqual(run('props.getProperty(key)'), null);
run('sqrsWrite_ = successfulWrite; state = {}');
check(191, 9, 'unchanged output repairs a cleared sheet in a new tick');
assert(run('ss.getSheetByName(target).getLastRow() > 0'));
check(192, 9, 'successful repair commits the signature');

run("var flush = SpreadsheetApp.flush; SpreadsheetApp.flush = () => { throw Error('write not committed'); }; br = 10.7");
assert.throws(() => run('sqrsRebuild_(ss, new Date(base+192*60000), target)'), /write not committed/);
assert.strictEqual(run('props.getProperty(key)'), null);
run('SpreadsheetApp.flush = flush; state = {}');
check(193, 11, 'unchanged output is retried when flush failed');
check(194, 11, 'successful flush commits the signature');
console.log('Showcase: input changes, manual actions, backfill and recovery after partial writes — OK');
