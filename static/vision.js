// Only an explicit one-shot confirmation sends a freshly encoded preview.
function visionTools(){
  return `<details class="vision"><summary>${copy('Optional server analysis','Optionale Serveranalyse')}</summary>
    <p>${copy('Requires a vision model on your Fuel server. Check the entire image for private details. Large previews may be resized locally. Crop small print first. Estimates may be wrong.',
      'Benötigt ein Bildmodell auf deinem Fuel-Server. Ganzes Bild auf private Inhalte prüfen. Große Vorschauen werden ggf. lokal verkleinert. Kleingedrucktes vorher zuschneiden. Schätzungen können falsch sein.')}</p>
    <p>${copy('Closing this panel or leaving the tab cancels local preparation only. A sent image cannot be recalled.',
      'Schließen oder Tabwechsel bricht nur die lokale Vorbereitung ab. Ein gesendetes Bild lässt sich nicht zurückholen.')}</p>
    <button class="small-btn" type="button" data-analyze="plate">${copy('Suggest foods & grams','Speisen und Gramm schätzen')}</button>
    <button class="small-btn" type="button" data-analyze="label">${copy('Read label per 100 g','Nährwerte pro 100 g lesen')}</button>
    <div role="status" class="vision-state"></div><div class="vision-result"></div></details>`;
}

const labelLimits={kcal:1000,protein:100,carbs:100,fat:100,sugars:100,sat_fat:100,fiber:100,salt_g:100,sodium_mg:100000};
function validLabelReading(key,value){
  return Object.hasOwn(labelLimits,key)&&(value===null||Number.isFinite(value)&&value>=0&&value<=labelLimits[key]);
}

// Keep printed units through review. Never add salt and sodium together.
function reviewedLabel(values){
  const {salt_g,...per100}=values;
  for(const [key,value] of Object.entries(values)){
    if(value===null||!validLabelReading(key,value))throw Error();
  }
  const total=per100.protein+per100.carbs+per100.fat;
  if(!Number.isFinite(total)||exceedsPortion(total,102)||!Number.isFinite(per100.kcal))throw Error();
  if(per100.sugars>per100.carbs||per100.sat_fat>per100.fat)throw Error();
  if(salt_g!=null){
    if(per100.sodium_mg!=null)throw Error();
    per100.sodium_mg=salt_g*400;
  }
  return per100;
}

function wireLabelCode(form){
  const {barcode,barcodePhoto:file}=form.elements,epoch=authEpoch;
  const clear=wireCodePhoto({
    file,status:form.querySelector('[data-code-status]'),use:form.querySelector('[data-use-code]'),
    available:()=>form.isConnected&&epoch===authEpoch&&!barcode.value&&!form.closest('[inert]'),
    tr:copy,message:copy('Check the digits and that this is the same product.',
      'Ziffern prüfen und sicherstellen, dass es dasselbe Produkt ist.'),
    action:copy('Use barcode: ','Barcode übernehmen: '),
    accept:code=>{
      barcode.value=code;
      barcode.dispatchEvent(new Event('input'));
      barcode.focus();
    }
  });
  barcode.addEventListener('input',()=>{
    clear();
    file.disabled=!!barcode.value;
    form.querySelector('[role=alert]').textContent='';
  });
  return clear;
}

// Compare the printed units before salt conversion or portion scaling.
function labelReading(input,original,key){
  if(original==null){
    return input.value===''&&!input.validity.badInput?'':copy('Model: no reading','Modell: kein Wert');
  }
  if(input.valueAsNumber===original)return '';
  const unit=key==='kcal'?'kcal':key==='sodium_mg'?'mg':'g';
  return copy('Model: ','Modell: ')+String(original).replace('.',copy('.',','))+' '+unit;
}

function visionLabel(host,label){
  if(!label){
    host.textContent=copy('No clear per-100 g table. Try a sharper crop or choose “Enter label per 100 g”.',
      'Keine klare Tabelle pro 100 g. Schärferen Ausschnitt wählen oder „Etikett pro 100 g eingeben“ öffnen.');
    return;
  }
  labelForm(host,label);
}

