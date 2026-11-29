import test from 'node:test';
import assert from 'node:assert/strict';
import model from '../../js/dashboard_model.js';
import {DashboardFiles} from '../../js/dashboard_files.js';
import * as wire from '../../js/dashboard_protocol.js';
globalThis.ESPIDE_DASHBOARD_MODEL=model;

function fixture(){
 const config=model.defaults();config.title='Český dashboard <end>';
 config.points=[{id:'value',label:'Hodnota',kind:'i',direction:'out'}];
 config.widgets=[{id:'display',signalId:'value',widget:'value'}];
 const bundle={format:'espide-dashboards',version:1,dashboards:[
  model.exportFile(config,{protocol:3,schema:123}),model.exportFile({...config,title:'Druhý dashboard'},{protocol:3,schema:456})]};
 let bytes=new TextEncoder().encode(JSON.stringify(bundle)),released=0,calls=0,fail=false;
 const bridge={acquire(callbacks){const decoder=new wire.Decoder();return {
  async send(text){
   for(const c of text){const msg=decoder.push(c.charCodeAt(0));if(!msg)continue;
    calls++;const key=msg.payload;assert.match(key,/^B[0-9A-F]{8}$/);
    const offset=parseInt(key.slice(1),16);
    const result=fail?'E':'D'+btoa(String.fromCharCode(...bytes.slice(offset,offset+64)));
    const reply='program output\r\n'+wire.snapshot(1,['i'],[42])+wire.frame('c',key+':'+result);
    for(let i=0;i<reply.length;i+=7)callbacks.onData(reply.slice(i,i+7));
   }
  },release(){released++;}};}};
 return {bundle,client:new DashboardFiles(bridge),get released(){return released;},get calls(){return calls;},fail(){fail=true;},
  setBundle(value){bytes=new TextEncoder().encode(JSON.stringify(value));}};
}

test('downloads one bundle, discovers Unicode titles and switches without another transfer',async()=>{
 const f=fixture();assert.deepEqual(await f.client.list(),[{schema:123,title:'Český dashboard <end>'},{schema:456,title:'Druhý dashboard'}]);
 const calls=f.calls,file=await f.client.download(123);
 assert.equal(file.dashboard.title,'Český dashboard <end>');assert.equal(file.wire.schema,123);
 assert.equal((await f.client.download(456)).dashboard.title,'Druhý dashboard');
 assert.ok(calls>3);assert.equal(f.calls,calls);assert.equal(f.released,1);
 file.dashboard.title='Local change';assert.equal((await f.client.download(123)).dashboard.title,'Český dashboard <end>');
});
test('missing bundles, duplicate identities and unknown dashboards fail safely',async()=>{
 const f=fixture();f.fail();await assert.rejects(f.client.list(),/unavailable/);assert.equal(f.released,1);
 const g=fixture();g.bundle.dashboards[1].wire.schema=123;g.setBundle(g.bundle);
 await assert.rejects(g.client.list(),/identity/);assert.equal(g.released,1);assert.equal(g.client.bundle,null);
 const h=fixture();await assert.rejects(h.client.download(999),/identity/);assert.equal(h.released,1);
});
