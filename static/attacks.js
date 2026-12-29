// Attack IDs are scoped to the start date. Times are local to the recorded zone.
function attackNow(zone,instant=new Date(),seconds=false){
  const parts=new Intl.DateTimeFormat('en-CA',{timeZone:zone,year:'numeric',month:'2-digit',
    day:'2-digit',hour:'2-digit',minute:'2-digit',second:seconds?'2-digit':undefined,hourCycle:'h23'}).formatToParts(instant);
  const get=key=>parts.find(p=>p.type===key).value;
  return get('year').padStart(4,'0')+'-'+get('month')+'-'+get('day')+'T'+get('hour')+':'+get('minute')+
    (seconds?':'+get('second'):'');
}
function attackClock(zone){
  if(typeof zone!=='string'||!zone)return null; // undefined substitutes the device clock
  try{return attackNow(zone)}catch{return null}
}
function attackTimesValid(date,start,end,zone,previous){
  if(end&&end<=date+'T'+start)return false;
  // An unrecognized historical zone permits only the exact displayed times.
  if(attackClock(zone)===null)return !!previous&&previous.timezone===zone&&previous.start===start&&previous.end===end;
  return validAttackTime(date+'T'+start,zone)&&(!end||validAttackTime(end,zone));
}
function validAttackTime(stamp,zone){
  // Try the offsets either side of a daylight-saving transition. A skipped
  // wall minute has no matching instant; a repeated minute may have two.
  if(!/^\d{4}-\d\d-\d\dT\d\d:\d\d$/.test(stamp))return false;
  const wall=Date.parse(stamp+'Z');
  if(!Number.isFinite(wall)||new Date(wall).toISOString().slice(0,16)!==stamp)return false;
  const first=Date.parse('0001-01-01T00:00Z'),last=Date.parse('9999-12-31T23:59:59Z');
  if(wall<first)return false;
  return [-86400000,86400000].some(delta=>{
    // Keep probes away from year zero and year 10000 even after localization.
    // Historical offsets can include seconds. The server checks the exact
    // start of the minute and requires the UTC instant to fit its calendar.
    const sample=Math.max(first+86400000,Math.min(last-86400000,wall+delta));
    const offset=Date.parse(attackNow(zone,new Date(sample),true)+'Z')-sample;
    const instant=wall-offset;
    return instant>=first&&instant<=last&&attackNow(zone,new Date(instant),true)===stamp+':00';
  });
}
function attackHistory(){
  if(DATA?.profile?.chronic_illness!==true)return [];
  return Object.entries(DATA.days).flatMap(([date,day])=>
    Object.entries(day.attacks||{}).map(([key,entry])=>({date,key,entry}))
  ).sort((a,b)=>b.date.localeCompare(a.date)||b.entry.start.localeCompare(a.entry.start));
}
function attackRow({date,key,entry}){
  const end=entry.end?(entry.end.startsWith(date+'T')?entry.end.slice(11):entry.end.replace('T',' ')):copy('Ongoing','Laufend');
  const facts=[entry.timezone,entry.pain===null?null:copy('Pain ','Schmerz ')+entry.pain+'/10',
    entry.aura===true?'Aura':entry.aura===false?copy('No aura','Keine Aura'):null,
    entry.medication?copy('Medication noted','Medikation notiert'):null].filter(Boolean);
  return `<button class="attack-row" type="button" data-attack="${esc(key)}" data-date="${esc(date)}">
    <span><b>${esc(date)} · ${esc(entry.start)} – ${esc(end)}</b><small>${esc(facts.join(' · '))}</small></span>
    <span>${copy('Edit','Ändern')}</span></button>`;
}
function attackPanel(date,summary=false){
  if(DATA?.profile?.chronic_illness!==true)return '';
  const history=attackHistory();
  if(!summary){
    const active=history.filter(a=>a.date<=date&&(!a.entry.end||a.entry.end>date+'T00:00'));
    return `<section class="glass section attacks">
      <div class="section-head"><h2>${copy('Migraine','Migräne')}</h2>
      <button type="button" id="newAttack" class="small-btn" data-attack="" data-date="${esc(date)}">${copy('+ Attack','+ Attacke')}</button></div>
      ${active.map(attackRow).join('')}</section>`;
  }
  const first=new Date(date+'T12:00Z');
  first.setUTCDate(first.getUTCDate()-29);
  const from=first.toISOString().slice(0,10);
  const starts=history.filter(a=>a.date>=from&&a.date<=date);
  const metrics=[[starts.length,copy('Attacks','Attacken')],[new Set(starts.map(a=>a.date)).size,copy('Days with starts','Tage mit Beginn')],
    [starts.filter(a=>a.entry.aura===true).length,copy('With aura','Mit Aura')]];
  return `<section class="glass section attacks attack-summary">
    <div class="eyebrow">${esc(from)} – ${esc(date)}</div>
    <h2>${copy('Migraine · 30 days','Migräne · 30 Tage')}</h2>
    <div class="attack-metrics">${metrics.map(([value,label])=>`<div><b>${value}</b>${label}</div>`).join('')}</div>
    <small>${copy('Counts logged starts only. Missing days are unknown.','Nur erfasste Anfänge. Tage ohne Eintrag sind unbekannt.')}</small>
    ${starts.length?`<details><summary>${copy('View attacks','Attacken anzeigen')}</summary>${starts.map(attackRow).join('')}</details>`:''}
  </section>`;
}
function attackFields(date,now,previous,copy){
  const unknown=copy('Not recorded','Nicht erfasst');
  const locked=now===null?'readonly':'';
  return `
    ${locked?`<p>${copy('Recorded time zone unavailable. Start and end are read-only.',
      'Erfasste Zeitzone nicht verfügbar. Beginn und Ende sind schreibgeschützt.')}</p>`:''}
    <label class="field">${copy('Start time','Beginn')}<input type="time" name="start" ${locked} required value="${esc(previous?.start??(now?.startsWith(date)?now.slice(11):''))}"></label>
    <label class="field">${locked?(previous?.end?copy('End','Ende'):copy('Ongoing','Laufend')):copy('End · leave blank if ongoing','Ende · bei laufender Attacke leer lassen')}<input type="datetime-local" name="end" ${locked} value="${esc(previous?.end||'')}"></label>
    ${locked?'':`<button class="small-btn" id="attackNow" type="button">${copy('Set end to now','Jetzt als Ende setzen')}</button>`}
    <div class="attack-pair">
      <label class="field">${copy('Peak pain','Max. Schmerz')}<select name="pain">
      <option value="">${unknown}</option>${Array.from({length:11},(_,n)=>`<option value="${n}" ${previous?.pain===n?'selected':''}>${n} / 10</option>`).join('')}</select></label>
      <label class="field">Aura<select name="aura"><option value="">${unknown}</option>
        <option value="yes" ${previous?.aura===true?'selected':''}>${copy('Yes','Ja')}</option>
        <option value="no" ${previous?.aura===false?'selected':''}>${copy('No','Nein')}</option></select></label>
    </div>
    <label class="field">${copy('Possible triggers','Mögliche Auslöser')}<textarea name="triggers" rows="2" spellcheck="false"></textarea></label>
    <label class="field">${copy('Medication and time','Medikamente und Uhrzeit')}<textarea name="medication" rows="2" spellcheck="false"></textarea></label>`;
}
function checkAttackNotes(fields,error,tr){
  return checkHealthTextLimits([
    [fields.triggers,tr('Possible triggers','Mögliche Auslöser'),1000],
    [fields.medication,tr('Medication and time','Medikamente und Uhrzeit'),1000]
  ],error,tr);
}
function fillAttackNotes(fields,previous){
  // Setting the value after parsing keeps a leading newline visible.
  fields.triggers.value=previous?.triggers??'';
  fields.medication.value=previous?.medication??'';
}
function attackValues(fields,timezone,previous){
  return {start:fields.start.value,end:fields.end.value||null,timezone,
    pain:fields.pain.value===''?null:Number(fields.pain.value),
    aura:fields.aura.value===''?null:fields.aura.value==='yes',
    triggers:healthFormText(fields.triggers.value,previous?.triggers),
    medication:healthFormText(fields.medication.value,previous?.medication)};
}
function vaultAttackSummary(entry){
  const tr=vaultText;
  return [tr('Migraine','Migräne')+' · '+entry.start+' – '+(entry.end?.replace('T',' ')||tr('Ongoing','Laufend'))+' · '+entry.timezone,
    tr('Peak pain','Max. Schmerz')+': '+(entry.pain??'—')+' · Aura: '+(entry.aura==null?'—':entry.aura?tr('Yes','Ja'):tr('No','Nein')),
    entry.triggers&&tr('Possible triggers: ','Mögliche Auslöser: ')+entry.triggers,
    entry.medication&&tr('Medication and time: ','Medikamente und Uhrzeit: ')+entry.medication].filter(Boolean).join('\n');
}
function wireVaultAttack(form,data,original){
  const f=form.elements,date=f.date.value,tr=vaultText,select=f.attackChoice;
  const editing=original?.field==='attack';
  const records=editing?{[original.value.key]:original.value.entry}:vaultBase(data,date,'attacks')||{};
  select.replaceChildren(new Option(tr('Choose','Auswählen'),''));
  if(!editing)select.add(new Option(tr('New attack','Neue Attacke'),'new'));
  for(const [key,entry] of Object.entries(records)){
    const pending=!editing&&data.pending.some(row=>row.field==='attack'&&row.date===date&&row.value.key===key);
    const option=new Option((pending?tr('Pending · ','Ausstehend · '):'')+vaultAttackSummary(entry).split('\n')[0],key);
    option.disabled=pending;
    select.add(option);
  }
  select.disabled=editing;
  select.value=editing?original.value.key:'';
  select.onchange=()=>{
    const host=form.querySelector('#privateAttack'),previous=records[select.value];
    host.replaceChildren();
    if(!select.value)return;
    const zone=previous?previous.timezone:data.zone,now=attackClock(zone);
    host.innerHTML='<b>'+esc(date)+' · '+esc(zone)+'</b>'+attackFields(date,now,previous,tr)+
      '<p role="alert" id="attackNoteError"></p>';
    fillAttackNotes(f,previous);
    if(now!==null)host.querySelector('#attackNow').onclick=()=>{f.end.value=attackNow(zone)};
  };
  select.onchange();
}
function newVaultAttack(f,data,original){
  const date=f.date.value,editing=original?.field==='attack',choice=f.attackChoice.value;
  const expected=editing?original.expected:vaultBase(data,date,'attacks')?.[choice]??null;
  if(!data.scope?.includes('attack')||(!editing&&!expected&&choice!=='new')||
      (editing&&(date!==original.date||choice!==original.value.key)))throw Error();
  const key=choice==='new'?crypto.randomUUID().replaceAll('-',''):choice;
  const previous=editing?original.value.entry:expected;
  const zone=previous?previous.timezone:data.zone;
  const entry=attackValues(f,zone,previous);
  if(!attackTimesValid(date,entry.start,entry.end,zone,previous))throw Error();
  return {id:crypto.randomUUID().replaceAll('-',''),date,field:'attack',value:{key,entry},expected};
}
function editAttack(date,key){
  if(DATA?.profile?.chronic_illness!==true)return;
  const previous=key?DATA.days[date]?.attacks?.[key]:null;
  if(key&&!previous)return;
  const id=key||Array.from(crypto.getRandomValues(new Uint8Array(16)),b=>b.toString(16).padStart(2,'0')).join('');
  const timezone=previous?previous.timezone:DATA.settings.timezone;
  const now=attackClock(timezone);
  if(!previous&&now===null)return showToast(copy('Diary time zone unavailable. Cannot log an attack.',
    'Tagebuchzeitzone nicht verfügbar. Attacke kann nicht erfasst werden.'));
  const host=document.getElementById('drawerContent');
  const title=previous?copy('Edit attack','Attacke bearbeiten'):copy('Log attack','Attacke erfassen');
  host.innerHTML=`<form id="attackForm">
    <div class="eyebrow">${esc(date)} · ${esc(timezone)}</div>
    <h2>${title}</h2>
    ${attackFields(date,now,previous,copy)}
    <div role="alert" id="attackError"></div>
    <button type="submit" class="logger-add">${copy('Save attack','Attacke speichern')}</button>
    ${previous?`<button type="button" class="small-btn" id="deleteAttack">${copy('Delete attack','Attacke löschen')}</button>`:''}
  </form>`;
  const form=host.querySelector('form'),fields=form.elements,error=host.querySelector('#attackError');
  fillAttackNotes(fields,previous);
  if(now!==null)host.querySelector('#attackNow').onclick=()=>{fields.end.value=attackNow(timezone)};
  let busy=false;
  async function save(entry){
    if(busy)return;
    const epoch=authEpoch;
    busy=true;
    for(const control of fields)control.disabled=true;
    try{
      const answer=await apiPost('/api/diary/attack',{date,expected:previous,value:{key:id,entry}});
      if(epoch!==authEpoch||!form.isConnected)return;
      closeDrawer();
      showToast(answer.queued?queuedMessage():entry?copy('Attack saved','Attacke gespeichert'):copy('Attack deleted','Attacke gelöscht'));
    }catch(err){
      error.textContent=err.diaryChanged?err.message:
        err.status===409?copy('Entry changed. Reload before editing.','Eintrag geändert. Vor dem Bearbeiten neu laden.'):
        copy('Save not confirmed. Check the times and connection.','Speichern nicht bestätigt. Zeiten und Verbindung prüfen.');
    }finally{
      busy=false;
      for(const control of fields)control.disabled=false;
    }
  }
  form.onsubmit=event=>{
    event.preventDefault();
    if(!checkAttackNotes(fields,error,copy))return;
    const start=fields.start.value,end=fields.end.value||null;
    if(end&&end<=date+'T'+start){
      error.textContent=copy('End must be after start.','Das Ende muss nach dem Beginn liegen.');
      return;
    }
    if(!attackTimesValid(date,start,end,timezone,previous)){
      error.textContent=copy('Check the date and local time. This minute is unavailable in the diary calendar or time zone.',
        'Datum und Ortszeit prüfen. Diese Minute ist im Tagebuchkalender oder in der Zeitzone nicht verfügbar.');
      return;
    }
    save(attackValues(fields,timezone,previous));
  };
  if(previous)host.querySelector('#deleteAttack').onclick=()=>{
    if(confirm(copy('Delete this attack? This cannot be undone.','Attacke unwiderruflich löschen?')))save(null);
  };
  document.getElementById('drawerBackdrop').setAttribute('aria-label',title);
  presentDrawer();
}