// The encrypted editor uses the unlock language, not signed-in settings.
function labelExtras(tr){
  return {sugars:tr('Sugars','Zucker'),sat_fat:tr('Saturated fat','Gesättigte Fettsäuren'),
    fiber:tr('Fibre','Ballaststoffe'),salt_g:tr('Salt','Salz'),sodium_mg:tr('Sodium','Natrium')};
}
function labelInputs(tr,label=null,prefix=''){
  const fields={kcal:'kcal',protein:tr('Protein','Eiweiß'),carbs:tr('Carbs','Kohlenhydrate'),fat:tr('Fat','Fett')};
  function inputs(group,required){
    return Object.entries(group).map(([key,title])=>{
      const max=labelLimits[key];
      const unit=key==='kcal'?'':key==='sodium_mg'?' (mg)':' (g)';
      return `<div class="label-nutrient"><label>${title}${unit}<input class="logger-input" name="${prefix}${key}" ${required?'required':''}
        type="number" step="any" min="0" max="${max}" value="${esc(label?.[key]??'')}"${label?` aria-describedby="reading-${key}"`:''}></label>
        ${label?`<small id="reading-${key}" role="status"></small>`:''}</div>`;
    }).join('');
  }
  return `${inputs(fields,true)}
    <p>${tr('Optional · leave unknowns blank. Use salt in g OR sodium in mg. Fuel stores 1 g salt as 400 mg sodium.',
      'Optional · Unbekanntes leer lassen. Salz in g ODER Natrium in mg. Fuel speichert 1 g Salz als 400 mg Natrium.')}</p>
    ${inputs(labelExtras(tr),false)}`;
}
function readLabelInputs(fields,tr,prefix=''){
  const values={};
  for(const key of Object.keys(labelLimits)){
    const input=fields[prefix+key];
    if(input.value!==''||input.validity?.badInput)values[key]=input.valueAsNumber;
  }
  try{
    return {per100:reviewedLabel(values),salt:values.salt_g??null};
  }catch{
    throw new RangeError(values.salt_g!=null&&values.sodium_mg!=null?
      tr('Clear either salt or sodium.','Entweder Salz oder Natrium löschen.'):
      values.sugars>values.carbs||values.sat_fat>values.fat?
      tr('Sugars cannot exceed total carbs. Saturated fat cannot exceed total fat.',
        'Zucker darf die Kohlenhydrate nicht übersteigen. Gesättigte Fettsäuren dürfen das Gesamtfett nicht übersteigen.'):
      tr('Check the name and totals.','Name und Summen prüfen.'));
  }
}

