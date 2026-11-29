import {DashboardSession} from './dashboard_session.js';
import {sliderValue,displayNumber} from './dashboard_controls.js';
import {SignalHistory} from './dashboard_history.js';
import {VERSION,encodeValue} from './dashboard_protocol.js';
const host = window.parent.ESPIDE_DASHBOARD, bridge = window.parent.ESPIDE_DASHBOARD_REPL;
const model = window.parent.ESPIDE_DASHBOARD_MODEL;
const $ = id => document.getElementById(id), t = (key, vars) => host.text(key, vars);
const node = (tag, parent, text, className) => {
  const el = document.createElement(tag);
  if (text !== undefined) el.textContent = text;
  if (className) el.className = className;
  if (parent) parent.append(el);
  return el;
};
const svgNode = (tag, parent, attributes) => {
  const el = document.createElementNS('http://www.w3.org/2000/svg',tag);
  for (const [key,value] of Object.entries(attributes || {})) el.setAttribute(key,value);
  parent.append(el); return el;
};
let state = host.snapshot(), config = state.config, draft, editing = false, selected = null, selectedSignal = null;
let grid, building = false, session, flushing = false, statusKey = 'ready', managerBefore, stopping = false;
let historyLimits = new Map();
const pending = new Map(), values = new Map(), histories = new Map(), cards = new Map();
const defaults = {value:[3,3],state:[3,2],number:[3,2],text:[4,2],slider:[4,3],toggle:[3,2],button:[3,3],chart:[6,4],gauge:[3,4],percentage:[3,4]};
const current = () => editing ? draft : config;
const view = widget => {
  const signal = current().points.find(p => p.id === widget.signalId);
  return {...widget,kind:signal.kind,direction:signal.direction,variableName:signal.label};
};
let lastUpdate = null, pulseTimer, floating = host.windowState().floating;
function updatedTime() {
  if(lastUpdate===null){$('last-update').textContent=t('noData');return;}
  const elapsed=Math.max(0,Date.now()-lastUpdate), recent=elapsed<1000;
  $('last-update').textContent=t(recent?'lastUpdateMs':'lastUpdate', {
    time:new Date(lastUpdate).toLocaleTimeString(document.documentElement.lang),
    milliseconds:Math.floor(elapsed),seconds:Math.floor(elapsed/1000)
  });
  $('last-update').title=$('last-update').textContent;
}

