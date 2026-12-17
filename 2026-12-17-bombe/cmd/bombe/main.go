// Command bombe is the CLI of the Enigma cryptanalysis lab.
package main

import (
	"errors"
	"flag"
	"fmt"
	"io"
	"os"
	"strings"
)

const usage = `bombe — Enigma simulator and Turing–Welchman Bombe

usage:
  bombe encrypt [key flags] [TEXT | -]        encipher/decipher (Enigma is reciprocal)
  bombe drag    --crib WORDS [CIPHER | -]     crib positions that do not crash, best menus first
  bombe menu    --crib WORDS --at N [CIPHER]  show the menu (letter graph) for a crib position
  bombe run     --crib WORDS --at N [CIPHER]  run the Bombe only and list confirmed stops
  bombe break   --crib WORDS [--at N] [CIPHER] full attack: menu → Bombe → checking machine → key
  bombe demo    [--seed N]                    encrypt a message under a random key, then break it
  bombe solve   [CIPHER | -]                  ciphertext-only attack (no crib; long messages, few cables)
  bombe experiment [--trials N]               false stops with vs without Welchman's diagonal board
  bombe serve   [--addr HOST:PORT]            browser UI (Enigma, Bombe, ciphertext-only)

Bombe flags (run/break): --orders army|naval|I-II-III,...  --reflectors B,C
  --greek BETA|GAMMA (M4)  --no-turnover  --double-step  --menu-len N  --quiet

key flags (encrypt):
  --reflector B|C|A|B-THIN|C-THIN   --rotors I-II-III (or BETA-I-II-III for M4)
  --rings AAA | 01-01-01            --pos AAA       --plug "AB CD EF"

TEXT/CIPHER may be given as arguments, as "-" (stdin) or with --file PATH.
Run "bombe <command> -h" for every flag.`

func main() {
	if len(os.Args) < 2 {
		fmt.Fprintln(os.Stderr, usage)
		os.Exit(2)
	}
	cmd, args := os.Args[1], os.Args[2:]
	var err error
	switch cmd {
	case "encrypt", "decrypt", "enc", "dec":
		err = cmdEncrypt(args, os.Stdout)
	case "drag":
		err = cmdDrag(args, os.Stdout)
	case "menu":
		err = cmdMenu(args, os.Stdout)
	case "run":
		err = cmdRun(args, os.Stdout)
	case "break":
		err = cmdBreak(args, os.Stdout)
	case "demo":
		err = cmdDemo(args, os.Stdout)
	case "solve":
		err = cmdSolve(args, os.Stdout)
	case "experiment":
		err = cmdExperiment(args, os.Stdout)
	case "serve":
		err = cmdServe(args, os.Stdout)
	case "help", "-h", "--help":
		fmt.Println(usage)
		return
	default:
		err = fmt.Errorf("unknown command %q\n\n%s", cmd, usage)
	}
	if err != nil {
		if errors.Is(err, flag.ErrHelp) {
			os.Exit(0)
		}
		fmt.Fprintln(os.Stderr, "error:", err)
		os.Exit(1)
	}
}

// positionals holds each flag set's non-flag arguments.
var positionals = map[*flag.FlagSet][]string{}

// parse parses flags anywhere on the command line (Go's flag package stops
// at the first non-flag, which would silently turn "TEXT --rotors II-IV-V"
// into plaintext). A literal "--" ends flag parsing.
func parse(fs *flag.FlagSet, args []string) error {
	var pos []string
	for {
		if err := fs.Parse(args); err != nil {
			return err
		}
		rest := fs.Args()
		if len(rest) == 0 {
			break
		}
		if rest[0] == "--" {
			pos = append(pos, rest[1:]...)
			break
		}
		pos = append(pos, rest[0])
		args = rest[1:]
	}
	positionals[fs] = pos
	return nil
}

// readText collects the text operand: positional args joined, "-" for
// stdin, or --file (never a mixture).
func readText(fs *flag.FlagSet, file string) (string, error) {
	rest := positionals[fs]
	if file != "" {
		if len(rest) > 0 {
			return "", errors.New("give the text either with --file or as arguments, not both")
		}
		b, err := os.ReadFile(file)
		if err != nil {
			return "", err
		}
		return string(b), nil
	}
	for _, r := range rest {
		if r == "-" && len(rest) > 1 {
			return "", errors.New(`"-" (read stdin) cannot be combined with other text arguments`)
		}
	}
	if len(rest) == 1 && rest[0] == "-" || len(rest) == 0 {
		st, _ := os.Stdin.Stat()
		if len(rest) == 0 && st != nil && st.Mode()&os.ModeCharDevice != 0 {
			return "", errors.New("no text given (pass it as an argument, '-' for stdin, or --file)")
		}
		b, err := io.ReadAll(os.Stdin)
		if err != nil {
			return "", err
		}
		return string(b), nil
	}
	return strings.Join(rest, " "), nil
}

// groups formats text in five-letter groups, as Enigma traffic was sent.
func groups(s string, perLine int) string {
	var b strings.Builder
	for i := 0; i < len(s); i += 5 {
		if i > 0 {
			if perLine > 0 && (i/5)%perLine == 0 {
				b.WriteByte('\n')
			} else {
				b.WriteByte(' ')
			}
		}
		end := i + 5
		if end > len(s) {
			end = len(s)
		}
		b.WriteString(s[i:end])
	}
	return b.String()
}
