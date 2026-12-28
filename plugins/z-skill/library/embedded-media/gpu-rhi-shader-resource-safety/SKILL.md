---
id: gpu-rhi-shader-resource-safety
name: GPU / RHI & Shader Resource Safety
description: Prevent GPU hangs, validation errors, and resource hazards in Vulkan, Direct3D 12, and WebGPU/WGPU pipelines.
domain: embedded-media
facet: stack
scope: universal
roles: [backend, frontend, bugfix, performance]
extensions: [.hlsl, .glsl, .wgsl, .rs, .cpp, .c]
keywords: [vulkan, dx12, d3d12, wgpu, webgpu, shader, barrier, descriptor, swapchain, staging buffer, validation layer, gpu]
composes_with: [color-science-lut-raw-pipeline, game-60hz-deterministic-tick]
overlaps_with: []
conflicts_with: []
priority: 80
card: |
  - MUST: Insert explicit resource state transitions/barriers between write and read passes; never mutate buffers/textures still in flight on the GPU timeline.
  - MUST: Wait for device/fence idle before destroying resources or recreating swapchains on resize/minimize (`0x0` extents must skip present).
  - DO NOT: Ignore validation layer errors/warnings or assume uniform/storage buffer alignment matches CPU struct packing without explicit layout checks.
  - VERIFY: Run under Vulkan Validation Layers / D3D12 Debug Layer / WebGPU error scopes with zero errors.
---

# GPU / RHI & Shader Resource Safety

## Gotchas
- Respect std140/std430/WGSL 16-byte `vec3`/`vec4` alignment rules and assert CPU-side struct sizes at compile time.
- Handle minimized window (`width == 0 || height == 0`) cleanly without rebuilding zero-sized swapchains.
- Reuse per-frame ring/staging upload buffers keyed by frame-in-flight fence index.

## When NOT to Use
- Pure CPU/DOM rendering without low-level GPU APIs or custom shaders.
