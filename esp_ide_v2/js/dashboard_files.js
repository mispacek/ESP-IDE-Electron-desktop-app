// Optional configuration discovery over the same exclusive transport lease.
import {Decoder, VERSION, frame} from './dashboard_protocol.js';
const hex=n=>n.toString(16).toUpperCase().padStart(8,'0');
const utf8=new TextDecoder('utf-8',{fatal:true});
const decode=token=>{
 const binary=atob(token);
 if(btoa(binary)!==token)throw Error('configuration encoding');
 return Uint8Array.from(binary,c=>c.charCodeAt(0));
};

export class DashboardFiles {
 constructor(bridge){this.bridge=bridge;this.decoder=new Decoder(160);}
 receive(text){
  for(let i=0;i<text.length;i++){
   const item=this.decoder.push(text.charCodeAt(i)),wait=this.waiting;
   if(!item || item.kind!=='c' || !wait || !item.payload.startsWith(wait.key+':'))continue;
   this.waiting=null;
   try{
    const body=item.payload.slice(wait.key.length+1);
    if(body[0]!=='D')throw Error('configuration unavailable');
    const bytes=decode(body.slice(1));
    if(bytes.length>64)throw Error('configuration chunk');
    wait.resolve(bytes);
   }catch(error){wait.reject(error);}
  }
 }
 async chunk(key){
  for(let attempt=0;attempt<2;attempt++){
   if(this.closed)throw Error('closed');
   let timer;
   const answer=new Promise((resolve,reject)=>{
    this.waiting={key,resolve,reject};
    timer=setTimeout(()=>reject(Error('configuration timeout')),2000);
   });
   // Attach rejection handling before a driver can synchronously lose the link.
   const result=answer.then(bytes=>({bytes}),error=>({error}));
   try{
    await this.lease.send(frame('C',key));
    const outcome=await result;
    if(outcome.bytes)return outcome.bytes;
    if(attempt || this.closed || outcome.error.message!=='configuration timeout')throw outcome.error;
   }finally{clearTimeout(timer);this.waiting=null;}
  }
 }
 async read(selector){
  const chunks=[];let length=0;
  for(;;){
   const bytes=await this.chunk(selector+hex(length));
   length+=bytes.length;
   if(length>1048576)throw Error('configuration size');
   chunks.push(bytes);
   if(bytes.length<64)break;
  }
  const result=new Uint8Array(length);let offset=0;
  for(const bytes of chunks){result.set(bytes,offset);offset+=bytes.length;}
  return utf8.decode(result);
 }
 async using(action){
  if(this.lease)throw Error('configuration busy');
  this.closed=false;
  this.lease=this.bridge.acquire({onData:text=>this.receive(text),
   onLost:error=>{this.closed=true;this.waiting?.reject(error||Error('disconnected'));},
   onStop:()=>{this.closed=true;this.waiting?.reject(Error('closed'));}});
  try{return await action();}finally{this.closed=true;await this.lease.release();this.lease=null;}
 }
 async load(){
  const bundle=JSON.parse(await this.read('B'));
  if(bundle.format!=='espide-dashboards'||bundle.version!==1||!Array.isArray(bundle.dashboards))throw Error('configuration version');
  const ids=new Set();
  const dashboards=bundle.dashboards.map(file=>{
   const schema=file.wire?.schema;
   if(file.wire?.protocol!==VERSION||!Number.isInteger(schema)||schema<0||schema>0xffffffff||ids.has(schema))throw Error('configuration identity');
   ids.add(schema);
   const model=globalThis.ESPIDE_DASHBOARD_MODEL;
   return model.exportFile(model.importFile(file),file.wire);
  });
  this.bundle=dashboards;
 }
 list(){
  this.bundle=null;
  return this.using(async()=>{
   await this.load();
   return this.bundle.map(file=>({schema:file.wire.schema,title:file.dashboard.title}));
  });
 }
 async download(schema){
  if(!Number.isInteger(schema)||schema<0||schema>0xffffffff)throw Error('schema');
  if(!this.bundle)await this.using(()=>this.load());
  const file=this.bundle.find(file=>file.wire.schema===schema);
  if(!file)throw Error('configuration identity');
  // Switching dashboards uses the already downloaded bundle, without device I/O.
  return structuredClone(file);
 }
}
