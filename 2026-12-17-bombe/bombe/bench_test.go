package bombe

import (
	"testing"

	"bombe/enigma"
	"bombe/menu"
)

func BenchmarkScan(b *testing.B) {
	k, _ := enigma.ParseKey("B", "III-II-V", "RVZ", "EGM", "AI BL DQ EY FZ GU KS OR PT VW")
	plain := "SUPPLYCOLUMNDELAYEDBYHEAVYRAINTHEBRIDGEATTHERIVER"
	c := enigma.MustNew(k).Encrypt(plain)
	m, _ := menu.Best(c, plain[:16], 0, 14)
	s := newSearcher(m, true)
	refl, _ := enigma.ReflectorWiring("B", "", 0)
	t, _ := enigma.ScramblerTable([3]string{"I", "II", "III"}, refl)
	b.ResetTimer()
	for i := 0; i < b.N; i++ {
		s.scan(t, hyp{})
	}
}
