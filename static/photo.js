// Decode locally; never put the file, pixels or its metadata in a food item.
function photoPanel(){
  return `<details class="meal-photo"><summary>${copy('Use a meal or label photo','Foto von Mahlzeit oder Etikett verwenden')}</summary>
    <p>${copy('Preview and barcode reading stay on this device. Server analysis requires separate confirmation.',
      'Vorschau und Barcode bleiben auf diesem Gerät. Serveranalyse nur nach separater Bestätigung.')}</p>
    <label>${copy('Choose photo','Foto wählen')}<input type="file" accept="image/jpeg,image/png,image/webp" id="mealImage"></label>
    <div role="status" id="photoStatus"></div>
    <button class="small-btn" type="button" id="dismissPlateNotice" aria-describedby="photoStatus" hidden>${copy('Hide summary','Übersicht ausblenden')}</button>
    <div id="plateRecovery" hidden>
      <button class="small-btn" type="button" data-retry>${copy('Retry same save','Speichern erneut versuchen')}</button>
      <button class="small-btn" type="button" data-dismiss>${copy('Discard local preview','Lokale Vorschau verwerfen')}</button>
    </div>
    <div hidden id="photoTools">
      <div class="photo-frame">
        <canvas role="img" aria-label="${copy('Photo preview','Fotovorschau')}"></canvas>
        <div class="crop-box" hidden></div>
      </div>
      <div id="frameActions">
        <button type="button" class="small-btn" id="startCrop">${copy('Crop','Zuschneiden')}</button>
        <button type="button" class="small-btn" id="turnPhoto">${copy('Rotate 90° right','90° nach rechts drehen')}</button>
        <button type="button" class="small-btn" id="originalPhoto" hidden>${copy('Restore original','Original wiederherstellen')}</button>
      </div>
      <div id="cropControls" hidden>
        <p>${copy('Drag a box or trim the edges below. Applying the crop keeps only the outlined area and clears the analysis and edits. Portions on the plate stay.',
          'Rahmen ziehen oder Ränder unten kürzen. Beim Übernehmen bleibt nur der markierte Bereich. Analyse und Änderungen werden gelöscht. Tellerportionen bleiben erhalten.')}</p>
        <div class="crop-edges">${[copy('Left','Links'),copy('Right','Rechts'),copy('Top','Oben'),copy('Bottom','Unten')].map(label=>
          `<label>${label} <output></output><input type="range" min="0" max="99" value="0"></label>`).join('')}</div>
        <div role="status" id="cropStatus"></div>
        <button type="button" class="small-btn" id="applyCrop">${copy('Apply crop','Zuschnitt übernehmen')}</button>
        <button type="button" class="small-btn" id="cancelCrop">${copy('Cancel crop','Zuschnitt abbrechen')}</button>
      </div>
      <details class="local-label">
        <summary>${copy('Enter label per 100 g','Etikett pro 100 g eingeben')}</summary>
        <div class="local-label-fields"></div>
      </details>
      ${visionTools()}
      <p>${copy('Search for each food, set grams and choose “Add to plate”. Leaving this day or replacing the photo clears the draft.',
        'Jedes Lebensmittel suchen, Gramm einstellen und „Auf den Teller“ wählen. Beim Verlassen des Tages oder Fotoaustausch wird der Entwurf gelöscht.')}</p>
      <div id="plateItems"></div>
      <div id="plateTime" hidden>
        <label><input type="checkbox" id="choosePlateTime"> ${copy('Set meal time','Uhrzeit festlegen')}</label>
        <small data-default>${copy('Otherwise uses the time you log the plate.','Sonst gilt die Uhrzeit beim Eintragen.')}</small>
        <label hidden data-clock>${copy('Meal time','Uhrzeit der Mahlzeit')} · <span></span>
          <input type="time" required disabled autocomplete="off"></label>
        <div role="alert"></div>
      </div>
      <button type="button" class="logger-add" id="savePlate" hidden></button>
      <button type="button" class="small-btn" data-photo-mode="search">${i18n('search')}</button>
      <button type="button" class="small-btn" data-photo-mode="manual">${copy('Enter portion totals','Portionswerte eingeben')}</button>
      <button type="button" class="small-btn" id="photoCode">${copy('Read barcode','Barcode lesen')}</button>
      <button type="button" class="small-btn" id="clearPhoto">${copy('Remove photo','Foto entfernen')}</button>
    </div></details>`;
}
// Convert displayed margins back to original image coordinates before resizing.
function cropRegion(source,turns,margins){
  let [left,right,top,bottom]=margins;
  for(let i=0;i<turns;i++)[left,right,top,bottom]=[top,bottom,right,left];
  const x=Math.ceil(source.w*left/100),y=Math.ceil(source.h*top/100);
  return {x:source.x+x,y:source.y+y,w:source.w-x-Math.ceil(source.w*right/100),
    h:source.h-y-Math.ceil(source.h*bottom/100)};
}
function previewSize({w,h},turns){
  const scale=Math.min(1,1600/Math.max(w,h)),width=Math.round(w*scale),height=Math.round(h*scale);
  if(Math.min(width,height)<64)return null;
  return turns%2?[height,width]:[width,height];
}
function photoBarcode(ctx,width,height){
  // Require agreement across distinct scan lines. Reject ambiguous products.
  let found,count=0,previous=-1;
  for(let i=1;i<64;i++){
    const y=Math.floor(height*i/64);
    if(y===previous)continue;
    previous=y;
    const code=readEAN(ctx.getImageData(0,y,width,1).data);
    if(code===null)return null;
    if(!code)continue;
    if(found&&found!==code)return null;
    found=code;
    count++;
  }
  return count>=2?found:null;
}
async function localPhotoCode(file,active){
  if(!active()||!['image/jpeg','image/png','image/webp'].includes(file.type)||file.size>12*1024*1024)return null;
  const bitmap=await createImageBitmap(file);
  let canvas;
  try{
    if(!active())return null;
    const size=previewSize({w:bitmap.width,h:bitmap.height},0);
    if(!size)return null;
    canvas=document.createElement('canvas');
    [canvas.width,canvas.height]=size;
    const ctx=canvas.getContext('2d',{willReadFrequently:true});
    ctx.fillStyle='white';
    ctx.fillRect(0,0,...size);
    ctx.drawImage(bitmap,0,0,...size);
    return photoBarcode(ctx,...size);
  }finally{
    bitmap.close();
    if(canvas)canvas.width=canvas.height=1;
  }
}
function wireCodePhoto({file,status,use,available,tr,message,action,accept}){
  let revision=0;
  function clear(){
    revision++;
    status.textContent=use.textContent='';
    use.hidden=true;
    use.onclick=null;
  }
  file.onchange=async()=>{
    const image=file.files[0];
    file.value='';
    clear();
    const turn=revision;
    const active=()=>turn===revision&&!file.disabled&&available();
    if(!image||!active())return;
    status.textContent=tr('Reading locally…','Wird lokal gelesen…');
    const code=await localPhotoCode(image,active).catch(()=>null);
    if(!active()){
      if(turn===revision)clear();
      return;
    }
    if(!code){
      status.textContent=tr('No unique EAN. Try one upright barcode or type the digits.',
        'Kein eindeutiger EAN. Einen aufrechten Barcode versuchen oder Ziffern eingeben.');
      return;
    }
    status.textContent=message;
    use.textContent=action+code;
    use.hidden=false;
    use.onclick=()=>{
      if(!active())return;
      clear();
      accept(code);
    };
  };
  return clear;
}
function offerPlate(host){
  const tools=document.getElementById('photoTools');
  if(!tools||tools.hidden||!tools.addPortion)return;
  const button=document.createElement('button');
  button.type='button';
  button.id='toPlate';
  button.className='small-btn';
  button.textContent=copy('Add to plate','Auf den Teller');
  button.onclick=()=>addSelectedFood(tools);
  host.querySelector('#addFoodButton').before(button);
}
function plateProductText(item){
  return [item.name,item.brand,item.code,item.qty].filter(Boolean).join(' · ');
}
function platePortionText(item,energyPlaces=0){
  // Use the staged totals, not per100: the picker can override one field.
  const amount=key=>{
    const value=nutrientAmount(item[key]);
    if(value===null)return '—';
    return value.toLocaleString(lang(),{maximumSignificantDigits:6});
  };
  const kcal=item.override?amount('kcal'):searchNutrient(item.kcal,energyPlaces);
  const macros=['protein','carbs','fat'].map(key=>{
    const value=amount(key);
    return i18n(key)+' '+value+(value==='—'?'':' g');
  });
  return [plateProductText(item),kcal+' kcal',...macros,item.override&&i18n('handAdjusted')].filter(Boolean).join(' · ');
}
function platePortionRow(item,index){
  const label='platePortion'+index,button='removePortion'+index;
  return `<div><span id="${label}" tabindex="-1">${index+1}. ${esc(platePortionText(item))}</span>
    <button type="button" class="small-btn" id="${button}" data-remove="${index}"
      aria-labelledby="${button} ${label}">${copy('Remove','Entfernen')}</button></div>`;
}
function plateNotice({date,value}){
  const warning=copy('Save processed, but no exact match on this date. Check the diary. Do not log twice.',
    'Speicherung verarbeitet, aber keine genaue Übereinstimmung an diesem Tag. Tagebuch prüfen. Nicht doppelt eintragen.');
  const heading=copy('Submitted','Übermittelt')+': '+date+' · '+value.time;
  return [warning,heading,...value.items.map(item=>platePortionText(item))].join('\n');
}
// Online plates use the same atomic receipt as the outbox, but stay in
// memory only. Never hand a partially delivered save to a new queue.
function submitPlate(attempt,active){
  const {op,epoch}=attempt;
  const ready=()=>epoch===authEpoch&&csrfToken&&active()&&op.generation&&op.generation===loadedGeneration;
  const work=writeQueue.then(async()=>{
    if(!ready())throw Error();
    if(!attempt.sent&&generation===op.generation&&!syncIssue){
      return queueDiary('/api/meals',{date:op.date,meal:op.value},null,true);
    }
    if(outbox.length)throw Error();
    const check=await syncPost({start:true},epoch);
    if(!ready()||outbox.length||!verifiedDiaryStart(check))throw Error();
    attempt.sent=true;
    const {res,body}=await syncPost(op,epoch);
    if(epoch!==authEpoch||!verifiedSyncReceipt(res,body,op))throw Error();
    DATA=body.data;
    refreshSelect();
    render();
    return {missing:!returnedMealMatches(body.data.days[op.date],op.value)};
  });
  writeQueue=work.catch(()=>{});
  return work;
}
function wirePlateTime(host,date){
  const choose=host.querySelector('#choosePlateTime'),label=host.querySelector('[data-clock]');
  const input=label.querySelector('input[type=time]'),error=host.querySelector('[role=alert]');
  let zone;
  function reset(){
    choose.checked=false;
    choose.onchange();
  }
  choose.onchange=()=>{
    zone=choose.checked?DATA.settings.timezone:null;
    error.textContent='';
    label.hidden=input.disabled=!choose.checked;
    host.querySelector('[data-default]').hidden=choose.checked;
    label.querySelector('span').textContent=choose.checked?date+' · '+zone:'';
    input.value='';
    if(choose.checked)input.focus();
  };
  input.oninput=()=>{error.textContent=''};
  function read(){
    error.textContent='';
    const currentZone=DATA.settings.timezone;
    if(choose.checked&&zone!==currentZone){
      error.textContent=copy('Time zone changed. Turn Set meal time off and on to review.',
        'Zeitzone geändert. Uhrzeit festlegen aus- und wieder einschalten und prüfen.');
      choose.focus();
      return null;
    }
    const now=attackClock(currentZone);
    if(now===null){
      error.textContent=copy('Diary time zone unavailable. Plate not logged.',
        'Tagebuchzeitzone nicht verfügbar. Teller nicht eingetragen.');
      return null;
    }
    if(!choose.checked)return now.slice(11);
    if(!input.reportValidity())return null;
    if(!/^([01]\d|2[0-3]):[0-5]\d$/.test(input.value)||!validAttackTime(date+'T'+input.value,zone)){
      error.textContent=copy('Check the local time for this date.','Ortszeit für dieses Datum prüfen.');
      input.focus();
      return null;
    }
    return input.value;
  }
  return {read,reset};
}
function wirePhoto(host){
  const panel=host.querySelector('.meal-photo');
  if(!panel||panel.dataset.ready)return;
  panel.dataset.ready='1';
  const file=panel.querySelector('input'),tools=panel.querySelector('#photoTools');
  const status=panel.querySelector('#photoStatus');
  let canvas=tools.querySelector('canvas');
  const resetVision=wireVision(tools);
  const typed=tools.querySelector('.local-label'),fields=typed.querySelector('.local-label-fields');
  typed.ontoggle=()=>{
    if(typed.open&&!fields.firstElementChild)labelForm(fields);
  };
  // A server result replaces its own review only. A different preview retires both.
  function resetReviews(){
    resetVision();
    typed.open=false;
    fields.replaceChildren();
  }
  const items=[],date=current,save=tools.querySelector('#savePlate'),list=tools.querySelector('#plateItems');
  const timing=tools.querySelector('#plateTime'),clock=wirePlateTime(timing,date);
  const manualHint=host.querySelector('#manualPlateHint');
  const removed=new WeakMap();
  function drawPlate(){
    list.innerHTML=items.map(platePortionRow).join('');
    if(manualHint)manualHint.textContent=items.length?copy(
      'Manual logs a separate entry. Check the plate to avoid counting the same food twice.',
      '„Manuell“ erstellt einen eigenen Eintrag. Teller prüfen, damit nichts doppelt zählt.'):'';
    list.querySelectorAll('button').forEach(button=>button.onclick=()=>{
      if(!button.isConnected||tools.inert)return;
      const index=Number(button.dataset.remove);
      if(items[index].override&&!confirm(copy(
        'Remove this portion and discard its hand-adjusted values? Adding it again won’t restore those edits.',
        'Diese Portion und ihre manuell angepassten Werte entfernen? Erneutes Hinzufügen stellt die Änderungen nicht wieder her.')+
        '\n'+(index+1)+'. '+platePortionText(items[index])))return;
      const [item]=items.splice(index,1);
      removed.get(item)?.();
      drawPlate();
      // Reorient keyboard users without focusing another removal action.
      const next=list.children[Math.min(index,items.length-1)];
      (next?.querySelector('span')||panel.querySelector('summary')).focus();
    });
    timing.hidden=save.hidden=!items.length;
    save.textContent=copy('Log plate','Teller eintragen')+' · '+reviewEnergy(items)+' · '+date;
  }
  tools.addPortion=(item,onRemove)=>{
    if(!tools.isConnected||tools.hidden||tools.inert||tools.framing||save.disabled||current!==date)return false;
    if(onRemove)removed.set(item,onRemove);
    items.push(item);
    panel.open=true;
    drawPlate();
    return true;
  };
  const recovery=panel.querySelector('#plateRecovery'),retry=recovery.querySelector('[data-retry]');
  const dismissNotice=panel.querySelector('#dismissPlateNotice');
  dismissNotice.onclick=()=>{
    status.textContent='';
    dismissNotice.hidden=true;
    file.focus();
  };
  let attempt=null,busy=false;
  recovery.querySelector('[data-dismiss]').onclick=()=>{
    if(!busy&&confirm(copy('Discard the preview and retry option? This cannot undo a save.',
      'Vorschau und Wiederholungsmöglichkeit verwerfen? Das macht keine Speicherung rückgängig.')))clear();
  };
  save.onclick=retry.onclick=async()=>{
    if(busy||!items.length||current!==date||!panel.isConnected)return;
    const epoch=authEpoch,repeating=!!attempt;
    const time=repeating?attempt.op.value.time:clock.read();
    if(!time)return;
    busy=true;
    recovery.hidden=true;
    status.textContent='';
    file.disabled=true;
    tools.inert=true;
    save.disabled=true;
    try{
      if(!attempt){
        const meal={name:copy('Plate','Teller'),time,source:'manual entry',items:items.slice()};
        attempt={epoch,op:{id:diaryOperationId(),generation:loadedGeneration,
          field:'meal',date,expected:null,value:structuredClone(meal)}};
      }
      const {op}=attempt;
      const result=await submitPlate(attempt,()=>panel.isConnected&&current===date);
      clear();
      if(epoch===authEpoch&&result?.missing&&panel.isConnected){
        status.textContent=plateNotice(op);
        dismissNotice.hidden=false;
        if(panel.open)dismissNotice.focus();
        showToast(copy('No matching plate. Check the diary.','Kein passender Teller. Tagebuch prüfen.'));
        return;
      }
      if(epoch===authEpoch)showToast(result?.queued?queuedMessage():repeating?
        copy('Save processed. Check the diary.','Speicherung verarbeitet. Tagebuch prüfen.'):copy('Plate logged','Teller eingetragen'));
    }catch{
      if(epoch!==authEpoch||!panel.isConnected)return;
      if(attempt?.sent){
        status.textContent=copy('Save uncertain. Retry only here with the same portions. If you leave, check the diary before logging again.',
          'Speicherung unklar. Nur hier mit denselben Portionen erneut versuchen. Nach dem Verlassen vor erneutem Eintragen das Tagebuch prüfen.');
        recovery.hidden=false;
        retry.focus();
      }else{
        attempt=null;
        status.textContent=copy('Check connection, pending edits and diary before retrying.',
          'Vor erneutem Versuch Verbindung, offene Änderungen und Tagebuch prüfen.');
      }
    }finally{
      busy=false;
      if(!attempt)file.disabled=tools.inert=save.disabled=false;
    }
  };
  const actions=tools.querySelector('#frameActions'),controls=tools.querySelector('#cropControls');
  const box=tools.querySelector('.crop-box'),apply=tools.querySelector('#applyCrop');
  const edges=Array.from(controls.querySelectorAll('input')),message=controls.querySelector('#cropStatus');
  const original=tools.querySelector('#originalPhoto'),barcode=tools.querySelector('#photoCode');
  let version=0,source=null,region=null,turns=0,drag=null;
  function framing(on){
    drag=null;
    tools.framing=on;
    controls.hidden=box.hidden=!on;
    actions.hidden=typed.hidden=tools.querySelector('.vision').hidden=barcode.hidden=on;
    canvas.style.touchAction=on?'none':'auto';
    // Stop pending analysis, but keep the live review behind the crop controls.
    if(on)resetVision(false);
  }
  function selection(){
    return cropRegion(region,turns,edges.map(edge=>edge.valueAsNumber));
  }
  function outline(){
    const [left,right,top,bottom]=edges.map(edge=>edge.valueAsNumber+'%');
    Object.assign(box.style,{left,right,top,bottom});
    for(const edge of edges)edge.previousElementSibling.textContent=edge.value+'%';
    const size=previewSize(selection(),turns);
    apply.disabled=!size||edges.every(edge=>edge.valueAsNumber===0);
    message.textContent=size?size.join(' × ')+' px':copy('Select a larger area.','Größeren Bereich wählen.');
  }
  edges.forEach((edge,i)=>edge.oninput=()=>{
    const opposite=edges[i%2===0?i+1:i-1];
    edge.value=Math.min(edge.valueAsNumber,99-opposite.valueAsNumber);
    outline();
  });
  const startCrop=tools.querySelector('#startCrop');
  startCrop.onclick=()=>{
    framing(true);
    for(const edge of edges)edge.value=0;
    outline();
    // Don't animate the photo under a starting drag or align it behind the sync bar.
    canvas.scrollIntoView({block:'center',behavior:'instant'});
  };
  tools.querySelector('#cancelCrop').onclick=()=>{
    framing(false);
    startCrop.focus();
  };
  function point(event,r){
    const percent=n=>Math.max(0,Math.min(100,Math.round(n*100)));
    return {x:percent((event.clientX-r.left)/r.width),y:percent((event.clientY-r.top)/r.height)};
  }
  function startDrag(event){
    if(!tools.framing||!event.isPrimary||event.button!==0)return;
    canvas.setPointerCapture(event.pointerId);
    const rect=canvas.getBoundingClientRect();
    drag={...point(event,rect),id:event.pointerId,rect,previous:edges.map(edge=>edge.value)};
  }
  function moveDrag(event){
    if(drag?.id!==event.pointerId)return;
    // A scroll or resize can move the preview between pointer samples.
    // Never combine corners from two different screen rectangles.
    const rect=canvas.getBoundingClientRect();
    if(event.type==='pointercancel'||['left','top','width','height'].some(k=>rect[k]!==drag.rect[k])){
      edges.forEach((edge,i)=>edge.value=drag.previous[i]);
      drag=null;
      outline();
      message.textContent=copy('Drag cancelled. Previous edges restored. Wait for the preview to stop moving, then drag again.',
        'Ziehen abgebrochen. Bisherige Ränder wiederhergestellt. Warten, bis die Vorschau stillsteht, dann erneut ziehen.');
      return;
    }
    const {x,y}=point(event,rect);
    if(x===drag.x||y===drag.y)return;
    const values=[Math.min(x,drag.x),100-Math.max(x,drag.x),Math.min(y,drag.y),100-Math.max(y,drag.y)];
    edges.forEach((edge,i)=>edge.value=values[i]);
    outline();
  }
  function hasReview(){
    return fields.firstElementChild||tools.querySelector('.vision-result').firstElementChild;
  }
  function hasPhotoDraft(){
    return items.length||hasReview()||
      tools.framing||!original.hidden||timing.querySelector('#choosePlateTime').checked;
  }
  function kept(reason){
    status.textContent=[reason,copy('Previous photo and draft kept. Check the preview before sending.',
      'Bisheriges Foto und Entwurf beibehalten. Vor dem Senden Vorschau prüfen.')].filter(Boolean).join(' ');
  }
  // Decode from the local file on demand. A small label on a large photo
  // should not be cropped out of an already downscaled preview.
  async function preview(next,rotation,image=null){
    const turn=++version;
    resetVision(false);
    tools.inert=true;
    status.textContent=image&&region?copy('Preparing replacement…','Neues Foto wird vorbereitet…'):'';
    function failed(reason){
      if(turn!==version)return;
      if(image&&region)kept(reason);
      else{
        status.textContent=reason;
        if(tools.framing)message.textContent=reason;
      }
    }
    let bitmap;
    try{
      if(image&&(!['image/jpeg','image/png','image/webp'].includes(image.type)||image.size>12*1024*1024))throw Error();
      bitmap=await createImageBitmap(image||source);
      if(turn!==version||!tools.isConnected)return;
      const bounds=next||{x:0,y:0,w:bitmap.width,h:bitmap.height};
      const size=previewSize(bounds,rotation);
      if(!size)return failed(copy('Preview too small. Both sides must be at least 64 pixels.',
        'Vorschau zu klein. Beide Seiten müssen mindestens 64 Pixel lang sein.'));
      const cropped=bounds.x!==0||bounds.y!==0||bounds.w!==bitmap.width||bounds.h!==bitmap.height;
      // Prepare off-screen. A failed replacement must not leave new pixels
      // with the previous review, or change the file used for the next crop.
      const frame=canvas.cloneNode();
      [frame.width,frame.height]=size;
      const ctx=frame.getContext('2d',{willReadFrequently:true});
      ctx.fillStyle='white';
      ctx.fillRect(0,0,...size);
      ctx.translate(frame.width/2,frame.height/2);
      ctx.rotate(rotation*Math.PI/2);
      const [w,h]=rotation%2?[frame.height,frame.width]:size;
      // Crop in the displayed orientation. A second createImageBitmap crop
      // can use the encoded axes instead for EXIF-rotated JPEGs.
      ctx.drawImage(bitmap,bounds.x,bounds.y,bounds.w,bounds.h,-w/2,-h/2,w,h);
      ctx.resetTransform();
      if(ctx.isContextLost?.())throw Error();
      if(image&&region&&hasPhotoDraft()&&!confirm(copy(
          'Replace this photo? This clears the current crop, suggestions, label edits, staged portions and meal time.',
          'Foto ersetzen? Zuschnitt, Vorschläge, Etiketteingaben, Tellerportionen und Uhrzeit werden gelöscht.'))){
        kept();
        return;
      }
      frame.onpointerdown=startDrag;
      frame.onpointermove=frame.onpointerup=frame.onpointercancel=moveDrag;
      frame.onlostpointercapture=()=>drag=null;
      canvas.replaceWith(frame);
      canvas=frame;
      if(image){
        source=image;
        resetPlate();
      }
      resetReviews();
      region=bounds;
      turns=rotation;
      original.hidden=!cropped&&!rotation;
      framing(false);
      tools.hidden=false;
      status.textContent='';
    }catch{
      failed(copy('Preview failed. Choose a readable JPEG, PNG or WebP up to 12 MiB.',
        'Vorschau fehlgeschlagen. Lesbares JPEG, PNG oder WebP bis 12 MiB wählen.'));
    }finally{
      bitmap?.close();
      if(turn===version)tools.inert=false;
    }
  }
  apply.onclick=()=>preview(selection(),turns);
  function reframe(restore){
    if(busy||attempt)return;
    const action=restore?copy('Restore original?','Original wiederherstellen?'):copy('Rotate photo?','Foto drehen?');
    if(hasReview()&&!confirm(action+copy(
      ' This clears suggestions and label edits. Staged portions and meal time stay.',
      ' Vorschläge und Etiketteingaben werden gelöscht. Tellerportionen und Uhrzeit bleiben erhalten.')))return;
    return restore?preview(null,0):preview(region,(turns+1)%4);
  }
  tools.querySelector('#turnPhoto').onclick=()=>reframe(false);
  original.onclick=()=>reframe(true);
  function resetPlate(){
    items.length=0;
    clock.reset();
    drawPlate();
  }
  function clear(){
    attempt=null;
    dismissNotice.hidden=true;
    recovery.hidden=true;
    file.disabled=save.disabled=false;
    version++;
    source=region=null;
    turns=0;
    tools.inert=false;
    framing(false);
    resetReviews();
    resetPlate();
    canvas.width=canvas.height=1;
    tools.hidden=true;
    file.value='';
    status.textContent='';
  }
  panel.querySelector('#clearPhoto').onclick=()=>{
    if(busy||attempt)return;
    if(hasPhotoDraft()&&!confirm(copy(
      'Remove photo? This clears the current crop, suggestions, label edits, staged portions and meal time.',
      'Foto entfernen? Zuschnitt, Vorschläge, Etiketteingaben, Tellerportionen und Uhrzeit werden gelöscht.')))return;
    clear();
    file.focus();
  };
  file.onchange=async()=>{
    if(busy||attempt)return;
    const image=file.files[0];
    file.value='';
    if(!image)return;
    stopScanner();
    dismissNotice.hidden=true;
    await preview(null,0,image);
  };
  const mode=name=>host.querySelector('[data-mode="'+name+'"]').click();
  tools.querySelectorAll('[data-photo-mode]').forEach(b=>b.onclick=()=>{
    mode(b.dataset.photoMode);
    host.querySelector('[data-log-panel]:not([hidden]) input').focus();
  });
  tools.querySelector('#photoCode').onclick=()=>{
    stopScanner();
    const code=photoBarcode(canvas.getContext('2d'),canvas.width,canvas.height);
    if(!code){
      status.textContent=copy('No unique EAN. Crop to one upright barcode or enter it manually.',
        'Kein eindeutiger EAN. Auf einen aufrechten Barcode zuschneiden oder manuell eingeben.');
      return;
    }
    mode('barcode');
    const input=host.querySelector('#barcodeInput');
    input.value=code;
    input.dispatchEvent(new Event('input'));
    input.focus();
    status.textContent=copy('Check the code before Lookup.','Code vor der Suche prüfen.');
  };
}
