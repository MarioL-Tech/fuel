// The private copy is never a server session. Keep its edits out of sessionStorage.
const vaultKey='fuel.private.v1';
const pendingVault='pending:';
async function commitVault(prior,next,active){
  if(!navigator.locks)throw Error('Storage locking unavailable');
  await navigator.locks.request(vaultKey,()=>{
    if(!active()||localStorage.getItem(vaultKey)!==prior)throw Error('Copy changed');
    if(next===null)localStorage.removeItem(vaultKey);
    else localStorage.setItem(vaultKey,next);
  });
}
function vaultScope(data,requested=[]){
  const allowed=['weight','note','routine'];
  if(data.profile?.chronic_illness===true)allowed.push('sleep','wellbeing','dose','attack','dailySymptoms');
  return allowed.filter(key=>requested.includes(key));
}
function vaultAmount(value){
  return Number.isFinite(value)?portionDisplay(value):'—';
}
function vaultEnergy(day,tr){
  if(!day.meals.length)return tr('No meals','Keine Mahlzeiten');
  const kcal=loggedAmount(day,'kcal');
  return kcal===null?tr('Calories incomplete','Kalorien unvollständig'):vaultAmount(kcal)+' kcal';
}
// Compare before reducing logged meals to display fields. Keep only the
// result, not a second copy of the original meal, notes or references.
function vaultRoutineLink(data,meal){
  const id=meal.routineId;
  if(typeof id!=='string')return {};
  const plan=Object.hasOwn(data.routines||{},id)?data.routines[id]:null;
  return plan?{routineId:id,routineMatches:sameRoutineMeal(meal,routineMeal(id,plan))}:{routineId:id};
}
function vaultSnapshot(data,through,requested=[],includeFoods=false,editMeals=false){
  const scope=vaultScope(data,requested);
  const cursor=new Date(through+'T12:00Z'),days=[];
  for(let i=0;i<30;i++){
    const date=cursor.toISOString().slice(0,10);
    cursor.setUTCDate(cursor.getUTCDate()-1);
    const day=data.days[date];
    if(!day)continue;
    const meals=(day.meals||[]).map(meal=>({
      ...(scope.includes('routine')?vaultRoutineLink(data,meal):{}),
      name:String(meal.name??''),items:(meal.items||[]).map(item=>({
        name:String(item.name??''),qty:String(item.qty??''),
        kcal:nutrientAmount(item.kcal),protein:nutrientAmount(item.protein),
        carbs:nutrientAmount(item.carbs),fat:nutrientAmount(item.fat)
      }))
    }));
    const daily={};
    if(editMeals&&meals.length)daily.originalMeals=structuredClone(day.meals);
    if(scope.includes('dailySymptoms')&&day.symptoms){
      // Unknown legacy fields must neither leak into the copy nor be silently
      // replaced. The server compares the complete original record on sync.
      const {pain}=day.symptoms;
      daily.dailySymptoms=Number.isFinite(pain)?{pain}:{};
      for(const key of Object.keys(vaultSymptomFlags())){
        if(typeof day.symptoms[key]==='boolean')daily.dailySymptoms[key]=day.symptoms[key];
      }
    }
    if(scope.includes('attack')&&day.attacks)daily.attacks=structuredClone(day.attacks);
    if(scope.includes('dose')&&day.doses)daily.doses=structuredClone(day.doses);
    for(const field of scope){
      const value=day[field];
      if(value==null)continue;
      if((field==='weight'&&Number.isFinite(value))||(field==='note'&&typeof value==='string'))daily[field]=value;
      if(field==='sleep')daily.sleep={minutes:value.minutes,quality:value.quality};
      if(field==='wellbeing')daily.wellbeing={energy:value.energy,fatigue:value.fatigue,exertion:value.exertion,pem:value.pem};
    }
    if(meals.length||Number.isFinite(day.water)||Object.keys(daily).length)days.push({date,meals,water:day.water??null,...daily});
  }
  // Capture the zone together with the schedules, both at setup and on
  // receipt refresh. Pending edits retain their own reviewed zones.
  const snapshot={saved:new Date().toISOString(),through,days,scope,zone:data.settings?.timezone,nullableMealAmounts:true};
  if(editMeals)snapshot.editMeals=true;
  if(scope.includes('routine'))snapshot.routines=privateRoutines(data.routines);
  if(scope.includes('dose'))snapshot.plans=structuredClone(data.medicationPlans||{});
  if(includeFoods){
    snapshot.foods=(data.myFoods||[]).map(({foodId,name,brand,code,per100,serving})=>
      ({foodId,name,brand,code,per100:{...per100},serving:{g:serving.g}}));
  }
  return snapshot;
}
async function vaultCipher(password,salt){
  const subtle=crypto.subtle;
  const base=await subtle.importKey('raw',new TextEncoder().encode(password),'PBKDF2',false,['deriveKey']);
  return subtle.deriveKey({name:'PBKDF2',salt,hash:'SHA-256',iterations:600000},base,
    {name:'AES-GCM',length:256},false,['encrypt','decrypt']);
}
function encodeBytes(bytes){
  let binary='';
  for(let i=0;i<bytes.length;i+=8192)binary+=String.fromCharCode(...bytes.subarray(i,i+8192));
  return btoa(binary);
}
async function sealDiary(snapshot,password){
  const salt=crypto.getRandomValues(new Uint8Array(16)),iv=crypto.getRandomValues(new Uint8Array(12));
  const key=await vaultCipher(password,salt);
  const bytes=new TextEncoder().encode(JSON.stringify(snapshot));
  const ciphertext=await crypto.subtle.encrypt({name:'AES-GCM',iv},key,bytes);
  return [salt,iv,new Uint8Array(ciphertext)].map(encodeBytes).join('.');
}
async function sealVaultDrafts(snapshot,password){
  // v44 and earlier edit only items[0]. Keep their overwrite guard but fail closed on unlock.
  // Earlier readers assume a non-null sleep or wellbeing value.
  // v51 and earlier would omit added portions from the schedule review.
  // v78 and earlier omit moved portions from meal correction reviews.
  // v85 and earlier show the original quantity even for a resized item.
  // v86 and v87 understand resized meals but not resized weekly schedules.
  // v223 and earlier open label drafts as catalog items, even without Food search.
  // v224 and earlier would drop the reviewed count from a frozen retry.
  // v235 and earlier would drop reviewed goals from a frozen weight retry.
  const prefix=snapshot.pending.some(row=>row.expectedTargets!==undefined)?'pending:v19.':
    snapshot.pending.some(row=>row.copies!==undefined)?'pending:v18.':
    snapshot.pending.some(row=>row.label||row.portions?.some(part=>part.label))?'pending:v17.':
    snapshot.pending.some(row=>row.field==='routineChange'&&row.value.plan?.resize)?'pending:v16.':
    snapshot.pending.some(row=>row.field==='mealCorrection'&&row.value.resize)?'pending:v15.':
    snapshot.pending.some(row=>row.field==='mealCorrection'&&row.value.add)?'pending:v14.':
    snapshot.pending.some(row=>row.field==='routinePlan'&&row.expected?.timezone)?'pending:v13.':
    snapshot.pending.some(row=>row.field==='mealRemoval')?'pending:v12.':
    snapshot.pending.some(row=>row.field==='mealCorrection')?'pending:v11.':
    snapshot.pending.some(row=>row.field==='waterTotal')?'pending:v10.':
    snapshot.pending.some(isDailyRemoval)?'pending:v9.':
    snapshot.pending.some(row=>row.field==='routineChange'&&row.value.plan?.add)?'pending:v8.':
    snapshot.pending.some(isKeyedRemoval)?'pending:v7.':
    snapshot.pending.some(isVaultRemoval)?'pending:v6.':
    snapshot.pending.some(row=>['routinePlan','routineChange','medicationPlan'].includes(row.field))?'pending:v5.':
    snapshot.pending.some(row=>row.portions)?'pending:v2.':snapshot.pending.length?pendingVault:'';
  return prefix+await sealDiary(snapshot,password);
}
async function readDiary(record,password){
  const parts=record.replace(/^pending:(?:v(?:[2-9]|1[0-9])\.)?/,'').split('.');
  if(parts.length!==3)throw Error();
  const [salt,iv,bytes]=parts.map(s=>Uint8Array.from(atob(s),c=>c.charCodeAt(0)));
  if(salt.length!==16||iv.length!==12)throw Error();
  const key=await vaultCipher(password,salt);
  const plain=await crypto.subtle.decrypt({name:'AES-GCM',iv},key,bytes);
  return JSON.parse(new TextDecoder().decode(plain));
}
function savedDiary(){
  try{return localStorage.getItem(vaultKey)}catch{return null}
}
function vaultSettings(){
  return `<details class="settings-tool vault-options"><summary>${copy('Private offline startup','Privater Offline-Start')}</summary>
    <p>${copy('Save 30 days of meals and water. Add entries offline, then sign in and review them here. The copy survives sign-out. Use a separate long, unique passphrase. No recovery.',
      '30 Tage Mahlzeiten und Wasser speichern. Offline ergänzen, dann anmelden und hier prüfen. Bleibt nach Abmeldung verfügbar. Eigene lange Passphrase verwenden. Keine Wiederherstellung.')}</p>
    <button class="small-btn" id="reviewVault" type="button" hidden>${copy('Review offline entries','Offline-Einträge prüfen')}</button>
    <form id="vaultForm" autocomplete="off">
      <fieldset><legend>${copy('Also save and edit offline (optional)','Auch offline speichern und bearbeiten (optional)')}</legend>
        <label class="vault-choice"><input type="checkbox" name="editMeals"> ${copy('Correct logged meals · include full meal records, notes and metadata',
          'Mahlzeiten korrigieren · vollständige Mahlzeiten mit Notizen und Metadaten speichern')}</label>
        <label class="vault-choice"><input type="checkbox" name="includeFoods"> ${copy('Food search · include My foods and corrections',
          'Lebensmittelsuche · eigene Lebensmittel und Korrekturen einschließen')}</label>
        ${vaultScope(DATA,Object.keys(vaultLabels())).map(key=>`<label class="vault-choice"><input type="checkbox" name="scope" value="${key}"> ${vaultLabels()[key]}</label>`).join('')}
      </fieldset>
      <label>${copy('Offline passphrase · 16+ characters','Offline-Passphrase · mind. 16 Zeichen')}<input class="logger-input" name="phrase" type="password" minlength="16" required autocomplete="new-password"></label>
      <label>${copy('Repeat passphrase','Passphrase wiederholen')}<input class="logger-input" name="repeat" type="password" minlength="16" required autocomplete="new-password"></label>
      <button class="small-btn" type="submit">${copy('Save encrypted copy','Verschlüsselte Kopie speichern')}</button>
      <button class="small-btn" id="removeVault" type="button" hidden>${copy('Delete local copy','Lokale Kopie löschen')}</button>
      <div role="status"></div>
    </form></details>`;
}
function wireVault(shown=savedDiary()){
  const form=document.getElementById('vaultForm');
  if(!form)return;
  const remove=form.querySelector('#removeVault');
  const status=form.querySelector('[role=status]');
  const review=document.getElementById('reviewVault');
  remove.hidden=review.hidden=!shown;
  status.textContent=shown?.startsWith(pendingVault)?copy('Offline entries need review.','Offline-Einträge prüfen.'):'';
  // Don't adopt another tab's copy at click time. commitVault checks again under the lock.
  function copyStillCurrent(){
    if(!form.isConnected||remove.disabled)return false;
    if(savedDiary()===shown)return true;
    status.textContent=copy('Offline copy changed or unavailable. Leave Settings, return and review offline entries. Do not clear site data.',
      'Offline-Kopie geändert oder nicht verfügbar. Einstellungen verlassen, erneut öffnen und Offline-Einträge prüfen. Keine Websitedaten löschen.');
    return false;
  }
  review.onclick=()=>{
    if(outbox.length){showToast(copy('Sync tab edits first.','Zuerst Tab-Änderungen abgleichen.'));return}
    unlockDiary(document.getElementById('drawerContent'),true);
    document.getElementById('drawerBackdrop').setAttribute('aria-label',review.textContent);
    presentDrawer();
  };
  remove.onclick=async()=>{
    if(!shown||!copyStillCurrent())return;
    const prior=shown,epoch=authEpoch;
    if(!confirm(copy('Delete the encrypted copy and ALL pending entries? Sent changes may already be on the server.',
      'Verschlüsselte Kopie und ALLE offenen Einträge löschen? Gesendete Änderungen können bereits auf dem Server sein.')))return;
    for(const input of form.elements)input.disabled=true;
    try{
      await commitVault(prior,null,()=>form.isConnected&&epoch===authEpoch);
      shown=null;
      remove.hidden=review.hidden=true;
      form.reset();
      status.textContent=copy('Local copy deleted.','Lokale Kopie gelöscht.');
    }catch{
      status.textContent=copy('Deletion not confirmed. Check browser storage and review offline entries. Do not clear site data.',
        'Löschung nicht bestätigt. Browserspeicher und Offline-Einträge prüfen. Keine Websitedaten löschen.');
    }finally{for(const input of form.elements)input.disabled=false}
  };
  form.onsubmit=async event=>{
    event.preventDefault();
    const password=form.elements.phrase.value,epoch=authEpoch,prior=shown;
    const scope=Array.from(form.querySelectorAll('[name=scope]:checked'),box=>box.value);
    const includeFoods=form.elements.includeFoods.checked,editMeals=form.elements.editMeals.checked;
    if(password.trim().length<16||password!==form.elements.repeat.value){
      status.textContent=copy('Enter matching passphrases of at least 16 characters.','Identische Passphrasen mit mindestens 16 Zeichen eingeben.');
      return;
    }
    form.elements.phrase.value=form.elements.repeat.value='';
    if(!copyStillCurrent())return;
    if(prior?.startsWith(pendingVault)){
      status.textContent=copy('Review pending entries before replacing this copy.','Vor dem Ersetzen offene Einträge prüfen.');
      return;
    }
    if(prior&&!confirm(copy('Replace the existing local copy?','Vorhandene lokale Kopie ersetzen?')))return;
    if(outbox.length){status.textContent=copy('Sync pending edits first.','Zuerst offene Änderungen abgleichen.');return}
    for(const input of form.elements)input.disabled=true;
    try{
      // The write queue cannot see debounced diary edits until their timers fire.
      const today=todayKey(),through=today||current;
      if(!today&&(!through||!confirm(copy(
        'Diary time zone unavailable. Save a read-only offline copy for 30 days ending on the selected date: ',
        'Tagebuchzeitzone nicht verfügbar. Schreibgeschützte Offline-Kopie für 30 Tage bis zum gewählten Datum speichern: ')+through+'?')))return;
      const start=new Date(through+'T12:00Z');
      start.setUTCDate(start.getUTCDate()-29);
      const first=start.toISOString().slice(0,10);
      const selected=[];
      if(scope.includes('note'))selected.push(noteDrafts);
      if(scope.includes('dailySymptoms'))selected.push(symptomDrafts);
      const pending=()=>selected.flatMap(drafts=>[...drafts].filter(([date])=>date>=first&&date<=through));
      for(const [,draft] of pending())draft.flush?.();
      await writeQueue;
      if(epoch!==authEpoch||!form.isConnected)return;
      if(outbox.length){status.textContent=copy('Sync pending edits first.','Zuerst offene Änderungen abgleichen.');return}
      const unresolved=pending()[0];
      if(unresolved){
        status.textContent=copy('Not saved. Check unsaved edits in Diary: ',
          'Nicht gespeichert. Offene Änderungen im Tagebuch prüfen: ')+unresolved[0];
        return;
      }
      if(todayKey()!==today){
        status.textContent=copy('Diary date changed. Check the date and try again.',
          'Tagebuchdatum geändert. Datum prüfen und erneut versuchen.');
        return;
      }
      const snapshot=vaultSnapshot(DATA,through,scope,includeFoods,editMeals);
      const {res,body}=await syncPost({start:true},epoch);
      if(!verifiedDiaryStart({res,body})){
        status.textContent=copy('Cannot verify diary. Reload before saving a copy.',
          'Tagebuch nicht bestätigt. Vor dem Speichern der Kopie neu laden.');
        return;
      }
      snapshot.generation=body.generation;
      snapshot.pending=[];
      if(!navigator.serviceWorker?.controller||!await caches.match('/nutrition-overlay.html'))throw Error();
      const sealed=await sealDiary(snapshot,password);
      if(!form.isConnected||epoch!==authEpoch)return;
      await commitVault(prior,sealed,()=>form.isConnected&&epoch===authEpoch);
      shown=sealed;
      form.reset();
      remove.hidden=review.hidden=false;
      status.textContent=copy('Offline copy saved.','Offline-Kopie gespeichert.');
    }catch{
      status.textContent=copy('Not saved. Check connection, secure context, cached app, Web Locks and storage space.','Nicht gespeichert. Verbindung, App-Cache, Web Locks und Speicherplatz prüfen.');
    }finally{for(const input of form.elements)input.disabled=false}
  };
}
function vaultText(en,de){return (DATA?lang():authLanguage)==='de'?de:en}
function offerVault(screen){
  if(!savedDiary()||!globalThis.crypto?.subtle)return;
  const button=document.createElement('button');
  button.type='button';
  button.className='small-btn';
  button.id='openVault';
  button.textContent=vaultText('Open offline copy','Offline-Kopie öffnen');
  button.onclick=()=>unlockDiary(screen);
  screen.querySelector('.auth-panel').append(button);
}
let vaultTimeout,checkVault;
function lockDiary(){
  clearTimeout(vaultTimeout);
  checkVault=null;
  if(document.querySelector('#drawerContent #vaultReader'))closeDrawer();
  else if(document.getElementById('vaultReader'))showAuth('offline');
}
function unlockDiary(screen,online=false){
  const tr=vaultText;
  clearTimeout(vaultTimeout);
  checkVault=null;
  screen.innerHTML=`<section class="glass auth-panel" id="vaultReader">
    <h1>${online?tr('Review offline entries','Offline-Einträge prüfen'):tr('Private diary','Privates Tagebuch')}</h1>
    <button class="small-btn" id="lockVault" type="button">${tr('Lock & exit','Sperren und zurück')}</button>
    <form autocomplete="off"><label>${tr('Offline passphrase, not server password','Offline-Passphrase, nicht das Serverpasswort')}
      <input id="offlinePhrase" class="logger-input" type="password" required autocomplete="off"></label>
      <button class="primary-btn" type="submit">${tr('Unlock copy','Kopie entsperren')}</button>
      <p role="alert"></p></form></section>`;
  const reader=screen.querySelector('#vaultReader'),form=reader.querySelector('form');
  reader.querySelector('#lockVault').onclick=lockDiary;
  const input=form.querySelector('input');
  input.focus();
  form.onsubmit=async event=>{
    event.preventDefault();
    const password=input.value,record=savedDiary();
    input.value='';
    input.disabled=true;
    form.querySelector('button').disabled=true;
    try{
      const live=browserLifetime(300000);
      const data=await readDiary(record,password);
      if(!reader.isConnected)return;
      if(document.hidden||!live()||record!==savedDiary())return lockDiary();
      const active=()=>{
        if(!reader.isConnected)return false;
        if(!document.hidden&&live())return true;
        lockDiary();
        return false;
      };
      const content=document.createElement('div');
      const editor=document.createElement('div');
      content.innerHTML=`<p>${tr('Saved','Gespeichert')}: ${esc(data.saved)}<br>
        ${tr('30 days through','30 Tage bis')} ${esc(data.through)}</p>
        <p>${tr('No live updates. Locks after five minutes or on leaving this tab.','Keine Live-Aktualisierung. Sperre nach fünf Minuten oder beim Tabwechsel.')}</p>
        ${!data.nullableMealAmounts&&data.days.some(day=>day.meals.length)?`<p>${tr(
          'Older copy: missing nutrients may appear as zero and calorie totals may be incomplete.',
          'Ältere Kopie: Fehlende Nährwerte können als null erscheinen und Kaloriensummen unvollständig sein.')}</p>`:''}
        ${data.days.map(day=>`<details><summary>${esc(day.date)} · ${vaultEnergy(day,tr)}</summary>
          <p>${tr('Water','Wasser')}: ${day.water==null?'—':n(day.water)+' ml'}</p>
          ${(data.scope||[]).filter(key=>day[key]!=null).map(field=>`<p class="vault-value">${esc(vaultEntrySummary({field,value:day[field]}))}</p>`).join('')}
          ${Object.values(day.attacks||{}).map(entry=>`<p class="vault-value">${esc(vaultAttackSummary(entry))}</p>`).join('')}
          ${medicationRecords(day.doses).map(({entry,position})=>`<p class="vault-value">${esc([vaultMedicationPosition(position),vaultDoseSummary(entry)].filter(Boolean).join(' · '))}</p>`).join('')}
          ${day.meals.map(meal=>`<h3>${esc(meal.name)}</h3>
            ${meal.items.map(item=>`<p>${esc(item.name)} · ${esc(item.qty)}<br>${vaultAmount(item.kcal)} kcal · ${vaultAmount(item.protein)} g ${tr('protein','Eiweiß')} · ${vaultAmount(item.carbs)} g ${tr('carbs','Kohlenhydrate')} · ${vaultAmount(item.fat)} g ${tr('fat','Fett')}</p>`).join('')}`).join('')}</details>`).join('')}`;
      if(data.generation&&navigator.locks)mountVaultEditor(editor,data,password,record,online,active,online?wireVault:null);
      else editor.textContent=tr('Read only. Save a new copy online in a browser with Web Locks to edit.',
        'Nur Lesen. Zum Bearbeiten online eine neue Kopie in einem Browser mit Web Locks speichern.');
      if(!active())return;
      form.replaceWith(editor,content);
      checkVault=active;
      function watch(){
        if(checkVault!==active)return;
        if(active())vaultTimeout=setTimeout(watch,1000);
        else checkVault=null;
      }
      watch();
    }catch{
      form.querySelector('[role=alert]').textContent=tr('Cannot unlock this copy.','Kopie kann nicht entsperrt werden.');
      input.disabled=false;
      form.querySelector('button').disabled=false;
    }
  };
}
for(const event of ['focus','pageshow','pointerdown','keydown','click','submit']){
  window.addEventListener(event,e=>{
    if(checkVault&&!checkVault()&&e.target.closest?.('#vaultReader')){
      e.preventDefault();
      e.stopImmediatePropagation();
    }
  },true);
}
window.addEventListener('pagehide',lockDiary);
window.addEventListener('storage',e=>{if(!e.key||e.key===vaultKey)lockDiary()});
document.addEventListener('visibilitychange',()=>{if(document.hidden)lockDiary()});
