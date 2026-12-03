; Keys and doors: uses negative preconditions, equality and a negative goal.
(define (domain doors)
  (:requirements :strips :typing :negative-preconditions :equality)
  (:types cell key)
  (:predicates (at ?c - cell) (adj ?a ?b - cell) (locked ?c - cell) (key-at ?k - key ?c - cell)
               (has ?k - key) (opens ?k - key ?c - cell) (alarm))
  (:action move
    :parameters (?a ?b - cell)
    :precondition (and (at ?a) (adj ?a ?b) (not (locked ?b)) (not (= ?a ?b)))
    :effect (and (not (at ?a)) (at ?b)))
  (:action take
    :parameters (?k - key ?c - cell)
    :precondition (and (at ?c) (key-at ?k ?c))
    :effect (and (has ?k) (not (key-at ?k ?c))))
  (:action unlock
    :parameters (?k - key ?from ?door - cell)
    :precondition (and (at ?from) (adj ?from ?door) (has ?k) (opens ?k ?door) (locked ?door))
    :effect (not (locked ?door)))
  (:action smash
    :parameters (?from ?door - cell)
    :precondition (and (at ?from) (adj ?from ?door) (locked ?door))
    :effect (and (not (locked ?door)) (alarm)))
  (:action silence
    :parameters ()
    :precondition (alarm)
    :effect (not (alarm))))