// Both forms can be open at once. Only a model review has original readings.
function labelForm(host,label=null){
  const prefix=label?'label':'typedLabel';
  const title=label?copy('Suggested label per 100 g','Vorgeschlagene Werte pro 100 g'):
    copy('Typed label per 100 g','Eingegebene Werte pro 100 g');
  const check=copy('Check portion','Portion prüfen');
  host.innerHTML=`<form class="vision-label" aria-label="${title}">
    <p>${label?copy('Check the 100 g column. Use kcal, not kJ. Enter the name and all four values below.',
      'Spalte pro 100 g prüfen. kcal statt kJ verwenden. Name und alle vier Werte unten eingeben.'):
      copy('Typing here does not send a photo. Enter all four values per 100 g, not per serving or 100 ml. Use kcal, not kJ. Changing the preview clears these fields.',
        'Diese Eingabe sendet kein Foto. Alle vier Werte pro 100 g eingeben, nicht pro Portion oder 100 ml. kcal statt kJ verwenden. Eine geänderte Vorschau leert diese Felder.')}</p>
    <div class="label-nutrient"><label>${copy('Food name','Lebensmittel')}<input class="logger-input" required name="product" aria-describedby="${prefix}NameError"></label>
      <small id="${prefix}NameError" role="status"></small></div>
    ${labelInputs(copy,label)}
    <label class="label-serving">${copy('Printed serving (g, optional)','Portion laut Packung (g, optional)')}
      <input class="logger-input" type="number" name="servingGrams" min="0.1" max="100000" step="0.1" autocomplete="off" aria-describedby="${prefix}ServingHint">
    </label>
    <p id="${prefix}ServingHint">${copy(
      'Leave blank if unknown. Nutrients above stay per 100 g. Saving to My foods uses the portion you choose next.',
      'Wenn unbekannt, leer lassen. Nährwerte oben bleiben pro 100 g. Für eigene Lebensmittel gilt die im nächsten Schritt gewählte Portion.')}</p>
    <label class="label-barcode">${copy('Barcode (optional) · EAN-8 or EAN-13','Barcode (optional) · EAN-8 oder EAN-13')}
      <input class="logger-input" name="barcode" inputmode="numeric" autocomplete="off" spellcheck="false">
    </label>
    <p>${copy('Check the digits on the package. No lookup. Choose Save to My foods in the next step to reuse this label by barcode.',
      'Ziffern auf der Packung prüfen. Keine Abfrage. Im nächsten Schritt als eigenes Lebensmittel speichern, um das Etikett per Barcode wiederzufinden.')}</p>
    <label class="label-barcode">${copy('Read a separate barcode photo locally','Separates Barcode-Foto lokal lesen')}
      <input type="file" name="barcodePhoto" accept="image/jpeg,image/png,image/webp" aria-describedby="${prefix}PhotoHint">
    </label>
    <p id="${prefix}PhotoHint">${copy('No upload. One upright barcode, up to 12 MiB. Clear the barcode field first.',
      'Kein Upload. Ein aufrechter Barcode, bis 12 MiB. Zuerst das Barcodefeld leeren.')}</p>
    <p role="status" data-code-status></p>
    <button type="button" class="small-btn" data-use-code hidden></button>
    <button type="submit" class="small-btn" aria-label="${check} · ${title}">${check}</button><div role="alert"></div></form>`;
  const form=host.querySelector('form');
  const clearCode=wireLabelCode(form);
  const product=form.elements.product,nameError=form.querySelector('#'+prefix+'NameError');
  function checkName(){
    const name=product.value.trim();
    const message=name?foodNameLimit(name,copy):copy('Enter a food name.','Lebensmittel eingeben.');
    if(nameError.textContent!==message)nameError.textContent=message;
    product.ariaInvalid=String(!!message);
    return message?'':name;
  }
  product.oninput=checkName;
  if(label)for(const key of Object.keys(labelLimits)){
    const input=form.elements[key],original=label[key],hint=form.querySelector('#reading-'+key);
    input.oninput=()=>{
      const message=labelReading(input,original,key);
      if(hint.textContent!==message)hint.textContent=message;
    };
  }
  form.onsubmit=event=>{
    event.preventDefault();
    const name=checkName();
    if(!name){product.focus();return}
    clearCode();
    const barcode=form.elements.barcode,code=barcode.value.trim();
    const error=form.querySelector('[role=alert]');
    error.textContent='';
    if(code&&!validEAN(code)){
      error.textContent=copy('Check all 8 or 13 digits, including the check digit, or leave the barcode blank.',
        'Alle 8 oder 13 Ziffern inklusive Prüfziffer prüfen oder den Barcode leer lassen.');
      barcode.focus();
      return;
    }
    if(code&&mine().some(food=>food.code===code||food.foodId==='barcode:'+code)){
      error.textContent=copy('This barcode is already in My foods. Check the saved food or clear the barcode to continue separately.',
        'Dieser Barcode ist bereits unter „Meine Lebensmittel“ gespeichert. Eintrag prüfen oder für einen separaten Eintrag das Barcodefeld leeren.');
      barcode.focus();
      return;
    }
    let per100;
    try{
      per100=readLabelInputs(form.elements,copy).per100;
    }catch(e){
      error.textContent=e.message;
      return;
    }
    // The nutrition column's basis is not a serving recommendation.
    const serving=form.elements.servingGrams;
    if(!serving.reportValidity())return;
    showFoodPicker({foodId:code?'barcode:'+code:customId(),code,name,per100,
      serving:{g:serving.value===''?null:serving.valueAsNumber},
      source:label?copy('Reviewed label','Geprüftes Etikett'):copy('Typed label','Manuell eingegebenes Etikett')});
  };
}

