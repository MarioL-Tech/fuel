// Direct health writes return the diary, not a replay receipt. Check the
// selected record before accepting the response as the new local diary.
function healthChangeConfirmed(response,body,field,{date,value}){
  const record=x=>x!==null&&typeof x==='object'&&!Array.isArray(x);
  const data=body?.data,day=data?.days?.[date];
  if(response.status!==200||response.redirected||!record(body)||Object.hasOwn(body,'error')||
     data?.updated!==date||data.profile?.chronic_illness!==true||!record(day))return false;
  const keyed=field==='attack'||field==='dose';
  const collection=keyed?field+'s':null;
  const entries=keyed?day[collection]:day;
  const key=keyed?value.key:field,wanted=keyed?value.entry:value;
  if(keyed&&!Object.hasOwn(day,collection))return wanted===null;
  if(!record(entries))return false;
  return wanted===null?!Object.hasOwn(entries,key):
    Object.hasOwn(entries,key)&&sameSavedRecord(entries[key],wanted);
}
function healthUnconfirmed(){
  return copy('Change not confirmed. Copy any edits, reload and check this date before trying again.',
    'Änderung nicht bestätigt. Eingaben kopieren, neu laden und diesen Tag vor einem neuen Versuch prüfen.');
}
// Textareas expose CR and CRLF as LF even without a user edit. Preserve
// untouched notes and the exact names/doses used in medication groups.
function healthFormText(value,saved){
  return saved!=null&&(value===saved||value===saved.replace(/\r\n?/g,'\n'))?saved:value.trim();
}

// HTML maxlength clips UTF-16 input before review. Count code points
// like the server, excluding outer whitespace on edited text.
function checkHealthTextLimits(limits,error,tr){
  error.textContent='';
  for(const [field,label,limit] of limits){
    if(!field||field.value.length<=limit)continue;
    let length=0;
    for(const character of field.value.trim()){
      if(++length<=limit)continue;
      error.textContent=label+' · '+tr(
        'Not saved. Shorten to '+limit+' characters or fewer.',
        'Nicht gespeichert. Auf höchstens '+limit+' Zeichen kürzen.');
      field.focus();
      return false;
    }
  }
  return true;
}

