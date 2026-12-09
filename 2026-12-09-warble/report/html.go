// Package report renders Warble's self-contained HTML reports: per-frame
// link diagnostics (constellation, channel response, per-carrier SNR) and
// sweep results (FER / BER waterfall curves). Charts are inline SVG with a
// tiny hover-tooltip script; no external resources.
package report

import (
	"fmt"
	"html"
	"math"
	"strings"
)

// Series colours: the reference categorical palette, fixed order, one slot
// per profile (light / dark steps defined as CSS tokens).
var seriesVar = []string{"--s1", "--s2", "--s3", "--s4", "--s5"}

const css = `
:root{color-scheme:light;--bg:#f6f5f2;--surface:#ffffff;--ink:#191919;--ink2:#5e5e5e;--line:#e4e2dc;--grid:#ecebe6;
--accent:#257de0;--s1:#257de0;--s2:#f47230;--s3:#00b894;--s4:#f2a600;--s5:#ee7fac;--bad:#d03b3b;--good:#0b8a3e;--tip:#191919;--tipink:#fff}
@media (prefers-color-scheme:dark){:root:not([data-theme="light"]){color-scheme:dark;--bg:#121212;--surface:#1c1c1c;--ink:#efefef;--ink2:#a3a3a3;--line:#303030;--grid:#2a2a2a;
--accent:#338ced;--s1:#338ced;--s2:#e76624;--s3:#00a888;--s4:#d28e05;--s5:#e24d8b;--bad:#eb6263;--good:#2fbf5f;--tip:#efefef;--tipink:#121212}}
:root[data-theme="dark"]{color-scheme:dark;--bg:#121212;--surface:#1c1c1c;--ink:#efefef;--ink2:#a3a3a3;--line:#303030;--grid:#2a2a2a;
--accent:#338ced;--s1:#338ced;--s2:#e76624;--s3:#00a888;--s4:#d28e05;--s5:#e24d8b;--bad:#eb6263;--good:#2fbf5f;--tip:#efefef;--tipink:#121212}
*{box-sizing:border-box}
body{margin:0;background:var(--bg);color:var(--ink);font:15px/1.5 ui-sans-serif,system-ui,-apple-system,"Segoe UI",sans-serif}
main{max-width:1080px;margin:0 auto;padding:28px 16px 64px}
header{display:flex;justify-content:space-between;align-items:flex-start;gap:16px;margin-bottom:20px}
h1{font-size:26px;margin:0;letter-spacing:-.02em}
h1 small{display:block;font-size:14px;font-weight:400;color:var(--ink2);letter-spacing:0;margin-top:4px}
h2{font-size:17px;margin:0 0 4px}
.sub{color:var(--ink2);font-size:13px;margin:0 0 12px}
button.theme{border:1px solid var(--line);background:var(--surface);color:var(--ink);border-radius:8px;padding:6px 10px;font:inherit;font-size:13px;cursor:pointer}
.card{background:var(--surface);border:1px solid var(--line);border-radius:14px;padding:18px;margin:16px 0}
.tiles{display:grid;grid-template-columns:repeat(auto-fit,minmax(140px,1fr));gap:12px}
.tile{background:var(--surface);border:1px solid var(--line);border-radius:12px;padding:12px 14px}
.tile b{display:block;font-size:24px;font-variant-numeric:tabular-nums;letter-spacing:-.01em}
.tile span{color:var(--ink2);font-size:12px}
.grid2{display:grid;grid-template-columns:1fr 1fr;gap:16px}
@media (max-width:760px){.grid2{grid-template-columns:1fr}}
svg{display:block;width:100%;height:auto;overflow:visible}
svg text{fill:var(--ink2);font-size:11px;font-family:inherit}
.ax{stroke:var(--line)}.gr{stroke:var(--grid)}
.pill{display:inline-block;padding:1px 8px;border-radius:99px;font-size:12px;border:1px solid var(--line)}
.ok{color:var(--good)}.fail{color:var(--bad)}
table{border-collapse:collapse;width:100%;font-size:13px;font-variant-numeric:tabular-nums}
th,td{text-align:right;padding:5px 8px;border-bottom:1px solid var(--line)}
th:first-child,td:first-child{text-align:left}
th{color:var(--ink2);font-weight:500}
details{margin-top:10px}summary{cursor:pointer;color:var(--ink2);font-size:13px}
.legend{display:flex;flex-wrap:wrap;gap:14px;font-size:13px;margin:4px 0 8px}
.legend i{display:inline-block;width:14px;height:3px;border-radius:2px;vertical-align:middle;margin-right:6px}
.tablewrap{overflow-x:auto}
#tip{position:fixed;pointer-events:none;background:var(--tip);color:var(--tipink);font-size:12px;padding:5px 8px;border-radius:6px;opacity:0;transition:opacity .08s;white-space:pre;z-index:9}
footer{color:var(--ink2);font-size:12px;margin-top:28px}
`