const visionPageSize=6;
function visionMatches(indexes,query){
  const foods=localFoodMatches(indexes,mine(),query,lang());
  const saved=new Set(mine());
  foods.sort((a,b)=>Number(saved.has(b))-Number(saved.has(a)));
  // Keep the strongest matches, but don't bury a local product below a
  // whole page of generic matches. Corrections replace catalog records.
  const product=foods.findIndex(f=>f.market==='AT');
  if(product>=visionPageSize&&!saved.has(foods[visionPageSize-1])){
    foods.splice(visionPageSize-1,0,foods.splice(product,1)[0]);
  }
  return foods;
}

// Offer a second local query, never change the model reading or pick a food.
function visionAlternative(indexes,query){
  const simple=query.replace(/(^|[^\p{L}\p{M}\p{N}])(roh|gekocht|gebraten)e[mnrs]?(?![\p{L}\p{M}\p{N}])/giu,
    (_,prefix,base)=>prefix+base.toLowerCase());
  if(simple===query||!visionMatches(indexes,simple).length)return '';
  return simple;
}

// Both the portion picker and photo logger can outlive a My foods edit.
// Compare the saved correction, not object identity after a JSON round trip.
function foodChoiceChanged({food,personal}){
  const id=food.foodId||(food.code?'barcode:'+food.code:null);
  const current=mine().find(item=>item.foodId===id);
  return personal?!sameSavedRecord(food,current):!!current;
}
function foodChoiceWarning(){
  return copy('My foods changed. Choose a match again.',
    'Meine Lebensmittel wurden geändert. Bitte erneut auswählen.');
}
function refreshVisionChoices(){
  document.querySelectorAll('.vision-food').forEach(row=>row.refreshChoices?.());
}

function visionCatalogs([core,market]=[]){
  return Promise.all([core??loadCore().catch(()=>null),market??loadAustria().catch(()=>null)]);
}

