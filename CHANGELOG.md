# Changelog

## 2.0

- Direct import of llama-bench JSON, JSONL and summary CSV, with distinct prompt-processing, token-generation and combined workload metrics.
- Direct import of vLLM serving benchmark JSON (including appended result arrays). Preserves reported aggregate throughput and request timings; derives missing percentiles only from validated successful request details.
- Interactive benchmark metric comparison, workload metadata, source/basis labels, benchmark CSV, and standalone SVG chart exports.
- Session JSON preserves raw timings, benchmark samples and aggregate metrics. Generated vLLM text and error messages are excluded.
- A separate explicitly synthetic demonstration and structured feedback form. The 366 genuine KAIST measurements and historical provenance remain available.
- Automated analytical regression tests and browser workflow checks.

## 1.0

- Qualcomm QNN and Genie profiling imports.
- Inference latency distribution, empirical CDF, trace order, prompt sweep and jump detection.
- Browser-local processing, report export and original KAIST benchmark archive.
