import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { once } from "node:events";
import { createInterface } from "node:readline";
import { pathToFileURL } from "node:url";

// Use Codex's stdio protocol to test the actual executor and nested sandbox.
export const verifyExecutor = async (launcher, codex, source, sentinel) => {
  const child = spawn(launcher, [], { stdio: ["pipe", "pipe", "inherit"] });
  const closed = once(child, "close");
  const lines = createInterface({ input: child.stdout });
  const responses = lines[Symbol.asyncIterator]();
  const timer = setTimeout(() => child.kill("SIGKILL"), 30_000);
  const send = (request) => child.stdin.write(`${JSON.stringify(request)}\n`);

  const receive = async () => {
    const result = await responses.next();
    assert.equal(
      result.done,
      false,
      "The executor closed before the probe passed."
    );
    const message = JSON.parse(result.value);
    assert.equal(message.error, undefined);

    return message;
  };

  try {
    send({
      id: 1,
      method: "initialize",
      params: { clientName: "launch-deepsec-probe" },
    });
    const initialized = await receive();
    const { environmentInfo } = initialized.result;
    assert.equal(environmentInfo.platformOs, "linux");
    assert.equal(environmentInfo.userHomeDir, "file:///home/deepsec-runner");
    send({ method: "initialized", params: {} });
    send({
      id: 2,
      method: "process/start",
      params: {
        processId: "launch-deepsec-probe",
        argv: [
          codex,
          "sandbox",
          "--",
          "/bin/sh",
          "-eu",
          "-c",
          [
            'test "$(id -un)" = deepsec-runner',
            'test "$(id -G)" = "$(id -g)"',
            'grep -q "^CapEff:[[:space:]]*0000000000000000$" /proc/self/status',
            'grep -q "^NoNewPrivs:[[:space:]]*1$" /proc/self/status',
            'test "$(wc -l < /proc/net/dev)" -le 3',
            'test "$(wc -l < /proc/net/route)" -eq 1',
            "test ! -e /mnt/mac",
            "test ! -e /var/run/docker.sock",
            "test ! -e /home/deepsec-runner/.codex/auth.json",
            'test ! -e "$1"',
            'test -r "$2"',
            "options=$(findmnt -n -o OPTIONS -T .)",
            'for flag in ro nosuid nodev noexec; do case ",$options," in *,"$flag",*) ;; *) exit 1 ;; esac; done',
            "if touch .deepsec-write-probe 2>/dev/null; then exit 1; fi",
            'printf "verified-local-executor\\n"',
          ].join("\n"),
          "verify-executor",
          sentinel,
          "package.json",
        ],
        cwd: pathToFileURL(source).href,
        env: { HOME: "/home/deepsec-runner", PATH: "/usr/bin:/bin" },
        tty: false,
        pipeStdin: false,
        arg0: null,
      },
    });
    let output = "";

    for await (const line of { [Symbol.asyncIterator]: () => responses }) {
      const event = JSON.parse(line);
      assert.equal(event.error, undefined);

      if (event.method === "process/output") {
        output += Buffer.from(event.params.chunk, "base64").toString();
      }

      if (event.method === "process/exited") {
        assert.equal(event.params.exitCode, 0, output);
        assert.match(output, /verified-local-executor/u);

        return output;
      }
    }

    throw new Error("The executor probe did not exit.");
  } finally {
    lines.close();
    child.stdin.end();
    await closed;
    clearTimeout(timer);
  }
};
