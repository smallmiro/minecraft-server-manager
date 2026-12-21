#!/usr/bin/env bash
# Run from the repository root. The Dockerfile caches dependencies separately from sources.
set -euo pipefail
if (( $# == 0 )); then set -- api console; fi
for app; do
  docker buildx build --platform "${PLATFORM:-linux/amd64}" --load \
    -f deploy/kubernetes/images/Dockerfile --target "$app" \
    -t "${PREFIX:-mc641}/$app:${TAG:-dev}" .
done
