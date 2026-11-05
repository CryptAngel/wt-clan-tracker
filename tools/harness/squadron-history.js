'use strict';
const assert = require('assert'), vm = require('vm');
const { load, projectFiles } = require('./harness');
// Проверяем самостоятельную поставку «Полковых», без локального SqR.
const p = load({ secrets: 'example', exclude: projectFiles().filter(f => f.startsWith('wt_sqbreplay')) });
assert.deepStrictEqual(p.loadErrors, []);
const run = code => vm.runInContext(code, p.ctx);
const from = Date.parse('2026-11-01T14:00:00Z'), seen = [], calls = [];
p.ctx.Utilities.sleep = () => {};
p.ctx.sqbCollect_ = (batch, item) => { seen.push(item.sessionIdHex); return 'ours'; };
let fail = true;
p.ctx.fetchReplaysForPlayer_ = (nick, size, page) => {
  calls.push(page);
  if (page === 4 && fail) return { ok: false, error: 'temporary' };
  return { ok: true, items: Array.from({ length: page === 7 ? 1 : size }, (_, i) => ({
    sessionIdHex: 'p' + page + '-' + i, isCompleted: true,
    endTime: (from + (1000 - page * 20 - i) * 60000) / 1000,
  })) };
};
run(`var roster = { uidByNick: { P: 1 } }, known = {}, batch = sqbNewBatch_()`);
// Знакомая первая страница не мешает найти более старые пропуски.
for (let i = 0; i < 20; i++) run(`known['p1-${i}'] = true`);
assert.strictEqual(run(`sqbScanPlayer_('P', roster, known, ${from}, batch)`), 'error');
assert.deepStrictEqual(calls, [1, 2, 3, 4]);
assert.strictEqual(seen.length, 40);
fail = false; calls.length = 0;
assert.strictEqual(run(`sqbScanPlayer_('P', roster, known, ${from}, batch)`), 'ok');
assert.deepStrictEqual(calls, [1, 4, 5, 6, 7], 'после сбоя перечитывает голову и продолжает с сохранённой страницы');
assert(seen.includes('p7-0'), 'история глубже прежнего лимита трёх страниц собрана');
const history = JSON.parse(p.gas.state.props.get('SQB_HISTORY_P'));
assert(!history.page && history.covered, 'покрытие обновляется только после завершения');
calls.length = 0;
assert.strictEqual(run(`sqbScanPlayer_('Q', {uidByNick:{Q:2}}, {}, ${from}, sqbNewBatch_(), 1)`), 'budget');
assert.deepStrictEqual(calls, [], 'бюджет сохраняет страницу без сетевого запроса');
assert.strictEqual(JSON.parse(p.gas.state.props.get('SQB_HISTORY_Q')).page, 1);
assert.strictEqual(run(`sqbRatingsSeason_(['', '2026-11-01', 'morning', 'post', '2026S6'])`), '2026S5', 'старые метки утренних снимков читаются по границе окна');
assert.strictEqual(run(`sqbRatingsSeason_(['', '2026-11-01', 'evening', 'pre', '2026S5'])`), '2026S6');
const q = load({ secrets: 'example', exclude: projectFiles().filter(f => f.startsWith('wt_sqbreplay')) });
const qr = code => vm.runInContext(code, q.ctx), heads = [];
q.call('setup');
q.ctx.fetchReplaysForPlayer_ = (nick,size,page) => { heads.push([nick,page]); return {ok:true,items:Array.from({length:size},(_,i)=>({
  sessionIdHex:nick+page+i,isCompleted:true,endTime:Date.now()/1000,startTime:Date.now()/1000-300
}))}; };
qr(`WT_SECRETS.GAIJIN_COOKIES='fixture'; sqbRoster_=()=>({uidByNick:{A:1,B:2,C:3}}); sqbScanTargets_=()=>['A','B','C'];
  sqbCollect_=()=> 'ours'; sqbFlush_=()=>0; sqbIdentify_=()=>({done:0,left:0}); sqbRebuildAnalytics_=()=>{};
  sqbScan_(SpreadsheetApp.getActiveSpreadsheet(),new Date())`);
assert.deepStrictEqual(heads.slice(0,3),[['A',1],['B',1],['C',1]],'первый запуск: головы остальных раньше глубоких страниц');
assert.strictEqual(q.gas.state.props.get('SQB_HISTORY_OFFSET'),'1');
assert(!q.gas.state.props.has('SQB_HISTORY_B'),'покрытие не выдумывается для непрочитанной истории');
qr(`var clock=0;Date.now=()=>clock;wtModuleOn_=()=>true;
  sqbEnsureConfig_=()=>{};sqbSeasonTurnover_=()=>{};wtSqbScheduleTick_=()=>{};
  sqbActiveWindows_=()=>[];sqbPhase_=()=>({phase:'pre'});
  sqbForcedSnapshot_=()=>{clock+=70000;};sqbRetryClosedReport_=()=>{};
  runSquadronTick();`);
assert(q.gas.state.logs.some(line=>line.includes('tick_ms=70000') && line.includes('limit_ms=240000') && line.endsWith('OK')),
  'полный снимок pre использует рабочий лимит, а не обычные 60 секунд');
console.log('Самостоятельный SqB: добор, продолжение, граница снимков и лимит pre: ВСЁ ПРОШЛО');