function renderSignals() {
  const box=$('signal-list');box.replaceChildren();
  current().points.forEach(p=>{
    const button=node('button',box,p.label || t('signal'),'signal-item');
    button.classList.toggle('active',p.id===selectedSignal);
    button.onclick=()=>{selectedSignal=p.id;renderSignals();renderSignalProperties();};
  });
  $('add-signal').disabled=current().points.length>=32;
}
function signalInspector(box,p) {
  field(box,'label',p.label,v=>{p.label=v;renderSignals();cards.forEach(c=>renderCard(c.point,c.item));}).maxLength=64;
  const rebuild=()=>{
    draft.widgets.filter(w=>w.signalId===p.id).forEach(w=>{
      if(!types(p).includes(w.widget))w.widget='value';
      if(p.kind==='i'){w.step=1;w.decimals=0;w.min=Math.floor(w.min);w.max=Math.ceil(w.max);}
      w.value=p.kind==='b'?true:p.kind==='s'?'':1;
    });buildGrid();renderPalette();renderSignalProperties();
  };
  select(box,'kind',['i','f','b','s'].map(k=>[k,t(k)]),p.kind,v=>{p.kind=v;rebuild();});
  select(box,'direction',['out','in','inout'].map(k=>[k,t(k)]),p.direction,v=>{p.direction=v;rebuild();});
  node('p',box,p.variableName ? t('binding')+': '+p.variableName:p.connected ? t('expressionBinding'):t('unbound'),'binding-note');
  node('p',box,t('signalHint'),'hint');
  const remove=node('button',box,t('removeSignal'),'remove');
  remove.onclick=()=>{
    draft.widgets=draft.widgets.filter(w=>w.signalId!==p.id);
    draft.points=draft.points.filter(other=>other.id!==p.id);
    selectedSignal=draft.points[0]?.id || null;buildGrid();renderSignals();renderPalette();renderSignalProperties();
  };
}
function renderSignalProperties() {
  const box=$('signal-properties');box.replaceChildren();
  const p=draft?.points.find(p=>p.id===selectedSignal);
  if(p)signalInspector(box,p);else node('p',box,t('addSignalFirst'),'hint');
}
function openSignals() {
  if(!editing || $('signal-manager').open)return;
  syncLayouts();managerBefore={draft:structuredClone(draft),selected};
  if(!draft.points.some(p=>p.id===selectedSignal))selectedSignal=draft.points[0]?.id || null;
  $('signal-error').hidden=true;renderSignals();renderSignalProperties();
  $('signal-manager').showModal();
}
function closeSignals(apply) {
  if(apply){
    try{draft=model.validate(draft,true);}catch{ $('signal-error').textContent=t('invalid');$('signal-error').hidden=false;return; }
  }else{draft=managerBefore.draft;selected=managerBefore.selected;}
  managerBefore=null;$('signal-manager').close();
  if(!draft.widgets.some(w=>w.id===selected))selected=draft.widgets[0]?.id || null;
  buildGrid();renderPalette();renderInspector();$('manage-signals').focus();
}
$('manage-signals').onclick=openSignals;
$('signals-cancel').onclick=()=>closeSignals(false);
$('signals-apply').onclick=()=>closeSignals(true);
$('signal-manager').oncancel=e=>{e.preventDefault();closeSignals(false);};
const resizeObserver = new ResizeObserver(entries => entries.forEach(({target}) => {
  const card = cards.get(target.closest('.grid-stack-item')?.dataset.pointId);
  if(card){fitCard(card);if(card.canvas)drawChart(card);}
}));
function status(key) { statusKey = key; $('status').textContent = t(key); }
function appearance() {
  const root = window.parent.document.documentElement, style = window.parent.getComputedStyle(root);
  for (const name of style) if(name.startsWith('--ui-') || name.startsWith('--button-')) document.documentElement.style.setProperty(name,style.getPropertyValue(name));
  document.documentElement.classList.toggle('theme-dark',root.classList.contains('theme-dark'));
  const changed = document.documentElement.lang !== root.lang;
  document.documentElement.lang = root.lang;
  $('name').setAttribute('aria-label',t('title'));
  $('dashboard-select').setAttribute('aria-label',t('chooseDashboard'));
  document.querySelectorAll('[data-text]').forEach(el => {el.textContent=t(el.dataset.text);});
  $('connect').textContent=t(session ? 'disconnect':'connect');
  if(changed){renderSignals();updatedTime();renderPalette(); if(editing){renderInspector();if($('signal-manager').open)renderSignalProperties();} cards.forEach(c=>renderCard(c.point,c.item));}
  host.updateWindow({editing,title:current().title});
  $('status').textContent=t(statusKey);
  cards.forEach(c=>{if(c.canvas)drawChart(c);});
}
function field(parent,key,value,change,type='text') {
  const label=node('label',parent);node('span',label,t(key));
  const input=node('input',label); input.type=type;input.value=value ?? '';
  input.oninput=()=>change(type==='number' ? Number(input.value):input.value);
  return input;
}
function select(parent,key,choices,value,change) {
  const label=node('label',parent);node('span',label,t(key));
  const input=node('select',label);
  choices.forEach(([id,text])=>{const option=node('option',input,text);option.value=id;});
  input.value=value;input.onchange=()=>change(input.value);return input;
}
function types(p) {
  const list=['value'];
  if(p.kind==='b')list.push('state');
  if(['i','f'].includes(p.kind))list.push('gauge','percentage','chart');
  if(p.direction!=='out'){
    if(['i','f'].includes(p.kind))list.push('number','slider');
    if(p.kind==='b')list.push('toggle');
    if(p.kind==='s')list.push('text');
    list.push('button');
  }
  return list;
}
function format(p,value) {
  if(value===undefined)return '–';
  if(p.kind==='b')return value ? (p.onText || t('yes')):(p.offText || t('no'));
  return ['i','f'].includes(p.kind) ? displayNumber(p,value):String(value);
}
function renderPalette() {
  $('palette-list').replaceChildren();
  const icons={value:'123',number:'±',text:'Aa',state:'●',toggle:'◉',button:'▰',slider:'↔',percentage:'%'};
  model.WIDGETS.forEach(type=>{
    const button=node('button',$('palette-list'),undefined,'palette-item');
    button.disabled=!current().points.some(p=>types(p).includes(type));
    button.draggable=!button.disabled;button.dataset.widget=type;
    const icon=node('span',button,icons[type] || '', 'palette-icon'); icon.setAttribute('aria-hidden','true');
    if(type==='chart'||type==='gauge'){
      const svg=svgNode('svg',icon,{viewBox:'0 0 30 24'});
      svgNode('path',svg,{d:type==='chart'?'M2 2v20h26M5 16l6-7 5 4 5-8 6 3':'M3 21a12 12 0 0 1 24 0M15 20l7-9'});
    }
    node('span',button,t(type));button.onclick=()=>add(type);
    button.ondragstart=e=>{e.dataTransfer.setData('application/x-espide-widget',type);e.dataTransfer.effectAllowed='copy';};
  });
}
function choose(id) {
  selected=id;selectedSignal=null;renderSignals();
  cards.forEach((c,key)=>c.item.classList.toggle('selected',editing && key===id));
  if(editing)renderInspector();
}
function renderInspector() {
  const box=$('properties');box.replaceChildren();
  const p=draft?.widgets.find(p=>p.id===selected);
  if(!p){node('p',box,t('selectWidget'),'hint');return;}
  const update=(rebuild=false)=>{const c=cards.get(p.id);if(c)renderCard(p,c.item);if(rebuild)renderInspector();};
  field(box,'label',p.label,v=>{p.label=v;update();}).maxLength=64;
  const signalPoint=()=>draft.points.find(s=>s.id===p.signalId);
  select(box,'signal',draft.points.map(s=>[s.id,s.label || t('signal')]),p.signalId,v=>{
    p.signalId=v;const signal=signalPoint();
    if(!types(signal).includes(p.widget))p.widget='value';
    p.value=signal.kind==='b'?true:signal.kind==='s'?'':1;
    if(signal.kind==='i'){p.step=1;p.decimals=0;p.min=Math.floor(p.min);p.max=Math.ceil(p.max);}
    update(true);
  });
  const kind=signalPoint().kind;
  select(box,'widget',types(signalPoint()).map(k=>[k,t(k)]),p.widget,v=>{p.widget=v;update(true);});
  if(['i','f'].includes(kind)){
    const row=node('div',box,undefined,'property-row');
    field(row,'unit',p.unit,v=>{p.unit=v;update();}).maxLength=16;
    const decimals=field(row,'decimals',p.decimals,v=>{p.decimals=v;update();},'number');decimals.min=0;decimals.max=8;
  }
  if(['slider','number','gauge','percentage'].includes(p.widget)){
    const row=node('div',box,undefined,'property-row');
    ['min','max'].forEach(key=>{field(row,key,p[key],v=>{p[key]=v;update();},'number').step='any';});
    if(['slider','number'].includes(p.widget))field(box,'step',p.step,v=>{p.step=v;update();},'number').step='any';
  }
  if(kind==='b'){
    const row=node('div',box,undefined,'property-row');
    field(row,'onText',p.onText,v=>{p.onText=v;update();}).maxLength=32;
    field(row,'offText',p.offText,v=>{p.offText=v;update();}).maxLength=32;
  }
  if(p.widget==='button'){
    if(kind==='b')select(box,'buttonValue',[['1',t('yes')],['0',t('no')]],p.value?'1':'0',v=>{p.value=v==='1';});
    else field(box,'buttonValue',p.value,v=>{p.value=v;},kind==='s'?'text':'number').step='any';
  }
  if(p.widget==='chart'){
    const count=field(box,'historyPoints',p.historyPoints ?? 250,v=>{
      p.historyPoints=v;configureHistory();update();
    },'number');count.min=2;count.max=10000;count.step=1;
    node('p',box,t('historyHint'),'hint');
  }
  node('p',box,t('placement'),'section-label');
  const geometry={...p.layout};
  const sizeRow=node('div',box,undefined,'property-row');
  for(const [key,label] of [['w','width'],['h','height']]){
    const input=field(sizeRow,label,geometry[key],v=>{
      const next={...p.layout,[key]:v};
      if(!Number.isInteger(v)||v<(key==='h'?2:1)||v>12)return;
      if(next.x+next.w>12)next.x=12-next.w;
      grid.update(cards.get(p.id).item,next);syncLayouts();
    },'number');input.min=key==='h'?2:1;input.max=12;input.disabled=grid.getColumn()!==12;
  }
  node('p',box,t('moveHint'),'hint');
  const remove=node('button',box,t('remove'),'remove');remove.onclick=()=>removeWidget(p.id);
}
function removeWidget(id=selected) {
  if(!editing || $('signal-manager').open)return;
  const index=draft.widgets.findIndex(w=>w.id===id);if(index<0)return;
  syncLayouts();draft.widgets.splice(index,1);
  selected=draft.widgets[Math.min(index,draft.widgets.length-1)]?.id || null;
  buildGrid();renderInspector();
  (cards.get(selected)?.item || $('stage')).focus({preventScroll:true});
}
$('stage').tabIndex=-1;
document.addEventListener('keydown',e=>{
  if(e.key!=='Delete' || e.defaultPrevented || e.ctrlKey || e.metaKey || e.altKey ||
      e.target.closest?.('input,textarea,select,[contenteditable]'))return;
  if(editing && selected && !$('signal-manager').open){e.preventDefault();removeWidget();}
});

