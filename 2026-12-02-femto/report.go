package main

import (
	"bytes"
	"encoding/json"
	"fmt"
	"html"
	"math"
	"os"
	"strconv"
)

// rf marshals floats with 6 significant digits to keep the embedded data small.
type rf float64

func (f rf) MarshalJSON() ([]byte, error) {
	v := float64(f)
	if math.IsNaN(v) || math.IsInf(v, 0) {
		return []byte("null"), nil
	}
	return []byte(strconv.FormatFloat(v, 'g', 6, 64)), nil
}

func rfs(v []float64) []rf {
	out := make([]rf, len(v))
	for i, x := range v {
		out[i] = rf(x)
	}
	return out
}

type reportView struct {
	ID     string `json:"id"`
	Label  string `json:"label"`
	Values []rf   `json:"values"`
	Min    rf     `json:"min"`
	Max    rf     `json:"max"`
}

type reportFrame struct {
	Time   rf   `json:"time"`
	Values []rf `json:"values"`
}

type reportMesh struct {
	Nodes [][2]rf  `json:"nodes"`
	Tris  [][3]int `json:"tris"`
}

type reportPass struct {
	Nodes int `json:"nodes"`
	Elems int `json:"elements"`
	Err   rf  `json:"err"`
}

type reportData struct {
	Name     string        `json:"name"`
	Physics  string        `json:"physics"`
	Mesh     reportMesh    `json:"mesh"`
	Views    []reportView  `json:"views"`
	Frames   []reportFrame `json:"frames,omitempty"`
	FrameMin rf            `json:"frameMin"`
	FrameMax rf            `json:"frameMax"`
	Disp     []rf          `json:"disp,omitempty"`
	DispMax  rf            `json:"dispMax"`
	Extent   rf            `json:"extent"`
	Passes   []reportPass  `json:"passes,omitempty"`
	Tol      rf            `json:"tol"`
	First    *reportMesh   `json:"first,omitempty"`
	Stats    [][2]string   `json:"stats"`
	Warnings []string      `json:"warnings,omitempty"`
}

func minmax(v []float64) (float64, float64) {
	lo, hi := math.Inf(1), math.Inf(-1)
	for _, x := range v {
		lo, hi = math.Min(lo, x), math.Max(hi, x)
	}
	if lo == hi {
		hi = lo + math.Max(1e-12, math.Abs(lo)*1e-6)
	}
	return lo, hi
}

func meshData(m *Mesh) reportMesh {
	rm := reportMesh{Tris: m.Tris}
	for _, p := range m.Nodes {
		rm.Nodes = append(rm.Nodes, [2]rf{rf(p.X), rf(p.Y)})
	}
	return rm
}

