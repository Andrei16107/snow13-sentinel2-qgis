// GeoTIFF.js 2.1.3 • MIT • EOX IT Services GmbH
/*@@FILE:vendor/geotiff-2.1.3.js@@*//* Copyright 2015-2021 Esri. Licensed under the Apache License, Version 2.0 (the "License"); you may not use this file except in compliance with the License. You may obtain a copy of the License at http://www.apache.org/licenses/LICENSE-2.0 @preserve */
/*@@FILE:vendor/lerc.js@@*/
// Классификация v3. Все измерения выполняются в браузере в отдельном потоке.
const check = (condition, message) => {
  if (!condition) throw new Error(message);
};
const progress = (step, message) => self.postMessage({step, message});
const bands = ['B03', 'B11', 'SCL', 'TCI'];
const isCloud = c => c === 3 || c === 8 || c === 9 || c === 10;
const snowBands = ['B03', 'B11'];

function identify(files) {
  const inputs = {};
  for (const file of files) {
    if (/^scene\.json$/i.test(file.name)) {
      check(!inputs.meta, 'Выберите один файл scene.json для одной даты.');
      inputs.meta = file;
      continue;
    }
    const match = file.name.match(/(?:^|[_ .-])(B03|B11|SCL|TCI)(?=[_ .-]|$)/i);
    if (!match || !/\.tiff?$/i.test(file.name)) continue;
    const key = match[1].toUpperCase();
    check(!inputs[key], 'Найдено два файла ' + key + '. Оставьте по одному каналу одной сцены.');
    inputs[key] = file;
  }
  const missing = ['B03','B11','SCL'].filter(key => !inputs[key]);
  check(!missing.length, 'Добавьте ' + missing.join(', ') + ' в формате GeoTIFF. Укажите обозначение канала в имени файла и выберите весь набор заново.');
  return inputs;
}
async function inspect(key, file) {
  const reader = await GeoTIFF.fromBlob(file);
  const img = await reader.getImage();
  const data = img.getFileDirectory();
  const expected = (key === 'B03' || key === 'TCI') ? 10 : 20;
  const crs = img.getGeoKeys()?.ProjectedCSTypeGeoKey;
  check(Number.isInteger(crs) && ((crs>=32601 && crs<=32660) || (crs>=32701 && crs<=32760)),
        key + ' требует геопривязки WGS 84 / UTM в метрах. Экспортируйте GeoTIFF в проекции B11.');
  check(data.ModelPixelScale && data.ModelTiepoint && data.ModelTiepoint.length === 6 &&
        data.ModelTiepoint[0] === 0 && data.ModelTiepoint[1] === 0 && !data.ModelTransformation &&
        img.getGeoKeys().GTRasterTypeGeoKey !== 2, key + ' требует обычной сетки с севером наверху и привязкой по краю пикселя.');
  const [x,y] = img.getOrigin();
  const [dx,dy] = img.getResolution();
  check(Math.abs(dx-expected)<1e-6 && Math.abs(dy+expected)<1e-6, key + ' должен иметь шаг ' + expected + ' м.');
  const count = key === 'TCI' ? 3 : 1;
  check(img.getSamplesPerPixel() === count, key + ' должен содержать ' + count + ' канал(а).');
  const bits = snowBands.includes(key) ? 16 : 8;
  check(data.BitsPerSample.every(b=>b===bits) && (!data.SampleFormat || data.SampleFormat.every(b=>b===1)),
        key + ' требует целых беззнаковых значений UInt' + bits + '.');
  check([1,5,8,32946,32773].includes(data.Compression || 1), key + ' использует неподдерживаемое сжатие. Экспортируйте GeoTIFF с DEFLATE или LZW.');
  const tags = img.getGDALMetadata() || {};
  const sample = img.getGDALMetadata(0) || {};
  if (tags.SOURCE_URL) {
    const original = tags.SOURCE_URL.match(/\/(B03|B11|SCL|TCI)\.tiff?(?:$|\?)/i);
    if (original) check(original[1].toUpperCase()===key, 'Имя ' + key + ' расходится с каналом в метаданных.');
  }
  const stamp = file.name.match(/\d{8}T\d{6}/)?.[0];
  const date = (stamp || file.name.match(/20\d\d[-_]?\d\d[-_]?\d\d/)?.[0])?.replace(/[-_]/g,'').slice(0,8);
  const id = tags.SCENE_ID || file.name.match(/S2[A-Z]_\d{2}[A-Z]{3}_\d{8}_\d+_L2A/i)?.[0];
  return {img,x,y,crs,step:expected,width:img.getWidth(),height:img.getHeight(),nodata:img.getGDALNoData(),sample,id,stamp,date,source:tags.SOURCE_URL};
}
function calibrate(band, key, meta, option) {
  const scale = meta?.scale?.[key] ?? band.sample.SCALE;
  const offset = meta?.offset?.[key] ?? band.sample.OFFSET;
  if (meta && band.sample.SCALE!=null)
    check(Math.abs(Number(scale)-Number(band.sample.SCALE))<1e-10, 'Масштаб ' + key + ' не совпадает с scene.json.');
  if (meta && band.sample.OFFSET!=null)
    check(Math.abs(Number(offset)-Number(band.sample.OFFSET))<1e-10, 'Смещение ' + key + ' не совпадает с scene.json.');
  if (meta?.earthsearch_boa_offset_applied)
    check(Number(offset)===0, 'Поставщик уже учёл поправку. Проверьте смещения в scene.json.');
  if (meta?.earthsearch_boa_offset_applied===false && Number(meta.product?.match(/_N(\d{4})_/)?.[1])>=400)
    check(Number(offset)<0, 'Для этой версии продукта в scene.json требуется исходное смещение.');
  if (option!=='auto') {
    const chosen = option==='dn1000' ? -.1 : 0;
    check((scale==null || Math.abs(Number(scale)-.0001)<1e-10) && (offset==null || Math.abs(Number(offset)-chosen)<1e-10),
          'Выбранный пересчёт расходится с данными ' + key + '. Выберите «Из метаданных».');
    return {scale:.0001,offset:chosen};
  }
  check(scale!=null && offset!=null && Number(scale)>0 && Number(scale)<=1 && Number.isFinite(Number(offset)),
        'У ' + key + ' отсутствует масштаб или смещение. Добавьте scene.json либо выберите пересчёт по метаданным поставщика.');
  return {scale:Number(scale),offset:Number(offset)};
}
async function readWindow(band, start, end, key) {
  const factor = 20 / band.step;
  try {
    return await band.img.readRasters({window:[0,start*factor,band.width,end*factor],interleave:true});
  } catch {
    throw new Error('Не удалось прочитать ' + key + '. Проверьте целостность GeoTIFF и попробуйте сжатие DEFLATE.');
  }
}

