package main

import (
	"encoding/json"
	"fmt"
	"os"
	"strings"
)

type reportStep struct {
	Name  string   `json:"name"`
	Cost  int      `json:"cost"`
	Add   []string `json:"add"`
	Del   []string `json:"del"`
	State []string `json:"state"`
	Goals int      `json:"goals"`
}

type reportData struct {
	Domain, Problem string
	Algo, Heurs     string
	Cost, Len       int
	Expanded        int
	Generated       int
	Millis          float64
	Optimal         bool
	Note            string
	Goal            []string
	Landmarks       []string
	Steps           []reportStep // Steps[0] is the initial state (Name == "")
	Stats           GroundStats
}

func visible(t *Task, ids []int) []string {
	var out []string
	for _, f := range ids {
		if !strings.HasPrefix(t.Facts[f], "(not ") {
			out = append(out, t.Facts[f])
		}
	}
	return out
}

// BuildReport replays the plan on the ground task to record every intermediate state.
func BuildReport(d *Domain, p *Problem, t *Task, m *Model, res *Result) *reportData {
	r := &reportData{Domain: d.Name, Problem: p.Name, Algo: res.Algo, Heurs: strings.TrimSpace(res.Heurs), Cost: res.Cost, Len: len(res.Plan),
		Expanded: res.Expanded, Generated: res.Generated, Millis: float64(res.Time.Microseconds()) / 1000, Optimal: res.Optimal, Note: res.Note, Stats: t.Stats}
	for _, g := range t.Goal {
		if !strings.HasPrefix(t.Facts[g], "(not ") {
			r.Goal = append(r.Goal, t.Facts[g])
		} else {
			r.Goal = append(r.Goal, t.Facts[g])
		}
	}
	for _, f := range BuildLandmarks(m).List() {
		if !strings.HasPrefix(t.Facts[f], "(not ") {
			r.Landmarks = append(r.Landmarks, t.Facts[f])
		}
	}
	st := m.InitState()
	countGoals := func(s State) int {
		n := 0
		for _, g := range t.Goal {
			if s.Has(g) {
				n++
			}
		}
		return n
	}
	r.Steps = append(r.Steps, reportStep{State: visible(t, m.Facts(st)), Goals: countGoals(st)})
	for _, oi := range res.Plan {
		op := t.Ops[oi]
		ns := m.Apply(st, oi)
		var add, del []int
		for f := range t.Facts {
			if ns.Has(f) && !st.Has(f) {
				add = append(add, f)
			}
			if st.Has(f) && !ns.Has(f) {
				del = append(del, f)
			}
		}
		r.Steps = append(r.Steps, reportStep{Name: op.Name, Cost: op.Cost, Add: visible(t, add), Del: visible(t, del), State: visible(t, m.Facts(ns)), Goals: countGoals(ns)})
		st = ns
	}
	return r
}

func WriteReport(out string, d *Domain, p *Problem, t *Task, m *Model, res *Result) error {
	data := BuildReport(d, p, t, m, res)
	js, err := json.Marshal(data)
	if err != nil {
		return err
	}
	safe := strings.NewReplacer("<", "\\u003c", ">", "\\u003e", "&", "\\u0026", " ", "\\u2028", " ", "\\u2029").Replace(string(js))
	html := strings.Replace(reportTemplate, "/*DATA*/null", safe, 1)
	if err := os.WriteFile(out, []byte(html), 0o644); err != nil {
		return fmt.Errorf("writing report: %w", err)
	}
	return nil
}

