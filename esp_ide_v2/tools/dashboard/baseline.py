"""Instrumented 5 ms baseline for MicroPython; no pins or files are changed."""

from array import array
import gc
import sys
import time


LINK_LABEL = "usb"  # Set to "ble" or "webrepl" to label another connection.
WORKLOAD = "idle"  # "idle" or "pid" (synthetic floating-point load).
PERIOD_US = 5000
SAMPLES = 6000
WARMUP_SAMPLES = 200

# Percentiles are bucket upper bounds, not exact sample percentiles.
HISTOGRAM_LIMITS_US = (
    10, 25, 50, 100, 200, 500, 1000, 2000,
    5000, 5100, 5500, 7500, 10000, 20000, 50000,
)


class Metric:
    def __init__(self):
        self.count = 0
        self.total = 0
        self.minimum = None
        self.maximum = 0
        self.buckets = array("I", [0] * (len(HISTOGRAM_LIMITS_US) + 1))

    def add(self, value):
        self.count += 1
        self.total += value
        if self.minimum is None or value < self.minimum:
            self.minimum = value
        if value > self.maximum:
            self.maximum = value
        index = 0
        while index < len(HISTOGRAM_LIMITS_US):
            if value <= HISTOGRAM_LIMITS_US[index]:
                break
            index += 1
        self.buckets[index] += 1

    def percentile_upper(self, percent):
        if not self.count:
            return None
        target = (self.count * percent + 99) // 100
        cumulative = 0
        index = 0
        while index < len(self.buckets):
            cumulative += self.buckets[index]
            if cumulative >= target:
                if index == len(HISTOGRAM_LIMITS_US):
                    return None
                return HISTOGRAM_LIMITS_US[index]
            index += 1
        return None


class SyntheticPID:
    """Repeatable arithmetic load, not a controller for real equipment."""

    def __init__(self):
        self.process = 0.0
        self.integral = 0.0
        self.last_error = 0.0

    def step(self):
        error = 1.0 - self.process
        self.integral += error * 0.005
        derivative = (error - self.last_error) * 200.0
        output = 2.0 * error + 0.2 * self.integral + 0.01 * derivative
        self.process += (output - self.process) * 0.01
        self.last_error = error


def _mem_free():
    get_free = getattr(gc, "mem_free", None)
    return get_free() if get_free is not None else None


def measure(cycles, period_us=5000, control=None, service=None, clock=None):
    """Measure a fixed-grid loop; hooks are for later before/after comparisons.

    work_us includes both hooks. busy_us also includes most instrumentation;
    its own histogram update and final scheduling bookkeeping are excluded.
    deadline_misses and skipped_slots include that final bookkeeping up to
    the last ticks_us() read. All counters describe this instrumented loop.
    """
    if clock is None:
        clock = time
    for name in ("ticks_us", "ticks_add", "ticks_diff", "sleep_us"):
        if not callable(getattr(clock, name, None)):
            raise RuntimeError("Run on MicroPython: missing time." + name)
    if not isinstance(cycles, int) or cycles < 1:
        raise ValueError("cycles must be a positive integer")
    if not isinstance(period_us, int) or period_us < 1:
        raise ValueError("period_us must be a positive integer")

    ticks_us = clock.ticks_us
    ticks_add = clock.ticks_add
    ticks_diff = clock.ticks_diff
    sleep_us = clock.sleep_us
    tick_period = ticks_add(0, -1) + 1
    if (cycles + 1) * period_us >= tick_period // 2:
        raise ValueError("Requested run exceeds half the ticks_us wrap period")

    interval = Metric()
    lateness = Metric()
    work = Metric()
    service_time = Metric()
    busy = Metric()
    completed = 0
    deadline_misses = 0
    skipped_slots = 0
    interrupted = False
    previous_start = None
    first_start = None
    elapsed_us = 0
    gc.collect()
    ram_before = _mem_free()
    scheduled = ticks_us()

    try:
        while completed < cycles:
            now = ticks_us()
            remaining = ticks_diff(scheduled, now)
            while remaining > 0:
                sleep_us(remaining)
                now = ticks_us()
                remaining = ticks_diff(scheduled, now)

            started = now
            if first_start is None:
                first_start = started
            if control is not None:
                control()
            before_service = ticks_us()
            if service is not None:
                service()
                finished_work = ticks_us()
            else:
                finished_work = before_service

            work.add(ticks_diff(finished_work, started))
            service_time.add(ticks_diff(finished_work, before_service))
            lateness.add(ticks_diff(started, scheduled))
            if previous_start is not None:
                interval.add(ticks_diff(started, previous_start))
            previous_start = started
            completed += 1
            busy.add(ticks_diff(ticks_us(), started))

            finished = ticks_us()
            elapsed_us = ticks_diff(finished, first_start)
            next_slot = ticks_add(scheduled, period_us)
            overdue = ticks_diff(finished, next_slot)
            if overdue > 0:
                deadline_misses += 1
                skipped = (overdue + period_us - 1) // period_us
                skipped_slots += skipped
                # Stay on the original grid, without catch-up bursts.
                next_slot = ticks_add(next_slot, skipped * period_us)
            scheduled = next_slot
    except KeyboardInterrupt:
        interrupted = True

    ram_after = _mem_free()
    gc.collect()
    ram_after_gc = _mem_free()
    return {
        "requested": cycles,
        "completed": completed,
        "period_us": period_us,
        "elapsed_us": elapsed_us,
        "interrupted": interrupted,
        "deadline_misses": deadline_misses,
        "skipped_slots": skipped_slots,
        "ram_before": ram_before,
        "ram_after": ram_after,
        "ram_after_gc": ram_after_gc,
        "interval_us": interval,
        "lateness_us": lateness,
        "work_us": work,
        "service_us": service_time,
        "busy_us": busy,
    }


