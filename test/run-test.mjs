#!/usr/bin/env node
// Generic runner tests: ecosystem detection, command planning, and log
// compaction for the formats that matter (tsc, rustc, go, pytest, npm, maven).

import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { spawnSync } from "node:child_process";
import { pathToFileURL } from "node:url";
import { detectEcosystem, planAction, compactCommandLog, runAction } from "../plugins/z-token/scripts/lib/run.mjs";
import { compactTestLog, parseSourceLocations, enrichFailureContext, buildSymbolContextForShell } from "../plugins/z-token/scripts/lib/test-runner.mjs";
import { resolveFailureWorkspaceRoot } from "../plugins/z-token/scripts/lib/build.mjs";
import { compactStreamOutput } from "../plugins/z-token/scripts/lib/sampler.mjs";

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "zero-token-run-"));
function mk(name, files) {
  const dir = path.join(tmp, name);
  fs.mkdirSync(dir, { recursive: true });
  for (const [f, content] of Object.entries(files)) {
    fs.mkdirSync(path.dirname(path.join(dir, f)), { recursive: true });
    fs.writeFileSync(path.join(dir, f), content);
  }
  return dir;
}

const dirs = {
  node: mk("node", { "package.json": "{}", "package-lock.json": "{}" }),
  yarn: mk("yarn", { "package.json": "{}", "yarn.lock": "" }),
  pnpm: mk("pnpm", { "package.json": "{}", "pnpm-lock.yaml": "" }),
  cargo: mk("cargo", { "Cargo.toml": "[package]" }),
  go: mk("go", { "go.mod": "module x" }),
  maven: mk("maven", { "pom.xml": "<project/>" }),
  gradle: mk("gradle", { "build.gradle": "", "gradlew.bat": "", "gradlew": "" }),
  make: mk("make", { Makefile: "build:\n\t@echo build\ntest:\n\t@echo test\n" }),
  python: mk("python", { "pyproject.toml": "" }),
  dotnet: mk("dotnet", { "App.sln": "" }),
  empty: mk("empty", {}),
};

let failures = 0;
function check(name, cond, detail = "") {
  if (cond) console.log(`  ok   ${name}`);
  else {
    failures++;
    console.log(`  FAIL ${name}${detail ? ` — ${detail}` : ""}`);
  }
}

console.log("detection");
const expected = { node: "node", yarn: "node", pnpm: "node", cargo: "cargo", go: "go", maven: "maven", gradle: "gradle", make: "make", python: "python", dotnet: "dotnet" };
for (const [name, eco] of Object.entries(expected)) {
  check(`${name} manifest`, detectEcosystem(dirs[name]) === eco, String(detectEcosystem(dirs[name])));
}
check("empty directory returns null", detectEcosystem(dirs.empty) === null);

console.log("planning");
const label = (dir, action = "build") => planAction({ project: dir, action }).label || "";
check("npm is chosen without other lockfiles", /^npm run build/.test(label(dirs.node)), label(dirs.node));
check("yarn lock selects yarn", /^yarn run build/.test(label(dirs.yarn)), label(dirs.yarn));
check("pnpm lock selects pnpm", /^pnpm run build/.test(label(dirs.pnpm)), label(dirs.pnpm));
check("cargo build", /^cargo build/.test(label(dirs.cargo)), label(dirs.cargo));
check("go build", /^go build/.test(label(dirs.go)), label(dirs.go));
check("maven skips tests for build", /^maven build/.test(label(dirs.maven)), label(dirs.maven));
check("gradle wrapper is used", /^gradle build/.test(label(dirs.gradle)), label(dirs.gradle));
check("make uses an existing target", planAction({ project: dirs.make, action: "test" }).args?.[0] === "test");
check("make missing target is reported", planAction({ project: dirs.make, action: "lint" }).unsupported === true);
check("pytest for python test", /^pytest/.test(label(dirs.python, "test")), label(dirs.python, "test"));
check("dotnet defers to the build tool", /use the build tool/.test(planAction({ project: dirs.dotnet }).message || ""));
const dotnetTestPlan = planAction({ project: dirs.dotnet, action: "test" });
check("dotnet test plan avoids TDZ and python fallthrough", dotnetTestPlan.ecosystem === "dotnet" && dotnetTestPlan.exe === "dotnet" && dotnetTestPlan.label === "dotnet test" && dotnetTestPlan.args?.includes("test"), JSON.stringify(dotnetTestPlan));
const dotnetFiltered = planAction({ project: dirs.dotnet, action: "test", filter: "FullyQualifiedName~Order" });
check("dotnet test filter forwarded", dotnetFiltered.args?.includes("--filter") && dotnetFiltered.args?.includes("FullyQualifiedName~Order"), JSON.stringify(dotnetFiltered));
check("unknown project is reported", /no supported project/.test(planAction({ project: dirs.empty }).error || ""));
check("invalid action is reported", /action must be/.test(planAction({ project: dirs.node, action: "deploy" }).error || ""));

