package life

import "sort"

// Library holds well-known patterns as RLE.
var Library = map[string]string{
	"blinker":        "x = 3, y = 1, rule = B3/S23\n3o!",
	"block":          "x = 2, y = 2, rule = B3/S23\n2o$2o!",
	"glider":         "x = 3, y = 3, rule = B3/S23\nbob$2bo$3o!",
	"lwss":           "x = 5, y = 4, rule = B3/S23\nbo2bo$o4b$o3bo$4o!",
	"rpentomino":     "x = 3, y = 3, rule = B3/S23\nb2o$2ob$bo!",
	"acorn":          "x = 7, y = 3, rule = B3/S23\nbo5b$3bo3b$2o2b3o!",
	"diehard":        "x = 8, y = 3, rule = B3/S23\n6bob$2o6b$bo3b3o!",
	"pentadecathlon": "x = 8, y = 3, rule = B3/S23\n2bo4bo$2ob4ob2o$2bo4bo!",
	"gun":            "x = 36, y = 9, rule = B3/S23\n24bo11b$22bobo11b$12b2o6b2o12b2o$11bo3bo4b2o12b2o$2o8bo5bo3b2o14b$2o8bo3bob2o4bobo11b$10bo5bo7bo11b$11bo3bo20b$12b2o!",
}

// LibraryNames lists the built-in patterns alphabetically.
func LibraryNames() []string {
	out := make([]string, 0, len(Library))
	for k := range Library {
		out = append(out, k)
	}
	sort.Strings(out)
	return out
}
