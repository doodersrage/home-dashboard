#!/usr/bin/env bash
# Builds go2rtc 1.9.14 (the version in Frigate 0.18.3) with nest-rtsp.patch.
# Needs Docker and git. The result is go2rtc/go2rtc, for x86-64 Linux.
# See "Fewer gaps" in docs/nest.md.
set -euo pipefail
cd "$(dirname "$0")"
COMMIT=b5948cfb25404cc5cb37b166ecaa2dca20b11d4b # v1.9.14
IMAGE=golang:1.25-bookworm

work=$(mktemp -d)
trap 'rm -rf "$work"' EXIT
git clone -q --depth 1 --branch v1.9.14 -c advice.detachedHead=false https://github.com/AlexxIT/go2rtc.git "$work/src"
[ "$(git -C "$work/src" rev-parse HEAD)" = "$COMMIT" ] || { echo "Unexpected go2rtc source. Stopped."; exit 1; }
git -C "$work/src" apply "$PWD/nest-rtsp.patch"
mkdir "$work/out"
docker run --rm -v "$work/src:/w:ro" -v "$work/out:/out" -w /w "$IMAGE" sh -c "
  go test ./pkg/nest ./pkg/tcp &&
  CGO_ENABLED=0 go build -buildvcs=false -ldflags '-s -w' -trimpath -o /out/go2rtc . &&
  chown $(id -u):$(id -g) /out/go2rtc"
install -m 755 "$work/out/go2rtc" go2rtc
echo "Built: $PWD/go2rtc"
sha256sum go2rtc
