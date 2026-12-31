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
// Compare the measurement only. Bridge supplies no sleep quality or source identity.
function bridgeChoice(key,incoming,day,expectedTargets){
  const weight=key==='weight',sleep=key==='sleep';
  const name=weight?copy('Weight','Gewicht'):sleep?copy('Sleep duration','Schlafdauer'):copy('Steps','Schritte');
  const display=value=>weight?weightReading(value)+' kg':sleep?sleepDuration(value):String(value);
  const value=sleep?incoming.minutes:incoming;
  const locked=key in day;
  let note='';
  if(locked){
    const saved=sleep?day.sleep?.minutes:day[key];
    const usable=weight?Number.isFinite(saved)&&saved>0:
      Number.isInteger(saved)&&saved>=0&&saved<=(sleep?1440:1000000);
    note=!usable?copy('Already logged · cannot compare','Bereits erfasst · kein Vergleich möglich'):
      saved===value?copy('Same value in diary','Gleicher Wert im Tagebuch'):
      copy('Different · diary: ','Abweichend · Tagebuch: ')+display(saved);
  }
  const review=weight&&!locked;
  const disabled=locked||(review&&!expectedTargets);
  return `<label><input type="checkbox" value="${key}" ${disabled?'disabled':''} ${review?'aria-describedby="bridgeGoals"':''}>
    <span>${esc(name)} · ${copy('File','Datei')}: ${esc(display(value))}
    ${note?`<br><strong>${esc(note)}</strong>`:''}</span></label>
    ${review?`<p id="bridgeGoals">${esc(bridgeWeightNotice(expectedTargets))}</p>`:''}`;
}
function bridgeWeightTargets(){
  const targets=profileTargets(DATA.targets||{});
  return Object.values(targets).every(value=>Number.isFinite(value)||
    typeof value==='string'&&value.trim()&&Number.isFinite(Number(value)))?targets:null;
}
function bridgeWeightNotice(targets){
  if(!targets)return copy('Weight import unavailable. Reload to check your targets.',
    'Gewichtsimport nicht verfügbar. Neu laden und Ziele prüfen.');
  return copy('Importing weight can replace these targets, including manual edits:',
    'Der Gewichtsimport kann diese Ziele ersetzen, auch manuelle Änderungen:')+' '+
    profileTargetValues(targets)+' '+copy('Fuel uses the weight from the most recent day with a reading, even when importing an older day.',
      'Für die Berechnung zählt das Gewicht vom neuesten Tag mit Gewichtseintrag, auch beim Import eines älteren Tages.');
}
// A queued write can refresh DATA while leaving this review on screen.
// Check only selected fields. Never silently drop one from an import.
function checkBridgeSelection({date,values,timezone,expectedTargets}){
  if(!values)return; // Step removal uses its own expected count.
  let reason;
  if(timezone!==DATA.settings.timezone){
    reason=copy('Diary time zone changed.','Tagebuch-Zeitzone geändert.');
  }else if('sleep' in values&&DATA.profile?.chronic_illness!==true){
    reason=copy('Sleep logging is disabled.','Schlaferfassung deaktiviert.');
  }else if(Object.keys(values).some(key=>key in (DATA.days[date]||{}))){
    reason=copy('A selected measurement is already in the diary.',
      'Ein ausgewählter Messwert ist bereits im Tagebuch.');
  }else if('weight' in values&&(!expectedTargets||!sameSavedRecord(expectedTargets,bridgeWeightTargets()))){
    reason=copy('Nutrition targets changed or unavailable.','Nährstoffziele geändert oder nicht verfügbar.');
  }
  if(reason)throw Object.assign(new Error(reason),{bridgeStopped:true});
}
// A successful HTTP exchange alone doesn't confirm the reviewed change.
// Check the returned day before replacing the tab's last loaded diary.
function bridgeChangeConfirmed(response,body,{date,timezone,values,removeSteps}){
  if(response.status!==200||response.redirected||!body||Object.hasOwn(body,'error'))return false;
  const data=body.data,day=data?.days?.[date];
  if(!day||typeof day!=='object'||Array.isArray(day)||!data.settings?.timezone)return false;
  if(removeSteps!==undefined)return !Object.hasOwn(day,'steps');
  return data.settings.timezone===timezone&&Object.entries(values).every(([key,value])=>
    Object.hasOwn(day,key)&&sameSavedRecord(day[key],value));
}
function bridgeImportError(date,error){
  // Distinguish a local stop from a server refusal or an uncertain result.
  let message;
  if(error.bridgeStopped){
    message=error.message+' '+copy('No measurements sent this time. Reload and review the file again.',
      'Keine Messwerte gesendet. Neu laden und Datei erneut prüfen.');
  }else if(error.status===409&&error.message==='diary changed'){
    message=copy('Diary changed or not verified. Nothing imported. Reload and check the diary.',
      'Tagebuch geändert oder nicht bestätigt. Nichts importiert. Neu laden und Tagebuch prüfen.');
  }else if(error.status===409&&error.message==='diary time zone changed'){
    message=copy('Diary time zone changed. Nothing imported. Reload Fuel and check the date.',
      'Tagebuch-Zeitzone geändert. Nichts importiert. Fuel neu laden und Datum prüfen.');
  }else if(error.status===409&&error.message==='targets changed'){
    message=copy('Nutrition targets changed. Nothing imported this time. Reload and review the targets before importing weight.',
      'Die Ziele haben sich geändert. Diesmal nichts importiert. Neu laden und vor dem Gewichtsimport die Ziele prüfen.');
  }else if(error.status===409&&error.message==='measurement already present'){
    message=copy('A selected measurement is already in the diary. Nothing imported this time. Reload, reopen the file and select only missing measurements.',
      'Ein ausgewählter Messwert ist bereits im Tagebuch. Diesmal nichts importiert. Neu laden, Datei erneut öffnen und nur fehlende Messwerte auswählen.');
  }else if(error.status===403&&error.message==='sleep disabled'){
    message=copy('Sleep logging is disabled. Nothing imported this time. Reload and review the other measurements.',
      'Schlaferfassung deaktiviert. Diesmal nichts importiert. Neu laden und andere Messwerte prüfen.');
  }else{
    message=copy('Import not confirmed. Reload and check the date before retrying.',
      'Import nicht bestätigt. Neu laden und Tag vor erneutem Versuch prüfen.');
  }
  return date+' · '+message;
}
// Python's ISO offsets can include seconds, which Date.parse does not support.
function bridgeInstant(value){
  const stamp=/^(\d{4}-\d\d-\d\d)T(?:[01]\d|2[0-3]):[0-5]\d:[0-5]\d([+-])([01]\d|2[0-3]):([0-5]\d)(?::([0-5]\d))?$/;
  const parts=typeof value==='string'&&stamp.exec(value);
  if(!parts||!validDiaryDate(parts[1]))throw Error();
  const offset=Number(parts[3])*3600+Number(parts[4])*60+Number(parts[5]||0);
  return Date.parse(value.slice(0,19)+'Z')-(parts[2]==='+'?offset:-offset)*1000;
}
// A clock can agree at 01:00 even when only one side skipped midnight.
// Check which day the browser shows immediately before each boundary too.
function bridgeWindowText(body,date,timezone){
  if(body?.date!==date||body.timezone!==timezone||Object.hasOwn(body,'error'))throw Error();
  const {start,end}=body;
  const first=bridgeInstant(start),until=bridgeInstant(end);
  // The next civil date can be skipped entirely (Apia, December 2011).
  if(start.slice(0,10)!==date||!(first<until)||
     ![offsetDateKey(date,1),offsetDateKey(date,2)].includes(end.slice(0,10)))throw Error();
  const lines=[copy('Server day starts: ','Tagesbeginn laut Server: ')+start,
    copy('Until (exclusive): ','Bis (exklusiv): ')+end];
  const local=instant=>attackNow(timezone,new Date(instant),true);
  if(attackClock(timezone)===null){
    lines.push(copy('Browser comparison unavailable.','Browservergleich nicht verfügbar.'));
  }else if(local(first)!==start.slice(0,19)||local(until)!==end.slice(0,19)||
           local(first-1000).slice(0,10)===date||local(until-1000).slice(0,10)!==date){
    lines.push(copy('Browser and server clocks differ at a boundary. Check time zone updates before importing.',
      'Browser und Server zeigen an einer Tagesgrenze verschiedene Uhrzeiten. Vor dem Import Zeitzonen-Updates prüfen.'));
  }
  lines.push(copy('Compare both times and offsets with Bridge. If unsure, do not import.',
    'Beide Uhrzeiten und UTC-Abstände mit Bridge vergleichen. Im Zweifel nicht importieren.'));
  return lines.join('\n');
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
      const expectedTargets='weight' in values&&!('weight' in day)?bridgeWeightTargets():null;
      host.innerHTML=`<h3>${esc(date)}</h3>
        <p>${copy('Diary time zone','Tagebuch-Zeitzone')}: <b>${esc(timezone)}</b></p>
        <p>${copy('Check the date against the phone preview. The file has no time zone. Fuel will not convert the date.',
          'Datum mit der Vorschau am Handy vergleichen. Die Datei enthält keine Zeitzone. Fuel rechnet das Datum nicht um.')}</p>
        <button type="button" class="small-btn" data-window aria-describedby="dayCheckHint">${copy('Check server day','Servertag prüfen')}</button>
        <small id="dayCheckHint">${copy('Sends the date, not the measurements.','Sendet das Datum, keine Messwerte.')}</small>
        <p data-window-result></p>
        ${hasSleep&&!values.sleep?`<p>${copy('Sleep disabled · omitted','Schlaf deaktiviert · ausgelassen')}</p>`:''}
        ${Object.keys(values).some(key=>key in day)?`<p>${copy('Compared with the loaded diary. Existing entries stay unchanged.',
          'Vergleich mit dem geladenen Tagebuch. Bestehende Einträge bleiben unverändert.')}</p>`:''}
        ${Object.keys(values).map(key=>bridgeChoice(key,values[key],day,expectedTargets)).join('')}
        ${'steps' in values?`<p>${copy('Steps do not affect calories.','Schritte ändern keine Kalorienziele.')}</p>`:''}
        <button type="button" class="small-btn" data-import disabled>${copy('Import selected','Auswahl importieren')}</button>
        <p role="alert"></p>`;
      const button=host.querySelector('[data-import]'),chosen=()=>Array.from(host.querySelectorAll('input:checked:enabled'));
      const check=host.querySelector('[data-window]'),result=host.querySelector('[data-window-result]');
      host.onchange=()=>button.disabled=check.disabled||!chosen().length;
      check.onclick=async()=>{
        const active=()=>currentReview()&&check.isConnected&&!file.disabled;
        const matches=()=>matchesLoadedDiary({generation:reviewedDiary})&&DATA.settings.timezone===timezone;
        if(!active()||check.disabled)return;
        check.disabled=button.disabled=true;
        result.textContent=copy('Checking…','Prüfung läuft…');
        try{
          if(!matches())throw Error();
          const preflight=await syncPost({start:true},epoch);
          if(!active())return;
          if(!matches()||!verifiedDiaryStart(preflight))throw Error();
          const {res,body}=await diaryRequest('/api/diary/connect-window',{date,generation:reviewedDiary},epoch);
          if(!active())return;
          if(!matches()||res.status!==200||res.redirected)throw Error();
          result.textContent=bridgeWindowText(body,date,timezone);
        }catch{
          if(active())result.textContent=copy('Server day not verified. Reload and check the date and zone.',
            'Servertag nicht bestätigt. Neu laden und Datum und Zeitzone prüfen.');
        }finally{
          if(active()){check.disabled=false;host.onchange()}
        }
      };
      button.onclick=async()=>{
        if(!currentReview()||file.disabled||check.disabled||!button.isConnected||!chosen().length)return;
        const selected=Object.fromEntries(chosen().map(box=>[box.value,values[box.value]]));
        host.inert=file.disabled=true;
        try{
          await apiPost('/api/diary/connect',{date,values:selected,timezone,generation:reviewedDiary,
            ...('weight' in selected?{expectedTargets}:{})});
          showToast(copy('Imported · ','Importiert · ')+date);
        }catch(error){
          if(currentReview())host.textContent=bridgeImportError(date,error);
        }finally{host.inert=file.disabled=false}
      };
    }catch{
      if(currentReview())host.textContent=invalid;
    }
  };
}
function stepHistory(end){
  const cursor=new Date(end+'T12:00Z'),rows=[];
  for(let i=0;i<30;i++){
    const date=cursor.toISOString().slice(0,10),steps=DATA.days[date]?.steps;
    if(Number.isInteger(steps)&&steps>=0&&steps<=1000000)rows.push({date,steps});
    cursor.setUTCDate(cursor.getUTCDate()-1);
  }
  return rows;
}
function stepsPanel(date){
  const rows=stepHistory(date);
  if(!rows.length)return '';
  const selected=rows[0].date===date;
  const mean=rows.reduce((total,row)=>total+row.steps,0)/rows.length;
  const label=copy('Steps','Schritte');
  return `<section class="glass section checkin connect-tool step-history"><div class="section-head">
    <h2 id="stepsHeading" tabindex="-1">${label} · ${selected?fmt(rows[0].steps):'—'}</h2>
    ${selected?`<button class="small-btn" type="button" id="removeSteps">${copy('Delete','Löschen')}</button>`:''}</div>
    <small>Health Connect · ${esc(date)}</small>
    <p><b>${fmt(mean,1)}</b> · ${copy('Average per recorded day','Durchschnitt pro erfasstem Tag')} (${rows.length}/30)</p>
    <small>${copy('Missing days are excluded. Recorded zeros count.','Fehlende Tage zählen nicht. Erfasste Nullwerte zählen mit.')}</small>
    <details><summary>${copy('Recorded days','Erfasste Tage')}</summary>
      ${rows.map(row=>`<button class="attack-row" type="button" data-steps-date="${esc(row.date)}"
        ${row.date===date?'disabled aria-current="date"':''}>
        <span><b>${esc(row.date)}</b><small>${fmt(row.steps)} ${label}</small></span>
        <span>${row.date===date?copy('Selected','Ausgewählt'):copy('View day','Tag ansehen')}</span></button>`).join('')}
    </details></section>`;
}
function mountSteps(host,date){
  const count=DATA.days[date]?.steps,reviewedDiary=loadedGeneration;
  host.querySelectorAll('[data-steps-date]').forEach(button=>button.onclick=()=>{
    if(!button.isConnected||button.disabled)return;
    current=button.dataset.stepsDate;
    render();
    const heading=document.getElementById('stepsHeading');
    heading?.focus({preventScroll:true});
    heading?.scrollIntoView({block:'center'});
  });
  host.querySelector('#removeSteps')?.addEventListener('click',async()=>{
    if(!confirm(date+' · '+fmt(count)+'\n'+copy('Remove steps from Fuel only?','Schritte nur aus Fuel löschen?')))return;
    try{await apiPost('/api/diary/connect',{date,removeSteps:count,generation:reviewedDiary})}
    catch{showToast(copy('Reload and verify steps','Neu laden und Schritte prüfen'))}
  });
}
