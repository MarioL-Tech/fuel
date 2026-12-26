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
async function deviceChecks(){
  let shell=false,storage=false,session=false,encryption=false;
  try{
    const cacheName=(await caches.keys()).find(key=>/^fuel-v\d+$/.test(key));
    if(navigator.serviceWorker.controller&&cacheName){
      const cache=await caches.open(cacheName);
      const urls=['/nutrition-overlay.html','/manifest.webmanifest','/static/workspace.css',
        ...Array.from(document.querySelectorAll('script[src]'),s=>s.src)];
      const responses=await Promise.all(urls.map(url=>cache.match(url)));
      shell=responses.every(r=>r?.ok)&&responses[0].headers.has('Content-Security-Policy');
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
    [copy('Private edit locking','Sperre für private Änderungen'),!!navigator.locks?.request],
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
      if(!button.isConnected)return;
      list.innerHTML=checks.map(([name,ok])=>`<li>${esc(name)}: <b>${ok?'OK':copy('Unavailable','Nicht verfügbar')}</b></li>`).join('');
    }finally{button.disabled=false}
  };
}
