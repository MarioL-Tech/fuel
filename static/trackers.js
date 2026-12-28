// Optional UI modules. Preferences never remove records or grant API access.
// A background save can replace DATA without replacing the visible controls.
function bindHealthEdit(button,read,open,warning){
  const displayed=structuredClone(read());
  button.onclick=()=>{
    if(!button.isConnected||DATA?.profile?.chronic_illness!==true)return;
    if(!sameSavedRecord(displayed,read()))return showToast(warning);
    open();
  };
}

const trackingModules=[
  {id:'steps',label:()=>copy('Steps','Schritte'),analysis:stepsPanel,mount:mountSteps},
  {id:'routines',label:()=>copy('Recurring meals','Regelmäßige Mahlzeiten'),
    side:date=>routinePanel(date),mount:(host,date)=>mountRoutines(host,date)},
  {id:'weight',label:()=>copy('Weight entry & trend','Gewichtseintrag und Verlauf'),
    analysis:()=>weightEntryPanel()+weightTrendPanel(),
    mount:(host,date)=>wireWeight(host,date)},
  {id:'attacks',chronic:true,label:()=>copy('Migraine attacks','Migräneattacken'),
    diary:date=>attackPanel(date),analysis:date=>attackPanel(date,true),
    mount:host=>host.querySelectorAll('[data-attack]').forEach(button=>{
      const {date,attack}=button.dataset;
      bindHealthEdit(button,()=>attack?DATA.days[date]?.attacks?.[attack]:DATA.settings.timezone,
        ()=>editAttack(date,attack),copy('Attack or diary time zone changed. Reload first.',
          'Attacke oder Tagebuchzeitzone geändert. Bitte neu laden.'));
    })},
  {id:'sleep',chronic:true,label:()=>sleepLabel(),
    diary:date=>sleepPanel(date),analysis:date=>sleepPanel(date,true),
    mount:(host,date)=>mountSleep(host,date)},
  {id:'medication',chronic:true,label:()=>medicineLabel(),
    diary:date=>medicationPanel(date),analysis:date=>medicationPanel(date,true),
    mount:(host,date)=>mountMedication(host,date)},
  {id:'energy',chronic:true,label:()=>copy('Energy & PEM','Energie & PEM'),
    diary:date=>checkInPanel(date),analysis:date=>healthPanel(date),
    mount:(host,date)=>{
      const button=host.querySelector('#editCheckIn');
      if(button)bindHealthEdit(button,()=>DATA.days[date]?.wellbeing??null,()=>editCheckIn(date),
        copy('Check-in changed. Reload before editing.','Eintrag geändert. Vor dem Bearbeiten neu laden.'));
      host.querySelector('#reviewHealth')?.addEventListener('click',e=>openHealthReview(date,e.currentTarget,showHealthReport));
      host.querySelector('#reviewPatterns')?.addEventListener('click',e=>openHealthReview(date,e.currentTarget,showPatterns));
    }},
  {id:'photo',label:()=>copy('Meal photo helper','Fotohilfe für Mahlzeiten'),
    logger:()=>photoPanel(),mount:host=>wirePhoto(host)}
];
function availableTrackers(){
  return trackingModules.filter(module=>!module.chronic||DATA?.profile?.chronic_illness===true);
}
function trackerEnabled(id){
  try{return localStorage.getItem('fuel.hide.'+id)!=='1'}catch{return true}
}
function trackingSlot(slot,date){
  return availableTrackers().filter(module=>module[slot]&&trackerEnabled(module.id))
    .map(module=>module[slot](date)).join('');
}
function trackerSettings(){
  return `<details class="settings-tool tracker-options"><summary>${copy('Tracking modules','Tracking-Module')}</summary>
    <p>${copy('Show tools on this browser. Hiding tools does not remove data from reports, summaries or exports.',
      'Werkzeuge in diesem Browser anzeigen. Ausblenden entfernt keine Daten aus Berichten, Übersichten oder Exporten.')}</p>
    ${availableTrackers().map(module=>`<label><input type="checkbox" data-tracker="${module.id}" ${trackerEnabled(module.id)?'checked':''}> ${module.label()}</label>`).join('')}
  </details>`;
}
function mountTrackers(host,date){
  for(const module of availableTrackers()){
    if(trackerEnabled(module.id))module.mount(host,date);
  }
  host.querySelectorAll('[data-tracker]').forEach(box=>box.onchange=()=>{
    try{
      const key='fuel.hide.'+box.dataset.tracker;
      if(box.checked)localStorage.removeItem(key);
      else localStorage.setItem(key,'1');
    }catch{
      box.checked=!box.checked;
      showToast(copy('Browser storage unavailable','Browserspeicher nicht verfügbar'));
    }
  });
}
