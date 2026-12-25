#!/usr/bin/env node
// Table-driven check of the stdout-only test verdict used by the Cursor adapter (no exit code available).
import assert from "node:assert/strict";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const { parseTestOutcome } = await import(
  pathToFileURL(path.join(root, "packages", "z-runtime", "src", "harness-gate.mjs")).href
);

// [name, output, expected] where expected is "pass" | "fail" | "unknown"
const CASES = [
  ["dotnet pass", "Passed!  - Failed:     0, Passed:    12, Skipped:     0, Total:    12, Duration: 1 s", "pass"],
  ["dotnet fail", "Failed!  - Failed:     2, Passed:    10, Skipped:     0, Total:    12", "fail"],
  ["dotnet build error", "Build FAILED.\n    1 Error(s)", "fail"],
  ["jest pass", "PASS src/a.test.js\nTests:       3 passed, 3 total", "pass"],
  ["jest mixed (failed listed before passed)", "Tests:       1 failed, 2 passed, 3 total", "fail"],
  ["jest suites mixed", "Test Suites: 1 failed, 1 passed, 2 total", "fail"],
  ["vitest fail line", " FAIL  src/b.test.ts > adds\nAssertionError: expected 1 to be 2", "fail"],
  ["pytest pass", "============ 3 passed in 0.12s ============", "pass"],
  ["pytest mixed", "=== 1 failed, 2 passed in 0.30s ===", "fail"],
  ["pytest short summary", "FAILED tests/test_a.py::test_x - assert 1 == 2", "fail"],
  ["pytest nothing collected", "collected 0 items\n\n============ no tests ran in 0.01s ============", "unknown"],
  ["mocha pass", "  5 passing (12ms)", "pass"],
  ["mocha fail", "  4 passing (12ms)\n  1 failing", "fail"],
  ["node:test pass", "ℹ tests 5\nℹ pass 5\nℹ fail 0", "pass"],
  ["node:test fail", "# tests 5\n# pass 3\n# fail 2", "fail"],
  ["cargo pass", "test result: ok. 5 passed; 0 failed; 0 ignored", "pass"],
  ["cargo fail", "test result: FAILED. 4 passed; 1 failed; 0 ignored", "fail"],
  ["go pass", "ok  \texample.com/pkg\t0.123s", "pass"],
  ["go fail", "--- FAIL: TestAdd (0.00s)\nFAIL\texample.com/pkg\t0.004s", "fail"],
  ["maven pass", "Tests run: 12, Failures: 0, Errors: 0, Skipped: 0\n[INFO] BUILD SUCCESS", "pass"],
  ["maven error", "Tests run: 12, Failures: 0, Errors: 1, Skipped: 0\n[ERROR] BUILD FAILURE", "fail"],
  ["junit xml pass", '<testsuite name="a" tests="3" failures="0" errors="0" skipped="0">', "pass"],
  ["junit xml fail", '<testsuite name="a" tests="3" failures="1" errors="0">', "fail"],
  ["trx failed outcome", '<UnitTestResult testName="x" outcome="Failed" />', "fail"],
  ["repo runner pass", "PASS test/a-test.mjs (0.1s)\nrun-tests: 2/2 test files passed, 0 skipped", "pass"],
  ["repo runner fail", "PASS test/a-test.mjs (0.1s)\nFAIL test/b-test.mjs (0.2s)\nrun-tests: 1/2 test files passed, 0 skipped", "fail"],
  ["unrelated error text", "Error: connection reset", "unknown"],
  ["empty output", "", "unknown"],
  ["negated pass", "tests not passed yet", "unknown"],
  ["empty suite summary", "Tests:       0 total\nTest Suites: 0 passed", "unknown"],
];

let bad = 0;
for (const [name, output, expected] of CASES) {
  const r = parseTestOutcome(output);
  const actual = r.conclusive ? (r.passed ? "pass" : "fail") : "unknown";
  const ok = actual === expected;
  if (!ok) bad++;
  console.log(`${ok ? "PASS" : "FAIL"}  ${name} -> ${actual}${ok ? "" : ` (expected ${expected})`}`);
}

// Structured results keep exit-code authority over text.
assert.equal(parseTestOutcome({ exit_code: 1, output: "PASS everything" }).passed, false, "exit code 1 beats PASS text");
assert.equal(parseTestOutcome({ exit_code: 0, output: "1 failed, 2 passed" }).passed, false, "failure text beats exit code 0");
assert.equal(parseTestOutcome({ exit_code: 0, output: "all good" }).passed, true, "exit code 0 with no failure text passes");
assert.deepEqual(parseTestOutcome({ stdout: "" }), { passed: false, exitCode: null, conclusive: false }, "no exit code and no verdict is inconclusive");
assert.equal(parseTestOutcome({ stdout: "ok", stderr: "Tests: 1 failed, 2 passed" }).passed, false, "a verdict on stderr counts");

assert.equal(bad, 0, `${bad} parser cases failed`);
console.log(`PASS: ${CASES.length} parser cases + 5 structured-result checks`);
