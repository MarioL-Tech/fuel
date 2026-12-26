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
// Another version may be installing or waiting. Inspect only the controller.
async function activeShellName(){
  const worker=navigator.serviceWorker?.controller;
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
async function deviceChecks(){
  let shell=false,storage=false,session=false,encryption=false,locking=false;
  let core=false,market=false;
  try{
    const cacheName=await activeShellName();
    if(cacheName&&await caches.has(cacheName)){
      const cache=await caches.open(cacheName);
      const urls=['/nutrition-overlay.html','/manifest.webmanifest','/static/workspace.css',
        ...Array.from(document.querySelectorAll('script[src]'),s=>s.src)];
      const responses=await Promise.all(urls.map(url=>cache.match(url)));
      shell=responses.every(r=>r?.ok&&r.headers.get('X-Fuel-Shell')===cacheName)&&responses[0].headers.has('Content-Security-Policy');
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
    [copy('Photo decoding API','Foto-Dekodierung'),typeof createImageBitmap==='function']
  ];
}
function wireDeviceCheck(){
  const button=document.getElementById('checkDevice'),list=document.getElementById('deviceResults');
  button.onclick=async()=>{
    button.disabled=true;
    list.textContent=copy('Checking…','Prüfung läuft…');
    try{
      const checks=await deviceChecks();
      let registration;
      try{registration=await navigator.serviceWorker?.getRegistration()}catch{}
      if(!button.isConnected)return;
      list.innerHTML=checks.map(([name,ok])=>`<li>${esc(name)}: <b>${ok?'OK':copy('Unavailable','Nicht verfügbar')}</b></li>`).join('');
      if(checks.some(([,ok,kind])=>kind==='catalog'&&!ok)){
        const hint=document.createElement('li');
        hint.textContent=copy('Save pending edits first. Reopen online, search without a store filter and check again. Do not clear site data.',
          'Offene Änderungen zuerst sichern. Online neu öffnen, ohne Händlerfilter suchen und erneut prüfen. Keine Websitedaten löschen.');
        list.append(hint);
      }
      if(registration?.waiting){
        const notice=document.createElement('li');
        notice.textContent=copy('Update ready. Sync pending edits before closing every Fuel tab and app window, then reopen.',
          'Update bereit. Ausstehende Änderungen abgleichen, alle Fuel-Tabs und App-Fenster schließen und erneut öffnen.');
        list.append(notice);
      }
    }finally{button.disabled=false}
  };
}