func (sol *Solution) reportData() reportData {
	m := sol.Mesh
	rd := reportData{Name: sol.Scene.summaryName(), Physics: sol.Scene.Physics, Mesh: meshData(m)}
	lo, hi := sol.Domain.BBox()
	rd.Extent = rf(math.Max(hi.X-lo.X, hi.Y-lo.Y))
	addView := func(id, label string, v []float64) {
		a, b := minmax(v)
		rd.Views = append(rd.Views, reportView{id, label, rfs(v), rf(a), rf(b)})
	}
	q := m.Quality()
	st := func(k, v string) { rd.Stats = append(rd.Stats, [2]string{k, v}) }
	st("nodes", strconv.Itoa(q.Nodes))
	st("elements", strconv.Itoa(q.Elements))
	st("min angle", fmt.Sprintf("%.1f°", q.MinAngle))
	st("mean min angle", fmt.Sprintf("%.1f°", q.MeanMinAngle))
	st("max aspect", fmt.Sprintf("%.2f", q.MaxAspect))
	if e := sol.Elastic; e != nil {
		n := len(m.Nodes)
		mag := make([]float64, n)
		sx, sy, tx := make([]float64, n), make([]float64, n), make([]float64, n)
		for i := 0; i < n; i++ {
			mag[i] = math.Hypot(e.U[2*i], e.U[2*i+1])
			sx[i], sy[i], tx[i] = e.NodalStress[i][0], e.NodalStress[i][1], e.NodalStress[i][2]
		}
		addView("vm", "von Mises stress", e.NodalVM)
		addView("sx", "σx", sx)
		addView("sy", "σy", sy)
		addView("txy", "τxy", tx)
		addView("u", "|displacement|", mag)
		rd.Disp = rfs(e.U)
		rd.DispMax = rf(e.MaxDisp)
		rx, ry := 0.0, 0.0
		for d, v := range e.Reaction {
			if d%2 == 0 {
				rx += v
			} else {
				ry += v
			}
		}
		st("PCG iterations", fmt.Sprintf("%d (residual %.1e)", e.CG.Iterations, e.CG.Residual))
		st("max von Mises", fmt.Sprintf("%.6g", e.MaxVM))
		st("max displacement", fmt.Sprintf("%.6g", e.MaxDisp))
		st("strain energy", fmt.Sprintf("%.6g", e.Energy))
		st("applied load", fmt.Sprintf("(%.5g, %.5g)", e.Load[0], e.Load[1]))
		st("support reactions", fmt.Sprintf("(%.5g, %.5g)", rx, ry))
	} else if h := sol.Heat; h != nil {
		n := len(m.Nodes)
		fm := make([]float64, n)
		for i := 0; i < n; i++ {
			fm[i] = math.Hypot(h.NodalFlux[i][0], h.NodalFlux[i][1])
		}
		addView("T", "Temperature", h.T)
		addView("q", "|heat flux|", fm)
		st("PCG iterations", fmt.Sprintf("%d (residual %.1e)", h.CG.Iterations, h.CG.Residual))
		st("temperature range", fmt.Sprintf("%.6g … %.6g", h.MinT, h.MaxT))
		if sol.Trans == nil {
			out := 0.0
			for _, v := range h.FixedHeat {
				out += v
			}
			st("heat in (source+flux)", fmt.Sprintf("%.6g", h.SourceIn))
			st("heat out via fixed nodes", fmt.Sprintf("%.6g", out))
			st("convective loss", fmt.Sprintf("%.6g", h.ConvOut))
			st("energy imbalance", fmt.Sprintf("%.2e", h.SourceIn-out-h.ConvOut))
		}
	}
	if tr := sol.Trans; tr != nil {
		all := []float64{}
		for _, f := range tr.Frames {
			rd.Frames = append(rd.Frames, reportFrame{rf(f.Time), rfs(f.T)})
			all = append(all, f.T...)
		}
		a, b := minmax(all)
		rd.FrameMin, rd.FrameMax = rf(a), rf(b)
		st("time steps", fmt.Sprintf("%d (t_end = %.6g)", tr.Steps, tr.Frames[len(tr.Frames)-1].Time))
		st("mean temperature", fmt.Sprintf("%.6g → %.6g", m.MeanNodal(tr.Frames[0].T), m.MeanNodal(tr.Frames[len(tr.Frames)-1].T)))
	}
	if len(sol.Passes) > 1 {
		for _, p := range sol.Passes {
			rd.Passes = append(rd.Passes, reportPass{p.Nodes, p.Elements, rf(p.EstError)})
		}
		rd.Tol = rf(sol.Tol)
		if sol.FirstMesh != nil {
			fm := meshData(sol.FirstMesh)
			rd.First = &fm
		}
		st("ZZ error estimate", fmt.Sprintf("%.2f%% (target %.2f%%)", 100*sol.Passes[len(sol.Passes)-1].EstError, 100*sol.Tol))
	}
	rd.Warnings = sol.Warnings
	return rd
}

func writeReport(sol *Solution, path string) error {
	rd := sol.reportData()
	data, err := json.Marshal(rd)
	if err != nil {
		return err
	}
	var buf bytes.Buffer
	buf.WriteString(reportHead)
	buf.WriteString("<title>" + html.EscapeString("Femto — "+rd.Name) + "</title>")
	buf.WriteString(reportStyle)
	buf.WriteString("</head><body>")
	buf.WriteString(reportBody)
	buf.WriteString(`<script id="data" type="application/json">`)
	buf.Write(data)
	buf.WriteString(`</script><script>`)
	buf.WriteString(reportScript)
	buf.WriteString(`</script></body></html>`)
	return os.WriteFile(path, buf.Bytes(), 0o644)
}

const reportHead = `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">`

