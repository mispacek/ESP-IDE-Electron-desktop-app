// Standalone host: the iframe uses the same renderer as ESP IDE, without Blockly.
import {DashboardFiles} from './dashboard_files.js';
import {VERSION} from './dashboard_protocol.js';
const $=id=>document.getElementById(id),model=window.ESPIDE_DASHBOARD_MODEL;
window.STATE={CONNECTED:'connected',DISCONNECTED:'disconnected',ERROR:'error'};
window.delay=ms=>new Promise(resolve=>setTimeout(resolve,ms));
let locale={},driver=null,link='usb',connected=false,busy=false,file=null,language='cs';
const tr=(key,vars={})=>String(key.split('.').reduce((v,k)=>v?.[k],locale) ?? window.__espideReplFallbacks?.[key] ?? key)
 .replace(/\{(\w+)\}/g,(_,key)=>vars[key]??'{'+key+'}');
window.__espideI18n={t:tr};
const text=(key,vars)=>tr('hmi.'+key,vars);
function message(key,vars){$('message').textContent=text(key,vars);}
function isConnected(){
 return connected && !!driver && (link==='usb'?!!driver.port && driver.keepReading:link==='ble'?!!driver.server?.connected:driver.connected);
}
const bridge=window.ESPIDE_DASHBOARD_REPL=window.ESPIDE_DASHBOARD_TRANSPORT.create({
 getDriver:()=>driver,getLink:()=>link,isConnected,isBusy:()=>false
});
const deviceFiles=new DashboardFiles(bridge);
const terminal={write(){},writeln(){}};
function controls(){
 $('device').textContent=text(isConnected()?'disconnect':'connect');
 $('discover').disabled=busy||!isConnected();$('device').disabled=busy;
 $('link').disabled=busy||isConnected();$('load').disabled=busy;$('export').disabled=busy||!file;
 $('dashboards').disabled=busy;$('language').disabled=busy;$('theme').disabled=busy;
 $('url-field').hidden=$('password-field').hidden=$('link').value!=='ws';
 $('url').disabled=$('password').disabled=busy||isConnected();
}
function snapshot(){
 const config=file?.dashboard || model.defaults(),wire=file?.wire;
 return {config,connected:isConnected(),variables:[],plan:wire?{
  schema:wire.schema,period:config.period,points:config.points.map((p,i)=>({name:'s'+i,kind:p.kind,direction:p.direction}))
 }:null};
}
window.ESPIDE_DASHBOARD={
 capabilities:{edit:false,run:false,stop:false,files:false},snapshot,
 text:(key,vars)=>['emptyCanvas','ready'].includes(key)?text('loadHint'):key==='empty'?'Dashboard':key==='connectVariables'?text('noIdentity'):tr('dashboard.'+key,vars),
 windowState:()=>({floating:false}),updateWindow(){},setFloating(){}
};
async function show(next,attach=false){
 // Finish an old protocol frame and release the stream before replacing its view.
 await bridge.stop();file=next;
 $('dashboard').src='js/dashboard_panel.html'+(attach?'?connect=1':'');controls();
}
function validate(input){
 const config=model.importFile(input),wire=input.wire;
 if(wire!==null && (!wire || wire.protocol!==VERSION || !Number.isInteger(wire.schema)||wire.schema<0||wire.schema>0xffffffff))throw Error(text('invalidFile'));
 return {...model.exportFile(config,wire),dashboard:config};
}
async function download(schema){
 const next=validate(await deviceFiles.download(schema));
 await show(next,true);message('ready');
}
async function discover(){
 await bridge.stop();
 const entries=await deviceFiles.list();
 const picker=$('dashboards');picker.replaceChildren();
 for(const entry of entries){const option=document.createElement('option');option.value=String(entry.schema);option.textContent=entry.title;picker.append(option);}
 picker.hidden=entries.length<2;
 if(entries.length)await download(entries[0].schema);else message('noDashboards');
}
async function work(action){
 if(busy)return;busy=true;controls();
 try{await action();}catch(error){$('message').textContent=text('failed',{error:error?.message||String(error)});}
 finally{busy=false;controls();}
}
$('device').onclick=()=>work(async()=>{
 if(isConnected()){
  await bridge.stop();connected=false;await driver.disconnect();await show(file);message('disconnected');return;
 }
 if(driver){await bridge.stop();await driver.disconnect();}
 link=$('link').value;
 const state=value=>{if(value==='disconnected'||value==='error'){connected=false;controls();message('disconnected');}};
 driver=link==='usb'?new MicroPythonSerial(terminal):link==='ble'?new MicroPythonBLE(terminal,state):new MicroPythonWebREPL(terminal,state);
 const ok=await driver.connect({passive:true,url:$('url').value,password:$('password').value});
 if(ok===false){message('disconnected');return;}
 connected=true;controls();
 // File fallback stays usable when an older device does not implement discovery.
 try{await discover();}catch(error){
  message('discoveryFailed',{error:error.message});
  if(file?.wire)await show(file,true);
 }
});
$('discover').onclick=()=>work(discover);
$('dashboards').onchange=()=>work(async()=>{await bridge.stop();await download(Number($('dashboards').value));});
$('link').onchange=controls;
$('load').onclick=()=>{$('file').value='';$('file').click();};
$('file').onchange=()=>work(async()=>{
 const chosen=$('file').files[0];if(!chosen)return;
 if(chosen.size>1048576)throw Error(text('fileTooLarge'));
 const next=validate(JSON.parse(await chosen.text()));
 $('dashboards').hidden=true;await show(next,isConnected()&&!!next.wire);
 message(next.wire?'ready':'noIdentity');
});
$('export').onclick=()=>{
 if(!file)return;
 const url=URL.createObjectURL(new Blob([JSON.stringify(file,null,2)],{type:'application/json'}));
 const a=document.createElement('a');a.href=url;a.download='dashboard.espdash.json';a.click();setTimeout(()=>URL.revokeObjectURL(url),1000);
};
async function translate(){
 const response=await fetch('i18n/'+language+'.json');if(!response.ok)throw Error('HTTP '+response.status);
 locale=await response.json();document.documentElement.lang=language;
 document.querySelectorAll('[data-hmi]').forEach(el=>{el.textContent=text(el.dataset.hmi);});
 $('dashboards').setAttribute('aria-label',tr('dashboard.chooseDashboard'));controls();
}
$('language').onchange=()=>work(async()=>{language=$('language').value;await translate();await show(file,isConnected()&&!!file?.wire);message('ready');});
$('theme').onclick=()=>document.documentElement.classList.toggle('theme-dark');
const connectionTimer=setInterval(()=>{
 if(connected&&!isConnected()){connected=false;bridge.stop();controls();message('disconnected');}
},500);
window.addEventListener('pagehide',()=>{clearInterval(connectionTimer);bridge.stop().finally(()=>driver?.disconnect());},{once:true});
try{
 language=['cs','en','de','es'].includes(navigator.language.slice(0,2))?navigator.language.slice(0,2):'en';
 $('language').value=language;
 document.documentElement.classList.toggle('theme-dark',matchMedia('(prefers-color-scheme: dark)').matches);
 await translate();await show(null);message('loadHint');
}catch(error){$('message').textContent=error.message;}
