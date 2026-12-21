import os
import sys

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
sys.path.insert(0, ROOT)
EX = os.path.join(ROOT, "examples")
FX = os.path.join(ROOT, "tests", "fixtures")


def ex(name):
    return os.path.join(EX, name)


def fx(name):
    return os.path.join(FX, name)