function syncLayouts() {
  if(building||!editing||grid.getColumn()!==12)return;
  draft.widgets.forEach(p=>{const n=cards.get(p.id)?.item.gridstackNode;if(n)p.layout={x:n.x,y:n.y,w:n.w,h:n.h};});
}
function buildGrid() {
  configureHistory();
  building=true;resizeObserver.disconnect();if(grid)grid.destroy(false);cards.clear();$('grid').replaceChildren();
  grid=GridStack.init({column:12,cellHeight:floating?36:48,margin:4,animate:false,float:true,staticGrid:!editing,handle:'.grid-stack-item-content',draggable:{cancel:'.widget-delete'},resizable:{handles:'se'},columnOpts:{breakpoints:floating?[{w:300,c:1},{w:600,c:6}]:[{w:540,c:1}]}},$('grid'));
  const points=current().widgets;
  points.forEach((p,index)=>{
    const item=node('div',$('grid'),undefined,'grid-stack-item');item.dataset.pointId=p.id;
    node('div',item,undefined,'grid-stack-item-content');
    renderCard(p,item); // Create the stable drag surface before GridStack binds it.
    const [w,h]=defaults[p.widget] || defaults.value;
    const layout=floating ? {w:p.widget==='chart'?grid.getColumn():Math.max(1,Math.floor(grid.getColumn()/2)),h:p.widget==='chart'?4:3,autoPosition:true} : p.layout || {w:p.width===2?6:w,h,autoPosition:true};
    grid.makeWidget(item,{...layout,id:p.id,minW:p.widget==='slider'?2:1,minH:2,maxH:12});
    if(!p.layout && !floating){const n=item.gridstackNode;p.layout=grid.getColumn()===12 ? {x:n.x,y:n.y,w:n.w,h:n.h}:{x:0,y:index*h,w,h};}
    item.tabIndex=editing?0:-1;
    item.onfocusin=()=>{if(editing && selected!==p.id)choose(p.id);};
    item.onclick=e=>{if(editing){choose(p.id);item.focus({preventScroll:true});}};
  });
  building=false;syncLayouts();
  grid.on('change',syncLayouts);
  grid.on('dragstart resizestart',(event,item)=>{if(editing)choose(item.dataset.pointId);});
  grid.on('dragstop resizestop',()=>{syncLayouts();if(editing)renderInspector();});
  $('empty').hidden=points.length>0;
  $('summary').textContent=t('counts',{signals:current().points.length,widgets:points.length})+' · '+current().period+' ms';
  cards.forEach((c,id)=>c.item.classList.toggle('selected',editing && id===selected));
}
function renderCard(p,item) {
  p=view(p);
  const old=cards.get(p.id);if(old){resizeObserver.unobserve(old.body);if(old.canvas)resizeObserver.unobserve(old.canvas);}
  const box=item.querySelector('.grid-stack-item-content');
  const head=old?.head || node('div',null,undefined,'widget-head');
  box.replaceChildren(head);head.replaceChildren();
  if(editing)node('span',head,'⠿','drag-grip').setAttribute('aria-hidden','true');
  node('h2',head,p.label || p.variableName || t('value'));
  if(editing){
    const remove=node('button',head,undefined,'widget-delete');
    remove.type='button';remove.title=t('removeWidget');remove.setAttribute('aria-label',t('removeWidget'));
    const icon=svgNode('svg',remove,{viewBox:'0 0 24 24','aria-hidden':'true'});
    svgNode('path',icon,{d:'M3 6h18M9 6V3h6v3M5 6l1 15h12l1-15M10 10v7m4-7v7'});
    remove.onclick=e=>{e.stopPropagation();removeWidget(p.id);};
  }

  head.tabIndex=editing?0:-1;head.title=editing?t('moveHint'):'';
  head.setAttribute('aria-label',p.label || p.variableName || t('value'));
  head.onkeydown=e=>{
    if(!editing||!e.altKey||!['ArrowLeft','ArrowRight','ArrowUp','ArrowDown'].includes(e.key))return;
    e.preventDefault();if(grid.getColumn()!==12)return;
    const n=item.gridstackNode, delta=(e.key==='ArrowLeft'||e.key==='ArrowUp')?-1:1;
    const key=e.shiftKey?(e.key.includes('Left')||e.key.includes('Right')?'w':'h'):(e.key.includes('Left')||e.key.includes('Right')?'x':'y');
    const next={x:n.x,y:n.y,w:n.w,h:n.h};next[key]=Math.max(key==='h'?2:key==='w'?1:0,next[key]+delta);
    if(next.x+next.w>12||next.h>12)return;grid.update(item,next);syncLayouts();choose(p.id);
  };
  if(editing)node('div',box,p.variableName || t('unboundShort'),'widget-binding');
  const body=node('div',box,undefined,'widget-body');
  const card={point:p,item,head,body,output:null,control:null,canvas:null};cards.set(p.id,card);
  if(p.widget==='chart'){
    const wrap=node('div',body,undefined,'chart-wrap');card.canvas=node('canvas',wrap);
    card.canvas.setAttribute('aria-label',p.label || t('chart'));
    card.empty=node('span',wrap,t('waiting'),'chart-empty');resizeObserver.observe(card.canvas);
  }else if(p.widget==='gauge'||p.widget==='percentage'){
    const wrap=node('div',body,undefined,'gauge-wrap'),circle=p.widget==='percentage';
    const svg=svgNode('svg',wrap,{viewBox:circle?'0 0 140 140':'0 0 160 105',role:'img','aria-label':p.label || t(p.widget)});
    const d=circle?'M70 12a58 58 0 1 1-.01 0':'M16 82a64 64 0 0 1 128 0';
    svgNode('path',svg,{d,class:'gauge-track'});
    card.arc=svgNode('path',svg,{d,class:'gauge-fill',pathLength:100,'stroke-dasharray':'0 100'});
    card.svgValue=svgNode('text',svg,{x:circle?70:80,y:circle?77:76,class:'gauge-text'});
    if(!circle){svgNode('text',svg,{x:11,y:100,class:'gauge-bound'}).textContent=format(p,p.min);svgNode('text',svg,{x:148,y:100,class:'gauge-bound','text-anchor':'end'}).textContent=format(p,p.max);}
  }else{
    if(!['number','text','slider'].includes(p.widget))card.output=node('output',body);
    if(card.output && p.kind==='s')card.output.className='text-value';
    if(p.widget==='slider'){
      body.classList.add('slider-body');
      const row=node('div',body,undefined,'slider-controls');
      card.minus=node('button',row,'−');card.minus.type='button';
      card.minus.setAttribute('aria-label',t('decrease'));
      card.number=node('input',row,undefined,'slider-number');card.number.type='number';card.number.placeholder='–';
      card.number.min=p.min;card.number.max=p.max;card.number.step=p.step;
      card.number.setAttribute('aria-label',t('enterValue')+': '+(p.label || p.variableName));
      if(p.unit)node('span',row,p.unit,'unit');
      card.plus=node('button',row,'+');card.plus.type='button';card.plus.setAttribute('aria-label',t('increase'));
      card.control=node('input',body);card.control.type='range';
      card.control.min=p.min;card.control.max=p.max;card.control.step=p.step;
      const preview=value=>{
        card.number.value=format(p,Number(value));
        card.minus.disabled=card.control.disabled || Number(value)<=p.min;
        card.plus.disabled=card.control.disabled || Number(value)+p.step>p.max+1e-9;
        fitCard(card);
      };
      const submit=value=>{
        try{const next=sliderValue(p,value);card.control.value=String(next);preview(next);enqueue(p,next);}
        catch{status('invalid');card.number.value=format(p,Number(card.control.value));}
      };
      card.control.oninput=()=>preview(card.control.value);
      card.control.onchange=()=>submit(card.control.value);
      card.control.onpointerdown=()=>{card.sliding=true;};
      card.control.onpointerup=card.control.onpointercancel=()=>{card.sliding=false;};
      card.number.onchange=()=>{if(!card.cancelNumber)submit(card.number.value);};
      card.number.onkeydown=e=>{
        if(e.key==='Enter')card.number.blur();
        if(e.key==='Escape'){card.cancelNumber=true;card.number.value=format(p,Number(card.control.value));card.number.blur();card.cancelNumber=false;}
      };
      card.minus.onclick=()=>submit(Number(card.control.value)-p.step);
      card.plus.onclick=()=>submit(Number(card.control.value)+p.step);
    }else if(['number','text'].includes(p.widget)){
      card.control=node('input',body);card.control.type=p.widget==='slider'?'range':p.widget==='number'?'number':'text';
      if(p.kind==='s')card.control.maxLength=128;else{card.control.min=p.min;card.control.max=p.max;card.control.step=p.step;}
      card.control.onchange=()=>{if(!card.control.checkValidity()){status('invalid');return;}enqueue(p,p.kind==='s'?card.control.value:Number(card.control.value));};
      card.control.onkeydown=e=>{if(e.key==='Enter')card.control.blur();};
    }else if(p.widget==='toggle'){
      const label=node('label',body,undefined,'switch');card.control=node('input',label);card.control.type='checkbox';card.control.setAttribute('role','switch');node('span',label,undefined,'switch-track');
      label.append(card.output);
      card.control.onchange=()=>enqueue(p,card.control.checked);
    }else if(p.widget==='button'){
      body.classList.add('button-body');
      card.control=node('button',body,p.label || p.variableName || t('button'),'write-button');card.control.onclick=()=>enqueue(p,p.value);
    }else if(p.widget==='state')card.output.className='state-output';
    if(card.control)card.control.setAttribute('aria-label',p.label || t(p.widget));
  }
  resizeObserver.observe(body);
  paint(card);
}
function paint(c) {
  const p=c.point,value=values.get(p.signalId),text=format(p,value);
  if(c.output){
    c.output.textContent='';
    if(p.widget==='state')node('span',c.output,undefined,'state-dot'+(value===true?' on':''));
    node('span',c.output,text);
    if(p.unit)node('span',c.output,p.unit,'unit');
  }
  if(c.control){
    c.control.disabled=editing || !session || session.ticket===undefined || session.closing || value===undefined;
    if((document.activeElement!==c.control || p.widget==='slider') && document.activeElement!==c.number && !c.sliding && !pending.has(p.signalId) && !flushing){
      if(p.widget==='toggle')c.control.checked=value===true;
      else if(p.widget!=='button')c.control.value=value===undefined?'':p.kind==='s'?value:p.widget==='slider'?String(value):format(p,value);
      if(c.number)c.number.value=value===undefined?'':format(p,value);
    }
  }
  if(c.number){
    c.number.disabled=c.minus.disabled=c.plus.disabled=c.control.disabled;
    if(!c.control.disabled){c.minus.disabled=Number(c.control.value)<=p.min;c.plus.disabled=Number(c.control.value)+p.step>p.max+1e-9;}
  }
  if(c.arc){
    c.arc.style.visibility=value===undefined?'hidden':'visible';
    const ratio=value===undefined?0:Math.max(0,Math.min(100,(Number(value)-p.min)/(p.max-p.min)*100));
    c.arc.setAttribute('stroke-dasharray',ratio+' 100');
    c.svgValue.textContent=text+(p.unit || (p.widget==='percentage'?'%':''));
    textMeasure.font='600 24px '+getComputedStyle(c.body).fontFamily;
    c.svgValue.style.fontSize=Math.min(24,24*110/Math.max(1,textMeasure.measureText(c.svgValue.textContent).width))+'px';
  }
  fitCard(c);
  if(c.canvas)drawChart(c);
}
const textMeasure=document.createElement('canvas').getContext('2d');
function fitCard(c) {
  c.body.classList.toggle('tight',c.body.clientHeight<70);
  const style=getComputedStyle(c.body);
  const width=c.body.clientWidth-parseFloat(style.paddingLeft)-parseFloat(style.paddingRight);
  const height=c.body.clientHeight-parseFloat(style.paddingTop)-parseFloat(style.paddingBottom);
  if(width<=0 || height<=0)return;
  if(c.point.widget==='button'){
    const font=Math.min(24,Math.max(10,(c.control.clientHeight-12)/1.2));
    textMeasure.font='600 '+font+'px '+style.fontFamily;
    const measured=textMeasure.measureText(c.control.textContent || ' ').width;
    c.body.style.setProperty('--button-font',Math.max(10,Math.min(font,font*Math.max(12,width-20)/Math.max(1,measured)))+'px');
    return;
  }
  const target=c.number || c.output;
  if(!target)return;
  const room=c.number?Math.max(12,c.number.clientWidth-8):width;
  const available=c.number?Math.min(32,height*.6):height;
  const maximum=c.point.kind==='s'?16:c.point.widget==='state'?18:34;
  const font=Math.max(10,Math.min(maximum,available/1.2));
  textMeasure.font='600 '+font+'px '+style.fontFamily;
  const label=c.number?c.number.value:target.textContent;
  target.title=label;
  const measured=textMeasure.measureText(label || '0').width;
  c.body.style.setProperty('--widget-font',Math.max(10,Math.min(font,font*room/Math.max(1,measured)))+'px');
}
const chartLimit=widget=>Number.isInteger(widget.historyPoints) && widget.historyPoints>=2 && widget.historyPoints<=10000 ? widget.historyPoints:250;
function configureHistory() {
  const limits=new Map();
  current().widgets.filter(w=>w.widget==='chart').forEach(w=>limits.set(w.signalId,Math.max(limits.get(w.signalId)||0,chartLimit(w))));
  histories.forEach((history,id)=>{if(limits.has(id))history.resize(limits.get(id));else histories.delete(id);});
  historyLimits=limits;
}
function drawChart(c) {
  const canvas=c.canvas, width=canvas.clientWidth, height=canvas.clientHeight;
  if(!width||!height)return;
  const ratio=devicePixelRatio||1;canvas.width=Math.round(width*ratio);canvas.height=Math.round(height*ratio);
  const ctx=canvas.getContext('2d');ctx.scale(ratio,ratio);
  const history=histories.get(c.point.signalId), limit=chartLimit(c.point), count=Math.min(history?.length||0,limit);
  c.empty.hidden=count>0;canvas.title=t('chartSamples',{count,limit});
  if(!count)return;
  const offset=history.length-count;
  const style=getComputedStyle(document.documentElement),top=8,bottom=Math.max(10,height-22),right=width-8;
  let min=Infinity,max=-Infinity;
  for(let i=offset;i<history.length;i++){const value=history.at(i).value;min=Math.min(min,value);max=Math.max(max,value);}
  const pad=(max-min || 1)*.1;min-=pad;max+=pad;
  ctx.font='10px '+style.getPropertyValue('--ui-font-family');ctx.fillStyle=style.getPropertyValue('--ui-text-muted');
  const labels=[max,max-(max-min)/2,min].map(value=>format(c.point,value));
  const left=width<130?4:Math.min(width*.45,Math.max(38,...labels.map(label=>ctx.measureText(label).width+6)));
  for(let i=0;i<3;i++){
    const y=top+(bottom-top)*i/2;if(width>=130)ctx.fillText(labels[i],0,y+3,left-5);
    ctx.strokeStyle=style.getPropertyValue('--ui-border-soft');ctx.beginPath();ctx.moveTo(left,y);ctx.lineTo(right,y);ctx.stroke();
  }
  const start=history.at(offset).time,end=history.at(-1).time;
  ctx.fillText('-'+((end-start)/1000).toFixed(1)+' s',left,height-4);ctx.textAlign='right';ctx.fillText('0 s',right,height-4);ctx.textAlign='left';
  ctx.strokeStyle=style.getPropertyValue('--widget-accent') || style.getPropertyValue('--ui-accent');ctx.lineWidth=1.8;ctx.beginPath();
  for(let i=0;i<count;i++){
    const sample=history.at(offset+i), x=left+(sample.time-start)/Math.max(1,end-start)*(right-left),y=top+(max-sample.value)/(max-min)*(bottom-top);
    if(i)ctx.lineTo(x,y);else ctx.moveTo(x,y);
  }
  ctx.stroke();
}

