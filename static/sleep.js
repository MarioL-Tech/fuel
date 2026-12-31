// Use reported minutes on the wake date, not the difference between wall clocks.
function sleepLabel(){return copy('Sleep','Schlaf')}
function sleepDuration(minutes){
  return Math.floor(minutes/60)+' h '+String(minutes%60).padStart(2,'0')+' min';
}
// A queued rating is a whole-night edit, not a patch to the server's minutes.
function sleepSyncText(entry,local=false){
  if(entry===null)return local?copy('Delete sleep entry','Schlafeintrag löschen'):copy('No sleep entry','Kein Schlafeintrag');
  if(!entry||Object.keys(entry).length!==2)return null;
  const {minutes,quality}=entry;
  if(!Number.isInteger(minutes)||minutes<0||minutes>1440||
      (quality!==null&&(!minutes||!Number.isInteger(quality)||quality<1||quality>5)))return null;
  if(!minutes)return sleepDuration(0);
  return sleepDuration(minutes)+' · '+(quality===null?copy('Quality not rated','Qualität nicht bewertet'):
    copy('Quality ','Qualität ')+quality+'/5');
}
function sleepConflictWarning(op,current){
  return copy('Wake date: ','Aufwachdatum: ')+op.date+'\nServer: '+sleepSyncText(current)+'\n'+
    copy('First queued edit: ','Erste vorgemerkte Änderung: ')+sleepSyncText(op.value,true)+'\n'+
    copy('This applies to the whole sleep entry (duration and quality).',
      'Dies betrifft den gesamten Schlafeintrag (Dauer und Qualität).');
}
function sleepHistory(end){
  const cursor=new Date(end+'T12:00Z'),rows=[];
  for(let i=0;i<30;i++){
    const date=cursor.toISOString().slice(0,10),entry=DATA.days[date]?.sleep;
    if(entry)rows.push({date,...entry});
    cursor.setUTCDate(cursor.getUTCDate()-1);
  }
  return rows;
}
function canRateSleep(entry){
  return entry?.quality===null&&Number.isInteger(entry.minutes)&&entry.minutes>0&&entry.minutes<=1440;
}
function sleepRatings(rows){
  const unrated=rows.filter(canRateSleep);
  const rated=rows.filter(sleep=>loggedAmount({sleep},'sleepQuality')!==null).length;
  if(!rated&&!unrated.length)return '';
  return `<p>${copy('Sleep quality rated','Schlafqualität bewertet')}: ${rated}/${rated+unrated.length}
    · ${copy('Only nights with sleep','Nur Nächte mit Schlaf')}</p>
    ${unrated.length?`<details class="unrated-sleep">
      <summary>${copy('Unrated nights','Unbewertete Nächte')} (${unrated.length})</summary>
      <small>${copy('Wake dates. Rate only nights you remember. Check the duration before rating.',
        'Aufwachdatum. Nur Nächte bewerten, an die du dich erinnerst. Vorher die Dauer prüfen.')}</small>
      ${unrated.map(row=>`<button type="button" class="attack-row" data-rate-sleep="${esc(row.date)}">
        <span><b>${esc(row.date)}</b><small>${sleepDuration(row.minutes)}</small></span>
        <span>${copy('Rate quality','Qualität bewerten')}</span></button>`).join('')}
    </details>`:''}`;
}
function sleepPanel(date,summary=false){
  if(DATA?.profile?.chronic_illness!==true)return '';
  const row=DATA.days[date]?.sleep;
  const detail=entry=>sleepDuration(entry.minutes)+(entry.quality?' · '+copy('Quality','Qualität')+' '+entry.quality+'/5':'');
  if(!summary)return `<section class="glass section checkin sleep">
    <div class="section-head"><h2>${sleepLabel()}</h2>
      <button class="small-btn" type="button" data-sleep="${esc(date)}">${row?copy('Edit','Ändern'):copy('Log sleep','Schlaf eintragen')}</button></div>
    <small>${row?detail(row):copy('Record on the day you woke up.','Am Tag des Aufwachens eintragen.')}</small></section>`;
  const rows=sleepHistory(date);
  const mean=rows.length?sleepDuration(Math.round(rows.reduce((total,r)=>total+r.minutes,0)/rows.length)):'—';
  return `<section class="glass section checkin sleep">
    <div class="section-head"><h2>${copy('Sleep · 30 days','Schlaf · 30 Tage')}</h2>
    <button class="small-btn" id="sleepCompare" type="button">${copy('Compare sleep','Schlaf vergleichen')}</button></div>
    <p><b>${mean}</b> · ${copy('Average of recorded nights','Durchschnitt erfasster Nächte')} (${rows.length}/30)</p>
    ${sleepRatings(rows)}
    ${rows.length?`<details><summary>${copy('Wake dates','Aufwachdatum')}</summary>
      ${rows.map(r=>`<button type="button" class="attack-row" data-sleep="${esc(r.date)}">
      <span><b>${esc(r.date)}</b><small>${detail(r)}</small></span><span>${copy('Edit','Ändern')}</span></button>`).join('')}</details>`:''}
    </section>`;
}
function editSleep(date,ratingOnly=false){
  if(DATA?.profile?.chronic_illness!==true)return;
  const expected=DATA.days[date]?.sleep??null,host=document.getElementById('drawerContent');
  if(ratingOnly&&!canRateSleep(expected))return;
  host.innerHTML=`<form id="sleepForm">
    <h2>${sleepLabel()}</h2>
    <b>${copy('Wake date','Aufwachdatum')}: ${esc(date)}</b>
    ${ratingOnly?`<p>${sleepDuration(expected.minutes)} · ${copy('The rating will be saved with this duration.',
      'Die Bewertung wird mit dieser Dauer gespeichert.')}</p>`:`
    <p>${copy('Enter time asleep, not time in bed. Enter 0 h 0 min only for a sleepless night.',
      'Schlafdauer statt Bettzeit eintragen. 0 h 0 min nur für eine schlaflose Nacht.')}</p>
    <div class="attack-pair">
      <label class="field">${copy('Hours','Stunden')}<input class="logger-input" type="number" name="hours" min="0" max="24" step="1" required value="${expected?Math.floor(expected.minutes/60):''}"></label>
      <label class="field">${copy('Minutes','Minuten')}<input class="logger-input" type="number" name="minutes" min="0" max="59" step="1" required value="${expected?expected.minutes%60:0}"></label>
    </div>`}
    <label class="field">${copy('Quality · 1 poor to 5 excellent','Qualität · 1 schlecht bis 5 sehr gut')}
      <select name="quality" ${ratingOnly?'required':''}><option value="">${copy('Not recorded','Nicht erfasst')}</option>
      ${[1,2,3,4,5].map(q=>`<option value="${q}" ${expected?.quality===q?'selected':''}>${q}</option>`).join('')}</select>
    </label>
    <div role="alert"></div>
    <button class="logger-add" type="submit">${ratingOnly?copy('Save rating','Bewertung speichern'):copy('Save sleep','Schlaf speichern')}</button>
    ${expected&&!ratingOnly?`<button class="small-btn" id="deleteSleep" type="button">${copy('Delete','Löschen')}</button>`:''}
  </form>`;
  const form=host.querySelector('form'),fields=form.elements,error=form.querySelector('[role=alert]');
  async function save(value){
    if(form.inert)return;
    form.inert=true;
    try{
      const answer=await apiPost('/api/diary/sleep',{date,value,expected});
      if(!form.isConnected)return;
      closeDrawer();
      showToast(answer.queued?queuedMessage():value?copy('Saved','Gespeichert'):copy('Deleted','Gelöscht'));
    }catch(err){
      error.textContent=err.diaryChanged?err.message:
        err.status===409?copy('Sleep entry changed. Reload first.','Eintrag geändert. Bitte neu laden.'):
        healthUnconfirmed();
    }finally{form.inert=false}
  }
  form.onsubmit=event=>{
    event.preventDefault();
    const minutes=ratingOnly?expected.minutes:fields.hours.valueAsNumber*60+fields.minutes.valueAsNumber;
    const quality=Number(fields.quality.value)||null;
    if(ratingOnly&&!quality)return;
    if(minutes>1440||!minutes&&quality){
      error.textContent=copy('Maximum 24 hours. Leave quality blank for zero sleep.','Maximal 24 Stunden. Ohne Schlaf Qualität frei lassen.');
      return;
    }
    save({minutes,quality});
  };
  if(expected&&!ratingOnly)host.querySelector('#deleteSleep').onclick=()=>{
    if(confirm(copy('Permanently delete this sleep entry?','Schlafeintrag endgültig löschen?')))save(null);
  };
  document.getElementById('drawerBackdrop').setAttribute('aria-label',sleepLabel());
  presentDrawer();
  if(ratingOnly)fields.quality.focus();
}
function mountSleep(host,date){
  function bind(button,wake,ratingOnly){
    bindHealthEdit(button,()=>DATA.days[wake]?.sleep??null,()=>editSleep(wake,ratingOnly),
      copy('Sleep entry changed. Reload first.','Eintrag geändert. Bitte neu laden.'));
  }
  host.querySelectorAll('[data-rate-sleep]').forEach(button=>bind(button,button.dataset.rateSleep,true));
  host.querySelectorAll('[data-sleep]').forEach(button=>bind(button,button.dataset.sleep,false));
  host.querySelector('#sleepCompare')?.addEventListener('click',e=>openHealthReview(date,e.currentTarget,end=>showPatterns(end,true)));
}