async function visionFoods(host,foods,tools,active){
  if(!foods.length){
    host.textContent=copy('No clear match. Use search or manual entry.','Kein eindeutiger Treffer. Suche oder manuelle Eingabe verwenden.');
    return;
  }
  let indexes=await visionCatalogs();
  if(!active())return;
  host.textContent=copy('Choose each match and check the grams. Add portions here, then log the plate below.',
    'Treffer auswählen und Gramm prüfen. Portionen hier hinzufügen, dann unten den Teller eintragen.');
  const refresh=[];
  if(indexes.includes(null)){
    host.insertAdjacentHTML('beforeend',`<p role="status" id="visionCatalogStatus" tabindex="-1"></p>
      <button type="button" class="small-btn" data-retry-foods aria-describedby="visionCatalogStatus">${copy(
        'Retry food lists','Listen erneut laden')}</button>`);
    const notice=host.querySelector('#visionCatalogStatus'),retry=host.querySelector('[data-retry-foods]');
    const missing=()=>copy('Limited matches. Unavailable: ','Eingeschränkte Treffer. Nicht verfügbar: ')+
      [!indexes[0]&&'Core',!indexes[1]&&copy('Austria','Österreich')].filter(Boolean).join(', ')+
      copy('. Retry loads only food lists. Your photo and search stay here.',
        '. Nur die Listen werden geladen. Foto und Suchbegriff werden nicht gesendet.');
    notice.textContent=missing();
    // The analysis controller retires when the result is displayed. Bind
    // this public-list retry to that result and sign-in, not the upload.
    const epoch=authEpoch,live=()=>host.isConnected&&epoch===authEpoch;
    retry.onclick=async()=>{
      if(retry.hidden||retry.ariaDisabled==='true'||!live()||host.closest('[inert]'))return;
      retry.ariaDisabled='true';
      notice.textContent=copy('Loading food lists…','Lebensmittellisten werden geladen…');
      const next=await visionCatalogs(indexes);
      if(!live())return;
      const changed=next.some((value,i)=>value!==indexes[i]);
      indexes=next;
      if(changed)for(const update of refresh)update();
      retry.ariaDisabled='false';
      notice.textContent=indexes.includes(null)?missing():copy(
        'Food lists loaded. Selections kept. Edit a search to see new matches.',
        'Listen geladen. Auswahl beibehalten. Suche ändern, um neue Treffer zu sehen.');
      if(!indexes.includes(null)){
        if(document.activeElement===retry)notice.focus();
        retry.hidden=true;
      }
    };
  }
  for(const [index,{name,grams}] of foods.entries()){
    const ref='visionFood'+index;
    const suggestion=copy('Suggestion ','Vorschlag ')+(index+1);
    const row=document.createElement('details');
    row.className='vision-food';
    row.innerHTML=`<summary></summary>
      <label>${copy('Find a match locally','Lokal suchen')} · ${suggestion}<input class="logger-input" type="search" value="${esc(name)}" aria-describedby="${ref}Change"></label>
      <div class="vision-change" id="${ref}Change" role="status"></div>
      <div class="vision-options"></div>
      <div class="vision-portion" hidden>
        <label>Portion (g) · ${suggestion}<input class="logger-input" type="number" min="0.1" max="100000" step="0.1" required value="${grams}"></label>
        <p role="status" id="${ref}Preview"></p>
        <button type="button" class="small-btn" data-review id="${ref}More" aria-labelledby="${ref}More ${ref}Preview">${copy('More options','Weitere Optionen')}</button>
        <button type="button" class="small-btn" data-add id="${ref}Add" aria-labelledby="${ref}Add ${ref}Preview">${copy('Add to plate','Auf den Teller')}</button>
      </div>`;
    const summary=row.querySelector('summary'),input=row.querySelector('input'),list=row.querySelector('.vision-options');
    const review=row.querySelector('.vision-portion'),amount=review.querySelector('input'),preview=review.querySelector('p');
    const add=review.querySelector('[data-add]'),more=review.querySelector('[data-review]');
    const title=suggestion+' · '+name+' · ≈ '+grams+' g';
    summary.textContent=title;
    const changeNotice=row.querySelector('.vision-change');
    let selected=null,added=false,loaded=false,choices=[];
    refresh.push(()=>{
      if(!loaded||selected||added)return;
      // Replacing a focused match must not move focus to a different food.
      if(list.contains(document.activeElement))input.focus();
      suggest();
    });
    row.refreshChoices=()=>{
      if(added||!choices.some(foodChoiceChanged))return false;
      suggest();
      changeNotice.textContent=foodChoiceWarning();
      return true;
    };
    function portion(){
      if(added||!selected||!amount.validity.valid)return null;
      const source=selected.personal?'My foods':foodSource(selected.food);
      return localFoodPortion({...selected.food,source},amount.valueAsNumber);
    }
    function showChoice(){
      // Keep the original estimate visible while editing. A staged row
      // describes the actual plate item, which may come from More options.
      if(added)return;
      if(row.open||!selected){
        summary.textContent=title;
        return;
      }
      const item=portion()??{...selected.food,qty:copy('Check grams.','Gramm prüfen.')};
      summary.textContent=suggestion+' · '+copy('Not on plate','Nicht auf dem Teller')+' · '+plateProductText(item);
    }
    function update(){
      const item=portion();
      add.disabled=more.disabled=!item;
      preview.textContent=suggestion+' · '+(added?copy('Remove the portion from the plate to change it.','Zum Ändern die Portion vom Teller entfernen.'):
        item?platePortionText(item,1):
        copy('Check the portion.','Portion prüfen.'));
    }
    function suggest(start=0){
      if(selected)summary.textContent=title;
      selected=null;
      review.hidden=true;
      add.disabled=more.disabled=true;
      preview.textContent='';
      changeNotice.textContent=localQueryError(input,copy);
      if(changeNotice.textContent){
        choices=[];
        list.textContent='';
        return;
      }
      const query=input.value.trim(),matches=visionMatches(indexes,query);
      if(start>=matches.length)start=0;
      choices=matches.slice(start,start+visionPageSize).map(food=>({food,personal:mine().includes(food)}));
      list.innerHTML=choices.map(({food,personal},i)=>{
        const source=personal?personalLabel():foodSource(food);
        const label=[food.name,food.brand,source,food.code].filter(Boolean).join(' · ');
        return `<button type="button" class="small-btn" data-choice="${i}" aria-pressed="false">${esc(label)} · ${searchNutrient(food.per100.kcal,0)} kcal / 100 g</button>`;
      }).join('');
      if(!matches.length)list.textContent=indexes.includes(null)?
        copy('No match in the available lists.','Kein Treffer in den verfügbaren Listen.'):
        copy('Try a different search.','Anderen Suchbegriff versuchen.');
      const buttons=list.querySelectorAll('button');
      buttons.forEach(button=>button.onclick=()=>{
        if(!button.isConnected||row.refreshChoices())return;
        selected=choices[button.dataset.choice];
        changeNotice.textContent='';
        buttons.forEach(b=>b.setAttribute('aria-pressed',String(b===button)));
        review.hidden=false;
        update();
      });
      if(matches.length>visionPageSize){
        const nav=document.createElement('div');
        nav.className='vision-pages';
        const page=(offset,label)=>{
          const button=document.createElement('button');
          button.type='button';
          button.className='small-btn';
          button.textContent=label;
          button.disabled=offset<0||offset>=matches.length;
          button.onclick=()=>{
            if(!button.isConnected||row.refreshChoices())return;
            suggest(offset);
            list.querySelector('[data-choice]')?.focus();
          };
          return button;
        };
        const range=document.createElement('span');
        range.textContent=(start+1)+'–'+(start+choices.length)+copy(' of ',' von ')+matches.length;
        nav.append(page(start-visionPageSize,copy('Previous','Zurück')),range,
          page(start+visionPageSize,copy('Next','Weiter')));
        list.append(nav);
      }
      const alternate=visionAlternative(indexes,query);
      if(alternate){
        const change=document.createElement('button');
        change.type='button';
        change.className='small-btn';
        change.dataset.alternative='';
        change.textContent=copy('Search instead: ','Stattdessen suchen: ')+alternate;
        change.onclick=()=>{
          input.value=alternate;
          suggest();
          input.focus();
        };
        list.append(change);
      }
    }
    amount.oninput=update;
    input.oninput=()=>{loaded=true;suggest()};
    row.ontoggle=()=>{
      if(row.open&&!loaded){loaded=true;suggest()}
      else showChoice();
    };
    more.onclick=()=>{
      if(row.refreshChoices()||!portion())return;
      showFoodPicker(selected.food);
      const picker=document.getElementById('portionGrams');
      picker.value=amount.value;
      picker.dispatchEvent(new Event('input'));
      const toPlate=document.getElementById('toPlate');
      const choice=selected;
      if(toPlate)toPlate.onclick=()=>addSelectedFood(tools,item=>choice===selected&&stage(item));
    };
    function stage(item){
      if(added||!item||!row.isConnected||row.refreshChoices()||!selected)return false;
      if(!tools.addPortion(item,()=>{
        if(!row.isConnected)return;
        input.disabled=amount.disabled=list.hidden=added=false;
        if(!row.refreshChoices()){
          showChoice();
          update();
        }
      }))return false;
      input.disabled=amount.disabled=list.hidden=added=true;
      amount.value=parseFloat(item.qty);
      summary.textContent=suggestion+' · '+copy('On plate','Auf dem Teller')+' · '+plateProductText(item);
      row.open=false;
      update();
      summary.focus();
      return true;
    }
    add.onclick=()=>stage(portion());
    host.append(row);
  }
}