function sample(data) {
  if(statusKey==='waiting' || statusKey==='pending')status('connected');
  const now=performance.now();
  data.forEach((value,index)=>{
    const p=config.points[index];if(!p)return;values.set(p.id,value);
    const limit=historyLimits.get(p.id);
    if(limit){
      const history=histories.get(p.id)||new SignalHistory(limit);history.push(value,now);histories.set(p.id,history);
    }
  });
  cards.forEach(paint);
  lastUpdate=Date.now();updatedTime();
  clearTimeout(pulseTimer);$('sample-dot').classList.add('received');
  pulseTimer=setTimeout(()=>$('sample-dot').classList.remove('received'),180);
}

function enqueue(p,value) {
  if(editing)return;
  try{encodeValue(p.kind,value);pending.set(p.signalId,value);flush();}catch{status('invalid');}
}
async function flush() {
  if(flushing||!session)return;flushing=true;const currentSession=session;
  try{
    while(pending.size&&session===currentSession&&!currentSession.closing){
      const [id,value]=pending.entries().next().value;pending.delete(id);
      const index=config.points.findIndex(p=>p.id===id);if(index>=0)await currentSession.write(index,value);
    }
  }catch{if(!currentSession.closing)status('failed');}finally{flushing=false;}
}
function windowMode() {
  floating=host.windowState().floating;
  document.body.classList.toggle('floating',floating);
  if(grid)buildGrid();
}
window.addEventListener('dashboard-window-mode',windowMode);
windowMode();
function mode() {
  host.updateWindow({editing,title:current().title});
  const picker=$('dashboard-select');picker.replaceChildren();
  const dashboards=state.dashboards || [];
  dashboards.forEach((d,index)=>{
    const title=dashboards.filter(other=>other.title===d.title).length>1 ? d.title+' ('+(index+1)+')':d.title;
    const option=node('option',picker,title);option.value=d.id;
  });
  picker.value=state.dashboardId || '';picker.hidden=editing || dashboards.length<2;
  $('app').classList.toggle('editing',editing);
  for(const id of ['palette','inspector','name','refresh','device-storage','manage-signals','save','cancel'])$(id).hidden=!editing;
  $('store-on-device').checked=current().storeOnDevice===true;
  $('device-storage').title=t('storeOnDeviceHint');
  for(const id of ['title','edit','run','stop','connect'])$(id).hidden=editing;
  const caps=host.capabilities || {};
  for(const id of ['edit','run','stop'])if(caps[id]===false)$(id).hidden=true;
  if(caps.files===false)for(const id of ['export-dashboard','import-dashboard'])$(id).hidden=true;
  $('title').textContent=config.title;$('name').value=current().title;$('period').value=String(current().period);
  $('run').disabled=$('connect').disabled=!config.points.length;
  $('stop').disabled=!state.connected;
  buildGrid();renderSignals();renderPalette();if(editing)renderInspector();
}
async function edit() {
  host.setFloating(false);
  await session?.close();state=host.snapshot();config=state.config;draft=structuredClone(config);
  editing=true;selected=draft.widgets[0]?.id || null;selectedSignal=null;mode();status('designHint');if(!draft.points.length)openSignals();
}
function add(type,position) {
  if(!editing)return;
  if(draft.widgets.length>=64){status('widgetLimit');return;}
  const signal=draft.points.find(p=>p.id===selectedSignal && types(p).includes(type)) || draft.points.find(p=>types(p).includes(type));
  if(!signal){status('addSignalFirst');return;}
  const kind=signal.kind;
  const p={id:crypto.randomUUID().replaceAll('-','_'),signalId:signal.id,label:'',widget:type,
    min:0,max:100,step:kind==='i'?1:.1,decimals:kind==='i'?0:2,value:kind==='b'?true:kind==='s'?'':1,unit:''};
  if(position){const [w,h]=defaults[type];p.layout={x:Math.min(12-w,position.x),y:position.y,w,h};}
  draft.widgets.push(p);selected=p.id;selectedSignal=null;buildGrid();renderSignals();renderInspector();
}
$('add-signal').onclick=()=>{
  if(!editing || draft.points.length>=32)return;
  const p={id:crypto.randomUUID().replaceAll('-','_'),label:t('pointName',{number:draft.points.length+1}),kind:'f',direction:'inout',variableId:'',variableName:''};
  draft.points.push(p);selectedSignal=p.id;renderSignals();renderPalette();renderSignalProperties();buildGrid();
  $('signal-properties').querySelector('input')?.focus();
};

