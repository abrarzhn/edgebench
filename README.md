# EdgeBench | Inference benchmark analyzer

EdgeBench is a standalone, browser-based engineering tool for inspecting latency traces, comparing inference configurations finding prompt-length performance discontinuities, and comparing recorded llama.cpp and vLLM results. It analyzes already-recorded measurements rather than executing models. No login, third-party charting library, server-side upload or analytics is required.

[Launch EdgeBench](https://abrarzhn.github.io/edgebench/) | [Report an issue](https://github.com/abrarzhn/edgebench/issues/new?template=feedback.yml)

[![Tests](https://github.com/abrarzhn/edgebench/actions/workflows/checks.yml/badge.svg)](https://github.com/abrarzhn/edgebench/actions/workflows/checks.yml)

## Quick start

```sh
python -m http.server 8000
# Open http://localhost:8000
node --test tests/*.test.mjs
```

The default archive contains 366 genuine measurements. Choose **LLM comparison demo** for a separate, explicitly synthetic demonstration of the new importing and comparison workflow.

The original archive comes from Mohammad Abrar Zahin's documented KAIST EE416 hardware work:

- 300 genuine QNN NETRUN execution events: [FP32 host CPU](https://github.com/abrarzhn/engineering-programming-portfolio/blob/main/hardware-benchmark/results/profile_cpu_fp32.csv), [INT8 host CPU](https://github.com/abrarzhn/engineering-programming-portfolio/blob/main/hardware-benchmark/results/profile_cpu_int8.csv), [INT8 physical board HTP](https://github.com/abrarzhn/engineering-programming-portfolio/blob/main/hardware-benchmark/results/profile_htp.csv). The [reported throughput](https://github.com/abrarzhn/engineering-programming-portfolio/blob/main/hardware-benchmark/results/comparison.csv) is independently measured including I/O, not estimated from event latency.
- 66 genuine SmolLM2 Genie query trials, excluding two smoke profiles, from the [original public archive](https://github.com/abrarzhn/engineering-programming-portfolio/blob/main/llm-prefill/results/profiles.jsonl). Nine self-prepared conditions and 13 supplied-DLC conditions, three trials each. All 22 condition medians are reproducible, and the default threshold flags six observed jumps.

These are historical measurements, not tests run by EdgeBench. The x86 host and ARM64 board were different environments. The matched input set contained 100 Fashion-MNIST samples; this comparison is descriptive, not an isolated accelerator speedup.

## Compare local LLM benchmarks

### llama.cpp

Redirect the benchmark tool's machine-readable output and drag the file into EdgeBench:

```sh
llama-bench -m model.gguf -p 512 -n 128 -r 5 -o json > llama-results.json
```

JSON and JSONL keep repeated test durations in nanoseconds and token rates; CSV preserves only available summary metrics. Prompt-processing (pp), generation (tg) and combined (pg) workloads have separate metrics. Microbenchmark duration is **not** TTFT or serving latency. Match model, context depth, prompt and generation lengths, GPU offload, batch and devices when comparing. [Upstream format documentation](https://github.com/ggml-org/llama.cpp/tree/master/tools/llama-bench).

### vLLM

Add result-saving options to your existing serving benchmark invocation:

```sh
vllm bench serve --model MODEL_ID --save-result --save-detailed \
  --result-filename vllm-results.json \
  --metadata gpu=GPU_NAME quantization=QUANTIZATION
```

Use your own model and server configuration. The serving result JSON (including appended arrays) reports output and total token throughput, request throughput, success count and selected request-latency percentiles. Run-level summaries remain reported values. Missing TTFT, E2E and TPOT statistics may be computed if per-request timing, input/output lengths and error flags align exactly with the completed count. Failed requests are excluded from computed timing statistics; their reported count is retained. Seconds are converted to milliseconds. Inter-token latency is only shown when reported by the upstream benchmark. Generated text, error messages, unknown metadata and credentials are not retained.

Optional metadata keys: `gpu`, `hardware`, `quantization`, `tensor_parallel_size`, `dataset`. [Upstream CLI reference](https://docs.vllm.ai/en/latest/cli/bench/serve/).

Select **LLM benchmarks**, choose a metric, and compare your runs. Every value is labeled **reported** or **computed** and unavailable metrics are not imputed. The chart is descriptive, not a controlled hardware ranking. Download the benchmark CSV for every imported metric or an SVG for the selected chart.

## Timing trace formats

```csv
run,latency_ms
CPU,49.7
CPU,47.2
HTP,1.89
```

```csv
run,prompt_tokens,ttft_ms
build-a,63,186.5
build-a,68,375.1
```

Explicit units in header: ns, us, ms, s. QNN profile CSVs auto-filter NETRUN EXECUTE events; Genie profile JSON/JSONL parses query prompt counts and microsecond TTFT. Generic JSON row objects and normalized EdgeBench session JSON are accepted. Mixed normalized CSV uses kind plus latency_ms and ttft_ms columns; only the relevant column may be populated. Input stays in browser memory; refresh clears current imports. Supported timing range 10⁻⁹–10¹² ms, 12 MB per text file, 100,000 observations and 24 runs per workspace. Large charts and prompt tables are display-limited, but exports use all selected observations.

## Analysis

- Mean, median, P90/P95/P99, min/max and sample SD (n−1); type-7 linear quantiles, independently tested with known values and archived results.
- Range/median/P95 plots, empirical CDF, sample-order trace and log/linear scales. Warmup drops the first N latency rows per run, never TTFT sweep observations.
- Prompt groups use actual token counts and observed min/median/max; jump flag requires ≥2 ms and a configurable relative median change. A flag does not establish a causal mechanism or a runtime block size. Compare equivalent workloads and measurement boundaries before interpreting ratios.
- Markdown report, latency summary CSV, benchmark metrics CSV, normalized timing-trace CSV, prompt-condition CSV, standalone SVG chart, and session JSON. The benchmark CSV preserves aggregate metrics; normalized timing-trace CSV deliberately excludes benchmark aggregates. JSON sessions preserve both. Spreadsheet formula-like labels are escaped. No remote calls are made with imported traces.

## Architecture

`engine.mjs` is the pure JavaScript parser/analysis/export library; `benchmarks.mjs` validates llama.cpp and vLLM measurement boundaries; `app.mjs` manages UI state, SVG charts and local downloads. The Node test suites cover known numerical results, source formats, invalid inputs, session round trips and the archived measurements. A Playwright smoke test exercises the actual browser workflow; CI installs its test-only dependency. The app itself has no external runtime dependencies. Static assets are independently deployable without a bundler. The public source archive does not require proprietary accelerators or model weights.

## Feedback and scope

Please try EdgeBench with your own benchmark output, then [share feedback](https://github.com/abrarzhn/edgebench/issues/new?template=feedback.yml). The structured form asks whether you completed a real workflow and what could improve. Do not include confidential traces. No third-party analytics or tracking pixels are installed. This release is seeking initial external users; no adoption metrics are claimed. See the [changelog](CHANGELOG.md). Implementation is based on the publicly documented KAIST measurements. No proprietary tools, datasets, model weights, personal measurements or private files are included. Original measurement evidence is attributed above.
