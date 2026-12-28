---
id: python-ml-inference-gpu-memory
name: Python ML Inference & GPU Memory Safety
description: Prevent CUDA OOM, grad leaks, device mismatches, and nondeterministic inference in PyTorch and ONNX Runtime workloads.
domain: python
facet: concern
scope: universal
roles: [backend, performance, bugfix]
extensions: [.py, .onnx]
keywords: [pytorch, torch, cuda, onnx, onnxruntime, gpu, oom, inference_mode, vram, batch size, tensor, ml]
composes_with: [python-cv-ocr-pipeline, python-uv-typing-hygiene]
overlaps_with: []
conflicts_with: []
priority: 78
card: |
  - MUST: Wrap inference in `with torch.inference_mode():`, call `model.eval()`, and explicitly move inputs to the model's device and dtype.
  - MUST: Cap batch sizes, detach/move outputs off GPU (`.cpu().numpy()`) before accumulating across batches, and handle CPU fallback cleanly.
  - DO NOT: Keep autograd graphs attached inside evaluation loops or call `torch.cuda.empty_cache()` blindly inside tight loops.
  - VERIFY: Benchmark peak VRAM/RAM on max-size input batches and verify deterministic output shapes/dtypes.
---

# Python ML Inference & GPU Memory Safety

## Patterns
- Set `providers=["CUDAExecutionProvider", "CPUExecutionProvider"]` explicitly for ONNX Runtime sessions.
- Reuse loaded model sessions across requests instead of reloading weights per call.
- Guard NaN/Inf logits before downstream threshold or softmax decisions.

## When NOT to Use
- Standard tabular SQL/CSV ETL scripts with no neural inference.