// Self-reported daily values are separate from symptom flags and calorie goals.
function ratingNames(){
  return {energy:copy('Energy','Energie'),fatigue:copy('Fatigue','Erschöpfung'),exertion:copy('Exertion','Belastung')};
}
function pemLabels(){
  return {yes:copy('Yes','Ja'),no:copy('No','Nein'),unsure:copy('Unsure','Unsicher')};
}
function checkInPanel(date){
  if(DATA?.profile?.chronic_illness!==true)return '';
  const row=DATA.days[date]?.wellbeing;
  const ratings=Object.entries(ratingNames()).map(([key,label])=>
    `<div><b>${esc(row?.[key]??'—')}</b>${label}</div>`).join('');
  return `<section class="glass section checkin">
    <div class="section-head"><h2>${copy('Energy & PEM','Energie & PEM')}</h2>
      <button type="button" class="small-btn" id="editCheckIn">${row?copy('Edit','Ändern'):copy('Check in','Eintragen')}</button></div>
    ${row?`<div class="attack-metrics">${ratings}</div><small>PEM · ${esc(pemLabels()[row.pem]??'—')}</small>`:''}
  </section>`;
}
function editCheckIn(date){
  if(DATA?.profile?.chronic_illness!==true)return;
  const expected=DATA.days[date]?.wellbeing??null;
  const title=copy('Energy & PEM','Energie & PEM'),unknown=copy('Not recorded','Nicht erfasst');
  const host=document.getElementById('drawerContent');
  const choices=(options,value)=>`<option value="">${unknown}</option>`+
    Object.entries(options).map(([id,label])=>`<option value="${id}" ${String(value)===id?'selected':''}>${label}</option>`).join('');
  const scale=Array.from({length:11},(_,i)=>String(i));
  host.innerHTML=`<form id="checkInForm">
    <div class="eyebrow">${esc(date)}</div><h2>${title}</h2>
    <p>${copy('Rate each separately: 0 = none, 10 = highest. Skip anything you didn’t track.',
      'Einzeln bewerten: 0 = keine, 10 = maximal. Nicht erfasste Werte frei lassen.')}</p>
    ${Object.entries(ratingNames()).map(([key,label])=>`<label class="rating-field">${label}
      <select name="${key}">${choices(scale,expected?.[key])}</select></label>`).join('')}
    <label class="field">${copy('PEM · symptom worsening after exertion, sometimes delayed',
      'PEM · Verschlechterung nach Belastung, teils verzögert')}
      <select name="pem">${choices(pemLabels(),expected?.pem)}</select></label>
    <div role="alert" id="checkInError"></div>
    <button class="logger-add" type="submit">${copy('Save check-in','Eintrag speichern')}</button>
    ${expected?`<button class="small-btn" type="button" id="clearCheckIn">${copy('Delete check-in','Eintrag löschen')}</button>`:''}
  </form>`;
  const form=host.querySelector('form'),fields=form.elements,error=host.querySelector('#checkInError');
  async function save(value){
    const epoch=authEpoch;
    if(fields.energy.disabled)return;
    for(const input of fields)input.disabled=true;
    try{
      const answer=await apiPost('/api/diary/wellbeing',{date,value,expected});
      if(epoch!==authEpoch||!form.isConnected)return;
      closeDrawer();
      showToast(answer.queued?queuedMessage():value?copy('Check-in saved','Eintrag gespeichert'):copy('Check-in deleted','Eintrag gelöscht'));
    }catch(err){
      error.textContent=err.diaryChanged?err.message:
        err.status===409?copy('Check-in changed. Reload before editing.','Eintrag geändert. Vor dem Bearbeiten neu laden.'):
        healthUnconfirmed();
    }finally{
      for(const input of fields)input.disabled=false;
    }
  }
  form.onsubmit=event=>{
    event.preventDefault();
    const value={pem:fields.pem.value||null};
    for(const key of Object.keys(ratingNames())){
      value[key]=fields[key].value===''?null:Number(fields[key].value);
    }
    if(Object.values(value).every(v=>v===null)){
      error.textContent=copy('Choose at least one value.','Mindestens einen Wert auswählen.');
      return;
    }
    save(value);
  };
  if(expected)host.querySelector('#clearCheckIn').onclick=()=>{
    if(confirm(copy('Permanently delete this check-in?','Diesen Eintrag endgültig löschen?')))save(null);
  };
  document.getElementById('drawerBackdrop').setAttribute('aria-label',title);
  presentDrawer();
}