const js = `<div id="tip"></div><script>
(function(){var t=document.getElementById('tip');
document.addEventListener('mousemove',function(e){var el=e.target.closest('[data-tip]');
if(!el){t.style.opacity=0;return}t.textContent=el.getAttribute('data-tip');t.style.opacity=1;
var x=e.clientX+14,y=e.clientY+14;if(x+t.offsetWidth>innerWidth-8)x=e.clientX-t.offsetWidth-14;t.style.left=x+'px';t.style.top=y+'px'});
var b=document.querySelector('button.theme');if(b)b.onclick=function(){var r=document.documentElement,
d=r.getAttribute('data-theme')||(matchMedia('(prefers-color-scheme: dark)').matches?'dark':'light');
r.setAttribute('data-theme',d==='dark'?'light':'dark')}})();
</script>`

func page(title, subtitle, body string) string {
	var b strings.Builder
	b.WriteString("<!doctype html><html lang=\"en\"><head><meta charset=\"utf-8\"><meta name=\"viewport\" content=\"width=device-width,initial-scale=1\">")
	fmt.Fprintf(&b, "<title>%s</title><style>%s</style></head><body><main>", esc(title), css)
	fmt.Fprintf(&b, "<header><h1>%s<small>%s</small></h1><button class=\"theme\" type=\"button\">Theme</button></header>", esc(title), esc(subtitle))
	b.WriteString(body)
	b.WriteString("<footer>Generated by Warble — acoustic OFDM data modem. Self-contained; no external resources.</footer></main>")
	b.WriteString(js)
	b.WriteString("</body></html>\n")
	return b.String()
}

func esc(s string) string { return html.EscapeString(s) }

func tile(value, label string) string {
	return fmt.Sprintf(`<div class="tile"><b>%s</b><span>%s</span></div>`, esc(value), esc(label))
}

// axis helpers -------------------------------------------------------------

type frame struct {
	w, h, l, r, t, b float64
	x0, x1, y0, y1   float64
	logY             bool
}

func (f frame) px(x float64) float64 { return f.l + (x-f.x0)/(f.x1-f.x0)*(f.w-f.l-f.r) }
func (f frame) py(y float64) float64 {
	if f.logY {
		y = math.Log10(math.Max(y, math.Pow(10, f.y0)))
	}
	v := f.h - f.b - (y-f.y0)/(f.y1-f.y0)*(f.h-f.t-f.b)
	return v
}

func niceTicks(lo, hi float64, n int) []float64 {
	span := hi - lo
	if span <= 0 {
		return []float64{lo}
	}
	raw := span / float64(n)
	mag := math.Pow(10, math.Floor(math.Log10(raw)))
	step := mag
	for _, m := range []float64{1, 2, 2.5, 5, 10} {
		if m*mag >= raw {
			step = m * mag
			break
		}
	}
	var out []float64
	for v := math.Ceil(lo/step) * step; v <= hi+1e-9; v += step {
		out = append(out, v)
	}
	return out
}

func fmtNum(v float64) string {
	if math.Abs(v-math.Round(v)) < 1e-9 {
		return fmt.Sprintf("%.0f", v)
	}
	return fmt.Sprintf("%.1f", v)
}

