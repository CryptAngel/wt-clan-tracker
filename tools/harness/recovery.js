'use strict';
const assert=require('assert'),vm=require('vm');
const {load}=require('./harness');
const p=load({secrets:'example'});assert.deepStrictEqual(p.loadErrors,[]);p.call('setup');
const run=s=>vm.runInContext(s,p.ctx),data=s=>JSON.parse(run(`JSON.stringify(${s})`));
run(`var OriginalDate=Date,clock=Date.parse('2026-11-10T20:00:00Z');
Date=class extends OriginalDate{constructor(...args){super(...(args.length?args:[clock]));}static now(){return clock;}};
var ss=SpreadsheetApp.getActiveSpreadsheet(),now=new Date(clock),st={live:{},pend:{}};sqrSqb_=()=>false;
var battles=[
{session_id:'old',day:'2026-11-07|evening',ended_utc:'2026-11-07T18:00:00Z',result:'loss',enemy_tag:'TEST',msg_id:'old-message'},
{session_id:'today',day:'2026-11-10|evening',ended_utc:'2026-11-10T19:00:00Z',result:'win',msg_id:'today-message'},
{session_id:'late',day:'2026-11-06|evening',ended_utc:'2026-11-06T18:00:00Z',result:'win',msg_id:'late-message'}];
var bsh=sqrSheet_(ss,SQR.BATTLES,SQR.BATTLES_HDR.concat(SQRO.OPP_HDR));
bsh.getRange(2,1,battles.length,SQR.BATTLES_HDR.length).setValues(battles.map(b=>SQR.BATTLES_HDR.map(k=>b[k]||'')));
var source=sqrSheet_(ss,SQR_SOURCE_SHEET,SQR_SOURCE_HDR);
source.getRange(2,1,1,SQR_SOURCE_HDR.length).setValues([['clan_pages','unavailable','available',
'2026-11-06T00:00:00Z','2026-11-09T14:00:00Z','recovered','control','2026-11-09T14:00:00Z']]);
var ctx=sqrRecoverySeed_(ss,st,now),count=Object.keys(ctx.rows).length;
sqrRecoverySeed_(ss,st,now);`);
assert.strictEqual(run('ss.getSheetByName(SQRT.SHEET).getLastRow()'),run('count')+1,'повторный seed не дублирует задачи');
assert(run(`!!ctx.rows['identify:late']`),'поздно дописанный старый день в конце архива найден');
assert.strictEqual(data(`ctx.rows['identify:old'].sources`).clan_pages,'2026-11-06T00:00:00.000Z');
run(`sqrTaskPut_(ctx,'identify','old','unchanged',now,ctx.rows['identify:old'].progress,{profiles:'2026-11-07T00:00:00Z'});sqrTasksFlush_(ctx);`);
assert.strictEqual(data(`ctx.rows['identify:old'].sources`).profiles,'2026-11-07T00:00:00Z','новые ссылки на сбой сохраняются и без смены входных данных');
assert(run('systemSheets_().includes(SQRT.SHEET)'));
run(`var psh=sqrSheet_(ss,SQR.PLAYERS,SQR.PLAYERS_HDR);
var people=Array.from({length:8},(_,i)=>({session_id:'old',day:'2026-11-07|evening',side:'enemy',nick:'enemy-'+i,uid:String(i+100)}));
psh.getRange(2,1,8,SQR.PLAYERS_HDR.length).setValues(people.map(x=>SQR.PLAYERS_HDR.map(k=>x[k]||'')));
sqroWriteOpp_(ss,{old:{id_method:'unresolved'}});sqrReadReset_();
proxyPool_=()=>[{id:1,service:'firecrawl'}];proxyActiveId_=()=>1;proxyBurned_=()=>false;
var probes=0,patches=0;fetchPlayerProfile_=()=>{probes++;return {ok:true,httpStatus:200,provider:'firecrawl',raw:'[=TEST=](https://warthunder.com/en/community/claninfo/Example)'};};
fetchClanHtml_=()=>({ok:true,httpStatus:200,html:'fixture'});
sqroParseClanPage_=()=>({size:8,name:'Example',tagRaw:'=TEST=',rating:123,activity:1000,
roster:Object.fromEntries(people.map(x=>[x.nick,'01.10.2026'])),ratings:Object.fromEntries(people.map(x=>[x.nick,100]))});
sqrRateEdits_=(ss,edits)=>{if(!edits.rate.old)throw Error('массовая правка вместо одной карточки');patches++;return 1;};
sqrRecoveryJob_(ss,st,ctx,ctx.rows['identify:old'],now,clock+240000,true);sqrTasksFlush_(ctx);`);
assert.strictEqual(run(`ctx.rows['identify:old'].status`),'done');
assert.strictEqual(run('probes'),1);assert.strictEqual(run('patches'),1);
assert.strictEqual(run(`sqroReadOpp_(ss).old.id_method`),'recovery:probe','истёкший unresolved опознан с явной поздней меткой');
assert.strictEqual(run(`sqroReadOpp_(ss).old.enemy_match`),'8/8');
run(`sqrReadRatings_=()=>{throw Error('нельзя создавать исторический снимок текущими данными');};
sqrRecoveryJob_(ss,st,ctx,ctx.rows['audit:2026-11-07|evening'],now,clock+240000,true);sqrTasksFlush_(ctx);`);
assert.strictEqual(run(`ctx.rows['audit:2026-11-07|evening'].status`),'manual');
run(`var win=sqrSheet_(ss,SQR.WINDOWS,SQR.WINDOWS_HDR);
win.getRange(2,1,1,8).setValues([['2026-11-10T13:40:00Z','2026-11-10','evening','pre','2026S6','{"A":10}',100,'{"A":"1"}']]);
PropertiesService.getScriptProperties().setProperty('UID_MAP','{"A":"1"}');
sqrReadRatings_=()=>({ok:true,ts:new Date(clock),ratings:{A:20}});
sqrRecoveryJob_(ss,st,ctx,ctx.rows['audit:2026-11-10|evening'],now,clock+240000,true);sqrTasksFlush_(ctx);`);
assert.strictEqual(run(`ctx.rows['audit:2026-11-10|evening'].status`),'done');
assert.strictEqual(run(`ss.getSheetByName(SQR_AUDIT_SHEET).getLastRow()`),2,'поздний аудит записан один раз');
run(`sqrRecoveryJob_(ss,st,ctx,ctx.rows['audit:2026-11-10|evening'],now,clock+240000,true);`);
assert.strictEqual(run(`ss.getSheetByName(SQR_AUDIT_SHEET).getLastRow()`),2);
run(`bsh.getRange(3,SQR.BATTLES_HDR.indexOf('ended_utc')+1).setValue('2026-11-10T19:40:00Z');sqrReadReset_();
sqrRecoverySeed_(ss,st,now);`);
assert.strictEqual(run(`ctx.rows['audit:2026-11-10|evening'].status`),'pending','поздний бой переоткрывает тот же ключ');
run(`sqrRecoveryJob_(ss,st,ctx,ctx.rows['audit:2026-11-10|evening'],now,clock+240000,true);`);
assert.strictEqual(run(`ctx.rows['audit:2026-11-10|evening'].next_utc`),'2026-11-10T20:10:00.000Z');
run(`var retry=sqrSheet_(ss,SQR_RETRY_SHEET,SQR_RETRY_HDR);
retry.getRange(2,1,2,6).setValues([['network',6,now.toISOString(),'CDN недоступен: Address unavailable',now.toISOString(),'final'],
['semantic',6,now.toISOString(),'нет победителя',now.toISOString(),'final']]);
PropertiesService.getScriptProperties().setProperty(SQR_SOURCE_PROP,JSON.stringify({cdn:{state:'available',since:new Date(clock-3600000).toISOString()}}));`);
assert.strictEqual(run('sqrRecoveryReplayReset_(ss,now)'),0,'старый успех до ошибки не доказывает восстановление');
run(`PropertiesService.getScriptProperties().setProperty(SQR_SOURCE_PROP,JSON.stringify({cdn:{state:'available',since:now.toISOString()}}));
var reset=sqrRecoveryReplayReset_(ss,now);`);
assert.strictEqual(run('reset'),1);assert.strictEqual(run(`sqrRetryRows_(ss).find(r=>r.sid==='network').attempts`),0);
run(`sqrRetryPut_(ss,'network','нет итогов',now);retry.getRange(2,6).setValue('final');`);
assert.strictEqual(run('sqrRecoveryReplayReset_(ss,now)'),0,'один эпизод восстановления не перезапускается бесконечно');
assert.strictEqual(run(`sqrRetryRows_(ss).find(r=>r.sid==='semantic').status`),'final','семантический исход не объявляется сетевым сбоем');
// Приоритет смещается к следующей задаче после отсрочки, не застревает на первой.
run(`var sequence=[],originalJob=sqrRecoveryJob_;
sqrRecoveryJob_=(ss,st,ctx,job,now)=>{sequence.push(job.key);sqrTaskFinish_(ctx,job,'pending','wait',now);};
st.recoverySeedAt=clock;sqrRecoveryTick_(ss,st,now,clock+240000,false);sqrRecoveryTick_(ss,st,now,clock+19999,false);
sqrRecoveryJob_=originalJob;`);
assert.strictEqual(run('new Set(sequence).size'),2,'idle с бюджетом 20 секунд допускает визит после затрат на вход');
// Сохранение открытых задач и границ сбоя при узком обслуживании.
run(`sqrTasksFlush_(ctx);clock=Date.parse('2027-01-20T20:00:00Z');
sqrRecoveryMaintain_(ss,st,new Date(clock),clock+240000);SQR_TASKS_CACHE_=null;ctx=sqrTasks_(ss);`);
assert(run(`!!ctx.rows['audit:2026-11-07|evening']`),'manual остаётся открытой, не удаляется по возрасту');
assert(run(`ss.getSheetByName(SQR_SOURCE_SHEET).getLastRow()>1`),'граница сбоя, на которую есть ссылка, сохранена');
console.log('Восстановление: ключи/идемпотентность, поздний добор, unresolved, одна карточка, честный аудит, перезапуск CDN, справедливость и хранение — OK');
