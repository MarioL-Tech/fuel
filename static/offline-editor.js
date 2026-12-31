// Persist the exact operation, including its id, before any network send.
// A lost response leaves it frozen: retries must use the original receipt.
function vaultOperation(data,entry){
  const op={generation:data.generation,id:entry.id,date:entry.date,field:entry.field,value:entry.value,expected:entry.expected??null};
  if(entry.copies!==undefined)op.copies=entry.copies;
  if(entry.field==='weight'&&entry.expectedTargets!==undefined)op.expectedTargets=entry.expectedTargets;
  return op;
}
function vaultWeightConflict(){
  return vaultText('Nutrition targets changed. Weight not updated. Reload and compare the diary before discarding.',
    'Ziele geändert. Gewicht nicht aktualisiert. Neu laden und vor dem Verwerfen das Tagebuch vergleichen.');
}
function vaultWeightQuestion(entry){
  const tr=vaultText,targets=entry.expectedTargets;
  const action=entry.value===null?tr('Remove this weight from Fuel?','Dieses Gewicht aus Fuel löschen?'):
    tr('Save this weight in Fuel?','Dieses Gewicht in Fuel speichern?');
  if(!targets)return action+'\n'+tr('Older request without a target check. Retrying can replace manual targets.',
    'Ältere Anfrage ohne Zielprüfung. Erneutes Senden kann manuelle Ziele ersetzen.');
  const notice=entry.sent?tr('Retry the same request. Original targets:','Dieselbe Anfrage erneut senden. Ursprüngliche Ziele:'):
    tr('With a profile, the latest remaining weight can replace these targets, including manual edits:',
      'Mit Profil kann das neueste verbleibende Gewicht diese Ziele ersetzen, auch manuelle Änderungen:');
  return action+'\n'+notice+' '+profileTargetValues(targets);
}
function vaultScheduleCopies(entry){
  const medication=entry.field==='medicationPlan';
  return loadedScheduleCopies(medication?entry.value.plan:entry.value,medication);
}
function vaultScheduleConflict(processed){
  return processed?vaultText('Schedule processed. The number of matches changed. Check schedules; do not send again.',
    'Zeitplan verarbeitet. Anzahl der Treffer geändert. Zeitpläne prüfen; nicht erneut senden.'):
    vaultText('Not added. The number of matching schedules changed. Reload and check schedules.',
      'Nicht hinzugefügt. Anzahl übereinstimmender Zeitpläne geändert. Neu laden und Zeitpläne prüfen.');
}
function vaultSingleMeal(row){
  return row?.field==='meal'&&!row.sent&&!row.conflict&&!row.value.routineId&&row.value.items.length===1;
}
function combineVaultMeals(rows,indices,title,time){
  const name=title.trim(),chosen=new Set(indices);
  const parts=rows.filter((_,i)=>chosen.has(i));
  if(!name||mealTitleTooLong(name)||!/^([01]\d|2[0-3]):[0-5]\d$/.test(time)||
     parts.length<2||parts.length>20||parts.length!==indices.length||
     parts.some(row=>!vaultSingleMeal(row)||row.date!==parts[0].date))throw Error();
  const group={id:crypto.randomUUID().replaceAll('-',''),date:parts[0].date,field:'meal',
    // Keep original portion times and sources locally for reversible editing.
    portions:parts.map(({value:{time,source},label})=>({time,source,label})),
    value:{name,time,source:'offline',items:parts.map(row=>row.value.items[0])}};
  return rows.flatMap((row,i)=>row===parts[0]?[group]:chosen.has(i)?[]:[row]);
}
function splitVaultMeal(rows,index){
  const row=rows[index];
  if(row?.field!=='meal'||row.sent||row.conflict||row.value.routineId||
     !row.portions||row.portions.length!==row.value.items.length)throw Error();
  const parts=row.value.items.map((item,i)=>({
    id:crypto.randomUUID().replaceAll('-',''),field:'meal',date:row.date,
    label:row.portions[i].label,
    value:{name:item.name,time:row.portions[i].time,source:row.portions[i].source,items:[item]}
  }));
  return [...rows.slice(0,index),...parts,...rows.slice(index+1)];
}
function vaultLabels(){
  const tr=vaultText;
  return {weight:tr('Weight','Gewicht'),note:tr('Daily note','Tagesnotiz'),
    dailySymptoms:tr('Daily pain and symptoms','Tägliche Schmerzen und Symptome'),
    routine:tr('Recurring meals and portions','Regelmäßige Mahlzeiten und Portionen'),
    attack:tr('Migraine attacks · triggers and medication notes','Migräneattacken · Auslöser und Medikamentennotizen'),
    dose:tr('Medication · schedules, records and notes','Medikamente · Zeitpläne, Einträge und Notizen'),
    sleep:tr('Sleep · wake date','Schlaf · Aufwachdatum'),wellbeing:tr('Energy & PEM','Energie & PEM')};
}
function vaultSymptomFlags(){
  const tr=vaultText;
  return {fatigue:tr('Fatigue','Erschöpfung'),tiredness:tr('Tiredness','Müdigkeit'),
    nausea:tr('Nausea','Übelkeit'),light_sensitivity:tr('Light sensitivity','Lichtempfindlichkeit'),
    dizziness:tr('Dizziness','Schwindel')};
}
function vaultRatings(){
  return {energy:vaultText('Energy','Energie'),fatigue:vaultText('Fatigue','Erschöpfung'),exertion:vaultText('Exertion','Anstrengung')};
}
function vaultPem(){
  return {yes:vaultText('Yes','Ja'),no:vaultText('No','Nein'),unsure:vaultText('Unsure','Unsicher')};
}
// Mirror server.resized_portion. Never use a current catalog, serving size
// or rounded display value as the source for an earlier intake.
function savedGrams(item){
  if(typeof item.qty!=='string'||!/^\d{1,6}(?:\.\d)? g$/.test(item.qty))return null;
  const g=parseFloat(item.qty);
  return g>=0.1&&g<=100000?g:null;
}
function scaledSavedPortion(item,grams){
  const old=savedGrams(item),ref=item.per100;
  if(!old||!ref||item.override!==undefined&&item.override!==false||
     !Number.isFinite(grams)||grams<0.1||grams>100000||!Number.isInteger(grams*10))return null;
  const amounts={};
  for(const key of ['kcal','protein','carbs','fat',...MICRO.map(([k])=>k)]){
    const base=ref[key],amount=item[key];
    if(base==null&&amount==null)continue;
    const limit=key==='kcal'?1000:['protein','carbs','fat','sugars','fiber','sat_fat'].includes(key)?100:100000;
    if(!Number.isFinite(base)||base<0||base>limit||amount!==base*(old/100))return null;
    amounts[key]=base*(grams/100);
    if(base&&(!amount||!amounts[key]))return null;
  }
  return Object.keys(amounts).length?{...item,...amounts,qty:grams.toFixed(1)+' g'}:null;
}
function selectedPortions(items,{keep,add=[],resize={}}){
  return [...keep.map(i=>Object.hasOwn(resize,i)?scaledSavedPortion(items[i],resize[i]):items[i]),...add];
}
function validResizes(items,keep,resize){
  const retained=new Set(keep.map(String));
  return Object.entries(resize).every(([k,g])=>retained.has(k)&&savedGrams(items[k])!==g&&scaledSavedPortion(items[k],g));
}
function showSavedPortions(form,items){
  const prefix=form.closest('details').id+'-amount-';
  form.querySelector('.private-keep').innerHTML=`<legend>${vaultText('Keep portions','Portionen behalten')}</legend>`+
    items.map((item,i)=>{
      const grams=savedGrams(item),adjustable=scaledSavedPortion(item,grams);
      const saved=vaultEntrySummary({field:'meal',value:{name:item.name||'—',items:[item]}});
      return `<label class="vault-join"><input name="keep" type="checkbox" checked value="${i}">
        ${i+1}. ${adjustable?vaultText('Saved: ','Gespeichert: '):''}${esc(saved)}</label>
        ${adjustable?`<label>Portion ${i+1} · ${esc(routineProduct(item)||'—')} (g)
          <input type="number" data-resize="${i}" aria-describedby="${prefix+i}" value="${grams}" min="0.1" max="100000" step="0.1" required></label>
          <small class="vault-value" id="${prefix+i}" role="status"></small>`:''}`;
    }).join('');
  for(const input of form.querySelectorAll('[data-resize]')){
    const index=input.dataset.resize,item=items[index];
    const box=form.querySelector('[name=keep][value="'+index+'"]');
    const preview=form.querySelector('#'+prefix+index);
    function update(){
      input.disabled=!box.checked;
      const grams=input.valueAsNumber;
      if(input.disabled||grams===savedGrams(item)){
        preview.textContent='';
        return;
      }
      const adjusted=scaledSavedPortion(item,grams);
      preview.textContent=adjusted?vaultText('New: ','Neu: ')+vaultPortionAmounts(adjusted):
        vaultText('Check grams.','Gramm prüfen.');
    }
    box.onchange=input.oninput=update;
  }
}
function portionChanges(form,items){
  const resize={};
  for(const input of form.querySelectorAll('[data-resize]:enabled')){
    const i=input.dataset.resize;
    if(input.valueAsNumber!==savedGrams(items[i]))resize[i]=input.valueAsNumber;
  }
  return resize;
}
function correctedMeal({expected,value}){
  return {...expected,name:value.name,time:value.time,items:selectedPortions(expected.items,value)};
}
function sameSavedRecord(a,b){
  if(a===b)return true;
  if(!a||!b||typeof a!=='object'||typeof b!=='object'||Array.isArray(a)!==Array.isArray(b))return false;
  const keys=Object.keys(a);
  return keys.length===Object.keys(b).length&&keys.every(k=>Object.hasOwn(b,k)&&sameSavedRecord(a[k],b[k]));
}
function mealCorrectionChoices(data){
  if(!data.editMeals)return [];
  return data.days.flatMap(({date,originalMeals})=>(originalMeals||[]).flatMap((meal,index)=>
    !meal.items?.length||data.pending.some(row=>row.date===date&&
      (row.field==='mealRemoval'||row.field==='mealCorrection'&&row.value.index===index))
      ?[]:[{date,index,meal}]));
}
function mealRemovalDraft(data,{date,index,meal}){
  // Removal shifts later indices. Resolve other corrections for this date first.
  const meals=vaultBase(data,date,'originalMeals');
  if(!data.editMeals||!meal?.items?.length||meals?.[index]!==meal||
     meals.some((other,i)=>i!==index&&sameSavedRecord(other,meal))||
     data.pending.some(row=>row.date===date&&['mealCorrection','mealRemoval'].includes(row.field)))return null;
  const row={field:'mealRemoval',date,id:crypto.randomUUID().replaceAll('-',''),
    expected:structuredClone(meal),value:{index}};
  return new TextEncoder().encode(JSON.stringify(vaultOperation(data,row))).length<=1000000?row:null;
}
function movableMeals(data,date){
  return data.pending.filter(row=>row.date===date&&privatePlanEligible(row));
}
// Also trim Python's extra whitespace. An unchanged original may be longer
// or include whitespace that must survive a time or portion correction.
function correctionTitle(text,original){
  const name=editedMealName(text,original);
  const space=/[\s\u001c-\u001f\u0085]/;
  let start=0,end=name.length;
  while(start<end&&space.test(name[start]))start++;
  while(end>start&&space.test(name[end-1]))end--;
  const rename=name.slice(start,end);
  const keepName=name===original&&(name!==rename||mealTitleTooLong(name));
  return {name:keepName?name:rename,keepName};
}
function mealCorrectionDraft(data,choice,name,time,keep,move=[],resize={}){
  const {date,index,meal}=choice;
  const eligible=movableMeals(data,date);
  if(new Set(move).size!==move.length||move.some(row=>!eligible.includes(row)))throw Error();
  const add=move.flatMap(row=>row.value.items.map(privateRoutinePortion));
  const count=keep.length+add.length;
  const changes=Object.keys(resize);
  const title=correctionTitle(name,meal.name);
  name=title.name;
  if(!title.keepName&&mealTitleTooLong(name))throw Error();
  if(!mealCorrectionChoices(data).some(c=>c.date===date&&c.index===index&&c.meal===meal)||
     !name||!/^([01]\d|2[0-3]):[0-5]\d$/.test(time)||count<1||count>100||
     keep.some((i,j)=>!Number.isInteger(i)||!meal.items[i]||(j&&keep[j-1]>=i))||
     !validResizes(meal.items,keep,resize)||
     (!changes.length&&!add.length&&name===meal.name&&time===meal.time&&keep.length===meal.items.length))throw Error();
  const row={field:'mealCorrection',date,id:crypto.randomUUID().replaceAll('-',''),
    expected:structuredClone(meal),value:{index,name,time,keep}};
  if(title.keepName)row.value.keepName=true;
  if(add.length)row.value.add=add;
  if(changes.length)row.value.resize={...resize};
  if(new TextEncoder().encode(JSON.stringify(vaultOperation(data,row))).length>1000000)throw Error();
  return row;
}
function mealCorrectionText(meal){
  return [String(meal.time||'—')+' · '+meal.name,...meal.items.map((item,i)=>
    (i+1)+'. '+vaultEntrySummary({field:'meal',value:{name:item.name||'—',items:[item]}}))].join('\n');
}
function mealCorrectionForm(choices){
  const tr=vaultText;
  return `<details class="private-plan" id="privateMealCorrection"><summary>${tr('Correct a logged meal','Mahlzeit korrigieren')}</summary>
    <form autocomplete="off">
      <label>${tr('Saved meal','Gespeicherte Mahlzeit')}<select name="slot" required><option value="">${tr('Choose','Auswählen')}</option>
        ${choices.map(({date,index,meal},i)=>`<option value="${i}">${esc(date+' · #'+(index+1)+' · '+(meal.time||'—')+' · '+meal.name)}</option>`).join('')}
      </select></label>
      <div hidden>
        <label>${tr('Meal name','Name der Mahlzeit')}<input name="titleText" aria-describedby="correctionTitleLimit" required></label>
        <small id="correctionTitleLimit" data-name-limit role="status" hidden></small>
        <label>${tr('Time','Uhrzeit')}<input name="clock" type="time" required></label>
        <fieldset class="private-keep"></fieldset>
        <small>${tr('Edit grams only where saved per-100 g values match the original portion. For other changes, move a replacement below.',
          'Gramm nur ändern, wenn gespeicherte Werte pro 100 g zur Originalportion passen. Sonst unten eine Ersatzportion verschieben.')}</small>
        <small>${tr('Unchecked portions will be removed. Schedules stay unchanged.',
          'Nicht ausgewählte Portionen werden entfernt. Zeitpläne bleiben unverändert.')}</small>
        <fieldset class="private-add"></fieldset>
        <button class="small-btn" type="submit">${tr('Draft correction','Korrektur vormerken')}</button>
        <button class="small-btn" type="button" data-remove-meal>${tr('Draft removal of entire meal','Gesamte Mahlzeit zum Löschen vormerken')}</button>
        <p role="alert"></p>
      </div>
    </form></details>`;
}
function wireMealCorrection(form,data,choices,save){
  const f=form.elements,tr=vaultText,error=form.querySelector('[role=alert]');
  const checkName=wireMealTitle(form,f.titleText,tr,()=>{
    const title=correctionTitle(f.titleText.value,choices[f.slot.value]?.meal.name);
    return title.keepName?'':title.name;
  });
  form.querySelector('[data-remove-meal]').onclick=()=>{
    const choice=choices[f.slot.value];
    if(!choice)return;
    const row=mealRemovalDraft(data,choice);
    if(!row){
      error.textContent=tr('Cannot draft removal. Check for identical meals, pending meal changes on this date or oversized entries.',
        'Löschung nicht möglich. Identische Mahlzeiten, offene Mahlzeitenänderungen an diesem Tag oder zu große Einträge prüfen.');
      return;
    }
    if(confirm(row.date+' · '+vaultEntrySummary(row)+'\n'+tr('Save removal locally? Unsaved edits reset.',
      'Löschung lokal vormerken? Ungespeicherte Änderungen werden verworfen.')))save(row);
  };
  f.slot.onchange=()=>{
    const choice=choices[f.slot.value];
    form.querySelector('div').hidden=!choice;
    error.textContent='';
    if(!choice)return;
    f.titleText.value=choice.meal.name;
    f.titleText.oninput();
    f.clock.value=choice.meal.time||'';
    showSavedPortions(form,choice.meal.items);
    form.querySelector('.private-add').innerHTML=`<legend>${tr('Move portions here','Portionen hierher verschieben')}</legend>
      <small>${tr('Save a meal draft for this date first. Selected drafts become part of this correction instead of separate meals.',
        'Zuerst einen Mahlzeitenentwurf für diesen Tag speichern. Ausgewählte Entwürfe werden Teil der Korrektur statt eigener Mahlzeiten.')}</small>`+
      movableMeals(data,choice.date).map((row,i)=>`<label class="vault-join">
        <input name="move" type="checkbox" value="${i}">${esc(vaultEntrySummary(row))}</label>`).join('');
  };
  form.onsubmit=event=>{
    event.preventDefault();
    const choice=choices[f.slot.value];
    if(!choice||!checkName())return;
    const sources=movableMeals(data,choice.date);
    const move=Array.from(form.querySelectorAll('[name=move]:checked'),box=>sources[Number(box.value)]);
    const keep=Array.from(form.querySelectorAll('[name=keep]:checked'),box=>Number(box.value));
    const resize=portionChanges(form,choice.meal.items);
    let row;
    try{row=mealCorrectionDraft(data,choice,f.titleText.value,f.clock.value,keep,move,resize)}
    catch{error.textContent=tr('Check changes, grams, size and 1–100 portions in total.',
      'Änderungen, Gramm, Größe und insgesamt 1–100 Portionen prüfen.');return}
    if(confirm(row.date+' · '+vaultEntrySummary(row)+'\n'+tr('Save locally? Unsaved fields reset.',
      'Lokal speichern? Ungespeicherte Felder werden zurückgesetzt.')))save(row,move);
  };
}
// List positions distinguish even identical drafts. Keep free text (especially
// notes) in the review, not in every button name and local discard prompt.
function vaultEntryNumber(index){
  return vaultText('Entry ','Eintrag ')+(index+1);
}
function vaultEntryHeading(entry,index){
  const {field,date,value}=entry,tr=vaultText,number=vaultEntryNumber(index);
  if(field==='routinePlan'||field==='routineChange')return number+' · '+tr('Meal schedule','Mahlzeitenplan');
  if(field==='medicationPlan')return number+' · '+tr('Medication schedule','Medikamentenplan');
  const kind=field==='water'?tr('Water','Wasser')+' +'+value+' ml':{
    waterTotal:tr('Water total','Wassermenge gesamt'),
    meal:tr('Meal','Mahlzeit'),mealCorrection:tr('Meal correction','Mahlzeitenkorrektur'),
    mealRemoval:tr('Meal','Mahlzeit'),dose:tr('Medication','Medikament'),attack:tr('Migraine attack','Migräneattacke')
  }[field]||vaultLabels()[field];
  return [number,date,kind,isVaultRemoval(entry)&&tr('Removal draft','Vorgemerkte Löschung')].filter(Boolean).join(' · ');
}
function vaultPortionAmounts(item){
  return (item.qty||'—')+' · '+vaultAmount(item.kcal)+' kcal · '+
    vaultAmount(item.protein)+' g '+vaultText('protein','Eiweiß')+' · '+vaultAmount(item.carbs)+' g '+vaultText('carbs','Kohlenhydrate')+
    ' · '+vaultAmount(item.fat)+' g '+vaultText('fat','Fett');
}
function vaultEntrySummary(entry){
  if(entry.field==='mealRemoval')return vaultText('Remove entire meal','Gesamte Mahlzeit entfernen')+' #'+(entry.value.index+1)+
    '\n'+mealCorrectionText(entry.expected)+'\n'+vaultText(
      'Sends the full meal including notes. No undo. Schedule unchanged; a logging prompt may return.',
      'Sendet die vollständige Mahlzeit mit Notizen. Nicht rückgängig zu machen. Zeitplan unverändert; Eintrag kann wieder angeboten werden.');
  if(entry.field==='mealCorrection')return vaultText('Correct meal','Mahlzeit korrigieren')+' #'+(entry.value.index+1)+
    '\n'+vaultText('Before: ','Bisher: ')+mealCorrectionText(entry.expected)+'\n'+
    vaultText('After: ','Danach: ')+mealCorrectionText(correctedMeal(entry))+'\n'+
    (entry.value.add?vaultText('Moved drafts are not separate meals. Discarding this correction also discards them.',
      'Verschobene Entwürfe sind keine eigenen Mahlzeiten. Beim Verwerfen der Korrektur gehen sie ebenfalls verloren.')+'\n':'')+
    vaultText('Sends the full original meal including notes. Schedule unchanged.',
      'Sendet die vollständige ursprüngliche Mahlzeit mit Notizen. Zeitplan unverändert.');
  if(entry.field==='routineChange')return privateRoutineReview(entry);
  if(entry.field==='medicationPlan')return vaultPlanSummary(entry);
  if(entry.field==='routinePlan')return (entry.expected?.timezone||
    vaultText('Older draft: time zone not checked.','Älterer Entwurf: Zeitzone wird nicht geprüft.'))+'\n'+privatePlanSummary(entry.value);
  if(entry.field==='water')return '+'+entry.value+' ml';
  if(entry.field==='waterTotal')return vaultText('Water total','Wassermenge gesamt')+' · '+entry.value+' ml';
  const {field,value}=entry,label=vaultLabels()[field];
  if(isVaultRemoval(entry)){
    const action=vaultText('Remove saved entry','Gespeicherten Eintrag entfernen');
    if(field==='weight')return action+' · '+label+' · '+vaultText('May recalculate targets.','Ziele können neu berechnet werden.');
    if(field==='dailySymptoms')return action+' · '+vaultText('All daily pain and symptom answers.','Alle täglichen Schmerz- und Symptomangaben.');
    if(field==='dose')return action+' · '+vaultText('Dose record only. Schedule unchanged. Not a dosing instruction.',
      'Nur Einnahmeeintrag. Zeitplan unverändert. Keine Dosierungsanweisung.');
    return action+' · '+(field==='attack'?vaultText('Migraine attack','Migräneattacke'):label);
  }
  if(field==='dailySymptoms'){
    const answers=vaultPem();
    return [vaultText('Pain','Schmerz')+': '+(value.pain??'—'),...Object.entries(vaultSymptomFlags()).map(
      ([key,title])=>title+': '+(value[key]==null?'—':value[key]?answers.yes:answers.no))].join(' · ');
  }
  if(field==='attack')return vaultAttackSummary(value.entry||value);
  if(field==='dose'){
    const text=vaultDoseSummary(value.entry||value),plan=value.plan;
    if(!plan)return text;
    const week=vaultText(['Mon','Tue','Wed','Thu','Fri','Sat','Sun'],['Mo','Di','Mi','Do','Fr','Sa','So']);
    return text+'\n'+vaultText('Compare schedule','Zeitplan abgleichen')+': '+plan.name+' · '+plan.dose+' · '+
      plan.time+' · '+plan.weekdays.map(d=>week[d-1]).join(' ')+' · '+plan.start+' – '+(plan.end||'…');
  }
  if(field==='weight')return label+': '+value+' kg';
  if(field==='note')return label+': '+value;
  if(field==='sleep')return label+': '+sleepDuration(value.minutes)+(value.quality?' · '+vaultText('Quality','Qualität')+' '+value.quality+'/5':'');
  if(field==='wellbeing')return Object.entries(vaultRatings()).map(([key,title])=>title+': '+(value[key]??'—')).join(' · ')+
    ' · PEM: '+(vaultPem()[value.pem]||'—');
  const meal=entry.value,item=meal.items[0];
  if(meal.routineId||meal.items.length>1){
    return [meal.time+' · '+meal.name,...meal.items.map((part,i)=>vaultEntrySummary({
      label:entry.portions?.[i].label,
      field:'meal',value:{time:'',name:part.name||'—',items:[part]}
    }))].join('\n');
  }
  const identity=[meal.name,item.brand,item.code,item.source==='My foods'?vaultText('My foods','Meine Lebensmittel'):item.source].filter(Boolean).join(' · ');
  const summary=(meal.time?meal.time+' · ':'')+identity+' · '+vaultPortionAmounts(item);
  if(!entry.label)return summary;
  // These are the scaled totals, not the numbers on the package.
  const names=labelExtras(vaultText);
  return summary+['sugars','sat_fat','fiber','sodium_mg'].map(key=>
    ' · '+names[key]+': '+(item[key]==null?'—':vaultAmount(item[key])+(key==='sodium_mg'?' mg':' g'))).join('');
}
function vaultBase(data,date,field){
  if(field==='waterTotal')field='water';
  return data.days.find(day=>day.date===date)?.[field]??null;
}
function waterDraftConflict(rows,entry,editing){
  return rows.some((row,i)=>i!==editing&&row.date===entry.date&&
    (row.field==='waterTotal'&&['water','waterTotal'].includes(entry.field)||
     row.field==='water'&&entry.field==='waterTotal'));
}
function isKeyedRemoval(entry){
  return ['attack','dose'].includes(entry.field)&&entry.value?.entry===null;
}
function isDailyRemoval(entry){
  return ['weight','note','dailySymptoms'].includes(entry.field)&&entry.value===null;
}
function isVaultRemoval(entry){
  if(entry.field==='mealRemoval')return true;
  return isDailyRemoval(entry)||isKeyedRemoval(entry)||(['sleep','wellbeing'].includes(entry.field)&&entry.value===null);
}
function vaultRemoval(data,date,field,key){
  if(!data.scope?.includes(field))return null;
  const keyed=field==='dose'||field==='attack';
  const value=keyed?{key,entry:null}:null;
  if(!isVaultRemoval({field,value}))return null;
  if(keyed&&!/^[0-9a-f]{32}$/.test(key))return null;
  const expected=keyed?vaultBase(data,date,field+'s')?.[key]:vaultBase(data,date,field);
  if(expected==null||data.pending.some(row=>row.date===date&&row.field===field&&
     (!keyed||row.value.key===key)))return null;
  return {date,field,value,expected};
}
function vaultRemovalSurvives(day,op){
  if(op.field==='mealRemoval')return !!day?.meals?.some(meal=>sameSavedRecord(meal,op.expected)||
    (op.expected.routineId&&op.expected.routineId===meal.routineId));
  if(op.field==='dailySymptoms')return day?.symptoms!=null;
  return isKeyedRemoval(op)?day?.[op.field+'s']?.[op.value.key]!=null:day?.[op.field]!=null;
}
// Compare the wire meal (optional undefined fields disappear in JSON).
// An ordinary append has no stable position or ID: absence is conclusive,
// but an identical meal might be a different entry.
function returnedMealMatches(day,meal){
  if(meal.routineId)return sameRoutineOccurrence(day,meal);
  const sent=JSON.parse(JSON.stringify(meal));
  return !!day?.meals?.some(saved=>sameSavedRecord(saved,sent));
}
// Check the returned diary, not the refreshed 30-day projection. A receipt
// can outlive a record. Relative glasses have no stable value to compare.
function receiptMismatch(day,{field,value}){
  const keyed=field==='dose'||field==='attack';
  if(field==='dailySymptoms')field='symptoms';
  if(!keyed&&!['sleep','wellbeing','weight','note','symptoms'].includes(field))return null;
  const current=(keyed?day?.[field+'s']?.[value.key]:day?.[field])??null;
  return sameSavedRecord(current,keyed?value.entry:value)?null:{error:'processed',current};
}
// Never use loadCore/loadAustria here: the signed-in loaders can go online.
function wireVaultPhoto(form,currentCopy){
  return wireCodePhoto({
    file:form.elements.barcodePhoto,status:form.querySelector('#vaultPhotoStatus'),use:form.querySelector('#vaultUseCode'),
    available:()=>form.isConnected&&form.elements.kind.value==='catalog'&&currentCopy(),
    tr:vaultText,message:vaultText('Check the digits. Searching replaces the current selection.',
      'Ziffern prüfen. Die Suche ersetzt die aktuelle Auswahl.'),
    action:vaultText('Search offline: ','Offline suchen: '),
    accept:code=>{
      form.elements.query.value=code;
      form.querySelector('#vaultSearch').click();
    }
  });
}
// Share reads within one unlocked editor, not across locks or device checks.
// Retry missing indexes only on the next search, never in the background.
async function vaultCatalogs(state={}){
  if(state.pending)return state.pending;
  if(state.core&&state.market)return [state.core,state.market];
  state.pending=readVaultCatalogs(state);
  try{return await state.pending}
  finally{state.pending=null}
}
async function readVaultCatalogs(state){
  const name=await activeShellName().catch(()=>null);
  if(!name)return [];
  if(state.name!==name){
    state.name=name;
    state.core=state.market=null;
  }
  async function cached(path,index){
    const response=await caches.match(path,{cacheName:name});
    const catalog=response?.ok?index(await response.json()):null;
    return catalog?.entries.length?catalog:null;
  }
  [state.core,state.market]=await Promise.all([
    state.core??cached('/static/foods.json',indexCore).catch(()=>null),
    state.market??cached('/static/austria.json',indexAustria).catch(()=>null)
  ]);
  return [state.core,state.market];
}
function vaultLabelPortion(fields){
  const name=fields.labelName.value.trim(),tr=vaultText;
  if(!name)throw new RangeError(tr('Enter a food name.','Lebensmittel eingeben.'));
  const limit=foodNameLimit(name,tr);
  if(limit)throw new RangeError(limit);
  const {per100,salt}=readLabelInputs(fields,tr,'printed_');
  const source=tr('Typed label','Manuell eingegebenes Etikett');
  const item=localFoodPortion({name,source,per100},fields.labelGrams.valueAsNumber);
  // Keep the original salt locally. Never reverse a rounded sodium conversion.
  return {label:{salt},value:{name,time:fields.labelTime.value,source,items:[item]}};
}
function loadVaultLabel(fields,entry){
  const item=entry.value.items[0],printed={...item.per100};
  if(entry.label.salt!=null){
    printed.salt_g=entry.label.salt;
    delete printed.sodium_mg;
  }
  fields.labelName.value=item.name;
  fields.labelTime.value=entry.value.time;
  fields.labelGrams.value=parseFloat(item.qty);
  for(const key of Object.keys(labelLimits))fields['printed_'+key].value=printed[key]??'';
}
function newVaultEntry(fields,data,selected,original){
  if(fields.kind.value==='routine')return privateRoutineEntry(fields,data);
  const date=fields.date.value,id=crypto.randomUUID().replaceAll('-','');
  const field=fields.kind.value;
  if(field==='waterTotal'){
    const expected=original?.field===field&&original.date===date?original.expected:vaultBase(data,date,field);
    const value=fields.waterTotal.valueAsNumber;
    if(!Number.isFinite(expected)||expected<0||!Number.isInteger(value)||value<0||value>100000||value===expected)throw Error();
    return {id,date,field,value,expected};
  }
  if(data?.scope?.includes(field)){
    const expected=vaultBase(data,date,field);
    let value;
    if(field==='dailySymptoms'){
      value={};
      if(fields.dailyPain.value!==''){
        const pain=fields.dailyPain.valueAsNumber;
        if(!Number.isFinite(pain)||pain<0||pain>10)throw Error();
        value.pain=pain;
      }
      for(const key of Object.keys(vaultSymptomFlags())){
        const answer=fields['flag_'+key].value;
        if(answer==='yes'||answer==='no')value[key]=answer==='yes';
      }
      if(!Object.keys(value).length)throw Error();
    }
    if(field==='weight'){
      value=fields.weight.valueAsNumber;
      if(!(value>=0.01&&value<=1000))throw Error();
    }
    if(field==='note'){
      value=fields.note.value;
      const error=dailyNoteLimit(value,vaultText);
      if(error)throw new RangeError(error);
      if(!value.trim())throw Error();
    }
    if(field==='sleep'){
      const minutes=fields.hours.valueAsNumber*60+fields.minutes.valueAsNumber;
      const quality=Number(fields.quality.value)||null;
      if(!Number.isInteger(minutes)||minutes<0||minutes>1440||!minutes&&quality)throw Error();
      value={minutes,quality};
    }
    if(field==='wellbeing'){
      value={pem:fields.pem.value||null};
      for(const key of Object.keys(vaultRatings()))value[key]=fields[key].value===''?null:fields[key].valueAsNumber;
      if(Object.values(value).every(v=>v===null))throw Error();
    }
    if(value==null)throw Error();
    return {id,date,field,value,expected};
  }
  if(fields.kind.value==='water')return {id,date,field:'water',value:fields.water.valueAsNumber};
  if(field==='label'){
    const draft=vaultLabelPortion(fields);
    draft.value.items[0].foodId=original?.value.items[0].foodId??customId();
    return {id,date,field:'meal',...draft};
  }
  if(field==='catalog'){
    const item=localFoodPortion(selected,fields.amount.valueAsNumber);
    return {id,date,field:'meal',value:{name:item.name,time:fields.at.value,source:item.source,items:[item]}};
  }
  const name=fields.food.value.trim();
  if(!name)throw Error();
  const limit=foodNameLimit(name,vaultText);
  if(limit)throw new RangeError(limit);
  const item={name,qty:fields.grams.valueAsNumber+' g',override:true};
  for(const key of ['kcal','protein','carbs','fat'])item[key]=fields[key].valueAsNumber;
  const error=manualPortionError(item,fields.grams.valueAsNumber,vaultText);
  if(error)throw new RangeError(error);
  return {id,date,field:'meal',value:{name,time:fields.time.value,source:'manual entry',items:[item]}};
}
// Labels, catalog portions and manual meals share a wire field but use different editors.
function vaultEditKind(entry){
  if(entry.label)return 'label';
  return entry.field==='meal'&&entry.value.items[0].per100?'catalog':entry.field;
}
function vaultFields(zone,scope=[],search=false){
  const tr=vaultText,now=attackNow(zone);
  const number=(key,label,max,min=0,required=true)=>`<label>${label}<input type="number" name="${key}" ${required?'required':''} min="${min}" max="${max}"></label>`;
  const options=values=>Object.entries(values).map(([v,label])=>`<option value="${v}">${label}</option>`).join('');
  const daily={
    dailySymptoms:`<label>${tr('Pain','Schmerz')} (0–10)<input name="dailyPain" type="number" step="any" min="0" max="10"></label>
      ${Object.entries(vaultSymptomFlags()).map(([key,title])=>`<label>${title}<select name="flag_${key}">
        <option value="">${tr('Not recorded','Nicht erfasst')}</option>
        <option value="yes">${vaultPem().yes}</option><option value="no">${vaultPem().no}</option>
      </select></label>`).join('')}
      <small>${tr('Replaces this entire check-in. Blank fields clear previous answers.',
        'Ersetzt alle Tagesangaben zu Symptomen. Leere Felder löschen frühere Antworten.')}</small>`,
    attack:`<label>${tr('Attack by start date','Attacke nach Startdatum')}<select name="attackChoice" required></select></label>
      <div id="privateAttack"></div>`,
    routine:`<label>${tr('Saved schedule','Gespeicherter Zeitplan')}<select name="routine" required></select></label>
      <div class="vault-value" id="privateRoutinePreview"></div>
      <label class="routine-confirm"><input type="checkbox" name="consumed" required>
        ${tr('I ate these portions on the selected date.','Diese Portionen habe ich am gewählten Tag gegessen.')}</label>`,
    dose:scope.includes('dose')?vaultDoseFields():'',
    weight:`<label>kg<input type="number" name="weight" min="0.01" max="1000" step="any" required></label>
      <small>${tr('Sync may recalculate targets.','Abgleich kann Ziele neu berechnen.')}</small>`,
    note:`<label>${vaultLabels().note}<textarea name="note" rows="5" spellcheck="false" required></textarea></label>`,
    sleep:number('hours',tr('Hours','Stunden'),24)+number('minutes',tr('Minutes','Minuten'),59)+
      `<label>${tr('Quality (optional)','Qualität (optional)')}<select name="quality"><option value="">—</option>
      ${[1,2,3,4,5].map(q=>`<option>${q}</option>`).join('')}</select></label>
      <small>${tr('Max 24 h. Leave quality blank for zero sleep.','Max. 24 h. Bei null Schlaf Qualität frei lassen.')}</small>`,
    wellbeing:Object.entries(vaultRatings()).map(([key,title])=>number(key,title+' (0–10)',10,0,false)).join('')+
      `<label>PEM<select name="pem"><option value="">—</option>${options(vaultPem())}</select></label>`
  };
  return `<form id="privateEntry" autocomplete="off">
    <div id="privateEditing" hidden>
      <strong role="status"></strong>
      <p>${tr('Cancel to start another entry. Your saved draft will stay.',
        'Für einen neuen Eintrag abbrechen. Der gespeicherte Entwurf bleibt erhalten.')}</p>
      <button class="small-btn" id="cancelPrivateEdit" type="button">${tr('Cancel edit','Bearbeitung abbrechen')}</button>
    </div>
    <label>${tr('Date','Datum')} · ${esc(zone)}<input type="date" name="date" required min="1900-01-01" max="${now.slice(0,10)}" value="${now.slice(0,10)}"></label>
    <label>${tr('Entry','Eintrag')}<select name="kind"><option value="meal">${tr('Meal','Mahlzeit')}</option>
      <option value="label">${tr('Label per 100 g','Etikett pro 100 g')}</option>
      ${search?`<option value="catalog">${tr('Find food offline','Lebensmittel offline suchen')}</option>`:''}
      <option value="water">${tr('Add water','Wasser hinzufügen')}</option>
      <option value="waterTotal">${tr('Correct water total','Wassermenge korrigieren')}</option>
      ${options(Object.fromEntries(scope.map(key=>[key,vaultLabels()[key]])))}</select></label>
    <div id="privateBase" hidden><p class="vault-value"></p>
      <button type="button" class="small-btn">${tr('Load saved value','Gespeicherten Wert laden')}</button>
      <button type="button" class="small-btn" id="privateRemove" hidden>${tr('Draft removal','Löschung vormerken')}</button></div>
    ${scope.map(key=>`<fieldset data-kind="${key}" hidden disabled>${daily[key]}</fieldset>`).join('')}
    ${search?`<fieldset data-kind="catalog" hidden disabled>
      <legend>${tr('Saved foods & cached catalogs','Gespeicherte Lebensmittel und lokale Kataloge')}</legend>
      <label>${tr('Read a barcode photo locally','Barcode-Foto lokal lesen')}
        <input type="file" name="barcodePhoto" accept="image/jpeg,image/png,image/webp" aria-describedby="vaultPhotoHint"></label>
      <small id="vaultPhotoHint">${tr('No upload. Up to 12 MiB. If choosing a file hides Fuel, the copy locks and unsaved input is lost.',
        'Kein Upload. Bis 12 MiB. Wird Fuel bei der Dateiauswahl ausgeblendet, wird die Kopie gesperrt und ungespeicherte Eingaben gehen verloren.')}</small>
      <div role="status" id="vaultPhotoStatus"></div>
      <button type="button" class="small-btn" id="vaultUseCode" hidden></button>
      <label>${tr('Name or barcode','Name oder Barcode')}<input type="search" name="query" aria-describedby="privateQueryError" spellcheck="false"></label>
      <small id="privateQueryError" role="status"></small>
      <button type="button" class="small-btn" id="vaultSearch">${tr('Search offline','Offline suchen')}</button>
      <div id="privateFoodResults" role="status"></div>
      <label>${tr('Time','Uhrzeit')}<input name="at" type="time" required value="${now.slice(11)}"></label>
      <label>${tr('Portion (g)','Portion (g)')}<input name="amount" type="number" step="0.1" min="0.1" max="100000" required></label>
      <div id="privateFoodPreview" role="status"></div>
    </fieldset>`:''}
    <fieldset data-kind="label" hidden disabled>
      <legend>${tr('Label per 100 g','Etikett pro 100 g')}</legend>
      <label>${tr('Time','Uhrzeit')}<input name="labelTime" type="time" required value="${now.slice(11)}"></label>
      <label>${tr('Food name','Lebensmittel')}<input name="labelName" required spellcheck="false"></label>
      <p>${tr('Enter all four values per 100 g, not per serving or 100 ml. Use kcal, not kJ.',
        'Alle vier Werte pro 100 g eingeben, nicht pro Portion oder 100 ml. kcal statt kJ verwenden.')}</p>
      ${labelInputs(tr,null,'printed_')}
      <label>${tr('Amount eaten (g)','Gegessene Menge (g)')}<input name="labelGrams" type="number" step="0.1" min="0.1" max="100000" required></label>
      <div id="privateLabelPreview" class="vault-value" role="status"></div>
    </fieldset>
    <fieldset data-kind="meal">
      <legend>${tr('Totals for this portion','Gesamtwerte der Portion')}</legend>
      <label>${tr('Time','Uhrzeit')}<input name="time" type="time" required value="${now.slice(11)}"></label>
      <div><label>${tr('Name','Name')}<input name="food" required aria-describedby="privateFoodNameError"></label>
        <small id="privateFoodNameError" role="status"></small></div>
      ${[['grams',tr('Portion (g)','Portion (g)')],['kcal','kcal'],['protein',tr('Protein (g)','Eiweiß (g)')],
        ['carbs',tr('Carbs (g)','Kohlenhydrate (g)')],['fat',tr('Fat (g)','Fett (g)')]].map(([key,title])=>
        `<label>${title}<input type="number" name="${key}" required step="0.1" min="${key==='grams'?0.1:0}" max="100000"></label>`).join('')}
    </fieldset>
    <fieldset data-kind="waterTotal" hidden disabled>
      <label>${tr('New daily total (ml) · 0 records zero','Neue Tagesmenge (ml) · 0 speichert null ml')}<input type="number" name="waterTotal" required min="0" max="100000"></label>
    </fieldset>
    <fieldset data-kind="water" hidden disabled>
      <label>${tr('Amount to add (ml)','Menge hinzufügen (ml)')}<input type="number" name="water" required min="1" max="10000" value="250"></label>
    </fieldset>
    <button class="primary-btn" type="submit">${tr('Save encrypted entry','Eintrag verschlüsselt speichern')}</button>
  </form>`;
}