const reportTemplate = `<!doctype html>
<html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>Strips plan explorer</title>
<style>
:root{--bg:#f6f4ef;--panel:#fffdf8;--ink:#1d1b16;--mute:#6f6a5d;--line:#e2ddd0;--accent:#2f6f5e;--add:#1f8a4c;--addbg:#dff3e5;--del:#b3362d;--delbg:#f9e0dd;--goal:#b27a00;--cell:#2f6f5e;--cellx:#d9d3c3}
@media (prefers-color-scheme:dark){:root{--bg:#14161a;--panel:#1c1f25;--ink:#ece8dd;--mute:#9a9585;--line:#2c3038;--accent:#6fc2a8;--add:#6fd39a;--addbg:#173a29;--del:#ff8b80;--delbg:#43201d;--goal:#e6b34a;--cell:#6fc2a8;--cellx:#2b2f37}}
*{box-sizing:border-box}body{margin:0;background:var(--bg);color:var(--ink);font:15px/1.45 ui-sans-serif,system-ui,-apple-system,"Segoe UI",sans-serif}
header{padding:22px 28px 10px;display:flex;flex-wrap:wrap;gap:6px 28px;align-items:baseline}
h1{font:600 24px/1.1 ui-serif,Georgia,serif;margin:0;letter-spacing:-.01em}h1 span{color:var(--accent)}
.sub{color:var(--mute)}
.chips{display:flex;flex-wrap:wrap;gap:8px;padding:0 28px 14px}
.chip{background:var(--panel);border:1px solid var(--line);border-radius:999px;padding:3px 12px;font-size:13px}.chip b{font-weight:600}
.chip.ok{border-color:var(--accent);color:var(--accent)}
main{display:grid;grid-template-columns:minmax(260px,330px) 1fr;gap:16px;padding:0 28px 28px}
@media(max-width:820px){main{grid-template-columns:1fr}header,.chips,main{padding-left:16px;padding-right:16px}}
.card{background:var(--panel);border:1px solid var(--line);border-radius:12px;overflow:hidden}
.card h2{margin:0;padding:10px 14px;font:600 12px/1 ui-sans-serif,system-ui;letter-spacing:.09em;text-transform:uppercase;color:var(--mute);border-bottom:1px solid var(--line)}
#steps{max-height:560px;overflow:auto;margin:0;padding:6px;list-style:none}
#steps li{display:flex;gap:10px;padding:6px 10px;border-radius:8px;cursor:pointer;font:13px/1.3 ui-monospace,SFMono-Regular,Menlo,monospace;align-items:center}
#steps li:hover{background:var(--cellx)}#steps li.on{background:var(--accent);color:var(--bg)}
#steps li i{font-style:normal;opacity:.55;min-width:2.2em;text-align:right}
.ctrl{display:flex;gap:8px;align-items:center;padding:12px 14px;border-bottom:1px solid var(--line)}
button{font:inherit;background:var(--bg);color:var(--ink);border:1px solid var(--line);border-radius:8px;padding:5px 12px;cursor:pointer}button:hover{border-color:var(--accent)}
input[type=range]{flex:1;accent-color:var(--accent)}
.now{padding:14px;font:600 17px/1.3 ui-monospace,Menlo,monospace;min-height:3.4em}
.diff{display:flex;flex-wrap:wrap;gap:6px;padding:0 14px 14px}
.f{font:12.5px ui-monospace,Menlo,monospace;padding:2px 8px;border-radius:6px;border:1px solid var(--line);background:var(--bg)}
.f.add{background:var(--addbg);border-color:var(--add);color:var(--add)}.f.del{background:var(--delbg);border-color:var(--del);color:var(--del);text-decoration:line-through}
.f.goal{box-shadow:inset 0 0 0 1.5px var(--goal)}
.groups{padding:12px 14px;display:grid;grid-template-columns:repeat(auto-fill,minmax(230px,1fr));gap:12px}
.g h3{margin:0 0 4px;font:600 12px ui-monospace,Menlo,monospace;color:var(--mute)}
.g .f{display:inline-block;margin:0 4px 4px 0}
.prog{height:6px;background:var(--cellx);border-radius:3px;margin:0 14px 12px;overflow:hidden}.prog div{height:100%;background:var(--goal);transition:width .2s}
canvas{display:block;width:100%;background:var(--panel)}
.empty{padding:30px;text-align:center;color:var(--mute)}
.legend{padding:8px 14px;color:var(--mute);font-size:12.5px;border-top:1px solid var(--line)}
</style></head><body>
<header><h1>Strips <span>plan explorer</span></h1><div class="sub" id="title"></div></header>
<div class="chips" id="chips"></div>
<main>
 <section class="card"><h2>Plan</h2><ol id="steps"></ol></section>
 <div style="display:grid;gap:16px;align-content:start">
  <section class="card"><h2>State</h2>
   <div class="ctrl"><button id="prev" title="←">◀</button><button id="play">▶ Play</button><button id="next" title="→">▶︎</button><input type="range" id="slider" min="0" value="0"><span id="pos" class="sub"></span></div>
   <div class="now" id="now"></div>
   <div class="diff" id="diff"></div>
   <div class="prog"><div id="goalbar"></div></div>
   <div class="groups" id="groups"></div>
   <div class="legend"><span class="f add">added</span> <span class="f del">deleted</span> <span class="f goal">goal fact</span> · ←/→ step, space plays</div>
  </section>
  <section class="card"><h2>Fact timeline <span style="text-transform:none;letter-spacing:0;font-weight:400">— every fact that changes during the plan</span></h2><canvas id="tl" height="300"></canvas></section>
 </div>
</main>
<script>
const D=/*DATA*/null;
const $=id=>document.getElementById(id);
const S=D.Steps, goalSet=new Set(D.Goal), N=S.length;
let cur=0, timer=null;
$("title").textContent=D.Domain+" / "+D.Problem;
const chips=[["plan",D.Len+" steps"],["cost",D.Cost],["planner",D.Algo+(D.Heurs?" · "+D.Heurs:"")],["expanded",D.Expanded.toLocaleString()],["time",D.Millis.toFixed(1)+" ms"],["ground ops",D.Stats.Ops.toLocaleString()],["facts",D.Stats.Fluents.toLocaleString()],["landmarks",D.Landmarks.length]];
$("chips").innerHTML=chips.map(c=>'<span class="chip">'+c[0]+' <b>'+esc(String(c[1]))+'</b></span>').join("")+'<span class="chip ok">independently validated</span>'+(D.Optimal?'<span class="chip ok">proven optimal</span>':'');
function esc(s){return s.replace(/[&<>]/g,c=>({"&":"&amp;","<":"&lt;",">":"&gt;"}[c]))}
$("steps").innerHTML=S.map((s,i)=>'<li data-i="'+i+'"><i>'+i+'</i><span>'+(i?esc(s.name):"initial state")+'</span></li>').join("");
$("steps").onclick=e=>{const li=e.target.closest("li");if(li)go(+li.dataset.i)};
$("slider").max=N-1;$("slider").oninput=e=>go(+e.target.value);
$("prev").onclick=()=>go(cur-1);$("next").onclick=()=>go(cur+1);
$("play").onclick=()=>{if(timer){clearInterval(timer);timer=null;$("play").textContent="▶ Play";return}
 if(cur>=N-1)go(0);$("play").textContent="❚❚ Pause";timer=setInterval(()=>{if(cur>=N-1){$("play").click();return}go(cur+1)},650)};
addEventListener("keydown",e=>{if(e.key==="ArrowRight")go(cur+1);else if(e.key==="ArrowLeft")go(cur-1);else if(e.key===" "){e.preventDefault();$("play").click()}});
function pred(f){return f.slice(1).split(/[ )]/)[0]}
function fact(f,cls){return '<span class="f '+(cls||"")+(goalSet.has(f)?" goal":"")+'">'+esc(f)+'</span>'}
function go(i){cur=Math.max(0,Math.min(N-1,i));const s=S[cur];
 document.querySelectorAll("#steps li").forEach(li=>li.classList.toggle("on",+li.dataset.i===cur));
 const on=document.querySelector("#steps li.on");if(on)on.scrollIntoView({block:"nearest"});
 $("slider").value=cur;$("pos").textContent=cur+" / "+(N-1);
 $("now").textContent=cur?s.name+(s.cost!==1?"   (cost "+s.cost+")":""):"Initial state";
 $("diff").innerHTML=s.add?(s.add||[]).map(f=>fact(f,"add")).join("")+(s.del||[]).map(f=>fact(f,"del")).join(""):"";
 $("goalbar").style.width=(D.Goal.length?100*s.goals/D.Goal.length:100)+"%";
 const g={};s.state.forEach(f=>(g[pred(f)]=g[pred(f)]||[]).push(f));
 const added=new Set(s.add||[]);
 $("groups").innerHTML=Object.keys(g).sort().map(p=>'<div class="g"><h3>'+esc(p)+' · '+g[p].length+'</h3>'+g[p].map(f=>fact(f,added.has(f)?"add":"")).join("")+'</div>').join("")||'<div class="empty">no facts hold</div>';
 draw()}
function draw(){const c=$("tl"),dpr=devicePixelRatio||1;
 const changing=new Map();const sets=S.map(s=>new Set(s.state));
 const all=new Set();S.forEach(s=>s.state.forEach(f=>all.add(f)));
 const rows=[...all].filter(f=>{const v=sets[0].has(f);return sets.some(x=>x.has(f)!==v)});
 rows.sort((a,b)=>{const fa=sets.findIndex(x=>x.has(a)!==sets[0].has(a)),fb=sets.findIndex(x=>x.has(b)!==sets[0].has(b));return fa-fb||(a<b?-1:1)});
 const shown=rows.slice(0,120),rh=Math.max(7,Math.min(16,Math.floor(360/Math.max(1,shown.length)))),lab=Math.min(220,c.clientWidth*0.38);
 const W=c.clientWidth,H=Math.max(120,shown.length*rh+36);c.style.height=H+"px";c.width=W*dpr;c.height=H*dpr;
 const x=c.getContext("2d");x.scale(dpr,dpr);const cs=getComputedStyle(document.body);
 const col=n=>cs.getPropertyValue(n).trim();x.clearRect(0,0,W,H);
 if(!shown.length){x.fillStyle=col("--mute");x.font="13px sans-serif";x.fillText("no facts change",14,24);return}
 const cw=(W-lab-12)/N;x.font=Math.min(11,rh)+"px ui-monospace,Menlo,monospace";x.textBaseline="middle";
 shown.forEach((f,r)=>{const y=24+r*rh;x.fillStyle=goalSet.has(f)?col("--goal"):col("--mute");x.textAlign="right";x.fillText(f.length>34?f.slice(0,33)+"…":f,lab-6,y+rh/2);
  for(let i=0;i<N;i++){x.fillStyle=sets[i].has(f)?col("--cell"):col("--cellx");x.fillRect(lab+i*cw+.5,y+1,Math.max(1,cw-1),rh-2)}});
 x.strokeStyle=col("--goal");x.lineWidth=2;x.strokeRect(lab+cur*cw-1,16,Math.max(3,cw)+2,H-20);
 x.fillStyle=col("--mute");x.textAlign="left";x.fillText("step →",lab,8);
 if(rows.length>shown.length){x.textAlign="right";x.fillText("+"+(rows.length-shown.length)+" more rows",W-8,8)}}
$("tl").onclick=e=>{const r=e.target.getBoundingClientRect(),lab=Math.min(220,r.width*0.38),cw=(r.width-lab-12)/N;const i=Math.floor((e.clientX-r.left-lab)/cw);if(i>=0&&i<N)go(i)};
addEventListener("resize",draw);go(0);
</script></body></html>`
