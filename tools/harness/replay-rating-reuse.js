'use strict';
const assert = require('node:assert/strict');
const vm = require('node:vm');
const { load } = require('./harness');
const p = load({ secrets: 'example' });
assert.deepEqual(p.loadErrors, []);
const run = source => vm.runInContext(source, p.ctx);
if (typeof p.ctx.sqrOurBattleRatings_ !== 'function') {
  console.log('SqR отсутствует в публичной поставке; локальный стенд пропущен.');
  process.exit(0);
}
run(`var reads = 0;
  sqrOurRatingsAt_ = () => { reads++; return { A: 999, B: 30, C: 40 }; };
  var rec = { endMs: 1000, ourTeam: 1, ratings: { enemy: 500 },
    b: { players: [{name:'A',team:1},{name:'B',team:1},{name:'enemy',team:2}] } };
  sqrOurBattleRatings_(null, rec, {A:0,B:20});`);
assert.equal(run('reads'), 0, 'ноль является сохранённым рейтингом');
assert.equal(run('JSON.stringify(rec.ratings)'), '{"enemy":500,"A":0,"B":20}');
run(`rec.b.players.push({name:'C',team:1}); sqrOurBattleRatings_(null, rec, {A:0,B:20});`);
assert.equal(run('reads'), 1, 'новый участник при переразборе требует исторический срез');
assert.equal(run('rec.ratings.C'), 40);
run(`rec.b.players.push({name:'D',team:1}); rec.ratings.D = 99;
  sqrOurBattleRatings_(null, rec, {A:0,B:20,C:40});`);
assert.equal(run('reads'), 2);
assert.equal(run('rec.ratings.D'), undefined, 'прежний случайный рейтинг не подставляется вместо отсутствующего');
assert.equal(run('rec.ratings.enemy'), 500, 'соперник не меняется');
console.log('SqR: сохранённые рейтинги, нули и изменившийся состав — OK');
