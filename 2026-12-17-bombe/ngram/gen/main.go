// Command gen builds ngram/english.bin.gz — English letter bigram and trigram
// counts — from plain-text corpora (letters only, case folded, non-letters
// dropped). The shipped table was built from three public-domain Project
// Gutenberg novels via their GITenberg mirrors:
//
//	https://raw.githubusercontent.com/GITenberg/Pride-and-Prejudice_1342/master/1342.txt
//	https://raw.githubusercontent.com/GITenberg/The-Adventures-of-Sherlock-Holmes_1661/master/1661.txt
//	https://raw.githubusercontent.com/GITenberg/Moby-Dick--Or-The-Whale_2701/master/2701.txt
//
// Usage: go run ./ngram/gen corpus1.txt corpus2.txt ... > ngram/english.bin.gz
package main

import (
	"bufio"
	"compress/gzip"
	"encoding/binary"
	"fmt"
	"os"
	"strings"
)

func main() {
	if len(os.Args) < 2 {
		fmt.Fprintln(os.Stderr, "usage: gen corpus.txt... > english.bin.gz")
		os.Exit(2)
	}
	var bi [676]uint32
	var tri [17576]uint32
	var uni [26]uint32
	total := 0
	for _, path := range os.Args[1:] {
		data, err := os.ReadFile(path)
		if err != nil {
			fmt.Fprintln(os.Stderr, err)
			os.Exit(1)
		}
		text := string(data)
		// Strip Project Gutenberg boilerplate when present.
		if i := strings.Index(text, "*** START"); i >= 0 {
			if j := strings.Index(text[i:], "\n"); j >= 0 {
				text = text[i+j:]
			}
		}
		if i := strings.Index(text, "*** END"); i >= 0 {
			text = text[:i]
		}
		var a, b = -1, -1
		for _, r := range text {
			if r >= 'a' && r <= 'z' {
				r -= 32
			}
			if r < 'A' || r > 'Z' {
				continue
			}
			c := int(r - 'A')
			uni[c]++
			total++
			if b >= 0 {
				bi[b*26+c]++
				if a >= 0 {
					tri[(a*26+b)*26+c]++
				}
			}
			a, b = b, c
		}
	}
	w := bufio.NewWriter(os.Stdout)
	gz, _ := gzip.NewWriterLevel(w, gzip.BestCompression)
	binary.Write(gz, binary.LittleEndian, uni)
	binary.Write(gz, binary.LittleEndian, bi)
	binary.Write(gz, binary.LittleEndian, tri)
	gz.Close()
	w.Flush()
	fmt.Fprintf(os.Stderr, "%d letters\n", total)
}
