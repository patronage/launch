import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import {
  closeSync,
  copyFileSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  openSync,
  readFileSync,
  realpathSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import { homedir } from "node:os";
import path from "node:path";

import { prepareCoordinator } from "./codex-coordinator.mjs";
import { verifyExecutor } from "./codex-probe.mjs";
import { prepareSnapshot } from "./snapshot.mjs";

process.umask(0o077);

const workspace = path.resolve(import.meta.dirname, "..");
const runs = path.join(workspace, "runs");
const [scanArgument, option, ...unexpected] = process.argv.slice(2);

assert.ok(
  scanArgument &&
    (!option || option === "--fixture") &&
    unexpected.length === 0,
  "Usage: pnpm security:review <scan-evidence-directory> [--fixture]"
);

const scan = realpathSync(path.resolve(scanArgument));

assert.equal(
  path.dirname(scan),
  realpathSync(runs),
  "Choose evidence from pnpm security:scan."
);

const scanResult = JSON.parse(
  readFileSync(path.join(scan, "result.json"), "utf-8")
);

const version = JSON.parse(
  readFileSync(path.join(workspace, "package.json"), "utf-8")
).dependencies.deepsec;

assert.ok(scanResult.phase === "scan" && scanResult.exitCode === 0);

assert.equal(
  scanResult.deepsec,
  version,
  "Run candidate discovery with the current scanner first."
);

assert.match(scanResult.image, /^sha256:[a-f0-9]{64}$/u);

const fixture = option === "--fixture";
const evidence = mkdtempSync(path.join(scan, fixture ? "fixture-" : "codex-"));
const providerBlock = path.join(fixture ? evidence : scan, "provider-blocked");
const source = path.join(evidence, "source");
const archive = path.join(evidence, "source.tar");
const data = fixture ? path.join(evidence, "data") : path.join(scan, "data");
const control = path.join(evidence, "control");
const machine = "launch-deepsec";
const guestCodex = path.join(evidence, "bin", "codex");
const launcher = path.join(evidence, "exec-server.sh");
const executor = path.join(evidence, "environments.toml");
const launches = path.join(evidence, "executor-launches.log");

assert.ok(
  !existsSync(providerBlock),
  "The provider blocked an earlier batch. Review it manually."
);

const loginHome = path.resolve(
  process.env.CODEX_HOME || path.join(homedir(), ".codex")
);

const executable = (name) =>
  execFileSync("which", [name], { encoding: "utf-8" }).trim();

const orb = executable("orb");
const docker = executable("docker");
const codexCli = executable("codex");

const hostEnv = {
  HOME: homedir(),
  PATH: [
    path.dirname(orb),
    path.dirname(process.execPath),
    "/usr/bin",
    "/bin",
  ].join(":"),
  LC_ALL: "C",
  USER: process.env.USER || "",
};

const command = (name, args, options = {}) =>
  execFileSync(name, args, { encoding: "utf-8", env: hostEnv, ...options });

const onGuest = (args, options) =>
  command(
    orb,
    ["run", "-m", machine, "-u", "root", "-w", "/tmp", ...args],
    options
  );

const digest = (bytes) => createHash("sha256").update(bytes).digest("hex");

for (const [setting, expected] of [
  ["isolated", "true"],
  ["isolate_network", "true"],
  ["mounts", ""],
  ["forward_ssh_agent", "false"],
]) {
  assert.equal(
    command(orb, ["config", "get", `machine.${machine}.${setting}`]).trim(),
    expected,
    "The dedicated OrbStack machine must be isolated, with no host mounts or SSH forwarding."
  );
}

console.log(`Local review evidence: ${evidence}`);

if (fixture) {
  mkdirSync(source);
  mkdirSync(path.join(source, "src"));
  mkdirSync(data);
  writeFileSync(
    path.join(source, "package.json"),
    '{"name":"launch-deepsec-fixture","private":true}'
  );
  writeFileSync(
    path.join(source, "src/env.ts"),
    "export const port = process.env.PORT ?? '3000';\n"
  );
  command("tar", [
    "--no-xattrs",
    "-cf",
    archive,
    "-C",
    source,
    "package.json",
    "src",
  ]);

  const scanLog = command(docker, [
    "run",
    "--rm",
    "--network=none",
    "--read-only",
    "--cap-drop=ALL",
    "--security-opt=no-new-privileges:true",
    "--user",
    `${process.getuid()}:${process.getgid()}`,
    "--tmpfs",
    "/tmp:rw,noexec,nosuid,nodev",
    "--mount",
    `type=bind,source=${source},target=/repo,readonly`,
    "--mount",
    `type=bind,source=${data},target=/scanner/data`,
    scanResult.image,
    "scan",
    "--project-id",
    "launch",
    "--root",
    "/repo",
  ]);

  writeFileSync(path.join(evidence, "scan.log"), scanLog);
} else {
  const manifest = prepareSnapshot(
    path.dirname(workspace),
    evidence,
    scanResult.commit
  );

  const scanned = JSON.parse(
    readFileSync(path.join(scan, "manifest.json"), "utf-8")
  );

  assert.deepEqual(
    manifest,
    scanned,
    "The review source differs from the candidate scan."
  );
}

mkdirSync(control);

for (const file of ["deepsec.config.ts", "matchers.mjs", "package.json"]) {
  copyFileSync(path.join(workspace, file), path.join(control, file));
}

symlinkSync(
  path.join(workspace, "node_modules"),
  path.join(control, "node_modules")
);

const cli = prepareCoordinator(workspace, path.join(evidence, "coordinator"));

const guestWrapper = readFileSync(
  path.join(import.meta.dirname, "codex-guest.sh"),
  "utf-8"
);

const guestArgs = [
  "run",
  "-m",
  machine,
  "-u",
  "root",
  "-w",
  "/tmp",
  "/bin/sh",
  "-c",
  guestWrapper,
  "launch-deepsec",
  guestCodex,
  "exec-server",
  "--listen",
  "stdio",
];

const quote = (arg) => `'${arg.replaceAll("'", "'\\''")}'`;

const hostArguments = Object.entries(hostEnv).map(
  ([key, value]) => `${key}=${value}`
);

writeFileSync(
  launcher,
  `#!/bin/sh\nprintf '%s\\n' 'Linux executor requested' >> ${quote(launches)}\nexec ${[
    "/usr/bin/env",
    "-i",
    ...hostArguments,
    orb,
    ...guestArgs,
  ]
    .map(quote)
    .join(" ")}\n`,
  { mode: 0o700 }
);

writeFileSync(
  executor,
  [
    'default = "launch-linux"',
    "include_local = false",
    "",
    "[[environments]]",
    'id = "launch-linux"',
    `program = ${JSON.stringify(launcher)}`,
    `cwd = ${JSON.stringify(evidence)}`,
    "initialize_timeout_sec = 30",
    "",
  ].join("\n")
);

try {
  const codex = command(
    docker,
    [
      "run",
      "--rm",
      "--network=none",
      "--read-only",
      "--cap-drop=ALL",
      "--entrypoint",
      "/bin/sh",
      scanResult.image,
      "-ec",
      [
        'p=$(find /scanner/node_modules/.pnpm -type f -path "*/vendor/*/bin/codex"); test -f "$p"',
        'tar -czf - -C "$(dirname "$(dirname "$p")")" bin/codex codex-resources/bwrap',
      ].join("\n"),
    ],
    { encoding: "buffer", maxBuffer: 256 * 1024 * 1024 }
  );

  onGuest(
    [
      "/bin/sh",
      "-ec",
      [
        'umask 022; mkdir -p -- "$1"; test ! -e "$1/bin"',
        'cat > "$1/codex.tar.gz"',
        'printf "%s  %s\\n" "$2" "$1/codex.tar.gz" | sha256sum -c',
        'tar --no-same-owner --no-same-permissions -xzf "$1/codex.tar.gz" -C "$1"',
        'rm -- "$1/codex.tar.gz"',
        "install -d -m 0700 -o deepsec-runner -g deepsec-runner /home/deepsec-runner/.codex",
      ].join("\n"),
      "stage-codex",
      evidence,
      digest(codex),
    ],
    { input: codex }
  );
  const sourceBytes = readFileSync(archive);
  writeFileSync(
    path.join(evidence, "guest-source.log"),
    onGuest(
      [
        "/bin/sh",
        "-ec",
        [
          'umask 022; mkdir -- "$1"',
          'cat > "$1/../guest-source.tar"',
          'printf "%s  %s\\n" "$2" "$1/../guest-source.tar" | sha256sum -c',
          'tar --no-same-owner --no-same-permissions -xf "$1/../guest-source.tar" -C "$1"',
          'chmod -R a+rX -- "$1"',
          'mount --bind "$1" "$1"',
          'mount -o remount,bind,ro,nosuid,nodev,noexec "$1"',
          'findmnt -n -o OPTIONS -T "$1"',
        ].join("\n"),
        "stage-source",
        source,
        digest(sourceBytes),
      ],
      { input: sourceBytes }
    )
  );
  const probe = await verifyExecutor(launcher, guestCodex, source, executor);
  writeFileSync(path.join(evidence, "containment.log"), probe);
  console.log(
    "Verified the remote executor and read-only guest before model access."
  );

  const login = spawnSync(codexCli, ["login", "status"], {
    encoding: "utf-8",
    env: { ...hostEnv, CODEX_HOME: loginHome },
  });

  assert.equal(login.status, 0, "Run codex login on the Mac first.");
  assert.match(
    `${login.stdout}${login.stderr}`,
    /Logged in using ChatGPT/u,
    "The review requires a local ChatGPT subscription login."
  );
  const hostTemp = path.join(evidence, "host-tmp");
  mkdirSync(hostTemp);
  const log = openSync(path.join(evidence, "process.log"), "wx");

  try {
    const result = spawnSync(
      process.execPath,
      [
        cli,
        "process",
        "--project-id",
        "launch",
        "--root",
        source,
        "--concurrency",
        "2",
      ],
      {
        cwd: control,
        env: {
          ...hostEnv,
          HOME: evidence,
          TMPDIR: hostTemp,
          CODEX_HOME: loginHome,
          LAUNCH_DEEPSEC_EXECUTOR: executor,
          LAUNCH_DEEPSEC_PROVIDER_BLOCK: providerBlock,
          DEEPSEC_DATA_ROOT: data,
        },
        stdio: ["ignore", log, log],
      }
    );

    if (result.error) {
      throw result.error;
    }

    assert.equal(
      result.status,
      0,
      "DeepSec stopped. Inspect the private process.log."
    );
  } finally {
    closeSync(log);
  }

  if (fixture) {
    const file = JSON.parse(
      readFileSync(path.join(data, "launch/files/src/env.ts.json"), "utf-8")
    );

    const analysis = file.analysisHistory.at(-1);
    assert.equal(file.status, "analyzed");
    assert.equal(analysis.model, "gpt-6.2-astra");
    assert.equal(analysis.modelConfig.reasoningEffort, "xhigh");
    assert.ok(
      readFileSync(launches, "utf-8").trim().split("\n").length >= 2,
      "The model run did not open the verified Linux executor."
    );
  }

  console.log(
    "DeepSec completed. Review the local evidence and coverage before sharing results."
  );
} finally {
  onGuest([
    "/bin/sh",
    "-ec",
    'if mountpoint -q "$1"; then umount "$1"; fi; rm -rf -- "$2"',
    "cleanup-review",
    source,
    evidence,
  ]);
}
