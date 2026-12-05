package main

const viewerHTML = `<!doctype html>
<html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>Aperiodic viewer</title>
<style>
:root{--bg:#fbf9f4;--panel:#f1ede3;--ink:#2a2622;--sub:#6b645a;--edge:#2a2622;--accent:#c0584a;--line:#ddd6c6;
--c0:#e8b25a;--c1:#3f8f8b;--c2:#c0584a;--c3:#6a6fb0;--c4:#8caf5a;--c5:#b07ab8;--mute:#e4ded2;
--o0:#e8b25a;--o1:#d9784a;--o2:#c0584a;--o3:#8e5a9b;--o4:#4f7fb0;--o5:#3f8f8b;--o6:#5b9b6a;--o7:#9bb25a;--o8:#cdb04e;--o9:#d8956a}
@media (prefers-color-scheme:dark){:root:not([data-theme=light]){--bg:#17181c;--panel:#202228;--ink:#e8e4da;--sub:#9a958a;--edge:#0d0e10;--line:#33353d;--accent:#e07a6a;
--c0:#d9a24c;--c1:#3a8580;--c2:#b5524a;--c3:#6f75b8;--c4:#7ea052;--c5:#a070a8;--mute:#2a2c33;
--o0:#d9a24c;--o1:#cf7044;--o2:#b5524a;--o3:#8a5a97;--o4:#4a78a8;--o5:#3a8580;--o6:#55946a;--o7:#8fa552;--o8:#bfa246;--o9:#cc8a62}}
:root[data-theme=dark]{--bg:#17181c;--panel:#202228;--ink:#e8e4da;--sub:#9a958a;--edge:#0d0e10;--line:#33353d;--accent:#e07a6a;
--c0:#d9a24c;--c1:#3a8580;--c2:#b5524a;--c3:#6f75b8;--c4:#7ea052;--c5:#a070a8;--mute:#2a2c33;
--o0:#d9a24c;--o1:#cf7044;--o2:#b5524a;--o3:#8a5a97;--o4:#4a78a8;--o5:#3a8580;--o6:#55946a;--o7:#8fa552;--o8:#bfa246;--o9:#cc8a62}
*{box-sizing:border-box}html,body{height:100%;margin:0}
body{background:var(--bg);color:var(--ink);font:15px/1.45 system-ui,-apple-system,"Segoe UI",sans-serif;display:flex;flex-direction:column}
header{display:flex;flex-wrap:wrap;gap:10px 18px;align-items:center;padding:12px 16px;border-bottom:1px solid var(--line);background:var(--panel)}
h1{font-size:17px;margin:0;font-weight:650;letter-spacing:.2px}h1 small{font-weight:400;color:var(--sub);margin-left:8px}
.modes{display:flex;gap:6px;flex-wrap:wrap}
button{font:inherit;color:var(--ink);background:transparent;border:1px solid var(--line);border-radius:999px;padding:5px 13px;cursor:pointer}
button:hover{border-color:var(--accent)}button[aria-pressed=true]{background:var(--accent);color:#fff;border-color:var(--accent)}
.stats{color:var(--sub);font-size:13px;margin-left:auto}
main{flex:1;position:relative;min-height:0}
canvas{position:absolute;inset:0;width:100%;height:100%;cursor:grab;touch-action:none}canvas:active{cursor:grabbing}
#legend{position:absolute;left:12px;bottom:12px;background:var(--panel);border:1px solid var(--line);border-radius:10px;padding:8px 12px;font-size:13px;max-width:min(92vw,520px)}
#legend div{display:flex;align-items:center;gap:8px;margin:2px 0}#legend i{width:14px;height:14px;border-radius:3px;border:1px solid var(--edge);flex:none}
#hint{position:absolute;right:12px;bottom:12px;color:var(--sub);font-size:12px}
</style></head><body>
<header><h1>Aperiodic <small id="name"></small></h1>
<div class="modes" role="group" aria-label="Colour mode">
<button data-m="kind" aria-pressed="true">Tile kind</button><button data-m="orient" aria-pressed="false">Orientation</button>
<button data-m="ribbon" aria-pressed="false">Ribbons</button><button data-m="vertex" aria-pressed="false">Vertex stars</button></div>
<button id="theme" aria-label="Toggle light/dark theme">Theme</button><span class="stats" id="stats"></span></header>
<main><canvas id="cv"></canvas><div id="legend"></div><div id="hint">drag to pan · wheel / pinch to zoom · double-click to reset</div></main>
<script>
const D=/*DATA*/null;
const cv=document.getElementById('cv'),ctx=cv.getContext('2d');
let mode='kind',scale=1,ox=0,oy=0,dpr=1;
document.getElementById('name').textContent=D.name;
document.getElementById('stats').textContent=D.stats.join('  ·  ');
const css=n=>getComputedStyle(document.documentElement).getPropertyValue(n).trim();
function fit(){const r=cv.getBoundingClientRect();dpr=window.devicePixelRatio||1;cv.width=r.width*dpr;cv.height=r.height*dpr;
 const [x0,y0,x1,y1]=D.bounds;scale=Math.min(r.width/(x1-x0+1.5),r.height/(y1-y0+1.5));ox=r.width/2-scale*(x0+x1)/2;oy=r.height/2+scale*(y0+y1)/2;draw()}
function tx(x,y){return [ox+x*scale,oy-y*scale]}
function fillFor(t){
 if(mode==='kind')return css('--c'+(t.k%6));
 if(mode==='orient')return css('--o'+t.o);
 if(mode==='ribbon')return t.r>=0?css('--o'+((t.r*2)%10)):css('--mute');
 return css('--mute')}
function draw(){const w=cv.width/dpr,h=cv.height/dpr;ctx.setTransform(dpr,0,0,dpr,0,0);ctx.fillStyle=css('--bg');ctx.fillRect(0,0,w,h);
 ctx.lineJoin='round';ctx.lineWidth=Math.max(.6,scale*.04);ctx.strokeStyle=css('--edge');
 for(const t of D.tiles){const p=t.p;let vis=false;const pts=[];for(let i=0;i<4;i++){const q=tx(p[2*i],p[2*i+1]);pts.push(q);if(q[0]>-80&&q[0]<w+80&&q[1]>-80&&q[1]<h+80)vis=true}
  if(!vis)continue;ctx.beginPath();ctx.moveTo(pts[0][0],pts[0][1]);for(let i=1;i<4;i++)ctx.lineTo(pts[i][0],pts[i][1]);ctx.closePath();ctx.fillStyle=fillFor(t);ctx.fill();ctx.stroke()}
 if(mode==='vertex'){for(const v of D.verts){const q=tx(v.x,v.y);ctx.beginPath();ctx.arc(q[0],q[1],Math.max(2,scale*.12),0,7);ctx.fillStyle=css('--o'+((v.c*3)%10));ctx.fill();ctx.lineWidth=1;ctx.strokeStyle=css('--edge');ctx.stroke()}}
 legend()}
function legend(){const L=document.getElementById('legend');let rows=[];
 if(mode==='kind')rows=D.kinds.map((k,i)=>['--c'+(i%6),k]);
 else if(mode==='orient')rows=[['--o0','10 orientations (edge direction, multiples of 36° / 18°)']];
 else if(mode==='ribbon')rows=[['--o0','five ribbons (one per direction) through the centre'],['--mute','all other tiles']];
 else rows=[['--mute','each token = tile acute angle @ corner angle at the vertex (degrees), in cyclic order']].concat(D.stars.map((s,i)=>['--o'+((i*3)%10),s]));
 L.innerHTML=rows.map(r=>'<div><i style="background:var('+r[0]+')"></i><span>'+r[1]+'</span></div>').join('')}
document.querySelectorAll('button[data-m]').forEach(b=>b.onclick=()=>{mode=b.dataset.m;document.querySelectorAll('button[data-m]').forEach(x=>x.setAttribute('aria-pressed',x===b));draw()});
document.getElementById('theme').onclick=()=>{const r=document.documentElement;const dark=getComputedStyle(r).getPropertyValue('--bg').trim()==='#17181c';r.dataset.theme=dark?'light':'dark';draw()};
let drag=null;const pts=new Map();let pinch=0;
cv.addEventListener('pointerdown',e=>{cv.setPointerCapture(e.pointerId);pts.set(e.pointerId,[e.clientX,e.clientY]);drag=[e.clientX,e.clientY];pinch=0});
cv.addEventListener('pointermove',e=>{if(!pts.has(e.pointerId))return;pts.set(e.pointerId,[e.clientX,e.clientY]);
 if(pts.size===2){const [a,b]=[...pts.values()];const d=Math.hypot(a[0]-b[0],a[1]-b[1]);if(pinch)zoom(d/pinch,(a[0]+b[0])/2,(a[1]+b[1])/2);pinch=d;return}
 if(drag){ox+=e.clientX-drag[0];oy+=e.clientY-drag[1];drag=[e.clientX,e.clientY];draw()}});
const up=e=>{pts.delete(e.pointerId);pinch=0;drag=pts.size?drag:null};cv.addEventListener('pointerup',up);cv.addEventListener('pointercancel',up);
function zoom(f,cx,cy){const r=cv.getBoundingClientRect();cx-=r.left;cy-=r.top;ox=cx-(cx-ox)*f;oy=cy-(cy-oy)*f;scale*=f;draw()}
cv.addEventListener('wheel',e=>{e.preventDefault();zoom(Math.exp(-e.deltaY*.0015),e.clientX,e.clientY)},{passive:false});
cv.addEventListener('dblclick',fit);window.addEventListener('resize',fit);fit();
</script></body></html>`
