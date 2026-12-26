// Decode locally; never put the file, pixels or its metadata in a food item.
function photoPanel(){
  return `<details class="meal-photo"><summary>${copy('Use a meal or label photo','Foto von Mahlzeit oder Etikett verwenden')}</summary>
    <p>${copy('Preview and barcode reading stay on this device. Server analysis requires separate confirmation.',
      'Vorschau und Barcode bleiben auf diesem Gerät. Serveranalyse nur nach separater Bestätigung.')}</p>
    <label>${copy('Choose photo','Foto wählen')}<input type="file" accept="image/jpeg,image/png,image/webp" id="mealImage"></label>
    <div role="status" id="photoStatus"></div>
    <div hidden id="photoTools">
      <canvas role="img" aria-label="${copy('Meal preview','Vorschau der Mahlzeit')}"></canvas>
      ${visionTools()}
      <p>${copy('Search for each food, set grams and choose “Add to plate”. Leaving this day or replacing the photo clears the draft.',
        'Jedes Lebensmittel suchen, Gramm einstellen und „Auf den Teller“ wählen. Beim Verlassen des Tages oder Fotoaustausch wird der Entwurf gelöscht.')}</p>
      <div id="plateItems"></div>
      <button type="button" class="logger-add" id="savePlate" hidden></button>
      <button type="button" class="small-btn" data-photo-mode="search">${i18n('search')}</button>
      <button type="button" class="small-btn" data-photo-mode="manual">${copy('Enter label','Etikett eingeben')}</button>
      <button type="button" class="small-btn" id="photoCode">${copy('Read barcode','Barcode lesen')}</button>
      <button type="button" class="small-btn" id="clearPhoto">${copy('Remove photo','Foto entfernen')}</button>
    </div></details>`;
}
function photoBarcode(ctx,width,height){
  // Require agreement across distinct scan lines. Reject ambiguous products.
  const matches=new Map();
  for(let i=1;i<64;i++){
    const code=readEAN(ctx.getImageData(0,Math.floor(height*i/64),width,1).data);
    if(code)matches.set(code,(matches.get(code)||0)+1);
  }
  const reliable=[...matches].filter(([,n])=>n>=2);
  return reliable.length===1?reliable[0][0]:null;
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
function wirePhoto(host){
  const panel=host.querySelector('.meal-photo');
  if(!panel||panel.dataset.ready)return;
  panel.dataset.ready='1';
  const file=panel.querySelector('input'),tools=panel.querySelector('#photoTools');
  const status=panel.querySelector('#photoStatus'),canvas=tools.querySelector('canvas');
  const ctx=canvas.getContext('2d',{willReadFrequently:true});
  const resetVision=wireVision(tools,canvas);
  const items=[],date=current,save=tools.querySelector('#savePlate'),list=tools.querySelector('#plateItems');
  function drawPlate(){
    list.innerHTML=items.map((item,i)=>`<div>${esc(item.name)} · ${esc(item.qty)} · ${fmt(item.kcal)} kcal
      <button type="button" class="small-btn" data-remove="${i}">${copy('Remove','Entfernen')}</button></div>`).join('');
    list.querySelectorAll('button').forEach(button=>button.onclick=()=>{
      items.splice(Number(button.dataset.remove),1);
      drawPlate();
    });
    save.hidden=!items.length;
    save.textContent=copy('Log plate','Teller eintragen')+' · '+fmt(mealTotals({items}).kcal)+' kcal · '+date;
  }
  tools.addPortion=item=>{
    if(!tools.isConnected||tools.hidden||save.disabled||current!==date)return false;
    items.push(item);
    panel.open=true;
    drawPlate();
    return true;
  };
  save.onclick=async()=>{
    if(save.disabled||!items.length||current!==date)return;
    const meal={name:copy('Plate','Teller'),time:mealTime(),source:'manual entry',items:items.slice()};
    const epoch=authEpoch;
    file.disabled=true;
    tools.inert=true;
    save.disabled=true;
    try{
      const result=await apiPost('/api/meals',{date,action:'append',meal});
      clear();
      if(epoch===authEpoch)showToast(result.queued?queuedMessage():copy('Plate logged','Teller eingetragen'));
    }catch{
      status.textContent=copy('Save not confirmed. Check the diary before retrying.','Nicht bestätigt. Vor erneutem Speichern Tagebuch prüfen.');
    }finally{
      file.disabled=false;
      tools.inert=false;
      save.disabled=false;
    }
  };
  let version=0;
  function clear(){
    version++;
    resetVision();
    items.length=0;
    drawPlate();
    canvas.width=canvas.height=1;
    tools.hidden=true;
    file.value='';
    status.textContent='';
  }
  panel.querySelector('#clearPhoto').onclick=clear;
  file.onchange=async()=>{
    const image=file.files[0];
    clear();
    stopScanner();
    if(!image)return;
    const turn=version;
    let bitmap;
    try{
      if(!['image/jpeg','image/png','image/webp'].includes(image.type)||image.size>12*1024*1024)throw Error();
      bitmap=await createImageBitmap(image);
      if(turn!==version||!panel.isConnected)return;
      const scale=Math.min(1,1600/Math.max(bitmap.width,bitmap.height));
      canvas.width=Math.round(bitmap.width*scale);
      canvas.height=Math.round(bitmap.height*scale);
      if(Math.min(canvas.width,canvas.height)<64)throw Error();
      ctx.fillStyle='white';
      ctx.fillRect(0,0,canvas.width,canvas.height);
      ctx.drawImage(bitmap,0,0,canvas.width,canvas.height);
      tools.hidden=false;
    }catch{
      if(turn===version)status.textContent=copy('Choose a readable JPEG, PNG or WebP up to 12 MiB.','Lesbares JPEG, PNG oder WebP bis 12 MiB wählen.');
    }finally{bitmap?.close()}
  };
  const mode=name=>host.querySelector('[data-mode="'+name+'"]').click();
  tools.querySelectorAll('[data-photo-mode]').forEach(b=>b.onclick=()=>{
    mode(b.dataset.photoMode);
    host.querySelector('[data-log-panel]:not([hidden]) input').focus();
  });
  tools.querySelector('#photoCode').onclick=()=>{
    stopScanner();
    const code=photoBarcode(ctx,canvas.width,canvas.height);
    if(!code){
      status.textContent=copy('No unique horizontal EAN. Enter manually.','Kein eindeutiger waagrechter EAN. Bitte manuell eingeben.');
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
