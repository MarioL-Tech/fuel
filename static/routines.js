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
// An encrypted copy needs the saved portions, not unrelated item metadata.
function privateRoutinePortion(item){
  const nutrients=['kcal','protein','carbs','fat',...MICRO.map(([key])=>key)];
  const amounts=values=>Object.fromEntries(nutrients.filter(key=>values[key]!=null&&values[key]!=='')
    .map(key=>[key,Number(values[key])]));
  const out=amounts(item);
  for(const key of ['name','brand','qty','code','source','foodId']){
    if(typeof item[key]==='string')out[key]=item[key];
  }
  if(typeof item.override==='boolean')out.override=item.override;
  if(item.per100)out.per100=amounts(item.per100);
  if(Number.isFinite(item.serving?.g))out.serving={g:item.serving.g};
  return out;
}
function privateRoutines(routines){
  return Object.fromEntries(Object.entries(routines||{}).map(([id,r])=>[id,{
    name:r.name,time:r.time,weekdays:[...r.weekdays],items:r.items.map(privateRoutinePortion)
  }]));
}
function sameRoutineMeal(saved,meal){
  const key=m=>mealKey({...m,items:(m.items||[]).map(privateRoutinePortion)});
  return key(saved)===key(meal);
}
function sameRoutineOccurrence(day,meal){
  const found=day?.meals?.filter(m=>m.routineId===meal.routineId)||[];
  return matchesOneRoutine(found,meal);
}
function matchesOneRoutine(recorded,meal){
  return recorded.length===1&&sameRoutineMeal(recorded[0],meal);
}
function privatePlanEligible(row){
  return row.field==='meal'&&!row.sent&&!row.conflict&&!row.value.routineId;
}
// Match Python len() without allocating an array for a long paste.
function mealTitleTooLong(name){
  let length=0;
  for(const character of name)if(++length>120)return true;
  return false;
}
function wireMealTitle(form,input,tr,readName=()=>input.value.trim()){
  const hint=form.querySelector('[data-name-limit]');
  function check(name){
    const invalid=mealTitleTooLong(name);
    const message=invalid?tr('Shorten the name to 120 characters or fewer.',
      'Namen auf höchstens 120 Zeichen kürzen.'):'';
    if(hint.textContent!==message)hint.textContent=message;
    hint.hidden=!invalid;
    input.ariaInvalid=String(invalid);
    return !invalid;
  }
  input.oninput=()=>check(readName());
  input.oninput();
  return (name=readName())=>{
    if(check(name))return true;
    input.focus();
    return false;
  };
}
function privatePlanDraft(data,row,name,time,weekdays){
  name=name.trim();
  if(!data.scope?.includes('routine')||!data.zone||!privatePlanEligible(row)||!name||mealTitleTooLong(name)||
     !/^([01]\d|2[0-3]):[0-5]\d$/.test(time)||!weekdays.length||new Set(weekdays).size!==weekdays.length||
     !weekdays.every(d=>Number.isInteger(d)&&d>=1&&d<=7))throw Error();
  return {id:crypto.randomUUID().replaceAll('-',''),date:row.date,field:'routinePlan',
    expected:{timezone:data.zone},
    value:{name,time,weekdays,items:row.value.items.map(privateRoutinePortion)}};
}
function privatePlanSummary(plan){
  const week=vaultText(['Mon','Tue','Wed','Thu','Fri','Sat','Sun'],['Mo','Di','Mi','Do','Fr','Sa','So']);
  return vaultText('Weekly schedule only · ','Nur Wochenplan · ')+plan.weekdays.map(d=>week[d-1]).join(' ')+
    '\n'+[plan.time+' · '+plan.name,...plan.items.map(item=>vaultEntrySummary({
      field:'meal',value:{name:item.name,items:[item]}
    }))].join('\n');
}
function privatePlanForm(row,index,zone){
  const tr=vaultText,week=tr(['Mon','Tue','Wed','Thu','Fri','Sat','Sun'],['Mo','Di','Mi','Do','Fr','Sa','So']);
  return `<details class="private-plan"><summary>${tr('Make a weekly schedule instead','Stattdessen Wochenplan erstellen')} · ${vaultEntryNumber(index)}</summary>
    <form data-plan="${index}" autocomplete="off">
      <p>${tr('Replaces this draft. No intake is recorded. Confirm meals separately.',
        'Ersetzt diesen Entwurf. Kein Verzehr wird erfasst. Mahlzeiten separat bestätigen.')}</p>
      <label>${tr('Meal name','Name der Mahlzeit')}<input name="planName" required aria-describedby="draftNameLimit${index}" value="${esc(row.value.name)}"></label>
      <small id="draftNameLimit${index}" data-name-limit role="status" hidden></small>
      <label>${tr('Time','Uhrzeit')} · ${esc(zone)}<input name="planTime" type="time" required value="${esc(row.value.time)}"></label>
      <fieldset><legend>${tr('Repeat on','Wiederholen am')}</legend>
        ${week.map((label,i)=>`<label class="vault-join"><input type="checkbox" name="weekday" value="${i+1}">${label}</label>`).join('')}
      </fieldset>
      <button class="small-btn" type="submit">${tr('Save schedule only','Nur Plan speichern')} · ${vaultEntryNumber(index)}</button>
    </form></details>`;
}
function privateRoutineBusy(data,key){
  return data.pending.some(row=>row.field==='routineChange'&&row.value.key===key);
}
function privateRoutineSources(data){
  return data.pending.filter(privatePlanEligible).flatMap(row=>row.value.items.map(item=>({
    date:row.date,time:row.value.time,item:privateRoutinePortion(item)
  })));
}
function privateRoutineChange(data,key,plan,indices=[],resize={}){
  const expected=data.routines?.[key];
  if(!data.scope?.includes('routine')||!expected||!data.zone||privateRoutineBusy(data,key))throw Error();
  if(plan&&('add' in plan||'resize' in plan))throw Error(); // Only use the reviewed choices below.
  if(indices.length){
    const sources=privateRoutineSources(data);
    if(!plan||indices.some((i,j)=>!Number.isInteger(i)||!sources[i]||(j>0&&i<=indices[j-1])))throw Error();
    plan={...plan,add:indices.map(i=>sources[i].item)};
  }
  const count=plan&&plan.keep.length+indices.length;
  if(plan&&(!plan.name.trim()||mealTitleTooLong(plan.name)||!/^([01]\d|2[0-3]):[0-5]\d$/.test(plan.time)||
     !plan.weekdays.length||count<1||count>100||plan.keep.some((i,j)=>!Number.isInteger(i)||i<0||
       i>=expected.items.length||(j>0&&i<=plan.keep[j-1]))))throw Error();
  if(Object.keys(resize).length){
    if(!plan||!validResizes(expected.items,plan.keep,resize))throw Error();
    plan={...plan,resize:{...resize}};
  }
  return {id:crypto.randomUUID().replaceAll('-',''),date:data.through,field:'routineChange',
    expected,value:{key,plan,timezone:data.zone}};
}
function privateRoutineResult(row){
  const plan=row.value.plan;
  return plan&&{name:plan.name,time:plan.time,weekdays:plan.weekdays,
    items:selectedPortions(row.expected.items,plan)};
}
function privateRoutineReview(row){
  const tr=vaultText,plan=privateRoutineResult(row);
  return [plan?tr('Change recurring meal','Regelmäßige Mahlzeit ändern'):tr('Delete recurring meal','Regelmäßige Mahlzeit löschen'),
    row.value.timezone,tr('Before: ','Bisher: ')+privatePlanSummary(row.expected),
    plan&&tr('New: ','Neu: ')+privatePlanSummary(plan),
    tr('Logged and pending meals stay unchanged.','Erfasste und ausstehende Mahlzeiten bleiben unverändert.')].filter(Boolean).join('\n');
}
function scheduleZoneChanged(row,zone){
  // Older routine creations did not capture a zone.
  if(row.field==='routinePlan')return !!row.expected&&row.expected.timezone!==zone;
  return (row.field==='routineChange'||row.field==='medicationPlan')&&row.value.timezone!==zone;
}
function samePrivateRoutine(snapshot,row){
  if(scheduleZoneChanged(row,snapshot.zone))return false;
  const change=row.field==='routineChange',key=change?row.value.key:row.id;
  const wanted=change?privateRoutineResult(row):row.value;
  const saved=snapshot.routines?.[key];
  return wanted?JSON.stringify(saved)===JSON.stringify(privateRoutines({[key]:wanted})[key]):!saved;
}
// Single-line inputs strip line breaks. Editing a time or portion should
// not silently rename a schedule imported with line breaks or outer spaces.
function editedMealName(value,saved){
  return saved!=null&&value===saved.replace(/[\r\n]/g,'')?saved:value.trim();
}
// Number before weekday filtering, pending removals and time sorting so
// both pickers refer to the same saved schedule in this copy.
function privateRoutineLabels(data){
  const labels=new Map();
  const add=([id,r])=>labels.set(id,(labels.size+1)+'. '+r.time+' · '+r.name);
  Object.entries(data.routines||{}).forEach(add);
  for(const entry of Object.entries(privateMealPlans(data))){
    if(!labels.has(entry[0]))add(entry);
  }
  return labels;
}
function savedRoutineEditor(data){
  const labels=privateRoutineLabels(data);
  const tr=vaultText,week=tr(['Mon','Tue','Wed','Thu','Fri','Sat','Sun'],['Mo','Di','Mi','Do','Fr','Sa','So']);
  return `<details class="private-plan" id="privateSavedRoutine"><summary>${tr('Edit recurring meals','Regelmäßige Mahlzeiten bearbeiten')}</summary>
    <form autocomplete="off">
      <label>${tr('Saved schedule','Gespeicherter Zeitplan')} · ${esc(data.zone)}
        <select name="key" required><option value="">${tr('Choose','Auswählen')}</option>
        ${Object.keys(data.routines).map(id=>`<option value="${esc(id)}" ${privateRoutineBusy(data,id)?'disabled':''}>${esc(labels.get(id))}</option>`).join('')}
        </select></label>
      <div hidden>
        <label>${tr('Name','Name')}<input name="planName" required aria-describedby="savedNameLimit"></label>
        <small id="savedNameLimit" data-name-limit role="status" hidden></small>
        <label>${tr('Time','Uhrzeit')}<input name="clock" type="time" required></label>
        <fieldset><legend>${tr('Repeat on','Wiederholen am')}</legend>
          ${week.map((label,i)=>`<label class="vault-join"><input type="checkbox" name="weekday" value="${i+1}">${label}</label>`).join('')}
        </fieldset>
        <fieldset class="private-keep"></fieldset>
        <small>${tr('Edit grams when saved per-100 g values match. This changes only the schedule.',
          'Gramm ändern, wenn gespeicherte Werte pro 100 g passen. Nur der Zeitplan wird geändert.')}</small>
        <fieldset class="private-add"></fieldset>
        <button class="small-btn" type="submit">${tr('Draft changes','Änderungen vormerken')}</button>
        <button class="small-btn" type="button" data-remove-routine>${tr('Draft removal','Löschung vormerken')}</button>
        <p role="alert"></p>
      </div>
    </form></details>`;
}
function wireSavedRoutine(form,data,save){
  const f=form.elements,tr=vaultText,error=form.querySelector('[role=alert]');
  const checkName=wireMealTitle(form,f.planName,tr);
  f.key.onchange=()=>{
    const plan=data.routines[f.key.value];
    form.querySelector('div').hidden=!plan;
    error.textContent='';
    if(!plan)return;
    f.planName.value=plan.name;
    f.planName.oninput();
    f.clock.value=plan.time;
    for(const box of f.weekday)box.checked=plan.weekdays.includes(Number(box.value));
    showSavedPortions(form,plan.items);
    form.querySelector('.private-add').innerHTML=`<legend>${tr('Copy portions','Portionen kopieren')}</legend>
      <small>${tr('Save a meal draft first. Copying does not log it. The original draft stays pending.',
        'Zuerst einen Mahlzeitenentwurf speichern. Kopieren erfasst keinen Verzehr. Der Entwurf bleibt ausstehend.')}</small>`+
      privateRoutineSources(data).map(({date,time,item},i)=>`<label class="vault-join">
        <input name="add" type="checkbox" value="${i}">
        ${esc(date+' · '+vaultEntrySummary({field:'meal',value:{time,name:item.name,items:[item]}}))}</label>`).join('');
  };
  function draft(plan){
    let row;
    try{
      const key=f.key.value;
      const resize=plan?portionChanges(form,data.routines[key].items):{};
      row=privateRoutineChange(data,key,plan,plan?checked('add'):[],resize);
    }catch{error.textContent=tr('Check name, time, weekdays, grams and 1–100 portions.',
      'Name, Uhrzeit, Wochentage, Gramm und 1–100 Portionen prüfen.');return}
    if(confirm(privateRoutineReview(row)+'\n'+tr('Save locally? Unsaved fields reset.','Lokal speichern? Ungespeicherte Felder werden zurückgesetzt.')))save(row);
  }
  const checked=name=>Array.from(form.querySelectorAll('[name="'+name+'"]:checked'),box=>Number(box.value));
  form.onsubmit=event=>{
    event.preventDefault();
    const name=editedMealName(f.planName.value,data.routines[f.key.value]?.name);
    if(!checkName(name))return;
    draft({name,time:f.clock.value,weekdays:checked('weekday'),keep:checked('keep')});
  };
  form.querySelector('[data-remove-routine]').onclick=()=>draft(null);
}
function privateMealPlans(data){
  const plans={...data.routines};
  for(const row of data.pending){
    if(row.field==='routineChange')delete plans[row.value.key];
    if(row.field==='routinePlan'&&!row.sent&&!row.conflict&&!plans[row.id])plans[row.id]=row.value;
  }
  return plans;
}
function privateRoutineChoices(data,date){
  const logged=new Map();
  for(const meal of data.days.find(day=>day.date===date)?.meals||[]){
    if(meal.routineId)logged.set(meal.routineId,logged.has(meal.routineId)?false:meal.routineMatches);
  }
  const pending=new Set(data.pending.filter(row=>row.date===date&&row.field==='meal').map(row=>row.value.routineId));
  return Object.entries(privateMealPlans(data)).filter(([,r])=>r.weekdays.includes(routineWeekday(date)))
    .sort((a,b)=>a[1].time.localeCompare(b[1].time)).map(([id,routine])=>({
      id,routine,logged:logged.has(id),matches:logged.get(id),pending:pending.has(id)
    }));
}
function privateRoutineEntry(fields,data){
  const date=fields.date.value,id=fields.routine.value;
  const choice=privateRoutineChoices(data,date).find(row=>row.id===id);
  if(!choice||choice.logged||choice.pending||!fields.consumed.checked)throw Error();
  return {id:crypto.randomUUID().replaceAll('-',''),date,field:'meal',value:routineMeal(id,choice.routine)};
}
function wirePrivateRoutines(form,data){
  const tr=vaultText,f=form.elements,select=f.routine;
  const choices=privateRoutineChoices(data,f.date.value);
  const labels=privateRoutineLabels(data);
  const preview=form.querySelector('#privateRoutinePreview');
  select.replaceChildren(new Option(choices.length?tr('Choose','Auswählen'):tr('None scheduled','Nicht geplant'),''));
  for(const {id,logged,matches,pending} of choices){
    const state=pending?tr('Pending','Ausstehend'):!logged?'':
      matches===true?tr('In diary','Im Tagebuch'):
      matches===false?tr('Different version in diary','Andere Version im Tagebuch'):
      tr('Logged · version unknown','Erfasst · Version unbekannt');
    const option=new Option([state,labels.get(id)].filter(Boolean).join(' · '),id);
    option.disabled=logged||pending;
    select.add(option);
  }
  select.onchange=()=>{
    f.consumed.checked=false;
    f.consumed.disabled=!select.value;
    const choice=choices.find(row=>row.id===select.value);
    preview.textContent=choice?vaultEntrySummary({field:'meal',value:routineMeal(choice.id,choice.routine)}):'';
  };
  select.value='';
  select.onchange();
}
function routineProduct(item){
  return [item.name,item.brand,item.code].filter(value=>typeof value==='string'&&value).join(' · ');
}
function routinePortionLabel(item){
  return [routineProduct(item),item.qty].filter(Boolean).join(' · ')||'—';
}
function routinePortionRow(item){
  return `<li><bdi>${esc(routinePortionLabel(item))}</bdi> · ${esc(portionNutritionText(item))}</li>`;
}
function routineVersions(schedule,recorded){
  const block=(label,meal)=>{
    const items=meal.items||[];
    const heading=[meal.time,meal.name,reviewEnergy(items)].filter(Boolean).join(' · ');
    return `<div><b>${label}</b><br>${esc(heading)}
      <ul>${items.map(item=>routinePortionRow(privateRoutinePortion(item))).join('')}</ul></div>`;
  };
  return `<div class="routine-versions">
    ${recorded.map(meal=>block(copy('In diary','Im Tagebuch'),meal)).join('')}
    ${block(copy('Current schedule','Aktueller Zeitplan'),schedule)}
    <small>${copy('Summary only. Notes and other food details can also differ. Editing the schedule leaves the diary unchanged.',
      'Nur Übersicht. Auch Notizen und weitere Lebensmitteldaten können abweichen. Zeitplanänderungen lassen das Tagebuch unverändert.')}</small>
  </div>`;
}
function routinePanel(date){
  const week=routineWeek(),weekday=routineWeekday(date);
  const routines=Object.entries(DATA.routines||{}).sort((a,b)=>a[1].time.localeCompare(b[1].time));
  const day=DATA.days[date];
  const logged=new Map();
  for(const meal of day?.meals||[]){
    if(!meal.routineId)continue;
    if(!logged.has(meal.routineId))logged.set(meal.routineId,[]);
    logged.get(meal.routineId).push(meal);
  }
  function row([id,r],due,position){
    const heading='routineHeading'+position;
    const recorded=logged.get(id),done=!!recorded;
    const pending=outbox.some(op=>op.field==='meal'&&op.date===date&&op.value.routineId===id);
    const different=done&&!matchesOneRoutine(recorded,routineMeal(id,r));
    const label=pending?copy('Pending review','Ausstehend'):
      different?copy('Different version in diary','Andere Version im Tagebuch'):
      done?copy('In diary','Im Tagebuch'):copy('Log','Eintragen');
    return `<div class="routine-row">
      <details><summary><span id="${heading}">${position}. ${different?copy('Schedule: ','Zeitplan: '):''}${esc(r.time)} · ${esc(r.name)} · ${reviewEnergy(r.items)}</span></summary>
      <small>${r.weekdays.map(d=>week[d-1]).join(' · ')}</small>
      ${different?routineVersions(r,recorded):
        `<ul>${r.items.map(routinePortionRow).join('')}</ul>`}
      <button type="button" class="small-btn" id="routineEdit${position}" aria-labelledby="routineEdit${position} ${heading}"
        data-edit-routine="${esc(id)}">${copy('Edit schedule & foods','Zeitplan und Lebensmittel ändern')}</button>
      </details>
      ${due?`<button type="button" class="small-btn" id="routineLog${position}" aria-labelledby="routineLog${position} ${heading}"
        data-log-routine="${esc(id)}" ${done||pending?'disabled':''}>
        ${label}</button>`:''}</div>`;
  }
  const due=routines.filter(([,r])=>r.weekdays.includes(weekday));
  const others=routines.filter(([,r])=>!r.weekdays.includes(weekday));
  return `<section class="glass section routines">
    <div class="section-head"><h2>${copy('Recurring meals','Regelmäßige Mahlzeiten')}</h2>
      <button type="button" id="newRoutine" class="small-btn">${copy('+ New','+ Neu')}</button></div>
    ${due.length?`<small>${esc(date)} · ${copy('Only log what you ate.','Nur tatsächlich Gegessenes eintragen.')}</small>`:''}
    ${due.map((pair,i)=>row(pair,true,i+1)).join('')}
    ${others.length?`<details id="otherRoutines"><summary>${copy('Other weekdays','Andere Wochentage')} (${others.length})</summary>
      ${others.map((pair,i)=>row(pair,false,due.length+i+1)).join('')}</details>`:''}
  </section>`;
}
// Match the complete schedule, ignoring only the order of its weekdays.
function scheduleCopies(plans,value){
  const ordered=plan=>({...plan,weekdays:[...plan.weekdays].sort()});
  const match=ordered(value);
  return Object.values(plans).filter(plan=>sameSavedRecord(ordered(plan),match)).length;
}
function loadedScheduleCopies(value,medication){
  const plans=medication?DATA.medicationPlans:DATA.routines;
  return scheduleCopies(plans||{},value);
}
function scheduleCopyQuestion(copies,medication){
  const warning=medication?
    copy('This medication schedule already exists. Another copy can show a second prompt to record a dose.',
      'Dieser Medikamentenplan besteht bereits. Eine Kopie kann eine zweite Aufforderung zum Erfassen einer Dosis anzeigen.'):
    copy('This recurring meal already exists. Another copy can be logged separately.',
      'Diese regelmäßige Mahlzeit besteht bereits. Eine Kopie kann separat eingetragen werden.');
  return warning+'\n'+copy('Matching schedules: ','Übereinstimmende Zeitpläne: ')+copies+
    '\n'+copy('Create another copy?','Weitere Kopie anlegen?');
}
function reviewedScheduleChange(change,medication){
  if(change.expected!==null)return change;
  // Capture before entering the write queue. A preceding save may refresh DATA.
  const copies=loadedScheduleCopies(change.value,medication);
  if(copies&&!confirm(scheduleCopyQuestion(copies,medication)))return null;
  return {...change,copies};
}
// Schedule writes return the whole diary. Check the reviewed slot, including
// all saved portion metadata, before replacing the local view.
function scheduleChangeConfirmed(response,data,path,{id,timezone,value,copies}){
  const medication=path==='/api/medication-plans';
  const plans=medication?data?.medicationPlans:data?.routines;
  const record=x=>x!==null&&typeof x==='object'&&!Array.isArray(x);
  if(response.status!==200||response.redirected||!record(data)||Object.hasOwn(data,'error')||
     !record(data.days)||!record(plans)||!timezone||data.settings?.timezone!==timezone||
     (medication&&data.profile?.chronic_illness!==true))return false;
  return value===null?!Object.hasOwn(plans,id):
    Object.hasOwn(plans,id)&&sameSavedRecord(plans[id],value)&&
      (copies===undefined||scheduleCopies(plans,value)===copies+1);
}
function scheduleUnconfirmed(){
  return copy('Schedule change not confirmed. Copy any edits, reload and check your schedules before trying again.',
    'Zeitplanänderung nicht bestätigt. Eingaben kopieren, neu laden und vor einem neuen Versuch die Zeitpläne prüfen.');
}
function scheduleConflict(error){
  if(error.message==='schedule count changed')return copy(
    'The number of matching schedules changed. Reload and check before adding another.',
    'Die Anzahl übereinstimmender Zeitpläne hat sich geändert. Neu laden und vor dem Hinzufügen prüfen.');
  return error.message==='diary time zone changed'?
    copy('Diary time zone changed. Schedule not saved. Reload and check the time.',
      'Tagebuch-Zeitzone geändert. Zeitplan nicht gespeichert. Neu laden und Uhrzeit prüfen.'):
    copy('Schedule changed. Reload first.','Zeitplan geändert. Bitte neu laden.');
}
// Reuse the encrypted editor's reference checks, but retain the full
// signed-in item (including serving information and imported metadata).
function routinePortions(items,resize){
  if(!Object.keys(resize).length)return items;
  const keep=items.map((_,i)=>i);
  return validResizes(items,keep,resize)?selectedPortions(items,{keep,resize}):null;
}
function routineEditor(date,key){
  const timezone=DATA.settings.timezone;
  const previous=key?DATA.routines?.[key]:null;
  if(key&&!previous)return;
  const id=key||crypto.randomUUID().replaceAll('-','');
  const title=copy('Recurring meal','Regelmäßige Mahlzeit');
  const host=document.getElementById('drawerContent'),choices=[];
  let canResize=false;
  function group(label,meals,checked=false){
    const lines=meals.filter(m=>m.items?.length).map(meal=>{
      const index=choices.push(meal)-1;
      const grams=meal.items.map((item,i)=>{
        const g=savedGrams(item);
        if(!scaledSavedPortion(item,g))return '';
        canResize=true;
        return `<label>${i+1}. ${esc(routineProduct(item))} (g)
          <input class="logger-input" type="number" min="0.1" max="100000" step="0.1"
            data-resize="${i}" value="${g}" required ${checked?'':'disabled'}></label>`;
      }).join('');
      return `<div class="routine-choice"><label><input type="checkbox" name="part" value="${index}" ${checked?'checked':''}>
        <span>${esc(meal.name)} · <b data-energy></b>
        <small data-amounts></small></span></label>
        ${grams?`<div class="routine-grams" ${checked?'':'hidden'}>${grams}</div>`:''}</div>`;
    });
    return lines.length?`<fieldset><legend>${esc(label)}</legend>${lines.join('')}</fieldset>`:'';
  }
  const parts=group(copy('Saved portions','Gespeicherte Portionen'),(previous?.items||[]).map(item=>({name:item.name,items:[item]})),true)
    +group(date,DATA.days[date]?.meals||[])+group(i18n('favorites'),favorites());
  host.innerHTML=`<form id="routineForm">
    <h2>${title}</h2>
    <small>${copy('Diary time zone','Tagebuch-Zeitzone')}: ${esc(timezone)}</small>
    <label class="field">${copy('Name','Name')}<input class="logger-input" name="title" required aria-describedby="routineNameLimit"></label>
    <small id="routineNameLimit" data-name-limit role="status" hidden></small>
    <label class="field">${copy('Meal time','Uhrzeit')}<input class="logger-input" type="time" required name="clock" value="${esc(previous?.time||'08:00')}"></label>
    <fieldset class="routine-week"><legend>${copy('Repeat on','Wiederholen am')}</legend>
      ${routineWeek().map((day,i)=>`<label><input name="weekday" type="checkbox" value="${i+1}" ${(previous?.weekdays||[routineWeekday(date)]).includes(i+1)?'checked':''}>${day}</label>`).join('')}
    </fieldset>
    <p>${copy('Combine one or more entries. Portions are copied, not added automatically.',
      'Einen oder mehrere Einträge kombinieren. Portionen werden kopiert, nicht automatisch eingetragen.')}</p>
    ${canResize?`<small>${copy('Select a meal to adjust grams where available. Only the schedule changes.',
      'Mahlzeit auswählen und Gramm anpassen, falls verfügbar. Nur der Zeitplan ändert sich.')}</small>`:''}
    ${parts||copy('Log a meal first or choose a day with meals.','Zuerst eine Mahlzeit eintragen oder einen Tag mit Mahlzeiten wählen.')}
    <output></output><div role="alert"></div>
    <button class="logger-add" type="submit" ${parts?'':'disabled'}>${copy('Save routine','Zeitplan speichern')}</button>
    ${previous?`<button class="small-btn" id="removeRoutine" type="button">${copy('Delete routine','Zeitplan löschen')}</button>`:''}
  </form>`;
  const form=host.querySelector('form'),error=form.querySelector('[role=alert]');
  form.elements.title.value=previous?.name||'';
  const checkName=wireMealTitle(form,form.elements.title,copy);
  const selected=name=>Array.from(form.querySelectorAll('input[name="'+name+'"]:checked'),box=>Number(box.value));
  const groups=form.querySelectorAll('.routine-choice');
  function portions(){
    const result=[];
    for(const index of selected('part')){
      const items=choices[index].items;
      const adjusted=routinePortions(items,portionChanges(groups[index],items));
      if(!adjusted)return null;
      result.push(...adjusted);
    }
    return result;
  }
  const checkGrams=copy('Check the portion weights.','Portionsgewichte prüfen.');
  function preview(group){
    const box=group.querySelector('[name=part]'),original=choices[box.value].items;
    const controls=group.querySelector('.routine-grams');
    if(controls){
      controls.hidden=!box.checked;
      for(const input of controls.querySelectorAll('input'))input.disabled=!box.checked;
    }
    const adjusted=box.checked?routinePortions(original,portionChanges(group,original)):original;
    group.querySelector('[data-energy]').textContent=adjusted?reviewEnergy(adjusted):'—';
    group.querySelector('[data-amounts]').textContent=adjusted?
      adjusted.map(item=>routinePortionLabel(item)+' · '+portionNutritionText(item)).join(' / '):checkGrams;
  }
  function total(){
    const items=portions();
    form.querySelector('output').textContent=!items?checkGrams:items.length?items.length+' · '+reviewEnergy(items):'0';
  }
  for(const group of groups){
    group.oninput=()=>{preview(group);total()};
    preview(group);
  }
  total();
  let busy=false;
  async function save(value){
    if(busy)return;
    busy=true;
    try{
      const change=reviewedScheduleChange({id,expected:previous,value,timezone},false);
      if(!change)return;
      form.inert=true;
      await apiPost('/api/routines',change);
      if(!form.isConnected)return;
      closeDrawer();
      showToast(value?copy('Routine saved','Zeitplan gespeichert'):copy('Routine deleted','Zeitplan gelöscht'));
    }catch(err){
      error.textContent=err.diaryChanged?err.message:
        err.status===409?scheduleConflict(err):
        scheduleUnconfirmed();
    }finally{busy=false;form.inert=false}
  }
  form.onsubmit=event=>{
    event.preventDefault();
    const name=editedMealName(form.elements.title.value,previous?.name),time=form.elements.clock.value;
    if(!checkName(name))return;
    const weekdays=selected('weekday'),items=portions();
    if(!items){error.textContent=checkGrams;return}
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
  // A note or symptom response can replace DATA without redrawing this list.
  const editors=host.querySelectorAll('[data-edit-routine]');
  if(!editors.length)return;
  const displayed=structuredClone(DATA.routines),zone=DATA.settings.timezone;
  const changed=id=>zone!==DATA.settings.timezone||!sameSavedRecord(displayed[id],DATA.routines?.[id]);
  const review=()=>copy('Recurring meal changed. Reload and check the diary.',
    'Regelmäßige Mahlzeit geändert. Neu laden und Tagebuch prüfen.');
  editors.forEach(button=>{
    const id=button.dataset.editRoutine;
    button.onclick=()=>{
      if(!button.isConnected)return;
      if(changed(id))return showToast(review());
      routineEditor(date,id);
    };
  });
  host.querySelectorAll('[data-log-routine]').forEach(button=>{
    const id=button.dataset.logRoutine;
    button.onclick=async()=>{
      if(button.disabled||!button.isConnected)return;
      const epoch=authEpoch;
      button.disabled=true;
      try{
        const meal=routineMeal(id,displayed[id]);
        const result=await apiPost('/api/meals',()=>{
          // Check after earlier writes finish, before sending or queuing.
          if(changed(id)||DATA.days[date]?.meals?.some(m=>m.routineId===id))
            throw Object.assign(new Error(review()),{status:409});
          return {action:'logRoutine',date,id,expected:displayed[id],timezone:zone};
        });
        if(epoch===authEpoch)showToast(result.queued?queuedMessage():
          sameRoutineOccurrence(result.days[date],meal)?copy('In diary','Im Tagebuch'):
          copy('Meal differs or is missing. Check the diary.','Mahlzeit weicht ab oder fehlt. Tagebuch prüfen.'));
      }catch(error){
        if(epoch===authEpoch)showToast(error.status===409?(error.diaryChanged?error.message:review()):
          copy('Not confirmed. Reload to check.','Nicht bestätigt. Bitte neu laden.'));
        button.disabled=false;
      }
    };
  });
}
