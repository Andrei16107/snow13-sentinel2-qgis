
(() => {
  'use strict';
  const by=id=>document.getElementById(id);
  const reduce=matchMedia('(prefers-reduced-motion: reduce)');
  const layer=by('snowTransit'),canvas=layer.querySelector('canvas'),g=canvas.getContext('2d');
  const W=1280,H=720;
  const V={name:'Велета',country:'Испания',lat:37.055,lon:-3.366};
  const R={name:'Ростов-на-Дону',country:'Россия',lat:47.235,lon:39.70};
  const ink='#f7f1fb',mint='#78f1de',violet='#c5acf9';
  const clamp=x=>Math.max(0,Math.min(1,x)), lerp=(a,b,t)=>a+(b-a)*t;
  function eased(x){x=clamp(x);return x*x*(3-2*x);}
  const wrap=x=>((x+180)%360+360)%360-180;
  const iPos=(x,y)=>Number.isFinite(x)&&Number.isFinite(y)&&Math.abs(x)<=90&&Math.abs(y)<=180;
  let globeOk=false, flight=null, raf=0, motionOn=true, pendingWipe=0;
  let photoUrl=null,photoToken=0,photoCoords=null,rasterCoords=null;
  const photoScreen=by('snowPhotoScreen'),photoImg=by('snowPhotoImg'), photoInput=by('snowPhotoFile');
  const motionActive=()=>motionOn&&!reduce.matches;
  const globeLoad=Promise.resolve(window.globeReady).then(()=>{globeOk=typeof window.drawGlobe==='function';}).catch(()=>{globeOk=false;});
  function stopFlight(run=false){
    if(raf)cancelAnimationFrame(raf);
    raf=0; const f=flight; flight=null;layer.hidden=true; layer.style.opacity='0';layer.setAttribute('aria-hidden','true');
    if(run)f?.complete?.();
  }
  by('snowSkip').onclick=()=>stopFlight(true);
  addEventListener('keydown',e=>{if(e.code==='Escape'&&flight){e.preventDefault();stopFlight(true);}},true);
  function put(msg,x,y,{f='600 18px "Golos Text"',color=ink,align='left',max=900}={}){
    g.font=f;g.fillStyle=color;g.textAlign=align;g.textBaseline='alphabetic';g.fillText(msg,x,y,max);
  }
  function stroke(x1,y1,x2,y2,c,w=1){g.strokeStyle=c;g.lineWidth=w;g.beginPath();g.moveTo(x1,y1);g.lineTo(x2,y2);g.stroke();}
  function badge(marker,camera,p,t){
    const glow=p?mint:violet;
    const pos=globePoint(camera,marker.lat,marker.lon);
    if(pos.z<=0||pos.x<574||pos.x>1185||pos.y<110||pos.y>610)return;
    const [x,y]=[pos.x,pos.y];
    g.beginPath();g.arc(x,y,10+3*Math.sin(t*11),0,Math.PI*2);g.strokeStyle=glow;g.lineWidth=1.1;g.stroke();
    g.beginPath();g.arc(x,y,7,0,Math.PI*2);g.fillStyle='#151124';g.fill();
    g.beginPath();g.arc(x,y,4.2,0,Math.PI*2);g.fillStyle=glow;g.fill();
    const right=x<1023, dx=right?20:-20,dy=p?-20:24;
    stroke(x,y,x+dx,y+dy,glow);
    g.shadowColor='#080514';g.shadowBlur=6;
    put(marker.name,x+dx+(right?4:-4),y+dy+(p?0:10),{align:right?'left':'right',f:'700 16px "Golos Text"',max:190});
    g.shadowBlur=0;
  }
  const compactCoord=(v,lat)=>Math.abs(v).toFixed(4)+'° '+(lat?(v<0?'S':'N'):(v<0?'W':'E'));
  function coordText(p){return compactCoord(p.lat,true)+'   /   '+compactCoord(p.lon,false);}
  function paintFlight(f,t){
    g.clearRect(0,0,W,H);g.fillStyle='#110e1c';g.fillRect(0,0,W,H);
    const bg=g.createRadialGradient(910,350,10,910,350,910);bg.addColorStop(0,'#2b1d45');bg.addColorStop(.63,'#181225');bg.addColorStop(1,'#0d0a15');g.fillStyle=bg;g.fillRect(0,0,W,H);
    for(let i=0;i<76;i++){const x=(i*163.87+67)%W,y=(i*47.91+102)%H;if(x<465)continue;
      g.fillStyle='rgba(194,174,248,'+(.12+(i%7)*.035)+')';g.fillRect(x,y,i%9===0?2:1,i%9===0?2:1);}
    const turn=eased((t-.05)/.64), push=eased((t-.39)/.47);
    const start=f.from||{lat:43,lon:17}; const rad0=f.rise?lerp(410,242,eased(t/.30)):242;
    const camera={x:f.rise?lerp(740,902,eased(t/.31)):902,y:f.rise?lerp(615,357,eased(t/.31)):357,r:lerp(rad0,587,push),lat:lerp(start.lat,f.target.lat,turn),lon:start.lon+wrap(f.target.lon-start.lon)*turn};
    g.save();
    g.beginPath();g.roundRect(549,92,659,545,16);g.clip();drawGlobe(g,camera);
    if(f.pair&&push<.32){
      const other=f.target===V?R:V;
      g.save();g.globalAlpha*=1-push/.32;badge(other,camera,false,t);g.restore();
    }
    badge(f.target,camera,true,t);
    g.restore();
    const startTitle=eased(t/.23);
    g.save();g.globalAlpha=startTitle*(1-eased((t-(f.pause ? .73 : .65))/.14));g.translate(0,8*(1-startTitle));
    put(f.job,75,220,{color:violet,f:'700 17px "Golos Text"'});
    if(f.target.name==='Ростов-на-Дону'){
      put('Ростов-',69,314,{f:'700 78px "Pixelify Sans"'});put('на-Дону',69,383,{f:'700 78px "Pixelify Sans"'});
      put(f.target.country||'',76,437,{color:mint,f:'600 23px "Golos Text"'});
    }else{
      const primary=f.target.name||f.target.country||'Точка съёмки';
      put(primary,69,333,{f:'700 70px "Pixelify Sans"',max:480});
      if(f.target.country&&f.target.country!==primary)put(f.target.country,76,390,{color:mint,f:'600 23px "Golos Text"'});
    }
    stroke(76,467,131,467,mint,2);
    put(coordText(f.target),76,510,{color:'#c6b8d5',f:'500 20px "Golos Text"'});
    g.restore();
    stroke(75,82,1208,82,'#554268');stroke(75,646,1208,646,'#554268');
    put('ДГТУ  /  ТЕМА № 13',75,59,{color:'#bbafcc',f:'650 15px "Golos Text"'});
    put('ПРОЕКТ «СПУТНИКИ»',1208,59,{color:'#bbafcc',align:'right',f:'650 15px "Golos Text"'});
    put(f.caption||'ГЛОБУС  /  ПЕРЕХОД К СНИМКУ',75,677,{color:'#bbafcc',f:'600 14px "Golos Text"'});
  }
  function animateFlight(target,params={}){
    stopFlight();
    if(!motionActive()||!globeOk){params.complete?.();return false;}
    const f=flight={target, job:'ТОЧКА НА КАРТЕ', ...params};
    const duration = params.duration || 1750;
    const pauseAt = duration * .70;
    const pauseLength = params.pause || 0;
    layer.hidden=false;layer.style.opacity='1';layer.setAttribute('aria-hidden','false');
    let t0=null;
    const step=ts=>{
      if(flight!==f)return;
      if(t0===null)t0=ts;
      const elapsed = ts - t0;
      // Во время паузы камера не движется, затем продолжает с той же точки.
      const movingTime = elapsed <= pauseAt ? elapsed : Math.max(pauseAt, elapsed - pauseLength);
      const t = clamp(movingTime / duration);
      if(t>=.74&&!f.didReveal){f.didReveal=true;f.onReveal?.();}
      try{paintFlight(f,t);}catch{stopFlight(true);return;}
      layer.style.opacity=String(Math.min(eased(t/.08),1-eased((t-.73)/.27)));
      if(t<1)raf=requestAnimationFrame(step);
      else stopFlight(true);
    };
    raf=requestAnimationFrame(step);
    return true;
  }
  function sweep(comparator,signal,ms=930){
    if(!motionActive()||!comparator)return;
    const el=comparator.el,start=performance.now(),dest=comparator.value;
    let active=true;
    const abort=()=>{active=false;cleanup();};
    function cleanup(){el.removeEventListener('pointerdown',abort,true);el.removeEventListener('keydown',abort,true);}
    el.addEventListener('pointerdown',abort,true);el.addEventListener('keydown',abort,true);
    comparator.set(100);
    function tick(now){
      if(!active)return;
      if(signal!==pendingWipe||(!el.closest('.slide.active'))){cleanup();comparator.set(dest);return;}
      const p=clamp((now-start)/ms);
      comparator.set(lerp(100,dest,eased(p)));
      if(p<1)requestAnimationFrame(tick);else cleanup();
    }
    requestAnimationFrame(tick);
  }
  const knownCountry=(lat,lon)=>{try{return window.snowCountry?.(lat,lon)||null;}catch{return null;}};
  function origin(p,tag){return {...p, country:knownCountry(p.lat,p.lon), tag};}
  function rasterGPS(d){
    const epsg=Number(d.crs), zone=epsg%100, south=epsg>=32701&&epsg<=32760;
    if(!south&&!(epsg>=32601&&epsg<=32660))return null;
    const x=(d.west+d.w*10)-5e5, y=d.north-d.h*10-(south?1e7:0);
    if(!Number.isFinite(x+y))return null;
    const a=6378137, e=.0066943799901413165, k=.9996, ep=e/(1-e), sq=Math.sqrt(1-e), e1=(1-sq)/(1+sq);
    const mu=y/(k*a*(1-e/4-3*e**2/64-5*e**3/256));
    const phi=mu+(3*e1/2-27*e1**3/32)*Math.sin(2*mu)+(21*e1**2/16-55*e1**4/32)*Math.sin(4*mu)+151*e1**3/96*Math.sin(6*mu)+1097*e1**4/512*Math.sin(8*mu);
    const s=Math.sin(phi), c=Math.cos(phi), tn=Math.tan(phi), t=tn*tn, cc=ep*c*c;
    if(Math.abs(c)<1e-8)return null;
    const n=a/Math.sqrt(1-e*s*s), r=a*(1-e)/(1-e*s*s)**1.5, v=x/(n*k);
    const lat=(phi-(n*tn/r)*(v*v/2-(5+3*t+10*cc-4*cc*cc-9*ep)*v**4/24+(61+90*t+298*cc+45*t*t-252*ep-3*cc*cc)*v**6/720))*180/Math.PI;
    const lon=wrap(zone*6-183+(v-(1+2*t+cc)*v**3/6+(5-2*cc+28*t-3*cc*cc+8*ep+24*t*t)*v**5/120)/c*180/Math.PI);
    return iPos(lat,lon)?{lat,lon}:null;
  }
  const namedPhoto=p=>({...p,name:p.country?'': 'Точка съёмки'});
  function relaunchPhoto(){
    if(!photoCoords)return;
    const f=namedPhoto(photoCoords);
    animateFlight({...f,name:f.name||f.country},{job:photoCoords.tag==='Вручную'?'КООРДИНАТЫ ВРУЧНУЮ':'ГЕОЛОКАЦИЯ ФОТО',caption:photoCoords.tag==='Вручную'?'ТОЧКА УКАЗАНА ВРУЧНУЮ':'КООРДИНАТЫ ИЗ МЕТАДАННЫХ ФАЙЛА'});
  }
  function updatePhoto(p){
    photoCoords=p;
    by('snowPhotoPlace').textContent=p?p.country||'Координаты найдены, страна не определена':'В фото нет GPS-метаданных';
    by('snowPhotoNote').textContent=p?(coordText(p)+' · '+p.tag+(p.country?'':' · Точка может быть в море или вне границ на карте.')):'Местоположение по самому изображению не угадываем. Можешь указать координаты вручную.';
    by('snowPhotoLocate').hidden=!p||!motionActive();
  }
  function openManual(on){
    by('snowManual').hidden=!on;by('snowManualToggle').setAttribute('aria-expanded',String(on));
    by('snowManualError').textContent='';
    if(on)by('snowLat').focus();
  }
  by('snowManualToggle').onclick=()=>openManual(by('snowManual').hidden);
  by('snowManual').onsubmit=e=>{
    e.preventDefault();
    function readCoordinate(id) {
      const value = by(id).value.trim().replace(',', '.');
      const decimal = /^[+-]?(?:\d+(?:\.\d*)?|\.\d+)$/;
      return decimal.test(value) ? Number(value) : NaN;
    }
    const lat = readCoordinate('snowLat');
    const lon = readCoordinate('snowLon');
    if(!iPos(lat,lon)){by('snowManualError').textContent='Широта от −90 до 90, долгота от −180 до 180.';return;}
    updatePhoto(origin({lat,lon},'Вручную'));openManual(false);relaunchPhoto();
  };
  by('snowPhotoLocate').onclick=relaunchPhoto;
  by('snowPhotoPick').onclick=by('snowPhotoChange').onclick=()=>photoInput.click();
  function photoFile(file) {
    if (!file) return false;
    return /\.(jpe?g|png)$/i.test(file.name) || /^image\/(jpeg|png)$/i.test(file.type);
  }
  function closePhoto(){
    ++photoToken;stopFlight();photoCoords=null;openManual(false);
    if(photoUrl){URL.revokeObjectURL(photoUrl);photoUrl=null;}
    photoImg.removeAttribute('src');photoScreen.hidden=true;by('inputScreen').hidden=false;
    by('snowPhotoPlace').textContent='Координаты не указаны';
    by('snowPhotoName').textContent=by('snowPhotoNote').textContent='';by('snowPhotoLocate').hidden=true;
    by('snowPhotoStatus').textContent='';
    by('snowLat').value=by('snowLon').value='';
  }
  by('snowPhotoBack').onclick=closePhoto;
  async function loadPhoto(f){
    if(!photoFile(f)||!by('lab').classList.contains('active'))return;
    if(by('pick').disabled||!by('resultScreen').hidden)return;
    if(f.size>45*1024*1024){(photoScreen.hidden?by('snowPhotoStatus'):by('snowPhotoNote')).textContent='Для предпросмотра выберите фото меньше 45 МБ.';return;}
    const token=++photoToken;stopFlight();
    const status=by('snowPhotoStatus');status.textContent='Открываем фото и проверяем координаты…';
    const u=URL.createObjectURL(f);const probe=new Image();probe.src=u;
    try{
      const [m]=await Promise.all([Promise.resolve().then(()=>window.snowPhotoGPS?.(f)).catch(()=>null),probe.decode(),globeLoad]);
      if(token!==photoToken||!by('lab').classList.contains('active')){URL.revokeObjectURL(u);return;}
      if(photoUrl)URL.revokeObjectURL(photoUrl);photoUrl=u;
      by('snowPhotoName').textContent=f.name+' · '+probe.naturalWidth+' × '+probe.naturalHeight+' пикселей';
      openManual(false); photoImg.src=u; photoScreen.hidden=false;by('inputScreen').hidden=true;
      photoScreen.classList.remove('snowPop');void photoScreen.offsetWidth;photoScreen.classList.add('snowPop');
      updatePhoto(m&&iPos(m.lat,m.lon)?origin({lat:m.lat,lon:m.lon},'GPS из EXIF'):null);
      if(photoCoords)relaunchPhoto();
      status.textContent='';
    }catch{URL.revokeObjectURL(u);if(token===photoToken){
      const el=photoScreen.hidden?status:by('snowPhotoNote');el.textContent='Не удалось открыть фото. Проверьте, что это JPG или PNG.';
    }}
  }
  photoInput.onchange = () => {
    const file = photoInput.files[0];
    photoInput.value = '';
    if (file) void loadPhoto(file);
  };
  addEventListener('drop',e=>{
    if(!by('lab').classList.contains('active')||!by('resultScreen').hidden)return;
    const f=e.dataTransfer?.files;
    if(f?.length===1&&photoFile(f[0])){e.preventDefault();e.stopImmediatePropagation();by('drop').classList.remove('over');void loadPhoto(f[0]);}
  },true);
  function raster(d,cmp){
    rasterCoords=null;
    const el=by('snowRasterOrigin'),p=rasterGPS(d);
    by('snowRasterReplay').hidden=true;
    if(p){
      rasterCoords=origin(p,'Центр кадра');
      by('snowRasterName').textContent=(rasterCoords.country?rasterCoords.country+' · ':'')+coordText(rasterCoords)+' · центр GeoTIFF';
      by('snowRasterReplay').hidden=!motionActive();
    }else by('snowRasterName').textContent='Не удалось прочитать координаты центра.';
    const signal=++pendingWipe;const complete=()=>sweep(cmp,signal,1050);
    if(rasterCoords&&by('lab').classList.contains('active')) {
      const t={...rasterCoords,name:rasterCoords.country||'Центр кадра'};
      animateFlight(t,{job:'НОВЫЙ СНИМОК',caption:'ЦЕНТР КАДРА ИЗ ГЕОПРИВЯЗКИ GEOTIFF',complete});
    }else complete();
  }
  by('snowRasterReplay').onclick=()=>{if(rasterCoords)animateFlight({...rasterCoords,name:rasterCoords.country||'Центр кадра'},{job:'НОВЫЙ СНИМОК',caption:'ЦЕНТР КАДРА ИЗ ГЕОПРИВЯЗКИ GEOTIFF'});};
  by('reset').addEventListener('click',()=>{rasterCoords=null;stopFlight();by('snowRasterName').textContent='';by('snowRasterReplay').hidden=true;});
  function init(deck,comparators){
    const go=deck.go.bind(deck);
    deck.go=(next)=>{
      const before=deck.index,n=Math.max(0,Math.min(deck.slides.length-1,Number(next)));
      if(!Number.isFinite(n)||n===before){if(flight)stopFlight(true);return;}
      stopFlight();const signal=++pendingWipe;
      const cmp=n===1?comparators.first:n===2?comparators.city:null;
      const shouldFly=(before===0&&n===1)||(before===1&&n===2);
      go(n);
      let revealed=false;
      const replay=()=>{revealed=true;window.snowMotion?.play?.();};
      const complete=()=>{
        if(signal!==pendingWipe)return;
        if(shouldFly&&!revealed)replay();
        if(cmp)sweep(cmp,signal);
      };
      if(shouldFly){
        animateFlight(n===1?V:R,{job:n===1?'01  /  ГОРНЫЙ СКЛОН':'02  /  БЕРЕГА ДОНА',from:n===2?V:null,rise:n===1,pair:true,duration:2800,pause:700,onReveal:replay,complete});
      }else if(cmp)complete();
    };
    by('snowMotionToggle').onclick=()=>{
      motionOn=!motionOn;window.snowMotion?.setEnabled?.(motionOn);if(!motionOn){++pendingWipe;stopFlight();}
      by('snowMotionToggle').setAttribute('aria-pressed',String(motionOn));
      by('snowMotionToggle').textContent=motionOn?'Эффекты: вкл.':'Эффекты: выкл.';
      by('snowPhotoLocate').hidden=!photoCoords||!motionActive();
      by('snowRasterReplay').hidden=!rasterCoords||!motionActive();
    };
  }
  window.snowFlow={init,raster,rasterGPS};
})();

