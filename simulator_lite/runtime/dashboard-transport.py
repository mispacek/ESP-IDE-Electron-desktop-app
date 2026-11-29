"""Simulator I/O adapter for the unchanged device dashboard library."""
import sys
import os
import binascii
import simhw
import espide_dashboard


if not hasattr(os, 'urandom'):
    # The WASM port lacks os.urandom; keep session tickets backed by the
    # browser's cryptographic random generator, as on the physical device.
    os.urandom = lambda size: binascii.unhexlify(simhw.random_hex(size))


class SimulatorStdio:
    def __init__(self):
        self.output = sys.stdout.buffer

    def read_byte(self):
        return simhw.dashboard_read_byte()

    def try_write(self, data):
        return self.output.write(data)


# Bus already supports pluggable transports. Replace only its default I/O
# factory, leaving Dashboard, Bus, framing and value validation untouched.
espide_dashboard.Stdio = SimulatorStdio
