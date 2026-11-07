'use strict';
const assert = require('assert');
const vm = require('vm');
const {load} = require('./harness');
const p=load({secrets:'example'});
assert.deepStrictEqual(p.loadErrors, []);
const run=code=>vm.runInContext(code,p.ctx);
const data=code=>JSON.parse(run(`JSON.stringify(${code})`));
p.call('setup');
run(`var ss=SpreadsheetApp.getActiveSpreadsheet();`);
const classify=(source,code,reason,first)=>p.call('sqrSourceClass_',source,code,reason,first);
assert.strictEqual(classify('cdn',404,'',false),'part_end');
assert.strictEqual(classify('cdn',404,'',true),'not_ready');
assert.strictEqual(classify('clan_pages',404,''),'availability');
assert.strictEqual(classify('cdn',0,'Address unavailable'),'availability');
assert.strictEqual(classify('profiles',0,'no profile data'),'unknown');
assert.strictEqual(classify('profiles',0,'no profile data https://login.gaijin.net/'),'availability');
assert.strictEqual(classify('profile_provider',429,''),'rate_limit');
assert.strictEqual(classify('cdn',503,''),'availability');
run(`sqrSourceObserve_(ss,'cdn','a','not_ready','404',new Date('2026-11-07T00:00:00Z'));`);
assert.strictEqual(run('ss.getSheetByName(SQR_SOURCE_SHEET)'), null, 'конец частей и свежий 404 не означают аварию');
run(`sqrSourceObserve_(ss,'cdn','a','availability','Address unavailable',new Date('2026-11-07T00:01:00Z'));
  sqrSourceObserve_(ss,'cdn','b','availability','timeout',new Date('2026-11-07T00:02:00Z'));`);
assert.strictEqual(run('ss.getSheetByName(SQR_SOURCE_SHEET).getLastRow()'),2,'повтор состояния не создаёт переход');
assert.strictEqual(data(`JSON.parse(PropertiesService.getScriptProperties().getProperty(SQR_SOURCE_PROP))`).cdn.since,'2026-11-07T00:01:00.000Z');
run(`sqrSourceObserve_(ss,'cdn','a','unknown','нет подробностей',new Date('2026-11-07T00:03:00Z'));`);
assert.strictEqual(data(`JSON.parse(PropertiesService.getScriptProperties().getProperty(SQR_SOURCE_PROP))`).cdn.state,'unavailable','неизвестный ответ не закрывает сбой');
run(`sqrSourceObserve_(ss,'cdn','a','success','HTTP 206',new Date('2026-11-07T00:06:00Z'));`);
const closed=data('ss.getSheetByName(SQR_SOURCE_SHEET).getRange(3,1,1,7).getValues()')[0];
assert.deepStrictEqual(closed.slice(0,5),['cdn','unavailable','available','2026-11-07T00:01:00.000Z','2026-11-07T00:06:00.000Z']);
assert(run('systemSheets_().indexOf(SQR_SOURCE_SHEET) >= 0'));
assert(!run('SQR_SOURCE_PROP').startsWith('SQR_'),'старые очистители состояния не затрагивают новый ключ');
const minute=60000;
const rows=[
 ['cdn','unknown','unavailable',new Date(0).toISOString(),new Date(0).toISOString()],
 ['clan_pages','unknown','unavailable',new Date(2*minute).toISOString(),new Date(2*minute).toISOString()],
 ['cdn','unavailable','available',new Date(0).toISOString(),new Date(5*minute).toISOString()],
 ['clan_pages','unavailable','available',new Date(2*minute).toISOString(),new Date(8*minute).toISOString()]
];
const intervals=p.call('sqrSourceIntervals_',rows,0,10*minute);
assert.strictEqual(intervals.degraded_min,8,'перекрывающиеся аварии не складываются');
assert.deepStrictEqual(JSON.parse(JSON.stringify(intervals.sources)),{cdn:5,clan_pages:6});
assert.strictEqual(intervals.history_complete,false,'отсутствие истории не означает здоровые сутки');
assert.strictEqual(p.call('sqrSourceIntervals_',rows.slice(0,2),0,10*minute).degraded_min,10,'открытые интервалы доходят до конца замера');
const all=['cdn','clan_pages','profiles','replay_api'].map(s=>[s,'unknown','available',new Date(0).toISOString(),new Date(0).toISOString()]);
assert.strictEqual(p.call('sqrSourceIntervals_',all,minute,10*minute).history_complete,true);
run(`var savedResult={ok:false,error:'HTTP 404'};
  var identity=sqrSourceResult_(ss,'clan_pages','other',savedResult)===savedResult;
  var originalSheet=sqrSheet_; sqrSheet_=function(){throw new Error('storage failed');};
  var unaffected=sqrSourceResult_(ss,'replay_api','player',{ok:true}); sqrSheet_=originalSheet;`);
assert.strictEqual(run('identity'),true,'результат запроса не меняется');
assert.strictEqual(run('unaffected.ok'),true,'ошибка журнала не ломает запрос');
console.log('Состояния источников: классы ошибок, переходы, сохранение, служебный лист, объединение интервалов и неизвестная история — OK');
