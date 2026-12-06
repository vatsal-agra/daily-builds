; Sixfive self-test: a 6502 program, assembled by our own assembler, that checks the emulated CPU from
; the inside. Every check ends with a compare whose verdict is the Z flag, then `JSR chk`, which counts
; checks and failures and records the number of each failing check at $0300,... Run it with:
;     node cli.js test
; Flag checks use the idiom  PHP / PLA / AND #mask / CMP #expected  (PHP always pushes B=1, so masks avoid B).
.equ test_count = $F0
.equ fail_count = $F1
.equ tmp = $F3
.equ ptr = $F4

.org $0600
start:  CLD
        LDX #$FF
        TXS
        LDA #0
        STA test_count
        STA fail_count

        ; ---- N / Z from loads
        LDA #0
        PHP
        PLA
        AND #$82
        CMP #$02            ; Z=1 N=0
        JSR chk
        LDA #$80
        PHP
        PLA
        AND #$82
        CMP #$80            ; Z=0 N=1
        JSR chk

        ; ---- binary ADC
        CLC
        LDA #$50
        ADC #$50
        PHP                 ; capture flags BEFORE any compare disturbs them
        STA tmp
        PLA
        AND #$C3
        CMP #$C0            ; N=1 V=1 Z=0 C=0
        JSR chk
        LDA tmp
        CMP #$A0
        JSR chk
        SEC
        LDA #$FF
        ADC #$01            ; $FF+1+1 = $101
        PHP
        STA tmp
        PLA
        AND #$43
        CMP #$01            ; C=1 V=0 Z=0
        JSR chk
        LDA tmp
        CMP #$01
        JSR chk

        ; ---- binary SBC
        SEC
        LDA #$10
        SBC #$20
        PHP
        STA tmp
        PLA
        AND #$81
        CMP #$80            ; N=1 C=0 (borrow)
        JSR chk
        LDA tmp
        CMP #$F0
        JSR chk
        SEC
        LDA #$80
        SBC #$01            ; -128 - 1 overflows
        PHP
        PLA
        AND #$41
        CMP #$41            ; V=1 C=1
        JSR chk

        ; ---- decimal mode
        SED
        CLC
        LDA #$19
        ADC #$28
        CMP #$47
        JSR chk
        SEC
        LDA #$99
        ADC #$00            ; 99 + 0 + 1 = 100 -> $00, C=1
        PHP
        STA tmp
        PLA
        AND #$01
        CMP #$01
        JSR chk
        LDA tmp
        CMP #$00
        JSR chk
        SEC
        LDA #$42
        SBC #$17
        CMP #$25
        JSR chk
        CLC
        LDA #$00
        SBC #$01            ; 0 - 1 - 1 = -2 -> $98 with borrow
        CMP #$98
        JSR chk
        CLD

        ; ---- logic and shifts
        LDA #$F0
        AND #$3C
        CMP #$30
        JSR chk
        LDA #$0F
        ORA #$30
        CMP #$3F
        JSR chk
        LDA #$FF
        EOR #$0F
        CMP #$F0
        JSR chk
        LDA #$81
        ASL
        PHP
        STA tmp
        PLA
        AND #$01
        CMP #$01            ; bit 7 shifted into C
        JSR chk
        LDA tmp
        CMP #$02
        JSR chk
        SEC
        LDA #$02
        ROR
        CMP #$81
        JSR chk
        LDA #$01
        LSR
        PHP
        PLA
        AND #$03
        CMP #$03            ; C=1 Z=1
        JSR chk

        ; ---- memory addressing modes
        LDA #$5A
        STA $20
        LDX #$03
        STA $30,X           ; $33
        LDA $33
        CMP #$5A
        JSR chk
        LDA #$00
        STA ptr
        LDA #$04
        STA ptr+1           ; ptr -> $0400
        LDY #$07
        LDA #$C3
        STA (ptr),Y         ; $0407
        LDA $0407
        CMP #$C3
        JSR chk
        LDX #$FE
        LDA #$11
        STA $0402,X         ; $0500
        LDA $0500
        CMP #$11
        JSR chk
        LDA #$6E            ; (zp,X): pointer at $F2+2 = ptr -> $0400
        STA $0400
        LDX #$02
        LDA ($F2,X)
        CMP #$6E
        JSR chk
        LDA #$FF
        STA $0A00           ; INC / DEC memory
        INC $0A00
        LDA $0A00
        CMP #$00
        JSR chk
        DEC $0A00
        LDA $0A00
        CMP #$FF
        JSR chk

        ; ---- compare, BIT, transfers
        LDA #$40
        CMP #$40
        PHP
        PLA
        AND #$03
        CMP #$03            ; Z=1 C=1
        JSR chk
        LDX #$05
        CPX #$06
        PHP
        PLA
        AND #$81
        CMP #$80            ; N=1 C=0
        JSR chk
        LDA #$C0
        STA $40
        LDA #$01
        BIT $40
        PHP
        PLA
        AND #$C2
        CMP #$C2            ; N=1 V=1 Z=1
        JSR chk
        LDA #$7E
        TAX
        TAY
        INX
        DEY
        TXA
        CMP #$7F
        JSR chk
        TYA
        CMP #$7D
        JSR chk
        TSX
        CPX #$FF            ; SP was set to $FF at start
        JSR chk
        LDX #$A0
        TXS
        TSX
        CPX #$A0
        JSR chk
        LDX #$FF
        TXS

        ; ---- stack and subroutines
        LDA #$37
        PHA
        LDA #$00
        PLA
        CMP #$37
        JSR chk
        LDX #0
        JSR sub1            ; sub1 sets X=1, calls sub2 which sets X=2
        CPX #$02
        JSR chk
        LDA #$00
        JSR sub3            ; JSR/RTS return address must be 'next instruction' exactly
        CMP #$99
        JSR chk

        ; ---- branches (taken / not taken / backward)
        LDA #0
        BEQ b1
        LDA #1              ; skipped
b1:     CMP #0
        JSR chk
        LDX #5
        LDA #0
bl:     CLC
        ADC #3
        DEX
        BNE bl
        CMP #15
        JSR chk
        SEC
        BCC bad1
        LDA #7              ; not taken BCC falls through
        CMP #7
        JSR chk
        JMP bn
bad1:   LDA #1
        CMP #0
        JSR chk
bn:     LDA #$80
        BPL bad2
        BMI ok2
bad2:   LDA #1
ok2:    CMP #$80
        JSR chk

        ; ---- BRK / RTI through the IRQ vector
        LDA #0
        STA $0B00
        BRK
        .byte $EA           ; BRK signature byte, skipped by RTI
        LDA $0B00
        CMP #$5C
        JSR chk

        ; ---- JMP indirect through a pointer
        LDA #<jt
        STA $0B10
        LDA #>jt
        STA $0B11
        JMP ($0B10)
        LDA #1
        JMP fin
jt:     LDA #$21
        CMP #$21
        JSR chk

fin:    NOP
finished: JMP finished

; ---------------------------------------------------------------- helpers
; chk: Z flag = pass. Counts checks, records failure numbers.
chk:    PHP
        INC test_count
        PLP
        BEQ @pass
        LDX fail_count
        LDA test_count
        STA $0300,X
        INC fail_count
@pass:  RTS

sub1:   LDX #1
        JSR sub2
        RTS
sub2:   LDX #2
        RTS
sub3:   LDA #$99
        RTS

irq:    LDA #$5C
        STA $0B00
        RTI

.org $FFFA
.word 0
.word start
.word irq
