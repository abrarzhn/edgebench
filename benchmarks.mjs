// Benchmark adapters preserve measurement boundaries. No network requests.
const text=(x,max=160)=>String(x??'').trim().slice(0,max);
const basename=x=>text(String(x??'').split(/[\\/]/).at(-1)).replace(/\.(jsonl?|csv)$/i,'');
const own=(x,k)=>Object.hasOwn(x,k);
const real=(x,label,{positive=false,integer=false}={})=>{
  if(typeof x!=='number'&&(typeof x!=='string'||!x.trim()||!/^[+-]?(?:\d+(?:\.\d*)?|\.\d+)(?:e[+-]?\d+)?$/i.test(x.trim())))throw Error(label+': expected a numeric value.');
  let n=Number(x);if(!Number.isFinite(n)||n<0||(positive&&n===0)||(integer&&!Number.isSafeInteger(n))||n>1e15||positive&&n<1e-9)throw Error(label+': invalid numeric value.');return n;
};
const maybe=(x,k,options)=>x[k]===null||x[k]===undefined||x[k]===''?undefined:real(x[k],k,options);
const str=(x,max=160)=>typeof x==='string'?text(x,max):undefined;
const displayModel=x=>str(x)?basename(x)||undefined:undefined;
const phases={prompt:'Prompt processing',decode:'Token generation',mixed:'Prompt + generation'};
export const BENCH_METRICS={};
for(let [phase,title] of Object.entries(phases)){
  BENCH_METRICS['llama_'+phase+'_tps']={label:title+' throughput',unit:'tok/s',format:'llama.cpp'};
  for(let [k,l] of [['mean','mean duration'],['median','median duration'],['p95','P95 duration'],['p99','P99 duration']])
    BENCH_METRICS['llama_'+phase+'_'+k+'_ms']={label:title+' '+l,unit:'ms',format:'llama.cpp'};
}
for(let [k,label,unit] of [['output_tps','Output throughput','tok/s'],['total_tps','Total token throughput','tok/s'],['request_rps','Request throughput','req/s'],['goodput_rps','Request goodput','req/s'],['duration_s','Benchmark duration','s'],['completed','Successful requests','requests'],['failed','Failed requests','requests']])
  BENCH_METRICS['vllm_'+k]={label,unit,format:'vllm'};
for(let [metric,label] of [['ttft','TTFT'],['tpot','Time per output token'],['itl','Inter-token latency'],['e2el','End-to-end latency']])
  for(let [stat,title] of [['mean','Mean'],['median','Median'],['p90','P90'],['p95','P95'],['p99','P99']])
    BENCH_METRICS['vllm_'+stat+'_'+metric+'_ms']={label:title+' '+label,unit:'ms',format:'vllm'};
