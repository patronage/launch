import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
/* oxlint-disable vitest/no-import-node-test, vitest/prefer-importing-vitest-globals */
import { describe, it } from "node:test";

import {
  classify,
  dependencyOrder,
  pendingChangesets,
  publicPackages,
} from "./npm-release.mjs";

const entry = (name, version, deps = {}) => ({
  dir: `packages/${name}`,
  pkg: { dependencies: deps, name: `@patronage/${name}`, version },
});

describe("npm release plan", () => {
  it("orders packages after the @patronage packages they use", () => {
    const order = dependencyOrder([
      entry("mcp-payload", "1.0.0", { "@patronage/mcp-core": "workspace:*" }),
      entry("mcp-core", "1.0.0", { "@patronage/access": "workspace:*" }),
      entry("access", "1.0.0", { jose: "1.0.0" }),
    ]).map(({ pkg }) => pkg.name);

    assert.deepEqual(order, [
      "@patronage/access",
      "@patronage/mcp-core",
      "@patronage/mcp-payload",
    ]);
  });

  it("refuses a dependency cycle", () => {
    assert.throws(
      () =>
        dependencyOrder([
          entry("a", "1.0.0", { "@patronage/b": "workspace:*" }),
          entry("b", "1.0.0", { "@patronage/a": "workspace:*" }),
        ]),
      /cycle/u
    );
  });

  it("releases only versions npm lacks, and leaves out packages npm has never seen", () => {
    const { firstPublish, release } = classify(
      [
        entry("access", "0.3.1"),
        entry("logging", "0.3.0"),
        entry("mcp-logs", "0.1.0"),
        entry("unreleased", "0.0.0"),
        entry("pre", "1.0.0-beta.1"),
      ],
      new Map([
        ["@patronage/access", new Set(["0.3.0"])],
        ["@patronage/logging", new Set(["0.3.0"])],
        ["@patronage/mcp-logs", null],
        ["@patronage/unreleased", null],
        ["@patronage/pre", new Set()],
      ])
    );

    assert.deepEqual(
      release.map(({ pkg }) => pkg.name),
      ["@patronage/access"]
    );
    assert.deepEqual(
      firstPublish.map(({ pkg }) => pkg.name),
      ["@patronage/mcp-logs"]
    );
  });

  it("holds back a version whose changesets are still pending", () => {
    const { pending, release } = classify(
      [entry("mcp-payload", "0.3.1"), entry("access", "0.3.2")],
      new Map([
        ["@patronage/mcp-payload", new Set(["0.3.0"])],
        ["@patronage/access", new Set(["0.3.1"])],
      ]),
      new Set(["@patronage/mcp-payload"])
    );

    assert.deepEqual(
      release.map(({ pkg }) => pkg.name),
      ["@patronage/access"]
    );
    assert.deepEqual(
      pending.map(({ pkg }) => pkg.name),
      ["@patronage/mcp-payload"]
    );
  });

  it("reads the packages pending changesets name", async () => {
    const root = mkdtempSync(path.join(tmpdir(), "npm-release-"));

    mkdirSync(path.join(root, ".changeset"));
    writeFileSync(path.join(root, ".changeset", "README.md"), "# Changesets\n");
    writeFileSync(
      path.join(root, ".changeset", "one.md"),
      '---\n"@patronage/mcp-core": minor\n\'@patronage/access\': patch\n---\n\nText: "@patronage/other": no\n'
    );
    writeFileSync(
      path.join(root, ".changeset", "windows.md"),
      '---\r\n"@patronage/logging": patch\r\n---\r\n\r\nWindows line endings.\r\n'
    );
    writeFileSync(
      path.join(root, ".changeset", "flow.md"),
      '---\n{ "@patronage/mcp-wordpress": patch }\n---\n\nOne line.\n'
    );
    writeFileSync(
      path.join(root, ".changeset", "empty.md"),
      "---\n---\n\nNo release needed.\n"
    );

    assert.deepEqual([...(await pendingChangesets(root))].toSorted(), [
      "@patronage/access",
      "@patronage/logging",
      "@patronage/mcp-core",
      "@patronage/mcp-wordpress",
    ]);
  });

  it("finds this repository's public packages", () => {
    const names = publicPackages(process.cwd()).map(({ pkg }) => pkg.name);

    assert.ok(names.includes("@patronage/access"));
    assert.ok(!names.some((name) => name.startsWith("@launch/")));
  });
});
