// Only an explicit one-shot confirmation sends a freshly encoded preview.
function visionTools(){
  return `<details class="vision"><summary>${copy('Optional server analysis','Optionale Serveranalyse')}</summary>
    <p>${copy('Requires a vision model on your Fuel server. Check the entire image for private details before sending. Estimates may be wrong.',
      'Benötigt ein Bildmodell auf deinem Fuel-Server. Ganzes Bild vor dem Senden auf private Inhalte prüfen. Schätzungen können falsch sein.')}</p>
    <button class="small-btn" type="button" data-analyze="plate">${copy('Suggest foods & grams','Speisen und Gramm schätzen')}</button>
    <button class="small-btn" type="button" data-analyze="label">${copy('Read label per 100 g','Nährwerte pro 100 g lesen')}</button>
    <div role="status" class="vision-state"></div><div class="vision-result"></div></details>`;
}

// Keep printed units through review. Never add salt and sodium together.
function reviewedLabel(values){
  const {salt_g,...per100}=values;
  for(const [key,value] of Object.entries(values)){
    const maximum=key==='kcal'?1000:key==='sodium_mg'?100000:100;
    if(!Number.isFinite(value)||value<0||value>maximum)throw Error();
  }
  if(!(per100.protein+per100.carbs+per100.fat<=102)||!Number.isFinite(per100.kcal))throw Error();
  if(per100.sugars>per100.carbs||per100.sat_fat>per100.fat)throw Error();
  if(salt_g!=null){
    if(per100.sodium_mg!=null)throw Error();
    per100.sodium_mg=salt_g*400;
  }
  return per100;
}

function visionLabel(host,label){
  if(!label){
    host.textContent=copy('No clear per-100 g table. Try a sharper crop or enter manually.',
      'Keine klare Tabelle pro 100 g. Schärferen Ausschnitt wählen oder manuell eingeben.');
    return;
  }
  const fields={kcal:'kcal',protein:i18n('protein')+' (g)',carbs:i18n('carbs')+' (g)',fat:i18n('fat')+' (g)'};
  const extra={sugars:copy('Sugars','Zucker')+' (g)',sat_fat:copy('Saturated fat','Gesättigte Fettsäuren')+' (g)',
    fiber:copy('Fibre','Ballaststoffe')+' (g)',salt_g:copy('Salt','Salz')+' (g)',sodium_mg:copy('Sodium','Natrium')+' (mg)'};
  host.innerHTML=`<form class="vision-label">
    <p>${copy('Check the 100 g column. Use kcal, not kJ. Enter the name and all four values below.',
      'Spalte pro 100 g prüfen. kcal statt kJ verwenden. Name und alle vier Werte unten eingeben.')}</p>
    <label>${copy('Food name','Lebensmittel')}<input class="logger-input" required maxlength="200" name="product"></label>
    ${Object.entries(fields).map(([key,title])=>`<label>${title}<input class="logger-input" name="${key}" required type="number" step="any"
      min="0" max="${key==='kcal'?1000:100}" value="${esc(label[key]??'')}"></label>`).join('')}
    <p>${copy('Optional · leave unknowns blank. Use salt in g OR sodium in mg. Fuel stores 1 g salt as 400 mg sodium.',
      'Optional · Unbekanntes leer lassen. Salz in g ODER Natrium in mg. Fuel speichert 1 g Salz als 400 mg Natrium.')}</p>
    ${Object.entries(extra).map(([key,title])=>`<label>${title}<input class="logger-input" name="${key}" type="number" step="any"
      min="0" max="${key==='sodium_mg'?100000:100}" value="${esc(label[key]??'')}"></label>`).join('')}
    <button type="submit" class="small-btn">${copy('Check portion','Portion prüfen')}</button><div role="alert"></div></form>`;
  const form=host.querySelector('form');
  form.onsubmit=event=>{
    event.preventDefault();
    const name=form.elements.product.value.trim();
    const values=Object.fromEntries(Object.keys(fields).map(k=>[k,form.elements[k].valueAsNumber]));
    for(const key of Object.keys(extra)){
      if(form.elements[key].value!=='')values[key]=form.elements[key].valueAsNumber;
    }
    let per100;
    try{
      if(!name)throw Error();
      per100=reviewedLabel(values);
    }catch{
      form.querySelector('[role=alert]').textContent=values.salt_g!=null&&values.sodium_mg!=null?
        copy('Clear either salt or sodium.','Entweder Salz oder Natrium löschen.'):
        values.sugars>values.carbs||values.sat_fat>values.fat?
        copy('Sugars cannot exceed total carbs. Saturated fat cannot exceed total fat.',
          'Zucker darf die Kohlenhydrate nicht übersteigen. Gesättigte Fettsäuren dürfen das Gesamtfett nicht übersteigen.'):
        copy('Check the name and totals.','Name und Summen prüfen.');
      return;
    }
    showFoodPicker({foodId:customId(),name,per100,serving:{g:100},source:copy('Reviewed label','Geprüftes Etikett')});
  };
}

