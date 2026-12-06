; Fibonacci numbers in BCD using the 6502's decimal mode (SED/ADC).
; Row k of the display shows fib(k) as 8 digit-pixels (digit d -> palette colour d, inner zeros grey,
; leading zeros black). Numbers are 4-byte little-endian packed BCD.
.equ FA = $10
.equ FB = $14
.equ FT = $18
.equ ROW = $20
.equ PL = $22
.equ PH = $23
.equ LEAD = $24
.equ TMP = $25

.org $0600
start:
        CLD
        LDA #0
        STA FA
        STA FA+1
        STA FA+2
        STA FA+3
        STA FB+1
        STA FB+2
        STA FB+3
        STA ROW
        LDA #1
        STA FB
@rows:  JSR draw
        SED
        CLC
        LDA FA
        ADC FB
        STA FT
        LDA FA+1
        ADC FB+1
        STA FT+1
        LDA FA+2
        ADC FB+2
        STA FT+2
        LDA FA+3
        ADC FB+3
        STA FT+3
        CLD
        LDX #3              ; A <- B, B <- T
@cp:    LDA FB,X
        STA FA,X
        LDA FT,X
        STA FB,X
        DEX
        BPL @cp
        INC ROW
        LDA ROW
        CMP #32
        BNE @rows
        BRK

draw:   LDA ROW
        LSR
        LSR
        LSR
        CLC
        ADC #2
        STA PH
        LDA ROW
        AND #7
        ASL
        ASL
        ASL
        ASL
        ASL
        STA PL
        LDY #0
        LDA #1
        STA LEAD
        LDX #3
@byte:  LDA FA,X
        LSR
        LSR
        LSR
        LSR
        JSR digit
        LDA FA,X
        AND #$0F
        JSR digit
        DEX
        BPL @byte
        RTS

digit:  BNE @nz
        LDA LEAD
        BNE @lead
        LDA #11             ; interior zero
        BNE @put
@lead:  LDA #0
        BEQ @put
@nz:    STA TMP
        LDA #0
        STA LEAD
        LDA TMP
@put:   STA (PL),Y
        INY
        RTS