def _percentile_text(metric, percent):
    if not metric.count:
        return "n/a"
    upper = metric.percentile_upper(percent)
    return str(upper) if upper is not None else ">" + str(HISTOGRAM_LIMITS_US[-1])


def report(result, link_label, workload):
    print("DASHBOARD_BASELINE_RESULT v=1")
    print("link=" + link_label + " workload=" + workload)
    print("implementation=" + str(sys.implementation))
    try:
        import os
        print("uname=" + str(os.uname()))
    except (ImportError, AttributeError):
        pass
    try:
        import machine
        print("cpu_hz=" + str(machine.freq()))
    except (ImportError, AttributeError):
        pass
    for key in (
        "requested", "completed", "period_us", "elapsed_us", "interrupted",
        "deadline_misses", "skipped_slots", "ram_before", "ram_after", "ram_after_gc",
    ):
        print(key + "=" + str(result[key]))
    print("histogram_upper_limits_us=" + str(HISTOGRAM_LIMITS_US))
    for name in ("interval_us", "lateness_us", "work_us", "service_us", "busy_us"):
        metric = result[name]
        mean = metric.total / metric.count if metric.count else 0
        print("%s n=%d min=%s mean=%.2f max=%d p50_upper=%s p99_upper=%s" % (
            name, metric.count, str(metric.minimum), mean, metric.maximum,
            _percentile_text(metric, 50), _percentile_text(metric, 99),
        ))
    print("DASHBOARD_BASELINE_END")


def run():
    if WORKLOAD not in ("idle", "pid"):
        raise ValueError("WORKLOAD must be idle or pid")
    if WORKLOAD == "pid" and PERIOD_US != 5000:
        raise ValueError("Synthetic PID assumes a 5000 us period")
    if LINK_LABEL not in ("usb", "ble", "webrepl"):
        raise ValueError("LINK_LABEL must be usb, ble or webrepl")
    pid = SyntheticPID() if WORKLOAD == "pid" else None
    control = pid.step if pid is not None else None
    print("DASHBOARD_BASELINE_START link=" + LINK_LABEL + " workload=" + WORKLOAD)
    if WARMUP_SAMPLES:
        warmup = measure(WARMUP_SAMPLES, PERIOD_US, control=control)
        if warmup["interrupted"]:
            print("DASHBOARD_BASELINE_WARMUP_INTERRUPTED")
            return
        del warmup
    result = measure(SAMPLES, PERIOD_US, control=control)
    report(result, LINK_LABEL, WORKLOAD)


if __name__ == "__main__":
    run()
