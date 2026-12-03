; The goal needs the alarm both on and off: invisible to the delete relaxation
; (each half is reachable), so only exhausting the state space proves it unsolvable.
(define (problem doors-contradiction) (:domain doors)
  (:objects c1 c2 - cell k - key)
  (:init (at c1) (adj c1 c2) (adj c2 c1) (locked c2) (key-at k c1) (opens k c2))
  (:goal (and (alarm) (not (alarm)))))
