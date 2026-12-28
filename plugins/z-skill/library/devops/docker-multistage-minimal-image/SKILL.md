---
id: docker-multistage-minimal-image
name: Docker Multi-Stage & Minimal Image Hygiene
description: Build small, reproducible, non-root container images with multi-stage builds, pinned base digests, layer caching, and healthchecks.
domain: devops
facet: workflow
scope: universal
roles: [devops, security, review]
extensions: [.dockerfile, .yml, .yaml]
keywords: [docker, dockerfile, container, multi-stage, compose, non-root, dockerignore, alpine, distroless, healthcheck, image size]
composes_with: [ci-build-release-hygiene, secret-hygiene-credentials]
overlaps_with: []
conflicts_with: []
priority: 79
card: |
  - MUST: Use multi-stage builds copying only compiled runtime artifacts into minimal base images (`distroless`/`slim`/`alpine`), pinned by version or digest.
  - MUST: Order `Dockerfile` layers from least-changed (lockfiles/deps) to most-changed (source), maintain `.dockerignore`, and run as a non-root `USER`.
  - DO NOT: Bake secrets, `.env` files, or `.git` history into image layers (use BuildKit `--mount=type=secret` or runtime env).
  - VERIFY: Inspect built image size, verify `docker run` starts as non-root, and confirm `HEALTHCHECK` passes.
---

# Docker Multi-Stage & Minimal Image Hygiene

## Gotchas
- Avoid `latest` base image tags in production builds (breaks reproducibility).
- Use JSON-array exec form `ENTRYPOINT ["app"]` / `CMD ["--serve"]` so PID 1 receives `SIGTERM` cleanly.
- Combine `apt-get update && apt-get install --no-install-recommends -y ... && rm -rf /var/lib/apt/lists/*` in one layer.

## When NOT to Use
- Pure native desktop builds or libraries never packaged as containers.
