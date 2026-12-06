; speed: 20
; Plasma: three triangle waves summed per pixel, mapped through a colour ramp. Redraws forever.
.equ T = $10
.equ PXV = $11
.equ PYV = $12
.equ S = $13
.equ TMP = $14
.equ PL = $20
.equ PH = $21

.org $0600
start:  LDA #0
        STA T
frame:  LDA #2
        STA PH
        LDA #0
        STA PL
        STA PYV
@row:   LDA #0
        STA PXV
@col:   LDA PXV
        ASL
        ASL
        ASL
        CLC
        ADC T
        JSR tri
        LSR
        LSR
        STA S
        LDA PYV
        ASL
        ASL
        ASL
        SEC
        SBC T
        JSR tri
        LSR
        LSR
        CLC
        ADC S
        STA S
        LDA PXV
        CLC
        ADC PYV
        ASL
        ASL
        STA TMP
        LDA T
        ASL
        CLC
        ADC TMP
        JSR tri
        LSR
        LSR
        CLC
        ADC S
        LSR
        LSR
        LSR
        TAX
        LDA ramp,X
        LDY #0
        STA (PL),Y
        INC PL
        BNE @nc
        INC PH
@nc:    INC PXV
        LDA PXV
        CMP #32
        BNE @col
        INC PYV
        LDA PYV
        CMP #32
        BEQ @done
        JMP @row
@done:  INC T
        INC T
        INC T
        JMP frame

; triangle wave: A (0..255) -> 0..127
tri:    CMP #128
        BCC @ok
        EOR #$FF
@ok:    RTS

ramp:   .byte 6, 6, 14, 3, 5, 13, 7, 8, 10, 4, 2, 2, 2, 2, 2, 2
