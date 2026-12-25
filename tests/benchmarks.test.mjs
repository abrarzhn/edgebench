import test from 'node:test';
import assert from 'node:assert/strict';
import * as engine from '../engine.mjs';
const {importTrace,reportMarkdown,summaryCSV}=engine;
const llama=(overrides={})=>({model_filename:'/private/user/model-Q4.gguf',model_type:'q4 model',backends:'CUDA',gpu_info:'Test GPU',n_prompt:512,n_gen:0,n_depth:0,n_batch:512,n_threads:8,n_gpu_layers:99,samples_ns:[100_000_000,200_000_000],samples_ts:[5120,2560],avg_ns:150_000_000,avg_ts:3840,...overrides});
const serving=(overrides={})=>({model_id:'org/model',backend:'openai',completed:2,failed:1,duration:2,request_throughput:1,output_throughput:16,total_token_throughput:40,mean_ttft_ms:150,median_ttft_ms:150,p99_ttft_ms:199,request_rate:'inf',max_concurrency:4,...overrides});
const imp=(x,name='bench.json')=>importTrace(JSON.stringify(x),name);
const val=(r,k)=>r.metrics[k]?.value;
test('llama JSON uses repetition durations in ns and separate prompt throughput',()=>{
  let [r]=imp([llama()]);assert.equal(r.kind,'benchmark');assert.equal(r.format,'llama.cpp');
  assert.equal(val(r,'llama_prompt_mean_ms'),150);assert.equal(val(r,'llama_prompt_p95_ms'),195);
  assert.equal(val(r,'llama_prompt_tps'),3840);assert.equal(r.records.length,2);
  assert.equal(r.context.model,'model-Q4.gguf');assert.ok(!JSON.stringify(r).includes('/private/user'));
  assert.equal(val(r,'llama_decode_tps'),undefined);
});
test('llama JSONL treats generation and mixed workload as different metric boundaries',()=>{
  let rows=[llama({n_prompt:0,n_gen:128}),llama({n_prompt:512,n_gen:128})];
  let a=importTrace(rows.map(JSON.stringify).join('\n'),'test.jsonl');
  assert.equal(val(a[0],'llama_decode_tps'),3840);assert.equal(val(a[1],'llama_mixed_tps'),3840);
  assert.equal(val(a[1],'llama_prompt_tps'),undefined);assert.notEqual(a[0].name,a[1].name);
});
test('llama CSV summary does not fabricate repetitions or percentile data',()=>{
  const [r]=importTrace('model_filename,n_prompt,n_gen,avg_ns,avg_ts\nmodel.gguf,0,128,200000000,640','benchmark.csv');
  assert.equal(val(r,'llama_decode_mean_ms'),200);assert.equal(val(r,'llama_decode_tps'),640);
  assert.equal(val(r,'llama_decode_p95_ms'),undefined);assert.equal(r.records.length,0);
});
test('llama malformed timing arrays, workload or negative rate are rejected',()=>{
  for(let o of [{samples_ns:[100,0]},{samples_ts:[100]},{n_prompt:-1},{n_prompt:0,n_gen:0},{samples_ts:[5120,-1]}])assert.throws(()=>imp(llama(o)));
});
test('vLLM summary keeps only reported metrics and separates output from total throughput',()=>{
  let [r]=imp(serving());assert.equal(r.kind,'benchmark');assert.equal(r.format,'vllm');
  assert.equal(val(r,'vllm_output_tps'),16);assert.equal(val(r,'vllm_total_tps'),40);
  assert.equal(val(r,'vllm_request_rps'),1);assert.equal(val(r,'vllm_median_ttft_ms'),150);
  assert.equal(val(r,'vllm_p95_ttft_ms'),undefined);assert.equal(r.records.length,0);
  assert.equal(r.context.completed,2);assert.equal(r.context.failed,1);
});
test('vLLM detail uses seconds and successful request alignment only; discards generated texts',()=>{
  let [r]=imp(serving({input_lens:[64,64,128],output_lens:[4,0,3],ttfts:[.1,0,.2],latencies:[.4,0,.4],errors:['','failed',''],generated_texts:['not-for-export','secret','private']}));
  assert.equal(r.records.length,2);assert.equal(val(r,'vllm_p95_ttft_ms'),195);
  assert.equal(val(r,'vllm_median_e2el_ms'),400);assert.equal(val(r,'vllm_mean_tpot_ms'),100);
  assert.ok(!JSON.stringify(r).includes('not-for-export'));
  assert.equal(r.metrics.vllm_median_ttft_ms.basis,'reported');
});
test('vLLM misaligned detailed data does not create percentile estimates',()=>{
  let [r]=imp(serving({input_lens:[64,64],output_lens:[4,4],ttfts:[.1,.2],latencies:[.4,.5],errors:['','failed']}));
  assert.equal(r.records.length,0);assert.equal(val(r,'vllm_p95_ttft_ms'),undefined);assert.match(r.note,/not used/i);
});
test('zero successful requests does not imply zero latency',()=>{
  let [r]=imp(serving({completed:0,failed:3,mean_ttft_ms:0,median_ttft_ms:0,p99_ttft_ms:0,output_throughput:0,total_token_throughput:0,request_throughput:0}));
  assert.equal(val(r,'vllm_output_tps'),0);assert.equal(val(r,'vllm_median_ttft_ms'),undefined);
});
test('multiple vLLM appended objects retain individual model and workload results',()=>{
  let r=imp([serving(),serving({model_id:'org/another',output_throughput:40,max_concurrency:8})]);assert.equal(r.length,2);assert.equal(val(r[1],'vllm_output_tps'),40);assert.equal(r[1].context.concurrency,8);
});
test('benchmark round-trip preserves metric scope, context and raw samples',()=>{
  const r=imp([llama(),serving()]);
  const back=imp({runs:r});assert.deepEqual(back,r);
  assert.throws(()=>imp({runs:[{...r[0],metrics:{fake:{value:1,basis:'reported'}}}]}));
  assert.throws(()=>imp({runs:[{...r[0],metrics:{llama_prompt_tps:{value:-1,basis:'reported'}}}]}));
});
test('mixed reporting exports aggregate benchmark metrics separately from timing traces',()=>{
  let r=imp([llama(),serving()]);
  let timings=importTrace('run,latency_ms\nboard,2','trace.csv');
  assert.equal(engine.analyzeRuns([...r,...timings]).length,1);
  const out=engine.benchmarkCSV(r);assert.match(out,/llama_prompt_tps/);assert.match(out,/3840/);assert.match(out,/vllm_output_tps/);
  const report=reportMarkdown([...r,...timings]);assert.match(report,/Benchmark comparison/);assert.match(report,/3840/);
  assert.doesNotMatch(engine.normalizedCSV(r),/benchmark,/);assert.doesNotMatch(summaryCSV(r),/benchmark,/);
});
test('vLLM retains allowlisted GPU, quantization and parallelism metadata without credentials',()=>{
  let [r]=imp(serving({gpu:'RTX 4090',quantization:'AWQ',tensor_parallel_size:'2',dataset:'random',api_key:'secret-key',generated_texts:['private']}));
  assert.equal(r.context.hardware,'RTX 4090');assert.equal(r.context.quantization,'AWQ');assert.equal(r.context.tensorParallel,2);assert.equal(r.context.dataset,'random');assert.ok(!JSON.stringify(r).includes('secret-key'));
  assert.deepEqual(imp({runs:[r]})[0],r);
});
