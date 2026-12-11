import { execSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";

function run(cmd, options = {}) {
  console.log(`> ${cmd}`);
  return execSync(cmd, { stdio: "inherit", ...options });
}

function bumpVersion(current, arg) {
  const match = current.match(/^(\d+)\.(\d+)\.(\d+)$/);
  if (!match) {
    throw new Error(`Current package.json version "${current}" is not valid semver (x.y.z).`);
  }
  const major = Number(match[1]);
  const minor = Number(match[2]);
  const patch = Number(match[3]);

  if (arg === "patch") return `${major}.${minor}.${patch + 1}`;
  if (arg === "minor") return `${major}.${minor + 1}.0`;
  if (arg === "major") return `${major + 1}.0.0`;
  const clean = arg.replace(/^v/i, "");
  if (/^\d+\.\d+\.\d+$/.test(clean)) return clean;
  throw new Error(`Invalid version argument "${arg}". Use patch, minor, major, or x.y.z.`);
}

const arg = process.argv[2] ?? "patch";
const dryRun = process.argv.includes("--dry-run");

// Ensure working tree is clean before bumping & tagging
const dirty = execSync("git status --porcelain", { encoding: "utf8" }).trim();
if (dirty && !dryRun) {
  console.error("Working tree has uncommitted changes. Commit or stash them before running release:");
  console.error(dirty);
  process.exit(1);
}

const pkgPath = path.resolve("package.json");
const pkg = JSON.parse(fs.readFileSync(pkgPath, "utf8"));
const oldVersion = pkg.version;
const nextVersion = bumpVersion(oldVersion, arg);
const tag = `v${nextVersion}`;

console.log(`Preparing release: v${oldVersion} -> ${tag}${dryRun ? " (dry-run)" : ""}`);

// Build & verify tests pass before releasing
run("npm run build");
run("npm test");

if (dryRun) {
  console.log(`Dry run passed. Would bump package.json to ${nextVersion}, push, and create GitHub Release ${tag}.`);
  process.exit(0);
}

pkg.version = nextVersion;
fs.writeFileSync(pkgPath, `${JSON.stringify(pkg, null, 2)}\n`, "utf8");

run("git add package.json");
run(`git commit -m "Release ${tag}"`);
run("git push");
run(`gh release create ${tag} --title "${tag}" --generate-notes`);

console.log(`\nReleased ${tag} successfully! Users will automatically be prompted on next launch.`);
