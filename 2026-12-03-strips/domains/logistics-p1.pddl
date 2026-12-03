(define (problem logistics-3c) (:domain logistics)
  (:objects c1 c2 c3 - city
            a1 a2 a3 - airport
            l1 l2 l3 - location
            t1 t2 t3 - truck
            plane1 - airplane
            p1 p2 p3 p4 - package)
  (:init (in-city a1 c1) (in-city l1 c1) (in-city a2 c2) (in-city l2 c2) (in-city a3 c3) (in-city l3 c3)
         (at t1 a1) (at t2 a2) (at t3 a3) (at plane1 a1)
         (at p1 l1) (at p2 l2) (at p3 a1) (at p4 l3))
  (:goal (and (at p1 l3) (at p2 a1) (at p3 l2) (at p4 l1))))
