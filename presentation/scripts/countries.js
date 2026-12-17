
/* Offline approximate territory lookup, WGS 84. Made with Natural Earth:
 * Admin 0 – Countries, 1:10m, without boundary lakes, v5.1.1.
 * https://www.naturalearthdata.com/downloads/10m-cultural-vectors/10m-admin-0-countries/
 * Public domain map data: https://www.naturalearthdata.com/about/terms-of-use/
 * Names: Russian Intl.DisplayNames with Natural Earth Russian name fallback.
 * This is cartographic, not a legal jurisdiction determination. Returns null
 * where no land territory is mapped (open water, Antarctica, ambiguous points).
 */
(function (global) {
  'use strict';
  const meta = [["ID","Индонезия"],["MY","Малайзия"],["CL","Чили"],["BO","Боливия"],["PE","Перу"],["AR","Аргентина"],["GB","Великобритания"],["CY","Кипр"],["IN","Индия"],["CN","Китайская Народная Республика"],["IL","Израиль"],["PS","Палестина"],["LB","Ливан"],["ET","Эфиопия"],["SS","Южный Судан"],["SO","Сомали"],["KE","Кения"],["MW","Малави"],["TZ","Танзания"],["SY","Сирия"],["","Сомалиленд"],["FR","Франция"],["SR","Суринам"],["GY","Гайана"],["KR","Республика Корея"],["KP","КНДР"],["MA","Марокко"],["EH","Западная Сахара"],["CR","Коста-Рика"],["NI","Никарагуа"],["CG","Республика Конго"],["CD","Демократическая Республика Конго"],["BT","Бутан"],["UA","Украина"],["BY","Белоруссия"],["NA","Намибия"],["ZA","ЮАР"],["MF","Сен-Мартен"],["SX","Синт-Мартен"],["OM","Оман"],["UZ","Узбекистан"],["KZ","Казахстан"],["TJ","Таджикистан"],["LT","Литва"],["BR","Бразилия"],["UY","Уругвай"],["MN","Монголия"],["RU","Россия"],["CZ","Чехия"],["DE","Германия"],["EE","Эстония"],["LV","Латвия"],["NO","Норвегия"],["SE","Швеция"],["FI","Финляндия"],["VN","Вьетнам"],["KH","Камбоджа"],["LU","Люксембург"],["AE","Объединённые Арабские Эмираты"],["BE","Бельгия"],["GE","Грузия"],["MK","Северная Македония"],["AL","Албания"],["AZ","Азербайджан"],["XK","Республика Косово"],["TR","Турция"],["ES","Испания"],["LA","Лаос"],["KG","Киргизия"],["AM","Армения"],["DK","Дания"],["LY","Ливия"],["TN","Тунис"],["RO","Румыния"],["HU","Венгрия"],["SK","Словакия"],["PL","Польша"],["IE","Ирландия"],["GR","Греция"],["ZM","Замбия"],["SL","Сьерра-Леоне"],["GN","Гвинея"],["LR","Либерия"],["CF","Центральноафриканская Республика"],["SD","Судан"],["DJ","Джибути"],["ER","Эритрея"],["AT","Австрия"],["IQ","Ирак"],["IT","Италия"],["CH","Швейцария"],["IR","Иран"],["NL","Нидерланды"],["LI","Лихтенштейн"],["CI","Кот-д’Ивуар"],["RS","Сербия"],["ML","Мали"],["SN","Сенегал"],["NG","Нигерия"],["BJ","Бенин"],["AO","Ангола"],["HR","Хорватия"],["SI","Словения"],["QA","Катар"],["SA","Саудовская Аравия"],["BW","Ботсвана"],["ZW","Зимбабве"],["PK","Пакистан"],["BG","Болгария"],["TH","Таиланд"],["SM","Сан-Марино"],["HT","Республика Гаити"],["DO","Доминиканская Республика"],["TD","Чад"],["KW","Кувейт"],["SV","Сальвадор"],["GT","Гватемала"],["TL","Восточный Тимор"],["BN","Бруней"],["MC","Монако"],["DZ","Алжир"],["MZ","Мозамбик"],["SZ","Эсватини"],["BI","Бурунди"],["RW","Руанда"],["MM","Мьянма"],["BD","Бангладеш"],["AD","Андорра"],["AF","Афганистан"],["ME","Черногория"],["BA","Босния и Герцеговина"],["UG","Уганда"],["CU","Куба"],["HN","Гондурас"],["EC","Эквадор"],["CO","Колумбия"],["PY","Парагвай"],["PT","Португалия"],["MD","Молдавия"],["TM","Туркмения"],["JO","Иордания"],["NP","Непал"],["LS","Лесото"],["CM","Камерун"],["GA","Габон"],["NE","Нигер"],["BF","Буркина-Фасо"],["TG","Того"],["GH","Гана"],["GW","Гвинея-Бисау"],["GI","Гибралтар"],["US","США"],["CA","Канада"],["MX","Мексика"],["BZ","Белиз"],["PA","Панама"],["VE","Венесуэла"],["PG","Папуа — Новая Гвинея"],["EG","Египет"],["YE","Йемен"],["MR","Мавритания"],["GQ","Экваториальная Гвинея"],["GM","Гамбия"],["HK","Гонконг"],["VA","Ватикан"],["","Турецкая Республика Северного Кипра"],["AU","Австралия"],["GL","Гренландия"],["FJ","Фиджи"],["NZ","Новая Зеландия"],["NC","Новая Каледония"],["MG","Мадагаскар"],["PH","Филиппины"],["LK","Шри-Ланка"],["CW","Кюрасао"],["AW","Аруба"],["BS","Багамские Острова"],["TC","Тёркс и Кайкос"],["TW","Тайвань"],["JP","Япония"],["PM","Сен-Пьер и Микелон"],["IS","Исландия"],["PN","Острова Питкэрн"],["PF","Французская Полинезия"],["TF","Французские Южные и Антарктические территории"],["SC","Сейшельские Острова"],["KI","Кирибати"],["MH","Маршалловы Острова"],["TT","Тринидад и Тобаго"],["GD","Гренада"],["VC","Сент-Винсент и Гренадины"],["BB","Барбадос"],["LC","Сент-Люсия"],["DM","Доминика"],["UM","Внешние малые острова США"],["MS","Монтсеррат"],["AG","Антигуа и Барбуда"],["KN","Сент-Китс и Невис"],["VI","Американские Виргинские острова"],["BL","Сен-Бартелеми"],["PR","Пуэрто-Рико"],["AI","Ангилья"],["VG","Британские Виргинские острова"],["JM","Ямайка"],["KY","острова Кайман"],["BM","Бермудские Острова"],["HM","Остров Херд и острова Макдональд"],["SH","Остров Святой Елены"],["MU","Маврикий"],["KM","Коморы"],["ST","Сан-Томе и Принсипи"],["CV","Кабо-Верде"],["MT","Мальта"],["JE","Джерси"],["GG","Гернси"],["IM","остров Мэн"],["AX","Аландские острова"],["FO","Фарерские острова"],["IO","Британская территория в Индийском океане"],["SG","Сингапур"],["NF","Норфолк"],["CK","Острова Кука"],["TO","Тонга"],["WF","Уоллис и Футуна"],["WS","Самоа"],["SB","Соломоновы Острова"],["TV","Тувалу"],["MV","Мальдивы"],["NR","Науру"],["FM","Микронезия"],["GS","Южная Георгия и Южные Сандвичевы острова"],["FK","Фолклендские острова"],["VU","Вануату"],["NU","Ниуэ"],["AS","Американское Самоа"],["PW","Палау"],["GU","Гуам"],["MP","Северные Марианские острова"],["BH","Бахрейн"],["MO","Макао"]];
  const packed = '@@FILE:data/country-boundaries.base64@@';
  const scale = 10000, grid = 50000, stride = 72, rows = 36;
  let labels, cells;
  /* Bundled decoder: pako (inflate). (The MIT License)

Copyright (C) 2014-2017 by Vitaly Puzrin and Andrei Tuputcyn

Permission is hereby granted, free of charge, to any person obtaining a copy
of this software and associated documentation files (the "Software"), to deal
in the Software without restriction, including without limitation the rights
to use, copy, modify, merge, publish, distribute, sublicense, and/or sell
copies of the Software, and to permit persons to whom the Software is
furnished to do so, subject to the following conditions:

The above copyright notice and this permission notice shall be included in
all copies or substantial portions of the Software.

THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,
FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE
AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER
LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,
OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN
THE SOFTWARE.
*/
/*@@FILE:vendor/inflate.js@@*/
  function build(){
    const text=atob(packed);
    const compressed=new Uint8Array(text.length);
    for(let c=0;c<text.length;c++)compressed[c]=text.charCodeAt(c);
    const raw=inflateRaw(compressed);
    let i=0;
    function unsigned(){
      let b=raw[i++], v=b&127, d=7;
      while (b&128) {
        b=raw[i++];
        v|=(b&127)<<d;
        d+=7;
      }
      return v;
    }
    function signed(){const n=unsigned();return (n>>>1)^-(n&1);}
    if (labels===undefined) {
      let ru;
      try {
        if (Intl.DisplayNames.supportedLocalesOf('ru').length)
          ru=new Intl.DisplayNames(['ru'],{type:'region',style:'short',fallback:'none'});
      } catch (_) {}
      labels=meta.map(([code,name])=>code&&ru ? ru.of(code)||name : name);
    }
    cells=Array.from({length:stride*rows},()=>[]);
    while(i<raw.length){
      const name=unsigned(), k=unsigned(), rings=[];
      let minX=Infinity,minY=Infinity,maxX=-Infinity,maxY=-Infinity;
      for(let j=0;j<k;j++){
        const n=unsigned(),xy=new Int32Array(2*n);
        let x=0,y=0;
        for(let p=0;p<2*n;p+=2){
          x+=signed();
          y+=signed();
          xy[p]=x;
          xy[p+1]=y;
          if(j===0){
            if(x<minX)minX=x;
            if(x>maxX)maxX=x;
            if(y<minY)minY=y;
            if(y>maxY)maxY=y;
          }
        }
        rings.push(xy);
      }
      const poly={name,minX:minX,maxX:maxX,minY:minY,maxY:maxY,rings};
      const x0=col(minX),x1=col(maxX),y0=row(minY),y1=row(maxY);
      for(let r=y0;r<=y1;r++)for(let c=x0;c<=x1;c++)cells[stride*r+c].push(poly);
    }
  }
  function col(x){return Math.min(stride-1,Math.max(0,Math.floor((x+180*scale)/grid)));}
  function row(y){return Math.min(rows-1,Math.max(0,Math.floor((y+90*scale)/grid)));}
  function insideRing(coords,x,y) {
    let inside=false,j=coords.length-2;
    for(let i=0;i<coords.length;j=i,i+=2){
      const yi=coords[i+1], yj=coords[j+1];
      if((yi>y)!==(yj>y)){
        const xi=coords[i], xj=coords[j];
        if(x<xi+(xj-xi)*((y-yi)/(yj-yi))) inside=!inside;
      }
    }
    return inside;
  }
  function lookup(x,y){
    const bucket=cells[row(y)*stride+col(x)];
    let id=-1;
    for(const {name,minX,maxX,minY,maxY,rings} of bucket){
      if(x<minX||x>maxX||y<minY||y>maxY||!insideRing(rings[0],x,y)) continue;
      let inHole=false;
      for(let i=1;i<rings.length;i++){if(insideRing(rings[i],x,y)){inHole=true;break;}}
      if(inHole)continue;
      if(id!==-1&&id!==name)return -2;
      id=name;
    }
    return id;
  }
  global.snowCountry=function snowCountry(lat,lon){
    if(!Number.isFinite(lat)||!Number.isFinite(lon)||lat< -90||lat>90) return null;
    if(!cells)build();
    const l=(lon%360+540)%360-180, // longitude can wrap either way
          x=l*scale, y=lat*scale;
    let id=lookup(x,y);
    // At the map seam either edge may contain the boundary itself.
    if(id===-1&&l===-180)id=lookup((180-1e-8)*scale,y);
    return id>=0?labels[id]:null;
  };
})(globalThis);