// Try the full preview first. Redraw only from its already-reviewed pixels,
// never from the original file, and never crop or mutate the visible canvas.
async function visionJpeg(canvas,active){
  const maxBytes=675000; // 900,000 base64 characters
  let frame=canvas,scratch;
  try{
    for(let attempt=0;attempt<3&&active();attempt++){
      const blob=await new Promise(resolve=>frame.toBlob(resolve,'image/jpeg',0.82));
      if(!active()||!blob?.size||blob.type!=='image/jpeg')return null;
      if(blob.size<=maxBytes){
        return await new Promise((resolve,reject)=>{
          const reader=new FileReader();
          reader.onerror=reader.onabort=()=>reject(Error());
          reader.onload=()=>resolve(reader.result.split(',')[1]);
          reader.readAsDataURL(blob);
        });
      }
      if(attempt===2)break;
      const scale=0.9*Math.sqrt(maxBytes/blob.size);
      const w=Math.floor(frame.width*scale),h=Math.floor(frame.height*scale);
      if(Math.min(w,h)<64)break;
      scratch??=document.createElement('canvas');
      scratch.width=w;
      scratch.height=h;
      const ctx=scratch.getContext('2d');
      ctx.imageSmoothingQuality='high';
      ctx.drawImage(canvas,0,0,w,h);
      frame=scratch;
    }
    return null;
  }finally{
    if(scratch)scratch.width=scratch.height=1;
  }
}

