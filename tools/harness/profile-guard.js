'use strict';
const assert=require('assert'),vm=require('vm');
const {load}=require('./harness');
function fixture(){
 const p=load({secrets:'example'});assert.deepStrictEqual(p.loadErrors,[]);p.call('setup');
 const run=s=>vm.runInContext(s,p.ctx),data=s=>JSON.parse(run(`JSON.stringify(${s})`));
 run(`var OriginalDate=Date,clock=Date.parse('2026-11-07T18:00:00Z');
 Date=class extends OriginalDate{constructor(...args){super(...(args.length?args:[clock]));}static now(){return clock;}};
 var ss=SpreadsheetApp.getActiveSpreadsheet(),requests=0,mode='fail';
 proxyPool_=()=>[{id:1,service:'firecrawl'}];proxyActiveId_=()=>1;proxyBurned_=()=>false;
 fetchPlayerProfile_=()=>{requests++;return mode==='ok'?{ok:true,httpStatus:200,provider:'firecrawl',
 raw:'[=TEST=](https://warthunder.com/en/community/claninfo/Example)'}:
 {ok:false,httpStatus:mode==='network'?503:200,provider:'firecrawl',reason:mode==='network'?'HTTP 503':'no profile data'};};
 var ctx=sqroContext_(ss,clock+1000000);`);
 return {p,run,data};
}
{
 const {run,data}=fixture();
 run(`sqroProbe_(ctx,'A');sqroProbe_(ctx,'A');`);
 assert.strictEqual(run('requests'),1,'один ник не создаёт серию из трёх проб');
 run(`sqroProbe_(ctx,'B');sqroProbe_(ctx,'C');sqroProbe_(ctx,'D');`);
 assert.strictEqual(run('requests'),3);assert.strictEqual(run('ctx.probesToday'),3);
 assert.strictEqual(run('sqroCanProbe_(ctx)'),false);
 assert.strictEqual(data(`JSON.parse(PropertiesService.getScriptProperties().getProperty(SQRO.PROP_PROFILE_CHECK))`).until,run('clock')+1800000);
 run(`sqroSave_(ctx);ctx=sqroContext_(ss,clock+1000000);sqroProbe_(ctx,'D');`);
 assert.strictEqual(run('requests'),3,'пауза переживает создание нового контекста');
 run(`ctx.clans.cached={fetchedMs:clock,roster:{A:'01.01.2026'}};`);
 assert(run(`!!sqroFreshClan_(ctx,'cached')`),'кэш работает во время паузы профилей');
 run(`clock+=1799999;ctx=sqroContext_(ss,clock+1000000);sqroProbe_(ctx,'D');`);
 assert.strictEqual(run('requests'),3);
 run(`clock+=2;ctx=sqroContext_(ss,clock+1000000);sqroProbe_(ctx,'A');sqroProbe_(ctx,'E');`);
 assert.strictEqual(run('requests'),4,'после паузы только одна неудачная контрольная проба');
 run(`sqroSave_(ctx);ctx=sqroContext_(ss,clock+1000000);sqroProbe_(ctx,'F');`);
 assert.strictEqual(run('requests'),4,'неуспешный контроль возобновляет паузу');
 run(`clock+=1800001;mode='ok';ctx=sqroContext_(ss,clock+1000000);sqroProbe_(ctx,'A');sqroProbe_(ctx,'F');`);
 assert.strictEqual(run('requests'),6,'успешный контроль открывает дальнейшие пробы');
 assert.strictEqual(run('PropertiesService.getScriptProperties().getProperty(SQRO.PROP_PROFILE_CHECK)'),null);
 const sources=data(`JSON.parse(PropertiesService.getScriptProperties().getProperty(SQR_SOURCE_PROP))`);
 assert.notStrictEqual(sources.profiles.state,'unavailable','неоднозначность не доказывает аварию сайта');
}
{
 const {run}=fixture();
 run(`sqroProbe_(ctx,'solo');sqroSave_(ctx);clock+=600000;
 ctx=sqroContext_(ss,clock+1000000);sqroProbe_(ctx,'solo');`);
 assert.strictEqual(run('requests'),1,'одиночный fail откладывает ник на 30 минут');
 assert.strictEqual(run('ctx.negative.solo'),undefined,'короткая отсрочка не является недельным отрицательным кэшем');
 run(`clock+=1200001;ctx=sqroContext_(ss,clock+1000000);sqroProbe_(ctx,'solo');`);
 assert.strictEqual(run('requests'),2);
}
{
 const {run}=fixture();
 run(`sqroProbe_(ctx,'A');sqroProbe_(ctx,'B');mode='ok';sqroProbe_(ctx,'success');
 mode='fail';sqroProbe_(ctx,'C');sqroProbe_(ctx,'D');`);
 assert.strictEqual(run('PropertiesService.getScriptProperties().getProperty(SQRO.PROP_PROFILE_CHECK)'),null,'успех разрывает серию');
 run(`mode='network';sqroProbe_(ctx,'network');mode='fail';sqroProbe_(ctx,'E');sqroProbe_(ctx,'F');`);
 assert.strictEqual(run('PropertiesService.getScriptProperties().getProperty(SQRO.PROP_PROFILE_CHECK)'),null,'другой класс ошибки разрывает неоднозначную серию');
 run(`sqroProbe_(ctx,'G');`);
 assert(run('ctx.noProbes'));
}
{
 const {run,data}=fixture();
 run(`sqrSourceObserve_(ss,'clan_pages','a','availability','HTTP 404',new Date(clock));
 sqrSourceObserve_(ss,'clan_pages','b','availability','HTTP 404',new Date(clock+1));
 sqrSourceObserve_(ss,'clan_pages','c','availability','HTTP 404',new Date(clock+2));
 clock+=3;sqrSourceObserve_(ss,'own_clan_pages','our','success','valid roster',new Date(clock));clock+=20*60000;
 fetchClanHtml_=()=>{throw new Error('свежий контроль не требует нового запроса');};`);
 assert(run('sqrClanPagesReady_(ctx)'),'наш ростер свежий и через 20 минут');
 run(`sqrSourceObserve_(ss,'clan_pages','old-a','availability','HTTP 404',new Date(clock));
 sqrSourceObserve_(ss,'clan_pages','old-b','availability','HTTP 404',new Date(clock+1));
 sqrSourceObserve_(ss,'clan_pages','old-c','availability','HTTP 404',new Date(clock+2));`);
 assert.strictEqual(data(`JSON.parse(PropertiesService.getScriptProperties().getProperty(SQR_SOURCE_PROP)).clan_pages`).state,'available');
 run(`clock+=11*60000;
 sqrSourceObserve_(ss,'clan_pages','x','availability','HTTP 404',new Date(clock));
 sqrSourceObserve_(ss,'clan_pages','y','availability','HTTP 404',new Date(clock+1));
 sqrSourceObserve_(ss,'clan_pages','z','availability','HTTP 404',new Date(clock+2));`);
 assert.strictEqual(data(`JSON.parse(PropertiesService.getScriptProperties().getProperty(SQR_SOURCE_PROP)).clan_pages`).state,'unavailable','после 30 минут старый успех не подавляет новые ошибки');
}
console.log('Неоднозначные профили: 3 разных ника, пауза 30 минут, один контроль, восстановление, короткий fail и свежесть ростера — OK');
