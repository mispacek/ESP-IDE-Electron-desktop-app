import test, {mock} from 'node:test';
import assert from 'node:assert/strict';
import {DashboardSession} from '../../js/dashboard_session.js';
import * as wire from '../../js/dashboard_protocol.js';

test('initial activation waits beyond a minute without retries or buffer flooding',async t=>{
  t.mock.timers.enable({apis:['setTimeout']});
  const plan={schema:123,points:[{kind:'i'}]},sent=[];
  let callbacks,released=0,settled=false;
  const bridge={acquire(value){callbacks=value;return {release(){released++;}};}};
  const session=new DashboardSession(bridge,plan,()=>{},()=>{});
  session.send=async frame=>{sent.push(frame);if(frame===wire.frame('H'))callbacks.onData(wire.info(123,10));};
  const attaching=session.attach().then(()=>{settled=true;});
  await Promise.resolve();t.mock.timers.tick(65000);await Promise.resolve();await Promise.resolve();
  assert.equal(settled,false);assert.equal(session.closed,undefined);
  assert.deepEqual(sent,[wire.hello(123)]);
  callbacks.onData(wire.info(123,10));await attaching;
  assert.equal(session.ticket,10);assert.equal(session.failure,undefined);
  await session.close();assert.equal(released,1);
});

test('waiting for the first reply can be cancelled and acquisition failures release panel state',async()=>{
  let callbacks,released=0,ended=0,endError;
  const plan={schema:123,points:[{kind:'i'}]};
  const session=new DashboardSession({acquire(value){callbacks=value;return {release(){released++;}};}},plan,()=>{},error=>{ended++;endError=error;});
  session.send=async frame=>{if(frame===wire.frame('H'))callbacks.onData(wire.info(123,10));};
  const attaching=session.attach();await Promise.resolve();await session.close();await attaching;
  assert.equal(released,1);assert.equal(ended,1);assert.equal(endError,undefined);
  const error=Error('busy');
  const blocked=new DashboardSession({acquire(){throw error;}},plan,()=>{},value=>{endError=value;});
  await assert.rejects(blocked.attach(),e=>e===error);
  assert.equal(blocked.closed,true);assert.equal(endError,error);
});

test('general panel reads all types, writes values and pauses without REPL control bytes', async () => {
  const plan = {schema:123,period:50,points:['i','f','b','s'].map(kind=>({kind}))};
  const decoder = new wire.Decoder(), values = [42,.5,true,'Ready <end>'];
  let callbacks, enabled = false, released = 0, ticket = 10;
  const sent = [], samples = [];
  const bridge = {acquire(cb) {
    callbacks = cb;
    return {async send(text) {
      sent.push(text);
      for(const byte of new TextEncoder().encode(text)) {
        const item = decoder.push(byte);
        if(!item) continue;
        if(item.kind === 'H') enabled = !!item.payload;
        else if(item.kind === '=') {
          const index = parseInt(item.payload.slice(8,10),16);
          values[index] = wire.decodeValue(plan.points[index].kind,item.payload.slice(11));
          ticket++;
        }
        if(item.kind === 'H' && item.payload){
          cb.onData(wire.snapshot(ticket-1,plan.points.map(p=>p.kind),[0,0,false,'old panel']));
          cb.onData(wire.info(plan.schema+1,ticket));
        }
        cb.onData(wire.info(plan.schema,ticket));
      }
    },release() {released++;}};
  }};
  let ended = 0;
  const session = new DashboardSession(bridge,plan,v=>samples.push(v),()=>ended++);
  try {
    await session.attach();
    assert.equal(enabled,true);
    assert.equal(samples.length,0,'frames from the previous dashboard are ignored until its successor attaches');
    callbacks.onData(wire.snapshot(ticket,plan.points.map(p=>p.kind),values));
    assert.deepEqual(samples[0],values);
    callbacks.onData(wire.snapshot(ticket-1,plan.points.map(p=>p.kind),[0,0,false,'old panel']));
    assert.equal(samples.length,1,'old dashboard tickets cannot change the current values');
    // Advance the idle connection by a minute without waiting in real time.
    const previous=performance.now();
    mock.method(performance,'now',()=>previous+65000);
    await new Promise(resolve=>setTimeout(resolve,250));
    assert.equal(session.closing,undefined,'idle telemetry must keep the session open');
    callbacks.onData(wire.snapshot(ticket,plan.points.map(p=>p.kind),values));
    assert.equal(samples.length,2,'a late sample is still accepted');
    mock.restoreAll();
    await session.write(1,.75);
    await session.write(2,false);
    await session.write(3,'Žluťoučký <end>');
    assert.deepEqual(values,[42,.75,false,'Žluťoučký <end>']);
  } finally {mock.restoreAll();await session.close();}
  assert.equal(enabled,false);
  assert.equal(released,1);
  assert.equal(ended,1);
  assert.equal(sent.join('').includes('<debH><end>'),true);
  assert.doesNotMatch(sent.join(''),/[\x00-\x1F]/);
});
