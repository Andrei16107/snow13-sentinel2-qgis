
// Earth geometry: inverse orthographic projection. Original relief and lighting composite.
// Surface: Natural Earth II and Natural Earth 1:50m land and lakes, public domain.
// Additional globe layers: NASA Earth Observatory, Reto Stöckli / Blue Marble (2002),
// and NASA Black Marble (2016). Illustrative lighting; no date-specific observation.
(function(){
'use strict';
const rad = Math.PI/180, pi=Math.PI;
window.globePoint=function({x,y,r,lat,lon},latitude,longitude){
 const a=lat*rad,b=latitude*rad,d=(longitude-lon)*rad,c=Math.cos(b),s=Math.sin(b),w=c*Math.cos(d);
 return {x:x+r*c*Math.sin(d),y:y-r*(Math.cos(a)*s-Math.sin(a)*w),z:Math.sin(a)*s+Math.cos(a)*w};
};
function canvas(w,h){if(typeof OffscreenCanvas==='function')return new OffscreenCanvas(w,h);const c=document.createElement('canvas');c.width=w;c.height=h;return c}
async function load(s){const img=new Image();img.src=s;return (await img.decode())||img;}
const dayURL='@@FILE:data/asset-05.uri@@',nightURL='@@FILE:data/asset-06.uri@@';
const limit=(v,m=1)=>v<0?0:v>m?m:v;
let pixels,buf,tex=[],cacheA,cacheB;
const radius=320,size=radius*2,half=radius-.5,A=size*size;
const texWidth=4096;
const L=new Float32Array(A), Z=new Float32Array(A), lights=new Float32Array(A);
const atmo=new Uint8ClampedArray(A*4),ranges=[];
const back=canvas(size,size), bc=back.getContext('2d');
function setup(){
 buf=bc.createImageData(size,size);pixels=buf.data;
 for(let i=0;i<size;i++){
   const y=(half-i)/radius, rb=Math.sqrt(1-y*y);
   const left=Math.ceil(half-rb*radius),right=size-left;ranges.push([left,right,y]);
   for(let j=left;j<right;j++){
    const x=(j-half)/radius,k=i*size+j,p=4*k;
    const z=Z[k]=Math.sqrt(Math.max(0,1-x*x-y*y));
    const d=-.44*x+.69*y+.575*z;
    const daylight=limit((d+.05)/.97);
    const rim=Math.pow(1-z,3.5);
    const haze=Math.pow(1-z,1.7);
    const dt=Math.pow(daylight,.67);
    const night=limit((.17-d)*3.1);
    lights[k]=night*night*.99;
    const glow=(.09+1.03*dt)*rim, ambient=(.1+dt)*haze;
    const high=limit(-.233*x+.402*y+.885*z);
    const spec=Math.pow(high,75)*.48+Math.pow(high,18)*.14;
    L[k]=(.08+dt*1.02)*(1-.31*rim);
    atmo[p]  = 5+37*glow+18*ambient+spec*146;
    atmo[p+1]= 4+116*glow+47*ambient+spec*174;
    atmo[p+2]= 20+165*glow+95*ambient+spec*196;
    atmo[p+3]=limit((1-Math.sqrt(x*x+y*y))*radius+.4)*255;
   }
 }
}
function bake(day,night){
 for(let w=texWidth;w>=512;w>>=1){
   const h=w>>1, temp=canvas(w,h), t=temp.getContext('2d',{willReadFrequently:true});
   t.imageSmoothingEnabled=true;t.imageSmoothingQuality='high';
   t.drawImage(day,0,0,w,h);
   const d=t.getImageData(0,0,w,h).data;
   t.drawImage(night,0,0,w,h);
   const l=t.getImageData(0,0,w,h).data;
   for(let i=0;i<d.length;i+=4)d[i+3]=l[i];
   tex.push(d);temp.width=temp.height=1;
 }
 setup();return true;
}
window.globeReady=Promise.all([load(dayURL),load(nightURL)]).then(v=>bake(v[0],v[1]));
function project(a,b){
 const sn=Math.sin(a*rad),cs=Math.cos(a*rad),offset=(b/360+.5)*texWidth,scale=texWidth/(pi*2);
 for(let i=0;i<size;i++){
   let left=ranges[i][0],right=ranges[i][1],y=ranges[i][2],ys=y*sn,yc=y*cs;
   let j=left;
   while(j<right){
     const id=i*size+j,z0=Z[id],xx=(j-half)/radius;
     const h0=z0*cs-ys, v0=yc+z0*sn;
     const n=Math.min(right-j,z0<.20||1-Math.abs(v0)<.009?1:z0<.43||1-Math.abs(v0)<.05?3:7);
     let u=offset+scale*Math.atan2(xx,h0),v=texWidth*.25-scale*Math.asin(Math.min(1,Math.max(-1,v0)));
     let du=0,dv=0;
     if(n>1){
       const z1=Z[id+n-1];
       du=offset+scale*Math.atan2(xx+(n-1)/radius,z1*cs-ys)-u;
       if(du>texWidth/2)du-=texWidth;else if(du<-texWidth/2)du+=texWidth;
       du/=n-1;
       dv=(texWidth*.25-scale*Math.asin(Math.min(1,Math.max(-1,yc+z1*sn)))-v)/(n-1);
     }
     const mip=z0<.185?3:z0<.47?2:z0<.74?1:0;
     const w=texWidth>>mip,hm=(w>>1)-1,mask=w-1,t=tex[mip],factor=1/(1<<mip);
     for(let s=0;s<n;s++,u+=du,v+=dv){
       const current=id+s,p=current*4,uu=u*factor-.5,vv=v*factor-.5;
       const c=Math.floor(uu),row=Math.floor(vv);
       const dx=uu-c,dy=vv-row;
       const e=4*(c & mask), f=4*((c+1)&mask);
       const top=4*w*(row<0?0:row>hm?hm:row),bottom=4*w*(row>=hm?hm:row+1);
       const l=L[current],u0=l*(1-dx),u1=l*dx,m0=u0*(1-dy),m1=u1*(1-dy),m2=u0*dy,m3=u1*dy;
       const p0=top+e,p1=top+f,p2=bottom+e,p3=bottom+f;
       const light=lights[current];
       let em=0;
       if(light>0)em=light*((1-dy)*(t[p0+3]*(1-dx)+t[p1+3]*dx)+dy*(t[p2+3]*(1-dx)+t[p3+3]*dx));
       pixels[p]=atmo[p]+t[p0]*m0+t[p1]*m1+t[p2]*m2+t[p3]*m3+em;
       pixels[p+1]=atmo[p+1]+t[p0+1]*m0+t[p1+1]*m1+t[p2+1]*m2+t[p3+1]*m3+em*.77;
       pixels[p+2]=atmo[p+2]+t[p0+2]*m0+t[p1+2]*m1+t[p2+2]*m2+t[p3+2]*m3+em*.47;
       pixels[p+3]=atmo[p+3];
     }
     j+=n;
   }
 }
 bc.putImageData(buf,0,0);
}
window.drawGlobe=function(ctx,{x,y,r,lat,lon}){
 if(!pixels||!(r>0))return;
 if(lat!==cacheA||lon!==cacheB){project(lat,lon);cacheA=lat;cacheB=lon;}
 ctx.save();
 ctx.translate(x,y);ctx.scale(r,r);
 let halo=ctx.createRadialGradient(0,0,.989,-.025,-.052,1.19);
 halo.addColorStop(0,'rgba(90,199,255,.68)');halo.addColorStop(.063,'rgba(36,120,255,.59)');halo.addColorStop(.14,'rgba(54,79,255,.30)');halo.addColorStop(.33,'rgba(66,74,246,.13)');halo.addColorStop(1,'rgba(70,84,241,0)');
 ctx.fillStyle=halo;ctx.fillRect(-1.27,-1.27,2.54,2.54);
 ctx.imageSmoothingEnabled=true;ctx.imageSmoothingQuality='high';ctx.drawImage(back,-1,-1,2,2);
 ctx.restore();
};
})();

