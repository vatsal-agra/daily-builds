"""SVG engraving of four-part (or one/two-part) music on a grand staff.

All glyphs (clefs, accidentals, fermatas, braces) are drawn as SVG paths, so the
score looks the same in any browser regardless of installed music fonts.
Features: system wrapping, key and time signatures, accidentals with
measure-scoped memory per staff, ledger lines, stem direction per voice, second
and unison handling between voices that share a staff, dotted rhythms, fermatas,
Roman-numeral analysis with stacked figures, and red violation markers keyed to
a numbered legend.
"""
from __future__ import annotations

from fractions import Fraction
from html import escape

from .notation import Piece
from .theory import Pitch

SP = 10                       # staff space in px
TREBLE_REF, BASS_REF = 30, 18  # diatonic step of each staff's bottom line (E4, G2)
SHARP_POS = {"treble": [38, 35, 39, 36, 33, 37, 34], "bass": [24, 21, 25, 22, 19, 23, 20]}
FLAT_POS = {"treble": [34, 37, 33, 36, 32, 35, 31], "bass": [20, 23, 19, 22, 18, 21, 17]}
WIDTH = {Fraction(4): 74, Fraction(3): 60, Fraction(2): 50, Fraction(3, 2): 42,
         Fraction(1): 36, Fraction(1, 2): 30}
INK, RED, MUTED = "var(--ink, #1d1b18)", "var(--bad, #c0392b)", "var(--muted, #8a8378)"

TREBLE_CLEF = ("M15.5,47.5 C15.5,53 9,53.5 8.5,49 C8,45 13,44 14,47.5 L9.2,-10 C8.6,-18 16.5,-24 18,-15 "
               "C19.5,-6 8,2 5,10 C1,19 3,32 13.5,33.5 C22,34.5 26,27 23,21.5 C20,16 11,17 10.5,24 "
               "C10.2,28 13.5,30 15.5,29.5")
BASS_CLEF = "M4,10 C3,1 21,-3 23,9 C25,22 13,33 3,40"


def _note_y(step: int, top: float, clef: str) -> float:
    ref = TREBLE_REF if clef == "treble" else BASS_REF
    return top + 4 * SP - (step - ref) * SP / 2


def _sharp(x: float, y: float, color: str) -> str:
    return (f'<g stroke="{color}" fill="none"><path d="M{x - 2},{y - 9} v18 M{x + 2},{y - 10} v18" stroke-width="1"/>'
            f'<path d="M{x - 4.5},{y - 2} l9,-2.6 M{x - 4.5},{y + 4} l9,-2.6" stroke-width="2.6"/></g>')


def _flat(x: float, y: float, color: str) -> str:
    return (f'<path d="M{x - 3},{y - 12} V{y + 4} C{x + 1},{y + 1} {x + 6},{y - 3} {x + 3},{y - 5} '
            f'C{x + 1},{y - 6.5} {x - 1.5},{y - 4} {x - 3},{y - 1.5}" stroke="{color}" stroke-width="1.4" fill="none"/>')


def _natural(x: float, y: float, color: str) -> str:
    return (f'<g stroke="{color}" fill="none"><path d="M{x - 2.5},{y - 10} v13 M{x + 2.5},{y - 3} v13" stroke-width="1"/>'
            f'<path d="M{x - 2.5},{y - 1} l5,-1.6 M{x - 2.5},{y + 4} l5,-1.6" stroke-width="2.4"/></g>')


def _accidental(alter: int, x: float, y: float, color: str) -> str:
    if alter == 0:
        return _natural(x, y, color)
    if alter > 0:
        return "".join(_sharp(x - 9 * k, y, color) for k in range(alter))
    return "".join(_flat(x - 8 * k, y, color) for k in range(-alter))


def _fermata(x: float, y: float, up: bool = True) -> str:
    s = 1 if up else -1
    return (f'<path d="M{x - 8},{y} C{x - 8},{y - s * 10} {x + 8},{y - s * 10} {x + 8},{y}" '
            f'stroke="{INK}" stroke-width="1.8" fill="none"/><circle cx="{x}" cy="{y - s * 2}" r="1.7" fill="{INK}"/>')


_CHAR_W = {"I": 5.6, "V": 10.5, "i": 4.4, "v": 7.6}


def _glyph_w(text: str) -> float:
    """Approximate advance width of Roman-numeral text at 15px Georgia."""
    return sum(_CHAR_W.get(c, 8.0) for c in text) + 1.0


