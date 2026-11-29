"""Local WebREPL stand-in using the actual dashboard library; no hardware."""
import asyncio
import base64
import json
import os
from pathlib import Path
import sys
import tempfile
import time
import websockets

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / 'lib'))
from espide_dashboard import Bus


class Clock:
    def ticks_ms(self): return int(time.monotonic() * 1000)
    def ticks_diff(self, a, b): return a - b
    def ticks_add(self, a, b): return a + b


class IO:
    def __init__(self): self.rx, self.tx = bytearray(), bytearray()
    def read_byte(self): return self.rx.pop(0) if self.rx else None
    def try_write(self, data): self.tx.extend(data); return len(data)


async def handle(ws):
    await ws.recv()  # Synthetic password, never logged.
    await ws.send('WebREPL connected\r\n')
    io = IO()
    bus = Bus([(123, 100, [('level', 'f', 'inout'), ('enabled', 'b', 'inout')]),
               (456, 100, [('level', 'f', 'out')])], transport=io, clock=Clock(), ticket=100)
    bus.channels[0].namespace.update(level=25.5, enabled=True)
    bus.channels[1].namespace.update(level=23.5)

    async def receive():
        async for text in ws:
            assert all(ord(c) >= 32 for c in text), 'HMI interrupted the program'
            io.rx.extend(text.encode())

    task = asyncio.create_task(receive())
    try:
        while not task.done():
            bus.poll()
            for i in range(2):
                change = bus.publish(i)
                if change: print('WRITE', i, change, flush=True)
            if io.tx:
                await ws.send(io.tx.decode()); io.tx.clear()
            await asyncio.sleep(.005)
    except websockets.ConnectionClosed:
        pass
    finally:
        task.cancel()


async def main():
    with tempfile.TemporaryDirectory() as directory:
        os.chdir(directory)
        entries = []
        for schema, title in [(123, 'Ovládání a průběh'), (456, 'Druhý dashboard')]:
            points = [{'id': 'level', 'label': 'Úroveň', 'kind': 'f', 'direction': 'inout' if schema == 123 else 'out'}]
            widgets = [{'id': 'graph', 'signalId': 'level', 'label': 'Průběh', 'widget': 'chart', 'historyPoints': 50, 'unit': '%', 'layout': {'x': 0, 'y': 0, 'w': 6, 'h': 5}},
                       {'id': 'number', 'signalId': 'level', 'label': 'Aktuální hodnota', 'widget': 'value', 'unit': '%', 'layout': {'x': 6, 'y': 0, 'w': 3, 'h': 3}}]
            if schema == 123:
                widgets.append({'id': 'slider', 'signalId': 'level', 'label': 'Nastavení', 'widget': 'slider', 'min': 0, 'max': 100, 'step': .5, 'unit': '%', 'layout': {'x': 6, 'y': 3, 'w': 6, 'h': 3}})
                points.append({'id': 'enabled', 'label': 'Povoleno', 'kind': 'b', 'direction': 'inout'})
                widgets.append({'id': 'switch', 'signalId': 'enabled', 'label': 'Povoleno', 'widget': 'toggle', 'layout': {'x': 9, 'y': 0, 'w': 3, 'h': 3}})
            file = {'format': 'espide-dashboard', 'version': 1, 'wire': {'protocol': 3, 'schema': schema}, 'dashboard': {'version': 2, 'title': title, 'period': 100, 'points': points, 'widgets': widgets}}
            Path('dashboard_%08X.json' % schema).write_text(json.dumps(file, ensure_ascii=False), encoding='utf8')
            entries.append('%08X:' % schema + base64.b64encode(title.encode()).decode())
        Path('dashboard_index.txt').write_text('3\n' + '\n'.join(entries) + '\n')
        async with websockets.serve(handle, '127.0.0.1', 8769):
            print('Mock ready on 127.0.0.1:8769; no hardware', flush=True)
            await asyncio.Future()


asyncio.run(main())