function healthWindow(end,days){
  const first=new Date(end+'T12:00Z');
  first.setUTCDate(first.getUTCDate()-days+1);
  const from=first.toISOString().slice(0,10);
  const within=date=>date>=from&&date<=end;
  const dates=allDayKeys().filter(within);
  const checks=dates.flatMap(date=>DATA.days[date].wellbeing?[DATA.days[date].wellbeing]:[]);
  const starts=attackHistory().filter(a=>within(a.date)).reverse();
  return {from,end,dates,checks,starts};
}
function healthMetrics(checks){
  const stats=Object.entries(ratingNames()).map(([key,label])=>{
    const values=checks.map(check=>check[key]).filter(Number.isFinite);
    const mean=values.length?fmt(values.reduce((a,b)=>a+b,0)/values.length,1):'—';
    return `<div><b>${mean}</b>${label}<small>n = ${values.length}</small></div>`;
  });
  const counts=Object.entries(pemLabels()).map(([key,label])=>label+': '+checks.filter(c=>c.pem===key).length);
  return `<div class="attack-metrics">${stats.join('')}</div><p>PEM · ${counts.join(' · ')}</p>`;
}
function healthPanel(date){
  if(DATA?.profile?.chronic_illness!==true)return '';
  const {checks}=healthWindow(date,30);
  return `<section class="glass section checkin health-summary">
    <div class="section-head"><h2>${copy('Energy & PEM · 30 days','Energie & PEM · 30 Tage')}</h2>
    <button type="button" id="reviewHealth" class="small-btn">${copy('Review report','Bericht ansehen')}</button></div>
    <button type="button" id="reviewPatterns" class="small-btn">${copy('Compare food & water with symptoms','Ernährung und Wasser mit Symptomen vergleichen')}</button>
    ${checks.length?healthMetrics(checks)+`<small>${copy('Averages out of 10 · n = days rated','Mittelwerte von 10 · n = bewertete Tage')}</small>`:
      `<small>${copy('No check-ins in this period.','Keine Einträge in diesem Zeitraum.')}</small>`}
  </section>`;
}
function reportContent(end,days,includeMedication=false,includeTriggers=false,includeDoses=false,includeSleep=false,includeNegative=false){
  if(DATA?.profile?.chronic_illness!==true||![7,30,90].includes(days))return '';
  const withSleep=includeSleep&&trackerEnabled('sleep');
  const {from,dates,checks,starts}=healthWindow(end,days);
  const flags={fatigue:'fatigue',tiredness:'tiredness',nausea:'nausea',light_sensitivity:'lightSensitivity',dizziness:'dizziness'};
  const rows=dates.map(date=>{
    const day=DATA.days[date],check=day.wellbeing,s=day.symptoms||{};
    const symptoms=Object.entries(flags)
      .filter(([key])=>s[key]===true||(includeNegative&&s[key]===false))
      .map(([key,label])=>includeNegative?i18n(label)+': '+symptomAnswer(s[key]):i18n(label));
    const pain=Number.isFinite(s.pain)&&s.pain>=0&&s.pain<=10?s.pain:null;
    const sleep=withSleep?day.sleep:null;
    if(!check&&pain===null&&!symptoms.length&&!sleep)return '';
    const ratings=Object.entries(ratingNames()).map(([key,label])=>[label,check?.[key]]);
    const values=[...ratings,['PEM',pemLabels()[check?.pem]],[copy('Daily pain','Tagesschmerz'),pain]];
    if(withSleep){
      values.push([sleepLabel(),sleep?sleepDuration(sleep.minutes):null],
        [copy('Quality','Qualität'),sleep?.quality==null?null:sleep.quality+'/5']);
    }
    return `<li><b>${esc(date)}</b> · ${values.map(([k,v])=>k+': '+esc(v??'—')).join(' · ')}
      ${symptoms.length?`<div>${symptoms.join(', ')}</div>`:''}</li>`;
  }).join('');
  const attacks=starts.map(({date,entry:a})=>{
    const finish=!a.end?copy('Ongoing','Laufend'):a.end.slice(0,10)>end?copy('Beyond period','Über Zeitraum hinaus'):a.end.replace('T',' ');
    return `<li><b>${esc(date)} ${esc(a.start)} – ${esc(finish)}</b> (${esc(a.timezone)})<br>
      ${copy('Peak pain','Max. Schmerz')}: ${esc(a.pain??'—')} · Aura: ${a.aura===null?'—':pemLabels()[a.aura?'yes':'no']}
      ${includeMedication&&a.medication?`<div>${copy('Medication','Medikation')}: ${esc(a.medication)}</div>`:''}
      ${includeTriggers&&a.triggers?`<div>${copy('Possible triggers','Mögliche Auslöser')}: ${esc(a.triggers)}</div>`:''}</li>`;
  }).join('');
  const doses=includeDoses?medicationHistory(end,days).reverse().map(({date,entry})=>
    `<li><b>${esc(date)}</b> · ${esc(doseText(entry))}</li>`).join(''):'';
  return `<h2>${copy('Health diary','Gesundheitstagebuch')}</h2>
    <p>${esc(from)} – ${esc(end)} · ${days} ${copy('days','Tage')}</p>
    <p>${copy('Energy, fatigue, exertion and pain: 0 = none, 10 = highest. Missing values (—) and omitted days are unknown.',
      'Energie, Erschöpfung, Belastung und Schmerz: 0 = keine, 10 = maximal. Fehlende Werte (—) und ausgelassene Tage sind unbekannt.')}</p>
    <h3>${copy('Daily averages · n = days rated','Tagesmittel · n = bewertete Tage')}</h3>
    ${healthMetrics(checks)}
    <p>${includeNegative?copy('PEM: reported worsening after exertion. Only answered symptoms are listed. Yes/No answers are separate from numeric ratings.',
      'PEM: berichtete Verschlechterung nach Belastung. Nur beantwortete Symptome werden aufgeführt. Ja/Nein-Antworten sind von Zahlenwerten unabhängig.'):
      copy('PEM: reported worsening after exertion. Only checked symptom flags are listed.',
      'PEM: berichtete Verschlechterung nach Belastung. Nur markierte Symptome werden aufgeführt.')}</p>
    <h3>${copy('Migraine attacks starting in this period','Migräneattacken mit Beginn im Zeitraum')}: ${starts.length}</h3>
    <ul>${attacks}</ul>
    ${doses?`<h3>${medicineLabel()}</h3><ul>${doses}</ul>`:''}
    <h3>${copy('Daily ratings and symptoms','Tageswerte und Symptome')}</h3>
    ${withSleep?`<p>${copy('Sleep by wake date, including imported durations. Quality: 1 = poor, 5 = excellent.',
      'Schlaf nach Aufwachdatum, einschließlich importierter Schlafdauer. Qualität: 1 = schlecht, 5 = sehr gut.')}</p>`:''}
    <ul>${rows}</ul>`;
}
async function openHealthReview(end,button,show){
  if(DATA?.profile?.chronic_illness!==true||!button?.isConnected)return;
  const epoch=authEpoch;
  // Enqueue every pending slider save before waiting. A fixed delay
  // cannot guarantee that throttled timers ran, or that a save succeeded.
  for(const draft of symptomDrafts.values())draft.flush?.();
  await writeQueue;
  if(epoch!==authEpoch||!button?.isConnected||DATA?.profile?.chronic_illness!==true)return;
  if(document.getElementById('drawerBackdrop').classList.contains('open'))return;
  if(outbox.length){showToast(copy('Sync pending edits first.','Zuerst offene Änderungen abgleichen.'));return}
  if(symptomDrafts.size){
    const date=symptomDrafts.keys().next().value;
    showToast(copy('Check unsaved symptoms in Diary: ','Ungespeicherte Symptome im Tagebuch prüfen: ')+date);
    return;
  }
  show(end);
}
function showHealthReport(end){
  const host=document.getElementById('drawerContent');
  const title=copy('Review report','Bericht ansehen');
  host.innerHTML=`<section id="reportReview"><div class="report-controls">
    <h2>${title}</h2>
    <label class="field">${copy('Period ending','Zeitraum bis')} ${esc(end)}
      <select id="reportRange">${[7,30,90].map(days=>`<option value="${days}" ${days===30?'selected':''}>${days} ${copy('days','Tage')}</option>`).join('')}</select>
    </label>
    ${trackerEnabled('sleep')?`<label><input id="includeSleep" type="checkbox" autocomplete="off"> ${copy('Include sleep duration and quality','Schlafdauer und Qualität einschließen')}</label>`:''}
    <label><input id="includeNegativeSymptoms" type="checkbox" autocomplete="off"> ${copy('Include symptoms marked No','Mit Nein beantwortete Symptome einschließen')}</label>
    <label><input id="includeMedication" type="checkbox" autocomplete="off"> ${copy('Include medication notes','Medikamentennotizen einschließen')}</label>
    <label><input id="includeDoses" type="checkbox" autocomplete="off"> ${copy('Include dose history and reported effects (without notes)','Dosisverlauf und berichtete Wirkung einschließen (ohne Notizen)')}</label>
    <label><input id="includeTriggers" type="checkbox" autocomplete="off"> ${copy('Include possible triggers','Mögliche Auslöser einschließen')}</label>
    <small>${copy('Review sensitive details first. Browser print headers may show the site address.',
      'Vertrauliche Angaben prüfen. Druckkopfzeilen können die Website-Adresse enthalten.')}</small>
    <button class="logger-add" type="button" id="printHealth">${copy('Print / Save PDF','Drucken / PDF speichern')}</button>
    </div><article id="healthReport"></article></section>`;
  const preview=host.querySelector('#healthReport');
  const show=()=>preview.innerHTML=reportContent(end,Number(host.querySelector('#reportRange').value),
    host.querySelector('#includeMedication').checked,host.querySelector('#includeTriggers').checked,
    host.querySelector('#includeDoses').checked,host.querySelector('#includeSleep')?.checked,
    host.querySelector('#includeNegativeSymptoms').checked);
  host.querySelector('.report-controls').onchange=show;
  show();
  host.querySelector('#printHealth').onclick=()=>window.print();
  document.body.classList.add('report-mode');
  document.getElementById('drawerBackdrop').setAttribute('aria-label',title);
  presentDrawer();
}
