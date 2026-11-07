'use strict';
const assert = require('assert');
const vm = require('vm');
const { load } = require('./harness');
const p = load({ secrets: 'example' });
assert.deepStrictEqual(p.loadErrors, []);
const run = code => vm.runInContext(code, p.ctx);
const data = code => JSON.parse(run(`JSON.stringify(${code})`));
run(`var clock = 0; Date.now = function () { return clock; };
  SQR_METRICS_ = {stagesMs:{},stageStack:[]};
  var result = sqrTimed_('parse', function () {
    clock += 10;
    sqrTimed_('opp', function () {
      clock += 20;
      sqrTimed_('context', function () { clock += 5; });
      clock += 7;
    });
    sqrTimed_('discord', function () { clock += 3; });
    clock += 2;
    return 42;
  });
  clock += 11; sqrStageTotals_(SQR_METRICS_, clock);`);
assert.strictEqual(run('result'), 42);
assert.deepStrictEqual(data('SQR_METRICS_.stagesMs'), {
  parse: 12, opp: 27, context: 5, discord: 3,
  poll: 0, retry: 0, ratings: 0, audit: 0, cards: 0, showcase: 0, season: 0
});
assert.strictEqual(run('SQR_METRICS_.unaccountedMs'), 11);
assert.strictEqual(run('SQR_METRICS_.stageStack'), undefined);
run(`SQR_METRICS_ = {stagesMs:{},stageStack:[]};
  var failure = new Error('source failed'), caught;
  try { sqrTimed_('retry', function () {
    clock += 4;
    sqrTimed_('discord', function () { clock += 6; throw failure; });
  }); } catch (e) { caught = e; }
  sqrTimed_('retry', function () { clock += 8; });`);
assert.strictEqual(run('caught === failure'), true, 'ошибка не заменена и не скрыта');
assert.deepStrictEqual(data('SQR_METRICS_.stagesMs'), {discord:6,retry:12});
assert.strictEqual(run('SQR_METRICS_.stageStack.length'), 0, 'стек очищен после ошибки');
run(`SQR_METRICS_ = null; var calls=0;
  var plain=sqrTimed_('poll', function () { calls++; return 'unchanged'; });`);
assert.strictEqual(run('plain'), 'unchanged');
assert.strictEqual(run('calls'), 1, 'вне тика вызов остаётся однократным');
console.log('Этапные метрики: вложенность, остаток, нулевые этапы, ошибки и ручной вызов — OK');
