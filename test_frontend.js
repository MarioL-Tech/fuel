// Optional headless checks: Node built-ins only, no browser or network.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');
const test = require('node:test');
const html = fs.readFileSync(__dirname + '/nutrition-overlay.html', 'utf8');
const script = html.split('<script>').at(-1).split('</script>')[0];
assert.match(script, /\nboot\(\);\s*$/);

test('only the current authenticated tab listener accepts a peer sign-out',async()=>{
  const {ctx,run}=app();
  const opened=[];
  ctx.BroadcastChannel=class {
    constructor(name){this.name=name;opened.push(this)}
    close(){this.closed=true}
    postMessage(){assert.fail('never echo received sign-out')}
  };
  let expired=0;
  ctx.expireSession=()=>{expired++;ctx.stopSignoutListener()};
  ctx.loadData=async()=>{};
  const login=()=>ctx.acceptSession({authenticated:true,csrf_token:'fixture'},run('authEpoch'));
  await login();
  const old=opened[0];
  for(const data of [null,{type:'signed-out'},'login',''])old.onmessage({data});
  run('authEpoch++');
  old.onmessage({data:'signed-out'});
  await login();
  assert.ok(old.closed);
  const current=opened[1];
  old.onmessage({data:'signed-out'});
  assert.equal(expired,0);
  current.onmessage({data:'signed-out'});
  current.onmessage({data:'signed-out'});
  assert.equal(expired,1);
  assert.ok(current.closed);
});

test('confirmed logout sends only a fixed notice; failed or stale logout does not notify',async()=>{
  for(const mode of ['success','unauthorized','cancel','error','invalid','stale','blocked']){
    const {ctx,run}=app();
    const notices=[],messages=[];
    ctx.BroadcastChannel=class {
      constructor(name){
        if(mode==='blocked')throw Error('disabled');
        assert.equal(name,'fuel.signout.v1');
      }
      postMessage(value){notices.push(value)}
      close(){}
    };
    ctx.showAuth=(_,message)=>messages.push(message);
    ctx.clearUserData=()=>run('authEpoch++;csrfToken=null;DATA=null');
    let sent=0;
    ctx.fetch=async path=>{
      assert.equal(path,'/api/auth/logout');
      sent++;
      return {ok:mode!=='error',status:mode==='unauthorized'?401:200,json:async()=>{
        if(mode==='stale')run('authEpoch++');
        return mode==='invalid'?{}:{authenticated:false};
      }};
    };
    if(mode==='cancel'){run('outbox=[{}]');ctx.confirm=()=>false}
    await ctx.logout();
    assert.equal(sent,mode==='cancel'?0:1);
    assert.deepEqual(notices,['success','unauthorized'].includes(mode)?['signed-out']:[]);
    assert.equal(messages.includes('logoutFailed'),['error','invalid'].includes(mode));
  }
});

test('sign-out warns about a failed tab discard without blocking logout or risking offline entries',async()=>{
  for(const language of ['en','de'])for(const mode of ['cancel','cleared','blocked','failed']){
    const {ctx,run,element}=app(language);
    const screen=element('authScreen'),de=language==='de';
    const left=mode==='blocked'||mode==='failed';
    const warning=de?/Keine Websitedaten löschen/:/Do not clear site data/;
    let removes=0,sent=0,release;
    const held=new Promise(resolve=>{release=resolve});
    const row={field:'note',date:'2026-03-29',value:'synthetic private note'};
    let saved=JSON.stringify([row]);
    ctx.sessionStorage={
      getItem(key){assert.equal(key,'fuel.pending.v1');return saved},
      removeItem(key){
        assert.equal(key,'fuel.pending.v1');
        removes++;
        if(left)throw Error('refused');
        saved=null;
      },
    };
    ctx.confirm=question=>{
      assert.match(question,de?/diesem Tab/:/this tab/);
      assert.match(question,de?/Offline-Kopie/:/offline copy/);
      return mode!=='cancel';
    };
    ctx.alert=()=>assert.fail('a modal alert would delay sign-out');
    ctx.clearUserData=()=>run('authEpoch++;csrfToken=null;DATA=null;resetSync()');
    ctx.document.documentElement={};
    element('authPassword').focus=()=>{};
    ctx.fetch=async path=>{
      assert.equal(path,'/api/auth/logout');
      sent++;
      await held;
      return {ok:mode!=='failed',status:mode==='failed'?503:200,json:async()=>({authenticated:false})};
    };
    run("authLanguage=navigator.language==='de'?'en':'de';outbox=JSON.parse(sessionStorage.getItem(outboxKey))");
    const pending=ctx.logout();
    if(mode==='cancel'){
      await pending;
      assert.equal(removes+sent,0);
      assert.equal(run('outbox.length'),1);
      continue;
    }
    assert.equal(removes,1);
    assert.equal(sent,1);
    assert.equal(run('DATA'),null);
    const check=()=>{
      assert.equal(screen.innerHTML.includes('id="tabStorageWarning"'),left);
      assert.equal(warning.test(screen.innerHTML),left);
      assert.doesNotMatch(screen.innerHTML,/synthetic private note/);
      assert.equal(screen.innerHTML.includes('aria-describedby="tabStorageWarning"'),left);
      if(left)assert.match(screen.innerHTML,de?/unverschlüsselt/:/unencrypted/);
    };
    check();
    release();await pending;
    check();
    assert.equal(screen.innerHTML.includes(run('authCopy[authLanguage].logoutFailed')),mode==='failed');
    assert.equal(saved,left?JSON.stringify([row]):null);
    if(left){
      element('authLanguage').onchange({target:{value:de?'en':'de'}});
      assert.match(screen.innerHTML,de?/Do not clear site data/:/Keine Websitedaten löschen/);
      ctx.showSync=()=>{};
      ctx.restoreOutbox();
      assert.equal(run('syncIssue'),'resume');
      ctx.showAuth();
      assert.doesNotMatch(screen.innerHTML,/tabStorageWarning/);
    }
  }
});

test('session cleanup revokes every export link, even when downloads overlap',async()=>{
  const {resolveObjectURL}=require('node:buffer');
  const {ctx,run,timers,element}=app();
  const links=[];
  Object.assign(ctx,{URL,Blob,applyTheme(){},closeDrawer(){}});
  ctx.document.body={appendChild(){}};
  ctx.document.createElement=()=>({style:{},click(){links.push(this.href)},remove(){}});
  element('onboarding').remove=()=>{};
  element('toast').classList.remove=()=>{};
  run("DATA.days[current]={note:'Synthetic Äpfel',water:0};csrfToken='fixture'");
  ctx.exportData();
  ctx.exportData();
  assert.equal(links.length,2);
  assert.notEqual(links[0],links[1]);
  assert.equal(ctx.window.__fuelLastExport,undefined);
  const read=async url=>JSON.parse(await resolveObjectURL(url).text());
  assert.equal((await read(links[0])).days['2026-01-01'].note,'Synthetic Äpfel');
  assert.equal((await read(links[1])).days['2026-01-01'].water,0);
  const [expire]=timers;
  expire();
  assert.equal(resolveObjectURL(links[0]),undefined);
  assert.ok(resolveObjectURL(links[1]));
  ctx.exportData();
  ctx.clearUserData();
  for(const url of links)assert.equal(resolveObjectURL(url),undefined);
  assert.equal(timers.size,0);
  ctx.exportData();
  assert.equal(links.length,3);
});

test('JSON export reads each date’s weight without rescanning the diary',async()=>{
  const {ctx,run}=app();
  const days={
    'undated':{weight:'99'},
    '2026-03-03':{weight:'71.275',sleep:{minutes:0,quality:null}},
    '2026-03-01':{weight:67.1234,note:'Äpfel 🍏'},
    '2026-03-02':{water:0},
    '2026-03-04':{weight:''},
    '2026-03-05':{weight:0},
    '2026-03-06':{weight:null},
    '2026-03-07':{weight:'-1'},
  };
  let scans=0,file;
  ctx.historyDays=new Proxy(days,{ownKeys(target){
    assert.equal(++scans,1,'export scanned the entire diary again');
    return Reflect.ownKeys(target);
  }});
  ctx.Blob=Blob;
  ctx.downloadExport=blob=>{file=blob};
  run('DATA.days=historyDays');
  ctx.exportData();
  const saved=JSON.parse(await file.text()).days;
  assert.deepEqual(Object.keys(saved),Object.keys(days).sort());
  for(const [key,day] of Object.entries(days)){
    const expected={...day,meals:[]};
    if(key==='2026-03-03')expected.weight=71.275;
    assert.deepEqual(saved[key],expected);
  }
  assert.equal(days['2026-03-03'].weight,'71.275');
  ctx.historyDays=days;
  run('DATA.days=historyDays');
  assert.deepEqual(structuredClone(ctx.weightEntries()),[
    {key:'2026-03-01',value:67.1234},{key:'2026-03-03',value:71.275},
  ]);
});

test('a failed download never leaves a live diary link or anchor',()=>{
  const {resolveObjectURL}=require('node:buffer');
  const {ctx,timers}=app();
  Object.assign(ctx,{URL,Blob});
  let link,removed=false;
  ctx.document.body={appendChild(){}};
  ctx.document.createElement=()=>({style:{},click(){link=this.href;throw Error('blocked')},remove(){removed=true}});
  assert.throws(()=>ctx.exportData(),/blocked/);
  assert.ok(link&&removed);
  assert.equal(resolveObjectURL(link),undefined);
  assert.equal(timers.size,0);
});

test('partial search hits distinguish missing, zero and small positive nutrients',()=>{
  for(const language of ['en','de']){
    const {ctx,run,element}=app(language);
    run("FOOD_RESULTS=[{name:'Partial',per100:{fat:0,iron_mg:0.02}}];renderFoodResults()");
    assert.match(element('foodResults').innerHTML,/— kcal<small>—g/);
    assert.equal(ctx.searchNutrient(0,0),'0');
    assert.equal(ctx.searchNutrient(0.04,1),language==='de'?'0,04':'0.04');
    const item=run('localFoodPortion(FOOD_RESULTS[0],50)');
    const day={meals:[{items:[item]}]};
    assert.equal(ctx.loggedAmount(day,'protein'),null);
    assert.equal(ctx.loggedAmount(day,'fat'),0);
    assert.equal(item.iron_mg,0.01);
  }
});

function app(language='en') {
  const timers = new Set();
  const elements = {};
  const element = id => elements[id] ??= {
    addEventListener(event, fn) { this[event] = fn; },
    replaceChildren() { this.innerHTML = ''; },
    querySelectorAll: () => [],
    classList: {toggle() {}},
  };
  const ctx = vm.createContext({
    structuredClone, AbortSignal, navigator: {language}, window: {addEventListener() {}},
    MutationObserver: class {observe() {}},
    document: {
      getElementById: element, querySelector: () => null,
      querySelectorAll: () => [], addEventListener() {},
    },
    setTimeout(fn) { timers.add(fn); return fn; },
    clearTimeout(fn) { timers.delete(fn); },
  });
  const run = code => vm.runInContext(code, ctx);
  run(fs.readFileSync(__dirname+'/static/connect.js','utf8'));
  run(fs.readFileSync(__dirname+'/static/attacks.js','utf8'));
  run(fs.readFileSync(__dirname+'/static/health.js','utf8'));
  for(const name of ['trackers','routines','medication','sleep','photo','vision','vault','offline-editor'])run(fs.readFileSync(__dirname+'/static/'+name+'.js','utf8'));
  run(fs.readFileSync(__dirname+'/static/offline-doses.js','utf8'));
  run(fs.readFileSync(__dirname+'/static/patterns.js','utf8'));
  run(script.replace(/\nboot\(\);\s*$/, ''));
  run("csrfToken='fixture'; loadedGeneration='fixture'; current='2026-01-01'; DATA={settings:{language:navigator.language},days:{}}");
  const refreshSelect=ctx.refreshSelect,render=ctx.render;
  ctx.refreshSelect = ctx.render = () => {};
  const writes = [], days = {};
  ctx.fetch = async (path, options) => {
    if(path==='/api/diary/sync'){
      assert.deepEqual(JSON.parse(options.body),{start:true});
      return {ok:true,status:200,json:async()=>({generation:'fixture'})};
    }
    assert.equal(JSON.parse(options.body).generation,'fixture');
    if(path==='/api/diary/water'){
      const {date,delta}=JSON.parse(options.body);
      writes.push({date,delta});
      const day=days[date]??={};
      day.water=Math.max(0,(day.water??0)+delta);
      return {ok:true,json:async()=>({data:structuredClone({days,settings:{language}})})};
    }
    assert.equal(path, '/api/data');
    const body=JSON.parse(options.body);
    const {day,set}=body.noteEdit?{day:body.noteEdit.date,set:{note:body.noteEdit.value}}:
      body.symptomEdit?{day:body.symptomEdit.date,set:{symptoms:body.symptomEdit.value}}:body;
    writes.push({day, set});
    days[day] = {...days[day], ...set};
    return {ok:true, json:async () => structuredClone({days, settings:{language}})};
  };
  return {ctx, run, element, elements, timers, writes, days, refreshSelect, render};
}

const reference=JSON.parse(fs.readFileSync(__dirname+'/static/foods.json','utf8'));
const austria=JSON.parse(fs.readFileSync(__dirname+'/static/austria.json','utf8'));

test('Austrian products use store tags, barcode strings and personal overrides',async()=>{
  const {ctx,run,element}=app('de');
  const catalog=ctx.indexAustria(austria);
  assert.equal(catalog.entries.length,7270);
  for(const [market,count] of Object.entries({BILLA:182,SPAR:283,Hofer:212,Lidl:35})){
    const matches=ctx.austrianMatches(catalog,'',market);
    assert.equal(matches.length,count);
    assert.ok(matches.every(item=>item.stores.includes(market)));
  }
  assert.equal(ctx.austrianMatches(catalog,'04184188','SPAR')[0].name,'Bio-Pesto rosso');
  assert.equal(ctx.austrianMatches(catalog,'04184188','Lidl').length,0);
  ctx.navigator.onLine=false;
  ctx.fetch=async path=>{assert.equal(path,'/static/austria.json');return {ok:true,json:async()=>austria}};
  element('foodMarket').value='Lidl';
  element('foodSearchInput').value='Amarena';
  run("DATA.myFoods=[{name:'Amarena unrelated',foodId:'custom:other'},{name:'Correction',foodId:'barcode:4014500059570',per100:{kcal:130}}]");
  await ctx.searchFoods();
  assert.equal(run("FOOD_RESULTS.find(f=>f.name==='Correction').per100.kcal"),130);
  assert.ok(!element('foodResults').innerHTML.includes('unrelated'));
});

test('public reference contains complete bilingual macro records and preserves missing values',()=>{
  const {ctx}=app('de'), core=ctx.indexCore(reference);
  assert.equal(reference.bls.length,7090);
  assert.equal(new Set(core.entries.map(x=>x.foodId)).size,7117);
  for(const [code,de,en,values] of reference.bls){
    assert.ok(code&&de&&en);
    assert.equal(values.length,17);
    assert.ok(values.slice(0,4).every(Number.isFinite));
    assert.ok(values.every(v=>v===null||(Number.isFinite(v)&&v>=0)));
  }
  const raw=ctx.coreMatches(core,'Reis roh')[0];
  assert.equal(raw.foodId,'bls:C352000');
  assert.equal(raw.per100.kcal,351);
  assert.equal(raw.per100.sodium_mg,15.768);
  assert.ok(!('vitamin_c_mg' in raw.per100));
  assert.equal(raw.per100.vitamin_d_ug,0);
  assert.ok(ctx.coreMatches(core,'Reis gekocht')[0].per100.kcal<150);
  for(const [query,name] of [['Semmel','Weizenbrötchen'],['Kaiserschmarrn','Kaiserschmarren'],
    ['Tofu','Tofu'],['Schnitzel','Wiener Schnitzel'],['Leberkäse','Leberkäse'],['apple','Apfel']]){
    assert.ok(ctx.coreMatches(core,query)[0].name.startsWith(name),query);
  }
  assert.equal(app().ctx.coreMatches(core,'Reis roh')[0].name,'White rice raw');
  assert.equal(ctx.spellingHint(core,'Apfle'),'Apfel');
  assert.equal(ctx.spellingHint(core,'Reis roh'),'');
});

test('full picker keeps scaled nutrients across display rounding and individual edits',()=>{
  const {ctx}=app();
  const per100=ctx.reviewedLabel({kcal:208,protein:0.04,carbs:20.02,fat:15.15,salt_g:1.25,sugars:0});
  const fields=['kcal','protein','carbs','fat','sodium_mg','sugars','fiber'];
  for(const grams of [0.1,7.3,75,100,156.7,100000]){
    const inline=ctx.localFoodPortion({per100},grams);
    for(const key of fields){
      const text=ctx.portionDisplay(ctx.portionAmount(per100,key,grams));
      assert.equal(ctx.pickerAmount(per100,key,grams,text),inline[key]??null);
    }
  }
  assert.equal(ctx.portionDisplay(ctx.portionAmount(per100,'protein',75)),'0.03');
  assert.equal(ctx.pickerAmount(per100,'protein',75,'0'),0);
  assert.equal(ctx.pickerAmount(per100,'protein',75,'1.234'),1.234);
  assert.equal(ctx.pickerAmount(per100,'fiber',75,'0'),0);
  assert.equal(ctx.portionAmount({fiber:null},'fiber',75),null);
  const precise={protein:1.234567890123};
  assert.equal(ctx.pickerAmount(precise,'protein',100,'1.23456789'),precise.protein);
});

test('portion overrides respect scaled sugars and saturates, including decimal boundaries',()=>{
  for(const language of ['en','de']){
    const {ctx}=app(language);
    const values=ctx.reviewedLabel({kcal:208,protein:12,carbs:22,fat:8,sugars:6,sat_fat:3});
    const fields=['carbs','fat'].map(macro=>({dataset:{macro},value:'1',
      setCustomValidity(message){this.message=message},reportValidity(){return !this.message}}));
    const check=()=>ctx.pickerValues(values,50,fields);
    assert.equal(check(),null);
    assert.match(fields[0].message,language==='de'?/Zucker: 3 g/:/Sugars: 3 g/);
    fields[0].value='3';
    assert.equal(check(),null);
    assert.match(fields[1].message,language==='de'?/Gesättigte Fettsäuren: 1,5 g/:/Saturated fat: 1\.5 g/);
    fields[1].value='1.5';
    assert.deepEqual({...check()},{carbs:3,fat:1.5});
    assert.equal(values.carbs,22);
    fields[0].value='0.3';
    assert.equal(ctx.pickerValues({carbs:1,sugars:0.1},300,fields).carbs,0.1*3);
    fields[0].value='0';
    assert.equal(ctx.pickerValues({sugars:0.00000001},10,fields),null);
    assert.equal(ctx.pickerValues({sugars:0},10,fields).carbs,0);
    assert.equal(ctx.pickerValues({},10,fields).carbs,0);
    // Unedited legacy source values are not rewritten or blocked by an unrelated edit.
    fields[0].value='2';
    assert.deepEqual({...ctx.pickerValues({carbs:2,sugars:3},100,fields)},{carbs:2,fat:1.5});
  }
});

test('encrypted manual meal names are checked intact for both creation and replacement',()=>{
  for(const language of ['en','de']){
    const {ctx}=app(language);
    ctx.crypto=require('node:crypto').webcrypto;
    const html=ctx.vaultFields('UTC');
    assert.doesNotMatch(html,/<input name="food"[^>]*maxlength/);
    assert.match(html,/<input name="food"[^>]*aria-describedby="privateFoodNameError"/);
    const fields={date:{value:'2026-03-26'},time:{value:'10:00'},kind:{value:'meal'},food:{value:'Original'}};
    for(const [key,valueAsNumber] of Object.entries({grams:100,kcal:200,protein:12,carbs:22,fat:8}))
      fields[key]={valueAsNumber};
    const original=ctx.newVaultEntry(fields),before=JSON.stringify(original);
    for(const prior of [undefined,original]){
      for(const name of ['A'.repeat(199)+' 2','🍎'.repeat(201)]){
        fields.food.value=name;
        assert.throws(()=>ctx.newVaultEntry(fields,{},null,prior),/200/);
        assert.equal(fields.food.value,name);
        assert.equal(JSON.stringify(original),before);
      }
      const exact='🍎'.repeat(199)+'2';
      fields.food.value=' '+exact+' ';
      const saved=ctx.newVaultEntry(fields,{},null,prior);
      assert.equal(saved.value.name,exact);
      assert.equal(saved.value.items[0].name,exact);
      assert.equal(saved.value.items[0].protein,12);
      assert.notEqual(saved.id,original.id);
    }
  }
});

test('manual portion limits apply to encrypted drafts as well as signed-in totals',()=>{
  for(const language of ['en','de']){
    const {ctx}=app(language);
    ctx.crypto=require('node:crypto').webcrypto;
    const fields={date:{value:'2026-03-29'},time:{value:'20:05'},kind:{value:'meal'},food:{value:'Dish'}};
    const read=(grams,totals)=>{
      for(const [key,valueAsNumber] of Object.entries({grams,...totals}))fields[key]={valueAsNumber};
      return ctx.newVaultEntry(fields).value.items[0];
    };
    const base={kcal:500,protein:11,carbs:20,fat:20};
    const valid=read(50,base);
    assert.equal(valid.protein,11);
    assert.equal(valid.kcal,500);
    assert.equal(read(100,{kcal:600,protein:24.6,carbs:39.7,fat:37.7}).fat,37.7);
    assert.equal(read(0.1,{kcal:0,protein:0,carbs:0,fat:0}).kcal,0);
    for(const [change,word] of [[{kcal:500.1},'kcal'],[{protein:11.1},'102 g'],
      ...['protein','carbs','fat'].map(k=>[{[k]:50.1},language==='de'?'Portionsgewicht':'portion weight'])]){
      const totals={...base,...change};
      const message=ctx.manualPortionError(totals,50,ctx.copy);
      assert.ok(message.includes(word));
      assert.throws(()=>read(50,totals),error=>error.message===message);
    }
  }
});

test('portion edits keep the label mass and calorie bounds at the chosen weight',()=>{
  for(const language of ['en','de']){
    const {ctx}=app(language);
    const label=ctx.reviewedLabel({kcal:208,protein:12,carbs:22,fat:8,sugars:6,sat_fat:3});
    const inputs=['kcal','protein','carbs','fat'].map(macro=>({dataset:{macro},
      setCustomValidity(message){this.message=message},reportValidity(){return !this.message}}));
    const check=(grams,edits,ref=label)=>{
      for(const field of inputs){
        const key=field.dataset.macro;
        field.value=String(edits[key]??ctx.portionDisplay(ctx.portionAmount(ref,key,grams)));
      }
      return ctx.pickerValues(ref,grams,inputs);
    };
    assert.equal(check(50,{protein:45}),null);
    assert.match(inputs[1].message,/102 g/);
    assert.equal(check(50,{protein:36}).protein,36);
    assert.equal(check(50,{protein:36.00001}),null);
    assert.equal(check(50,{protein:35,carbs:13}),null);
    assert.equal(check(50,{protein:50.1},{}),null);
    assert.match(inputs[1].message,language==='de'?/Portionsgewicht/:/portion weight/);
    assert.equal(check(50,{kcal:501}),null);
    assert.match(inputs[0].message,/kcal/);
    assert.equal(check(50,{kcal:500}).kcal,500);
    assert.equal(check(50,{carbs:48},{protein:7}),null);
    assert.deepEqual({...check(50,{carbs:47},{protein:7})},{protein:3.5,carbs:47});
    assert.equal(check(0.3,{protein:0.1,carbs:0.2,fat:0.006},{}).fat,0.006);
    // Historical inconsistencies are not a reason to block unrelated changes.
    const legacy={protein:80,carbs:60};
    assert.deepEqual({...check(50,{kcal:120},legacy)},{kcal:120,protein:40,carbs:30});
  }
});

test('inline photo and encrypted portions preserve the reference serving across edits',()=>{
  const {ctx}=app();
  const market=ctx.indexAustria(austria);
  const food=ctx.visionMatches([null,market],'0015840001643')[0];
  assert.equal(food.serving.g,150);
  const inline=ctx.localFoodPortion(food,75);
  assert.equal(inline.qty,'75 g');
  assert.equal(inline.serving.g,150);
  assert.equal(inline.kcal,food.per100.kcal*0.75);
  const edited=ctx.localFoodPortion(inline,30);
  inline.serving.g=1;
  assert.equal(food.serving.g,150);
  assert.equal(edited.serving.g,150);
  assert.equal(edited.qty,'30 g');
  assert.equal(edited.kcal,food.per100.kcal*0.3);
  const unknown=ctx.localFoodPortion({...food,serving:{g:null}},75);
  assert.equal(unknown.serving.g,null);
  assert.equal(ctx.localFoodPortion(unknown,30).serving.g,null);
});

test('photo, Austrian and private food searches require whole preparation words',()=>{
  const {ctx,run}=app();
  const core=ctx.indexCore(reference),market=ctx.indexAustria(austria);
  const saved=[
    {name:'Strawberry rice',foodId:'custom:1',brand:'',code:''},
    {name:'House grain',foodId:'bls:C352000',brand:'',code:''}
  ];
  ctx.saved=saved;
  run('DATA.myFoods=saved');
  for(const query of ['raw rice','Rice, RAW']){
    const photo=ctx.visionMatches([core,market],query);
    const offline=ctx.localFoodMatches([core,market],saved,query,'de');
    for(const rows of [photo,offline]){
      assert.equal(rows[0],saved[1]);
      assert.ok(!rows.some(food=>/strawberry/i.test(food.name)));
    }
    assert.ok(!ctx.austrianMatches(market,query,'AT').some(food=>/strawberry/i.test(food.name)));
  }
  assert.ok(ctx.austrianMatches(market,'strawberry rice','AT').length);
  assert.equal(ctx.visionMatches([null,null],'strawb')[0],saved[0]);
  for(const word of ['raw','cooked','fried','roh','gekocht','gebraten']){
    assert.equal(ctx.matchesFoodTerms([word],'prefix'+word),false);
    assert.equal(ctx.matchesFoodTerms([word],'rice '+word),true);
  }
});

test('photo and picker choices follow corrections, not refreshed object identity',()=>{
  const {ctx,run}=app();
  const original={foodId:'bls:C352000',name:'Rice',per100:{kcal:200},serving:{g:100}};
  const catalog={food:original,personal:false},personal={food:original,personal:true};
  assert.equal(ctx.foodChoiceChanged(catalog),false);
  assert.equal(ctx.foodChoiceChanged(personal),true);
  run('DATA.myFoods='+JSON.stringify([original]));
  assert.equal(ctx.foodChoiceChanged(catalog),true);
  assert.equal(ctx.foodChoiceChanged(personal),false);
  run('DATA.myFoods[0].per100.kcal=300');
  assert.equal(ctx.foodChoiceChanged(personal),true);
  run('DATA.myFoods=[{foodId:"barcode:04184188"}]');
  assert.equal(ctx.foodChoiceChanged({food:{code:'04184188'},personal:false}),true);
});

test('picker keeps the personal source on refresh and refuses changed portions before staging',async()=>{
  const {ctx,run,element}=app();
  const food={foodId:'barcode:04184188',code:'04184188',name:'Pesto',per100:{kcal:200}};
  ctx.original=food;
  run('DATA.myFoods=structuredClone([original]);SELECTED_FOOD=original');
  const button=element('addFoodButton'),portion=element('portionGrams'),staged=[],warnings=[];
  button.review={food,personal:true};
  portion.value='75';
  portion.reportValidity=()=>true;
  ctx.showToast=t=>warnings.push(t);
  const plate={addPortion:item=>{staged.push(item);return false}};
  await ctx.addSelectedFood(plate);
  assert.equal(staged[0].source,'My foods');
  run('DATA.myFoods[0].per100.kcal=300');
  await ctx.addSelectedFood(plate);
  run('DATA.myFoods=[]');
  await ctx.addSelectedFood(plate);
  button.review.personal=false;
  run('DATA.myFoods=[original]');
  await ctx.addSelectedFood(plate);
  assert.equal(staged.length,1);
  assert.equal(warnings.length,3);
  assert.equal(portion.value,'75');
});

function heldPicker(language){
  const {ctx,run,element}=app(language);
  const product={foodId:'barcode:04184188',name:'Pesto',brand:'',code:'04184188',serving:{g:100},
    per100:{kcal:200,protein:10,carbs:20,fat:4,fiber:0}};
  ctx.product=product;
  run('DATA.myFoods=[product]');
  const host=element('drawerContent'),picker=element('picker');
  let views=0,closes=0,finish;
  const writes=[];
  ctx.confirm=()=>true;
  ctx.personalList=ctx.presentDrawer=()=>{};
  ctx.closeDrawer=()=>{closes++;run('SELECTED_FOOD=null')};
  ctx.savePersonal=(id,food)=>new Promise(resolve=>{writes.push(food);finish=resolve});
  ctx.logFoodItem=item=>new Promise(resolve=>{writes.push(item);finish=resolve});
  element('drawer').classList.remove=()=>{};
  ctx.offerPlate=()=>{};
  ctx.document.createElement=()=>({querySelector:host.querySelector});
  picker.append=()=>{};
  let fields;
  ctx.document.getElementById=id=>fields?.['#'+id]??element(id);
  host.querySelector=selector=>fields[selector];
  ctx.document.querySelectorAll=selector=>selector.endsWith('[data-macro]')?[fields.kcal]:[];
  host.querySelectorAll=selector=>selector==='[data-portion]'?[fields.quick]:[fields.kcal];
  function open(food=product){
    if(fields)for(const field of Object.values(fields))field.isConnected=false;
    const node=()=>Object.assign(element('view'+(++views)),{isConnected:true,reportValidity:()=>true,
      focus(){this.focused=true}});
    fields={'.picker':picker,'#addFoodButton':node(),'#pickerNotice':node(),'#savePersonal':node(),
      '#removePersonal':node(),'#ingredient':node(),'#portionGrams':node(),quick:node(),kcal:node(),
      '#portionConflict':node(),'#portionExplanation':node(),'#keepPortion':node(),'#resetPortion':node()};
    const portion=fields['#portionGrams'];
    portion.value='100';
    portion.setCustomValidity=message=>{portion.error=message};
    Object.defineProperty(portion,'validity',{get:()=>({valid:!portion.error&&Number(portion.value)>0})});
    portion.reportValidity=()=>portion.validity.valid;
    fields.quick.dataset={portion:'125'};
    fields.kcal.dataset={macro:'kcal'};
    fields.kcal.setCustomValidity=()=>{};
    ctx.showFoodPicker(food);
    return fields;
  }
  return {ctx,run,open,writes,closes:()=>closes,finish:()=>finish(true)};
}

test('picker previews optional label nutrients at the chosen grams, never for a pending resize',async()=>{
  for(const language of ['en','de']){
    const a=heldPicker(language),de=language==='de';
    const per100=a.ctx.reviewedLabel({kcal:208,protein:12,carbs:22,fat:8,sugars:0,sat_fat:3,salt_g:1.25});
    const fields=a.open({foodId:'sample',name:'Sample',per100}),gram=fields['#portionGrams'];
    const extra=a.ctx.document.getElementById('portionExtras');
    const resize=value=>{gram.value=value;gram.input()};
    const check=(grams,sat,sodium)=>{
      const local=value=>String(value).replace('.',de?',':'.');
      assert.equal(extra.textContent,de?
        'Für '+local(grams)+' g: Zucker 0 g · Gesättigte Fettsäuren '+local(sat)+' g · Ballaststoffe — · Natrium '+local(sodium)+' mg':
        'For '+local(grams)+' g: Sugars 0 g · Saturated fat '+local(sat)+' g · Fibre — · Sodium '+local(sodium)+' mg');
    };
    check(100,3,500);
    resize('75.5');
    check(75.5,2.265,377.5);
    resize('');
    assert.equal(extra.textContent,'');
    resize('75');
    fields.kcal.value='180';
    fields.kcal.input();
    check(75,2.25,375);
    fields.quick.click();
    assert.equal(extra.textContent,'');
    fields['#keepPortion'].onclick();
    check(75,2.25,375);
    fields.quick.click();
    fields['#resetPortion'].onclick();
    check(125,3.75,625);
    const staged=[];
    await a.ctx.addSelectedFood({addPortion(item){staged.push(item);return false}});
    assert.deepEqual(staged.map(i=>[i.sugars,i.sat_fat,i.fiber,i.sodium_mg]),[[0,3.75,undefined,625]]);
    a.open({foodId:'second',name:'Another',per100:{kcal:150,sodium_mg:0}});
    assert.match(extra.textContent,de?/Zucker — .*Natrium 0 mg$/:/Sugars — .*Sodium 0 mg$/);
    a.open({foodId:'third',name:'No readings',per100:{kcal:150,iron_mg:2,fiber:null}});
    assert.equal(extra.textContent,'');
    assert.deepEqual(a.writes,[]);
  }
});

test('changed grams require a choice before using hand-adjusted picker totals',async()=>{
  for(const language of ['en','de']){
    const a=heldPicker(language),fields=a.open(),de=language==='de';
    const gram=fields['#portionGrams'],energy=fields.kcal,notice=fields['#portionConflict'];
    const keep=fields['#keepPortion'],reset=fields['#resetPortion'];
    const resize=value=>{gram.value=value;gram.input()};
    assert.equal(notice.hidden,true);
    resize('75.5');
    assert.equal(energy.value,'151');
    energy.value='142.125';
    energy.input();
    resize('75.50');
    assert.equal(energy.value,'142.125');
    assert.equal(notice.hidden,true);
    resize('');
    assert.equal(notice.hidden,false);
    assert.equal(reset.hidden,true);
    assert.equal(energy.readOnly,true);
    fields.quick.click();
    assert.match(fields['#portionExplanation'].textContent,de?/75,5 g/:/75\.5 g/);
    assert.match(keep.textContent,de?/75,5 g/:/75\.5 g/);
    assert.match(reset.textContent,/125 g/);
    assert.equal(energy.value,'142.125');
    assert.equal(gram.reportValidity(),false);
    assert.equal(reset.hidden,false);
    const staged=[];
    const plate={addPortion(item){staged.push(item);return false}};
    await a.ctx.addSelectedFood(plate);
    assert.equal(staged.length,0);
    fields['#ingredient'].onclick();
    assert.equal(a.run('recipeDraft.parts.length'),0);
    fields['#savePersonal'].onclick();
    assert.deepEqual(a.writes,[]);
    keep.onclick();
    assert.equal(gram.value,'75.5');
    assert.equal(gram.focused,true);
    assert.equal(energy.readOnly,false);
    assert.equal(gram.reportValidity(),true);
    assert.equal(energy.value,'142.125');
    assert.equal(notice.hidden,true);
    await a.ctx.addSelectedFood(plate);
    assert.equal(staged.length,1);
    assert.equal(staged[0].override,true);
    assert.equal(staged[0].qty,'75.5 g');
    assert.equal(staged[0].kcal,142.125);
    resize('150');
    resize('75.5');
    assert.equal(energy.value,'142.125');
    fields.quick.click();
    reset.onclick();
    assert.equal(notice.hidden,true);
    assert.equal(gram.reportValidity(),true);
    assert.equal(energy.value,'250');
    resize('100');
    assert.equal(energy.value,'200');
    await a.ctx.addSelectedFood(plate);
    assert.equal(staged.length,2);
    assert.equal(staged[1].override,false);
    assert.equal(staged[1].kcal,200);
  }
});

test('only the resolved portion becomes a recipe ingredient or a saved food',()=>{
  for(const action of ['#ingredient','#savePersonal'])for(const restore of [true,false]){
    const a=heldPicker('en'),fields=a.open(),gram=fields['#portionGrams'];
    a.ctx.renderRecipe=a.ctx.showToast=()=>{};
    gram.value='75';
    gram.input();
    fields.kcal.value='180';
    fields.kcal.input();
    fields.quick.click();
    fields[restore?'#keepPortion':'#resetPortion'].onclick();
    fields[action].onclick();
    const food=action==='#ingredient'?a.run('recipeDraft.parts[0]'):a.writes[0];
    assert.equal(food.serving?.g??food.g,restore?75:125);
    assert.equal(food.per100.kcal,restore?240:200);
    assert.equal(food.per100.protein,10);
  }
});

test('only the unchanged submitting portion picker closes after a delayed success',async()=>{
  for(const language of ['en','de'])for(const action of ['savePersonal','removePersonal','addFoodButton']){
    for(const mode of ['unchanged','macro','grams','quick','reopened','other','reverted']){
      const a=heldPicker(language);
      let fields=a.open();
      // One edit here and one on reopening: equal revision counts don't
      // make the replacement picker the submitting view.
      fields['#portionGrams'].value='75';
      fields['#portionGrams'].input();
      if(action==='addFoodButton')fields['#'+action].click();
      else fields['#'+action].onclick();
      assert.equal(a.writes.length,1);
      const submitted=a.writes[0];
      if(action==='removePersonal')assert.equal(submitted,null);
      else if(action==='savePersonal')assert.equal(submitted.serving.g,75);
      else assert.equal(submitted.kcal,150);
      if(mode==='reopened')fields=a.open();
      if(mode==='other')fields=a.open({...a.ctx.product,foodId:'custom:other',code:''});
      if(mode==='quick')fields.quick.click();
      if(mode==='reverted'){
        fields.quick.click();
        fields['#portionGrams'].value='75';
        fields['#portionGrams'].input();
      }
      if(mode==='grams'){
        fields['#portionGrams'].value='125';
        fields['#portionGrams'].input();
      }
      if(['macro','reopened','other'].includes(mode)){
        fields.kcal.value='233';
        fields.kcal.input();
      }
      a.finish();
      await new Promise(resolve=>setImmediate(resolve));
      assert.equal(a.closes(),mode==='unchanged'?1:0,action+' '+mode);
      assert.equal(a.writes.length,1);
      const notice=fields['#pickerNotice'].textContent||'';
      if(mode==='unchanged'||mode==='other'){assert.equal(notice,'');continue}
      const resized=['grams','quick'].includes(mode);
      assert.equal(fields['#portionGrams'].value,resized?'125':mode==='reopened'?'100':'75');
      assert.equal(fields.kcal.value,resized?'250':mode==='reverted'?'150':'233');
      const de=language==='de';
      assert.match(notice,action==='addFoodButton'?(de?/weiteren Eintrag/:/another entry/):
        action==='removePersonal'?(de?/entfernt/:/removed/):(de?/früheren Werte/:/earlier values/));
    }
  }
});

test('queued picker logs recheck corrections without moving to the newly selected date',async()=>{
  for(const direct of [false,true]){
    const {ctx,run,pending}=offlineApp('de');
    const food={name:'House',foodId:'custom:a',per100:{kcal:200}};
    const review={food,personal:true};
    ctx.original=food;
    run("DATA.settings.timezone='UTC'; DATA.myFoods=[original]");
    if(direct)run('generation=null');
    let requests=0;
    ctx.fetch=async()=>{requests++;throw Error('unexpected request')};
    run("writeQueue=Promise.resolve().then(()=>{DATA.myFoods=[]})");
    const save=ctx.logFoodItem({...food,source:'My foods'},review);
    run("current='2026-01-02'");
    await assert.rejects(save,/Meine Lebensmittel wurden geändert/);
    assert.equal(requests,0);
    assert.deepEqual(pending(),[]);
    if(!direct){
      run('DATA.myFoods=structuredClone([original])');
      const fresh=ctx.logFoodItem({...food,source:'My foods'},review);
      run("current='2026-01-03'");
      await fresh;
      assert.equal(pending()[0].date,'2026-01-02');
    }
  }
});

function photoReviewHost(append=()=>{}){
  const retry={},notice={focus(){this.focused=true}};
  return {append,retry,notice,isConnected:true,closest:()=>null,
    insertAdjacentHTML(where,markup){this.markup=markup},
    querySelector:s=>s==='[data-retry-foods]'?retry:notice};
}

test('photo review retries only missing public food lists and keeps a choice made during recovery',async()=>{
  for(const language of ['en','de']){
    const {ctx,run}=app(language),rows=[],reads=[],staged=[];
    const host=photoReviewHost(row=>rows.push(row)),de=language==='de';
    const query=de?'Reis':'Rice';
    run('DATA.myFoods=[{name:"Private",foodId:"custom:1",per100:{kcal:100}}]');
    let release;
    ctx.fetch=async path=>{
      reads.push(path);
      if(reads.length===1)return {ok:false};
      if(reads.length===2)return {ok:true,json:async()=>({products:{}})};
      if(reads.length===3)return {ok:true,json:async()=>({staples:[],bls:[]})};
      if(reads.length===4)return {ok:true,json:async()=>austria};
      return new Promise(resolve=>{release=()=>resolve({ok:true,json:async()=>reference})});
    };
    ctx.document.createElement=tag=>{
      if(tag!=='details')return {append(){}};
      const amount={valueAsNumber:75,validity:{valid:true}},preview={},add={};
      const review={querySelector:s=>({input:amount,p:preview,'[data-add]':add,'[data-review]':{}})[s]};
      const choice={dataset:{choice:0},isConnected:true,setAttribute(){}};
      const list={querySelectorAll:()=>[choice],append(){},contains:node=>node===choice};
      const input={value:'Private',focus(){ctx.document.activeElement=this}};
      const controls={summary:{focus(){}},input,'.vision-options':list,'.vision-change':{},'.vision-portion':review};
      return {isConnected:true,open:true,input,list,choice,review,add,querySelector:s=>controls[s]};
    };
    const guess={name:'Private',grams:100};
    await ctx.visionFoods(host,[guess,guess],{addPortion(item){staged.push(item);return true}},()=>true);
    assert.match(host.markup,de?/Listen erneut laden/:/Retry food lists/);
    assert.match(host.notice.textContent,de?/Core.*Österreich/:/Core.*Austria/);
    for(const row of rows)row.ontoggle();
    await host.retry.onclick();
    assert.match(host.notice.textContent,/Core/);
    assert.doesNotMatch(host.notice.textContent,/Austria|Österreich/);
    const loadCore=ctx.loadCore;
    let attempts=0;
    ctx.loadCore=()=>{attempts++;return loadCore()};
    ctx.loadAustria=()=>assert.fail('Austria already loaded');
    const pending=host.retry.onclick();
    const repeat=host.retry.onclick();
    assert.equal(attempts,1);
    rows[0].choice.onclick();
    rows[1].input.value=query;
    rows[1].input.oninput();
    ctx.document.activeElement=de?rows[1].choice:host.retry;
    release();
    await Promise.all([pending,repeat]);
    const core='/static/foods.json',market='/static/austria.json';
    assert.deepEqual(reads,[core,market,core,market,core]);
    assert.ok(host.retry.hidden);
    if(de)assert.equal(ctx.document.activeElement,rows[1].input);
    else assert.ok(host.notice.focused);
    assert.match(rows[1].list.innerHTML,/BLS|USDA/);
    assert.equal(rows[1].input.value,query);
    assert.equal(rows[1].review.hidden,true);
    assert.equal(rows[0].review.hidden,false);
    rows[0].add.onclick();
    assert.equal(staged.length,1);
    assert.equal(staged[0].foodId,'custom:1');
    assert.equal(staged[0].qty,'75 g');
  }
});

test('a late photo catalog retry cannot refresh a discarded result or another sign-in',async()=>{
  for(const retire of ['detach','signout']){
    const {ctx,run}=app(),host=photoReviewHost();
    let queries=0,loads=0,finish;
    ctx.loadCore=async()=>++loads===1?null:new Promise(resolve=>{finish=resolve});
    ctx.loadAustria=async()=>({entries:[]});
    ctx.visionMatches=()=>{queries++;return []};
    const controls={summary:{},input:{value:'rice'},'.vision-change':{},'.vision-options':{querySelectorAll:()=>[],contains:()=>false},
      '.vision-portion':{querySelector:()=>({})}};
    const row={open:true,querySelector:s=>controls[s]};
    ctx.document.createElement=()=>row;
    await ctx.visionFoods(host,[{name:'rice',grams:100}],{},()=>true);
    row.ontoggle();
    assert.equal(queries,1);
    const pending=host.retry.onclick();
    if(retire==='detach')host.isConnected=false;
    else run('authEpoch++');
    finish({entries:[]});
    await pending;
    assert.equal(queries,1);
    assert.equal(loads,2);
    assert.ok(!host.notice.focused);
  }
});

test('local photo and encrypted searches preserve preparation details beyond the old cutoffs',async()=>{
  const core=index=>index.entries.find(x=>x.foodId==='bls:C534400');
  for(const language of ['en','de']){
    const {ctx}=app(language),index=ctx.indexCore(reference);
    ctx.loadCore=async()=>index;
    ctx.loadAustria=async()=>null;
    const query=core(index)[language];
    assert.equal(ctx.visionMatches([index,null],query.slice(0,80))[0].foodId,'bls:C534300');
    assert.equal(ctx.visionMatches([index,null],query)[0].foodId,'bls:C534400');
    const input={value:query},notice={},add={},more={},list={querySelectorAll:()=>[]};
    const review={querySelector:s=>({input:{},p:{},'[data-add]':add,'[data-review]':more})[s]};
    const controls={summary:{},input,'.vision-change':notice,'.vision-options':list,'.vision-portion':review};
    const row={open:true,querySelector:s=>controls[s]};
    ctx.document.createElement=()=>row;
    await ctx.visionFoods(photoReviewHost(),[{name:'Demo',grams:75}],{},()=>true);
    const html=ctx.vaultFields('UTC',[],true);
    assert.doesNotMatch(html+row.innerHTML,/type="search"[^>]*maxlength/);
    assert.match(html,/aria-describedby="privateQueryError"/);
    row.ontoggle();
    assert.match(list.innerHTML,/C534400/);
    input.value='🍎'.repeat(300)+'Z';
    input.oninput();
    assert.equal(input.value.length,601);
    assert.match(notice.textContent,language==='de'?/Suchbegriff.*300/:/search.*300/);
    assert.equal(input.ariaInvalid,'true');
    assert.ok(review.hidden&&add.disabled&&more.disabled);
    input.value='  '+'🍎'.repeat(300)+' ';
    input.oninput();
    assert.equal(input.ariaInvalid,'false');
    assert.equal(notice.textContent,'');
  }
});

test('collapsed photo choices distinguish pending grams, invalid amounts and staged portions',async()=>{
  for(const language of ['en','de']){
    const {ctx}=app(language),rows=[],staged=[];
    ctx.loadCore=ctx.loadAustria=async()=>null;
    ctx.document.createElement=()=>{
      const food=austria.products[rows.length?'4005096027012':'4002566010260'];
      const amount={valueAsNumber:100,validity:{valid:true}},preview={},add={};
      const review={querySelector:s=>({input:amount,p:preview,'[data-add]':add,'[data-review]':{}})[s]};
      const choice={dataset:{choice:0},isConnected:true,setAttribute(){}};
      const list={querySelectorAll:()=>[choice]},summary={focus(){}};
      const controls={summary,input:{value:food.code},'.vision-options':list,'.vision-change':{},'.vision-portion':review};
      return {isConnected:true,open:true,food,choice,summary,amount,add,preview,querySelector:s=>controls[s]};
    };
    ctx.visionMatches=(_,code)=>[austria.products[code]];
    const guess={name:'Halloumi',grams:120};
    await ctx.visionFoods(photoReviewHost(row=>rows.push(row)),[guess,guess],{
      addPortion(item,remove){staged.push({item,remove});return true}
    },()=>true);
    const pending=language==='de'?'Nicht auf dem Teller':'Not on plate';
    const added=language==='de'?'Auf dem Teller':'On plate';
    const toggle=(row,open)=>{row.open=open;row.ontoggle()};
    for(const i of [1,0]){
      const row=rows[i],ref='visionFood'+i;
      const prefix=(language==='de'?'Vorschlag ':'Suggestion ')+(i+1);
      const original=prefix+' · Halloumi · ≈ 120 g';
      assert.equal(row.summary.textContent,original);
      for(const action of ['Add','More'])
        assert.ok(row.innerHTML.includes('aria-labelledby="'+ref+action+' '+ref+'Preview"'));
      row.ontoggle();
      row.choice.onclick();
      const product='Halloumi · '+row.food.brand+' · '+row.food.code+' · ';
      assert.ok(row.preview.textContent.startsWith(prefix+' · '+product+'100 g'));
      const heading=prefix+' · '+pending+' · '+product;
      toggle(row,false);
      assert.equal(row.summary.textContent,heading+'100 g');
      toggle(row,true);
      assert.equal(row.summary.textContent,original);
      row.amount.validity.valid=false;
      row.amount.oninput();
      toggle(row,false);
      assert.equal(row.summary.textContent,heading+(language==='de'?'Gramm prüfen.':'Check grams.'));
      assert.ok(row.add.disabled);
      toggle(row,true);
      row.amount.validity.valid=true;
      row.amount.valueAsNumber=75.5+i;
      row.amount.oninput();
      toggle(row,false);
      assert.equal(row.summary.textContent,heading+(75.5+i)+' g');
      assert.equal(staged.length,1-i);
      toggle(row,true);
      row.add.onclick();
      toggle(row,false);
      assert.equal(row.summary.textContent,prefix+' · '+added+' · '+product+(75.5+i)+' g');
      assert.equal(staged.at(-1).item.code,row.food.code);
      assert.equal(staged.at(-1).item.qty,(75.5+i)+' g');
    }
    staged[0].remove();
    assert.ok(rows[1].summary.textContent.includes(pending));
    assert.ok(rows[1].summary.textContent.endsWith('76.5 g'));
    assert.ok(rows[0].summary.textContent.includes(added));
    assert.ok(rows[0].summary.textContent.includes(rows[0].food.code));
  }
});

test('edited photo match must be chosen again before staging, with grams preserved',async()=>{
  const {ctx,run}=app();
  const food={foodId:'custom:demo',name:'Demo',brand:'',code:'',per100:{kcal:200}};
  run('DATA.myFoods='+JSON.stringify([food]));
  ctx.loadCore=ctx.loadAustria=async()=>null;
  const amount={value:'75',valueAsNumber:75,validity:{valid:true}},notice={},preview={},add={},more={};
  const review={querySelector:s=>({input:amount,p:preview,'[data-add]':add,'[data-review]':more})[s]};
  const input={value:'Demo'},summary={focus(){}};
  let choice;
  const list={querySelectorAll:()=>[choice={dataset:{choice:0},isConnected:true,setAttribute(){}}]};
  const row={isConnected:true,open:true,querySelector:s=>({
    summary,input,'.vision-options':list,'.vision-change':notice,'.vision-portion':review
  })[s]};
  ctx.document.createElement=()=>row;
  ctx.document.querySelectorAll=()=>[row];
  const staged=[];
  await ctx.visionFoods(photoReviewHost(),[{name:'Demo',grams:120}],{
    addPortion(item,remove){staged.push({item,remove});return true}
  },()=>true);
  row.ontoggle();
  choice.onclick();
  row.open=false;
  row.ontoggle();
  assert.match(summary.textContent,/Not on plate · Demo · 75 g/);
  assert.match(preview.textContent,/150/);
  assert.match(preview.textContent,/Protein — · Carbs — · Fat —/);
  run('DATA.myFoods=structuredClone(DATA.myFoods); DATA.myFoods[0].per100.kcal=300');
  ctx.refreshVisionChoices();
  assert.ok(review.hidden&&add.disabled&&more.disabled);
  assert.equal(summary.textContent,'Suggestion 1 · Demo · ≈ 120 g');
  assert.equal(preview.textContent,'');
  assert.match(notice.textContent,/again/);
  assert.equal(amount.value,'75');
  add.onclick();
  assert.equal(staged.length,0);
  row.open=true;
  row.ontoggle();
  choice.onclick();
  run('DATA.myFoods=structuredClone(DATA.myFoods)');
  ctx.refreshVisionChoices();
  add.onclick();
  assert.equal(staged[0].item.kcal,225);
  assert.equal(staged[0].item.source,'My foods');
  run('DATA.myFoods=[]');
  ctx.refreshVisionChoices();
  assert.equal(staged[0].item.per100.kcal,300);
  staged[0].remove();
  assert.ok(review.hidden&&add.disabled);
  assert.match(list.textContent,/available lists/);
});

test('photo preparation alternatives keep the search terms and require local results',()=>{
  for(const language of ['en','de']){
    const {ctx,run}=app(language);
    const indexes=[ctx.indexCore(reference),null];
    for(const [word,noun] of [['gekocht','Reis'],['gebraten','Hähnchenbrust'],['roh','Apfel']]){
      for(const suffix of ['e','en','er','em','es']){
        const query=word.toUpperCase()+suffix+' '+noun;
        const next=ctx.visionAlternative(indexes,query);
        assert.equal(next,word+' '+noun);
        assert.equal(ctx.visionAlternative(indexes,next),'');
      }
    }
    for(const query of ['vorgekochter Reis','ügekochter Reis','gekochter2 Reis','Rohschinken',
        'roheste Äpfel','gebratene Fantasieportion','fried rice','Rice, cooked']){
      assert.equal(ctx.visionAlternative(indexes,query),'');
    }
    assert.equal(ctx.visionAlternative([null,null],'gekochter Reis'),'');
    assert.equal(ctx.visionAlternative(indexes,'Reis (gekochter)'),'Reis (gekocht)');
    assert.equal(ctx.visionMatches(indexes,'gekochte Nudeln').length,0);
    const simple=ctx.visionAlternative(indexes,'gekochte Nudeln');
    assert.equal(simple,'gekocht Nudeln');
    const pasta=ctx.visionMatches(indexes,simple)[0];
    assert.equal(pasta.name,language==='de'?'Nudeln (gekocht)':'Pasta (cooked)');
    ctx.saved={...pasta,name:'House pasta'};
    run('DATA.myFoods=[saved]');
    assert.equal(ctx.visionMatches(indexes,simple)[0],ctx.saved);
  }
});

test('switching photo match pages clears the choice, keeps grams and requires a fresh selection',async()=>{
  const {ctx,run}=app();
  const foods=Array.from({length:7},(_,i)=>({foodId:'custom:'+i,name:'Demo '+i,per100:{kcal:100+i}}));
  run('DATA.myFoods='+JSON.stringify(foods));
  ctx.loadCore=ctx.loadAustria=async()=>null;
  const amount={value:'75',valueAsNumber:75,validity:{valid:true}},preview={},add={},more={};
  const review={querySelector:s=>({input:amount,p:preview,'[data-add]':add,'[data-review]':more})[s]};
  let nav,buttons;
  const list={
    querySelectorAll(){return buttons=Array.from(this.innerHTML.matchAll(/data-choice="(\d+)"/g),m=>
      ({dataset:{choice:m[1]},isConnected:true,focus(){this.focused=true},setAttribute(){}}))},
    querySelector:()=>buttons[0],append(node){nav=node.children}
  };
  const row={isConnected:true,open:true,querySelector:s=>({
    summary:{focus(){}},input:{value:'Demo'},'.vision-options':list,'.vision-change':{},'.vision-portion':review
  })[s]};
  ctx.document.createElement=tag=>tag==='details'?row:{isConnected:true,append(...children){this.children=children}};
  const staged=[];
  await ctx.visionFoods(photoReviewHost(),[{name:'Demo',grams:120}],{
    addPortion(item){staged.push(item);return true}
  },()=>true);
  row.ontoggle();
  assert.equal(buttons.length,6);
  assert.ok(nav[0].disabled&&!nav[2].disabled);
  buttons[0].onclick();
  nav[2].onclick();
  assert.equal(buttons.length,1);
  assert.ok(buttons[0].focused&&nav[2].disabled&&!nav[0].disabled);
  assert.ok(review.hidden&&add.disabled&&more.disabled);
  add.onclick();
  assert.equal(staged.length,0);
  buttons[0].onclick();
  add.onclick();
  assert.equal(staged[0].name,'Demo 6');
  assert.equal(staged[0].qty,'75 g');
});

test('photo pages keep the first product without dropping the displaced match or saved foods',()=>{
  const {ctx,run}=app('en');
  const indexes=[ctx.indexCore(reference),ctx.indexAustria(austria)];
  const all=ctx.localFoodMatches(indexes,[],'rice','en');
  const ranked=ctx.visionMatches(indexes,'rice');
  assert.equal(all.length,32);
  const ids=rows=>Array.from(rows,x=>x.foodId);
  assert.deepEqual(ids(ranked.slice(0,5)),ids(all.slice(0,5)));
  assert.equal(ranked[5].market,'AT');
  assert.equal(ranked[6].foodId,all[5].foodId);
  assert.deepEqual(ids(ranked).sort(),ids(all).sort());
  const saved=Array.from({length:7},(_,i)=>({foodId:'custom:'+i,name:'Rice '+i,brand:'',code:''}));
  run('DATA.myFoods='+JSON.stringify(saved));
  assert.deepEqual(ids(ctx.visionMatches(indexes,'rice').slice(0,7)),ids(saved));
});

test('photo matches use both local catalogs and retain corrected references and portion nutrients',()=>{
  const {ctx,run}=app('en');
  const core=ctx.indexCore(reference),market=ctx.indexAustria(austria);
  const matches=query=>ctx.visionMatches([core,market],query);
  const product=matches('04184188')[0];
  assert.equal(product.name,'Bio-Pesto rosso');
  assert.ok(matches('rice').some(row=>row.market==='AT'));
  assert.equal(matches('Reis roh')[0].name,'White rice raw');
  assert.equal(matches('!!').length,0);
  run("DATA.myFoods=[{foodId:'barcode:04184188',name:'Custom sauce',code:'04184188',brand:'',per100:{kcal:280,sugars:0}}]");
  const corrected=matches('Pesto rosso').find(item=>item.foodId===product.foodId);
  assert.equal(corrected.name,'Custom sauce');
  const item=ctx.localFoodPortion(corrected,75);
  assert.equal(item.kcal,210);
  assert.equal(item.sugars,0);
  assert.ok(!('sodium_mg' in item));
  assert.equal(ctx.visionMatches([null,null],'Custom')[0].name,'Custom sauce');
});

test('private catalog search is opt-in, cache-only and isolated from authenticated food state',async()=>{
  const {ctx,run}=app();
  const food={name:'Local roll',foodId:'bls:B511000',brand:'',code:'',recipe:{ingredients:['omit']},
    serving:{g:70},per100:{kcal:275,protein:7,carbs:51,fat:2}};
  const diary={days:{},myFoods:[food]};
  assert.ok(!('foods' in ctx.vaultSnapshot(diary,'2026-03-29')));
  const snapshot=ctx.vaultSnapshot(diary,'2026-03-29',[],true);
  assert.doesNotMatch(JSON.stringify(snapshot),/recipe|omit/);
  food.per100.kcal=899;
  run("DATA.myFoods=[{name:'Not in this copy',foodId:'bls:B511000'}]");
  const reads=[];
  ctx.activeShellName=async()=>'fuel-v32';
  ctx.caches={match:async(path,{cacheName})=>{
    assert.equal(cacheName,'fuel-v32');
    reads.push(path);
    return {ok:true,json:async()=>path.includes('austria')?austria:reference};
  }};
  let requests=0;
  ctx.fetch=()=>{requests++;throw Error('unexpected network')};
  const catalogs=await ctx.vaultCatalogs();
  const find=(text,language='de')=>ctx.localFoodMatches(catalogs,snapshot.foods,text,language)[0];
  assert.equal(find('Semmel').name,'Local roll');
  assert.equal(find('Semmel').per100.kcal,275);
  assert.equal(find('Reis roh','en').name,'White rice raw');
  assert.equal(find('04184188').name,'Bio-Pesto rosso');
  assert.deepEqual(reads,['/static/foods.json','/static/austria.json']);
  ctx.caches.match=async()=>{throw Error('cache evicted')};
  assert.equal(ctx.localFoodMatches(await ctx.vaultCatalogs(),snapshot.foods,'local roll','en')[0].name,'Local roll');
  assert.equal(requests,0);
});

test('private search shares in-flight reads and retries missing catalogs only in the active shell',async()=>{
  const {ctx}=app(),state={},reads=[];
  let shell=null,requests=0;
  ctx.fetch=()=>{requests++;throw Error('network')};
  ctx.activeShellName=async()=>shell;
  ctx.caches={match:async(path,{cacheName})=>{
    const market=path.endsWith('austria.json');
    reads.push([cacheName,market]);
    if(reads.length===2)throw Error('temporary read failure');
    if(reads.length===3)return {ok:true,json:async()=>({products:{}})};
    return {ok:true,json:async()=>market?austria:reference};
  }};
  assert.equal((await ctx.vaultCatalogs(state)).length,0);
  shell='fuel-v198';
  const [first,second]=await Promise.all([ctx.vaultCatalogs(state),ctx.vaultCatalogs(state)]);
  assert.equal(first,second);
  assert.ok(first[0]&&!first[1]);
  assert.equal((await ctx.vaultCatalogs(state))[1],null);
  shell='fuel-v199';
  const [core,market]=await ctx.vaultCatalogs(state);
  assert.notEqual(core,first[0]);
  assert.ok(market);
  assert.equal((await ctx.vaultCatalogs(state))[1],market);
  assert.deepEqual(reads,[['fuel-v198',false],['fuel-v198',true],['fuel-v198',true],
    ['fuel-v199',false],['fuel-v199',true]]);
  assert.equal(requests,0);
});

function offlineLabelFixture(language){
  const {ctx,run}=app(language);
  run('DATA=null;authLanguage=navigator.language');
  Object.assign(ctx,{crypto:require('node:crypto').webcrypto,TextEncoder,TextDecoder,atob,btoa});
  ctx.fetch=()=>assert.fail('no network');
  const fields={date:{value:'2026-03-29'},kind:{value:'label'},labelTime:{value:'11:05'},
    labelName:{value:'  Fig  Bar  '},labelGrams:{valueAsNumber:75}};
  const set=(key,n)=>fields['printed_'+key]={value:String(n??''),valueAsNumber:n??NaN};
  for(const key of run('Object.keys(labelLimits)'))set(key);
  for(const [key,n] of Object.entries({kcal:208,protein:12,carbs:22,fat:8,sugars:0,sat_fat:3,salt_g:1.25}))set(key,n);
  const draft=original=>ctx.newVaultEntry(fields,{scope:[]},null,original);
  return {ctx,fields,set,draft};
}

test('encrypted labels work without food search and retain printed units for later edits',()=>{
  for(const language of ['en','de']){
    const {ctx,fields,set,draft}=offlineLabelFixture(language);
    const html=ctx.vaultFields('UTC'),de=language==='de';
    assert.match(html,de?/Etikett pro 100 g/:/Label per 100 g/);
    assert.doesNotMatch(html,/name="query"|name="barcodePhoto"/);
    assert.equal([...html.matchAll(/name="printed_\w+"/g)].length,9);
    assert.equal([...html.matchAll(/name="printed_\w+" required/g)].length,4);
    const entry=draft(),item=entry.value.items[0];
    assert.equal(ctx.vaultEditKind(entry),'label');
    assert.equal(entry.field,'meal');
    assert.equal(entry.value.name,'Fig  Bar');
    assert.equal(entry.value.time,'11:05');
    assert.deepEqual({...item.per100},{kcal:208,protein:12,carbs:22,fat:8,sugars:0,sat_fat:3,sodium_mg:500});
    assert.equal(item.serving.g,null);
    assert.deepEqual([item.qty,item.kcal,item.protein,item.sat_fat,item.sugars,item.sodium_mg],['75 g',156,9,2.25,0,375]);
    assert.ok(!('fiber' in item));
    const text=ctx.vaultEntrySummary(entry);
    assert.match(text,/156 kcal.*375 mg/);
    assert.ok(text.includes(de?'Zucker: 0 g':'Sugars: 0 g'));
    assert.ok(text.includes(de?'Ballaststoffe: —':'Fibre: —'));
    fields.labelName.value='🍐'.repeat(200)+'x';
    assert.throws(()=>draft());
    fields.labelName.value='🍐'.repeat(200);
    assert.equal(draft().value.name,fields.labelName.value);
    for(const [key,invalid,valid] of [['sodium_mg',500,null],['carbs',21,22],['fat',2,8],['protein',null,12],
                                      ['kcal',1001,208],['sugars',23,0],['fiber',-1,null],['fat',90,8]]){
      if(key==='carbs')set('sugars',22);
      set(key,invalid);
      assert.throws(()=>draft(),key);
      set(key,valid);
    }
    set('salt_g',null);
    set('sodium_mg',0);
    const sodium=draft();
    ctx.loadVaultLabel(fields,entry);
    assert.equal(fields.labelName.value,'Fig  Bar');
    assert.equal(fields.labelGrams.value,75);
    assert.equal(fields.printed_salt_g.value,1.25);
    assert.equal(fields.printed_sodium_mg.value,'');
    assert.equal(fields.printed_sugars.value,0);
    ctx.loadVaultLabel(fields,sodium);
    assert.equal(fields.printed_salt_g.value,'');
    assert.equal(fields.printed_sodium_mg.value,0);
    fields.labelGrams.valueAsNumber=150;
    const edited=draft(sodium);
    assert.equal(edited.value.items[0].sodium_mg,0);
    assert.equal(edited.value.items[0].kcal,312);
    assert.notEqual(edited.id,sodium.id);
    assert.match(item.foodId,/^custom:[0-9a-f]{32}$/);
    assert.equal(edited.value.items[0].foodId,sodium.value.items[0].foodId);
  }
});

test('encrypted label metadata survives cold reads and grouping but never enters sync',async()=>{
  const {ctx,set,draft}=offlineLabelFixture('de'),pass='test-only local copy';
  const first=draft();
  set('salt_g',0);
  const second=draft();
  const plain={field:'meal',date:first.date,value:{name:'Pear',time:'07:10',items:[{name:'Pear',kcal:42}]}};
  let pending=[plain,first,second];
  for(const group of [false,true]){
    if(group)pending=ctx.combineVaultMeals(pending,[0,1,2],'Lunch','12:00');
    const sealed=await ctx.sealVaultDrafts({generation:'fixture',pending},pass);
    assert.match(sealed,/^pending:v17\./);
    const copy=await ctx.readDiary(sealed,pass),row=copy.pending[group?0:1];
    const op=ctx.vaultOperation(copy,row);
    assert.doesNotMatch(JSON.stringify(op),/"(?:salt|salt_g|label|portions)":/);
    assert.equal(op.value.items[group?1:0].sodium_mg,375);
    assert.match(ctx.vaultEntrySummary(row),/375 mg/);
    pending=group?ctx.splitVaultMeal(copy.pending,0):copy.pending;
    assert.deepEqual(Array.from(pending,e=>ctx.vaultEditKind(e)),['meal','label','label']);
    assert.equal(pending[1].label.salt,1.25);
    assert.equal(pending[2].label.salt,0);
    assert.equal(pending[1].value.time,'11:05');
  }
});

test('offline portion edits preserve measured zero, missing nutrients and original food values',()=>{
  const {ctx,run}=app();
  run('DATA=null');
  ctx.crypto=require('node:crypto').webcrypto;
  const food=ctx.coreMatches(ctx.indexCore(reference),'rice raw','en')[0];
  const fields={date:{value:'2026-03-29'},kind:{value:'catalog'},at:{value:'10:05'},amount:{valueAsNumber:50}};
  const entry=ctx.newVaultEntry(fields,{foods:[]},food);
  const item=entry.value.items[0];
  assert.equal(item.kcal,175.5);
  assert.equal(item.sodium_mg,7.884);
  assert.equal(item.vitamin_d_ug,0);
  assert.ok(!('vitamin_c_mg' in item));
  assert.equal(entry.field,'meal');
  assert.equal(entry.value.time,'10:05');
  food.per100.kcal=2;
  assert.equal(ctx.localFoodPortion(item,200).kcal,702);
  assert.throws(()=>ctx.localFoodPortion(item,0));
  assert.throws(()=>ctx.localFoodPortion(null,100));
});

test('offline search resolves a correction ahead of a changed core without sending its query',async()=>{
  const {ctx,run,element}=app();
  const calls=[];
  ctx.navigator.onLine=false;
  ctx.fetch=async path=>{calls.push(path);return {ok:true,json:async()=>path.includes('austria')?austria:reference}};
  run("DATA.myFoods=[{name:'My roll',foodId:'bls:B511000',per100:{kcal:275}}]");
  element('foodSearchInput').value='Semmel';
  await ctx.searchFoods();
  assert.equal(run('FOOD_RESULTS[0].name'),'My roll');
  assert.equal(run("FOOD_RESULTS.filter(f=>f.foodId==='bls:B511000').length"),1);
  assert.deepEqual(calls,['/static/foods.json','/static/austria.json']);
  ctx.navigator.onLine=true;
  ctx.apiGet=async path=>{calls.push(path);return []};
  await ctx.searchFoods();
  await ctx.searchFoods(true);
  assert.deepEqual(calls.slice(2),['/api/products?q=Semmel','/api/search?q=Semmel']);
});

test('recipe saves keep full names and protect a redrawn draft while the reply is pending',async()=>{
  for(const language of ['en','de']){
    const {ctx,element,run}=app(language);
    ctx.crypto=require('node:crypto').webcrypto;
    const form=element('recipeDraft'),error={},button={},event={preventDefault(){}};
    const title={value:'',isConnected:true,focus(){this.focused=true},setAttribute(k,v){this[k]=v}};
    form.elements={titleText:title,yieldGrams:{}};
    form.querySelector=s=>s==='#recipeNameError'?error:button;
    ctx.document.querySelector=()=>button;
    const writes=[];
    let finish;
    ctx.savePersonal=async(id,food)=>{writes.push(food);return new Promise(resolve=>{finish=resolve})};
    run("recipeDraft.parts.push({name:'Rice',g:100,per100:{kcal:200}});renderRecipe()");
    assert.doesNotMatch(form.innerHTML,/maxlength/i);
    const name='🍚'.repeat(299)+'A';
    for(const invalid of ['   ',name+'Z']){
      title.value=invalid;
      title.oninput();
      await form.onsubmit(event);
      assert.equal(run('recipeDraft.name'),invalid);
      assert.ok(title.focused&&!error.hidden);
      assert.equal(writes.length,0);
    }
    assert.match(error.textContent,language==='de'?/300 Zeichen/:/300 characters/);
    title.value=' '+name+' ';
    title.oninput();
    assert.ok(error.hidden);
    const saving=form.onsubmit(event);
    assert.equal(writes[0].name,name);
    run('renderRecipe()');
    assert.match(form.innerHTML,/type="submit" disabled/);
    await form.onsubmit(event);
    assert.equal(writes.length,1);
    run('recipeDraft.parts[0].per100.kcal=210;renderRecipe()');
    finish(true);
    await saving;
    assert.equal(run('recipeDraft.parts[0].per100.kcal'),210);
    assert.equal(button.disabled,false);
    const next=form.onsubmit(event);
    assert.equal(writes[1].per100.kcal,210);
    finish(false);
    await next;
    assert.equal(button.disabled,false);
    assert.equal(run('recipeDraft.name'),title.value);
  }
});

test('recipe nutrients use final cooked weight and require all ingredients to have a value',()=>{
  const {ctx}=app();
  const totals=ctx.recipeValues([
    {g:100,per100:{kcal:350,carbs:80,protein:7,fat:1,iron_mg:2,fiber:0}},
    {g:200,per100:{kcal:100,carbs:10,protein:2,fat:5,fiber:0}},
  ],400);
  assert.equal(totals.kcal,137.5);
  assert.equal(totals.fat,2.75);
  assert.equal(totals.fiber,0);
  assert.ok(!Object.hasOwn(totals,'iron_mg'));
});

for(const language of ['en','de']){
  test(language+': diary comparisons distinguish unknown from no and never infer attack-free days',()=>{
    const {ctx,run}=app(language);
    const end='2024-03-01';
    run("DATA.days={'2024-02-28':{water:100},'2024-02-29':{water:400,wellbeing:{pem:'unsure'}},'2024-03-01':{water:0,wellbeing:{pem:'no',fatigue:0},attacks:{a:{pain:0},b:{pain:7},c:{pain:null}}}}");
    const pairs=(field,lag=1)=>ctx.patternPairs(end,30,'water',field,lag);
    assert.equal(pairs('fatigue').length,0);
    run('DATA.profile={chronic_illness:true}');
    assert.equal(pairs('pem').length,1);
    assert.equal(pairs('pem')[0].y,0);
    assert.equal(pairs('fatigue')[0].x,400);
    assert.equal(pairs('fatigue')[0].y,0);
    assert.equal(pairs('migraine').length,1);
    assert.equal(pairs('migraine')[0].y,7);
    assert.equal(pairs('migraine',0).length,0);
    const result=ctx.patternResult(end,30,'water','pem',1);
    assert.match(result,language==='de'?/Mindestens 14/:/At least 14/);
    assert.match(result,/2024-02-29/);
    run("delete DATA.days['2024-02-29']");
    assert.equal(pairs('fatigue').length,0);
    run("outbox=[{}]");
    assert.equal(ctx.patternPairs(end,30,'water','pem',1).length,0);
  });
  test(language+': sleep in reports needs independent consent and uses the selected wake-date window',()=>{
    const {ctx,run}=app(language);
    const preview=(days=30)=>ctx.reportContent('2026-03-31',days,false,false,false,true);
    run(`DATA.days={
      '2026-03-01':{sleep:{minutes:1440,quality:1}},
      '2026-03-02':{sleep:{minutes:421,quality:null},note:'private'},
      '2026-03-28':{wellbeing:{fatigue:0}},
      '2026-03-29':{sleep:{minutes:0,quality:null}},
      '2026-03-31':{sleep:{minutes:480,quality:5},wellbeing:{fatigue:7}},
      '2026-04-01':{sleep:{minutes:55,quality:2}}
    }`);
    assert.equal(preview(),'');
    run('DATA.profile={chronic_illness:true}');
    const omitted=/Sleep|Schlaf|<b>2026-03-02|<b>2026-03-29|8 h 00/;
    assert.doesNotMatch(ctx.reportContent('2026-03-31',30),omitted);
    assert.doesNotMatch(ctx.reportContent('2026-03-31',30,true,true,true),omitted);
    const html=preview();
    assert.doesNotMatch(html,/private|2026-03-01|2026-04-01/);
    assert.match(html,/2026-03-02.*7 h 01 min · (Quality|Qualität): —/);
    assert.match(html,/2026-03-28.*(Sleep|Schlaf): —/);
    assert.match(html,/2026-03-29.*0 h 00 min · (Quality|Qualität): —/);
    assert.match(html,/2026-03-31.*8 h 00 min · (Quality|Qualität): 5\/5/);
    assert.doesNotMatch(preview(7),/7 h 01 min/);
    assert.match(preview(90),/24 h 00 min/);
    ctx.localStorage={getItem:key=>key==='fuel.hide.sleep'?'1':null};
    assert.doesNotMatch(preview(),omitted);
  });
  test(language+': negative symptom answers need separate report consent and are not ratings',()=>{
    const {ctx,run}=app(language),end='2026-03-31';
    const preview=(days,negative,sleep=false)=>ctx.reportContent(end,days,false,false,false,sleep,negative);
    run(`DATA.days={
      '2026-03-24':{symptoms:{nausea:false},note:'private'},
      '2026-03-25':{symptoms:{nausea:false,fatigue:true,dizziness:null,tiredness:0},sleep:{minutes:421,quality:null}},
      '2026-03-26':{symptoms:{fatigue:false},wellbeing:{fatigue:6}},
      '2026-03-27':{symptoms:{nausea:'false'}},
      '2026-04-01':{symptoms:{nausea:false}}
    }`);
    assert.equal(preview(30,true,true),'');
    run('DATA.profile={chronic_illness:true}');
    const negative=language==='de'?'Übelkeit: Nein':'Nausea: No';
    const fatigue=language==='de'?'Erschöpfung':'Fatigue';
    for(const html of [ctx.reportContent(end,30),ctx.reportContent(end,30,true,true,true,true)]){
      assert.doesNotMatch(html,/2026-03-24|Nausea|Übelkeit/);
    }
    const html=preview(30,true);
    assert.equal(html.split(negative).length-1,2);
    assert.ok(html.includes(fatigue+(language==='de'?': Ja':': Yes')));
    assert.ok(html.includes(fatigue+(language==='de'?': Nein':': No')));
    assert.ok(html.includes(fatigue+': 6'));
    assert.doesNotMatch(html,/private|2026-04-01|2026-03-27|7 h 01|Dizziness|Schwindel|Tiredness|Müdigkeit/);
    assert.doesNotMatch(preview(7,true),/2026-03-24/);
    assert.match(preview(90,true,true),/7 h 01 min/);
  });
  test(language+': report counts only supplied ratings and omits notes by default',()=>{
    const {ctx,run}=app(language);
    const end='2026-03-31';
    assert.equal(ctx.checkInPanel(end),'');
    assert.equal(ctx.healthPanel(end),'');
    assert.equal(ctx.reportContent(end,30),'');
    run("DATA.profile={chronic_illness:true};DATA.days={'2026-03-01':{symptoms:{pain:8}},'2026-04-01':{symptoms:{pain:8}}}");
    run("DATA.days['2026-03-02']={wellbeing:{energy:0,fatigue:null,exertion:null,pem:'no'},note:'secret'}");
    run("DATA.days['2026-03-31']={wellbeing:{energy:4,fatigue:0,exertion:null,pem:'unsure'},symptoms:{pain:0,nausea:true},attacks:{a:{start:'23:00',end:'2026-04-01T04:30',timezone:'UTC',pain:null,aura:false,medication:'<med>',triggers:'<hint>'}}}");
    const report=ctx.reportContent(end,30);
    assert.doesNotMatch(report,/secret|med&gt;|hint&gt;|2026-03-01|2026-04-01/);
    assert.match(report,/n = 2/);
    assert.match(report,/n = 1/);
    assert.match(report,/n = 0/);
    assert.match(report,language==='de'?/2,0<\/b>Energie/:/2\.0<\/b>Energy/);
    assert.match(report,language==='de'?/Unsicher: 1/:/Unsure: 1/);
    assert.match(report,language==='de'?/Übelkeit/:/Nausea/);
    assert.doesNotMatch(ctx.reportContent(end,7),/2026-03-02/);
    assert.match(ctx.reportContent(end,90),/2026-03-01/);
    assert.match(ctx.reportContent(end,30,true),/&lt;med&gt;/);
    assert.doesNotMatch(ctx.reportContent(end,30,true),/hint/);
    assert.match(ctx.reportContent(end,30,false,true),/&lt;hint&gt;/);
  });
  test(language+': diary and analysis distinguish identical attack times in different recorded zones',()=>{
    const {ctx,run}=app(language);
    ctx.attack={start:'22:30',end:'2026-03-02T03:00',pain:null,aura:null,medication:'',triggers:'private'};
    run(`DATA.profile={chronic_illness:true};DATA.settings.timezone='UTC';
      DATA.days={'2026-03-01':{attacks:{
        a:{...attack,timezone:'Europe/Vienna'},
        b:{...attack,timezone:'America/Argentina/ComodRivadavia'}
      }}}`);
    for(const history of [false,true]){
      const panel=ctx.attackPanel('2026-03-02',history);
      const rows=panel.split('</button>');
      assert.match(rows.find(row=>row.includes('data-attack="a"')),/Europe\/Vienna/);
      assert.match(rows.find(row=>row.includes('data-attack="b"')),/America\/Argentina\/ComodRivadavia/);
      assert.doesNotMatch(panel,/UTC|private/);
    }
    const ongoing=ctx.attackRow({key:'c',date:'2026-03-01',entry:{...ctx.attack,end:null,timezone:'<zone>'}});
    assert.match(ongoing,/&lt;zone&gt;/);
  });
  test(language+': attacks are gated, span midnight and count only starts in the selected window',()=>{
    const {ctx,run}=app(language);
    const entry={start:'22:30',end:'2026-03-02T03:00',pain:0,aura:true,timezone:'Europe/Vienna',medication:'<private>',triggers:''};
    ctx.first=entry;
    run("DATA.days={'2026-03-01':{attacks:{a:first,b:{...first,aura:null,end:null}}},'2026-02-28':{attacks:{c:{...first,end:'2026-03-01T00:00'}}}}");
    assert.equal(ctx.attackPanel('2026-03-01'),'');
    assert.equal(ctx.attackPanel('2026-03-30',true),'');
    run('DATA.profile={chronic_illness:true}');
    const summary=ctx.attackPanel('2026-03-30',true);
    assert.deepEqual([...summary.matchAll(/<b>(\d+)<\/b>/g)].map(m=>Number(m[1])),[2,1,1]);
    assert.ok(!summary.includes('private'));
    const next=ctx.attackPanel('2026-03-02');
    assert.ok(next.includes(language==='de'?'Laufend':'Ongoing'));
    assert.equal((next.match(/attack-row/g)||[]).length,2);
    assert.equal((ctx.attackPanel('2026-03-01').match(/attack-row/g)||[]).length,2);
    assert.equal((ctx.attackPanel('2026-03-03').match(/attack-row/g)||[]).length,1);
    assert.equal(ctx.validAttackTime('2026-03-29T02:15','Europe/Vienna'),false);
    assert.equal(ctx.validAttackTime('2026-10-25T02:15','Europe/Vienna'),true);
  });
}

test('local minutes round-trip four-digit years and stay within the server calendar',()=>{
  const {ctx}=app();
  for(const [date,zone,time,valid] of [
    ['0001-01-01','UTC','00:00',true],['0999-12-31','Europe/Vienna','23:59',true],
    ['1000-01-01','UTC','12:00',true],['9999-12-31','UTC','23:59',true],
    ['0001-01-01','Europe/Vienna','00:00',false],['9999-12-31','America/New_York','23:59',false],
    ['0000-01-01','UTC','00:00',false],['2026-03-29','UTC','24:00',false],
    ['2026-10-04','Australia/Lord_Howe','02:15',false],['2026-04-05','Australia/Lord_Howe','01:45',true],
    ['1972-01-07','Africa/Monrovia','00:44',false],['1972-01-07','Africa/Monrovia','00:45',true]
  ]){
    assert.equal(ctx.attackTimesValid(date,time,null,zone,null),valid,date+' '+time);
    assert.equal(ctx.doseTimeValid(date,'taken',time,zone,null),valid,date+' '+time);
  }
  assert.equal(ctx.attackTimesValid('0999-12-31','23:59','1000-01-01T00:00','UTC',null),true);
});

test('patterns reject incomplete meals independently for each nutrient',()=>{
  const {ctx}=app();
  const day={meals:[{items:[{protein:0,kcal:200},{protein:4.5,kcal:null}]}]};
  assert.equal(ctx.loggedAmount(day,'protein'),4.5);
  assert.equal(ctx.loggedAmount(day,'kcal'),null);
  assert.equal(ctx.loggedAmount(day,'fat'),null);
  day.meals.push({items:[]});
  assert.equal(ctx.loggedAmount(day,'protein'),null);
});

test('intake comparisons tie split portions without hiding small readings or rounding saved totals',()=>{
  for(const language of ['en','de']){
    const {ctx,run}=app(language);
    const days={};
    for(let i=1;i<=30;i++){
      const amounts=i%2?[0.1,0.2]:[0.3];
      days['2026-03-'+String(i).padStart(2,'0')]={
        meals:[{items:amounts.map(protein=>({protein,fat:i%2?0.00041:0.00042}))}],
        sleep:{minutes:i%2?450:390},water:amounts.reduce((a,b)=>a+b)
      };
    }
    run('DATA.profile={chronic_illness:true};DATA.days='+JSON.stringify(days));
    for(const field of ['protein','water']){
      const pairs=ctx.patternPairs('2026-03-30',30,field,'sleep',0);
      assert.equal(pairs.length,30);
      assert.ok(pairs.every(p=>p.x===0.3));
      assert.equal(ctx.rankCorrelation(pairs).reason,'constant');
    }
    const html=ctx.patternResult('2026-03-30',30,'fat','sleep',0);
    assert.match(html,language==='de'?/0,00042 g/:/0\.00042 g/);
    assert.match(html,/Spearman/);
    assert.equal(ctx.loggedAmount(days['2026-03-01'],'protein'),0.1+0.2);
    assert.equal(ctx.patternAmount({water:1234567890.5},'water'),1234567891);
  }
});

test('comparison windows never report a source or outcome in year zero',()=>{
  for(const language of ['en','de']){
    const {ctx,run}=app(language);
    run('DATA.profile={chronic_illness:true};DATA.days={"0001-01-01":{sleep:{minutes:0}}}');
    for(const days of [30,90])for(const lag of [0,1]){
      const gaps=[];
      ctx.patternPairs('0001-01-02',days,'sleep','fatigue',lag,gaps);
      assert.equal(gaps.length,2-lag);
      assert.equal(gaps.at(-1).source,'0001-01-01');
      assert.equal(gaps.at(-1).missingInput,false);
      const html=ctx.patternResult('0001-01-01',days,'sleep','fatigue',lag);
      assert.doesNotMatch(html,/0000-/);
      assert.ok(html.includes('0 / '+(1-lag)+'</div>'));
      assert.match(html,language==='de'?/Kalendergrenze/:/Calendar limit/);
      assert.doesNotMatch(ctx.patternResult('0001-04-01',days,'sleep','fatigue',lag),/Calendar limit|Kalendergrenze/);
    }
  }
});

test('comparison gaps distinguish recorded zeros from an unrated night and absent entries',()=>{
  for(const language of ['en','de']){
    const {ctx,run}=app(language),end='2026-03-29';
    const days={
      '2026-03-26':{water:0},
      '2026-03-27':{sleep:{minutes:0,quality:null},wellbeing:{fatigue:0}},
      '2026-03-28':{sleep:{minutes:421,quality:null}},
      '2026-03-29':{water:100}
    };
    run('DATA.profile={chronic_illness:true};DATA.days='+JSON.stringify(days));
    const [water,zero,unrated,missing]=language==='de'?
      ['0 ml Wasser erfasst','0 Min. Schlaf erfasst · keine Bewertung möglich','Schlafqualität nicht bewertet','Kein Schlafeintrag']:
      ['0 ml of water recorded','0 min of sleep recorded · quality not applicable','Sleep quality not rated','No sleep entry'];
    const html=ctx.patternResult(end,30,'water','sleepQuality',1).replace(/>\s+</g,'><');
    assert.ok(html.includes('2026-03-26 → 2026-03-27</dt><dd>'+water+'</dd><dd>'+zero+'</dd>'));
    assert.ok(html.includes(language==='de'?'Kein Wassereintrag':'No water entry'));
    assert.equal(html.split(zero).length,2);
    assert.equal(html.split(unrated).length,2);
    assert.ok(html.includes(missing));
    assert.ok(ctx.patternResult(end,30,'sleepQuality','fatigue',0).includes(zero));
    assert.deepEqual(structuredClone(ctx.patternPairs(end,30,'sleep','fatigue',0)),
      [{date:'2026-03-27',source:'2026-03-27',x:0,y:0}]);
    assert.doesNotMatch(ctx.patternResult(end,30,'sleep','fatigue',0),/0 min of sleep|0 Min\. Schlaf/);
  }
});

test('comparison gaps explain both calendar dates without changing ranked pairs',()=>{
  for(const language of ['en','de']){
    const {ctx,run}=app(language),end='2024-03-01';
    const days={
      '2024-02-26':{meals:[{items:[{kcal:0}]}]},
      '2024-02-27':{sleep:{minutes:0,quality:null}},
      '2024-02-28':{sleep:{minutes:421,quality:null},meals:[{items:[{}]}]},
      '2024-03-01':{sleep:{minutes:390,quality:4},note:'private'}
    };
    run('DATA.profile={chronic_illness:true};DATA.days='+JSON.stringify(days));
    const excluded=[];
    const pairs=ctx.patternPairs(end,4,'kcal','sleep',1,excluded);
    assert.deepEqual(structuredClone(pairs),[{source:'2024-02-26',date:'2024-02-27',x:0,y:0}]);
    assert.deepEqual(structuredClone(excluded),[
      {source:'2024-02-29',date:end,missingInput:true,missingOutcome:false},
      {source:'2024-02-28',date:'2024-02-29',missingInput:true,missingOutcome:true},
      {source:'2024-02-27',date:'2024-02-28',missingInput:true,missingOutcome:false}
    ]);
    const html=ctx.patternResult(end,30,'kcal','sleepQuality',1);
    assert.match(html,/\(30\)<\/summary>/);
    assert.match(html,/2024-02-28 → 2024-02-29/);
    assert.match(html,language==='de'?/Unvollständige Nährwertsumme/:/Incomplete food total/);
    assert.match(html,language==='de'?/nicht bewertet/:/not rated/);
    assert.doesNotMatch(html,/private|Spearman/);
    const migraine=ctx.patternResult(end,90,'sleep','migraine',0);
    assert.match(migraine,language==='de'?/Kein Attackenbeginn/:/No attack start logged/);
    assert.doesNotMatch(migraine,/→/);
    run('outbox=[{}]');
    assert.doesNotMatch(ctx.patternResult(end,30,'sleep','pain',0),/pattern-exclusions/);
    run('outbox=[];DATA.profile.chronic_illness=false');
    assert.doesNotMatch(ctx.patternResult(end,30,'sleep','fatigue',0),/pattern-exclusions/);
  }
});

test('daily fatigue Yes/No is independent of tiredness and the Energy & PEM rating',()=>{
  for(const language of ['en','de']){
    const {ctx,run}=app(language),end='2024-03-01',de=language==='de';
    const days={
      '2024-02-26':{sleep:{minutes:0}},
      '2024-02-27':{sleep:{minutes:400},symptoms:{fatigue:false,tiredness:true},wellbeing:{fatigue:9}},
      '2024-02-28':{sleep:{minutes:420},symptoms:{fatigue:true,tiredness:false},wellbeing:{fatigue:0}},
      '2024-02-29':{sleep:{minutes:430},symptoms:{tiredness:true},wellbeing:{fatigue:5}},
      '2024-03-01':{symptoms:{fatigue:false}}
    };
    run('DATA.profile={chronic_illness:true};DATA.days='+JSON.stringify(days));
    const pairs=field=>structuredClone(ctx.patternPairs(end,30,'sleep',field,1));
    assert.deepEqual(pairs('fatigueFlag'),[
      {date:end,source:'2024-02-29',x:430,y:0},
      {date:'2024-02-28',source:'2024-02-27',x:400,y:1},
      {date:'2024-02-27',source:'2024-02-26',x:0,y:0}
    ]);
    assert.deepEqual(pairs('fatigue').map(p=>p.y),[5,0,9]);
    const result=()=>ctx.patternResult(end,30,'sleep','fatigueFlag',1);
    const html=result();
    assert.ok(html.includes(de?'Ja: 1 · Nein: 2':'Yes: 1 · No: 2'));
    assert.ok(html.includes('→ '+end+' · '+(de?'Nein':'No')));
    assert.ok(html.includes('→ 2024-02-28 · '+(de?'Ja':'Yes')));
    assert.ok(html.replace(/>\s+</g,'><').includes('<dt>2024-02-28 → 2024-02-29</dt><dd>'+(de?
      'Erschöpfung (Ja/Nein) nicht erfasst':'Fatigue (Yes/No) not recorded')+'</dd>'));
    assert.doesNotMatch(html,/Spearman|\/10/);
    for(const fatigue of [0,1,'no',null])assert.equal(ctx.patternRating({symptoms:{fatigue}},'fatigueFlag'),null);
    run('outbox=[{}]');
    assert.doesNotMatch(result(),/<dd>|<li>/);
    run('outbox=[];DATA.profile.chronic_illness=false');
    assert.doesNotMatch(result(),/<dd>|<li>/);
  }
});

test('fatigue answer comparisons need 14 matches including five of each answer',()=>{
  const {ctx,run}=app('en');
  for(const yes of [4,5,9,10]){
    const days={};
    for(let i=1;i<=15;i++)days['2026-03-'+String(i).padStart(2,'0')]={
      water:i===15?0:i,symptoms:{fatigue:i<=yes||i===15}
    };
    run('DATA.profile={chronic_illness:true};DATA.days='+JSON.stringify(days));
    const result=end=>ctx.patternResult('2026-03-'+end,30,'water','fatigueFlag',0);
    assert.match(result(13),/At least 14/);
    const html=result(15);
    assert.ok(html.includes('Yes: '+yes+' · No: '+(14-yes)));
    if(yes===4||yes===10){
      assert.match(html,/at least 5 yes and 5 no/i);
      assert.doesNotMatch(html,/Spearman/);
    }else{
      assert.match(html,/Spearman ρ = -/);
      assert.match(html,/Yes ranks above no/);
    }
  }
});

test('migraine comparisons distinguish missing starts, unrated attacks and partial peak coverage',()=>{
  for(const language of ['en','de']){
    const {ctx,run}=app(language),end='2024-03-01';
    const days={
      '2024-02-26':{sleep:{minutes:420},attacks:{}},
      '2024-02-27':{sleep:{minutes:0},attacks:{a:{pain:0},b:{pain:null}}},
      '2024-02-28':{attacks:{a:{pain:8},b:{pain:null},c:{pain:3}}},
      '2024-02-29':{sleep:{minutes:430},attacks:{a:{pain:null,end:end+'T04:30',triggers:'private'}}},
      '2024-03-01':{sleep:{minutes:410}}
    };
    run('DATA.profile={chronic_illness:true};DATA.days='+JSON.stringify(days));
    const result=()=>ctx.patternResult(end,30,'sleep','migraine',1);
    const html=result(),de=language==='de';
    const noStart=de?'Kein Attackenbeginn für diesen Tag erfasst':'No attack start logged for this day';
    const unrated=de?'Attackenbeginn erfasst, Schmerzspitze nicht bewertet':'Attack start logged, but peak pain not rated';
    const coverage=de?'Attacken mit bewerteter Schmerzspitze':'Attacks with a peak rating';
    const gap=dates=>html.split('<dt>'+dates+'</dt>')[1].split('</div>')[0];
    assert.ok(gap('2024-02-29 → 2024-03-01').includes(noStart));
    const both=gap('2024-02-28 → 2024-02-29');
    assert.ok(both.includes(unrated));
    assert.ok(both.includes(de?'Kein Schlafeintrag':'No sleep entry'));
    assert.deepEqual(structuredClone(ctx.patternPairs(end,30,'sleep','migraine',1)),[
      {date:'2024-02-28',source:'2024-02-27',x:0,y:8},
      {date:'2024-02-27',source:'2024-02-26',x:420,y:0}
    ]);
    const rows=html.match(/<li>[\s\S]*?<\/li>/g);
    assert.equal(rows.length,2);
    assert.ok(rows[0].includes(coverage+(de?': 2 von 3':': 2 of 3')));
    assert.ok(rows[1].includes(coverage+(de?': 1 von 2':': 1 of 2')));
    assert.doesNotMatch(html,/private|04:30|Spearman/);
    assert.ok(!ctx.patternResult(end,30,'sleep','fatigue',1).includes(coverage));
    run('outbox=[{}]');
    assert.doesNotMatch(result(),/<dd>|<li>/);
    run('outbox=[];DATA.profile.chronic_illness=false');
    assert.doesNotMatch(result(),/<dd>|<li>/);
  }
});

test('matched sleep dates show distinct fractional daily pain ratings used for ranking',()=>{
  for(const language of ['en','de']){
    const {ctx,run}=app(language);
    const days={};
    for(let i=1;i<=14;i++){
      days['2026-03-'+String(i).padStart(2,'0')]={
        sleep:{minutes:360+i},symptoms:{pain:(4000+i)/1000}
      };
    }
    run('DATA.profile={chronic_illness:true};DATA.days='+JSON.stringify(days));
    const html=ctx.patternResult('2026-03-14',30,'sleep','pain',0);
    const ratings=[...html.matchAll(/ · ([^ ]+?)\/10<\/span>/g)].map(m=>m[1]);
    assert.match(html,/Spearman ρ = 1[.,]00/);
    assert.equal(new Set(ratings).size,14);
    assert.equal(ratings[0],language==='de'?'4,014':'4.014');
    assert.equal(ratings.at(-1),language==='de'?'4,001':'4.001');
    run("DATA.days['2026-03-14'].symptoms.pain=0;DATA.days['2026-03-13'].symptoms.pain=1e-8");
    const tiny=ctx.patternResult('2026-03-14',30,'sleep','pain',0);
    assert.match(tiny,/1e-8\/10/);
    assert.match(tiny,/ · 0[.,]0\/10/);
  }
});

test('Spearman uses tied mean ranks and suppresses thin or constant comparisons',()=>{
  const {ctx}=app();
  const rows=Array.from({length:14},(_,x)=>({x,y:Number(x>=7)}));
  assert.equal(ctx.rankCorrelation(rows.slice(1)).reason,'few');
  // Two equal groups: centered y ranks ±3.5; centered x ranks ±0.5,...,±6.5.
  assert.ok(Math.abs(ctx.rankCorrelation(rows,true).rho-Math.sqrt(171.5/227.5))<1e-12);
  assert.equal(ctx.rankCorrelation(rows.map(({x})=>({x,y:-x}))).rho,-1);
  assert.equal(ctx.rankCorrelation(rows.map(({x})=>({x,y:1}))).reason,'constant');
  assert.equal(ctx.rankCorrelation(rows.map(({x})=>({x,y:Number(x<4)})),true).reason,'split');
});

test('offline check-ins preserve zeros, choice and expected value on deletion',async()=>{
  const {ctx,run,pending}=offlineApp();
  run('DATA.profile={chronic_illness:true}');
  const date='2026-01-01',value={energy:0,fatigue:null,exertion:null,pem:'no'};
  await ctx.apiPost('/api/diary/wellbeing',{date,value,expected:null});
  assert.equal(ctx.healthWindow(date,7).checks[0].energy,0);
  await ctx.apiPost('/api/diary/wellbeing',{date,value:null,expected:value});
  assert.equal(ctx.healthWindow(date,7).checks.length,0);
  assert.deepEqual(pending().map(op=>op.field),['wellbeing','wellbeing']);
  assert.deepEqual(pending()[1].expected,value);
});

test('offline attacks are separate operations with an immutable comparison value',async()=>{
  const {ctx,run,pending}=offlineApp();
  run('DATA.profile={chronic_illness:true}');
  const date='2026-01-01',key='a'.repeat(32);
  const entry={start:'23:00',end:null,timezone:'Europe/Vienna',aura:null,pain:null,triggers:'',medication:''};
  const save=(value,expected)=>ctx.apiPost('/api/diary/attack',{date,value:{key,entry:value},expected});
  await save(entry,null);
  run("current='2026-01-02'");
  const updated={...entry,end:'2026-01-02T01:00'};
  await save(updated,entry);
  assert.equal(ctx.attackHistory()[0].entry.end,updated.end);
  await save(null,updated);
  assert.equal(ctx.attackHistory().length,0);
  assert.deepEqual(pending().map(op=>op.expected),[null,entry,updated]);
  assert.ok(pending().every(op=>op.date===date&&op.field==='attack'&&op.value.key===key));
});

function offlineApp(language='en') {
  const instance=app(language), {ctx, run}=instance;
  const store=new Map();
  ctx.sessionStorage={
    getItem:key=>store.get(key), setItem:(key,value)=>store.set(key,value),
    removeItem:key=>store.delete(key),
  };
  ctx.crypto=require('node:crypto').webcrypto;
  ctx.AbortSignal=AbortSignal;
  ctx.navigator.onLine=false;
  ctx.showToast=()=>{};
  run("loadedGeneration=generation='fixture-generation'");
  return {...instance, store, pending:()=>JSON.parse(store.get('fuel.pending.v1')||'[]')};
}

test('a direct plate retries one frozen operation, never as an outbox addition',async()=>{
  const {ctx,run,pending}=offlineApp();
  run('generation=null');
  const value={name:'Plate',time:'09:15',items:[{name:'Rice',qty:'75 g'}]};
  const op={generation:'fixture-generation',id:'a'.repeat(32),date:'2026-01-01',field:'meal',expected:null,value};
  const attempt={epoch:run('authEpoch'),op};
  const calls=[];
  ctx.syncPost=async payload=>{
    calls.push(structuredClone(payload));
    if(payload.start)return {res:{ok:true,status:200},body:{generation:op.generation}};
    if(calls.length===2)throw Error('lost');
    return {res:{ok:true,status:200},body:{id:op.id,data:{days:{}}}};
  };
  await assert.rejects(ctx.submitPlate(attempt,()=>true),/lost/);
  assert.equal(attempt.sent,true);
  run("generation=loadedGeneration;current='2026-01-02'");
  assert.equal((await ctx.submitPlate(attempt,()=>true)).missing,true);
  assert.deepEqual(calls,[{start:true},op,{start:true},op]);
  assert.deepEqual(pending(),[]);
  assert.deepEqual(run('DATA.days'),{});
  const fresh={epoch:run('authEpoch'),op:{...op,id:'b'.repeat(32)}};
  assert.equal((await ctx.submitPlate(fresh,()=>true)).queued,true);
  assert.equal(calls.length,4);
  assert.equal(pending().length,1);
  assert.deepEqual(pending()[0].value,value);
});

test('plate receipt checks the submitted date and shows original portions, not a later edit',async()=>{
  for(const language of ['de','en']){
    const {ctx,run}=offlineApp(language);
    run("generation=null;current='2026-01-02'");
    const date='2026-01-01',value={name:'Plate',time:'09:15',items:[
      {name:'<Rice>',brand:'Demo',qty:'75 g',kcal:0},{name:'Beans',qty:'10 g'}
    ]};
    const op={generation:'fixture-generation',id:'a'.repeat(32),date,field:'meal',expected:null,value};
    const data={settings:{language},days:{[date]:{meals:[{...value,time:'12:00',notes:'private change'}]},'2026-01-02':{meals:[value]}}};
    ctx.syncPost=async payload=>({res:{ok:true,status:200},body:payload.start?{generation:op.generation}:{id:op.id,data}});
    const attempt={epoch:run('authEpoch'),op,sent:true};
    assert.equal((await ctx.submitPlate(attempt,()=>true)).missing,true);
    const summary=ctx.plateNotice(op);
    assert.match(summary,language==='de'?/Nicht doppelt eintragen/:/Do not log twice/);
    assert.match(summary,/2026-01-01 · 09:15\n<Rice> · Demo · 75 g · 0 kcal · .*\nBeans · 10 g · — kcal/);
    assert.doesNotMatch(summary,/private change|12:00/);
    data.days[date].meals.push(structuredClone(value));
    assert.equal((await ctx.submitPlate(attempt,()=>true)).missing,false);
  }
});

test('plate portions identify same-name products and label each removal separately',()=>{
  for(const language of ['en','de']){
    const {ctx}=app(language);
    const rows=['4002566010260','4005096027012'].map((code,index)=>{
      const item=ctx.localFoodPortion(austria.products[code],100);
      const row=ctx.platePortionRow(item,index);
      assert.ok(row.includes((index+1)+'. Halloumi · '+item.brand+' · '+code+' · 100 g · 321 kcal'));
      assert.ok(row.includes('aria-labelledby="removePortion'+index+' platePortion'+index+'"'));
      assert.ok(row.includes(language==='de'?'>Entfernen<':'>Remove<'));
      return row;
    });
    assert.notEqual(rows[0],rows[1]);
    const item={name:'<Test>',brand:'A&B',code:'04184188',qty:'75 g'};
    const row=ctx.platePortionRow(item,1);
    assert.ok(row.includes('2. &lt;Test&gt; · A&amp;B · 04184188 · 75 g · — kcal'));
    assert.doesNotMatch(row,/<Test>/);
    assert.notEqual(row,ctx.platePortionRow(item,0));
  }
});

test('plate review shows portion macros, not reference values, and distinguishes missing from zero',()=>{
  for(const language of ['en','de']){
    const {ctx}=app(language),de=language==='de';
    const item={name:'Test',qty:'75 g',kcal:156,protein:7.5,carbs:0,per100:{protein:10,carbs:22,fat:8}};
    const adjusted={...item,protein:9.5,kcal:156.25,fat:0.00025,override:true};
    const first=de?'Eiweiß 7,5 g · Kohlenhydrate 0 g · Fett —':'Protein 7.5 g · Carbs 0 g · Fat —';
    const second=de?'Eiweiß 9,5 g · Kohlenhydrate 0 g · Fett 0,00025 g':'Protein 9.5 g · Carbs 0 g · Fat 0.00025 g';
    const marker=de?'manuell angepasst':'hand-adjusted';
    const row=ctx.platePortionRow(item,0),edit=ctx.platePortionRow(adjusted,1);
    assert.ok(row.includes(first)&&!row.includes(marker));
    assert.ok(edit.includes(second)&&edit.includes(marker));
    assert.ok(edit.includes(de?'156,25 kcal':'156.25 kcal'));
    const notice=ctx.plateNotice({date:'2026-04-02',value:{time:'10:15',items:[item,adjusted]}});
    assert.ok(notice.includes(first)&&notice.includes(second)&&notice.includes(marker));
    assert.equal(notice.split(marker).length,2);
  }
});

test('removing a hand-adjusted plate portion requires confirmation before releasing the suggestion',async()=>{
  for(const language of ['en','de']){
    const {ctx,node}=await photoFixture(language),tools=node('#photoTools'),list=node('#plateItems');
    let accept=false,removed=0;
    const dialogs=[],buttons=[0,1].map(remove=>({isConnected:true,dataset:{remove}}));
    ctx.confirm=message=>{dialogs.push(message);return accept};
    list.querySelectorAll=()=>buttons;
    list.children=[];
    node('summary').focus=()=>{};
    const plain={name:'Sample',qty:'75 g',kcal:156,protein:7.5};
    tools.addPortion(plain);
    const hint=node('#manualPlateHint');
    assert.match(hint.textContent,language==='de'?/Teller.*doppelt/:/plate.*twice/);
    tools.addPortion({...plain,protein:9.5,override:true},()=>removed++);
    const before=list.innerHTML;
    buttons[1].onclick();
    assert.equal(removed,0);
    assert.equal(list.innerHTML,before);
    assert.equal(dialogs.length,1);
    assert.match(dialogs[0],language==='de'?/manuell angepassten.*\n2\. Sample.*Eiweiß 9,5 g/:
      /hand-adjusted.*\n2\. Sample.*Protein 9\.5 g/);
    accept=true;
    buttons[1].onclick();
    assert.equal(removed,1);
    assert.deepEqual(dialogs,[dialogs[0],dialogs[0]]);
    assert.equal(list.innerHTML,ctx.platePortionRow(plain,0));
    assert.ok(hint.textContent);
    buttons[0].onclick();
    assert.equal(hint.textContent,'');
    assert.equal(dialogs.length,2);
    assert.equal(list.innerHTML,'');
  }
});

test('plate preflight blocks unverified destinations, detached previews and changed sessions',async()=>{
  for(const mode of ['unverified','changed','detached','expired','wrong receipt','accepted']){
    const {ctx,run}=offlineApp();
    run('generation=null');
    if(mode==='unverified')run('loadedGeneration=null');
    const attempt={epoch:run('authEpoch'),op:{id:'a'.repeat(32),generation:run('loadedGeneration')}};
    let active=true;
    const calls=[];
    ctx.syncPost=async payload=>{
      calls.push(structuredClone(payload));
      if(mode==='detached')active=false;
      if(mode==='expired')run('authEpoch++');
      if(mode==='accepted'&&!payload.start)
        return {res:{ok:true,status:202},body:{id:payload.id,data:{days:{}}}};
      return {res:{ok:true,status:200},body:{generation:mode==='changed'?'other':attempt.op.generation,
        id:'b'.repeat(32),data:{days:{unexpected:{}}}}};
    };
    await assert.rejects(ctx.submitPlate(attempt,()=>active));
    const sent=['wrong receipt','accepted'].includes(mode);
    assert.equal(calls.length,mode==='unverified'?0:sent?2:1);
    if(calls.length)assert.deepEqual(calls[0],{start:true});
    assert.equal(!!attempt.sent,sent);
    assert.equal(run('DATA.days.unexpected'),undefined);
  }
});

test('offline outbox records only selected edits and waits for review after reload', async()=>{
  const {ctx,run,pending,element}=offlineApp('de');
  run("DATA.settings.timezone='UTC'; DATA.profile={private:'not in queue'}");
  await ctx.adjustWater('2026-01-01',250);
  await ctx.adjustWater('2026-01-01',250);
  await ctx.logFoodItem({name:'<b>Fruit</b>',kcal:100});
  await ctx.apiPost('/api/data',{day:'2026-01-02',set:{symptoms:{pain:5}}});
  assert.deepEqual(pending().map(op=>op.field),['water','water','meal','symptoms']);
  assert.equal(pending()[1].value,250);
  assert.equal(pending()[3].date,'2026-01-02');
  assert.equal(run("getWater()"),500);
  assert.ok(!JSON.stringify(pending()).includes('not in queue'));
  assert.ok(!JSON.stringify(pending()).includes('"fixture"'));
  await assert.rejects(ctx.apiPost('/api/settings',{theme:'light'}));
  run("resetSync();restoreOutbox()");
  ctx.navigator.onLine=true;
  await ctx.requestSync();
  assert.equal(run("syncIssue"),'resume');
  assert.equal(pending().length,4);
  assert.match(element('syncBar').innerHTML,/&lt;b&gt;Fruit/);
  assert.match(element('syncBar').innerHTML,/Alle senden/);
});

function generationReply(){
  return {ok:true,status:200,json:async()=>({generation:'fixture-generation'})};
}

test('only an explicit send can override an offline signal, and only for the existing batch',async()=>{
  const date='2026-01-01';
  for(const language of ['en','de']){
    const {ctx,run,pending,element,timers}=offlineApp(language);
    const calls=[];
    let release;
    const held=new Promise(resolve=>{release=resolve});
    ctx.fetch=async(path,options)=>{
      assert.equal(path,'/api/diary/sync');
      const op=JSON.parse(options.body);
      calls.push(op);
      if(op.start){await held;return generationReply()}
      const day={water:op.value===125?125:375};
      if(op.field==='note')day.note=op.value;
      return {ok:true,status:200,json:async()=>({id:op.id,data:{settings:{language},days:{[date]:day}}})};
    };
    await ctx.adjustWater(date,125);
    await ctx.adjustWater(date,250);
    const batch=pending();
    assert.equal(batch.length,2);
    for(const tick of [...timers])await tick();
    await ctx.requestSync();
    assert.deepEqual(calls,[]);
    const button=element('retrySync');
    button.isConnected=true;
    const sending=button.onclick();
    assert.deepEqual(calls,[{start:true}]);
    assert.equal(run('syncBusy'),true);
    const repeated=ctx.requestSync('retry');
    await ctx.apiPost('/api/data',{day:date,set:{note:'later'}});
    const last=pending()[2];
    release();await Promise.all([sending,repeated]);
    assert.deepEqual(calls,[{start:true},...batch]);
    assert.deepEqual(pending(),[last]);
    assert.equal(run('DATA.days[current].note'),'later');
    assert.match(element('syncBar').innerHTML,language==='de'?/Alle senden/:/Send all/);
    await ctx.requestSync();
    assert.equal(calls.length,3);
    await ctx.requestSync('retry');
    assert.deepEqual(calls,[{start:true},...batch,{start:true},last]);
    assert.deepEqual(pending(),[]);
    assert.equal(run('getWater()'),375);
    assert.match(element('syncBar').textContent,language==='de'?/Browser meldet offline/:/Browser reports offline/);
  }
});

test('a send started online still stops at the next edit if the browser reports offline',async()=>{
  const {ctx,pending}=offlineApp();
  const date='2026-01-01',calls=[];
  await ctx.adjustWater(date,125);
  await ctx.adjustWater(date,250);
  const batch=pending();
  ctx.navigator.onLine=true;
  ctx.fetch=async(_,options)=>{
    const op=JSON.parse(options.body);
    if(op.start)return generationReply();
    calls.push(op);
    ctx.navigator.onLine=false;
    return {ok:true,status:200,json:async()=>({id:op.id,data:{days:{[date]:{water:125}}}})};
  };
  await ctx.requestSync('retry');
  await ctx.requestSync();
  assert.deepEqual(calls,[batch[0]]);
  assert.deepEqual(pending(),batch.slice(1));
});

test('manual tab sends despite an offline hint still require the original diary and exact receipts',async()=>{
  const {ctx,run,pending}=offlineApp();
  const date='2026-01-01',calls=[];
  await ctx.adjustWater(date,125);
  await ctx.apiPost('/api/data',{day:date,set:{note:'next'}});
  const batch=pending();
  run("resetSync();loadedGeneration='fixture-generation';restoreOutbox()");
  let mode='changed';
  ctx.fetch=async(_,options)=>{
    const op=JSON.parse(options.body);
    calls.push(op);
    if(op.start){
      if(mode==='changed')return {ok:true,status:200,json:async()=>({generation:'other'})};
      if(mode==='unreachable')throw Error('offline');
      return generationReply();
    }
    return {ok:true,status:mode==='ambiguous'?202:200,
      json:async()=>({id:op.id,data:{days:{[date]:{water:125,note:'next'}}}})};
  };
  await ctx.requestSync();
  assert.equal(run('syncIssue'),'resume');
  assert.deepEqual(calls,[]);
  await ctx.requestSync('retry');
  assert.equal(run('syncIssue'),'generation');
  assert.deepEqual(calls,[{start:true}]);
  mode='unreachable';
  await ctx.requestSync('retry');
  await ctx.requestSync();
  assert.deepEqual(calls,[{start:true},{start:true}]);
  assert.deepEqual(pending(),batch);
  mode='ambiguous';
  await ctx.requestSync('retry');
  assert.equal(run('syncIssue'),'receipt');
  assert.deepEqual(pending(),batch);
  mode='ok';
  await ctx.requestSync();
  assert.equal(calls.length,4);
  await ctx.requestSync('retry');
  assert.deepEqual(calls.slice(2),[{start:true},batch[0],{start:true},...batch]);
  assert.deepEqual(pending(),[]);
});

test('ambiguous start replies with the right generation cannot release diary values',async()=>{
  for(const mode of ['accepted','redirect','error']){
    const {ctx,run,pending}=offlineApp();
    const calls=[],date='2026-01-01';
    ctx.fetch=async(path,options)=>{
      calls.push([path,JSON.parse(options.body)]);
      return {ok:true,status:mode==='accepted'?202:200,redirected:mode==='redirect',
        json:async()=>({generation:'fixture-generation',...(mode==='error'?{error:''}:{})})};
    };
    run('generation=null');
    await ctx.toggleOffline({currentTarget:{}});
    assert.equal(run('generation'),null);
    await assert.rejects(ctx.apiPost('/api/data',{day:date,set:{note:'private'}}),e=>e.diaryChanged);
    const attempt={epoch:run('authEpoch'),op:{generation:'fixture-generation',field:'meal',date}};
    await assert.rejects(ctx.submitPlate(attempt,()=>true));
    assert.equal(attempt.sent,undefined);
    run('generation=loadedGeneration');
    await ctx.apiPost('/api/data',{day:date,set:{note:'private'}});
    const before=pending();
    assert.equal(before.length,1);
    ctx.navigator.onLine=true;
    await ctx.requestSync();
    assert.equal(run('syncIssue'),'generation');
    assert.deepEqual(pending(),before);
    assert.deepEqual(calls,Array(4).fill(['/api/diary/sync',{start:true}]));
  }
});

test('tab sync withholds values from a replacement diary, including after reload and retry',async()=>{
  const {ctx,run,pending,element}=offlineApp();
  await ctx.apiPost('/api/data',{day:'2026-01-01',set:{note:'private fixture'}});
  const original=pending(),requests=[];
  ctx.navigator.onLine=true;
  ctx.fetch=async(_,options)=>{
    requests.push(JSON.parse(options.body));
    return {ok:true,status:200,json:async()=>({generation:'replacement'})};
  };
  await ctx.requestSync();
  assert.equal(run('syncIssue'),'generation');
  assert.match(element('syncBar').innerHTML,/Queue paused/);
  await ctx.requestSync('retry');
  run("resetSync();loadedGeneration='replacement';restoreOutbox()");
  await ctx.requestSync('retry');
  assert.equal(run('syncIssue'),'generation');
  assert.deepEqual(requests,[{start:true},{start:true},{start:true}]);
  assert.deepEqual(pending(),original);
  run('resetSync()');
  assert.equal(ctx.matchesLoadedDiary({generation:'replacement'}),false);
});

test('cannot enable a queue with a missing or stale diary header',async()=>{
  const {ctx,run}=offlineApp();
  ctx.fetch=async()=>generationReply();
  for(const loaded of [null,'old','fixture-generation']){
    run('generation=null;loadedGeneration='+JSON.stringify(loaded));
    await ctx.toggleOffline({currentTarget:{}});
    assert.equal(run('generation'),loaded==='fixture-generation'?loaded:null);
  }
});

test('ambiguous tab receipts pause before the next write, and Retry preserves the original operation',async()=>{
  const date='2026-01-01';
  for(const mode of ['accepted','redirect','error','id','days','day']){
    const {ctx,run,pending,element}=offlineApp();
    await ctx.adjustWater(date,125);
    await ctx.apiPost('/api/data',{day:date,set:{note:'later'}});
    const queued=pending(),before=run('DATA'),sent=[];
    ctx.navigator.onLine=true;
    ctx.fetch=async(path,options)=>{
      const op=JSON.parse(options.body);
      if(op.start)return generationReply();
      sent.push(op);
      const body={id:op.id,data:{days:{[date]:{water:125,note:'later'}}}};
      const fault=sent.length===1?mode:null;
      if(fault==='error')body.error='';
      if(fault==='id')body.id=queued[1].id;
      if(fault==='days')body.data.days=[];
      if(fault==='day')body.data.days[date]=null;
      return {ok:true,status:fault==='accepted'?202:200,redirected:fault==='redirect',json:async()=>body};
    };
    await ctx.requestSync();
    assert.equal(run('syncIssue'),'receipt');
    assert.match(element('syncBar').innerHTML,/Save not confirmed/);
    assert.equal(run('DATA'),before);
    ctx.confirm=question=>{assert.match(question,/cannot undo/);return false};
    await ctx.requestSync('skip');
    await ctx.requestSync();
    assert.deepEqual(sent,[queued[0]]);
    assert.deepEqual(pending(),queued);
    await ctx.requestSync('retry');
    assert.deepEqual(sent,[queued[0],...queued]);
    assert.deepEqual(pending(),[]);
  }
});

test('lost acknowledgement retries identical edits; new input persists while sending',async()=>{
  const {ctx,pending,run}=offlineApp();
  await ctx.adjustWater('2026-01-01',250);
  const sent=[];
  let fail,started;
  const inFlight=new Promise(resolve=>{started=resolve});
  ctx.navigator.onLine=true;
  ctx.fetch=async (path,options)=>{
    assert.equal(path,'/api/diary/sync');
    assert.equal(options.headers['X-CSRF-Token'],'fixture');
    const op=JSON.parse(options.body);
    if(op.start)return generationReply();
    sent.push(op);
    if(sent.length===1)return new Promise((_,reject)=>{fail=reject;started()});
    return {ok:true,status:200,json:async()=>({id:op.id,data:{days:{'2026-01-01':{water:500}}}})};
  };
  const sending=ctx.requestSync();
  await inFlight;
  await ctx.adjustWater('2026-01-01',250);
  assert.equal(pending().length,2);
  fail(Error('lost acknowledgement'));
  await sending;
  await ctx.requestSync();
  assert.deepEqual(sent[0],sent[1]);
  assert.notEqual(sent[1].id,sent[2].id);
  assert.equal(pending().length,0);
  assert.equal(run('getWater()'),500);
});

for(const field of ['sleep','wellbeing','weight','note','symptoms','dose','attack']){
  test('processed tab edit pauses before dependent edits: '+field,async()=>{
    const {ctx,run,pending,element}=offlineApp();
    const date='2026-01-01',key='a'.repeat(32),other='b'.repeat(32);
    const keyed=['attack','dose'].includes(field);
    const value={sleep:{minutes:421,quality:null},wellbeing:{energy:0},weight:70,note:'<test>',
      symptoms:{pain:0},dose:{dose:'1 unit'},attack:{pain:1}}[field];
    const op=entry=>({date,field,value:keyed?{key,entry}:entry});
    const day=entry=>keyed?{[field+'s']:{[key]:entry,[other]:value}}:{[field]:entry};
    assert.equal(ctx.receiptMismatch(undefined,op(null)),null);
    assert.equal(ctx.receiptMismatch(day(value),op(value)),null);
    assert.deepEqual(structuredClone(ctx.receiptMismatch(day(value),op(null))),{error:'processed',current:value});
    const edit=(entry,id=key)=>['weight','note','symptoms'].includes(field)?
      ctx.apiPost('/api/data',{day:date,set:{[field]:entry}}):
      ctx.apiPost('/api/diary/'+field,{date,expected:entry===null?value:null,value:keyed?{key:id,entry}:entry});
    await edit(value);
    await ctx.adjustWater(date,250);
    await edit(null);
    if(keyed)await edit(value,other);
    const queued=pending(),sent=[];
    ctx.navigator.onLine=true;
    ctx.fetch=async(_,options)=>{
      const request=JSON.parse(options.body);
      if(request.start)return generationReply();
      sent.push(request);
      if(sent.length===1)throw Error('lost');
      return {ok:true,status:200,json:async()=>({id:request.id,data:{days:{[date]:day(null)}}})};
    };
    await ctx.requestSync();
    await ctx.requestSync();
    assert.equal(run('syncIssue.error'),'processed');
    const bar=element('syncBar').innerHTML;
    assert.match(bar,/First edit processed/);
    assert.doesNotMatch(bar,/retrySync|<test>|Water: /);
    await ctx.requestSync('retry');
    ctx.confirm=()=>false;
    await ctx.requestSync('skip');
    assert.deepEqual(pending(),queued);
    ctx.confirm=()=>true;
    ctx.apiGet=async()=>({days:{},settings:{language:'en'}});
    await ctx.requestSync('skip');
    assert.deepEqual(pending(),queued.filter((_,i)=>i!==0&&i!==2));
    assert.equal(run('syncIssue'),'resume');
    await ctx.requestSync();
    assert.deepEqual(sent,[queued[0],queued[0]]);
  });

  test('Keep server drops dependent edits only: '+field,async()=>{
    const {ctx,run,pending,element}=offlineApp();
    const date='2026-01-01',other='2026-01-02',key='a'.repeat(32);
    const keyed=['dose','attack'].includes(field);
    const value={sleep:{minutes:420,quality:4},wellbeing:{energy:0},weight:70,note:'<local>',
      symptoms:{pain:0},dose:{dose:'1 unit'},attack:{pain:1}}[field];
    const edit=(day,next,id=key)=>['weight','note','symptoms'].includes(field)?
      ctx.apiPost('/api/data',{day,set:{[field]:next}}):
      ctx.apiPost('/api/diary/'+field,{date:day,expected:next===null?value:null,value:keyed?{key:id,entry:next}:next});
    await edit(date,value);
    await ctx.adjustWater(date,250);
    await edit(date,null);
    await edit(other,value);
    if(keyed)await edit(date,value,'b'.repeat(32));
    const queued=pending(),sent=[];
    ctx.navigator.onLine=true;
    ctx.fetch=async(_,options)=>{
      const op=JSON.parse(options.body);
      if(op.start)return generationReply();
      sent.push(op);
      return {ok:false,status:409,json:async()=>({error:'changed',current:value})};
    };
    await ctx.requestSync();
    const bar=element('syncBar').innerHTML;
    assert.match(bar,/Keep server discards all edits shown/);
    assert.doesNotMatch(bar,/2026-01-02|<local>|Water: /);
    assert.match(bar,field==='sleep'?/Delete sleep entry/:/null/);
    ctx.confirm=()=>false;
    await ctx.requestSync('skip');
    assert.deepEqual(pending(),queued);
    ctx.confirm=()=>true;
    ctx.apiGet=async()=>{throw Error('offline')};
    await ctx.requestSync('skip');
    assert.deepEqual(pending(),queued);
    ctx.apiGet=async()=>({days:{},settings:{language:'en'}});
    await ctx.requestSync('skip');
    assert.deepEqual(pending(),queued.filter((_,i)=>i!==0&&i!==2));
    assert.equal(run('syncIssue'),'resume');
    await ctx.requestSync();
    assert.deepEqual(sent,[queued[0]]);
  });
}

test('use mine compares the reviewed value again; session changes stop retries',async()=>{
  const {ctx,run,pending}=offlineApp();
  run('DATA.targets={kcal:2200,protein:110,carbs:245,fat:87}');
  await ctx.setWeight(70,{date:'2026-01-01',expected:null,expectedTargets:ctx.reviewedWeightTargets()});
  ctx.navigator.onLine=true;
  ctx.fetch=async(_,options)=>JSON.parse(options.body).start?generationReply():
    {ok:false,status:409,json:async()=>({error:'changed',current:75})};
  await ctx.requestSync();
  assert.equal(run('syncIssue.current'),75);
  ctx.fetch=async (_,options)=>{
    if(JSON.parse(options.body).start)return generationReply();
    assert.equal(JSON.parse(options.body).expected,75);
    run('authEpoch++;resetSync();DATA=null');
    return {ok:true,status:200,json:async()=>({id:pending()[0].id,data:{days:{}}})};
  };
  await ctx.requestSync('retry');
  assert.equal(pending()[0].expected,75);
  assert.equal(run('DATA'),null);
  assert.equal(run('outbox.length'),0);
});

for(const language of ['en','de']){
  test(language+': dose and plan text limits retain the full input and count Unicode code points',()=>{
    const {ctx}=app(language);
    const input=value=>({value,focus(){this.focused=true}});
    for(const [key,limit,label] of [['medicine',120,'Medication'],['dose',120,'Dose'],['note',1000,'Notes']]){
      for(const unit of ['A','💊']){
        const fields={medicine:input('Example'),dose:input('1 unit'),note:input('')},error={};
        const field=fields[key],valid=unit.repeat(limit);
        field.value=valid+'Z';
        assert.equal(ctx.checkMedicationText(fields,error,ctx.copy,fields.note),false);
        assert.equal(field.value,valid+'Z');
        assert.equal(field.focused,true);
        assert.ok(error.textContent.startsWith(language==='en'?label:{medicine:'Medikament',dose:'Dosis',note:'Notizen'}[key]));
        assert.ok(error.textContent.includes(String(limit)));
        field.value=' '+valid+' ';
        assert.equal(ctx.checkMedicationText(fields,error,ctx.copy,fields.note),true);
        assert.equal(error.textContent,'');
      }
    }
    const fields={medicine:input('Sample'),dose:input('1 unit'),note:input('x'.repeat(1001))};
    assert.ok(ctx.checkMedicationText(fields,{},ctx.copy)); // unrelated daily note
    assert.doesNotMatch(ctx.vaultDoseFields(),/maxlength/i);
    assert.doesNotMatch(ctx.vaultPlanForm({plans:{},pending:[],zone:'UTC'}),/maxlength/i);
  });

  test(language+': medication forms select unsupported text without changing a copied dose',()=>{
    const {ctx,run}=app(language);
    const input=value=>({value,focus(){this.focused=true},setSelectionRange(a,b){this.selection=[a,b]}});
    for(const key of ['medicine','dose']){
      for(const char of ['\u00a0','\u202f','\u200b','\u2028','\t','\u{e0001}']){
        const fields={medicine:input('Ärzte'),dose:input('½ µg')},error={};
        const original='💊10'+char+'mg';
        fields[key].value=original;
        assert.equal(ctx.checkMedicationText(fields,error,ctx.copy),false);
        assert.equal(fields[key].value,original);
        assert.equal(fields[key].focused,true);
        assert.deepEqual(fields[key].selection,[4,4+char.length]);
        assert.ok(error.textContent.includes('U+'+char.codePointAt(0).toString(16).toUpperCase().padStart(4,'0')));
        assert.match(error.textContent,language==='de'?/Leerzeichen/:/ordinary spaces/);
        fields[key].value='💊10 mg';
        assert.equal(ctx.checkMedicationText(fields,error,ctx.copy),true);
        assert.equal(error.textContent,'');
      }
    }
    run('DATA=null;authLanguage=navigator.language');
    const fields={medicine:input('Example'),dose:input('10\u202fmg')},error={};
    assert.equal(ctx.checkMedicationText(fields,error,ctx.vaultText),false);
    assert.match(error.textContent,language==='de'?/^Dosis · U\+202F/:/^Dose · U\+202F/);
  });
}

test('changing Taken to Skipped reviews the lost clock and effect before saving or queuing',async()=>{
  for(const language of ['en','de']){
    const {ctx,run,element}=app(language),date='2026-03-29',key='a'.repeat(32);
    const entry={name:'Trial',dose:'1 unit',status:'taken',time:'09:14',timezone:'UTC',
      scheduled:'08:00',effect:'none',note:'private'};
    const data=run('DATA');
    data.profile={chronic_illness:true};
    data.days[date]={doses:{[key]:entry}};
    const fields={medicine:{value:entry.name},dose:{value:entry.dose},state:{},effect:{},clock:{value:entry.time},note:{}};
    const form={elements:fields,querySelector:()=>({})};
    element('drawerContent').querySelector=selector=>selector==='form'?form:{};
    element('drawerBackdrop').setAttribute=()=>{};
    const calls=[],questions=[];
    let accept=false;
    ctx.presentDrawer=()=>{};
    ctx.confirm=question=>{questions.push(question);return accept};
    ctx.apiPost=async(path,payload)=>{calls.push([path,payload]);return {}};
    ctx.editMedication(date,key,false);
    fields.state.value='skipped';
    fields.state.onchange();
    fields.note.value='edited';
    const submit=()=>form.onsubmit({preventDefault(){}});
    submit();
    assert.deepEqual(calls,[]);
    assert.ok(!form.inert);
    assert.equal(questions.length,1);
    assert.match(questions[0],language==='de'?/Ausgelassen.*\n.*Keine Besserung/s:/Skipped.*\n.*No relief/s);
    assert.ok(questions[0].includes(date)&&questions[0].includes('09:14 (UTC)'));
    assert.doesNotMatch(questions[0],/private|edited|08:00/);
    assert.deepEqual([fields.clock.value,fields.effect.value,fields.note.value],['09:14','none','edited']);
    accept=true;
    submit();
    assert.equal(questions.length,2);
    assert.deepEqual(structuredClone(calls),[['/api/diary/dose',{date,expected:entry,value:{key,
      entry:{...entry,status:'skipped',time:null,effect:null,note:'edited'}}}]]);
    await new Promise(resolve=>setImmediate(resolve));
    ctx.editMedication(date,key,false);
    fields.effect.value='partial';
    submit();
    assert.equal(calls.length,2);
    assert.equal(questions.length,2);
  }
});

test('only replacing Taken with Skipped needs a time and effect warning',()=>{
  const {ctx,run}=app();
  run("DATA=null;authLanguage='de'");
  const taken={status:'taken',time:'23:20',timezone:'Europe/Vienna',effect:null,note:'private'};
  const skipped={status:'skipped',time:null,effect:null};
  const warning=(before,after)=>ctx.doseSkipWarning('2026-03-29',before,after,ctx.vaultText);
  for(const previous of [null,{},skipped,taken]){
    for(const entry of [null,skipped,taken]){
      if(previous===taken&&entry===skipped)continue;
      assert.equal(warning(previous,entry),'');
    }
  }
  const message=warning(taken,skipped);
  assert.match(message,/Eingenommen.*Ausgelassen/);
  assert.match(message,/2026-03-29 · 23:20 \(Europe\/Vienna\) · Wirkung nicht erfasst/);
  assert.doesNotMatch(message,/private/);
});

test('Use mine reviews the whole sleep entry even when only a rating was queued',async()=>{
  for(const language of ['en','de']){
    const de=language==='de',date='2026-03-29',expected={minutes:421,quality:null};
    const mine={minutes:421,quality:4},other={minutes:368,quality:2},zero={minutes:0,quality:null};
    const rated=de?'7 h 01 min · Qualität 4/5':'7 h 01 min · Quality 4/5';
    const changed=de?'6 h 08 min · Qualität 2/5':'6 h 08 min · Quality 2/5';
    const none=de?'Kein Schlafeintrag':'No sleep entry';
    const remove=de?'Schlafeintrag löschen':'Delete sleep entry';
    const unrated=de?'7 h 01 min · Qualität nicht bewertet':'7 h 01 min · Quality not rated';
    for(const [value,current,local,server] of [[mine,other,rated,changed],[mine,null,rated,none],
        [null,other,remove,changed],[expected,zero,unrated,'0 h 00 min'],[zero,other,'0 h 00 min',changed]]){
      const {ctx,run,pending,element}=offlineApp(language),sent=[],questions=[];
      await ctx.apiPost('/api/diary/sleep',{date,value,expected});
      await ctx.adjustWater(date,250);
      const before=pending();
      ctx.fetch=async(_,options)=>{
        const body=JSON.parse(options.body);
        sent.push(body);
        return body.start?generationReply():{ok:false,status:409,json:async()=>({error:'changed',current})};
      };
      await ctx.requestSync('retry');
      assert.equal(run('syncIssue.error'),'changed');
      ctx.confirm=q=>{questions.push(q);return false};
      await ctx.requestSync('retry');
      assert.deepEqual(pending(),before);
      assert.deepEqual(sent,[{start:true},before[0]]);
      assert.equal(questions.length,1);
      const bar=element('syncBar').innerHTML;
      for(const text of [date,local,'Server: '+server,de?'Meine Version':'Use mine']){
        assert.ok(questions[0].includes(text),text);
        assert.ok(bar.includes(text),text);
      }
      assert.match(questions[0],de?/Dauer und Qualität/:/duration and quality/);
      assert.doesNotMatch(questions[0],/250|minutes|\bnull\b/);
      ctx.confirm=()=>true;
      await ctx.requestSync('retry');
      assert.deepEqual(sent.slice(2),[{start:true},{...before[0],expected:current}]);
      assert.deepEqual(pending(),[{...before[0],expected:current},before[1]]);
    }
  }
});

test('a malformed sleep conflict cannot replace the original comparison',async()=>{
  const night={minutes:421,quality:null},date='2026-03-29';
  for(const [current,status=409,redirected=false] of [[undefined],[{}],[{...night,extra:1}],
      [{minutes:0,quality:1}],[{minutes:1441,quality:null}],[{...night,minutes:1.5}],
      [{...night,quality:true}],[{...night,quality:6}],[{...night,quality:0}],[night,403],[night,409,true]]){
    const {ctx,pending,element}=offlineApp();
    await ctx.apiPost('/api/diary/sleep',{date,value:night,expected:null});
    const before=pending(),sent=[];
    ctx.fetch=async(_,options)=>{
      const op=JSON.parse(options.body);
      if(op.start)return generationReply();
      sent.push(op);
      return {ok:false,status,redirected,json:async()=>({error:'changed',current})};
    };
    await ctx.requestSync('retry');
    assert.doesNotMatch(element('syncBar').innerHTML,/Use mine/);
    await ctx.requestSync('retry');
    assert.deepEqual(sent,[before[0],before[0]]);
    assert.deepEqual(pending(),before);
  }
});

test('Use mine checks the conflicting Taken record before replacing it with Skipped',async()=>{
  const {ctx,run,pending}=offlineApp(),date='2026-03-29',key='a'.repeat(32);
  const entry={name:'Trial',dose:'1 unit',status:'skipped',time:null,timezone:'UTC',scheduled:null,effect:null,note:''};
  const current={...entry,status:'taken',time:'10:23',effect:'partial',note:'private'};
  await ctx.apiPost('/api/diary/dose',{date,expected:entry,value:{key,entry:{...entry,note:'new'}}});
  const before=pending(),calls=[],questions=[];
  ctx.navigator.onLine=true;
  ctx.fetch=async(_,options)=>{
    const body=JSON.parse(options.body);
    calls.push(body);
    return body.start?generationReply():{ok:false,status:409,json:async()=>({error:'changed',current})};
  };
  await ctx.requestSync();
  assert.equal(run('syncIssue.error'),'changed');
  ctx.confirm=q=>{questions.push(q);return false};
  await ctx.requestSync('retry');
  assert.deepEqual(pending(),before);
  assert.equal(calls.length,2);
  assert.equal(questions.length,1);
  assert.match(questions[0],/10:23 \(UTC\).*Some relief/);
  assert.doesNotMatch(questions[0],/private/);
  ctx.confirm=()=>true;
  await ctx.requestSync('retry');
  assert.deepEqual(calls.slice(2),[{start:true},{...before[0],expected:current}]);
});

test('new scheduled doses compare the displayed plan, but independent and historical doses do not',()=>{
  const {ctx}=app(),key='a'.repeat(32);
  const plan={name:'Example',dose:'1 unit',time:'09:00',weekdays:[1]};
  const entry={name:'Example',dose:'1 unit',scheduled:'09:00'};
  const value=ctx.doseChange(key,entry,null,plan);
  plan.weekdays.push(2);
  assert.deepEqual(value.plan.weekdays,[1]);
  assert.ok(!('plan' in ctx.doseChange(key,entry,null,null)));
  assert.ok(!('plan' in ctx.doseChange(key,entry,entry,plan)));
  assert.ok(!('plan' in ctx.doseChange(key,null,entry,plan)));
});

for(const error of ['schedule changed','changed']){
  test('guarded dose conflict preserves unrelated queued work: '+error,async()=>{
    const {ctx,pending,run,element}=offlineApp();
    const key='a'.repeat(32),date='2026-01-01',plan={name:'<plan>',time:'09:00'};
    const entry={name:'Example',dose:'1 unit',scheduled:'09:00'};
    const queue=(date,key,expected)=>ctx.apiPost('/api/diary/dose',
      {date,expected,value:ctx.doseChange(key,entry,expected,plan)});
    await queue(date,key,null);
    await ctx.adjustWater(date,250);
    await queue(date,key,entry);
    await queue('2026-01-02',key,null);
    await queue(date,'b'.repeat(32),null);
    const prior=pending();
    assert.deepEqual(prior[0].value.plan,plan);
    let attempts=0;
    ctx.navigator.onLine=true;
    ctx.fetch=async(_,options)=>{
      if(JSON.parse(options.body).start)return generationReply();
      attempts++;
      return {ok:false,status:409,json:async()=>({error,current:entry})};
    };
    await ctx.requestSync();
    assert.equal(run('syncIssue'),'doseConflict');
    const bar=element('syncBar').innerHTML;
    assert.match(bar,/Discard these dose edits/);
    assert.match(bar,/&lt;plan&gt;/);
    assert.doesNotMatch(bar,/Use mine|retrySync|Discard queue|<plan>|2026-01-02/);
    await ctx.requestSync('retry');
    ctx.confirm=()=>false;
    await ctx.requestSync('skip');
    assert.deepEqual(pending(),prior);
    ctx.confirm=()=>true;
    ctx.apiGet=async()=>{throw Error('offline')};
    await ctx.requestSync('skip');
    assert.deepEqual(pending(),prior);
    ctx.apiGet=async()=>({days:{},settings:{language:'en'}});
    await ctx.requestSync('skip');
    assert.equal(attempts,1);
    assert.deepEqual(pending(),[prior[1],prior[3],prior[4]]);
    assert.equal(run('syncIssue'),'resume');
    assert.match(element('syncBar').innerHTML,/Send all/);
  });
}

test('storage failure cannot report a local edit as saved',async()=>{
  const {ctx,run}=offlineApp();
  ctx.sessionStorage.setItem=()=>{throw Error('quota')};
  await assert.rejects(ctx.apiPost('/api/data',{day:'2026-01-01',set:{weight:70}}),/storage/);
  assert.equal(run('outbox.length'),0);
  assert.equal(run('weightEntries().length'),0);
});

for (const language of ['en', 'de']) {
  test(language + ': pending notes survive rerender and save independently by date', async () => {
    const {ctx, run, timers, days, elements, element} = app(language);
    function edit(value) {
      delete elements.dailyNote;
      ctx.wireDailyNote();
      const input = element('dailyNote');
      input.value = value;
      input.input();
    }
    edit('old');
    edit('first');
    delete elements.dailyNote;
    ctx.wireDailyNote();
    assert.equal(element('dailyNote').value, 'first');
    run("current='2026-01-02'");
    edit('second');
    assert.equal(timers.size, 2);
    for (const save of timers) await save();
    assert.equal(days['2026-01-01'].note, 'first');
    assert.equal(days['2026-01-02'].note, 'second');
    assert.equal(element('noteState').textContent, ctx.i18n('savedServer'));
  });
}

test('HTTP 400 in a tab isolates the rejected record and pauses unrelated operations',async()=>{
  for(const field of ['sleep','water','meal','dose','attack','dailySymptoms','weight','wellbeing','note']){
    const {ctx,run,element,pending,store}=offlineApp();
    const date='2026-03-26',keyed=['attack','dose'].includes(field);
    const op=(field,date,value)=>({generation:'fixture-generation',id:ctx.diaryOperationId(),field,date,value,expected:null});
    const value=keyed?{key:'a'.repeat(32),entry:{}}:field==='meal'?{name:'Lunch'}:123;
    const rows=[op(field,date,value),op('note','2026-03-28','other'),
      op(field==='dailySymptoms'?'symptoms':field,date,field==='meal'?value:keyed?{key:value.key,entry:null}:null),
      op(field,keyed?date:'2026-03-27',keyed?{key:'b'.repeat(32),entry:{}}:value)];
    store.set('fuel.pending.v1',JSON.stringify(rows));
    ctx.restoreOutbox();
    ctx.navigator.onLine=true;
    let attempts=0;
    ctx.syncPost=async entry=>{
      if(entry.start)return {res:{ok:true,status:200},body:{generation:rows[0].generation}};
      assert.equal(entry.id,rows[0].id);
      attempts++;
      return {res:{status:400},body:{error:'invalid'}};
    };
    await ctx.requestSync('retry');
    assert.equal(run('syncIssue'),'invalidEntry');
    const html=element('syncBar').innerHTML;
    assert.match(html,/Discard these local edits/);
    assert.doesNotMatch(html,/Discard queue|2026-03-28|2026-03-27|bbbbbbbb/);
    let question;
    ctx.confirm=q=>{question=q;return false};
    await ctx.requestSync('skip');
    assert.ok(question.includes(date)&&question.includes(field==='meal'?'(1)':'(2)'));
    assert.deepEqual(pending(),rows);
    ctx.confirm=()=>true;
    for(const [status,redirected,body] of [[200,false,{}],[200,false,{days:[]}],
      [200,false,{days:{},error:''}],[202,false,{days:{}}],[200,true,{days:{}}]]){
      ctx.fetch=async()=>({ok:true,status,redirected,json:async()=>body});
      await ctx.requestSync('skip');
      assert.deepEqual(pending(),rows);
      assert.equal(run('syncIssue'),'invalidEntry');
    }
    ctx.apiGet=async()=>{throw Error('offline')};
    await ctx.requestSync('skip');
    assert.deepEqual(pending(),rows);
    ctx.apiGet=async()=>({days:{},settings:{language:'en'}});
    await ctx.requestSync('skip');
    assert.deepEqual(pending(),field==='meal'?rows.slice(1):[rows[1],rows[3]]);
    assert.equal(run('syncIssue'),'resume');
    await ctx.requestSync();
    assert.equal(attempts,1);
  }
});

test('legacy oversized notes stop before transmission and discard only same-date note edits',async()=>{
  for(const lang of ['en','de'])for(const leading of [false,true]){
    const {ctx,run,element,store,pending}=offlineApp(lang);
    const date='2026-03-29',other='2026-03-30',long='\n</textarea>🍎'+'a'.repeat(20000);
    const ops=[
      ...(leading?[['water',other,50,null]]:[]),
      ['note',date,long,null],['water',date,125,null],['note',date,'short',long],
      ['note',other,'elsewhere',null],['note',date,null,'short']
    ].map(([field,date,value,expected],i)=>({id:String(i).padStart(32,'0'),
      date,field,value,expected,generation:'fixture-generation'}));
    store.set('fuel.pending.v1',JSON.stringify(ops));
    const calls=[],inputs=[0,1].map(noteCopy=>({dataset:{noteCopy}}));
    element('syncBar').querySelectorAll=()=>inputs;
    ctx.navigator.onLine=true;
    ctx.syncPost=async op=>{
      calls.push(op.field||'start');
      return {res:{ok:true,status:200},body:op.start?{generation:'fixture-generation'}:{id:op.id,data:{days:{}}}};
    };
    ctx.restoreOutbox();
    await ctx.requestSync('retry');
    const remaining=ops.slice(leading?1:0);
    assert.deepEqual(pending(),remaining);
    assert.equal(run('syncIssue'),'oversizeNote');
    assert.deepEqual(inputs.map(x=>x.value),[long,'short']);
    const html=element('syncBar').innerHTML;
    assert.doesNotMatch(html,/elsewhere|2026-03-30|retrySync|🍎/);
    assert.match(html,lang==='de'?/Notiz löschen/:/Clear note/);
    ctx.confirm=()=>false;
    await ctx.requestSync('skip');
    assert.deepEqual(pending(),remaining);
    ctx.confirm=()=>true;
    ctx.apiGet=async()=>{throw Error('offline')};
    await ctx.requestSync('skip');
    assert.deepEqual(pending(),remaining);
    ctx.apiGet=async()=>({days:{},settings:{language:lang}});
    await ctx.requestSync('skip');
    assert.deepEqual(pending(),[remaining[1],remaining[3]]);
    assert.equal(run('syncIssue'),'resume');
    await ctx.requestSync();
    assert.deepEqual(calls,leading?['start','water']:[]);
  }
});

test('daily note limits preserve oversized input and count Unicode code points before save or queue',async()=>{
  const full='🍎'.repeat(10000)+'a'.repeat(10000);
  for(const lang of ['en','de'])for(const tab of [false,true]){
    const a=tab?offlineApp(lang):app(lang),{ctx,run,element}=a;
    const limit=lang==='de'?/20\.000 Zeichen/:/20,000 characters/;
    run("DATA.days[current]={note:'old'}");
    ctx.wireDailyNote();
    const input=element('dailyNote');
    input.value='earlier';input.input();
    const stale=run('noteDrafts.get(current).flush');
    input.value=full+'!';input.input();
    await stale();
    assert.equal(run('noteDrafts.get(current).flush'),undefined);
    ctx.wireDailyNote();
    assert.equal(input.value,full+'!');
    assert.match(element('noteState').textContent,limit);
    assert.equal(run('DATA.days[current].note'),'old');
    assert.equal(tab?a.pending().length:a.writes.length,0);
    input.value=full;input.input();
    await run('noteDrafts.get(current).flush()');
    assert.equal(tab?a.pending()[0].value:a.writes[0].set.note,full);
    assert.equal(run('noteDrafts.size'),0);
  }
});

test('private daily notes do not truncate pasted text at a UTF-16 boundary',()=>{
  const {ctx}=offlineApp(),data={days:[],scope:['note']};
  const fields={date:{value:'2026-03-29'},kind:{value:'note'},note:{value:'🍎'.repeat(20000)}};
  assert.doesNotMatch(ctx.vaultFields('UTC',data.scope),/<textarea name="note"[^>]*maxlength/);
  assert.equal(ctx.newVaultEntry(fields,data).value,fields.note.value);
  fields.note.value+='x';
  assert.throws(()=>ctx.newVaultEntry(fields,data),/20,000 characters/);
});

test('daily notes keep the displayed original through a silent refresh, including clears',async()=>{
  for(const tab of [false,true]){
    const a=tab?offlineApp():app('de'),{ctx,run,element}=a;
    ctx.showToast=()=>{};
    run("DATA.days[current]={note:'old'}");
    ctx.wireDailyNote();
    const input=element('dailyNote');
    assert.equal(input.value,'old');
    run("DATA.days[current].note='other'");
    input.value='';
    input.input();
    await run('noteDrafts.get(current).flush()');
    assert.deepEqual(a.writes,[]);
    if(tab){
      assert.deepEqual(a.pending().map(op=>[op.field,op.expected,op.value]),[['note','old',null]]);
    }else{
      ctx.wireDailyNote();
      assert.equal(input.value,'');
      assert.match(element('noteState').textContent,/Notiz geändert/);
      assert.equal(run('DATA.days[current].note'),'other');
    }
  }
});

test('overlapping note saves advance only after success, even across a redraw',async()=>{
  for(const fail of [false,true]){
    const {ctx,run,element,elements}=app(),calls=[],fetch=ctx.fetch;
    const gate=Promise.withResolvers(),started=Promise.withResolvers();
    ctx.showToast=()=>{};
    ctx.fetch=async(path,options)=>{
      if(path==='/api/data'){
        const {expected,value}=JSON.parse(options.body).noteEdit;
        calls.push([expected,value]);
        if(calls.length===1){
          started.resolve();
          await gate.promise;
          if(fail)return {ok:false,status:409,json:async()=>({error:'note changed'})};
        }
      }
      return fetch(path,options);
    };
    function type(value){
      delete elements.dailyNote;
      ctx.wireDailyNote();
      element('dailyNote').value=value;
      element('dailyNote').input();
      return run('noteDrafts.get(current).flush()');
    }
    const first=type('a');
    await started.promise;
    const second=type('ab');
    gate.resolve();
    await Promise.all([first,second]);
    await type('');
    await type('new');
    assert.deepEqual(calls,[[null,'a'],[fail?null:'a','ab'],['ab',null],[null,'new']]);
    assert.equal(run('noteDrafts.size'),0);
  }
});

function symptomCard({ctx,element}){
  const card=element('symptomCard'),flag=element('flag');
  flag.dataset={symptom:'nausea'};
  flag.setAttribute=()=>{};
  flag.querySelector=selector=>selector==='small'?element('flagAnswer'):null;
  card.querySelectorAll=selector=>selector==='[data-symptom]'?[flag]:[];
  card.querySelector=selector=>element(selector.slice(1));
  ctx.document.querySelector=selector=>selector==='.symptoms-card'?card:null;
  ctx.wireSymptoms();
  return value=>element('painRange').input({currentTarget:{value}});
}

test('daily symptom toggles distinguish unanswered, No and Yes across drafts and saves',async()=>{
  for(const language of ['en','de']){
    const a=app(language),{ctx,run,element,days}=a;
    const [blank,no,yes]=language==='de'?['Nicht erfasst','Nein','Ja']:['Not recorded','No','Yes'];
    for(const [value,text] of [[undefined,blank],[false,no],[true,yes]]){
      const html=ctx.symptomToggle('nausea','nausea',value);
      assert.ok(html.includes('aria-describedby="answer-nausea"'));
      assert.ok(html.includes('aria-pressed="'+(value===true)+'"'));
      assert.ok(html.includes('<small id="answer-nausea">'+text+'</small>'));
    }
    run("DATA.profile={chronic_illness:true};DATA.days[current]={symptoms:{pain:0,fatigue:false}}");
    symptomCard(a);
    for(const [answer,text] of [[true,yes],[false,no]]){
      element('flag').click();
      assert.equal(element('flagAnswer').textContent,text);
      await run('writeQueue');
      assert.deepEqual(days['2026-01-01'].symptoms,{pain:0,fatigue:false,nausea:answer});
    }
  }
});

test('scheduled backup status separates the completed check from the snapshot date',async()=>{
  for(const language of ['en','de']){
    const {ctx,element}=app(language),de=language==='de';
    const status=element('backupStatus'),button=element('backupRefresh');
    status.isConnected=true;
    const result={state:'verified',keep:365,date:'2024-02-29'};
    const stamp='2024-03-01T00:00:02Z';
    let reply,release,calls=0;
    ctx.fetch=async(path,options)=>{
      assert.equal(path,'/api/backups/status');
      assert.equal(options.cache,'no-store');
      calls++;
      return reply;
    };
    const refresh=async(body,checked=stamp,changes={})=>{
      reply={status:200,ok:true,headers:{get:key=>key==='X-Fuel-Backup-Checked'?checked:null},json:async()=>body,...changes};
      await ctx.loadBackupStatus();
      assert.equal(button.disabled,false);
      return status.textContent;
    };
    const unavailable=de?'Status nicht verfügbar':'Status unavailable';
    const verified=de?/Geprüft|geprüft/:/Verified|verified/;
    const normal=await refresh(result);
    assert.match(normal,verified);
    assert.match(normal,/2024-02-29 UTC/);
    assert.match(normal,/2024-03-01 00:00:02 UTC/);
    assert.match(normal,/365/);
    assert.match(ctx.backupPanel(),de?/keine neue Sicherung/:/not create a backup/);
    const held=new Promise(resolve=>{release=resolve});
    reply.json=()=>held;
    const pending=button.onclick();
    assert.doesNotMatch(status.textContent,verified);
    assert.equal(button.disabled,true);
    const overlap=ctx.loadBackupStatus();
    release(result);
    await Promise.all([pending,overlap]);
    assert.equal(calls,2);
    assert.equal(status.textContent,normal);
    const legacy=await refresh(result,null);
    assert.match(legacy,verified);
    assert.match(legacy,de?/Prüfzeit nicht verfügbar/:/Check time unavailable/);
    for(const changes of [{status:202},{redirected:true},{json:async()=>{throw Error()}}])
      assert.equal(await refresh(result,stamp,changes),unavailable);
    for(const checked of ['','2024-02-28T15:22:00Z','2025-02-29T12:00:00Z','2024-03-01T24:00:00Z',
        '2024-03-01T01:60:00Z','2024-03-01T00:00:60Z',stamp+', '+stamp])
      assert.equal(await refresh(result,checked),unavailable);
    for(const body of [null,[],true,{},'verified',{...result,error:''},{...result,state:['verified']},
        {...result,state:'toString'},{state:'verified',keep:7},{...result,date:'2023-02-29'},
        ...[0,-1,366,1.5,true,'3',null].map(keep=>({...result,keep})),
        {state:'disabled',keep:3},{state:'waiting',keep:0},{...result,state:'failed'}])
      assert.equal(await refresh(body),unavailable);
    assert.match(await refresh({state:'disabled',keep:0},null),de?/Sicherung aus/:/backups off/);
    assert.match(await refresh({state:'checking',keep:1},null),de?/Prüfung läuft/:/Checking/);
    assert.match(await refresh({state:'waiting',keep:1}),de?/Wartet/:/Waiting/);
    assert.match(await refresh({state:'failed',keep:1}),de?/fehlgeschlagen/:/failed/);
    assert.equal(await refresh({state:'checking',keep:1}),unavailable);
    assert.equal(await refresh({state:'disabled',keep:0}),unavailable);
    for(const broken of [true,false]){
      reply={status:200,ok:true,headers:{get:()=>stamp},json:async()=>{
        status.isConnected=false;
        status.textContent='retired';
        if(broken)throw Error();
        return result;
      }};
      status.isConnected=true;
      await ctx.loadBackupStatus();
      assert.equal(status.textContent,'retired');
    }
  }
});

function copySetup(language,scope){
  const a=app(language),{ctx,run,element}=a;
  run("DATA.profile={chronic_illness:true};loadedGeneration='fixture'");
  const form=element('vaultForm'),status=element('vaultStatus'),saves=[];
  form.isConnected=true;
  form.elements=Object.assign([], {phrase:{},repeat:{},includeFoods:{},editMeals:{}});
  form.querySelector=s=>s==='[role=status]'?status:element('removeVault');
  form.querySelectorAll=()=>scope.map(value=>({value}));
  form.reset=()=>{};
  ctx.showToast=()=>{};
  ctx.todayKey=()=>'2026-01-02';
  ctx.syncPost=async()=>({res:{ok:true,status:200},body:{generation:'fixture'}});
  ctx.navigator.serviceWorker={controller:{}};
  ctx.caches={match:async()=>true};
  let stored=null;
  ctx.savedDiary=()=>stored;
  ctx.sealDiary=async data=>JSON.stringify(data);
  ctx.commitVault=async(prior,data)=>{saves.push(JSON.parse(data));stored=data};
  const fetch=ctx.fetch;
  ctx.fetch=async(...args)=>{
    const response=await fetch(...args);
    return {...response,json:async()=>({...await response.json(),profile:{chronic_illness:true}})};
  };
  ctx.wireVault();
  const submit=()=>{
    form.elements.phrase.value=form.elements.repeat.value='synthetic offline test';
    return form.onsubmit({preventDefault(){}});
  };
  ctx.wireDailyNote();
  element('dailyNote').value='changed';
  element('dailyNote').input();
  return {...a,submit,saves,status};
}

test('offline settings do not adopt a changed copy for deletion or replacement',async()=>{
  for(const language of ['en','de']){
    for(const [shown,next] of [['old','pending:v16.new'],['pending:old','pending:new'],
        ['old','new'],['old',null],[null,'new']]){
      const {ctx,element,submit,saves,status}=copySetup(language,[]);
      const remove=element('removeVault');
      let stored=shown,asked=0,starts=0;
      ctx.savedDiary=()=>stored;
      ctx.confirm=()=>{asked++;return true};
      ctx.syncPost=async()=>{starts++;return {res:{ok:true,status:200},body:{generation:'fixture'}}};
      ctx.wireVault();
      stored=next;
      if(shown){
        await remove.onclick();
        await remove.onclick();
        assert.match(status.textContent,language==='de'?/Kopie geändert/:/copy changed/);
      }
      await submit();
      assert.match(status.textContent,language==='de'?/Kopie geändert/:/copy changed/);
      assert.deepEqual({asked,starts,saves},{asked:0,starts:0,saves:[]});
    }
  }
});

test('offline settings keep deletion failures reviewable and never recommend clearing storage',async()=>{
  for(const language of ['en','de']){
    const {ctx,element,status,submit,saves}=copySetup(language,[]);
    let stored='pending:v16.original',allow=false;
    const remove=element('removeVault'),review=element('reviewVault');
    ctx.savedDiary=()=>stored;
    ctx.confirm=()=>allow;
    ctx.wireVault();
    await submit();
    await remove.onclick();
    assert.deepEqual(saves,[]);
    allow=true;
    ctx.commitVault=async()=>{stored='pending:v16.new';throw Error('Copy changed')};
    await remove.onclick();
    assert.match(status.textContent,language==='de'?/Keine Websitedaten löschen/:/Do not clear site data/);
    assert.equal(remove.hidden,false);
    assert.equal(review.hidden,false);
    ctx.commitVault=async(prior,next)=>{saves.push([prior,next]);stored=next};
    await remove.onclick();
    assert.deepEqual(saves,[]);
    ctx.wireVault();
    await remove.onclick();
    assert.equal(remove.hidden,true);
    assert.equal(review.hidden,true);
    ctx.sealDiary=async()=>'saved';
    await submit();
    assert.equal(remove.hidden,false);
    await remove.onclick();
    assert.deepEqual(saves,[['pending:v16.new',null],[null,'saved'],['saved',null]]);
  }
});

test('encrypted pending actions identify identical glasses and retire the previous list',async()=>{
  for(const language of ['en','de']){
    const {ctx}=app(language),date='2026-03-29',de=language==='de';
    const pending=['a','b','c'].map(key=>({date,id:key.repeat(32),field:'water',value:125}));
    const data={generation:'fixture',scope:[],pending,days:[]};
    let stored='original',allow=false;
    const prompts=[],writes=[],sends=[];
    ctx.savedDiary=()=>stored;
    ctx.confirm=text=>{prompts.push(text);return allow};
    ctx.sealVaultDrafts=async next=>structuredClone(next);
    ctx.commitVault=async(prior,next)=>{writes.push(next);stored=next};
    ctx.syncPost=async op=>{sends.push(op);throw Error('Unexpected send')};
    const controls={};
    const host={isConnected:true,querySelector:()=>({}),querySelectorAll:s=>{
      if(s!=='[data-send]'&&s!=='[data-discard]')return [];
      const action=s==='[data-send]'?'send':'discard';
      const count=stored==='original'?pending.length:stored.pending.length;
      return controls[action]=Array.from({length:count},(_,i)=>({dataset:{[action]:String(i)}}));
    }};
    ctx.mountVaultEditor(host,data,'fixture',stored,true,()=>true);
    const {discard,send}=controls;
    for(let i=0;i<2;i++){
      send[i].onclick();
      discard[i].onclick();
    }
    assert.equal(new Set(prompts).size,4);
    for(const [j,text] of prompts.entries()){
      const label=(de?'Eintrag ':'Entry ')+(1+Math.floor(j/2))+' · '+date;
      assert.ok(text.includes(label)&&text.includes('125 ml'));
      assert.ok(host.innerHTML.includes('aria-label="'+(j%2?(de?'Lokalen Eintrag verwerfen':'Discard local entry'):
        (de?'Einmal senden':'Send once'))+' · '+label));
    }
    assert.equal(stored,'original');
    allow=true;
    discard[1].onclick();
    discard[0].onclick(); // busy
    await new Promise(resolve=>setImmediate(resolve));
    discard[0].onclick(); // detached, previously closed over the original three rows
    send[1].onclick();
    await new Promise(resolve=>setImmediate(resolve));
    assert.equal(prompts.length,5);
    assert.equal(writes.length,1);
    assert.deepEqual(stored.pending,[pending[0],pending[2]]);
    assert.deepEqual(sends,[]);
    controls.discard[1].onclick();
    await new Promise(resolve=>setImmediate(resolve));
    assert.deepEqual(stored.pending,[pending[0]]);
  }
});

test('encrypted pending discard identifies moved portions without repeating private notes',()=>{
  for(const language of ['en','de']){
    const {ctx}=app(language),de=language==='de',date='2026-03-29';
    const portion={name:'Rice',qty:'100 g'},expected={time:'12:00',items:[portion],name:'Lunch',note:'private'};
    const value={time:'12:05',name:'Lunch',index:0,keep:[],add:[portion]};
    const pending=[{field:'note',date,value:'private note'},{field:'mealCorrection',date,value,expected}];
    const buttons=pending.map((_,i)=>({dataset:{discard:String(i)}})),prompts=[];
    const host={isConnected:true,querySelector:()=>({}),querySelectorAll:s=>s==='[data-discard]'?buttons:[]};
    ctx.savedDiary=()=>'before';
    ctx.confirm=text=>{prompts.push(text);return false};
    ctx.mountVaultEditor(host,{pending,days:[]},'fixture','before',true,()=>true);
    for(const button of buttons)button.onclick();
    assert.match(prompts[0],de?/Eintrag 1.*Tagesnotiz/:/Entry 1.*Daily note/);
    assert.match(prompts[1],de?/Eintrag 2.*Mahlzeitenkorrektur/:/Entry 2.*Meal correction/);
    assert.match(prompts[1],de?/Verschobene Portionen/:/Moved portions/);
    assert.doesNotMatch(prompts.join(' '),/private/);
  }
});

test('signed-in review refreshes offline settings only after the new copy commits',async()=>{
  const {ctx,element,status}=copySetup('en',[]);
  const entry={id:'a'.repeat(32),date:'2026-03-21',field:'water',value:125};
  const data={generation:'fixture',scope:[],pending:[entry],days:[]};
  const discard={dataset:{discard:'0'}},remove=element('removeVault');
  const host={isConnected:true,querySelector:()=>({}),querySelectorAll:s=>s==='[data-discard]'?[discard]:[]};
  let stored='pending:before',fail=true;
  ctx.savedDiary=()=>stored;
  ctx.confirm=()=>true;
  ctx.sealVaultDrafts=async()=>'after';
  ctx.commitVault=async(prior,next)=>{
    if(fail)throw Error('Storage unavailable');
    if(prior!==stored)throw Error('Copy changed');
    stored=next;
  };
  ctx.wireVault();
  ctx.mountVaultEditor(host,data,'fixture',stored,true,()=>true,ctx.wireVault);
  discard.onclick();
  await new Promise(resolve=>setImmediate(resolve));
  assert.equal(stored,'pending:before');
  assert.match(status.textContent,/need review/);
  fail=false;
  discard.onclick();
  await new Promise(resolve=>setImmediate(resolve));
  assert.equal(stored,'after');
  assert.equal(status.textContent,'');
  await remove.onclick();
  assert.equal(stored,null);
});

test('encrypted setup waits for selected notes and pain without repeating timers',async()=>{
  const a=copySetup('en',['note','dailySymptoms']);
  a.run("current='2026-01-02'");
  symptomCard(a)(0);
  const timers=[...a.timers];
  await a.submit();
  assert.equal(a.writes.length,2);
  assert.equal(a.saves.length,1);
  assert.equal(a.saves[0].days.find(d=>d.date==='2026-01-01').note,'changed');
  assert.equal(a.saves[0].days.find(d=>d.date==='2026-01-02').dailySymptoms.pain,0);
  for(const stale of timers)await stale();
  assert.equal(a.writes.length,2);
});

test('failed selected edits block replacement without retry; unselected fields stay out',async()=>{
  for(const scope of ['note','dailySymptoms']){
    const a=copySetup('de',[scope]);
    symptomCard(a)(3);
    const attempts=[];
    a.ctx.fetch=async(path,options)=>{
      const body=JSON.parse(options.body);
      attempts.push(body.noteEdit?'note':'symptoms');
      throw Error('offline');
    };
    await a.submit();
    await a.submit();
    assert.equal(a.saves.length,0);
    assert.deepEqual(attempts,[scope==='note'?'note':'symptoms']);
    assert.match(a.status.textContent,/2026-01-01/);
  }
  const b=copySetup('en',[]);
  await b.submit();
  assert.equal(b.saves.length,1);
  assert.equal(b.writes.length,0);
  assert.equal(b.saves[0].days.length,0);
});

function timezoneEditor(language){
  const {ctx,run,element,refreshSelect}=app(language);
  run("Date=class extends Date {constructor(...args){super(...(args.length?args:['2026-03-20T12:00:00Z']))}}");
  run("DATA.settings.timezone='Pacific/Honolulu';current=todayKey()");
  const form=element('timezoneForm'),input={value:' Pacific/Kiritimati '},button={},msg=element('timezoneMessage');
  form.isConnected=true;
  form.elements={timezone:input};
  form.querySelector=selector=>selector==='button'?button:null;
  msg.classList={add(){},remove(){}};
  ctx.wireMcpReviews=()=>{};
  ctx.refreshSelect=refreshSelect;
  const notices=[];
  ctx.showToast=text=>notices.push(text);
  ctx.wireView('settings');
  const submit=()=>form.submit({currentTarget:form,preventDefault(){}});
  return {ctx,run,element,form,input,button,msg,notices,submit};
}

test('a late timezone save never moves the visible diary date behind open forms',async()=>{
  for(const language of ['en','de'])for(const page of ['diary','analysis','settings','earlier','signed-out']){
    const {ctx,run,element,form,msg,notices,submit,input,button}=timezoneEditor(language);
    let redraws=0;
    ctx.render=()=>redraws++;
    if(page==='earlier')run("current='2026-03-04'");
    const shown=run('current'),picker=element('daySelect');
    let release;
    const post=ctx.fetch;
    ctx.fetch=(path,options)=>{
      if(path!=='/api/settings')return post(path,options);
      const {timezone}=JSON.parse(options.body);
      assert.equal(timezone,'Pacific/Kiritimati');
      return new Promise(resolve=>{
        release=()=>resolve({ok:true,status:200,json:async()=>({
          timezone,language,theme:'dark',ai_provider:'none',mcp_access:'disabled',legacy:'keep',
        })});
      });
    };
    const saved=submit();
    await new Promise(resolve=>setImmediate(resolve));
    assert.ok(input.readOnly&&button.disabled);
    assert.equal(msg.textContent,ctx.i18n('saving'));
    if(page!=='settings'&&page!=='earlier')form.isConnected=false;
    if(page==='analysis')ctx.document.getElementById=id=>id==='diaryTitle'?null:element(id);
    if(page==='signed-out')run('authEpoch++;DATA=null;current=null');
    picker.value=shown;
    release();
    await saved;
    assert.equal(redraws,0,'must not rebuild open forms');
    assert.equal(input.readOnly,false);
    assert.equal(button.disabled,false);
    if(page==='signed-out'){
      assert.equal(notices.length,0);
      assert.equal(run('current'),null);
      continue;
    }
    const today=ctx.todayKey();
    assert.equal(run('DATA.settings.legacy'),'keep');
    assert.notEqual(today,shown);
    assert.equal(run('current'),page==='settings'?today:shown,page);
    if(form.isConnected){
      assert.equal(msg.textContent,ctx.i18n('timezoneSaved'));
    }else{
      assert.equal(picker.value,shown);
      assert.ok(picker.innerHTML.includes(today));
      assert.equal(element('nextDayBtn').disabled,false);
      if(page==='diary'){
        assert.equal(element('diaryTitle').textContent,ctx.dateLabel(shown));
        assert.equal(element('loggerDate').textContent,shown);
      }
      assert.match(notices[0],/Pacific\/Kiritimati/);
    }
  }
});

test('only a confirmed timezone save can change the diary clock or follow Today',async()=>{
  const modes=['accepted','redirected','wrong','error','lost','timezone','language','theme','ai_provider','mcp_access'];
  for(const language of ['en','de'])for(const mode of modes){
    const {ctx,run,submit,msg,button}=timezoneEditor(language);
    const before=run('DATA'),shown=run('current'),post=ctx.fetch;
    let writes=0;
    ctx.fetch=async(path,options)=>{
      if(path!=='/api/settings')return post(path,options);
      writes++;
      const body={timezone:'Pacific/Kiritimati',language,theme:'dark',ai_provider:'none',mcp_access:'disabled'};
      if(mode==='wrong')body.timezone='UTC';
      if(Object.hasOwn(body,mode))delete body[mode];
      if(mode==='error')body.error=null;
      if(mode==='lost')throw Error('offline');
      return {ok:true,status:mode==='accepted'?202:200,redirected:mode==='redirected',json:async()=>body};
    };
    await Promise.all([submit(),submit()]);
    assert.equal(writes,1);
    assert.equal(run('DATA'),before,mode);
    assert.equal(run('current'),shown);
    assert.equal(button.disabled,false);
    assert.match(msg.textContent,language==='de'?/nicht bestätigt/:/not confirmed/);
  }
});

test('unavailable diary clocks have no Today, streak or inferred date selection',()=>{
  const {ctx,run,element,refreshSelect}=app();
  for(ctx.zone of [undefined,null,'','Missing/Zone']){
    run("DATA.settings.timezone=zone;current='2026-03-21'");
    assert.equal(ctx.todayKey(),null);
    assert.equal(ctx.streak(),'—');
    refreshSelect();
    assert.equal(element('daySelect').innerHTML,'<option value="2026-03-21">2026-03-21</option>');
    assert.equal(element('nextDayBtn').disabled,false);
  }
  run(`DATA.settings.timezone='Europe/Vienna';
    Date=class extends Date {constructor(){super('2026-03-20T23:30:00Z')}}`);
  assert.equal(ctx.todayKey(),'2026-03-21');
});

test('encrypted setup needs an explicit window without Today and rechecks after edits',async()=>{
  for(const language of ['en','de']){
    const a=copySetup(language,[]);
    a.ctx.todayKey=()=>null;
    a.run("current='2026-03-21';DATA.settings.timezone='Missing/Zone'");
    let accept=false;
    a.ctx.confirm=text=>{
      if(/Replace the existing local copy|Vorhandene lokale Kopie ersetzen/.test(text))return true;
      assert.match(text,/2026-03-21/);
      assert.match(text,language==='de'?/Schreibgeschützte/:/read-only/);
      return accept;
    };
    await a.submit();
    assert.equal(a.saves.length,0);
    accept=true;
    await a.submit();
    assert.equal(a.saves[0].through,'2026-03-21');
    a.run("writeQueue=Promise.resolve().then(()=>{todayKey=()=> '2026-03-22'})");
    await a.submit();
    assert.equal(a.saves.length,1);
    assert.match(a.status.textContent,language==='de'?/Datum prüfen/:/Check the date/);
  }
});

test('encrypted setup leaves out-of-window timers alone and stops for queued edits',async()=>{
  const a=copySetup('en',['note']);
  a.ctx.todayKey=()=>'2026-01-31';
  await a.submit();
  assert.equal(a.saves.length,1);
  assert.equal(a.writes.length,0);
  assert.equal(a.timers.size,1);
  a.ctx.todayKey=()=>'2026-01-30';
  a.ctx.confirm=()=>true;
  a.ctx.apiPost=async()=>{a.run('outbox.push({})');return {queued:true}};
  await a.submit();
  assert.equal(a.saves.length,1);
  assert.equal(a.timers.size,0);
  assert.match(a.status.textContent,/Sync pending edits first/);
});

test('all Analysis health buttons wait for per-date pain saves, even with throttled timers',async()=>{
  for(const id of ['reviewHealth','reviewPatterns','sleepCompare']){
    const a=app(),{ctx,run,element,timers,days,writes}=a;
    run('DATA.profile={chronic_illness:true}');
    const fetch=ctx.fetch;
    ctx.fetch=async(...args)=>{
      const response=await fetch(...args);
      return {...response,json:async()=>({...await response.json(),profile:{chronic_illness:true}})};
    };
    element('drawerBackdrop').classList.contains=()=>false;
    const calls=[];
    ctx.showHealthReport=end=>calls.push([end,'report']);
    ctx.showPatterns=(end,sleep)=>calls.push([end,sleep?'sleep':'patterns']);
    const first=symptomCard(a);
    first(2);first(7);
    run("current='2026-01-02'");
    symptomCard(a)(0);
    const callbacks=[...timers];
    const host={querySelector:s=>element(s.slice(1)),querySelectorAll:()=>[]};
    run('trackingModules').find(t=>t.id===(id==='sleepCompare'?'sleep':'energy')).mount(host,'2026-01-02');
    const button=element(id);
    button.isConnected=true;
    await button.click({currentTarget:button});
    assert.deepEqual(calls,[['2026-01-02',{reviewHealth:'report',reviewPatterns:'patterns',sleepCompare:'sleep'}[id]]]);
    assert.equal(days['2026-01-01'].symptoms.pain,7);
    assert.equal(days['2026-01-02'].symptoms.pain,0);
    assert.equal(timers.size,0);
    for(const stale of callbacks)await stale();
    assert.equal(writes.length,2);
  }
});

test('health review does not retry failed saves or show stale ratings',async()=>{
  for(const language of ['en','de']){
    const a=app(language),{ctx,run,element}=a;
    run('DATA.profile={chronic_illness:true}');
    element('drawerBackdrop').classList.contains=()=>false;
    let saves=0;
    const messages=[];
    ctx.showToast=text=>messages.push(text);
    ctx.fetch=async path=>{
      if(path==='/api/diary/sync')return {ok:true,status:200,json:async()=>({generation:'fixture'})};
      saves++;throw Error('offline');
    };
    symptomCard(a)(9);
    const open=()=>ctx.openHealthReview('2026-01-02',{isConnected:true},()=>assert.fail('stale preview'));
    await open();
    await open();
    assert.equal(saves,1);
    assert.equal(messages.length,2);
    assert.ok(messages.every(text=>text.includes('2026-01-01')));
    assert.equal(run("symptomDrafts.get('2026-01-01').value.pain"),9);
  }
});

test('health review rechecks the session, profile, button, drawer and queue after waiting',async()=>{
  for(const change of ['authEpoch++','DATA.profile.chronic_illness=false','trigger.isConnected=false',
    'drawerOpen=true','outbox=[{}]']){
    const {ctx,run,element}=app();
    run('DATA.profile={chronic_illness:true};writeQueue=new Promise(done=>{globalThis.release=done})');
    ctx.trigger={isConnected:true};
    ctx.drawerOpen=false;
    ctx.showToast=()=>{};
    element('drawerBackdrop').classList.contains=()=>ctx.drawerOpen;
    const work=ctx.openHealthReview('2026-01-01',ctx.trigger,()=>assert.fail(change));
    run(change);
    ctx.release();
    await work;
  }
});

test('pain edits keep independent dates and a flag saves the latest pending slider only once',async()=>{
  const app1=app(),{run,timers,days,writes,element}=app1;
  const change=symptomCard(app1);
  change(3);change(7);
  run("current='2026-01-02'");
  symptomCard(app1)(4);
  assert.equal(timers.size,2);
  run("current='2026-01-01'");
  symptomCard(app1);
  element('flag').click();
  assert.equal(timers.size,1);
  for(const save of timers)await save();
  assert.equal(writes.length,2);
  assert.deepEqual(days['2026-01-01'].symptoms,{pain:7,nausea:true});
  assert.deepEqual(days['2026-01-02'].symptoms,{pain:4});
});

test('a silent diary refresh cannot substitute newer answers as the symptom card baseline',async()=>{
  for(const tab of [false,true]){
    const a=tab?offlineApp():app(),{ctx,run,element,writes}=a;
    ctx.showToast=()=>{};
    run('DATA.days[current]={symptoms:{pain:0,nausea:false}}');
    symptomCard(a);
    run('DATA.days[current]={symptoms:{pain:7,fatigue:true}}');
    element('flag').click();
    await run('writeQueue');
    assert.deepEqual(writes,[]);
    if(tab){
      assert.deepEqual(a.pending()[0].expected,{pain:0,nausea:false});
      assert.deepEqual(a.pending()[0].value,{pain:0,nausea:true});
    }else{
      assert.match(element('symptomState').textContent,/Symptoms changed/);
      assert.deepEqual(structuredClone(run('symptomDrafts.get(current).value')),{pain:0,nausea:true});
      assert.deepEqual(structuredClone(run('DATA.days[current].symptoms')),{pain:7,fatigue:true});
    }
  }
});

test('a failed symptom save is not the comparison for a second edit across redraws',async()=>{
  for(const changed of [false,true]){
    const a=app(),{ctx,run,element}=a,fetch=ctx.fetch,calls=[];
    ctx.showToast=()=>{};
    run('DATA.days[current]={symptoms:{pain:6}}');
    ctx.fetch=async(path,options)=>{
      if(path==='/api/data'){
        const {symptomEdit}=JSON.parse(options.body);
        calls.push(symptomEdit);
        if(calls.length===1)return {ok:false,status:503,json:async()=>({error:'unavailable'})};
        if(changed)return {ok:false,status:409,json:async()=>({error:'symptoms changed'})};
      }
      return fetch(path,options);
    };
    symptomCard(a)(0);
    element('flag').click();
    symptomCard(a);
    element('flag').click();
    await run('writeQueue');
    assert.deepEqual(calls.map(op=>[op.expected,op.value]),[
      [{pain:6},{pain:0,nausea:true}],[{pain:6},{pain:0,nausea:false}]
    ]);
    assert.equal(run('symptomDrafts.has(current)'),changed);
    if(changed)assert.match(element('symptomState').textContent,/Symptoms changed/);
    else assert.deepEqual(structuredClone(run('DATA.days[current].symptoms')),{pain:0,nausea:false});
  }
});

test('a lost symptom reply cannot silently authorize an overlapping follow-up',async()=>{
  const a=app(),{ctx,run,element}=a,fetch=ctx.fetch,calls=[];
  ctx.showToast=()=>{};
  ctx.fetch=async(path,options)=>{
    if(path!=='/api/data')return fetch(path,options);
    calls.push(JSON.parse(options.body).symptomEdit);
    if(calls.length===1)throw new TypeError('reply lost');
    return {ok:false,status:409,json:async()=>({error:'symptoms changed'})};
  };
  symptomCard(a)(0);
  element('flag').click();
  element('flag').click();
  await run('writeQueue');
  assert.deepEqual(calls.map(op=>op.expected),[null,null]);
  assert.match(element('symptomState').textContent,/Symptoms changed/);
  assert.deepEqual(structuredClone(run('symptomDrafts.get(current).value')),{pain:0,nausea:false});
});

test('direct rapid symptom changes compare each saved answer and keep a late conflict for review',async()=>{
  const a=app('de'),{ctx,element,run}=a;
  const calls=[],fetch=ctx.fetch;
  ctx.showToast=()=>{};
  ctx.fetch=async(path,options)=>{
    if(path==='/api/data'){
      const {symptomEdit}=JSON.parse(options.body);
      calls.push(symptomEdit);
      if(calls.length===3)return {ok:false,status:409,json:async()=>({error:'symptoms changed'})};
    }
    return fetch(path,options);
  };
  symptomCard(a)(0);
  element('flag').click();
  element('flag').click();
  await run('writeQueue');
  element('flag').click();
  await run('writeQueue');
  const yes={pain:0,nausea:true},no={pain:0,nausea:false};
  assert.deepEqual(calls.map(op=>[op.expected,op.value]),[[null,yes],[yes,no],[no,yes]]);
  assert.match(element('symptomState').textContent,/Symptome geändert/);
  assert.deepEqual(structuredClone(run('symptomDrafts.get(current).baseline.symptoms')),no);
});

test('tab symptoms chain rapid changes from the original answer including explicit zero',async()=>{
  const tab=offlineApp(),{element,run,pending}=tab;
  run("DATA.days[current]={symptoms:{pain:6,nausea:false}}");
  symptomCard(tab)(0);
  element('flag').click();
  symptomCard(tab);
  element('flag').click();
  await run('writeQueue');
  const first={pain:6,nausea:false},second={pain:0,nausea:true};
  assert.deepEqual(pending().map(x=>x.field),['dailySymptoms','dailySymptoms']);
  assert.deepEqual(structuredClone(run('DATA.days[current].symptoms')),{pain:0,nausea:false});
  assert.equal(run('DATA.days[current].dailySymptoms'),undefined);
  assert.deepEqual(pending().map(x=>[x.expected,x.value]),[[first,second],[second,{pain:0,nausea:false}]]);
});

for(const field of ['sleep','wellbeing','dose','attack']){
  test('disabled health tracking offers to drop only the blocked record: '+field,async()=>{
    const {ctx,run,pending,element}=offlineApp();
    const date='2026-01-01',keyed=['attack','dose'].includes(field);
    const entry={sleep:{minutes:421,quality:null},wellbeing:{energy:0},dose:{dose:'1 unit'},attack:{pain:1}}[field];
    const edit=(day,value,key)=>ctx.apiPost('/api/diary/'+field,{
      date:day,expected:value?null:entry,value:keyed?{key:key.repeat(32),entry:value}:value});
    await edit(date,entry,'a');
    await ctx.adjustWater(date,125);
    await edit(date,null,'a');
    await edit(keyed?date:'2026-01-02',entry,'b');
    const rows=pending();
    ctx.navigator.onLine=true;
    let error='unrelated',count=0;
    ctx.syncPost=async op=>{
      if(op.start)return {res:{ok:true,status:200},body:{generation:rows[0].generation}};
      count++;
      return {res:{status:403},body:{error}};
    };
    await ctx.requestSync();
    assert.match(element('syncBar').innerHTML,/Discard queue/);
    error='health logging disabled';
    await ctx.requestSync('retry');
    const bar=element('syncBar').innerHTML;
    assert.match(bar,/Health tracking disabled/);
    assert.match(bar,/Discard these local edits/);
    assert.doesNotMatch(bar,/Water: |Use mine|Discard queue/);
    ctx.confirm=()=>true;
    ctx.apiGet=async()=>{throw Error('offline')};
    await ctx.requestSync('skip');
    assert.deepEqual(pending(),rows);
    ctx.apiGet=async()=>({days:{},settings:{language:'en'}});
    await ctx.requestSync('skip');
    assert.deepEqual(pending(),[rows[1],rows[3]]);
    assert.equal(run('syncIssue'),'resume');
    await ctx.requestSync();
    assert.equal(count,2);
  });
}

test('disabled symptom sync keeps unrelated entries and compares old and new queue names',async()=>{
  const tab=offlineApp(),{ctx,run,element,pending}=tab;
  symptomCard(tab)(0);
  element('flag').click();
  await run('writeQueue');
  await ctx.adjustWater('2026-01-01',125);
  await ctx.apiPost('/api/data',{day:'2026-01-01',set:{symptoms:{pain:3}}});
  await ctx.apiPost('/api/data',{symptomEdit:{date:'2026-01-02',expected:null,value:{pain:1}}});
  const rows=pending();
  assert.deepEqual(rows.map(x=>x.field),['dailySymptoms','water','symptoms','dailySymptoms']);
  assert.ok(ctx.sameQueuedRecord(rows[2],rows[0]));
  ctx.navigator.onLine=true;
  const sent=[];
  ctx.syncPost=async op=>{
    if(op.start)return {res:{ok:true,status:200},body:{generation:rows[0].generation}};
    sent.push(structuredClone(op));
    return {res:{status:403},body:{error:'health logging disabled'}};
  };
  await ctx.requestSync();
  assert.match(element('syncBar').innerHTML,/Health tracking disabled/);
  assert.doesNotMatch(element('syncBar').innerHTML,/Use mine|Discard queue|Water/);
  await ctx.requestSync();
  assert.deepEqual(sent,[rows[0]]);
  await ctx.requestSync('retry');
  assert.deepEqual(sent,[rows[0],rows[0]]);
  ctx.confirm=()=>false;
  await ctx.requestSync('skip');
  assert.deepEqual(pending(),rows);
  ctx.confirm=()=>true;
  ctx.apiGet=async()=>({days:{},settings:{language:'en'}});
  await ctx.requestSync('skip');
  assert.deepEqual(pending(),[rows[1],rows[3]]);
  assert.equal(run('syncIssue'),'resume');
});

test('sign-out cancels all delayed pain writes even if an old callback wakes up',async()=>{
  const a=app(),{ctx,run,element,timers,writes}=a;
  Object.assign(ctx,{applyTheme(){},closeDrawer(){}});
  element('onboarding').remove=()=>{};
  element('toast').classList.remove=()=>{};
  symptomCard(a)(0);
  run("current='2026-01-02'");
  symptomCard(a)(9);
  const stale=[...timers];
  ctx.clearUserData();
  assert.equal(timers.size,0);
  assert.equal(run('symptomDrafts.size'),0);
  run("csrfToken='next';DATA={days:{}}");
  for(const save of stale)await save();
  assert.deepEqual(writes,[]);
});

test('My foods checks the exact returned change before replacing the list, without retrying',async()=>{
  const food={foodId:'custom:one',name:'Rice',code:'',brand:'',serving:{g:100},
    per100:{kcal:210,protein:7,carbs:32,fat:6,fiber:0}};
  const old={...food,name:'Original'},other={...food,foodId:'custom:two'};
  for(const language of ['en','de']){
    const {ctx,run,element}=app(language),notices=[];
    ctx.showToast=t=>notices.push(t);
    ctx.refreshVisionChoices=()=>{};
    let calls=0,reply;
    ctx.fetch=async url=>{
      if(url==='/api/diary/sync')return {ok:true,status:200,json:async()=>({generation:'fixture'})};
      assert.equal(url,'/api/my-foods');
      calls++;
      return reply;
    };
    async function check(value,myFoods,confirmed,extra={},fields={}){
      run('DATA.myFoods='+JSON.stringify([old]));
      const before=calls;
      reply={ok:true,status:200,json:async()=>({myFoods,...fields}),...extra};
      assert.equal(await ctx.savePersonal(food.foodId,value,old),confirmed);
      assert.equal(calls,before+1);
      assert.deepEqual(JSON.parse(run('JSON.stringify(mine())')),confirmed?myFoods:[old]);
      if(!confirmed){
        assert.match(notices.at(-1),language==='de'?/unbestätigt/:/unconfirmed/);
        assert.equal(element('foodStatus').textContent,notices.at(-1));
      }
    }
    const {fiber,...missing}=food.per100;
    for(const list of [undefined,{},[],[null],[old],[other],[food,food],[{...food,per100:missing}]]){
      await check(food,list,false);
    }
    for(const extra of [{status:201},{redirected:true},{json:async()=>{throw Error('lost')}}]){
      await check(food,[food],false,extra);
    }
    await check(food,[food],false,{},{error:''});
    await check(null,[old],false);
    await check(null,undefined,false);
    await check(null,[other],true);
    await check(food,[other,food],true);
  }
});

test('profile, settings and My foods guard their original destination and do not retry',async()=>{
  for(const path of ['/api/profile','/api/settings','/api/my-foods']){
    for(const mode of ['missing','early','late']){
      const {ctx,run}=app();
      if(mode==='missing')run('loadedGeneration=null');
      const calls=[];
      ctx.fetch=async(url,options)=>{
        const payload=JSON.parse(options.body);
        calls.push(url);
        if(url==='/api/diary/sync'){
          assert.deepEqual(payload,{start:true});
          return {ok:true,status:200,json:async()=>({generation:mode==='early'?'other':'fixture'})};
        }
        assert.equal(payload.generation,'fixture');
        return {ok:false,status:409,json:async()=>({error:'diary changed'})};
      };
      await assert.rejects(ctx.apiPost(path,{example:true}),e=>e.diaryChanged&&e.status===409);
      assert.deepEqual(calls,mode==='missing'?[]:mode==='early'?['/api/diary/sync']:['/api/diary/sync',path]);
    }
  }
});

test('a refused language change restores the visible choice and leaves the diary alone',async()=>{
  for(const language of ['en','de']){
    const {ctx,run}=app(language),warnings=[];
    const select={value:language==='de'?'en':'de'};
    ctx.showToast=text=>warnings.push(text);
    ctx.fetch=async()=>({ok:true,status:200,json:async()=>({generation:'other'})});
    await ctx.changeLanguage({currentTarget:select});
    assert.equal(select.value,language);
    assert.equal(select.disabled,false);
    assert.equal(run('DATA.settings.language'),language);
    assert.equal(warnings.length,1);
    assert.match(warnings[0],language==='de'?/Tagebuch geändert/:/Diary changed/);
  }
});

test('daily changes send only a destination check after a restore',async()=>{
  const {ctx,run}=app();
  const calls=[];
  ctx.fetch=async(path,options)=>{
    calls.push([path,JSON.parse(options.body)]);
    return {ok:true,status:200,json:async()=>({generation:'replacement'})};
  };
  const date='2026-01-01';
  for(const [path,body] of [
    ['/api/data',{day:date,set:{note:'New'}}],
    ['/api/data',{day:date,set:{symptoms:{pain:0}}}],
    ['/api/data',{day:date,set:{weight:71.25}}],
    ['/api/data',{favorites:[]}],['/api/data',{targets:{kcal:2300}}],
    ['/api/diary/water',{date,delta:250}],
    ['/api/diary/delete',{date,kind:'weight',expected:70}],
    ['/api/diary/delete',{date,kind:'meal',index:0,expected:{name:'Pear'}}]
  ]){
    await assert.rejects(ctx.apiPost(path,body),e=>e.diaryChanged&&e.status===409);
    assert.deepEqual(calls.splice(0),[['/api/diary/sync',{start:true}]]);
  }
  assert.equal(run('loadedGeneration'),'fixture');
});

test('rapid hydration writes accumulate and stay on the selected date', async () => {
  const {ctx, run, writes,days} = app();
  days['2026-01-01']={water:500};
  const first = ctx.adjustWater('2026-01-01', 250);
  const second = ctx.adjustWater('2026-01-01', 250);
  run("current='2026-01-02'");
  await Promise.all([first, second]);
  assert.deepEqual(writes, [250,250].map(delta=>({date:'2026-01-01',delta})));
  assert.equal(ctx.getWaterFor('2026-01-01'),1000);
  assert.equal(ctx.getWater(),0);
});

test('water subtraction never removes more than the displayed amount; queue retains relative edits',async()=>{
  const {ctx,run,writes,days}=app();
  const date='2026-01-01';
  run("DATA.days[current]={water:125.5}");
  days[date]={water:625.5};
  await ctx.adjustWater(date,-250);
  assert.deepEqual(writes,[{date,delta:-125.5}]);
  assert.equal(ctx.getWater(),500);
  const offline=offlineApp();
  offline.run("DATA.days[current]={water:125.5}");
  await offline.ctx.adjustWater(date,-250);
  assert.equal(offline.pending()[0].value,-125.5);
  assert.equal(offline.ctx.getWater(),0);
});

test('uncertain water change warns instead of repeating or falling back to replacement',async()=>{
  const {ctx}=app();
  const calls=[];
  let warning='';
  ctx.fetch=async path=>{
    calls.push(path);
    if(path==='/api/diary/sync')return {ok:true,status:200,json:async()=>({generation:'fixture'})};
    throw Error();
  };
  ctx.showToast=text=>{warning=text};
  await ctx.adjustWater('2026-01-01',250);
  assert.deepEqual(calls,['/api/diary/sync','/api/diary/water']);
  assert.match(warning,/not confirmed/);
});

test('queued writes do not cross a session change', async () => {
  const {ctx, run, writes} = app();
  const pending = ctx.adjustWater('2026-01-01', 250);
  run('authEpoch++');
  await pending;
  assert.equal(writes.length, 0);
});

test('a busy Manual add keeps the existing logger and photo only on the same diary date and language',()=>{
  for(const mode of ['same','date','language']){
    const {ctx,element,render}=app();
    ctx.location={hash:'#diary'};
    ctx.document.documentElement={};
    ctx.mcpReviewMarkup=ctx.devicePanel=()=>'';
    for(const name of ['syncNavigation','mountTrackers','wireView','wireDailyNote','wireCredentials','wireSymptoms',
      'wireFoodLogger','wireLogModes','updateWater','resetSearch','queueMicrotask'])ctx[name]=()=>{};
    const root=element('root'),replacements=[];
    const previous={
      dataset:{date:mode==='date'?'2026-01-02':'2026-01-01',language:mode==='language'?'de':'en'},
      querySelector:selector=>selector==='#manualFoodForm button'?{disabled:true}:null
    };
    const fresh={querySelector:()=>null,replaceWith:node=>replacements.push(node)};
    root.querySelector=selector=>selector==='.quick-log'?(root.innerHTML?fresh:previous):null;
    render();
    assert.deepEqual(replacements,mode==='same'?[previous]:[],mode);
  }
});

test('Manual clears only its unchanged form after a successful add',async()=>{
  for(const language of ['en','de'])for(const mode of ['clear','edited','reverted','failed','detached']){
    const {ctx,element}=app(language);
    const form=element('manualFoodForm'),button={disabled:false},submitted=[];
    let resets=0,release;
    form.isConnected=true;
    form.reset=()=>resets++;
    const values={name:'Rice',grams:'75',kcal:'156',protein:'8',fat:'1',carbs:'25'};
    ctx.FormData=class {get(key){return values[key]}};
    ctx.logFoodItem=item=>new Promise((resolve,reject)=>{
      submitted.push(item);
      release=()=>mode==='failed'?reject(Error('not saved')):resolve();
    });
    ctx.wireFoodLogger();
    const add=()=>form.submit({currentTarget:form,submitter:button,preventDefault(){}});
    const saving=add();
    assert.equal(button.disabled,true);
    await add();
    assert.equal(submitted.length,1);
    const changed=mode==='edited'||mode==='reverted';
    if(changed){
      values.kcal='170';
      form.input();
      if(mode==='reverted'){values.kcal='156';form.input()}
    }
    if(mode==='detached')form.isConnected=false;
    release();
    await saving;
    assert.equal(button.disabled,false);
    assert.equal(submitted[0].kcal,156);
    assert.equal(resets,mode==='clear'?1:0,mode);
    const notice=element('manualNotice').textContent||'';
    if(changed)assert.match(notice,language==='de'?/weiteren Eintrag/:/another entry/);
    else assert.equal(notice,'');
    if(mode==='failed')assert.equal(element('foodStatus').textContent,'not saved');
  }
});

test('legacy and new manual portions reconstruct correct values', () => {
  const {ctx} = app();
  for (const qty of ['1,000.0 g', '1000.0 g']) {
    const product = ctx.foodAsProduct({qty, kcal:500, protein:20});
    assert.equal(product.serving.g, 1000);
    assert.equal(product.per100.kcal, 50);
    assert.equal(product.per100.protein, 2);
  }
});

test('old search success, error and clear cannot overwrite a newer query', async () => {
  const {ctx, element} = app();
  const input = element('foodSearchInput'), host = element('foodResults');
  ctx.wireFoodLogger();
  const pending = [];
  ctx.apiGet = () => new Promise((resolve,reject) => pending.push({resolve,reject}));
  function search(query) {
    input.value = query;
    return ctx.searchFoods();
  }
  const old = search('rice'), failed = search('milk'), latest = search('apple');
  pending[2].resolve([{name:'Apple'}]);
  await latest;
  pending[0].resolve([{name:'Rice'}]);
  pending[1].reject(new Error('offline'));
  await Promise.all([old,failed]);
  assert.match(host.innerHTML, /Apple/);
  const last = search('bread');
  input.value = '';
  input.input();
  pending[3].resolve([{name:'Bread'}]);
  await last;
  assert.equal(host.innerHTML, '');
});

test('target form sends only edited goals and checks every reset field except weight',()=>{
  const {ctx,run}=app();
  const original=Object.fromEntries(run("['kcal','protein','carbs','fat','water',...MICRO.map(x=>x[0])]").map(k=>[k,10]));
  Object.assign(original,{water:2500,iron_mg:14,vitamin_b12_ug:2.4});
  const elements=Object.fromEntries(Object.entries({...original,weightGoal:''}).map(([key,v])=>
    [key,{defaultValue:String(v),value:String(v)}]));
  const change=reset=>structuredClone(ctx.targetChange({elements},original,reset));
  assert.equal(change(false),null);
  elements.iron_mg.value='14.0';
  elements.water.value='2750';
  assert.deepEqual(change(false),{expected:{water:2500},values:{water:2750}});
  elements.weightGoal.value='70.5';
  assert.deepEqual(change(false),{expected:{water:2500,weightGoal:null},values:{water:2750,weightGoal:70.5}});
  assert.deepEqual(change(true),{expected:original,values:null});
});

test('profile saves keep the reviewed profile and latest weight, not a silent refresh',async()=>{
  for(const language of ['en','de']){
    const {ctx,run}=app(language),sent=[];
    const note='\n A\r\nB ';
    ctx.original={age:30,chronic_illness:true,chronic_illness_note:note};
    run('DATA.profile=structuredClone(original);DATA.days[current]={weight:71.275}');
    const targets={kcal:2300,protein:123,carbs:0,fat:90};
    run('DATA.targets='+JSON.stringify({...targets,water:2500}));
    const expected=ctx.profileComparison();
    ctx.profilePayload=()=>({age:31,chronic_illness_note:'\n A\nB '});
    ctx.fetch=async(path,options)=>{
      if(path==='/api/diary/sync')return {ok:true,status:200,json:async()=>({generation:'fixture'})};
      assert.equal(path,'/api/profile');
      sent.push(JSON.parse(options.body));
      return {ok:false,status:409,json:async()=>({error:'profile or weight changed'})};
    };
    const rejected=()=>assert.rejects(ctx.saveReviewedProfile({},expected),e=>
      ctx.profileSaveError(e).includes(language==='de'?'Profil oder letztes Gewicht geändert. Nicht gespeichert':
        'Profile or latest weight changed. Not saved'));
    run('DATA.profile.chronic_illness=false;DATA.targets.kcal=2301');
    await rejected();
    run('DATA.profile.chronic_illness=true;DATA.days[current].weight=71.27500000000002');
    await rejected();
    assert.equal(sent.length,0);
    run('DATA.days[current].weight=71.275;DATA.targets.kcal=2300');
    await rejected();
    assert.deepEqual(sent,[{age:31,chronic_illness_note:note,generation:'fixture',
      expected:{profile:ctx.original,latestWeight:71.275,targets}}]);
  }
});

test('profile recalculation protects the four original goals through queued and successive saves',async()=>{
  for(const language of ['en','de']){
    const {ctx,run,element}=app(language),calls=[];
    const initial={kcal:2310,protein:113.25,carbs:0,fat:83},next={kcal:2333,protein:117,carbs:234,fat:66};
    ctx.original={age:30,chronic_illness_note:''};
    run('DATA.profile=structuredClone(original);DATA.targets='+JSON.stringify({...initial,water:2500}));
    const markup=ctx.profileSettingsMarkup();
    assert.match(markup,/data-profile-targets/);
    assert.match(markup,language==='de'?/113,25 g Eiweiß · 0 g Kohlenhydrate/:/113\.25 g protein · 0 g carbs/);
    assert.match(markup,/id="profileSettingsMessage" role="status"/);
    const form=element('profileSettingsForm'),button=element('submit'),msg=element('profileSettingsMessage');
    const notice=element('notice'),conflict=language==='de'?/Ziele geändert/:/Targets changed/;
    msg.classList={add(){},remove(){}};
    Object.assign(form,{isConnected:true,elements:{chronic_illness_note:{}},
      querySelector:s=>s==='[data-profile-targets]'?notice:button});
    ctx.wireIllness=ctx.wireWeightChange=()=>{};
    ctx.profilePayload=()=>({age:31,chronic_illness_note:''});
    ctx.wireProfileSettings();
    const submit=()=>form.submit({preventDefault(){}});
    let refused=true;
    ctx.fetch=async(path,opt)=>{
      calls.push([path,JSON.parse(opt.body)]);
      if(path==='/api/diary/sync')return {ok:true,status:200,json:async()=>({generation:'fixture'})};
      if(refused)return {ok:false,status:409,json:async()=>({error:'targets changed'})};
      return {ok:true,status:200,json:async()=>({profile:{...ctx.original,age:31},targets:{...next,water:2700}})};
    };
    for(const key of Object.keys(initial)){
      const waiting=submit();
      run('DATA.targets.'+key+'+=0.125');
      await waiting;
      assert.match(msg.textContent,conflict);
      assert.equal(button.disabled,false);
      run('DATA.targets.'+key+'-=0.125');
    }
    assert.deepEqual(calls,[]);
    run('DATA.targets.water=2700;DATA.targets.iron_mg=27;DATA.targets.weightGoal=72');
    await submit();
    assert.match(msg.textContent,conflict);
    assert.equal(run('DATA.profile.age'),30);
    refused=false;
    await submit();
    assert.equal(run('DATA.profile.age'),31);
    assert.match(notice.textContent,/2333 kcal/);
    await submit();
    const writes=calls.filter(([path])=>path==='/api/profile').map(([,body])=>body.expected);
    assert.deepEqual(writes.map(r=>r.targets),[initial,initial,next]);
    assert.deepEqual(writes.map(r=>r.profile.age),[30,30,31]);
    assert.equal(run('DATA.targets.water'),2700);
  }
});

test('weight form keeps the original reading across silent refresh and repeated tab sync',async()=>{
  for(const tab of [false,true]){
    const a=tab?offlineApp():app('de'),{ctx,run,element,elements}=a;
    const messages=[];
    ctx.showToast=t=>messages.push(t);
    ctx.render=()=>{
      delete elements.weightInput;
      const input=element('weightInput'),form=element('weightForm');
      input.isConnected=true;
      input.setCustomValidity=()=>{};
      input.value=input.defaultValue=String(run('DATA.days[current].weight'));
      form.querySelector=()=>input;
      ctx.wireWeight({querySelector:()=>form},run('current'));
    };
    run('DATA.days[current]={weight:71.275};DATA.targets={kcal:2200,protein:110,carbs:245,fat:87}');
    ctx.render();
    element('weightInput').value='72';
    run('DATA.days[current].weight=72;DATA.targets.protein=119');
    ctx.renderAfterSync();
    assert.ok(element('weightGoals').textContent.includes('110 g'));
    assert.equal(element('weightInput').review.expectedTargets.protein,110);
    await element('weightForm').submit({preventDefault(){}});
    assert.match(messages.pop(),tab?/targets changed/:/Ziele geändert/);
    if(tab)assert.deepEqual(a.pending(),[]);
    run('DATA.days[current].weight=73.25;DATA.targets.protein=110');
    ctx.renderAfterSync();
    assert.equal(element('weightInput').value,'72');
    await element('weightForm').submit({preventDefault(){}});
    if(tab){
      assert.deepEqual(a.pending().map(op=>[op.field,op.expected,op.value]),[['weight',71.275,72]]);
    }else{
      assert.match(messages[0],/Gewicht geändert/);
      assert.equal(run('DATA.days[current].weight'),73.25);
      assert.equal(element('weightInput').disabled,false);
    }
    assert.deepEqual(a.writes,[]);
  }
});

test('weight log binds the four visible targets, not the latest background values',async()=>{
  for(const language of ['en','de'])for(const tab of [false,true]){
    const a=tab?offlineApp(language):app(language),{ctx,run,element}=a;
    const messages=[],sent=[],date='2026-01-01',de=language==='de';
    const input=element('weightInput'),form=element('weightForm');
    input.isConnected=true;
    input.setCustomValidity=()=>{};
    form.querySelector=()=>input;
    ctx.showToast=t=>messages.push(t);
    ctx.sendPost=async(path,payload)=>sent.push(structuredClone(payload));
    const bind=()=>ctx.wireWeight({querySelector:()=>form},date);
    const save=()=>form.submit({preventDefault(){}});
    run('DATA.targets={kcal:2100.125,protein:95,carbs:215,fat:70,water:2000}');
    const expectedTargets={kcal:2100.125,protein:95,carbs:215,fat:70};
    assert.match(ctx.weightEntryPanel(),/aria-describedby="weightGoals"/);
    assert.ok(ctx.weightEntryPanel().includes(ctx.profileTargetValues(expectedTargets)));
    bind();
    input.value='71.275';
    for(const key of Object.keys(expectedTargets)){
      run('DATA.targets.'+key+'+=0.001');
      await save();
      assert.match(messages.pop(),de?/Ziele geändert/:/targets changed/);
      run('DATA.targets.'+key+'='+expectedTargets[key]);
    }
    assert.equal(input.value,'71.275');
    assert.equal(input.disabled,false);
    assert.equal(sent.length,0);
    if(tab)assert.deepEqual(a.pending(),[]);
    run('DATA.targets.water=2700');
    await save();
    const edit={date,expected:null,value:71.275,expectedTargets};
    if(tab){
      const [op]=a.pending();
      assert.deepEqual(op,{...edit,id:op.id,field:'weight',generation:'fixture-generation'});
    }else assert.deepEqual(sent,[{weightEdit:edit,generation:'fixture'}]);
  }
});

test('tab goal conflict requires separate review and keeps exact retry after lost delivery',async()=>{
  for(const language of ['en','de']){
    const {ctx,run,pending,element}=offlineApp(language),de=language==='de';
    const currentTargets={kcal:2180.125,protein:101,carbs:201,fat:79};
    const questions=[],sent=[];
    let approve=false;
    ctx.confirm=message=>{questions.push(message);return approve};
    run('DATA.targets={kcal:2300,protein:110,carbs:241,fat:70}');
    await ctx.setWeight(71.275,{date:'2026-01-01',expected:null,expectedTargets:ctx.reviewedWeightTargets()});
    const [queued]=pending();
    ctx.fetch=async(_,options)=>{
      const op=JSON.parse(options.body);
      if(op.start)return generationReply();
      sent.push(op);
      if(sent.length===1)return {ok:false,status:409,json:async()=>({error:'targets changed',currentTargets})};
      if(sent.length===2)throw Error('lost');
      return {ok:true,status:200,json:async()=>({id:op.id,data:{days:{[op.date]:{weight:op.value}}}})};
    };
    await ctx.requestSync('retry');
    assert.ok(element('syncBar').innerHTML.includes(de?'Ziele prüfen':'Review targets'));
    await ctx.requestSync();
    await ctx.requestSync('retry');
    assert.deepEqual(sent,[queued]);
    assert.deepEqual(pending(),[queued]);
    assert.ok(questions[0].includes(ctx.profileTargetValues(currentTargets)));
    assert.match(questions[0],de?/2026-01-01 · 71,275 kg/:/2026-01-01 · 71\.275 kg/);
    approve=true;
    await ctx.requestSync('retry');
    const reviewed={...queued,expectedTargets:currentTargets};
    assert.deepEqual(pending(),[reviewed]);
    await ctx.requestSync('retry');
    assert.deepEqual(sent,[queued,reviewed,reviewed]);
    assert.deepEqual(pending(),[]);
    assert.equal(questions.length,2);
  }
});

test('tab goal review rejects incomplete server comparisons and discards only same-date weights',async()=>{
  const targets={kcal:2100,protein:100,carbs:245,fat:70};
  for(const currentTargets of [null,{}, {...targets,kcal:true}, {...targets,water:2000}, {...targets,kcal:2000}]){
    const {ctx,run,pending,element}=offlineApp();
    const expectedTargets=structuredClone(targets);
    ctx.goals=targets;
    run('DATA.targets=goals');
    const date='2026-01-01';
    await ctx.setWeight(71,{date,expected:null,expectedTargets});
    await ctx.setWeight(72,{date:'2026-01-02',expected:null,expectedTargets});
    await ctx.setWeight(73,{date,expected:71,expectedTargets});
    await ctx.apiPost('/api/diary/water',{date,delta:250});
    const entries=pending();
    assert.equal(entries.length,4);
    ctx.fetch=async(_,options)=>JSON.parse(options.body).start?generationReply():
      {ok:false,status:409,json:async()=>({error:'targets changed',currentTargets})};
    await ctx.requestSync('retry');
    const valid=currentTargets?.kcal===2000;
    assert.equal(element('syncBar').innerHTML.includes('Review targets'),valid);
    assert.deepEqual(pending(),entries);
    ctx.apiGet=async()=>({days:{},targets,settings:{language:'en'}});
    let question;
    ctx.confirm=message=>{question=message;return true};
    await ctx.requestSync('skip');
    assert.match(question,/\(2\)/);
    assert.deepEqual(pending(),[entries[1],entries[3]]);
    assert.equal(run('syncIssue'),'resume');
  }
});

test('imported fractional kg stay valid in weight and profile forms and exact on resave',()=>{
  for(const language of ['en','de']){
    const {ctx,element,run}=app(language);
    const input=element('weightInput');
    let logged;
    ctx.setWeight=value=>{logged=value};
    input.setCustomValidity=()=>{};
    run("current='2026-03-29';DATA.targets={kcal:2200,protein:110,carbs:245,fat:87}");
    for(const kg of [1,71.25,71.275,71.27500000000002,499.999,500]){
      run('DATA.days={[current]:{weight:'+kg+'}}');
      const log=ctx.weightEntryPanel(),profile=ctx.profileSettingsMarkup();
      assert.match(log,/id="weightInput"[^>]+min="1" step="any"/);
      assert.match(profile,/name="weight_kg"[^>]+min="1" max="500" step="any"/);
      assert.equal(Number(profile.match(/name="weight_kg"[^>]+value="([^"]+)"/)[1]),kg);
      input.value=log.match(/id="weightInput"[^>]+value="([^"]+)"/)[1];
      Object.assign(input,{isConnected:true,disabled:false,review:{date:'2026-03-29',expected:kg}});
      ctx.logWeight({preventDefault(){}},input);
      assert.equal(logged,kg);
      const reading=(Number.isInteger(kg)?kg.toFixed(1):String(kg)).replace('.',language==='de'?',':'.');
      const history=ctx.weightTrendPanel();
      assert.ok(history.includes('2026-03-29 · '+reading+' kg'));
      assert.ok(history.includes(': '+reading+' kg"><title>'));
    }
  }
});

test('editing profile retains fractional rates and the full API range', () => {
  const {ctx, element} = app();
  const hidden = element('[name="weight_change_per_week"]');
  ctx.FormData = class {get(key) { return key === 'weight_change_per_week' ? hidden.value : ''; }};
  const form = {
    elements:{goal:{value:'gain'}},
    querySelector:() => ({querySelector:element, querySelectorAll:() => []}),
    querySelectorAll:() => [],
  };
  for (const rate of [0, 0.25, 1.753, 2, 3]) {
    const markup = ctx.profileFields({weight_change_per_week:rate});
    assert.match(markup, /type="range" min="0" max="3"/);
    hidden.value = markup.match(/name="weight_change_per_week" value="([^"]+)"/)[1];
    ctx.wireWeightChange(form);
    assert.equal(ctx.profilePayload(form).weight_change_per_week, rate);
  }
  const slider = element('.regulator-range');
  slider.value = '2.25';
  slider.input();
  assert.equal(ctx.profilePayload(form).weight_change_per_week, 2.25);
});

for (const language of ['en', 'de']) {
  test(language + ': dashboard labels, overage, and independent logging options', () => {
    const {ctx, run} = app(language);
    const goals = {kcal:2000, protein:120, carbs:250, fat:65, water:2500};
    const totals = {kcal:2020, protein:100, carbs:200, fat:50};
    const summary = ctx.dailySummary({meals:[]}, totals, goals);
    assert.ok(summary.includes('+20'));
    assert.ok(summary.includes(language === 'de' ? 'darüber' : 'over'));
    assert.ok(summary.includes(ctx.i18n('carbs')));
    assert.ok(summary.includes('id="micronutrients"'));
    assert.ok(ctx.hydrationPanel(goals).includes('data-water="250"'));
    run('DATA.recent=[{name:"<b>Example</b>"}]');
    const logger = ctx.foodLoggerPanel();
    assert.ok(logger.includes('&lt;b&gt;Example&lt;/b&gt;'));
    for (const mode of ['search','barcode','manual']) {
      assert.ok(logger.includes('data-mode="' + mode + '"'));
      assert.ok(logger.includes('data-log-panel="' + mode + '"'));
    }
  });
}

test('direct health changes require the reviewed record or deletion before replacing the diary',async()=>{
  const date='2026-03-29',key='a'.repeat(32);
  for(const field of ['sleep','attack','dose','wellbeing']){
    const keyed=['attack','dose'].includes(field);
    const original={sleep:{minutes:421,quality:4},attack:{pain:7},dose:{status:'taken'},wellbeing:{energy:0}}[field];
    for(const entry of [original,null]){
      const {ctx,run,pending}=offlineApp();
      const change={date,value:keyed?{key,entry}:entry,expected:entry?null:original};
      const dayWith=v=>keyed?{[field+'s']:{[key]:v}}:{[field]:v};
      const day=entry?dayWith(entry):{};
      const data={profile:{chronic_illness:true},updated:date,days:{[date]:day}};
      run('generation=null');
      const previous=run('DATA');
      let reply,writes=0;
      ctx.fetch=async url=>{
        if(url==='/api/diary/sync')return {ok:true,status:200,json:async()=>({generation:'fixture-generation'})};
        writes++;
        const [body,status=200,redirected=false]=reply;
        return {ok:true,status,redirected,json:async()=>body};
      };
      const save=()=>ctx.apiPost('/api/diary/'+field,change,false);
      for(reply of [[{data},202],[{data},200,true],[{data,error:''}],[{data:{...data,updated:'other'}}],
        [{data:{...data,days:{}}}],[{data:{...data,profile:{}}}],
        ...[[],dayWith(null),dayWith(entry?{...entry,changed:true}:original)].map(bad=>[
          {data:{...data,days:{[date]:bad}}}])]){
        await assert.rejects(save(),/Unconfirmed health change/);
        assert.equal(run('DATA'),previous);
      }
      reply=[{data}];
      await save();
      assert.equal(run('DATA'),data);
      assert.equal(writes,10);
      assert.deepEqual(pending(),[]);
    }
  }
});

test('new schedules count matching copies before queuing and ask before adding another',async()=>{
  for(const language of ['en','de'])for(const medication of [true,false]){
    const {ctx,run}=app(language),prompts=[];
    const path=medication?'/api/medication-plans':'/api/routines';
    const field=medication?'medicationPlans':'routines';
    const value={name:'Sample',time:'07:00',weekdays:[1,7],...(medication?
      {dose:'2 mg',start:'2026-03-29',end:null}:{items:[{name:'Pear',kcal:35,override:false}]})};
    const same={...value,weekdays:[7,1]};
    const other=medication?{...value,dose:'2  mg'}:{...value,items:[{...value.items[0],override:0}]};
    const change={id:'a'.repeat(32),expected:null,value,timezone:'Europe/Vienna'};
    const plans=run('DATA.'+field+'={}');
    plans.other=other;
    let accept=false;
    ctx.confirm=message=>{prompts.push(message);return accept};
    const review=()=>ctx.reviewedScheduleChange(change,medication);
    const first=review();
    assert.deepEqual({...first},{...change,copies:0});
    assert.equal(prompts.length,0);
    plans.one=same;
    assert.equal(review(),null);
    assert.match(prompts[0],language==='de'?/bereits/:/already/);
    assert.match(prompts[0],medication?(language==='de'?/Medikament/:/medication/):
      (language==='de'?/Mahlzeit/:/meal/));
    plans.two=value;
    accept=true;
    const again=review();
    assert.deepEqual({...again},{...change,copies:2});
    assert.equal(first.copies,0);
    assert.deepEqual(same.weekdays,[7,1]);
    for(const next of [null,other]){
      const edit={...change,value:next,expected:value};
      assert.deepEqual({...ctx.reviewedScheduleChange(edit,medication)},edit);
    }
    assert.equal(prompts.length,2);
    const confirm=(request,saved)=>ctx.scheduleChangeConfirmed({status:200},{
      days:{},settings:{timezone:change.timezone},profile:{chronic_illness:true},
      [field]:{...saved,[change.id]:value}
    },path,request);
    assert.ok(confirm(again,plans));
    assert.ok(!confirm(first,plans));
    assert.ok(!confirm(again,{one:same}));
    assert.ok(confirm(first,{other}));
    assert.match(ctx.scheduleConflict(Error('schedule count changed')),language==='de'?/Anzahl/:/number/);
  }
});

test('direct schedules require the reviewed zone and exact plan or removal before replacing the diary',async()=>{
  const id='a'.repeat(32),other='b'.repeat(32),timezone='Europe/Vienna';
  for(const medication of [false,true]){
    const path=medication?'/api/medication-plans':'/api/routines';
    const field=medication?'medicationPlans':'routines';
    const plan={name:'Sample',time:'08:30',weekdays:[1,7],...(medication?
      {dose:'2 mg',start:'2026-03-29',end:null}:{items:[{name:'Oats',kcal:100,barcode:'12345678'}]})};
    const changed=medication?{...plan,dose:'3 mg'}:{...plan,items:[{...plan.items[0],barcode:'12345679'}]};
    for(const value of [plan,null]){
      const {ctx,run,pending}=offlineApp();
      run('generation=null');
      const before=run('DATA'),change={id,timezone,value,expected:value?null:plan};
      const data={days:{},settings:{timezone},profile:{chronic_illness:medication},
        [field]:{[other]:plan,...(value?{[id]:plan}:{})}};
      let reply,writes=0;
      ctx.fetch=async url=>{
        if(url==='/api/diary/sync')return {ok:true,status:200,json:async()=>({generation:'fixture-generation'})};
        assert.equal(url,path);
        writes++;
        const [body,status=200,redirected=false]=reply;
        return {ok:true,status,redirected,json:async()=>body};
      };
      const save=()=>ctx.apiPost(path,change,false);
      const invalid=[[data,202],[data,200,true],[{...data,error:''}],[{...data,settings:{timezone:'UTC'}}],
        [{...data,days:[]}],[{...data,[field]:null}],[{...data,[field]:[]}],
        [{...data,[field]:{[id]:null}}],[{...data,[field]:{[other]:plan,[id]:changed}}]];
      if(value)invalid.push([{...data,[field]:{[other]:plan}}]);
      if(medication)invalid.push([{...data,profile:{}}]);
      for(reply of invalid){
        await assert.rejects(save(),/Unconfirmed schedule change/);
        assert.equal(run('DATA'),before);
      }
      reply=[data];
      await save();
      assert.equal(run('DATA'),data);
      assert.equal(writes,invalid.length+1);
      assert.deepEqual(pending(),[]);
    }
  }
});

test('direct health and schedule saves distinguish diary replacement from a changed record',async()=>{
  for(const path of ['/api/diary/sleep','/api/diary/attack','/api/diary/dose','/api/diary/wellbeing',
    '/api/routines','/api/medication-plans']){
    for(const mode of ['missing','queued','replaced','late','conflict','ok']){
      const {ctx,run,pending}=offlineApp();
      run('generation=null');
      if(mode==='missing')run('loadedGeneration=null');
      const field=path.split('/').pop(),keyed=['attack','dose'].includes(field);
      const value={name:'Example'},calls=[];
      const entry={date:'fresh',expected:null,value:keyed?{key:'id',entry:value}:value};
      const schedule=path==='/api/routines'?'routines':path==='/api/medication-plans'?'medicationPlans':null;
      if(schedule)Object.assign(entry,{id:'id',timezone:'Europe/Vienna'});
      ctx.fetch=async(url,options)=>{
        const body=JSON.parse(options.body);
        calls.push(url);
        if(url==='/api/diary/sync'){
          assert.deepEqual(body,{start:true});
          return {ok:true,status:200,json:async()=>({generation:mode==='replaced'?'other':'fixture-generation'})};
        }
        assert.deepEqual(body,{...entry,generation:'fixture-generation'});
        if(mode!=='ok')return {ok:false,status:409,json:async()=>({error:mode==='late'?'diary changed':'changed'})};
        const day=keyed?{[field+'s']:{id:value}}:{[field]:value};
        const data={days:{fresh:day},updated:'fresh',profile:{chronic_illness:true}};
        if(schedule)Object.assign(data,{settings:{timezone:entry.timezone},[schedule]:{id:value}});
        return {ok:true,status:200,json:async()=>url.startsWith('/api/diary/')?{data}:data};
      };
      const save=ctx.apiPost(path,entry,false);
      if(mode==='queued')run("loadedGeneration='other'");
      if(mode==='ok')await save;
      else if(mode==='conflict')await assert.rejects(save,e=>!e.diaryChanged&&e.message==='changed');
      else await assert.rejects(save,e=>e.diaryChanged&&e.message.includes('Diary changed'));
      assert.deepEqual(calls,['missing','queued'].includes(mode)?[]:
        mode==='replaced'?['/api/diary/sync']:['/api/diary/sync',path]);
      assert.equal(run('!!DATA.days.fresh'),mode==='ok');
      assert.deepEqual(pending(),[]);
    }
  }
});

test('Recent foods follow the displayed record across reordering and require a new choice after changes',()=>{
  for(const language of ['en','de']){
    const {ctx,element,run}=app(language);
    const picked=[],messages=[],search=element('foodSearchInput');
    let focused=0;
    search.focus=()=>focused++;
    ctx.showFoodPicker=item=>picked.push(structuredClone(item));
    ctx.showToast=message=>messages.push(message);
    const oats={name:'Oats',qty:'75 g',per100:{kcal:120},serving:{g:150}};
    const other={name:'<Bread>',qty:'50 g'};
    ctx.oats=oats;
    ctx.other=other;
    run('DATA.recent=[structuredClone(oats)]');
    const button={dataset:{recentFood:'0'},isConnected:true,closest:()=>strip,
      addEventListener(event,action){this[event]=action}};
    const strip={querySelectorAll:()=>[button],remove(){this.removed=true}};
    ctx.wireRecentFoods(strip);
    run('DATA.recent=[other,{serving:oats.serving,per100:oats.per100,qty:oats.qty,name:oats.name}]');
    button.click();
    assert.deepEqual(picked,[oats]);
    run('DATA.recent[1].serving={g:100}');
    button.click();
    assert.equal(picked.length,1);
    assert.match(strip.innerHTML,/&lt;Bread&gt;/);
    assert.match(messages[0],language==='de'?/erneut auswählen/:/Choose a food again/);
    assert.equal(focused,1);
    button.click();
    assert.deepEqual(picked,[oats,other]);
    button.isConnected=false;
    button.click();
    assert.equal(picked.length,2);
    button.isConnected=true;
    run('DATA.recent=[]');
    button.click();
    assert.equal(strip.removed,true);
    assert.equal(focused,2);
    assert.equal(picked.length,2);
  }
});

test('ordinary meals and Favorites need a diary clock before sending or queuing',async()=>{
  for(const language of ['en','de']){
    const {ctx,run,pending}=offlineApp(language);
    const item={name:'Oats',kcal:100},meal={name:'Breakfast',items:[item]};
    const message=language==='en'?'Diary time zone unavailable. Meal not logged.':
      'Tagebuchzeitzone nicht verfügbar. Mahlzeit nicht eingetragen.';
    let requests=0;
    ctx.fetch=async()=>{requests++;throw Error('unexpected request')};
    for(const mode of [null,'fixture-generation']){
      ctx.mode=mode;
      run('generation=mode');
      for(ctx.zone of [undefined,null,'','Missing/Zone']){
        run('DATA.settings.timezone=zone');
        await assert.rejects(ctx.logFoodItem(item),{message});
        await assert.rejects(ctx.logFavorite(meal,'2026-01-02'),{message});
      }
    }
    assert.equal(requests,0);
    assert.deepEqual(pending(),[]);
    run(`DATA.settings.timezone='Asia/Kathmandu';
      Date=class extends Date {constructor(){super('2026-01-01T18:15:00Z')}}`);
    await ctx.logFoodItem(item);
    await ctx.logFavorite(meal,'2026-01-02');
    assert.deepEqual(pending().map(op=>[op.date,op.value.time]),
      [['2026-01-01','00:00'],['2026-01-02','00:00']]);
  }
});

test('a Favorite change needs the complete resulting list in order before replacing the diary',async()=>{
  const [a,b,c]=[50,75,100].map(g=>({name:'Trial',items:[{name:'Oats',qty:g+' g'}]}));
  for(const action of [{remove:1},{add:b}]){
    const {ctx,run,pending}=offlineApp();
    const expected=[a,b,c],favorite={expected,...action};
    run('generation=null');
    const before=run('DATA');
    before.favorites=structuredClone(expected);
    const favorites=action.add?[a,b,c,b]:[a,c];
    const data={days:{},favorites,settings:{timezone:'UTC'}};
    let reply,writes=0;
    ctx.fetch=async (url,options)=>{
      if(url==='/api/diary/sync')return {ok:true,status:200,json:async()=>({generation:'fixture-generation'})};
      assert.equal(url,'/api/data');
      assert.deepEqual(JSON.parse(options.body).favorite,favorite);
      writes++;
      const [body,status=200,redirected=false]=reply;
      return {ok:true,status,redirected,json:async()=>body};
    };
    const save=()=>ctx.apiPost('/api/data',{favorite},false);
    const invalid=[[data,202],[data,200,true],[{...data,error:null}],[{...data,days:[]}],
      [{...data,favorites:expected}],[{...data,favorites:[...favorites].reverse()}],
      [{...data,favorites:[{...a,notes:'different'},...favorites.slice(1)]}]];
    for(reply of invalid){
      await assert.rejects(save(),/Unconfirmed favorite change/);
      assert.equal(run('DATA'),before);
    }
    reply=[data];
    await save();
    assert.equal(run('DATA'),data);
    assert.equal(writes,invalid.length+1);
    assert.deepEqual(pending(),[]);
  }
});

test('Favorites expose numbered portions and distinct actions without showing notes',()=>{
  for(const language of ['en','de']){
    const {ctx,run}=app(language),de=language==='de';
    const item={name:'Oats <X>',code:'12345670',brand:'Water',qty:'50 g',kcal:0};
    const meal={name:'Bowl <X>',items:[item],notes:'PRIVATE'};
    ctx.rows=[meal,{...meal,items:[{...item,qty:'75 g'}, {name:'Fruit'}]},{name:'Empty'}];
    run('DATA.favorites=structuredClone(rows)');
    const html=ctx.favoritesPanel();
    assert.doesNotMatch(html,/PRIVATE|<X>/);
    const parts=html.split('<div class="fav-row">').slice(1);
    assert.equal(parts.length,3);
    for(const [i,row] of parts.entries()){
      assert.ok(row.includes('id="favoriteName'+i+'"'));
      assert.ok(row.includes((de?'Favorit ':'Favorite ')+(i+1)));
      for(const action of ['Log','Remove']){
        const id='favorite'+action+i;
        assert.ok(row.includes('id="'+id+'"'));
        assert.ok(row.includes('aria-labelledby="'+id+' favoriteName'+i+'"'));
      }
    }
    assert.match(parts[0],/Oats &lt;X&gt; · Water · 12345670 · 50 g/);
    assert.match(parts[0],/0 kcal/);
    assert.match(parts[1],/75 g/);
    assert.ok(parts[1].includes(de?'Kalorien unvollständig':'Calories incomplete'));
    assert.ok(parts[2].includes(de?'Keine Portionen gespeichert':'No saved portions'));
    assert.deepEqual(structuredClone(ctx.favorites()),ctx.rows);
  }
});

test('each removal needs its own confirmation even when the next Favorite moves into the same row',async()=>{
  for(const language of ['en','de']){
    const {ctx,run,element}=app(language),calls=[],questions=[];
    ctx.rows=[50,75,100].map(g=>({name:'Trial',notes:'PRIVATE',items:[{name:'Oats',qty:g+' g'}]}));
    run('DATA.favorites=structuredClone(rows)');
    let accept=false;
    ctx.confirm=message=>{questions.push(message);return accept};
    ctx.apiPost=async(path,payload)=>calls.push([path,structuredClone(payload)]);
    const bind=id=>{
      const b=element(id);
      b.dataset={unstar:'1'};b.isConnected=true;
      ctx.wireFavorites({querySelectorAll:()=>[b]},'2026-03-29');
      return b;
    };
    const first=bind('first');
    await first.click();
    assert.equal(first.disabled,false);
    assert.deepEqual(calls,[]);
    accept=true;
    await first.click();
    run('DATA.favorites.splice(1,1)');
    accept=false;
    await bind('next').click();
    assert.deepEqual(calls,[['/api/data',{favorite:{expected:ctx.rows,remove:1}}]]);
    assert.equal(questions.length,3);
    for(const q of questions){
      assert.match(q,language==='de'?/Favorit 2 von [23] entfernen/:/Remove Favorite 2 of [23]/);
      assert.doesNotMatch(q,/PRIVATE/);
    }
    assert.notEqual(questions[1],questions[2]);
  }
});

test('Favorites controls never retarget after a silent refresh or replace a newer list',async()=>{
  const {ctx,run,element}=app();
  const log=element('log'),remove=element('remove'),calls=[],messages=[];
  log.isConnected=remove.isConnected=true;
  log.dataset={logFav:'0'};
  remove.dataset={unstar:'0'};
  const oats={name:'Oats',items:[{name:'Oats',qty:'75 g'}]},bread={name:'Bread',items:[]};
  ctx.original=[oats,bread];
  run("DATA.settings.timezone='UTC'; DATA.favorites=structuredClone(original)");
  ctx.wireFavorites({querySelectorAll:()=>[log,remove]},'2026-03-29');
  ctx.confirm=()=>assert.fail('stale list prompted');
  ctx.showToast=text=>messages.push(text);
  ctx.apiPost=async(path,payload)=>calls.push([path,structuredClone(payload)]);
  run('DATA.favorites.shift()');
  await log.click();
  await remove.click();
  run('DATA.favorites=structuredClone(original);DATA.favorites[0].items[0].qty="150 g"');
  await log.click();
  await remove.click();
  run('DATA.favorites=[original[0]]');
  await remove.click();
  assert.equal(calls.length,0);
  assert.deepEqual(messages,Array(5).fill('Favorites changed. Reload and check the list.'));
  run('DATA.favorites=[{items:original[0].items,name:"Oats"},original[1]]');
  await Promise.all([log.click(),log.click()]);
  ctx.confirm=()=>true;
  await Promise.all([remove.click(),remove.click()]);
  assert.equal(calls.length,2);
  assert.equal(calls[0][0],'/api/meals');
  assert.equal(calls[0][1].date,'2026-03-29');
  assert.deepEqual(calls[0][1].meal.items,oats.items);
  assert.deepEqual(calls[1],['/api/data',{favorite:{expected:[oats,bread],remove:0}}]);
});

test('direct meal saves check the original diary before sending any portions',async()=>{
  for(const mode of ['missing','queued','changed','during','server']){
    const {ctx,run,pending}=offlineApp('de');
    run('generation=null; DATA.settings.timezone="UTC"; DATA.favorites=[{name:"Pear",items:[{name:"Pear"}]}]');
    if(mode==='missing')run('loadedGeneration=null');
    const calls=[];
    ctx.fetch=async(path,options)=>{
      const body=JSON.parse(options.body);
      calls.push(path);
      if(path==='/api/diary/sync'){
        assert.deepEqual(body,{start:true});
        if(mode==='during')run("loadedGeneration='other'");
        return {ok:true,status:200,json:async()=>({generation:mode==='changed'?'other':'fixture-generation'})};
      }
      assert.equal(body.generation,'fixture-generation');
      return {ok:false,status:409,json:async()=>({error:'diary changed'})};
    };
    const save=ctx.logFavorite(ctx.favorites()[0],'2026-01-01');
    if(mode==='queued')run("loadedGeneration='other'");
    await assert.rejects(save,/Tagebuch geändert/);
    assert.deepEqual(calls,mode==='missing'||mode==='queued'?[]:
      mode==='server'?['/api/diary/sync','/api/meals']:['/api/diary/sync']);
    assert.deepEqual(pending(),[]);
  }
});

test('food writes use the selected date, even across a queued date change', async () => {
  const {ctx, run} = offlineApp();
  run("generation=null; DATA.settings.timezone='UTC'");
  ctx.showToast = () => {};
  let date;
  ctx.fetch = async (path,options) => {
    if(path==='/api/diary/sync')return {ok:true,status:200,json:async()=>({generation:'fixture-generation'})};
    assert.equal(path, '/api/meals');
    assert.equal(JSON.parse(options.body).generation,'fixture-generation');
    date = JSON.parse(options.body).date;
    return {ok:true, json:async () => ({days:{}})};
  };
  const pending = ctx.logFoodItem({name:'Example',kcal:80});
  run("current='2026-01-02'");
  await pending;
  assert.equal(date,'2026-01-01');
  assert.equal(run('current'),'2026-01-02');
});

const deleteGoals={kcal:2111.125,protein:82.5,carbs:254,fat:70};
function allowWeightDelete(ctx,run){
  run('DATA.targets='+JSON.stringify({...deleteGoals,water:2400,weightGoal:65}));
  ctx.confirm=()=>true;
}

test('weight deletion reviews the precise reading and four original targets before any request',async()=>{
  for(const language of ['en','de']){
    const {ctx,element,run}=app(language),de=language==='de',date='2026-03-29';
    const button=element('delete'),sent=[],questions=[],notices=[];
    Object.assign(button,{isConnected:true,dataset:{deleteWeight:date}});
    allowWeightDelete(ctx,run);
    run('DATA.days["2026-03-29"]={weight:71.275}');
    ctx.wireDeletion(button);
    let accept=false;
    ctx.confirm=message=>{questions.push(message);return accept};
    ctx.showToast=message=>notices.push(message);
    ctx.fetch=async(path,options)=>{
      sent.push([path,JSON.parse(options.body)]);
      return path==='/api/diary/sync'?{status:200,json:async()=>({generation:'fixture'})}:
        {status:409,json:async()=>({error:'entry changed'})};
    };
    for(const key of Object.keys(deleteGoals)){
      run('DATA.targets.'+key+'+=0.125');
      await button.click();
      assert.match(notices.pop(),de?/Ziele geändert/:/targets changed/);
      run('DATA.targets.'+key+'-=0.125');
    }
    assert.equal(questions.length,0);
    run('DATA.targets.water=2600;DATA.targets.weightGoal=60');
    await button.click();
    assert.equal(questions.length,1);
    assert.match(questions[0],de?/2026-03-29.*71,275 kg.*löschen/:/Delete.*2026-03-29.*71\.275 kg/);
    assert.match(questions[0],de?/2111,125 kcal.*82,5 g Eiweiß.*254 g Kohlenhydrate.*70 g Fett/:
      /2111\.125 kcal.*82\.5 g protein.*254 g carbs.*70 g fat/);
    assert.doesNotMatch(questions[0],/2600/);
    assert.deepEqual(sent,[]);
    accept=true;
    await button.click();
    assert.deepEqual(sent.splice(0),[['/api/diary/sync',{start:true}],['/api/diary/delete',{
      kind:'weight',date,expected:71.275,expectedTargets:deleteGoals,generation:'fixture'}]]);
    assert.equal(questions.length,2);
    assert.match(notices.pop(),de?/Ziele geändert/:/targets changed/);
    assert.ok(!button.disabled&&!run('pendingUndo||uncertainDeletion'));
    for(const missing of ['null','{}','{kcal:1,protein:2,carbs:3,fat:false}']){
      run('DATA.targets='+missing);
      ctx.wireDeletion(button);
      await button.click();
      assert.match(notices.pop(),de?/Ziele/:/targets/);
    }
    assert.equal(questions.length,2);
    assert.deepEqual(sent,[]);
  }
});

test('delete controls keep the displayed meal or weight through silent diary refreshes',async()=>{
  const {ctx,element,run}=app();
  allowWeightDelete(ctx,run);
  const messages=[],sent=[];
  ctx.showToast=text=>messages.push(text);
  ctx.apiPost=async(path,payload)=>{
    sent.push(structuredClone(payload));
    throw Object.assign(Error(),{status:409});
  };
  const original={name:'Apple',items:[{qty:'75 g'}]},other={name:'Pear'};
  for(const kind of ['meal','weight']){
    const button=element(kind);
    button.isConnected=true;
    button.dataset=kind==='meal'?{deleteMeal:'0'}:{deleteWeight:'2026-01-01'};
    ctx.day={meals:[structuredClone(original),other],weight:71.275};
    run('DATA.days[current]=day');
    ctx.wireDeletion(button,structuredClone(ctx.day.meals));
    ctx.day.meals[0].items[0].qty='150 g';
    ctx.day.weight=73.25;
    await button.click();
    run('DATA.days[current]={meals:[{name:"Pear"}],weight:73.25}');
    await button.click();
    run('DATA.days={}');
    await button.click();
    assert.equal(sent.length,0);
    assert.deepEqual(messages.splice(0),Array(3).fill('Entry changed. Reload the diary.'));
    run('DATA.days[current]={weight:71.275,meals:[{items:[{qty:"75 g"}],name:"Apple"}]}');
    button.isConnected=false;
    await button.click();
    assert.equal(sent.length,0);
    button.isConnected=true;
    await button.click();
    assert.deepEqual(sent.splice(0),[{date:'2026-01-01',kind,...(kind==='meal'?
      {index:0,copies:1,expected:original}:{expected:71.275,expectedTargets:deleteGoals})}]);
    assert.match(messages.pop(),kind==='meal'?/Entry changed/:/targets changed/);
  }
});

test('meal deletion checks the displayed number of full matches after a silent refresh',async()=>{
  const {ctx,element,run}=app();
  const pear={name:'Pear',items:[{override:true,kcal:1}]};
  const other={name:'Pear',items:[{override:1,kcal:1}]};
  const displayed=[pear,structuredClone(pear),other];
  const button=element('delete');
  Object.assign(button,{isConnected:true,dataset:{deleteMeal:'0'}});
  const sent=[],messages=[];
  ctx.apiPost=async(path,payload)=>{sent.push(payload);throw Object.assign(Error(),{status:409})};
  ctx.showToast=text=>messages.push(text);
  ctx.wireDeletion(button,displayed);
  ctx.day={meals:[pear,other]};
  run('DATA.days[current]=day');
  await button.click();
  assert.deepEqual(messages,['Entry changed. Reload the diary.']);
  assert.equal(sent.length,0);
  ctx.day.meals.push(pear,{name:'Lunch'});
  await button.click();
  assert.deepEqual(structuredClone(sent),[{kind:'meal',index:0,date:'2026-01-01',expected:pear,copies:2}]);
});

test('delete and undo require a completed reply for the original date, target and action',()=>{
  const {ctx}=app();
  const date='2026-01-01',meal={name:'Pear',items:[{override:true}]},other={name:'Other'};
  const offer={id:'a'.repeat(32),seconds:30};
  for(const kind of ['meal','weight'])for(const restoring of [true,false]){
    const target=kind==='meal'?{date,kind,index:1,expected:meal,copies:2}:{date,kind,expected:71.275};
    const day=kind==='meal'?{meals:restoring?[meal,meal,other]:[meal,other]}:restoring?{weight:71.275}:{};
    const data={days:{[date]:day},updated:date,settings:{},profile:{},targets:{}};
    const body=restoring?{data}:{data,undo:offer};
    const valid=(changes={},response={})=>ctx.deletionConfirmed({
      res:{status:200,...response},body:{...body,...changes}
    },target,restoring);
    assert.ok(valid());
    assert.ok(!valid({},{status:202}));
    assert.ok(!valid({},{redirected:true}));
    assert.ok(!valid({error:null}));
    const wrongDay=kind==='meal'?{meals:restoring?[meal,other,meal]:[meal,meal]}:
      {weight:restoring?71.28:null};
    for(const changes of [{updated:'2026-01-02'},{error:false},{days:{}},{days:{[date]:[]}},
      {days:{[date]:wrongDay}},{profile:null},{settings:null},{targets:[]}]){
      assert.ok(!valid({data:{...data,...changes}}));
    }
    if(kind==='meal'){
      const meals=restoring?[other,meal]:[];
      assert.ok(!valid({data:{...data,days:{[date]:{meals}}}}));
    }
    if(restoring)assert.ok(!valid({undo:offer}));
    else for(const undo of [null,{},'undo',{...offer,id:'x'.repeat(32)},{...offer,seconds:'30'},
      {...offer,seconds:0},{...offer,seconds:31}])assert.ok(!valid({undo}));
  }
});

test('a lost or inconsistent deletion reply pauses further deletes without replacing the diary',async()=>{
  for(const mode of ['loss','unchanged','bad undo','bad goals','conflict','unknown 409','preflight']){
    const {ctx,element,run}=app('de'),date='2026-01-01';
    allowWeightDelete(ctx,run);
    const button=element('delete'),other=element('next'),sent=[];
    for(const b of [button,other])Object.assign(b,{isConnected:true,dataset:{deleteWeight:date},setAttribute(){}});
    element('root').querySelectorAll=()=>[button];
    element('dismissUndo').setAttribute=()=>{};
    ctx.showToast=()=>{};
    const original=run('DATA.days[current]={weight:71.275,water:200};DATA');
    ctx.wireDeletion(button);
    const data={days:{[date]:{}},updated:date,settings:{language:'de'},targets:{...deleteGoals,kcal:2000},profile:{}};
    ctx.fetch=async(path,options)=>{
      if(path==='/api/diary/sync')return {status:mode==='preflight'?202:200,json:async()=>({generation:'fixture'})};
      assert.equal(options.redirect,'error');
      sent.push(path);
      if(mode==='loss')throw Error();
      if(mode==='conflict'||mode==='unknown 409')return {
        status:409,ok:false,json:async()=>({error:mode==='conflict'?'entry changed':'unexpected'})
      };
      if(path==='/api/diary/undo'){
        const restored=structuredClone(data);
        if(mode==='bad goals')restored.days[date].weight=71.275;
        else restored.targets=deleteGoals;
        return {status:200,ok:true,json:async()=>({data:restored})};
      }
      if(mode==='unchanged')data.days[date].weight=71.275;
      return {status:200,ok:true,json:async()=>({data,undo:{id:'b'.repeat(32),seconds:30}})};
    };
    await button.click();
    const restoring=mode.startsWith('bad ');
    if(restoring){
      assert.equal(element('undoBar').hidden,false);
      await ctx.undoDeletion();
    }
    assert.equal(run('pendingUndo'),null);
    assert.equal(run('DATA'),restoring?data:original);
    assert.equal(run('DATA.days[current].weight'),restoring?undefined:71.275);
    const paused=!['conflict','preflight'].includes(mode);
    assert.equal(button.disabled,paused);
    ctx.wireDeletion(other);
    assert.equal(other.disabled,paused);
    if(paused){
      assert.match(element('deletionWarning').textContent,/2026-01-01.*pausiert/);
      await other.click();
    }
    assert.equal(sent.length,mode==='preflight'?0:restoring?2:1);
  }
});

test('one deletion at a time across meals, weights, rerenders and an in-flight Undo',async()=>{
  const {ctx,element,run,timers}=app();
  allowWeightDelete(ctx,run);
  const date='2026-01-01',first={name:'North'},second={name:'South'};
  ctx.day={meals:[first,second],weight:71.275};
  run('DATA.days[current]=day');
  element('dismissUndo').setAttribute=()=>{};
  ctx.showToast=()=>{};
  const posts=[];
  ctx.apiPost=(path,payload)=>new Promise((resolve,reject)=>posts.push({path,payload,resolve,reject}));
  let buttons=[];
  element('root').querySelectorAll=selector=>{
    assert.match(selector,/\[data-delete-meal\]/);
    assert.match(selector,/\[data-delete-weight\]/);
    return buttons;
  };
  const redraw=()=>{
    for(const button of buttons)button.isConnected=false;
    buttons=[{deleteMeal:'0'},{deleteWeight:date}].map(dataset=>({
      dataset,isConnected:true,addEventListener(event,fn){this[event]=fn},
    }));
    const snapshot=structuredClone(ctx.day.meals);
    buttons.forEach(button=>ctx.wireDeletion(button,snapshot));
    return buttons;
  };
  const [meal,weight]=redraw();
  const deleting=meal.click();
  assert.ok(meal.disabled&&weight.disabled);
  weight.click();
  const [replacement]=redraw();
  assert.equal(replacement.disabled,true);
  replacement.click();
  assert.equal(posts.length,1);
  assert.deepEqual(posts[0].payload.expected,first);
  ctx.day.meals.shift();
  const [next]=redraw();
  posts[0].resolve({undo:{id:'north',seconds:30}});
  await deleting;
  assert.equal(next.disabled,true);
  next.click();
  const [m,w]=redraw();
  assert.ok(m.disabled&&w.disabled);
  w.click();
  assert.equal(posts.length,1);
  const undo=ctx.undoDeletion();
  assert.equal(posts[1].path,'/api/diary/undo');
  assert.equal(posts[1].payload.id,'north');
  // Even if the bar expires while the restore is in flight, don't
  // queue another deletion against the pre-restore list.
  assert.ok(timers.has(ctx.dismissUndo));
  ctx.dismissUndo();
  assert.ok(m.disabled&&w.disabled);
  m.click();
  assert.equal(posts.length,2);
  posts[1].reject(Object.assign(Error(),{status:409}));
  await undo;
  assert.ok(!m.disabled&&!w.disabled);
  const retry=w.click();
  assert.equal(posts[2].payload.expected,71.275);
  posts[2].reject(Object.assign(Error(),{status:409}));
  await retry;
  assert.ok(!m.disabled&&!w.disabled);
  const fresh=m.click();
  assert.deepEqual(posts[3].payload.expected,second);
  posts[3].resolve({undo:{id:'south',seconds:30}});
  await fresh;
  assert.equal(w.disabled,true);
  element('dismissUndo').click();
  assert.ok(!m.disabled&&!w.disabled);
  assert.equal(posts.length,4);
});

test('a late deletion reply does not reopen Undo or release the next session’s controls',async()=>{
  const {ctx,element,run}=app();
  const requests=[];
  ctx.apiPost=()=>new Promise(resolve=>requests.push(resolve));
  ctx.showToast=()=>{};
  element('dismissUndo').setAttribute=()=>{};
  const load=()=>{
    run('DATA={settings:{language:"en"},days:{[current]:{weight:70}}}');
    allowWeightDelete(ctx,run);
    const b={dataset:{deleteWeight:'2026-01-01'},isConnected:true,addEventListener(e,fn){this[e]=fn}};
    element('root').querySelectorAll=()=>[b];
    ctx.wireDeletion(b);
    return b;
  };
  const first=load().click();
  ctx.stopScanner=ctx.closeDrawer=()=>{};
  element('onboarding').remove=()=>{};
  ctx.applyTheme=()=>{};
  element('toast').classList.remove=()=>{};
  element('root').querySelectorAll=()=>[];
  ctx.clearUserData();
  run("current='2026-01-01'");
  const next=load();
  assert.equal(next.disabled,false);
  const second=next.click();
  assert.equal(requests.length,2);
  requests[0]({undo:{id:'old',seconds:30}});
  await first;
  assert.equal(element('undoBar').hidden,true);
  assert.equal(next.disabled,true);
  requests[1]({undo:{id:'current',seconds:30}});
  await second;
  assert.equal(run('pendingUndo.id'),'current');
  assert.equal(element('undoBar').hidden,false);
});

for (const language of ['en', 'de']) {
  test(language + ': undo stays bound to the deleted meal, not the selected date', async () => {
    const {ctx, element, run} = app(language);
    run('DATA.days[current]={meals:[{name:"Example"}]}');
    let restored = false;
    ctx.showToast = () => {};
    element('dismissUndo').setAttribute = () => {};
    ctx.fetch = async (path,options) => {
      const request = JSON.parse(options.body);
      if(path==='/api/diary/sync')return {ok:true,status:200,json:async()=>({generation:'fixture'})};
      if (path === '/api/diary/delete') {
        assert.deepEqual(request,{date:'2026-01-01',kind:'meal',index:0,copies:1,expected:{name:'Example'},generation:'fixture'});
      } else {
        assert.equal(path, '/api/diary/undo');
        assert.deepEqual(request,{id:'a'.repeat(32)});
        restored = true;
      }
      return {ok:true,status:200,json:async () => ({
        data:{updated:'2026-01-01',days:{'2026-01-01':{meals:restored?[{name:'Example'}]:[]}},profile:{},targets:{},settings:{language}},
        ...(!restored?{undo:{id:'a'.repeat(32),seconds:30}}:{}),
      })};
    };
    const button=element('delete');
    button.isConnected=true;
    button.dataset={deleteMeal:'0'};
    ctx.wireDeletion(button,[{name:'Example'}]);
    await button.click();
    assert.equal(element('undoButton').textContent,language === 'de' ? 'Rückgängig' : 'Undo');
    assert.equal(element('dismissUndo').textContent,language==='de'?'Fertig':'Done');
    assert.match(element('undoMessage').textContent,language==='de'?/Weiteres Löschen pausiert/:/More deletions paused/);
    assert.equal(run('DATA.undo'),undefined);
    run("current='2026-01-02'");
    await ctx.undoDeletion();
    assert.equal(restored,true);
    assert.equal(run("DATA.days['2026-01-01'].meals[0].name"),'Example');
    assert.equal(run('current'),'2026-01-02');
    assert.equal(element('undoBar').hidden,true);
  });
}

// Independent EAN bit patterns: L, G (reverse complement), R (complement).
function bars(code,parity='LLLLLL'){
  const left=['0001101','0011001','0010011','0111101','0100011','0110001','0101111','0111011','0110111','0001011'];
  const flip=s=>Array.from(s,c=>c==='0'?'1':'0').join('');
  const digits=code.length===13?code.slice(1):code;
  const half=digits.length/2;
  const a=Array.from(digits.slice(0,half),(c,i)=>parity[i]==='G'?flip([...left[c]].reverse().join('')):left[c]);
  const b=Array.from(digits.slice(half),c=>flip(left[c]));
  return '00000000000101'+a.join('')+'01010'+b.join('')+'10100000000000';
}
function pixels(pattern){
  return Uint8ClampedArray.from([...pattern].flatMap(b=>Array(4).fill([0,b==='1'?20:227,0,255]).flat()));
}
const decoder=fs.readFileSync(__dirname+'/static/barcode.js','utf8');
test('only the Fuel setup error suppresses offline unlock on a 503',async()=>{
  const {ctx}=app();
  ctx.clearUserData=()=>{};
  const modes=[];
  ctx.showAuth=mode=>modes.push(mode);
  for(const [text,expected] of [['<html>Unavailable</html>','offline'],['{"error":"maintenance"}','offline'],
    ['{"error":"authentication unavailable"}','setup']]){
    ctx.fetch=async()=>new Response(text,{status:503});
    await ctx.boot();
    assert.equal(modes.pop(),expected);
  }
});

test('device checks inspect the active worker, not a waiting shell',async()=>{
  const {ctx,run}=app();
  run(fs.readFileSync(__dirname+'/static/device.js','utf8'));
  ctx.MessageChannel=MessageChannel;
  ctx.document.querySelectorAll=()=>[{src:'/static/vault.js'}];
  ctx.navigator.serviceWorker={controller:{postMessage(message,[port]){
    assert.equal(message,'fuel-shell-version');
    port.postMessage('fuel-v30');
    port.close();
  }}};
  let scriptVersion='fuel-v30';
  ctx.caches={
    keys:async()=>['fuel-v31','fuel-v30'],has:async name=>name==='fuel-v30',
    open:async name=>({match:async path=>new Response('',{headers:{
      'X-Fuel-Shell':path.endsWith('.js')?scriptVersion:name,'Content-Security-Policy':"default-src 'none'"
    }})})
  };
  assert.equal((await ctx.deviceChecks())[1][1],true);
  scriptVersion='fuel-v31';
  assert.equal((await ctx.deviceChecks())[1][1],false);
});

test('device report distinguishes the controlling worker from an update or rollback',async()=>{
  for(const language of ['en','de']){
    const {ctx,run,element,timers}=app(language);
    run(fs.readFileSync(__dirname+'/static/device.js','utf8'));
    ctx.MessageChannel=MessageChannel;
    const button=element('checkDevice'),list=element('deviceResults'),rows=[],opened=[];
    button.isConnected=true;
    list.append=row=>rows.push(row.textContent);
    ctx.document.createElement=()=>({});
    const worker=name=>({postMessage(message,[port]){
      assert.equal(message,'fuel-shell-version');
      port.postMessage(name);
      port.close();
    }});
    const registration={},service={getRegistration:async()=>registration};
    ctx.navigator.serviceWorker=service;
    ctx.caches={has:async name=>{opened.push(name);return false}};
    ctx.offlineCatalogChecks=async()=>[true,true];
    ctx.devicePhotoCheck=async()=>true;
    ctx.wireDeviceCheck();
    for(const [active,waiting,lower] of [['fuel-v99','fuel-v100',false],['fuel-v100','fuel-v99',true],
      ['fuel-v99','<invalid>',false],[null,'fuel-v100',false],['fuel-v99',null,false]]){
      rows.length=opened.length=0;
      service.controller=active&&worker(active);
      registration.waiting=waiting&&worker(waiting);
      await button.onclick();
      const missing=language==='en'?'Unavailable':'Nicht verfügbar';
      assert.equal(rows[0],(language==='en'?'Worker for this window: ':'Service Worker für dieses Fenster: ')+(active||missing));
      if(waiting){
        assert.equal(rows[1],(language==='en'?'Waiting worker: ':'Wartender Service Worker: ')+
          (waiting==='<invalid>'?missing:waiting));
        assert.match(rows[2],lower?/rollback|niedrigere Version/:/Update ready|Update bereit/);
      }else assert.equal(rows.length,1);
      assert.deepEqual(opened,active?[active]:[]);
      assert.equal(timers.size,0);
      assert.equal(button.disabled,false);
    }
  }
});

test('device report drops results after worker changes or leaving settings mid-check',async()=>{
  for(const changed of ['controller','waiting','detached']){
    const {ctx,run,element}=app();
    run(fs.readFileSync(__dirname+'/static/device.js','utf8'));
    const button=element('checkDevice'),list=element('deviceResults');
    button.isConnected=true;
    const rows=[];
    ctx.document.createElement=()=>({});
    list.append=row=>rows.push(row.textContent);
    const registration={waiting:{}},service={controller:{},getRegistration:async()=>registration};
    ctx.navigator.serviceWorker=service;
    ctx.deviceChecks=async()=>[];
    ctx.workerShellName=async worker=>{
      if(worker===service.controller)return 'fuel-v99';
      if(changed==='controller')service.controller={};
      else if(changed==='waiting')registration.waiting=null;
      else button.isConnected=false;
      return 'fuel-v100';
    };
    ctx.wireDeviceCheck();
    await button.onclick();
    assert.deepEqual(rows,[]);
    assert.match(list.textContent,changed==='detached'?/Checking…/:/Run the check again/);
    assert.equal(button.disabled,false);
  }
});

test('an unanswered worker version closes its port and never substitutes another marker',async()=>{
  const {ctx,run,timers}=app();
  run(fs.readFileSync(__dirname+'/static/device.js','utf8'));
  let closed=0,reply;
  ctx.MessageChannel=class{
    port1={close(){closed++}};
    port2={postMessage:data=>this.port1.onmessage({data})};
  };
  const pending=ctx.workerShellName({postMessage(_,ports){reply=ports[0]}});
  assert.equal(timers.size,1);
  for(const expire of timers)expire();
  assert.equal(await pending,null);
  reply.postMessage('fuel-v999');
  assert.equal(await pending,null);
  assert.equal(timers.size,0);
  assert.equal(closed,1);
});

test('device cache results match the worker and separate all installation icons',async()=>{
  const {ctx,run}=app();
  run(fs.readFileSync(__dirname+'/static/device.js','utf8'));
  const worker=vm.runInNewContext(workerSource+';({matchesShell,APP_SHELL})',{self:{addEventListener(){}}});
  const icons=Array.from(worker.APP_SHELL).filter(path=>path.startsWith('/static/icons/'));
  assert.equal(icons.length,4);
  ctx.activeShellName=async()=>shellName;
  ctx.document.querySelectorAll=()=>[{src:'/static/vault.js'}];
  const valid=new Response('',{headers:{'X-Fuel-Shell':shellName,'Content-Security-Policy':"default-src 'self'"}});
  const empty=new Response('',{headers:{'X-Fuel-Shell':shellName,'Content-Security-Policy':''}});
  const rejected=[undefined,new Response(null,{status:204,headers:valid.headers}),
    {status:200,redirected:true,headers:valid.headers},new Response('')];
  let target,replacement,requests=0;
  ctx.fetch=()=>{requests++;throw Error()};
  ctx.caches={has:async()=>true,open:async()=>({match:async path=>path===target?replacement:valid})};
  for(target of ['/nutrition-overlay.html','/manifest.webmanifest','/static/workspace.css','/static/vault.js',...icons]){
    for(replacement of [valid,empty,...rejected]){
      const expected=worker.matchesShell(target,replacement);
      const checks=await ctx.deviceChecks();
      assert.equal(checks[1][1],icons.includes(target)||expected,target);
      assert.equal(checks.find(row=>row[2]==='icons')[1],!icons.includes(target)||expected,target);
    }
  }
  assert.equal(requests,0);
});

test('device check exercises a disposable lock and both offline indexes without a fetch',async()=>{
  const {ctx,run}=app();
  run(fs.readFileSync(__dirname+'/static/device.js','utf8'));
  ctx.crypto=require('node:crypto').webcrypto;
  ctx.activeShellName=async()=>'fuel-v54';
  let requests=0,probes=0;
  ctx.fetch=()=>{requests++;throw Error()};
  ctx.navigator.locks={request:async(key,options,callback)=>{
    assert.match(key,/^fuel\.probe\./);
    assert.equal(options.ifAvailable,true);
    probes++;
    return callback({});
  }};
  ctx.caches={match:async(path,{cacheName})=>{
    assert.equal(cacheName,'fuel-v54');
    return {ok:true,json:async()=>path.includes('austria')?austria:reference};
  }};
  const check=async()=>Object.fromEntries(await ctx.deviceChecks());
  const first=await check();
  assert.equal(first['Private edit locking'],true);
  assert.equal(probes,1);
  assert.equal(first['Offline food search · Core'],true);
  assert.equal(first['Offline food search · Austria'],true);
  ctx.navigator.locks.request=async()=>{throw Error('blocked')};
  ctx.caches.match=async path=>({ok:true,json:async()=>path.includes('austria')?{products:{}}:reference});
  const next=await check();
  assert.equal(next['Private edit locking'],false);
  assert.equal(next['Offline food search · Core'],true);
  assert.equal(next['Offline food search · Austria'],false);
  assert.equal(requests,0);
});

test('device JPEG check requires exact local barcode recovery, not just API presence',async()=>{
  const {ctx,run,timers}=app();
  run(fs.readFileSync(__dirname+'/static/device.js','utf8'));
  Object.assign(ctx,{Blob,atob,createImageBitmap:async()=>{}});
  const columns=[],brush={fillRect(x,y,w,h){
    if(this.fillStyle==='white')columns.length=w/4;
    else columns[x/4]=true;
  }};
  const canvas={getContext:()=>brush};
  ctx.document.createElement=()=>canvas;
  ctx.visionJpeg=async frame=>{
    assert.equal(frame,canvas);
    assert.equal(Array.from(columns,b=>b?'1':'0').join(''),bars('12345670','LLLL'));
    return btoa('fixture');
  };
  let calls=0;
  ctx.localPhotoCode=async(file,active)=>{
    assert.equal(await file.text(),'fixture');
    assert.equal(file.type,'image/jpeg');
    assert.ok(active());
    return ++calls===1?'12345670':'04184188';
  };
  assert.equal(await ctx.devicePhotoCheck(),true);
  assert.equal(await ctx.devicePhotoCheck(),false);
  assert.equal(calls,2);
  assert.equal(canvas.width,1);
  assert.equal(timers.size,0);
  ctx.visionJpeg=async()=>{throw Error('encoding unsupported')};
  const checks=Object.fromEntries(await ctx.deviceChecks());
  assert.equal(checks['Photo decoding API'],true);
  assert.equal(checks['Local JPEG barcode test'],false);
  assert.equal(calls,2);
});

test('a late device photo probe cannot decode after timeout',async()=>{
  const {ctx,run,timers}=app();
  run(fs.readFileSync(__dirname+'/static/device.js','utf8'));
  const canvas={getContext:()=>({fillRect(){}})};
  ctx.document.createElement=()=>canvas;
  let finish,active,calls=0;
  ctx.visionJpeg=(frame,valid)=>{active=valid;return new Promise(ok=>finish=ok)};
  ctx.localPhotoCode=()=>{calls++};
  const result=ctx.devicePhotoCheck();
  for(const fire of timers)fire();
  assert.equal(await result,false);
  finish(btoa('fixture'));
  await Promise.resolve();
  assert.equal(active(),false);
  assert.equal(calls,0);
  assert.equal(canvas.height,1);
  assert.equal(timers.size,0);
});

test('device checks report blocked storage and missing capabilities without prompting',async()=>{
  const {ctx,run}=app();
  run(fs.readFileSync(__dirname+'/static/device.js','utf8'));
  let prompts=0;
  ctx.navigator.mediaDevices={getUserMedia(){prompts++}};
  const checks=await ctx.deviceChecks();
  assert.equal(checks.length,12);
  assert.deepEqual(Array.from(checks.filter(([,ok])=>ok),r=>r[0]),['Camera API available']);
  assert.equal(prompts,0);
});

test('calendar keys survive a skipped device date and DST without changing the diary zone',()=>{
  const before=process.env.TZ;
  try{
    for(const [zone,dates] of [
      ['Pacific/Apia',['2011-12-29','2011-12-30','2011-12-31']],
      ['Europe/Vienna',['2026-03-28','2026-03-29','2026-03-30']],
      ['Pacific/Kiritimati',['2024-02-28','2024-02-29','2024-03-01']],
    ]){
      process.env.TZ=zone;
      const {ctx,run}=app();
      ctx.scrollTo=()=>{};
      ctx.end=dates[2];
      run("DATA.settings.timezone='UTC';current=end");
      ctx.shiftDay(-1);
      assert.equal(run('current'),dates[1],zone);
      ctx.shiftDay(1);
      assert.equal(run('current'),dates[2]);
      const keys=Array.from(ctx.waterHistory().matchAll(/data-water-date="([^"]+)"/g),m=>m[1]);
      assert.deepEqual(keys.slice(-3),dates);
      const html=ctx.weightSvg(dates.map((key,i)=>({key,value:71+i})));
      const [a,b,c]=Array.from(html.matchAll(/class="weight-dot" cx="([^"]+)"/g),m=>Number(m[1]));
      assert.ok(a<b&&b<c);
      assert.equal(b,(a+c)/2);
      if(zone==='Pacific/Apia'){
        assert.match(ctx.dateLabel(dates[1]),/Friday.*December 30/);
        assert.equal(ctx.shortDay(dates[1]),'Fr');
      }
    }
  }finally{
    if(before===undefined)delete process.env.TZ;else process.env.TZ=before;
  }
});

test('streak reads consecutive diary dates without enumerating weight history or copying portions',()=>{
  const {ctx,run}=app();
  ctx.todayKey=()=>'2026-03-29';
  const days={},cursor=new Date('2026-03-29T12:00Z');
  for(let i=0;i<1460;i++){
    days[cursor.toISOString().slice(0,10)]={weight:71.275,steps:i,sleep:{minutes:421,quality:null}};
    cursor.setUTCDate(cursor.getUTCDate()-1);
  }
  ctx.historyDays=new Proxy(days,{ownKeys(){assert.fail('streak scanned the whole diary')}});
  run('DATA.days=historyDays');
  assert.equal(ctx.streak(),1460);
  days['2026-03-29']={steps:123,sleep:{minutes:421}};
  assert.equal(ctx.streak(),1459);
  days['2026-03-28']={meals:[{get name(){assert.fail('read meal contents')}}]};
  days['2026-03-27']={water:1};
  days['2026-03-26']={note:' note '};
  days['2026-03-25']={weight:'71.275'};
  days['2026-03-24']={weight:0,note:'  ',water:0,meals:[]};
  assert.equal(ctx.streak(),4);
  days['2026-03-29']={weight:70};
  assert.equal(ctx.streak(),5);
  delete days['2026-03-28'];
  assert.equal(ctx.streak(),1);
  delete days['2026-03-29'];
  assert.equal(ctx.streak(),0);
});

const bridgeGoals={kcal:2111.125,protein:82.5,carbs:254,fat:70};

test('Bridge weight review freezes only the four displayed goals and explains a server conflict',async()=>{
  for(const language of ['en','de']){
    const {ctx,element,run}=app(language),de=language==='de',calls=[];
    const file=element('connectFile'),host=element('connectReview'),button={isConnected:true};
    host.isConnected=true;
    host.replaceChildren=()=>{host.textContent=host.innerHTML=''};
    host.querySelector=selector=>selector==='[data-import]'?button:{};
    host.querySelectorAll=()=>[{value:'weight'},{value:'steps'}];
    run("DATA.settings.timezone='UTC'");
    const date='2026-03-29',values={weight:71.275,steps:0};
    file.files=[{size:85,text:async()=>JSON.stringify({format:'fuel.day.1',date,...values})}];
    ctx.wireConnect();
    await file.onchange();
    assert.match(host.innerHTML,/value="weight" disabled/);
    assert.doesNotMatch(host.innerHTML,/value="steps" disabled/);
    run('DATA.targets='+JSON.stringify({...bridgeGoals,water:2400,iron_mg:17,weightGoal:75}));
    await file.onchange();
    assert.match(host.innerHTML,/value="weight" +aria-describedby="bridgeGoals"/);
    assert.match(host.innerHTML,de?/2111,125 kcal.*82,5 g Eiweiß.*254 g Kohlenhydrate.*70 g Fett/:
      /2111\.125 kcal.*82\.5 g protein.*254 g carbs.*70 g fat/);
    assert.doesNotMatch(host.innerHTML,/2400|weightGoal|iron_mg/);
    run('DATA.targets.kcal=3200');
    ctx.apiPost=async(path,payload)=>{
      calls.push([path,structuredClone(payload)]);
      throw Object.assign(Error('targets changed'),{status:409});
    };
    await button.onclick();
    assert.deepEqual(calls,[['/api/diary/connect',{date,values,timezone:'UTC',generation:'fixture',expectedTargets:bridgeGoals}]]);
    assert.match(host.textContent,de?/Ziele.*nichts importiert/:/targets.*Nothing imported/);
    assert.match(ctx.bridgeImportError(date,{status:500,message:'targets changed'}),
      de?/Import nicht bestätigt/:/Import not confirmed/);
  }
});

test('Bridge imports and step removals check the loaded diary inside the write queue',async()=>{
  const date='2026-03-29',generation='a'.repeat(32);
  for(const payload of [{date,values:{weight:71.5},timezone:'UTC',expectedTargets:bridgeGoals},{date,removeSteps:0}]){
    for(const mode of ['missing','queued','replaced','during','valid']){
      const {ctx,run}=app();
      ctx.AbortSignal=AbortSignal;
      run("loadedGeneration='a'.repeat(32);DATA.settings.timezone='UTC'");
      run('DATA.targets='+JSON.stringify({...bridgeGoals,water:2500}));
      const sent=[];
      ctx.fetch=async(path,options)=>{
        sent.push([path,JSON.parse(options.body)]);
        if(mode==='during')run("loadedGeneration='b'.repeat(32)");
        return {ok:true,status:200,json:async()=>path==='/api/diary/sync'?
          {generation:mode==='replaced'?'b'.repeat(32):generation}:
          {data:{settings:{timezone:'UTC'},days:{[date]:payload.values||{}}}}};
      };
      const body={...payload,generation:mode==='missing'?null:generation};
      const work=ctx.apiPost('/api/diary/connect',body);
      if(mode==='queued')run("loadedGeneration='b'.repeat(32)");
      if(mode==='valid')await work;
      else await assert.rejects(work,/diary changed/);
      const expected=['missing','queued'].includes(mode)?[]:[['/api/diary/sync',{start:true}]];
      if(mode==='valid')expected.push(['/api/diary/connect',body]);
      assert.deepEqual(sent,expected);
    }
  }
});

test('Bridge checks the reply before replacing the diary, including zero steps and removal',async()=>{
  const date='2026-03-29',timezone='UTC',generation='fixture';
  const values={weight:71.275,steps:0,sleep:{minutes:421,quality:null}};
  const payload={date,timezone,generation,values,expectedTargets:bridgeGoals};
  const remove={date,generation,removeSteps:0};
  const reply=(day,zone=timezone)=>({data:{settings:{timezone:zone},days:{[date]:day}}});
  for(const [request,body,status=200,redirected=false] of [
    [payload,null],[payload,{}],[payload,{error:'unknown',...reply(values)}],
    [payload,reply(values),202],[payload,reply(values),200,true],
    [payload,reply(values,'Europe/Vienna')],[payload,reply([])],
    [payload,reply({...values,weight:71.28})],[payload,reply({...values,steps:false})],
    [payload,reply({...values,sleep:{minutes:421}})],
    [payload,reply({...values,sleep:{minutes:421,quality:3}})],
    [payload,reply({...values,sleep:{minutes:420,quality:null}})],
    [payload,reply({weight:values.weight,sleep:values.sleep})],
    [remove,reply(values)],[remove,reply({steps:null})],[remove,reply(undefined)],[remove,reply([])]
  ]){
    const {ctx,run}=app();
    run("DATA.settings.timezone='UTC'; DATA.profile={chronic_illness:true}");
    run('DATA.targets='+JSON.stringify(bridgeGoals));
    if(request===remove)run("DATA.days['2026-03-29']={steps:0}");
    const before=run('DATA'),sent=[];
    ctx.fetch=async path=>{
      sent.push(path);
      return path.endsWith('/sync')?{ok:true,status:200,json:async()=>({generation})}:
        {ok:true,status,redirected,json:async()=>body};
    };
    await assert.rejects(ctx.apiPost('/api/diary/connect',request),/Unconfirmed/);
    assert.equal(run('DATA'),before);
    assert.deepEqual(sent,['/api/diary/sync','/api/diary/connect']);
  }
});

test('Bridge rechecks selected fields, zone and sleep permission before transmitting measurements',async()=>{
  const date='2026-03-29';
  for(const language of ['en','de'])for(const phase of ['queued','during'])for(const change of [
    "DATA.settings.timezone='UTC'",'DATA.profile.chronic_illness=false',
    ...Object.keys(bridgeGoals).map(key=>'DATA.targets.'+key+'+=0.125'),
    'DATA.days[current]={steps:0}','DATA.days[current]={weight:71.275}','DATA.days[current]={sleep:{minutes:0,quality:null}}'
  ]){
    const {ctx,run}=app(language),sent=[];
    run(`current='${date}';DATA.settings.timezone='Europe/Vienna';DATA.profile={chronic_illness:true}`);
    run('DATA.targets='+JSON.stringify(bridgeGoals));
    ctx.fetch=async(path,options)=>{
      sent.push(JSON.parse(options.body));
      if(phase==='during')run(change);
      return {ok:true,status:200,json:async()=>({generation:'fixture',data:{days:{}}})};
    };
    const payload={date,values:{steps:12,weight:71.25,sleep:{minutes:421,quality:null}},
      timezone:'Europe/Vienna',generation:'fixture',expectedTargets:bridgeGoals};
    const request=ctx.apiPost('/api/diary/connect',payload);
    if(phase==='queued')run(change);
    await assert.rejects(request,error=>{
      const notice=ctx.bridgeImportError(date,error);
      assert.match(notice,language==='de'?/^2026-03-29 · .*Keine Messwerte gesendet/:/^2026-03-29 · .*No measurements sent/);
      return true;
    });
    assert.deepEqual(sent,phase==='queued'?[]:[{start:true}]);
  }
});

test('unselected Bridge measurements and disabled sleep do not block a steps-only import',async()=>{
  const {ctx,run}=app(),date='2026-03-29',sent=[];
  run(`DATA.settings.timezone='UTC';DATA.profile={chronic_illness:false};
    DATA.days['${date}']={weight:71.275,sleep:{minutes:0,quality:null}}`);
  ctx.fetch=async(path,options)=>{
    sent.push(JSON.parse(options.body));
    return {ok:true,status:200,json:async()=>({generation:'fixture',
      data:{settings:{timezone:'UTC'},days:{[date]:{steps:0,weight:71.275,sleep:{minutes:0,quality:null}}}}})};
  };
  const payload={date,values:{steps:0},timezone:'UTC',generation:'fixture'};
  await ctx.apiPost('/api/diary/connect',payload);
  assert.deepEqual(sent,[{start:true},payload]);
});

test('Bridge compares both sides of midnight and checks complete offset timestamps',()=>{
  const {ctx}=app();
  const review=(timezone,start,end)=>{
    const date=start.slice(0,10);
    return ctx.bridgeWindowText({date,timezone,start,end},date,timezone);
  };
  const start='2026-03-29T00:00:00+01:00',end='2026-03-30T00:00:00+02:00';
  const vienna='Europe/Vienna';
  assert.match(review(vienna,start.replace('T00','T01'),end),/clocks differ/);
  assert.match(review(vienna,start,end.replace('T00','T01')),/clocks differ/);
  assert.doesNotMatch(review('America/Sao_Paulo','2018-11-04T01:00:00-02:00',
    '2018-11-05T00:00:00-02:00'),/differ|unavailable/);
  assert.doesNotMatch(review('Pacific/Apia','2011-12-29T00:00:00-10:00',
    '2011-12-31T00:00:00+14:00'),/differ|unavailable/);
  assert.match(review('America/Havana','2026-11-01T00:00:00-05:00',
    '2026-11-02T00:00:00-05:00'),/clocks differ/);
  assert.match(review('Invalid/Zone',start,end),/comparison unavailable/);
  assert.equal(ctx.bridgeInstant('1890-01-01T00:00:00+00:09:21'),Date.parse('1889-12-31T23:50:39Z'));
  assert.equal(ctx.bridgeInstant('0099-12-31T23:59:59-00:00:01'),Date.parse('0100-01-01T00:00:00Z'));
  for(const bad of ['2026-02-30T00:00:00+01:00','2026-03-30T24:00:00+02:00',
    '2026-03-30T00:00:60+02:00','2026-03-30T00:00:00+02:60','2026-03-30T00:00:00+02:00:60']){
    assert.throws(()=>ctx.bridgeInstant(bad));
  }
  assert.throws(()=>review(vienna,start,'2026-04-01T00:00:00+02:00'));
  assert.throws(()=>review(vienna,'2026-03-29T23:59:59-01:00',end));
});

test('optional Bridge server day sends no measurements and ignores stale checks',async()=>{
  for(const language of ['en','de']){
    const {ctx,element,run}=app(language);
    const file=element('connectFile'),host=element('connectReview'),nodes={};
    host.isConnected=true;
    host.querySelector=selector=>nodes[selector]??={isConnected:true};
    host.querySelectorAll=()=>[{value:'steps'}];
    run("DATA.settings.timezone='Europe/Vienna'");
    const date='2026-03-29',timezone='Europe/Vienna',requests=[];
    const body={date,timezone,start:date+'T00:00:00+01:00',end:'2026-03-30T00:00:00+02:00'};
    ctx.wireConnect();
    file.files=[{size:90,text:async()=>JSON.stringify({format:'fuel.day.1',date,steps:1234,weight:71.25})}];
    ctx.fetch=async(path,opt)=>{
      requests.push([path,JSON.parse(opt.body)]);
      return {ok:true,status:200,json:async()=>path==='/api/diary/sync'?{generation:'fixture'}:body};
    };
    await file.onchange();
    assert.deepEqual(requests,[]);
    const check=nodes['[data-window]'],result=nodes['[data-window-result]'];
    await Promise.all([check.onclick(),check.onclick()]);
    assert.deepEqual(requests,[['/api/diary/sync',{start:true}],['/api/diary/connect-window',{date,generation:'fixture'}]]);
    requests.length=0;
    assert.ok(result.textContent.includes(body.start)&&result.textContent.includes(body.end));
    assert.doesNotMatch(result.textContent,/differ|verschiedene/);
    const mismatch=ctx.bridgeWindowText({...body,end:'2026-03-30T00:00:00+01:00'},date,timezone);
    assert.match(mismatch,language==='de'?/verschiedene/:/clocks differ/);
    assert.throws(()=>ctx.bridgeWindowText(body,date,'UTC'));
    for(const preflight of [true,false]){
      for(const problem of ['error','redirect','accepted']){
        ctx.fetch=async path=>{
          const first=path==='/api/diary/sync',alter=first===preflight;
          requests.push(path);
          const data=first?{generation:'fixture'}:body;
          return {ok:true,status:alter&&problem==='accepted'?202:200,redirected:alter&&problem==='redirect',
            json:async()=>alter&&problem==='error'?{...data,error:''}:data};
        };
        await check.onclick();
        assert.match(result.textContent,language==='de'?/nicht bestätigt/:/not verified/);
        assert.equal(requests.length,preflight?1:2);
        requests.length=0;
      }
    }
    ctx.syncPost=async()=>({res:{ok:true,status:200},body:{generation:'other'}});
    await check.onclick();
    assert.match(result.textContent,language==='de'?/nicht bestätigt/:/not verified/);
    assert.equal(requests.length,0);
    let resume;
    ctx.syncPost=()=>new Promise(resolve=>{resume=resolve});
    const pending=check.onclick();
    file.files=[];
    await file.onchange();
    result.textContent='new review';
    resume({res:{ok:true,status:200},body:{generation:'fixture'}});
    await pending;
    assert.equal(requests.length,0);
    assert.equal(result.textContent,'new review');
  }
});

test('Bridge review distinguishes saved values from file values without offering replacement',async()=>{
  for(const language of ['en','de']){
    const {ctx,element,run}=app(language);
    const de=language==='de';
    const file=element('connectFile'),host=element('connectReview');
    host.isConnected=true;
    host.replaceChildren=()=>{host.textContent=host.innerHTML=''};
    host.querySelector=()=>({});
    run(`DATA.settings.timezone='UTC';DATA.profile={chronic_illness:true};
      DATA.days={'2026-03-29':{weight:71.275,steps:0,sleep:{minutes:420,quality:4}}}`);
    ctx.wireConnect();
    async function read(weight,steps,minutes){
      file.files=[{size:90,text:async()=>JSON.stringify({format:'fuel.day.1',date:'2026-03-29',weight,steps,minutes})}];
      await file.onchange();
      return host.innerHTML;
    }
    const different=await read(71.25,12,421);
    assert.equal(different.split(de?'Abweichend':'Different').length-1,3);
    assert.match(different,de?/Datei: 71,25 kg.*Tagebuch: 71,275 kg/s:/File: 71\.25 kg.*diary: 71\.275 kg/s);
    assert.match(different,de?/Tagebuch: 0</:/diary: 0</);
    assert.match(different,/7 h 01 min.*7 h 00 min/s);
    assert.equal(different.match(/type="checkbox" value="\w+" disabled/g).length,3);
    assert.doesNotMatch(different,/bridgeGoals/);
    const same=await read(71.275,0,420);
    assert.equal(same.split(de?'Gleicher Wert':'Same value').length-1,3);
    assert.doesNotMatch(same,/quality|Qualität|4\/5/);
    run(`DATA.profile.chronic_illness=false;
      DATA.days['2026-03-29']={weight:'<invalid>',sleep:{minutes:420,quality:4}}`);
    const mixed=await read(71.275,0,420);
    assert.match(mixed,de?/kein Vergleich möglich/:/cannot compare/);
    assert.doesNotMatch(mixed,/invalid|7 h|value="sleep"|value="steps" disabled/);
    assert.match(mixed,/value="weight" disabled/);
    assert.match(mixed,/value="steps"/);
  }
});

test('Bridge distinguishes atomic refusals from uncertain delivery and keeps the reviewed date',async()=>{
  for(const language of ['en','de']){
    const {ctx,element,run}=app(language),de=language==='de';
    const file=element('connectFile'),host=element('connectReview'),button={isConnected:true};
    host.isConnected=true;
    host.replaceChildren=()=>{host.textContent=host.innerHTML=''};
    host.querySelector=selector=>selector==='[data-import]'?button:{};
    host.querySelectorAll=()=>[{value:'steps'},{value:'sleep'}];
    run("DATA.settings.timezone='UTC';DATA.profile={chronic_illness:true}");
    file.files=[{size:85,text:async()=>'{"format":"fuel.day.1","date":"2026-03-29","steps":0,"minutes":421}'}];
    ctx.wireConnect();
    const uncertain=de?/Import nicht bestätigt/:/Import not confirmed/;
    for(const [status,message,expected] of [
      [409,'measurement already present',de?/bereits im Tagebuch/:/already in the diary/],
      [403,'sleep disabled',de?/Schlaferfassung deaktiviert/:/Sleep logging is disabled/],
      [403,'measurement already present',uncertain],[409,'sleep disabled',uncertain],
      [409,'private detail',uncertain],[403,'private detail',uncertain],[undefined,'offline',uncertain]
    ]){
      let sends=0;
      ctx.apiPost=async()=>{sends++;throw Object.assign(Error(message),{status})};
      await file.onchange();
      await Promise.all([button.onclick(),button.onclick()]);
      assert.equal(sends,1);
      assert.match(host.textContent,/^2026-03-29 · /);
      assert.match(host.textContent,expected);
      assert.doesNotMatch(host.textContent,/private detail/);
      assert.equal(file.disabled,false);
    }
  }
});

test('Bridge import uses the diary zone displayed at review, never a later setting',async()=>{
  const {ctx,element,run}=app();
  const file=element('connectFile'),host=element('connectReview'),button={isConnected:true};
  host.isConnected=true;
  host.replaceChildren=()=>{host.textContent=host.innerHTML=''};
  host.querySelector=selector=>selector==='[data-import]'?button:{};
  host.querySelectorAll=()=>[{value:'steps'}];
  file.files=[{size:70,text:async()=>'{"format":"fuel.day.1","date":"2026-03-29","steps":0,"weight":70}'}];
  ctx.wireConnect();
  await file.onchange();
  assert.match(host.textContent,/time zone unavailable/);
  assert.equal(button.onclick,undefined);
  run("DATA.settings.timezone='Europe/Vienna';loadedGeneration='first'");
  await file.onchange();
  assert.match(host.innerHTML,/Europe\/Vienna/);
  assert.match(host.innerHTML,/no time zone/);
  run("DATA.settings.timezone='UTC';loadedGeneration='next'");
  const calls=[];
  ctx.apiPost=async(path,payload)=>{
    calls.push([path,structuredClone(payload)]);
    throw Object.assign(Error('diary time zone changed'),{status:409});
  };
  await button.onclick();
  assert.deepEqual(calls,[['/api/diary/connect',{date:'2026-03-29',values:{steps:0},timezone:'Europe/Vienna',generation:'first'}]]);
  assert.match(host.textContent,/Nothing imported/);
});

test('only the current Bridge file can change a review, even on a delayed read failure',async()=>{
  const {ctx,element,run}=app();
  run("DATA.settings.timezone='Europe/Vienna'");
  const file=element('connectFile'),host=element('connectReview');
  host.isConnected=true;
  host.replaceChildren=()=>{host.textContent=host.innerHTML=''};
  host.querySelector=()=>({});
  const read=text=>{file.files=text?[{size:20,text}]:[];return file.onchange()};
  ctx.wireConnect();
  for(const stale of ['success','failure','cancel','logout','removed']){
    let resolve,reject;
    const pending=read(()=>new Promise((yes,no)=>{resolve=yes;reject=no}));
    assert.match(host.textContent,/Reading/);
    if(stale==='cancel')await read();
    else if(stale==='logout')run('authEpoch++');
    else if(stale==='removed')host.isConnected=false;
    else await read(async()=>'{"format":"fuel.day.1","date":"2026-03-30","steps":25}');
    const status=host.textContent;
    const markup=host.innerHTML;
    if(stale==='success'||stale==='failure')assert.match(markup,/2026-03-30/);
    if(stale==='success')resolve('{"format":"fuel.day.1","date":"2026-03-29","steps":1}');
    else reject(Error('test read failure'));
    await pending;
    assert.equal(host.textContent,status);
    assert.equal(host.innerHTML,markup);
    host.isConnected=true;
  }
  await read(async()=>{throw Error('private file path')});
  assert.match(host.textContent,/Cannot read/);
  assert.ok(!host.textContent.includes('private'));
  await read(async()=>'{');
  assert.match(host.textContent,/Invalid Fuel Bridge/);
});

test('Bridge rejects repeated fields and counts rounded to integers before review',()=>{
  const {ctx,run}=app();
  const base='{"format":"fuel.day.1","date":"2026-03-29"';
  const parse=members=>ctx.parseBridgeFile(base+','+members+'}');
  for(const fields of ['"minutes":421,"minutes":42','"weight":71.5,"weight":715',
      '"date":"2026-03-30","steps":1','"format":"fuel.day.1","steps":1',
      '"steps":2,"st\\u0065ps":0','"steps":{"hidden":3},"steps":1',
      '"steps":1e-500','"steps":2.00000000000000001','"steps":-0',
      '"minutes":420.00000000000000001','"min\\u0075tes":4.21e2']){
    assert.throws(()=>parse(fields),fields);
  }
  assert.throws(()=>ctx.parseBridgeFile(base+'}'));
  const valid=' "st\\u0065ps" : 0,\n"minutes":421, "weight":71.5 ';
  assert.equal(parse(valid).values.steps,0);
  assert.equal(parse(valid).values.sleep,undefined);
  assert.equal(parse(valid).hasSleep,true);
  run('DATA.profile={chronic_illness:true}');
  assert.equal(parse(valid).values.sleep.minutes,421);
  assert.equal(parse(valid).values.weight,71.5);
  assert.equal(parse('"steps":10').hasSleep,false);
});

test('private view expires on either clock, including sleep, rollback and lost timing',()=>{
  const {ctx}=app();
  let wall=1000000,tick=2000;
  ctx.Date={now:()=>wall};
  ctx.performance={now:()=>tick};
  for(const [ms,awake] of [[300000,1],[1,300000],[NaN,1],[1,NaN],[0,2],[2,0]]){
    const live=ctx.browserLifetime(300000);
    wall+=1;tick+=1;
    assert.ok(live());
    const previous=[wall,tick];
    wall+=ms-1;tick+=awake-1;
    assert.equal(live(),false);
    [wall,tick]=previous;
    assert.equal(live(),false);
  }
  const live=ctx.browserLifetime(300000);
  wall+=299999;tick+=299999;
  assert.ok(live());
  tick++;
  assert.equal(live(),false);
});

test('expired private editor cannot replace ciphertext after waiting for a Web Lock',async()=>{
  const {ctx}=app();
  let active=true,stored='prior';
  ctx.localStorage={getItem:()=>stored,setItem:(key,value)=>{stored=value}};
  ctx.navigator.locks={request:async(key,fn)=>{active=false;fn()}};
  await assert.rejects(ctx.commitVault('prior','new',()=>active),/Copy changed/);
  assert.equal(stored,'prior');
});

test('unsupported saved zones allow private reading without substituting device time',()=>{
  for(const language of ['en','de']){
    const {ctx}=app(language);
    const date='2026-03-29',value={name:'Rice',time:'12:00',items:[{name:'Rice',qty:'100 g'}]};
    const meal={date,field:'meal',value};
    const data={days:[],scope:['routine','dose'],routines:{test:{}},foods:[],
      pending:[meal,meal,{...meal,portions:[{},{}]},{date,field:'water',value:125,sent:true}]};
    const host={isConnected:true,querySelector:()=>({}),querySelectorAll:()=>[]};
    assert.equal(ctx.vaultZoneAvailable('Europe/Vienna'),true);
    for(const zone of [undefined,null,'','Missing/<Zone>']){
      const copy={...data,zone},before=structuredClone(copy);
      ctx.mountVaultEditor(host,copy,'fixture','original',false,()=>true);
      assert.match(host.innerHTML,language==='de'?/Nur Lesen/:/Read only/);
      assert.match(host.innerHTML,/125 ml/);
      assert.match(host.innerHTML,/2026-03-29/);
      assert.doesNotMatch(host.innerHTML,/<Zone>|<button|<form|<input/);
      assert.deepEqual(copy,before);
      ctx.mountVaultEditor(host,copy,'fixture','original',true,()=>true);
      assert.match(host.innerHTML,/data-send="3"/);
      assert.doesNotMatch(host.innerHTML,/privateEntry/);
    }
  }
});

test('editing an encrypted draft cannot replace it with a different entry type',()=>{
  for(const language of ['en','de']){
    const {ctx}=app(language);
    const date='2026-03-29',edit={dataset:{edit:'0'}},cancel={focus(){this.focused=true}};
    const title={},notice={querySelector:()=>title},status={},save={};
    const fields={date:{focus(){}},kind:{selectedOptions:[{textContent:'Note'}]},note:{},water:{valueAsNumber:250}};
    const form={elements:fields,reset(){},scrollIntoView(){},querySelectorAll:()=>[],
      querySelector:s=>s==='#privateEditing'?notice:save};
    const base={previousElementSibling:{after(){}},querySelector:()=>({})};
    const host={isConnected:true,querySelector:s=>({
      '[role=status]':status,'#privateEntry':form,'#privateBase':base,'#cancelPrivateEdit':cancel
    })[s],querySelectorAll:s=>s==='[data-edit]'?[edit]:[]};
    const entry={id:'a'.repeat(32),date,field:'note',value:'Keep this draft',expected:null};
    const data={days:[],zone:'UTC',pending:[entry],scope:['note']};
    ctx.savedDiary=()=>'original';
    ctx.mountVaultEditor(host,data,'fixture','original',false,()=>true);
    edit.onclick();
    assert.equal(fields.kind.value,'note');
    assert.equal(fields.kind.disabled,true);
    assert.equal(fields.date.disabled,false);
    assert.equal(fields.note.value,entry.value);
    assert.ok(title.textContent.includes(date));
    assert.match(title.textContent,language==='de'?/Eintrag 1/:/Entry 1/);
    assert.match(host.innerHTML,language==='de'?/aria-label="Ändern · Eintrag 1/:/aria-label="Edit · Entry 1/);
    assert.match(save.textContent,language==='de'?/aktualisieren/:/Update/);
    fields.kind.value='water';
    fields.kind.onchange();
    form.onsubmit({preventDefault(){}});
    assert.equal(cancel.focused,true);
    assert.match(status.textContent,language==='de'?/Eintragstyp/:/Entry type/);
    assert.equal(data.pending[0].value,'Keep this draft');
    assert.equal(ctx.vaultEditKind({field:'meal',value:{items:[{per100:{kcal:0}}]}}),'catalog');
    assert.equal(ctx.vaultEditKind({field:'meal',value:{items:[{override:true}]}}),'meal');
  }
});

test('moving an encrypted draft keeps edited answers while refreshing the destination comparison',()=>{
  for(const field of ['dailySymptoms','waterTotal']){
    const {ctx}=app(),date='2026-03-29',next='2026-03-27',symptoms=field==='dailySymptoms';
    const expected=symptoms?{pain:4}:391,value=symptoms?{pain:0,nausea:false}:450;
    const destination=symptoms?{pain:8,nausea:true}:333;
    const fields={date:{focus(){}},kind:{selectedOptions:[{textContent:field}]},dailyPain:{},waterTotal:{}};
    for(const key of Object.keys(ctx.vaultSymptomFlags()))fields['flag_'+key]={};
    const edit={dataset:{edit:'0'}},load={},comparison={},notice={querySelector:()=>({})};
    const form={elements:fields,reset(){},scrollIntoView(){},querySelectorAll:()=>[],
      querySelector:s=>s==='#privateEditing'?notice:{}};
    const base={previousElementSibling:{after(){}},querySelector:s=>s==='button'?load:s==='p'?comparison:{}};
    const host={isConnected:true,querySelector:s=>({
      '[role=status]':{},'#privateEntry':form,'#privateBase':base,'#cancelPrivateEdit':{}
    })[s],querySelectorAll:s=>s==='[data-edit]'?[edit]:[]};
    const data={zone:'UTC',scope:['dailySymptoms'],days:[{date:next,water:333,dailySymptoms:{pain:8,nausea:true}}],
      pending:[{field,date,value,expected}]};
    ctx.savedDiary=()=>'original';
    ctx.mountVaultEditor(host,data,'fixture','original',false,()=>true);
    edit.onclick();
    const input=symptoms?fields.dailyPain:fields.waterTotal;
    assert.equal(input.value,symptoms?0:450);
    input.value=symptoms?'2.5':'499';
    for(const target of ['2026-03-26',date,next]){
      fields.date.value=target;
      fields.date.onchange();
      assert.equal(input.value,symptoms?'2.5':'499');
      if(symptoms)assert.equal(fields.flag_nausea.value,'no');
      if(target===date)assert.match(comparison.textContent,symptoms?/Pain: 4/:/391 ml/);
    }
    assert.match(comparison.textContent,symptoms?/Pain: 8/:/333 ml/);
    load.onclick();
    assert.equal(input.value,symptoms?destination.pain:destination);
    if(symptoms)assert.equal(fields.flag_nausea.value,'yes');
    assert.deepEqual(data.pending[0],{field,date,value,expected});
  }
});

test('encrypted water corrections freeze the original total and exclude same-day additions',async()=>{
  const {ctx}=app(),date='2026-03-29',pass='water correction fixture';
  Object.assign(ctx,{crypto:require('node:crypto').webcrypto,TextEncoder,TextDecoder,atob,btoa});
  const fields={date:{value:date},kind:{value:'waterTotal'},waterTotal:{valueAsNumber:0}};
  const data={days:[{date,water:500.5}],pending:[]};
  const draft=ctx.newVaultEntry(fields,data);
  assert.equal(draft.expected,500.5);
  assert.equal(draft.value,0);
  assert.equal(ctx.isVaultRemoval(draft),false);
  assert.match(ctx.vaultEntrySummary(draft),/0 ml/);
  const glass={date,field:'water',value:100};
  for(const [prior,next,blocked] of [[draft,glass,true],[glass,draft,true],[draft,draft,true],
    [glass,glass,false],[draft,{...glass,date:'2026-03-28'},false],[draft,{date,field:'meal'},false]]){
    assert.equal(ctx.waterDraftConflict([prior],next,-1),blocked);
    assert.equal(ctx.waterDraftConflict([prior],next,0),false);
  }
  data.days[0].water=0;
  for(const value of [0,-1,2.5,NaN,100001]){
    fields.waterTotal.valueAsNumber=value;
    assert.throws(()=>ctx.newVaultEntry(fields,data));
  }
  fields.waterTotal.valueAsNumber=250;
  assert.equal(ctx.newVaultEntry(fields,data).expected,0);
  assert.equal(ctx.newVaultEntry(fields,data,null,draft).expected,500.5);
  assert.throws(()=>ctx.newVaultEntry(fields,{days:[]}));
  data.pending=[draft,{date,field:'note',value:null,expected:'prior'}];
  const record=await ctx.sealVaultDrafts(data,pass);
  assert.ok(record.startsWith('pending:v10.'));
  assert.equal(JSON.stringify((await ctx.readDiary(record,pass)).pending),JSON.stringify(data.pending));
});

test('daily removals compare scoped originals and detect recreated server records after retry',async()=>{
  const {ctx}=app(),date='2026-03-29',pass='daily deletion fixture';
  Object.assign(ctx,{crypto:require('node:crypto').webcrypto,TextEncoder,TextDecoder,atob,btoa});
  const day={weight:72,note:'<test>',symptoms:{pain:0,nausea:false}};
  const source={profile:{chronic_illness:true},days:{[date]:day}};
  const data={...ctx.vaultSnapshot(source,date,['weight','note','dailySymptoms']),pending:[]};
  for(const field of ['weight','note','dailySymptoms']){
    const key=field==='dailySymptoms'?'symptoms':field;
    assert.equal(ctx.vaultRemoval({...data,scope:[]},date,field),null);
    assert.equal(ctx.vaultRemoval(data,'2026-03-28',field),null);
    const draft=ctx.vaultRemoval(data,date,field);
    assert.equal(draft.value,null);
    assert.deepEqual(JSON.parse(JSON.stringify(draft.expected)),day[key]);
    assert.equal(ctx.vaultRemovalSurvives(day,draft),true);
    assert.equal(ctx.vaultRemovalSurvives({...day,[key]:undefined},draft),false);
    assert.equal(ctx.vaultRemovalSurvives(undefined,draft),false);
    data.pending.push(draft);
    assert.equal(ctx.vaultRemoval(data,date,field),null);
  }
  const record=await ctx.sealVaultDrafts(data,pass);
  assert.ok(record.startsWith('pending:v9.'));
  assert.ok(!record.includes('<test>'));
  const copy=await ctx.readDiary(record,pass);
  assert.equal(JSON.stringify(copy.pending),JSON.stringify(data.pending));
});

test('encrypted removal requires a saved scoped check-in, preserves zeros and blocks duplicates',async()=>{
  const {ctx}=app(),date='2026-03-29',pass='removal test phrase';
  Object.assign(ctx,{crypto:require('node:crypto').webcrypto,TextEncoder,TextDecoder,atob,btoa});
  const sleep={minutes:0,quality:null},wellbeing={fatigue:0,energy:null,exertion:3,pem:'no'};
  const data={days:[{date,sleep,wellbeing,weight:70}],scope:['sleep'],pending:[]};
  assert.equal(ctx.vaultRemoval(data,date,'weight'),null);
  assert.equal(ctx.vaultRemoval(data,date,'wellbeing'),null);
  assert.equal(ctx.vaultRemoval(data,'2026-03-28','sleep'),null);
  data.scope.push('wellbeing');
  for(const field of ['sleep','wellbeing']){
    const draft=ctx.vaultRemoval(data,date,field);
    assert.equal(draft.value,null);
    assert.equal(draft.expected,data.days[0][field]);
    assert.match(ctx.vaultEntrySummary(draft),/Remove saved entry|Gespeicherten Eintrag entfernen/);
    data.pending.push(draft);
    assert.equal(ctx.vaultRemoval(data,date,field),null);
  }
  const record=await ctx.sealVaultDrafts(data,pass);
  assert.match(record,/^pending:v6\./);
  const copy=await ctx.readDiary(record,pass);
  assert.deepEqual(JSON.parse(JSON.stringify(copy.pending)),data.pending.map(row=>({...row})));
  assert.equal(ctx.vaultOperation(copy,copy.pending[0]).value,null);
  data.pending=[{date,field:'sleep',value:{minutes:60,quality:null}}];
  assert.equal(ctx.vaultRemoval(data,date,'sleep'),null);
});

test('label review accepts a decimal total of exactly 102 g in either order',()=>{
  const {ctx}=app();
  for(const [carbs,fat] of [[39.7,37.7],[37.7,39.7]]){
    const label={kcal:600,protein:24.6,carbs,fat};
    assert.deepEqual({...ctx.reviewedLabel(label)},label);
    assert.throws(()=>ctx.reviewedLabel({...label,protein:24.600001}));
    for(const key of Object.keys(label)){
      const partial={...label};
      delete partial[key];
      assert.throws(()=>ctx.reviewedLabel(partial));
    }
  }
});

test('step history uses only the last 30 calendar dates, including recorded zeros',()=>{
  for(const language of ['en','de']){
    const {ctx,run}=app(language);
    const end='2026-03-30';
    assert.equal(ctx.stepsPanel(end),'');
    run(`DATA.days={'2026-02-28':{steps:400},'2026-03-01':{steps:0},
      '2026-03-05':{steps:null},'2026-03-06':{steps:'500'},'2026-03-07':{steps:-1},
      '2026-03-08':{steps:1.5},'2026-03-09':{steps:1000001},'2026-03-29':{steps:7353},
      '2026-03-30':{weight:70},'2026-03-31':{steps:1000000}}`);
    const before=run('JSON.stringify(DATA)');
    assert.deepEqual(structuredClone(ctx.stepHistory(end)),[
      {date:'2026-03-29',steps:7353},{date:'2026-03-01',steps:0}]);
    const html=ctx.stepsPanel(end);
    assert.ok(html.includes(language==='de'?'3.676,5':'3,676.5'));
    assert.match(html,/2\/30/);
    assert.doesNotMatch(html,/removeSteps|2026-03-31|2026-02-28/);
    assert.match(ctx.stepsPanel('2026-03-01'),/· 0<\/h2>/);
    assert.match(ctx.stepsPanel('2026-03-01'),/removeSteps/);
    assert.equal(ctx.stepHistory('2026-03-31')[0].steps,1000000);
    assert.equal(ctx.stepsPanel('2026-04-30'),'');
    assert.match(ctx.trackingSlot('analysis',end),/stepsHeading/);
    ctx.localStorage={getItem:key=>key==='fuel.hide.steps'?'1':null};
    assert.doesNotMatch(ctx.trackingSlot('analysis',end),/stepsHeading/);
    assert.equal(run('JSON.stringify(DATA)'),before);
  }
});

test('Fuel Bridge filters sleep locally and rejects malformed or extra data',()=>{
  const {ctx,run}=app();
  const sample={format:'fuel.day.1',date:'2026-03-29',weight:69.2,steps:0,minutes:440};
  assert.equal(ctx.connectDay(sample).values.sleep,undefined);
  run('DATA.profile={chronic_illness:true}');
  const {values}=ctx.connectDay(sample);
  assert.equal(values.steps,0);
  assert.equal(values.sleep.minutes,440);
  assert.equal(values.sleep.quality,null);
  for(const bad of [{date:'2026-02-29'},{steps:-1},{weight:'69'},{minutes:0},{format:'x'},{notes:'unexpected'}])
    assert.throws(()=>ctx.connectDay({...sample,...bad}));
});

test('unrated nights use only positive durations in the selected window, without inventing ratings',()=>{
  for(const language of ['en','de']){
    const {ctx,run}=app(language);
    run(`DATA.profile={chronic_illness:true};DATA.days={
      '2026-02-27':{sleep:{minutes:1,quality:null}},
      '2026-02-28':{sleep:{minutes:1440,quality:null}},
      '2026-03-26':{sleep:{minutes:0,quality:null}},
      '2026-03-27':{sleep:{minutes:430,quality:1}},
      '2026-03-28':{sleep:{minutes:450,quality:5}},
      '2026-03-29':{sleep:{minutes:421,quality:null}},
      '2026-03-30':{sleep:{minutes:20,quality:null}}
    }`);
    const view=ctx.sleepPanel('2026-03-29',true);
    assert.match(view,language==='de'?/Schlafqualität bewertet: 2\/4/:/Sleep quality rated: 2\/4/);
    assert.match(view,/5\/30/);
    assert.deepEqual([...view.matchAll(/data-rate-sleep="([^"]+)"/g)].map(m=>m[1]),['2026-03-29','2026-02-28']);
    assert.doesNotMatch(ctx.sleepPanel('2026-03-29'),/data-rate-sleep/);
    assert.equal(ctx.sleepRatings([{minutes:0,quality:null}]),'');
    assert.doesNotMatch(ctx.sleepRatings([{minutes:1,quality:1}]),/details/);
    run('DATA.profile.chronic_illness=false');
    assert.equal(ctx.sleepPanel('2026-03-29',true),'');
  }
});

test('sleep and check-in buttons keep the displayed entry or empty slot after silent refresh',()=>{
  for(const language of ['en','de']){
    const {ctx,run}=app(language),wake='2026-03-29',end='2026-04-04';
    const sleep={dataset:{sleep:wake},isConnected:true};
    const energy={isConnected:true,addEventListener(_,fn){this.onclick=fn}};
    const host={querySelectorAll:s=>s==='[data-sleep]'?[sleep]:[],
      querySelector:s=>s==='#editCheckIn'?energy:null};
    const opened=[],warnings=[];
    ctx.editSleep=(date,rating)=>opened.push(['sleep',date,!!rating]);
    ctx.editCheckIn=date=>opened.push(['energy',date]);
    ctx.showToast=text=>warnings.push(text);
    run("DATA.profile={chronic_illness:true}");
    const mount=()=>{
      ctx.mountSleep(host,end);
      run("trackingModules.find(m=>m.id==='energy').mount")(host,end);
    };
    const click=()=>{sleep.onclick();energy.onclick()};
    mount();
    run("DATA.days={'2026-03-29':{sleep:{minutes:421,quality:null}},'2026-04-04':{wellbeing:{fatigue:0}}}");
    click();
    mount();
    run("DATA.days['2026-03-29'].sleep.quality=4;DATA.days['2026-04-04'].wellbeing.fatigue=1");
    click();
    mount();
    run("DATA.days={}");
    click();
    assert.deepEqual(opened,[]);
    assert.equal(warnings.length,6);
    for(const text of warnings)assert.match(text,language==='de'?/geändert/:/changed/);
    mount();
    run("DATA.days['2026-03-29']={note:'unrelated'}");
    click();
    sleep.isConnected=energy.isConnected=false;
    click();
    assert.deepEqual(opened,[['sleep',wake,false],['energy',end]]);
  }
});

test('attack buttons bind the full start-date record, not another attack or a refreshed note',()=>{
  const {ctx,run}=app(),date='2026-03-29',opened=[],warnings=[];
  const row={dataset:{date,attack:'one'},isConnected:true};
  const add={dataset:{date,attack:''},isConnected:true};
  ctx.editAttack=(...args)=>opened.push(args);
  ctx.showToast=text=>warnings.push(text);
  run("DATA.profile={chronic_illness:true};DATA.settings.timezone='UTC'");
  const attacks=run("DATA.days['2026-03-29']={attacks:{one:{start:'23:55',triggers:'old'},two:{pain:0}}}").attacks;
  run("trackingModules.find(m=>m.id==='attacks').mount")({querySelectorAll:()=>[row,add]},'2026-03-30');
  attacks.one.triggers='new';
  row.onclick();
  delete attacks.one;
  row.onclick();
  assert.deepEqual(opened,[]);
  attacks.one={triggers:'old',start:'23:55'};
  attacks.two.pain=5;
  run("DATA.settings.timezone='Europe/Vienna'");
  row.onclick();
  add.onclick();
  assert.deepEqual(opened,[[date,'one']]);
  assert.equal(warnings.length,3);
  run("DATA.settings.timezone='UTC'");
  add.onclick();
  run("DATA.profile.chronic_illness=false");
  row.onclick();
  assert.deepEqual(opened,[[date,'one'],[date,'']]);
});

test('rating a night preserves the displayed duration and original wake date even on silent refresh',()=>{
  const {ctx,run}=app();
  const wake='2026-03-29',button={dataset:{rateSleep:wake},isConnected:true};
  run("DATA.profile={chronic_illness:true};DATA.days={'2026-03-29':{sleep:{minutes:421,quality:null}}}");
  const host=ctx.document.getElementById('drawerContent'),quality={value:'',focus(){}};
  ctx.document.getElementById('drawerBackdrop').setAttribute=()=>{};
  const form={elements:{quality},querySelector:()=>({})};
  host.querySelector=()=>form;
  const calls=[];
  ctx.presentDrawer=()=>{};
  ctx.showToast=()=>{};
  ctx.apiPost=(path,payload)=>{calls.push(JSON.parse(JSON.stringify({path,payload})));return new Promise(()=>{})};
  ctx.mountSleep({querySelectorAll:s=>s==='[data-rate-sleep]'?[button]:[],querySelector:()=>null},'2026-04-04');
  run("DATA.days['2026-03-29'].sleep={minutes:410,quality:null}");
  button.onclick();
  assert.equal(form.onsubmit,undefined);
  run("DATA.days['2026-03-29'].sleep={minutes:421,quality:null}");
  button.onclick();
  assert.doesNotMatch(host.innerHTML,/deleteSleep|name="hours"|name="minutes"/);
  assert.match(host.innerHTML,/7 h 01 min · The rating will be saved with this duration/);
  form.onsubmit({preventDefault(){}});
  assert.equal(calls.length,0);
  run("DATA.days['2026-03-29'].sleep={minutes:415,quality:1}");
  quality.value='4';
  form.onsubmit({preventDefault(){}});
  assert.deepEqual(calls,[{path:'/api/diary/sleep',payload:{date:wake,expected:{minutes:421,quality:null},value:{minutes:421,quality:4}}}]);
});

test('sleep pairs use reported minutes, wake dates and adjacent nutrition across DST',()=>{
  const {ctx,run}=app();
  const end='2026-03-29';
  assert.equal(ctx.sleepPanel(end),'');
  run("DATA.profile={chronic_illness:true};DATA.days={'2026-03-27':{sleep:{minutes:0,quality:null}},'2026-03-28':{meals:[{items:[{kcal:1700}]}]},'2026-03-29':{sleep:{minutes:430,quality:4},wellbeing:{fatigue:6},attacks:{a:{pain:7},b:{pain:4}}}}");
  assert.equal(ctx.sleepHistory(end).length,2);
  assert.match(ctx.sleepPanel(end,true),/3 h 35 min/);
  assert.equal(ctx.patternPairs(end,30,'sleep','migraine',0)[0].y,7);
  assert.equal(ctx.patternPairs(end,30,'sleep','fatigue',0)[0].y,6);
  assert.equal(ctx.patternPairs(end,30,'sleep','fatigue',1).length,0);
  const rows=ctx.patternPairs(end,30,'kcal','sleep',1);
  assert.equal(rows.length,1);
  assert.equal(rows[0].x,1700);
  assert.equal(rows[0].y,430);
  assert.equal(rows[0].source,'2026-03-28');
  assert.match(ctx.patternResult(end,30,'kcal','sleep',1),/7 h 10 min/);
  assert.equal(ctx.loggedAmount({sleep:{minutes:0}},'sleep'),0);
  assert.equal(ctx.loggedAmount({},'sleep'),null);
});

test('quality comparisons count rated wake dates only and display 1–5 on either axis',()=>{
  const {ctx,run}=app(),end='2026-03-29';
  run("DATA.profile={chronic_illness:true};DATA.days={'2026-03-27':{sleep:{minutes:0,quality:null},wellbeing:{fatigue:0}},'2026-03-28':{sleep:{minutes:480,quality:null},wellbeing:{fatigue:8},meals:[{items:[{kcal:1700}]}]},'2026-03-29':{sleep:{minutes:430,quality:4},wellbeing:{fatigue:6},attacks:{a:{pain:0}}}}");
  assert.equal(ctx.patternPairs(end,30,'sleep','fatigue',0).length,3);
  assert.equal(ctx.patternPairs(end,30,'sleepQuality','fatigue',0).length,1);
  assert.equal(ctx.patternPairs(end,30,'sleepQuality','migraine',0)[0].y,0);
  assert.equal(ctx.patternPairs(end,30,'sleepQuality','fatigue',1).length,0);
  assert.equal(ctx.patternPairs(end,30,'sleepQuality','sleep',0).length,0);
  const [pair]=ctx.patternPairs(end,30,'kcal','sleepQuality',1);
  assert.deepEqual({...pair},{date:end,source:'2026-03-28',x:1700,y:4});
  for(const [x,y,lag] of [['sleepQuality','fatigue',0],['kcal','sleepQuality',1]]){
    const result=ctx.patternResult(end,30,x,y,lag);
    assert.match(result,/4\/5/);
    assert.match(result,/Unrated nights/);
    assert.doesNotMatch(result,/4\/10|4 g</);
  }
  for(const quality of [0,6,true,2.5,null])assert.equal(ctx.loggedAmount({sleep:{minutes:60,quality}},'sleepQuality'),null);
});

test('skipped dose history and reviews keep the recorded zone without implying intake',()=>{
  for(const language of ['en','de']){
    const {ctx,run}=app(language),day='2026-03-29';
    const entry={name:'Trial',dose:'A',scheduled:'12:00',time:null,status:'skipped',
      effect:null,note:'private note',timezone:'Europe/Vienna'};
    run("DATA.settings.timezone='UTC';DATA.profile={chronic_illness:true};DATA.days="+
      JSON.stringify({[day]:{doses:{a:entry}}}));
    for(const text of [ctx.medicationPanel(day),ctx.medicationPanel(day,true),
        ctx.reportContent(day,30,false,false,true),ctx.vaultEntrySummary({field:'dose',value:{entry}})]){
      assert.match(text,language==='de'?/Ausgelassen · Geplant 12:00 \(Europe\/Vienna\)/:
        /Skipped · Planned 12:00 \(Europe\/Vienna\)/);
      assert.doesNotMatch(text,/Effect not recorded|Wirkung nicht erfasst|null \(/);
    }
    assert.doesNotMatch(ctx.reportContent(day,30),/Vienna|Trial/);
    assert.doesNotMatch(ctx.reportContent(day,30,false,false,true),/private note/);
    assert.notEqual(ctx.doseText(entry),ctx.doseText({...entry,timezone:'UTC'}));
    assert.match(ctx.doseText({...entry,scheduled:null}),/\(Europe\/Vienna\)$/);
    assert.equal(ctx.doseText({...entry,status:'taken',time:'12:15'}).split('Europe/Vienna').length,2);
  }
});

test('reported effects count taken records by exact name and dose, including unknowns',()=>{
  const {ctx}=app();
  const row=(effect,name='Demo',dose='A',status='taken')=>({entry:{name,dose,status,effect}});
  const rows=[row('helped'),row('none'),row('partial'),row('unsure'),row(null),row(null,'Demo','A','skipped'),
    row('helped','Demo','B'),row('none','demo'),row(null,'Demo · A','B'),row(null,'Demo','A · B')];
  const groups=ctx.reportedEffects(rows);
  assert.equal(groups.length,5);
  const {entries,...counts}=groups[0];
  assert.deepEqual(counts,{name:'Demo',dose:'A',helped:1,none:1,partial:1,unsure:1,missing:1});
  assert.deepEqual(Array.from(entries,e=>e.outcome),['helped','none','partial','unsure','missing']);
  assert.equal(groups[1].helped,1);
  assert.equal(groups[2].none,1);
  assert.equal(ctx.effectHistory([rows[5]]),'');
});

test('each medication summary lists just its counted times, without notes or controls',()=>{
  for(const language of ['en','de']){
    const {ctx}=app(language);
    const row=(time,effect,scheduled=null,dose='A',status='taken')=>({
      date:'2026-03-29',key:'private key',
      entry:{time,effect,scheduled,dose,status,name:'Demo',timezone:'Europe/Vienna',note:'private note'}
    });
    const rows=[row('14:20','none','13:30'),row('14:20',null),row('12:45','helped',null,'B'),
      row(null,null,'10:10','A','skipped')];
    const groups=ctx.reportedEffects(rows);
    assert.doesNotMatch(JSON.stringify(groups),/private|10:10/);
    const [a,b]=ctx.effectHistory(rows).split('<section>').slice(1);
    assert.equal(a.match(/2026-03-29 · 14:20/g).length,2);
    assert.equal(a.match(/Europe\/Vienna/g).length,2);
    assert.match(a,language==='de'?/Geplant 13:30\s+· Keine Besserung/:/Planned 13:30\s+· No relief/);
    assert.match(a,language==='de'?/Bei Bedarf\s+· Wirkung nicht erfasst/:/As needed\s+· Effect not recorded/);
    assert.doesNotMatch(a,/private|12:45|10:10|button|data-dose/);
    assert.match(b,/12:45/);
    assert.doesNotMatch(b,/14:20|13:30|private/);
  }
});

test('medication prompts keep the full schedule positions, including hidden and recorded siblings',()=>{
  for(const language of ['en','de']){
    const {ctx,run}=app(language),date='2026-03-29';
    const plan={name:'Trial',dose:'A',time:'09:00',start:date,end:null,weekdays:[7]};
    const plans={early:{...plan,time:'08:00',weekdays:[6]},a:plan,b:plan,c:plan};
    const saved={name:'Trial',dose:'A',status:'skipped',scheduled:'09:00',time:null,timezone:'UTC',effect:null,note:'private'};
    run('DATA.profile={chronic_illness:true};DATA.settings.timezone="UTC";DATA.medicationPlans='+JSON.stringify(plans)+
      ';DATA.days='+JSON.stringify({[date]:{doses:{a:saved}}}));
    const panel=ctx.medicationPanel(date),label=language==='de'?'Zeitplan ':'Schedule ';
    const buttons=attr=>[...panel.matchAll(new RegExp('<button [^>]*'+attr+'="([^"]+)"[^>]*>([\\s\\S]*?)</button>','g'))]
      .map(([,id,body])=>[id,body.match(/<bdi data-med-position>([^<]+)<\/bdi>/)?.[1]]);
    assert.deepEqual(buttons('data-med-plan'),[['early',label+1],['a',label+2],['b',label+3],['c',label+4]]);
    assert.deepEqual(buttons('data-dose'),[['b',label+3],['c',label+4],['a',undefined]]);
    assert.doesNotMatch(panel,/private/);
    assert.deepEqual(JSON.parse(run('JSON.stringify(DATA.medicationPlans)')),plans);
  }
});

test('medication entries counted use the same positions as the complete history for each date',()=>{
  for(const language of ['en','de']){
    const {ctx,run}=app(language),date='2026-03-29',prior='2026-03-28';
    const taken={name:'Trial',dose:'A',status:'taken',time:'09:05',scheduled:null,timezone:'UTC',effect:null,note:'private A'};
    const skipped={...taken,status:'skipped',time:null,scheduled:'13:00'};
    const doses={a:taken,b:{...taken,note:'private B'},c:skipped,d:{...taken,dose:'B',time:'10:00'}};
    const days={[date]:{doses},[prior]:{doses:{e:taken,f:taken}}};
    run('DATA.profile={chronic_illness:true};DATA.days='+JSON.stringify(days));
    const diary=ctx.medicationPanel(date),analysis=ctx.medicationPanel(date,true);
    const label=language==='de'?'Eintrag ':'Entry ';
    const positions=html=>[...html.matchAll(/<bdi data-med-position>([^<]+)<\/bdi>/g)].map(m=>m[1]);
    const [effects,history]=analysis.split('<summary>'+(language==='de'?'Verlauf ansehen':'Review history')+'</summary>');
    assert.deepEqual(positions(diary),[1,2,3,4].map(n=>label+n));
    assert.deepEqual(positions(history),[1,2,3,4,1,2].map(n=>label+n));
    assert.deepEqual(positions(effects),[2,3,4,1,2].map(n=>label+n));
    assert.deepEqual([...history.matchAll(/data-dose="([^"]+)"/g)].map(m=>m[1]),['c','d','a','b','e','f']);
    assert.doesNotMatch(diary+analysis,/private/);
    assert.doesNotMatch(ctx.reportContent(date,30,false,false,true),/data-med-position|private/);
    assert.deepEqual(JSON.parse(run('JSON.stringify(DATA.days)')),days);
  }
});

test('medication prompts, schedules, history and effects identify collapsed spaces without changing records',()=>{
  for(const language of ['en','de']){
    const {ctx,run}=app(language),day='2026-03-29';
    const plan={name:' Trial  <A>',dose:'1 unit  ',start:day,end:null,time:'12:00',weekdays:[7]};
    const record={name:plan.name,dose:plan.dose,status:'taken',scheduled:'12:00',time:'12:01',
      timezone:'UTC',effect:null,note:'private'};
    run('DATA.profile={chronic_illness:true};DATA.settings.timezone="UTC";DATA.medicationPlans='+JSON.stringify({a:plan}));
    const prompts=ctx.medicationPanel(day);
    run('DATA.days='+JSON.stringify({[day]:{doses:{a:record}}}));
    const diary=ctx.medicationPanel(day),analysis=ctx.medicationPanel(day,true);
    for(const html of [prompts,diary,analysis]){
      for(const cue of language==='de'?['Name · Leerzeichen: 1 am Anfang, 2 nach Wort 1','Dosis · Leerzeichen: 2 am Ende']:
        ['Name · Spaces: 1 at start, 2 after word 1','Dose · Spaces: 2 at end']){
        assert.equal(html.split(cue).length,3);
      }
      assert.doesNotMatch(html,/<A>|private/);
    }
    assert.equal(ctx.medicationSpacing({name:'Trial A',dose:'1 unit'}),'');
    assert.match(ctx.medicationSpacing({name:'A B   C  D',dose:'1'}),/3 (after word|nach Wort) 2, 2 (after word|nach Wort) 3/);
    assert.deepEqual(JSON.parse(run('JSON.stringify(DATA.days["2026-03-29"].doses.a)')),record);
  }
});

test('medication effects respect the selected 30 days and stay out of default reports',()=>{
  for(const language of ['en','de']){
    const {ctx,run}=app(language);
    const day='2026-03-29';
    const record={name:'Trial <tag>',dose:'A <unit>',status:'taken',time:'12:00',timezone:'UTC',
      scheduled:null,effect:'none',note:'private note'};
    const days=Object.fromEntries(['2026-02-27','2026-02-28',day,'2026-03-30'].map(date=>
      [date,{doses:{a:record}}]));
    days[day].doses.b={...record,scheduled:'11:50',effect:null};
    run('DATA.days='+JSON.stringify(days));
    assert.equal(ctx.medicationPanel(day,true),'');
    run('DATA.profile={chronic_illness:true}');
    const panel=ctx.medicationPanel(day,true);
    assert.match(panel,/class="effect-history"/);
    assert.match(panel,language==='de'?/Keine Besserung<\/dt><dd>2/:/No relief<\/dt><dd>2/);
    assert.match(panel,language==='de'?/Wirkung nicht erfasst<\/dt><dd>1/:/Effect not recorded<\/dt><dd>1/);
    assert.match(panel,/Trial &lt;tag&gt;/);
    assert.doesNotMatch(panel,/private note|<tag>|<unit>/);
    assert.doesNotMatch(ctx.medicationPanel(day),/effect-history/);
    assert.doesNotMatch(ctx.reportContent(day,30),/Trial|private note|effect-history/);
  }
});

test('encrypted logged meal corrections retain the original name unless renamed',()=>{
  const {ctx}=app();
  Object.assign(ctx,{crypto:require('node:crypto').webcrypto,TextEncoder});
  for(const name of ['  Oats\r\n& fruit ', 'A'.repeat(121), '\u0085Rice', 'Pear', 'A\nB']){
    const date='2026-03-29',meal={name,time:'08:15',items:[{name:'Oats'}]};
    const data={editMeals:true,days:[{date,originalMeals:[meal]}],pending:[]};
    const [choice]=ctx.mealCorrectionChoices(data);
    const draft=(text,time='09:17')=>ctx.mealCorrectionDraft(data,choice,text,time,[0]);
    const shown=name.replace(/[\r\n]/g,'');
    const row=draft(shown);
    assert.equal(ctx.correctedMeal(row).name,name);
    assert.equal(row.value.keepName,['Pear','A\nB'].includes(name)?undefined:true);
    assert.throws(()=>draft(shown,meal.time));
    assert.throws(()=>draft('B'.repeat(121)));
    assert.throws(()=>draft('🍎'.repeat(121)));
    const exact='🍎'.repeat(119)+'2';
    const boundary=draft('\u0085 '+exact+' \u001c');
    assert.equal(boundary.value.name,exact);
    assert.equal(boundary.value.keepName,undefined);
    assert.doesNotMatch(ctx.mealCorrectionForm([choice]),/maxlength/);
    const rename=draft(' \u0085 Lunch \u001c ');
    assert.throws(()=>draft('\u0085'));
    assert.equal(rename.value.name,'Lunch');
    assert.equal(rename.value.keepName,undefined);
  }
});

test('recurring names retain oversized edits and accept 120 Unicode points across schedule paths',()=>{
  for(const language of ['en','de']){
    const {ctx}=app(language);
    ctx.crypto=require('node:crypto').webcrypto;
    const data={zone:'UTC',scope:['routine'],pending:[],routines:{}};
    const name='🍎'.repeat(119)+'2',row={field:'meal',date:'2026-03-29',value:{
      name,time:'08:15',items:[{name:'Oats',kcal:100}]}};
    const create=value=>ctx.privatePlanDraft(data,row,value,'08:15',[7]);
    assert.equal(create(' '+name+' ').value.name,name);
    assert.doesNotMatch(ctx.privatePlanForm(row,3,data.zone),/maxlength/);
    assert.doesNotMatch(ctx.savedRoutineEditor(data),/maxlength/);
    const input={value:name,focus(){this.focused=true}},hint={};
    const check=ctx.wireMealTitle({querySelector:()=>hint},input,ctx.copy);
    for(const bad of ['A'.repeat(119)+' 2','🍎'.repeat(121)]){
      input.value=bad;
      input.focused=false;
      input.oninput();
      assert.equal(input.ariaInvalid,'true');
      assert.match(hint.textContent,/120/);
      assert.equal(check(input.value),false);
      assert.ok(input.focused);
      assert.equal(input.value,bad);
      assert.throws(()=>create(bad));
      input.value=name;
      input.oninput();
      assert.equal(input.ariaInvalid,'false');
      assert.equal(check(name),true);
      assert.ok(hint.hidden);
    }
  }
});

test('time-only routine edits preserve the exact saved name in both schedule editors',()=>{
  const {ctx,run,element}=app();
  ctx.crypto=require('node:crypto').webcrypto;
  const name='  Hot\r\nOats\n& <fruit>  ',key='a'.repeat(32);
  const plan={name,time:'08:15',weekdays:[7],items:[{name:'Oats',kcal:100}]};
  const data={zone:'UTC',through:'2026-03-29',scope:['routine'],routines:{[key]:plan},pending:[]};
  const rename=name=>ctx.privateRoutineChange(data,key,{name,time:'09:17',weekdays:[7],keep:[0]});
  assert.equal(rename('🍎'.repeat(120)).value.plan.name,'🍎'.repeat(120));
  assert.throws(()=>rename('🍎'.repeat(121)));
  run("DATA.settings.timezone='UTC';DATA.routines="+JSON.stringify(data.routines));
  const host=element('drawerContent'),saved=[];
  ctx.presentDrawer=()=>{};
  ctx.confirm=()=>true;
  ctx.apiPost=async(path,payload)=>saved.push(payload.value);
  element('drawerBackdrop').setAttribute=()=>{};
  for(const online of [true,false]){
    for(const [text,expected] of [['  HotOats& <fruit>  ',name],['  Cold oats  ','Cold oats']]){
      const title={value:text},fields={title,planName:title,key:{value:key},clock:{value:'09:17'}};
      const group={querySelectorAll:()=>[]};
      group.querySelector=s=>s==='[name=part]'?{checked:true,value:'0'}:s==='.routine-grams'?null:{};
      const form={elements:fields,querySelector:()=>({}),querySelectorAll:s=>s==='.routine-choice'?[group]:
        s.includes('weekday')?[{value:'7'}]:s.includes('part')||s.includes('keep')?[{value:'0'}]:[]};
      host.querySelector=()=>form;
      if(online)ctx.routineEditor(data.through,key);
      else ctx.wireSavedRoutine(form,data,row=>saved.push(row.value.plan));
      title.value='B'.repeat(121);
      title.focus=()=>{title.focused=true};
      form.onsubmit({preventDefault(){}});
      assert.ok(title.focused);
      assert.equal(saved.length,0);
      title.value=text;
      form.onsubmit({preventDefault(){}});
      const changed=saved.pop();
      assert.equal(changed.time,'09:17');
      assert.equal(changed.name,expected);
    }
  }
});

test('both signed-in schedule editors freeze the confirmed count before a queued save',async()=>{
  for(const medication of [true,false]){
    const {ctx,run,element}=app();
    ctx.crypto=require('node:crypto').webcrypto;
    const date='2026-03-29',name='Trial',time='09:17';
    const items=[{name:'Oats',kcal:100}];
    const plan={name,time,weekdays:[7],...(medication?{dose:'1 unit',start:date,end:null}:{items})};
    const data=run('DATA'),field=medication?'medicationPlans':'routines';
    data.profile={chronic_illness:true};
    data.settings.timezone='UTC';
    data.days[date]={meals:[{name,items}]};
    data[field]={one:plan};
    const fields={title:{},medicine:{value:name},clock:{value:time},dose:{value:plan.dose},
      start:{value:date},end:{value:''}};
    const error={},group={querySelectorAll:()=>[],querySelector:s=>
      s==='[name=part]'?{checked:true,value:'0'}:s==='.routine-grams'?null:{}};
    const form={elements:fields,querySelector:s=>s==='[role=alert]'?error:{},querySelectorAll:s=>
      s==='.routine-choice'?[group]:s.includes('weekday')?[{value:'7'}]:s.includes('part')?[{value:'0'}]:[]};
    element('drawerContent').querySelector=()=>form;
    element('drawerBackdrop').setAttribute=()=>{};
    ctx.presentDrawer=()=>{};
    const calls=[];
    let accept=false,release;
    ctx.confirm=()=>accept;
    ctx.fetch=async(path,options)=>{
      calls.push([path,JSON.parse(options.body)]);
      return path==='/api/diary/sync'?{status:200,json:async()=>({generation:'fixture'})}:
        {status:409,json:async()=>({error:'schedule count changed'})};
    };
    if(medication)ctx.editMedication(date,null,true);
    else ctx.routineEditor(date);
    fields.title.value=name;
    const submit=()=>form.onsubmit({preventDefault(){}});
    submit();
    await run('writeQueue');
    assert.deepEqual(calls,[]);
    assert.ok(!form.inert);
    accept=true;
    ctx.held=new Promise(resolve=>{release=resolve});
    run('writeQueue=held');
    submit();
    assert.ok(form.inert);
    data[field].two=plan;
    release();
    await run('writeQueue');
    await new Promise(resolve=>setImmediate(resolve)); // editor catch/finally after the cross-realm queue
    assert.equal(calls.length,2);
    assert.deepEqual(calls[0],['/api/diary/sync',{start:true}]);
    const [path,change]=calls[1];
    assert.equal(path,medication?'/api/medication-plans':'/api/routines');
    assert.equal(change.copies,1);
    assert.deepEqual(change.value,plan);
    assert.match(error.textContent,/number of matching schedules changed/);
    assert.ok(!form.inert);
  }
});

test('signed-in schedule editors keep the time zone displayed on opening',async()=>{
  for(const medication of [true,false]){
    const {ctx,run,element}=app(medication?'de':'en');
    const entry={name:'Trial',time:'09:00',weekdays:[4],...(medication?
      {dose:'1 unit',start:'2026-01-01',end:null}:{items:[{name:'Pear',kcal:35}]})};
    run("DATA.profile={chronic_illness:true};DATA.settings.timezone='Europe/Vienna';DATA."+
      (medication?'medicationPlans':'routines')+'={a:'+JSON.stringify(entry)+'}');
    const host=element('drawerContent'),remove={},alert={};
    const form={elements:{title:{}},querySelectorAll:()=>[],querySelector:s=>
      s.startsWith('#remove')?remove:s==='[role=alert]'?alert:{}};
    host.querySelector=s=>s==='form'?form:form.querySelector(s);
    element('drawerBackdrop').setAttribute=()=>{};
    ctx.presentDrawer=()=>{};
    ctx.confirm=()=>true;
    const calls=[];
    ctx.apiPost=async(path,payload)=>{
      calls.push([path,payload.timezone,payload.value]);
      throw Object.assign(Error('diary time zone changed'),{status:409});
    };
    if(medication)ctx.editMedication('2026-01-01','a',true);
    else ctx.routineEditor('2026-01-01','a');
    assert.match(host.innerHTML,/Europe\/Vienna/);
    run("DATA.settings.timezone='UTC'");
    remove.onclick();
    await new Promise(resolve=>setImmediate(resolve));
    assert.deepEqual(calls,[[medication?'/api/medication-plans':'/api/routines','Europe/Vienna',null]]);
    assert.match(alert.textContent,medication?/Zeitzone geändert/:/time zone changed/);
    assert.equal(form.inert,false);
  }
});

test('medication prompts and schedules keep the reviewed plan, zone and empty dose slot',()=>{
  for(const language of ['de','en']){
    const {ctx,run}=app(language),opened=[],warnings=[];
    run("DATA.profile={chronic_illness:true};DATA.settings.timezone='UTC';DATA.medicationPlans={a:{dose:'A'}};DATA.days[current]={doses:{}}");
    const date=run('current');
    const prompt={isConnected:true,dataset:{date,dose:'a'}},plan={isConnected:true,dataset:{medPlan:'a'}};
    const position=language==='de'?'Zeitplan 3':'Schedule 3';
    prompt.querySelector=plan.querySelector=()=>({textContent:position});
    ctx.editMedication=(...args)=>opened.push(args);
    ctx.showToast=message=>warnings.push(message);
    ctx.mountMedication({querySelector:()=>null,querySelectorAll:s=>s==='[data-dose]'?[prompt]:[plan]},date);
    run("DATA.medicationPlans.a.dose='B'");
    prompt.onclick();plan.onclick();
    run("DATA.medicationPlans.a={dose:'A'};DATA.settings.timezone='Europe/Vienna'");
    prompt.onclick();plan.onclick();
    run("DATA.settings.timezone='UTC';DATA.days[current].doses.a={status:'skipped'}");
    prompt.onclick();plan.onclick();
    assert.deepEqual(opened,[[date,'a',true,position]]);
    assert.equal(warnings.length,5);
    for(const message of warnings)assert.match(message,language==='de'?/Neu laden/:/Reload/);
    run('delete DATA.days[current].doses.a');
    prompt.onclick();
    assert.deepEqual(opened[1],[date,'a',false,position]);
  }
});

test('medication history cannot become a creation prompt after a silent refresh',()=>{
  const {ctx,run}=app(),opened=[],warnings=[];
  run("DATA.profile={chronic_illness:true};DATA.days['2026-03-29']={doses:{a:{note:'original',status:'taken'}}}");
  const row={isConnected:true,dataset:{date:'2026-03-29',dose:'a'},querySelector:()=>({textContent:'Entry 2'})};
  ctx.editMedication=(...args)=>opened.push(args);
  ctx.showToast=message=>warnings.push(message);
  ctx.mountMedication({querySelector:()=>null,querySelectorAll:s=>s==='[data-dose]'?[row]:[]},'2026-04-04');
  run("DATA.settings.timezone='UTC';DATA.medicationPlans={a:{dose:'new'}};DATA.days['2026-03-29'].doses.a={status:'taken',note:'original'}");
  row.onclick();
  run("DATA.days['2026-03-29'].doses.a.note='changed'");
  row.onclick();
  run("delete DATA.days['2026-03-29'].doses.a");
  row.onclick();
  row.isConnected=false;
  row.onclick();
  assert.deepEqual(opened,[['2026-03-29','a',false,'Entry 2']]);
  assert.equal(warnings.length,2);
});

test('schedule comparisons identify spacing on the correct side and only for differing fields',()=>{
  for(const language of ['en','de']){
    const {ctx,run}=app(language),date='2026-03-29';
    const entry={name:'<A> ',dose:' 1 unit',scheduled:'08:00',timezone:'UTC',status:'skipped'};
    const plan={name:'<A>  ',dose:'1  unit',start:date,end:null,weekdays:[7],time:'09:00'};
    ctx.plan=plan;
    run("DATA.settings.timezone='Europe/Vienna';DATA.medicationPlans={a:plan}");
    const compare=()=>ctx.doseScheduleComparison({date,key:'a',entry});
    const hints=()=>Array.from(compare().matchAll(/<bdi>(.*?)<\/bdi><small>(.*?)<\/small>/g),m=>m.slice(1));
    assert.deepEqual(hints(),language==='en'?[
      ['&lt;A&gt; ','Name · Spaces: 1 at end'],['&lt;A&gt;  ','Name · Spaces: 2 at end'],
      [' 1 unit','Dose · Spaces: 1 at start'],['1  unit','Dose · Spaces: 2 after word 1']
    ]:[
      ['&lt;A&gt; ','Name · Leerzeichen: 1 am Ende'],['&lt;A&gt;  ','Name · Leerzeichen: 2 am Ende'],
      [' 1 unit','Dosis · Leerzeichen: 1 am Anfang'],['1  unit','Dosis · Leerzeichen: 2 nach Wort 1']
    ]);
    plan.name=entry.name;
    assert.equal(hints().length,2);
    plan.dose=entry.dose;
    assert.deepEqual(hints(),[]);
    assert.match(compare(),/09:00[\s\S]*Europe\/Vienna/);
  }
});

test('Diary compares only applicable linked schedules, without another dose prompt or changing history',()=>{
  for(const language of ['de','en']){
    const {ctx,run}=app(language);
    const date='2026-03-29';
    const plan={name:'Sample',dose:'1 unit',time:'08:00',start:date,end:date,weekdays:[7]};
    const entry={name:'Sample',dose:'1 unit',scheduled:'08:00',time:'08:47',timezone:'UTC',
      status:'taken',effect:'helped',note:'private'};
    ctx.plan=plan;ctx.entry=entry;
    run("DATA.profile={chronic_illness:true};DATA.settings.timezone='UTC';DATA.medicationPlans={a:plan};DATA.days['2026-03-29']={doses:{a:entry}}");
    const panel=()=>ctx.medicationPanel(date);
    const compare=()=>ctx.doseScheduleComparison({date,key:'a',entry});
    assert.equal(compare(),''); // Actual time need not match planned time.
    for(const [key,value] of [['time','13:00'],['dose','1  unit'],['name','<Second>']]){
      const original=plan[key];plan[key]=value;
      assert.match(compare(),language==='de'?/weicht vom Zeitplan ab/:/differs from schedule/);
      assert.ok(compare().includes(key==='name'?'&lt;Second&gt;':value));
      assert.doesNotMatch(compare(),/08:47|private|<Second>/);
      assert.equal((panel().match(/data-dose=/g)||[]).length,1);
      assert.doesNotMatch(ctx.medicationPanel(date,true),/dose-comparison|13:00|Second/);
      plan[key]=original;
    }
    Object.assign(entry,{status:'skipped',effect:null,time:null});
    run("DATA.settings.timezone='Europe/Vienna'");
    assert.match(compare(),/UTC[\s\S]*Europe\/Vienna/);
    assert.doesNotMatch(ctx.reportContent(date,30,false,false,true),/Europe\/Vienna|private/);
    plan.weekdays=[1];assert.equal(compare(),'');
    plan.weekdays=[7];plan.start='2026-03-30';assert.equal(compare(),'');
    plan.start=date;entry.scheduled=null;assert.equal(compare(),'');
    entry.scheduled='08:00';run('DATA.medicationPlans={b:plan}');assert.equal(compare(),'');
    run('DATA.profile.chronic_illness=false');assert.equal(panel(),'');
  }
});

test('medication schedule is not an intake; history and report are independently gated',()=>{
  const {ctx,run}=app();
  const date='2026-03-29';
  run("DATA.medicationPlans={a:{name:'<Plan>',dose:'1 unit',weekdays:[7],start:'2026-03-29',end:'2026-03-29',time:'09:00'}}");
  assert.equal(ctx.medicationPanel(date),'');
  run('DATA.profile={chronic_illness:true}');
  assert.match(ctx.medicationPanel(date),/Not recorded/);
  assert.doesNotMatch(ctx.medicationPanel('2026-04-05'),/data-dose=/);
  assert.equal(ctx.medicationHistory(date,30).length,0);
  run("DATA.days['2026-03-29']={doses:{a:{name:'<Record>',dose:'2 units',scheduled:'09:00',time:'09:15',timezone:'UTC',status:'taken',effect:'helped',note:'private'}}}");
  assert.doesNotMatch(ctx.medicationPanel(date),/Not recorded/);
  assert.match(ctx.medicationPanel(date,true),/Taken: 1/);
  assert.equal(ctx.medicationHistory('2026-04-28',30).length,0);
  assert.doesNotMatch(ctx.reportContent(date,30,true,true),/Record|private/);
  const printed=ctx.reportContent(date,30,false,false,true);
  assert.match(printed,/&lt;Record&gt; · 2 units · Taken · 09:15 .*Helped/);
  assert.doesNotMatch(printed,/private|&lt;Plan&gt;/);
});

test('micronutrient targets require every portion, not just one reported amount',()=>{
  for(const language of ['en','de']){
    const {ctx}=app(language);
    const items=[{iron_mg:0.02,sodium_mg:400,fiber:0,sugars:0},{sugars:0,fiber:null}];
    const day={meals:[{items}]};
    const goals={iron_mg:12,sodium_mg:2000,fiber:30,sugars:50};
    const row=key=>ctx.dailySummary(day,ctx.dayTotals(day),goals)
      .split('data-nutrient="'+key+'">')[1].split('</div>')[0];
    const partial=language==='en'?'Partial':'Teilwert';
    assert.ok(row('iron_mg').includes(language==='en'?'0.02 mg':'0,02 mg'));
    assert.match(row('sodium_mg'),/400 mg/);
    assert.match(row('fiber'),/<b>0 g<\/b>/);
    for(const key of ['iron_mg','sodium_mg','fiber']){
      assert.ok(row(key).includes(partial+' · 1/2'));
      assert.doesNotMatch(row(key),/micro-track|<\/b> \/ /);
    }
    assert.match(row('sugars'),/width:0%/);
    assert.match(row('sugars'),/<b>0 g<\/b> \/ 50 g/);
    assert.match(row('vitamin_d_ug'),/micro-value">—/);
    assert.doesNotMatch(row('vitamin_d_ug'),/micro-track/);
    items[1].sodium_mg='100';
    assert.match(row('sodium_mg'),/width:25%/);
    day.meals.push({items:[]});
    assert.ok(row('sodium_mg').includes(partial));
    assert.doesNotMatch(row('sodium_mg'),/micro-track|2\/3/);
    day.meals=[];
    assert.match(row('fiber'),/micro-value">—/);
  }
});

test('rolling windows count complete nutrients separately, never meals after the selected date',()=>{
  for(const language of ['en','de']){
    const {ctx,run}=app(language);
    run(`current='2026-03-29'; DATA.targets={kcal:2000,protein:100};
      DATA.days={
        '2026-03-30':{meals:[{items:[{kcal:9000,protein:999}]}]},
        '2026-03-29':{meals:[{items:[{kcal:2000,fat:0}]}],water:0},
        '2026-03-28':{meals:[{items:[{kcal:500,protein:40},{protein:60}]}]},
        '2026-03-27':{meals:[{items:[]},{items:[{kcal:1200,protein:500}]}]},
        '2026-03-26':{water:250},
        '2026-03-22':{meals:[{items:[{kcal:0,protein:0}]}],water:750}
      }`);
    const stats=ctx.windowStats(7);
    assert.deepEqual({...stats.counts},{kcal:1,protein:1,carbs:0,fat:1,water:1});
    assert.deepEqual([stats.kcal,stats.protein,stats.carbs,stats.fat,stats.water],[2000,100,null,0,250]);
    const month=ctx.windowStats(30);
    assert.deepEqual([month.kcal,month.protein,month.water],[1000,50,500]);
    const week=ctx.weekSummary();
    assert.doesNotMatch(week,/999|9000/);
    assert.match(week,/2\/4/);
    assert.equal(week.match(/50%/g).length,2);
    assert.match(ctx.statsPanel(),/data-stat="7-carbs">—/);
  }
});

test('trend omits incomplete bars and breaks the protein line without dropping measured zeros',()=>{
  const {ctx,run}=app();
  run(`for(const [i,item] of [{kcal:0,protein:0},{protein:2},{kcal:5},{protein:3},{}].entries())
    DATA.days['2026-03-'+(25+i)]={meals:[{items:[item]}]}`);
  const chart=()=>ctx.trendSvg(ctx.trendData('2026-03-29'),{kcal:100,protein:10});
  const svg=chart();
  assert.equal(svg.match(/class="kcal-bar"/g).length,2);
  assert.equal(svg.match(/class="line-dot"/g).length,3);
  assert.equal(svg.match(/class="protein-line"/g).length,1);
  assert.equal(svg.match(/tabindex="0"/g).length,5);
  assert.match(svg,/data-tip="2026-03-25\|0\|0"/);
  assert.match(svg,/data-tip="2026-03-26\|—\|2"/);
  assert.match(svg,/data-tip="2026-03-27\|5\|—"/);
  assert.doesNotMatch(svg,/NaN|undefined/);
  run("current='2026-03-29';DATA.days={'2026-03-29':{meals:[{items:[{}]}]}}");
  assert.doesNotMatch(chart(),/kcal-bar|line-dot/);
  assert.doesNotMatch(ctx.weekSummary(),/NaN|>0%|undefined/);
});

test('plate and recurring meal review withhold only incomplete totals',()=>{
  for(const language of ['en','de']){
    const {ctx,run}=app(language);
    const items=[{name:'One',kcal:210,protein:0.03,carbs:15,fat:0},{name:'Two',carbs:12,fat:0}];
    const incomplete=language==='en'?'Calories incomplete':'Kalorien unvollständig';
    assert.equal(ctx.reviewEnergy(items),incomplete);
    assert.deepEqual({...ctx.reviewMacros(items)},{kcal:'—',protein:'—',carbs:'27',fat:'0'});
    const day={meals:[{name:'Lunch',items}]};
    const goals={kcal:2000,protein:100,carbs:250,fat:70};
    const summary=()=>ctx.dailySummary(day,ctx.dayTotals(day),goals);
    assert.match(summary(),/class="energy-amount">—/);
    assert.doesNotMatch(summary(),/kcal (left|übrig)|1[.,]790|210 kcal/);
    assert.match(summary(),/27 <small>/);
    assert.match(summary(),/0 <small>\/ 70 g/);
    assert.match(summary(),/Missing values|Fehlende Angaben/);
    assert.match(ctx.foodDetail(day),/class="daytotal".*?class="num">—<\/td>/);
    run('DATA.routines={first:{name:"Lunch",weekdays:[7],time:"12:00",items:'+JSON.stringify(items)+'}}');
    assert.ok(ctx.routinePanel('2026-03-29').includes(incomplete));
    for(const kcal of [null,'',NaN,Infinity,-1]){
      items[1].kcal=kcal;
      assert.equal(ctx.reviewEnergy(items),incomplete);
    }
    items[1].kcal=0;
    assert.match(summary(),/kcal (left|übrig)/);
    assert.match(summary(),/class="energy-amount">210 /);
    day.meals.push({items:[]});
    assert.match(summary(),/class="energy-amount">—/);
    assert.equal(ctx.reviewEnergy(items),'210 kcal');
    assert.equal(ctx.reviewEnergy([items[1]]),'0 kcal');
    assert.equal(ctx.reviewMacros([items[0]]).protein,language==='de'?'0,03':'0.03');
    assert.equal(ctx.reviewEnergy([{kcal:'12.5'},{kcal:0.5}]),'13 kcal');
  }
});

test('recurring meal controls identify the displayed schedule and its saved products',()=>{
  for(const language of ['en','de']){
    const {ctx,run}=app(language);
    const plan=(code,weekdays)=>({name:'Lunch',time:'12:00',weekdays,
      items:[ctx.localFoodPortion(austria.products[code],100)]});
    const first=plan('4002566010260',[7]),second=plan('4005096027012',[7]);
    const other=plan('4005096027012',[1]);
    other.items[0].brand='<brand>';
    other.items[0].notes='private note';
    run('DATA.routines='+JSON.stringify({other,first,second}));
    const html=ctx.routinePanel('2026-03-29');
    for(const n of [1,2,3]){
      assert.equal(html.split('id="routineHeading'+n+'"').length,2);
      assert.ok(html.includes('aria-labelledby="routineEdit'+n+' routineHeading'+n+'"'));
      assert.equal(html.includes('aria-labelledby="routineLog'+n+' routineHeading'+n+'"'),n!==3);
    }
    assert.match(html,/Halloumi · Sirtakis · 4002566010260 · 100 g/);
    assert.match(html,/Halloumi · Greco · 4005096027012 · 100 g/);
    assert.match(html,/&lt;brand&gt;/);
    assert.doesNotMatch(html,/<brand>|private note/);
    assert.equal(ctx.routinePortionLabel({name:'Apple',qty:'75 g'}),'Apple · 75 g');
  }
});

test('expanded schedules and Favorites show corrections even when grams and calories match',()=>{
  for(const language of ['en','de']){
    const {ctx,run}=app(language),de=language==='de',date='2026-03-29';
    const part={name:'Oats <X>',qty:'75 g',kcal:156,protein:7.25,carbs:0,per100:{protein:12,fat:10}};
    const plan={name:'Breakfast',time:'08:30',weekdays:[7],items:[part]};
    const changed={...plan,items:[{...part,protein:'7.375',override:true,notes:'private note'}]};
    const recorded=ctx.routineMeal('third',changed);
    run('DATA.routines='+JSON.stringify({first:plan,second:changed,third:plan}));
    run('DATA.favorites='+JSON.stringify([plan,changed]));
    run('DATA.days='+JSON.stringify({[date]:{meals:[recorded]}}));
    const snapshot=run('JSON.stringify(DATA)');
    const first=de?'Eiweiß 7,25 g':'Protein 7.25 g',second=de?'Eiweiß 7,375 g':'Protein 7.375 g';
    const macros=de?'Kohlenhydrate 0 g · Fett —':'Carbs 0 g · Fat —';
    const marker=de?'manuell angepasst':'hand-adjusted';
    for(const [html,order] of [[ctx.routinePanel(date),[first,second,second,first]],[ctx.favoritesPanel(),[first,second]]]){
      const rows=Array.from(html.matchAll(/<li>(.*?)<\/li>/gs),m=>m[1]);
      assert.equal(rows.length,order.length);
      rows.forEach((text,i)=>{
        assert.match(text,/Oats &lt;X&gt; · 75 g/);
        assert.ok(text.includes('156 kcal · '+order[i]+' · '+macros),text);
        assert.equal(text.includes(marker),order[i]===second);
      });
      assert.doesNotMatch(html,/private note|<X>/);
    }
    assert.equal(run('JSON.stringify(DATA)'),snapshot);
  }
});

test('routine editor updates the selected portion macros and restores the original preview when excluded',()=>{
  for(const language of ['en','de']){
    const {ctx,run,element}=app(language),de=language==='de';
    const item={name:'Milk',qty:'100 g',kcal:60,protein:4,fat:2,per100:{kcal:60,protein:4,fat:2}};
    const plan={name:'Breakfast',time:'08:30',weekdays:[7],items:[item]};
    run('DATA.routines='+JSON.stringify({a:plan}));
    const box={checked:true,value:'0'},grams={dataset:{resize:'0'},valueAsNumber:100},amounts={};
    const nodes={'[name=part]':box,'.routine-grams':{querySelectorAll:()=>[grams]},'[data-amounts]':amounts};
    const group={querySelector:s=>nodes[s]||{},querySelectorAll:()=>[grams]};
    const form={elements:{title:{}},querySelector:()=>({}),querySelectorAll:s=>
      s==='.routine-choice'?[group]:s.includes('part')&&box.checked?[box]:[]};
    element('drawerContent').querySelector=()=>form;
    element('drawerBackdrop').setAttribute=()=>{};
    ctx.presentDrawer=()=>{};
    ctx.routineEditor('2026-03-29','a');
    const original=amounts.textContent;
    assert.ok(original.includes(de?'Eiweiß 4 g':'Protein 4 g'));
    grams.valueAsNumber=62.5;
    group.oninput();
    assert.ok(amounts.textContent.includes(de?'37,5 kcal · Eiweiß 2,5 g':'37.5 kcal · Protein 2.5 g'));
    grams.valueAsNumber=NaN;
    group.oninput();
    assert.equal(amounts.textContent,de?'Portionsgewichte prüfen.':'Check the portion weights.');
    box.checked=false;
    group.oninput();
    assert.ok(grams.disabled);
    assert.equal(amounts.textContent,original);
    assert.deepEqual(structuredClone(run('DATA.routines.a')),plan);
  }
});

test('expanded routine compares recorded portions by ID without revealing notes or logging again',()=>{
  for(const language of ['en','de']){
    const {ctx,run}=app(language),date='2026-03-29';
    const plan={name:'Breakfast',time:'08:30',weekdays:[7],items:[{name:'Oats',qty:'150 g',kcal:450}]};
    const saved=ctx.routineMeal('first',plan);
    const old={...saved,name:'Old <bowl>',time:'07:10',notes:'private note',
      items:[{name:'Oats',brand:'<brand>',qty:'75 g',kcal:'225'},{name:'Water',kcal:0},{name:'Tea'}]};
    const panel=(meals,weekdays=[7])=>{
      run('DATA.routines='+JSON.stringify({first:{...plan,weekdays}}));
      run('DATA.days='+JSON.stringify({[date]:{meals}}));
      return ctx.routinePanel(date).replaceAll(/<\/?bdi>/g,'');
    };
    const other={...old,routineId:'second',time:'05:15'};
    const html=panel([other,old]);
    assert.match(html,/data-log-routine="first" disabled/);
    assert.match(html,/07:10 · Old &lt;bowl&gt;.*?\s*<ul>.*&lt;brand&gt; · 75 g · 225 kcal/);
    assert.match(html,/Water · 0 kcal.*Tea · — kcal/);
    assert.match(html,language==='de'?/Aktueller Zeitplan.*08:30/s:/Current schedule.*08:30/s);
    assert.match(html,/150 g · 450 kcal/);
    assert.doesNotMatch(html,/private note|05:15|<brand>|<bowl>/);
    assert.doesNotMatch(panel([saved]),/routine-versions/);
    assert.doesNotMatch(panel([other]),/routine-versions|disabled/);
    assert.equal(panel([old,old]).split('75 g · 225 kcal').length-1,2);
    assert.match(panel([old],[1]),/routine-versions/);
    assert.doesNotMatch(panel([old],[1]),/data-log-routine/);
  }
});

test('recurring meal actions reject stale portions, removal and zone changes before logging or editing',async()=>{
  for(const language of ['en','de'])for(const change of [
    'DATA.routines.a.items[0].kcal=0','delete DATA.routines.a',"DATA.settings.timezone='UTC'"
  ]){
    const {ctx,run,pending}=offlineApp(language),warnings=[],opened=[];
    run("DATA.settings.timezone='Europe/Vienna';DATA.routines={a:{name:'Oats',time:'07:00',items:[{name:'Oats'}],weekdays:[4]}}");
    const edit={dataset:{editRoutine:'a'},isConnected:true},log={dataset:{logRoutine:'a'},isConnected:true};
    ctx.showToast=t=>warnings.push(t);
    ctx.routineEditor=(...args)=>opened.push(args);
    ctx.mountRoutines({querySelector:()=>null,querySelectorAll:s=>s==='[data-edit-routine]'?[edit]:[log]},'2026-01-01');
    run(change);
    edit.onclick();
    await log.onclick();
    assert.deepEqual(opened,[]);
    assert.deepEqual(pending(),[]);
    assert.equal(warnings.length,2);
    for(const text of warnings)assert.match(text,language==='de'?/Neu laden/:/Reload/);
  }
});

test('direct recurring Log sends the reviewed schedule and zone without stale append fallback',async()=>{
  for(const language of ['en','de']){
    const {ctx,run}=app(language),warnings=[],sent=[];
    const plan={name:'Oats',time:'07:00',items:[{name:'Oats',qty:'75 g'}],weekdays:[4]};
    run("DATA.settings.timezone='Europe/Vienna';DATA.routines={a:"+JSON.stringify(plan)+"}");
    const edit={dataset:{editRoutine:'a'}},log={dataset:{logRoutine:'a'},isConnected:true};
    ctx.mountRoutines({querySelector:()=>null,querySelectorAll:s=>s==='[data-edit-routine]'?[edit]:[log]},'2026-01-01');
    ctx.showToast=t=>warnings.push(t);
    const fetch=ctx.fetch;
    ctx.fetch=async(path,options)=>{
      if(path!=='/api/meals')return fetch(path,options);
      sent.push(JSON.parse(options.body));
      return {ok:false,status:409,json:async()=>({error:'routine occurrence changed'})};
    };
    await log.onclick();
    assert.deepEqual(sent,[{action:'logRoutine',generation:'fixture',date:'2026-01-01',
      id:'a',expected:plan,timezone:'Europe/Vienna'}]);
    assert.match(warnings[0],language==='de'?/Neu laden/:/Reload/);
    assert.equal(log.disabled,false);
    assert.equal(run('DATA.days[current]'),undefined);
  }
});

test('recurring Log checks the loaded occurrence after queued writes without retargeting the date',async()=>{
  const {ctx,run,pending}=offlineApp();
  run("DATA.routines={a:{name:'Oats',time:'07:00',items:[{name:'Oats'}],weekdays:[4]}}");
  const edit={dataset:{editRoutine:'a'},isConnected:true},log={dataset:{logRoutine:'a'},isConnected:true};
  ctx.mountRoutines({querySelector:()=>null,querySelectorAll:s=>s==='[data-edit-routine]'?[edit]:[log]},'2026-01-01');
  run("writeQueue=Promise.resolve().then(()=>{DATA.days[current]={meals:[routineMeal('a',DATA.routines.a)]}})");
  await log.onclick();
  assert.deepEqual(pending(),[]);
  assert.equal(run('DATA.days[current].meals.length'),1);
  run("DATA.days[current].meals=[];current='2026-01-02';DATA.routines=structuredClone(DATA.routines)");
  await Promise.all([log.onclick(),log.onclick()]);
  assert.deepEqual(pending().map(op=>[op.date,op.value.name]),[['2026-01-01','Oats']]);
  assert.equal(pending()[0].expected,null);
  assert.equal(pending()[0].field,'meal');
  assert.equal(pending()[0].value.routineId,'a');
  assert.equal(pending()[0].value.weekdays,undefined);
});

test('weekly schedules use the selected calendar date and clone exact portions',()=>{
  const {ctx,run}=app('de');
  run("DATA.routines={first:{name:'<Brot>',time:'08:15',weekdays:[7],items:[{name:'Brot',qty:'100 g',per100:{kcal:200}}]}}");
  assert.equal(ctx.routineWeekday('2026-03-29'),7);
  assert.match(ctx.routinePanel('2026-03-29'),/data-log-routine="first"/);
  assert.doesNotMatch(ctx.routinePanel('2026-03-30'),/data-log-routine=/);
  assert.match(ctx.routinePanel('2026-03-30'),/Andere Wochentage/);
  assert.match(ctx.routinePanel('2026-03-29'),/&lt;Brot&gt;/);
  const meal=ctx.routineMeal('first',run('DATA.routines.first'));
  assert.deepEqual(Object.keys(meal),['name','time','source','routineId','items']);
  meal.items[0].per100.kcal=0;
  assert.equal(run('DATA.routines.first.items[0].per100.kcal'),200);
  run("DATA.days['2026-03-29']={meals:[{routineId:'first'}]}");
  assert.match(ctx.routinePanel('2026-03-29'),/data-log-routine="first" disabled/);
});

test('daily symptoms are separately opted in and distinguish blank, zero and no',()=>{
  const {ctx}=app('en');
  ctx.crypto=require('node:crypto').webcrypto;
  const date='2026-03-29',symptoms={pain:0,nausea:false,extra:'omit'};
  const source={days:{[date]:{symptoms}},profile:{chronic_illness:true}};
  const save=()=>ctx.vaultSnapshot(source,date,['dailySymptoms']);
  const data=save();
  assert.doesNotMatch(JSON.stringify(data),/omit/);
  assert.equal(ctx.vaultSnapshot(source,date).days.length,0);
  source.profile.chronic_illness=false;
  assert.equal(save().days.length,0);
  const fields={date:{value:date},kind:{value:'dailySymptoms'},dailyPain:{value:''}};
  for(const key of Object.keys(ctx.vaultSymptomFlags()))fields['flag_'+key]={value:''};
  assert.throws(()=>ctx.newVaultEntry(fields,data));
  fields.dailyPain={value:'0',valueAsNumber:0};
  fields.flag_dizziness.value='no';
  fields.flag_nausea.value='yes';
  const row=ctx.newVaultEntry(fields,data);
  assert.deepEqual({...row.expected},{pain:0,nausea:false});
  assert.deepEqual({...row.value},{pain:0,dizziness:false,nausea:true});
  assert.match(ctx.vaultEntrySummary(row),/Pain: 0.*Fatigue: —.*Nausea: Yes.*Dizziness: No/);
  fields.dailyPain.valueAsNumber=11;
  assert.throws(()=>ctx.newVaultEntry(fields,data));
});

test('private attacks preserve start date, original comparison, timezone and missing values',()=>{
  const {ctx}=app('de');
  ctx.crypto=require('node:crypto').webcrypto;
  const date='2026-03-28',key='c'.repeat(32),timezone='Europe/Vienna';
  const prior={start:'22:30',end:null,timezone,pain:null,aura:null,triggers:'<private>',medication:''};
  const source={days:{[date]:{attacks:{[key]:prior}}},profile:{chronic_illness:true}};
  const copy=()=>ctx.vaultSnapshot(source,date,['attack']);
  assert.ok(!JSON.stringify(ctx.vaultSnapshot(source,date)).includes('private'));
  const data={...copy(),zone:'UTC'};
  source.profile.chronic_illness=false;
  assert.ok(!JSON.stringify(copy()).includes('private'));
  const f=Object.fromEntries(Object.entries({date,start:'22:30',end:'2026-03-29T02:30',attackChoice:key,
    pain:'',aura:'',triggers:'<private>',medication:''}).map(([k,value])=>[k,{value}]));
  const add=original=>ctx.newVaultAttack(f,data,original);
  assert.throws(()=>add());
  f.end.value='2026-03-29T03:30';
  const row=add();
  assert.equal(row.value.entry.timezone,timezone);
  assert.equal(row.value.entry.pain,null);
  assert.equal(row.value.entry.aura,null);
  data.days=[];
  f.pain.value='0';
  f.aura.value='no';
  const edit=add(row);
  assert.equal(edit.expected.triggers,'<private>');
  assert.equal(edit.value.entry.aura,false);
  assert.equal(edit.value.entry.pain,0);
  assert.equal(edit.value.key,key);
  assert.notEqual(edit.id,row.id);
  f.date.value='2026-03-27';
  assert.throws(()=>add(row));
  f.attackChoice.value='new';
  f.end.value='';
  assert.notEqual(add().value.key,add().value.key);
  assert.equal(add().expected,null);
});

test('unsupported historical attack zones lock the exact times without blocking other corrections',()=>{
  for(const language of ['en','de']){
    const {ctx}=app(language);
    ctx.crypto=require('node:crypto').webcrypto;
    const date='2026-03-28',key='c'.repeat(32),timezone='Missing/Test';
    const previous={start:'22:30',end:null,timezone,pain:4,aura:false,triggers:'',medication:''};
    const data={days:[{date,attacks:{[key]:previous}}],scope:['attack'],zone:'UTC'};
    const fields=Object.fromEntries(Object.entries({date,start:'22:30',end:'',attackChoice:key,
      pain:'0',aura:'yes',triggers:'',medication:''}).map(([k,value])=>[k,{value}]));
    const html=ctx.attackFields(date,ctx.attackClock(timezone),previous,ctx.vaultText);
    assert.match(html,language==='de'?/schreibgeschützt/:/read-only/);
    assert.doesNotMatch(html,/id="attackNow"/);
    assert.equal(html.match(/readonly/g).length,2);
    const draft=ctx.newVaultAttack(fields,data);
    assert.deepEqual({...draft.value.entry},{...previous,pain:0,aura:true});
    fields.end.value='2026-03-29T04:30';
    assert.throws(()=>ctx.newVaultAttack(fields,data,draft));
    fields.end.value='';
    fields.start.value='22:31';
    assert.throws(()=>ctx.newVaultAttack(fields,data));
    assert.equal(ctx.attackTimesValid(date,'22:30',null,timezone,null),false);
    assert.equal(ctx.attackTimesValid(date,'22:30','2026-03-29T02:30','Europe/Vienna',null),false);
    assert.equal(ctx.attackTimesValid(date,'22:30','2026-03-29T03:30','Europe/Vienna',null),true);
  }
});

test('migraine notes retain overlong edits and accept 1000 Unicode code points per field',()=>{
  for(const language of ['de','en']){
    const {ctx}=app(language);
    const tr=ctx.copy,date='2026-03-28';
    assert.doesNotMatch(ctx.attackFields(date,null,null,tr),/maxlength/i);
    const input=value=>({value,focus(){this.focused=true}});
    for(const key of ['triggers','medication']){
      const fields={triggers:input(''),medication:input('')},error={};
      const note=fields[key],valid='💊'.repeat(998)+'\nZ';
      note.value=valid+'!';
      assert.equal(ctx.checkAttackNotes(fields,error,tr),false);
      assert.equal(note.value,valid+'!');
      assert.equal(note.focused,true);
      const label=key==='triggers'?tr('Possible triggers','Mögliche Auslöser'):tr('Medication and time','Medikamente und Uhrzeit');
      assert.ok(error.textContent.startsWith(label)&&error.textContent.includes('1000'));
      note.value=' '+valid+' ';
      assert.equal(ctx.checkAttackNotes(fields,error,tr),true);
      assert.equal(error.textContent,'');
      assert.equal(ctx.healthFormText(note.value),valid);
    }
  }
});

test('ending an attack preserves untouched notes and compares draft edits with the displayed version',()=>{
  const {ctx}=app();
  ctx.crypto=require('node:crypto').webcrypto;
  const date='2026-03-28',key='c'.repeat(32),timezone='Europe/Vienna';
  const previous={start:'22:30',end:null,timezone,pain:4,aura:false,
    triggers:' possible\rsecond ',medication:'\n 22:45 </textarea> & sample \r\n'};
  const data={days:[{date,attacks:{[key]:previous}}],scope:['attack'],zone:'UTC'};
  const f=Object.fromEntries(Object.entries({date,start:'22:30',end:'2026-03-29T04:30',attackChoice:key,
    pain:'4',aura:'no',triggers:' possible\nsecond ',medication:'\n 22:45 </textarea> & sample \n'})
    .map(([k,value])=>[k,{value}]));
  const draft=ctx.newVaultAttack(f,data);
  assert.deepEqual({...draft.value.entry},{...previous,end:f.end.value});
  f.triggers.value='  revised  ';
  const changed=ctx.newVaultAttack(f,data,draft);
  assert.equal(changed.value.entry.triggers,'revised');
  ctx.fillAttackNotes(f,changed.value.entry);
  assert.equal(f.triggers.value,'revised');
  assert.equal(f.medication.value,previous.medication);
  f.pain.value='0';
  const edited=ctx.newVaultAttack(f,data,changed);
  assert.deepEqual({...edited.value.entry},{...draft.value.entry,triggers:'revised',pain:0});
  assert.deepEqual(edited.expected,previous);
  ctx.fillAttackNotes(f,null);
  assert.equal(f.triggers.value,'');
  assert.equal(f.medication.value,'');
});

test('tab receipt only confirms matching routine portions; keep other edits on mismatch',async()=>{
  for(const outcome of ['same','different','deleted']){
    const {ctx,run,pending,element}=offlineApp();
    const date='2026-01-01',id='a'.repeat(32);
    const plan={name:'Breakfast',time:'08:00',weekdays:[4],items:[{name:'<Oats>',qty:'100 g',kcal:340}]};
    run('DATA.routines='+JSON.stringify({[id]:plan}));
    const meal=ctx.routineMeal(id,plan);
    await ctx.apiPost('/api/meals',{date,meal});
    await ctx.adjustWater(date,250);
    const original=pending();
    assert.match(ctx.routinePanel(date),/Pending review/);
    const other=structuredClone(meal);
    if(outcome==='different')other.items[0].qty='200 g';
    const data={days:{[date]:{meals:outcome==='deleted'?[]:[other]}},routines:{[id]:plan}};
    const sent=[];
    ctx.navigator.onLine=true;
    ctx.fetch=async(_,options)=>{
      const op=JSON.parse(options.body);
      if(op.start)return generationReply();
      sent.push(op);
      if(sent.length===1)throw Error('lost receipt');
      return {ok:true,status:200,json:async()=>({id:op.id,data})};
    };
    await ctx.requestSync();
    assert.deepEqual(pending(),original);
    await ctx.requestSync();
    assert.deepEqual(sent[0],sent[1]);
    if(outcome==='same'){
      assert.equal(pending().length,0);
      assert.equal(sent[2].field,'water');
      assert.match(ctx.routinePanel(date),/In diary/);
      continue;
    }
    const bar=element('syncBar').innerHTML;
    assert.match(bar,/Discard local meal/);
    assert.match(bar,/&lt;Oats&gt; · 100 g/);
    assert.doesNotMatch(bar,/retrySync|<Oats>|Discard queue/);
    if(outcome==='different')assert.match(bar,/200 g/);
    else assert.match(bar,/Diary: —/);
    await ctx.requestSync('retry');
    assert.equal(sent.length,2);
    assert.deepEqual(pending(),original);
    ctx.confirm=()=>true;
    ctx.apiGet=async()=>data;
    await ctx.requestSync('skip');
    assert.deepEqual(pending(),original.slice(1));
    assert.equal(run('syncIssue'),'resume');
    assert.match(ctx.routinePanel(date),outcome==='different'?/Different version in diary/:/Log/);
  }
});

test('encrypted health review rechecks the profile and distinguishes disabled tracking from an uncertain send',async()=>{
  for(const phase of ['loaded','preflight','storage','server','other','unverified','receipt']){
    const {ctx,run}=app();
    const send={dataset:{send:'0'}},date='2026-03-21';
    const host={isConnected:true,querySelector:()=>({}),querySelectorAll:s=>s==='[data-send]'?[send]:[]};
    const entry={id:'a'.repeat(32),date,field:'sleep',value:{minutes:421,quality:null}};
    const pending=[entry,{...entry,id:'b'.repeat(32),field:'dailySymptoms',value:{pain:0}},
      {...entry,id:'c'.repeat(32),field:'water',value:125}];
    const data={generation:'fixture',scope:['sleep','dailySymptoms'],pending,days:[]};
    run('DATA.profile={chronic_illness:true}');
    const disable=()=>run('DATA.profile.chronic_illness=false');
    let saved='before';
    const calls=[];
    ctx.savedDiary=()=>saved;
    ctx.confirm=()=>true;
    ctx.sealVaultDrafts=async next=>structuredClone(next);
    ctx.commitVault=async(prior,next)=>{saved=next;if(phase==='storage')disable()};
    ctx.syncPost=async op=>{
      calls.push(op.field||'start');
      if(phase==='preflight')disable();
      if(phase==='unverified')return {res:{ok:true,status:202},body:{generation:'fixture'}};
      if(op.start)return {res:{ok:true,status:200},body:{generation:'fixture'}};
      if(phase==='receipt')return {res:{ok:true,status:200},body:{id:op.id,error:'',data:{days:{}}}};
      return {res:{status:403},body:{error:phase==='other'?'unrelated':'health logging disabled'}};
    };
    ctx.mountVaultEditor(host,data,'fixture',saved,true,()=>true);
    if(phase==='loaded')disable();
    send.onclick();
    await run('writeQueue');
    await new Promise(resolve=>setImmediate(resolve));
    assert.deepEqual(calls,phase==='loaded'?[]:['server','other','receipt'].includes(phase)?['start','sleep']:['start']);
    if(['loaded','preflight','unverified'].includes(phase))assert.equal(saved,'before');
    else assert.deepEqual(saved.pending,[{...entry,sent:true},...pending.slice(1)]);
    assert.match(host.innerHTML,/data-send="2"/);
    if(phase==='unverified'){
      assert.match(host.innerHTML,/Diary changed or not verified/);
      assert.match(host.innerHTML,/data-send="0"/);
    }else if(phase==='other'||phase==='receipt'){
      assert.match(host.innerHTML,/Not confirmed/);
      assert.match(host.innerHTML,/data-send="0"/);
    }else{
      assert.match(host.innerHTML,/Health tracking disabled/);
      assert.doesNotMatch(host.innerHTML,/data-send="[01]"|Check storage and connection/);
    }
  }
});

test('encrypted sync keeps the previous window when the returned diary clock is unavailable',async()=>{
  const {ctx,run}=app();
  const date='2026-03-21',send={dataset:{send:'0'}},status={};
  const host={isConnected:true,querySelector:()=>status,querySelectorAll:s=>s==='[data-send]'?[send]:[]};
  const entry={id:'a'.repeat(32),date,field:'water',value:250};
  const data={generation:'fixture',through:date,scope:[],pending:[entry],days:[]};
  let saved='before';
  ctx.savedDiary=()=>saved;
  ctx.confirm=()=>true;
  ctx.sealVaultDrafts=async next=>structuredClone(next);
  ctx.commitVault=async(prior,next)=>{saved=next};
  const days={[date]:{water:250},'2026-02-20':{water:50},'2026-02-19':{water:100},'2026-03-22':{water:500}};
  ctx.syncPost=async op=>op.start?{res:{ok:true,status:200},body:{generation:'fixture'}}:{
    res:{ok:true,status:200},body:{id:entry.id,data:{settings:{timezone:'Missing/Zone'},days}}
  };
  ctx.mountVaultEditor(host,data,'fixture',saved,true,()=>true);
  send.onclick();
  await run('writeQueue');
  await new Promise(resolve=>setImmediate(resolve));
  assert.equal(saved.through,date);
  assert.deepEqual(saved.days.map(day=>day.date),[date,'2026-02-20']);
  assert.deepEqual(saved.pending,[]);
});

test('encrypted meal correction distinguishes a later note change from a refused edit',async()=>{
  for(const language of ['en','de'])for(const processed of [true,false]){
    const {ctx,run}=app(language);
    const date='2026-03-29',send={dataset:{send:'0'}},status={};
    const host={isConnected:true,querySelector:()=>status,querySelectorAll:s=>s==='[data-send]'?[send]:[]};
    const expected={name:'Plate',time:'12:00',items:[{name:'Rice'}],note:'original note'};
    const value={index:0,name:'Plate',time:'12:15',keep:[0]};
    const entry={id:'a'.repeat(32),date,field:'mealCorrection',sent:true,value,expected};
    const data={generation:'fixture',scope:[],pending:[entry],days:[]};
    let saved='before';
    ctx.savedDiary=()=>saved;
    ctx.confirm=()=>true;
    ctx.sealVaultDrafts=async next=>structuredClone(next);
    ctx.commitVault=async(prior,next)=>{saved=next};
    const days={[date]:{meals:[{...expected,time:value.time,note:'later note'}]}};
    ctx.syncPost=async op=>op.start?{res:{ok:true,status:200},body:{generation:'fixture'}}:processed?
      {res:{ok:true,status:200},body:{id:entry.id,data:{settings:{timezone:'UTC',language},days}}}:
      {res:{status:409},body:{error:'meal changed'}};
    const open=copy=>ctx.mountVaultEditor(host,copy,'fixture',saved,true,()=>true);
    open(data);
    send.onclick();
    await run('writeQueue');
    await new Promise(resolve=>setImmediate(resolve));
    assert.deepEqual(saved.pending,[{...entry,conflict:processed?'routine':'meal changed'}]);
    const notice=language==='de'?/Korrektur verarbeitet.*geänderte Notiz/:/Correction processed.*changed note/;
    if(processed)assert.match(host.innerHTML.split('</h2>')[0],notice);
    open(saved);
    if(processed)assert.match(host.innerHTML,notice);
    else{
      assert.doesNotMatch(host.innerHTML,notice);
      assert.match(host.innerHTML,/not applied|nicht übernommen/);
    }
    assert.doesNotMatch(host.innerHTML,/original note|later note|data-send|data-edit/);
  }
});

test('encrypted grouped meal retry keeps an absent original for review without resend',async()=>{
  const {ctx,run}=app();
  const date='2026-03-29',send={dataset:{send:'0'}},status={};
  const host={isConnected:true,querySelector:()=>status,querySelectorAll:s=>s==='[data-send]'?[send]:[]};
  const value={name:'Plate',time:'12:00',items:[{name:'Rice'},{name:'Beans'}]};
  const entry={id:'a'.repeat(32),date,field:'meal',sent:true,value,portions:[{},{}]};
  const data={generation:'fixture',scope:[],pending:[entry],days:[]};
  let saved='before';
  ctx.savedDiary=()=>saved;
  ctx.confirm=()=>true;
  ctx.sealVaultDrafts=async next=>structuredClone(next);
  ctx.commitVault=async(prior,next)=>{saved=next};
  ctx.syncPost=async op=>op.start?{res:{ok:true,status:200},body:{generation:'fixture'}}:{
    res:{ok:true,status:200},body:{id:entry.id,data:{settings:{timezone:'UTC'},days:{[date]:{meals:[{...value,time:'13:00'}]}}}}
  };
  ctx.mountVaultEditor(host,data,'fixture',saved,true,()=>true);
  send.onclick();
  await run('writeQueue');
  await new Promise(resolve=>setImmediate(resolve));
  assert.deepEqual(saved.pending,[{...entry,conflict:'routine'}]);
  assert.match(host.innerHTML,/Different or missing diary entry/);
  assert.doesNotMatch(host.innerHTML,/data-send|data-edit/);
});

test('ordinary meal receipts compare the complete transmitted meal anywhere on the date',()=>{
  const {ctx}=app();
  const meal={name:'Plate',time:'12:00',items:[{name:'Rice',brand:undefined,kcal:0},{name:'Beans',qty:'75 g'}]};
  const saved={items:[{kcal:0,name:'Rice'},{qty:'75 g',name:'Beans'}],name:'Plate',time:'12:00'};
  assert.ok(ctx.returnedMealMatches({meals:[{name:'Other'},saved]},meal));
  assert.ok(ctx.returnedMealMatches({meals:[saved,saved]},meal));
  for(const changed of [{...saved,time:'12:01'},{...saved,items:saved.items.slice(1)},
    {...saved,items:[{name:'Rice'},saved.items[1]]},{...saved,notes:'later'}]){
    assert.equal(ctx.returnedMealMatches({meals:[changed]},meal),false);
  }
  assert.equal(ctx.returnedMealMatches(undefined,meal),false);
});

test('a missing processed meal pauses before other same-date appends and discards only itself',async()=>{
  const {ctx,run,pending,element}=offlineApp();
  const date='2026-01-01',meal={name:'<Oats>',items:[{name:'Oats',qty:'75 g'}]};
  await ctx.apiPost('/api/meals',{date,meal});
  await ctx.apiPost('/api/meals',{date,meal:{...meal,name:'Other'}});
  await ctx.adjustWater(date,250);
  const before=pending(),sent=[];
  ctx.navigator.onLine=true;
  const data={days:{[date]:{meals:[{...meal,notes:'private change'}]}}};
  ctx.fetch=async(_,options)=>{
    const op=JSON.parse(options.body);
    if(op.start)return generationReply();
    sent.push(op);
    if(sent.length===1)throw Error('lost receipt');
    return {ok:true,status:200,json:async()=>({id:op.id,data})};
  };
  await ctx.requestSync();
  await ctx.requestSync();
  assert.deepEqual(sent,[before[0],before[0]]);
  const bar=element('syncBar').innerHTML;
  assert.match(bar,/No exact match on this date/);
  assert.match(bar,/&lt;Oats&gt;/);
  assert.doesNotMatch(bar,/private change|retrySync|<Oats>/);
  await ctx.requestSync('retry');
  assert.equal(sent.length,2);
  ctx.confirm=()=>true;
  ctx.apiGet=async()=>data;
  await ctx.requestSync('skip');
  assert.deepEqual(pending(),before.slice(1));
  assert.equal(run('syncIssue'),'resume');
});

test('signed-in routines resize copies using the original reference, not the current catalog',()=>{
  const {ctx}=app();
  const source={name:'Sample',qty:'50 g',per100:{kcal:200,protein:10,sugars:0},kcal:100,
    protein:5,sugars:0,carbs:null,serving:{g:55},extra:'preserve'};
  const fixed={...source,override:true},manual={name:'Manual',qty:'50 g',fat:2};
  const items=[source,fixed,manual,{...source,name:'Another'}];
  const before=structuredClone(items);
  const resized=structuredClone(ctx.routinePortions(items,{0:75.5,3:25}));
  assert.deepEqual(resized[0],{...source,qty:'75.5 g',kcal:151,protein:7.55});
  assert.deepEqual(resized.slice(1,3),[fixed,manual]);
  assert.equal(resized[3].kcal,50);
  assert.deepEqual(items,before);
  assert.equal(ctx.reviewEnergy(resized),'Calories incomplete');
  for(const resize of [{0:0},{0:75.55},{0:NaN},{0:100001},{1:75},{2:75},{0:75,4:20}])
    assert.equal(ctx.routinePortions(items,resize),null);
  assert.equal(ctx.routinePortions([{...source,kcal:101}],{0:75}),null);
  assert.deepEqual(ctx.routinePortions(items,{}),before);
});

test('private schedule numbers survive date filtering, time sorting and pending changes',()=>{
  const {ctx}=app();
  ctx.Option=class {constructor(text,value){this.text=text;this.value=value}};
  const plan={name:'Oats <same>',time:'08:00',weekdays:[7],items:[{name:'Oats'}]};
  const data={days:[],zone:'UTC',routines:{a:plan,b:{...plan,weekdays:[1]},c:plan,d:plan},
    pending:[{field:'routineChange',value:{key:'c'}},{id:'e',field:'routinePlan',value:{...plan,time:'07:00'}}]};
  const html=ctx.savedRoutineEditor(data);
  assert.match(html,/value="c" disabled>3\. 08:00 · Oats &lt;same&gt;/);
  assert.match(html,/4\. 08:00 · Oats &lt;same&gt;/);
  const options=[],select={replaceChildren(){},add(option){options.push(option)}};
  const fields={date:{value:'2026-03-29'},routine:select,consumed:{checked:true}};
  ctx.wirePrivateRoutines({elements:fields,querySelector:()=>({})},data);
  assert.deepEqual(options.map(o=>[o.value,o.text]),[
    ['e','5. 07:00 · Oats <same>'],['a','1. 08:00 · Oats <same>'],['d','4. 08:00 · Oats <same>']]);
  select.value='d';
  select.onchange();
  assert.equal(fields.consumed.checked,false);
});

test('offline weekly picker distinguishes changed, matching and older logged versions without copying private details',async()=>{
  const {ctx}=app();
  Object.assign(ctx,{crypto:require('node:crypto').webcrypto,TextEncoder,TextDecoder,atob,btoa});
  ctx.Option=class {constructor(text){this.text=text}};
  const id='a'.repeat(32),date='2026-03-29';
  const plan={name:'Oats',time:'08:00',weekdays:[7],items:[{name:'Oats',qty:'75 g',kcal:210}]};
  const meal=ctx.routineMeal(id,plan);
  const day={meals:[meal]},data={days:{[date]:day},routines:{[id]:plan}};
  const capture=()=>({...ctx.vaultSnapshot(data,date,['routine']),pending:[]});
  const matching=capture();
  plan.items[0].qty='150 g';
  const changed=capture();
  const legacy=structuredClone(changed);
  delete legacy.days[0].meals[0].routineMatches;
  const duplicate=structuredClone(matching);
  duplicate.days[0].meals.push(duplicate.days[0].meals[0]);
  const fields={date:{value:date},routine:{value:id},consumed:{checked:true}};
  for(const [copy,want] of [[matching,true],[changed,false],[legacy,undefined],[duplicate,false]]){
    const saved=await ctx.readDiary(await ctx.sealDiary(copy,'fixture passphrase'),'fixture passphrase');
    const [choice]=ctx.privateRoutineChoices(saved,date);
    assert.equal(choice.logged,true);
    assert.equal(choice.matches,want);
    const select={replaceChildren(){},add(option){this.option=option}};
    ctx.wirePrivateRoutines({elements:{date:fields.date,routine:select,consumed:{}},querySelector:()=>({})},saved);
    assert.equal(select.option.disabled,true);
    const label=want===undefined?'Logged · version unknown':want?'In diary':'Different version in diary';
    assert.equal(select.option.text,label+' · 1. 08:00 · Oats');
    assert.throws(()=>ctx.privateRoutineEntry(fields,saved));
  }
  plan.items[0].qty='75 g';
  // The display projection alone cannot detect a change of time or reference.
  meal.time='07:30';
  assert.equal(ctx.privateRoutineChoices(capture(),date)[0].matches,false);
  meal.time=plan.time;
  meal.items[0].foodId='custom:private-reference';
  assert.equal(ctx.privateRoutineChoices(capture(),date)[0].matches,false);
  meal.notes='private-note';
  assert.doesNotMatch(JSON.stringify(capture()),/private-reference|private-note/);
  assert.doesNotMatch(JSON.stringify(ctx.vaultSnapshot(data,date)),/routineId|routineMatches/);
});

test('encrypted routines require a scheduled day and explicit confirmation; freeze each portion',()=>{
  const {ctx}=app('de');
  ctx.crypto=require('node:crypto').webcrypto;
  const date='2026-03-29',id='a'.repeat(32);
  const routine={time:'08:00',name:'Breakfast',weekdays:[7],items:[
    {name:'Oats',qty:'100 g',kcal:311,protein:10,sodium_mg:0,per100:{kcal:311,other:'omit'},note:'omit'},
    {name:'Pear',qty:'50 g',kcal:30,fiber:1}
  ]};
  const data={days:{},routines:{[id]:routine}};
  assert.ok(!ctx.vaultSnapshot(data,date).routines);
  const snapshot={...ctx.vaultSnapshot(data,date,['routine']),pending:[]};
  assert.ok(!JSON.stringify(snapshot).includes('omit'));
  const fields={kind:{value:'routine'},date:{value:date},routine:{value:id},consumed:{checked:false}};
  const add=()=>ctx.newVaultEntry(fields,snapshot);
  assert.throws(add);
  fields.consumed.checked=true;
  fields.date.value='2026-03-30';
  assert.throws(add);
  fields.date.value=date;
  routine.items[0].per100.kcal=15;
  const row=add();
  snapshot.pending.push(row);
  assert.throws(add);
  assert.equal(row.value.items[0].per100.kcal,311);
  assert.equal(row.value.items[0].sodium_mg,0);
  assert.ok(!('sodium_mg' in row.value.items[1]));
  assert.match(ctx.vaultEntrySummary(row),/Oats.*100 g[\s\S]*Pear.*50 g/);
  assert.ok(ctx.sameRoutineOccurrence({meals:[row.value]},row.value));
  assert.ok(!ctx.sameRoutineOccurrence(undefined,row.value));
  assert.ok(!ctx.sameRoutineOccurrence({meals:[{...row.value,items:[row.value.items[0]]}]},row.value));
  const saved={meals:[{...row.value,items:row.value.items.map(i=>Object.fromEntries(Object.entries(i).reverse()))}]};
  assert.ok(ctx.sameRoutineOccurrence(saved,row.value));
  data.days[date]=saved;
  assert.ok(!JSON.stringify(ctx.vaultSnapshot(data,date)).includes(id));
  const refreshed={...ctx.vaultSnapshot(data,date,['routine']),pending:[]};
  assert.throws(()=>ctx.newVaultEntry(fields,refreshed));
  fields.date.value='2026-04-05';
  assert.equal(ctx.newVaultEntry(fields,refreshed).value.items[0].per100.kcal,15);
});

test('tracker registry applies profile gate and local visibility independently',()=>{
  const {ctx,run}=app();
  const hidden=new Map();
  ctx.localStorage={getItem:key=>hidden.get(key)};
  assert.match(ctx.trackerSettings(),/data-tracker="weight"/);
  assert.doesNotMatch(ctx.trackerSettings(),/data-tracker="attacks"/);
  assert.match(ctx.trackingSlot('logger','2026-01-01'),/mealImage/);
  hidden.set('fuel.hide.photo','1');
  hidden.set('fuel.hide.attacks','1');
  run('DATA.profile={chronic_illness:true}');
  assert.equal(ctx.trackingSlot('logger','2026-01-01'),'');
  assert.match(ctx.trackingSlot('diary','2026-01-01'),/editCheckIn/);
  assert.doesNotMatch(ctx.trackingSlot('diary','2026-01-01'),/newAttack/);
  hidden.clear();
  assert.match(ctx.trackingSlot('diary','2026-01-01'),/newAttack/);
  run('DATA.profile.chronic_illness=false');
  assert.equal(ctx.trackingSlot('diary','2026-01-01'),'');
});

test('vault commits compare under a browser lock and refuse stale or expired writers',async()=>{
  const {ctx}=app();
  let value='first',locked=false;
  ctx.navigator.locks={request:async(key,fn)=>{
    assert.equal(key,'fuel.private.v1');
    locked=true;
    try{return fn()}finally{locked=false}
  }};
  ctx.localStorage={
    getItem(){assert.ok(locked);return value},
    setItem(key,next){assert.ok(locked);value=next},
    removeItem(){assert.ok(locked);value=null}
  };
  await ctx.commitVault('first','pending:second',()=>true);
  await assert.rejects(ctx.commitVault('first','third',()=>true));
  await assert.rejects(ctx.commitVault('pending:second',null,()=>false));
  assert.equal(value,'pending:second');
  ctx.localStorage.setItem=()=>{throw Error('quota')};
  await assert.rejects(ctx.commitVault('pending:second','third',()=>true));
  assert.equal(value,'pending:second');
  await ctx.commitVault('pending:second',null,()=>true);
  assert.equal(value,null);
});

test('encrypted weight sync freezes signed-in goals for additions, changes and removals',async()=>{
  for(const language of ['en','de'])for(const [expected,value] of [[null,71.25],[71,72.375],[71,null]]){
    const {ctx,run}=app(language),de=language==='de';
    const date='2026-03-29',id='a'.repeat(32);
    const entry={id,date,field:'weight',expected,value};
    const data={generation:'fixture',scope:['weight'],pending:[entry],days:[],zone:'UTC',through:date};
    const button={dataset:{send:'0'}},questions=[],ops=[],status={};
    const host={isConnected:true,querySelector:()=>status,querySelectorAll:s=>s==='[data-send]'?[button]:[]};
    let saved='before',allow=true,starts=0;
    ctx.savedDiary=()=>saved;
    ctx.confirm=message=>{questions.push(message);return allow};
    ctx.sealVaultDrafts=async next=>structuredClone(next);
    ctx.commitVault=async(prior,next)=>{saved=next};
    ctx.syncPost=async op=>{
      if(op.start){starts++;return {res:{ok:true,status:200},body:{generation:'fixture'}}}
      ops.push(structuredClone(op));
      if(ops.length===1)throw Error('lost');
      return {res:{status:409},body:{error:'targets changed'}};
    };
    const open=copy=>ctx.mountVaultEditor(host,copy,'fixture',saved,true,()=>true);
    const settle=async()=>{await run('writeQueue');await new Promise(resolve=>setImmediate(resolve))};
    const loaded=run('DATA'),expectedTargets={kcal:2111.125,protein:100,carbs:230,fat:70};
    loaded.targets={...expectedTargets,fat:null};
    open(data);
    button.onclick();await settle();
    assert.equal(questions.length,0);
    assert.match(status.textContent,de?/Nährstoffziele nicht verfügbar/:/targets unavailable/);
    loaded.targets={...expectedTargets,water:2400};
    allow=false;
    button.onclick();await settle();
    assert.equal(saved,'before');
    assert.equal(starts,0);
    assert.ok(questions[0].includes(ctx.profileTargetValues(expectedTargets)));
    assert.ok(questions[0].includes(date));
    if(value===null)assert.match(questions[0],de?/löschen/:/Remove/);
    allow=true;
    button.onclick();
    loaded.targets.protein++;
    await settle();
    assert.deepEqual(saved.pending,[{...entry,sent:true,expectedTargets}]);
    assert.deepEqual(ops,[{generation:'fixture',...entry,expectedTargets}]);
    open(saved);
    button.onclick();await settle();
    assert.match(questions.at(-1),de?/Ursprüngliche Ziele/:/Original targets/);
    assert.ok(questions.at(-1).includes(ctx.profileTargetValues(expectedTargets)));
    assert.deepEqual(ops,[ops[0],ops[0]]);
    assert.equal(saved.pending[0].conflict,'targets changed');
    open(saved);
    assert.match(host.innerHTML,de?/Ziele geändert/:/targets changed/);
    assert.doesNotMatch(host.innerHTML,/data-send/);
    open({...data,pending:[{...entry,sent:true}]});
    button.onclick();await settle();
    assert.match(questions.at(-1),/Older request|Ältere Anfrage/);
    assert.deepEqual(ops[2],{generation:'fixture',...entry});
  }
});

test('encrypted schedule creation reviews loaded copies before queuing and freezes that count on retry',async()=>{
  for(const language of ['en','de'])for(const medication of [false,true])for(const copies of [0,1]){
    const {ctx,run}=app(language);
    const date='2026-03-29',zone='UTC',id='a'.repeat(32),de=language==='de';
    const base={name:'Example',time:'09:00',weekdays:[1,7]};
    const plan=medication?{...base,dose:'2 units',start:date,end:null}:{...base,items:[{name:'Rice',kcal:120}]};
    const entry=medication?{date,id,field:'medicationPlan',expected:null,value:{plan,key:id,timezone:zone}}:
      {date,id,field:'routinePlan',expected:{timezone:zone},value:plan};
    const field=medication?'medicationPlans':'routines',loaded=run('DATA');
    loaded.profile={chronic_illness:true};
    loaded[field]=copies?{other:{...plan,weekdays:[7,1]}}:{};
    const data={generation:'fixture',scope:['dose','routine'],pending:[entry],days:[],zone,through:date};
    const button={dataset:{send:'0'}},questions=[],ops=[];
    const host={isConnected:true,querySelector:()=>({}),querySelectorAll:s=>s==='[data-send]'?[button]:[]};
    let saved='before',allow=false;
    ctx.savedDiary=()=>saved;
    ctx.confirm=message=>{questions.push(message);return allow};
    ctx.sealVaultDrafts=async next=>structuredClone(next);
    ctx.commitVault=async(prior,next)=>{saved=next};
    ctx.syncPost=async op=>{
      if(op.start)return {res:{ok:true,status:200},body:{generation:'fixture'}};
      ops.push(structuredClone(op));
      if(ops.length===1)throw Error('lost');
      if(!copies)return {res:{status:409},body:{error:'schedule count changed'}};
      const plans={[id]:plan,b:plan,c:plan};
      return {res:{ok:true,status:200},body:{id,data:{...loaded,settings:{timezone:zone,language},days:{},[field]:plans}}};
    };
    const open=copy=>ctx.mountVaultEditor(host,copy,'fixture',saved,true,()=>true);
    const settle=async()=>{await run('writeQueue');await new Promise(resolve=>setImmediate(resolve))};
    open(data);
    button.onclick();
    await settle();
    assert.equal(saved,'before');
    assert.equal(ops.length,0);
    const duplicate=de?/Weitere Kopie anlegen/:/Create another copy/;
    assert.equal(duplicate.test(questions[0]),!!copies);
    if(copies)assert.match(questions[0],medication?/dose|Dosis/:/logged separately|separat eingetragen/);
    allow=true;
    button.onclick();
    loaded[field]=copies?{}:{other:plan};
    await settle();
    assert.deepEqual(saved.pending,[{...entry,sent:true,copies}]);
    assert.deepEqual(ops,[{generation:'fixture',...entry,copies}]);
    open(saved);
    button.onclick();
    await settle();
    assert.doesNotMatch(questions.at(-1),duplicate);
    assert.deepEqual(ops,[ops[0],ops[0]]);
    assert.equal(saved.pending[0].conflict,copies?'copies':'schedule count changed');
    open(saved);
    assert.match(host.innerHTML,copies?/Schedule processed|Zeitplan verarbeitet/:/Not added|Nicht hinzugefügt/);
    assert.doesNotMatch(host.innerHTML,/data-send/);
    open({...data,pending:[{...entry,sent:true}]});
    button.onclick();
    await settle();
    assert.match(questions.at(-1),/Older request|Ältere Anfrage/);
    assert.deepEqual(ops[2],{generation:'fixture',...entry});
  }
});

test('encrypted reviewed schedule counts survive a cold unlock and take precedence over label drafts',async()=>{
  const {ctx}=app();
  Object.assign(ctx,{crypto:require('node:crypto').webcrypto,TextEncoder,TextDecoder,atob,btoa});
  const password='offline fixture';
  const pending=[{field:'routinePlan',sent:true,copies:0},{field:'meal',label:{kcal:10}}];
  const record=await ctx.sealVaultDrafts({pending},password);
  assert.match(record,/^pending:v18\./);
  assert.deepEqual(structuredClone((await ctx.readDiary(record,password)).pending),pending);
  const weight={field:'weight',value:null,expected:71,expectedTargets:{kcal:2100,protein:100,carbs:225,fat:70},
    sent:true,conflict:'targets changed'};
  const mixed=await ctx.sealVaultDrafts({pending:[weight,...pending]},password);
  assert.match(mixed,/^pending:v19\./);
  assert.deepEqual(structuredClone((await ctx.readDiary(mixed,password)).pending),[weight,...pending]);
  await assert.rejects(ctx.readDiary(record.replace('v18.','v20.'),password));
});

test('offline schedule creation is opt-in and separates the plan from its intake',async()=>{
  const {ctx}=app('de');
  Object.assign(ctx,{crypto:require('node:crypto').webcrypto,TextEncoder,TextDecoder,atob,btoa});
  const row={field:'meal',date:'2026-03-29',value:{name:'Oats',time:'10:00',items:[
    {name:'Oats',kcal:120,protein:0,per100:{kcal:300},other:'omit'}]}};
  const data={days:[],pending:[],scope:[],routines:{}};
  const create=(source=row,days=[7])=>ctx.privatePlanDraft(data,source,' Sunday ','08:00',days);
  assert.throws(()=>create());
  data.scope=['routine'];
  assert.throws(()=>create());
  data.zone='Europe/Vienna';
  for(const invalid of [{...row,sent:true},{...row,field:'water'},
    {...row,value:{...row.value,routineId:'id'}}])assert.throws(()=>create(invalid));
  for(const days of [[],[0],[1,1],[8]])assert.throws(()=>create(row,days));
  const plan=create();
  data.pending.push(plan);
  assert.match(ctx.vaultEntrySummary(plan),/Europe\/Vienna\nNur Wochenplan · So\n08:00 · Sunday\nOats/);
  assert.match(ctx.privatePlanForm(row,0,data.zone),/Europe\/Vienna/);
  const saved={routines:{[plan.id]:plan.value},zone:data.zone};
  assert.ok(ctx.samePrivateRoutine(saved,plan));
  assert.ok(!ctx.samePrivateRoutine({...saved,zone:'UTC'},plan));
  const pass='offline routine test';
  const sealed=await ctx.sealVaultDrafts(data,pass);
  assert.match(sealed,/^pending:v13\./);
  const legacy={...plan};
  delete legacy.expected;
  assert.ok(ctx.samePrivateRoutine({...saved,zone:'UTC'},legacy));
  assert.match(ctx.vaultEntrySummary(legacy),/Zeitzone wird nicht geprüft/);
  const previous=await ctx.sealVaultDrafts({...data,pending:[legacy]},pass);
  assert.match(previous,/^pending:v5\./);
  for(const old of ['pending:v3.','pending:v4.']){
    const [draft]=(await ctx.readDiary(previous.replace('pending:v5.',old),pass)).pending;
    assert.equal(draft.field,'routinePlan');
    assert.equal(ctx.vaultOperation(data,draft).expected,null);
  }
  const copy=await ctx.readDiary(sealed,pass);
  copy.zone='UTC';
  assert.equal(ctx.vaultOperation(copy,copy.pending[0]).expected.timezone,'Europe/Vienna');
  assert.equal(copy.pending.length,1);
  assert.equal(copy.pending[0].field,'routinePlan');
  assert.equal(ctx.privateRoutineChoices(copy,'2026-03-30').length,0);
  const choice=ctx.privateRoutineChoices(copy,row.date)[0];
  assert.equal(choice.id,plan.id);
  assert.equal(choice.routine.items[0].protein,0);
  assert.ok(!JSON.stringify(choice).includes('omit'));
  const fields={date:{value:row.date},routine:{value:choice.id},consumed:{checked:false}};
  assert.throws(()=>ctx.privateRoutineEntry(fields,copy));
  fields.consumed.checked=true;
  const meal=ctx.privateRoutineEntry(fields,copy);
  assert.notEqual(meal.id,plan.id);
  assert.equal(meal.value.routineId,plan.id);
  copy.pending[0].sent=true;
  assert.equal(ctx.privateRoutineChoices(copy,row.date).length,0);
  copy.pending=[meal];
  assert.equal(meal.value.items[0].per100.kcal,300);
});

test('offline schedule additions freeze only selected eligible portions and never consume the source',async()=>{
  const {ctx}=app();
  Object.assign(ctx,{crypto:require('node:crypto').webcrypto,TextEncoder,TextDecoder,atob,btoa});
  const key='c'.repeat(32),date='2026-03-29',plan={name:'Brunch',time:'10:30',weekdays:[7],keep:[]};
  const meal={field:'meal',date,value:{time:'08:15',name:'Breakfast',items:[
    {name:'Oats',qty:'100 g',kcal:311},{name:'Pear',qty:'50 g',fiber:0,per100:{kcal:62},private:'omit'}]}};
  const data={scope:['routine'],zone:'UTC',through:date,routines:{[key]:{...plan,items:[{name:'Milk'}]}},
    pending:[{...meal,sent:true},{...meal,conflict:'routine'},{...meal,value:{...meal.value,routineId:key}},meal]};
  assert.equal(ctx.privateRoutineSources(data).length,2);
  const change=(indices,details=plan)=>ctx.privateRoutineChange(data,key,details,indices);
  for(const indices of [[],[1,1],[1,0],[2],[-1],[false]])assert.throws(()=>change(indices));
  assert.throws(()=>change([0],null));
  assert.throws(()=>change([0],{...plan,add:[{name:'Injected'}]}));
  const edit=change([1],{...plan,keep:[0]});
  const replace=change([0,1]);
  assert.equal(data.pending.length,4);
  assert.equal(meal.value.items.length,2);
  meal.value.items[1].per100.kcal=999;
  data.pending=[edit];
  const sealed=await ctx.sealVaultDrafts(data,'routine copy fixture');
  assert.match(sealed,/^pending:v8\./);
  const copy=await ctx.readDiary(sealed,'routine copy fixture');
  const result=ctx.privateRoutineResult(copy.pending[0]);
  assert.deepEqual(JSON.parse(JSON.stringify(result.items)),[
    {name:'Milk'},{name:'Pear',qty:'50 g',fiber:0,per100:{kcal:62}}]);
  assert.match(ctx.privateRoutineReview(edit),/Pear/);
  assert.equal(ctx.privateRoutineResult(replace).items[0].name,'Oats');
  assert.ok(!ctx.samePrivateRoutine(copy,edit));
  copy.routines[key]=result;
  assert.ok(ctx.samePrivateRoutine(copy,edit));
});

test('a receipt refresh updates future offline schedules, never the reviewed zone of pending edits',async()=>{
  const {ctx}=app();
  Object.assign(ctx,{crypto:require('node:crypto').webcrypto,TextEncoder,TextDecoder,atob,btoa});
  const date='2026-03-29',key='c'.repeat(32);
  const routine={time:'08:15',name:'Oats',weekdays:[7],items:[{name:'Oats',kcal:311}]};
  const source={settings:{timezone:'Europe/Vienna'},days:{},routines:{[key]:routine}};
  const data={...ctx.vaultSnapshot(source,date,['routine']),pending:[]};
  const plan={name:'Brunch',time:'10:30',weekdays:[7],keep:[0]};
  const edit=ctx.privateRoutineChange(data,key,plan),remove=ctx.privateRoutineChange(data,key,null);
  data.pending.push(edit);
  source.settings.timezone='UTC';
  source.routines[key]=ctx.privateRoutineResult(edit);
  assert.equal(data.zone,'Europe/Vienna');
  const fresh={...data,...ctx.vaultSnapshot(source,date,data.scope)};
  const pass='routine zone fixture';
  const copy=await ctx.readDiary(await ctx.sealVaultDrafts(fresh,pass),pass);
  assert.equal(copy.zone,'UTC');
  assert.equal(copy.pending[0].value.timezone,'Europe/Vienna');
  assert.ok(!ctx.samePrivateRoutine(copy,copy.pending[0]));
  assert.ok(ctx.samePrivateRoutine({...copy,zone:data.zone},edit));
  assert.ok(!ctx.samePrivateRoutine({...copy,routines:{}},remove));
  assert.ok(ctx.samePrivateRoutine({...copy,routines:{},zone:data.zone},remove));
  copy.pending=[];
  assert.equal(ctx.privateRoutineChange(copy,key,plan).value.timezone,'UTC');
});

test('resizing a weekly portion never changes an earlier confirmation or its receipt',async()=>{
  const {ctx}=app();
  Object.assign(ctx,{crypto:require('node:crypto').webcrypto,TextEncoder,TextDecoder,atob,btoa});
  const key='c'.repeat(32),date='2026-03-29';
  const pear={name:'Pear',qty:'50 g',per100:{iron_mg:0.02,fat:0},iron_mg:0.01,fat:0,extra:true};
  const routine={time:'08:15',name:'Breakfast',weekdays:[7],items:[{...pear,override:true},pear]};
  const source={days:{},settings:{timezone:'UTC'},routines:{[key]:routine}};
  const data={...ctx.vaultSnapshot(source,date,['routine']),pending:[]};
  const meal=ctx.privateRoutineEntry({date:{value:date},routine:{value:key},consumed:{checked:true}},data);
  data.pending.push(meal);
  const plan={name:'Breakfast',time:'08:15',weekdays:[7],keep:[1]};
  const draft=(resize,p=plan)=>ctx.privateRoutineChange(data,key,p,[],resize);
  for(const change of [{0:80},{1:1.01},{1:50},{1:false},{2:80}])assert.throws(()=>draft(change));
  assert.throws(()=>draft({0:80},{...plan,keep:[0,1]}));
  assert.throws(()=>draft({1:75},null));
  const resize={1:75.5};
  const edit=draft(resize);
  resize[1]=100;
  assert.match(ctx.privateRoutineReview(edit),/Before:[\s\S]*50 g[\s\S]*New:[\s\S]*75.5 g · — kcal/);
  data.pending.push(edit,{field:'mealCorrection',value:{resize:{0:200}}});
  const pass='routine resize fixture',record=await ctx.sealVaultDrafts(data,pass);
  assert.match(record,/^pending:v16\./);
  const copy=await ctx.readDiary(record,pass);
  assert.equal(copy.pending[0].value.items[1].qty,'50 g');
  assert.equal(copy.routines[key].items[1].qty,'50 g');
  assert.ok(!ctx.samePrivateRoutine(copy,edit));
  const result=ctx.privateRoutineResult(copy.pending[1]);
  assert.deepEqual(structuredClone(result.items),[{name:'Pear',qty:'75.5 g',per100:pear.per100,fat:0,iron_mg:0.02*0.755}]);
  copy.routines=ctx.privateRoutines({[key]:result});
  assert.ok(ctx.samePrivateRoutine(copy,edit));
  assert.equal(ctx.privateRoutineChoices(copy,date).length,0);
});

test('offline routine changes keep original portions, block stale prompts and leave intake intact',async()=>{
  const {ctx}=app('de');
  Object.assign(ctx,{crypto:require('node:crypto').webcrypto,TextEncoder,TextDecoder,atob,btoa});
  const key='c'.repeat(32),date='2026-03-29';
  const routine={time:'08:15',name:'A <roll>',weekdays:[7],items:[
    {name:'Oats',qty:'100 g',kcal:311,private:'omit'},{name:'Pear',qty:'50 g',fiber:0}]};
  const data={...ctx.vaultSnapshot({days:{},routines:{[key]:routine}},date,['routine']),pending:[],zone:'UTC'};
  const meal=ctx.privateRoutineEntry({date:{value:date},routine:{value:key},consumed:{checked:true}},data);
  data.pending.push(meal);
  const plan={name:'Brunch',time:'10:30',weekdays:[6,7],keep:[1]};
  const change=(p)=>ctx.privateRoutineChange(data,key,p);
  for(const keep of [[],[-1],[0,0],[1,0],[2]])assert.throws(()=>change({...plan,keep}));
  assert.throws(()=>ctx.privateRoutineChange({...data,scope:[]},key,plan));
  const edit=change(plan),remove=change(null);
  assert.match(ctx.vaultEntrySummary(edit),/Bisher: .*So[\s\S]*Neu: .*Sa So[\s\S]*Brunch/);
  assert.match(ctx.vaultEntrySummary(remove),/Mahlzeit löschen/);
  data.pending.push(edit);
  assert.throws(()=>change(null));
  assert.equal(ctx.privateRoutineChoices(data,date).length,0);
  const record=await ctx.sealVaultDrafts(data,'routine change fixture');
  const copy=await ctx.readDiary(record,'routine change fixture');
  assert.ok(!JSON.stringify(copy).includes('omit'));
  copy.routines[key].name='Changed';
  assert.equal(copy.pending[1].expected.name,'A <roll>');
  assert.equal(copy.pending[0].value.items.length,2);
  assert.ok(!ctx.samePrivateRoutine(copy,edit));
  copy.routines[key]=ctx.privateRoutineResult(edit);
  assert.equal(copy.routines[key].items[0].fiber,0);
  assert.ok(ctx.samePrivateRoutine(copy,edit));
  assert.ok(!ctx.samePrivateRoutine(copy,remove));
  delete copy.routines[key];
  assert.ok(ctx.samePrivateRoutine(copy,remove));
});

test('offline meal grouping is encrypted, reversible and sends only the selected portions',async()=>{
  const {ctx}=app();
  Object.assign(ctx,{crypto:require('node:crypto').webcrypto,TextEncoder,TextDecoder,atob,btoa});
  const date='2026-03-29',phrase='offline-only test phrase';
  const first={id:'a',date,field:'meal',value:{time:'07:10',source:'manual entry',name:'Pear',
    items:[{name:'Pear',qty:'100 g',kcal:42,fat:0,override:true}]}};
  const second={id:'b',date,field:'meal',value:{time:'09:45',source:'My foods',name:'Rice',
    items:[{name:'Rice',qty:'50 g',foodId:'sample',per100:{kcal:351},kcal:175.5}]}};
  const water={id:'c',date,field:'water',value:100};
  const rows=[first,water,second];
  const exact='🍎'.repeat(119)+'2';
  assert.throws(()=>ctx.combineVaultMeals(rows,[0,2],exact+'3','12:05'));
  const boundary=ctx.combineVaultMeals(rows,[0,2],' '+exact+' ','12:05');
  assert.equal(boundary[0].value.name,exact);
  assert.equal(boundary[1],water);
  const pending=ctx.combineVaultMeals(rows,[0,2],' Lunch <test> ','12:05');
  const grouped=pending[0];
  assert.equal(pending.length,2);
  assert.equal(pending[1],water);
  assert.equal(grouped.value.name,'Lunch <test>');
  assert.match(ctx.vaultEntrySummary(grouped),/12:05 · Lunch <test>\nPear.*42 kcal.*\nRice.*175.5 kcal/);
  assert.match(grouped.id,/^[a-f0-9]{32}$/);
  const sealed=await ctx.sealVaultDrafts({generation:'fixture',pending},phrase);
  assert.match(sealed,/^pending:v2\./);
  assert.equal(sealed.replace(/^pending:/,'').split('.').length,4);
  assert.ok(!sealed.includes('Lunch <test>'));
  const copy=await ctx.readDiary(sealed,phrase);
  const op=ctx.vaultOperation(copy,copy.pending[0]);
  assert.equal(op.value.items.length,2);
  assert.equal(op.id,grouped.id);
  assert.ok(!('portions' in op)&&!('portions' in op.value));
  const split=ctx.splitVaultMeal(copy.pending,0);
  for(const [i,row] of [first,second,water].entries()){
    assert.deepEqual(JSON.parse(JSON.stringify(split[i].value)),row.value);
    if(i<2)assert.notEqual(split[i].id,row.id);
  }
  assert.equal((await ctx.sealVaultDrafts({pending:split},phrase)).replace(/^pending:/,'').split('.').length,3);
  for(const bad of [water,grouped,{...second,sent:true},{...second,conflict:'changed'},
    {...second,date:'2026-03-30'},{...second,value:{...second.value,routineId:'r'}}]){
    assert.throws(()=>ctx.combineVaultMeals([first,bad],[0,1],'Lunch','12:00'));
  }
  for(const indices of [[0],[0,0],[0,5]])assert.throws(()=>ctx.combineVaultMeals(rows,indices,'Lunch','12:00'));
  assert.throws(()=>ctx.combineVaultMeals(rows,[0,2],' ','12:00'));
  assert.throws(()=>ctx.splitVaultMeal([{...grouped,sent:true}],0));
});

test('encrypted pending records preserve operation identity and exclude local review flags on send',async()=>{
  const {ctx}=app();
  Object.assign(ctx,{crypto:require('node:crypto').webcrypto,TextEncoder,TextDecoder,atob,btoa});
  const fields={date:{value:'2026-03-29'},time:{value:'20:05'},kind:{value:'meal'},food:{value:' Pear '},
    grams:{valueAsNumber:120},kcal:{valueAsNumber:72},protein:{valueAsNumber:1},fat:{valueAsNumber:0},carbs:{valueAsNumber:17}};
  const entry=ctx.newVaultEntry(fields),data={generation:'g',pending:[{...entry,sent:true}]};
  const sealed='pending:'+await ctx.sealDiary(data,'offline-only test phrase');
  const copy=await ctx.readDiary(sealed,'offline-only test phrase');
  const op=ctx.vaultOperation(copy,copy.pending[0]);
  assert.equal(op.date,'2026-03-29');
  assert.equal(op.value.name,'Pear');
  assert.equal(op.value.items[0].fat,0);
  assert.equal(op.value.time,'20:05');
  assert.match(op.id,/^[0-9a-f]{32}$/);
  assert.equal(JSON.stringify(op),JSON.stringify(ctx.vaultOperation(data,entry)));
  assert.ok(!('sent' in op));
  const water=ctx.newVaultEntry({...fields,kind:{value:'water'},water:{valueAsNumber:250}});
  assert.equal(water.value,250);
  assert.equal(water.field,'water');
  assert.notEqual(water.id,op.id);
});

test('private medication positions distinguish saved siblings before filtering and stay out of drafts',()=>{
  for(const language of ['en','de']){
    const {ctx,run}=app(),date='2026-03-29',de=language==='de';
    run("DATA=null;authLanguage='"+language+"'");
    ctx.crypto=require('node:crypto').webcrypto;
    const record=de?'Eintrag ':'Record ',schedule=de?'Zeitplan ':'Schedule ';
    const plan={name:'Trial <A>',dose:'1 unit',weekdays:[7],time:'09:15',start:date,end:null};
    const taken={name:'Trial <A>',dose:'1 unit',time:'10:00',scheduled:null,timezone:'UTC',
      status:'taken',effect:null,note:'private one'};
    const doses={a:taken,b:{...taken,note:'private two'},c:{...taken,status:'skipped',scheduled:'11:00',time:null}};
    const plans={a:plan,b:plan,d:plan,e:plan,f:{...plan,time:'08:00',weekdays:[1]}};
    const data={scope:['dose'],plans,days:[{date,doses}],pending:[],zone:'UTC'};
    const initial=structuredClone(data);
    const html=ctx.vaultPlanForm(data);
    assert.deepEqual([...html.matchAll(/<option value="(.)" [^>]*>([^·]+) ·/g)].map(m=>[m[1],m[2]]),
      ['f','a','b','d','e'].map((key,i)=>[key,schedule+(i+1)]));
    const options=[],choice={replaceChildren:o=>options.splice(0,options.length,o),add:o=>options.push(o)};
    ctx.Option=function(text,value){Object.assign(this,{text,value})};
    const elements={date:{value:date},doseChoice:choice};
    for(const key of ['medicine','dose','doseState','doseClock','doseEffect','doseNote'])elements[key]={};
    const nodes={},form={elements,querySelector:s=>nodes[s]??={},querySelectorAll:()=>[]};
    ctx.wireVaultDose(form,data);
    const labels=[record+1,record+2,record+3,schedule+4,schedule+5];
    assert.deepEqual(options.slice(2).map(o=>o.value),['c','a','b','d','e']);
    assert.deepEqual(options.slice(2).map(o=>o.text.split(' · ')[0]),labels);
    assert.doesNotMatch(options.map(o=>o.text).join(' '),/private/);
    for(const [i,option] of options.slice(2).entries()){
      choice.value=option.value;choice.onchange();
      assert.equal(nodes['#doseSpacing'].hidden,false);
      assert.ok(nodes['#doseSpacing'].textContent.includes(labels[i]));
    }
    choice.value='b';choice.onchange();
    assert.equal(elements.doseNote.value,'private two');
    elements.doseEffect.value='helped';
    const row=ctx.newVaultDose(elements,data);
    assert.deepEqual(structuredClone(row.value),{key:'b',entry:{...doses.b,effect:'helped'}});
    assert.equal(row.expected,doses.b);
    assert.deepEqual(data,initial);
    data.pending=[row,{field:'medicationPlan',value:{key:'d'}}];
    ctx.wireVaultDose(form,data);
    assert.ok(options.find(o=>o.value==='b').disabled);
    assert.ok(!options.some(o=>o.value==='d'));
    assert.ok(options.at(-1).text.startsWith(schedule+5));
    ctx.wireVaultDose(form,data,row);
    assert.equal(choice.disabled,true);
    assert.equal(nodes['#doseSpacing'].textContent,'');
    assert.equal(nodes['#doseSpacing'].hidden,true);
  }
});

test('private medication schedule selection repeats the saved position without using it as a key',()=>{
  const {ctx}=app('de');
  ctx.crypto=require('node:crypto').webcrypto;
  const date='2026-03-29',a='a'.repeat(32),b='b'.repeat(32);
  const plan={name:'Trial',dose:'1 unit',weekdays:[7],time:'09:15',start:date,end:null};
  const data={plans:{[a]:plan,[b]:{...plan}},zone:'UTC',scope:['dose'],pending:[]};
  const nodes={},fields={planKey:{},medicine:{},dose:{},start:{},end:{},clock:{},weekday:[{value:'7'}]};
  const form={elements:fields,querySelector:s=>nodes[s]??={}};
  const saved=[],messages=[];
  ctx.confirm=text=>{messages.push(text);return messages.length>1};
  ctx.wireVaultPlan(form,data,row=>saved.push(row));
  fields.planKey.value=b;
  fields.planKey.onchange();
  assert.match(nodes['#planSpacing'].textContent,/Zeitplan 2/);
  nodes['[data-remove-plan]'].onclick();
  assert.equal(saved.length,0);
  fields.clock.value='09:30';
  form.onsubmit({preventDefault(){}});
  assert.deepEqual(messages.map(text=>text.split('\n')[0]),['Zeitplan 2','Zeitplan 2']);
  assert.deepEqual(structuredClone(saved[0].value),{key:b,plan:{...plan,time:'09:30'},timezone:'UTC'});
  fields.planKey.value='';
  fields.planKey.onchange();
  assert.ok(nodes['#planSpacing'].hidden);
  assert.equal(nodes['#planSpacing'].textContent,'');
});

test('private medication options distinguish spacing in the unlock language and keep keys and pending flags',()=>{
  const {ctx,run}=app();
  const date='2026-03-29',a='a'.repeat(32),b='b'.repeat(32);
  const plan={name:'Trial <A>',dose:'1 unit',weekdays:[7],time:'09:15',start:date,end:null};
  const alt={...plan,name:'Trial  <A>',dose:' 1 unit'};
  const data={scope:['dose'],plans:{[a]:plan,[b]:alt},days:[],pending:[],zone:'UTC'};
  run("DATA=null;authLanguage='de'");
  const html=ctx.vaultPlanForm(data);
  assert.match(html,/Trial  &lt;A&gt;.*Name · Leerzeichen: 2 nach Wort 1.*Dosis · Leerzeichen: 1 am Anfang/);
  assert.doesNotMatch(html,/<A>|Spaces:/);
  const options=[],choice={replaceChildren:o=>options.splice(0,options.length,o),add:o=>options.push(o)};
  ctx.Option=function(text,value){Object.assign(this,{text,value})};
  const elements={date:{value:date},doseChoice:choice};
  for(const key of ['medicine','dose','doseState','doseClock','doseEffect','doseNote'])elements[key]={};
  const nodes={},form={elements,querySelector:s=>nodes[s]??={},querySelectorAll:()=>[]};
  data.pending=[{date,field:'dose',value:{key:a}}];
  ctx.wireVaultDose(form,data);
  assert.deepEqual(options.slice(2).map(o=>[o.value,o.disabled]),[[a,true],[b,false]]);
  assert.doesNotMatch(options[2].text,/Leerzeichen/);
  assert.match(options[3].text,/Leerzeichen: 2 nach Wort 1/);
  choice.value=b;choice.onchange();
  assert.equal(elements.medicine.value,alt.name);
  assert.match(nodes['#doseSpacing'].textContent,/Dosis · Leerzeichen: 1 am Anfang/);
  choice.value='new';choice.onchange();
  assert.equal(nodes['#doseSpacing'].textContent,'');
});

test('medication schedule dates must fit the diary calendar before saving or sealing',()=>{
  const {ctx}=app();
  ctx.crypto=require('node:crypto').webcrypto;
  const data={scope:['dose'],zone:'UTC',pending:[]};
  const draft=(start,end)=>ctx.vaultPlanEntry(data,'',{
    name:'Example',dose:'1 unit',weekdays:[7],time:'09:15',start,end
  });
  for(const date of ['20266-03-29','02026-03-29','0000-01-01','2026-02-29','2026-04-31','2026-3-29','']){
    assert.throws(()=>draft(date,null),'invalid start: '+date);
    assert.throws(()=>draft('0001-01-01',date),'invalid end: '+date);
  }
  for(const date of ['0001-01-01','2000-02-29','9999-12-31']){
    assert.equal(draft(date,null).date,date);
    assert.equal(draft(date,date).value.plan.end,date);
  }
  assert.throws(()=>draft('2026-04-01','2026-03-31'));
  assert.equal(ctx.vaultPlanForm(data).match(/min="0001-01-01" max="9999-12-31"/g).length,2);
});

test('offline medication schedule changes are separate from dose history and keep the original comparison',async()=>{
  const {ctx}=app('de');
  Object.assign(ctx,{crypto:require('node:crypto').webcrypto,TextEncoder,TextDecoder,atob,btoa});
  const key='a'.repeat(32),date='2026-03-29',zone='Europe/Vienna';
  const old={name:'Example <x>',dose:'1 unit',weekdays:[7],time:'09:15',start:date,end:null};
  const plan={...old,dose:'2 units',end:'2026-04-15'};
  const data={scope:[],plans:{[key]:old},days:[],pending:[],zone};
  assert.throws(()=>ctx.vaultPlanEntry(data,key,plan));
  data.scope=['dose'];
  assert.match(ctx.vaultPlanForm(data),/Example &lt;x&gt;/);
  assert.throws(()=>ctx.vaultPlanEntry(data,'',null));
  assert.throws(()=>ctx.vaultPlanEntry(data,key,{...plan,weekdays:[]}));
  assert.throws(()=>ctx.vaultPlanEntry(data,key,{...plan,end:'2025-01-01'}));
  assert.equal(ctx.vaultDoseChoices(data,date).length,1);
  const create=ctx.vaultPlanEntry(data,'',plan),edit=ctx.vaultPlanEntry(data,key,plan),remove=ctx.vaultPlanEntry(data,key,null);
  assert.equal(create.value.key,create.id);
  assert.equal(create.expected,null);
  assert.match(ctx.vaultEntrySummary(edit),/Bisher: .*1 unit.*\nNeu: .*2 units/);
  assert.match(ctx.vaultEntrySummary(remove),/Medikamentenplan löschen/);
  data.pending=[edit];
  assert.throws(()=>ctx.vaultPlanEntry(data,key,null));
  assert.equal(ctx.vaultDoseChoices(data,date).length,0);
  const record=await ctx.sealVaultDrafts(data,'offline schedule fixture');
  assert.match(record,/^pending:v5\./);
  assert.ok(!record.includes('Example'));
  const copy=await ctx.readDiary(record,'offline schedule fixture');
  copy.plans[key]=plan;
  assert.equal(ctx.vaultOperation(copy,copy.pending[0]).expected.dose,'1 unit');
  const server={settings:{timezone:zone},medicationPlans:{[key]:plan}};
  assert.ok(ctx.sameVaultPlan(server,edit));
  assert.ok(!ctx.sameVaultPlan({...server,settings:{timezone:'UTC'}},edit));
  assert.ok(ctx.scheduleZoneChanged(edit,'UTC'));
  assert.ok(!ctx.sameVaultPlan(server,remove));
  delete server.medicationPlans[key];
  assert.ok(ctx.sameVaultPlan(server,remove));
  assert.ok(!ctx.sameVaultPlan({...server,settings:{timezone:'UTC'}},remove));
  data.pending=[{field:'dose',value:{key,plan:old}}];
  assert.throws(()=>ctx.vaultPlanEntry(data,key,plan));
});

test('encrypted medication is opt-in, gated and never turns a plan into a dose',()=>{
  const {ctx}=app();
  const date='2026-03-29',key='a'.repeat(32);
  const plan={name:'Sample',dose:'1 unit',weekdays:[7],time:'09:00',start:date,end:date};
  const previous={name:'Old name',dose:'2 units',scheduled:'08:15',time:'08:23',status:'taken',
    timezone:'UTC',effect:null,note:'private note'};
  const data={profile:{chronic_illness:false},days:{[date]:{doses:{[key]:previous}}},medicationPlans:{[key]:plan}};
  const snapshot=()=>ctx.vaultSnapshot(data,date,['dose']);
  assert.doesNotMatch(JSON.stringify(snapshot()),/Sample|Old name|private note/);
  data.profile.chronic_illness=true;
  assert.doesNotMatch(JSON.stringify(ctx.vaultSnapshot(data,date)),/Sample|Old name|private note/);
  const copy=snapshot();
  previous.note='later change';
  const choices=ctx.vaultDoseChoices(copy,date);
  assert.equal(choices.length,1);
  assert.equal(choices[0].expected.note,'private note');
  assert.equal(choices[0].entry.name,'Old name');
  assert.equal(ctx.vaultDoseChoices(copy,'2026-04-05').length,0);
  delete data.days[date];
  const empty=snapshot();
  assert.equal(empty.days.length,0);
  const prompt=ctx.vaultDoseChoices(empty,date)[0];
  assert.equal(prompt.expected,null);
  assert.equal(prompt.entry.status,undefined);
  assert.equal(prompt.entry.time,undefined);
  assert.equal(prompt.entry.scheduled,'09:00');
});

test('keyed removal targets only a saved dose or attack and never a schedule',async()=>{
  const {ctx}=app();
  Object.assign(ctx,{crypto:require('node:crypto').webcrypto,TextEncoder,TextDecoder,atob,btoa});
  const date='2026-03-29',key='a'.repeat(32),other='b'.repeat(32),plan='c'.repeat(32);
  const dose={time:'09:15',name:'Example',dose:'1 unit',status:'taken',note:'private note'};
  const attack={start:'09:10',pain:0,aura:false,triggers:'private note'};
  const day={date,doses:{[key]:dose,[other]:dose},attacks:{[key]:attack,[other]:attack}};
  const data={days:[day],scope:['dose'],plans:{[plan]:{}},pending:[]};
  assert.equal(ctx.vaultRemoval(data,date,'attack',key),null);
  data.scope.push('attack');
  for(const field of data.scope){
    for(const choice of [undefined,'new',plan])assert.equal(ctx.vaultRemoval(data,date,field,choice),null);
    const draft=ctx.vaultRemoval(data,date,field,key);
    assert.equal(draft.expected,day[field+'s'][key]);
    assert.deepEqual({...draft.value},{key,entry:null});
    assert.match(ctx.vaultEntrySummary(draft),/Remove saved entry/);
    assert.equal(ctx.vaultRemovalSurvives(day,draft),true);
    assert.equal(ctx.vaultRemovalSurvives({[field+'s']:{[other]:draft.expected}},draft),false);
    assert.equal(ctx.vaultRemovalSurvives(undefined,draft),false);
    data.pending.push(draft);
    assert.equal(ctx.vaultRemoval(data,date,field,key),null);
    assert.ok(ctx.vaultRemoval(data,date,field,other));
  }
  const record=await ctx.sealVaultDrafts(data,'temporary phrase');
  assert.match(record,/^pending:v7\./);
  assert.ok(!record.includes('private note'));
  const restored=await ctx.readDiary(record,'temporary phrase');
  assert.deepEqual(JSON.parse(JSON.stringify(restored)),JSON.parse(JSON.stringify(data)));
});

test('effect edits preserve exact medication groups, plan text and untouched note line endings',()=>{
  const {ctx}=app();
  ctx.crypto=require('node:crypto').webcrypto;
  const date='2026-03-29',key='a'.repeat(32),zone='UTC';
  const plan={name:' Example ',dose:' 1 unit ',weekdays:[7],time:'09:00',start:date,end:null};
  const entry={name:plan.name,dose:plan.dose,status:'taken',scheduled:plan.time,timezone:zone,
    time:'09:14',effect:null,note:'\n first\rsecond\r\n '};
  const data={scope:['dose'],days:[{date,doses:{[key]:entry}}],zone,plans:{[key]:plan}};
  const fields={date:{value:date},doseChoice:{value:key},medicine:{value:entry.name},dose:{value:entry.dose},
    doseState:{value:'taken'},doseClock:{value:entry.time},doseEffect:{value:'partial'},
    doseNote:{value:'\n first\nsecond\n '}};
  const draft=ctx.newVaultDose(fields,data);
  assert.deepEqual({...draft.value.entry},{...entry,effect:'partial'});
  const other={...entry,name:'Example',dose:'1 unit'};
  assert.equal(ctx.reportedEffects([{date,entry:other},{date,entry:draft.value.entry}]).length,2);
  fields.doseEffect.value='helped';
  const revision=ctx.newVaultDose(fields,data,draft);
  assert.deepEqual({...revision.value.entry},{...entry,effect:'helped'});
  data.days=[];
  fields.doseNote.value=' new note ';
  const scheduled=ctx.newVaultDose(fields,data);
  assert.deepEqual({...scheduled.value.entry},{...entry,note:'new note',effect:'helped'});
  fields.dose.value=' 2 units ';
  assert.equal(ctx.newVaultDose(fields,data).value.entry.dose,'2 units');
  fields.doseChoice.value='new';
  assert.equal(ctx.newVaultDose(fields,data).value.entry.name,'Example');
});

test('unsupported dose zones allow effect and note edits only with the original status and clock',()=>{
  for(const status of ['taken','skipped']){
    const {ctx}=app();
    ctx.crypto=require('node:crypto').webcrypto;
    const date='2026-03-29',key='a'.repeat(32),timezone='Missing/Test';
    const time=status==='taken'?'09:14':null;
    const entry={name:'Example',dose:'1 unit',status,scheduled:'08:00',timezone,time,effect:null,note:''};
    const data={scope:['dose'],days:[{date,doses:{[key]:entry}}],zone:'UTC'};
    const fields=Object.fromEntries(Object.entries({date,doseChoice:key,medicine:entry.name,dose:entry.dose,
      doseState:status,doseClock:time||'',doseEffect:'partial',doseNote:'edited'}).map(([k,value])=>[k,{value}]));
    const draft=ctx.newVaultDose(fields,data);
    assert.deepEqual({...draft.value.entry},{...entry,effect:time?'partial':null,note:'edited'});
    fields.doseNote.value='revised';
    const revised=ctx.newVaultDose(fields,data,draft);
    assert.deepEqual({...revised.value.entry},{...draft.value.entry,note:'revised'});
    assert.equal(revised.expected,entry);
    fields.doseClock.value='09:15';
    if(time)assert.throws(()=>ctx.newVaultDose(fields,data));
    fields.doseState.value=time?'skipped':'taken';
    assert.throws(()=>ctx.newVaultDose(fields,data,draft));
    assert.equal(ctx.doseTimeValid(date,'taken','09:14',timezone,null),false);
    assert.equal(ctx.doseTimeValid(date,'skipped',null,timezone,null),true);
  }
});

test('private dose drafts keep record identity, enforce local times and exclude skipped effects',()=>{
  const {ctx,run}=app();
  ctx.crypto=require('node:crypto').webcrypto;
  run("DATA=null;authLanguage='de'");
  const date='2026-03-29',zone='Europe/Vienna',key='a'.repeat(32);
  const data={scope:['dose'],days:[],zone,plans:{[key]:{name:'Sample',dose:'1 unit',weekdays:[7],time:'09:00',start:date,end:null}}};
  const fields={date:{value:date},doseChoice:{value:key},medicine:{value:'Sample'},dose:{value:'1 unit'},
    doseState:{value:''},doseClock:{value:'02:10'},doseEffect:{value:'helped'},doseNote:{value:'<note>'}};
  assert.throws(()=>ctx.newVaultDose(fields,data));
  fields.doseState.value='taken';
  assert.throws(()=>ctx.newVaultDose(fields,data));
  fields.doseClock.value='09:14';
  const first=ctx.newVaultDose(fields,data);
  assert.equal(first.value.key,key);
  assert.equal(first.value.entry.effect,'helped');
  data.plans[key].time='11:00';
  assert.equal(first.value.plan.time,'09:00');
  assert.match(ctx.vaultEntrySummary(first),/Eingenommen/);
  fields.doseState.value='skipped';
  const edited=ctx.newVaultDose(fields,data,first);
  assert.notEqual(edited.id,first.id);
  assert.equal(edited.value.key,key);
  assert.equal(edited.value.entry.time,null);
  assert.equal(edited.value.plan.time,'09:00');
  assert.equal(edited.value.entry.effect,null);
  fields.doseChoice.value='new';
  const other=ctx.newVaultDose(fields,data);
  assert.notEqual(other.value.key,key);
  assert.equal(other.value.entry.scheduled,null);
  assert.throws(()=>ctx.newVaultDose(fields,data,first));
  assert.throws(()=>ctx.newVaultDose(fields,{...data,scope:[]}));
  fields.doseChoice.value=other.value.key;
  assert.equal(ctx.newVaultDose(fields,data,other).value.key,other.value.key);
});

test('daily snapshot uses only explicitly selected fields and limits health to enabled profiles',()=>{
  const {ctx}=app();
  const date='2026-03-29',scope=['weight','note','sleep','wellbeing','attacks','doses'];
  const day={weight:72,note:'private line',sleep:{minutes:0,quality:null,other:'omit'},
    wellbeing:{fatigue:0,pem:'no',energy:null,exertion:3,other:'omit'},doses:{a:'omit'},attacks:{b:'omit'}};
  const data={profile:{chronic_illness:true},days:{[date]:day}};
  const snap=keys=>JSON.parse(JSON.stringify(ctx.vaultSnapshot(data,date,keys)));
  assert.deepEqual(snap().days,[]);
  assert.deepEqual(snap(['note']).days[0],{date,note:day.note,water:null,meals:[]});
  const full=snap(scope);
  assert.deepEqual(full.scope,['weight','note','sleep','wellbeing']);
  assert.equal(full.days[0].sleep.minutes,0);
  assert.equal(full.days[0].wellbeing.fatigue,0);
  assert.doesNotMatch(JSON.stringify(full),/omit|doses|attacks|profile/);
  data.profile.chronic_illness=false;
  assert.deepEqual(snap(full.scope).scope,['weight','note']);
  assert.doesNotMatch(JSON.stringify(snap(full.scope)),/sleep|wellbeing/);
});

test('daily encrypted edits keep comparison values across refresh and lost responses',async()=>{
  const {ctx}=app();
  Object.assign(ctx,{crypto:require('node:crypto').webcrypto,TextEncoder,TextDecoder,atob,btoa});
  const date='2026-03-29',scope=['weight','note','sleep','wellbeing'];
  const data={days:[{date,note:'before',weight:61}],scope,generation:'g'};
  const number=n=>({value:String(n),valueAsNumber:n});
  const create=(field,fields)=>ctx.newVaultEntry({date:{value:date},kind:{value:field},...fields},data);
  const entry=create('note',{note:{value:'after'}});
  assert.equal(create('weight',{weight:number(62)}).expected,61);
  assert.throws(()=>create('weight',{weight:number(NaN)}));
  assert.throws(()=>create('note',{note:{value:'  '}}));
  const night={hours:number(0),minutes:number(0),quality:{value:''}};
  assert.equal(create('sleep',night).value.minutes,0);
  assert.throws(()=>create('sleep',{...night,quality:number(4)}));
  const empty={value:''},ratings={energy:empty,fatigue:empty,exertion:empty,pem:empty};
  assert.throws(()=>create('wellbeing',ratings));
  const check=create('wellbeing',{...ratings,fatigue:number(0)});
  assert.equal(check.value.energy,null);
  assert.equal(check.value.fatigue,0);
  assert.equal(check.expected,null);
  data.days[0].note='other device';
  const sealed=await ctx.sealDiary({...data,pending:[{...entry,sent:true}]},'synthetic passphrase');
  const restored=await ctx.readDiary(sealed,'synthetic passphrase');
  const op=ctx.vaultOperation(restored,restored.pending[0]);
  assert.equal(op.expected,'before');
  assert.equal(op.value,'after');
  assert.equal(op.id,entry.id);
  assert.ok(!('sent' in op));
});

test('offline copy retains only meal display fields and water within 30 calendar days',()=>{
  const {ctx}=app();
  const day={note:'omit',symptoms:{pain:7},wellbeing:{energy:0},water:123,
    meals:[{name:'Lunch',source:'omit',items:[{name:'Test',qty:'100 g',kcal:42,brand:'omit',code:'omit'}]}]};
  const data={profile:{name:'omit'},days:{'2024-01-31':day,'2024-02-01':day,'2024-03-01':day,
    '2024-03-02':day,'2024-02-20':{weight:50,note:'omit'}}};
  const snapshot=JSON.parse(JSON.stringify(ctx.vaultSnapshot(data,'2024-03-01')));
  assert.deepEqual(snapshot.days.map(d=>d.date),['2024-03-01','2024-02-01']);
  assert.doesNotMatch(JSON.stringify(snapshot),/omit|symptoms|wellbeing|profile|weight/);
  assert.equal(snapshot.days[0].water,123);
  assert.equal(snapshot.days[0].meals[0].items[0].kcal,42);
});

test('whole meal removal is distinct, scoped, exclusive per day and protects newer meals',async()=>{
  const {ctx}=app();
  Object.assign(ctx,{crypto:require('node:crypto').webcrypto,TextEncoder,TextDecoder,atob,btoa});
  const date='2026-03-29',meal={name:'Oats',routineId:'d'.repeat(32),notes:'private',items:[{name:'Oats'}]};
  const other={name:'Rice',items:[{name:'Rice'}]};
  const data={...ctx.vaultSnapshot({days:{[date]:{meals:[meal,other]}}},date,[],false,true),pending:[]};
  const [first,second]=ctx.mealCorrectionChoices(data);
  const remove=()=>ctx.mealRemovalDraft(data,first);
  data.editMeals=false;
  assert.equal(remove(),null);
  data.editMeals=true;
  data.days[0].originalMeals.push(structuredClone(meal));
  assert.equal(remove(),null);
  data.days[0].originalMeals.pop();
  data.pending=[ctx.mealCorrectionDraft(data,second,'Lunch','12:00',[0])];
  assert.equal(remove(),null);
  data.pending=[];
  const row=remove();
  data.pending.push(row);
  assert.equal(ctx.mealCorrectionChoices(data).length,0);
  assert.equal(remove(),null);
  assert.match(ctx.vaultEntrySummary(row),/Remove entire meal #1/);
  assert.doesNotMatch(ctx.vaultEntrySummary(row),/private/);
  assert.equal(ctx.vaultRemovalSurvives({meals:[other]},row),false);
  assert.equal(ctx.vaultRemovalSurvives({meals:[other,meal]},row),true);
  assert.equal(ctx.vaultRemovalSurvives({meals:[{...meal,name:'New'}]},row),true);
  const pass='synthetic meal test';
  const sealed=await ctx.sealVaultDrafts(data,pass);
  assert.match(sealed,/^pending:v12\./);
  const [saved]=(await ctx.readDiary(sealed,pass)).pending;
  assert.equal(saved.expected.notes,'private');
  assert.equal(saved.value.index,0);
});

test('meal correction opt-in freezes full original, selected portions and version guard',async()=>{
  const {ctx}=app();
  Object.assign(ctx,{crypto:require('node:crypto').webcrypto,TextEncoder,TextDecoder,atob,btoa});
  const date='2026-03-29',meal={name:'Rice <test>',time:'12:00',notes:'private',routineId:'d'.repeat(32),
    items:[{name:'Rice',kcal:130},{name:'Pear',kcal:70,extra:{flag:true}}]};
  const source={days:{[date]:{meals:[meal]}}};
  assert.doesNotMatch(JSON.stringify(ctx.vaultSnapshot(source,date)),/private|extra|routineId/);
  const data={...ctx.vaultSnapshot(source,date,[],false,true),generation:'g',pending:[]};
  const [choice]=ctx.mealCorrectionChoices(data);
  const draft=keep=>ctx.mealCorrectionDraft(data,choice,'Lunch','12:15',keep);
  for(const keep of [[],[1,1],[1,0],[2],[-1]])assert.throws(()=>draft(keep));
  const row=draft([1]);
  data.pending.push(row);
  assert.throws(()=>draft([0]));
  choice.meal.notes='changed';
  const pass='synthetic meal test';
  const sealed=await ctx.sealVaultDrafts(data,pass);
  assert.match(sealed,/^pending:v11\./);
  const [saved]=(await ctx.readDiary(sealed,pass)).pending;
  assert.equal(saved.expected.notes,'private');
  assert.match(ctx.vaultEntrySummary(saved),/Before: 12:00.*Rice/);
  assert.doesNotMatch(ctx.vaultEntrySummary(saved),/private/);
  const corrected={...meal,time:'12:15',name:'Lunch',items:[meal.items[1]]};
  assert.ok(ctx.sameSavedRecord(corrected,ctx.correctedMeal(saved)));
  assert.ok(!ctx.sameSavedRecord(meal,ctx.correctedMeal(saved)));
  assert.ok(!ctx.sameSavedRecord(undefined,ctx.correctedMeal(saved)));
});

test('encrypted meal and schedule editors distinguish saved amounts from live resize previews',()=>{
  for(const language of ['en','de'])for(const id of ['privateMealCorrection','privateSavedRoutine']){
    const {ctx}=app(language),de=language==='de';
    const item={name:'Oats <A>',qty:'50 g',brand:'A & B',note:'not a portion label',
      kcal:100,protein:5,fat:0,per100:{kcal:200,protein:10,fat:0},serving:{g:32.5}};
    const items=[{...item,override:true},item],before=structuredClone(items);
    const fieldset={},box={checked:true},preview={textContent:''};
    const input={dataset:{resize:'1'},valueAsNumber:50};
    const form={
      closest:()=>({id}),
      querySelector:s=>s==='.private-keep'?fieldset:s==='[name=keep][value="1"]'?box:
        s==='#'+id+'-amount-1'?preview:null,
      querySelectorAll:s=>s==='[data-resize]'||s==='[data-resize]:enabled'&&!input.disabled?[input]:[]
    };
    ctx.showSavedPortions(form,items);
    const markup=fieldset.innerHTML;
    assert.ok(markup.includes(de?'Gespeichert: ':'Saved: '));
    assert.match(markup,/Oats &lt;A&gt; · A &amp; B · 50 g · 100 kcal/);
    assert.doesNotMatch(markup,/not a portion label|data-resize="0"|<A>/);
    assert.ok(markup.includes('aria-describedby="'+id+'-amount-1"'));
    assert.ok(markup.includes('id="'+id+'-amount-1"')&&markup.includes('role="status"'));
    function resize(grams){
      input.valueAsNumber=grams;
      input.oninput();
      return preview.textContent;
    }
    const expected=de?'Neu: 75.5 g · 151 kcal · 7.55 g Eiweiß · — g Kohlenhydrate · 0 g Fett':
      'New: 75.5 g · 151 kcal · 7.55 g protein · — g carbs · 0 g fat';
    assert.equal(resize(75.5),expected);
    assert.deepEqual(structuredClone(ctx.portionChanges(form,items)),{1:75.5});
    box.checked=false;box.onchange();
    assert.ok(input.disabled);
    assert.equal(preview.textContent,'');
    assert.deepEqual(structuredClone(ctx.portionChanges(form,items)),{});
    box.checked=true;box.onchange();
    assert.ok(!input.disabled);
    assert.equal(preview.textContent,expected);
    for(const grams of [NaN,0,-1,50.05,100001]){
      assert.equal(resize(grams),de?'Gramm prüfen.':'Check grams.');
    }
    assert.match(resize(100),/100\.0 g · 200 kcal · 10 g/);
    assert.equal(resize(50),'');
    assert.deepEqual(items,before);
  }
});

test('resize saved grams without replacing unknown nutrients, overrides or metadata',async()=>{
  const {ctx}=app();
  Object.assign(ctx,{crypto:require('node:crypto').webcrypto,TextEncoder,TextDecoder,atob,btoa});
  const item={name:'Rice',qty:'50 g',per100:{iron_mg:0.02,fat:0},iron_mg:0.01,fat:0,
    extra:true,serving:{g:180}};
  const date='2026-03-29',meal={name:'Lunch',time:'12:00',items:[{...item,override:true},item]};
  const data={editMeals:true,days:[{date,originalMeals:[meal]}],pending:[]};
  const [choice]=ctx.mealCorrectionChoices(data);
  const draft=(resize,keep=[0,1])=>ctx.mealCorrectionDraft(data,choice,'Lunch','12:00',keep,[],resize);
  for(const grams of [0,-5,50,100001,0.01,1.25,true,'75',NaN])assert.throws(()=>draft({1:grams}));
  assert.throws(()=>draft({0:200}));
  assert.throws(()=>draft({1:200},[0]));
  for(const bad of [{qty:'1 bowl'},{iron_mg:0},{protein:4},{per100:null},{override:true}]){
    assert.equal(ctx.scaledSavedPortion({...item,...bad},75),null);
  }
  const row=draft({1:75.5}),pass='synthetic meal test';
  assert.match(ctx.vaultEntrySummary(row),/Before:.*\n[\s\S]*50 g[\s\S]*After:[\s\S]*75.5 g · — kcal/);
  const sealed=await ctx.sealVaultDrafts({pending:[row,{field:'mealCorrection',value:{add:[item]}}]},pass);
  assert.match(sealed,/^pending:v15\./);
  const [saved]=(await ctx.readDiary(sealed,pass)).pending;
  const [manual,result]=ctx.correctedMeal(saved).items;
  assert.equal(manual.qty,'50 g');
  assert.deepEqual(structuredClone(result),{...item,qty:'75.5 g',iron_mg:0.02*0.755});
  assert.equal(item.qty,'50 g');
});

test('meal corrections move only fresh same-day drafts and freeze their portions',async()=>{
  const {ctx}=app();
  Object.assign(ctx,{crypto:require('node:crypto').webcrypto,TextEncoder,TextDecoder,atob,btoa});
  const date='2026-03-29',meal={name:'Lunch',time:'12:00',items:[{name:'Rice',extra:true}]};
  const item={name:'Apple',qty:'75 g',fat:0,per100:{protein:0.01},private:'ignored'};
  const source={date,field:'meal',value:{items:[item,{name:'Pear',kcal:30}]}};
  const excluded=[{...source,sent:true},{...source,conflict:'routine'},{...source,date:'2026-03-28'},
    {...source,value:{...source.value,routineId:'a'.repeat(32)}},{...source,field:'routinePlan'}];
  const data={editMeals:true,days:[{date,originalMeals:[meal]}],pending:[source,...excluded]};
  const [choice]=ctx.mealCorrectionChoices(data);
  const draft=(keep,move)=>ctx.mealCorrectionDraft(data,choice,'Lunch','12:00',keep,move);
  for(const other of excluded)assert.throws(()=>draft([],[other]));
  assert.throws(()=>draft([],[source,source]));
  assert.throws(()=>draft([],[]));
  const row=draft([],[source]),append=draft([0],[source]);
  item.per100.protein=100;
  assert.equal(ctx.correctedMeal(append).items.length,3);
  assert.equal(ctx.correctedMeal(append).items[0].extra,true);
  const pass='synthetic meal test';
  const sealed=await ctx.sealVaultDrafts({pending:[row,{field:'routinePlan',expected:{timezone:'UTC'}}]},pass);
  assert.match(sealed,/^pending:v14\./);
  const [saved]=(await ctx.readDiary(sealed,pass)).pending;
  const items=ctx.correctedMeal(saved).items;
  assert.equal(items.length,2);
  assert.equal(items[0].per100.protein,0.01);
  assert.equal(items[0].fat,0);
  assert.ok(!('private' in items[0])&&!('kcal' in items[0]));
  assert.match(ctx.vaultEntrySummary(saved),/Moved drafts/);
});

test('encrypted meal history preserves unknowns, real zeros and small portions',async()=>{
  const {ctx}=app();
  Object.assign(ctx,{crypto:require('node:crypto').webcrypto,TextEncoder,TextDecoder,atob,btoa});
  const date='2026-03-29',tr=en=>en;
  const items=[{kcal:'100',protein:0},{carbs:null,fat:'',protein:0.001}];
  const snapshot=ctx.vaultSnapshot({days:{[date]:{meals:[{items}]}}},date);
  const phrase='synthetic only test';
  const copy=await ctx.readDiary(await ctx.sealDiary(snapshot,phrase),phrase);
  assert.equal(copy.nullableMealAmounts,true);
  const day=copy.days[0],[known,partial]=day.meals[0].items;
  assert.equal(known.kcal,100);
  assert.equal(ctx.vaultAmount(known.protein),'0');
  for(const field of ['kcal','fat','carbs']){
    assert.equal(partial[field],null);
    assert.equal(ctx.vaultAmount(partial[field]),'—');
  }
  assert.match(ctx.vaultEntrySummary({field:'meal',value:{name:'Sample',items:[partial]}}),/— kcal · 0\.001 g protein/);
  assert.equal(ctx.vaultEnergy(day,tr),'Calories incomplete');
  partial.kcal=known.kcal=0;
  assert.equal(ctx.vaultEnergy(day,tr),'0 kcal');
  partial.kcal=0.2;
  assert.equal(ctx.vaultEnergy(day,tr),'0.2 kcal');
  day.meals.push({items:[]});
  assert.equal(ctx.vaultEnergy(day,tr),'Calories incomplete');
  assert.equal(ctx.vaultEnergy({meals:[]},tr),'No meals');
});

test('offline diary Web Crypto round trip is separate from application login',async()=>{
  const {ctx,run}=app();
  Object.assign(ctx,{crypto:require('node:crypto').webcrypto,TextEncoder,TextDecoder,atob,btoa});
  const sample={days:[{name:'Ländle 🥗'}]},phrase='sample-only passphrase';
  const sealed=await ctx.sealDiary(sample,phrase);
  assert.ok(!sealed.includes('Ländle')&&!sealed.includes(phrase));
  assert.deepEqual(JSON.parse(JSON.stringify(await ctx.readDiary(sealed,phrase))),sample);
  await assert.rejects(ctx.readDiary(sealed,'wrong'));
  assert.equal(run('csrfToken'),'fixture');
  assert.equal(run('Object.keys(DATA.days).length'),0);
});

test('plate time uses the selected diary date and never substitutes now for a rejected choice',()=>{
  for(const language of ['en','de']){
    const {ctx,run}=app(language);
    run("DATA.settings.timezone='Europe/Vienna'");
    const nodes={};
    const querySelector=s=>nodes[s]??={querySelector,focus(){},reportValidity(){return !!this.value}};
    const clock=ctx.wirePlateTime({querySelector},'2026-03-29');
    const choose=nodes['#choosePlateTime'],input=nodes['input[type=time]'],error=nodes['[role=alert]'];
    clock.reset();
    assert.match(clock.read(),/^\d\d:\d\d$/);
    choose.checked=true;choose.onchange();
    assert.equal(nodes.span.textContent,'2026-03-29 · Europe/Vienna');
    assert.equal(input.disabled,false);
    assert.equal(clock.read(),null);
    for(const time of ['02:30','24:00','12:00:30']){
      input.value=time;
      assert.equal(clock.read(),null);
      assert.ok(error.textContent);
    }
    input.value='00:00';
    assert.equal(clock.read(),'00:00');
    run("DATA.settings.timezone='UTC'");
    assert.equal(clock.read(),null);
    assert.match(error.textContent,language==='de'?/Zeitzone geändert/:/Time zone changed/);
    clock.reset();
    assert.equal(input.value,'');
    assert.equal(input.disabled,true);
    choose.checked=true;choose.onchange();
    input.value='02:30';
    assert.equal(clock.read(),'02:30');
    clock.reset();
    run("DATA.settings.timezone='Missing/Test'");
    assert.equal(clock.read(),null);
  }
});

async function photoFixture(language='en'){
  const {ctx}=app(language);
  const nodes=new Map();
  function node(id){
    if(!nodes.has(id))nodes.set(id,{dataset:{},style:{},isConnected:true,querySelector:node,
      querySelectorAll:()=>[],scrollIntoView(){}});
    return nodes.get(id);
  }
  const edges=[20,10,20,10].map(valueAsNumber=>({valueAsNumber,previousElementSibling:{}}));
  node('#cropControls').querySelectorAll=()=>edges;
  const draws=[],decoded=[],closed=[];
  function frame(){
    return {style:{},cloneNode:frame,replaceWith(next){nodes.set('canvas',next)},
      scrollIntoView(options){this.scroll={...options}},
      getContext:()=>({fillRect(){},translate(){},rotate(){},resetTransform(){},
        drawImage(...args){draws.push(args)}})};
  }
  nodes.set('canvas',frame());
  const review=node('.vision-result'),button=node('[data-analyze]');
  review.replaceChildren=child=>{review.firstElementChild=child};
  const typed=node('.local-label-fields');
  typed.replaceChildren=()=>{typed.firstElementChild=null};
  node('#photoTools').closest=node;
  node('.meal-photo').open=node('.vision').open=true;
  node('.vision').querySelectorAll=()=>[button];
  button.dataset.analyze='label';
  node('#startCrop').focus=()=>{node('#startCrop').focused=true};
  node('input').focus=()=>{node('input').focused=true};
  ctx.stopScanner=()=>{};
  const file={type:'image/jpeg',size:1024};
  ctx.createImageBitmap=async source=>{
    // A phone can encode 1200×2000 pixels but display them as 2000×1200.
    // Never ask the decoder to reinterpret a crop of this oriented bitmap.
    assert.equal(source,file);
    const bitmap={width:2000,height:1200,close(){closed.push(bitmap)}};
    decoded.push(bitmap);
    return bitmap;
  };
  ctx.wirePhoto(node('host'));
  node('input').files=[file];
  await node('input').onchange();
  return {ctx,node,file,draws,decoded,closed,review,button};
}

test('failed or declined photo replacement keeps the old frame, both reviews, plate, clock and crop source',async()=>{
  for(const language of ['en','de']){
    const {ctx,node,file,review}=await photoFixture(language);
    const input=node('input'),tools=node('#photoTools'),typed=node('.local-label-fields');
    const current=node('canvas'),original=current.cloneNode,questions=[],sources=[];
    let accept=false,closed=0;
    ctx.confirm=message=>{questions.push(message);return accept};
    ctx.createImageBitmap=async source=>{
      sources.push(source);
      if(source.bad)throw Error('decode');
      return {width:source.width||2000,height:1200,close(){closed++}};
    };
    const model=review.firstElementChild={grams:75},manual=typed.firstElementChild={protein:0};
    assert.ok(tools.addPortion({name:'Rice',qty:'100 g',kcal:120}));
    node('#choosePlateTime').checked=true;
    node('input[type=time]').value='00:00';
    const plate=node('#plateItems').innerHTML;
    node('#startCrop').onclick();
    const next={...file,width:960};
    for(const choice of [null,{...file,size:12*1024*1024+1},{...file,type:'image/gif'},
      {...file,bad:true},{...file,width:40},{...file,lost:true},next]){
      current.cloneNode=()=>{
        const frame=original();
        if(choice?.lost)frame.getContext=()=>null;
        return frame;
      };
      input.files=choice?[choice]:[];
      await input.onchange();
      assert.equal(node('canvas'),current);
      assert.equal(typed.firstElementChild,manual);
      assert.equal(review.firstElementChild,model);
      assert.equal(node('#plateItems').innerHTML,plate);
      assert.equal(node('input[type=time]').value,'00:00');
      assert.ok(tools.framing&&!tools.inert);
      if(choice)assert.match(node('#photoStatus').textContent,language==='de'?/Bisheriges Foto/:/Previous photo/);
    }
    assert.equal(questions.length,1);
    assert.match(questions[0],language==='de'?/Foto ersetzen.*Tellerportionen/:/Replace this photo.*staged portions/);
    assert.equal(closed,3);
    assert.equal(sources.length,4);
    accept=true;
    await node('#applyCrop').onclick();
    assert.match(questions[1],language==='de'?/Zuschnitt übernehmen/:/Apply crop/);
    assert.equal(sources.at(-1),file);
    assert.equal(node('#plateItems').innerHTML,plate);
    await input.onchange();
    assert.equal(questions.length,3);
    assert.equal(node('#photoStatus').textContent,'');
    assert.equal(node('canvas').width,960);
    assert.equal(node('#plateItems').innerHTML,'');
    assert.equal(node('input[type=time]').value,'');
    await node('#turnPhoto').onclick();
    assert.equal(sources.at(-1),next);
  }
});

test('destructive photo actions distinguish review edits from staged portions and never reset on decline',async()=>{
  for(const language of ['en','de'])for(const kind of ['typed','model','both']){
    const {ctx,node,review,decoded}=await photoFixture(language);
    const typed=node('.local-label-fields'),tools=node('#photoTools'),de=language==='de';
    const questions=[];
    let accept=false;
    ctx.confirm=message=>{questions.push(message);return accept};
    await node('#turnPhoto').onclick();
    assert.equal(questions.length,0);
    const frame=node('canvas');
    const manual=typed.firstElementChild=kind==='model'?null:{product:'Label'};
    const model=review.firstElementChild=kind==='typed'?null:{protein:0};
    if(kind==='both'){
      assert.ok(tools.addPortion({name:'Rice',qty:'100 g',kcal:120}));
      node('#choosePlateTime').checked=true;
      node('input[type=time]').value='00:00';
    }
    const plate=node('#plateItems').innerHTML;
    const actions=['#turnPhoto','#originalPhoto','#clearPhoto'];
    for(const action of actions){
      await node(action).onclick();
      assert.equal(node('canvas'),frame);
      assert.equal(decoded.length,2);
      assert.equal(typed.firstElementChild,manual);
      assert.equal(review.firstElementChild,model);
      assert.equal(node('#plateItems').innerHTML,plate);
      if(kind==='both')assert.equal(node('input[type=time]').value,'00:00');
      assert.ok(!tools.hidden&&!tools.inert);
    }
    assert.equal(questions.length,3);
    assert.match(questions[0],de?/Foto drehen/:/Rotate photo/);
    assert.match(questions[1],de?/Original wiederherstellen/:/Restore original/);
    for(const text of questions.slice(0,2))assert.match(text,de?/Etiketteingaben.*Uhrzeit bleiben/:/label edits.*meal time stay/);
    assert.match(questions[2],de?/Foto entfernen.*Uhrzeit.*gelöscht/:/Remove photo.*staged portions.*meal time/);
    accept=true;
    await node('#clearPhoto').onclick();
    assert.equal(questions.length,4);
    assert.ok(tools.hidden&&node('input').focused);
    assert.ok(!typed.firstElementChild&&!review.firstElementChild);
    assert.equal(node('#plateItems').innerHTML,'');
    assert.equal(node('input[type=time]').value,'');
  }
});

test('photo removal protects each draft independently without prompting on harmless changes',async()=>{
  for(const kind of ['plain','plate','crop','rotated','time','typed','model']){
    const {ctx,node,review}=await photoFixture();
    let questions=0;
    ctx.confirm=()=>{questions++;return false};
    if(kind==='plate')assert.ok(node('#photoTools').addPortion({name:'Rice',kcal:120}));
    if(kind==='time')node('#choosePlateTime').checked=true;
    if(kind==='crop')node('#startCrop').onclick();
    if(kind==='typed')node('.local-label-fields').firstElementChild={product:'Draft'};
    if(kind==='model')review.firstElementChild={grams:70};
    if(kind==='rotated'||kind==='plate')await node('#turnPhoto').onclick();
    if(kind==='plate')await node('#originalPhoto').onclick();
    assert.equal(questions,0);
    node('#clearPhoto').onclick();
    assert.equal(questions,Number(kind!=='plain'),kind);
    assert.equal(node('#photoTools').hidden,kind==='plain',kind);
    if(kind==='plate')assert.match(node('#plateItems').innerHTML,/Rice/);
  }
});

test('photo removal, rotation and crop cannot discard an uncertain plate or interrupt its exact retry',async()=>{
  const {ctx,node,review}=await photoFixture();
  ctx.attackClock=()=>'2026-01-01T10:22';
  ctx.diaryOperationId=()=>'b'.repeat(32);
  ctx.showToast=()=>{};
  node('[data-retry]').focus=()=>{};
  const calls=[],tools=node('#photoTools');
  ctx.confirm=()=>assert.fail('never ask to clear a pending save');
  ctx.syncPost=async payload=>{
    calls.push(structuredClone(payload));
    if(payload.start)return {res:{status:200},body:{generation:'fixture'}};
    if(calls.length===2)throw Error('lost reply');
    return {res:{status:200},body:{id:payload.id,data:{days:{[payload.date]:{meals:[payload.value]}}}}};
  };
  assert.ok(tools.addPortion({name:'Rice',qty:'100 g',kcal:120}));
  const edited=review.firstElementChild={grams:100};
  node('#startCrop').onclick();
  const save=node('#savePlate').onclick();
  for(const pending of [true,false]){
    for(const action of ['#clearPhoto','#turnPhoto','#originalPhoto','#applyCrop'])await node(action).onclick();
    assert.ok(tools.inert&&!tools.hidden);
    assert.equal(review.firstElementChild,edited);
    if(pending)await save;
  }
  assert.equal(node('#plateRecovery').hidden,false);
  await node('[data-retry]').onclick();
  assert.equal(calls.length,4);
  assert.deepEqual(calls.slice(2),calls.slice(0,2));
  assert.equal(calls[3].value.time,'10:22');
  assert.ok(tools.hidden&&node('#plateRecovery').hidden);
});

test('a late photo decode cannot replace a newer choice or reopen a cleared draft',async()=>{
  for(const mode of ['clear','replace','invalid']){
    const {ctx,node,file,review}=await photoFixture();
    const current=node('canvas'),input=node('input'),edited=review.firstElementChild={grams:75};
    let release,questions=0,closed=0;
    ctx.confirm=()=>{questions++;return true};
    const bitmap=width=>({width,height:240,close(){closed++}});
    ctx.createImageBitmap=image=>image.held?new Promise(r=>{release=r}):bitmap(480);
    input.files=[{...file,held:true}];
    const pending=input.onchange();
    assert.ok(node('#photoTools').inert);
    if(mode==='clear')node('#clearPhoto').onclick();
    else{
      input.files=[{...file,type:mode==='invalid'?'image/gif':'image/png'}];
      await input.onchange();
    }
    release(bitmap(640));
    await pending;
    assert.equal(questions,Number(mode!=='invalid'));
    assert.equal(closed,1+Number(mode==='replace'));
    assert.equal(node('canvas').width,mode==='clear'?1:mode==='replace'?480:1600);
    assert.equal(review.firstElementChild,mode==='invalid'?edited:undefined);
    assert.equal(node('canvas')===current,mode!=='replace');
    assert.ok(!node('#photoTools').inert);
  }
});

test('moving or cancelling a photo crop drag restores the previous edges, not a partial selection',async()=>{
  for(const key of ['left','top','width','height','cancel']){
    const {node}=await photoFixture();
    const canvas=node('canvas'),edges=node('#cropControls').querySelectorAll();
    const rect={left:0,top:0,width:400,height:200};
    canvas.getBoundingClientRect=()=>({...rect});
    canvas.setPointerCapture=()=>{};
    node('#startCrop').onclick();
    const before=[4,5,6,7];
    edges.forEach((edge,i)=>edge.value=before[i]);
    const point=(clientX,clientY)=>({clientX,clientY,pointerId:1,button:0,isPrimary:true});
    canvas.onpointerdown(point(40,20));
    canvas.onpointermove(point(280,160));
    assert.deepEqual(edges.map(edge=>edge.value),[10,30,10,20]);
    if(key==='cancel')canvas.onpointercancel({...point(0,0),type:'pointercancel'});
    else rect[key]+=20;
    canvas.onpointerup(point(320,180));
    assert.deepEqual(edges.map(edge=>edge.value),before);
    assert.match(node('#cropStatus').textContent,/Previous edges restored/);
    Object.assign(rect,{left:0,top:0,width:400,height:200});
    canvas.onpointerdown(point(40,20));
    canvas.onpointerup(point(320,180));
    assert.deepEqual(edges.map(edge=>edge.value),[10,20,10,10]);
    assert.match(node('#cropStatus').textContent,/px/);
  }
});

test('typed photo label stays separate from suggestions and follows the preview, not the disclosure',async()=>{
  const {ctx,node,review}=await photoFixture();
  ctx.confirm=()=>true;
  const panel=node('.local-label'),host=node('.local-label-fields'),model={edited:'original'};
  review.firstElementChild=model;
  assert.match(ctx.photoPanel(),/Enter label per 100 g/);
  assert.match(ctx.photoPanel(),/Enter portion totals/);
  assert.match(ctx.foodLoggerPanel(),/totals for the whole portion/);
  let created=0;
  ctx.fetch=()=>assert.fail('typed label must stay local');
  ctx.labelForm=(target,reading)=>{
    assert.equal(target,host);
    assert.equal(reading,undefined);
    target.firstElementChild={id:++created};
  };
  function toggle(open){panel.open=open;panel.ontoggle()}
  toggle(true);
  assert.equal(created,1);
  const first=host.firstElementChild;
  first.grams=75;
  toggle(false);toggle(true);
  assert.equal(host.firstElementChild,first);
  assert.equal(first.grams,75);
  assert.equal(review.firstElementChild,model);
  node('#startCrop').onclick();
  assert.ok(panel.hidden);
  node('#cancelCrop').onclick();
  assert.ok(!panel.hidden&&panel.open);
  assert.equal(host.firstElementChild,first);
  const decode=ctx.createImageBitmap;
  ctx.createImageBitmap=async()=>{throw Error('decode')};
  await node('#turnPhoto').onclick();
  assert.equal(host.firstElementChild,first);
  ctx.createImageBitmap=decode;
  for(const action of ['#applyCrop','#turnPhoto','#originalPhoto','#clearPhoto']){
    if(action==='#applyCrop')node('#startCrop').onclick();
    await node(action).onclick();
    assert.ok(!panel.open&&!host.firstElementChild,action);
    if(action!=='#clearPhoto')toggle(true);
  }
  assert.equal(created,4);
});

test('apply crop asks before clearing either collapsed review and keeps the selected edges on decline',async()=>{
  for(const language of ['en','de'])for(const kind of ['typed','model','both','plate']){
    const {ctx,node,review,decoded}=await photoFixture(language);
    const tools=node('#photoTools'),apply=node('#applyCrop'),frame=node('canvas');
    const typed=node('.local-label-fields'),questions=[];
    let accept=false;
    ctx.confirm=message=>{questions.push(message);return accept};
    node('.vision').open=node('.local-label').open=false;
    const manual=typed.firstElementChild=['typed','both'].includes(kind)?{barcode:'12345670'}:null;
    const model=review.firstElementChild=['model','both'].includes(kind)?{grams:147.5}:null;
    assert.ok(tools.addPortion({name:'Rice',qty:'100 g',kcal:120}));
    node('#choosePlateTime').checked=true;
    node('input[type=time]').value='00:00';
    const plate=node('#plateItems').innerHTML;
    node('#startCrop').onclick();
    const edges=node('#cropControls').querySelectorAll('input');
    for(const edge of edges)edge.oninput();
    const outline={...node('.crop-box').style};
    assert.equal(questions.length,0);
    if(kind!=='plate'){
      await apply.onclick();
      assert.equal(questions.length,1);
      assert.match(questions[0],language==='de'?/Zuschnitt übernehmen.*Etiketteingaben.*Uhrzeit bleiben/:
        /Apply crop.*label edits.*meal time stay/);
      assert.ok(tools.framing&&!tools.inert&&!apply.disabled);
      assert.deepEqual(edges.map(e=>e.value),[20,10,20,10]);
      assert.deepEqual(node('.crop-box').style,outline);
      assert.equal(decoded.length,1);
      assert.equal(node('canvas'),frame);
      assert.equal(typed.firstElementChild,manual);
      assert.equal(review.firstElementChild,model);
      accept=true;
    }
    await apply.onclick();
    assert.equal(questions.length,kind==='plate'?0:2);
    assert.equal(decoded.length,2);
    assert.ok(!tools.framing&&!tools.inert&&!typed.firstElementChild&&!review.firstElementChild);
    assert.notEqual(node('canvas'),frame);
    assert.equal(node('#plateItems').innerHTML,plate);
    assert.equal(node('input[type=time]').value,'00:00');
    assert.ok(node('#choosePlateTime').checked);
  }
});

test('a completed crop returns keyboard focus unless it moved away while decoding',async()=>{
  for(const mode of ['apply','moved','hidden','closed','unfocused']){
    const {ctx,node}=await photoFixture();
    node('#startCrop').onclick();
    const apply=node('#applyCrop');
    ctx.document.body={};
    ctx.document.activeElement=mode==='unfocused'?ctx.document.body:apply;
    const pending=apply.onclick();
    ctx.document.activeElement=mode==='moved'?node('input'):ctx.document.body;
    if(mode==='hidden')ctx.document.hidden=true;
    if(mode==='closed')node('.meal-photo').open=false;
    await pending;
    assert.equal(!!node('#startCrop').focused,mode==='apply',mode);
  }
});

test('photo crop draws the reviewed rectangle directly from the oriented file decode',async()=>{
  const {node,draws,decoded,closed}=await photoFixture();
  const size=()=>[node('canvas').width,node('canvas').height];
  assert.deepEqual(size(),[1600,960]);
  node('#startCrop').onclick();
  assert.deepEqual(node('canvas').scroll,{block:'center',behavior:'instant'});
  await node('#applyCrop').onclick();
  assert.deepEqual(size(),[1400,840]);
  assert.deepEqual(draws[1],[decoded[1],400,240,1400,840,-700,-420,1400,840]);
  await node('#turnPhoto').onclick();
  assert.deepEqual(size(),[840,1400]);
  assert.deepEqual(draws[2],[decoded[2],400,240,1400,840,-700,-420,1400,840]);
  await node('#originalPhoto').onclick();
  assert.deepEqual(draws[3],[decoded[3],0,0,2000,1200,-800,-480,1600,960]);
  assert.deepEqual(closed,decoded);
});

test('cancel crop keeps the same edited review until the preview changes',async()=>{
  const {ctx,node,review,draws}=await photoFixture();
  ctx.confirm=()=>true;
  const edited={name:'Edited',protein:0};
  review.firstElementChild=edited;
  node('.vision-state').textContent='Previous review kept.';
  const decode=ctx.createImageBitmap;
  for(const fail of [false,true]){
    node('#startCrop').onclick();
    assert.ok(node('.vision').hidden);
    if(fail){
      ctx.createImageBitmap=async()=>{throw Error('decode')};
      await node('#applyCrop').onclick();
      assert.match(node('#cropStatus').textContent,/Preview failed/);
    }
    node('#cancelCrop').onclick();
    assert.equal(review.firstElementChild,edited);
    assert.equal(node('.vision-state').textContent,'Previous review kept.');
    assert.ok(!node('.vision').hidden&&node('#startCrop').focused);
    assert.equal(draws.length,1);
  }
  ctx.createImageBitmap=decode;
  for(const action of ['#applyCrop','#turnPhoto','#originalPhoto','#clearPhoto']){
    review.firstElementChild=edited;
    node('.vision-state').textContent='Previous review kept.';
    if(action==='#applyCrop')node('#startCrop').onclick();
    await node(action).onclick();
    assert.equal(review.firstElementChild,undefined,action);
    assert.equal(node('.vision-state').textContent,'');
  }
});

test('cancelling a crop never resumes an earlier image send or accepts its late reply',async()=>{
  for(const dispatched of [false,true]){
    const {ctx,node,review,button}=await photoFixture();
    ctx.window.isSecureContext=true;
    ctx.window.removeEventListener=ctx.document.removeEventListener=()=>{};
    ctx.MutationObserver=class{observe(){} disconnect(){} takeRecords(){return []}};
    ctx.AbortController=AbortController;
    ctx.apiGet=async(path,accept)=>{accept({status:200});return {model:'fixture'}};
    ctx.confirm=()=>true;
    let resume,signal,checks=0,uploads=0;
    const held=new Promise(resolve=>{resume=resolve});
    ctx.visionJpeg=async()=>{if(!dispatched)await held;return 'abc'};
    ctx.syncPost=async()=>{checks++;return {res:{status:200},body:{generation:'fixture'}}};
    ctx.fetch=async(path,options)=>{
      uploads++;
      signal=options.signal;
      await held;
      return {ok:true,status:200,json:async()=>({label:{kcal:100,protein:2,carbs:3,fat:4}})};
    };
    ctx.document.createElement=()=>({});
    ctx.visionLabel=host=>{host.firstElementChild={}};
    const edited={grams:75};
    review.firstElementChild=edited;
    const pending=button.onclick();
    await new Promise(resolve=>setImmediate(resolve));
    assert.ok(button.disabled&&review.inert);
    node('#startCrop').onclick();
    node('#cancelCrop').onclick();
    assert.ok(!button.disabled&&!review.inert);
    if(dispatched)assert.ok(signal.aborted);
    resume();
    await pending;
    assert.equal(review.firstElementChild,edited);
    assert.equal(checks,Number(dispatched));
    assert.equal(uploads,Number(dispatched));
    assert.equal(node('.vision-state').textContent,'');
  }
});

test('photo framing maps each displayed edge to original pixels after rotation',()=>{
  const {ctx}=app();
  const area={x:10,y:15,w:1000,h:500};
  const expected=[
    [110,165,700,150],[310,115,300,350],[210,215,700,150],[410,65,300,350]
  ];
  for(let turn=0;turn<4;turn++){
    const region=ctx.cropRegion(area,turn,[10,20,30,40]);
    assert.deepEqual(Object.values(region),expected[turn]);
  }
  const small=ctx.cropRegion({x:0,y:0,w:4000,h:3000},0,[25,50,10,50]);
  assert.deepEqual(Array.from(ctx.previewSize(small,1)),[1200,1000]);
  assert.equal(ctx.previewSize({w:63,h:500},0),null);
  assert.equal(ctx.previewSize({w:160,h:5000},1),null);
});

test('MCP actions and confirmation identify the reviewed client even for identical proposals',async()=>{
  for(const language of ['en','de']){
    const {ctx,run,element}=app(language),rows=[],prompts=[];
    run(fs.readFileSync(__dirname+'/static/mcp-review.js','utf8'));
    const button={},list={replaceChildren(){rows.length=0},append(section){rows.push(section)}};
    Object.assign(element('mcpReviews'),{isConnected:true,dataset:{},querySelector:s=>
      s==='#checkMcp'?button:s==='[role=status]'?{}:list});
    ctx.document.createElement=()=>({isConnected:true,actions:{},querySelector(s){return this.actions[s]={}}});
    const pending=['first','second'].map(client=>({client,name:'Same <name>',tool:'propose_water',
      date:'2026-03-29',value:125,id:'private-'+client}));
    ctx.fetch=async path=>{
      assert.equal(path,'/api/mcp/reviews');
      return {ok:true,headers:{get:()=>'fixture'},json:async()=>({pending})};
    };
    ctx.confirm=message=>{prompts.push(message);return false};
    ctx.wireMcpReviews();
    await button.onclick();
    assert.equal(rows.length,2);
    for(const [i,row] of rows.entries()){
      const heading=(language==='en'?'Request ':'Anfrage ')+(i+1)+' · 2026-03-29';
      assert.equal(row.innerHTML.split(heading).length-1,3);
      assert.equal(row.innerHTML.split(`aria-describedby="mcpReview${i}Client mcpReview${i}Summary"`).length-1,2);
      assert.match(row.innerHTML,/Same &lt;name&gt;/);
      assert.doesNotMatch(row.innerHTML,/private-|<name>/);
      await row.actions['[data-approve]'].onclick();
      assert.ok(prompts[i].includes(heading));
      assert.ok(prompts[i].includes(pending[i].client+' · \u2068Same <name>\u2069'));
      assert.match(prompts[i],/125 ml/);
      assert.doesNotMatch(prompts[i],/private-/);
    }
  }
});

test('MCP weight approvals bind the four displayed goals without gating declines',async()=>{
  for(const language of ['en','de'])for(const mode of ['approve','cancel','missing','changed','conflict','decline']){
    const {ctx,run,element}=app(language),de=language==='de';
    run(fs.readFileSync(__dirname+'/static/mcp-review.js','utf8'));
    const targets={kcal:1901,protein:81.25,carbs:205,fat:76};
    run('DATA.targets='+JSON.stringify({...targets,water:2000}));
    if(mode==='missing'||mode==='decline')run('delete DATA.targets.fat');
    const list={replaceChildren(){this.row=null},append(row){this.row=row}};
    const refresh={},approve={},deny={},status={},calls=[],prompts=[];
    Object.assign(element('mcpReviews'),{isConnected:true,dataset:{},querySelector:s=>
      s==='#checkMcp'?refresh:s==='[role=status]'?status:list});
    ctx.document.createElement=()=>({isConnected:true,querySelector:s=>s==='[data-approve]'?approve:deny});
    ctx.confirm=message=>{prompts.push(message);return mode!=='cancel'};
    ctx.showToast=()=>{};
    ctx.fetch=async(path,options)=>{
      if(path==='/api/mcp/reviews')return {ok:true,headers:{get:()=>'fixture'},json:async()=>({pending:[
        {tool:'propose_weight',id:'review',value:71.5,date:'2026-03-29',client:'id',name:'test'}
      ]})};
      calls.push([path,JSON.parse(options.body)]);
      if(path==='/api/diary/sync')return {ok:true,status:200,json:async()=>({generation:'fixture'})};
      return mode==='conflict'?{ok:false,status:409,json:async()=>({error:'review unavailable'})}:
        {ok:true,status:200,json:async()=>({data:{days:{}}})};
    };
    ctx.wireMcpReviews();
    await refresh.onclick();
    const summary=de?'1901 kcal · 81,25 g Eiweiß · 205 g Kohlenhydrate · 76 g Fett':
      '1901 kcal · 81.25 g protein · 205 g carbs · 76 g fat';
    if(mode==='missing'||mode==='decline'){
      assert.ok(approve.disabled&&!deny.disabled);
      assert.match(list.row.innerHTML,de?/Nährstoffziele nicht verfügbar/:/Nutrition targets unavailable/);
    }else{
      assert.ok(!approve.disabled&&list.row.innerHTML.includes(summary));
      run('DATA.targets.water=2750');
    }
    if(mode==='changed')run('DATA.targets.protein+=1');
    await (mode==='decline'?deny:approve).onclick();
    if(['approve','cancel','conflict'].includes(mode)){
      assert.equal(prompts.length,1);
      assert.ok(prompts[0].includes(summary)&&prompts[0].includes('71.5 kg'));
    }else assert.deepEqual(prompts,[]);
    const decision={id:'review',generation:'fixture',approve:mode!=='decline'};
    if(decision.approve)decision.expectedTargets=targets;
    assert.deepEqual(calls,['approve','conflict','decline'].includes(mode)?
      [['/api/diary/sync',{start:true}],['/api/diary/mcp-review',decision]]:[]);
    if(['changed','conflict'].includes(mode)){
      assert.equal(list.row,null);
      assert.match(status.textContent,de?/neu laden/i:/reload/i);
    }
  }
});

test('MCP request review requires the loaded diary on listing and decision',async()=>{
  for(const mode of ['missing','stripped','different','changed','decision','ok']){
    const {ctx,run,element}=app();
    run(fs.readFileSync(__dirname+'/static/mcp-review.js','utf8'));
    const list={replaceChildren(){this.row=null},append(row){this.row=row}};
    const status={},button={},approve={};
    Object.assign(element('mcpReviews'),{isConnected:true,dataset:{},querySelector:s=>
      s==='#checkMcp'?button:s==='[role=status]'?status:list});
    ctx.document.createElement=()=>({isConnected:true,querySelector:s=>s==='[data-approve]'?approve:{}});
    ctx.confirm=()=>true;
    ctx.showToast=()=>{};
    const calls=[];
    ctx.fetch=async(path,options)=>{
      calls.push(path);
      if(path==='/api/mcp/reviews'){
        assert.equal(options.headers['X-Fuel-Generation'],'fixture');
        return {ok:true,headers:{get:()=>mode==='stripped'?null:mode==='different'?'other':'fixture'},
          json:async()=>({pending:[{tool:'propose_water',id:'review',value:125,date:'2026-03-29'}]})};
      }
      if(path==='/api/diary/sync')return {ok:true,status:200,json:async()=>({generation:mode==='decision'?'other':'fixture'})};
      assert.deepEqual(JSON.parse(options.body),{id:'review',approve:true,generation:'fixture'});
      return {ok:true,json:async()=>({data:{days:{}}})};
    };
    if(mode==='missing')run('loadedGeneration=null');
    ctx.wireMcpReviews();
    await button.onclick();
    if(['changed','decision','ok'].includes(mode)){
      assert.ok(list.row);
      if(mode==='changed')run("loadedGeneration='other'");
      await approve.onclick();
    }
    if(mode!=='ok'){
      assert.equal(list.row,null);
      assert.match(status.textContent,/Diary changed/);
    }
    assert.deepEqual(calls,mode==='missing'?[]:['/api/mcp/reviews',
      ...(['decision','ok'].includes(mode)?['/api/diary/sync']:[]),...(mode==='ok'?['/api/diary/mcp-review']:[])]);
  }
});

test('MCP dose review explains exact spacing without changing the reported medication',()=>{
  for(const language of ['en','de']){
    const {ctx,run}=app(language);
    for(const script of ['medication','mcp-review'])run(fs.readFileSync(__dirname+'/static/'+script+'.js','utf8'));
    const describe=value=>ctx.mcpDescription({tool:'propose_dose',value});
    for(const detail of [{status:'skipped',scheduled:'08:15'},{status:'taken',scheduled:null,time:'09:45',effect:'partial'}]){
      const dose={...detail,timezone:'Europe/Vienna',name:'Demo Sample',dose:'1 unit'};
      assert.doesNotMatch(describe(dose),/Spaces|Leerzeichen/);
      const text=describe({...dose,name:' Demo  Sample ',dose:'1  unit '});
      assert.ok(text.includes('\u2068 Demo  Sample \u2069'));
      assert.ok(text.includes('\u20681  unit \u2069'));
      assert.ok(text.includes(language==='de'?
        'Name · Leerzeichen: 1 am Anfang, 2 nach Wort 1, 1 am Ende\nDosis · Leerzeichen: 2 nach Wort 1, 1 am Ende':
        'Name · Spaces: 1 at start, 2 after word 1, 1 at end\nDose · Spaces: 2 after word 1, 1 at end'));
      assert.deepEqual(text.split('\n').slice(5),describe(dose).split('\n').slice(3));
    }
  }
});

test('MCP request review shows the date-independent portion description and fails closed on unknown tools',()=>{
  const {ctx,run}=app('de');
  run(fs.readFileSync(__dirname+'/static/mcp-review.js','utf8'));
  assert.equal(ctx.mcpDescription({tool:'propose_water',value:125}),'+125 ml Wasser');
  const attack={start:'23:30',end:'2026-03-30T01:15',timezone:'Europe/Vienna',pain:0,aura:false};
  assert.match(ctx.mcpDescription({tool:'propose_attack',value:attack}),
    /Migräne · 23:30 – 2026-03-30 01:15 · Europe\/Vienna\nMax. Schmerz: 0 · Aura: Nein/);
  assert.match(ctx.mcpDescription({tool:'propose_attack',value:{...attack,end:null,pain:null,aura:null}}),
    /Laufend.*\nMax. Schmerz: — · Aura: —/);
  run(fs.readFileSync(__dirname+'/static/medication.js','utf8'));
  const dose={name:'Example',dose:'1 unit',timezone:'Europe/Vienna',scheduled:'08:15',status:'skipped'};
  assert.match(ctx.mcpDescription({tool:'propose_dose',value:dose}),/Geplant 08:15 · Europe\/Vienna\nAusgelassen$/);
  assert.match(ctx.mcpDescription({tool:'propose_dose',value:{...dose,status:'taken',scheduled:null,time:'09:45',effect:'none'}}),
    /Bei Bedarf · Europe\/Vienna\nEingenommen 09:45\nKeine Besserung$/);
  assert.match(ctx.mcpDescription({tool:'propose_routine',timezone:'Europe/Vienna',value:{time:'07:30',name:'Start',items:[
    {name:'Coffee',kcal:0},{name:'Milk',qty:'10 ml'}
  ]}}),/Regelmäßige Mahlzeit · 07:30 · Europe\/Vienna · Start\nCoffee · 0,0 kcal\nMilk · 10 ml · — kcal/);
  assert.match(ctx.mcpDescription({tool:'propose_weight',value:71.5}),/71.5 kg.*\n.*Nährstoffziele/);
  assert.match(ctx.mcpDescription({tool:'propose_sleep',value:{minutes:0,quality:null}}),/Aufwachdatum: 0 h 00 min$/);
  assert.match(ctx.mcpDescription({tool:'propose_symptoms',value:{pain:0,nausea:false}}),/Schmerz: 0.*Übelkeit: Nein.*Schwindel: —/);
  assert.match(ctx.mcpDescription({tool:'propose_wellbeing',value:{energy:0,pem:'unsure'}}),/Energie: 0.*PEM: Unsicher/);
  assert.match(ctx.mcpDescription({tool:'propose_meal',value:{time:'08:15',name:'Meal',items:[
    {name:'Rice',qty:'50 g',kcal:175.5},{name:'Sauce',qty:'75 g',kcal:210}
  ]}}),/08:15 · Zeitzone nicht geprüft · Meal\nRice.*50 g.*175,5 kcal\nSauce.*75 g/);
  assert.throws(()=>ctx.mcpDescription({tool:'other'}));
  assert.match(ctx.mcpReviewMarkup(),/Anfragen prüfen/);
});

test('encrypted retries compare exact daily answers and individual health records',()=>{
  const {ctx}=app();
  const differs=(day,op)=>!!ctx.receiptMismatch(day,op);
  for(const [field,value,changed] of [
    ['weight',72.25,72.2],['note','Original','Original '],
    ['sleep',{minutes:421,quality:null},{minutes:421,quality:4}],
    ['wellbeing',{energy:0,fatigue:6,exertion:null,pem:'no'},{energy:null,fatigue:6,exertion:null,pem:'no'}],
    ['dailySymptoms',{pain:0,nausea:false},{pain:0}],
    ['dailySymptoms',{nausea:false},{nausea:0}]
  ]){
    const op={field,value},key=field==='dailySymptoms'?'symptoms':field;
    assert.equal(differs(undefined,op),true);
    assert.equal(differs({[key]:changed},op),true);
    const same=typeof value==='object'?Object.fromEntries(Object.entries(value).reverse()):value;
    assert.equal(differs({[key]:same,meals:[]},op),false);
  }
  for(const field of ['dose','attack']){
    const entry=field==='dose'?{status:'taken',note:'original'}:{pain:0,end:null};
    const value={key:'a',entry};
    if(field==='dose')value.plan={time:'12:00'};
    const op={field,value},day={[field+'s']:{b:entry}};
    assert.equal(differs(day,op),true);
    day[field+'s'].a=structuredClone(entry);
    assert.equal(differs(day,op),false);
    Object.assign(day[field+'s'].a,field==='dose'?{note:'revised'}:{end:'2026-03-29T13:00'});
    assert.equal(differs(day,op),true);
    assert.equal(differs(undefined,op),true);
  }
  assert.equal(differs({water:500},{field:'water',value:250}),false);
  assert.equal(differs(undefined,{field:'meal',value:{items:[]}}),false);
});

test('label edits compare against model readings in printed units, including zero and unknown',()=>{
  for(const language of ['en','de']){
    const {ctx}=app(language),de=language==='de';
    const label={kcal:208,protein:12,carbs:22,fat:8,salt_g:1.25,sugars:0,fiber:null,sodium_mg:500};
    const keys=[...Object.keys(label),'sat_fat'],elements={product:{}},hints={};
    for(const key of keys){
      elements[key]={validity:{badInput:false}};
      hints['#reading-'+key]={textContent:''};
    }
    const host={querySelector:()=>({elements,querySelector:s=>hints[s]})};
    ctx.wireLabelCode=()=>()=>{};
    ctx.fetch=()=>assert.fail('unexpected request');
    ctx.visionLabel(host,label);
    const edit=(key,value)=>{
      const input=elements[key];
      input.value=value;
      input.valueAsNumber=value===''?NaN:Number(value);
      input.oninput();
      return hints['#reading-'+key].textContent;
    };
    for(const key of keys){
      assert.ok(host.innerHTML.includes('aria-describedby="reading-'+key+'"'));
      assert.equal(edit(key,String(label[key]??'')),'');
    }
    const prefix=de?'Modell: ':'Model: ';
    assert.equal(edit('kcal',''),prefix+'208 kcal');
    assert.equal(edit('sugars',''),prefix+'0 g');
    assert.equal(edit('sugars','0.00'),'');
    assert.equal(edit('sodium_mg',''),prefix+'500 mg');
    for(const key of ['fiber','sat_fat']){
      assert.equal(edit(key,'0'),de?'Modell: kein Wert':'Model: no reading');
      assert.equal(edit(key,''),'');
    }
    label.salt_g=5;
    assert.equal(edit('salt_g','1.2'),prefix+(de?'1,25':'1.25')+' g');
    assert.equal(edit('salt_g','1.250'),'');
  }
});

test('label name review keeps oversized edits and counts Unicode before opening the picker',()=>{
  for(const language of ['en','de']){
    const {ctx}=app(language),error={},picked=[];
    const label={kcal:208,protein:12,carbs:22,fat:8};
    const fields={product:{focus(){this.focused=true}},barcode:{value:''},servingGrams:{value:'',reportValidity:()=>true}};
    for(const key of [...Object.keys(label),'sugars','sat_fat','fiber','salt_g','sodium_mg']){
      fields[key]={value:String(label[key]??''),valueAsNumber:label[key]};
    }
    const form={elements:fields,querySelector:s=>s==='#labelNameError'?error:{}};
    const host={querySelector:()=>form};
    ctx.wireLabelCode=()=>()=>{};
    ctx.showFoodPicker=food=>picked.push(food);
    ctx.customId=()=> 'custom:name';
    ctx.visionLabel(host,label);
    assert.doesNotMatch(host.innerHTML,/maxlength=/);
    assert.match(host.innerHTML,/id="labelNameError" role="status"/);
    assert.equal(host.innerHTML.match(/role="alert"/g).length,1);
    for(const bad of ['   ','A'.repeat(199)+' 2','🍎'.repeat(201)]){
      fields.product.value=bad;
      fields.product.focused=false;
      form.onsubmit({preventDefault(){}});
      assert.equal(fields.product.value,bad);
      assert.equal(fields.product.ariaInvalid,'true');
      assert.ok(fields.product.focused&&error.textContent);
      assert.equal(picked.length,0);
    }
    const exact='🍎'.repeat(199)+'2';
    fields.product.value=' '+exact+' ';
    fields.product.oninput();
    assert.equal(error.textContent,'');
    assert.equal(fields.product.ariaInvalid,'false');
    assert.equal(picked.length,0);
    form.onsubmit({preventDefault(){}});
    assert.equal(picked[0].name,exact);
  }
});

test('local per-100 g form starts blank and checks printed salt before scaling a portion',()=>{
  for(const language of ['en','de']){
    const {ctx,run}=app(language),picked=[],alert={};
    run(decoder);
    const fields={product:{value:'Fig Bar'},barcode:{value:'04184188'},
      servingGrams:{value:'32.5',valueAsNumber:32.5,reportValidity:()=>true}};
    const values={kcal:208,protein:12,carbs:22,fat:8,sugars:0,sat_fat:3,salt_g:1.25};
    for(const key of [...Object.keys(values),'fiber','sodium_mg']){
      fields[key]={value:String(values[key]??''),valueAsNumber:values[key]??NaN};
    }
    const form={elements:fields,querySelector:()=>alert},host={querySelector:()=>form};
    ctx.wireLabelCode=()=>()=>{};
    ctx.fetch=()=>assert.fail('no model, lookup or save');
    ctx.showFoodPicker=food=>picked.push(food);
    ctx.labelForm(host);
    assert.match(ctx.photoPanel(),language==='de'?/Etikett pro 100 g eingeben/:/Enter label per 100 g/);
    assert.match(host.innerHTML,language==='de'?/kein Foto/:/does not send a photo/);
    assert.equal([...host.innerHTML.matchAll(/type="number" step="any"[^>]+value=""/g)].length,9);
    assert.equal([...host.innerHTML.matchAll(/required\s+type="number"/g)].length,4);
    assert.doesNotMatch(host.innerHTML,/reading-|Model:|Modell:|id="label/);
    assert.equal(fields.protein.oninput,undefined);
    const submit=()=>form.onsubmit({preventDefault(){}});
    fields.sodium_mg={value:'500',valueAsNumber:500};
    submit();
    assert.equal(picked.length,0);
    assert.match(alert.textContent,language==='de'?/Salz oder Natrium/:/salt or sodium/);
    fields.sodium_mg.value='';
    fields.protein.valueAsNumber=NaN;
    submit();
    assert.equal(picked.length,0);
    fields.protein.valueAsNumber=12;
    submit();
    assert.equal(picked.length,1);
    const [food]=picked;
    assert.equal(food.source,language==='de'?'Manuell eingegebenes Etikett':'Typed label');
    assert.equal(food.code,'04184188');
    assert.equal(food.serving.g,32.5);
    assert.deepEqual({...food.per100},{kcal:208,protein:12,carbs:22,fat:8,sugars:0,sat_fat:3,sodium_mg:500});
    const portion=ctx.localFoodPortion(food,75);
    assert.deepEqual([portion.kcal,portion.protein,portion.sodium_mg,portion.sugars],[156,9,375,0]);
    assert.ok(!('fiber' in portion));
    const suggested={querySelector:()=>form};
    ctx.visionLabel(suggested,values);
    const ids=new Set();
    for(const html of [host.innerHTML,suggested.innerHTML]){
      for(const [,id] of html.matchAll(/ id="([^"]+)"/g)){
        assert.ok(!ids.has(id),id);
        ids.add(id);
      }
      for(const [,id] of html.matchAll(/aria-describedby="([^"]+)"/g)){
        assert.ok(html.includes(' id="'+id+'"'),id);
      }
    }
    for(const element of [/<form [^>]*aria-label="([^"]+)"/,/<button type="submit" [^>]*aria-label="([^"]+)"/]){
      const local=host.innerHTML.match(element)?.[1],model=suggested.innerHTML.match(element)?.[1];
      assert.ok(local&&model&&local!==model);
    }
  }
});

test('label review separates the per-100 g basis from an optional printed serving',()=>{
  for(const language of ['en','de']){
    const {ctx,run}=app(language);
    run(fs.readFileSync(__dirname+'/static/barcode.js','utf8'));
    ctx.wireLabelCode=()=>()=>{};
    const fields={product:{value:'Fixture'},barcode:{value:'04184188'}};
    const label={kcal:208,protein:12,carbs:22,fat:8,salt_g:1.25};
    for(const key of [...Object.keys(label),'sodium_mg','sugars','sat_fat','fiber']){
      fields[key]={value:label[key]==null?'':String(label[key]),valueAsNumber:label[key]};
    }
    const form={elements:fields,querySelector:()=>({})},host={querySelector:()=>form};
    let selected;
    ctx.showFoodPicker=food=>{selected=food};
    ctx.visionLabel(host,label);
    assert.match(host.innerHTML,/name="servingGrams"/);
    for(const g of [null,32.5,100]){
      fields.servingGrams={value:g==null?'':String(g),valueAsNumber:g??NaN,reportValidity:()=>true};
      form.onsubmit({preventDefault(){}});
      assert.equal(selected.serving.g,g);
      assert.equal(selected.per100.kcal,208);
      assert.equal(selected.per100.sodium_mg,500);
      const item=ctx.localFoodPortion(selected,75);
      assert.equal(item.serving.g,g);
      assert.equal(item.kcal,156);
      assert.equal(item.sodium_mg,375);
    }
  }
});

test('label review checks printed sub-totals and converts salt exactly once',()=>{
  const {ctx}=app();
  const basic={kcal:208,protein:12,carbs:22,fat:8};
  const printed={...basic,sugars:0,sat_fat:3,salt_g:1.25};
  const reviewed=ctx.reviewedLabel(printed);
  assert.deepEqual({...reviewed},{...basic,sugars:0,sat_fat:3,sodium_mg:500});
  assert.equal(printed.salt_g,1.25);
  assert.deepEqual({...ctx.reviewedLabel(reviewed)},{...reviewed});
  assert.deepEqual({...ctx.reviewedLabel(basic)},basic);
  assert.equal(ctx.reviewedLabel({...basic,salt_g:0}).sodium_mg,0);
  assert.equal(ctx.reviewedLabel({...basic,fiber:5.25}).fiber,5.25);
  for(const change of [{sodium_mg:0},{sugars:22.1},{sat_fat:8.1},{fiber:-1},{fiber:101},
    {salt_g:NaN},{kcal:Infinity},{protein:undefined},{fat:90}]){
    assert.throws(()=>ctx.reviewedLabel({...printed,...change}));
  }
});

test('vision JPEG fitting keeps the reviewed frame and bounds local work',async()=>{
  const {ctx}=app();
  const jpeg=size=>({size,type:'image/jpeg'});
  const frames=[],encoded=[];
  let sizes=[1500000,710000,675000];
  const encode=(callback,type,quality)=>{
    assert.equal(type,'image/jpeg');
    assert.equal(quality,0.82);
    callback(jpeg(sizes.shift()));
  };
  const canvas={width:1600,height:1200,toBlob:encode};
  const scratch={toBlob:encode,getContext:()=>({drawImage:(source,...rect)=>{
    assert.equal(source,canvas);
    frames.push(rect);
  }})};
  ctx.document.createElement=tag=>{assert.equal(tag,'canvas');return scratch};
  ctx.FileReader=class{readAsDataURL(blob){
    encoded.push(blob.size);
    this.result='data:image/jpeg;base64,fixture';
    this.onload();
  }};
  assert.equal(await ctx.visionJpeg(canvas,()=>true),'fixture');
  assert.deepEqual(encoded,[675000]);
  assert.equal(frames.length,2);
  for(const [x,y,w,h] of frames){
    assert.equal(x+y,0);
    assert.ok(w<1600&&h<1200&&Math.abs(w/h-4/3)<0.003);
  }
  assert.ok(frames[1][2]<frames[0][2]);
  assert.equal(scratch.width,1);
  sizes=[675001,675001,675001,1];
  assert.equal(await ctx.visionJpeg(canvas,()=>true),null);
  assert.deepEqual(sizes,[1]);
  assert.deepEqual(encoded,[675000]);
  assert.equal(await ctx.visionJpeg({toBlob:cb=>cb({type:'image/png',size:10})},()=>true),null);
});

test('only normalized photo results are eligible to replace a review',()=>{
  const {ctx}=app();
  const plate=foods=>ctx.validVisionResult('plate',{status:200},{foods});
  const label=value=>ctx.validVisionResult('label',{status:200},{label:value});
  const first={name:'Rice',grams:1},last={name:'🍏'.repeat(80),grams:5000};
  assert.ok(plate([]));
  assert.ok(plate([...Array(11).fill(first),last]));
  assert.equal(plate(Array(13).fill(first)),false);
  for(const name of [null,2,'','  ','Rice\n','🍏'.repeat(81),'a'.repeat(80)+' ']){
    assert.equal(plate([first,{name,grams:1}]),false);
  }
  for(const grams of [undefined,null,true,'1',0,1.1,5001,Infinity]){
    assert.equal(plate([first,{name:'Rice',grams}]),false);
  }
  for(const foods of [null,{},'Rice',[null],[{...first,kcal:50}]])assert.equal(plate(foods),false);
  const blank={kcal:null,protein:null,carbs:null,fat:null};
  assert.ok(label(null));
  assert.ok(label({...blank,fiber:0}));
  assert.ok(label({...blank,kcal:0}));
  assert.ok(label({kcal:1000,protein:24.6,carbs:39.7,fat:37.7,sodium_mg:100000}));
  // The model can report conflicting components. Show them for correction,
  // but do not pass them through to the portion picker.
  const printed={kcal:208,protein:12,carbs:22,fat:8,salt_g:1.25,sodium_mg:500,sugars:23};
  assert.ok(label(printed));
  assert.throws(()=>ctx.reviewedLabel(printed));
  for(const value of [false,[],{},blank,{kcal:100},{...blank,unknown:null,kcal:100},
      {...blank,kcal:'10'},{...blank,protein:false},{...blank,carbs:90,fat:12.01},
      {...blank,fat:-1},{...blank,fiber:101},{...blank,kcal:1001},{...blank,sodium_mg:100001}]){
    assert.equal(label(value),false);
  }
  for(const task of ['plate','label']){
    assert.equal(ctx.validVisionResult(task,{status:200},{foods:[first],label:printed}),false);
  }
});

test('a cancelled, failed or empty analysis preserves edits on the same photo only',async()=>{
  const {ctx}=app();
  ctx.window.isSecureContext=true;
  ctx.window.removeEventListener=ctx.document.removeEventListener=()=>{};
  ctx.MutationObserver=class{observe(){} disconnect(){} takeRecords(){return []}};
  ctx.AbortController=AbortController;
  ctx.document.createElement=()=>({});
  const status={},button={dataset:{analyze:'label'},textContent:'Review'};
  const original={edited:true};
  const review={firstElementChild:original,replaceChildren(child){this.firstElementChild=child}};
  const section={open:true,querySelectorAll:()=>[button],querySelector:key=>key==='.vision-state'?status:review};
  const tools={isConnected:true,querySelector:()=>section,closest:()=>({open:true})};
  const reset=ctx.wireVision(tools);
  ctx.apiGet=async(path,accept)=>{accept({status:200});return {model:'fixture'}};
  ctx.syncPost=async()=>({res:{status:200},body:{generation:'fixture'}});
  ctx.visionJpeg=async()=>'abc';
  let calls=0,mode='decline',rendered=0;
  const reading={kcal:100,protein:null,carbs:null,fat:null};
  ctx.confirm=message=>{assert.match(message,/replace the review/);return mode!=='decline'};
  ctx.fetch=async()=>{
    calls++;
    const body=mode==='malformedPlate'?{foods:[{name:'Rice',grams:75},{name:'Milk'}]}:
      {label:mode==='empty'?null:mode==='incomplete'?{kcal:100}:reading};
    return {ok:mode!=='failure',status:mode==='accepted'?202:200,redirected:mode==='redirect',
      json:async()=>({...body,...(mode==='error'?{error:''}:{})})};
  };
  ctx.visionFoods=()=>{rendered++};
  ctx.visionLabel=(host,label)=>{
    rendered++;
    if(label)host.firstElementChild=label;
    else host.textContent='No label';
  };
  for(mode of ['decline','failure','empty','accepted','redirect','error','incomplete','malformedPlate']){
    button.dataset.analyze=mode==='malformedPlate'?'plate':'label';
    await button.onclick();
    assert.equal(review.firstElementChild,original);
    assert.equal(review.inert,false);
    assert.equal(button.disabled,false);
    if(mode!=='decline')assert.match(status.textContent,/Previous review kept/);
  }
  assert.equal(calls,7);
  assert.equal(rendered,1); // Only the explicit no-reading result.
  mode='success';
  button.dataset.analyze='label';
  await button.onclick();
  assert.equal(review.firstElementChild.firstElementChild.kcal,100);
  assert.equal(calls,8);
  reset();
  assert.equal(review.firstElementChild,undefined);
  assert.equal(status.textContent,'');
});

test('vision is opt-in per photo, skips disabled models and drops late results',async()=>{
  const {ctx,run}=app();
  ctx.window.isSecureContext=true;
  const listeners=new Map();
  for(const node of [ctx.document,ctx.window]){
    node.addEventListener=(name,fn)=>listeners.set(name,fn);
    node.removeEventListener=(name,fn)=>{if(listeners.get(name)===fn)listeners.delete(name)};
  }
  let changed=false;
  ctx.MutationObserver=class{
    observe(){}
    disconnect(){changed=false}
    takeRecords(){return changed?[{}]:[]}
  };
  const status={},button={dataset:{analyze:'plate'},textContent:'Review'};
  const result={replaceChildren(child){this.firstElementChild=child}};
  const panel={open:true};
  const section={open:true,querySelectorAll:()=>[button],querySelector:key=>key==='.vision-state'?status:result};
  const tools={isConnected:true,hidden:false,querySelector:key=>key==='canvas'?canvas:section,closest:()=>panel};
  let encoded=0,confirmed=0,sent=0,displayed=0,finish;
  ctx.document.createElement=()=>({});
  ctx.AbortController=AbortController;
  ctx.apiGet=async(path,accept)=>{accept({status:200});return {model:null}};
  ctx.confirm=()=>{confirmed++;return false};
  let finishEncoding;
  ctx.FileReader=class{readAsDataURL(){this.result='data:image/jpeg;base64,abc';this.onload()}};
  const canvas={toBlob(callback){
    encoded++;
    const done=()=>callback({size:3,type:'image/jpeg'});
    if(encoded===1)finishEncoding=done;
    else done();
  }};
  const reset=ctx.wireVision(tools);
  await button.onclick();
  assert.equal(confirmed,0);
  for(const [response,body] of [[{status:202},{model:'fixture'}],[{status:200,redirected:true},{model:'fixture'}],
    [{status:200},{model:'fixture',error:''}],...[{},'cloud','test\nmodel','a'.repeat(82),'fixture:'].map(model=>[{status:200},{model}])]){
    ctx.apiGet=async(path,accept)=>{accept(response);return body};
    await button.onclick();
    assert.match(status.textContent,/No photo sent/);
    assert.equal(confirmed,0);
    assert.equal(encoded,0);
  }
  ctx.apiGet=async(path,accept)=>{accept({status:200});return {model:'fixture'}};
  tools.framing=true;
  await button.onclick();
  assert.equal(confirmed,0);
  tools.framing=false;
  await button.onclick();
  assert.equal(confirmed,1);
  assert.equal(encoded,0);
  ctx.confirm=()=>true;
  ctx.visionFoods=()=>{displayed++};
  ctx.fetch=()=>{sent++;throw Error('unexpected send after reset')};
  const replaced=button.onclick();
  await new Promise(resolve=>setImmediate(resolve));
  reset();
  finishEncoding();
  await replaced;
  assert.equal(sent,0);
  assert.equal(listeners.size,0);
  for(const interrupt of ['visibilitychange','pagehide','reopen',panel,section]){
    const edited={grams:70};
    result.firstElementChild=edited;
    encoded=0;
    const pending=button.onclick();
    await new Promise(resolve=>setImmediate(resolve));
    if(interrupt==='reopen')changed=true;
    else if(typeof interrupt==='string')listeners.get(interrupt)();
    else interrupt.open=false;
    finishEncoding();
    await pending;
    if(typeof interrupt!=='string')interrupt.open=true;
    assert.equal(sent,0);
    assert.equal(button.disabled,false);
    assert.equal(listeners.size,0);
    assert.match(status.textContent,/Cancelled before sending/);
    assert.equal(result.firstElementChild,edited);
    assert.equal(result.inert,false);
  }
  for(const mode of ['unavailable','mismatch','changed','closed','accepted','redirect','error']){
    ctx.syncPost=async payload=>{
      assert.deepEqual({...payload},{start:true});
      if(mode==='unavailable')throw Error();
      if(mode==='changed')run("loadedGeneration='next'");
      if(mode==='closed')panel.open=false;
      return {res:{ok:true,status:mode==='accepted'?202:200,redirected:mode==='redirect'},
        body:{generation:mode==='mismatch'?'next':'fixture',...(mode==='error'?{error:null}:{})}};
    };
    await button.onclick();
    assert.equal(sent,0);
    assert.match(status.textContent,mode==='closed'?/Cancelled before sending/:/No photo sent/);
    assert.equal(result.firstElementChild.grams,70);
    panel.open=true;
    run("loadedGeneration='fixture'");
  }
  ctx.syncPost=async()=>({res:{status:200},body:{generation:'fixture'}});
  ctx.fetch=(path,options)=>{
    sent++;
    assert.equal(path,'/api/vision');
    assert.equal(options.redirect,'error');
    assert.deepEqual(JSON.parse(options.body),{model:'fixture',task:'plate',language:'en',image:'abc',confirmed:true,generation:'fixture'});
    return new Promise(resolve=>finish=resolve);
  };
  const pending=button.onclick();
  await new Promise(resolve=>setImmediate(resolve));
  assert.equal(sent,1);
  assert.equal(listeners.size,0);
  reset();
  finish({ok:true,status:200,json:async()=>({foods:[]})});
  await pending;
  assert.equal(displayed,0);
  assert.equal(run('outbox.length'),0);
});

test('reviewed labels keep typed EANs local and never substitute a saved food',()=>{
  for(const language of ['en','de']){
    const {ctx,run}=app(language);
    run(decoder);
    const label={kcal:208,protein:12,carbs:22,fat:8,sugars:0,salt_g:1.25};
    const fields=Object.fromEntries(Object.entries(label).map(([k,v])=>[k,{value:String(v),valueAsNumber:v}]));
    for(const key of ['sat_fat','fiber','sodium_mg'])fields[key]={value:''};
    let focused=false;
    fields.product={value:'Test'};
    fields.servingGrams={value:'',reportValidity:()=>true};
    fields.barcode={value:'',focus(){focused=true},addEventListener(){}};
    fields.barcodePhoto={};
    const warning={},form={elements:fields,querySelector:()=>warning},picked=[];
    ctx.showFoodPicker=food=>picked.push(food);
    ctx.customId=()=> 'custom:separate';
    ctx.fetch=()=>assert.fail('unexpected lookup');
    ctx.visionLabel({querySelector:()=>form},label);
    const submit=code=>{
      focused=false;
      fields.barcode.value=code;
      form.onsubmit({preventDefault(){}});
    };
    for(const invalid of ['04184189','0015840001642','00000000','+4184188','0418 4188','041841880','00158400016433']){
      submit(invalid);
      assert.ok(focused&&warning.textContent.includes('13'));
      assert.equal(picked.length,0);
    }
    for(const code of ['04184188','0015840001643']){
      submit(code);
      const food=picked.pop();
      assert.equal(food.code,code);
      assert.equal(food.foodId,'barcode:'+code);
      assert.equal(food.serving.g,null);
      assert.equal(food.per100.sodium_mg,500);
      assert.equal(food.per100.sugars,0);
      assert.ok(!('fiber' in food.per100));
      run('DATA.myFoods='+JSON.stringify([food]));
      submit(code);
      assert.ok(focused);
      assert.match(warning.textContent,language==='de'?/bereits/:/already/);
      assert.equal(picked.length,0);
      submit('');
      assert.equal(warning.textContent,'');
      assert.equal(picked.pop().foodId,'custom:separate');
    }
  }
});

test('label photo requires explicit use and cannot replace typed digits or a newer review',async()=>{
  for(const language of ['en','de']){
    const {ctx,element,run}=app(language);
    ctx.Event=Event;
    const barcode=element('barcode'),file=element('file'),use=element('[data-use-code]');
    let focused=false;
    Object.assign(barcode,{value:'',dispatchEvent:e=>barcode[e.type](),focus:()=>{focused=true}});
    file.files=[{}];
    const form={elements:{barcode,barcodePhoto:file},isConnected:true,closest:()=>null,querySelector:element};
    ctx.fetch=()=>assert.fail('unexpected request');
    ctx.localPhotoCode=async()=>'04184188';
    const clear=ctx.wireLabelCode(form);
    const stale=file.onchange();
    barcode.value='123';
    barcode.input();
    await stale;
    assert.ok(use.hidden&&file.disabled);
    assert.equal(barcode.value,'123');
    barcode.value='';
    barcode.input();
    await file.onchange();
    assert.equal(barcode.value,'');
    assert.ok(use.textContent.endsWith('04184188'));
    const old=use.onclick;
    clear();
    old();
    assert.equal(barcode.value,'');
    await file.onchange();
    use.onclick();
    assert.equal(barcode.value,'04184188');
    assert.ok(focused&&file.disabled&&use.hidden);
    barcode.value='';
    barcode.input();
    await file.onchange();
    run('authEpoch++');
    use.onclick();
    assert.equal(barcode.value,'');
  }
});

test('offline barcode photo needs Food search and releases the decode on expiry',async()=>{
  const {ctx}=app();
  assert.doesNotMatch(ctx.vaultFields('UTC',[],false),/barcodePhoto/);
  assert.match(ctx.vaultFields('UTC',[],true),/barcodePhoto/);
  let live=true,decoded=0,closed=0;
  const image={type:'image/png',size:1200};
  ctx.createImageBitmap=async()=>{
    decoded++;
    return {width:1600,height:800,close(){closed++}};
  };
  for(const bad of [{...image,type:'image/svg+xml'},{...image,size:12*1024*1024+1}]){
    assert.equal(await ctx.localPhotoCode(bad,()=>live),null);
  }
  assert.equal(decoded,0);
  const work=ctx.localPhotoCode(image,()=>live);
  live=false;
  assert.equal(await work,null);
  assert.equal(decoded,1);
  assert.equal(closed,1);
});

test('offline barcode reads cannot replace typed searches or select a product',async()=>{
  const {ctx,element}=app();
  const file=element('file'),query={value:'roll'},use=element('vaultUseCode');
  const form={elements:{barcodePhoto:file,query,kind:{value:'catalog'}},isConnected:true,
    querySelector:s=>element(s.slice(1))};
  let current=true,searches=0;
  const clear=ctx.wireVaultPhoto(form,()=>current);
  element('vaultSearch').click=()=>{searches++;clear()};
  file.files=[{}];
  ctx.localPhotoCode=async()=>'04184188';
  const stale=file.onchange();
  clear();
  await stale;
  assert.equal(use.hidden,true);
  await file.onchange();
  assert.equal(file.value,'');
  assert.equal(query.value,'roll');
  assert.equal(searches,0);
  const old=use.onclick;
  await file.onchange();
  old();
  assert.equal(searches,0);
  current=false;
  use.onclick();
  assert.equal(searches,0);
  current=true;
  await file.onchange();
  use.onclick();
  assert.equal(query.value,'04184188');
  assert.equal(searches,1);
  assert.equal(use.hidden,true);
});

test('photo reading rejects isolated lines and competing barcodes',()=>{
  const {ctx,run}=app();
  run(decoder);
  const a=pixels(bars('04184188')),b=pixels(bars('4014500059570','LGLLGG'));
  const read=line=>ctx.photoBarcode({getImageData:(x,y)=>({data:line(y)})},400,64);
  assert.equal(read(()=>a),'04184188');
  assert.equal(read(y=>y===1?a:new Uint8Array(8)),null);
  assert.equal(read(y=>y<30?a:b),null);
  assert.equal(read(y=>y===32?b:a),null);
  assert.equal(read(()=>pixels(bars('04184188')+bars('4014500059570','LGLLGG'))),null);
  assert.equal(ctx.photoBarcode({getImageData:()=>({data:a})},356,1),null);
});

test('one scan line never chooses between distinct side-by-side codes',()=>{
  const read=vm.runInNewContext(decoder+';readEAN');
  const a=bars('04184188'),b=bars('4014500059570','LGLLGG');
  const directions=s=>[s,[...s].reverse().join('')];
  for(const left of directions(a)){
    for(const right of directions(b)){
      assert.equal(read(pixels(left+right)),null);
      assert.equal(read(pixels(right+left)),null);
    }
    assert.equal(read(pixels(left+a)),'04184188');
  }
});

test('EAN scan lines work in both directions and require valid parity, guards and checksums',()=>{
  const read=vm.runInNewContext(decoder+';readEAN');
  for(const [code,parity] of [['04184188'],['4014500059570','LGLLGG'],['5901234123457','LGGLLG']]){
    const pattern=bars(code,parity);
    assert.equal(read(pixels(pattern)),code);
    assert.equal(read(pixels([...pattern].reverse().join(''))),code);
    assert.equal(read(pixels(pattern.slice(15))),undefined);
  }
  assert.equal(read(pixels(bars('04184189'))),undefined);
  assert.equal(read(pixels(bars('4014500059570','GGGGGG'))),undefined);
  assert.equal(read(pixels('0'.repeat(350))),undefined);
});
test('camera stops on competing codes even on the last row of the second frame',async()=>{
  const a=bars('04184188'),b=bars('4014500059570','LGLLGG');
  for(const language of ['en','de'])for(const competing of [a+b,b]){
    const {ctx,element,run,timers}=app(language);
    run(decoder);
    ctx.performance=performance;
    ctx.window.isSecureContext=true;
    const video=element('barcodeVideo');
    element('barcodeInput').value='manual';
    element('scanBarcode').setAttribute=()=>{};
    Object.assign(video,{isConnected:true,play:async()=>{},videoWidth:824,videoHeight:180});
    let stops=0,reads=0;
    ctx.navigator.mediaDevices={getUserMedia:async()=>({getVideoTracks:()=>[],getTracks:()=>[{stop(){stops++}}]})};
    ctx.document.createElement=()=>({getContext:()=>({drawImage(){},getImageData(){
      return {data:pixels(++reads===6?competing:a)};
    }})});
    await ctx.toggleScanner();
    [...timers].at(-1)();
    assert.equal(reads,6);
    assert.equal(element('barcodeInput').value,'manual');
    assert.match(element('foodStatus').textContent,language==='de'?/Mehrere Codes/:/Multiple codes/);
    assert.equal(stops,1);
    assert.equal(timers.size,0);
    assert.equal(video.srcObject,null);
  }
});

test('camera checks the original deadline at permission, playback, frame and result',async()=>{
  for(const phase of ['permission','playback','between','result','timely']){
    const {ctx,element,run,timers}=app();
    run(decoder);
    ctx.window.isSecureContext=true;
    let ms=0,plays=0,reads=0,stops=0;
    ctx.Date={now:()=>ms};
    ctx.performance={now:()=>1};
    const video=element('barcodeVideo');
    element('scanBarcode').setAttribute=()=>{};
    Object.assign(video,{isConnected:true,videoWidth:356,videoHeight:180,
      play:async()=>{plays++;if(phase==='playback')ms=30000}});
    ctx.navigator.mediaDevices={getUserMedia:async()=>{
      if(phase==='permission')ms=30000;
      return {getVideoTracks:()=>[],getTracks:()=>[{stop(){stops++}}]};
    }};
    ctx.document.createElement=()=>({getContext:()=>({drawImage(){},getImageData(){
      reads++;
      if(phase==='result'&&reads===6)ms=30000;
      return {data:pixels(bars('04184188'))};
    }})});
    await ctx.toggleScanner();
    if(reads){
      ms=phase==='between'?30000:29999;
      [...timers].at(-1)();
    }
    assert.equal(plays,phase==='permission'?0:1,phase);
    assert.equal(reads,({permission:0,playback:0,between:3,result:6,timely:6})[phase]);
    assert.equal(element('barcodeInput').value,phase==='timely'?'04184188':undefined,phase);
    assert.equal(stops,1);
    assert.equal(timers.size,0);
    assert.equal(video.srcObject,null);
  }
});

test('camera stops after two reads without sending a code and handles late permission',async()=>{
  const {ctx,element,run,timers}=app();
  ctx.performance=performance;
  run(decoder);
  ctx.window.isSecureContext=true;
  const video=element('barcodeVideo');
  element('scanBarcode').setAttribute=()=>{};
  Object.assign(video,{isConnected:true,play:async()=>{},videoWidth:356,videoHeight:180});
  let stops=0,permission;
  const stream={getVideoTracks:()=>[],getTracks:()=>[{stop(){stops++}}]};
  ctx.navigator.mediaDevices={getUserMedia:options=>{
    assert.equal(options.audio,false);
    return new Promise(resolve=>{permission=resolve});
  }};
  ctx.document.createElement=()=>({getContext:()=>({drawImage(){},getImageData:()=>({data:pixels(bars('04184188'))})})});
  const first=ctx.toggleScanner();
  ctx.stopScanner();
  permission(stream);
  await first;
  assert.equal(stops,1);
  const next=ctx.toggleScanner();
  permission(stream);
  await next;
  assert.equal(stops,1);
  assert.equal(element('barcodeInput').value,undefined);
  [...timers].at(-1)();
  assert.equal(element('barcodeInput').value,'04184188');
  assert.equal(stops,2);
  assert.equal(video.srcObject,null);
  assert.equal(video.hidden,true);
});
test('catalog revalidation caches fresh releases and keeps a working copy on errors', async()=>{
  const saved=new Response('old',{headers:{ETag:'"old"'}});
  let reply,stored;
  const cache={match:async()=>saved,put:async(_,response)=>{stored=await response.text()}};
  const get=vm.runInNewContext(fs.readFileSync(__dirname+'/static/sw.js','utf8')+';market',{
    self:{addEventListener(){}},caches:{open:async()=>cache},AbortSignal,
    fetch:async(_,options)=>{
      assert.equal(options.headers['If-None-Match'],'"old"');
      if(!reply)throw Error('offline');
      return reply;
    }
  });
  for(reply of [null,new Response(null,{status:304}),new Response('unavailable',{status:503}),new Response('<html>',{headers:{ETag:'"bad"'}})]){
    assert.equal(await get({}),saved);
    assert.equal(stored,undefined);
  }
  const fresh=JSON.stringify({license:'ODbL-1.0',products:{sample:{}}});
  reply=new Response(fresh,{headers:{ETag:'"new"'}});
  assert.equal(await (await get({})).text(),fresh);
  assert.equal(stored,fresh);
});

const workerSource=fs.readFileSync(__dirname+'/static/sw.js','utf8');
const shellName=workerSource.match(/^const CACHE_NAME = '(fuel-v\d+)';/)[1];
test('shell upgrade retires the old cache, supports offline navigation and ignores API traffic', async () => {
  const handlers = {}, removed = [], shell = new Set();
  const origin = 'https://fuel.test';
  const cache = {
    addAll: async requests => requests.forEach(request => {
      assert.equal(request.credentials,'omit');
      assert.equal(request.redirect,'error');
      assert.equal(request.cache,'no-store');
      shell.add(new URL(request.url).pathname);
    }),
    match: async path => shell.has(path) ? new Response('active '+path,{headers:{
      'X-Fuel-Shell':shellName,'Content-Security-Policy':"default-src 'self'"}}) : undefined
  };
  const caches = {
    keys: async () => ['fuel-v31', shellName, 'another-app', 'fuel-unrelated'],
    open: async key => { assert.equal(key, shellName); return cache; },
    delete: async key => removed.push(key),
  };
  const self = {
    location:{origin}, clients:{claim() {}}, skipWaiting() { assert.fail('forced takeover'); },
    addEventListener(name, fn) { handlers[name] = fn; },
  };
  vm.runInNewContext(workerSource, {
    self, caches, URL, Request, Response, fetch:async () => new Response('different release',{headers:{'X-Fuel-Shell':'fuel-v31'}}),
  });
  let pending;
  for (const name of ['install','activate']) {
    handlers[name]({waitUntil(promise) { pending = promise; }});
    await pending;
  }
  assert.deepEqual(removed, ['fuel-v31']);
  assert.ok(shell.has('/static/connect.js'));
  assert.ok(shell.has('/static/sleep.js'));
  assert.ok(shell.has('/static/offline-doses.js'));
  assert.ok(shell.has('/static/medication.js'));
  assert.ok(shell.has('/static/routines.js'));
  assert.ok(shell.has('/static/offline-editor.js'));
  assert.ok(shell.has('/static/vision.js'));
  assert.ok(shell.has('/static/mcp-review.js'));
  assert.ok(shell.has('/static/device.js'));
  for(const name of ['trackers','photo','vault'])assert.ok(shell.has('/static/'+name+'.js'));
  assert.ok(shell.has('/static/patterns.js'));
  assert.ok(shell.has('/static/health.js'));
  assert.ok(shell.has('/static/attacks.js'));
  assert.ok(shell.has('/static/barcode.js'));
  assert.ok(shell.has('/static/austria.json'));
  assert.ok(shell.has('/static/foods.json'));
  assert.ok(shell.has('/static/workspace.css'));
  assert.ok([...shell].every(path => !path.startsWith('/api')));
  function request(method, path) {
    let response;
    handlers.fetch({request:{method, mode:'navigate', url:origin + path},
      respondWith(promise) { response = promise; }});
    return response;
  }
  assert.equal(await (await request('GET','/')).text(), 'active /nutrition-overlay.html');
  assert.equal(await (await request('GET','/static/vault.js')).text(), 'active /static/vault.js');
  shell.delete('/static/vault.js');
  assert.equal((await request('GET','/static/vault.js')).status,503);
  assert.equal(request('GET','/static/not-in-shell.js'),undefined);
  assert.equal(request('GET','/api/data'), undefined);
  assert.equal(request('POST','/api/meals'), undefined);
});

test('public cache failures do not hide a valid online shell or refreshed market',async()=>{
  const page='/nutrition-overlay.html',product='/static/austria.json';
  const fresh=JSON.stringify({license:'ODbL-1.0',products:{fresh:{}}});
  for(const failure of ['open','match','put','replace']){
    const saved=new Response('old',{headers:{ETag:'"old"'}});
    const cache={
      async match(path){
        if(failure==='match')throw Error('read unavailable');
        if(failure==='replace'&&path===product)return saved;
      },
      async put(){throw Error('quota')}
    };
    let shell=shellName,offline=false;
    const worker=vm.runInNewContext(workerSource+';({market,shellFile})',{
      self:{addEventListener(){}},Response,AbortSignal,
      caches:{async open(){if(failure==='open')throw Error('storage unavailable');return cache}},
      fetch:async(path,options)=>{
        if(offline)throw Error('offline');
        if(path===product){
          assert.equal(options.headers['If-None-Match'],failure==='replace'?'"old"':undefined);
          return new Response(fresh,{headers:{ETag:'"fresh"'}});
        }
        return new Response('dashboard',{headers:{'X-Fuel-Shell':shell,'Content-Security-Policy':"default-src 'self'"}});
      }
    });
    assert.equal(await (await worker.market(product)).text(),fresh);
    assert.equal(await (await worker.shellFile(page)).text(),'dashboard');
    shell='fuel-v1';
    assert.equal((await worker.shellFile(page)).status,503);
    offline=true;
    if(failure==='replace')assert.equal(await worker.market(product),saved);
    else await assert.rejects(worker.market(product),/offline/);
    await assert.rejects(worker.shellFile(page),/offline/);
  }
});

test('evicted shell files recover only from the same release, even across a later outage',async()=>{
  const stored=new Map(), headers={'X-Fuel-Shell':shellName};
  const cache={match:async path=>stored.get(path)?.clone(),put:async(path,response)=>stored.set(path,response)};
  let reply,requests=0;
  const load=vm.runInNewContext(workerSource+';shellFile',{
    self:{addEventListener(){}},Response,caches:{open:async()=>cache},
    fetch:async(path,options)=>{
      requests++;
      assert.equal(options.credentials,'omit');
      assert.equal(options.redirect,'error');
      if(!reply)throw Error('offline');
      return reply.clone();
    }
  });
  const page='/nutrition-overlay.html',script='/static/vault.js';
  for(reply of [new Response('no CSP',{headers}),new Response('unavailable',{status:503,headers}),
      new Response('mixed',{headers:{'X-Fuel-Shell':'fuel-v1','Content-Security-Policy':"default-src 'self'"}})]){
    assert.equal((await load(page)).status,503);
    assert.equal(stored.size,0);
  }
  reply=new Response('page',{headers:{...headers,'Content-Security-Policy':"default-src 'self'"}});
  assert.equal(await (await load(page)).text(),'page');
  stored.set(script,new Response('different version'));
  reply=new Response('script',{headers});
  assert.equal(await (await load(script)).text(),'script');
  reply=null;
  assert.equal(await (await load(page)).text(),'page');
  assert.equal(await (await load(script)).text(),'script');
  assert.equal(requests,5);
  cache.put=async()=>{throw Error('quota')};
  reply=new Response('online only',{headers});
  assert.equal(await (await load('/static/workspace.css')).text(),'online only');
  assert.equal(stored.size,2);
});

test('install aborts a package switch without removing the active shell',async()=>{
  const deleted=[];
  const cache={
    addAll:async()=>{},
    match:async path=>new Response('',{headers:{'X-Fuel-Shell':path==='/static/vault.js'?'fuel-v31':shellName,
      'Content-Security-Policy':"default-src 'self'"}})
  };
  const install=vm.runInNewContext(workerSource+';installShell',{
    self:{location:{origin:'https://fuel.test'},addEventListener(){}},URL,Request,
    caches:{open:async()=>cache,delete:async key=>deleted.push(key)}
  });
  await assert.rejects(install(),/Mixed shell/);
  assert.deepEqual(deleted,[shellName]);
});
