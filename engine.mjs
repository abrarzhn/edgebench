import {parseBenchmarkRows,restoreBenchmark,BENCH_METRICS,contextDescription} from './benchmarks.mjs';
export {BENCH_METRICS,contextDescription} from './benchmarks.mjs';
// EdgeBench analytical core. No network or browser dependencies.
export const MAX_ROWS=100000, MAX_CHARS=12_000_000;
const NUM=/^[+-]?(?:\d+(?:\.\d*)?|\.\d+)(?:e[+-]?\d+)?$/i;
const clean=x=>String(x??'').trim();
const normalized=x=>clean(x).toLowerCase().replace(/[\s-]+/g,'_');
const baseName=name=>String(name).replace(/\.[^.]*$/,'').slice(0,160)||'Imported run';
const safeName=x=>clean(x).slice(0,160)||'Imported run';
const factor={ns:1e-6,us:1e-3,'µs':1e-3,'μs':1e-3,ms:1,s:1000};
function positive(value,label){
  const s=clean(value);
  if(!NUM.test(s)||!Number.isFinite(Number(s))||Number(s)<=0)throw Error(label+': expected a finite positive value.');
  return Number(s);
}
function tokens(value,label){let n=positive(value,label);if(!Number.isSafeInteger(n))throw Error(label+': expected a positive integer token count.');return n;}
function timing(value,unit,label){let n=positive(value,label)*factor[String(unit).toLowerCase()];if(!Number.isFinite(n)||n<1e-9||n>1e12)throw Error(label+': supported timing range is 10⁻⁹ to 10¹² ms; check units.');return n;}
export function parseCSV(text){
  if(typeof text!=='string'||text.length>MAX_CHARS)throw Error('File exceeds the supported 12 MB text limit.');
  text=text.replace(/^\ufeff/,'');
  let rows=[],row=[],field='',quoted=false,closed=false;
  function finishField(){row.push(field);field='';closed=false;}
  function finishRow(){finishField();if(row.some(x=>x!==''))rows.push(row);row=[];if(rows.length>MAX_ROWS+20)throw Error('Too many CSV rows (100,000 maximum).');}
  for(let i=0;i<text.length;i++){let c=text[i];
    if(quoted){if(c==='"'){if(text[i+1]==='"'){field+='"';i++;}else{quoted=false;closed=true;}}else field+=c;continue;}
    if(c==='"'){if(field!==''||closed)throw Error('Unexpected quote in CSV.');quoted=true;}
    else if(c===',')finishField();
    else if(c==='\r'||c==='\n'){if(c==='\r'&&text[i+1]==='\n')i++;finishRow();}
    else if(closed){if(!/\s/.test(c))throw Error('Unexpected character after closing quote.');}
    else field+=c;
  }
  if(quoted)throw Error('Unclosed CSV quote.');
  if(field!==''||row.length||closed)finishRow();
  return rows;
}
function completeRuns(map){let values=[...map.values()];if(!values.length)throw Error('No valid measurement rows found.');return values;}
function add(map,name,kind,record,filename){
  const key=JSON.stringify([name,kind]);
  if(!map.has(key))map.set(key,{name:safeName(name),kind,records:[],note:'Imported locally from '+safeName(filename)});
  map.get(key).records.push(record);
}
function parseQNN(rows,hi,filename){
  let cols=rows[hi].map(normalized), idx=(k)=>cols.indexOf(k);
  let out=[],msg=idx('message'),time=idx('time'),unit=idx('unit_of_measurement'),src=idx('timing_source');
  if([msg,time,unit,src].some(i=>i<0))throw Error('Incomplete QNN profiling header.');
  for(let i=hi+1;i<rows.length;i++){let r=rows[i];if(clean(r[msg]).toUpperCase()!=='EXECUTE'||clean(r[src]).toUpperCase()!=='NETRUN')continue;
    out.push({ms:timing(r[time],clean(r[unit]),'QNN row '+(i+1))});}
  if(!out.length)throw Error('No QNN NETRUN EXECUTE events found.');
  return [{name:baseName(filename),kind:'latency',records:out,note:'QNN profile: NETRUN EXECUTE events only; BACKEND and startup events excluded.'}];
}
function genericRows(headers,rows,filename){
  let cols=headers.map(normalized);if(new Set(cols).size!==cols.length)throw Error('Duplicate column names.');
  let nameIdx=cols.findIndex(c=>['run','name','build','configuration'].includes(c));
  let unitIdx=cols.indexOf('unit');
  let kindIdx=cols.indexOf('kind');
  let tokensIdx=cols.findIndex(c=>['prompt_tokens','tokens','num_prompt_tokens'].includes(c));
  let measures=cols.map((c,i)=>({i,match:c.match(/^(latency|ttft)_(ns|us|µs|μs|ms|s)$/)})).filter(c=>c.match);
  // A normalized mixed export has both columns; select by explicit kind and require unused column blank.
  let mixed=measures.length===2&&kindIdx>=0&&new Set(measures.map(m=>m.match[1])).size===2;
  if(measures.length!==1&&!mixed)throw Error('Use one timing column with units, e.g. latency_ms or ttft_us; mixed exports require kind.');
  let map=new Map();
  if(rows.length>MAX_ROWS)throw Error('Too many measurement rows.');
  rows.forEach((row,i)=>{
    if(row.length!==cols.length)throw Error('Row '+(i+2)+': wrong number of columns.');
    let title=nameIdx>=0?safeName(row[nameIdx]):baseName(filename);
    let m=mixed?measures.find(m=>m.match[1]===normalized(row[kindIdx])):measures[0];
    if(!m)throw Error('Row '+(i+2)+': kind must be latency or ttft.');
    let kind=m.match[1];if(mixed&&measures.some(other=>other!==m&&clean(row[other.i])!==''))throw Error('Row '+(i+2)+': multiple timing values.');
    if(unitIdx>=0&&clean(row[unitIdx])&&clean(row[unitIdx]).toLowerCase()!==m.match[2])throw Error('Row '+(i+2)+': unit contradicts header.');
    let record={ms:timing(row[m.i],m.match[2],'Row '+(i+2))};if(kind==='ttft'){if(tokensIdx<0)throw Error('TTFT requires prompt_tokens.');record.tokens=tokens(row[tokensIdx],'Row '+(i+2)+' tokens');}
    add(map,title,kind,record,filename);
  });
  return completeRuns(map);
}
function genie(profile,where){
  const p=profile?.header?.artifact_type==='GENIE_PROFILE'?profile:null;
  if(!p||!Array.isArray(p.components))throw Error(where+': not a recognized GENIE_PROFILE.');
  const e=p.components.flatMap(c=>Array.isArray(c.events)?c.events:[]).filter(e=>e.type==='GenieDialog_query');
  if(!e.length)throw Error(where+': no GenieDialog_query events.');
  return e.map((q,i)=>{const tm=q['time-to-first-token'],tk=q['num-prompt-tokens'];if(tm?.unit!=='us'||tk?.unit!=='')throw Error(where+': unexpected Genie units.');return {ms:timing(tm.value,'us',where+' query '+(i+1)),tokens:tokens(tk.value,where+' tokens')};});
}
function decodeJSON(text,filename){
  let objects;
  try{objects=JSON.parse(text);}catch(e){
    try{objects=text.split(/\r?\n/).filter(l=>l.trim()).map(l=>JSON.parse(l));}catch{throw Error('Malformed JSON or JSONL.');}
  }
  if(objects&&Array.isArray(objects.runs)){
    let count=0;
    return objects.runs.map((r,i)=>{
      if(r?.kind==='benchmark'){let restored=restoreBenchmark(r);count+=restored.records.length;if(count>MAX_ROWS)throw Error('Too many measurement rows.');return restored;}
      if(!r||!['latency','ttft'].includes(r.kind)||!Array.isArray(r.records)||!r.records.length)throw Error('Session run '+(i+1)+': invalid kind or empty records.');
      count+=r.records.length;if(count>MAX_ROWS)throw Error('Too many measurement rows.');
      return {name:safeName(r.name),kind:r.kind,note:safeName(r.note??'Imported session'),records:r.records.map((v,j)=>({ms:timing(v.ms,'ms','Session row '+(j+1)),...(r.kind==='ttft'?{tokens:tokens(v.tokens,'Session tokens')}:{})}))};
    });
  }
  let arr=Array.isArray(objects)?objects:[objects];if(!arr.length||arr.length>MAX_ROWS)throw Error('Empty or oversized JSON input.');
  if(arr.some(x=>x?.header?.artifact_type==='GENIE_PROFILE'||typeof x?.profile_text==='string')){
    let map=new Map();let count=0;
    arr.forEach((r,i)=>{let p=r;if(typeof r?.profile_text==='string'){try{p=JSON.parse(r.profile_text);}catch{throw Error('JSONL record '+(i+1)+': invalid profile_text.');}}
      // Wrapped archived smoke measurements are not sweep trials.
      if(typeof r?.filename==='string'&&/_smoke_/.test(r.filename))return;
      for(let v of genie(p,'Genie record '+(i+1))){if(++count>MAX_ROWS)throw Error('Too many Genie events.');add(map,safeName(r.build??r.run??baseName(filename)),'ttft',v,filename);}
    });return completeRuns(map);
  }
  let bench=parseBenchmarkRows(arr,filename,statistics);if(bench)return bench;
  if(arr.some(r=>!r||typeof r!=='object'||Array.isArray(r)))throw Error('JSON must contain an array of row objects.');
  let h=[...new Set(arr.flatMap(r=>Object.keys(r)))];
  return genericRows(h,arr.map(r=>h.map(k=>r[k]??'')),filename);
}
export function importTrace(text,filename='trace.csv'){
  if(typeof text!=='string'||!text.trim())throw Error('Empty file.');
  if(text.length>MAX_CHARS)throw Error('File exceeds the 12 MB text limit.');
  text=text.replace(/^\ufeff/,'');if(/^[\s]*[\[{]/.test(text)||/\.jsonl?$/i.test(filename))return decodeJSON(text,filename);
  let rows=parseCSV(text);
  const q=rows.findIndex(r=>r.map(normalized).includes('timing_source')&&r.map(normalized).includes('message'));
  if(q>=0)return parseQNN(rows,q,filename);
  if(rows.length<2)throw Error('CSV requires a header and at least one measurement.');
  const cols=rows[0].map(normalized);
  if(cols.includes('n_prompt')&&cols.includes('n_gen')&&cols.includes('avg_ns')){
    if(new Set(cols).size!==cols.length||rows.slice(1).some(r=>r.length!==cols.length))throw Error('Invalid llama-bench CSV columns.');
    return parseBenchmarkRows(rows.slice(1).map(r=>Object.fromEntries(cols.map((k,i)=>[k,r[i]]))),filename,statistics);
  }
  return genericRows(rows[0],rows.slice(1),filename);
}
export function quantile(sorted,p){if(!sorted.length)return null;let i=(sorted.length-1)*Math.min(1,Math.max(0,p)),lo=Math.floor(i),hi=Math.ceil(i);return sorted[lo]+(sorted[hi]-sorted[lo])*(i-lo);}
export function statistics(records){
  if(!records.length)return null;
  let v=records.map(r=>r.ms).sort((a,b)=>a-b),n=v.length,mean=v.reduce((s,x)=>s+x/n,0);
  // Scaled standard deviation avoids overflow for normal valid inputs.
  let scale=v[n-1],sd=n>1?scale*Math.sqrt(v.reduce((s,x)=>s+((x-mean)/scale)**2,0)/(n-1)):null;
  return {n,mean,sd,min:v[0],max:v[n-1],p50:quantile(v,.5),p90:quantile(v,.9),p95:quantile(v,.95),p99:quantile(v,.99),cv:sd===null?null:sd/mean};
}
export function analyzeRuns(runs,warmup=0){return runs.filter(r=>r.kind!=='benchmark').map(r=>{let rows=r.kind==='latency'?r.records.slice(Math.max(0,Math.floor(warmup))):r.records;return {...r,included:rows,stats:statistics(rows)};});}
export function promptGroups(records){
  let map=new Map();for(let r of records){if(!map.has(r.tokens))map.set(r.tokens,[]);map.get(r.tokens).push(r);}
  return [...map].sort((a,b)=>a[0]-b[0]).map(([tokens,rs])=>({tokens,...statistics(rs)}));
}
export function detectJumps(groups,threshold=.3){
  let jumps=[];for(let i=1;i<groups.length;i++){let a=groups[i-1],b=groups[i],delta=b.p50-a.p50,ratio=delta/a.p50;if(delta>=2&&ratio>=threshold)jumps.push({lo:a.tokens,hi:b.tokens,delta,ratio,overlap:b.min<=a.max});}return jumps;
}
const escCsv=x=>{let s=String(x??'');if(typeof x==='string'&&/^[\s]*[=+\-@]/.test(s))s="'"+s;return /[,"\r\n]/.test(s)?'"'+s.replaceAll('"','""')+'"':s;};
const csv=rows=>rows.map(r=>r.map(escCsv).join(',')).join('\r\n')+'\r\n';
export function normalizedCSV(runs){return csv([['run','kind','latency_ms','ttft_ms','prompt_tokens'],...runs.filter(r=>r.kind!=='benchmark').flatMap(r=>r.records.map(v=>[r.name,r.kind,r.kind==='latency'?v.ms:'',r.kind==='ttft'?v.ms:'',v.tokens??'']))]);}
export function summaryCSV(runs,warmup=0){return csv([['run','kind','n','mean_ms','p50_ms','p90_ms','p95_ms','p99_ms','min_ms','max_ms','sample_sd_ms','excluded_warmup'],...analyzeRuns(runs,warmup).map(r=>[r.name,r.kind,r.stats?.n??0,r.stats?.mean,r.stats?.p50,r.stats?.p90,r.stats?.p95,r.stats?.p99,r.stats?.min,r.stats?.max,r.stats?.sd,r.kind==='latency'?r.records.length-r.included.length:0])]);}
export function promptCSV(runs,threshold=.3){let rows=[['run','prompt_tokens','trials','median_ms','min_ms','max_ms','p95_ms','delta_median_ms','flagged_jump']];for(let r of runs.filter(r=>r.kind==='ttft')){let gs=promptGroups(r.records),flags=new Set(detectJumps(gs,threshold).map(x=>x.hi));gs.forEach((g,i)=>rows.push([r.name,g.tokens,g.n,g.p50,g.min,g.max,g.p95,i?g.p50-gs[i-1].p50:'',flags.has(g.tokens)]));}return csv(rows);}
export function benchmarkCSV(runs){return csv([['run','format','metric','unit','value','basis','workload'],...runs.filter(r=>r.kind==='benchmark').flatMap(r=>Object.entries(r.metrics).map(([k,m])=>[r.name,r.format,k,BENCH_METRICS[k].unit,m.value,m.basis,contextDescription(r)]))]);}
const mdes=x=>String(x??'').replaceAll('|','\\|').replaceAll('\n',' ').replaceAll('<','&lt;').replaceAll('>','&gt;');
const fmt=x=>Number.isFinite(x)?x.toFixed(3):'—';
export function reportMarkdown(runs,warmup=0,threshold=.3){
  let out=['# EdgeBench benchmark report','','Generated '+new Date().toISOString(),'','Measurements in milliseconds. Percentiles use linear interpolation (Hyndman–Fan type 7). Sample SD uses n−1. Latency warmup excludes the first '+warmup+' rows per run; TTFT keeps all trials. Inverse timing is not measured end-to-end throughput. Compare only equivalent workloads and measurement boundaries.','','## Run summary','','| Run | Metric | n | Mean (ms) | Median (ms) | P95 (ms) | P99 (ms) | SD (ms) |','|---|---|---:|---:|---:|---:|---:|---:|'];
  for(let r of analyzeRuns(runs,warmup))out.push('| '+[mdes(r.name),r.kind,r.stats?.n??0,fmt(r.stats?.mean),fmt(r.stats?.p50),fmt(r.stats?.p95),fmt(r.stats?.p99),fmt(r.stats?.sd)].join(' | ')+' |');
  out.push('','## Prompt sweep observations','','Adjacent median jumps ≥ '+Math.round(threshold*100)+'% and ≥ 2 ms are flagged. These are observations, not proof of runtime block boundaries. Overlap means trial ranges intersect.');
  for(let r of runs.filter(r=>r.kind==='ttft')){let gs=promptGroups(r.records),js=detectJumps(gs,threshold);out.push('','### '+mdes(r.name),'','| Tokens | n | Median (ms) | Min (ms) | Max (ms) |','|---:|---:|---:|---:|---:|',...gs.map(g=>'| '+[g.tokens,g.n,fmt(g.p50),fmt(g.min),fmt(g.max)].join(' | ')+' |'),'','Flagged jumps: '+(js.length?js.map(j=>j.lo+'–'+j.hi+' tokens, +'+fmt(j.delta)+' ms'+(j.overlap?' (overlap)':'')).join('; '):'none')+'.');}
  const benchmarks=runs.filter(r=>r.kind==='benchmark');
  if(benchmarks.length){out.push('','## Benchmark comparison','','Only compare matching metric boundaries and workloads. Reported aggregate metrics are not reconstructed; computed metrics use retained samples.','','| Run | Source | Metric | Value | Unit | Basis |','|---|---|---|---:|---|---|');for(let r of benchmarks){for(let [k,m] of Object.entries(r.metrics))out.push('| '+[mdes(r.name),r.format,BENCH_METRICS[k].label,fmt(m.value),BENCH_METRICS[k].unit,m.basis].join(' | ')+' |');}out.push('','Workload metadata:',...benchmarks.map(r=>'- '+mdes(r.name)+': '+mdes(contextDescription(r))));}
  out.push('','## Provenance','',...runs.map(r=>'- '+mdes(r.name)+': '+mdes(r.note??'User-provided local data')+(r.source?' ('+mdes(r.source)+')':'')), '','No new hardware inference was executed by EdgeBench.');
  return out.join('\n')+'\n';
}
