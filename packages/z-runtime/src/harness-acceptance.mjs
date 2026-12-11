/**
 * Suggest the acceptance command(s) that should prove a task is done, from project markers.
 * Pure filesystem reads; never executes anything.
 */
import fs from "node:fs";
import path from "node:path";

function exists(dir, name) {
  try {
    return fs.existsSync(path.join(dir, name));
  } catch {
    return false;
  }
}

function listDir(dir) {
  try {
    return fs.readdirSync(dir);
  } catch {
    return [];
  }
}

function readJson(file) {
  try {
    return JSON.parse(fs.readFileSync(file, "utf8"));
  } catch {
    return null;
  }
}

function packageManager(dir) {
  if (exists(dir, "pnpm-lock.yaml")) return "pnpm";
  if (exists(dir, "yarn.lock")) return "yarn";
  return "npm";
}

/** @returns {{ id: string, cmd: string, source: string }[]} ordered best-first, empty when nothing is detected */
export function suggestAcceptance(cwd = process.cwd()) {
  const out = [];
  const add = (id, cmd, source) => {
    if (!out.some((s) => s.cmd === cmd)) out.push({ id, cmd, source });
  };

  const pkg = readJson(path.join(cwd, "package.json"));
  const testScript = String(pkg?.scripts?.test || "");
  if (testScript && !/no test specified/i.test(testScript)) {
    const pm = packageManager(cwd);
    add("node-test", pm === "npm" ? "npm test" : `${pm} test`, "package.json scripts.test");
  }

  const entries = listDir(cwd);
  if (entries.some((f) => /\.(sln|slnx)$/i.test(f))) add("dotnet-test", "dotnet test", "solution file");
  else if (entries.some((f) => /\.csproj$/i.test(f))) add("dotnet-test", "dotnet test", "csproj file");

  if (
    exists(cwd, "pytest.ini") ||
    exists(cwd, "tox.ini") ||
    exists(cwd, "pyproject.toml") ||
    exists(cwd, "setup.cfg")
  ) {
    add("pytest", "pytest", "python project markers");
  }
  if (exists(cwd, "Cargo.toml")) add("cargo-test", "cargo test", "Cargo.toml");
  if (exists(cwd, "go.mod")) add("go-test", "go test ./...", "go.mod");
  if (exists(cwd, "pom.xml")) add("mvn-test", "mvn test", "pom.xml");
  if (exists(cwd, "build.gradle") || exists(cwd, "build.gradle.kts")) {
    add("gradle-test", exists(cwd, "gradlew") || exists(cwd, "gradlew.bat") ? "./gradlew test" : "gradle test", "gradle build file");
  }
  return out;
}

/**
 * Compare configured acceptance (.zero-token.json, via cfg.harness.acceptance) with detected suggestions.
 * `configured` entries win; suggestions are only offered when nothing is configured.
 */
export function describeAcceptance(cwd, cfg = {}) {
  const configured = (Array.isArray(cfg?.harness?.acceptance) ? cfg.harness.acceptance : [])
    .map((a) => (typeof a === "string" ? { id: a, cmd: a } : a))
    .filter((a) => a && a.cmd);
  if (configured.length) return { configured, suggestions: [] };
  return { configured: [], suggestions: suggestAcceptance(cwd) };
}
