; Sussman anomaly.
(define (problem sussman) (:domain blocksworld)
  (:objects a b c)
  (:init (clear c) (ontable a) (on c a) (ontable b) (clear b) (handempty))
  (:goal (and (on a b) (on b c))))
