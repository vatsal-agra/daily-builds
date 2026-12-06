; SNAKE for the Sixfive machine -- 6502 assembly
; Controls: W A S D (arrow keys in the web UI). Eat red food. Walls and yourself are fatal.
; After game over press any key to restart.
; Display: 32x32 at $0200, one byte per pixel (palette index).  $FF = last key, $FE = random.

.equ KEY    = $FF
.equ RND    = $FE
.equ PTRL   = $20       ; 16-bit pointer into the screen
.equ PTRH   = $21
.equ PX     = $30       ; plot arguments
.equ PY     = $31
.equ COL    = $32
.equ NX     = $33       ; new head position
.equ NY     = $34
.equ DIR    = $35       ; 1=up 2=right 4=down 8=left
.equ HEAD   = $36       ; ring-buffer indices (wrap at 256)
.equ TAIL   = $37
.equ SCORE  = $38
.equ GROW   = $39
.equ TMP    = $3A
.equ XS     = $1000     ; ring buffers of body x / y (above the code)
.equ YS     = $1100
.equ WALL   = 12
.equ BODY   = 5
.equ HEADC  = 13
.equ FOOD   = 2
.equ SCOREC = 7
.equ WINSCORE = 200     ; ring buffers hold 256 segments, so the game ends well before they could overflow

.org $0600
start:
        LDX #$FF
        TXS
        JSR init
main:   JSR input
        JSR move
        JSR delay
        JMP main

; ---------------------------------------------------------------- init
init:
        LDA #$02
        STA PTRH
        LDA #0
        STA PTRL
        LDX #4
@page:  LDY #0
        TYA
@clr:   STA (PTRL),Y
        INY
        BNE @clr
        INC PTRH
        DEX
        BNE @page
        ; border
        LDX #0
@bord:  LDA #WALL
        STA COL
        STX PX
        LDA #0
        STA PY
        JSR plot
        LDA #31
        STA PY
        JSR plot
        STX PY
        LDA #0
        STA PX
        JSR plot
        LDA #31
        STA PX
        JSR plot
        INX
        CPX #32
        BNE @bord
        ; snake of length 3 at (14..16, 16) heading right
        LDX #0
@mk:    TXA
        CLC
        ADC #14
        STA XS,X
        STA PX
        LDA #16
        STA YS,X
        STA PY
        LDA #BODY
        STA COL
        JSR plot
        INX
        CPX #3
        BNE @mk
        LDA #HEADC
        STA COL
        JSR plot            ; PX,PY still hold the last segment
        LDA #2
        STA HEAD
        STA DIR
        LDA #0
        STA TAIL
        STA SCORE
        STA KEY
        JSR placefood
        RTS

; ---------------------------------------------------------------- screen helpers
; pixaddr: PTR = $0200 + PY*32 + PX
pixaddr:
        LDA PY
        LSR
        LSR
        LSR
        CLC
        ADC #$02
        STA PTRH
        LDA PY
        AND #7
        ASL
        ASL
        ASL
        ASL
        ASL
        ORA PX
        STA PTRL
        RTS
; plot: pixel (PX,PY) = COL.  Preserves X.
plot:
        JSR pixaddr
        LDY #0
        LDA COL
        STA (PTRL),Y
        RTS

; ---------------------------------------------------------------- input
input:
        LDA KEY
        BEQ @done
        LDY #0
        STY KEY
        LDX #1
        CMP #'w'
        BEQ @set
        LDX #2
        CMP #'d'
        BEQ @set
        LDX #4
        CMP #'s'
        BEQ @set
        LDX #8
        CMP #'a'
        BNE @done
@set:   STX TMP
        TXA
        ORA DIR
        CMP #5              ; up|down
        BEQ @done
        CMP #10             ; right|left
        BEQ @done
        LDA TMP
        STA DIR
@done:  RTS

; ---------------------------------------------------------------- move
move:
        LDX HEAD
        LDA XS,X
        STA NX
        LDA YS,X
        STA NY
        LDA DIR
        LSR
        BCC @r
        DEC NY
        JMP @go
@r:     LSR
        BCC @d
        INC NX
        JMP @go
@d:     LSR
        BCC @l
        INC NY
        JMP @go
@l:     DEC NX
@go:    LDA NX
        STA PX
        LDA NY
        STA PY
        JSR pixaddr
        LDY #0
        LDA (PTRL),Y
        BEQ @free
        CMP #FOOD
        BEQ @eat
        JMP gameover
@eat:   LDA #1
        BNE @adv
@free:  LDA #0
@adv:   STA GROW
        ; old head becomes body
        LDX HEAD
        LDA XS,X
        STA PX
        LDA YS,X
        STA PY
        LDA #BODY
        STA COL
        JSR plot
        ; push new head
        INC HEAD
        LDX HEAD
        LDA NX
        STA XS,X
        STA PX
        LDA NY
        STA YS,X
        STA PY
        LDA #HEADC
        STA COL
        JSR plot
        LDA GROW
        BNE @grew
        LDX TAIL            ; erase tail
        LDA XS,X
        STA PX
        LDA YS,X
        STA PY
        LDA #0
        STA COL
        JSR plot
        INC TAIL
        RTS
@grew:  INC SCORE
        LDA SCORE
        CMP #31
        BCS @nobar
        STA PX              ; score bar along the top wall
        LDA #0
        STA PY
        LDA #SCOREC
        STA COL
        JSR plot
@nobar: LDA SCORE
        CMP #WINSCORE
        BCS win
        JSR placefood
        RTS

; ---------------------------------------------------------------- food
placefood:
@try:   LDA RND
        AND #31
        BEQ @try
        CMP #31
        BEQ @try
        STA PX
@y:     LDA RND
        AND #31
        BEQ @y
        CMP #31
        BEQ @y
        STA PY
        JSR pixaddr
        LDY #0
        LDA (PTRL),Y
        BNE @try
        LDA #FOOD
        STA COL
        JSR plot
        RTS

; ---------------------------------------------------------------- game over
win:    LDA #5              ; green snake = victory
        BNE finish
gameover:
        LDA #FOOD           ; red snake = defeat
finish: STA TMP
        LDX TAIL
@p:     LDA XS,X
        STA PX
        LDA YS,X
        STA PY
        LDA TMP
        STA COL
        JSR plot
        CPX HEAD
        BEQ @w
        INX
        JMP @p
@w:     LDA #0
        STA KEY
@wait:  LDA KEY
        BEQ @wait
        JMP start

; ---------------------------------------------------------------- delay (faster as score grows)
delay:
        LDA SCORE
        CMP #31
        BCC @s
        LDA #30
@s:     ASL
        STA TMP
        LDA #100
        SEC
        SBC TMP
        TAY
@o:     LDX #0
@i:     DEX
        BNE @i
        DEY
        BNE @o
        RTS
