const sourceDir = require('node:path').resolve(__dirname, '../../js');
const test=require('node:test'),assert=require('node:assert/strict'),vm=require('node:vm'),fs=require('node:fs');
const terminal={write(){},writeln(){}};
function context(){return vm.createContext({window:{},navigator:{bluetooth:{}},console,TextEncoder,TextDecoder,ArrayBuffer,Uint8Array,
 AbortController,setTimeout,clearTimeout,URL,STATE:{CONNECTED:1,DISCONNECTED:0,ERROR:-1},delay:async()=>{throw Error('REPL delay is forbidden');}});}
test('passive Bluetooth uses existing discovery and notifications without writes or file-transfer probes',async()=>{
 const c=context();vm.runInContext(fs.readFileSync(sourceDir+'/repl_web_bluetooth_serial.js','utf8')+'\nthis.Driver=MicroPythonBLE',c);
 const d=new c.Driver(terminal);let notifications=0,writes=0;
 const rx={async startNotifications(){notifications++;},addEventListener(){}};
 const server={connected:true,async getPrimaryServices(){return [];},async getPrimaryService(){throw Error('no joystick');}};
 d._requestDeviceCompat=async()=>({addEventListener(){},gatt:{connected:true,async connect(){return server;}}});
 d._resolveKnownUart=async()=>{d.service={async getCharacteristics(){return [rx];}};d.rx=rx;d.tx={properties:{write:true}};};
 d._initFtCaps=async()=>{throw Error('file-transfer probe is forbidden');};d.sendData=async()=>{writes++;};
 await d.connect({passive:true});assert.equal(notifications,1);assert.equal(writes,0);assert.equal(d.connected,true);
});
test('passive WebREPL authenticates without sending program interruption or REPL commands',async()=>{
 const c=context(),sent=[];
 c.WebSocket=class {
  constructor(){queueMicrotask(()=>this.onopen());}
  send(value){sent.push(value);queueMicrotask(()=>this.onmessage({data:'WebREPL connected\r\n'}));}
 };
 vm.runInContext(fs.readFileSync(sourceDir+'/repl_web_websocket.js','utf8')+'\nthis.Driver=MicroPythonWebREPL',c);
 const d=new c.Driver(terminal);await d.connect({url:'ws://localhost:8266',password:'test',passive:true});
 assert.deepEqual(sent,['test\n']);assert.equal(d.connected,true);
});