const reportStyle = `<style>
:root{--bg:#f6f5f1;--card:#fff;--ink:#1d2330;--mute:#667085;--line:#e3e1d9;--accent:#c2410c;--accent2:#0f766e;--shadow:0 1px 2px rgba(20,20,10,.06),0 8px 24px rgba(20,20,10,.06)}
@media (prefers-color-scheme:dark){:root:not([data-theme=light]){--bg:#14161c;--card:#1c1f27;--ink:#e8e9ee;--mute:#9aa1b2;--line:#2c303b;--accent:#fb923c;--accent2:#5eead4;--shadow:0 1px 2px rgba(0,0,0,.4),0 8px 24px rgba(0,0,0,.35)}}
*{box-sizing:border-box}body{margin:0;background:var(--bg);color:var(--ink);font:15px/1.5 -apple-system,BlinkMacSystemFont,"Segoe UI",Inter,Roboto,sans-serif}
main{max-width:1100px;margin:0 auto;padding:28px 16px 64px}
header h1{font-size:26px;margin:0 0 4px;letter-spacing:-.01em}header p{margin:0;color:var(--mute)}
.badge{display:inline-block;padding:2px 10px;border-radius:99px;background:var(--accent);color:#fff;font-size:12px;font-weight:600;letter-spacing:.04em;text-transform:uppercase;margin-right:8px;vertical-align:middle}
.card{background:var(--card);border:1px solid var(--line);border-radius:14px;box-shadow:var(--shadow);padding:18px;margin-top:18px}
.card h2{font-size:13px;letter-spacing:.08em;text-transform:uppercase;color:var(--mute);margin:0 0 12px;font-weight:650}
.stats{display:grid;grid-template-columns:repeat(auto-fit,minmax(150px,1fr));gap:10px}
.stat{border:1px solid var(--line);border-radius:10px;padding:10px 12px}.stat b{display:block;font-size:17px;font-variant-numeric:tabular-nums;word-break:break-word}.stat span{font-size:12px;color:var(--mute)}
.fig{display:grid;grid-template-columns:1fr;gap:12px}
.tabs{display:flex;flex-wrap:wrap;gap:6px}.tabs button{border:1px solid var(--line);background:transparent;color:var(--ink);padding:6px 12px;border-radius:8px;font:inherit;font-size:13px;cursor:pointer}
.tabs button[aria-pressed=true]{background:var(--ink);color:var(--bg);border-color:var(--ink)}
.plot{position:relative;background:color-mix(in srgb,var(--bg) 60%,var(--card));border:1px solid var(--line);border-radius:10px;overflow:hidden}
.plot svg{display:block;width:100%;height:auto;max-height:560px}
.tip{position:absolute;pointer-events:none;background:var(--ink);color:var(--bg);font-size:12px;padding:3px 8px;border-radius:6px;transform:translate(10px,10px);white-space:nowrap;display:none}
.bar{display:flex;align-items:center;gap:10px;font-size:12px;color:var(--mute);font-variant-numeric:tabular-nums}.bar i{flex:1;height:10px;border-radius:5px;border:1px solid var(--line)}
.ctl{display:flex;flex-wrap:wrap;gap:16px;align-items:center;font-size:13px;color:var(--mute)}.ctl input[type=range]{accent-color:var(--accent);width:160px}
table{border-collapse:collapse;width:100%;font-variant-numeric:tabular-nums;font-size:14px}th,td{padding:6px 10px;border-bottom:1px solid var(--line);text-align:right}th:first-child,td:first-child{text-align:left}th{color:var(--mute);font-weight:600;font-size:12px;text-transform:uppercase;letter-spacing:.05em}
.two{display:grid;grid-template-columns:repeat(auto-fit,minmax(300px,1fr));gap:14px}.two figure{margin:0}.two figcaption{font-size:12px;color:var(--mute);margin-top:4px}
.warn{border-left:4px solid var(--accent);padding:8px 12px;background:color-mix(in srgb,var(--accent) 10%,var(--card));border-radius:6px;margin-top:8px}
.chart text{fill:var(--mute);font-size:11px}.chart .ax{stroke:var(--line)}.chart .ln{stroke:var(--accent2);fill:none;stroke-width:2}.chart .pt{fill:var(--accent2)}.chart .tg{stroke:var(--accent);stroke-dasharray:4 4}
@media (max-width:560px){main{padding:16px 12px 48px}header h1{font-size:21px}}
</style>`

