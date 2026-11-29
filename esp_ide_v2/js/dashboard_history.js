/* Bounded shared signal history; independent of Blockly, the DOM and transport. */
export class SignalHistory {
  constructor(capacity) {
    this.capacity=capacity;this.samples=new Array(capacity);this.start=0;this.length=0;
  }
  at(index) {
    if(index<0)index+=this.length;
    return index<0 || index>=this.length ? undefined:this.samples[(this.start+index)%this.capacity];
  }
  push(value,time) {
    const index=(this.start+this.length)%this.capacity;
    if(this.length===this.capacity)this.start=(this.start+1)%this.capacity;else this.length++;
    const sample=this.samples[index];
    if(sample){sample.value=value;sample.time=time;}else this.samples[index]={value,time};
  }
  resize(capacity) {
    if(capacity===this.capacity)return;
    const count=Math.min(capacity,this.length), samples=new Array(capacity);
    for(let i=0;i<count;i++)samples[i]=this.at(this.length-count+i);
    this.samples=samples;this.capacity=capacity;this.start=0;this.length=count;
  }
}