def _roman_svg(label: str, x: float, y: float, color: str) -> str:
    """Render 'V65/V' as V with stacked 6 over 5, then /V."""
    import re
    m = re.match(r"^([ivIV]+)(o|/o|ø|\+)?(7|65|64|6|43|42|2)?(?:/([ivIV]+))?$", label)
    if not m:
        return f'<text x="{x}" y="{y}" class="rn" text-anchor="middle" fill="{color}">{escape(label)}</text>'
    num, q, fig, sec = m.group(1), m.group(2) or "", m.group(3) or "", m.group(4)
    q = {"o": "°", "/o": "ø", "ø": "ø", "+": "+"}.get(q, "")
    w_num = _glyph_w(num) + (5 if q else 0)
    w_fig = 7 if fig else 0
    w_sec = (_glyph_w(sec) + 5) if sec else 0
    x0 = x - (w_num + w_fig + w_sec) / 2
    out = [f'<text x="{x0}" y="{y}" class="rn" fill="{color}">{num}{q}</text>']
    fx = x0 + w_num + 0.5
    if len(fig) == 2:
        out.append(f'<text x="{fx}" y="{y - 7}" class="fig" fill="{color}">{fig[0]}</text>'
                   f'<text x="{fx}" y="{y + 2}" class="fig" fill="{color}">{fig[1]}</text>')
    elif fig:
        out.append(f'<text x="{fx}" y="{y - 6}" class="fig" fill="{color}">{fig}</text>')
    if sec:
        out.append(f'<text x="{fx + w_fig}" y="{y}" class="rn" fill="{color}">/{sec}</text>')
    return "".join(out)