async function connect() {
  if(session){await session.close();return;}
  state=host.snapshot();config=state.config;
  if(!state.connected){status('noBoard');return;}
  if(!state.plan){status('connectVariables');return;}
  status('waiting');$('connect').textContent=t('disconnect');
  const currentSession=session=new DashboardSession(bridge,state.plan,sample,error=>{
    if(session!==currentSession)return;session=null;pending.clear();cards.forEach(paint);
    $('connect').textContent=t('connect');$('connect').disabled=$('edit').disabled=$('run').disabled=stopping;status(error?'failed':'stopped');
  });
  try{await currentSession.attach();if(currentSession.closing)return;
    $('connect').textContent=t('disconnect');$('connect').disabled=$('edit').disabled=$('run').disabled=stopping;
    status(currentSession.lastSample===undefined?'waiting':'connected');
  }catch{if(session===currentSession && !currentSession.closing)status('failed');}
}
$('edit').onclick=edit;$('connect').onclick=connect;
$('store-on-device').onchange=()=>{if(editing)draft.storeOnDevice=$('store-on-device').checked;};
$('dashboard-select').onchange=async()=>{
  const picker=$('dashboard-select');picker.disabled=true;
  try{await host.selectDashboard(picker.value,!!session);}catch{picker.disabled=false;picker.value=state.dashboardId;status('failed');}
};
$('run').onclick=async()=>{try{await host.runProject();}catch(e){$('status').textContent=e.message;}};
$('stop').onclick=async()=>{
  if(stopping)return;stopping=true;
  const buttons=['stop','run','connect','edit','dashboard-select'];buttons.forEach(id=>$(id).disabled=true);
  try{await host.stopProject();status('projectStopped');}catch(e){$('status').textContent=e.message;}
  finally{
    stopping=false;buttons.forEach(id=>$(id).disabled=false);
    state=host.snapshot();$('stop').disabled=!state.connected;
    $('run').disabled=$('connect').disabled=!config.points.length;
  }
};

