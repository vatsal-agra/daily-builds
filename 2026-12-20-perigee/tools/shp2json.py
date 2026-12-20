"""Convert the Natural Earth 110m shapefiles (public domain) into compact JSON.

Usage: python3 tools/shp2json.py <naturalearth_lowres.shp> <naturalearth_cities.shp> <outdir>
Reads the .shp/.dbf binary formats directly (ESRI whitepaper layout).
"""
import json, struct, sys, os

def read_dbf(path):
    cpg = path[:-4] + ".cpg"
    enc = open(cpg).read().strip() if os.path.exists(cpg) else "latin-1"
    enc = "utf-8" if enc.upper().replace("-", "") == "UTF8" else "latin-1"
    with open(path, "rb") as f:
        data = f.read()
    nrec, hlen, rlen = struct.unpack("<IHH", data[4:12])
    fields, off = [], 32
    while data[off] != 0x0D:
        name = data[off:off + 11].split(b"\0")[0].decode()
        ftype, flen = chr(data[off + 11]), data[off + 16]
        fields.append((name, ftype, flen)); off += 32
    rows = []
    for i in range(nrec):
        rec = data[hlen + i * rlen + 1: hlen + (i + 1) * rlen]
        row, p = {}, 0
        for name, ftype, flen in fields:
            raw = rec[p:p + flen].decode(enc, "replace").strip(); p += flen
            row[name] = float(raw) if ftype in "NF" and raw else raw
        rows.append(row)
    return rows

def read_shp(path):
    with open(path, "rb") as f:
        data = f.read()
    off, shapes = 100, []
    while off < len(data):
        _, clen = struct.unpack(">ii", data[off:off + 8]); off += 8
        body = data[off:off + clen * 2]; off += clen * 2
        stype = struct.unpack("<i", body[:4])[0]
        if stype == 1:
            shapes.append(("point", struct.unpack("<dd", body[4:20])))
        elif stype in (5, 15):
            nparts, npts = struct.unpack("<ii", body[36:44])
            parts = list(struct.unpack(f"<{nparts}i", body[44:44 + 4 * nparts]))
            pts_off = 44 + 4 * nparts
            pts = [struct.unpack("<dd", body[pts_off + 16 * k: pts_off + 16 * k + 16]) for k in range(npts)]
            rings = [pts[a:b] for a, b in zip(parts, parts[1:] + [npts])]
            shapes.append(("poly", rings))
        else:
            shapes.append((None, None))
    return shapes

# names whose non-Latin-1 letters were stored as "?" in the ISO-8859-1 source
FIXUPS = {"?saka": "Ōsaka", "Chi?in?u": "Chișinău"}

def main(land_shp, city_shp, outdir):
    rings = []
    for kind, geom in read_shp(land_shp):
        if kind == "poly":
            for ring in geom:
                r = [[round(x, 2), round(y, 2)] for x, y in ring]
                dedup = [r[0]] + [p for a, p in zip(r, r[1:]) if p != a]
                if len(dedup) >= 4:
                    rings.append(dedup)
    with open(os.path.join(outdir, "land-110m.json"), "w") as f:
        json.dump({"source": "Natural Earth 110m admin-0 countries (public domain)", "rings": rings}, f,
                  separators=(",", ":"))
    cities = []
    for (kind, pt), row in zip(read_shp(city_shp), read_dbf(city_shp[:-4] + ".dbf")):
        if kind == "point":
            name = FIXUPS.get(row.get("name", ""), row.get("name", ""))
            cities.append({"name": name, "lat": round(pt[1], 4), "lon": round(pt[0], 4)})
    cities.sort(key=lambda c: c["name"])
    with open(os.path.join(outdir, "cities.json"), "w") as f:
        json.dump({"source": "Natural Earth populated places (public domain)", "cities": cities}, f,
                  separators=(",", ":"))
    print(len(rings), "land rings,", len(cities), "cities")

if __name__ == "__main__":
    main(*sys.argv[1:4])
