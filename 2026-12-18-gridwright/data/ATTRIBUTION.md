# Wordlist attribution

`words.dict` is derived from the English frequency data in
[wordfreq](https://github.com/rspeer/wordfreq) 3.1.1 by Robyn Speer.
The data is licensed under [CC BY-SA 4.0](https://creativecommons.org/licenses/by-sa/4.0/),
and wordfreq's code under Apache-2.0. wordfreq's data sources include Wikipedia,
OpenSubtitles, SUBTLEX, Google Books Ngrams, Reddit, Twitter and the Common Crawl
(see the wordfreq README for the full list and their terms).

Changes: kept letter-only words of length 3–21 with Zipf frequency ≥ 1.7 that contain a vowel,
removed a short offensive-word blocklist, upper-cased them, and mapped Zipf frequency onto a 1–100 score.
`words.dict` is distributed under the same CC BY-SA 4.0 licence.
Regenerate it with `tools/mkdict.py`.
