// Private records use the same date/key and expected-value protocol as the diary.
// Never use a saved schedule as evidence of intake or as a live instruction.
function vaultPlanBusy(data,key){
  return (data.pending||[]).some(row=>row.value?.key===key&&
    (row.field==='medicationPlan'||(row.field==='dose'&&row.value.plan)));
}
function vaultPlanText(plan){
  const week=vaultText(['Mon','Tue','Wed','Thu','Fri','Sat','Sun'],['Mo','Di','Mi','Do','Fr','Sa','So']);
  return [plan.name,plan.dose,plan.time,plan.weekdays.map(d=>week[d-1]).join(' '),
    plan.start+' – '+(plan.end||'…')].join(' · ');
}
function vaultPlanSummary(row){
  const tr=vaultText,{plan,timezone}=row.value;
  const action=!plan?tr('Delete medication schedule','Medikamentenplan löschen'):
    row.expected?tr('Change medication schedule','Medikamentenplan ändern'):tr('New medication schedule','Neuer Medikamentenplan');
  return [action+' · '+timezone,row.expected&&tr('Before: ','Bisher: ')+vaultPlanText(row.expected),
    plan&&tr('New: ','Neu: ')+vaultPlanText(plan),tr('Dose records stay unchanged.','Einnahmen bleiben unverändert.')].filter(Boolean).join('\n');
}
function vaultPlanEntry(data,key,plan){
  const expected=key?data.plans?.[key]:null;
  if(!data.scope?.includes('dose')||!data.zone||(key&&(!expected||vaultPlanBusy(data,key)))||(!plan&&!expected))throw Error();
  if(plan&&(!plan.name.trim()||!plan.dose.trim()||!plan.weekdays.length||
      !validPlanDates(plan.start,plan.end)||!/^([01]\d|2[0-3]):[0-5]\d$/.test(plan.time)))throw Error();
  const id=crypto.randomUUID().replaceAll('-','');
  return {id,field:'medicationPlan',date:(plan||expected).start,expected,
    value:{key:key||id,plan,timezone:data.zone}};
}
function sameVaultPlan(data,row){
  const current=data.medicationPlans?.[row.value.key]??null,plan=row.value.plan;
  return !scheduleZoneChanged(row,data.settings.timezone)&&(plan===null?current===null:
    !!current&&['name','dose','time','start','end'].every(k=>plan[k]===current[k])&&
    plan.weekdays.join()===current.weekdays.join());
}
function vaultMedicationPosition(position,schedule=false){
  if(!position)return '';
  return (schedule?vaultText('Schedule','Zeitplan'):vaultText('Record','Eintrag'))+' '+position;
}
function vaultMedicationLabel(label,entry,position){
  return [position,label,...medicationSpaceHints(entry,vaultText)].filter(Boolean).join(' · ');
}
// Native selects can clip long labels. Repeat hints for the original
// selection outside the control, not as part of the editable text.
function showVaultMedicationChoice(node,entry,position){
  const hints=entry?medicationSpaceHints(entry,vaultText):[];
  if(position)hints.unshift(vaultText('Position in this copy: ','Position in dieser Kopie: ')+position);
  node.hidden=!hints.length;
  node.textContent=hints.length?[vaultText('Selected entry','Auswahl'),...hints].join('\n'):'';
}
function vaultPlanForm(data){
  const tr=vaultText,week=tr(['Mon','Tue','Wed','Thu','Fri','Sat','Sun'],['Mo','Di','Mi','Do','Fr','Sa','So']);
  return `<details class="private-plan" id="privateMedPlan"><summary>${tr('Medication schedules','Medikamentenpläne')}</summary>
    <p>${tr('Offline draft only. Not a dosing instruction. Check the current plan before sending.',
      'Nur Offline-Entwurf. Keine Dosierungsanweisung. Vor dem Senden aktuellen Plan prüfen.')} · ${esc(data.zone)}</p>
    <form autocomplete="off">
      <label>${tr('Schedule','Zeitplan')}<select name="planKey" aria-describedby="planSpacing"><option value="">${tr('New','Neu')}</option>
        ${medicationSchedules(data.plans).map(({key,p,position})=>{
          const label=vaultMedicationLabel(vaultPlanText(p),p,vaultMedicationPosition(position,true));
          return `<option value="${esc(key)}" ${vaultPlanBusy(data,key)?'disabled':''}>${esc(label)}</option>`;
        }).join('')}
      </select></label>
      <small id="planSpacing" class="vault-value" hidden></small>
      <label>${tr('Medication','Medikament')}<input name="medicine" spellcheck="false" required></label>
      <label>${tr('Dose including unit','Dosis mit Einheit')}<input name="dose" required></label>
      <label>${tr('Time','Uhrzeit')}<input type="time" name="clock" required></label>
      <label>${tr('From','Ab')}<input type="date" name="start" min="0001-01-01" max="9999-12-31" required></label>
      <label>${tr('Through (optional)','Bis (optional)')}<input type="date" name="end" min="0001-01-01" max="9999-12-31"></label>
      <fieldset><legend>${tr('Weekdays','Wochentage')}</legend>
        ${week.map((label,i)=>`<label class="vault-join"><input type="checkbox" name="weekday" value="${i+1}">${label}</label>`).join('')}
      </fieldset>
      <button class="small-btn" type="submit">${tr('Save draft','Entwurf speichern')}</button>
      <button class="small-btn" type="button" data-remove-plan hidden>${tr('Draft removal','Löschung vormerken')}</button>
      <p role="alert"></p>
    </form></details>`;
}
function wireVaultPlan(form,data,save){
  const f=form.elements,tr=vaultText,remove=form.querySelector('[data-remove-plan]'),error=form.querySelector('[role=alert]');
  const plans=medicationSchedules(data.plans);
  const position=()=>vaultMedicationPosition(plans.find(row=>row.key===f.planKey.value)?.position,true);
  f.planKey.onchange=()=>{
    const plan=data.plans?.[f.planKey.value];
    showVaultMedicationChoice(form.querySelector('#planSpacing'),plan,position());
    remove.hidden=!plan;
    error.textContent='';
    f.medicine.value=plan?.name||'';
    for(const k of ['dose','start','end'])f[k].value=plan?.[k]||'';
    f.clock.value=plan?.time||'';
    for(const box of f.weekday)box.checked=!!plan?.weekdays.includes(Number(box.value));
  };
  function draft(plan){
    let row;
    try{row=vaultPlanEntry(data,f.planKey.value,plan)}
    catch{error.textContent=tr('Check name, dose, dates and weekdays.','Name, Dosis, Datum und Wochentage prüfen.');return}
    if(confirm([position(),vaultPlanSummary(row),tr('Save locally? Unsaved fields reset.',
      'Lokal speichern? Ungespeicherte Felder werden zurückgesetzt.')].filter(Boolean).join('\n')))save(row);
  }
  form.onsubmit=event=>{
    event.preventDefault();
    if(!checkMedicationText(f,error,tr))return;
    const plan=data.plans?.[f.planKey.value];
    draft({name:healthFormText(f.medicine.value,plan?.name),dose:healthFormText(f.dose.value,plan?.dose),
      time:f.clock.value,start:f.start.value,end:f.end.value||null,
      weekdays:Array.from(f.weekday).filter(box=>box.checked).map(box=>Number(box.value))});
  };
  remove.onclick=()=>draft(null);
}
function vaultDoseSummary(entry){
  return doseText(entry,vaultText)+(entry.note?'\n'+entry.note:'');
}
function vaultDoseChoices(data,date){
  if(!data.scope?.includes('dose')||!date)return [];
  const doses=vaultBase(data,date,'doses')||{};
  const choices=medicationRecords(doses).map(row=>({...row,expected:row.entry}));
  for(const {key,p:plan,position} of medicationSchedules(data.plans)){
    if(!doses[key]&&planApplies(plan,date)&&!(data.pending||[]).some(row=>row.field==='medicationPlan'&&row.value.key===key)){
      choices.push({key,plan,position,expected:null,entry:{name:plan.name,dose:plan.dose,scheduled:plan.time,timezone:data.zone}});
    }
  }
  return choices;
}
function vaultDoseFields(){
  const tr=vaultText;
  return `<div class="private-dose">
    <p>${tr('Saved schedules can be outdated. For logging only, not dosing instructions. Check your records first.',
      'Gespeicherte Zeitpläne können veraltet sein. Nur zur Dokumentation, keine Dosierungsanweisung. Erst Einträge prüfen.')}</p>
    <label>${tr('Record or schedule','Eintrag oder Zeitplan')}<select name="doseChoice" aria-describedby="doseSpacing" required></select></label>
    <small id="doseSpacing" class="vault-value" hidden></small>
    <div id="doseInputs" hidden>
      <p class="vault-value" id="doseOrigin"></p>
      <label>${tr('Medication','Medikament')}<input name="medicine" spellcheck="false" required></label>
      <label>${tr('Dose including unit','Dosis mit Einheit')}<input name="dose" required></label>
      <label>Status<select name="doseState" required>
        <option value="">${tr('Choose','Auswählen')}</option>
        <option value="taken">${tr('Taken','Eingenommen')}</option>
        <option value="skipped">${tr('Skipped','Ausgelassen')}</option>
      </select></label>
      <div id="privateTaken">
        <label>${tr('Actual time','Tatsächliche Uhrzeit')}<input name="doseClock" type="time" required></label>
        <label>${tr('Reported effect','Beobachtete Wirkung')}<select name="doseEffect">
          <option value="">${tr('Not recorded','Nicht erfasst')}</option>
          ${Object.entries(doseEffects(tr)).map(([key,label])=>`<option value="${key}">${label}</option>`).join('')}
        </select></label>
      </div>
      <label>${tr('Optional note','Optionale Notiz')}<textarea name="doseNote" rows="2" spellcheck="false"></textarea></label>
      <p role="alert" id="doseTextError"></p>
    </div>
  </div>`;
}
function wireVaultDose(form,data,original){
  const f=form.elements,date=f.date.value,tr=vaultText;
  const editing=original?.field==='dose';
  const choices=editing?[{...original.value,expected:original.expected}]:vaultDoseChoices(data,date);
  const select=f.doseChoice;
  select.replaceChildren(new Option(tr('Choose','Auswählen'),''));
  if(!editing)select.add(new Option(tr('New as-needed record','Neuer Bedarfseintrag'),'new'));
  for(const {key,entry,expected,position,plan} of choices){
    const pending=!editing&&data.pending.some(row=>row.field==='dose'&&row.date===date&&row.value.key===key);
    const label=expected||editing?doseText(entry,tr):(position?'':'Plan · ')+entry.scheduled+' · '+entry.name+' · '+entry.dose;
    const text=vaultMedicationLabel(label,entry,vaultMedicationPosition(position,!!plan));
    const option=new Option((pending?tr('Pending · ','Ausstehend · '):'')+text,key);
    option.disabled=pending;
    select.add(option);
  }
  select.disabled=editing;
  select.value=editing?original.value.key:'';
  f.doseState.onchange=()=>{
    form.querySelector('#privateTaken').hidden=f.doseClock.disabled=f.doseEffect.disabled=f.doseState.value!=='taken';
  };
  select.onchange=()=>{
    const choice=choices.find(row=>row.key===select.value),entry=choice?.entry;
    const position=vaultMedicationPosition(choice?.position,!!choice?.plan);
    showVaultMedicationChoice(form.querySelector('#doseSpacing'),entry,position);
    form.querySelector('#doseTextError').textContent='';
    form.querySelector('#doseInputs').hidden=!select.value;
    for(const input of form.querySelectorAll('#doseInputs input,#doseInputs select,#doseInputs textarea'))input.disabled=!select.value;
    f.medicine.value=entry?.name||'';
    f.dose.value=entry?.dose||'';
    f.doseState.value=entry?.status||'';
    const locked=!!entry?.status&&attackClock(entry.timezone)===null;
    f.doseState.disabled=!select.value||locked;
    f.doseClock.readOnly=locked;
    f.doseClock.value=entry?.time||'';
    f.doseEffect.value=entry?.effect||'';
    f.doseNote.value=entry?.note||'';
    f.doseState.onchange();
    const planned=entry?.scheduled?tr('Planned ','Geplant ')+entry.scheduled+' · ':'';
    form.querySelector('#doseOrigin').textContent=(locked?doseClockNotice(tr)+'\n':'')+planned+(entry?.timezone||data.zone)+' · '+
      tr('Copy saved ','Kopie gespeichert ')+data.saved+(choice?.expected?'\n'+tr('Replaces: ','Ersetzt: ')+vaultDoseSummary(choice.expected):'');
    return position;
  };
  select.onchange();
}
function newVaultDose(f,data,original){
  const date=f.date.value,editing=original?.field==='dose',choice=f.doseChoice.value;
  const row=editing?{...original.value,expected:original.expected}:vaultDoseChoices(data,date).find(r=>r.key===choice);
  if(!data.scope?.includes('dose')||(!row&&choice!=='new')||
      (editing&&(date!==original.date||choice!==row.key)))throw Error();
  const key=row?.key||crypto.randomUUID().replaceAll('-','');
  const name=healthFormText(f.medicine.value,row?.entry.name),dose=healthFormText(f.dose.value,row?.entry.dose);
  const status=f.doseState.value;
  const previous=row?.entry.status?row.entry:null;
  const taken=status==='taken',time=taken?f.doseClock.value:null,timezone=previous?previous.timezone:data.zone;
  if(!name||!dose||!doseTimeValid(date,status,time,timezone,previous))throw Error();
  const entry={name,dose,status,time,timezone,scheduled:row?.entry.scheduled??null,
    effect:taken?f.doseEffect.value||null:null,note:healthFormText(f.doseNote.value,row?.entry.note)};
  const value={key,entry};
  if(row?.plan)value.plan=structuredClone(row.plan);
  return {id:crypto.randomUUID().replaceAll('-',''),date,field:'dose',value,expected:row?.expected??null};
}
