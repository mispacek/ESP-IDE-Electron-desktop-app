"""Deterministic checks of the measuring harness, not device timing evidence."""

import math
import unittest
from unittest.mock import patch

from baseline import Metric, SyntheticPID, measure


class Clock:
    def __init__(self, start=0, wrap=1 << 30, sleep_overshoot=0):
        self.now = start
        self.wrap = wrap
        self.sleep_overshoot = sleep_overshoot
        self.sleeps = []

    def ticks_us(self):
        return self.now % self.wrap

    def ticks_add(self, value, delta):
        return (value + delta) % self.wrap

    def ticks_diff(self, a, b):
        return ((a - b + self.wrap // 2) % self.wrap) - self.wrap // 2

    def sleep_us(self, duration):
        if duration <= 0:
            raise AssertionError("sleep_us must not receive a non-positive wait")
        self.sleeps.append(duration)
        self.now += duration + self.sleep_overshoot


class BaselineTests(unittest.TestCase):
    def test_fixed_grid_does_not_drift(self):
        result = measure(8, clock=Clock())
        self.assertEqual(result["completed"], 8)
        self.assertEqual(result["elapsed_us"], 35000)
        self.assertEqual(result["interval_us"].count, 7)
        self.assertEqual(result["interval_us"].minimum, 5000)
        self.assertEqual(result["interval_us"].maximum, 5000)
        self.assertEqual(result["deadline_misses"], 0)
        self.assertEqual(result["skipped_slots"], 0)

    def test_sleep_overshoot_is_measured_without_accumulating_drift(self):
        result = measure(8, clock=Clock(sleep_overshoot=50))
        self.assertEqual(result["lateness_us"].maximum, 50)
        self.assertEqual(result["interval_us"].maximum, 5050)
        self.assertEqual(result["interval_us"].minimum, 5000)
        self.assertEqual(result["elapsed_us"], 35050)

    def test_service_is_included_in_work_and_measured_separately(self):
        clock = Clock()

        def control():
            clock.now += 100

        def service():
            clock.now += 40

        result = measure(5, control=control, service=service, clock=clock)
        self.assertEqual(result["work_us"].maximum, 140)
        self.assertEqual(result["service_us"].maximum, 40)
        self.assertEqual(result["busy_us"].maximum, 140)
        self.assertEqual(result["interval_us"].maximum, 5000)

    def test_overruns_skip_expired_slots_without_catch_up_bursts(self):
        clock = Clock()
        starts = []

        def slow_control():
            starts.append(clock.now)
            clock.now += 12000

        result = measure(3, control=slow_control, clock=clock)
        self.assertEqual(starts, [0, 15000, 30000])
        self.assertEqual(result["deadline_misses"], 3)
        self.assertEqual(result["skipped_slots"], 6)
        self.assertEqual(result["interval_us"].maximum, 15000)

    def test_exact_deadline_is_not_a_miss(self):
        clock = Clock()

        def full_slot():
            clock.now += 5000

        result = measure(3, control=full_slot, clock=clock)
        self.assertEqual(result["deadline_misses"], 0)
        self.assertEqual(result["skipped_slots"], 0)
        self.assertEqual(clock.sleeps, [])

    def test_ticks_wrap_preserves_intervals_and_elapsed_time(self):
        clock = Clock(start=(1 << 20) - 2000, wrap=1 << 20)
        result = measure(4, clock=clock)
        self.assertEqual(result["elapsed_us"], 15000)
        self.assertEqual(result["interval_us"].minimum, 5000)
        self.assertEqual(result["interval_us"].maximum, 5000)

    def test_keyboard_interrupt_keeps_partial_result(self):
        calls = 0

        def interrupt():
            nonlocal calls
            calls += 1
            if calls == 2:
                raise KeyboardInterrupt

        result = measure(8, control=interrupt, clock=Clock())
        self.assertTrue(result["interrupted"])
        self.assertEqual(result["completed"], 1)
        self.assertEqual(result["work_us"].count, 1)

    def test_measure_does_not_print(self):
        with patch("builtins.print") as output:
            measure(5, clock=Clock())
        output.assert_not_called()

    def test_rejects_invalid_counts_periods_and_tick_horizon(self):
        for count, period in ((0, 5000), (-1, 5000), (2, 0), (1.5, 5000)):
            with self.subTest(count=count, period=period):
                with self.assertRaises(ValueError):
                    measure(count, period, clock=Clock())
        with self.assertRaises(ValueError):
            measure(10, clock=Clock(wrap=1 << 16))

    def test_host_clock_cannot_be_mistaken_for_device_evidence(self):
        with self.assertRaisesRegex(RuntimeError, "Run on MicroPython"):
            measure(1, clock=object())

    def test_histogram_percentiles_are_upper_bounds(self):
        metric = Metric()
        self.assertIsNone(metric.percentile_upper(99))
        for _ in range(99):
            metric.add(101)
        metric.add(60000)
        self.assertEqual(metric.percentile_upper(99), 200)
        self.assertIsNone(metric.percentile_upper(100))
        self.assertEqual(metric.maximum, 60000)

    def test_synthetic_load_is_finite_and_does_not_access_hardware(self):
        pid = SyntheticPID()
        for _ in range(6000):
            pid.step()
        self.assertTrue(math.isfinite(pid.process))
        self.assertTrue(math.isfinite(pid.integral))


if __name__ == "__main__":
    unittest.main()