const dry = runAction({ project: dirs.node, action: "test", dryRun: true }).text;
check("dryRun never executes", /would run:/.test(dry) && /npm|yarn|pnpm/.test(dry), dry);
check("dryRun includes the action", /test/.test(dry), dry);

console.log("compaction");
const tsc = compactCommandLog([
  "src/a.ts(1,2): error TS1234: Bad",
  "src/a.ts(1,2): error TS1234: Bad",
  "src/b.ts(3,4): error TS5678: Worse",
  "src/c.ts(5,6): warning TS9999: Hmm",
  "Found 2 errors.",
].join("\n"));
check("tsc errors counted with dedupe", /^errors: 3/.test(tsc) && /x2 .*TS1234/.test(tsc), tsc.split("\n")[0]);
check("tsc summary kept", /Found 2 errors/.test(tsc));

const rust = compactCommandLog(["error[E0308]: mismatched types", "warning: unused variable: `x`", "error: aborting due to 1 previous error"].join("\n"));
check("rustc error codes detected", /errors: 2/.test(rust), rust.split("\n")[0]);
check("rustc warning detected", /warning: unused variable/.test(rust));

const go = compactCommandLog(["./main.go:10:5: undefined: x", "FAIL\tpkg [build failed]"].join("\n"));
check("go diagnostics detected", /errors: 2/.test(go), go.split("\n")[0]);

const py = compactCommandLog([
  "FAILED tests/test_a.py::test_x - assert 1 == 2",
  "E   assert 1 == 2",
  "ModuleNotFoundError: No module named 'foo'",
  "1 failed, 2 passed in 0.10s",
].join("\n"));
check("pytest failures detected", /errors: 3/.test(py), py.split("\n")[0]);
check("pytest summary kept", /1 failed, 2 passed/.test(py));

const npm = compactCommandLog(["npm ERR! code ELIFECYCLE", "npm ERR! errno 1"].join("\n"));
check("npm errors detected", /errors: 2/.test(npm), npm.split("\n")[0]);

const mvn = compactCommandLog(["[ERROR] /src/A.java:[10,5] cannot find symbol", "[WARNING] deprecated api"].join("\n"));
check("maven errors and warnings split", /errors: 1 \| warnings: 1/.test(mvn), mvn.split("\n")[0]);

const gradle = compactCommandLog(["> Task :compileJava FAILED", "* What went wrong:"].join("\n"));
check("gradle failed task detected", /errors: 1/.test(gradle), gradle.split("\n")[0]);

const clean = compactCommandLog(["All tests passed", "0 errors, 0 warnings"].join("\n"));
check("clean output has no ERRORS block", !/ERRORS/.test(clean), clean);

console.log("test log compaction");
const dotnetPass = compactTestLog("Passed!  - Failed:     0, Passed:    12, Skipped:     1, Total:    13, Duration: 350 ms");
check("dotnet pass parsed", dotnetPass.passed === true && dotnetPass.totalPassed === 12 && dotnetPass.totalSkipped === 1, dotnetPass.text);

const jestFail = compactTestLog([
  "  ● Math › adds numbers",
  "    Expected: 4",
  "    Received: 5",
  "Tests:       1 failed, 3 passed, 4 total",
].join("\n"));
check("jest fail parsed", jestFail.passed === false && jestFail.totalFailed === 1 && jestFail.totalPassed === 3 && /Math › adds numbers/.test(jestFail.text), jestFail.text);