$('export-dashboard').onclick=()=>{
  try{
    if(editing)syncLayouts();
    const saved=current();let plan=null;
    try{plan=model.plan(saved,id=>state.variables?.some(v=>v.id===id),state.wireIdentity || '');}catch{}
    const file=model.exportFile(saved,plan?{protocol:VERSION,schema:plan.schema}:null);
    const url=URL.createObjectURL(new Blob([JSON.stringify(file,null,2)],{type:'application/json'}));
    const link=node('a',document.body);link.href=url;
    link.download=(saved.title.replace(/[<>:"/\\|?*\x00-\x1f]/g,'_').trim() || 'dashboard')+'.espdash.json';
    link.click();link.remove();setTimeout(()=>URL.revokeObjectURL(url),1000);status('exported');
  }catch{status('invalid');}
};
$('import-dashboard').onclick=()=>{$('dashboard-file').value='';$('dashboard-file').click();};
$('dashboard-file').onchange=async()=>{
  const file=$('dashboard-file').files[0];if(!file)return;
  if(file.size>1024*1024){status('fileTooLarge');return;}
  let imported;
  try{imported=model.importFile(JSON.parse(await file.text()),current());}
  catch{status('invalidFile');return;}
  await session?.close();host.setFloating(false);
  state=host.snapshot();config=state.config;draft=imported;editing=true;
  selected=draft.widgets[0]?.id || null;selectedSignal=null;pending.clear();values.clear();histories.clear();
  mode();status('imported');if(!draft.points.length)openSignals();
};
$('name').oninput=()=>{if(draft)draft.title=$('name').value;};
$('period').onchange=()=>{if(draft){draft.period=Number($('period').value);$('summary').textContent=t('counts',{signals:draft.points.length,widgets:draft.widgets.length})+' · '+draft.period+' ms';}};
$('cancel').onclick=()=>{editing=false;draft=null;mode();status('ready');};
$('save').onclick=()=>{
  try{syncLayouts();state=host.save(draft);config=state.config;editing=false;draft=null;mode();status(state.plan?'saved':'connectVariables');}
  catch{status('invalid');}
};
$('stage').ondragover=e=>{if(editing&&e.dataTransfer.types.includes('application/x-espide-widget')){e.preventDefault();e.dataTransfer.dropEffect='copy';}};
$('stage').ondrop=e=>{
  if(!editing)return;const type=e.dataTransfer.getData('application/x-espide-widget');if(!model.WIDGETS.includes(type))return;
  e.preventDefault();const bounds=$('grid').getBoundingClientRect();
  add(type,grid.getColumn()===12?{x:Math.max(0,Math.floor((e.clientX-bounds.left)/bounds.width*12)),y:Math.max(0,Math.floor((e.clientY-bounds.top)/48))}:null);
};
appearance();renderPalette();mode();status('ready');updatedTime();
const ageTimer=setInterval(updatedTime,100);
const observer=new MutationObserver(appearance);observer.observe(window.parent.document.documentElement,{attributes:true,attributeFilter:['class','style','lang']});
window.addEventListener('pagehide',()=>{observer.disconnect();resizeObserver.disconnect();clearInterval(ageTimer);clearTimeout(pulseTimer);},{once:true});
if(!config.points.length && host.capabilities?.edit!==false)edit();else if(config.points.length && new URLSearchParams(location.search).get('connect'))connect();
