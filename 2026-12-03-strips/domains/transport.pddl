; Weighted road network: driving costs the road length, loading is cheap. Exercises :action-costs.
(define (domain transport)
  (:requirements :typing :action-costs :negative-preconditions)
  (:types location target locatable - object
          vehicle package - locatable)
  (:predicates (road ?l1 ?l2 - location) (at ?x - locatable ?v - location) (in ?x - package ?v - vehicle)
               (closed ?l - location))
  (:functions (total-cost) - number)
  (:action drive-short
    :parameters (?v - vehicle ?l1 ?l2 - location)
    :precondition (and (at ?v ?l1) (road ?l1 ?l2) (not (closed ?l2)))
    :effect (and (not (at ?v ?l1)) (at ?v ?l2) (increase (total-cost) 4)))
  (:action pick-up
    :parameters (?v - vehicle ?l - location ?p - package)
    :precondition (and (at ?v ?l) (at ?p ?l))
    :effect (and (not (at ?p ?l)) (in ?p ?v) (increase (total-cost) 1)))
  (:action drop
    :parameters (?v - vehicle ?l - location ?p - package)
    :precondition (and (at ?v ?l) (in ?p ?v))
    :effect (and (not (in ?p ?v)) (at ?p ?l) (increase (total-cost) 1)))
  (:action drive-fast
    :parameters (?v - vehicle ?l1 ?l2 - location)
    :precondition (and (at ?v ?l1) (road ?l1 ?l2) (not (closed ?l2)))
    :effect (and (not (at ?v ?l1)) (at ?v ?l2) (increase (total-cost) 1)))
  (:action open-road
    :parameters (?l - location)
    :precondition (closed ?l)
    :effect (and (not (closed ?l)) (increase (total-cost) 6))))