function vaultZoneAvailable(zone){
  return attackClock(zone)!==null;
}
function processedMealCorrection(){
  return vaultText(
    'Correction processed. The full meal no longer matches at this position. Even a changed note counts. Check the diary; do not send again.',
    'Korrektur verarbeitet. Die vollständige Mahlzeit stimmt an dieser Stelle nicht mehr überein. Auch eine geänderte Notiz zählt. Tagebuch prüfen, nicht erneut senden.');
}
function mountVaultEditor(host,data,password,record,online,readerActive,onPersist){
  const tr=vaultText,epoch=authEpoch;
  let busy=false,healthRefused=false,view=0;
  const catalogs={};
  const healthEntry=entry=>['sleep','wellbeing','dose','medicationPlan','attack','dailySymptoms'].includes(entry.field);
  const healthPaused=entry=>online&&healthEntry(entry)&&(healthRefused||DATA?.profile?.chronic_illness!==true);
  const pausedMessage=()=>tr('Health tracking disabled. Not sent this time. Reload and check the profile.',
    'Gesundheitserfassung deaktiviert. Diesmal nicht gesendet. Neu laden und Profil prüfen.');
  const active=()=>host.isConnected&&epoch===authEpoch&&readerActive();
  const currentCopy=()=>active()&&savedDiary()===record;
  async function persist(next){
    if(!currentCopy())throw Error();
    const sealed=await sealVaultDrafts(next,password);
    await commitVault(record,sealed,active);
    data=next;
    record=sealed;
    // A send may have redrawn Settings before this tab finished updating its copy.
    onPersist?.(sealed);
  }
  async function send(entry){
    if(!online||!csrfToken||!currentCopy()||outbox.length)throw Error();
    if(healthPaused(entry))return pausedMessage();
    // Check generation before disclosing the edit to a restored/replaced diary.
    const check=await syncPost({start:true},epoch);
    if(!currentCopy())throw Error();
    if(!verifiedDiaryStart(check)||check.body.generation!==data.generation)
      return tr('Diary changed or not verified. Check the original diary before retrying.',
        'Tagebuch geändert oder nicht bestätigt. Vor erneutem Versuch das ursprüngliche Tagebuch prüfen.');
    if(healthPaused(entry))return pausedMessage();
    if(!entry.sent){
      const pending=data.pending.map(row=>row.id===entry.id?{...entry,sent:true}:row);
      await persist({...data,pending});
    }
    if(!currentCopy()||outbox.length)throw Error();
    if(healthPaused(entry))return pausedMessage();
    const op=vaultOperation(data,entry);
    const {res,body}=await syncPost(op,epoch);
    if(res.status===403&&body.error==='health logging disabled'&&healthEntry(entry)){
      // Do not change DATA or unfreeze a possibly retried operation.
      // Pause health sends in this review, not unrelated drafts.
      healthRefused=true;
      return tr('Health tracking disabled. Server refused this change. Reload and check the profile.',
        'Gesundheitserfassung deaktiviert. Server hat diese Änderung abgelehnt. Neu laden und Profil prüfen.');
    }
    const goalConflict=op.field==='weight'&&op.expectedTargets&&!res.redirected&&body.error==='targets changed';
    if(res.status===409&&(goalConflict||['changed','schedule changed','schedule count changed','meal changed'].includes(body.error))){
      const pending=data.pending.map(row=>row.id===entry.id?{...row,conflict:body.error}:row);
      await persist({...data,pending});
      if(goalConflict)return vaultWeightConflict();
      if(body.error==='schedule count changed')return vaultScheduleConflict(false);
      return tr('No overwrite. Check the current diary before reconciling manually.',
        'Nichts überschrieben. Vor dem manuellen Abgleich das aktuelle Tagebuch prüfen.');
    }
    if(!verifiedSyncReceipt(res,body,op))throw Error();
    DATA=body.data;
    render();
    if(!currentCopy())throw Error();
    // A receipt still needs reconciliation when the browser lacks this clock.
    // Keep the previous window rather than guessing a new date.
    const snapshot=vaultSnapshot(DATA,todayKey()||data.through,data.scope,Array.isArray(data.foods),data.editMeals);
    // A receipt acknowledges processing, not which device won this occurrence.
    const plan=['routinePlan','routineChange','medicationPlan'].includes(op.field);
    const removal=isVaultRemoval(entry);
    const correction=op.field==='waterTotal';
    const day=DATA.days[op.date];
    const differs=op.field==='mealCorrection'?!sameSavedRecord(day?.meals?.[op.value.index],correctedMeal(op)):
      correction?day?.water!==op.value:
      removal?vaultRemovalSurvives(day,op):
      op.field==='medicationPlan'?!sameVaultPlan(DATA,entry):
      plan?!samePrivateRoutine(snapshot,entry):
      op.field==='meal'?!returnedMealMatches(day,op.value):
      receiptMismatch(day,op);
    const zoneChanged=scheduleZoneChanged(entry,snapshot.zone);
    // A replay can return our exact schedule alongside a later duplicate.
    const countChanged=op.copies!==undefined&&vaultScheduleCopies(entry)!==op.copies+1;
    // Older readers understand 'routine' as a different or missing entry
    // after processing, unlike the unapplied 'changed' conflict.
    const conflict=zoneChanged?'zone':correction?'waterChanged':removal?'recreated':plan?'plan':'routine';
    const pending=differs||countChanged?data.pending.map(row=>row.id===op.id?
      {...row,conflict:differs?conflict:'copies'}:row):
      data.pending.filter(row=>row.id!==op.id);
    await persist({...data,...snapshot,plans:snapshot.plans,pending});
    if(!differs&&countChanged)return vaultScheduleConflict(true);
    if(differs&&correction)return tr('Review this date. The water total changed again.',
      'Datum prüfen. Die Wassermenge hat sich erneut geändert.');
    if(differs&&removal)return tr('Review this date. A record exists again.','Datum prüfen. Es gibt wieder einen Eintrag.');
    if(zoneChanged)return tr('Check the schedule in the new diary time zone.',
      'Zeitplan in der neuen Tagebuchzeitzone prüfen.');
    if(differs&&plan)return tr('Check the current schedule. It differs or was removed.',
      'Aktuellen Plan prüfen. Er wurde geändert oder entfernt.');
    if(differs&&op.field==='mealCorrection')return processedMealCorrection();
    if(differs&&op.field!=='meal')
      return tr('Entry processed. Check this date before discarding the local copy.',
        'Eintrag verarbeitet. Vor dem lokalen Verwerfen das Datum prüfen.');
    if(differs)return tr('Review this date. The diary does not match your saved meal.',
      'Datum prüfen. Der Eintrag entspricht nicht deiner gespeicherten Mahlzeit.');
    return tr('Synced. Reopen to view the updated copy.','Abgeglichen. Aktualisierte Kopie erneut öffnen.');
  }
  function draw(message=''){
    const rows=data.pending;
    // A previous draw still closes over its old rows, even after persist
    // advances the shared record. Retire its actions before prompting or writing.
    const listVersion=++view,ready=()=>listVersion===view&&!busy&&currentCopy();
    const headings=rows.map(vaultEntryHeading);
    // Signed-in review uses the original dates; only new edits need a local clock.
    const readOnly=!online&&!vaultZoneAvailable(data.zone);
    const editingAllowed=!online&&!readOnly;
    const combine=editingAllowed&&rows.filter(vaultSingleMeal).length>=2;
    const choices=editingAllowed?mealCorrectionChoices(data):[];
    host.innerHTML=`<p class="vault-value">${readOnly?tr(
      'Read only. Saved time zone unavailable. Sign in to review pending entries. Do not enter them again.',
      'Nur Lesen. Gespeicherte Zeitzone nicht verfügbar. Zum Prüfen offener Einträge anmelden. Nicht erneut erfassen.')
      +' '+esc(data.zone||'—'):online?tr('Send one entry at a time. New meals and glasses are added. Corrections replace only matching records.',
      'Einzeln senden. Neue Mahlzeiten und Gläser werden hinzugefügt. Korrekturen ersetzen nur unveränderte Einträge.'):
      tr('Saved locally. Sign in later and review these entries in Settings → Private offline startup.',
        'Lokal gespeichert. Später anmelden und unter Einstellungen → Privater Offline-Start prüfen.')}</p>
      <p role="status">${esc(message)}</p>
      <h2>${tr('Pending','Ausstehend')} · ${rows.length}</h2>
      <div id="privateQueue">${rows.map((entry,i)=>{
        const disabled=healthPaused(entry);
        const action=(key,label)=>`<button type="button" class="small-btn" data-${key}="${i}"
          aria-label="${esc(label+' · '+headings[i])}">${label}</button>`;
        const plan=['routinePlan','routineChange','medicationPlan'].includes(entry.field);
        const correction=entry.field==='mealCorrection'||entry.field==='mealRemoval';
        const editable=!plan&&!correction&&!isVaultRemoval(entry)&&!entry.sent&&!entry.value?.routineId&&!entry.portions&&(!vaultLabels()[entry.field]||data.scope?.includes(entry.field));
        return `<section>
        <b>${esc(headings[i])}</b><p class="vault-value">${esc(vaultEntrySummary(entry))}</p>
        ${editingAllowed&&data.scope?.includes('routine')&&privatePlanEligible(entry)?privatePlanForm(entry,i,data.zone):''}
        ${!plan&&!correction&&entry.expected!=null?`<p class="vault-value">${isVaultRemoval(entry)?tr('Removes','Entfernt'):tr('Replaces','Ersetzt')}: ${esc(vaultEntrySummary({...entry,value:entry.expected}))}</p>`:''}
        ${disabled?`<p>${tr('Health tracking disabled.','Gesundheitserfassung deaktiviert.')}</p>`:''}
        ${entry.conflict==='targets changed'?`<p>${vaultWeightConflict()}</p>`:
        entry.conflict==='waterChanged'?`<p>${tr('Correction processed. Water total changed again. Check the diary; do not retry.',
          'Korrektur verarbeitet. Wassermenge erneut geändert. Tagebuch prüfen, nicht erneut senden.')}</p>`:
        entry.conflict==='recreated'?`<p>${tr('Removal processed. A record exists again. Check the diary; do not retry.',
          'Löschung verarbeitet. Es gibt wieder einen Eintrag. Tagebuch prüfen, nicht erneut senden.')}</p>`:
        entry.conflict==='zone'?`<p>${tr('Schedule processed. Time zone changed. Check the diary; do not send again.',
          'Zeitplan verarbeitet. Zeitzone geändert. Tagebuch prüfen; nicht erneut senden.')}</p>`:
        entry.conflict==='plan'?`<p>${tr('Schedule changed or removed after delivery. Do not send again.',
          'Plan nach Übertragung geändert oder entfernt. Nicht erneut senden.')}</p>`:
        entry.conflict==='routine'&&entry.field==='mealCorrection'?`<p>${esc(processedMealCorrection())}</p>`:
        entry.conflict==='routine'&&entry.field!=='meal'?
          `<p>${tr('Entry processed, but changed or missing in the diary. Check the record. Do not send again.',
            'Eintrag verarbeitet, aber im Tagebuch geändert oder nicht mehr vorhanden. Eintrag prüfen. Nicht erneut senden.')}</p>`:
        entry.conflict==='routine'?`<p>${tr('Different or missing diary entry. Check before discarding this local copy. Do not log twice.',
          'Abweichender oder fehlender Eintrag. Vor lokalem Verwerfen prüfen. Nicht doppelt eintragen.')}</p>`:
        entry.conflict==='schedule count changed'||entry.conflict==='copies'?`<p>${vaultScheduleConflict(entry.conflict==='copies')}</p>`:
        entry.conflict==='schedule changed'?`<p>${tr('Check the current plan and time zone. This entry was not applied.',
          'Aktuellen Plan und Zeitzone prüfen. Eintrag nicht übernommen.')}</p>`:entry.conflict?`<p>${tr('Conflict: server value changed. Compare manually; this edit was not applied.',
          'Konflikt: Serverwert geändert. Manuell vergleichen; Änderung nicht übernommen.')}</p>`:entry.sent&&disabled?`<p>${tr(
          'Check the diary before discarding. Do not enter this again.',
          'Vor dem Verwerfen das Tagebuch prüfen. Nicht erneut erfassen.')}</p>`:entry.sent?`<p>${tr('Delivery uncertain. Retry the same entry; do not re-enter it.',
          'Zustellung unklar. Diesen Eintrag erneut senden, nicht neu erfassen.')}</p>`:''}
        ${online&&!disabled&&!entry.conflict?action('send',entry.sent?tr('Retry','Erneut senden'):tr('Send once','Einmal senden')):''}
        ${combine&&vaultSingleMeal(entry)?`<label class="vault-join"><input type="checkbox" data-join="${i}">${tr('Combine','Kombinieren')} · ${vaultEntryNumber(i)} · ${esc(entry.value.name)}</label>`:''}
        ${editingAllowed&&entry.portions&&!entry.sent?action('split',tr('Split to edit portions','Zum Bearbeiten aufteilen')):''}
        ${editingAllowed&&editable?action('edit',tr('Edit','Ändern')):''}
        ${readOnly?'':action('discard',tr('Discard local entry','Lokalen Eintrag verwerfen'))}
      </section>`}).join('')}</div>
      ${combine?`<form id="privateCombine" autocomplete="off">
        <p>${tr('Check 2–20 portions from one date above.','Oben 2–20 Portionen desselben Tages auswählen.')}</p>
        <label>${tr('Meal name','Name der Mahlzeit')}<input class="logger-input" name="titleText" aria-describedby="combinedTitleLimit" required></label>
        <small id="combinedTitleLimit" data-name-limit role="status" hidden></small>
        <label>${tr('Meal time','Uhrzeit der Mahlzeit')}<input class="logger-input" name="mealTime" type="time" required></label>
        <button class="small-btn" type="submit">${tr('Combine into one meal','Zu einer Mahlzeit kombinieren')}</button>
      </form>`:''}
      ${choices.length?mealCorrectionForm(choices):''}
      ${editingAllowed&&data.scope?.includes('routine')&&Object.keys(data.routines||{}).length?savedRoutineEditor(data):''}
      ${editingAllowed&&data.scope?.includes('dose')?vaultPlanForm(data):''}
      ${editingAllowed?vaultFields(data.zone,data.scope,Array.isArray(data.foods)):''}`;
    if(readOnly)return;
    const status=host.querySelector('[role=status]');
    async function change(action){
      if(!ready())return;
      busy=true;
      host.inert=true;
      status.textContent=tr('Working…','In Bearbeitung…');
      try{
        const result=await action();
        if(active())draw(result);
      }catch{
        const error=tr('Not confirmed. Check storage and connection. If sent, review the diary and retry the same entry.',
          'Nicht bestätigt. Speicher und Verbindung prüfen. Nach einem Sendeversuch Tagebuch prüfen und denselben Eintrag erneut senden.');
        if(active()&&online)draw(error);
        else status.textContent=error;
      }finally{host.inert=false;busy=false}
    }
    host.querySelectorAll('[data-send]').forEach(button=>button.onclick=()=>{
      if(!ready())return;
      const index=Number(button.dataset.send),entry=rows[index];
      // Review the signed-in diary, not the old (possibly trimmed) offline
      // snapshot. Capture before queuing. Never retrofit a frozen operation.
      const medication=entry.field==='medicationPlan';
      const creation=entry.field==='routinePlan'||(medication&&entry.expected==null);
      const weight=entry.field==='weight';
      const reviewed=weight&&!entry.sent?{...entry,expectedTargets:reviewedWeightTargets()}:
        creation&&!entry.sent?{...entry,copies:vaultScheduleCopies(entry)}:entry;
      if(weight&&!entry.sent&&!reviewed.expectedTargets){
        status.textContent=weightGoalNotice(null);
        return;
      }
      const question=weight?vaultWeightQuestion(reviewed):
        creation&&entry.sent&&entry.copies===undefined?
        tr('Older request without a duplicate check. Retry this same request?',
          'Ältere Anfrage ohne Prüfung auf Duplikate. Dieselbe Anfrage erneut senden?'):
        creation&&!entry.sent&&reviewed.copies?scheduleCopyQuestion(reviewed.copies,medication):
        entry.field==='mealRemoval'?tr('Delete this entire meal from Fuel?','Diese gesamte Mahlzeit aus Fuel löschen?'):
        isVaultRemoval(entry)?tr('Remove this saved record from Fuel?','Diesen Eintrag aus Fuel löschen?'):
        entry.field==='waterTotal'?tr('Replace the saved water total?','Gespeicherte Wassermenge ersetzen?'):
        tr('Send this entry to Fuel?','Diesen Eintrag an Fuel senden?');
      const detail=entry.field==='water'?'':entry.field==='waterTotal'?entry.expected+' ml → '+entry.value+' ml':
        isVaultRemoval(entry)&&entry.field!=='mealRemoval'?vaultEntrySummary({...entry,value:entry.expected}):vaultEntrySummary(entry);
      const warning=entry.field==='dose'&&!entry.sent&&doseSkipWarning(entry.date,entry.expected,entry.value.entry,tr);
      if(!confirm([warning,question,headings[index],detail].filter(Boolean).join('\n')))return;
      change(()=>{
        const work=writeQueue.then(()=>send(reviewed));
        writeQueue=work.catch(()=>{});
        return work;
      });
    });
    host.querySelectorAll('[data-discard]').forEach(button=>button.onclick=()=>{
      if(!ready())return;
      const index=Number(button.dataset.discard),entry=rows[index];
      if(!confirm([tr('Discard locally? This cannot undo delivery.','Lokal verwerfen? Bereits gesendete Einträge bleiben erhalten.'),
        headings[index],entry.field==='mealCorrection'&&entry.value.add&&tr('Moved portions will also be lost.',
          'Verschobene Portionen gehen ebenfalls verloren.'),
        !online&&tr('Unsaved fields will reset.','Ungespeicherte Felder werden zurückgesetzt.')].filter(Boolean).join('\n')))return;
      change(()=>persist({...data,pending:rows.filter((_,i)=>i!==index)}));
    });
    if(online)return;
    const saveDraft=(row,move=[])=>change(async()=>{
      await persist({...data,pending:[...rows.filter(source=>!move.includes(source)),row]});
      return tr('Draft saved locally. Review online before applying.','Entwurf lokal gespeichert. Vor Übernahme online prüfen.');
    });
    if(choices.length)wireMealCorrection(host.querySelector('#privateMealCorrection form'),data,choices,saveDraft);
    const medForm=host.querySelector('#privateMedPlan form'),mealForm=host.querySelector('#privateSavedRoutine form');
    if(medForm)wireVaultPlan(medForm,data,saveDraft);
    if(mealForm)wireSavedRoutine(mealForm,data,saveDraft);
    for(const planForm of host.querySelectorAll('[data-plan]')){
      const checkName=wireMealTitle(planForm,planForm.elements.planName,tr);
      planForm.onsubmit=event=>replaceWithPlan(event,planForm,checkName);
    }
    function replaceWithPlan(event,planForm,checkName){
      event.preventDefault();
      if(!ready())return;
      const index=Number(planForm.dataset.plan),pending=rows.slice(),f=planForm.elements;
      if(!checkName(f.planName.value.trim()))return;
      try{
        const weekdays=Array.from(planForm.querySelectorAll('[name=weekday]:checked'),box=>Number(box.value));
        pending[index]=privatePlanDraft(data,rows[index],f.planName.value,f.planTime.value,weekdays);
      }catch{
        status.textContent=tr('Check name, time and weekdays.','Name, Uhrzeit und Wochentage prüfen.');
        status.scrollIntoView({block:'nearest'});
        return;
      }
      if(!confirm(tr('Replace this draft with a schedule? No meal will be logged. Unsaved fields will reset.',
        'Entwurf durch Zeitplan ersetzen? Kein Verzehr wird erfasst. Ungespeicherte Felder werden zurückgesetzt.')+
        '\n'+headings[index]+'\n'+vaultEntrySummary(pending[index])))return;
      change(async()=>{
        await persist({...data,pending});
        return tr('Schedule saved locally. Confirm intake separately.','Plan lokal gespeichert. Verzehr separat bestätigen.');
      });
    }
    const form=host.querySelector('#privateEntry'),fields=form.elements;
    function checkMealName(){
      const error=foodNameLimit(fields.food.value.trim(),tr);
      const hint=form.querySelector('#privateFoodNameError');
      if(hint.textContent!==error)hint.textContent=error;
      fields.food.ariaInvalid=String(!!error);
      return !error;
    }
    if(fields.food)fields.food.oninput=checkMealName;
    if(fields.labelName){
      const group=form.querySelector('[data-kind=label]'),preview=form.querySelector('#privateLabelPreview');
      group.oninput=()=>{
        preview.textContent=foodNameLimit(fields.labelName.value.trim(),tr);
        if(preview.textContent||group.querySelector(':invalid'))return;
        try{
          preview.textContent=tr('Portion totals: ','Gesamtwerte der Portion: ')+
            vaultEntrySummary({field:'meal',...vaultLabelPortion(fields)});
        }catch(error){preview.textContent=error.message}
      };
    }
    let selected,revision=0;
    const clearPhoto=fields.barcodePhoto?wireVaultPhoto(form,currentCopy):()=>{};
    function choose(food,grams){
      clearPhoto();
      revision++;
      selected=food;
      fields.query.value=food.name;
      fields.amount.value=grams;
      host.querySelector('#privateFoodResults').replaceChildren();
      fields.amount.oninput();
    }
    if(fields.query){
      const results=host.querySelector('#privateFoodResults'),preview=host.querySelector('#privateFoodPreview');
      const queryError=host.querySelector('#privateQueryError');
      fields.query.oninput=()=>{
        clearPhoto();
        revision++;
        selected=null;
        preview.textContent=results.textContent='';
        queryError.textContent=localQueryError(fields.query,tr);
      };
      fields.amount.oninput=()=>{
        preview.textContent='';
        if(!selected||!fields.amount.validity.valid)return;
        const item=localFoodPortion(selected,fields.amount.valueAsNumber);
        preview.textContent=vaultEntrySummary({field:'meal',value:{name:item.name,time:fields.at.value,items:[item]}});
      };
      fields.at.oninput=fields.amount.oninput;
      const search=host.querySelector('#vaultSearch');
      fields.query.onkeydown=event=>{
        if(event.key==='Enter'){event.preventDefault();search.click()}
      };
      search.onclick=async()=>{
        fields.query.oninput();
        if(queryError.textContent)return;
        const query=fields.query.value.trim(),turn=revision;
        if(foldFood(query).length<2){
          results.textContent=tr('Enter at least two characters.','Mindestens zwei Zeichen eingeben.');
          return;
        }
        results.textContent=tr('Searching…','Suche…');
        const indexes=await vaultCatalogs(catalogs);
        if(!currentCopy()||!form.isConnected||turn!==revision)return;
        const hits=localFoodMatches(indexes,data.foods,query,authLanguage);
        results.textContent=indexes[0]&&indexes[1]?'':tr('Some catalogs are unavailable. Search again to retry locally. ',
          'Einige Kataloge sind nicht verfügbar. Zum erneuten lokalen Versuch noch einmal suchen. ');
        if(!hits.length)results.textContent+=tr('No match. Try manual entry.','Kein Treffer. Bitte manuell eingeben.');
        for(const food of hits){
          const button=document.createElement('button');
          const source=data.foods.includes(food)?'My foods':foodSource(food);
          button.type='button';
          button.className='small-btn';
          button.textContent=[food.name,food.brand,food.code,source==='My foods'?tr('My foods','Meine Lebensmittel'):source,
            food.per100.kcal+' kcal / 100 g'].filter(Boolean).join(' · ');
          button.onclick=()=>{
            if(!button.isConnected||turn!==revision||!currentCopy())return;
            choose({...food,source},100);
            fields.amount.focus();
            fields.amount.select();
          };
          results.append(button);
        }
      };
    }
    let editing=-1;
    const groupForm=host.querySelector('#privateCombine');
    if(groupForm){
      const checkName=wireMealTitle(groupForm,groupForm.elements.titleText,tr);
      host.querySelectorAll('[data-join]').forEach(box=>box.onchange=()=>{
        const time=groupForm.elements.mealTime;
        if(box.checked&&!time.value)time.value=rows[box.dataset.join].value.time;
      });
      groupForm.onsubmit=event=>{
        event.preventDefault();
        if(!ready()||!checkName())return;
        const indices=Array.from(host.querySelectorAll('[data-join]:checked'),box=>Number(box.dataset.join));
        let pending;
        try{
          pending=combineVaultMeals(rows,indices,groupForm.elements.titleText.value,groupForm.elements.mealTime.value);
        }catch{
          status.textContent=tr('Select 2–20 portions from one date and enter a meal name and time.',
            '2–20 Portionen desselben Tages wählen, Namen und Uhrzeit eingeben.');
          status.scrollIntoView({block:'nearest'});
          return;
        }
        const meal=pending[indices[0]];
        if(confirm(tr('Combine saved portions? Unsaved fields will reset.','Gespeicherte Portionen kombinieren? Ungespeicherte Felder werden zurückgesetzt.')+
            '\n'+indices.map(vaultEntryNumber).join(', ')+'\n'+meal.date+' · '+vaultEntrySummary(meal)))change(()=>persist({...data,pending}));
      };
    }
    host.querySelectorAll('[data-split]').forEach(button=>button.onclick=()=>{
      if(!ready())return;
      if(confirm(tr('Restore separate portions with their original times? Unsaved fields will reset.',
          'Einzelne Portionen mit Originalzeiten wiederherstellen? Ungespeicherte Felder werden zurückgesetzt.')+'\n'+headings[button.dataset.split]))
        change(()=>persist({...data,pending:splitVaultMeal(rows,Number(button.dataset.split))}));
    });
    const base=host.querySelector('#privateBase');
    const baseAnchor=base.previousElementSibling;
    function populate(field,value){
      if(field==='dailySymptoms'){
        fields.dailyPain.value=value?.pain??'';
        for(const key of Object.keys(vaultSymptomFlags())){
          fields['flag_'+key].value=value?.[key]==null?'':value[key]?'yes':'no';
        }
      }else if(field==='sleep'){
        fields.hours.value=Math.floor(value.minutes/60);
        fields.minutes.value=value.minutes%60;
        fields.quality.value=value.quality??'';
      }else if(field==='wellbeing'){
        for(const key of [...Object.keys(vaultRatings()),'pem'])fields[key].value=value[key]??'';
      }else fields[field].value=value;
    }
    fields.date.onchange=fields.kind.onchange=()=>{
      clearPhoto();
      for(const field of form.querySelectorAll('fieldset'))field.hidden=field.disabled=field.dataset.kind!==fields.kind.value;
      const field=fields.kind.value,date=fields.date.value;
      baseAnchor.after(base);
      if(field==='routine'){
        base.hidden=true;
        wirePrivateRoutines(form,data);
        return;
      }
      if(field==='attack'||field==='dose'){
        base.hidden=true;
        const select=field==='attack'?fields.attackChoice:fields.doseChoice;
        select.closest('label').after(base);
        const wire=field==='attack'?wireVaultAttack:wireVaultDose;
        wire(form,data,rows[editing]);
        const populateChoice=select.onchange;
        select.onchange=()=>{
          const position=populateChoice();
          base.hidden=true;
          if(editing>=0)return;
          const draft=vaultRemoval(data,date,field,select.value);
          if(!draft)return;
          base.hidden=false;
          base.querySelector('button').hidden=true;
          base.querySelector('p').textContent=tr('Saved record: ','Gespeicherter Eintrag: ')+
            vaultEntrySummary({field,value:draft.expected});
          offerRemoval(draft,select,field==='dose'?position:'');
        };
        return;
      }
      base.hidden=field!=='waterTotal'&&!data.scope?.includes(field);
      if(base.hidden)return;
      const original=rows[editing];
      const value=original?.date===date&&original.field===field?original.expected:vaultBase(data,date,field);
      // Moving a draft changes the comparison, not the user's answers.
      // Only an explicit Load saved value should replace those edits.
      if(editing<0){
        if(field==='dailySymptoms')populate(field,value);
        if(field==='waterTotal')fields.waterTotal.value='';
      }
      base.querySelector('p').textContent=field==='waterTotal'&&value==null?
        tr('No saved total. Choose Add water.','Keine gespeicherte Menge. Wasser hinzufügen wählen.'):
        value==null?tr('Only if not already logged.','Nur falls noch nicht erfasst.'):
        tr('Would replace: ','Ersetzt: ')+vaultEntrySummary({field,value});
      const load=base.querySelector('button');
      load.hidden=value==null;
      load.onclick=()=>populate(field,value);
      offerRemoval(editing<0&&vaultRemoval(data,date,field));
    };
    function offerRemoval(draft,select,position){
      const remove=base.querySelector('#privateRemove');
      remove.hidden=!draft;
      remove.onclick=()=>{
        if(!draft||fields.date.value!==draft.date||fields.kind.value!==draft.field||editing>=0||
           (select&&select.value!==draft.value.key))return;
        if(!confirm(tr('Draft removal for online review? Unsaved fields will reset.',
          'Löschung zur Online-Prüfung vormerken? Ungespeicherte Eingaben werden verworfen.')+
          '\n'+[draft.date,position,vaultEntrySummary({field:draft.field,value:draft.expected})].filter(Boolean).join(' · ')))return;
        saveDraft({...draft,id:crypto.randomUUID().replaceAll('-','')});
      };
    }
    const cancel=host.querySelector('#cancelPrivateEdit');
    cancel.onclick=()=>{if(ready())draw()};
    host.querySelectorAll('[data-edit]').forEach(button=>button.onclick=()=>{
      if(!ready())return;
      editing=Number(button.dataset.edit);
      const entry=rows[editing];
      if(groupForm)groupForm.hidden=true;
      host.querySelectorAll('.private-plan').forEach(section=>section.hidden=true);
      host.querySelectorAll('[data-join],[data-split]').forEach(control=>control.disabled=true);
      form.reset();
      if(fields.query)fields.query.oninput();
      fields.date.value=entry.date;
      fields.kind.value=vaultEditKind(entry);
      fields.kind.disabled=true;
      fields.date.disabled=['attack','dose'].includes(entry.field);
      fields.kind.onchange();
      if(entry.field==='attack')fields.start.focus();
      else if(entry.field==='dose')fields.medicine.focus();
      else if(entry.field!=='meal')populate(entry.field,entry.value);
      else if(fields.kind.value==='label'){
        loadVaultLabel(fields,entry);
        form.querySelector('[data-kind=label]').oninput();
      }
      else if(fields.kind.value==='catalog'){
        fields.at.value=entry.value.time;
        const item=entry.value.items[0];
        choose(item,parseFloat(item.qty));
      }else{
        const item=entry.value.items[0];
        fields.food.value=item.name;
        checkMealName();
        fields.time.value=entry.value.time;
        fields.grams.value=parseFloat(item.qty);
        for(const key of ['kcal','protein','carbs','fat'])fields[key].value=item[key];
      }
      const notice=form.querySelector('#privateEditing');
      notice.hidden=false;
      notice.querySelector('strong').textContent=tr('Editing draft','Entwurf bearbeiten')+' · '+vaultEntryNumber(editing)+' · '+entry.date+' · '+fields.kind.selectedOptions[0].textContent;
      form.querySelector('[type=submit]').textContent=tr('Update encrypted draft','Verschlüsselten Entwurf aktualisieren');
      form.scrollIntoView({block:'nearest'});
      if(!fields.date.disabled)fields.date.focus();
    });
    form.onsubmit=event=>{
      event.preventDefault();
      if(editing>=0&&fields.kind.value!==vaultEditKind(rows[editing])){
        status.textContent=tr('Entry type changed. Cancel the edit first.',
          'Eintragstyp geändert. Zuerst die Bearbeitung abbrechen.');
        cancel.focus();
        return;
      }
      if(fields.kind.value==='meal'){
        if(!checkMealName()){fields.food.focus();return}
        if(!fields.food.value.trim()){
          status.textContent=tr('Enter a meal name.','Name der Mahlzeit eingeben.');
          return;
        }
      }
      if(fields.kind.value==='catalog'&&!selected){
        status.textContent=tr('Choose a food first.','Zuerst ein Lebensmittel auswählen.');
        return;
      }
      const pending=rows.slice();
      let entry;
      const dose=fields.kind.value==='dose',attack=fields.kind.value==='attack';
      if(attack&&fields.attackChoice.value&&!checkAttackNotes(fields,form.querySelector('#attackNoteError'),tr))return;
      if(dose&&!checkMedicationText(fields,form.querySelector('#doseTextError'),tr,fields.doseNote))return;
      try{
        if(attack)entry=newVaultAttack(fields,data,rows[editing]);
        else if(dose)entry=newVaultDose(fields,data,rows[editing]);
        else entry=newVaultEntry(fields,data,selected,rows[editing]);
      }
      catch(error){
        if(fields.kind.value==='label'){
          const preview=form.querySelector('#privateLabelPreview');
          preview.textContent=error.message;
          preview.scrollIntoView({block:'nearest'});
          return;
        }
        if(['meal','note'].includes(fields.kind.value)&&error instanceof RangeError){
          status.textContent=error.message;
          status.scrollIntoView({block:'nearest'});
          return;
        }
        if(fields.kind.value==='waterTotal'){
          status.textContent=tr('Choose a saved total and enter a different amount.',
            'Gespeicherte Menge auswählen und einen anderen Wert eingeben.');
          return;
        }
        if(fields.kind.value==='dailySymptoms'){
          status.textContent=tr('Record pain or at least one symptom answer.','Schmerz oder mindestens eine Antwort erfassen.');
          return;
        }
        if(attack){
          status.textContent=tr('Check local times. End must follow start.','Ortszeiten prüfen. Ende muss nach Beginn liegen.');
          return;
        }
        if(fields.kind.value==='routine'){
          status.textContent=tr('Choose an unlogged meal and confirm the portions.',
            'Noch nicht erfasste Mahlzeit wählen und Portionen bestätigen.');
          return;
        }
        status.textContent=dose?tr('Check medication, dose, status and local time.',
          'Medikament, Dosis, Status und Ortszeit prüfen.'):tr('Check the duration, enter a note or provide at least one rating.',
          'Dauer prüfen, Notiz eintragen oder mindestens einen Wert angeben.');
        return;
      }
      if(waterDraftConflict(rows,entry,editing)){
        status.textContent=tr('Resolve pending water entries for this date before correcting or adding more.',
          'Zuerst ausstehende Wassereinträge für dieses Datum prüfen und abschließen.');
        status.scrollIntoView({block:'nearest'});
        return;
      }
      if(data.scope?.includes(entry.field)){
        const same=row=>row?.date===entry.date&&row.field===entry.field&&(!(dose||attack)||row.value.key===entry.value.key);
        if(rows.some((row,i)=>i!==editing&&same(row))){
          status.textContent=tr('Already pending for this date. Edit that entry instead.',
            'Für dieses Datum bereits ausstehend. Bestehenden Eintrag bearbeiten.');
          return;
        }
        // A different send may have refreshed the snapshot since this draft was made.
        if(same(rows[editing]))entry.expected=rows[editing].expected;
      }
      if(dose){
        // When revising a draft, it may be the only copy of the intake.
        const previous=editing<0?entry.expected:rows[editing].value.entry;
        const warning=doseSkipWarning(entry.date,previous,entry.value.entry,tr);
        if(warning&&!confirm(warning+'\n'+tr('Save this draft locally?','Diesen Entwurf lokal speichern?')))return;
      }
      pending[editing<0?rows.length:editing]=entry;
      change(async()=>{
        await persist({...data,pending});
        return tr('Saved encrypted on this device.','Auf diesem Gerät verschlüsselt gespeichert.');
      });
    };
  }
  draw();
}
