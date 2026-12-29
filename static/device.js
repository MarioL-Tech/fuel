// Local capability check only. No permissions, account access or telemetry.
function devicePanel(){
  return `<details class="settings-tool device-check">
    <summary>${copy('Device check','Geräteprüfung')}</summary>
    <p>${copy('Local checks only. Camera permission, real scans and offline restarts still require manual testing.',
      'Nur lokale Prüfungen. Kamerafreigabe, echte Scans und Offline-Neustarts müssen separat getestet werden.')}</p>
    <button class="small-btn" id="checkDevice" type="button">${copy('Check this browser','Diesen Browser prüfen')}</button>
    <ul role="status" id="deviceResults"></ul>
  </details>`;
}
function controllingWorker(){
  try{return navigator.serviceWorker?.controller??null}catch{return null}
}
// Cache readers must never fall back to a waiting release.
function activeShellName(){
  return workerShellName(controllingWorker());
}
async function workerShellName(worker){
  if(!worker)return null;
  const {port1,port2}=new MessageChannel();
  let timer;
  try{
    return await new Promise(resolve=>{
      timer=setTimeout(()=>resolve(null),1500);
      port1.onmessage=({data})=>resolve(typeof data==='string'&&/^fuel-v\d+$/.test(data)?data:null);
      worker.postMessage('fuel-shell-version',[port2]);
    });
  }finally{clearTimeout(timer);port1.close()}
}
async function offlineCatalogChecks(){
  // Exercise the same cache-only readers as the unlocked editor, never
  // the signed-in loaders. Do not retain the indexes after the check.
  const [core,market]=await vaultCatalogs();
  return [!!core?.entries.length,!!market?.entries.length];
}
// EAN-8 12345670 with quiet margins. Exercise the preview encoder and
// local reader with generated pixels only, never the active photo.
async function devicePhotoCheck(){
  const modules='00000000000101001100100100110111101010001101010100111010100001000100111001010100000000000';
  const canvas=document.createElement('canvas');
  let active=true,timer;
  async function check(){
    canvas.width=modules.length*4;
    canvas.height=96;
    const ctx=canvas.getContext('2d');
    ctx.fillStyle='white';
    ctx.fillRect(0,0,canvas.width,canvas.height);
    ctx.fillStyle='black';
    for(let i=0;i<modules.length;i++)if(modules[i]==='1')ctx.fillRect(i*4,0,4,canvas.height);
    const jpeg=await visionJpeg(canvas,()=>active);
    if(!active||!jpeg)return false;
    const bytes=Uint8Array.from(atob(jpeg),c=>c.charCodeAt(0));
    const file=new Blob([bytes],{type:'image/jpeg'});
    return await localPhotoCode(file,()=>active)==='12345670';
  }
  try{
    const timeout=new Promise(resolve=>{timer=setTimeout(()=>resolve(false),5000)});
    return await Promise.race([check(),timeout]);
  }finally{
    active=false;
    clearTimeout(timer);
    canvas.width=canvas.height=1;
  }
}
// Match the active worker's shellFile acceptance rules, not just HTTP ok.
function cachedShellResponse(path,response,version){
  return response?.status===200&&!response.redirected&&response.headers.get('X-Fuel-Shell')===version&&
    (path!=='/nutrition-overlay.html'||!!response.headers.get('Content-Security-Policy'));
}
async function cachedGroup(cache,paths,version){
  try{
    const responses=await Promise.all(paths.map(path=>cache.match(path)));
    return paths.every((path,i)=>cachedShellResponse(path,responses[i],version));
  }catch{return false}
}
async function deviceChecks(cacheName){
  let shell=false,icons=false,storage=false,session=false,encryption=false,locking=false;
  let core=false,market=false,photo=false;
  try{
    if(cacheName===undefined)cacheName=await activeShellName();
    if(cacheName&&await caches.has(cacheName)){
      const cache=await caches.open(cacheName);
      const urls=['/nutrition-overlay.html','/manifest.webmanifest','/static/workspace.css',
        ...Array.from(document.querySelectorAll('script[src]'),s=>s.src)];
      shell=await cachedGroup(cache,urls,cacheName);
      icons=await cachedGroup(cache,[
        '/static/icons/icon-192.png','/static/icons/icon-512.png',
        '/static/icons/icon-maskable-512.png','/static/icons/apple-touch-icon.png'
      ],cacheName);
    }
  }catch{}
  function writable(store){
    const key='fuel.probe.'+crypto.randomUUID();
    try{
      store.setItem(key,'1');
      return store.getItem(key)==='1';
    }finally{store.removeItem(key)}
  }
  try{storage=writable(localStorage)}catch{}
  try{session=writable(sessionStorage)}catch{}
  try{
    locking=await navigator.locks.request('fuel.probe.'+crypto.randomUUID(),{ifAvailable:true},lock=>!!lock);
  }catch{}
  try{[core,market]=await offlineCatalogChecks()}catch{}
  try{
    const sample=crypto.randomUUID();
    const record=await sealDiary({check:1},sample);
    encryption=(await readDiary(record,sample)).check===1;
  }catch{}
  try{photo=await devicePhotoCheck()}catch{}
  return [
    [copy('Secure context','Sicherer Kontext'),window.isSecureContext],
    [copy('Cached app and scripts','App und Skripte im Cache'),shell],
    [copy('Local storage','Lokaler Speicher'),storage],
    [copy('Tab storage','Tab-Speicher'),session],
    [copy('Offline encryption','Offline-Verschlüsselung'),encryption],
    [copy('Private edit locking','Sperre für private Änderungen'),locking],
    [copy('Offline food search · Core','Offline-Suche · Basislebensmittel'),core,'catalog'],
    [copy('Offline food search · Austria','Offline-Suche · Österreich'),market,'catalog'],
    [copy('Camera API available','Kamera-API verfügbar'),!!navigator.mediaDevices?.getUserMedia],
    [copy('Photo decoding API','Foto-Dekodierung'),typeof createImageBitmap==='function'],
    [copy('Local JPEG barcode test','Lokaler JPEG-Barcode-Test'),photo,'photo'],
    [copy('Cached installation icons','Installationssymbole im Cache'),icons,'icons']
  ];
}
function wireDeviceCheck(){
  const button=document.getElementById('checkDevice'),list=document.getElementById('deviceResults');
  button.onclick=async()=>{
    if(button.disabled)return;
    button.disabled=true;
    list.textContent=copy('Checking…','Prüfung läuft…');
    try{
      const controller=controllingWorker();
      const currentName=await workerShellName(controller).catch(()=>null);
      const checks=await deviceChecks(currentName);
      let registration;
      try{registration=await navigator.serviceWorker?.getRegistration()}catch{}
      const waiting=registration?.waiting;
      const waitingName=await workerShellName(waiting).catch(()=>null);
      if(!button.isConnected)return;
      if(controller!==controllingWorker()||waiting!==registration?.waiting){
        list.textContent=copy('Worker changed during the check. Run the check again.',
          'Service Worker während der Prüfung gewechselt. Bitte erneut prüfen.');
        return;
      }
      list.innerHTML=checks.map(([name,ok])=>`<li>${esc(name)}: <b>${ok?'OK':copy('Unavailable','Nicht verfügbar')}</b></li>`).join('');
      function version(label,name){
        const row=document.createElement('li');
        row.textContent=label+': '+(name||copy('Unavailable','Nicht verfügbar'));
        list.append(row);
      }
      version(copy('Worker for this window','Service Worker für dieses Fenster'),currentName);
      if(waiting)version(copy('Waiting worker','Wartender Service Worker'),waitingName);
      if(checks.some(([,ok,kind])=>kind==='catalog'&&!ok)){
        const hint=document.createElement('li');
        hint.textContent=copy('Save pending edits first. Reopen online, search without a store filter and check again. Do not clear site data.',
          'Offene Änderungen zuerst sichern. Online neu öffnen, ohne Händlerfilter suchen und erneut prüfen. Keine Websitedaten löschen.');
        list.append(hint);
      }
      if(checks.some(([,ok,kind])=>kind==='photo'&&!ok)){
        const hint=document.createElement('li');
        hint.textContent=copy('The test image could not be read. You can still type barcode digits.',
          'Das Testbild konnte nicht gelesen werden. Barcode-Ziffern können weiterhin eingegeben werden.');
        list.append(hint);
      }
      if(waiting){
        const notice=document.createElement('li');
        const number=name=>Number(name.slice('fuel-v'.length));
        notice.textContent=currentName&&waitingName&&number(waitingName)<number(currentName)?
          copy('A lower version is waiting. Check whether a rollback is intended. Sync pending edits before closing Fuel.',
            'Eine niedrigere Version wartet. Prüfen, ob ein Wechsel zurück beabsichtigt ist. Vor dem Schließen offene Änderungen abgleichen.'):
          copy('Update ready. Sync pending edits before closing every Fuel tab and app window, then reopen.',
            'Update bereit. Ausstehende Änderungen abgleichen, alle Fuel-Tabs und App-Fenster schließen und erneut öffnen.');
        list.append(notice);
      }
    }finally{button.disabled=false}
  };
}