async function visionFoods(host,foods){
  const core=await loadCore().catch(()=>null);
  if(!host.isConnected)return;
  host.textContent=foods.length?copy('Pick the matching food and check the estimated portion. Nothing is logged yet.',
    'Passendes Lebensmittel wählen und geschätzte Portion prüfen. Noch nichts eingetragen.'):
    copy('No clear match. Use search or manual entry.','Kein eindeutiger Treffer. Suche oder manuelle Eingabe verwenden.');
  for(const {name,grams} of foods){
    const row=document.createElement('details');
    row.innerHTML=`<summary>${esc(name)} · ≈ ${grams} g</summary>
      <label>${copy('Find a match locally','Lokal suchen')}<input class="logger-input" value="${esc(name)}" maxlength="80"></label><div></div>`;
    const input=row.querySelector('input'),list=row.querySelector('div');
    function suggest(){
      const query=input.value.trim();
      const matches=query.length<2?[]:mergeFoods(query,core?coreMatches(core,query):[]).slice(0,6);
      list.innerHTML=matches.map((food,i)=>`<button type="button" class="small-btn" data-choice="${i}">${esc(food.name)} · ${fmt(food.per100.kcal)} kcal / 100 g</button>`).join('');
      if(!matches.length)list.textContent=copy('Try a different search.','Anderen Suchbegriff versuchen.');
      list.querySelectorAll('button').forEach(button=>button.onclick=()=>{
        showFoodPicker(matches[button.dataset.choice]);
        const portion=document.getElementById('portionGrams');
        portion.value=grams;
        portion.dispatchEvent(new Event('input'));
      });
    }
    input.onchange=suggest;
    row.ontoggle=()=>{if(row.open)suggest()};
    host.append(row);
  }
}

function wireVision(tools,canvas){
  const section=tools.querySelector('.vision'),status=section.querySelector('.vision-state');
  const buttons=section.querySelectorAll('[data-analyze]');
  let controller;
  function reset(){
    controller?.abort();
    controller=null;
    section.querySelector('.vision-result').replaceChildren();
    status.textContent='';
    buttons.forEach(b=>b.disabled=false);
  }
  for(const button of buttons)button.onclick=async()=>{
    if(controller||tools.hidden||tools.framing||tools.inert)return;
    if(!window.isSecureContext){
      status.textContent=copy('Use HTTPS or localhost.','HTTPS oder localhost verwenden.');
      return;
    }
    const task=button.dataset.analyze,epoch=authEpoch,request=new AbortController();
    controller=request;
    const active=()=>controller===request&&epoch===authEpoch&&tools.isConnected&&!tools.hidden&&!tools.framing&&!tools.inert;
    buttons.forEach(b=>b.disabled=true);
    const result=document.createElement('div');
    section.querySelector('.vision-result').replaceChildren(result);
    status.textContent=copy('Checking server…','Server wird geprüft…');
    try{
      const {model}=await apiGet('/api/vision');
      if(!active())return;
      if(!model){
        status.textContent=copy('No model configured. The image stayed on this device.','Kein Modell eingerichtet. Das Bild blieb auf diesem Gerät.');
        return;
      }
      status.textContent='';
      if(!confirm(copy('Send this entire preview once to Fuel and its server-side model for ',
        'Diese ganze Vorschau einmal an Fuel und sein serverseitiges Modell senden für ')+button.textContent+'?\n'+model))return;
      if(!active())return;
      const image=canvas.toDataURL('image/jpeg',0.82).split(',')[1];
      if(!image||image.length>900000){
        status.textContent=copy('Image too large. Crop it and try again.','Bild zu groß. Bitte zuschneiden und erneut versuchen.');
        return;
      }
      status.textContent=copy('Reading image…','Bild wird gelesen…');
      const response=await fetch('/api/vision',{method:'POST',redirect:'error',cache:'no-store',
        headers:{'Content-Type':'application/json','X-CSRF-Token':csrfToken},
        signal:request.signal,body:JSON.stringify({model,task,language:lang(),image,confirmed:true})});
      if(!active())return;
      if(response.status===401){expireSession();return}
      if(!response.ok)throw Error();
      const answer=await response.json();
      if(!active())return;
      status.textContent='';
      if(task==='plate')await visionFoods(result,answer.foods);
      else visionLabel(result,answer.label);
    }catch{
      if(active())status.textContent=copy('Analysis unavailable. No automatic retry.','Analyse nicht verfügbar. Kein automatischer Neuversuch.');
    }finally{
      if(controller===request){
        controller=null;
        buttons.forEach(b=>b.disabled=false);
      }
    }
  };
  return reset;
}
