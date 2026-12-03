package main

import (
	"fmt"
	"strings"
)

// Node is an s-expression: either an atom or a list.
type SX struct {
	Atom   string
	List   []*SX
	IsList bool
	Line   int
}

func (n *SX) String() string {
	if !n.IsList {
		return n.Atom
	}
	parts := make([]string, len(n.List))
	for i, c := range n.List {
		parts[i] = c.String()
	}
	return "(" + strings.Join(parts, " ") + ")"
}

// Head returns the first atom of a list ("" if not a list / empty / head is a list).
func (n *SX) Head() string {
	if n.IsList && len(n.List) > 0 && !n.List[0].IsList {
		return n.List[0].Atom
	}
	return ""
}

type SyntaxError struct {
	Line int
	Msg  string
}

func (e *SyntaxError) Error() string { return fmt.Sprintf("line %d: %s", e.Line, e.Msg) }

func errAt(line int, f string, a ...any) error {
	return &SyntaxError{Line: line, Msg: fmt.Sprintf(f, a...)}
}

// ParseSexprs reads all top-level expressions. PDDL is case-insensitive, so atoms are lowercased.
// Comments start with ';' and run to end of line.
func ParseSexprs(src string) ([]*SX, error) {
	var toks []struct {
		s    string
		line int
	}
	line := 1
	i := 0
	for i < len(src) {
		c := src[i]
		switch {
		case c == '\n':
			line++
			i++
		case c == ' ' || c == '\t' || c == '\r':
			i++
		case c == ';':
			for i < len(src) && src[i] != '\n' {
				i++
			}
		case c == '(' || c == ')':
			toks = append(toks, struct {
				s    string
				line int
			}{string(c), line})
			i++
		default:
			j := i
			for j < len(src) && !strings.ContainsRune(" \t\r\n();", rune(src[j])) {
				j++
			}
			toks = append(toks, struct {
				s    string
				line int
			}{strings.ToLower(src[i:j]), line})
			i = j
		}
	}
	var out []*SX
	pos := 0
	var parse func() (*SX, error)
	parse = func() (*SX, error) {
		t := toks[pos]
		pos++
		switch t.s {
		case ")":
			return nil, errAt(t.line, "unexpected ')'")
		case "(":
			n := &SX{IsList: true, Line: t.line}
			for {
				if pos >= len(toks) {
					return nil, errAt(t.line, "unclosed '(' opened here")
				}
				if toks[pos].s == ")" {
					pos++
					return n, nil
				}
				c, err := parse()
				if err != nil {
					return nil, err
				}
				n.List = append(n.List, c)
			}
		}
		return &SX{Atom: t.s, Line: t.line}, nil
	}
	for pos < len(toks) {
		n, err := parse()
		if err != nil {
			return nil, err
		}
		out = append(out, n)
	}
	return out, nil
}
