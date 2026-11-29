import * as wire from '../../js/dashboard_protocol.js';

const $ = id => document.getElementById(id);
const sleep = ms => new Promise(resolve => setTimeout(resolve, ms));
const kinds = Array(5).fill('f');
const encoder = new TextEncoder();
const ideMode = new URLSearchParams(location.search).get('connection') === 'ide';
const editorBridge = ideMode && window.parent !== window ? window.parent.ESPIDE_DASHBOARD_REPL : null;
const connectLabel = ideMode ? 'Spustit ukázku přes ESP IDE' : 'Připojit a spustit ukázku';
let session, active = false, stopping = false, count = 0;
let stopPromise;
const changes = new Map(), history = [];

class UsbSession {
  constructor(port, bridge = null) {
    this.port = port;
    this.bridge = bridge;
    this.raw = '';
    this.text = new TextDecoder();
    this.outText = new TextDecoder();
    this.decoder = new wire.Decoder(647);
  }
  async open() {
    if (this.bridge) {
      this.lease = this.bridge.acquire({
        onData: text => this.receive(encoder.encode(text)),
        onLost: error => {
          this.failure = error;
          this.waiting?.reject(error);
          this.waiting = null;
        },
        onStop: () => stop()
      });
      this.writer = { write: bytes => this.lease.send(this.outText.decode(bytes, { stream: true })) };
      return;
    }
    await this.port.open({ baudRate: 115200 });
    await this.port.setSignals({ dataTerminalReady: false, requestToSend: false });
    this.writer = this.port.writable.getWriter();
    this.reader = this.port.readable.getReader();
    this.reading = this.readLoop();
  }
  async readLoop() {
    try {
      while (true) {
        const { value, done } = await this.reader.read();
        if (done) break;
        this.receive(value);
      }
      this.failure = new Error('USB spojení skončilo.');
    } catch (error) { this.failure = error; }
    finally {
      this.waiting?.reject(this.failure || new Error('Spojení uzavřeno.'));
      this.waiting = null;
      this.reader.releaseLock();
    }
  }
  receive(value) {
    this.raw = (this.raw + this.text.decode(value, { stream: true })).slice(-32768);
    if (!this.protocol) return;
    for (const byte of value) {
      const part = this.decoder.push(byte);
      if (!part) continue;
      try {
        const reply = wire.response(wire.frame(part.kind, part.payload), kinds);
        if (reply.kind === '!') {
          this.lastSample = performance.now();
          this.onSample?.(reply.values);
          continue;
        }
        const wait = this.waiting;
        if (!wait) continue;
        if (reply.kind === '-' && (reply.ticket === ((wait.ticket - 1) >>> 0) || wait.ticket === null)) {
          this.waiting = null;
          wait.reject(new Error('Deska odmítla požadavek: ' + reply.code));
        } else if (reply.kind === 'h' && (wait.ticket === null || reply.ticket === wait.ticket)) {
          this.waiting = null;
          wait.resolve(reply);
        }
      } catch { /* Damaged frame: the same request can be retried. */ }
    }
  }
  async send(text, size = 2, delay = 5) {
    const cleaning = this.cleaning;
    if (this.lease?.link === 'ble' && size > 2) { size = 96; delay = 60; }
    const data = encoder.encode(text);
    for (let i = 0; i < data.length; i += size) {
      if (this.closed || this.closing && !cleaning) throw new Error('Ukázka se zastavuje.');
      await this.writer.write(data.subarray(i, i + size));
      if (i + size < data.length) await sleep(delay);
    }
  }
  async take(marker, timeout = this.lease?.link === 'ble' ? 10000 : 4000) {
    const start = performance.now();
    while (true) {
      if (this.closing && !this.cleaning) throw new Error('Ukázka se zastavuje.');
      const end = this.raw.indexOf(marker);
      if (end >= 0) {
        const before = this.raw.slice(0, end);
        this.raw = this.raw.slice(end + marker.length);
        return before;
      }
      if (this.failure) throw this.failure;
      if (performance.now() - start > timeout) throw new Error('Deska neodpovídá při přípravě programu.');
      await sleep(15);
    }
  }
  async enterRaw() {
    this.protocol = false;
    await this.send('\r\x03\x03');
    await sleep(150);
    this.raw = '';
    await this.send('\x01');
    await this.take('raw REPL; CTRL-B to exit\r\n>');
  }
  async execute(code) {
    this.raw = '';
    await this.send(code, 256, 3);
    await this.send('\x04');
    await this.take('OK');
    const stdout = await this.take('\x04');
    const stderr = await this.take('\x04');
    await this.take('>');
    if (stderr) throw new Error(stderr.trim());
    return stdout;
  }
  start(sources) {
    this.starting = this.prepare(sources);
    return this.starting;
  }
  async prepare(sources) {
    await this.enterRaw();
    await this.execute("try:\n from espide_dashboard import Dashboard, VERSION\nexcept ImportError:\n raise ImportError('Nahrajte espide_dashboard.py do /lib na desce.')\nif VERSION != 3:\n raise ValueError('Nahrajte novou knihovnu dashboardu verze 3 do /lib.')");
    for (const [name, source] of sources) {
      await this.execute(`__dash_${name}={'__name__':'dashboard_${name}'}\nexec(${JSON.stringify(source)},__dash_${name})`);
    }
    this.raw = '';
    await this.send(`__dash_app['run'](600000,False,${Number($('period').value)})\x04`);
    await this.take('OK');
    this.protocol = true;
  }
  async transact(request, ticket = null) {
    for (let attempt = 0; attempt < 2; attempt++) {
      let timer;
      const answer = new Promise((resolve, reject) => {
        this.waiting = { ticket, resolve, reject };
        timer = setTimeout(() => { this.waiting = null; reject(new Error('Timeout')); }, 1200);
      });
      // Attach rejection handling before a USB write can fail or time out.
      const result = answer.then(reply => ({ reply }), error => ({ error }));
      try {
        await this.send(request);
        const outcome = await result;
        if (outcome.reply) return outcome.reply;
        if (outcome.error.message !== 'Timeout' || attempt) throw outcome.error;
      } finally { clearTimeout(timer); this.waiting = null; }
    }
  }
  close() {
    if (!this.closePromise) this.closePromise = this.finish();
    return this.closePromise;
  }
  async finish() {
    this.closing = true;
    this.waiting?.reject(new Error('Odpojeno.'));
    this.waiting = null;
    await this.starting?.catch(() => {});
    this.cleaning = true;
    try {
      if (this.writer && !this.failure) {
        await this.enterRaw();
        await this.execute("globals().pop('__dash_app',None)\nimport gc; gc.collect()");
        await this.send('\x02');
      }
    } finally {
      this.closed = true;
      if (this.bridge) this.lease?.release();
      else {
        if (this.reader) await this.reader.cancel().catch(() => {});
        await this.reading;
        this.writer?.releaseLock();
        await this.port?.close();
      }
    }
  }
}

