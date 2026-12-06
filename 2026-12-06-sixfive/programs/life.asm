; speed: 5
; Conway's Game of Life on a 32x32 torus (wraps on both axes). White = alive.
; Press any key to reseed with random cells. Each generation is computed into a buffer at $2000
; and then copied to the screen. total = 3x3 block sum; next alive <=> total==3 or (alive and total==4).
.equ RND = $FE
.equ KEY = $FF
.equ NEXT = $2000
.equ CX = $10
.equ CY = $11
.equ CNT = $12
.equ QY = $13
.equ RL = $14
.equ SELF = $15
.equ SL = $22
.equ SH = $23
.equ PL = $20
.equ PH = $21

.org $0600
start:  JSR seed
gen:    LDA KEY
        BEQ @nokey
        LDA #0
        STA KEY
        JSR seed
@nokey: LDA #0
        STA CY
@row:   LDA #0
        STA CX
@col:   LDA #0
        STA CNT
        LDA CY
        SEC
        SBC #1
        AND #31
        STA QY
        JSR sumrow
        LDA CY
        STA QY
        JSR sumrow
        LDA CY
        CLC
        ADC #1
        AND #31
        STA QY
        JSR sumrow
        ; SELF = screen[CY][CX]
        LDA CY
        STA QY
        JSR rowbase
        LDA CX
        ORA RL
        STA PL
        LDY #0
        LDA (PL),Y
        STA SELF
        LDA CNT
        CMP #3
        BEQ @alive
        CMP #4
        BNE @dead
        LDA SELF
        BEQ @dead
@alive: LDA #1
        BNE @st
@dead:  LDA #0
@st:    PHA
        LDA CY              ; NEXT[CY][CX]
        LSR
        LSR
        LSR
        CLC
        ADC #>NEXT
        STA PH
        LDA CY
        AND #7
        ASL
        ASL
        ASL
        ASL
        ASL
        ORA CX
        STA PL
        PLA
        LDY #0
        STA (PL),Y
        INC CX
        LDA CX
        CMP #32
        BNE @col
        INC CY
        LDA CY
        CMP #32
        BNE @row
        ; copy NEXT -> screen, counting live cells (CNT = OR of all cells)
        LDA #<NEXT
        STA SL
        LDA #>NEXT
        STA SH
        LDA #0
        STA PL
        STA CNT
        LDA #2
        STA PH
        LDX #4
@pg:    LDY #0
@cp:    LDA (SL),Y
        STA (PL),Y
        ORA CNT
        STA CNT
        INY
        BNE @cp
        INC SH
        INC PH
        DEX
        BNE @pg
        LDA CNT
        BNE @go
        JSR seed            ; everything died: reseed
@go:    JMP gen

; rowbase: PH = screen hi for row QY, RL = low-byte base for that row
rowbase:
        LDA QY
        LSR
        LSR
        LSR
        CLC
        ADC #2
        STA PH
        LDA QY
        AND #7
        ASL
        ASL
        ASL
        ASL
        ASL
        STA RL
        RTS
; sumrow: CNT += cells (CX-1, CX, CX+1) of row QY
sumrow: JSR rowbase
        LDY #0
        LDA CX
        SEC
        SBC #1
        AND #31
        ORA RL
        STA PL
        LDA (PL),Y
        CLC
        ADC CNT
        STA CNT
        LDA CX
        ORA RL
        STA PL
        LDA (PL),Y
        CLC
        ADC CNT
        STA CNT
        LDA CX
        CLC
        ADC #1
        AND #31
        ORA RL
        STA PL
        LDA (PL),Y
        CLC
        ADC CNT
        STA CNT
        RTS

; seed: random 25% density
seed:   LDA #0
        STA PL
        LDA #2
        STA PH
        LDX #4
@pg:    LDY #0
@c:     LDA RND
        AND #3
        BNE @dead
        LDA #1
        BNE @s
@dead:  LDA #0
@s:     STA (PL),Y
        INY
        BNE @c
        INC PH
        DEX
        BNE @pg
        RTS
