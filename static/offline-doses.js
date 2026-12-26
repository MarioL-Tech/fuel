// Private records use the same date/key and expected-value protocol as the diary.
// Never use a saved schedule as evidence of intake or as a live instruction.
function vaultDoseSummary(entry){
  return doseText(entry,vaultText)+(entry.note?'\n'+entry.note:'');
}
function vaultDoseChoices(data,date){
  if(!data.scope?.includes('dose')||!date)return [];
  const doses=vaultBase(data,date,'doses')||{};
  const choices=Object.entries(doses).map(([key,entry])=>({key,entry,expected:entry}));
  for(const [key,plan] of Object.entries(data.plans||{})){
    if(!doses[key]&&planApplies(plan,date)){
      choices.push({key,plan,expected:null,entry:{name:plan.name,dose:plan.dose,scheduled:plan.time,timezone:data.zone}});
    }
  }
  return choices;
}
function vaultDoseFields(){
  const tr=vaultText;
  return `<div class="private-dose">
    <p>${tr('Saved schedules can be outdated. For logging only, not dosing instructions. Check your records first.',
      'Gespeicherte Zeitpläne können veraltet sein. Nur zur Dokumentation, keine Dosierungsanweisung. Erst Einträge prüfen.')}</p>
    <label>${tr('Record or schedule','Eintrag oder Zeitplan')}<select name="doseChoice" required></select></label>
    <div id="doseInputs" hidden>
      <p class="vault-value" id="doseOrigin"></p>
      <label>${tr('Medication','Medikament')}<input name="medicine" maxlength="120" spellcheck="false" required></label>
      <label>${tr('Dose including unit','Dosis mit Einheit')}<input name="dose" maxlength="120" required></label>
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
      <label>${tr('Optional note','Optionale Notiz')}<textarea name="doseNote" maxlength="1000" rows="2" spellcheck="false"></textarea></label>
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
  for(const {key,entry,expected} of choices){
    const pending=!editing&&data.pending.some(row=>row.field==='dose'&&row.date===date&&row.value.key===key);
    const label=expected||editing?doseText(entry,tr):'Plan · '+entry.scheduled+' · '+entry.name+' · '+entry.dose;
    const option=new Option((pending?tr('Pending · ','Ausstehend · '):'')+label,key);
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
    form.querySelector('#doseInputs').hidden=!select.value;
    for(const input of form.querySelectorAll('#doseInputs input,#doseInputs select,#doseInputs textarea'))input.disabled=!select.value;
    f.medicine.value=entry?.name||'';
    f.dose.value=entry?.dose||'';
    f.doseState.value=entry?.status||'';
    f.doseClock.value=entry?.time||'';
    f.doseEffect.value=entry?.effect||'';
    f.doseNote.value=entry?.note||'';
    f.doseState.onchange();
    const planned=entry?.scheduled?tr('Planned ','Geplant ')+entry.scheduled+' · ':'';
    form.querySelector('#doseOrigin').textContent=planned+(entry?.timezone||data.zone)+' · '+
      tr('Copy saved ','Kopie gespeichert ')+data.saved+(choice?.expected?'\n'+tr('Replaces: ','Ersetzt: ')+vaultDoseSummary(choice.expected):'');
  };
  select.onchange();
}
function newVaultDose(f,data,original){
  const date=f.date.value,editing=original?.field==='dose',choice=f.doseChoice.value;
  const row=editing?{...original.value,expected:original.expected}:vaultDoseChoices(data,date).find(r=>r.key===choice);
  if(!data.scope?.includes('dose')||(!row&&choice!=='new')||
      (editing&&(date!==original.date||choice!==row.key)))throw Error();
  const key=row?.key||crypto.randomUUID().replaceAll('-','');
  const name=f.medicine.value.trim(),dose=f.dose.value.trim(),status=f.doseState.value;
  const taken=status==='taken',time=taken?f.doseClock.value:null,timezone=row?.entry.timezone||data.zone;
  if(!name||!dose||(!taken&&status!=='skipped')||taken&&!validAttackTime(date+'T'+time,timezone))throw Error();
  const entry={name,dose,status,time,timezone,scheduled:row?.entry.scheduled??null,
    effect:taken?f.doseEffect.value||null:null,note:f.doseNote.value.trim()};
  const value={key,entry};
  if(row?.plan)value.plan=structuredClone(row.plan);
  return {id:crypto.randomUUID().replaceAll('-',''),date,field:'dose',value,expected:row?.expected??null};
}
