// Smart Test Runner Condenser: strips verbose passing test output,
// isolates failed tests, assertion messages, and stack traces.

import fs from "node:fs";
import path from "node:path";
import cp from "node:child_process";

export function compactTestLog(rawOutput, opts = {}) {
  const cleanOutput = String(rawOutput || "").replace(/\x1b\[[0-9;]*m/g, "");
  const lines = cleanOutput.split(/\r?\n/);
  const failures = [];
  const failureByKey = new Map();
  let currentFailure = null;
  let totalPassed = 0;
  let totalFailed = 0;
  let totalSkipped = 0;
  let duration = "";
  let sawFailureSignal = false;
  let goVerbosePassed = 0;
  let goVerboseFailed = 0;
  let goVerboseSkipped = 0;
  let goPkgPassed = 0;
  let nodeTestSeen = false;
  let nodePass = 0;
  let nodeFail = 0;
  let nodeSkipped = 0;
  let cargoSeen = false;

  const normalizeFailureKey = (name) => name.trim().replace(/\s+/g, " ").toLowerCase();

  const startOrFocusFailure = (name, initialError = "") => {
    const cleanName = name.trim();
    const key = normalizeFailureKey(cleanName);
    let entry = failureByKey.get(key);
    if (!entry) {
      // Merge pytest `___ test_name ___` header with subsequent `FAILED path::test_name`
      const shortName = cleanName.includes("::") ? cleanName.split("::").pop().trim().toLowerCase() : null;
      if (shortName && failureByKey.has(shortName)) {
        entry = failureByKey.get(shortName);
        failureByKey.delete(shortName);
        entry.name = cleanName;
        failureByKey.set(key, entry);
      } else {
        entry = { name: cleanName, errorLines: [], stackLines: [] };
        failureByKey.set(key, entry);
        failures.push(entry);
      }
    }
    if (initialError && !entry.errorLines.includes(initialError)) {
      entry.errorLines.push(initialError);
    }
    currentFailure = entry;
  };

  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    const trimmed = line.trim();

    if (/^failures:$/.test(trimmed) || /^={3,}$/.test(trimmed) || /^={3,}\s+short test summary info\s+={3,}$/i.test(trimmed)) {
      currentFailure = null;
      continue;
    }

    // dotnet test / vstest summary match
    const dotnetSummary = trimmed.match(/(?:Passed|Failed)!\s*-\s*Failed:\s*(\d+),\s*Passed:\s*(\d+)(?:,\s*Skipped:\s*(\d+))?.*Total:\s*(\d+)(?:,\s*Duration:\s*([^\]\r\n]+))?/i);
    if (dotnetSummary) {
      currentFailure = null;
      totalFailed = parseInt(dotnetSummary[1], 10);
      totalPassed = parseInt(dotnetSummary[2], 10);
      totalSkipped = parseInt(dotnetSummary[3] || "0", 10);
      duration = (dotnetSummary[5] || "").trim();
      if (totalFailed > 0) sawFailureSignal = true;
      continue;
    }

    // jest / npm test summary match
    const jestSummary = trimmed.match(/Tests:\s*(?:(\d+)\s*failed,)?\s*(?:(\d+)\s*passed,)?\s*(\d+)\s*total/i);
    if (jestSummary) {
      currentFailure = null;
      totalFailed = parseInt(jestSummary[1] || "0", 10);
      totalPassed = parseInt(jestSummary[2] || "0", 10);
      if (totalFailed > 0) sawFailureSignal = true;
      continue;
    }

    // vitest summary match: "Tests  1 failed | 4 passed | 1 skipped (6)"
    const vitestSummary = trimmed.match(/^Tests\s+(?:(\d+)\s+failed\s*\|\s*)?(?:(\d+)\s+passed)?(?:\s*\|\s*(\d+)\s+skipped)?\s*\((\d+)\)$/);
    if (vitestSummary && (vitestSummary[1] || vitestSummary[2] || vitestSummary[3])) {
      currentFailure = null;
      totalFailed = parseInt(vitestSummary[1] || "0", 10);
      totalPassed = parseInt(vitestSummary[2] || "0", 10);
      totalSkipped = parseInt(vitestSummary[3] || "0", 10);
      if (totalFailed > 0) sawFailureSignal = true;
      continue;
    }

    const vitestDuration = trimmed.match(/^Duration\s+([\d.]+\s*m?s)\b/);
    if (vitestDuration) {
      currentFailure = null;
      duration = vitestDuration[1];
      continue;
    }

    // node:test (spec / TAP) counters
    const nodePassMatch = trimmed.match(/^(?:ℹ|#)\s*pass\s+(\d+)$/);
    if (nodePassMatch) {
      currentFailure = null;
      nodeTestSeen = true;
      nodePass = parseInt(nodePassMatch[1], 10);
      continue;
    }
    const nodeFailMatch = trimmed.match(/^(?:ℹ|#)\s*fail\s+(\d+)$/);
    if (nodeFailMatch) {
      currentFailure = null;
      nodeTestSeen = true;
      nodeFail = parseInt(nodeFailMatch[1], 10);
      if (nodeFail > 0) sawFailureSignal = true;
      continue;
    }
    const nodeSkipMatch = trimmed.match(/^(?:ℹ|#)\s*skipped\s+(\d+)$/);
    if (nodeSkipMatch) {
      currentFailure = null;
      nodeTestSeen = true;
      nodeSkipped = parseInt(nodeSkipMatch[1], 10);
      continue;
    }
    const nodeDurMatch = trimmed.match(/^(?:ℹ|#)\s*duration_ms\s+([\d.]+)$/);
    if (nodeDurMatch) {
      currentFailure = null;
      duration = `${nodeDurMatch[1]} ms`;
      continue;
    }
    if (/^(?:ℹ|#)\s*(?:tests|suites|cancelled|todo)\s+\d+$/.test(trimmed)) {
      currentFailure = null;
      continue;
    }

    // cargo test summary (accumulate across multiple test binaries)
    const cargoSummary = trimmed.match(/^test result:\s*(ok|FAILED)\.\s*(\d+)\s+passed;\s*(\d+)\s+failed;\s*(\d+)\s+ignored/);
    if (cargoSummary) {
      currentFailure = null;
      cargoSeen = true;
      totalPassed += parseInt(cargoSummary[2], 10);
      totalFailed += parseInt(cargoSummary[3], 10);
      totalSkipped += parseInt(cargoSummary[4], 10);
      if (cargoSummary[1] === "FAILED") sawFailureSignal = true;
      continue;
    }

    // pytest summary line (strip leading/trailing =)
    const pytestStripped = trimmed.replace(/^=+\s*|\s*=+$/g, "");
    if (/\bin\s+[\d.]+s\b/.test(pytestStripped) && /\b\d+\s+(?:failed|passed|skipped|errors?)\b/i.test(pytestStripped)) {
      currentFailure = null;
      const pFailed = pytestStripped.match(/\b(\d+)\s+failed\b/i);
      const pErrors = pytestStripped.match(/\b(\d+)\s+errors?\b/i);
      const pPassed = pytestStripped.match(/\b(\d+)\s+passed\b/i);
      const pSkipped = pytestStripped.match(/\b(\d+)\s+skipped\b/i);
      const pDur = pytestStripped.match(/\bin\s+([\d.]+s)\b/);
      totalFailed = (pFailed ? parseInt(pFailed[1], 10) : 0) + (pErrors ? parseInt(pErrors[1], 10) : 0);
      totalPassed = pPassed ? parseInt(pPassed[1], 10) : 0;
      totalSkipped = pSkipped ? parseInt(pSkipped[1], 10) : 0;
      if (pDur) duration = pDur[1];
      if (totalFailed > 0) sawFailureSignal = true;
      continue;
    }

    // go test verbose status & package summaries
    if (/^\s*--- PASS:\s+(\S+)/.test(line)) {
      currentFailure = null;
      goVerbosePassed++;
      continue;
    }
    if (/^\s*--- SKIP:\s+(\S+)/.test(line)) {
      currentFailure = null;
      goVerboseSkipped++;
      continue;
    }
    const goFail = line.match(/^\s*--- FAIL:\s+(\S+)/);
    if (goFail) {
      goVerboseFailed++;
      sawFailureSignal = true;
      startOrFocusFailure(goFail[1]);
      continue;
    }
    if (/^ok\s+\S+\s+(?:[\d.]+s|\(cached\))/.test(trimmed)) {
      currentFailure = null;
      goPkgPassed++;
      continue;
    }
    if (/^FAIL\t\S+/.test(line)) {
      currentFailure = null;
      sawFailureSignal = true;
      continue;
    }

    // dotnet test failure header
    const failHeader = line.match(/^\s*(?:\[FAILED\]|Failed)\s+([A-Za-z0-9_.]+)(?:\s*\[.*\])?/);
    if (failHeader) {
      startOrFocusFailure(failHeader[1]);
      continue;
    }

    // jest failure header
    const jestFail = line.match(/^\s*●\s+(.+)/);
    if (jestFail) {
      startOrFocusFailure(jestFail[1]);
      continue;
    }

    // node:test spec & TAP failure headers
    const nodeSpecFail = line.match(/^\s*✖\s+(.+?)(?:\s+\([\d.]+m?s\))?$/);
    if (nodeSpecFail) {
      if (/^failing tests:?$/i.test(nodeSpecFail[1].trim())) {
        currentFailure = null;
      } else {
        sawFailureSignal = true;
        startOrFocusFailure(nodeSpecFail[1]);
      }
      continue;
    }
    const nodeTapFail = line.match(/^\s*not ok\s+\d+\s*-\s*(.+)$/);
    if (nodeTapFail) {
      sawFailureSignal = true;
      startOrFocusFailure(nodeTapFail[1]);
      continue;
    }

    // vitest failure headers
    const vitestFailBlock = line.match(/^\s*FAIL\s+(.+\s+>\s+.+)$/);
    if (vitestFailBlock) {
      sawFailureSignal = true;
      startOrFocusFailure(vitestFailBlock[1]);
      continue;
    }
    const vitestCrossFail = line.match(/^\s*[×✕]\s+(.+?)(?:\s+\d+\s*m?s)?$/);
    if (vitestCrossFail) {
      sawFailureSignal = true;
      startOrFocusFailure(vitestCrossFail[1]);
      continue;
    }

    // pytest failure headers
    const pytestFailLine = trimmed.match(/^FAILED\s+(\S+)(?:\s+-\s+(.+))?$/);
    if (pytestFailLine) {
      sawFailureSignal = true;
      startOrFocusFailure(pytestFailLine[1], pytestFailLine[2] ? pytestFailLine[2].trim() : "");
      continue;
    }
    const pytestSectionFail = trimmed.match(/^_{3,}\s+(.+?)\s+_{3,}$/);
    if (pytestSectionFail) {
      startOrFocusFailure(pytestSectionFail[1]);
      continue;
    }

    // cargo test failure stdout block
    const cargoFailHeader = trimmed.match(/^----\s+(\S+)\s+stdout\s+----$/);
    if (cargoFailHeader) {
      sawFailureSignal = true;
      startOrFocusFailure(cargoFailHeader[1]);
      continue;
    }

    // Error message / stack trace in active failure
    if (currentFailure) {
      if (/^\s*at\s+/.test(line) || /^\s*Stack Trace:/.test(line)) {
        if (currentFailure.stackLines.length < 5) {
          currentFailure.stackLines.push(trimmed);
        }
      } else if (
        /^\s*(?:Error:|error:|Assert\.|AssertionError|Expected|Actual|Received|Message:|operator:|code:|left:|right:|thread\s+'.*'\s+panicked|assertion\b|[-+]\s+(?:Expected|Received))/i.test(line) ||
        /^E\s+/.test(trimmed) ||
        /^>\s+/.test(trimmed) ||
        /^\s*\S+_test\.go:\d+:\s*/.test(line)
      ) {
        if (currentFailure.errorLines.length < 6 && !currentFailure.errorLines.includes(trimmed)) {
          currentFailure.errorLines.push(trimmed);
        }
      } else if (trimmed.length > 0 && currentFailure.errorLines.length < 3 && !currentFailure.errorLines.includes(trimmed)) {
        currentFailure.errorLines.push(trimmed);
      }
    }
  }

  if (nodeTestSeen && totalPassed === 0 && totalFailed === 0 && !cargoSeen) {
    totalPassed = nodePass;
    totalFailed = nodeFail;
    totalSkipped = nodeSkipped;
  } else if (totalPassed === 0 && totalFailed === 0 && !cargoSeen) {
    if (goVerbosePassed > 0 || goVerboseFailed > 0 || goVerboseSkipped > 0) {
      totalPassed = goVerbosePassed;
      totalFailed = goVerboseFailed;
      totalSkipped = goVerboseSkipped;
    } else if (goPkgPassed > 0) {
      totalPassed = goPkgPassed;
    }
  }

  const exitFailed = typeof opts.exitCode === "number" && opts.exitCode !== 0;

  // Synthesize concise report
  const output = [];
  const total = totalPassed + totalFailed + totalSkipped;

  if (totalFailed === 0 && failures.length === 0 && !exitFailed && !sawFailureSignal) {
    output.push(`✅ ALL TESTS PASSED: ${totalPassed} passed, 0 failed${totalSkipped ? `, ${totalSkipped} skipped` : ""}${duration ? ` (${duration})` : ""}`);
    return {
      text: output.join("\n"),
      passed: true,
      totalPassed,
      totalFailed: 0,
      totalSkipped
    };
  }

  if (totalFailed === 0 && failures.length === 0) {
    const tail = lines.map((l) => l.trim()).filter(Boolean).slice(-12);
    const reason = exitFailed ? `exit ${opts.exitCode}` : "failure signal detected";
    output.push(`❌ TESTS FAILED (${reason}, ${totalPassed} passed)\n`);
    if (tail.length) {
      output.push(...tail.map((l) => `  ${l}`));
    }
    return {
      text: output.join("\n").trim(),
      passed: false,
      totalPassed,
      totalFailed: 1,
      totalSkipped,
      failures
    };
  }

  const failCount = totalFailed || failures.length;
  output.push(`❌ ${failCount} FAILED, ${totalPassed} PASSED (${total || failCount + totalPassed} total${duration ? `, ${duration}` : ""})\n`);

  for (const f of failures.slice(0, 10)) {
    output.push(`[FAILED] ${f.name}`);
    if (f.errorLines.length) {
      output.push(`  ${f.errorLines.join("\n  ")}`);
    }
    if (f.stackLines.length) {
      output.push(`  ${f.stackLines.slice(0, 2).join("\n  ")}`);
    }
    output.push("");
  }

  if (failures.length > 10) {
    output.push(`... and ${failures.length - 10} more failing tests (see full test.log)`);
  }

  return {
    text: output.join("\n").trim(),
    passed: false,
    totalPassed,
    totalFailed: failCount,
    totalSkipped,
    failures
  };
}

export function runTests(opts = {}) {
  const cwd = path.resolve(opts.project || opts.cwd || process.cwd());
  const logDir = path.join(cwd, ".zero-token");
  fs.mkdirSync(logDir, { recursive: true });
  const logFile = path.join(logDir, "test.log");

  // Detect runner
  let cmd = "dotnet";
  let args = ["test", "--no-restore", "-v:q", "--logger", "console;verbosity=normal"];

  const hasPackageJson = fs.existsSync(path.join(cwd, "package.json"));
  const hasDotnet = fs.readdirSync(cwd).some(f => /\.(sln|csproj|fsproj)$/i.test(f));

  if (hasPackageJson && !hasDotnet) {
    cmd = process.platform === "win32" ? "npm.cmd" : "npm";
    args = ["test", "--", "--silent"];
  }

  if (opts.filter) {
    args.push("--filter", opts.filter);
  }

  try {
    const res = cp.spawnSync(cmd, args, {
      cwd,
      encoding: "utf8",
      maxBuffer: 10 * 1024 * 1024,
      stdio: ["pipe", "pipe", "pipe"]
    });

    const raw = (res.stdout || "") + "\n" + (res.stderr || "");
    fs.writeFileSync(logFile, raw, "utf8");

    const compacted = compactTestLog(raw, { exitCode: res.status ?? 0 });
    return {
      text: compacted.text,
      passed: compacted.passed,
      exitCode: res.status ?? 0,
      logFile: path.relative(process.cwd(), logFile)
    };
  } catch (err) {
    return {
      text: `Test runner failed to execute: ${err.message}`,
      passed: false,
      exitCode: 1,
      logFile
    };
  }
}