func (f frame) axes(b *strings.Builder, xlabel, ylabel string, xt, yt []float64, ylab func(float64) string) {
	for _, y := range yt {
		py := f.py(y)
		if f.logY {
			py = f.h - f.b - (y-f.y0)/(f.y1-f.y0)*(f.h-f.t-f.b)
		}
		fmt.Fprintf(b, `<line class="gr" x1="%.1f" x2="%.1f" y1="%.1f" y2="%.1f"/>`, f.l, f.w-f.r, py, py)
		fmt.Fprintf(b, `<text x="%.1f" y="%.1f" text-anchor="end" dominant-baseline="middle">%s</text>`, f.l-6, py, esc(ylab(y)))
	}
	for _, x := range xt {
		px := f.px(x)
		fmt.Fprintf(b, `<text x="%.1f" y="%.1f" text-anchor="middle">%s</text>`, px, f.h-f.b+16, fmtNum(x))
	}
	fmt.Fprintf(b, `<line class="ax" x1="%.1f" x2="%.1f" y1="%.1f" y2="%.1f"/>`, f.l, f.w-f.r, f.h-f.b, f.h-f.b)
	fmt.Fprintf(b, `<text x="%.1f" y="%.1f" text-anchor="middle">%s</text>`, (f.l+f.w-f.r)/2, f.h-4, esc(xlabel))
	fmt.Fprintf(b, `<text x="12" y="%.1f" text-anchor="middle" transform="rotate(-90 12 %.1f)">%s</text>`, (f.t+f.h-f.b)/2, (f.t+f.h-f.b)/2, esc(ylabel))
}

// Series is one named line.
type Series struct {
	Name  string
	Color string // CSS var name, e.g. --s1
	X, Y  []float64
	Tips  []string
}

func legend(ss []Series) string {
	if len(ss) < 2 {
		return ""
	}
	var b strings.Builder
	b.WriteString(`<div class="legend">`)
	for _, s := range ss {
		fmt.Fprintf(&b, `<span><i style="background:var(%s)"></i>%s</span>`, s.Color, esc(s.Name))
	}
	b.WriteString(`</div>`)
	return b.String()
}

// LineChart draws lines with ≥8px markers and per-point hover tooltips.
func LineChart(ss []Series, xlabel, ylabel string, x0, x1, y0, y1 float64, logY bool, ylab func(float64) string) string {
	f := frame{w: 520, h: 300, l: 52, r: 14, t: 10, b: 38, x0: x0, x1: x1, y0: y0, y1: y1, logY: logY}
	var b strings.Builder
	b.WriteString(legend(ss))
	fmt.Fprintf(&b, `<svg viewBox="0 0 %.0f %.0f" role="img" aria-label="%s">`, f.w, f.h, esc(ylabel+" vs "+xlabel))
	var yt []float64
	if logY {
		for e := math.Ceil(y0); e <= y1; e++ {
			yt = append(yt, e)
		}
	} else {
		yt = niceTicks(y0, y1, 5)
	}
	f.axes(&b, xlabel, ylabel, niceTicks(x0, x1, 8), yt, ylab)
	for _, s := range ss {
		var d strings.Builder
		pen := false
		for i := range s.X {
			if logY && s.Y[i] <= 0 {
				pen = false
				continue
			}
			cmd := "L"
			if !pen {
				cmd = "M"
			}
			fmt.Fprintf(&d, "%s%.1f %.1f ", cmd, f.px(s.X[i]), f.py(s.Y[i]))
			pen = true
		}
		fmt.Fprintf(&b, `<path d="%s" fill="none" stroke="var(%s)" stroke-width="2" stroke-linejoin="round" stroke-linecap="round"/>`, d.String(), s.Color)
		dense := len(s.X) > 40 // dense lines: no markers, hover targets only
		for i := range s.X {
			if logY && s.Y[i] <= 0 {
				continue
			}
			cx, cy := f.px(s.X[i]), f.py(s.Y[i])
			if !dense {
				fmt.Fprintf(&b, `<circle cx="%.1f" cy="%.1f" r="4" fill="var(%s)" stroke="var(--surface)" stroke-width="2"/>`, cx, cy, s.Color)
			}
			tip := ""
			if i < len(s.Tips) {
				tip = s.Tips[i]
			}
			fmt.Fprintf(&b, `<circle cx="%.1f" cy="%.1f" r="9" fill="transparent" data-tip="%s"/>`, cx, cy, esc(tip))
		}
	}
	b.WriteString(`</svg>`)
	return b.String()
}
