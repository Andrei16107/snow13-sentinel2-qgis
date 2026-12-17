
/* Snow13 — per-scene entrance and data motion. No frame polling or
   cloned map nodes; only animate compositor properties where possible. */
(()=> {
  'use strict';
  const stage=document.getElementById('stage');
  if(!stage || window.snowMotion) return;
  const reduce=matchMedia('(prefers-reduced-motion: reduce)'), printing=matchMedia('print');
  const live=new Set();
  const find=(s,el=stage)=>el.querySelector(s), every=(s,el=stage)=>Array.from(el.querySelectorAll(s));
  const ease='cubic-bezier(.19,.8,.29,1)', linear='linear';
  let active=null, enabled=true;
  const allowed=()=>enabled && !reduce.matches && !printing.matches &&
    !find('[contenteditable]') && typeof Element.prototype.animate==='function';
  function stop(){
    for(const a of live)a.cancel();
    live.clear();
  }
  function motion(el,keyframes,delay=0,duration=510,easing=ease){
    if(!el)return;
    const a=el.animate(keyframes,{duration,delay,easing,fill:'backwards',iterations:1});
    live.add(a);
    a.onfinish=a.oncancel=()=>live.delete(a);
  }
  function enter(el,delay=0,dy=17,dx=0,duration=510){
    if(!el)return;
    motion(el,[{opacity:0,transform:'translate3d('+dx+'px,'+dy+'px,0)'},{opacity:1,transform:'none'}],delay,duration);
  }
  function fade(el,delay=0,duration=410,initial=0){
    motion(el,[{opacity:initial},{opacity:1}],delay,duration);
  }
  function enterEach(selector,delay=0,step=56,dy=16,base=active){
    every(selector,base).forEach((el,i)=>enter(el,delay+i*step,dy));
  }
  function panorama(slide){
    const image=find('.vista',slide);
    if(image)motion(image,[{transform:'scale(1.055)'},{transform:'scale(1)'}],0,7900,'cubic-bezier(.14,.55,.3,1)');
  }
  function zoneReveal(el){
    const zones=every('.zone-lines polygon',el);
    zones.forEach((v,i)=>{
      const len=Math.ceil(v.getTotalLength())+3;
      const dash=len+' '+len;
      motion(v,[{strokeDasharray:dash,strokeDashoffset:String(len)},{strokeDasharray:dash,strokeDashoffset:'0'}],
        100+125*Math.floor(i/2),665,'cubic-bezier(.34,0,.24,1)');
    });
    every('.zone-text',el).forEach((v,i)=>fade(v,220+125*i,360));
  }
  function chart(slide){
    const svg=find('.plot svg',slide);
    if(!svg)return;
    every('path, text:not([paint-order]):not([text-anchor="start"])',svg).forEach(el=>fade(el,50,360));
    every('polyline',svg).forEach((curve,row)=>{
      const len=Math.ceil(curve.getTotalLength())+2;
      const dash=len+' '+len;
      const t=170+row*48;
      motion(curve,[{strokeDasharray:dash,strokeDashoffset:String(len)},{strokeDasharray:dash,strokeDashoffset:'0'}],t,755,linear);
      let n=curve.nextElementSibling;
      while(n&&n.localName!=='polyline'){
        const x=Number(n.getAttribute('cx')||n.getAttribute('x'));
        const at=t+Math.max(0,Math.min(1,(x-140)/1260))*755;
        if(n.localName==='circle'){
          motion(n,[{opacity:0,transform:'scale(.42)'},{opacity:1,transform:'scale(1)'}],Math.max(0,at-60),275);
        }else fade(n,at,265);
        n=n.nextElementSibling;
      }
    });
    enter(find('.change',slide),795,13);
  }
  function play(el){
    const slide=el instanceof Element&&el.matches('section.slide.active')?el:find('section.slide.active');
    active=slide;
    stop();
    if(!active||!allowed())return;
    const q=s=>find(s,active);
    const late=(s,t=130)=>fade(q(s),t,420);
    fade(q('footer'),240,380,.45);
    switch(active.id){
      case 'cover':
        panorama(active);fade(q('.opener'),25,500);
        enter(q('h1'),95,28,0,720);enter(q('.opening p'),260,19,0,590);break;
      case 'mask':
        enterEach('.mask-copy > .meta,.mask-copy > h2,.mask-copy > .lead',0,80,20);
        late('#firstDates',170);late('#whyDate',260);late('.mask-copy > .legend',300);break;
      case 'city':
        enter(q('h2'),0,20);enterEach('.city-dates button',75,65,13);
        late('#cityReason',210);late('#cityFraction',260);late('#cityMode',300);late('#cityLegend',230);break;
      case 'zones':
        enterEach('.zone-copy > .meta,.zone-copy > h2,.zone-copy > p:not(.caption,.legend)',0,65,16);
        late('#zoneDates');late('.zone-table thead',140);
        every('#zoneRows tr',active).forEach((tr,i)=>fade(tr,215+i*115,330));
        late('#zoneExample',460);late('.zone-legend',500);zoneReveal(active);break;
      case 'trend':
        enter(q('h2'),0,19);late('.chart-sub',85);chart(active);break;
      case 'clouds':
        enterEach('.cloud-copy > .meta,.cloud-copy > h2,.cloud-copy > p,.cloud-copy > h3',0,55,17);
        every('.barlist b',active).forEach((bar,i)=>motion(bar,[{transform:'scaleX(0)'},{transform:'scaleX(1)'}],
          195+i*105,760,'cubic-bezier(.21,.6,.23,1)'));
        late('#cloudMode',250);late('#cloudLegend',310);late('.detail-link',365);
        zoneReveal(active);break;
      case 'issues':
        enter(q('h2'),0,19);late('#issueTabs',55);enterEach('#detailMaps figure',100,92,19);
        enterEach('.evidence > *',385,62,15);late('.coords',530);break;
      case 'mixed':
        enter(q('h2'));late('.mixed-sub',70);late('.cell-block h3',125);
        every('#fourPixels span',active).forEach((cell,i)=>motion(cell,
          [{opacity:0,transform:'scale(.84)'},{opacity:1,transform:'scale(1)'}],160+i*65,470));
        late('.cell-block p',320);enterEach('.mixed-copy > *',230,65,14);
        enter(q('.formula'),360,13);late('.formula-text',425);break;
      case 'lab':
        if(!q('#resultScreen')?.hidden){enter(q('.result-head'),10,15);late('.result-text',110);}
        else {enter(q('#inputScreen h2'));late('.lab-sub',70);fade(q('#drop'),105,455,.28);
           enterEach('.details > h3,.details > dl',115,85,12);}
        break;
      case 'end':
        panorama(active);enter(q('.conclusion h2'),55,21,0,610);
        enterEach('.conclusion p',160,115,17);every('.conclusion .jump',active).forEach((c,i)=>fade(c,420+i*45,395));break;
    }
  }
  function changed(){
    const next=find('section.slide.active');
    if(next!==active)play(next);
  }
  const slides=every('section.slide');
  const observer=new MutationObserver(changed);
  slides.forEach(s=>observer.observe(s,{attributes:true,attributeFilter:['class']}));
  const lab=find('#resultScreen');
  if(lab)new MutationObserver(()=>{
    if(active?.id==='lab'&&!lab.hidden&&allowed()){
      enter(find('.result-head',lab),10,14);fade(find('.result-text',lab),130,420);
    }
  }).observe(lab,{attributes:true,attributeFilter:['hidden']});
  stage.addEventListener('click',ev=>{
    if(!allowed()||!active)return;
    const btn=ev.target.closest('button[data-key]');
    if(!btn||!active.contains(btn))return;
    const context=btn.parentElement.id;
    if(context==='zoneDates'){
      every('#zoneRows tr',active).forEach((tr,i)=>fade(tr,40*i,285,.35));zoneReveal(active);
    }else if(context==='firstDates')fade(find('#whyDate',active),0,330,.3);
    else if(context==='cityDates'||context==='cityMode')fade(find('#cityFraction',active),0,300,.4);
    else if(context==='issueTabs'){
      fade(find('.evidence',active),0,310,.4);fade(find('.coords',active),0,290,.5);
      every('#detailMaps .marker',active).forEach(m=>motion(m,[{outlineWidth:'8px'},{outlineWidth:'2px'}],0,400));
    }
  });
  const switchMotion=()=>{if(!allowed())stop();};
  if(reduce.addEventListener)reduce.addEventListener('change',switchMotion);
  else if(reduce.addListener)reduce.addListener(switchMotion);
  window.addEventListener('beforeprint',stop);
  window.snowMotion={play,stop,setEnabled(value){enabled=Boolean(value);if(!enabled)stop();}};
  play();
})();