const nodeSpecPass = compactTestLog([
  "✔ sums correctly (1.2ms)",
  "ℹ tests 5",
  "ℹ pass 5",
  "ℹ fail 0",
  "ℹ skipped 1",
  "ℹ duration_ms 42.5",
].join("\n"));
check("node:test spec pass parsed", nodeSpecPass.passed === true && nodeSpecPass.totalPassed === 5 && nodeSpecPass.totalSkipped === 1 && /42.5 ms/.test(nodeSpecPass.text), nodeSpecPass.text);

const nodeSpecFail = compactTestLog([
  "✖ fails gracefully (2.1ms)",
  "  AssertionError [ERR_ASSERTION]: 1 === 2",
  "  at TestContext.<anonymous> (file:///test.mjs:10:10)",
  "ℹ tests 3",
  "ℹ pass 2",
  "ℹ fail 1",
  "ℹ duration_ms 18.0",
  "✖ failing tests:",
  "✖ fails gracefully (2.1ms)",
  "  operator: 'strictEqual'",
].join("\n"));
check("node:test spec fail deduped", nodeSpecFail.passed === false && nodeSpecFail.totalFailed === 1 && nodeSpecFail.totalPassed === 2 && nodeSpecFail.failures.length === 1 && /operator: 'strictEqual'/.test(nodeSpecFail.text), nodeSpecFail.text);

const nodeTapFail = compactTestLog([
  "TAP version 13",
  "ok 1 - works",
  "not ok 2 - broken case",
  "  error: 'boom'",
  "# pass 1",
  "# fail 1",
].join("\n"));
check("node:test TAP fail parsed", nodeTapFail.passed === false && nodeTapFail.totalFailed === 1 && nodeTapFail.totalPassed === 1 && /broken case/.test(nodeTapFail.text), nodeTapFail.text);

const vitestPass = compactTestLog("\x1b[32mTests  \x1b[32m4 passed\x1b[39m | 1 skipped (5)\x1b[39m\nDuration  120ms");
check("vitest ANSI pass parsed", vitestPass.passed === true && vitestPass.totalPassed === 4 && vitestPass.totalSkipped === 1 && /120ms/.test(vitestPass.text), vitestPass.text);

const vitestFail = compactTestLog([
  "\x1b[31m FAIL \x1b[39m src/a.test.ts > suite > explodes",
  "AssertionError: expected 1 to be 2",
  "Tests  1 failed | 2 passed (3)",
  "Duration  210ms",
].join("\n"));
check("vitest fail parsed", vitestFail.passed === false && vitestFail.totalFailed === 1 && vitestFail.totalPassed === 2 && /src\/a\.test\.ts > suite > explodes/.test(vitestFail.text), vitestFail.text);

const pytestPass = compactTestLog("================== 8 passed, 2 skipped in 0.45s ==================");
check("pytest pass parsed", pytestPass.passed === true && pytestPass.totalPassed === 8 && pytestPass.totalSkipped === 2 && /0.45s/.test(pytestPass.text), pytestPass.text);

const pytestFail = compactTestLog([
  "_____________ test_calc _____________",
  ">       assert 1 == 2",
  "E       assert 1 == 2",
  "=== short test summary info ===",
  "FAILED tests/test_math.py::test_calc - AssertionError: assert 1 == 2",
  "1 failed, 5 passed, 1 error in 0.72s",
].join("\n"));
check("pytest fail merged and counts errors", pytestFail.passed === false && pytestFail.totalFailed === 2 && pytestFail.totalPassed === 5 && pytestFail.failures.length === 1 && /tests\/test_math\.py::test_calc/.test(pytestFail.text), pytestFail.text);

const goPass = compactTestLog([
  "ok  \texample.com/pkg/a\t0.123s",
  "ok  \texample.com/pkg/b\t(cached)",
].join("\n"));
check("go test non-verbose pass parsed", goPass.passed === true && goPass.totalPassed === 2, goPass.text);

const goFail = compactTestLog([
  "--- PASS: TestOk (0.00s)",
  "--- FAIL: TestCalc (0.01s)",
  "    calc_test.go:14: expected 3, got 4",
  "FAIL",
  "FAIL\texample.com/pkg/calc\t0.020s",
].join("\n"));
check("go test verbose fail parsed", goFail.passed === false && goFail.totalFailed === 1 && goFail.totalPassed === 1 && /calc_test\.go:14/.test(goFail.text), goFail.text);

