#!/usr/bin/env python3
"""Regenerate data/words.dict from the wordfreq wheel's English frequency table.

usage: python3 tools/mkdict.py path/to/wordfreq-3.1.1-py3-none-any.whl > data/words.dict

The wheel holds wordfreq/data/large_en.msgpack.gz in "cB" format: a list whose
index i (i >= 1) is the bucket of words with frequency 10^(-i/100), i.e. Zipf
value 9 - i/100. Each word becomes "WORD;score". Score is a linear map of Zipf
onto 1..100: Zipf 5.5 or more scores 100, Zipf 3.6 scores 50, the 1.7 cutoff
scores about 1.

Filters: letters only, length 3..21, at least one vowel (a e i o u y), and not
on a short offensive-word blocklist. The blocklist is ROT13-encoded so this
source file stays clean.

Data licence: wordfreq data is CC BY-SA 4.0 (see data/ATTRIBUTION.md).
"""
import codecs, gzip, io, re, sys, zipfile

MIN_ZIPF = 1.7
TOP_ZIPF = 5.5
BLOCK_ROT13 = """
shpx fuvg phag avttre avttn snttbg snt qlxr xvxr fcvp puvax jrgonpx tbbx
ergneq ergneqf jubber fyhg ovgpu ovgpurf gjng pbpx qvpx chffl jnaxre
gbffre fuvgf shpxf shpxre shpxvat zbgureshpxre nffubyr nffubyrf ancr
prqb encr encrq encvat encvfg gvgf ovnapuv obbovr qvyqb chffvrf pbbpure wvmm phz phzfubg pyvg pyvgf fcrez frzra betnfz betnfzf
""".split()
BLOCK = {codecs.decode(w, "rot13") for w in BLOCK_ROT13}
# Tokenizer fragments of contractions ("didn't" -> "didn"), never real entries.
BLOCK |= set("didn doesn isn wasn weren aren hasn haven hadn couldn wouldn shouldn mustn needn mightn ain".split())


def main(whl):
    with zipfile.ZipFile(whl) as z:
        raw = z.read("wordfreq/data/large_en.msgpack.gz")
    import msgpack  # pip install msgpack
    buckets = msgpack.unpackb(gzip.decompress(raw), raw=False)
    assert buckets[0].get("format") == "cB", buckets[0]
    out, seen = [], set()
    for i, bucket in enumerate(buckets[1:], start=1):
        z = 9 - i / 100
        if z < MIN_ZIPF:
            break
        score = max(1, min(100, round(100 * (z - MIN_ZIPF) / (TOP_ZIPF - MIN_ZIPF))))
        for w in bucket:
            if not re.fullmatch(r"[a-z]{3,21}", w) or w in BLOCK or w in seen:
                continue
            if not re.search(r"[aeiouy]", w):
                continue
            seen.add(w)
            out.append((w.upper(), score))
    out.sort(key=lambda t: (-t[1], t[0]))
    buf = io.StringIO()
    for w, s in out:
        buf.write(f"{w};{s}\n")
    sys.stdout.write(buf.getvalue())
    print(f"{len(out)} words", file=sys.stderr)


if __name__ == "__main__":
    if len(sys.argv) != 2:
        sys.exit(__doc__)
    main(sys.argv[1])
