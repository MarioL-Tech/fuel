// Optional headless checks: Node built-ins only, no browser or network.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');
const test = require('node:test');
const html = fs.readFileSync(__dirname + '/nutrition-overlay.html', 'utf8');
const script = html.split('<script>').at(-1).split('</script>')[0];
assert.match(script, /\nboot\(\);\s*$/);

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
    structuredClone, navigator: {language}, window: {addEventListener() {}},
    MutationObserver: class {observe() {}},
    document: {
      getElementById: element, querySelector: () => null,
      querySelectorAll: () => [], addEventListener() {},
    },
    setTimeout(fn) { timers.add(fn); return fn; },
    clearTimeout(fn) { timers.delete(fn); },
  });
  const run = code => vm.runInContext(code, ctx);
  run(script.replace(/\nboot\(\);\s*$/, ''));
  run("csrfToken='fixture'; current='2026-01-01'; DATA={settings:{language:navigator.language},days:{}}");
  ctx.refreshSelect = ctx.render = () => {};
  const writes = [], days = {};
  ctx.fetch = async (path, options) => {
    assert.equal(path, '/api/data');
    const {day, set} = JSON.parse(options.body);
    writes.push({day, set});
    days[day] = {...days[day], ...set};
    return {ok:true, json:async () => structuredClone({days, settings:{language}})};
  };
  return {ctx, run, element, elements, timers, writes, days};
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
  run("generation='fixture-generation'");
  return {...instance, store, pending:()=>JSON.parse(store.get('fuel.pending.v1')||'[]')};
}

test('offline outbox records only selected edits and waits for review after reload', async()=>{
  const {ctx,run,pending,element}=offlineApp('de');
  run("DATA.profile={private:'not in queue'}");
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

test('lost acknowledgement retries identical edits; new input persists while sending',async()=>{
  const {ctx,pending,run}=offlineApp();
  await ctx.adjustWater('2026-01-01',250);
  const sent=[];
  let fail;
  ctx.navigator.onLine=true;
  ctx.fetch=async (path,options)=>{
    assert.equal(path,'/api/diary/sync');
    assert.equal(options.headers['X-CSRF-Token'],'fixture');
    const op=JSON.parse(options.body);
    sent.push(op);
    if(sent.length===1)return new Promise((_,reject)=>{fail=reject});
    return {ok:true,json:async()=>({id:op.id,data:{days:{'2026-01-01':{water:500}}}})};
  };
  const sending=ctx.requestSync();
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

test('use mine compares the reviewed value again; session changes stop retries',async()=>{
  const {ctx,run,pending}=offlineApp();
  await ctx.setWeight(70);
  ctx.navigator.onLine=true;
  ctx.fetch=async()=>({ok:false,status:409,json:async()=>({error:'changed',current:75})});
  await ctx.requestSync();
  assert.equal(run('syncIssue.current'),75);
  ctx.fetch=async (_,options)=>{
    assert.equal(JSON.parse(options.body).expected,75);
    run('authEpoch++;resetSync();DATA=null');
    return {ok:true,json:async()=>({id:pending()[0].id,data:{days:{}}})};
  };
  await ctx.requestSync('retry');
  assert.equal(pending()[0].expected,75);
  assert.equal(run('DATA'),null);
  assert.equal(run('outbox.length'),0);
});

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

test('rapid hydration writes accumulate and stay on the selected date', async () => {
  const {ctx, run, writes} = app();
  const first = ctx.adjustWater('2026-01-01', 250);
  const second = ctx.adjustWater('2026-01-01', 250);
  run("current='2026-01-02'");
  await Promise.all([first, second]);
  assert.deepEqual(writes, [250, 500].map(water => ({day:'2026-01-01', set:{water}})));
});

test('queued writes do not cross a session change', async () => {
  const {ctx, run, writes} = app();
  const pending = ctx.adjustWater('2026-01-01', 250);
  run('authEpoch++');
  await pending;
  assert.equal(writes.length, 0);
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

test('food writes use the selected date, even across a queued date change', async () => {
  const {ctx, run} = app();
  ctx.showToast = () => {};
  let date;
  ctx.fetch = async (path,options) => {
    assert.equal(path, '/api/meals');
    date = JSON.parse(options.body).date;
    return {ok:true, json:async () => ({days:{}})};
  };
  const pending = ctx.logFoodItem({name:'Example',kcal:80});
  run("current='2026-01-02'");
  await pending;
  assert.equal(date,'2026-01-01');
  assert.equal(run('current'),'2026-01-02');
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
      if (path === '/api/diary/delete') {
        assert.deepEqual(request,{date:'2026-01-01',kind:'meal',index:0,expected:{name:'Example'}});
      } else {
        assert.equal(path, '/api/diary/undo');
        assert.deepEqual(request,{id:'example'});
        restored = true;
      }
      return {ok:true, json:async () => ({
        data:{days:{},settings:{language}},undo:{id:'example',seconds:30},
      })};
    };
    await ctx.deleteEntry({dataset:{deleteMeal:'0'}});
    assert.equal(element('undoButton').textContent,language === 'de' ? 'Rückgängig' : 'Undo');
    assert.equal(run('DATA.undo'),undefined);
    run("current='2026-01-02'");
    await ctx.undoDeletion();
    assert.equal(restored,true);
    assert.equal(run('current'),'2026-01-02');
    assert.equal(element('undoBar').hidden,true);
  });
}

test('shell upgrade retires the old cache, supports offline navigation and ignores API traffic', async () => {
  const handlers = {}, removed = [], shell = new Set();
  const origin = 'https://fuel.test';
  const cache = {addAll: async paths => paths.forEach(path => shell.add(path))};
  const caches = {
    keys: async () => ['fuel-v15', 'fuel-v16', 'another-app'],
    open: async key => { assert.equal(key, 'fuel-v16'); return cache; },
    delete: async key => removed.push(key),
    match: async path => shell.has(path) ? 'offline shell' : undefined,
  };
  const self = {
    location:{origin}, clients:{claim() {}}, skipWaiting() {},
    addEventListener(name, fn) { handlers[name] = fn; },
  };
  vm.runInNewContext(fs.readFileSync(__dirname + '/static/sw.js', 'utf8'), {
    self, caches, URL, fetch:async () => { throw Error('offline'); },
  });
  let pending;
  for (const name of ['install','activate']) {
    handlers[name]({waitUntil(promise) { pending = promise; }});
    await pending;
  }
  assert.deepEqual(removed, ['fuel-v15']);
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
  assert.equal(await request('GET','/'), 'offline shell');
  assert.equal(request('GET','/api/data'), undefined);
  assert.equal(request('POST','/api/meals'), undefined);
});
