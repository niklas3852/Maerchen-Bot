#!/usr/bin/env sh
set -eu

image="${1:?Usage: verify-bot-runtime-permissions.sh <image>}"

docker run --rm --read-only --entrypoint node "$image" --input-type=module -e '
  import { accessSync, constants, readFileSync, statSync } from "node:fs";

  const configFile = "/app/config/message_config.json";
  const expectedUserId = 10001;

  if (process.getuid() !== expectedUserId) {
    throw new Error(`expected runtime UID ${expectedUserId}, received ${process.getuid()}`);
  }

  accessSync(configFile, constants.R_OK);
  JSON.parse(readFileSync(configFile, "utf8"));

  const fileMode = statSync(configFile).mode & 0o777;
  const directoryMode = statSync("/app/config").mode & 0o777;

  if (fileMode !== 0o444 || directoryMode !== 0o755) {
    throw new Error(`unexpected configuration permissions: file=${fileMode.toString(8)}, directory=${directoryMode.toString(8)}`);
  }

  console.log("bot runtime permission smoke test passed");
'
