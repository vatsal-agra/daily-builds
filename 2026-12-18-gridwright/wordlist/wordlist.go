// Package wordlist loads scored crossword wordlists and answers pattern queries
// using per-(length, position, letter) bitsets.
package wordlist

import (
	"bufio"
	"fmt"
	"io"
	"os"
	"sort"
	"strconv"
	"strings"
	"unicode"
)

// MaxLen is the longest entry the index keeps (matches grid.MaxSize).
const MaxLen = 25

// DefaultScore is assigned to entries listed without a score.
const DefaultScore = 50

// Word is one normalised wordlist entry.
type Word struct {
	Text  string `json:"word"`
	Score int    `json:"score"`
}

// Bucket holds all words of one length, sorted by score (desc) then text.
// Because of that order, "score >= s" is always a prefix of the bucket.
type Bucket struct {
	Len   int
	Words []Word
	// Pos[i][c] has bit k set iff Words[k].Text[i] == 'A'+c.
	Pos   [][26]Bitset
	index map[string]int
}

// List is a loaded wordlist.
type List struct {
	buckets [MaxLen + 1]*Bucket
	Count   int
	Stats   LoadStats
}

// LoadStats reports what happened while loading.
type LoadStats struct {
	Lines      int      `json:"lines"`
	Loaded     int      `json:"loaded"`
	Duplicates int      `json:"duplicates"`
	Skipped    int      `json:"skipped"`
	Warnings   []string `json:"warnings,omitempty"`
}

var fold = map[rune]rune{
	'À': 'A', 'Á': 'A', 'Â': 'A', 'Ã': 'A', 'Ä': 'A', 'Å': 'A', 'Æ': 0,
	'Ç': 'C', 'È': 'E', 'É': 'E', 'Ê': 'E', 'Ë': 'E', 'Ì': 'I', 'Í': 'I',
	'Î': 'I', 'Ï': 'I', 'Ñ': 'N', 'Ò': 'O', 'Ó': 'O', 'Ô': 'O', 'Õ': 'O',
	'Ö': 'O', 'Ø': 'O', 'Ù': 'U', 'Ú': 'U', 'Û': 'U', 'Ü': 'U', 'Ý': 'Y',
}

// Normalize turns a raw entry ("Ice-cream", "café au lait") into crossword
// form ("ICECREAM", "CAFEAULAIT"). Spaces and punctuation are dropped, common
// accented letters are folded. It returns ok=false if anything other than
// letters remains (digits, non-Latin scripts).
func Normalize(raw string) (string, bool) {
	var b strings.Builder
	for _, r := range raw {
		u := unicode.ToUpper(r)
		switch {
		case u >= 'A' && u <= 'Z':
			b.WriteRune(u)
		case u == ' ' || u == '-' || u == '\'' || u == '.' || u == '’' || u == '_' || u == ',' || u == '!' || u == '?' || u == '&' || u == '/':
			// dropped: multi-word phrases are written solid in crosswords
		case u == 'ß' || r == 'ß':
			b.WriteString("SS")
		default:
			f, ok := fold[u]
			if !ok || f == 0 {
				return "", false
			}
			b.WriteRune(f)
		}
	}
	s := b.String()
	return s, s != ""
}

// Load parses a wordlist in the common "WORD;score" format (one per line;
// "WORD" alone gets DefaultScore; blank lines and lines starting with # are
// ignored). Duplicate entries (after normalisation) keep the highest score.
func Load(r io.Reader) (*List, error) {
	best := map[string]int{}
	var st LoadStats
	sc := bufio.NewScanner(r)
	sc.Buffer(make([]byte, 1024*1024), 1024*1024)
	warn := func(format string, a ...any) {
		st.Skipped++
		if len(st.Warnings) < 10 {
			st.Warnings = append(st.Warnings, fmt.Sprintf(format, a...))
		}
	}
	for sc.Scan() {
		st.Lines++
		line := strings.TrimSpace(strings.TrimPrefix(sc.Text(), "\ufeff"))
		if line == "" || strings.HasPrefix(line, "#") {
			continue
		}
		raw, scoreStr, hasScore := strings.Cut(line, ";")
		score := DefaultScore
		if hasScore && strings.TrimSpace(scoreStr) != "" {
			v, err := strconv.Atoi(strings.TrimSpace(scoreStr))
			if err != nil {
				warn("line %d: bad score %q", st.Lines, scoreStr)
				continue
			}
			if v < 0 || v > 100 {
				if len(st.Warnings) < 10 {
					st.Warnings = append(st.Warnings, fmt.Sprintf("line %d: score %d clamped to 0..100", st.Lines, v))
				}
				v = max(0, min(100, v))
			}
			score = v
		}
		w, ok := Normalize(raw)
		if !ok {
			warn("line %d: %q has no usable letters", st.Lines, raw)
			continue
		}
		if len(w) < 2 || len(w) > MaxLen {
			st.Skipped++
			continue
		}
		if old, dup := best[w]; dup {
			st.Duplicates++
			if score <= old {
				continue
			}
		}
		best[w] = score
	}
	if err := sc.Err(); err != nil {
		return nil, fmt.Errorf("reading wordlist: %w", err)
	}
	if len(best) == 0 {
		return nil, fmt.Errorf("wordlist is empty (%d lines read, %d skipped)", st.Lines, st.Skipped)
	}
	l := &List{}
	byLen := map[int][]Word{}
	for w, s := range best {
		byLen[len(w)] = append(byLen[len(w)], Word{w, s})
	}
	for n, ws := range byLen {
		sort.Slice(ws, func(i, j int) bool {
			if ws[i].Score != ws[j].Score {
				return ws[i].Score > ws[j].Score
			}
			return ws[i].Text < ws[j].Text
		})
		l.buckets[n] = newBucket(n, ws)
		l.Count += len(ws)
	}
	st.Loaded = l.Count
	l.Stats = st
	return l, nil
}

