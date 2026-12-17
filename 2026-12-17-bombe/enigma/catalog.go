// Package enigma is a historically exact simulator of the Wehrmacht Enigma I,
// the Kriegsmarine M3 and the four-rotor naval M4.
package enigma

// RotorSpec describes one wheel: its wiring (entry A..Z -> letter) and the
// window letters at which it carries the wheel to its left.
type RotorSpec struct {
	Name    string
	Wiring  string
	Notches string // window letters at which the next wheel is carried
	Greek   bool   // Beta/Gamma: fourth (non-stepping) wheel of the M4
}

// Rotors is the catalogue of wheels. Wirings are the standard published
// tables (e.g. Rijmenants, "Technical Details of the Enigma Machine").
var Rotors = map[string]RotorSpec{
	"I":     {"I", "EKMFLGDQVZNTOWYHXUSPAIBRCJ", "Q", false},
	"II":    {"II", "AJDKSIRUXBLHWTMCQGZNPYFVOE", "E", false},
	"III":   {"III", "BDFHJLCPRTXVZNYEIWGAKMUSQO", "V", false},
	"IV":    {"IV", "ESOVPZJAYQUIRHXLNFTGKDCMWB", "J", false},
	"V":     {"V", "VZBRGITYUPSDNHLXAWMJQOFECK", "Z", false},
	"VI":    {"VI", "JPGVOUMFYQBENHZRDKASXLICTW", "ZM", false},
	"VII":   {"VII", "NZJHGRCXMYSWBOUFAIVLPEKQDT", "ZM", false},
	"VIII":  {"VIII", "FKQHTLXOCBJSPDZRAMEWNIUYGV", "ZM", false},
	"BETA":  {"BETA", "LEYJVCNIXWPBQMDRTAKZGFUHOS", "", true},
	"GAMMA": {"GAMMA", "FSOKANUERHMBTIYCWLQPZXVGJD", "", true},
}

// Reflectors (Umkehrwalzen). B-THIN / C-THIN are only valid on the M4.
var Reflectors = map[string]string{
	"A":      "EJMZALYXVBWFCRQUONTSPIKHGD",
	"B":      "YRUHQSLDPXNGOKMIEBFZCWVJAT",
	"C":      "FVPJIAOYEDRZXWGCTKUQSBNMHL",
	"B-THIN": "ENKQAUYWJICOPBLMDXZVFTHRGS",
	"C-THIN": "RDOBJNTKVEHMLFCWZAXGYIPSUQ",
}

// StandardRotors are the five Army/Air Force wheels (I–V); a three-of-five
// choice gives the 60 wheel orders the Bombe had to search.
var StandardRotors = []string{"I", "II", "III", "IV", "V"}

// NavalRotors are the eight Kriegsmarine wheels (336 wheel orders).
var NavalRotors = []string{"I", "II", "III", "IV", "V", "VI", "VII", "VIII"}

// WheelOrders returns every ordered choice of three distinct wheels from set.
func WheelOrders(set []string) [][3]string {
	var out [][3]string
	for _, a := range set {
		for _, b := range set {
			for _, c := range set {
				if a != b && b != c && a != c {
					out = append(out, [3]string{a, b, c})
				}
			}
		}
	}
	return out
}
