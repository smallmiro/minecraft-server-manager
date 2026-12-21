#!/usr/bin/env bash
# Validate the image contract on the target architecture without a cluster.
set -euo pipefail
app=${1:?usage: check.sh api|console IMAGE}
image=${2:?missing image}
platform=${PLATFORM:-linux/amd64}
[[ "$(docker image inspect "$image" --format '{{.Os}}/{{.Architecture}}')" == "$platform" ]]
case "$app" in
  api) port=5001; entrypoint=dist/index.js; path=/health ;;
  console) port=5000; entrypoint=server.js; path=/login ;;
  *) exit 2 ;;
esac
[[ "$(docker image inspect "$image" --format '{{join .Config.Cmd " "}}')" == "node $entrypoint" ]]
docker run --rm -i --network none --platform "$platform" \
  -e MCCTL_RUNTIME=kubernetes -e MCCTL_SERVER_NAMESPACE=games \
  -e MCCTL_ROOT=/tmp/state -e AUTH_MODE=api-key \
  -e DATABASE_URL=/tmp/console.db -e MCCTL_BOOTSTRAP_DIR=/tmp \
  -e BETTER_AUTH_BASE_URL=http://localhost:5000 \
  "$image" sh -es -- "$port" "$entrypoint" "$path" <<'SMOKE'
umask 077
mkdir -p "$MCCTL_ROOT"
if [ "$1" = 5001 ]; then
  java -version
  test -r /opt/bluemap/bluemap-cli.jar
  test -r dist/map-viewer.js
  test -r dist/worker/world.js
fi
export AUTH_API_KEY="$(node -p 'crypto.randomUUID()')"
export BETTER_AUTH_SECRET="$(node -p 'crypto.randomUUID()')"
if [ "$1" = 5000 ]; then
  echo lab@example.test > /tmp/email
  node -p 'crypto.randomUUID() + "Ab1"' > /tmp/password
  node bin/bootstrap.mjs
  rm /tmp/email /tmp/password
  node bin/bootstrap.mjs
fi
node "$2" &
node --input-type=module - "$1" "$3" <<'TEST'
import assert from "node:assert/strict";
import { createRequire } from "node:module";
import { setTimeout as sleep } from "node:timers/promises";
const [, , port, path] = process.argv;
assert.equal(process.getuid(), 1000);
assert.equal(process.env.PORT, port);
assert.equal(process.env[port === "5001" ? "HOST" : "HOSTNAME"], "0.0.0.0");
const require = createRequire(import.meta.resolve("@minecraft-docker/shared"));
const sql = require("better-sqlite3")(":memory:");
assert.equal(sql.prepare("select 1").pluck().get(), 1);
sql.close();
if (port === "5000") {
  const next = createRequire(import.meta.resolve("next"));
  assert.throws(() => next.resolve("@next/swc-linux-" + process.arch + "-gnu"), { code: "MODULE_NOT_FOUND" });
}
for (let i = 0; ; i++) {
  try {
    const res = await fetch("http://127.0.0.1:" + port + path, { signal: AbortSignal.timeout(10000) });
    assert.equal(res.status, 200);
    break;
  } catch (error) {
    if (error.cause?.code !== "ECONNREFUSED" || i >= 60) throw error;
    await sleep(1000);
  }
}
TEST
SMOKE