const NO_SNOW=0, SNOW=1, EXCLUDED=2, REVIEW=3;
const SNOW_INDEX=Math.fround(.40);
const POSSIBLE_SNOW_INDEX=Math.fround(.30);
const SCL_SNOW_INDEX=Math.fround(.35);

function touchesCloud(labels, width, height, x, y) {
  for (let row=Math.max(0,y-1); row<=Math.min(y+1,height-1); row++) {
    for (let col=Math.max(0,x-1); col<=Math.min(x+1,width-1); col++) {
      if (isCloud(labels[row*width+col])) return true;
    }
  }
  return false;
}

function classifyLand(label, ndsi, green, bright, spread) {
  let decision=NO_SNOW;
  if (ndsi>=SNOW_INDEX) decision=green>=.12 ? SNOW : REVIEW;
  else if (ndsi>=SCL_SNOW_INDEX && label===11 && green>=.15 && bright>=2) decision=SNOW;
  else if (ndsi>=POSSIBLE_SNOW_INDEX && (label===11 || green>=.15)) decision=REVIEW;

  // Do not count the whole cell as snow when only one corner is bright.
  if (decision===SNOW && ndsi<.5 && bright<2 && spread>=.15) return REVIEW;
  return decision;
}

function classifyBlock(arrays, info, w, h) {
  const greenBand = arrays.B03, swirBand = arrays.B11, scl = arrays.SCL;
  const greenCal = info.B03.cal, swirCal = info.B11.cal;
  const state = new Uint8Array(w*h).fill(EXCLUDED);
  const waterCandidates = [];
  for (let y=0; y<h; y++) {
    for (let x=0; x<w; x++) {
      const i=y*w+x, label=scl[i];
      check(label<=11, 'В SCL найдены коды выше 11. Выберите слой классов Sentinel-2 L2A.');
      const land=label===4 || label===5 || label===11;
      if (!land && label!==6) continue;
      // Four 10 m green pixels correspond to one 20 m SWIR pixel.
      const j=4*y*w+2*x;
      const a=greenBand[j], b=greenBand[j+1], c=greenBand[j+2*w], d=greenBand[j+2*w+1];
      const swirDN=swirBand[i], no=info.B03.nodata;
      if (!a || !b || !c || !d || !swirDN || swirDN===info.B11.nodata || a===no || b===no || c===no || d===no) continue;
      const green=(a+b+c+d)*.25*greenCal.scale+greenCal.offset;
      const swir=swirDN*swirCal.scale+swirCal.offset;
      if (green<0 || swir<0 || green+swir<=0) continue;
      // В snow.py индекс и пороги сравниваются в float32.
      const ndsi=Math.fround((green-swir)/(green+swir));
      if (label===6) {
        if (ndsi>=Math.fround(.4)) {
          state[i]=REVIEW;
          if (ndsi>=Math.fround(.6) && green>=.3 && x>0 && y>0 && x<w-1 && y<h-1) waterCandidates.push(i);
        }
        continue;
      }
      if (touchesCloud(scl,w,h,x,y)) {
        state[i]=REVIEW;
        continue;
      }
      const u=a*greenCal.scale+greenCal.offset, v=b*greenCal.scale+greenCal.offset;
      const p=c*greenCal.scale+greenCal.offset, q=d*greenCal.scale+greenCal.offset;
      const bright=(u>.25)+(v>.25)+(p>.25)+(q>.25);
      const spread=Math.max(u,v,p,q)-Math.min(u,v,p,q);
      state[i]=classifyLand(label,ndsi,green,bright,spread);
    }
  }
  // Восстанавливаем только одиночную яркую метку воды внутри сплошного снега.
  const neighbours=[-w-1,-w,-w+1,-1,1,w-1,w,w+1];
  const isolated=waterCandidates.filter(i=>neighbours.every(delta=>state[i+delta]===SNOW));
  for (const i of isolated) state[i]=SNOW;
  return state;
}
function measure(state, grid, polygons) {
  const all=[0,0,0,0];
  for (const c of state) all[c]++;
  const results=[];
  for (const zone of polygons) {
    if (zone.epsg!==grid.crs) continue;
    const path=zone.ring.map(([x,y])=>[(x-grid.x)/20,(grid.y-y)/20]);
    const ys=path.map(point=>point[1]);
    const counts=[0,0,0,0];
    const bottom=Math.min(grid.height,Math.ceil(Math.max(...ys)-.5));
    for (let y=Math.max(0,Math.ceil(Math.min(...ys)-.5)); y<bottom; y++) {
      const cy=y+.5, intersections=[];
      for (let k=1;k<path.length;k++) {
        const [a,b]=path[k-1], [c,d]=path[k];
        if ((b>cy)!==(d>cy)) intersections.push(a+(cy-b)*(c-a)/(d-b));
      }
      if (intersections.length!==2) continue;
      const start=Math.max(0,Math.ceil(Math.min(...intersections)-.5));
      const end=Math.min(grid.width,Math.ceil(Math.max(...intersections)-.5));
      for (let x=start;x<end;x++) counts[state[y*grid.width+x]]++;
    }
    if (counts.some(n=>n>0)) {
      const full=path.every(([x,y])=>x>=0 && x<=grid.width && y>=0 && y<=grid.height);
      results.push({id:zone.id,counts,full,path});
    }
  }
  return {all,results};
}
async function run({files, option, polygons}) {
  progress(3,'Проверяем файлы и геопривязку…');
  const inputs=identify(files);
  let meta=null;
  if (inputs.meta) {
    check(inputs.meta.size<2000000, 'Проверьте размер scene.json.');
    try {meta=JSON.parse(await inputs.meta.text());}
    catch {throw new Error('Не удалось прочитать scene.json. Проверьте формат JSON.');}
    check(meta?.scale && meta?.offset && typeof meta.earthsearch_boa_offset_applied==='boolean',
          'В scene.json нужны scale, offset и earthsearch_boa_offset_applied.');
  }
  const info={};
  for (const name of bands.filter(k=>inputs[k])) {
    try {info[name]=await inspect(name,inputs[name]);}
    catch (err) {
      if (err.message?.includes(name)) throw err;
      throw new Error('Не удалось открыть ' + name + '. Проверьте формат GeoTIFF и геопривязку.');
    }
  }
  const grid=info.B11, w=grid.width, h=grid.height;
  check(w>0 && h>0 && w<=6000 && h<=6000, 'Вырежьте участок не больше 6000 × 6000 ячеек B11.');
  const ids=new Set(), stamps=new Set(), dates=new Set();
  for (const [name, b] of Object.entries(info)) {
    check(grid.crs===b.crs && Math.abs(grid.x-b.x)<.001 && Math.abs(grid.y-b.y)<.001 &&
          w*20===b.width*b.step && h*20===b.height*b.step, 'Границы или проекция ' + name + ' отличаются от B11. Экспортируйте все каналы одной сцены в одинаковых границах.');
    if (b.id) ids.add(b.id);
    if (b.stamp) stamps.add(b.stamp);
    if (b.date) dates.add(b.date);
    if (meta?.asset_urls?.[name] && b.source) check(meta.asset_urls[name]===b.source, 'Файл '+name+' и scene.json относятся к разным сценам.');
    if (snowBands.includes(name)) b.cal=calibrate(b,name,meta,option);
  }
  if (meta?.catalog) ids.add(meta.catalog.split('/').filter(Boolean).pop());
  for (const id of ids) {
    const date = id.match(/20\d{6}/)?.[0];
    if (date) dates.add(date);
  }
  const metaDate=meta?.product?.match(/_(\d{8})T/)?.[1];
  if (metaDate) dates.add(metaDate);
  check(ids.size<=1 && stamps.size<=1 && dates.size<=1, 'Обнаружены разные даты или идентификаторы. Выберите каналы одной сцены.');
  const scene=Array.from(ids)[0] || Array.from(stamps)[0] || Array.from(dates)[0] || '';
  const state=new Uint8Array(w*h);
  const factor=Math.max(1, Math.ceil(Math.max(w,h)*2/3200));
  const pw=Math.ceil(w*2/factor), ph=Math.ceil(h*2/factor);
  const pixels=new Uint8ClampedArray(pw*ph*4);
  const height=Math.max(64,Math.min(h,Math.floor(1400000/w)));
  let hasSCL=false, validSignal=false;
  for (let start=0;start<h;start+=height) {
    const end=Math.min(start+height,h);
    const first=Math.max(0,start-2), last=Math.min(h,end+2);
    const arrays={};
    for (const [name,band] of Object.entries(info)) arrays[name]=await readWindow(band,first,last,name);
    hasSCL ||= arrays.SCL.some(n=>n>1);
    validSignal ||= arrays.B03.some(n=>n>0) && arrays.B11.some(n=>n>0);
    const block=classifyBlock(arrays,info,w,last-first);
    state.set(block.subarray((start-first)*w,(end-first)*w),start*w);
    for (let y=Math.ceil(start*2/factor);y<Math.ceil(end*2/factor);y++) {
      for (let x=0;x<pw;x++) {
        const pos=(y*factor-first*2)*w*2+x*factor, to=(y*pw+x)*4;
        if (arrays.TCI) {
          pixels[to]=arrays.TCI[3*pos];pixels[to+1]=arrays.TCI[3*pos+1];pixels[to+2]=arrays.TCI[3*pos+2];
        } else {
          const calibration=info.B03.cal;
          const intensity=arrays.B03[pos]===0 ? 0 : (arrays.B03[pos]*calibration.scale+calibration.offset)*650;
          pixels[to]=intensity; pixels[to+1]=intensity; pixels[to+2]=intensity;
        }
        pixels[to+3]=255;
      }
    }
    progress(12+Math.floor(76*end/h),'Считаем NDSI и проверяем облачность…');
  }
  check(hasSCL && validSignal,'Проверьте охват и значения каналов. На снимке отсутствуют измерения.');
  progress(93,'Считаем площадь по границам зон…');
  const stats=measure(state,grid,polygons);
  self.postMessage({done:true,stats,w,h,pw,ph,state,pixels,scene,color:!!info.TCI,crs:grid.crs,west:grid.x,north:grid.y}, [pixels.buffer,state.buffer]);
}
self.onmessage=event=>run(event.data).catch(error=>self.postMessage({error:error.message || 'Не удалось обработать набор. Проверьте каналы.'}));