const reportBody = `<main>
<header><h1 id="title"></h1><p><span class="badge" id="badge"></span><span id="sub"></span></p></header>
<div id="warnings"></div>
<section class="card"><h2>Solution</h2><div class="fig">
<div class="tabs" id="tabs" role="group" aria-label="field"></div>
<div class="plot" id="plot"><svg id="svg" role="img" aria-label="field plot"></svg><div class="tip" id="tip"></div></div>
<div class="bar"><span id="lo"></span><i id="cbar"></i><span id="hi"></span></div>
<div class="ctl" id="ctl"></div></div></section>
<section class="card" id="adaptCard" hidden><h2>Adaptive refinement</h2><div id="chart"></div><div class="two" id="meshes"></div><div style="overflow-x:auto"><table id="ptable"></table></div></section>
<section class="card"><h2>Run statistics</h2><div class="stats" id="stats"></div></section>
</main>`

const reportScript = `
(function(){
var D=JSON.parse(document.getElementById('data').textContent);
var NS='http://www.w3.org/2000/svg';
var STOPS=[[68,1,84],[71,44,122],[59,81,139],[44,113,142],[33,144,141],[39,173,129],[92,200,99],[170,220,50],[253,231,37]];
function cmap(t){t=Math.max(0,Math.min(1,t));var x=t*(STOPS.length-1),i=Math.min(STOPS.length-2,Math.floor(x)),f=x-i,a=STOPS[i],b=STOPS[i+1];
return 'rgb('+Math.round(a[0]+(b[0]-a[0])*f)+','+Math.round(a[1]+(b[1]-a[1])*f)+','+Math.round(a[2]+(b[2]-a[2])*f)+')';}
function fmt(v){if(v===0)return '0';var a=Math.abs(v);return (a>=1e5||a<1e-3)?v.toExponential(3):(+v.toPrecision(5)).toString();}
function el(n,a,p){var e=document.createElementNS(NS,n);for(var k in a)e.setAttribute(k,a[k]);if(p)p.appendChild(e);return e;}
document.getElementById('title').textContent=D.name;
document.getElementById('badge').textContent=D.physics;
document.getElementById('sub').textContent=D.mesh.nodes.length+' nodes · '+D.mesh.tris.length+' triangles';
var W=document.getElementById('warnings');(D.warnings||[]).forEach(function(w){var d=document.createElement('div');d.className='warn';d.textContent='⚠ '+w;W.appendChild(d);});
var views=D.views.slice();
var transient=D.frames&&D.frames.length>0;
if(transient){views=[{id:'T',label:'Temperature',values:null,min:D.frameMin,max:D.frameMax}];}
var cur=0,frame=0,showMesh=false,def=0,ptsCache=null;
var svg=document.getElementById('svg'),tip=document.getElementById('tip');
var lo=D.mesh.nodes.reduce(function(a,p){return[Math.min(a[0],p[0]),Math.min(a[1],p[1]),Math.max(a[2],p[0]),Math.max(a[3],p[1])]},[1e300,1e300,-1e300,-1e300]);
var pad=0.04*D.extent, defScale=function(){return D.disp&&D.dispMax>0?def*0.12*D.extent/D.dispMax:0;};
function pos(i){var p=D.mesh.nodes[i],s=defScale();if(s&&D.disp)return[p[0]+s*D.disp[2*i],p[1]+s*D.disp[2*i+1]];return[p[0],p[1]];}
function values(){var v=views[cur];return transient?D.frames[frame].values:v.values;}
function render(){
 var v=views[cur],vals=values(),P=[],i;
 for(i=0;i<D.mesh.nodes.length;i++)P.push(pos(i));
 var s=defScale(),x0=lo[0]-pad,x1=lo[2]+pad,y0=lo[1]-pad,y1=lo[3]+pad;
 if(s){x0-=s*D.dispMax;x1+=s*D.dispMax;y0-=s*D.dispMax;y1+=s*D.dispMax;}
 svg.setAttribute('viewBox',x0+' '+(-y1)+' '+(x1-x0)+' '+(y1-y0));
 while(svg.firstChild)svg.removeChild(svg.firstChild);
 var g=el('g',{},svg),range=(v.max-v.min)||1;
 var sw=D.extent/900;
 D.mesh.tris.forEach(function(t){
  var m=(vals[t[0]]+vals[t[1]]+vals[t[2]])/3,c=cmap((m-v.min)/range);
  var pts=t.map(function(k){return P[k][0]+','+(-P[k][1]);}).join(' ');
  var p=el('polygon',{points:pts,fill:c,stroke:showMesh?'rgba(0,0,0,.35)':c,'stroke-width':showMesh?sw*0.6:sw*0.8,'stroke-linejoin':'round'},g);
 });
 document.getElementById('lo').textContent=fmt(v.min);document.getElementById('hi').textContent=fmt(v.max);
 document.getElementById('cbar').style.background='linear-gradient(90deg,'+STOPS.map(function(c){return 'rgb('+c.join(',')+')';}).join(',')+')';
 ptsCache=P;
}
var tabs=document.getElementById('tabs');
function buildTabs(){tabs.innerHTML='';if(views.length<2&&!transient){tabs.style.display='none';return;}
 views.forEach(function(v,i){var b=document.createElement('button');b.textContent=v.label;b.setAttribute('aria-pressed',i===cur);b.onclick=function(){cur=i;buildTabs();render();};tabs.appendChild(b);});
 if(transient&&views.length<2){tabs.style.display='none';}}
buildTabs();
var ctl=document.getElementById('ctl');
function addCheck(label,fn){var l=document.createElement('label');var c=document.createElement('input');c.type='checkbox';c.onchange=function(){fn(c.checked);render();};l.appendChild(c);l.appendChild(document.createTextNode(' '+label));ctl.appendChild(l);}
function addRange(label,min,max,step,val,fn,out){var l=document.createElement('label');l.appendChild(document.createTextNode(label+' '));var r=document.createElement('input');r.type='range';r.min=min;r.max=max;r.step=step;r.value=val;var o=document.createElement('span');o.textContent=out(val);r.oninput=function(){fn(+r.value);o.textContent=out(+r.value);render();};l.appendChild(r);l.appendChild(document.createTextNode(' '));l.appendChild(o);ctl.appendChild(l);}
addCheck('show mesh',function(c){showMesh=c;});
if(D.disp)addRange('deformation ×',0,1,0.01,0,function(x){def=x;},function(x){return x===0?'off':(x*12).toFixed(0)+'% of size at max';});
if(transient)addRange('time',0,D.frames.length-1,1,0,function(x){frame=x;},function(x){return 't = '+fmt(D.frames[x].time);});
svg.addEventListener('mousemove',function(ev){
 var r=svg.getBoundingClientRect(),vb=svg.viewBox.baseVal;
 var mx=vb.x+(ev.clientX-r.left)/r.width*vb.width,my=-(vb.y+(ev.clientY-r.top)/r.height*vb.height);
 var vals=values(),P=ptsCache,found=null;
 for(var k=0;k<D.mesh.tris.length;k++){var t=D.mesh.tris[k],a=P[t[0]],b=P[t[1]],c=P[t[2]];
  var d=(b[1]-c[1])*(a[0]-c[0])+(c[0]-b[0])*(a[1]-c[1]);if(!d)continue;
  var l1=((b[1]-c[1])*(mx-c[0])+(c[0]-b[0])*(my-c[1]))/d,l2=((c[1]-a[1])*(mx-c[0])+(a[0]-c[0])*(my-c[1]))/d,l3=1-l1-l2;
  if(l1>=-1e-9&&l2>=-1e-9&&l3>=-1e-9){found=l1*vals[t[0]]+l2*vals[t[1]]+l3*vals[t[2]];break;}}
 var pr=document.getElementById('plot').getBoundingClientRect();
 if(found===null){tip.style.display='none';return;}
 tip.style.display='block';tip.textContent=views[cur].label+' = '+fmt(found)+'   (x='+fmt(mx)+', y='+fmt(my)+')';
 tip.style.left=(ev.clientX-pr.left)+'px';tip.style.top=(ev.clientY-pr.top)+'px';});
svg.addEventListener('mouseleave',function(){tip.style.display='none';});
render();
// stats
var S=document.getElementById('stats');D.stats.forEach(function(s){var d=document.createElement('div');d.className='stat';var b=document.createElement('b');b.textContent=s[1];var sp=document.createElement('span');sp.textContent=s[0];d.appendChild(b);d.appendChild(sp);S.appendChild(d);});
// adaptive
if(D.passes&&D.passes.length>1){
 document.getElementById('adaptCard').hidden=false;
 var Wd=720,H=240,m={l:52,r:16,t:12,b:34};
 var xs=D.passes.map(function(p){return Math.log10(p.nodes);}),ys=D.passes.map(function(p){return Math.log10(Math.max(p.err,1e-6));});
 var tg=Math.log10(D.tol);
 var xa=Math.min.apply(null,xs),xb=Math.max.apply(null,xs),ya=Math.min(Math.min.apply(null,ys),tg)-0.1,yb=Math.max.apply(null,ys)+0.1;
 function X(v){return m.l+(v-xa)/((xb-xa)||1)*(Wd-m.l-m.r);}function Y(v){return m.t+(1-(v-ya)/(yb-ya))*(H-m.t-m.b);}
 var c=document.createElementNS(NS,'svg');c.setAttribute('viewBox','0 0 '+Wd+' '+H);c.setAttribute('class','chart');c.style.width='100%';
 el('line',{x1:m.l,x2:Wd-m.r,y1:H-m.b,y2:H-m.b,class:'ax'},c);el('line',{x1:m.l,x2:m.l,y1:m.t,y2:H-m.b,class:'ax'},c);
 el('line',{x1:m.l,x2:Wd-m.r,y1:Y(tg),y2:Y(tg),class:'tg'},c);
 var tt=el('text',{x:Wd-m.r,y:Y(tg)-4,'text-anchor':'end'},c);tt.textContent='target '+(D.tol*100).toFixed(2)+'%';
 var pts=D.passes.map(function(p,i){return X(xs[i])+','+Y(ys[i]);}).join(' ');el('polyline',{points:pts,class:'ln'},c);
 D.passes.forEach(function(p,i){el('circle',{cx:X(xs[i]),cy:Y(ys[i]),r:4,class:'pt'},c);var t=el('text',{x:X(xs[i]),y:Y(ys[i])-9,'text-anchor':'middle'},c);t.textContent=(p.err*100).toFixed(2)+'%';});
 var xl=el('text',{x:(m.l+Wd-m.r)/2,y:H-6,'text-anchor':'middle'},c);xl.textContent='nodes (log scale)';
 var yl=el('text',{x:12,y:(m.t+H-m.b)/2,'text-anchor':'middle',transform:'rotate(-90 12 '+(m.t+H-m.b)/2+')'},c);yl.textContent='ZZ error (log)';
 document.getElementById('chart').appendChild(c);
 var M=document.getElementById('meshes');
 function wire(mesh,cap){var f=document.createElement('figure');var s=document.createElementNS(NS,'svg');
  var xs2=mesh.nodes.map(function(p){return p[0];}),ys2=mesh.nodes.map(function(p){return p[1];});
  var a=Math.min.apply(null,xs2),b=Math.max.apply(null,xs2),c2=Math.min.apply(null,ys2),d=Math.max.apply(null,ys2),pd=0.02*Math.max(b-a,d-c2);
  s.setAttribute('viewBox',(a-pd)+' '+(-(d+pd))+' '+(b-a+2*pd)+' '+(d-c2+2*pd));s.style.width='100%';s.style.maxHeight='320px';
  var g=el('g',{fill:'none',stroke:'currentColor','stroke-width':(b-a)/1200,opacity:.65},s);
  mesh.tris.forEach(function(t){el('polygon',{points:t.map(function(k){return mesh.nodes[k][0]+','+(-mesh.nodes[k][1]);}).join(' ')},g);});
  f.appendChild(s);var fc=document.createElement('figcaption');fc.textContent=cap;f.appendChild(fc);M.appendChild(f);}
 if(D.first)wire(D.first,'initial mesh — '+D.first.nodes.length+' nodes');
 wire(D.mesh,'final mesh — '+D.mesh.nodes.length+' nodes');
 var T=document.getElementById('ptable');T.innerHTML='<tr><th>pass</th><th>nodes</th><th>elements</th><th>ZZ error</th></tr>';
 D.passes.forEach(function(p,i){var r=T.insertRow();[i,p.nodes,p.elements,(p.err*100).toFixed(3)+'%'].forEach(function(x){r.insertCell().textContent=x;});});
}
})();
`
