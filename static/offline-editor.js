// Persist the exact operation, including its id, before any network send.
// A lost response leaves it frozen: retries must use the original receipt.
function vaultOperation(data,entry){
  return {generation:data.generation,id:entry.id,date:entry.date,field:entry.field,value:entry.value,expected:null};
}
function vaultEntrySummary(entry){
  if(entry.field==='water')return '+'+entry.value+' ml';
  const meal=entry.value,item=meal.items[0];
  return meal.time+' · '+meal.name+' · '+item.qty+' · '+item.kcal+' kcal · '+
    item.protein+' g '+vaultText('protein','Eiweiß')+' · '+item.carbs+' g '+vaultText('carbs','Kohlenhydrate')+
    ' · '+item.fat+' g '+vaultText('fat','Fett');
}
function newVaultEntry(fields){
  const date=fields.date.value,id=crypto.randomUUID().replaceAll('-','');
  if(fields.kind.value==='water')return {id,date,field:'water',value:fields.water.valueAsNumber};
  const name=fields.food.value.trim();
  if(!name)throw Error();
  const item={name,qty:fields.grams.valueAsNumber+' g',override:true};
  for(const key of ['kcal','protein','carbs','fat'])item[key]=fields[key].valueAsNumber;
  return {id,date,field:'meal',value:{name,time:fields.time.value,source:'manual entry',items:[item]}};
}
function vaultFields(zone){
  const tr=vaultText,now=attackNow(zone);
  return `<form id="privateEntry" autocomplete="off">
    <label>${tr('Date','Datum')} · ${esc(zone)}<input type="date" name="date" required min="1900-01-01" max="${now.slice(0,10)}" value="${now.slice(0,10)}"></label>
    <label>${tr('Entry','Eintrag')}<select name="kind"><option value="meal">${tr('Meal','Mahlzeit')}</option>
      <option value="water">${tr('Add water','Wasser hinzufügen')}</option></select></label>
    <fieldset data-kind="meal">
      <legend>${tr('Totals for this portion','Gesamtwerte der Portion')}</legend>
      <label>${tr('Time','Uhrzeit')}<input name="time" type="time" required value="${now.slice(11)}"></label>
      <label>${tr('Name','Name')}<input name="food" required maxlength="200"></label>
      ${[['grams',tr('Portion (g)','Portion (g)')],['kcal','kcal'],['protein',tr('Protein (g)','Eiweiß (g)')],
        ['carbs',tr('Carbs (g)','Kohlenhydrate (g)')],['fat',tr('Fat (g)','Fett (g)')]].map(([key,title])=>
        `<label>${title}<input type="number" name="${key}" required step="0.1" min="${key==='grams'?0.1:0}" max="100000"></label>`).join('')}
    </fieldset>
    <fieldset data-kind="water" hidden disabled>
      <label>${tr('Amount to add (ml)','Menge hinzufügen (ml)')}<input type="number" name="water" required min="1" max="10000" value="250"></label>
    </fieldset>
    <button class="primary-btn" type="submit">${tr('Save encrypted entry','Eintrag verschlüsselt speichern')}</button>
    <button class="small-btn" id="cancelPrivateEdit" type="button" hidden>${tr('Cancel edit','Abbrechen')}</button>
  </form>`;
}

