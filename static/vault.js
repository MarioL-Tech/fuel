// Opt-in local reading copy, not a server session. Never populate DATA or the outbox.
const vaultKey='fuel.private.v1';
function vaultSnapshot(data,through){
  const cursor=new Date(through+'T12:00Z'),days=[];
  for(let i=0;i<30;i++){
    const date=cursor.toISOString().slice(0,10);
    cursor.setUTCDate(cursor.getUTCDate()-1);
    const day=data.days[date];
    if(!day)continue;
    const meals=(day.meals||[]).map(meal=>({
      name:String(meal.name??''),items:(meal.items||[]).map(item=>({
        name:String(item.name??''),qty:String(item.qty??''),
        kcal:n(item.kcal),protein:n(item.protein),carbs:n(item.carbs),fat:n(item.fat)
      }))
    }));
    if(meals.length||Number.isFinite(day.water))days.push({date,meals,water:day.water??null});
  }
  return {saved:new Date().toISOString(),through,days};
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
async function readDiary(record,password){
  const parts=record.split('.');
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
    <p>${copy('Save a read-only copy of meals and water for the last 30 days in this browser. It stays after sign-out. Use a separate long, unique passphrase. No recovery or automatic refresh.',
      'Mahlzeiten und Wasser der letzten 30 Tage in diesem Browser zum Lesen speichern. Bleibt nach Abmeldung verfügbar. Eigene lange, einmalige Passphrase verwenden. Keine Wiederherstellung oder automatische Aktualisierung.')}</p>
    <form id="vaultForm" autocomplete="off">
      <label>${copy('Offline passphrase · 16+ characters','Offline-Passphrase · mind. 16 Zeichen')}<input class="logger-input" name="phrase" type="password" minlength="16" required autocomplete="new-password"></label>
      <label>${copy('Repeat passphrase','Passphrase wiederholen')}<input class="logger-input" name="repeat" type="password" minlength="16" required autocomplete="new-password"></label>
      <button class="small-btn" type="submit">${copy('Save encrypted copy','Verschlüsselte Kopie speichern')}</button>
      <button class="small-btn" id="removeVault" type="button" ${savedDiary()?'':'hidden'}>${copy('Delete local copy','Lokale Kopie löschen')}</button>
      <div role="status"></div>
    </form></details>`;
}
function wireVault(){
  const form=document.getElementById('vaultForm'),remove=form.querySelector('#removeVault');
  const status=form.querySelector('[role=status]');
  remove.onclick=()=>{
    if(!confirm(copy('Delete the encrypted offline copy?','Verschlüsselte Offline-Kopie löschen?')))return;
    try{
      localStorage.removeItem(vaultKey);
      remove.hidden=true;
      form.reset();
      status.textContent=copy('Local copy deleted.','Lokale Kopie gelöscht.');
    }catch{status.textContent=copy('Deletion failed. Clear browser site data.','Löschen fehlgeschlagen. Websitedaten löschen.')}
  };
  form.onsubmit=async event=>{
    event.preventDefault();
    const password=form.elements.phrase.value,epoch=authEpoch,prior=savedDiary();
    if(password.trim().length<16||password!==form.elements.repeat.value){
      status.textContent=copy('Enter matching passphrases of at least 16 characters.','Identische Passphrasen mit mindestens 16 Zeichen eingeben.');
      return;
    }
    form.reset();
    if(prior&&!confirm(copy('Replace the existing local copy?','Vorhandene lokale Kopie ersetzen?')))return;
    if(outbox.length){status.textContent=copy('Sync pending edits first.','Zuerst offene Änderungen abgleichen.');return}
    for(const input of form.elements)input.disabled=true;
    try{
      await writeQueue;
      if(epoch!==authEpoch||!form.isConnected||outbox.length)return;
      const snapshot=vaultSnapshot(DATA,todayKey());
      if(!snapshot.days.length){status.textContent=copy('No meals or water in the last 30 days.','Keine Mahlzeiten oder Wasser in den letzten 30 Tagen.');return}
      if(!navigator.serviceWorker?.controller||!await caches.match('/nutrition-overlay.html'))throw Error();
      const sealed=await sealDiary(snapshot,password);
      if(!form.isConnected||epoch!==authEpoch)return;
      if(savedDiary()!==prior)throw Error();
      localStorage.setItem(vaultKey,sealed);
      remove.hidden=false;
      status.textContent=copy('Offline copy saved.','Offline-Kopie gespeichert.');
    }catch{
      status.textContent=copy('Not saved. Check secure context, cached app and storage space.','Nicht gespeichert. Sichere Verbindung, App-Cache und Speicherplatz prüfen.');
    }finally{for(const input of form.elements)input.disabled=false}
  };
}
function vaultText(en,de){return authLanguage==='de'?de:en}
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
let vaultTimeout;
function lockDiary(){
  clearTimeout(vaultTimeout);
  if(document.getElementById('vaultReader'))showAuth('offline');
}
function unlockDiary(screen){
  const tr=vaultText;
  screen.innerHTML=`<section class="glass auth-panel" id="vaultReader">
    <h1>${tr('Offline · read only','Offline · nur Lesen')}</h1>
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
      const data=await readDiary(record,password);
      if(!reader.isConnected)return;
      if(document.hidden||record!==savedDiary())return lockDiary();
      const content=document.createElement('div');
      content.innerHTML=`<p>${tr('Saved','Gespeichert')}: ${esc(data.saved)}<br>
        ${tr('30 days through','30 Tage bis')} ${esc(data.through)}</p>
        <p>${tr('No live updates. Locks after five minutes or on leaving this tab.','Keine Live-Aktualisierung. Sperre nach fünf Minuten oder beim Tabwechsel.')}</p>
        ${data.days.map(day=>`<details><summary>${esc(day.date)} · ${day.meals.length?n(dayTotals(day).kcal).toFixed(0)+' kcal':tr('Water only','Nur Wasser')}</summary>
          <p>${tr('Water','Wasser')}: ${day.water==null?'—':n(day.water)+' ml'}</p>
          ${day.meals.map(meal=>`<h3>${esc(meal.name)}</h3>
            ${meal.items.map(item=>`<p>${esc(item.name)} · ${esc(item.qty)}<br>${n(item.kcal)} kcal · ${n(item.protein)} g ${tr('protein','Eiweiß')} · ${n(item.carbs)} g ${tr('carbs','Kohlenhydrate')} · ${n(item.fat)} g ${tr('fat','Fett')}</p>`).join('')}`).join('')}</details>`).join('')}`;
      form.replaceWith(content);
      vaultTimeout=setTimeout(lockDiary,300000);
    }catch{
      form.querySelector('[role=alert]').textContent=tr('Cannot unlock this copy.','Kopie kann nicht entsperrt werden.');
      input.disabled=false;
      form.querySelector('button').disabled=false;
    }
  };
}
window.addEventListener('pagehide',lockDiary);
window.addEventListener('storage',e=>{if(!e.key||e.key===vaultKey)lockDiary()});
document.addEventListener('visibilitychange',()=>{if(document.hidden)lockDiary()});