def render(piece: Piece, violations=(), title: str | None = None, width: int = 980,
           show_analysis: bool = True, staves=None, legend: bool = True) -> str:
    """Return an SVG document string for `piece`."""
    voices = list(piece.voices)
    if staves is None:
        if set(voices) >= {"S", "A", "T", "B"}:
            staves = [("treble", [("S", -1), ("A", 1)]), ("bass", [("T", -1), ("B", 1)])]
        elif len(voices) == 1:
            v = voices[0]
            avg = sum(p.step for p in piece.voices[v]) / len(piece.voices[v])
            staves = [("treble" if avg >= 27 else "bass", [(v, 0)])]
        else:
            staves = []
            for v in voices:
                avg = sum(p.step for p in piece.voices[v]) / len(piece.voices[v])
                staves.append(("treble" if avg >= 27 else "bass", [(v, 0)]))
    n = len(piece)
    measures = piece.measure_of() if n else []
    key = piece.key
    sig = key.signature()
    fifths = key.fifths()
    # ---- horizontal layout: measures -> systems
    need_acc = [False] * n
    mem_by_staff = [dict() for _ in staves]
    acc_marks: dict[tuple[int, str], int] = {}     # (event, voice) -> alteration to draw
    last_bar = -1
    for i in range(n):
        if measures[i] != last_bar:
            mem_by_staff = [dict() for _ in staves]
            last_bar = measures[i]
        for si, (clef, vs) in enumerate(staves):
            for v, _ in vs:
                p = piece.voices[v][i]
                cur = mem_by_staff[si].get(p.step, sig.get(p.letter, 0))
                if p.alter != cur:
                    acc_marks[(i, v)] = p.alter
                    need_acc[i] = True
            for v, _ in vs:  # update memory after the whole chord (both voices see the same state)
                p = piece.voices[v][i]
                if (i, v) in acc_marks:
                    mem_by_staff[si][p.step] = p.alter
    ev_w = [WIDTH.get(d, 36) + (12 if need_acc[i] else 0) for i, d in enumerate(piece.durations)]
    head_w = 46 + 10 * abs(fifths) + 8
    first_extra = 28
    bars: list[list[int]] = []
    for i in range(n):
        if not bars or measures[i] != measures[i - 1]:
            bars.append([])
        bars[-1].append(i)
    systems: list[list[list[int]]] = []
    cur, cur_w = [], 0
    for b in bars:
        bw = sum(ev_w[i] for i in b) + 14
        limit = width - 40 - head_w - (first_extra if not systems else 0)
        if cur and cur_w + bw > limit:
            systems.append(cur)
            cur, cur_w = [], 0
        cur.append(b)
        cur_w += bw
    if cur:
        systems.append(cur)

    # justify every full system to the line width (the last one only if it is fairly full)
    scale: dict[int, float] = {}
    for sn, system in enumerate(systems):
        avail = width - 40 - head_w - (first_extra if sn == 0 else 0)
        used = sum(sum(ev_w[i] for i in b) + 14 for b in system)
        f = avail / used if used else 1
        if sn == len(systems) - 1 and used < 0.7 * avail:
            f = 1.0
        for b in system:
            for i in b:
                scale[i] = f
    ev_w = [w * scale.get(i, 1) for i, w in enumerate(ev_w)]

    staff_gap = 92
    sys_h = 40 + staff_gap * (len(staves) - 1) + (104 if show_analysis else 64)
    top_margin = 96
    vmap: dict[int, list] = {}
    for k, v in enumerate(violations):
        vmap.setdefault(v.index, []).append((k + 1, v))
    legend_h = (18 * len(violations) + (30 if violations else 0)) if legend else 0
    height = top_margin + sys_h * len(systems) + legend_h + 20
    out = [f'<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 {width} {height}" width="{width}" height="{height}" '
           f'font-family="Georgia, \'DejaVu Serif\', serif" class="chorale-score">',
           "<style>.rn{font-size:15px}.fig{font-size:10px}.ts{font-size:23px;font-weight:bold}"
           ".ttl{font-size:22px}.sub{font-size:12px;font-style:italic}.lg{font-size:12px}"
           ".badge{font-size:9px;font-family:sans-serif;font-weight:bold}</style>",
           f'<rect width="100%" height="100%" fill="var(--paper, #fffdf8)"/>']
    ttl = escape(title or piece.title)
    out.append(f'<text x="{width / 2}" y="34" text-anchor="middle" class="ttl" fill="{INK}">{ttl}</text>')
    out.append(f'<text x="{width / 2}" y="54" text-anchor="middle" class="sub" fill="{MUTED}">'
               f'{escape(key.name())} · {piece.meter[0]}/{piece.meter[1]}</text>')
    xs: dict[int, float] = {}
    ys: dict[tuple[int, str], float] = {}
    for sn, system in enumerate(systems):
        top0 = top_margin + sn * sys_h
        tops = [top0 + k * staff_gap for k in range(len(staves))]
        x_left, x_right = 20, width - 20
        content = head_w + (first_extra if sn == 0 else 0) + sum(sum(ev_w[i] for i in b) + 14 for b in system)
        if content < width - 60:
            x_right = x_left + 8 + content + 6     # unjustified last system: staff stops after the music
        # staff lines
        for t in tops:
            for l in range(5):
                out.append(f'<line x1="{x_left}" x2="{x_right}" y1="{t + l * SP}" y2="{t + l * SP}" '
                           f'stroke="{INK}" stroke-width="0.8"/>')
        out.append(f'<line x1="{x_left}" x2="{x_left}" y1="{tops[0]}" y2="{tops[-1] + 4 * SP}" stroke="{INK}" stroke-width="1.2"/>')
        if len(staves) > 1:
            yb, ye = tops[0], tops[-1] + 4 * SP
            mid = (yb + ye) / 2
            out.append(f'<path d="M{x_left - 4},{yb} C{x_left - 12},{yb + 10} {x_left - 2},{mid - 12} {x_left - 10},{mid} '
                       f'C{x_left - 2},{mid + 12} {x_left - 12},{ye - 10} {x_left - 4},{ye}" stroke="{INK}" '
                       f'stroke-width="2" fill="none"/>')
        x = x_left + 8
        if not set(voices) >= {"S", "A", "T", "B"} and len(staves) > 1:
            for (clef, vs_), t in zip(staves, tops):
                label = " / ".join({"CF": "cantus firmus", "CP": "counterpoint"}.get(v, v) for v, _ in vs_)
                out.append(f'<text x="{x_left + 44}" y="{t - 8}" font-size="10" font-style="italic" '
                           f'fill="{MUTED}">{escape(label)}</text>')
        for (clef, _), t in zip(staves, tops):
            if clef == "treble":
                out.append(f'<path transform="translate({x},{t})" d="{TREBLE_CLEF}" stroke="{INK}" stroke-width="2.3" '
                           f'fill="none" stroke-linecap="round"/><circle cx="{x + 11.5}" cy="{t + 48}" r="3.2" fill="{INK}"/>')
            else:
                out.append(f'<path transform="translate({x},{t})" d="{BASS_CLEF}" stroke="{INK}" stroke-width="2.6" '
                           f'fill="none" stroke-linecap="round"/><circle cx="{x + 4.5}" cy="{t + 10}" r="3.6" fill="{INK}"/>'
                           f'<circle cx="{x + 29}" cy="{t + 5}" r="1.9" fill="{INK}"/><circle cx="{x + 29}" cy="{t + 15}" r="1.9" fill="{INK}"/>')
            kx = x + 40
            pos = SHARP_POS[clef] if fifths > 0 else FLAT_POS[clef]
            for j in range(abs(fifths)):
                ky = _note_y(pos[j], t, clef)
                out.append(_accidental(1 if fifths > 0 else -1, kx + 10 * j, ky, INK))
        x += head_w
        if sn == 0:
            for t in tops:
                out.append(f'<text x="{x}" y="{t + 18}" class="ts" text-anchor="middle" fill="{INK}">{piece.meter[0]}</text>'
                           f'<text x="{x}" y="{t + 38}" class="ts" text-anchor="middle" fill="{INK}">{piece.meter[1]}</text>')
            x += first_extra
        for bi, bar in enumerate(system):
            for i in bar:
                cx = x + (12 if need_acc[i] else 0) + 10
                xs[i] = cx
                for si, ((clef, vs), t) in enumerate(zip(staves, tops)):
                    pts = [(v, d, piece.voices[v][i]) for v, d in vs]
                    for vi, (v, d, p) in enumerate(pts):
                        y = _note_y(p.step, t, clef)
                        ys[(i, v)] = y
                        hx = cx
                        if len(pts) == 2 and vi == 1:
                            gap = pts[0][2].step - p.step
                            if gap == 1:
                                hx = cx + 11          # a second: shift the lower note right
                        bad = any(v in vv.voices for _, vv in vmap.get(i, []))
                        col = RED if bad else INK
                        out.append(_note(p, hx, y, t, clef, piece.durations[i], d, col,
                                         share=(len(pts) == 2 and pts[0][2] == pts[1][2] and vi == 1)))
                        if (i, v) in acc_marks:
                            off = 13
                            if len(pts) == 2 and vi == 1 and (i, pts[0][0]) in acc_marks \
                                    and pts[0][2].step - p.step < 6:
                                off = 23
                            if not (len(pts) == 2 and vi == 1 and pts[0][2] == p):
                                out.append(_accidental(acc_marks[(i, v)], cx - off, y, col))
                if piece.fermatas[i]:
                    t = tops[0]
                    sy = min(t - 8, ys[(i, staves[0][1][0][0])] - 40)
                    out.append(_fermata(cx, sy))
                    if len(staves) > 1:
                        tb = tops[-1]
                        by = max(tb + 4 * SP + 10, ys[(i, staves[-1][1][-1][0])] + 42)
                        out.append(_fermata(cx, by, up=False))
                if show_analysis and piece.romans and piece.romans[i]:
                    ay = tops[-1] + 4 * SP + 66
                    bad = any(vv.voices == () for _, vv in vmap.get(i, []))
                    out.append(_roman_svg(piece.romans[i], cx, ay, RED if bad else INK))
                for slot, (k, vv) in enumerate(vmap.get(i, [])):
                    bx = cx - 8 * (len(vmap[i]) - 1) + 16 * (slot % 4) if len(vmap[i]) < 4 else cx - 24 + 16 * (slot % 4)
                    by = tops[0] - 26 - 16 * (slot // 4)
                    out.append(f'<circle cx="{bx}" cy="{by}" r="7" fill="{RED}"/>'
                               f'<text x="{bx}" y="{by + 3}" text-anchor="middle" class="badge" fill="#fff">{k}</text>')
                    for v in vv.voices:
                        if (i, v) in ys:
                            out.append(f'<circle cx="{cx}" cy="{ys[(i, v)]}" r="10" stroke="{RED}" stroke-width="1.4" '
                                       f'fill="none" opacity="0.8"/>')
                            if vv.rule.startswith(("PARALLEL", "HIDDEN", "OVERLAP", "UNEQUAL")) and i - 1 in xs:
                                py = ys.get((i - 1, v))
                                if py is not None:
                                    out.append(f'<line x1="{xs[i - 1] + 7}" y1="{py}" x2="{cx - 7}" y2="{ys[(i, v)]}" '
                                               f'stroke="{RED}" stroke-width="1.3" stroke-dasharray="3 2"/>')
                x += ev_w[i]
            x += 14
            last = sn == len(systems) - 1 and bi == len(system) - 1
            bx = x - 6 if not last else x_right
            if last:
                out.append(f'<line x1="{bx - 6}" x2="{bx - 6}" y1="{tops[0]}" y2="{tops[-1] + 4 * SP}" stroke="{INK}" stroke-width="1"/>'
                           f'<line x1="{bx - 1.5}" x2="{bx - 1.5}" y1="{tops[0]}" y2="{tops[-1] + 4 * SP}" stroke="{INK}" stroke-width="4"/>')
            elif bi < len(system) - 1:
                out.append(f'<line x1="{bx}" x2="{bx}" y1="{tops[0]}" y2="{tops[-1] + 4 * SP}" stroke="{INK}" stroke-width="1"/>')
    # legend
    ly = top_margin + sys_h * len(systems) + 10
    if violations and legend:
        out.append(f'<text x="24" y="{ly}" class="lg" font-weight="bold" fill="{INK}">Voice-leading report</text>')
        for k, v in enumerate(violations):
            col = RED if v.severity == "error" else "var(--warn, #b7791f)"
            out.append(f'<circle cx="30" cy="{ly + 14 + 18 * k}" r="7" fill="{col}"/>'
                       f'<text x="30" y="{ly + 17 + 18 * k}" text-anchor="middle" class="badge" fill="#fff">{k + 1}</text>'
                       f'<text x="44" y="{ly + 18 + 18 * k}" class="lg" fill="{INK}">chord {v.index + 1} — '
                       f'{escape(v.message)} <tspan fill="{MUTED}">[{v.rule.lower()}]</tspan></text>')
    out.append("</svg>")
    return "\n".join(out)


def _note(p: Pitch, x: float, y: float, top: float, clef: str, dur: Fraction, stem: int, col: str,
          share: bool = False) -> str:
    out = []
    ref = TREBLE_REF if clef == "treble" else BASS_REF
    rel = p.step - ref
    # ledger lines
    if rel < -1:
        for r in range(-2, rel - 1, -2):
            ly = top + 4 * SP - r * SP / 2
            out.append(f'<line x1="{x - 9}" x2="{x + 9}" y1="{ly}" y2="{ly}" stroke="{INK}" stroke-width="0.9"/>')
    if rel > 9:
        for r in range(10, rel + 1, 2):
            ly = top + 4 * SP - r * SP / 2
            out.append(f'<line x1="{x - 9}" x2="{x + 9}" y1="{ly}" y2="{ly}" stroke="{INK}" stroke-width="0.9"/>')
    hollow = dur >= 2
    if stem == 0:
        stem = -1 if rel < 4 else 1
    if not share:
        if dur >= 4:
            out.append(f'<ellipse cx="{x}" cy="{y}" rx="6.6" ry="4.4" fill="none" stroke="{col}" stroke-width="2.2"/>')
        elif hollow:
            out.append(f'<ellipse cx="{x}" cy="{y}" rx="5.6" ry="4" transform="rotate(-22 {x} {y})" fill="none" '
                       f'stroke="{col}" stroke-width="1.8"/>')
        else:
            out.append(f'<ellipse cx="{x}" cy="{y}" rx="5.8" ry="4.1" transform="rotate(-22 {x} {y})" fill="{col}"/>')
        if dur in (Fraction(3), Fraction(3, 2)):
            dy = y - SP / 2 if (rel % 2 == 0) else y
            out.append(f'<circle cx="{x + 10}" cy="{dy}" r="1.8" fill="{col}"/>')
    if dur < 4:
        if stem < 0:
            out.append(f'<line x1="{x + 5.2}" x2="{x + 5.2}" y1="{y - 1}" y2="{y - 33}" stroke="{col}" stroke-width="1.2"/>')
        else:
            out.append(f'<line x1="{x - 5.2}" x2="{x - 5.2}" y1="{y + 1}" y2="{y + 33}" stroke="{col}" stroke-width="1.2"/>')
        if dur == Fraction(1, 2):
            if stem < 0:
                out.append(f'<path d="M{x + 5.2},{y - 33} c2,8 10,10 7,20" stroke="{col}" stroke-width="1.6" fill="none"/>')
            else:
                out.append(f'<path d="M{x - 5.2},{y + 33} c2,-8 10,-10 7,-20" stroke="{col}" stroke-width="1.6" fill="none"/>')
    return "".join(out)
