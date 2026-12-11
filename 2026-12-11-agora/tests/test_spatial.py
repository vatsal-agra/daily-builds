import struct
import unittest
import zlib

from agora.png import decode_png_size, encode_png
from agora.single import MethodError
from agora.spatial import Cand, format_simulation, simulate, yee_grid, yee_png


class PNG(unittest.TestCase):
    def test_valid_chunks(self):
        data = encode_png(3, 2, [[(255, 0, 0)] * 3, [(0, 0, 255)] * 3])
        self.assertEqual(decode_png_size(data), (3, 2))
        pos = 8
        tags = []
        while pos < len(data):
            ln, = struct.unpack(">I", data[pos:pos + 4])
            tag, body = data[pos + 4:pos + 8], data[pos + 8:pos + 8 + ln]
            crc, = struct.unpack(">I", data[pos + 8 + ln:pos + 12 + ln])
            self.assertEqual(crc, zlib.crc32(tag + body) & 0xFFFFFFFF)
            tags.append(tag)
            if tag == b"IDAT":
                raw = zlib.decompress(body)
                self.assertEqual(raw[:4], bytes([0, 255, 0, 0]))
            pos += 12 + ln
        self.assertEqual(tags, [b"IHDR", b"IDAT", b"IEND"])
        with self.assertRaises(ValueError):
            encode_png(2, 2, [[(0, 0, 0)]])


class Yee(unittest.TestCase):
    C = [Cand("A", 0.2, 0.2), Cand("B", 0.8, 0.2), Cand("C", 0.5, 0.85)]

    def test_each_candidate_wins_its_own_corner(self):
        for m in ["plurality", "irv", "schulze", "score", "borda"]:
            grid, _ = yee_grid(self.C, m, res=16, voters=60, sigma=0.1)
            self.assertEqual(grid[16 - 1 - 3][3], 0, m)      # near A (bottom-left)
            self.assertEqual(grid[16 - 1 - 3][12], 1, m)     # near B
            self.assertEqual(grid[2][8], 2, m)              # near C (top)

    def test_deterministic_png_and_stats(self):
        a, sa = yee_png(self.C, "irv", res=12, voters=40, scale=2)
        b, sb = yee_png(self.C, "irv", res=12, voters=40, scale=2)
        self.assertEqual(a, b)
        self.assertAlmostEqual(sum(sa["area"].values()), 1.0)
        self.assertEqual(decode_png_size(a), (24, 24))

    def test_validation(self):
        with self.assertRaises(MethodError):
            yee_grid([Cand("A", 0.5, 0.5)], "irv")
        with self.assertRaises(MethodError):
            yee_grid([Cand("A", 1.5, 0.5), Cand("B", 0, 0)], "irv")
        with self.assertRaises(MethodError):
            yee_grid(self.C, "irv", res=1000)


class MonteCarlo(unittest.TestCase):
    def test_condorcet_methods_are_condorcet_efficient(self):
        res = simulate("impartial", 40, 25, 4, ["schulze", "copeland", "plurality", "score"], seed=3)
        rows = {r["method"]: r for r in res["rows"]}
        self.assertEqual(rows["schulze"]["condorcet_efficiency"], 1.0)
        self.assertEqual(rows["copeland"]["condorcet_efficiency"], 1.0)
        self.assertLess(rows["plurality"]["condorcet_efficiency"], 1.0)
        self.assertEqual(res["agreement"]["schulze"]["schulze"], 1.0)
        self.assertIn("VSE", format_simulation(res))

    def test_score_maximises_utility_better_than_plurality_spatially(self):
        res = simulate("spatial", 150, 41, 5, ["score", "plurality"], seed=4)
        rows = {r["method"]: r for r in res["rows"]}
        self.assertGreater(rows["score"]["vse"], rows["plurality"]["vse"])

    def test_bad_model(self):
        with self.assertRaises(MethodError):
            simulate("nope")


if __name__ == "__main__":
    unittest.main()
