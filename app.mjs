import {importTrace,analyzeRuns,promptGroups,detectJumps,normalizedCSV,summaryCSV,promptCSV,reportMarkdown,benchmarkCSV,BENCH_METRICS,contextDescription,MAX_ROWS,MAX_CHARS} from './engine.mjs';
const $=id=>document.getElementById(id);
const colors=['#1668D3','#BB5A15','#0A8B83','#7355C6','#C33C68','#587187','#8B7510','#2358AB'];
let runs=[],kind='latency',warmup=0,threshold=.30,chartMode='distribution',scale='log',demoCache=null,benchCache=null,benchMetric=null,nextId=0,loading=false;
const nfmt=new Intl.NumberFormat('en-US',{maximumFractionDigits:2});
const num=(v,d=2)=>v===null||v===undefined||!Number.isFinite(v)?'—':v!==0&&Math.abs(v)<.001?v.toExponential(2):new Intl.NumberFormat('en-US',{maximumFractionDigits:d}).format(v);
const pct=x=>num(x*100,1)+'%';
const el=(tag,cls,txt)=>{let n=document.createElement(tag);if(cls)n.className=cls;if(txt!==undefined)n.textContent=txt;return n;};
const ns='http://www.w3.org/2000/svg';
const se=(tag,attrs={},txt)=>{let e=document.createElementNS(ns,tag);for(let [k,v] of Object.entries(attrs))e.setAttribute(k,String(v));if(txt!==undefined)e.textContent=txt;return e;};
const truncate=(s,max=33)=>s.length>max?s.slice(0,max-1)+'…':s;
const active=()=>runs.filter(r=>r.selected);
const selected=()=>active().filter(r=>r.kind===kind);
function message(txt,error=false){$('status').textContent=txt;$('status').classList.toggle('error',error);}
function blank(target,title,detail){let d=el('div','empty');d.append(el('strong','',title),el('p','',detail));target.replaceChildren(d);}
function addRuns(incoming,isDemo=false){
  if(runs.length+incoming.length>24)throw Error('Up to 24 runs can be open at once. Remove a run first.');
  if(runs.reduce((n,r)=>n+r.records.length,0)+incoming.reduce((n,r)=>n+r.records.length,0)>MAX_ROWS)throw Error('Workspace limit is 100,000 observations.');
  for(let r of incoming){let name=r.name,k=2;while(runs.some(q=>q.name===name&&q.kind===r.kind))name=r.name+' ('+k+++')';
    runs.push({...r,name,id:'r'+nextId,color:colors[nextId%colors.length],selected:true,isDemo});nextId++;}
}
async function loadDemo(){
  if(loading)return;loading=true;$('sampleBtn').disabled=true;
  try{if(!demoCache){let resp=await fetch('./examples.json');if(!resp.ok)throw Error('Sample data unavailable.');demoCache=await resp.json();}
    if(runs.some(r=>r.isDemo)){message('The KAIST archive is already loaded.');return;}
    addRuns(demoCache.runs,true);kind='latency';message('Loaded 366 historical device measurements · no new model inference performed.');render();
  }catch(e){message('Unable to load archive: '+e.message,true);}finally{loading=false;$('sampleBtn').disabled=false;}
}
async function importFiles(files){
  let successes=0,errors=[],firstKind;
  if(!files.length)return;
  for(let f of files){try{if(f.size>MAX_CHARS)throw Error('File exceeds 12 MB.');let parsed=importTrace(await f.text(),f.name);if(!parsed.length)throw Error('No runs in this file.');addRuns(parsed);successes+=parsed.length;firstKind??=parsed[0].kind;}catch(e){errors.push(f.name+': '+e.message);}}
  if(successes){kind=firstKind;message('Imported '+successes+' run'+(successes===1?'':'s')+(errors.length?' · '+errors.join(' | '):' · data processed locally.'),!!errors.length);}
  else message(errors.join(' | '),true);render();
}
async function loadBenchmarkDemo(){
  if(loading)return;loading=true;$('benchSampleBtn').disabled=true;
  try{
    if(runs.some(r=>r.isSynthetic)){kind='benchmark';message('The illustrative comparison demo is already loaded.');render();return;}
    if(!benchCache){let response=await fetch('./comparison-demo.json');if(!response.ok)throw Error('Comparison demo unavailable.');benchCache=await response.text();}
    let parsed=importTrace(benchCache,'Example comparison.json').map(r=>({...r,isSynthetic:true,note:'Synthetic illustrative data, not measured hardware results. '+r.note}));
    addRuns(parsed);kind='benchmark';benchMetric='vllm_output_tps';message('Loaded '+parsed.length+' illustrative benchmark results · synthetic data for demonstration only.');render();
  }catch(e){message('Unable to load comparison demo: '+e.message,true);}finally{loading=false;$('benchSampleBtn').disabled=false;}
}
function renderSidebar(){
  $('runCount').textContent=runs.length;const container=$('runList');container.replaceChildren();
  if(!runs.length){container.append(el('p','upload-hint','No runs. Import a trace or load examples.'));return;}
  for(let r of runs){let div=el('div','run-item');div.style.setProperty('--run-color',r.color);let c=el('input');c.type='checkbox';c.checked=r.selected;c.setAttribute('aria-label','Include '+r.name);c.addEventListener('change',()=>{r.selected=c.checked;render();});
    let label=el('div');label.append(el('div','run-name',r.name),el('small','run-meta',r.kind==='benchmark'?r.format+' · '+(r.records.length?r.records.length+' samples':'summary only'):(r.kind==='latency'?'Latency':'TTFT')+' · '+r.records.length+' rows'));
    let clear=el('button','remove','×');clear.title='Remove '+r.name;clear.setAttribute('aria-label',clear.title);clear.onclick=()=>{runs=runs.filter(x=>x.id!==r.id);message('Removed '+r.name+'.');render();};div.append(c,label,clear);container.append(div);}
  $('latencyCount').textContent=runs.filter(r=>r.kind==='latency').length;$('ttftCount').textContent=runs.filter(r=>r.kind==='ttft').length;
}
function card(label,value,detail,unit=''){let d=el('div','metric'),v=el('div','value',value);if(unit){let u=el('small','', ' '+unit);v.append(u);}d.append(el('div','label',label),v,el('div','detail',detail));return d;}
function renderMetrics(a,gs){
  let good=a.filter(r=>r.stats),s=$('summary');s.replaceChildren();let count=good.reduce((n,r)=>n+r.stats.n,0);
  if(kind==='latency'){
    let best=good.slice().sort((a,b)=>a.stats.p50-b.stats.p50)[0],worst=good.slice().sort((a,b)=>b.stats.p95-a.stats.p95)[0];
    s.append(card('Measurements',num(count,0),good.length+' active runs'),card('Lowest median',num(best?.stats.p50),best?.name??'No valid run','ms'),card('Highest P95',num(worst?.stats.p95),worst?.name??'No valid run','ms'),card('Warmup excluded',num(a.reduce((n,r)=>n+r.records.length-r.included.length,0),0),'First '+warmup+' per run'));
  }else{
    let all=gs.flatMap(r=>r.groups),js=gs.flatMap(r=>r.jumps),largest=js.slice().sort((a,b)=>b.delta-a.delta)[0];
    s.append(card('Measurements',num(count,0),good.length+' active sweeps'),card('Prompt conditions',num(all.length,0),'Per-run token groups'),card('Detected jumps',num(js.length,0),'Threshold ≥ '+pct(threshold)),card('Largest median jump',num(largest?.delta),largest?largest.lo+' to '+largest.hi+' tokens':'None detected','ms'));
  }
}
function control(labelName,options,value,callback,type='select'){
  let label=el('label','control',labelName),c=el(type==='select'?'select':'input');
  if(type==='select')for(let [key,name] of options){let opt=el('option','',name);opt.value=key;c.append(opt);}else{c.type='number';c.min=0;c.max=99999;c.step=1;}c.value=value;c.addEventListener('change',()=>callback(c.value));label.append(c);return label;
}
function controls(){
  let node=$('chartControls');node.replaceChildren();
  if(kind==='latency'){node.append(control('View',[['distribution','Distribution'],['cdf','Cumulative (CDF)'],['trace','Trace order']],chartMode,v=>{chartMode=v;renderMain();}),control('Scale',[['log','Logarithmic'],['linear','Linear']],scale,v=>{scale=v;renderMain();}),control('Warmup rows',null,warmup,v=>{warmup=Math.max(0,Math.min(99999,Math.floor(Number(v)||0)));renderMain();},'number'));}
  else node.append(control('Jump threshold',[['0.2','20%'],['0.3','30%'],['0.5','50%'],['0.75','75%'],['1','100%']],String(threshold),v=>{threshold=Number(v);renderMain();}));
}
function axisTicks(lo,hi,log=false){
  if(log){let l=Math.log10(lo),h=Math.log10(hi);let ticks=[];for(let order=Math.floor(l);order<=Math.floor(h);order++){for(let mult of [1,2,5]){let v=mult*10**order;if(v>=lo&&v<=hi)ticks.push(v);}}if(ticks.length<3)return Array.from({length:5},(_,i)=>10**(l+(h-l)*i/4));
    return ticks.length>11?ticks.filter((_,i)=>i%Math.ceil(ticks.length/9)===0):ticks;}
  let raw=(hi-lo)/5,base=10**Math.floor(Math.log10(raw)),step=[1,2,2.5,5,10].map(n=>n*base).find(n=>n>=raw)||raw;return Array.from({length:Math.floor((hi-lo)/step)+1},(_,i)=>lo+i*step);
}
function domain(values,log=false){
  let lo=Infinity,hi=-Infinity;for(let v of values){lo=Math.min(lo,v);hi=Math.max(hi,v);}if(!Number.isFinite(lo)||!Number.isFinite(hi))return [0,1];
  if(log){lo=Math.max(Number.MIN_VALUE,lo*.8);hi=Math.min(Number.MAX_VALUE,hi*1.25);if(lo===hi)hi*=1.1;}else {lo=0;if(hi<=0)hi=1;else hi=Math.min(Number.MAX_VALUE,hi*1.09);}
  return [lo,hi];
}
function mapScale(lo,hi,start,end,log=false){let a=log?Math.log10(lo):lo,b=log?Math.log10(hi):hi;return x=>start+((log?Math.log10(x):x)-a)/(b-a||1)*(end-start);}
const label=(s,x,y,text,options={})=>s.append(se('text',{x,y,fill:'#61738a','font-size':12,...options},text));
function line(s,x1,y1,x2,y2,attrs={}){s.append(se('line',{x1,y1,x2,y2,stroke:'#e1e9f0','stroke-width':1,...attrs}));}
function point(s,x,y,r,fill,tip){let c=se('circle',{cx:x,cy:y,r,fill,stroke:'#fff','stroke-width':1.3});if(tip)c.append(se('title',{},tip));s.append(c);}
function svg(w,h,desc){let s=se('svg',{viewBox:'0 0 '+w+' '+h,xmlns:ns,role:'img','aria-label':desc});s.append(se('title',{},desc));return s;}
function xAxis(s,ticks,x,l,r,top,bot,title){for(let t of ticks){let p=x(t);line(s,p,top,p,bot);label(s,p,bot+20,num(t,3),{'text-anchor':'middle'});}line(s,l,bot,r,bot,{stroke:'#9eafc0'});label(s,(l+r)/2,bot+41,title,{'text-anchor':'middle','font-weight':600});}
function yAxis(s,ticks,y,l,r,top,bot,title,format=num){for(let t of ticks){let p=y(t);line(s,l,p,r,p);label(s,l-9,p+4,format(t),{'text-anchor':'end'});}line(s,l,top,l,bot,{stroke:'#9eafc0'});label(s,l,top-9,title,{'font-weight':600});}
function plotDistribution(a){
  const w=900,l=190,r=w-27,t=22,bot=t+Math.max(175,a.length*53),h=bot+60;
  let vals=a.flatMap(run=>run.included.map(x=>x.ms));let log=scale==='log',[lo,hi]=domain(vals,log),x=mapScale(lo,hi,l,r,log),s=svg(w,h,'Execution latency distribution: range, median and tail percentiles');
  xAxis(s,axisTicks(lo,hi,log),x,l,r,t,bot,'Execution latency (ms)'+(log?' · log scale':''));
  a.forEach((run,i)=>{let y=t+(bot-t)*(i+.5)/a.length,q=run.stats;
    label(s,l-12,y+4,truncate(run.name,23),{'text-anchor':'end',fill:'#334c68','font-weight':650});
    line(s,x(q.min),y,x(q.max),y,{stroke:run.color,'stroke-width':2,'stroke-opacity':.65});
    [q.min,q.max].forEach(v=>line(s,x(v),y-6,x(v),y+6,{stroke:run.color,'stroke-width':1.6}));
    s.append(se('rect',{x:x(q.p50),y:y-11,width:Math.max(2,x(q.p95)-x(q.p50)),height:22,rx:4,fill:run.color,'fill-opacity':.20}));
    point(s,x(q.p50),y,5.5,run.color,run.name+' median '+num(q.p50,4)+' ms');point(s,x(q.p95),y,4,run.color,run.name+' P95 '+num(q.p95,4)+' ms');
    let tx=x(q.p50),anchor=tx>r-95?'end':'start';label(s,tx+(anchor==='end'?-8:8),y-15,num(q.p50,3)+' ms',{fill:run.color,'font-weight':700,'text-anchor':anchor});
  });return s;
}
function plotCDF(a){
  let w=900,h=335,l=66,r=875,t=23,bot=276,log=scale==='log',vals=a.flatMap(run=>run.included.map(v=>v.ms)),[lo,hi]=domain(vals,log),x=mapScale(lo,hi,l,r,log),y=mapScale(0,1,bot,t),s=svg(w,h,'Empirical cumulative latency distribution');
  xAxis(s,axisTicks(lo,hi,log),x,l,r,t,bot,'Execution latency (ms)'+(log?' · log scale':''));yAxis(s,[0,.25,.5,.75,1],y,l,r,t,bot,'Share of samples',v=>Math.round(100*v)+'%');
  for(let run of a){let v=run.included.map(v=>v.ms).sort((a,b)=>a-b),step=Math.max(1,Math.ceil(v.length/1800));let d='M '+x(v[0])+' '+y(0);for(let i=0;i<v.length;i+=step){let j=Math.min(v.length-1,i+step-1);d+=' H '+x(v[j])+' V '+y((j+1)/v.length);}s.append(se('path',{d,fill:'none',stroke:run.color,'stroke-width':2.5,'stroke-linejoin':'round'}));point(s,x(run.stats.p95),y(.95),4.5,run.color,run.name+' P95 '+num(run.stats.p95,3)+' ms');}return s;
}
function plotTrace(a){
  let w=900,h=335,l=66,r=875,t=23,bot=276,log=scale==='log',vals=a.flatMap(run=>run.included.map(v=>v.ms)),[lo,hi]=domain(vals,log),y=mapScale(lo,hi,bot,t,log),maxN=Math.max(...a.map(v=>v.included.length)),x=mapScale(1,Math.max(2,maxN),l,r),s=svg(w,h,'Latency in imported row order');let xt=[1,Math.ceil(maxN/4),Math.ceil(maxN/2),Math.ceil(maxN*.75),maxN].filter((v,i,arr)=>v>=1&&arr.indexOf(v)===i);
  xAxis(s,xt,x,l,r,t,bot,'Measurement order (after warmup)');yAxis(s,axisTicks(lo,hi,log),y,l,r,t,bot,'Latency (ms)'+(log?' · log':''));
  for(let run of a){let rs=run.included,step=Math.max(1,Math.ceil(rs.length/1800)),pts=[];for(let i=0;i<rs.length;i+=step)pts.push(x(i+1)+','+y(rs[i].ms));if((rs.length-1)%step)pts.push(x(rs.length)+','+y(rs.at(-1).ms));s.append(se('polyline',{points:pts.join(' '),fill:'none',stroke:run.color,'stroke-width':1.5,'stroke-opacity':.85}));point(s,x(1),y(rs[0].ms),3,run.color,run.name+' first '+num(rs[0].ms)+' ms');}return s;
}
function plotTTFT(gs){
  let w=900,h=352,l=71,r=875,t=38,bot=292,maxT=Math.max(...gs.flatMap(r=>r.groups.map(g=>g.tokens))),ys=gs.flatMap(r=>r.groups.map(g=>g.max)),[lo,hi]=domain(ys),x=mapScale(0,Math.max(1,maxT*1.03),l,r),y=mapScale(lo,hi,bot,t),s=svg(w,h,'Time to first token by prompt token count: observed range and median of trials');
  let step=Math.max(1,Math.ceil(maxT/6/10)*10),ticks=[0];for(let k=step;k<=maxT;k+=step)ticks.push(k);xAxis(s,ticks,x,l,r,t,bot,'Actual prompt tokens');yAxis(s,axisTicks(lo,hi),y,l,r,t,bot,'TTFT (ms)');for(let run of gs){let full=run.groups, stride=Math.max(1,Math.ceil(full.length/1500)), p=full.filter((_,i)=>i%stride===0||i===full.length-1);
    s.append(se('polyline',{points:p.map(g=>x(g.tokens)+','+y(g.p50)).join(' '),fill:'none',stroke:run.color,'stroke-width':2.3,'stroke-linejoin':'round'}));
    for(let g of p){let xx=x(g.tokens);line(s,xx,y(g.min),xx,y(g.max),{stroke:run.color,'stroke-width':1.5});line(s,xx-3,y(g.min),xx+3,y(g.min),{stroke:run.color});line(s,xx-3,y(g.max),xx+3,y(g.max),{stroke:run.color});point(s,xx,y(g.p50),4.5,run.color,run.name+' · '+g.tokens+' tokens: median '+num(g.p50,3)+' ms, range '+num(g.min,3)+'–'+num(g.max,3)+' ms, n='+g.n);}
    let byToken=new Map(full.map(g=>[g.tokens,g]));for(let j of run.jumps.slice(0,300)){let x1=x(j.lo),x2=x(j.hi),a=byToken.get(j.lo),b=byToken.get(j.hi);line(s,x1,y(a.p50),x2,y(b.p50),{stroke:run.color,'stroke-width':5,'stroke-opacity':.22});}
  }return s;
}
function table(a,gs){
  let ths=kind==='latency'?['Run','n','Mean (ms)','Median','P95','P99','Min','Max','SD']:['Run / prompt','Trials','Median (ms)','Min','Max','P95','Δ median'];
  let head=el('thead'),row=el('tr');ths.forEach(x=>{let th=el('th','',x);th.scope='col';row.append(th);});head.append(row);let body=el('tbody');
  let best=kind==='latency'?Math.min(...a.filter(r=>r.stats).map(r=>r.stats.p50)):null;
  const cells=(name,color,values,highlight=-1)=>{let row=el('tr'),td=el('td');let dot=el('i','color-dot');dot.style.background=color;td.append(dot,document.createTextNode(name));row.append(td);values.forEach((v,i)=>row.append(el('td',i===highlight?'best':'',v)));body.append(row);};
  if(kind==='latency')for(let r of a){let q=r.stats;cells(r.name,r.color,[q?.n??0,num(q?.mean,3),num(q?.p50,3),num(q?.p95,3),num(q?.p99,3),num(q?.min,3),num(q?.max,3),num(q?.sd,3)],q&&q.p50===best?2:-1);}
  else {let shown=0;for(let run of gs){let prev=null;for(let g of run.groups){if(shown++>=500)break;let delta=prev?g.p50-prev.p50:null;cells(run.name+' · '+g.tokens,run.color,[g.n,num(g.p50,3),num(g.min,3),num(g.max,3),num(g.p95,3),delta===null?'—':(delta>=0?'+':'')+num(delta,3)]);prev=g;}}if(gs.reduce((n,r)=>n+r.groups.length,0)>500){let tr=el('tr'),td=el('td','muted','Showing the first 500 prompt conditions. Export CSV for all conditions.');td.colSpan=ths.length;tr.append(td);body.append(tr);}}
  if(!body.children.length){let tr=el('tr'),td=el('td','muted','No selected runs.');td.colSpan=ths.length;tr.append(td);body.append(tr);}
  $('comparison').replaceChildren(head,body);
}
function insight(title,big,txt){let e=el('div','insight');e.append(el('h3','',title),el('span','big',big),el('p','',txt));return e;}
function renderInsights(a,gs){
  let div=$('insights');div.replaceChildren();if(kind==='latency'){let valid=a.filter(x=>x.stats);if(!valid.length)return;let sorted=valid.slice().sort((a,b)=>a.stats.p50-b.stats.p50),best=sorted[0],worst=sorted.at(-1);let tail=valid.slice().sort((a,b)=>b.stats.p95/b.stats.p50-a.stats.p95/a.stats.p50)[0],r=tail.stats.p95/tail.stats.p50;
    if(valid.length>1)div.append(insight('Median latency ratio',num(worst.stats.p50/best.stats.p50)+'×',worst.name+' vs '+best.name+'. A descriptive ratio, not a controlled hardware speedup.'));
    div.append(insight('Tail variability',num(r)+'×',tail.name+' has the largest P95 / median ratio. Tail latency can matter for worst-case response.'));
    if(valid.some(r=>r.throughput!==undefined&&r.isDemo&&warmup===0)){let q=valid.filter(r=>Number.isFinite(r.throughput)).sort((a,b)=>b.throughput-a.throughput)[0];div.append(insight('Archived throughput',num(q.throughput)+' inf/s',q.name+' · independently measured end-to-end, including I/O. Not computed from latency.'));}
    else div.append(insight('Benchmark comparison','Check scope','Ensure equivalent workloads, batch sizes and timing boundaries before interpreting differences.'));
  }else{for(let r of gs){if(!r.jumps.length){div.append(insight(r.name,'No flagged jumps','No adjacent medians exceed both the relative threshold and 2 ms.'));continue;}
    for(let j of r.jumps.slice(0,12))div.append(insight(truncate(r.name,40),j.lo+' → '+j.hi+' tokens','+'+num(j.delta,2)+' ms ('+pct(j.ratio)+') median TTFT. '+(j.overlap?'Observed ranges overlap.':'Observed ranges do not overlap.')));}
  }
}
function evidence(a){let n=$('evidenceList');n.replaceChildren();if(!a.length){n.append(el('p','muted','No selected runs.'));return;}for(let r of a){let d=el('div','evidence-item'),c=el('div');c.append(el('strong','',r.name),el('p','',r.note||'User-provided local measurements.'));d.append(c);if(r.isDemo&&r.source){let a=el('a','','Original trace');a.href=r.source;a.target='_blank';a.rel='noopener';d.append(a);}n.append(d);}if(a.some(r=>r.isDemo))n.append(el('p','chart-note','Historical KAIST coursework data, October–November 2026. Host and board are different environments; three TTFT repeats per condition provide limited uncertainty evidence. No new hardware execution.'));}
function selectTab(){
  for(let [id,k] of [['latencyTab','latency'],['ttftTab','ttft'],['benchmarkTab','benchmark']])$(id).setAttribute('aria-selected',String(kind===k));
  $('panel').setAttribute('aria-labelledby',kind==='benchmark'?'benchmarkTab':kind==='ttft'?'ttftTab':'latencyTab');
}
function plotBenchmark(rows,key){
  let meta=BENCH_METRICS[key],w=900,l=220,r=w-42,t=32,bot=t+Math.max(156,rows.length*58),h=bot+58;
  let highest=Math.max(...rows.map(x=>x.metrics[key].value)),hi=highest>0?highest*1.22:1,x=mapScale(0,hi,l,r),s=svg(w,h,meta.label+' by run');
  xAxis(s,axisTicks(0,hi),x,l,r,t,bot,meta.label+' ('+meta.unit+')');
  rows.forEach((run,i)=>{let y=t+(bot-t)*(i+.5)/rows.length,entry=run.metrics[key],val=entry.value;
    label(s,l-10,y+4,String(i+1)+'. '+truncate(run.context?.model??run.name,23),{'text-anchor':'end',fill:'#334c68','font-weight':650});
    if(val>0)s.append(se('rect',{x:l,y:y-12,width:Math.max(1,x(val)-l),height:24,rx:4,fill:run.color,'fill-opacity':.82}));
    else point(s,l,y,4,run.color,'Zero reported');
    label(s,x(val)+9,y+4,num(val,3)+' '+meta.unit,{fill:run.color,'font-weight':700});
    s.append(se('title',{},run.name+': '+num(val,5)+' '+meta.unit+' ('+entry.basis+')'));
  });return s;
}
function renderBenchmarkMain(){
  let all=selected(),available=[...new Set(all.flatMap(r=>Object.keys(r.metrics)))];
  let defaults=['vllm_output_tps','llama_decode_tps','llama_prompt_tps','llama_mixed_tps'];
  if(!available.includes(benchMetric))benchMetric=defaults.find(k=>available.includes(k))??available[0]??null;
  let meta=BENCH_METRICS[benchMetric],rows=all.filter(r=>Object.hasOwn(r.metrics,benchMetric)),computed=rows.filter(r=>r.metrics[benchMetric].basis==='computed').length;
  $('summary').replaceChildren(card('Benchmark results',num(all.length,0),'Selected runs'),card('Available metrics',num(available.length,0),'Separate measurement boundaries'),card('Raw samples',num(all.reduce((n,r)=>n+r.records.length,0),0),'Repetitions or successful requests'),card('Metric coverage',rows.length+'/'+all.length,computed+' computed · '+(rows.length-computed)+' reported'));
  const options=available.map(key=>[key,(BENCH_METRICS[key].format==='vllm'?'vLLM':'llama.cpp')+' · '+BENCH_METRICS[key].label+' ('+BENCH_METRICS[key].unit+')']);
  $('chartControls').replaceChildren(...(options.length?[control('Metric',options,benchMetric,v=>{benchMetric=v;renderMain();})]:[]));
  $('chartTitle').textContent=meta?.label??'Benchmark comparison';
  $('chartDescription').textContent=meta?(meta.format==='vllm'?'vLLM serving benchmark':'llama.cpp microbenchmark')+' · compare the selected metric across matching workloads.':'Import llama-bench or vLLM JSON results to compare throughput and latency.';
  $('chartLegend').replaceChildren(...rows.map(r=>{let d=el('span'),i=el('i');i.style.background=r.color;d.append(i,document.createTextNode(r.name));return d;}));
  $('plot').replaceChildren();if(rows.length)$('plot').append(plotBenchmark(rows,benchMetric));else blank($('plot'),'No benchmark results to compare','Load the illustrative demo or import supported benchmark files.');
  $('plotNote').textContent=rows.length?'Bars use a zero baseline. '+(all.length-rows.length)+' selected result(s) do not report this metric. Values are not evidence of a controlled speedup.':'No benchmark results are inferred.';
  $('tableTitle').textContent='Benchmark run comparison';$('tableDescription').textContent='Reported values are preserved. Computed values use actual retained samples; unavailable metrics are not estimated.';
  let head=el('thead'),tr=el('tr');for(let title of ['Run','Source','Workload / configuration',meta?meta.label+' ('+meta.unit+')':'Metric','Basis']){let th=el('th','',title);th.scope='col';tr.append(th);}head.append(tr);
  let body=el('tbody');for(let r of all){let row=el('tr'),name=el('td'),dot=el('i','color-dot');dot.style.background=r.color;name.append(dot,document.createTextNode((rows.includes(r)?String(rows.indexOf(r)+1)+'. ':'')+r.name));let m=r.metrics[benchMetric];
    row.append(name,el('td','',r.format),el('td','bench-context',contextDescription(r)),el('td',m?'':'muted',m?num(m.value,3):'Not available'),el('td','',m?m.basis:'—'));body.append(row);}
  if(!all.length){let tr=el('tr'),td=el('td','muted','No selected benchmark results.');td.colSpan=5;tr.append(td);body.append(tr);}
  $('comparison').replaceChildren(head,body);
  $('insights').replaceChildren();
  if(all.length){$('insights').append(insight('Metric boundaries','Compare like with like','llama.cpp prompt, generation and mixed token rates are distinct. vLLM measures server-level request and token throughput.'),insight('Data provenance',rows.length?'Reported / computed':'No metric','Reported fields come directly from saved summaries. Computed percentiles use actual available samples. No missing metrics are invented.'));
    if(all.some(r=>r.isSynthetic||r.note?.startsWith('Synthetic'))) $('insights').append(insight('Illustrative example','Synthetic data','Demo configurations are fictional and intended only to demonstrate the interface. They are not device measurements.'));}
  evidence(all);$('exportBtn').disabled=!active().length;$('tableExport').disabled=!all.length;$('chartExport').disabled=!rows.length;
}
function renderMain(){
  selectTab();if(kind==='benchmark'){renderBenchmarkMain();return;}
  const list=selected(),a=analyzeRuns(list,warmup),valid=a.filter(r=>r.stats),gs=a.filter(r=>r.stats&&r.kind==='ttft').map(r=>{let groups=promptGroups(r.included);return {...r,groups,jumps:detectJumps(groups,threshold)};});
  // Only TTFT data are grouped by token count.
  const actualGs=kind==='ttft'?gs:[];
  renderMetrics(a,actualGs);controls();$('panel').setAttribute('aria-labelledby',kind==='latency'?'latencyTab':'ttftTab');
  $('latencyTab').setAttribute('aria-selected',String(kind==='latency'));$('ttftTab').setAttribute('aria-selected',String(kind==='ttft'));
  const legends=$('chartLegend');legends.replaceChildren(...valid.map(r=>{let d=el('span'),i=el('i');i.style.background=r.color;d.append(i,document.createTextNode(r.name));return d;}));
  const p=$('plot');p.replaceChildren();let chart=kind==='latency'?{distribution:['Latency distribution','Each run shows min–max, median and P95.'],cdf:['Cumulative latency distribution','Read the fraction of measurements below a latency threshold.'],trace:['Execution trace','Observe variability and outliers in the imported row order.']}[chartMode]:['Prompt length vs time to first token','Median and observed min–max across trials at each actual prompt length.'];
  $('chartTitle').textContent=chart[0];$('chartDescription').textContent=chart[1];$('tableTitle').textContent=kind==='latency'?'Run comparison':'Prompt condition summary';$('tableDescription').textContent=kind==='latency'?'Times in milliseconds. SD is sample standard deviation.':'Token groups use all repetitions; times and adjacent median differences are in milliseconds.';
  if(!valid.length)blank(p,'No measurements to display',list.length?'Reduce the warmup count or import more observations.':'Import a trace or select runs in the workspace.');
  else if(kind==='ttft'){p.append(plotTTFT(actualGs));$('plotNote').textContent='Highlighted segments are observed adjacent median jumps. Large sweeps are downsampled for display; export retains every condition. A flag is not proof of an internal block size; finer prompt sweeps and more repeats may be needed.';}
  else {p.append(chartMode==='distribution'?plotDistribution(valid):chartMode==='cdf'?plotCDF(valid):plotTrace(valid));$('plotNote').textContent=chartMode==='distribution'?'Line = observed min–max; shaded area = median to P95; markers = median and P95. Log scale improves visibility across orders of magnitude.':chartMode==='cdf'?'Empirical CDF; very long traces are downsampled for display only. Percentile calculations use every included measurement.':'Display downsampling for long traces only. Sequence follows imported rows, not guaranteed wall-clock order.';}
  if(!valid.length)$('plotNote').textContent='No statistics are inferred without measurements.';
  renderInsights(a,actualGs);table(a,actualGs);evidence(a);
  $('exportBtn').disabled=!active().length;$('tableExport').disabled=!list.length;$('chartExport').disabled=!valid.length;
}
function render(){renderSidebar();$('latencyCount').textContent=runs.filter(r=>r.kind==='latency').length;$('ttftCount').textContent=runs.filter(r=>r.kind==='ttft').length;$('benchmarkCount').textContent=runs.filter(r=>r.kind==='benchmark').length;renderMain();}
function saveDownload(content,name,type){let blob=new Blob([content],{type}),url=URL.createObjectURL(blob),a=el('a');a.href=url;a.download=name;document.body.append(a);a.click();a.remove();setTimeout(()=>URL.revokeObjectURL(url),1000);}
function downloadChart(){
  const source=$('plot').querySelector('svg');if(!source){message('No chart to export.',true);return;}
  let clone=source.cloneNode(true),view=source.viewBox.baseVal,w=view.width,h=view.height;
  let rows=kind==='benchmark'?selected().filter(r=>Object.hasOwn(r.metrics,benchMetric)):analyzeRuns(selected(),warmup).filter(r=>r.stats);
  let foot=rows.flatMap((r,i)=>{
    let value=(kind==='benchmark'?String(i+1)+'. ':'')+r.name+(kind==='benchmark'?' · '+contextDescription(r):'');
    let lines=[];while(value.length>110){let cut=value.lastIndexOf(' ',110);if(cut<30)cut=110;lines.push(value.slice(0,cut));value=value.slice(cut).trim();}
    if(value)lines.push(value);return lines.map((line,j)=>({line,color:j===0?r.color:null}));
  });
  let height=h+96+foot.length*18;
  let root=se('svg',{viewBox:'0 0 '+w+' '+height,width:w,height,'font-family':'Arial, sans-serif'});
  root.append(se('rect',{width:w,height,fill:'#ffffff'}),se('text',{x:20,y:27,'font-size':18,'font-weight':700,fill:'#142840'},$('chartTitle').textContent),se('text',{x:20,y:48,'font-size':12,fill:'#61738a'},'EdgeBench · '+(kind==='benchmark'?'Recorded benchmark metrics':'Recorded timing traces')));
  let group=se('g',{transform:'translate(0 60)'});for(let child of [...clone.childNodes])group.append(child);root.append(group);
  root.append(se('text',{x:20,y:h+75,'font-size':11,'font-weight':700,fill:'#142840'},'Run key and workload'));
  foot.forEach(({line,color},i)=>{let y=h+94+i*18;if(color)root.append(se('rect',{x:20,y:y-9,width:9,height:9,rx:2,fill:color}));root.append(se('text',{x:35,y,'font-size':12,fill:'#334c68'},line));});
  saveDownload(new XMLSerializer().serializeToString(root),'edgebench-'+kind+'-chart.svg','image/svg+xml');message('Chart downloaded as editable vector graphics.');
}
function doExport(mode,rs=active()){
  if(mode==='raw'||mode==='summary')rs=rs.filter(r=>r.kind!=='benchmark');
  if(mode==='benchmark')rs=rs.filter(r=>r.kind==='benchmark');
  if(mode==='prompt')rs=rs.filter(r=>r.kind==='ttft');
  if(!rs.length){message('Select at least one eligible run to export.',true);return;}
  let date=new Date().toISOString().slice(0,10),stem='edgebench-'+date;
  if(mode==='md')saveDownload(reportMarkdown(rs,warmup,threshold),stem+'-report.md','text/markdown');
  if(mode==='summary')saveDownload(summaryCSV(rs,warmup),stem+'-summary.csv','text/csv');
  if(mode==='benchmark')saveDownload(benchmarkCSV(rs),stem+'-benchmarks.csv','text/csv');
  if(mode==='prompt')saveDownload(promptCSV(rs,threshold),stem+'-prompt-conditions.csv','text/csv');
  if(mode==='raw')saveDownload(normalizedCSV(rs),stem+'-measurements.csv','text/csv');
  if(mode==='json')saveDownload(JSON.stringify({format:'edgebench-session-v2',description:'Timing traces use ms; benchmark metric units follow the catalog',warmup,threshold,runs:rs.map(({id,color,selected,isDemo,...r})=>r)},null,2),stem+'-session.json','application/json');
  message('Exported '+rs.length+' selected run'+(rs.length===1?'':'s')+'.');
}
$('latencyTab').addEventListener('click',()=>{kind='latency';renderMain();});$('ttftTab').addEventListener('click',()=>{kind='ttft';renderMain();});
$('benchmarkTab').addEventListener('click',()=>{kind='benchmark';renderMain();});
$('benchSampleBtn').addEventListener('click',loadBenchmarkDemo);$('chartExport').onclick=downloadChart;
$('sampleBtn').addEventListener('click',loadDemo);$('importBtn').onclick=()=>$('fileInput').click();$('fileInput').onchange=()=>{importFiles([...$('fileInput').files]);$('fileInput').value='';};
for(let type of ['dragenter','dragover'])$('dropZone').addEventListener(type,e=>{e.preventDefault();$('dropZone').classList.add('drag');});
for(let type of ['dragleave','drop'])$('dropZone').addEventListener(type,e=>{e.preventDefault();$('dropZone').classList.remove('drag');if(type==='drop')importFiles([...e.dataTransfer.files]);});
$('clearBtn').onclick=()=>{runs=[];warmup=0;message('Workspace cleared. Import a trace or load the KAIST archive.');render();};
$('templateBtn').onclick=()=>saveDownload('run,kind,latency_ms,ttft_ms,prompt_tokens\nCPU,latency,10.4,,\nCPU,latency,12.1,,\nHTP,latency,1.8,,\nLLM,ttft,,180.0,64\nLLM,ttft,,205.0,65\n','edgebench-template.csv','text/csv');
$('exportBtn').onclick=()=>$('exportMenu').hidden=!$('exportMenu').hidden;
$('exportMenu').addEventListener('click',e=>{let mode=e.target.dataset.export;if(mode){doExport(mode);$('exportMenu').hidden=true;}});
document.addEventListener('click',e=>{if(!e.target.closest('.export-group'))$('exportMenu').hidden=true;});
document.addEventListener('keydown',e=>{if(e.key==='Escape')$('exportMenu').hidden=true;});
$('tableExport').onclick=()=>doExport(kind==='benchmark'?'benchmark':kind==='ttft'?'prompt':'summary',selected());
$('helpBtn').onclick=()=>$('helpDialog').showModal();$('helpDone').onclick=$('closeHelp').onclick=()=>$('helpDialog').close();
render();loadDemo();