function mountVaultEditor(host,data,password,record,online){
  const tr=vaultText,epoch=authEpoch;
  let busy=false;
  const active=()=>host.isConnected&&!document.hidden&&epoch===authEpoch;
  const currentCopy=()=>active()&&savedDiary()===record;
  async function persist(next){
    const sealed=(next.pending.length?pendingVault:'')+await sealDiary(next,password);
    await commitVault(record,sealed,active);
    data=next;
    record=sealed;
  }
  async function send(entry){
    if(!online||!csrfToken||!currentCopy()||outbox.length)throw Error();
    // Check generation before disclosing the edit to a restored/replaced diary.
    const check=await syncPost({start:true},epoch);
    if(!check.res.ok||check.body.generation!==data.generation)return false;
    if(!entry.sent){
      const pending=data.pending.map(row=>row.id===entry.id?{...row,sent:true}:row);
      await persist({...data,pending});
    }
    if(!currentCopy()||outbox.length)throw Error();
    const op=vaultOperation(data,entry);
    const {res,body}=await syncPost(op,epoch);
    if(!res.ok||body.id!==op.id||!body.data?.days)throw Error();
    DATA=body.data;
    render();
    if(!currentCopy())throw Error();
    const snapshot=vaultSnapshot(DATA,todayKey());
    await persist({...data,...snapshot,pending:data.pending.filter(row=>row.id!==op.id)});
    return true;
  }
  function draw(message=''){
    const rows=data.pending;
    host.innerHTML=`<p>${online?tr('Send one entry at a time. Meals append, water is added to the current total.',
      'Einzeln senden. Mahlzeiten werden angehängt, Wasser wird zur aktuellen Menge addiert.'):
      tr('Saved locally. Sign in later and review these entries in Settings → Private offline startup.',
        'Lokal gespeichert. Später anmelden und unter Einstellungen → Privater Offline-Start prüfen.')}</p>
      <p role="status">${esc(message)}</p>
      <h2>${tr('Pending','Ausstehend')} · ${rows.length}</h2>
      <div id="privateQueue">${rows.map((entry,i)=>`<section>
        <b>${esc(entry.date)}</b><p>${esc(vaultEntrySummary(entry))}</p>
        ${entry.sent?`<p>${tr('Delivery uncertain. Retry the same entry; do not re-enter it.',
          'Zustellung unklar. Diesen Eintrag erneut senden, nicht neu erfassen.')}</p>`:''}
        ${online?`<button class="small-btn" data-send="${i}">${entry.sent?tr('Retry','Erneut senden'):tr('Send once','Einmal senden')}</button>`:''}
        ${!online&&!entry.sent?`<button class="small-btn" data-edit="${i}">${tr('Edit','Ändern')}</button>`:''}
        <button class="small-btn" data-discard="${i}">${tr('Discard local entry','Lokalen Eintrag verwerfen')}</button>
      </section>`).join('')}</div>
      ${online?'':vaultFields(data.zone)}`;
    const status=host.querySelector('[role=status]');
    async function change(action){
      if(busy||!currentCopy())return;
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
      const entry=rows[button.dataset.send];
      if(!confirm(tr('Send this entry to Fuel?','Diesen Eintrag an Fuel senden?')+'\n'+entry.date+' · '+vaultEntrySummary(entry)))return;
      change(()=>{
        const work=writeQueue.then(()=>send(entry));
        writeQueue=work.catch(()=>{});
        return work.then(ok=>ok?tr('Synced. Reopen to view the updated copy.','Abgeglichen. Aktualisierte Kopie erneut öffnen.'):
          tr('Diary replaced. Do not retry on this database.','Tagebuch ersetzt. Nicht an diese Datenbank senden.'));
      });
    });
    host.querySelectorAll('[data-discard]').forEach(button=>button.onclick=()=>{
      if(!confirm(tr('Discard locally? This cannot undo delivery.','Lokal verwerfen? Bereits gesendete Einträge bleiben erhalten.')))return;
      change(()=>persist({...data,pending:rows.filter((_,i)=>i!==Number(button.dataset.discard))}));
    });
    if(online)return;
    const form=host.querySelector('#privateEntry'),fields=form.elements;
    let editing=-1;
    fields.kind.onchange=()=>{
      for(const field of form.querySelectorAll('fieldset'))field.hidden=field.disabled=field.dataset.kind!==fields.kind.value;
    };
    const cancel=host.querySelector('#cancelPrivateEdit');
    cancel.onclick=()=>draw();
    host.querySelectorAll('[data-edit]').forEach(button=>button.onclick=()=>{
      editing=Number(button.dataset.edit);
      const entry=rows[editing];
      fields.date.value=entry.date;
      fields.kind.value=entry.field;
      fields.kind.onchange();
      if(entry.field==='water')fields.water.value=entry.value;
      else{
        const item=entry.value.items[0];
        fields.food.value=item.name;
        fields.time.value=entry.value.time;
        fields.grams.value=parseFloat(item.qty);
        for(const key of ['kcal','protein','carbs','fat'])fields[key].value=item[key];
      }
      cancel.hidden=false;
      form.scrollIntoView({block:'nearest'});
      fields.date.focus();
    });
    form.onsubmit=event=>{
      event.preventDefault();
      if(fields.kind.value==='meal'&&!fields.food.value.trim()){
        status.textContent=tr('Enter a meal name.','Name der Mahlzeit eingeben.');
        return;
      }
      const pending=rows.slice();
      pending[editing<0?rows.length:editing]=newVaultEntry(fields);
      change(async()=>{
        await persist({...data,pending});
        return tr('Saved encrypted on this device.','Auf diesem Gerät verschlüsselt gespeichert.');
      });
    };
  }
  draw();
}