// LoadFile loads a wordlist from disk.
func LoadFile(path string) (*List, error) {
	f, err := os.Open(path)
	if err != nil {
		return nil, err
	}
	defer f.Close()
	return Load(f)
}

func newBucket(n int, ws []Word) *Bucket {
	b := &Bucket{Len: n, Words: ws, Pos: make([][26]Bitset, n), index: make(map[string]int, len(ws))}
	for i := 0; i < n; i++ {
		for c := 0; c < 26; c++ {
			b.Pos[i][c] = NewBitset(len(ws))
		}
	}
	for k, w := range ws {
		b.index[w.Text] = k
		for i := 0; i < n; i++ {
			b.Pos[i][w.Text[i]-'A'].Set(k)
		}
	}
	return b
}

// Bucket returns the bucket for length n, or nil if there are no such words.
func (l *List) Bucket(n int) *Bucket {
	if n < 0 || n > MaxLen {
		return nil
	}
	return l.buckets[n]
}

// Lookup returns the entry for a (normalised) word.
func (l *List) Lookup(w string) (Word, bool) {
	b := l.Bucket(len(w))
	if b == nil {
		return Word{}, false
	}
	k, ok := b.index[w]
	if !ok {
		return Word{}, false
	}
	return b.Words[k], true
}

// Index returns the bucket index of w, or -1.
func (b *Bucket) Index(w string) int {
	if k, ok := b.index[w]; ok {
		return k
	}
	return -1
}

// AtLeast returns how many words in the bucket score >= min (a prefix length).
func (b *Bucket) AtLeast(min int) int {
	return sort.Search(len(b.Words), func(i int) bool { return b.Words[i].Score < min })
}

// PatternSet returns the set of words matching pattern (letters fixed, any
// other byte is a wildcard) with score >= minScore. len(pattern) must equal b.Len.
func (b *Bucket) PatternSet(pattern string, minScore int) Bitset {
	set := PrefixBitset(len(b.Words), b.AtLeast(minScore))
	for i := 0; i < len(pattern) && i < b.Len; i++ {
		c := pattern[i]
		if c >= 'A' && c <= 'Z' {
			set.And(b.Pos[i][c-'A'])
		}
	}
	return set
}

// Match returns up to limit words matching pattern ('?', '.', '_' or '*' are
// one-letter wildcards; letters are case-insensitive) in descending score order.
// limit <= 0 means no limit.
func (l *List) Match(pattern string, minScore, limit int) ([]Word, int, error) {
	p, err := NormalizePattern(pattern)
	if err != nil {
		return nil, 0, err
	}
	b := l.Bucket(len(p))
	if b == nil {
		return nil, 0, nil
	}
	set := b.PatternSet(p, minScore)
	total := set.Count()
	var out []Word
	set.ForEach(func(k int) bool {
		if limit > 0 && len(out) >= limit {
			return false
		}
		out = append(out, b.Words[k])
		return true
	})
	return out, total, nil
}

// NormalizePattern upper-cases a pattern and maps every wildcard to '?'.
func NormalizePattern(pattern string) (string, error) {
	pattern = strings.TrimSpace(pattern)
	if pattern == "" {
		return "", fmt.Errorf("empty pattern")
	}
	var b strings.Builder
	for _, r := range pattern {
		u := unicode.ToUpper(r)
		switch {
		case u >= 'A' && u <= 'Z':
			b.WriteRune(u)
		case u == '?' || u == '.' || u == '_' || u == '*':
			b.WriteByte('?')
		default:
			return "", fmt.Errorf("pattern %q: unexpected character %q (use letters and ? for blanks)", pattern, r)
		}
	}
	if b.Len() > MaxLen {
		return "", fmt.Errorf("pattern longer than %d letters", MaxLen)
	}
	return b.String(), nil
}
