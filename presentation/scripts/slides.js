
'use strict';
const $ = selector => document.querySelector(selector);
const all = selector => [...document.querySelectorAll(selector)];
const scenes = JSON.parse($('#data').textContent);
const polygons = JSON.parse($('#boundaries').textContent);
const month = ['января','февраля','марта','апреля','мая','июня','июля','августа','сентября','октября','ноября','декабря'];
const total = a => a.reduce((sum,v)=>sum+v,0);
const number = n => n.toLocaleString('ru-RU').replace(/(\d)(?=(\d{3})+$)/g,'$1\u00a0');
const fixed = n => n.toFixed(2).replace('.',',');
const percent = (n,base) => base ? fixed(100*n/base)+' %' : 'нет данных';
const legend = '<span class="snow">Снег</span><span class="review">Спорные участки</span><span class="omit">Исключено</span>';
function source(target, scene) {
  target.href=scene.url;
  target.textContent='Copernicus Sentinel-2'+scene.id[2]+' · Earth Search';
}
function switchGroup(id, first, callback) {
  const buttons=all('#'+id+' button');
  function select(key) {
    for (const button of buttons) button.setAttribute('aria-pressed',button.dataset.key===key);
    callback(key);
  }
  buttons.forEach(button=>button.onclick=()=>select(button.dataset.key));
  select(first);
  return select;
}
function makeImage(src, name) {
  const img=new Image();
  img.alt='';
  img.className=name;
  img.draggable=false;
  img.src=src;
  return img;
}
function makeCanvas(width,height) {
  const canvas=document.createElement('canvas');
  canvas.width=width;canvas.height=height;
  return canvas;
}
function marker(el,x,y,w,h) {
  const rect=document.createElement('div');
  rect.className='marker';
  Object.assign(rect.style,{left:x*100+'%',top:y*100+'%',width:w*100+'%',height:h*100+'%'});
  el.append(rect);
}
// Размеры контура задаются в сетке B11, при масштабировании обе стороны слайдера совпадают.
function boundaries(el,width,height,zones) {
  const ns='http://www.w3.org/2000/svg';
  const svg=document.createElementNS(ns,'svg');
  svg.setAttribute('viewBox','0 0 '+el.clientWidth+' '+el.clientHeight);
  svg.setAttribute('class','zone-lines');
  const fx=el.clientWidth/width, fy=el.clientHeight/height;
  for (const zone of zones) {
    const path=zone.path.map(([x,y])=>[fx*x,fy*y]);
    const coords=path.map(pair=>pair.join(',')).join(' ');
    for (const [color,weight] of [['#160726',7],['#fffdfd',3.5]]) {
      const polygon=document.createElementNS(ns,'polygon');
      polygon.setAttribute('points',coords);
      polygon.setAttribute('stroke',color);
      polygon.setAttribute('stroke-width',weight);
      polygon.setAttribute('fill','none');
      svg.append(polygon);
    }
    const label=document.createElementNS(ns,'text');
    label.setAttribute('class','zone-text');
    const left=Math.max(7,Math.min(el.clientWidth-58,Math.min(...path.map(p=>p[0]))));
    const top=Math.max(36,Math.min(el.clientHeight-9,Math.min(...path.map(p=>p[1]))-11));
    label.setAttribute('x',left);
    label.setAttribute('y',top);
    label.textContent=zone.id;
    svg.append(label);
  }
  el.append(svg);
}
const veletaPaths=polygons.filter(p=>p.epsg===32630).map(p=>({
  id:p.id,path:p.ring.map(([x,y])=>[(x-461220)/20,(4106620-y)/20])
}));
class Comparator {
  constructor(id, start) {
    this.el=$('#'+id);
    this.el.setAttribute('role','slider');
    this.el.tabIndex=0;
    this.el.setAttribute('aria-valuemin',0);
    this.el.setAttribute('aria-valuemax',100);
    this.el.setAttribute('aria-orientation','horizontal');
    this.el.onpointerdown=e=>{
      if (e.button!==0) return;
      e.preventDefault();
      document.activeElement?.blur?.();
      this.el.setPointerCapture(e.pointerId);
      this.move(e);
    };
    this.el.onpointermove=e=>{
      if (this.el.hasPointerCapture(e.pointerId)) this.move(e);
    };
    this.el.onkeydown=e=>{
      const keys={ArrowLeft:this.value-3,ArrowRight:this.value+3,Home:0,End:100};
      if (Object.hasOwn(keys,e.key)) {
        this.set(keys[e.key]);e.preventDefault();e.stopPropagation();
      }
    };
    this.set(start);
  }
  move(e) {
    const { left, width } = this.el.getBoundingClientRect();
    const relativeX = e.clientX - left;
    this.set(100 * relativeX / width);
  }
  set(splitPercent) {
    this.value = Math.max(0, Math.min(100, splitPercent));
    const maskPercent = Math.round(100 - this.value);
    this.el.style.setProperty('--split', this.value + '%');
    this.el.setAttribute('aria-valuenow', Math.round(this.value));
    this.el.setAttribute('aria-valuetext', `Слой маски занимает ${maskPercent} % ширины.`);
  }
  layers(base,mask,paths=[],width=0,height=0) {
    base.className='layer';
    mask.className='layer mask-layer';
    const bar=document.createElement('div');
    bar.className='divider';
    bar.innerHTML='<div class="thumb"><svg viewBox="0 0 48 32" fill="none" stroke="currentColor" stroke-width="3.5"><path d="M17 5 6 16l11 11M31 5l11 11-11 11"/></svg></div>';
    this.el.replaceChildren(base,mask,bar);
    if(paths.length) boundaries(this.el,width,height,paths);
  }
  draw(scene,mode='overlay',zones=false) {
    this.layers(makeImage(scene.rgb,''),makeImage(scene[mode],''),zones?veletaPaths:[],scene.width,scene.height);
  }
}
// Сцены Велеты и три городских фрагмента.
const first=new Comparator('firstView',48);
const city=new Comparator('cityView',43);
const zoneView=new Comparator('zoneMap',13);
const cloudView=new Comparator('cloudView',36);
const mixedView=new Comparator('mixMap',37);
const uploaded=new Comparator('uploadedView',50);
const reasons={
  '2025-05-12':'В верхней части склона снег ещё образует почти сплошное поле.',
  '2025-05-19':'У границы белого поля хорошо видны узкие полосы снега между скалами.',
  '2025-06-06':'К июню снежные пятна разделились. На нижнем участке они исчезли.'
};
const cleanVeleta = JSON.parse($('#cleanVeletaData').textContent);
let firstDate='2025-05-12', showFirstReview=false;
function showFirstMask() {
  const scene = scenes[firstDate];
  const overlay = showFirstReview ? scene.overlay : cleanVeleta[firstDate];
  first.draw({ ...scene, overlay });
}
switchGroup('firstDates',firstDate,date=>{
  firstDate=date;
  showFirstMask();
  source($('#firstSource'),scenes[date]);
  $('#whyDate').textContent=reasons[date];
});
$('#firstReview').onclick=()=>{
  showFirstReview=!showFirstReview;
  $('#firstReview').setAttribute('aria-pressed',String(showFirstReview));
  $('#firstReviewKey').hidden=!showFirstReview;
  $('#firstReviewNote').hidden=!showFirstReview;
  showFirstMask();
};
const cityExamples={
  '2023-02-09':['R1','На севере города хорошо видна граница между заснеженными полями и тёмными кварталами.'],
  '2020-02-15':['R2','На Дону порог сработал на воде. В v3 все 8 583 ячейки, где порог не согласен с классом «вода», отмечены как спорные.'],
  '2018-03-12':['R3','На северо-востоке снег лежит пятнами. На границе с проталинами особенно много спорных ячеек.']
};
let cityDate='2020-02-15';
function showCity(mode) {
  const item=scenes[cityDate];
  city.draw(item,mode);
  source($('#citySource'),item);
  const [area,reason]=cityExamples[cityDate];
  const [bare,snow]=item.counts;
  $('#cityReason').textContent=reason;
  $('#cityFraction').textContent=mode==='overlay'
    ? area+' · Снег занимает '+percent(snow,bare+snow)+' пригодной площади фрагмента.'
    : 'Показаны все ячейки с NDSI ≥ 0,40 до проверки по SCL.';
  $('#cityLegend').innerHTML=mode==='overlay'?legend:'<span class="snow">Срабатывание порога</span>';
}
const setCityMode=switchGroup('cityMode','overlay',showCity);
switchGroup('cityDates',cityDate,date=>{
  cityDate=date;
  setCityMode('overlay');
  city.set(43);
});
const series={"2025-05-12": [[89, 2527], [1147, 2237], [2448, 2612]], "2025-05-19": [[50, 2527], [1048, 2237], [2400, 2612]], "2025-06-06": [[0, 2527], [198, 2237], [1430, 2612]]};
switchGroup('zoneDates','2025-05-19',date=>{
  zoneView.draw(scenes[date],'zonal',true);
  const names=['Нижний','Средний','Верхний'];
  $('#zoneRows').innerHTML=series[date].map(([snow,n],i)=>
    '<tr><td><b>S'+(i+1)+'</b> '+names[i]+'</td><td>'+number(snow)+' из '+number(n)+'</td><td>'+percent(snow,n)+'</td></tr>').join('');
  const [snow,n]=series[date][1];
  $('#zoneExample').textContent='S2 · '+fixed(snow*.04)+' га снега на '+fixed(n*.04)+' га общей площади.';
});
const cloudy=scenes['2025-05-29'];
const cloudCrop={x0:173,y0:159,w:28,h:21};
switchGroup('cloudMode','scl',mode=>{
  cloudView.draw(cloudy,mode,true);
  const {x0,y0,w,h}=cloudCrop;
  marker(cloudView.el,x0/cloudy.width,y0/cloudy.height,w/cloudy.width,h/cloudy.height);
  $('#cloudLegend').innerHTML={
    overlay:legend,raw:'<span class="snow">NDSI ≥ 0,40</span>',
    scl:'<span class="cloud">Облака</span><span class="shadow">Облачная тень</span><span class="snow">Снег и лёд</span>'
  }[mode];
});
// Увеличенные участки привязаны к исходным индексам 20-метровой сетки.
const issueCases={
  cloud:{x:184,y:171,title:'Порог показал снег на краю облака',
    text:'У светлого края B03 намного выше B11, поэтому NDSI достигает 0,840. По SCL здесь вероятно облако. В S2 мы исключили 26 таких срабатываний порога.',code:8},
  shadow:{x:188,y:167,title:'В тени индекс тоже бывает высоким',
    text:'На тёмном участке B03 равен 0,0615, а B11 всего 0,0131. Даже при слабом сигнале NDSI достигает 0,649. По SCL это тень облака. В S2 мы исключили 11 таких ячеек.',code:3},
  deep:{x:191,y:165,title:'Тень может скрыть снег',
    text:'При NDSI −0,989 простой порог даёт ответ «без снега». В глубокой тени поверхность почти не видна. Если под ней лежал снег, порог его пропустил бы. В итоговой маске эта ячейка исключена.',code:3}
};
const decoded={};
async function decode(date, layer) {
  const cacheKey = date + layer;
  if (!decoded[cacheKey]) {
    const image = makeImage(scenes[date][layer], '');
    decoded[cacheKey] = image.decode().then(() => image);
  }
  return decoded[cacheKey];
}
async function details() {
  const [rgb,raw,scl,mask]=await Promise.all(['rgb','raw','scl','overlay'].map(key=>decode('2025-05-29',key)));
  const {x0,y0,w,h}=cloudCrop;
  for(const [id,overlay] of [['patchRgb',null],['patchRaw',raw],['patchScl',scl],['patchFinal',mask]]) {
    const canvas=makeCanvas(w*2,h*2);
    const ctx=canvas.getContext('2d');
    ctx.imageSmoothingEnabled=false;
    ctx.drawImage(rgb,2*x0,2*y0,2*w,2*h,0,0,2*w,2*h);
    if(overlay)ctx.drawImage(overlay,x0,y0,w,h,0,0,w*2,h*2);
    $('#'+id).replaceChildren(canvas);
  }
  switchGroup('issueTabs','cloud',key=>{
    const c=issueCases[key];
    all('.detail').forEach(el=>{
      el.querySelector('.marker')?.remove();
      marker(el,(c.x-x0)/w,(c.y-y0)/h,1/w,1/h);
    });
    $('#issueTitle').textContent=c.title;
    $('#issueText').textContent=c.text;
    $('#issueLocation').textContent='SCL '+c.code+'     ·     '+number(461230+c.x*20)+' E, '+number(4106610-c.y*20)+' N     ·     UTM 30N';
  });
  const [original,overlay]=await Promise.all(['rgb','overlay'].map(key=>decode('2025-05-19',key)));
  const crop=(src,factor)=>{
    const canvas=makeCanvas(25*factor,20*factor);
    canvas.getContext('2d').drawImage(src,181*factor,155*factor,25*factor,20*factor,0,0,25*factor,20*factor);
    return canvas;
  };
  mixedView.layers(crop(original,2),crop(overlay,1));
  marker(mixedView.el,12/25,10/20,1/25,1/20);
}
details();
// Данные загруженной сцены существуют только до закрытия страницы или сброса.
let pendingFiles=[], worker=null;
const palette=[[0, 0, 0, 0], [0, 178, 201, 200], [80, 58, 119, 165], [248, 136, 22, 210]];
function feedback(message,error=false) {
  $('#feedback').textContent=message;
  $('#feedback').classList.toggle('error',error);
}
function pickFiles(files) {
  if (worker || !files.length) return;
  pendingFiles=[...files];
  const names=pendingFiles.map(f=>f.name).join(', ');
  $('#fileNames').textContent=names.length<126?names:'Выбрано файлов — '+pendingFiles.length;
  $('#run').disabled=false;
  feedback('');
}
$('#pick').onclick=()=>$('#files').click();
$('#files').onchange=e=>{pickFiles(e.target.files);e.target.value='';};
for (const evt of ['dragenter','dragover','dragleave','drop']) {
  window.addEventListener(evt,e=>{
    e.preventDefault();
    if (worker || !$('#lab').classList.contains('active') || $('#inputScreen').hidden) return;
    $('#drop').classList.toggle('over',evt==='dragover'||evt==='dragenter');
    if(evt==='drop')pickFiles(e.dataTransfer.files);
  });
}
// Одноканальная маска по сетке B11. GeoTIFF хранит начало сетки, шаг, код UTM и NoData.
function saveSnowRaster(state,w,h,west,north,crs,date) {
  const header=new DataView(new ArrayBuffer(352));
  const u16=(offset,value)=>header.setUint16(offset,value,true);
  const u32=(offset,value)=>header.setUint32(offset,value,true);
  const fields=[
    [256,4,1,w],[257,4,1,h],[258,3,1,8],[259,3,1,1],[262,3,1,1],
    [273,4,1,352],[277,3,1,1],[278,4,1,h],[279,4,1,w*h],[339,3,1,1],
    [33550,12,3,200],[33922,12,6,224],[34735,3,16,272],[42113,2,4,0x00353532]
  ];
  u16(0,0x4949);u16(2,42);u32(4,8);u16(8,fields.length);
  fields.forEach(([tag,type,count,value],i)=>{
    const p=10+12*i;
    u16(p,tag);u16(p+2,type);u32(p+4,count);u32(p+8,value);
  });
  [20,20,0,0,0,0,west,north,0].forEach((v,i)=>header.setFloat64(200+8*i,v,true));
  [1,1,0,3,1024,0,1,1,1025,0,1,1,3072,0,1,crs].forEach((v,i)=>u16(272+2*i,v));
  const binary=state.slice();
  for (let i=0;i<binary.length;i++)if(binary[i]>1)binary[i]=255;
  const url=URL.createObjectURL(new Blob([header,binary],{type:'image/tiff'}));
  const link=document.createElement('a');
  link.href=url;
  link.download='snow_mask'+(date?'_'+date:'')+'.tif';
  link.click();
  setTimeout(()=>URL.revokeObjectURL(url),10000);
}
function showResult(data) {
  $('#inputScreen').hidden=true;
  $('#resultScreen').hidden=false;
  const {w,h,pw,ph,pixels,state,stats,scene,color}=data;
  const base=makeCanvas(pw,ph);
  base.getContext('2d').putImageData(new ImageData(pixels,pw,ph),0,0);
  const mask=makeCanvas(w,h), context=mask.getContext('2d');
  const painted=context.createImageData(w,h);
  for (let i=0; i<state.length; i++) {
    const rgba=palette[state[i]];
    painted.data[4*i]=rgba[0];painted.data[4*i+1]=rgba[1];
    painted.data[4*i+2]=rgba[2];painted.data[4*i+3]=rgba[3];
  }
  context.putImageData(painted,0,0);
  const k=Math.min(951/w,773/h);
  uploaded.el.style.width=w*k+'px';
  uploaded.el.style.height=h*k+'px';
  uploaded.set(35);
  uploaded.layers(base,mask,stats.results,w,h);
  const [bare,snow,excluded,review]=stats.all, valid=snow+bare;
  const stamp=scene.match(/(20\d{2})(\d{2})(\d{2})/);
  const {west,north,crs}=data;
  $('#exportMask').onclick=()=>saveSnowRaster(state,w,h,west,north,crs,stamp?.[0]);
  const date=stamp?Number(stamp[3])+' '+month[Number(stamp[2])-1]+' '+stamp[1]:'Новый снимок';
  $('#newSource').textContent=date+' · '+w+' × '+h+' ячеек';
  const share=valid?'Доля снега — '+percent(snow,valid):'Нет пригодных ячеек';
  let html='<p class="big">'+share+'</p><p>Под снегом '+number(snow)+' из '+number(valid)+' пригодных ячеек. Площадь снега по маске — '+fixed(snow*.04)+' га.</p>';
  if(!valid)html='<p class="big">'+share+'</p><p>Определить долю снега по этой сцене нельзя.</p>';
  html+='<p class="muted">Исключено '+number(excluded)+' · На проверку '+number(review)+'</p>';
  if(stats.results.length) {
    const label=stats.results[0].id.startsWith('S')?'Зона':'Фрагмент';
    html+='<table><thead><tr><th>'+label+'</th><th>Снег / пригодно</th><th>Доля</th></tr></thead><tbody>';
    for (const {id,counts,full} of stats.results) {
      const n=counts[0]+counts[1];
      html+='<tr><td>'+id+(full?'':' (часть)')+'</td><td>'+number(counts[1])+' / '+number(n)+'</td><td>'+percent(counts[1],n)+'</td></tr>';
    }
    html+='</tbody></table><p class="muted">Доли по пригодной площади этой даты. '+(label==='Зона'?'S1–S3 — участки Велеты.':'R1–R3 — фрагменты Ростова.')+'</p>';
  } else html+='<p>Снимок за пределами заданных участков. Доля рассчитана по всему кадру.</p>';
  html+='<p class="muted">'+(color?'Цветной слой TCI':'Канал B03 в оттенках серого')+' · EPSG '+data.crs+'</p>';
  $('#newStats').innerHTML=html;
  try {window.snowFlow?.raster(data,uploaded);} catch {}
}
function busy(isRunning) {
  $('#progressRow').hidden=!isRunning;
  $('#pick').disabled=$('#calibration').disabled=isRunning;
  $('#run').disabled=isRunning || !pendingFiles.length;
}
function stopWorker() {
  worker?.terminate();
  worker=null;
  busy(false);
}
$('#run').onclick=()=>{
  if(worker||!pendingFiles.length)return;
  busy(true);
  feedback('Открываем снимок…');
  $('#progressRow progress').value=0;
  try {
    const url=URL.createObjectURL(new Blob([$('#worker').textContent],{type:'text/javascript'}));
    worker=new Worker(url);
    URL.revokeObjectURL(url);
    worker.onmessage=({data})=>{
      if (data.step) {
        $('#progressRow progress').value=data.step;
        feedback(data.message);
      } else {
        stopWorker();
        if (data.error) feedback(data.error,true);
        if (data.done) {
          try {showResult(data);}
          catch {$('#inputScreen').hidden=false;$('#resultScreen').hidden=true;feedback('Не удалось показать маску. Попробуйте меньший фрагмент.',true);}
        }
      }
    };
    worker.onerror=()=>{stopWorker();feedback('Браузер прервал расчёт. Откройте HTML в актуальном настольном браузере и проверьте размер файлов.',true);};
    worker.postMessage({files:pendingFiles,option:$('#calibration').value,polygons});
  } catch {
    stopWorker();
    feedback('Браузер заблокировал расчёт. Скачайте HTML и откройте его локально в Chrome, Edge или Яндекс Браузере.',true);
  }
};
$('#reset').onclick=()=>{
  pendingFiles=[];
  $('#exportMask').onclick=null;
  uploaded.el.replaceChildren();
  $('#newStats').replaceChildren();
  $('#inputScreen').hidden=false;
  $('#resultScreen').hidden=true;
  $('#calibration').value='auto';
  $('#fileNames').textContent='B03.tif, B11.tif, SCL.tif и при наличии TCI.tif';
  feedback('');
  busy(false);
};
// Равномерное масштабирование сцены 16:9, управление и сохранение правок.
class SlidePresentation {
  constructor() {
    this.slides=all('section.slide');
    this.index=0;
    this.editing=false;
    this.panel=$('#panel');
    this.cacheKey='snow13:20261216:'+location.pathname;
    this.restore();
    this.fit();
    this.go(0);
    this.bind();
  }
  fit() {
    const k=Math.min(innerWidth/1920,innerHeight/1080);
    $('#stage').style.transform='translate('+((innerWidth-1920*k)/2)+'px,'+((innerHeight-1080*k)/2)+'px) scale('+k+')';
  }
  go(next) {
    this.index=Math.max(0,Math.min(this.slides.length-1,next));
    this.slides.forEach((el,i)=>{
      const active=i===this.index;
      el.classList.toggle('active',active);
      el.classList.toggle('visible',active);
      el.inert=!active;
      el.setAttribute('aria-hidden',!active);
    });
    $('.deck-controls').classList.toggle('night',this.slides[this.index].classList.contains('dark'));
    $('#prev').disabled=this.index===0;
    $('#next').disabled=this.index===this.slides.length-1;
    $('#counter').textContent=(this.index+1)+' / '+this.slides.length;
  }
  dialog(type) {
    if(this.panel.open){this.panel.close();return;}
    $('#sourcesText').hidden=type!=='sources';
    $('#notesText').hidden=type!=='notes';
    const heading=document.createElement('h2'), copy=document.createElement('p');
    heading.textContent='Слайд '+(this.index+1);
    copy.textContent=this.slides[this.index].querySelector('aside').textContent;
    $('#notesText').replaceChildren(heading,copy);
    this.panel.showModal();
    this.panel.scrollTop=0;
  }
  edit() {
    this.editing=!this.editing;
    $('#edit').textContent=this.editing?'Готово · Esc     /     Сохранить · Ctrl+S':'Править';
    $('#edit').classList.toggle('show',this.editing);
    all('[data-edit]').forEach(el=>{
      if(this.editing)el.setAttribute('contenteditable','plaintext-only');
      else el.removeAttribute('contenteditable');
    });
  }
  restore() {
    let entries={};
    try {entries=JSON.parse(localStorage.getItem(this.cacheKey)||'{}');} catch {}
    all('[data-edit]').forEach((el,i)=>{
      if (typeof entries[i]==='string') el.innerText=entries[i];
      el.addEventListener('input',()=>{
        entries[i]=el.innerText;
        try {localStorage.setItem(this.cacheKey,JSON.stringify(entries));} catch {}
      });
    });
  }
  save() {
    const copy=document.documentElement.cloneNode(true);
    copy.querySelectorAll('[contenteditable]').forEach(el=>el.removeAttribute('contenteditable'));
    copy.querySelectorAll('.compare,.detail,#newStats,#notesText,#feedback').forEach(el=>el.replaceChildren());
    copy.querySelector('#panel').removeAttribute('open');
    copy.querySelector('#resultScreen').hidden=true;
    copy.querySelector('#inputScreen').hidden=false;
    copy.querySelector('#run').disabled=true;
    copy.querySelector('#progressRow').hidden=true;
    copy.querySelector('#snowPhotoScreen').hidden=true;
    copy.querySelector('#snowPhotoImg').removeAttribute('src');
    copy.querySelector('#snowPhotoName').textContent='';
    copy.querySelector('#snowPhotoNote').textContent='';
    copy.querySelector('#snowPhotoPlace').textContent='Координаты не указаны';
    copy.querySelector('#snowPhotoLocate').hidden=true;
    copy.querySelector('#snowManual').hidden=true;
    copy.querySelector('#snowManualToggle').setAttribute('aria-expanded','false');
    copy.querySelector('#snowManualError').textContent='';
    copy.querySelector('#snowLat').removeAttribute('value');
    copy.querySelector('#snowLon').removeAttribute('value');
    copy.querySelector('#snowPhotoStatus').textContent='';
    copy.querySelector('#snowTransit').hidden=true;
    copy.querySelector('#snowTransit').setAttribute('aria-hidden','true');
    copy.querySelector('#snowTransit').style.removeProperty('opacity');
    copy.querySelector('#snowRasterName').textContent='';
    copy.querySelector('#snowRasterReplay').hidden=true;
    copy.querySelector('#snowMotionToggle').setAttribute('aria-pressed','true');
    copy.querySelector('#snowMotionToggle').textContent='Эффекты: вкл.';
    copy.querySelector('#fileNames').textContent='B03.tif, B11.tif, SCL.tif и при наличии TCI.tif';
    copy.querySelector('#edit').classList.remove('show');
    copy.querySelector('#edit').textContent='Править';
    const url=URL.createObjectURL(new Blob(['<!doctype html>\n',copy.outerHTML],{type:'text/html;charset=utf-8'}));
    const link=document.createElement('a');
    link.href=url;
    link.download='Snow13-Animation-edited.html';
    link.click();
    setTimeout(()=>URL.revokeObjectURL(url),5000);
  }
  bind() {
    addEventListener('resize',()=>this.fit());
    $('#prev').onclick=()=>this.go(this.index-1);
    $('#next').onclick=()=>this.go(this.index+1);
    $('#notes').onclick=()=>this.dialog('notes');
    $('#sources').onclick=()=>this.dialog('sources');
    $('#full').onclick=()=>{
      if(document.fullscreenElement)document.exitFullscreen();
      else document.documentElement.requestFullscreen?.().catch(()=>{});
    };
    all('[data-go]').forEach(el=>el.onclick=()=>this.go(Number(el.dataset.go)));
    let editTimer;
    for (const el of [$('.edit-hotzone'),$('#edit')]) {
      el.onmouseenter=()=>{clearTimeout(editTimer);$('#edit').classList.add('show');};
      el.onmouseleave=()=>{editTimer=setTimeout(()=>{if(!this.editing)$('#edit').classList.remove('show');},400);};
      el.onclick=()=>this.edit();
    }
    this.panel.onclick=e=>{if(e.target===this.panel)this.panel.close();};
    addEventListener('keydown',e=>{
      if (this.panel.open) return;
      if ((e.ctrlKey||e.metaKey)&&e.code==='KeyS'&&!worker) {e.preventDefault();this.save();return;}
      if(e.ctrlKey||e.metaKey||e.altKey)return;
      if(e.code==='Escape' && this.editing){this.edit();return;}
      if(e.target.isContentEditable||e.target.matches('input,select'))return;
      if(e.code==='KeyE'){this.edit();return;}
      if(this.editing)return;
      if(e.code==='KeyF')$('#full').click();
      if(e.code==='KeyN')this.dialog('notes');
      if(e.code==='KeyI')this.dialog('sources');
      if(e.code==='Space'&&e.target.closest('button,a'))return;
      const moves={ArrowRight:1,PageDown:1,ArrowDown:1,Space:1,ArrowLeft:-1,ArrowUp:-1,PageUp:-1};
      if(e.code in moves){e.preventDefault();this.go(this.index+moves[e.code]);}
      if(e.code==='Home')this.go(0);
      if(e.code==='End')this.go(this.slides.length-1);
    });
    let lastWheel=0,touch=null;
    const blocked=el=>this.editing||this.panel.open||el.closest('select,dialog,input,button,.compare');
    addEventListener('wheel',e=>{
      if(e.ctrlKey||blocked(e.target)||Math.abs(e.deltaY)<16||Date.now()-lastWheel<500)return;
      lastWheel=Date.now();
      this.go(this.index+Math.sign(e.deltaY));
    },{passive:true});
    addEventListener('touchstart',e=>{touch=blocked(e.target)?null:e.touches[0];},{passive:true});
    addEventListener('touchend',e=>{
      if(!touch)return;
      const dx=touch.clientX-e.changedTouches[0].clientX;
      if(Math.abs(dx)>46)this.go(this.index+Math.sign(dx));
      touch=null;
    },{passive:true});
  }
}
const deck=new SlidePresentation();


