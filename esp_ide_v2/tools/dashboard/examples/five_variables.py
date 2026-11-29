"""Five real program variables and a synthetic plant. No pins are used.

Copy espide_dashboard.py to /lib, then run this file. Stop with Ctrl+C.
The USB test dashboard uses the same point order and schema below.
"""
from espide_dashboard import Dashboard
import time

measured = 0.0
kp = 1.0
ki = 0.1
kd = 0.0
target = 0.5


def run(duration_ms=None, timing=False, period_ms=100):
    global measured, kp, ki, kd, target
    dashboard = Dashboard(globals(), (
        ("measured", "f", "out"),
        ("kp", "f", "inout"),
        ("ki", "f", "inout"),
        ("kd", "f", "inout"),
        ("target", "f", "inout"),
    ), schema=0xA1B2C305, period_ms=period_ms)
    integral = previous_error = 0.0
    start = time.ticks_ms()
    deadline = time.ticks_us()
    loops = writes = missed = total_service = max_service = 0
    try:
        while duration_ms is None or time.ticks_diff(time.ticks_ms(), start) < duration_ms:
            begun = time.ticks_us() if timing else 0
            change = dashboard.update()
            if timing:
                elapsed = time.ticks_diff(time.ticks_us(), begun)
                total_service += elapsed
                max_service = max(max_service, elapsed)
                writes += change is not None
                loops += 1
            # Synthetic PID and plant: changed kp/ki/kd/target are used immediately.
            error = target - measured
            integral += error * 0.005
            control = kp * error + ki * integral + kd * (error - previous_error) / 0.005
            control = max(0.0, min(1.0, control))
            measured += (control - measured) * 0.02
            previous_error = error
            deadline = time.ticks_add(deadline, 5000)
            remaining = time.ticks_diff(deadline, time.ticks_us())
            if remaining > 0:
                time.sleep_us(remaining)
            else:
                missed += 1
                deadline = time.ticks_us()
    finally:
        dashboard.close()
    if timing:
        print("\nDASHBOARD_MODULE_END")
        print("loops", loops, "writes", writes, "missed", missed)
        print("service_avg_us", total_service / loops, "service_max_us", max_service)
        print("frames", dashboard.frames, "errors", dashboard.errors, "period_ms", period_ms)
        print("kp", kp, "target", target, "measured", measured)


if __name__ == "__main__":
    run()
