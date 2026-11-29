import * as wire from './dashboard_protocol.js';
const sleep = ms => new Promise(resolve => setTimeout(resolve, ms));

export class DashboardSession {
  constructor(bridge, plan, onSample, onEnd) {
    this.bridge = bridge; this.plan = plan;
    this.onSample = onSample; this.onEnd = onEnd;
    this.decoder = new wire.Decoder();
    this.queue = Promise.resolve();
  }
  receive(text) {
    for (let i = 0; i < text.length; i++) {
      const item = this.decoder.push(text.charCodeAt(i));
      if (!item) continue;
      let reply;
      try { reply = wire.response(wire.frame(item.kind, item.payload), this.plan.points.map(p => p.kind)); }
      catch { continue; }
      if (reply.kind === '!') {
        if (!this.closing && this.ticket !== undefined && reply.ticket === this.ticket) {
          this.lastSample = performance.now();this.onSample(reply.values);
        }
      } else if (this.waiting) {
        const wait = this.waiting;
        if (reply.kind === '-' && (wait.ticket === null || reply.ticket === ((wait.ticket - 1) >>> 0))) {
          this.waiting = null;
          wait.reject(Object.assign(Error(reply.code), {code: reply.code}));
        } else if (reply.kind === 'h' && (wait.ticket === null || reply.ticket === wait.ticket)) {
          if (reply.version !== wire.VERSION || reply.schema !== this.plan.schema) continue;
          this.waiting = null;
          this.ticket = reply.ticket;
          wait.resolve(reply);
        }
      }
    }
  }
  send(frame, closing) {
    const job = this.queue.catch(() => {}).then(async () => {
      for (let i = 0; i < frame.length; i += 2) {
        if (this.closed || this.closing && !closing) throw Error('closed');
        await this.lease.send(frame.slice(i, i + 2));
        if (i + 2 < frame.length) await sleep(5);
      }
    });
    this.queue = job;
    return job;
  }
  async request(frame, ticket = null, closing = false, waitForProgram = false) {
    for (let attempt = 0; attempt < (closing || waitForProgram ? 1 : 2); attempt++) {
      let timer, pending;
      const answer = new Promise((resolve, reject) => {
        this.waiting = pending = {ticket, resolve, reject};
        if(!waitForProgram)timer = setTimeout(() => reject(Error('timeout')), closing ? 500 : 1500);
      });
      const result = answer.then(reply => ({reply}), error => ({error}));
      try {
        await this.send(frame, closing);
        const outcome = await result;
        if (outcome.reply) return outcome.reply;
        if (closing || attempt || outcome.error.message !== 'timeout') throw outcome.error;
      } finally { clearTimeout(timer); if(this.waiting === pending) this.waiting = null; }
    }
  }
  async attach() {
    try {
      this.lease = this.bridge.acquire({
        onData: text => this.receive(text),
        onLost: error => { this.failure = error; this.close(); },
        onStop: () => this.close()
      });
      // One activation request may wait for a rarely executed dashboard block.
      const reply = await this.request(wire.hello(this.plan.schema), null, false, true);
      this.ticket = reply.ticket;
    } catch (error) {
      if(!this.closing)this.failure = error;
      await this.close();
      if(this.failure)throw this.failure;
    }
  }
  async write(index, value) {
    const next = (this.ticket + 1) >>> 0;
    const reply = await this.request(wire.write(this.ticket, index, this.plan.points[index].kind, value), next);
    this.ticket = reply.ticket;
  }
  close() {
    if (this.done) return this.done;
    this.closing = true;
    this.waiting?.reject(Error('closed'));
    this.done = (async () => {
      try {
        if (this.lease && !this.failure) {
          await this.request(wire.frame('H'), this.ticket ?? null, true);
        }
      } catch { /* Releasing a disconnected stream must always complete. */ }
      finally {
        this.closed = true;
        this.lease?.release();
        this.onEnd(this.failure);
      }
    })();
    return this.done;
  }
}
