// Signed-in human decisions only. Never queue these in either offline editor.
function mcpReviewMarkup(){
  return `<section class="glass settings-card enter" id="mcpReviews">
    <h2>${copy('MCP requests','MCP-Anfragen')}</h2>
    <p>${copy('Only approve entries you recognize. Anyone signed in to this diary can decide. Requests expire after five minutes.',
      'Nur bekannte Einträge bestätigen. Alle im Tagebuch Angemeldeten können entscheiden. Anfragen verfallen nach fünf Minuten.')}</p>
    <button class="small-btn" type="button" id="checkMcp">${copy('Check requests','Anfragen prüfen')}</button>
    <div role="status"></div><div class="mcp-rows"></div></section>`;
}
function mcpDescription(row,targets){
  const value=row.value;
  if(row.tool==='propose_attack')return vaultAttackSummary(value);
  if(row.tool==='propose_dose'){
    const taken=value.status==='taken';
    return [copy('Medication record only','Nur Dokumentation'),
      copy('Medication','Medikament')+': \u2068'+value.name+'\u2069',
      copy('Dose','Dosis')+': \u2068'+value.dose+'\u2069',
      ...medicationSpaceHints(value,copy),
      (value.scheduled?copy('Planned ','Geplant ')+value.scheduled:copy('As needed','Bei Bedarf'))+' · '+value.timezone,
      taken?copy('Taken ','Eingenommen ')+value.time:copy('Skipped','Ausgelassen'),
      ...(taken?[doseEffects()[value.effect]||copy('Effect not recorded','Wirkung nicht erfasst')]:[])
    ].join('\n');
  }
  if(row.tool==='propose_water')return '+'+value+' ml '+copy('water','Wasser');
  if(row.tool==='propose_weight')return vaultEntrySummary({field:'weight',value})+'\n'+weightGoalNotice(targets);
  if(row.tool==='propose_sleep')return vaultEntrySummary({field:'sleep',value});
  if(row.tool==='propose_symptoms')return vaultLabels().dailySymptoms+'\n'+vaultEntrySummary({field:'dailySymptoms',value});
  if(row.tool==='propose_wellbeing')return vaultLabels().wellbeing+'\n'+vaultEntrySummary({field:'wellbeing',value});
  const routine=row.tool==='propose_routine';
  if(!routine&&row.tool!=='propose_meal')throw Error();
  const prefix=routine?copy('Recurring meal','Regelmäßige Mahlzeit')+' · ':'';
  const zone=row.timezone||copy('Time zone not checked','Zeitzone nicht geprüft');
  return [prefix+value.time+' · '+zone+' · '+value.name,...value.items.map(item=>
    [item.name||'—',item.brand,item.code,item.source,item.qty,
      (item.kcal==null||item.kcal===''?'—':fmt(item.kcal,1))+' kcal'].filter(Boolean).join(' · ')
  )].join('\n');
}
function wireMcpReviews(){
  const view=document.getElementById('mcpReviews');
  if(!view||view.dataset.wired)return;
  view.dataset.wired='1';
  const refresh=view.querySelector('#checkMcp'),status=view.querySelector('[role=status]'),list=view.querySelector('.mcp-rows');
  const epoch=authEpoch,active=()=>view.isConnected&&epoch===authEpoch;
  const changed=()=>copy('Diary changed or not verified. Reload before reviewing requests.',
    'Tagebuch geändert oder nicht bestätigt. Vor der Prüfung neu laden.');
  const checkWeight=()=>copy('Reload and check the weight, nutrition targets and pending requests before approving.',
    'Neu laden und vor der Bestätigung Gewicht, Nährstoffziele und offene Anfragen prüfen.');
  refresh.onclick=async()=>{
    if(refresh.disabled||!active())return;
    refresh.disabled=true;
    list.replaceChildren();
    status.textContent=copy('Checking…','Prüfen…');
    try{
      const destination=loadedGeneration;
      if(!destination){status.textContent=changed();return}
      let verified=false;
      const {pending}=await apiGet('/api/mcp/reviews',res=>{
        verified=res.headers.get('X-Fuel-Generation')===destination;
      },{'X-Fuel-Generation':destination});
      if(!active())return;
      if(!verified||loadedGeneration!==destination){status.textContent=changed();return}
      status.textContent=pending.length?'':copy('No pending requests.','Keine offenen Anfragen.');
      for(const [index,row] of pending.entries()){
        const section=document.createElement('section');
        const weight=row.tool==='propose_weight';
        const targets=weight?reviewedWeightTargets():null;
        const text=mcpDescription(row,targets);
        const heading=copy('Request ','Anfrage ')+(index+1)+' · '+row.date;
        const client=copy('Client','Anwendung')+': '+row.client+' · \u2068'+row.name+'\u2069';
        const key='mcpReview'+index;
        const action=(attr,label)=>`<button type="button" class="small-btn" ${attr}
          aria-label="${esc(label+' · '+heading)}" aria-describedby="${key}Client ${key}Summary">${label}</button>`;
        section.innerHTML=`<hr><strong>${esc(heading)}</strong>
          <p id="${key}Client">${esc(client)}</p>
          <p class="mcp-summary" id="${key}Summary">${esc(text)}</p>
          ${['propose_meal','propose_routine'].includes(row.tool)?`<details><summary>${copy('All portion values','Alle Portionswerte')}</summary>
          ${row.value.items.map(item=>`<p>${esc(item.name||'—')}: ${esc(['kcal','protein','carbs','fat',...MICRO.map(([k])=>k)]
            .filter(key=>item[key]!=null&&item[key]!=='').map(key=>key+' '+item[key]).join(' · ')||'—')}</p>`).join('')}</details>`:''}
          ${action('data-deny',copy('Decline','Ablehnen'))}
          ${action('data-approve',copy('Add once','Einmal eintragen'))}`;
        async function decide(approve){
          if(!active()||!section.isConnected||refresh.disabled)return;
          if(loadedGeneration!==destination){
            list.replaceChildren();
            status.textContent=changed();
            return;
          }
          if(approve&&weight){
            if(!targets)return;
            if(!sameSavedRecord(targets,reviewedWeightTargets())){
              list.replaceChildren();
              status.textContent=checkWeight();
              return;
            }
          }
          if(approve&&!confirm([copy('Add to this diary?','In dieses Tagebuch eintragen?'),heading,client,text].join('\n')))return;
          refresh.disabled=true;
          list.inert=true;
          try{
            const decision={id:row.id,approve};
            if(approve&&weight)decision.expectedTargets=targets;
            await apiPost('/api/diary/mcp-review',decision);
            if(epoch===authEpoch)showToast(approve?copy('Added','Eingetragen'):copy('Declined','Abgelehnt'));
          }catch(error){
            if(active()){
              list.replaceChildren();
              status.textContent=error.diaryChanged?changed():
                error.status===409&&approve&&weight?checkWeight():
                error.status===409&&row.tool==='propose_dose'?
                copy('Not saved. Check existing doses, timezone and exact schedule match. The request may also have expired.',
                  'Nicht gespeichert. Einträge, Zeitzone und genaue Übereinstimmung mit dem Plan prüfen. Anfrage evtl. abgelaufen.'):
                error.status===409?copy('Not applied. Check existing entries, timezone, schedule, access and request expiry.',
                'Nicht übernommen. Einträge, Zeitzone, Zeitplan, Zugriff und Ablauf der Anfrage prüfen.'):
                copy('Decision unconfirmed. Check the diary and pending requests before retrying.',
                'Entscheidung nicht bestätigt. Tagebuch und offene Anfragen vor erneutem Versuch prüfen.');
            }
          }finally{refresh.disabled=false;list.inert=false}
        }
        const add=section.querySelector('[data-approve]');
        add.disabled=weight&&!targets;
        add.onclick=()=>decide(true);
        section.querySelector('[data-deny]').onclick=()=>decide(false);
        list.append(section);
      }
    }catch(error){
      if(active())status.textContent=error.status===409?changed():copy('Cannot check requests.','Anfragen nicht verfügbar.');
    }
    finally{refresh.disabled=false}
  };
}
