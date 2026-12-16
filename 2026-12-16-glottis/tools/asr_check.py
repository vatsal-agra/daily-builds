#!/usr/bin/env python3
"""Intelligibility harness: synthesise sentences with Glottis, decode them with
CMU PocketSphinx (an independent, offline recogniser used purely as a test oracle),
and report word error rate. Also runs a digit-string test under a digits grammar.

usage: python3 tools/asr_check.py [--voice male] [--json out.json] [--quick]
requires: pip install pocketsphinx   (bundles the en-us acoustic model + CMUdict)
"""
import argparse, json, os, random, re, subprocess, sys, tempfile, wave

HERE = os.path.dirname(os.path.abspath(__file__))
ROOT = os.path.dirname(HERE)
SENTENCES = [l.strip() for l in open(os.path.join(ROOT, 'test', 'data', 'sentences.txt')) if l.strip() and not l.startswith('#')]
DIGITS = ['zero', 'one', 'two', 'three', 'four', 'five', 'six', 'seven', 'eight', 'nine']

def norm_words(s):
    return re.sub(r"[^a-z' ]", ' ', s.lower()).split()

def edit(a, b):
    d = list(range(len(b) + 1))
    for i in range(1, len(a) + 1):
        prev, d[0] = d[0], i
        for j in range(1, len(b) + 1):
            cur = min(d[j] + 1, d[j - 1] + 1, prev + (a[i - 1] != b[j - 1]))
            prev, d[j] = d[j], cur
    return d[len(b)]

def synth(text, path, voice, rate):
    subprocess.run(['node', os.path.join(ROOT, 'bin', 'glottis.js'), 'say', text, '-o', path, '--voice', voice, '--rate', str(rate)],
                   check=True, stdout=subprocess.DEVNULL)

def decode(dec, path):
    w = wave.open(path)
    assert w.getframerate() == 16000
    data = w.readframes(w.getnframes())
    dec.start_utt(); dec.process_raw(data, full_utt=True); dec.end_utt()
    return dec.hyp().hypstr if dec.hyp() else ''

def main():
    ap = argparse.ArgumentParser()
    ap.add_argument('--voice', default='male')
    ap.add_argument('--rate', default=1.0, type=float)
    ap.add_argument('--json')
    ap.add_argument('--quick', action='store_true')
    ap.add_argument('--digits', type=int, default=30)
    a = ap.parse_args()
    try:
        from pocketsphinx import Decoder, get_model_path
    except ImportError:
        print('pocketsphinx not installed: pip install pocketsphinx', file=sys.stderr); sys.exit(2)
    tmp = tempfile.mkdtemp(prefix='glottis-asr-')
    dec = Decoder(samprate=16000, logfn=os.devnull)
    sents = SENTENCES[:8] if a.quick else SENTENCES
    tot_err = tot_ref = 0
    rows = []
    for i, s in enumerate(sents):
        p = os.path.join(tmp, f's{i}.wav'); synth(s, p, a.voice, a.rate)
        hyp = decode(dec, p); ref = norm_words(s); hw = norm_words(hyp)
        e = edit(ref, hw); tot_err += e; tot_ref += len(ref)
        rows.append({'ref': s, 'hyp': hyp, 'errors': e, 'words': len(ref)})
        print(f'[{e:2d}/{len(ref):2d}] {s}\n        -> {hyp}')
    wer = tot_err / max(1, tot_ref)
    print(f'\nsentence WER: {100*wer:.1f}%  ({tot_err}/{tot_ref})')
    # digit strings under a constrained grammar
    jsgf = os.path.join(tmp, 'digits.gram')
    open(jsgf, 'w').write('#JSGF V1.0;\ngrammar digits;\npublic <s> = ( ' + ' | '.join(DIGITS) + ' )+ ;\n')
    ddec = Decoder(samprate=16000, jsgf=jsgf, logfn=os.devnull)
    rnd = random.Random(7)
    d_err = d_tot = 0; strings_ok = 0
    n = 8 if a.quick else a.digits
    for k in range(n):
        ds = [rnd.choice(DIGITS) for _ in range(rnd.randint(3, 6))]
        text = ', '.join(ds) + '.'
        p = os.path.join(tmp, f'd{k}.wav'); synth(text, p, a.voice, a.rate)
        hyp = norm_words(decode(ddec, p))
        e = edit(ds, hyp); d_err += e; d_tot += len(ds); strings_ok += (e == 0)
    dwer = d_err / max(1, d_tot)
    print(f'digit WER: {100*dwer:.1f}%  ({d_err}/{d_tot}), strings fully correct: {strings_ok}/{n}')
    # closed-vocabulary isolated words (rhyme-test style): one word per utterance,
    # grammar = the whole list, so only segmental cues decide the answer
    vocab = [l.strip() for l in open(os.path.join(ROOT, 'test', 'data', 'rhyme-words.txt')) if l.strip() and not l.startswith('#')]
    vg = os.path.join(tmp, 'words.gram')
    open(vg, 'w').write('#JSGF V1.0;\ngrammar words;\npublic <s> = ( ' + ' | '.join(vocab) + ' ) ;\n')
    wdec = Decoder(samprate=16000, jsgf=vg, logfn=os.devnull)
    w_ok = 0; confusions = []
    wl = vocab[::4] if a.quick else vocab
    for k, word in enumerate(wl):
        p = os.path.join(tmp, f'w{k}.wav'); synth(word + '.', p, a.voice, a.rate)
        hyp = decode(wdec, p).strip()
        if hyp == word: w_ok += 1
        else: confusions.append(f'{word}->{hyp or "?"}')
    wacc = w_ok / max(1, len(wl))
    print(f'isolated-word accuracy: {100*wacc:.1f}%  ({w_ok}/{len(wl)}; chance {100/len(vocab):.1f}%)')
    print('  confusions:', ' '.join(confusions))
    if a.json:
        json.dump({'voice': a.voice, 'sentence_wer': wer, 'digit_wer': dwer, 'digit_strings_correct': strings_ok, 'digit_strings': n, 'word_accuracy': wacc, 'confusions': confusions, 'rows': rows}, open(a.json, 'w'), indent=2)

if __name__ == '__main__':
    main()
