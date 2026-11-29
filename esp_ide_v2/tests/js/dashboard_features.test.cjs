const test=require('node:test');
const assert=require('node:assert/strict');
const model=require('../../js/dashboard_model.js');
function fixture(){return {version:2,title:'Measurements',period:100,
 points:[{id:'sensor',label:'Sensor',kind:'f',direction:'inout',variableId:'local-id',variableName:'sensor',connected:true,binding:'<block type="variables_get"/>'}],
 widgets:[{id:'chart',signalId:'sensor',widget:'chart',layout:{x:0,y:0,w:6,h:4},historyPoints:25}]};}

test('chart retention defaults, bounds and wire identity',()=>{
 const config=fixture(),before=model.plan(config).schema;
 delete config.widgets[0].historyPoints;
 assert.equal(model.validate(config).widgets[0].historyPoints,250);
 for(const count of [2,10000]){config.widgets[0].historyPoints=count;assert.equal(model.plan(config).schema,before);}
 for(const count of [1,10001,2.5]){config.widgets[0].historyPoints=count;assert.throws(()=>model.validate(config),/history/);}
});

test('device storage defaults off and stays a local project choice outside wire identity',()=>{
 const config=fixture(),identity=model.plan(config).schema;
 assert.equal(model.defaults().storeOnDevice,false);
 assert.equal(model.validate(config).storeOnDevice,false);
 config.storeOnDevice=true;
 assert.equal(model.validate(config).storeOnDevice,true);
 assert.equal(model.plan(config).schema,identity);
 const file=model.exportFile(config);
 assert.equal(model.importFile(file).storeOnDevice,false);
 assert.equal(model.importFile(file,config).storeOnDevice,true);
 config.storeOnDevice='true';assert.throws(()=>model.validate(config),/storage/);
});

test('history wraps and resizes while retaining newest samples',async()=>{
 const {SignalHistory}=await import('../../js/dashboard_history.js');
 const history=new SignalHistory(5);
 for(let i=0;i<8;i++)history.push(i,i*100);
 const samples=()=>Array.from({length:history.length},(_,i)=>history.at(i).value);
 assert.deepEqual(samples(),[3,4,5,6,7]);assert.equal(history.at(-1).time,700);
 history.resize(3);assert.deepEqual(samples(),[5,6,7]);
 history.resize(7);for(let i=8;i<13;i++)history.push(i,i*100);
 assert.deepEqual(samples(),[6,7,8,9,10,11,12]);assert.equal(history.at(7),undefined);
 assert.deepEqual(samples().slice(-2),[11,12]);
});

test('portable round trip preserves presentation and exact firmware selector without Blockly code',()=>{
 const config=fixture();
 const file=model.exportFile(config,{protocol:3,schema:0xffffffff});
 assert.equal(file.format,'espide-dashboard');assert.equal(file.version,1);
 assert.deepEqual(file.wire,{protocol:3,schema:0xffffffff});
 const encoded=JSON.stringify(file);
 assert.equal(encoded.includes('variables_get'),false);assert.equal(encoded.includes('local-id'),false);
 const restored=model.importFile(JSON.parse(encoded),config);
 assert.equal(restored.widgets[0].historyPoints,25);assert.equal(restored.points[0].binding,config.points[0].binding);
 assert.deepEqual(restored.widgets[0].layout,config.widgets[0].layout);
 const fresh=model.importFile(file);
 assert.equal(fresh.points[0].variableId,undefined);assert.equal(fresh.points[0].binding,undefined);
});

test('import ignores injected connections and fails atomically on incompatible files',()=>{
 const current=fixture(),before=JSON.stringify(current),file=model.exportFile(current);
 file.dashboard.points[0].binding='<block type="ace_code_editor"/>';
 file.dashboard.points[0].variableId='foreign';
 assert.equal(model.importFile(file,current).points[0].variableId,'local-id');
 assert.equal(model.importFile(file).points[0].binding,undefined);
 file.version=99;assert.throws(()=>model.importFile(file,current),/version/);
 file.version=1;file.dashboard.widgets[0].signalId='missing';assert.throws(()=>model.importFile(file,current),/widget/);
 assert.equal(JSON.stringify(current),before);
});