Object.freeze(BENCH_METRICS);
const metric=(o,k,value,basis)=>{if(value!==undefined)o[k]={value,basis};};
const optionalContext=(obj,fields)=>Object.fromEntries(Object.entries(fields).filter(([,v])=>v!==undefined));
const runBase=(name,format,context,note,records,metrics)=>({name:text(name)||'Imported benchmark',kind:'benchmark',format,context,note,records,metrics});
const isLlama=o=>o&&typeof o==='object'&&own(o,'n_prompt')&&own(o,'n_gen')&&(own(o,'samples_ns')||own(o,'avg_ns'));
const isVllm=o=>o&&typeof o==='object'&&own(o,'completed')&&(own(o,'request_throughput')||own(o,'output_throughput')||own(o,'total_token_throughput'));
const mean=a=>a.reduce((s,v)=>s+v/a.length,0);
function llama(row,filename,stats){
  let prompt=real(row.n_prompt,'n_prompt',{integer:true}),generation=real(row.n_gen,'n_gen',{integer:true});
  if(!prompt&&!generation)throw Error('llama-bench: workload has no tokens.');
  let phase=prompt&&generation?'mixed':prompt?'prompt':'decode',prefix='llama_'+phase+'_',records=[],metrics={};
  let context=optionalContext(row,{model:displayModel(row.model_filename??row.model_type),hardware:str(row.gpu_info)||str(row.cpu_info),backend:str(row.backends),modelType:str(row.model_type),prompt,generation,depth:maybe(row,'n_depth',{integer:true}),batch:maybe(row,'n_batch',{integer:true}),threads:maybe(row,'n_threads',{integer:true}),gpuLayers:row.n_gpu_layers===-1||row.n_gpu_layers==='-1'?-1:maybe(row,'n_gpu_layers',{integer:true}),commit:str(row.build_commit,32)});
  if(own(row,'samples_ns')){
    if(!Array.isArray(row.samples_ns)||!row.samples_ns.length||row.samples_ns.length>100000)throw Error('llama-bench: invalid samples_ns array.');
    if(own(row,'samples_ts')&&(!Array.isArray(row.samples_ts)||row.samples_ts.length!==row.samples_ns.length))throw Error('llama-bench: samples_ts length differs from samples_ns.');
    records=row.samples_ns.map((v,i)=>({ms:real(v,'samples_ns',{positive:true})/1e6,...(row.samples_ts?{tps:real(row.samples_ts[i],'samples_ts',{positive:true})}:{})}));
    if(records.some(r=>r.ms<1e-9||r.ms>1e12))throw Error('llama-bench: duration outside supported ms range.');
    let s=stats(records);
    for(let [k,v] of [['mean',s.mean],['median',s.p50],['p95',s.p95],['p99',s.p99]])metric(metrics,prefix+k+'_ms',v,'computed');
    if(row.samples_ts)metric(metrics,prefix+'tps',mean(records.map(r=>r.tps)),'computed');
    else metric(metrics,prefix+'tps',maybe(row,'avg_ts',{positive:true}),'reported');
  }else{
    if(own(row,'samples_ts'))throw Error('llama-bench: samples_ts requires samples_ns.');
    metric(metrics,prefix+'mean_ms',real(row.avg_ns,'avg_ns',{positive:true})/1e6,'reported');
    metric(metrics,prefix+'tps',maybe(row,'avg_ts',{positive:true}),'reported');
  }
  let label=[basename(filename),context.model,phase==='mixed'?'pp'+prompt+'+tg'+generation:phase==='prompt'?'pp'+prompt:'tg'+generation].filter(Boolean).join(' · ');
  return runBase(label,'llama.cpp',context,'llama-bench '+phases[phase]+'. Total test duration, not TTFT. Throughput counts tokens processed in this workload; compare matching token counts, context depth, batch and device settings. '+(records.length?'Repetition samples retained.':'Summary only; no repetitions or inferred percentiles.'),records,metrics);
}
function deriveVllm(row,completed,stats,metrics){
  // Detailed output arrays include failed requests. Only compute statistics on
  // verified success rows; never guess alignment from a partially saved result.
  const detailed=['input_lens','output_lens','ttfts','latencies','errors'];
  if(!detailed.some(k=>own(row,k)))return {records:[],note:'Summary only; only reported statistics are shown.'};
  if(!detailed.every(k=>Array.isArray(row[k]))||!row.errors.length||row.errors.length>100000||detailed.some(k=>row[k].length!==row.errors.length))return {records:[],note:'Detailed arrays not used: missing or misaligned request fields.'};
  let indices=row.errors.map((e,i)=>e===''||e===null?i:-1).filter(i=>i>=0);
  if(indices.length!==completed)return {records:[],note:'Detailed arrays not used: success count does not match completed requests.'};
  try{
    let records=indices.map(i=>{
      let promptTokens=real(row.input_lens[i],'input_lens',{integer:true}),outputTokens=real(row.output_lens[i],'output_lens',{integer:true}),ttftMs=real(row.ttfts[i],'ttfts')*1000,e2eMs=real(row.latencies[i],'latencies',{positive:true})*1000;
      if(ttftMs>e2eMs||e2eMs>1e12)throw Error('Inconsistent timing');
      const rec={promptTokens,outputTokens,e2eMs};if(ttftMs>0)rec.ttftMs=ttftMs;
      if(ttftMs>0&&outputTokens>1&&e2eMs>ttftMs)rec.tpotMs=(e2eMs-ttftMs)/(outputTokens-1);
      return rec;
    });
    for(let [kind,key] of [['ttft','ttftMs'],['e2el','e2eMs'],['tpot','tpotMs']]){
      let values=records.filter(r=>r[key]!==undefined).map(r=>({ms:r[key]})),s=stats(values);if(!s)continue;
      for(let [k,v] of [['mean',s.mean],['median',s.p50],['p90',s.p90],['p95',s.p95],['p99',s.p99]]){let metricKey='vllm_'+k+'_'+kind+'_ms';if(!own(metrics,metricKey))metric(metrics,metricKey,v,'computed');}
    }
    return {records,note:'Successful, aligned per-request timing rows retained; missing TTFT/E2E/TPOT percentiles calculated when eligible. Exported generated text and errors are not retained.'};
  }catch{return {records:[],note:'Detailed arrays not used: invalid or inconsistent timing/token values.'};}
}
function vllm(row,filename,stats){
  let completed=real(row.completed,'completed',{integer:true}),metrics={};
  let context=optionalContext(row,{model:str(row.model_id),hardware:str(row.gpu??row.gpu_info??row.hardware),quantization:str(row.quantization),tensorParallel:maybe(row,'tensor_parallel_size',{integer:true}),dataset:str(row.dataset??row.dataset_name),backend:str(row.backend??row.endpoint_type),label:str(row.label),concurrency:maybe(row,'max_concurrency',{integer:true}),requestRate:row.request_rate==='inf'?'inf':maybe(row,'request_rate'),completed,failed:maybe(row,'failed',{integer:true}),numPrompts:maybe(row,'num_prompts',{integer:true})});
  metric(metrics,'vllm_completed',completed,'reported');
  metric(metrics,'vllm_failed',context.failed,'reported');
  for(let [dest,src] of [['output_tps','output_throughput'],['total_tps','total_token_throughput'],['request_rps','request_throughput'],['goodput_rps','request_goodput'],['duration_s','duration']])metric(metrics,'vllm_'+dest,maybe(row,src),'reported');
  if(completed>0)for(let k of Object.keys(BENCH_METRICS).filter(k=>/^vllm_(mean|median|p90|p95|p99)_/.test(k))){
    let value=maybe(row,k.slice(5));if(value>0)metric(metrics,k,value,'reported');
  }
  const {records,note}=deriveVllm(row,completed,stats,metrics);
  let name=[basename(filename),context.model,context.concurrency!==undefined?'c'+context.concurrency:undefined].filter(Boolean).join(' · ');
  return runBase(name,'vllm',context,'vLLM serving benchmark. Throughput is reported across the benchmark duration; request timings depend on workload, concurrency and serving conditions. '+note,records,metrics);
}
export function parseBenchmarkRows(rows,filename,stats){
  if(!rows.some(r=>isLlama(r)||isVllm(r)))return null;
  let parsed=[],count=0;
  for(let r of rows){
    if(!isLlama(r)&&!isVllm(r))throw Error('Mixed or unrecognized benchmark result rows.');
    let p=isLlama(r)?llama(r,filename,stats):vllm(r,filename,stats);
    count+=p.records.length;if(count>100000||parsed.length>=1000)throw Error('Too many benchmark results or raw samples.');
    parsed.push(p);
  }
  return parsed;
}
const contextKeys=new Set(['model','hardware','backend','modelType','prompt','generation','depth','batch','threads','gpuLayers','commit','label','concurrency','requestRate','completed','failed','numPrompts','quantization','tensorParallel','dataset']);
export function restoreBenchmark(r){
  if(!['llama.cpp','vllm'].includes(r.format)||!r.context||typeof r.context!=='object'||Array.isArray(r.context)||!r.metrics||Array.isArray(r.metrics)||typeof r.metrics!=='object'||!Array.isArray(r.records)||r.records.length>100000)throw Error('Invalid benchmark session run.');
  let context={};for(const [k,v] of Object.entries(r.context)){if(!contextKeys.has(k)||!['string','number'].includes(typeof v)||typeof v==='number'&&!Number.isFinite(v))throw Error('Invalid benchmark context field.');context[k]=typeof v==='string'?text(v):v;}
  let metrics={};for(const [k,m] of Object.entries(r.metrics)){if(!own(BENCH_METRICS,k)||BENCH_METRICS[k].format!==r.format||!m||!['reported','computed'].includes(m.basis))throw Error('Invalid benchmark metric.');metric(metrics,k,real(m.value,k),m.basis);}
  if(!Object.keys(metrics).length)throw Error('Empty benchmark metrics.');
  let records=r.records.map(x=>{
    if(!x||typeof x!=='object')throw Error('Invalid benchmark sample.');
    if(r.format==='llama.cpp')return {ms:real(x.ms,'sample ms',{positive:true}),...(x.tps!==undefined?{tps:real(x.tps,'sample tok/s',{positive:true})}:{})};
    let out={promptTokens:real(x.promptTokens,'prompt tokens',{integer:true}),outputTokens:real(x.outputTokens,'output tokens',{integer:true}),e2eMs:real(x.e2eMs,'E2E ms',{positive:true})};
    for(let k of ['ttftMs','tpotMs'])if(x[k]!==undefined)out[k]=real(x[k],k,{positive:true});
    if(out.ttftMs>out.e2eMs||out.tpotMs>out.e2eMs)throw Error('Inconsistent benchmark request timing.');
    return out;
  });
  return runBase(r.name,r.format,context,text(r.note,1000),records,metrics);
}
export function contextDescription(r){
  const c=r.context??{},parts=[];
  for(let [key,label] of [['model','Model'],['hardware','Hardware'],['quantization','Quantization'],['tensorParallel','Tensor parallel'],['dataset','Dataset'],['backend','Backend'],['modelType','Type'],['prompt','Prompt'],['generation','Generation'],['depth','Context depth'],['batch','Batch'],['threads','Threads'],['gpuLayers','GPU layers'],['commit','Build'],['concurrency','Concurrency'],['requestRate','Request rate'],['completed','Completed'],['failed','Failed'],['numPrompts','Requests']])if(c[key]!==undefined)parts.push(label+': '+c[key]);
  return parts.join(' · ')||'No workload metadata supplied';
}
