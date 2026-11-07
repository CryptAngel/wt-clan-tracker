'use strict';
const assert = require('assert'), vm = require('vm');
const {load} = require('./harness');
const p=load({secrets:'example'}); assert.deepStrictEqual(p.loadErrors,[]); p.call('setup');
const run=s=>vm.runInContext(s,p.ctx), data=s=>JSON.parse(run(`JSON.stringify(${s})`));
const minute=60000, start=Date.parse('2026-11-06T00:00:00Z');
const ss=run('SpreadsheetApp.getActiveSpreadsheet()');
function observe(source,object,outcome,t,reason){ p.call('sqrSourceObserve_',ss,source,object,outcome,reason||outcome,new Date(start+t*minute)); }
function state(source){ const value=run(`JSON.stringify(JSON.parse(PropertiesService.getScriptProperties().getProperty(SQR_SOURCE_PROP)||'{}')[${JSON.stringify(source)}])`);return value?JSON.parse(value):undefined; }
function rows(){ const sh=ss.getSheetByName(run('SQR_SOURCE_SHEET')); return sh&&sh.getLastRow()>1?sh.getRange(2,1,sh.getLastRow()-1,8).getValues():[]; }
const classify=(...args)=>p.call('sqrSourceClass_',...args);
assert.strictEqual(classify('cdn',404,'',false),'part_end');
assert.strictEqual(classify('cdn',404,'',true),'not_ready');
assert.strictEqual(classify('own_clan_pages',404,''),'availability');
assert.strictEqual(classify('profiles',0,'no profile data'),'unknown');
assert.strictEqual(classify('profiles',0,'no profile data login.gaijin.net'),'availability');
assert.strictEqual(classify('replay_api',401,''),'auth');
assert.strictEqual(classify('replay_api',0,'Invalid JSON response'),'unknown');
observe('clan_pages','baseline','success',0);
const baseline=rows().length;
for(let i=0;i<10;i++){observe('clan_pages','missing'+i,'availability',i+1);observe('clan_pages','good'+i,'success',i+1.1);}
assert.strictEqual(rows().length,baseline,'чередование 404/200 не пишет переходы');
assert.strictEqual(p.call('sqrSourceIntervals_',rows(),start,start+20*minute,['clan_pages']).degraded_min,0);
observe('clan_pages','unknown','unknown',20);
assert.strictEqual(state('clan_pages').state,'available');
assert.strictEqual(rows().length,baseline);
assert.strictEqual(p.call('sqrSourceIntervals_',rows(),start,start+21*minute,['clan_pages']).history_complete,true,'unknown не отменяет подтверждённую историю');
observe('clan_pages','a','availability',21);observe('clan_pages','b','availability',22);observe('clan_pages','c','availability',23);
assert.strictEqual(state('clan_pages').since,new Date(start+21*minute).toISOString());
assert.strictEqual(rows().at(-1)[7],new Date(start+23*minute).toISOString(),'подтверждение хранится отдельно');
observe('clan_pages','a','success',24);observe('clan_pages','a','success',25);
assert.strictEqual(state('clan_pages').state,'unavailable','один успешный объект недостаточен');
observe('clan_pages','b','success',26);assert.strictEqual(state('clan_pages').state,'available');
observe('own_clan_pages','our','success',0);
observe('own_clan_pages','our','availability',1);observe('own_clan_pages','our','availability',31);observe('own_clan_pages','our','availability',61);
assert.strictEqual(state('own_clan_pages').state,'unavailable','три редких чтения за час подтверждают сбой');
assert.strictEqual(state('own_clan_pages').since,new Date(start+minute).toISOString());
observe('clan_pages','other','success',62);assert.strictEqual(state('own_clan_pages').state,'unavailable');
observe('own_clan_pages','our','unknown',63);assert.strictEqual(state('own_clan_pages').state,'unavailable');
observe('own_clan_pages','our','success',65);assert.strictEqual(state('own_clan_pages').state,'available');
observe('cdn','sid-a','availability',30,'Address unavailable');assert.notStrictEqual(state('cdn').state,'unavailable');
observe('cdn','sid-a','availability',30.1,'Address unavailable');assert.strictEqual(state('cdn').state,'unavailable');
observe('cdn','sid-a','part_end',31);assert.strictEqual(state('cdn').state,'unavailable');
observe('cdn','sid-a','success',32);observe('cdn','sid-b','success',33);assert.strictEqual(state('cdn').state,'available');
observe('firecrawl','profile-a','rate_limit',31,'HTTP 429');assert.strictEqual(state('firecrawl').state,'unavailable');
assert.strictEqual(state('profiles'),undefined,'429 провайдера не объявляет сайт профилей сломанным');
const actual=p.call('sqrSourceIntervals_',rows(),start,start+66*minute,['own_clan_pages','clan_pages','cdn','firecrawl']);
assert.strictEqual(actual.degraded_min,65,'объединение реальных строк: [1,65] и [31,66]');
assert.strictEqual(actual.sources.own_clan_pages,64);
const rules=data('SQR_SOURCE_RULES'),steps=data('SQR_STEP_SOURCES'),local=['archive','discord','roster_cache','snapshots'];
for(const sources of Object.values(steps)) for(const s of sources) assert(s in rules||local.includes(s),s);
for(let i=0;i<1000;i++) observe('profiles','obj-'+i,'availability',100+i/100);
assert(state('profiles').failures.length<=6);
assert(Buffer.byteLength(run('PropertiesService.getScriptProperties().getProperty(SQR_SOURCE_PROP)'))<7500);
const clanBefore=rows().filter(r=>r[0]==='clan_pages').length;
p.call('sqrSourcePrune_',ss,new Date('2027-03-01T00:00:00Z'),{clan_pages:start+21*minute});
assert.strictEqual(rows().filter(r=>r[0]==='clan_pages').length,clanBefore,'границы, нужные восстановлению, сохраняются');
p.call('sqrSourcePrune_',ss,new Date('2027-03-01T00:00:00Z'));
assert(rows().some(r=>r[0]==='profiles'&&r[2]==='unavailable'),'открытый интервал не удалён');
assert.strictEqual(rows().filter(r=>r[0]==='clan_pages').length,1,'старые закрытые переходы удалены, последняя граница сохранена');
run(`var originalSheet=sqrSheet_; sqrSheet_=function(){throw new Error('storage failed');};`);
assert.doesNotThrow(()=>observe('scraperapi','x','rate_limit',120));run('sqrSheet_=originalSheet');
console.log('Пороги, редкая наша страница, восстановление, unknown, bounded storage и объединение реальных интервалов — OK');

