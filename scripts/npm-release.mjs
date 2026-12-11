/* oxlint-disable no-await-in-loop -- releases run one package at a time, in order. */
// The npm release for `.github/workflows/npm-publish.yml`: finds every public
// `@patronage/*` package whose version on main is not on npm yet, packs them
// in dependency order (`plan`), publishes the packed tarballs (`publish`), and
// pushes each `<package>@<version>` tag once npm serves it (`tag`).
//
// A package npm has never seen is left out: npm binds a Trusted Publisher only
// to a package that exists, so its first version is published by hand.
import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { mkdirSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import { setTimeout } from "node:timers/promises";
import { pathToFileURL } from "node:url";

const REGISTRY = "https://registry.npmjs.org";
const STABLE = /^(?:0|[1-9]\d*)(?:\.(?:0|[1-9]\d*)){2}$/u;

/** The public `@patronage/*` packages under `packages/`. */
export const publicPackages = (root) =>
  readdirSync(path.join(root, "packages"), { withFileTypes: true })
    .filter((entry) => entry.isDirectory())
    .map((entry) => {
      const dir = path.join("packages", entry.name);

      const pkg = JSON.parse(
        readFileSync(path.join(root, dir, "package.json"), "utf-8")
      );

      return { dir, pkg };
    })
    .filter(
      ({ pkg }) =>
        pkg.name?.startsWith("@patronage/") &&
        !pkg.private &&
        pkg.publishConfig?.access === "public"
    );

const patronageDeps = (pkg) =>
  Object.keys({ ...pkg.dependencies, ...pkg.peerDependencies }).filter((name) =>
    name.startsWith("@patronage/")
  );

/** Orders packages so each comes after the `@patronage/*` packages it uses. */
export const dependencyOrder = (packages) => {
  const byName = new Map(packages.map((entry) => [entry.pkg.name, entry]));
  const ordered = [];
  const state = new Map();

  const visit = (entry) => {
    const seen = state.get(entry.pkg.name);

    if (seen === "done") {
      return;
    }

    if (seen === "visiting") {
      throw new Error(`Dependency cycle through ${entry.pkg.name}`);
    }

    state.set(entry.pkg.name, "visiting");

    for (const name of patronageDeps(entry.pkg)) {
      const dep = byName.get(name);

      if (dep) {
        visit(dep);
      }
    }

    state.set(entry.pkg.name, "done");
    ordered.push(entry);
  };

  for (const entry of packages.toSorted((a, b) =>
    a.pkg.name.localeCompare(b.pkg.name)
  )) {
    visit(entry);
  }

  return ordered;
};

/**
 * The package names the pending changesets in `.changeset/` would bump, read
 * with Changesets' own parser. Imported here, not at the top, because the
 * publish and tag jobs run this script without installing dependencies.
 */
export const pendingChangesets = async (root) => {
  const { default: parseChangeset } = await import("@changesets/parse");
  const dir = path.join(root, ".changeset");
  const names = new Set();

  for (const file of readdirSync(dir)) {
    if (!file.endsWith(".md") || file === "README.md") {
      continue;
    }

    const { releases } = parseChangeset(
      readFileSync(path.join(dir, file), "utf-8")
    );

    for (const { name } of releases) {
      names.add(name);
    }
  }

  return names;
};

/**
 * Splits packages by what npm already has: `release` (a new version of a
 * package npm knows), `firstPublish` (npm has never seen it), `pending` (a
 * version npm lacks that still has changesets waiting, so main's code no
 * longer matches it) and the rest, which are already published.
 */
export const classify = (packages, npmVersions, pending = new Set()) => {
  const release = [];
  const firstPublish = [];
  const held = [];

  for (const entry of packages) {
    const versions = npmVersions.get(entry.pkg.name);

    if (!STABLE.test(entry.pkg.version) || entry.pkg.version === "0.0.0") {
      continue;
    }

    if (versions === null) {
      firstPublish.push(entry);
    } else if (versions.has(entry.pkg.version)) {
      continue;
    } else if (pending.has(entry.pkg.name)) {
      held.push(entry);
    } else {
      release.push(entry);
    }
  }

  return { firstPublish, pending: held, release: dependencyOrder(release) };
};

/** The versions npm has for a package, or null when npm has never seen it. */
const fetchNpmVersions = async (name) => {
  const response = await fetch(`${REGISTRY}/${encodeURIComponent(name)}`, {
    headers: { accept: "application/vnd.npm.install-v1+json" },
    signal: AbortSignal.timeout(15_000),
  });

  if (response.status === 404) {
    return null;
  }

  if (!response.ok) {
    throw new Error(`npm answered ${response.status} for ${name}`);
  }

  const body = await response.json();

  return new Set(Object.keys(body.versions ?? {}));
};

const isOnNpm = async (name, version) => {
  const versions = await fetchNpmVersions(name);

  return versions?.has(version) ?? false;
};

const sha256 = (file) =>
  createHash("sha256").update(readFileSync(file)).digest("hex");

const plan = async (root, outDir) => {
  const packages = publicPackages(root);
  const npmVersions = new Map();

  for (const { pkg } of packages) {
    npmVersions.set(pkg.name, await fetchNpmVersions(pkg.name));
  }

  const { firstPublish, pending, release } = classify(
    packages,
    npmVersions,
    await pendingChangesets(root)
  );

  const batch = new Map(release.map(({ pkg }) => [pkg.name, pkg.version]));
  const entries = [];

  mkdirSync(outDir, { recursive: true });

  for (const { dir, pkg } of release) {
    const file = `${pkg.name.replace("@patronage/", "")}-${pkg.version}.tgz`;
    const tarball = path.join(outDir, file);

    execFileSync("pnpm", ["--dir", dir, "pack", "--out", tarball], {
      cwd: root,
      stdio: "inherit",
    });

    const packed = JSON.parse(
      execFileSync("tar", ["-xOzf", tarball, "package/package.json"], {
        encoding: "utf-8",
      })
    );

    for (const [name, version] of Object.entries(packed.dependencies ?? {})) {
      if (
        name.startsWith("@patronage/") &&
        batch.get(name) !== version &&
        !(await isOnNpm(name, version))
      ) {
        throw new Error(
          `${pkg.name}@${pkg.version} needs ${name}@${version}, which is neither on npm nor in this release`
        );
      }
    }

    execFileSync(
      "npm",
      [
        "publish",
        tarball,
        "--dry-run",
        "--ignore-scripts",
        "--access",
        "public",
        `--registry=${REGISTRY}/`,
      ],
      { stdio: "inherit" }
    );

    entries.push({
      file,
      name: pkg.name,
      sha256: sha256(tarball),
      version: pkg.version,
    });
  }

  writeFileSync(
    path.join(outDir, "manifest.json"),
    `${JSON.stringify(entries, null, 2)}\n`
  );

  const lines =
    entries.length > 0
      ? [
          "## npm release",
          "",
          "Approving the `npm-release` environment publishes, in this order:",
          "",
          ...entries.map(({ name, version }) => `- \`${name}@${version}\``),
        ]
      : ["## npm release", "", "Nothing to publish."];

  if (firstPublish.length > 0) {
    lines.push(
      "",
      "Left out, because npm has never seen them (publish their first version by hand):",
      "",
      ...firstPublish.map(({ pkg }) => `- \`${pkg.name}@${pkg.version}\``)
    );
  }

  if (pending.length > 0) {
    lines.push(
      "",
      "Held back, because changesets for them are still pending, so main no longer matches that version (run `pnpm changeset version` first):",
      "",
      ...pending.map(({ pkg }) => `- \`${pkg.name}@${pkg.version}\``)
    );
  }

  const summary = `${lines.join("\n")}\n`;
  process.stdout.write(summary);

  if (process.env.GITHUB_STEP_SUMMARY) {
    writeFileSync(process.env.GITHUB_STEP_SUMMARY, summary, { flag: "a" });
  }

  if (process.env.GITHUB_OUTPUT) {
    writeFileSync(process.env.GITHUB_OUTPUT, `count=${entries.length}\n`, {
      flag: "a",
    });
  }
};

const readManifest = (dir) =>
  JSON.parse(readFileSync(path.join(dir, "manifest.json"), "utf-8"));

const publish = async (dir) => {
  for (const { file, name, sha256: digest, version } of readManifest(dir)) {
    const tarball = path.join(dir, file);

    if (sha256(tarball) !== digest) {
      throw new Error(`${file} does not match the verified build`);
    }

    if (await isOnNpm(name, version)) {
      console.log(`${name}@${version} is already on npm`);
      continue;
    }

    execFileSync(
      "npm",
      [
        "publish",
        tarball,
        "--ignore-scripts",
        "--access",
        "public",
        `--registry=${REGISTRY}/`,
      ],
      { stdio: "inherit" }
    );
  }
};

const sleep = (ms) => setTimeout(ms);

/**
 * Polls npm for up to ten minutes and returns the `name@version`s it serves.
 * npm can take minutes to list a version it accepted, so a single check
 * would miss one that did publish.
 */
const servedByNpm = async (entries) => {
  const served = new Set();

  for (let attempt = 0; attempt < 40; attempt += 1) {
    for (const { name, version } of entries) {
      if (!served.has(`${name}@${version}`) && (await isOnNpm(name, version))) {
        served.add(`${name}@${version}`);
      }
    }

    if (served.size === entries.length) {
      break;
    }

    await sleep(15_000);
  }

  return served;
};

const git = (...args) => execFileSync("git", args, { stdio: "inherit" });

/**
 * Pushes the annotated tag `<name>@<version>` for each released version once
 * npm serves it. Runs in its own job, so the job that can publish to npm
 * cannot write to the repository.
 */
const tag = async (dir) => {
  const sha = process.env.GITHUB_SHA;
  const entries = readManifest(dir);
  // Waits for every version, even after a failed publish job, because npm
  // may have accepted some of them before it failed.
  const served = await servedByNpm(entries);
  const missing = [];

  for (const { name, version } of entries) {
    const tagName = `${name}@${version}`;

    if (!served.has(tagName)) {
      console.log(`${tagName} is not on npm; not tagging it`);
      missing.push(tagName);
      continue;
    }

    const remote = execFileSync(
      "git",
      ["ls-remote", "origin", `refs/tags/${tagName}^{}`],
      { encoding: "utf-8" }
    ).trim();

    if (remote) {
      if (remote.split(/\s/u)[0] !== sha) {
        throw new Error(`${tagName} already points at another commit`);
      }

      console.log(`${tagName} is already tagged`);
      continue;
    }

    git("tag", "-a", tagName, "-m", tagName, sha);
    git("push", "origin", `refs/tags/${tagName}`);
  }

  if (missing.length > 0) {
    throw new Error(`Not on npm, so not tagged: ${missing.join(", ")}`);
  }
};

if (import.meta.url === pathToFileURL(process.argv[1] ?? "").href) {
  const [command, dir] = process.argv.slice(2);

  if (command === "plan" && dir) {
    await plan(process.cwd(), dir);
  } else if (command === "publish" && dir) {
    await publish(dir);
  } else if (command === "tag" && dir) {
    await tag(dir);
  } else {
    console.error(
      "Usage: node scripts/npm-release.mjs <plan|publish|tag> <dir>"
    );
    process.exit(1);
  }
}
