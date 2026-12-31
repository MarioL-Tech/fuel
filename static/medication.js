// Plans are prompts, not evidence that a dose was taken.
function medicineLabel(){return copy('Medication','Medikamente')}
function doseEffects(tr=copy){
  return {none:tr('No relief','Keine Besserung'),partial:tr('Some relief','Etwas besser'),
    helped:tr('Helped','Geholfen'),unsure:tr('Unsure','Unsicher')};
}
function validPlanDates(start,end){
  return validDiaryDate(start)&&(end===null||(validDiaryDate(end)&&end>=start));
}
function planApplies(plan,date){
  return plan.start<=date&&(!plan.end||date<=plan.end)&&plan.weekdays.includes(routineWeekday(date));
}
// Number the complete saved lists before filtering prompts or grouping effects.
// The private copy uses its own records, never the signed-in diary.
function medicationRecords(doses){
  const rows=Object.entries(doses||{}).map(([key,entry])=>({key,entry}));
  const time=row=>row.entry.time||row.entry.scheduled||'';
  rows.sort((a,b)=>time(b).localeCompare(time(a)));
  if(rows.length>1)rows.forEach((row,i)=>row.position=i+1);
  return rows;
}
function medicationSchedules(plans){
  const rows=Object.entries(plans||{}).sort((a,b)=>a[1].time.localeCompare(b[1].time));
  return rows.map(([key,p],i)=>({key,p,position:rows.length>1?i+1:null}));
}
function medicationHistory(end,days){
  if(DATA?.profile?.chronic_illness!==true)return [];
  const cursor=new Date(end+'T12:00Z'),rows=[];
  for(let i=0;i<days;i++){
    const date=cursor.toISOString().slice(0,10);
    for(const row of medicationRecords(DATA.days[date]?.doses))rows.push({date,...row});
    cursor.setUTCDate(cursor.getUTCDate()-1);
  }
  return rows;
}
function doseText(entry,tr=copy){
  const taken=entry.status==='taken';
  const facts=[entry.name,entry.dose,taken?tr('Taken','Eingenommen'):tr('Skipped','Ausgelassen')];
  if(taken)facts.push(entry.time+' ('+entry.timezone+')',doseEffects(tr)[entry.effect]||tr('Effect not recorded','Wirkung nicht erfasst'));
  if(entry.scheduled)facts.push(tr('Planned ','Geplant ')+entry.scheduled);
  return facts.join(' · ')+(taken?'':' ('+entry.timezone+')');
}
// Ordinary HTML collapses spaces that distinguish exact medication groups.
// Describe unusual runs separately, never insert markers into the dose.
function medicationSpaceHints({name='',dose=''},tr){
  function hint(label,text){
    const runs=[];
    let word=0;
    for(const match of text.matchAll(/ +|[^ ]+/g)){
      const part=match[0];
      if(part[0]!==' '){word++;continue}
      const end=match.index+part.length===text.length;
      if(word&&!end&&part.length===1)continue;
      const where=!word?tr('at start','am Anfang'):end?tr('at end','am Ende'):tr('after word ','nach Wort ')+word;
      runs.push(part.length+' '+where);
    }
    return runs.length?`${label} · ${tr('Spaces','Leerzeichen')}: ${runs.join(', ')}`:'';
  }
  return [hint('Name',name),hint(tr('Dose','Dosis'),dose)].filter(Boolean);
}
function medicationSpacing(entry){
  return medicationSpaceHints(entry,copy).map(text=>`<small>${esc(text)}</small>`).join('');
}
function medicationPosition(position,schedule=false){
  if(!position)return '';
  const label=schedule?copy('Schedule','Zeitplan'):copy('Entry','Eintrag');
  return `<bdi data-med-position>${label} ${esc(position)}</bdi> · `;
}
function doseRow({date,key,entry,position}){
  return `<button class="attack-row" type="button" data-dose="${esc(key)}" data-date="${esc(date)}">
    <span><b>${medicationPosition(position)}${esc(date)}</b><small>${esc(doseText(entry))}</small>${medicationSpacing(entry)}</span><span>${copy('Edit','Ändern')}</span></button>`;
}
// A record occupies its schedule's slot even after a plan edit. Compare
// planned times, never the actual intake time or the reported effect.
function doseScheduleComparison({date,key,entry}){
  const plan=DATA.medicationPlans?.[key];
  if(!entry.scheduled||!plan||!planApplies(plan,date))return '';
  const differences=[
    [copy('Medication','Medikament'),entry.name,plan.name,'name'],
    [copy('Dose','Dosis'),entry.dose,plan.dose,'dose'],
    [copy('Planned time','Geplante Uhrzeit'),entry.scheduled,plan.time],
    [copy('Time zone','Zeitzone'),entry.timezone,DATA.settings.timezone]
  ].filter(([,saved,current])=>saved!==current);
  if(!differences.length)return '';
  const display=(value,field)=>`<bdi>${esc(value)}</bdi>${field?medicationSpacing({[field]:value}):''}`;
  return `<details class="dose-comparison">
    <summary>${copy('Record differs from schedule','Eintrag weicht vom Zeitplan ab')} · ${esc(date)}</summary>
    ${differences.map(([label,saved,current,field])=>`<p><b>${label}</b><br>
      ${copy('Recorded','Erfasst')}: ${display(saved,field)}<br>
      ${copy('Current schedule','Aktueller Zeitplan')}: ${display(current,field)}</p>`).join('')}
    <small>${copy('This date already has a record for this schedule. No second prompt. This is not dosing advice.',
      'Für diesen Zeitplan gibt es an diesem Tag bereits einen Eintrag. Keine zweite Abfrage. Keine Dosierungsempfehlung.')}</small>
  </details>`;
}
function reportedEffects(rows){
  // Match recorded text exactly. Never merge by plan, normalize units or infer intake.
  const groups=new Map();
  for(const {date,entry,position} of rows){
    if(entry.status!=='taken')continue;
    const {name,dose,effect}=entry,key=JSON.stringify([name,dose]);
    if(!groups.has(key))groups.set(key,{name,dose,entries:[],helped:0,partial:0,none:0,unsure:0,missing:0});
    const group=groups.get(key);
    const outcome=effect??'missing';
    group.entries.push({date,position,time:entry.time,timezone:entry.timezone,scheduled:entry.scheduled,outcome});
    group[outcome]++;
  }
  return [...groups.values()];
}
function effectHistory(rows){
  const groups=reportedEffects(rows);
  if(!groups.length)return '';
  const labels=doseEffects();
  const counts={helped:labels.helped,partial:labels.partial,none:labels.none,unsure:labels.unsure,
    missing:copy('Effect not recorded','Wirkung nicht erfasst')};
  return `<details class="effect-history">
    <summary>${copy('Reported effects by dose','Wirkung nach Dosis')}</summary>
    <small>${copy('Taken entries only, grouped by exact name and dose. Includes scheduled and as-needed doses. These counts do not establish effectiveness.',
      'Nur als eingenommen erfasst, nach exaktem Namen und Dosis gruppiert. Mit planmäßigen und Bedarfseinnahmen. Die Zahlen belegen keine Wirksamkeit.')}</small>
    ${groups.map(group=>`<section>
      <h3><bdi>${esc(group.name)}</bdi><br>${copy('Dose','Dosis')}: <bdi>${esc(group.dose)}</bdi></h3>
      ${medicationSpacing(group)}
      <b>${copy('Taken','Eingenommen')}: ${group.entries.length}</b>
      <dl>${Object.entries(counts).map(([key,label])=>`<dt>${label}</dt><dd>${group[key]}</dd>`).join('')}</dl>
      <details class="effect-entries">
        <summary>${copy('Entries counted','Gezählte Einträge')}</summary>
        <ul>${group.entries.map(row=>`<li>
          <b>${medicationPosition(row.position)}${esc(row.date)} · ${esc(row.time)}</b> (${esc(row.timezone)})<br>
          ${row.scheduled?copy('Planned ','Geplant ')+esc(row.scheduled):copy('As needed','Bei Bedarf')}
          · ${counts[row.outcome]}
        </li>`).join('')}</ul>
      </details>
    </section>`).join('')}
  </details>`;
}
function medicationPanel(date,history=false){
  if(DATA?.profile?.chronic_illness!==true)return '';
  const rows=medicationHistory(date,history?30:1);
  if(history){
    const taken=rows.filter(row=>row.entry.status==='taken').length;
    return `<section class="glass section medication"><h2>${medicineLabel()} · ${copy('30 days','30 Tage')}</h2>
      <p>${copy('Taken','Eingenommen')}: ${taken} · ${copy('Skipped','Ausgelassen')}: ${rows.length-taken}</p>
      <small>${copy('Self-reported entries only. Missing dates are unknown.','Nur eigene Angaben. Tage ohne Eintrag sind unbekannt.')}</small>
      ${rows.some(row=>row.position)?`<p>${copy('Entry numbers show list positions for each date, not the order taken. Review history includes skipped records.',
        'Die Nummern zeigen die Listenposition pro Tag, nicht die Reihenfolge der Einnahme. „Verlauf ansehen“ enthält auch ausgelassene Einträge.')}</p>`:''}
      ${effectHistory(rows)}
      ${rows.length?`<details><summary>${copy('Review history','Verlauf ansehen')}</summary>${rows.map(doseRow).join('')}</details>`:''}</section>`;
  }
  const numbered=medicationSchedules(DATA.medicationPlans).map(({key,p,position})=>({key,p,heading:medicationPosition(position,true)}));
  const pending=numbered.filter(({key,p})=>planApplies(p,date)&&!DATA.days[date]?.doses?.[key]);
  return `<section class="glass section medication">
    <div class="section-head"><h2>${medicineLabel()}</h2>
      <button type="button" id="newDose" class="small-btn">${copy('+ Entry','+ Eintrag')}</button></div>
    <small>${copy('For your records, not dosing instructions. Check the date before logging.',
      'Zur Dokumentation, keine Dosierungsanweisung. Datum vor dem Eintragen prüfen.')}</small>
    ${pending.map(({key,p,heading})=>`<button class="attack-row" type="button" data-dose="${esc(key)}" data-date="${esc(date)}">
      <span><b>${heading}${esc(p.time)} · ${esc(p.name)}</b><small>${esc(p.dose)} · ${copy('Not recorded','Nicht erfasst')}</small>${medicationSpacing(p)}</span>
      <span>${copy('Record','Erfassen')}</span></button>`).join('')}
    ${rows.map(row=>doseRow(row)+doseScheduleComparison(row)).join('')}
    <details id="medSchedules"><summary>${copy('Schedules','Zeitpläne')} (${numbered.length})</summary>
      ${numbered.map(({key,p,heading})=>`<button type="button" class="attack-row" data-med-plan="${esc(key)}">
        <span><b>${heading}${esc(p.time)} · ${esc(p.name)} · ${esc(p.dose)}</b>
        ${medicationSpacing(p)}
        <small>${p.weekdays.map(d=>routineWeek()[d-1]).join(' ')} · ${esc(p.start)} – ${esc(p.end||'…')}</small></span>
        <span>${copy('Edit','Ändern')}</span></button>`).join('')}
      <button type="button" class="small-btn" data-med-plan="">${copy('+ Schedule','+ Zeitplan')}</button>
    </details></section>`;
}
function doseChange(key,entry,previous,plan){
  // Only a new entry from a prompt depends on the plan shown at opening.
  // History remains editable even after its original schedule disappears.
  return !previous&&plan?{key,entry,plan:structuredClone(plan)}:{key,entry};
}
// Python's isprintable() excludes Unicode separators and control/format
// characters except ordinary space. Don't silently rewrite copied doses.
function checkMedicationText(fields,error,tr,note){
  for(const field of [fields.medicine,fields.dose]){
    const bad=/(?! )[\p{C}\p{Z}]/u.exec(field.value);
    if(!bad)continue;
    const label=field===fields.dose?tr('Dose','Dosis'):tr('Medication','Medikament');
    const code=bad[0].codePointAt(0).toString(16).toUpperCase().padStart(4,'0');
    const message=label+' · U+'+code+' · '+tr(
      'Retype the selected character. Use ordinary spaces. Check the name, dose and unit.',
      'Markiertes Zeichen neu eingeben. Normale Leerzeichen verwenden. Name, Dosis und Einheit prüfen.');
    error.textContent=message;
    field.focus();
    field.setSelectionRange(bad.index,bad.index+bad[0].length);
    return false;
  }
  return checkHealthTextLimits([
    [fields.medicine,tr('Medication','Medikament'),120],
    [fields.dose,tr('Dose','Dosis'),120],
    [note,tr('Notes','Notizen'),1000]
  ],error,tr);
}
function doseClockNotice(tr){
  return tr('Recorded time zone unavailable. Status and intake time are read-only.',
    'Erfasste Zeitzone nicht verfügbar. Status und Einnahmezeit sind schreibgeschützt.');
}
function doseSkipWarning(date,previous,entry,tr=copy){
  if(previous?.status!=='taken'||entry?.status!=='skipped')return '';
  const effect=doseEffects(tr)[previous.effect]||tr('Effect not recorded','Wirkung nicht erfasst');
  return tr('Changing Taken to Skipped removes the actual time and any reported effect.',
    'Beim Wechsel von „Eingenommen“ zu „Ausgelassen“ entfallen die tatsächliche Uhrzeit und die gemeldete Wirkung.')+
    '\n'+date+' · '+previous.time+' ('+previous.timezone+') · '+effect;
}
function doseTimeValid(date,status,time,zone,previous){
  if(status!=='taken'&&status!=='skipped')return false;
  if(attackClock(zone)===null){
    // Never turn a plan into evidence of intake or reinterpret a saved wall time.
    if(!previous)return status==='skipped'&&time===null;
    return previous.timezone===zone&&previous.status===status&&previous.time===time;
  }
  return status==='skipped'?time===null:validAttackTime(date+'T'+time,zone);
}
function editMedication(date,key,planMode,position=''){
  if(DATA?.profile?.chronic_illness!==true)return;
  const plan=key?DATA.medicationPlans?.[key]:null;
  const previous=key?(planMode?plan:DATA.days[date]?.doses?.[key]??null):null;
  if(key&&!previous&&!plan)return;
  const id=key||crypto.randomUUID().replaceAll('-','');
  const source=previous||plan;
  const zone=!planMode&&previous?previous.timezone:DATA.settings.timezone;
  const locked=!planMode&&previous&&attackClock(zone)===null;
  const scheduled=previous?previous.scheduled:plan?.time||null;
  const host=document.getElementById('drawerContent');
  const title=planMode?copy('Medication schedule','Medikamentenplan'):copy('Medication entry','Medikamenteneintrag');
  const label=(en,de,name,attrs,value)=>`<label class="field">${copy(en,de)}<input name="${name}" class="logger-input" ${attrs} value="${esc(value)}"></label>`;
  host.innerHTML=`<form id="medForm">
    <div class="eyebrow">${esc(date)} · ${esc(zone)}</div><h2>${title}</h2>
    ${position?`<small>${esc(position)} · ${copy('List position when opened. Check the details before saving or deleting.',
      'Listenposition beim Öffnen. Angaben vor dem Speichern oder Löschen prüfen.')}</small>`:''}
    ${label('Medication','Medikament','medicine','required',source?.name)}
    ${label('Dose including unit','Dosis mit Einheit','dose','required',source?.dose)}
    ${planMode?`
      <small>${copy('One time per schedule, in diary local time. No alarms.','Eine Uhrzeit pro Zeitplan in Tagebuch-Ortszeit. Keine Alarme.')}</small>
      ${label('Scheduled time','Geplante Uhrzeit','clock','type="time" required',previous?.time)}
      <fieldset><legend>${copy('Weekdays','Wochentage')}</legend>
        ${routineWeek().map((day,i)=>`<label><input type="checkbox" name="weekday" value="${i+1}" ${(previous?.weekdays||[routineWeekday(date)]).includes(i+1)?'checked':''}>${day}</label>`).join('')}
      </fieldset>
      ${label('Start','Beginn','start','type="date" min="0001-01-01" max="9999-12-31" required',previous?.start||date)}
      ${label('Last day (optional)','Letzter Tag (optional)','end','type="date" min="0001-01-01" max="9999-12-31"',previous?.end)}
    `:`
      ${scheduled?`<small>${copy('Planned time','Geplante Uhrzeit')}: ${esc(scheduled)}</small>`:''}
      ${locked?`<p>${doseClockNotice(copy)}</p>`:''}
      <label class="field">Status<select name="state" required>
        <option value="">${copy('Choose','Auswählen')}</option>
        <option value="taken">${copy('Taken','Eingenommen')}</option>
        <option value="skipped">${copy('Skipped','Ausgelassen')}</option>
      </select></label>
      <div id="doseTaken">
        ${label('Actual time','Tatsächliche Uhrzeit','clock','type="time" required',previous?.time)}
        <label class="field">${copy('Reported effect','Beobachtete Wirkung')}<select name="effect">
          <option value="">${copy('Not recorded','Nicht erfasst')}</option>
          ${Object.entries(doseEffects()).map(([value,label])=>`<option value="${value}">${label}</option>`).join('')}
        </select></label>
      </div>
      <label class="field">${copy('Notes (optional)','Notizen (optional)')}<textarea name="note" rows="2"></textarea></label>
    `}
    <div role="alert"></div>
    <button class="logger-add" type="submit">${copy('Save','Speichern')}</button>
    ${previous?`<button type="button" class="small-btn" id="removeMedication">${copy('Delete','Löschen')}</button>`:''}
  </form>`;
  const form=host.querySelector('form'),fields=form.elements,error=form.querySelector('[role=alert]');
  if(!planMode){
    // The HTML parser would discard a leading newline in textarea markup.
    fields.note.value=previous?.note??'';
    fields.state.value=previous?.status||'';
    fields.state.disabled=fields.clock.readOnly=!!locked;
    fields.effect.value=previous?.effect||'';
    fields.state.onchange=()=>{
      host.querySelector('#doseTaken').hidden=fields.clock.disabled=fields.effect.disabled=fields.state.value!=='taken';
    };
    fields.state.onchange();
  }
  let busy=false;
  async function save(entry){
    if(busy)return;
    busy=true;
    try{
      const change=planMode?reviewedScheduleChange({id,expected:previous,value:entry,timezone:zone},true):null;
      if(planMode&&!change)return;
      const warning=!planMode&&doseSkipWarning(date,previous,entry);
      if(warning&&!confirm(warning+'\n'+copy('Save this change?','Änderung speichern?')))return;
      form.inert=true;
      const answer=planMode?await apiPost('/api/medication-plans',change):
        await apiPost('/api/diary/dose',{date,expected:previous,value:doseChange(id,entry,previous,plan)});
      if(!form.isConnected)return;
      closeDrawer();
      showToast(answer.queued?queuedMessage():entry?copy('Saved','Gespeichert'):copy('Deleted','Gelöscht'));
    }catch(err){
      error.textContent=err.diaryChanged?err.message:
        planMode&&err.status===409?scheduleConflict(err):
        err.status===409&&err.message==='schedule changed'?
        copy('Schedule changed. Not recorded. Reload and check your records.',
          'Zeitplan geändert. Nicht erfasst. Neu laden und Einträge prüfen.'):
        err.status===409?copy('Entry changed. Reload first.','Eintrag geändert. Bitte neu laden.'):
        planMode?scheduleUnconfirmed():healthUnconfirmed();
    }finally{busy=false;form.inert=false}
  }
  form.onsubmit=event=>{
    event.preventDefault();
    if(!checkMedicationText(fields,error,copy,fields.note))return;
    const name=healthFormText(fields.medicine.value,source?.name),dose=healthFormText(fields.dose.value,source?.dose);
    if(!name||!dose){error.textContent=copy('Enter name and dose.','Name und Dosis eingeben.');return}
    if(planMode){
      const weekdays=Array.from(form.querySelectorAll('[name=weekday]:checked'),box=>Number(box.value));
      const start=fields.start.value,end=fields.end.value||null;
      if(!weekdays.length||!validPlanDates(start,end)){
        error.textContent=copy('Check weekdays and date range.','Wochentage und Zeitraum prüfen.');
        return;
      }
      save({name,dose,weekdays,start,end,time:fields.clock.value});
    }else{
      const status=fields.state.value,taken=status==='taken',time=taken?fields.clock.value:null;
      if(!doseTimeValid(date,status,time,zone,previous)){
        error.textContent=locked?doseClockNotice(copy):attackClock(zone)===null?
          copy('Diary time zone unavailable. Cannot record intake.','Tagebuchzeitzone nicht verfügbar. Einnahme kann nicht erfasst werden.'):
          copy('Check local time.','Ortszeit prüfen.');
        return;
      }
      save({name,dose,status,time,scheduled,timezone:zone,effect:taken?fields.effect.value||null:null,
        note:healthFormText(fields.note.value,previous?.note)});
    }
  };
  if(previous)host.querySelector('#removeMedication').onclick=()=>{
    if(confirm(planMode?copy('Delete schedule? Recorded entries stay.','Zeitplan löschen? Einträge bleiben erhalten.'):
      copy('Permanently delete this record?','Eintrag endgültig löschen?')))save(null);
  };
  document.getElementById('drawerBackdrop').setAttribute('aria-label',position?title+' · '+position:title);
  presentDrawer();
}
function mountMedication(host,date){
  host.querySelector('#newDose')?.addEventListener('click',()=>editMedication(date,null,false));
  // A silent diary refresh can turn a prompt into history or vice versa.
  // Historical edits depend on the entry, not today's plan or diary zone.
  function bind(button,day,key,planMode){
    const review=()=>{
      const entry=!planMode&&DATA.days[day]?.doses?.[key];
      return entry?{entry}:{plan:DATA.medicationPlans?.[key],timezone:DATA.settings.timezone};
    };
    const displayed=structuredClone(review());
    const position=button.querySelector('[data-med-position]')?.textContent||'';
    button.onclick=()=>{
      if(!button.isConnected||DATA?.profile?.chronic_illness!==true)return;
      if(!sameSavedRecord(displayed,review())){
        showToast(copy('Medication details changed. Reload and check the date.',
          'Medikamentendaten geändert. Neu laden und Datum prüfen.'));
        return;
      }
      editMedication(day,key,planMode,position);
    };
  }
  host.querySelectorAll('[data-dose]').forEach(b=>bind(b,b.dataset.date,b.dataset.dose,false));
  host.querySelectorAll('[data-med-plan]').forEach(b=>{
    if(b.dataset.medPlan)bind(b,date,b.dataset.medPlan,true);
    else b.onclick=()=>editMedication(date,null,true);
  });
}