function visionReply(response,body){
  return response?.status===200&&!response.redirected&&body!==null&&typeof body==='object'&&
    !Array.isArray(body)&&!Object.hasOwn(body,'error');
}
// Match vision.result's normalized reply, not the stricter manual save rules.
// Check every suggestion before starting local searches or replacing any edits.
function validVisionResult(task,response,body){
  if(!visionReply(response,body)||Object.keys(body).length!==1)return false;
  if(task==='plate'){
    const foods=body.foods;
    return Array.isArray(foods)&&foods.length<=12&&foods.every(food=>
      food!==null&&typeof food==='object'&&Object.keys(food).length===2&&
      typeof food.name==='string'&&food.name.trim()!==''&&!exceedsCharacterLimit(food.name,80)&&
      !/\p{C}/u.test(food.name)&&Number.isInteger(food.grams)&&food.grams>=1&&food.grams<=5000);
  }
  if(task!=='label')return false;
  const label=body.label;
  if(label===null)return true;
  if(typeof label!=='object'||Array.isArray(label)||
     !['kcal','protein','carbs','fat'].every(key=>Object.hasOwn(label,key)))return false;
  for(const [key,value] of Object.entries(label)){
    if(!validLabelReading(key,value))return false;
  }
  const total=(label.protein??0)+(label.carbs??0)+(label.fat??0);
  return !exceedsPortion(total,102)&&Object.values(label).some(value=>value!==null);
}
function wireVision(tools){
  const destination=loadedGeneration;
  const section=tools.querySelector('.vision'),status=section.querySelector('.vision-state');
  const panel=tools.closest('.meal-photo');
  const reviewing=()=>panel.open&&section.open&&!document.hidden;
  const buttons=section.querySelectorAll('[data-analyze]');
  const review=section.querySelector('.vision-result');
  let controller;
  function reset(clear=true){
    if(!clear&&!controller)return; // Keep any completed review's status, too.
    controller?.abort();
    controller=null;
    review.inert=false;
    if(clear)review.replaceChildren();
    status.textContent='';
    buttons.forEach(b=>b.disabled=false);
  }
  for(const button of buttons)button.onclick=async()=>{
    if(controller||!reviewing()||tools.hidden||tools.framing||tools.inert)return;
    if(!window.isSecureContext){
      status.textContent=copy('Use HTTPS or localhost.','HTTPS oder localhost verwenden.');
      return;
    }
    const task=button.dataset.analyze,epoch=authEpoch,request=new AbortController();
    controller=request;
    const active=()=>controller===request&&epoch===authEpoch&&tools.isConnected&&!tools.hidden&&!tools.framing&&!tools.inert;
    // Closing and reopening a review must not revive an earlier confirmation.
    // Stop watching at dispatch: a sent image cannot be recalled.
    let preparing=true;
    function cancel(){
      if(!preparing||controller!==request)return;
      reset(false);
      status.textContent=copy('Cancelled before sending. Review again to send.',
        'Vor dem Senden abgebrochen. Zum Senden erneut prüfen.');
    }
    const observer=new MutationObserver(cancel);
    for(const node of [panel,section])observer.observe(node,{attributeFilter:['open']});
    document.addEventListener('visibilitychange',cancel);
    window.addEventListener('pagehide',cancel);
    function unwatch(){
      if(!preparing)return;
      preparing=false;
      observer.disconnect();
      document.removeEventListener('visibilitychange',cancel);
      window.removeEventListener('pagehide',cancel);
    }
    request.signal.addEventListener('abort',unwatch,{once:true});
    function ready(){
      if(!reviewing()||observer.takeRecords().length)cancel();
      return active();
    }
    buttons.forEach(b=>b.disabled=true);
    // Keep the live form (including edits and staged portion callbacks)
    // until another usable review for this frame is ready.
    const replacing=!!review.firstElementChild;
    review.inert=true;
    status.textContent=copy('Checking server…','Server wird geprüft…');
    try{
      let configResponse;
      const config=await apiGet('/api/vision',res=>{configResponse=res});
      if(!ready())return;
      if(!visionReply(configResponse,config))throw Error();
      const {model}=config;
      if(model===null){
        status.textContent=copy('No model configured. No image sent this time.','Kein Modell eingerichtet. Diesmal kein Bild gesendet.');
        return;
      }
      // Match the server's local model syntax before showing its name for consent.
      if(typeof model!=='string'||!/^[a-zA-Z0-9][a-zA-Z0-9._-]{0,80}(:[a-zA-Z0-9._-]{1,60})?$/.test(model)||
         /cloud/i.test(model))throw Error();
      status.textContent='';
      if(!confirm(copy('Send this entire preview once to Fuel and its server-side model for ',
        'Diese ganze Vorschau einmal an Fuel und sein serverseitiges Modell senden für ')+button.textContent+'?\n'+model+
        (replacing?copy('\nNew suggestions will replace the review below, including edits. Staged portions stay.',
          '\nNeue Vorschläge ersetzen die Prüfung unten samt Änderungen. Tellerportionen bleiben erhalten.') : '')))return;
      if(!ready())return;
      status.textContent=copy('Preparing image locally…','Bild wird lokal vorbereitet…');
      const image=await visionJpeg(tools.querySelector('canvas'),ready);
      if(!ready())return;
      if(!image||image.length>900000){
        status.textContent=copy('Cannot prepare image. Crop it and try again.','Bild nicht verwendbar. Bitte zuschneiden und erneut versuchen.');
        return;
      }
      // Check after confirmation and encoding. Never send the image as
      // part of the check, or revive a cancelled review while it runs.
      status.textContent=copy('Checking diary…','Tagebuch wird geprüft…');
      const verified=destination&&destination===loadedGeneration&&
        await syncPost({start:true},epoch).then(check=>verifiedDiaryStart(check)&&check.body.generation===destination,()=>false);
      if(!ready())return;
      if(!verified||destination!==loadedGeneration){
        status.textContent=copy('Diary changed or not verified. No photo sent. Reload and check the diary.',
          'Tagebuch geändert oder nicht bestätigt. Kein Foto gesendet. Neu laden und Tagebuch prüfen.');
        return;
      }
      unwatch();
      status.textContent=copy('Reading image…','Bild wird gelesen…');
      const response=await fetch('/api/vision',{method:'POST',redirect:'error',cache:'no-store',
        headers:{'Content-Type':'application/json','X-CSRF-Token':csrfToken},
        signal:request.signal,body:JSON.stringify({model,task,language:lang(),image,confirmed:true,generation:destination})});
      if(!active())return;
      if(response.status===401){expireSession();return}
      if(response.status===409&&(await response.json())?.error==='diary changed'){
        if(!active())return;
        status.textContent=copy('Photo uploaded. Diary changed. Analysis refused. Reload and check the diary.',
          'Foto hochgeladen. Tagebuch geändert. Analyse abgelehnt. Neu laden und Tagebuch prüfen.');
        return;
      }
      if(!response.ok)throw Error();
      const answer=await response.json();
      if(!active())return;
      if(!validVisionResult(task,response,answer))throw Error();
      const result=document.createElement('div');
      if(task==='plate')await visionFoods(result,answer.foods,tools,active);
      else visionLabel(result,answer.label);
      if(!active())return;
      if(result.firstElementChild){
        review.replaceChildren(result);
        status.textContent='';
      }else status.textContent=result.textContent;
    }catch{
      if(active())status.textContent=preparing?
        copy('Photo could not be prepared or verified. No photo sent.','Foto konnte nicht vorbereitet oder geprüft werden. Kein Foto gesendet.'):
        copy('Analysis unavailable. No automatic retry.','Analyse nicht verfügbar. Kein automatischer Neuversuch.');
    }finally{
      unwatch();
      if(controller===request){
        controller=null;
        review.inert=false;
        if(replacing&&status.textContent)status.textContent+=copy(' Previous review kept.','Bisherige Prüfung beibehalten.');
        buttons.forEach(b=>b.disabled=false);
      }
    }
  };
  return reset;
}
