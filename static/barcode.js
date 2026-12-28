// Keep leading zeros. A valid check digit does not identify the product.
function validEAN(code){
  if(typeof code!=='string'||!/^([0-9]{8}|[0-9]{13})$/.test(code)||new Set(code).size===1)return false;
  const sum=Array.from(code).reverse().reduce((s,d,i)=>s+Number(d)*(i%2?3:1),0);
  return sum%10===0;
}

// Decode one horizontal scan line. Widths are in modules, not pixels.
// No network, external libraries, saved frames or camera access here.
const readEAN = (() => {
  const digits=['3211','2221','2122','1411','1132','1231','1114','1312','1213','3112'];
  const parity=['LLLLLL','LLGLGG','LLGGLG','LLGGGL','LGLLGG','LGGLLG','LGGGLL','LGLGLG','LGLGGL','LGGLGL'];
  function decode(runs,start,half){
    const middle=start+3+half*4,end=middle+5+half*4;
    if(end+3>=runs.length)return;
    const module=(runs[start]+runs[start+1]+runs[start+2])/3;
    if(module<1.4||runs[start-1]<module*4||runs[end+3]<module*4)return;
    for(const [offset,len] of [[start,3],[middle,5],[end,3]]){
      for(let i=offset;i<offset+len;i++)if(Math.abs(runs[i]/module-1)>.55)return;
    }
    let code='',pattern='';
    for(let i=0;i<half*2;i++){
      const offset=i<half?start+3+4*i:middle+5+4*(i-half);
      const bars=runs.slice(offset,offset+4);
      const unit=bars.reduce((a,b)=>a+b)/7;
      if(Math.abs(unit/module-1)>.4)return;
      const widths=bars.map(width=>Math.round(width/unit));
      let digit=digits.indexOf(widths.join(''));
      if(i<half){
        pattern+=digit<0?'G':'L';
        if(digit<0&&half===6)digit=digits.indexOf(widths.reverse().join(''));
      }
      if(digit<0)return;
      code+=digit;
    }
    if(half===6){
      const first=parity.indexOf(pattern);
      if(first<0)return;
      code=first+code;
    }
    if(validEAN(code))return code;
  }
  // undefined: no read; null: competing codes. A second label can be
  // farther along the same row or facing the opposite direction.
  return function readEAN(pixels){
    let low=255,high=0;
    for(let i=1;i<pixels.length;i+=4){
      low=Math.min(low,pixels[i]);high=Math.max(high,pixels[i]);
    }
    if(high-low<60)return;
    const threshold=(low+high)/2,runs=[0];
    let dark=false;
    for(let i=1;i<pixels.length;i+=4){
      if((pixels[i]<threshold)!==dark){runs.push(0);dark=!dark}
      runs[runs.length-1]++;
    }
    if(dark)runs.push(0);
    let found;
    for(const direction of [0,1]){
      if(direction)runs.reverse();
      for(let i=1;i+43<runs.length;i+=2){
        const code=decode(runs,i,6)||decode(runs,i,4);
        if(!code)continue;
        if(found&&found!==code)return null;
        found=code;
      }
    }
    return found;
  };
})();
