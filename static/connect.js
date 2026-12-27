// Files are untrusted. Only reviewed, normalized measurements leave this tab.
function connectPanel(){
  return `<details class="settings-tool connect-tool"><summary>Android · Health Connect</summary>
    <p>${copy('Choose one local JSON file from Fuel Bridge. Review before sending. Existing entries are protected. Delete the unencrypted file after use.',
      'Lokale JSON-Datei von Fuel Bridge wählen. Vor dem Senden prüfen. Bestehende Einträge bleiben erhalten. Unverschlüsselte Datei danach löschen.')}</p>
    <label>${copy('Review a day','Tag prüfen')}<input type="file" id="connectFile" accept=".json,application/json"></label>
    <div id="connectReview" aria-live="polite"></div></details>`;
}
function connectDay(record){
  const valid=n=>Number.isInteger(n)&&n>0;
  if(!record||record.format!=='fuel.day.1'||typeof record.date!=='string'||
     !/^\d{4}-\d\d-\d\d$/.test(record.date)||!Number(record.date.slice(0,4))||
     new Date(record.date+'T12:00Z').toISOString().slice(0,10)!==record.date||
     Object.keys(record).some(k=>!['format','date','weight','steps','minutes'].includes(k)))throw Error();
  const values={};
  if('weight' in record){
    if(!Number.isFinite(record.weight)||record.weight<=0||record.weight>1000)throw Error();
    values.weight=record.weight;
  }
  if('steps' in record){
    if(!Number.isInteger(record.steps)||record.steps<0||record.steps>1000000)throw Error();
    values.steps=record.steps;
  }
  if('minutes' in record){
    if(!valid(record.minutes)||record.minutes>1440)throw Error();
    if(DATA?.profile?.chronic_illness===true)values.sleep={minutes:record.minutes,quality:null};
  }
  return {date:record.date,values};
}
function parseBridgeFile(raw){
  const record=JSON.parse(raw);
  const day=connectDay(record);
  // fuel.day.1 is flat. After validating the decoded values, no permitted
  // key or string value contains a comma or colon. A repeated member (even
  // with an escaped key) adds a field that JSON.parse silently discarded.
  const members=raw.trim().slice(1,-1).split(',');
  if(members.length!==Object.keys(record).length||members.length<3)throw Error();
  for(const member of members){
    const [key,token]=member.split(':');
    // Test the token, not just the rounded JS number. Bridge writes counts
    // as unsigned decimal integers, never fractions or exponents.
    if(['steps','minutes'].includes(JSON.parse(key))&&!/^\d+$/.test(token.trim()))throw Error();
  }
  return {...day,hasSleep:'minutes' in record};
}
function wireConnect(){
  const file=document.getElementById('connectFile'),host=document.getElementById('connectReview');
  if(!file)return;
  let revision=0;
  file.onchange=async()=>{
    if(file.disabled)return;
    const source=file.files[0],ticket=++revision,epoch=authEpoch,reviewedDiary=loadedGeneration;
    const currentReview=()=>ticket===revision&&epoch===authEpoch&&host.isConnected;
    file.value='';
    host.onchange=null;
    host.replaceChildren();
    if(!source)return;
    const invalid=copy('Invalid Fuel Bridge file.','Ungültige Fuel-Bridge-Datei.');
    if(source.size>1024){host.textContent=invalid;return}
    host.textContent=copy('Reading file…','Datei wird gelesen…');
    let raw;
    try{
      raw=await source.text();
    }catch{
      if(currentReview())host.textContent=copy('Cannot read this file. Select it again.',
        'Datei nicht lesbar. Bitte erneut auswählen.');
      return;
    }
    if(!currentReview())return;
    try{
      const {date,values,hasSleep}=parseBridgeFile(raw);
      const timezone=DATA.settings.timezone;
      if(!timezone){
        host.textContent=copy('Diary time zone unavailable. Reload Fuel.',
          'Tagebuch-Zeitzone nicht verfügbar. Fuel neu laden.');
        return;
      }
      const day=DATA.days[date]||{};
      const labels={weight:copy('Weight','Gewicht')+' · '+values.weight+' kg',
        steps:copy('Steps','Schritte')+' · '+values.steps,
        sleep:sleepLabel()+' · '+sleepDuration(values.sleep?.minutes||0)};
      host.innerHTML=`<h3>${esc(date)}</h3>
        <p>${copy('Diary time zone','Tagebuch-Zeitzone')}: <b>${esc(timezone)}</b></p>
        <p>${copy('Check the date against the phone preview. The file has no time zone. Fuel will not convert the date.',
          'Datum mit der Vorschau am Handy vergleichen. Die Datei enthält keine Zeitzone. Fuel rechnet das Datum nicht um.')}</p>
        ${hasSleep&&!values.sleep?`<p>${copy('Sleep disabled · omitted','Schlaf deaktiviert · ausgelassen')}</p>`:''}
        ${Object.keys(values).map(key=>`<label><input type="checkbox" value="${key}" ${key in day?'disabled':''}>
          ${esc(labels[key])} ${key in day?copy('(already logged)','(bereits erfasst)'):''}</label>`).join('')}
        ${values.weight?`<p>${copy('Weight may recalculate targets. Steps do not affect calories.',
          'Gewicht kann Ziele neu berechnen. Schritte ändern keine Kalorienziele.')}</p>`:''}
        <button type="button" class="small-btn" disabled>${copy('Import selected','Auswahl importieren')}</button>
        <p role="alert"></p>`;
      const button=host.querySelector('button'),chosen=()=>Array.from(host.querySelectorAll('input:checked:enabled'));
      host.onchange=()=>button.disabled=!chosen().length;
      button.onclick=async()=>{
        if(!currentReview()||file.disabled||!button.isConnected||!chosen().length)return;
        const selected=Object.fromEntries(chosen().map(box=>[box.value,values[box.value]]));
        host.inert=file.disabled=true;
        try{
          await apiPost('/api/diary/connect',{date,values:selected,timezone,generation:reviewedDiary});
          showToast(copy('Imported · ','Importiert · ')+date);
        }catch(error){
          if(currentReview())host.textContent=error.status===409&&error.message==='diary changed'
            ?copy('Diary changed or not verified. Nothing imported. Reload and check the diary.',
              'Tagebuch geändert oder nicht bestätigt. Nichts importiert. Neu laden und Tagebuch prüfen.')
            :error.status===409&&error.message==='diary time zone changed'
            ?copy('Diary time zone changed. Nothing imported. Reload Fuel and check the date.',
              'Tagebuch-Zeitzone geändert. Nichts importiert. Fuel neu laden und Datum prüfen.')
            :copy('Import not confirmed. Reload and check the date before retrying.',
              'Import nicht bestätigt. Neu laden und Tag vor erneutem Versuch prüfen.');
        }finally{host.inert=file.disabled=false}
      };
    }catch{
      if(currentReview())host.textContent=invalid;
    }
  };
}
function stepsPanel(date){
  const count=DATA.days[date]?.steps;
  if(!Number.isInteger(count))return '';
  return `<section class="glass section checkin connect-tool"><div class="section-head">
    <h2>${copy('Steps','Schritte')} · ${count}</h2>
    <button class="small-btn" type="button" id="removeSteps">${copy('Delete','Löschen')}</button></div>
    <small>Health Connect · ${esc(date)}</small></section>`;
}
function mountSteps(host,date){
  const count=DATA.days[date]?.steps,reviewedDiary=loadedGeneration;
  host.querySelector('#removeSteps')?.addEventListener('click',async()=>{
    if(!confirm(copy('Remove steps from Fuel only?','Schritte nur aus Fuel löschen?')))return;
    try{await apiPost('/api/diary/connect',{date,removeSteps:count,generation:reviewedDiary})}
    catch{showToast(copy('Reload and verify steps','Neu laden und Schritte prüfen'))}
  });
}