// Времена и ошибки из журнала 06.11, объекты обезличены. Успехи не выдумываем.
const q=load({secrets:'example'});q.call('setup');const qr=s=>vm.runInContext(s,q.ctx), qs=qr('SpreadsheetApp.getActiveSpreadsheet()');
for(const e of require('./fixtures/source-20261106.json')){
 const outcome=q.call('sqrSourceClass_',e.source,e.code,e.reason,true);
 q.call('sqrSourceObserve_',qs,e.source,e.object,outcome,e.reason,new Date(e.at));
}
const journal=qs.getSheetByName(qr('SQR_SOURCE_SHEET'));
const observed=journal.getRange(2,1,journal.getLastRow()-1,8).getValues();
const historical=q.call('sqrSourceIntervals_',observed,Date.parse('2026-11-06T00:35:00Z'),Date.parse('2026-11-06T00:38:00Z'));
assert(Math.abs(historical.degraded_min-100/60)<1e-9);
assert.strictEqual(historical.sources.own_clan_pages,undefined,'одного реального 404 недостаточно');
assert.strictEqual(historical.history_complete,false,'фрагмент журнала не доказывает здоровье суток');
console.log('Обезличенная последовательность 06.11: открытый общий интервал 00:36:20–00:38:00 UTC — OK');
