'use strict';
const assert=require('assert'),vm=require('vm'),crypto=require('crypto');
const {load}=require('./harness');
function fixture(){
 const p=load({secrets:'example'});assert.deepStrictEqual(p.loadErrors,[]);p.call('setup');
 const run=s=>vm.runInContext(s,p.ctx), data=s=>JSON.parse(run(`JSON.stringify(${s})`));
 run(`var OriginalDate=Date,clock=Date.parse('2026-11-07T18:00:00Z');
 Date=class extends OriginalDate{constructor(...args){super(...(args.length?args:[clock]));}static now(){return clock;}};
 var ss=SpreadsheetApp.getActiveSpreadsheet();Utilities.sleep=()=>{};`);
 return {p,run,data};
}
{
 const {run}=fixture();
 run(`proxyCurrent_=()=>({id:1,service:'firecrawl'});proxyAdvance_=()=>null;
 proxyFetch_=()=>({ok:false,keyFault:'quota',status:'⚠️'});var ordinary=proxyFetchProfile_('A');`);
 assert.strictEqual(run('ordinary.status'),'🔑');
 run(`var changes=0;proxyActiveId_=()=>1;proxyCurrent_=()=>{throw new Error('limited selection changed active key');};
 proxySetActive_=()=>{changes++;};proxyPool_=()=>[{id:1,service:'firecrawl'},{id:2,service:'scraperapi'}];
 proxyBurned_=()=>false;proxyFetch_=(nick,e)=>({ok:true,used:e.id});
 var limited=proxyFetchProfile_('A',{allowedServices:['scraperapi']});`);
 assert.strictEqual(run('limited.used'),2);assert.strictEqual(run('changes'),0);
}
{
 const {run,data}=fixture();
 run(`proxyPool_=()=>[{id:1,service:'firecrawl'}];proxyActiveId_=()=>1;proxyBurned_=()=>false;
 var requests=0;fetchPlayerProfile_=()=>{requests++;return {ok:false,httpStatus:429,provider:'firecrawl',retryAfterMs:10000};};
 var ctx=sqroContext_(ss,clock+1000000);ctx.allowProfiles=false;sqroProbe_(ctx,'A');`);
 assert.strictEqual(run('requests'),0,'idle не начинает профиль даже с большим остатком');
 run(`ctx.allowProfiles=true;ctx.noProbes=false;sqroProbe_(ctx,'A');
 ctx.noProbes=false;ctx.blockedServices={};clock+=11000;ctx.deadline=clock+20000;sqroProbe_(ctx,'B');`);
 assert.strictEqual(run('requests'),1,'быстрый 429 не разрешает длинную пробу с остатком 20 с');
 run(`var oldCtx={costs:{}},otherCtx={costs:{}};
 sqrCostRecord_(oldCtx,'firecrawl',146000);sqrCostsSave_(oldCtx);
 sqrCostRecord_(otherCtx,'clan',1000);sqrCostsSave_(otherCtx);
 sqrCostRecord_(oldCtx,'firecrawl',1);sqrCostsSave_(oldCtx);`);
 const costs=data(`JSON.parse(PropertiesService.getScriptProperties().getProperty('WT_SQR_OPERATION_COST_V1'))`);
 assert.strictEqual(costs.firecrawl.estimate,146000);assert.strictEqual(costs.clan.estimate,1000);
 run(`var failCtx=sqroContext_(ss,clock+300000);fetchPlayerProfile_=()=>({ok:false,httpStatus:200,provider:'firecrawl',reason:'no profile data'});
 sqroProbe_(failCtx,'unknown-nick');`);
 assert.strictEqual(run(`failCtx.negative['unknown-nick']`),undefined);
 assert.strictEqual(run('failCtx.probesToday'),1,'неоднозначный ответ остаётся в лимите проб, не подтверждая сбой источника');
 run(`var probeSheet=sqrSheet_(ss,SQRO.PROBES,SQRO.PROBES_HDR);
 probeSheet.getRange(2,1,2,6).setValues([[new Date(clock).toISOString(),'old-failure','fail','',1,'sqr'],
 [new Date(clock).toISOString(),'confirmed-empty','noclan','',1,'sqr']]);var laterCtx=sqroContext_(ss,clock+300000);`);
 assert.strictEqual(run(`laterCtx.negative['old-failure']`),undefined,'старый неоднозначный fail тоже не блокирует неделю');
 assert.strictEqual(run(`laterCtx.negative['confirmed-empty']`),true);
}
{
 const {p,run}=fixture();
 p.ctx.Utilities.computeDigest=(_,s)=>Array.from(crypto.createHash('sha256').update(s).digest());
 run(`WT_SECRETS.GAIJIN_COOKIES='fixture-a';var reads=0,readConfig=getConfig_;
 getConfig_=(ss,key)=>{if(key==='replay_cookies_status')reads++;return readConfig(ss,key);};
 sqrSourceResult_(ss,'replay_api','A',{ok:false,httpStatus:401,error:'HTTP 401'});`);
 assert.strictEqual(run(`sqrSourceAllowed_('replay_api','A',true)`),false);
 run('clock+=3600001');assert.strictEqual(run(`sqrSourceAllowed_('replay_api','A',true)`),true);
 assert.strictEqual(run(`sqrSourceAllowed_('replay_api','B',true)`),false);
 run(`WT_SECRETS.GAIJIN_COOKIES='fixture-b'`);
 assert.strictEqual(run(`sqrSourceAllowed_('replay_api','B',true)`),true,'смена куки разрешает контроль немедленно');
 run(`sqrSourceResult_(ss,'replay_api','B',{ok:true,items:[]});`);
 assert.strictEqual(run(`readConfig(ss,'replay_cookies_status')`),'ok');
 const before=run('reads');run(`for(let i=0;i<10;i++)sqrSourceAllowed_('replay_api','A',true);`);
 assert.strictEqual(run('reads'),before,'Config не перечитывается на каждый запрос');
}
{
 const {p,run,data}=fixture();
 run(`sqrSourceObserve_(ss,'clan_pages','a','availability','HTTP 404',new Date(clock));
 sqrSourceObserve_(ss,'clan_pages','b','availability','HTTP 404',new Date(clock+1000));
 sqrSourceObserve_(ss,'clan_pages','c','availability','HTTP 404',new Date(clock+2000));
 clock+=3000;sqrSourceObserve_(ss,'own_clan_pages','our','success','valid roster',new Date(clock));
 var ctx=sqroContext_(ss,clock+300000);fetchClanHtml_=()=>({ok:false,error:'HTTP 404'});
 sqroFreshClan_(ctx,'renamed-clan');`);
 const health=data(`JSON.parse(PropertiesService.getScriptProperties().getProperty(SQR_SOURCE_PROP))`);
 assert.strictEqual(health.clan_pages.state,'available','известный рабочий ростер закрывает сбой хоста');
 assert.strictEqual(health.clan_pages.pauseMs,undefined,'404 одного старого имени не удваивает паузу');
 const a=new Date(run('clock')).toISOString(),b=new Date(run('clock')+10000).toISOString();
 const result=p.call('sqrSourceIntervals_',[
  ['firecrawl','available','unavailable',a,a],['firecrawl','unavailable','available',a,b]
 ],run('clock'),run('clock')+20000,[]);
 assert.strictEqual(result.site_degraded_min,0);assert.strictEqual(result.provider_limited_min,10/60);
}
for (const pageSize of [20,5]) {
 const {p,run,data}=fixture();
 run(`SQR.POLL_LIMIT=${pageSize}`);
 let cdn=false;const successes=new Map();
 const origin=run('clock'),ids=Array.from({length:20},(_,i)=>'battle-'+String(i).padStart(2,'0'));
 const items=ids.map((sid,i)=>({sessionIdHex:sid,clanBattle:true,isCompleted:true,startTime:(origin-600000-i*1000)/1000,endTime:(origin-300000-i*1000)/1000}));
 p.ctx.fetchReplaysForPlayer_=(_,size,page)=>({ok:true,items:items.slice((page-1)*size,page*size)});
 run(`WT_SECRETS.GAIJIN_COOKIES='fixture';sqrPollNicks_=()=>['A'];
 var roster={nicks:{A:true},uidByNick:{A:'1'},ids:{'1':true},ratings:{}};
 sqrRoster_=()=>roster;sqrSqb_=()=>false;sqrSqbRecent_=()=>[];
 sqrItem_=it=>({sid:it.sessionIdHex,completed:true,start:it.startTime*1000,end:it.endTime*1000,ours:['A'],members:[]});
 wtSqbScheduleTick_=()=>'';sqrsTurnover_=()=>'';sqrPrevWeekMeta_=()=>'';sqrLateAuditTick_=()=>'';
 sqrPhase_=()=>null;sqrReadRatings_=()=>null;sqroIdentify_=()=>'';sqrsMaybeRebuild_=()=>'';
 sqrEveningFinalize_=()=>'';sqrEveningFileRetry_=()=>'';sqrRefreshEvenings_=()=>'';
 sqrSaveState_({mode:'idle',since:clock-7200000,live:{},pend:{},pollCovered:{A:clock-60000},
 fix16:[],fixRate:[],fix17:true,fix18:true,fix20:true,fix23:true,fix31:true,fix37:true,fix30:true});`);
 p.ctx.sqrProcess_=(ss,sid)=>{
  if(!cdn)return {ok:false,deferred:true,reason:'CDN unavailable'};
  successes.set(sid,(successes.get(sid)||0)+1);
  const sh=p.call('sqrSheet_',ss,run('SQR.BATTLES'),run('SQR.BATTLES_HDR'));
  const b={session_id:sid,day:'2026-11-07|evening',ended_utc:new Date(origin-300000).toISOString(),result:'win'};
  sh.getRange(sh.getLastRow()+1,1,1,run('SQR.BATTLES_HDR.length')).setValues([Array.from(run('SQR.BATTLES_HDR'),k=>b[k]||'')]);
  p.call('sqrReadReset_');return {ok:true,endMs:origin-300000,day:b.day,ours:[]};
 };
 for(let i=0;i<5;i++)run(`sqrTick_(ss,new Date(clock),true);clock+=120000;`);
 const state=data('sqrState_()'),retries=data('sqrRetryRows_(ss)');
 assert.strictEqual(Object.keys(state.pend).length,16);assert.strictEqual(retries.length,4);
 assert.strictEqual(state.pollCovered.A,origin-60000,'переполнение замораживает покрытие через несколько страниц');
 assert.strictEqual(new Set(Object.keys(state.pend).concat(retries.map(r=>r.sid))).size,20);
 run(`clock+=13*3600000;sqrTick_(ss,new Date(clock),true);`);
 const late=data('sqrState_()');assert(late.pollGaps.A,'выход за окно поиска отмечен как разрыв');
 assert.strictEqual(Object.keys(late.pend).length+data('sqrRetryRows_(ss)').length,20,'SID пережили выход из окна выдачи');
 cdn=true;
 for(let i=0;i<5;i++)run(`clock+=600000;sqrTick_(ss,new Date(clock),true);`);
 assert.strictEqual(successes.size,20);assert([...successes.values()].every(n=>n===1));
 assert.strictEqual(data('sqrRetryRows_(ss)').length,0);
 console.log('CDN: 20 боёв, страница '+pageSize+', несколько тиков, 13 часов сбоя, затем добор 20/20 без дублей — OK');
}
console.log('Промежуточный выпуск: профильный бюджет, пул ключей, куки, Config, контроль хоста и отдельные метрики — OK');
