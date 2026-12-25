# EdgeBench — local-first inference benchmark analyzer

EdgeBench is a standalone, browser-based engineering tool for inspecting latency traces, comparing inference configurations and finding prompt-length performance discontinuities. It analyzes already-recorded measurements rather than executing models. No login, third-party charting library, server-side upload or analytics is required.

[Launch EdgeBench](https://abrarzhn.github.io/edgebench/) | [Report an issue](https://github.com/abrarzhn/edgebench/issues/new)

[![Tests](https://github.com/abrarzhn/edgebench/actions/workflows/checks.yml/badge.svg)](https://github.com/abrarzhn/edgebench/actions/workflows/checks.yml)

## Quick start

```sh
python -m http.server 8000
# Open http://localhost:8000
node --test tests/engine.test.mjs
```

In the public demo, the included measurements come from Mohammad Abrar Zahin's documented KAIST EE416 hardware work:

- 300 genuine QNN NETRUN execution events: [FP32 host CPU](https://github.com/abrarzhn/engineering-programming-portfolio/blob/main/hardware-benchmark/results/profile_cpu_fp32.csv), [INT8 host CPU](https://github.com/abrarzhn/engineering-programming-portfolio/blob/main/hardware-benchmark/results/profile_cpu_int8.csv), [INT8 physical board HTP](https://github.com/abrarzhn/engineering-programming-portfolio/blob/main/hardware-benchmark/results/profile_htp.csv). The [reported throughput](https://github.com/abrarzhn/engineering-programming-portfolio/blob/main/hardware-benchmark/results/comparison.csv) is independently measured including I/O, not estimated from event latency.
- 66 genuine SmolLM2 Genie query trials, excluding two smoke profiles, from the [original public archive](https://github.com/abrarzhn/engineering-programming-portfolio/blob/main/llm-prefill/results/profiles.jsonl). Nine self-prepared conditions and 13 supplied-DLC conditions, three trials each. All 22 condition medians are reproducible, and the default threshold flags six observed jumps.

These are historical measurements, not tests run by EdgeBench. The x86 host and ARM64 board were different environments. The matched input set contained 100 Fashion-MNIST samples; this comparison is descriptive, not an isolated accelerator speedup.

## Import formats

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
- Markdown report, summary CSV, normalized measurement CSV, prompt-condition CSV and session JSON. Spreadsheet formula-like labels are escaped. No remote calls are made with imported traces.

## Architecture

`engine.mjs` is the pure JavaScript parser/analysis/export library; `app.mjs` manages UI state, SVG charts and local downloads. `tests/engine.test.mjs` uses Node's built-in test runner. Static assets are independently deployable without a bundler. The public source archive does not require proprietary accelerators or model weights.

## Feedback and scope

Please report bugs, accessibility issues and feature requests in the [portfolio issues](https://github.com/abrarzhn/edgebench/issues/new?title=EdgeBench%20feedback). Initial deployment is a v1 release with no claimed external adoption. Implementation is based on the publicly documented KAIST measurements. No proprietary tools, datasets, model weights, personal measurements or private files are included. Original measurement evidence is attributed above.