const cargoPass = compactTestLog([
  "test result: ok. 4 passed; 0 failed; 1 ignored; 0 measured; 0 filtered out",
  "test result: ok. 6 passed; 0 failed; 0 ignored; 0 measured; 0 filtered out",
].join("\n"));
check("cargo test multi-binary pass summed", cargoPass.passed === true && cargoPass.totalPassed === 10 && cargoPass.totalSkipped === 1, cargoPass.text);

const cargoFail = compactTestLog([
  "failures:",
  "---- tests::it_works stdout ----",
  "thread 'tests::it_works' panicked at 'assertion failed: `(left == right)`', src/lib.rs:9:9",
  "failures:",
  "    tests::it_works",
  "test result: FAILED. 3 passed; 1 failed; 0 ignored; 0 measured; 0 filtered out",
].join("\n"));
check("cargo test fail parsed", cargoFail.passed === false && cargoFail.totalFailed === 1 && cargoFail.totalPassed === 3 && /tests::it_works/.test(cargoFail.text) && /panicked/.test(cargoFail.text), cargoFail.text);

const exitGuard = compactTestLog("SyntaxError: unexpected token", { exitCode: 1 });
check("non-zero exit blocks false pass", exitGuard.passed === false && !/ALL TESTS PASSED/.test(exitGuard.text) && /SyntaxError/.test(exitGuard.text), exitGuard.text);

console.log("streaming output sampler");
const bigNoise = Array.from({ length: 100 }, (_, i) => `log line ${i}: normal background worker tick`);
bigNoise[50] = "CRITICAL: Exception in background thread at App.Worker:42";
const sampled = compactStreamOutput(bigNoise.join("\n"), { maxHead: 5, maxTail: 5 });
check("streaming sampler folds noise", /Folded \d+ lines of repetitive stdout noise/.test(sampled));
check("streaming sampler preserves critical error", /Exception in background thread/.test(sampled));
check("streaming sampler keeps head", /log line 0/.test(sampled));
check("streaming sampler keeps tail", /log line 99/.test(sampled));

console.log("SWElsp failure location parsing & symbol context");
const fcWs = mk("fc", {
  "src/Order.cs": [
    "namespace Demo {",
    "  public class Order {",
    "    public int Save(int id) {",
    "      if (id <= 0) throw new ArgumentException();",
    "      return id;",
    "    }",
    "  }",
    "}",
  ].join("\n"),
  "tests/test_calc.py": [
    "def test_add():",
    "    assert 1 + 1 == 3",
    "    return True",
  ].join("\n"),
  "src/app.mjs": [
    "export function runCalc(x) {",
    "  return x / 0;",
    "}",
  ].join("\n"),
  "src/main.go": "package main\nfunc calc() int {\n  return 1\n}\n",
  "src/lib.rs": "fn it_works() {\n  assert_eq!(1, 2);\n}\n",
});
const multiStack = [
  "\x1b[31msrc/Order.cs(4,20): error CS0103: boom\x1b[0m",
  "   at Demo.Order.Save(Int32 id) in src/Order.cs:line 4",
  '  File "tests/test_calc.py", line 2, in test_add',
  `    at runCalc (file:///${path.join(fcWs, "src/app.mjs").replace(/\\/g, "/")}:2:3)`,
  "src/main.go:3:3: expected 1",
  "thread 'tests::it_works' panicked at 'assert failed', src/lib.rs:2:3",
  "    at node_modules/fake/index.js:10:1",
  "    at /outside/workspace/foo.js:5:1",
].join("\n");
const locs = parseSourceLocations(multiStack, { workspaceRoot: fcWs });
check("parses ANSI .NET error", locs.some((l) => l.file === "src/Order.cs" && l.line === 4 && l.role === "error"), JSON.stringify(locs));
check("dedupes repeated .NET frame", locs.filter((l) => l.file === "src/Order.cs" && l.line === 4).length === 1, JSON.stringify(locs));
check("parses pytest frame", locs.some((l) => l.file === "tests/test_calc.py" && l.line === 2), JSON.stringify(locs));
check("parses file:/// node frame", locs.some((l) => l.file === "src/app.mjs" && l.line === 2), JSON.stringify(locs));
check("parses go location", locs.some((l) => l.file === "src/main.go" && l.line === 3), JSON.stringify(locs));
check("parses rust panic location", locs.some((l) => l.file === "src/lib.rs" && l.line === 2), JSON.stringify(locs));
check("ignores node_modules and outside workspace", !locs.some((l) => /node_modules|outside/.test(l.file)), JSON.stringify(locs));

