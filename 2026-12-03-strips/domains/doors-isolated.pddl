; c3 has no neighbours: the goal is unreachable even in the delete relaxation.
(define (problem doors-isolated) (:domain doors)
  (:objects c1 c2 c3 - cell k - key)
  (:init (at c1) (adj c1 c2) (adj c2 c1) (key-at k c1) (opens k c2))
  (:goal (at c3)))
