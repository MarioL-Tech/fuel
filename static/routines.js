// Weekly reminders are suggestions only. Each confirmation copies the portions.
function routineWeekday(date){
  return new Date(date+'T12:00Z').getUTCDay()||7;
}
function routineWeek(){
  return lang()==='de'?['Mo','Di','Mi','Do','Fr','Sa','So']:['Mon','Tue','Wed','Thu','Fri','Sat','Sun'];
}
function routineMeal(id,routine){
  return {name:routine.name,time:routine.time,source:'routine',routineId:id,items:structuredClone(routine.items)};
}
function routinePanel(date){
  const week=routineWeek(),weekday=routineWeekday(date);
  const routines=Object.entries(DATA.routines||{}).sort((a,b)=>a[1].time.localeCompare(b[1].time));
  const logged=new Set((DATA.days[date]?.meals||[]).map(m=>m.routineId));
  function row([id,r],due){
    const done=logged.has(id);
    return `<div class="routine-row">
      <details><summary>${esc(r.time)} · ${esc(r.name)} · ${fmt(mealTotals(r).kcal)} kcal</summary>
      <small>${r.weekdays.map(d=>week[d-1]).join(' · ')}</small>
      <ul>${r.items.map(item=>`<li>${esc(item.name)} · ${esc(item.qty)}</li>`).join('')}</ul>
      <button type="button" class="small-btn" data-edit-routine="${esc(id)}">${copy('Edit schedule & foods','Zeitplan und Lebensmittel ändern')}</button>
      </details>
      ${due?`<button type="button" class="small-btn" data-log-routine="${esc(id)}" ${done?'disabled':''}>
        ${done?copy('In diary','Im Tagebuch'):copy('Log','Eintragen')}</button>`:''}</div>`;
  }
  const due=routines.filter(([,r])=>r.weekdays.includes(weekday));
  const others=routines.filter(([,r])=>!r.weekdays.includes(weekday));
  return `<section class="glass section routines">
    <div class="section-head"><h2>${copy('Recurring meals','Regelmäßige Mahlzeiten')}</h2>
      <button type="button" id="newRoutine" class="small-btn">${copy('+ New','+ Neu')}</button></div>
    ${due.length?`<small>${esc(date)} · ${copy('Only log what you ate.','Nur tatsächlich Gegessenes eintragen.')}</small>`:''}
    ${due.map(pair=>row(pair,true)).join('')}
    ${others.length?`<details id="otherRoutines"><summary>${copy('Other weekdays','Andere Wochentage')} (${others.length})</summary>
      ${others.map(pair=>row(pair,false)).join('')}</details>`:''}
  </section>`;
}
function routineEditor(date,key){
  const previous=key?DATA.routines?.[key]:null;
  if(key&&!previous)return;
  const id=key||crypto.randomUUID().replaceAll('-','');
  const title=copy('Recurring meal','Regelmäßige Mahlzeit');
  const host=document.getElementById('drawerContent'),choices=[];
  function group(label,meals,checked=false){
    const lines=meals.filter(m=>m.items?.length).map(meal=>{
      const index=choices.push(meal)-1;
      return `<label><input type="checkbox" name="part" value="${index}" ${checked?'checked':''}>
        <span>${esc(meal.name)} · ${fmt(mealTotals(meal).kcal)} kcal
        <small>${meal.items.map(item=>esc(item.name)+' '+esc(item.qty)).join(' · ')}</small></span></label>`;
    });
    return lines.length?`<fieldset><legend>${esc(label)}</legend>${lines.join('')}</fieldset>`:'';
  }
  const parts=group(copy('Saved portions','Gespeicherte Portionen'),(previous?.items||[]).map(item=>({name:item.name,items:[item]})),true)
    +group(date,DATA.days[date]?.meals||[])+group(i18n('favorites'),favorites());
  host.innerHTML=`<form id="routineForm">
    <h2>${title}</h2>
    <label class="field">${copy('Name','Name')}<input class="logger-input" name="title" maxlength="120" required value="${esc(previous?.name||'')}"></label>
    <label class="field">${copy('Meal time','Uhrzeit')}<input class="logger-input" type="time" required name="clock" value="${esc(previous?.time||'08:00')}"></label>
    <fieldset class="routine-week"><legend>${copy('Repeat on','Wiederholen am')}</legend>
      ${routineWeek().map((day,i)=>`<label><input name="weekday" type="checkbox" value="${i+1}" ${(previous?.weekdays||[routineWeekday(date)]).includes(i+1)?'checked':''}>${day}</label>`).join('')}
    </fieldset>
    <p>${copy('Combine one or more entries. Portions are copied, not added automatically.',
      'Einen oder mehrere Einträge kombinieren. Portionen werden kopiert, nicht automatisch eingetragen.')}</p>
    ${parts||copy('Log a meal first or choose a day with meals.','Zuerst eine Mahlzeit eintragen oder einen Tag mit Mahlzeiten wählen.')}
    <output></output><div role="alert"></div>
    <button class="logger-add" type="submit" ${parts?'':'disabled'}>${copy('Save routine','Zeitplan speichern')}</button>
    ${previous?`<button class="small-btn" id="removeRoutine" type="button">${copy('Delete routine','Zeitplan löschen')}</button>`:''}
  </form>`;
  const form=host.querySelector('form'),error=form.querySelector('[role=alert]');
  const selected=name=>Array.from(form.querySelectorAll('input[name="'+name+'"]:checked'),box=>Number(box.value));
  const portions=()=>selected('part').flatMap(index=>choices[index].items);
  form.onchange=()=>{
    const items=portions();
    form.querySelector('output').textContent=items.length+' · '+fmt(mealTotals({items}).kcal)+' kcal';
  };
  form.onchange();
  let busy=false;
  async function save(value){
    if(busy)return;
    busy=true;
    form.inert=true;
    try{
      await apiPost('/api/routines',{id,expected:previous,value});
      if(!form.isConnected)return;
      closeDrawer();
      showToast(value?copy('Routine saved','Zeitplan gespeichert'):copy('Routine deleted','Zeitplan gelöscht'));
    }catch(err){
      error.textContent=err.status===409?copy('Routine changed. Reload first.','Zeitplan geändert. Bitte neu laden.'):
        copy('Not confirmed. Check connection, pending edits and portions.','Nicht bestätigt. Verbindung, offene Änderungen und Portionen prüfen.');
    }finally{busy=false;form.inert=false}
  }
  form.onsubmit=event=>{
    event.preventDefault();
    const name=form.elements.title.value.trim(),time=form.elements.clock.value;
    const weekdays=selected('weekday'),items=portions();
    if(!name||!weekdays.length||!items.length||items.length>100){
      error.textContent=copy('Choose a name, weekdays and 1–100 items.','Name, Wochentage und 1–100 Lebensmittel auswählen.');
      return;
    }
    save({name,time,weekdays,items});
  };
  if(previous)form.querySelector('#removeRoutine').onclick=()=>{
    if(confirm(copy('Remove this schedule? Logged meals stay.','Zeitplan löschen? Eingetragene Mahlzeiten bleiben erhalten.')))save(null);
  };
  document.getElementById('drawerBackdrop').setAttribute('aria-label',title);
  presentDrawer();
}
function mountRoutines(host,date){
  host.querySelector('#newRoutine')?.addEventListener('click',()=>routineEditor(date));
  host.querySelectorAll('[data-edit-routine]').forEach(button=>button.onclick=()=>routineEditor(date,button.dataset.editRoutine));
  host.querySelectorAll('[data-log-routine]').forEach(button=>{
    const id=button.dataset.logRoutine,routine=DATA.routines[id];
    button.onclick=async()=>{
      if(button.disabled||!button.isConnected)return;
      const epoch=authEpoch;
      button.disabled=true;
      try{
        const result=await apiPost('/api/meals',{date,meal:routineMeal(id,routine)});
        if(epoch===authEpoch)showToast(result.queued?queuedMessage():copy('In diary','Im Tagebuch'));
      }catch{
        if(epoch===authEpoch)showToast(copy('Not confirmed. Reload to check.','Nicht bestätigt. Bitte neu laden.'));
        button.disabled=false;
      }
    };
  });
}