const fcAddr = enrichFailureContext(multiStack, { workspaceRoot: fcWs, includeSnippets: false, maxSnippets: 3 });
check("enrichFailureContext resolves enclosing symbol", fcAddr.matches.some((m) => m.address === "src/Order.cs:4::Save"), JSON.stringify(fcAddr.matches));
check("includeSnippets false omits snippets", fcAddr.matches.every((m) => m.snippet === undefined));

const fcSnip = enrichFailureContext(multiStack, { workspaceRoot: fcWs, includeSnippets: true, maxSnippets: 2, maxLinesPerSnippet: 2, maxTotalBytes: 80 });
check("snippet byte and count caps enforced", fcSnip.matches.filter((m) => m.snippet).length <= 2 && fcSnip.matches.reduce((n, m) => n + Buffer.byteLength(m.snippet || ""), 0) <= 80, JSON.stringify(fcSnip.matches));

const hookOff = buildSymbolContextForShell({ command: "rg needle", output: "src/Order.cs:4: boom", workspaceRoot: fcWs, cfg: { hooks: { postToolSymbolContext: false } } });
check("postToolSymbolContext default off returns null", hookOff === null);
const hookOn = buildSymbolContextForShell({ command: "rg needle", output: "src/Order.cs:4: boom", workspaceRoot: fcWs, cfg: { hooks: { postToolSymbolContext: true, maxLocations: 8, maxContextBytes: 2048, maxLatencyMs: 50 } } });
check("postToolSymbolContext emits compact mapping", typeof hookOn === "string" && hookOn.includes("src/Order.cs:4 -> Save"), String(hookOn));
const hookPass = buildSymbolContextForShell({ command: "npm test", output: "src/Order.cs:4: ok\nAll tests passed", workspaceRoot: fcWs, cfg: { hooks: { postToolSymbolContext: true, maxLocations: 8, maxContextBytes: 2048, maxLatencyMs: 50 } }, exitCode: 0 });
check("postToolSymbolContext skips successful test command", hookPass === null);
const hookCap = buildSymbolContextForShell({ command: "rg needle", output: "src/Order.cs:4: x\n".repeat(10), workspaceRoot: fcWs, cfg: { hooks: { postToolSymbolContext: true, maxLocations: 1, maxContextBytes: 64, maxLatencyMs: 50 } } });
check("postToolSymbolContext respects byte cap", hookCap === null || Buffer.byteLength(hookCap) <= 64);

// Regression: 60 KB minified line must finish well inside hook budget
const longLine = "a".repeat(60000) + " foo";
const tStart = Date.now();
buildSymbolContextForShell({ command: "rg foo", output: longLine, workspaceRoot: fcWs, cfg: { hooks: { postToolSymbolContext: true, maxLocations: 8, maxContextBytes: 2048, maxLatencyMs: 10 } } });
const longElapsed = Date.now() - tStart;
check("60 KB line does not stall postToolSymbolContext", longElapsed < 100, `took ${longElapsed}ms`);

