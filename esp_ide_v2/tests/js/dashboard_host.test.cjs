const sourceDir = require('node:path').resolve(__dirname, '../../js');
const test=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs');
const vm=require('node:vm');

test('device storage is opt-in and one bundle preserves multi-dashboard wire identities',()=>{
  const model=require('../../js/dashboard_model.js');
  const root={ESPIDE_DASHBOARD_MODEL:model};
  vm.runInNewContext(fs.readFileSync(sourceDir+'/dashboard_host.js','utf8'),{window:root,TextEncoder,btoa});
  const host=root.ESPIDE_DASHBOARD_HOST.install({});
  const configs=['first','second'].map(title=>({...model.defaults(),title,
    points:[{id:'value',label:'Value',kind:'i',direction:'out',connected:true,binding:'trusted input'}],widgets:[]}));
  const blocks=configs.map((config,i)=>({id:'block_'+i,type:'espide_dashboard',isEnabled:()=>true,getDashboardConfig:()=>config}));
  const workspace={getAllBlocks:()=>blocks};
  assert.equal(host.buildRunAssets(workspace).length,0);
  delete configs[0].storeOnDevice;assert.equal(host.buildRunAssets(workspace).length,0);
  configs[0].storeOnDevice=true;
  let assets=host.buildRunAssets(workspace);
  assert.equal(assets.length,1);assert.equal(assets[0].path,'dashboard.json');
  let bundle=JSON.parse(assets[0].content);
  assert.equal(bundle.format,'espide-dashboards');assert.equal(bundle.dashboards.length,1);
  assert.equal(bundle.dashboards[0].wire.schema,model.plan(configs[0],null,blocks[0].id).schema);
  configs[1].storeOnDevice=true;
  bundle=JSON.parse(host.buildRunAssets(workspace)[0].content);
  assert.equal(bundle.dashboards.length,2);
  for(let i=0;i<2;i++){
    assert.equal(bundle.dashboards[i].wire.schema,model.plan(configs[i],null,blocks[i].id).schema);
    assert.equal(bundle.dashboards[i].dashboard.points[0].binding,undefined);
  }
  assert.notEqual(bundle.dashboards[0].wire.schema,bundle.dashboards[1].wire.schema);
  configs.forEach(config=>{config.storeOnDevice=false;});
  assert.equal(host.buildRunAssets(workspace).length,0);
  assert.equal(host.buildRunAssets({getAllBlocks:()=>[]}).length,0);
});

test('Stop project releases dashboard ownership before the standard IDE stop',async()=>{
  const root={ESPIDE_DASHBOARD_MODEL:{}};
  vm.runInNewContext(fs.readFileSync(sourceDir+'/dashboard_host.js','utf8'),{window:root});
  const order=[];
  let connected=true, released=false;
  const host=root.ESPIDE_DASHBOARD_HOST.install({
    translate:key=>key,
    isConnected:()=>connected,
    bridge:{async stop(){await Promise.resolve();released=true;order.push('release');}},
    async stopCode(){assert.equal(released,true);order.push('stop');}
  });
  await host.stopProject();
  assert.deepEqual(order,['release','stop']);
  connected=false;
  await assert.rejects(host.stopProject(),/noBoard/);
  assert.deepEqual(order,['release','stop']);
});

test('opening a dashboard automatically attaches only when the board is connected',async()=>{
  const urls=[],root={ESPIDE_DASHBOARD_MODEL:{},ESPIDE_DASHBOARD_TRANSPORT:{
    async closeDialog(){},openDialog(bridge,url){urls.push(url);}}};
  vm.runInNewContext(fs.readFileSync(sourceDir+'/dashboard_host.js','utf8'),{window:root});
  let connected=true;
  const block={type:'espide_dashboard',isEnabled:()=>true};
  const host=root.ESPIDE_DASHBOARD_HOST.install({getWorkspace:()=>({getAllBlocks:()=>[block]}),
    isConnected:()=>connected,url:value=>value,closeLabel:()=>'',bridge:{}});
  await host.open(block);assert.equal(urls.at(-1),'js/dashboard_panel.html?connect=1');
  connected=false;await host.open(block);assert.equal(urls.at(-1),'js/dashboard_panel.html');
  connected=true;await host.open(block,false);assert.equal(urls.at(-1),'js/dashboard_panel.html');
});

test('Run uploads only configuration assets and propagates failures',async()=>{
  const html=fs.readFileSync(sourceDir+'/../index.html','utf8');
  const source=html.slice(html.indexOf('    async function uploadDashboardRunAssets('),html.indexOf('    async function uploadAutomaticBlocklyBackup('));
  const files=[{path:'dashboard.json',content:'{"title":"Český"}'}];
  const sent=[];
  const context={TextEncoder,projectMode:'blocks',demoWorkspace:{},
    window:{ESPIDE_DASHBOARD:{buildRunAssets:()=>files}},
    fetch:async()=>{throw Error('Library download is forbidden');}};
  vm.createContext(context);vm.runInContext(source,context);
  const dev={async sendFile(path,bytes){sent.push({path,bytes});}};
  assert.equal(await context.uploadDashboardRunAssets(dev),true);
  assert.deepEqual(sent.map(f=>f.path),['dashboard.json']);
  assert.equal(new TextDecoder().decode(sent[0].bytes),files[0].content);
  sent.length=0;await context.uploadDashboardRunAssets(dev);assert.equal(sent.length,1);
  dev.sendFile=async()=>{throw Error('write failed');};await assert.rejects(context.uploadDashboardRunAssets(dev),/write failed/);
  context.window.ESPIDE_DASHBOARD.buildRunAssets=()=>[];
  sent.length=0;assert.equal(await context.uploadDashboardRunAssets(dev),false);assert.equal(sent.length,0);
  context.projectMode='text';assert.equal(await context.uploadDashboardRunAssets(dev),false);
});