function controls(enabled) {
  document.querySelectorAll('[data-point]').forEach(node => { node.disabled = !enabled; });
  $('period').disabled = enabled;
}
function display(values) {
  $('measured').textContent = values[0].toPrecision(4);
  $('setpoint-value').textContent = values[4].toPrecision(4);
  $('sample-count').textContent = count + 1;
  for (const input of document.querySelectorAll('[data-point]')) {
    const index = Number(input.dataset.point);
    $('value-' + index).textContent = String(values[index]);
    if (!count) input.value = values[index];
  }
  history.push({ time: performance.now() / 1000, values: values.slice() });
  if (history.length > 250) history.shift();
  count++;
  $('status').textContent = `Připojeno · ${count} snímků · ${$('period').value} ms · změny se potvrzují z desky`;
  draw();
}
function draw() {
  const canvas = $('chart'), box = canvas.getBoundingClientRect(), scale = devicePixelRatio || 1;
  canvas.width = Math.round(box.width * scale); canvas.height = Math.round(box.height * scale);
  const ctx = canvas.getContext('2d'); ctx.scale(scale, scale);
  if (!history.length) { ctx.fillStyle = '#586271'; ctx.fillText('Čeká na data z desky', 40, 30); return; }
  const selected = $('series').value;
  const indices = selected === 'all' ? Array.from({ length: kinds.length }, (_, i) => i) : [Number(selected)];
  const values = history.flatMap(sample => indices.map(i => sample.values[i]));
  let min = Math.min(...values), max = Math.max(...values);
  const pad = (max - min || 1) * 0.1; min -= pad; max += pad;
  const left = 46, right = box.width - 12, top = 12, bottom = box.height - 26;
  const start = history[0].time, span = Math.max(1, history.at(-1).time - start);
  ctx.font = '12px system-ui';
  for (let i = 0; i <= 4; i++) {
    const y = top + (bottom - top) * i / 4;
    ctx.strokeStyle = '#e1e5eb'; ctx.beginPath(); ctx.moveTo(left, y); ctx.lineTo(right, y); ctx.stroke();
    ctx.fillStyle = '#586271'; ctx.fillText((max - (max - min) * i / 4).toFixed(2), 0, y + 4);
  }
  ctx.fillText('0 s', left, bottom + 20); ctx.fillText(span.toFixed(1) + ' s', Math.max(left + 25, right - 45), bottom + 20);
  const colors = ['#1764b2','#b24d24','#24846a','#7d4c9e','#9a791c','#bd3974','#267e91','#596b27','#6158ad','#87614c'];
  for (const index of indices) {
    ctx.strokeStyle = colors[index]; ctx.lineWidth = 1.7; ctx.beginPath();
    history.forEach((sample, i) => {
      const x = left + (sample.time - start) / span * (right - left);
      const y = bottom - (sample.values[index] - min) / (max - min) * (bottom - top);
      if (i) ctx.lineTo(x, y); else ctx.moveTo(x, y);
    });
    ctx.stroke();
  }
}
function stop(message = ideMode ? 'Ukázka zastavena. Spojení ESP IDE zůstává připojené.' : 'Odpojeno. Deska je zpět v REPL.') {
  if (stopping) return stopPromise;
  stopping = true;
  stopPromise = finishStop(message);
  return stopPromise;
}
async function finishStop(message) {
  active = false; controls(false);
  $('connect').disabled = true;
  try { await session?.close(); }
  catch (error) { message += ' Obnova spojení: ' + error.message; }
  session = null; stopping = false;
  $('connect').disabled = false; $('connect').textContent = connectLabel;
  $('status').textContent = message;
}
$('connect').addEventListener('click', async () => {
  if (active) { await stop(); return; }
  $('connect').disabled = true;
  $('period').disabled = true;
  try {
    let port = null;
    if (ideMode) {
      if (!editorBridge) throw new Error('Tento dashboard otevřete z nabídky Zařízení v ESP IDE.');
    } else {
      if (!navigator.serial) throw new Error('Web Serial není dostupný. Otevřete stránku v Chrome nebo Edge na počítači.');
      const authorized = await navigator.serial.getPorts();
      port = authorized.length === 1 ? authorized[0] : await navigator.serial.requestPort();
    }
    $('status').textContent = 'Připravuji ukázkový program v RAM desky…';
    const current = session = new UsbSession(port, editorBridge);
    await current.open();
    const sources = await Promise.all([['app','examples/five_variables.py']].map(async ([name, file]) => {
      const result = await fetch(file, { cache: 'no-store' });
      if (!result.ok) throw new Error('Nelze načíst ' + file);
      return [name, await result.text()];
    }));
    if (current.closing || session !== current) return;
    await current.start(sources);
    if (current.closing || session !== current) return;
    active = true; history.length = 0; changes.clear(); count = 0;
    session.onSample = display;
    const hello = await session.transact(wire.hello(0xA1B2C305));
    if (hello.version !== wire.VERSION || hello.schema !== 0xA1B2C305) throw new Error('Nesouhlasí konfigurace desky.');
    let ticket = hello.ticket;
    session.lastSample = performance.now();
    controls(true); $('connect').disabled = false; $('connect').textContent = 'Odpojit';
    while (active) {
      if (session.failure) throw session.failure;
      if (performance.now() - session.lastSample > Number($('period').value) * 3 + 1500) throw new Error('Deska přestala posílat data.');
      const update = changes.entries().next().value;
      if (update) {
        changes.delete(update[0]);
        const next = (ticket + 1) >>> 0;
        const reply = await session.transact(wire.write(ticket, update[0], kinds[update[0]], update[1]), next);
        if (reply.schema !== 0xA1B2C305 || reply.version !== wire.VERSION) throw new Error('Změnila se konfigurace desky.');
        ticket = reply.ticket;
      }
      await sleep(20); // Idle client sends nothing; telemetry arrives on its own.
    }
  } catch (error) {
    if (active || session) await stop('Spojení ukončeno: ' + error.message);
    else { $('status').textContent = error.name === 'NotFoundError' ? 'Výběr portu byl zrušen.' : error.message; $('connect').disabled = false; $('period').disabled = false; }
  }
});
document.querySelectorAll('[data-point]').forEach(input => input.addEventListener('change', () => {
  if (!active) return;
  const index = Number(input.dataset.point);
  try {
    const value = kinds[index] === 's' ? input.value : Number(input.value);
    if (input.value === '' && kinds[index] !== 's') throw new Error('Vyplňte číslo.');
    wire.encodeValue(kinds[index], value);
    changes.set(index, value);
  } catch (error) { $('status').textContent = 'Hodnota nebyla odeslána: ' + error.message; }
}));
document.querySelectorAll('[data-point]').forEach(input => input.addEventListener('keydown', event => {
  if (event.key === 'Enter') { event.preventDefault(); input.blur(); }
}));
$('series').addEventListener('change', draw);
window.addEventListener('resize', draw);
if (ideMode) {
  $('connection-kind').textContent = 'Náhled · spojení ESP IDE';
  $('connection-note').textContent = 'Ukázka použije připojenou desku z ESP IDE přes USB, Bluetooth nebo WebREPL. Přeruší současný program a spustí model v RAM bez použití pinů. Soubory ani firmware se nepřepisují. Po zastavení zůstává deska připojená v editoru.';
  $('connect').textContent = connectLabel;
  $('status').textContent = 'Připojte desku v ESP IDE a spusťte ukázku. Během ladění je terminál vyhrazený dashboardu.';
} else {
  window.addEventListener('beforeunload', event => { if (active) { event.preventDefault(); event.returnValue = ''; } });
}
draw();
