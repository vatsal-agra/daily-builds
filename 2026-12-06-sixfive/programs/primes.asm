; Sieve of Eratosthenes over 0..1023, drawn on the 32x32 screen (cell n = row n/32, col n%32).
; Primes are white; composites are coloured by their smallest prime factor; 0 and 1 stay black.
; The sieve stores each composite's smallest prime factor in a 1 KiB table at $2000.
; (Tests compare the final flag table against an independent JavaScript sieve.)
.equ FLAGS = $2000
.equ SIEVE_I = $10
.equ JL = $11
.equ JH = $12
.equ PL = $20
.equ PH = $21
.equ SL = $22
.equ SH = $23

.org $0600
start:
        ; clear the flag table
        LDA #>FLAGS
        STA PH
        LDA #0
        STA PL
        LDX #4
@pg:    LDY #0
        TYA
@z:     STA (PL),Y
        INY
        BNE @z
        INC PH
        DEX
        BNE @pg
        ; for i = 2..31: if i is prime, mark 2i, 3i, ... < 1024 with i (if unmarked)
        LDX #2
@i:     LDA FLAGS,X
        BNE @next           ; composite -> skip
        STX SIEVE_I
        TXA
        ASL                 ; j = 2*i  (i < 32, so fits in 6 bits)
        STA JL
        LDA #0
        STA JH
@mark:  LDA JH
        CLC
        ADC #>FLAGS
        STA PH
        LDA JL
        STA PL
        LDY #0
        LDA (PL),Y
        BNE @have
        LDA SIEVE_I
        STA (PL),Y
@have:  LDA JL
        CLC
        ADC SIEVE_I
        STA JL
        BCC @nc
        INC JH
@nc:    LDA JH
        CMP #4              ; j < 1024  <=>  high byte < 4
        BCC @mark
@next:  INX
        CPX #32
        BNE @i
        ; draw
        LDA #<FLAGS
        STA SL
        LDA #>FLAGS
        STA SH
        LDA #0
        STA PL
        LDA #2
        STA PH
        LDX #4
@page:  LDY #0
@px:    LDA (SL),Y
        BEQ @prime
        AND #7
        ORA #8              ; composite colour from smallest prime factor
        BNE @put
@prime: LDA #1
@put:   STA (PL),Y
        INY
        BNE @px
        INC SH
        INC PH
        DEX
        BNE @page
        LDA #0
        STA $0200           ; 0 and 1 are not prime
        STA $0201
        BRK