// Regression: workspace path containing spaces + file:// %20 + rejecting outside sibling with spaces
const spaceWs = mk("My App", {
  "src/Order.cs": "namespace Demo {\n  public class Order {\n    public void Save() {\n      boom();\n    }\n  }\n}\n",
  "src/app.mjs": "export function run() {\n  return 1;\n}\n",
});
const otherSpaceWs = mk("My Other", { "src/Order.cs": "class Other {}\n" });
const spaceOut = [
  `${path.join(spaceWs, "src", "Order.cs")}(4,20): error CS0103: boom`,
  `    at run (${pathToFileURL(path.join(spaceWs, "src", "app.mjs")).href}:2:3)`,
  `${path.join(otherSpaceWs, "src", "Order.cs")}(4,20): error CS0103: other`,
].join("\n");
const spaceLocs = parseSourceLocations(spaceOut, { workspaceRoot: spaceWs });
check("parses absolute path with spaces", spaceLocs.some((l) => l.file === "src/Order.cs" && l.line === 4), JSON.stringify(spaceLocs));
check("parses file:// URL with %20", spaceLocs.some((l) => l.file === "src/app.mjs" && l.line === 2), JSON.stringify(spaceLocs));
check("rejects outside sibling path with spaces", spaceLocs.length === 2, JSON.stringify(spaceLocs));
const spaceFc = enrichFailureContext(spaceOut, { workspaceRoot: spaceWs, includeSnippets: false });
check("enrichFailureContext resolves symbol for path with spaces", spaceFc.matches.some((m) => m.address === "src/Order.cs:4::Save"), JSON.stringify(spaceFc.matches));

// Regression: tsc error format file.ts(line,col)
const tscLocs = parseSourceLocations("src/a.ts(2,10): error TS2304: Cannot find name 'x'.", { workspaceRoot: fcWs });
check("parses tsc error location", tscLocs.some((l) => l.file === "src/a.ts" && l.line === 2 && l.column === 10 && l.framework === "tsc"), JSON.stringify(tscLocs));

// Regression: resolveFailureWorkspaceRoot resolves .sln / .git root for sibling project errors
const slnDir = mk("sln-root", {
  "App.sln": "",
  "App/App.csproj": "<Project Sdk=\"Microsoft.NET.Sdk\"></Project>",
  "Core/A.cs": "namespace Core {\n  public class A {\n    public void Run() {\n      bad();\n    }\n  }\n}\n",
});
const resolvedSlnRoot = resolveFailureWorkspaceRoot(path.join(slnDir, "App", "App.csproj"));
check("resolveFailureWorkspaceRoot walks up to .sln root", path.resolve(resolvedSlnRoot) === path.resolve(slnDir), `got ${resolvedSlnRoot}`);
const siblingFc = enrichFailureContext(`${path.join(slnDir, "Core", "A.cs")}(4,7): error CS0103: bad`, { workspaceRoot: resolvedSlnRoot });
check("sibling project error resolves symbol from solution root", siblingFc.matches.some((m) => m.address === "Core/A.cs:4::Run"), JSON.stringify(siblingFc.matches));

const gitDir = mk("git-root", {
  "App/App.csproj": "<Project Sdk=\"Microsoft.NET.Sdk\"></Project>",
});
fs.mkdirSync(path.join(gitDir, ".git"), { recursive: true });
const resolvedGitRoot = resolveFailureWorkspaceRoot(path.join(gitDir, "App", "App.csproj"));
check("resolveFailureWorkspaceRoot walks up to .git root", path.resolve(resolvedGitRoot) === path.resolve(gitDir), `got ${resolvedGitRoot}`);

// Regression: unified-hook reads stderr for postToolSymbolContext
const hookCfgDir = path.join(fcWs, ".zero-token.json");
fs.writeFileSync(hookCfgDir, JSON.stringify({ hooks: { postToolSymbolContext: true, maxLocations: 8, maxContextBytes: 2048, maxLatencyMs: 50 } }));
const hookScript = path.resolve("plugins/z-token/scripts/unified-hook.mjs");
const hookPayload = JSON.stringify({
  hook_event_name: "PostToolUse",
  tool_name: "Bash",
  tool_input: { command: "dotnet build" },
  tool_result: { exit_code: 1, stdout: "Restored", stderr: "src/Order.cs(4,12): error CS0103: boom" },
  cwd: fcWs,
});
const hookProc = spawnSync(process.execPath, [hookScript, "post"], { input: hookPayload, encoding: "utf8", cwd: fcWs });
check("unified-hook emits symbol context for stderr errors", (hookProc.stdout || "").includes("src/Order.cs:4 -> Save"), `stdout=${hookProc.stdout} stderr=${hookProc.stderr}`);

fs.rmSync(tmp, { recursive: true, force: true });
console.log(failures === 0 ? "\nall runner tests passed" : `\n${failures} test(s) failed`);
process.exit(failures === 0 ? 0 : 1);
