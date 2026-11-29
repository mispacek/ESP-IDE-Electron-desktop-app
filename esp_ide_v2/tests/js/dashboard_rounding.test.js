import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import vm from 'node:vm';
import {JSDOM} from '../../../blockly-6.20210701.0/node_modules/jsdom/lib/api.js';
import {displayNumber} from '../../js/dashboard_controls.js';

const source=readFileSync(new URL('../../js/dashboard_panel.js',import.meta.url),'utf8');
const part=(start,end)=>source.slice(source.indexOf(start),source.indexOf(end,source.indexOf(start)));
test('received float32 values follow widget precision without negative zero',()=>{
 const received=new Float32Array([33.1])[0];
 assert.equal(displayNumber({kind:'f',decimals:1},received),'33.1');
 assert.equal(displayNumber({kind:'f',decimals:2},received),'33.10');
 assert.equal(displayNumber({kind:'f',decimals:0},received),'33');
 assert.equal(displayNumber({kind:'f',decimals:8},received),'33.09999847');
 assert.equal(displayNumber({kind:'f',decimals:2},-.004),'0.00');
 assert.equal(displayNumber({kind:'i',decimals:3},12),'12');
});
test('actual telemetry painting formats all numeric readouts and preserves an active edit',()=>{
 const {window}=new JSDOM('<main></main>'),document=window.document;
 const value=new Float32Array([33.1])[0],values=new Map([['signal',value]]);
 const context=vm.createContext({document,displayNumber,t:key=>key,values,pending:new Map(),flushing:false,editing:false,session:{ticket:1},
  fitCard(){},drawChart(){},node(tag,parent,text){const element=document.createElement(tag);if(text!==undefined)element.textContent=text;parent.append(element);return element;}});
 vm.runInContext(part('function format(', 'function renderPalette(')+part('function paint(', 'const textMeasure='),context);
 for(const widget of ['value','number','slider','button','gauge','percentage']){
  const p={widget,kind:'f',decimals:1,signalId:'signal',min:0,max:100,step:.1};
  const c={point:p,body:document.createElement('div'),output:null,control:null};
  if(['value','button'].includes(widget))c.output=document.createElement('output');
  if(['number','slider','button'].includes(widget)){c.control=document.createElement(widget==='button'?'button':'input');c.control.type=widget==='slider'?'range':'number';}
  if(widget==='slider')Object.assign(c,{number:document.createElement('input'),minus:document.createElement('button'),plus:document.createElement('button')});
  if(['gauge','percentage'].includes(widget)){
   c.arc=document.createElement('span');c.svgValue=document.createElement('span');
   context.getComputedStyle=()=>({fontFamily:'Arial'});context.textMeasure={measureText:()=>({width:40})};
  }
  context.paint(c);
  const text=c.number?.value || c.output?.textContent || c.svgValue?.textContent || c.control.value;
  assert.equal(text,widget==='percentage'?'33.1%':'33.1',widget);
  if(widget==='slider'){
   c.number.type='number';document.body.append(c.number);c.number.focus();c.number.value='17.25';
   context.paint(c);assert.equal(c.number.value,'17.25');c.number.blur();
   document.body.append(c.control);c.control.focus();context.paint(c);assert.equal(c.number.value,'33.1');
  }
 }
 assert.equal(values.get('signal'),value);
 window.close();
});
test('slider preview uses the same decimal formatter',()=>{
 const card={number:{},control:{disabled:false},minus:{},plus:{}},p={kind:'f',decimals:1,min:0,max:100,step:.1};
 const context=vm.createContext({card,p,format:(p,value)=>displayNumber(p,value),fitCard(){}});
 const preview=source.slice(source.indexOf('const preview=value=>'),source.indexOf('const submit=value=>'));
 vm.runInContext(preview+';preview(33.099998474121094);',context);
 assert.equal(card.number.value,'33.1');
});
test('chart axis labels use configured decimal places while samples retain precision',()=>{
 const labels=[],samples=[{value:0,time:0},{value:10,time:100}],history={length:2,at:i=>samples[i<0?2+i:i]};
 const ctx={scale(){},measureText:text=>({width:text.length*6}),fillText:text=>labels.push(text),beginPath(){},moveTo(){},lineTo(){},stroke(){}};
 const context=vm.createContext({devicePixelRatio:1,histories:new Map([['signal',history]]),chartLimit:()=>250,
  getComputedStyle:()=>({getPropertyValue:()=>''}),document:{documentElement:{}},t:()=>'',format:(p,value)=>displayNumber(p,value)});
 vm.runInContext(part('function drawChart(', 'function sample('),context);
 context.drawChart({point:{signalId:'signal',kind:'f',decimals:2},empty:{},canvas:{clientWidth:320,clientHeight:200,getContext:()=>ctx}});
 assert.deepEqual(labels.slice(0,3),['11.00','5.00','-1.00']);
 assert.deepEqual(samples.map(s=>s.value),[0,10]);
});
