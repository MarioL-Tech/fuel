// Pair calendar dates, never adjacent records. Missing entries stay missing.
function sleepMeasure(field){
  return field==='sleep'||field==='sleepQuality';
}
function loggedAmount(day,field){
  if(field==='sleep')return day?.sleep?.minutes??null;
  if(field==='sleepQuality'){
    const {minutes,quality}=day?.sleep||{};
    return Number.isInteger(minutes)&&minutes>0&&minutes<=1440&&
      Number.isInteger(quality)&&quality>=1&&quality<=5?quality:null;
  }
  if(field==='water'){
    const ml=day?.water;
    return Number.isFinite(ml)&&ml>0?ml:null;
  }
  if(!day?.meals?.length)return null;
  let total=0;
  for(const meal of day.meals){
    if(!meal.items?.length)return null;
    for(const item of meal.items){
      const amount=item[field];
      if(!Number.isFinite(amount)||amount<0)return null;
      total+=amount;
    }
  }
  return Number.isFinite(total)?total:null;
}
function patternAmount(day,field){
  const amount=loggedAmount(day,field);
  if(amount===null||sleepMeasure(field))return amount;
  // Match mcp_patterns._intake. Don't rank 0.1 + 0.2 above 0.3.
  const rounded=Number(amount.toPrecision(10));
  return Number.isFinite(rounded)?rounded:amount;
}
function validPatternRating(value){
  return Number.isFinite(value)&&value>=0&&value<=10;
}
function binaryOutcome(field){
  return field==='pem'||field==='fatigueFlag';
}
function migrainePeaks(day){
  const attacks=Object.values(day?.attacks||{});
  const peaks=attacks.map(a=>a.pain).filter(validPatternRating);
  return {peak:peaks.length?Math.max(...peaks):null,rated:peaks.length,total:attacks.length};
}
function patternRating(day,field){
  if(sleepMeasure(field))return loggedAmount(day,field);
  if(field==='fatigueFlag'){
    const answer=day?.symptoms?.fatigue;
    return typeof answer==='boolean'?Number(answer):null;
  }
  if(field==='pem'){
    const answer=day?.wellbeing?.pem;
    return answer==='yes'?1:answer==='no'?0:null;
  }
  if(field==='migraine')return migrainePeaks(day).peak;
  const value=field==='pain'?day?.symptoms?.pain:day?.wellbeing?.[field];
  return validPatternRating(value)?value:null;
}
function patternAllowed(input,outcome){
  return DATA?.profile?.chronic_illness===true&&!outbox.length&&!(sleepMeasure(input)&&sleepMeasure(outcome));
}
function patternPairs(end,days,input,outcome,lag,excluded){
  if(!patternAllowed(input,outcome))return [];
  const cursor=new Date(end+'T12:00Z'),pairs=[];
  for(let i=0;i<days;i++){
    const date=cursor.toISOString().slice(0,10);
    cursor.setUTCDate(cursor.getUTCDate()-1);
    const source=lag?cursor.toISOString().slice(0,10):date;
    // Both dates must be representable by the diary, including the
    // previous day's intake when the outcome is at the calendar limit.
    if(source<'0001-01-01')break;
    const x=patternAmount(DATA.days[source],input),y=patternRating(DATA.days[date],outcome);
    if(x!==null&&y!==null)pairs.push({date,source,x,y});
    else if(excluded)excluded.push({date,source,missingInput:x===null,missingOutcome:y===null});
  }
  return pairs;
}
// Spearman's rho is Pearson correlation on ranks, using mean ranks for ties.
function rankCorrelation(pairs,binary=false){
  if(pairs.length<14)return {reason:'few'};
  if(binary){
    const yes=pairs.filter(p=>p.y===1).length;
    if(Math.min(yes,pairs.length-yes)<5)return {reason:'split'};
  }
  function centered(key){
    const order=pairs.map((_,i)=>i).sort((a,b)=>pairs[a][key]-pairs[b][key]);
    const ranks=[];
    for(let i=0;i<order.length;){
      let j=i+1;
      while(j<order.length&&pairs[order[j]][key]===pairs[order[i]][key])j++;
      const rank=(i+j-order.length)/2;
      while(i<j)ranks[order[i++]]=rank;
    }
    return ranks;
  }
  const x=centered('x'),y=centered('y');
  const dot=(a,b)=>a.reduce((s,v,i)=>s+v*b[i],0);
  const divisor=Math.sqrt(dot(x,x)*dot(y,y));
  return divisor?{rho:dot(x,y)/divisor}:{reason:'constant'};
}
// Explain the gaps from the pairing pass, not a second set of inclusion rules.
function patternGap(field,date){
  const day=DATA.days[date];
  if(field==='sleepQuality'&&day?.sleep?.minutes===0)return copy(
    '0 min of sleep recorded · quality not applicable','0 Min. Schlaf erfasst · keine Bewertung möglich');
  if(field==='sleepQuality'&&day?.sleep)return copy('Sleep quality not rated','Schlafqualität nicht bewertet');
  if(sleepMeasure(field))return copy('No sleep entry','Kein Schlafeintrag');
  if(field==='migraine')return migrainePeaks(day).total?
    copy('Attack start logged, but peak pain not rated','Attackenbeginn erfasst, Schmerzspitze nicht bewertet'):
    copy('No attack start logged for this day','Kein Attackenbeginn für diesen Tag erfasst');
  if(field==='pem')return copy('No definite PEM answer','Keine eindeutige PEM-Antwort');
  if(field==='pain')return copy('No daily pain rating','Kein Tagesschmerzwert');
  if(field==='fatigueFlag')return copy('Fatigue (Yes/No) not recorded','Erschöpfung (Ja/Nein) nicht erfasst');
  if(field==='fatigue')return copy('No fatigue rating','Kein Erschöpfungswert');
  if(field==='energy')return copy('No energy rating','Kein Energiewert');
  if(field==='water'&&day?.water===0)return copy('0 ml of water recorded','0 ml Wasser erfasst');
  if(field==='water'&&day?.water==null)return copy('No water entry','Kein Wassereintrag');
  if(field==='water')return copy('No positive water amount','Keine positive Wassermenge');
  return day?.meals?.length?copy('Incomplete food total','Unvollständige Nährwertsumme'):
    copy('No logged meals','Keine Mahlzeiten erfasst');
}
function patternExclusions(excluded,input,outcome){
  if(!excluded.length)return '';
  return `<details class="pattern-exclusions"><summary>${copy('Why dates were excluded','Warum Tage fehlen')} (${excluded.length})</summary>
    ${excluded[0].source!==excluded[0].date?`<p>${copy('First measure date → second measure date','Datum des ersten Werts → Datum des zweiten Werts')}</p>`:''}
    <dl>${excluded.map(({date,source,missingInput,missingOutcome})=>`<div>
      <dt>${esc(source)}${source===date?'':' → '+esc(date)}</dt>
      ${missingInput?`<dd>${esc(patternGap(input,source))}</dd>`:''}
      ${missingOutcome?`<dd>${esc(patternGap(outcome,date))}</dd>`:''}
    </div>`).join('')}</dl></details>`;
}
function patternResult(end,days,input,outcome,lag){
  const excluded=[];
  const pairs=patternPairs(end,days,input,outcome,lag,excluded);
  const available=patternAllowed(input,outcome)?pairs.length+excluded.length:days;
  const binary=binaryOutcome(outcome);
  const {reason,rho}=rankCorrelation(pairs,binary);
  const messages={
    few:copy('At least 14 matched days needed.','Mindestens 14 passende Tage erforderlich.'),
    split:copy('Need at least 5 yes and 5 no answers among matched days.','Mindestens 5 Ja- und 5 Nein-Antworten an passenden Tagen erforderlich.'),
    constant:copy('Both values must vary.','Beide Werte müssen variieren.')
  };
  const yes=pairs.filter(p=>p.y===1).length;
  const unit=input==='water'?'ml':input==='kcal'?'kcal':'g';
  const displaySleep=(field,n)=>field==='sleep'?sleepDuration(n):n+'/5';
  const intake=new Intl.NumberFormat(lang(),{maximumSignificantDigits:10});
  const display=({date,y})=>{
    if(sleepMeasure(outcome))return displaySleep(outcome,y);
    if(binary)return y?copy('Yes','Ja'):copy('No','Nein');
    // Fractional daily pain is ranked without rounding. Show the shortest
    // round-trip decimal so distinct ranks don't look like identical scores.
    const rating=Number.isInteger(y)?fmt(y,1):String(y).replace('.',copy('.',','));
    if(outcome==='migraine'){
      const {rated,total}=migrainePeaks(DATA.days[date]);
      return rating+'/10<br>'+copy('Attacks with a peak rating: '+rated+' of '+total,
        'Attacken mit bewerteter Schmerzspitze: '+rated+' von '+total);
    }
    return rating+'/10';
  };
  const result=reason?messages[reason]:'Spearman ρ = '+fmt(Math.round(rho*100)/100||0,2);
  return `<div class="pattern-score" role="status"><strong>${result}</strong>
    <div>${copy('Matched days','Passende Tage')}: ${pairs.length} / ${available}</div>
    ${available<days?`<p>${copy('Calendar limit: both dates must be on or after 0001-01-01.',
      'Kalendergrenze: Beide Tage müssen am oder nach dem 01.01.0001 liegen.')}</p>`:''}
    ${binary?`<div>${copy('Yes','Ja')}: ${yes} · ${copy('No','Nein')}: ${pairs.length-yes}</div>`:''}</div>
    ${outcome==='fatigueFlag'?`<p>${copy('Only Yes or No under Migraine symptoms counts. An unanswered day is not a No.',
      'Nur Ja oder Nein unter „Migräne-Symptome“ zählt. Eine fehlende Antwort ist kein Nein.')}</p>`:''}
    ${outcome==='fatigue'?`<p>${copy('Uses the 0–10 rating under Energy & PEM, not the Yes/No answer under Migraine symptoms.',
      'Hier zählt der Wert von 0 bis 10 unter „Energie & PEM“, nicht Ja oder Nein unter „Migräne-Symptome“.')}</p>`:''}
    ${outcome==='migraine'?`<p>${copy('Highest recorded peak among attacks starting that day, not attack risk.',
      'Höchster erfasster Schmerz der an diesem Tag begonnenen Attacken, kein Attackenrisiko.')}</p>`:''}
    ${input==='sleepQuality'||outcome==='sleepQuality'?`<p>${copy('Sleep quality: 1 = poor, 5 = excellent. Unrated nights are excluded.',
      'Schlafqualität: 1 = schlecht, 5 = sehr gut. Nächte ohne Bewertung zählen nicht.')}</p>`:''}
    ${sleepMeasure(input)||sleepMeasure(outcome)?`<p>${copy('Sleep is dated by waking. Calendar dates do not establish which event came first.',
      'Für Schlaf zählt das Aufwachdatum. Kalendertage belegen keine zeitliche Reihenfolge.')}</p>`:''}
    ${!reason?`<p>${copy('From −1 to +1: positive means higher values tend to occur together, negative means higher values of one measure tend to accompany lower values of the other. Near zero: little consistent rank trend.',
      'Von −1 bis +1: Positiv bedeutet, dass höhere Werte eher gemeinsam auftreten, negativ, dass höhere Werte eher mit niedrigeren einhergehen. Nahe null: kaum einheitlicher Rangtrend.')}${binary?copy(' Yes ranks above no.',' Ja zählt höher als Nein.'):''}</p>`:''}
    ${pairs.length?`<details><summary>${copy('Inspect matched days','Passende Tage ansehen')}</summary>
      <ol>${pairs.map(p=>`<li><span>${esc(p.source)} · ${sleepMeasure(input)?displaySleep(input,p.x):intake.format(p.x)+' '+unit}</span>
        <span>→ ${esc(p.date)} · ${display(p)}</span></li>`).join('')}</ol></details>`:''}
    ${patternExclusions(excluded,input,outcome)}`;
}
function showPatterns(end,startWithSleep=false){
  const title=copy('Diary patterns','Muster im Tagebuch');
  const host=document.getElementById('drawerContent');
  const inputs={water:copy('Water (ml)','Wasser (ml)'),kcal:copy('Food energy (kcal)','Nahrungsenergie (kcal)'),
    protein:i18n('protein')+' (g)',carbs:i18n('carbs')+' (g)',fat:i18n('fat')+' (g)'};
  const outcomes={fatigue:ratingNames().fatigue+' (0–10)',fatigueFlag:ratingNames().fatigue+copy(' (Yes/No)',' (Ja/Nein)'),
    energy:ratingNames().energy,pain:copy('Daily pain','Tagesschmerz'),
    migraine:copy('Migraine peak pain','Migräne · Schmerzspitze'),pem:'PEM'};
  if(trackerEnabled('sleep')){
    inputs.sleep=outcomes.sleep=copy('Sleep duration','Schlafdauer');
    inputs.sleepQuality=outcomes.sleepQuality=copy('Sleep quality (1–5)','Schlafqualität (1–5)');
  }
  const select=(key,label,options)=>`<label class="field">${label}<select id="${key}">
    ${Object.entries(options).map(([v,name])=>`<option value="${v}">${esc(name)}</option>`).join('')}</select></label>`;
  host.innerHTML=`<section id="patterns"><h2>${title}</h2>
    ${inputs.sleep?`<div class="sleep-pairs">
      <button class="small-btn" type="button" data-pair="fatigue">${copy('Sleep & fatigue','Schlaf & Erschöpfung')}</button>
      <button class="small-btn" type="button" data-pair="migraine">${copy('Sleep & migraine','Schlaf & Migräne')}</button>
      <button class="small-btn" type="button" data-pair="sleep">${copy('Prior food & sleep','Vortagskost & Schlaf')}</button>
    </div>`:''}
    ${select('patternInput',copy('First measure','Erster Wert'),inputs)}
    ${select('patternLag',copy('First measure from','Erster Wert vom'),{0:copy('Same day','Selben Tag'),1:copy('Previous calendar day','Vortag')})}
    ${select('patternOutcome',copy('Compare with','Vergleichen mit'),outcomes)}
    ${select('patternDays',copy('Comparison through ','Vergleich bis ')+esc(end),{30:copy('30 days','30 Tage'),90:copy('90 days','90 Tage')})}
    <p>${copy('Exploratory only. Incomplete logs, illness and chance can affect results. A pattern does not prove a trigger or a cause.',
      'Nur zur Orientierung. Unvollständige Einträge, Krankheit und Zufall können Ergebnisse beeinflussen. Ein Muster belegt weder Auslöser noch Ursache.')}</p>
    <div id="patternResult"></div>
    <small>${copy('Only recorded pairs count. Empty meals, missing nutrient amounts, water at zero and uncertain PEM are skipped for the relevant comparison.',
      'Nur erfasste Paare zählen. Leere Mahlzeiten, fehlende Nährwerte, Wasser bei null und unsichere PEM-Angaben entfallen im jeweiligen Vergleich.')}</small></section>`;
  const value=id=>host.querySelector('#'+id).value;
  if(startWithSleep&&inputs.sleep)host.querySelector('#patternInput').value='sleep';
  const update=()=>{
    const outcome=host.querySelector('#patternOutcome'),usingSleep=sleepMeasure(value('patternInput'));
    for(const option of outcome.options)if(sleepMeasure(option.value))option.disabled=usingSleep;
    if(usingSleep&&sleepMeasure(outcome.value))outcome.value='fatigue';
    host.querySelector('#patternResult').innerHTML=patternResult(end,Number(value('patternDays')),
      value('patternInput'),value('patternOutcome'),Number(value('patternLag')));
  };
  host.querySelector('#patterns').onchange=update;
  host.querySelectorAll('[data-pair]').forEach(button=>button.onclick=()=>{
    const nutrition=button.dataset.pair==='sleep';
    host.querySelector('#patternInput').value=nutrition?'kcal':'sleep';
    host.querySelector('#patternLag').value=nutrition?'1':'0';
    host.querySelector('#patternOutcome').value=button.dataset.pair;
    update();
  });
  update();
  document.getElementById('drawerBackdrop').setAttribute('aria-label',title);
  presentDrawer();
}
