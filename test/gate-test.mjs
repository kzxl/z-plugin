// Test suite for z-gate (Net Engineering Value, Security & Code Review Gate)
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import cp from "node:child_process";
import { fileURLToPath } from "node:url";

const here = path.dirname(fileURLToPath(import.meta.url));

function ok(cond, msg) {
  if (!cond) {
    console.error("FAIL:", msg);
    process.exit(1);
  }
  console.log("  ok  ", msg);
}

const { parseDiff } = await import("../plugins/z-gate/scripts/lib/diff-parser.mjs");
const { findHelpers } = await import("../plugins/z-gate/scripts/lib/helper-discovery.mjs");
const { auditDiff } = await import("../plugins/z-gate/scripts/lib/nev-auditor.mjs");
const { reviewCode, registerLineReviewer, clearCustomLineReviewers } = await import("../plugins/z-gate/scripts/lib/code-reviewer.mjs");
const { formatReviewReport } = await import("../plugins/z-gate/scripts/lib/review-formatter.mjs");
const { installPreCommitHook } = await import("../plugins/z-gate/scripts/lib/git-hook.mjs");

console.log("z-gate: diff parser metrics");
const sampleDiff = `
diff --git a/Services/OrderService.cs b/Services/OrderService.cs
index 1234567..89abcdef 100644
--- a/Services/OrderService.cs
+++ b/Services/OrderService.cs
@@ -10,6 +10,12 @@ namespace ERP.Services
-    public void OldMethod() {
-        DoSomething();
-    }
+    public async Task<int> CalculateTotalAsync(int orderId) {
+        var items = await _repo.GetItemsAsync(orderId);
+        return items.Sum(x => x.Price);
+    }
+    public interface IOrderExtraService {
+        void Extra();
+    }
+    public class OrderExtraService : IOrderExtraService {
+        public void Extra() {}
+    }
`;

const parsed = parseDiff(sampleDiff);
ok(parsed.files.length === 1, "extracts modified file");
ok(parsed.addedLines.length === 10, `counts added lines (got: ${parsed.addedLines.length})`);
ok(parsed.deletedLines.length === 3, `counts deleted lines (got: ${parsed.deletedLines.length})`);
ok(parsed.interfaces.includes("IOrderExtraService"), "detects new interface");
ok(parsed.classes.includes("OrderExtraService"), "detects new class");

console.log("z-gate: helper discovery (R_REUSE)");
// Create a temporary mock repository with Helpers/
const tempRepo = fs.mkdtempSync(path.join(os.tmpdir(), "zgate-helpers-"));
const helpersDir = path.join(tempRepo, "Helpers");
fs.mkdirSync(helpersDir, { recursive: true });

fs.writeFileSync(
  path.join(helpersDir, "DateTimeHelper.cs"),
  `namespace ERP.Helpers {
    public static class DateTimeHelper {
        /// <summary>Formats date to standard vn date string dd/MM/yyyy</summary>
        public static string FormatVnDate(DateTime dt) => dt.ToString("dd/MM/yyyy");
        public static DateTime? TryParseVnDate(string text) => null;
    }
}`
);

fs.writeFileSync(
  path.join(helpersDir, "StringHelper.cs"),
  `namespace ERP.Helpers {
    public static class StringHelper {
        public static bool IsNullOrEmpty(string val) => string.IsNullOrEmpty(val);
        public static string Truncate(string text, int max) => text?.Length > max ? text.Substring(0, max) : text;
    }
}`
);

const foundDate = findHelpers({ query: "format date", cwd: tempRepo });
ok(foundDate.length > 0, "finds DateTimeHelper by query 'format date'");
ok(foundDate[0].methodName === "FormatVnDate", `identified FormatVnDate method (got: ${foundDate[0].methodName})`);

// Verify caching
ok(fs.existsSync(path.join(tempRepo, ".zero-gate", "helpers-cache.json")), "helper cache created on disk");
const cachedFind = findHelpers({ query: "format date", cwd: tempRepo });
ok(cachedFind.length > 0, "retrieves helper from cache successfully");

// Test C# extension method detection
fs.writeFileSync(
  path.join(helpersDir, "GridExtensions.cs"),
  `namespace ERP.Extensions {
    public static class GridExtensions {
        public static void SetReadonly(this GridControl grid, bool val) {}
    }
}`
);
const foundExt = findHelpers({ query: "readonly", cwd: tempRepo });
ok(foundExt.length > 0, "finds extension method in GridExtensions");
ok(foundExt[0].isExtension === true, "identified C# extension method via 'this' parameter");

const foundTruncate = findHelpers({ query: "truncate", cwd: tempRepo });
ok(foundTruncate.length > 0, "finds Truncate in StringHelper");
ok(foundTruncate[0].file.includes("StringHelper.cs"), "correct file path returned");

console.log("z-gate: NEV auditor - wrapper hell & LOC inflation (R_NEV)");
// 1. Audit sampleDiff with single-implementation interface
const audit1 = auditDiff({
  diff: sampleDiff,
  commitMessage: "refactor(order): add extra service",
  cwd: tempRepo
});
ok(!audit1.passed, "audit fails on single-impl interface & LOC bloat");
ok(audit1.warnings.some(w => w.includes("wrapper hell") || w.includes("IOrderExtraService")), "cites wrapper hell warning");

// 2. Clean refactoring with negative LOC delta (code reduced) and Conventional Commit
const cleanDiff = `
diff --git a/Services/OrderService.cs b/Services/OrderService.cs
--- a/Services/OrderService.cs
+++ b/Services/OrderService.cs
@@ -10,15 +10,5 @@
-    public void RedundantOne() {
-        Log();
-    }
-    public void RedundantTwo() {
-        Log();
-    }
+    public void Unified() => Log();
`;

const audit2 = auditDiff({
  diff: cleanDiff,
  commitMessage: "refactor(order): inline and simplify redundant logging calls",
  cwd: tempRepo
});
ok(audit2.passed === true, "clean refactoring with negative LOC delta passes audit");
ok(audit2.metrics.netChange < 0, `net change is negative (got: ${audit2.metrics.netChange})`);

console.log("z-gate: invariant violations (R_WPF, R_DB, R_PROOF)");
const badDiff = `
diff --git a/UI/OrderForm.cs b/UI/OrderForm.cs
--- a/UI/OrderForm.cs
+++ b/UI/OrderForm.cs
@@ -5,2 +5,4 @@
+    private BindingSource _bs = new BindingSource();
+    var sql = "SELECT * FROM Orders WHERE Id = " + id;
`;

const audit3 = auditDiff({
  diff: badDiff,
  commitMessage: "feat(order): clean optimal fix",
  cwd: tempRepo
});
ok(!audit3.passed, "audit fails on SQL concatenation");
ok(!audit3.warnings.some(w => w.includes("BindingSource")), "core auditDiff does not impose project-specific BindingSource ban");
ok(audit3.warnings.some(w => w.includes("SQL concatenation") || w.includes("SQL injection")), "caught SQL concat (R_DB)");
ok(audit3.warnings.some(w => w.includes("self-praise") || w.includes("optimal")), "caught subjective word in commit (R_PROOF)");

console.log("z-gate: software craftsmanship & anti-slop audit (R_ANTI_SLOP)");
const slopUiDiff = `
diff --git a/src/components/Dashboard.tsx b/src/components/Dashboard.tsx
--- a/src/components/Dashboard.tsx
+++ b/src/components/Dashboard.tsx
@@ -5,2 +5,4 @@
+    <div className="bg-gradient-to-r from-purple-500 to-indigo-500">
+      <button onClick={() => {}}>Do nothing</button>
+    </div>
 `;
const auditSlop = auditDiff({
  diff: slopUiDiff,
  commitMessage: "feat(ui): add dashboard header",
  cwd: tempRepo
});
ok(!auditSlop.passed, "audit fails on UI anti-slop violations");
ok(auditSlop.warnings.some(w => w.includes("AI-Slop detected") && w.includes("neon gradient")), "caught neon gradient in UI diff (R_ANTI_SLOP)");
ok(auditSlop.checks.some(c => c.check.includes("R_ANTI_SLOP") && !c.passed), "anti-slop check marked as failed");

console.log("z-gate: unified code review engine (P0, P1, P2, P3)");
// 1. Critical P0 Security, Secrets & Concurrency violations
const severeDiff = `
diff --git a/Services/PaymentService.cs b/Services/PaymentService.cs
--- a/Services/PaymentService.cs
+++ b/Services/PaymentService.cs
@@ -10,3 +10,7 @@
+    string apiKey = "sk-live_99887766554433221100aa";
+    var query = "SELECT * FROM Transactions WHERE Id = " + txId;
+    var status = _client.GetStatusAsync().Result;
+    public async void ProcessBackground() {}
`;

const severeReview = await reviewCode({
  diff: severeDiff,
  commitMessage: "feat(payment): process transaction",
  cwd: tempRepo
});

ok(severeReview.status === "FAIL", "severe review fails overall status");
ok(severeReview.summary.p0Count >= 2, "flags at least 2 P0 critical issues");
ok(severeReview.findings.some(f => f.severity === "P0" && f.rule.includes("Secret Leak")), "caught hardcoded secret token");
ok(severeReview.findings.some(f => f.severity === "P0" && f.rule.includes("Parameterization")), "caught SQL injection");
ok(severeReview.findings.some(f => f.severity === "P1" && f.rule.includes("Deadlock")), "caught sync-over-async .Result deadlock hazard");
ok(severeReview.findings.some(f => f.severity === "P1" && f.rule.includes("Async Void")), "caught async void method");

// 2. Formatter checks
const tableReport = formatReviewReport(severeReview, "table");
ok(tableReport.includes("Z-GATE CODE REVIEW AUDIT REPORT"), "terminal table report includes header");
ok(tableReport.includes("FAIL"), "report shows failure badge");
ok(tableReport.includes("P0"), "report includes P0 badge");

const mdReport = formatReviewReport(severeReview, "markdown");
ok(mdReport.includes("Z-Gate Code Review Report"), "markdown report includes header");
ok(mdReport.includes("FAIL"), "markdown report includes fail badge");

// 3. Clean diff passes review
const pristineDiff = `
diff --git a/Services/PaymentService.cs b/Services/PaymentService.cs
--- a/Services/PaymentService.cs
+++ b/Services/PaymentService.cs
@@ -10,3 +10,5 @@
+    var status = await _client.GetStatusAsync();
+    return status.IsSuccess;
`;

const cleanReview = await reviewCode({
  diff: pristineDiff,
  commitMessage: "feat(payment): check status asynchronously",
  cwd: tempRepo
});
ok(cleanReview.status === "PASS", "clean review passes");
ok(cleanReview.score === 100, `clean score is 100 (got: ${cleanReview.score})`);

// 4. ERP Domain & Concurrency Hazards via extensions/dlc-erp (core remains domain-agnostic)
console.log("z-gate: ERP domain & financial precision review via dlc-erp extension");
const erpDiff = `
diff --git a/Services/InventoryService.cs b/Services/InventoryService.cs
--- a/Services/InventoryService.cs
+++ b/Services/InventoryService.cs
@@ -10,3 +10,6 @@
+    public double UnitPrice { get; set; }
+    var sql = "UPDATE Inventory SET Quantity = Quantity - 1 WHERE ItemId = @id";
+    await connection.ExecuteAsync(sql, new { id });
`;
const coreOnlyReview = await reviewCode({
  diff: erpDiff,
  commitMessage: "feat(inventory): update stock without lock",
  cwd: tempRepo
});
ok(!coreOnlyReview.findings.some(f => f.category === "DOMAIN_ERP"), "core z-gate produces 0 DOMAIN_ERP findings without dlc-erp");

const { gateChecks: erpGateChecks } = await import("../extensions/dlc-erp/index.mjs");
registerLineReviewer((code, file, line) => erpGateChecks.checkDecimalPrecision(code, file, line));
registerLineReviewer((code, file, line) => erpGateChecks.checkInventoryLock(code, file, line));

const erpReview = await reviewCode({
  diff: erpDiff,
  commitMessage: "feat(inventory): update stock without lock",
  cwd: tempRepo
});
clearCustomLineReviewers();
ok(erpReview.findings.some(f => f.category === "DOMAIN_ERP" && f.rule.includes("Financial Precision")), "caught double UnitPrice violation (ERP-DECIMAL via dlc-erp)");
ok(erpReview.findings.some(f => f.category === "DOMAIN_ERP" && f.rule.includes("Inventory Lock")), "caught UPDATE Inventory without UPDLOCK (ERP-LOCK via dlc-erp)");

// 5. Pre-commit hook installation check
const hookGitDir = path.join(tempRepo, ".git");
fs.mkdirSync(hookGitDir, { recursive: true });
const hookRes = installPreCommitHook(tempRepo);
ok(hookRes.success, "installed pre-commit hook successfully");
ok(fs.existsSync(path.join(hookGitDir, "hooks", "pre-commit")), "pre-commit file exists on disk");

// 6. Graphify Blast Radius & God Node Sensitivity Check
console.log("z-gate: blast radius & god node review (Graphify mesh)");
const coreHubDir = path.join(tempRepo, "Services");
fs.mkdirSync(coreHubDir, { recursive: true });
const coreHubFile = path.join(coreHubDir, "CoreHub.cs");
fs.writeFileSync(coreHubFile, "public class CoreHub { public void MasterDispatch() {} }", "utf8");
const coreHubStat = fs.statSync(coreHubFile);

const { storeSymbolsForFile } = await import("../plugins/z-token/scripts/lib/symbol-cache.mjs");
storeSymbolsForFile(tempRepo, "Services/CoreHub.cs", [
  {
    name: "MasterDispatch",
    kind: "method",
    line: 10,
    signature: "public void MasterDispatch()",
    calls: ["A1", "A2", "A3", "A4", "A5", "A6", "A7", "A8", "A9", "A10"]
  }
], coreHubStat.mtimeMs);

const godDiff = `
diff --git a/Services/CoreHub.cs b/Services/CoreHub.cs
--- a/Services/CoreHub.cs
+++ b/Services/CoreHub.cs
@@ -10,3 +10,5 @@
+    public void MasterDispatch() {
+        // Modified core dispatch
+    }
`;

const godReview = await reviewCode({
  diff: godDiff,
  commitMessage: "refactor(core): modify master dispatch",
  cwd: tempRepo
});

ok(godReview.findings.some(f => f.severity === "P0" && f.rule.includes("God Node")), "caught God Node modification as P0");

// 7. Composition Root Exemption Check
const compRootDir = path.join(tempRepo, "Extensions");
fs.mkdirSync(compRootDir, { recursive: true });
const compFile = path.join(compRootDir, "ServiceCollectionExtensions.cs");
fs.writeFileSync(compFile, "public static class ServiceCollectionExtensions { public static void RegisterServices() {} }", "utf8");
const compStat = fs.statSync(compFile);

storeSymbolsForFile(tempRepo, "Extensions/ServiceCollectionExtensions.cs", [
  {
    name: "RegisterServices",
    kind: "method",
    line: 5,
    signature: "public static void RegisterServices()",
    calls: ["S1", "S2", "S3", "S4", "S5", "S6", "S7", "S8", "S9", "S10"]
  }
], compStat.mtimeMs);

const compDiff = `
diff --git a/Extensions/ServiceCollectionExtensions.cs b/Extensions/ServiceCollectionExtensions.cs
--- a/Extensions/ServiceCollectionExtensions.cs
+++ b/Extensions/ServiceCollectionExtensions.cs
@@ -5,3 +5,5 @@
+    public static void RegisterServices() {
+        // Register DI bindings
+    }
`;

const compReview = await reviewCode({
  diff: compDiff,
  commitMessage: "feat(di): wire application services",
  cwd: tempRepo
});

ok(!compReview.findings.some(f => f.severity === "P0" && f.rule.includes("God Node")), "composition root NOT misflagged as P0 God Node");
ok(compReview.findings.some(f => f.severity === "P2" && f.rule.includes("Composition Root")), "composition root flagged as P2 wiring update");

// 8. Taint Sink Hazard Review Check
const exportDir = path.join(tempRepo, "Controllers");
fs.mkdirSync(exportDir, { recursive: true });
const exportFile = path.join(exportDir, "ExportController.cs");
fs.writeFileSync(exportFile, "public class ExportController { public void UnsafeExport(string id) { ExecuteSqlRaw(id); } public void ExecuteSqlRaw(string s) {} }", "utf8");
const exportStat = fs.statSync(exportFile);

storeSymbolsForFile(tempRepo, "Controllers/ExportController.cs", [
  {
    name: "UnsafeExport",
    kind: "method",
    line: 2,
    signature: "public void UnsafeExport(string id)",
    calls: ["ExecuteSqlRaw"],
    params: ["id"]
  },
  {
    name: "ExecuteSqlRaw",
    kind: "method",
    line: 5,
    signature: "public void ExecuteSqlRaw(string s)",
    calls: [],
    params: ["s"]
  }
], exportStat.mtimeMs);

const taintDiff = `
diff --git a/Controllers/ExportController.cs b/Controllers/ExportController.cs
--- a/Controllers/ExportController.cs
+++ b/Controllers/ExportController.cs
@@ -2,3 +2,5 @@
+    public void UnsafeExport(string id) {
+        ExecuteSqlRaw(id);
+    }
`;

const taintReview = await reviewCode({
  diff: taintDiff,
  commitMessage: "feat(export): direct raw sql export",
  cwd: tempRepo
});

ok(taintReview.findings.some(f => f.category === "SECURITY" && f.rule.includes("Taint Sink Hazard")), "caught untrusted parameter data-flow to SQL sink as P1 security hazard");

// 9. Test-file exclusion from refactoring LOC inflation in reviewCode()
console.log("z-gate: test-file LOC exclusion & canonical z-craft delegation");
const refactorWithTestsDiff = `
diff --git a/Services/OrderService.cs b/Services/OrderService.cs
--- a/Services/OrderService.cs
+++ b/Services/OrderService.cs
@@ -10,6 +10,3 @@
-    var a = 1;
-    var b = 2;
-    var c = 3;
-    var d = 4;
+    var total = Calculate();
+    return total;
diff --git a/Tests/OrderServiceTests.cs b/Tests/OrderServiceTests.cs
--- a/Tests/OrderServiceTests.cs
+++ b/Tests/OrderServiceTests.cs
@@ -1,2 +1,12 @@
+    public void Test1() { Assert.True(true); }
+    public void Test2() { Assert.True(true); }
+    public void Test3() { Assert.True(true); }
+    public void Test4() { Assert.True(true); }
+    public void Test5() { Assert.True(true); }
+    public void Test6() { Assert.True(true); }
+    public void Test7() { Assert.True(true); }
+    public void Test8() { Assert.True(true); }
+    public void Test9() { Assert.True(true); }
+    public void Test10() { Assert.True(true); }
`;

const refactorTestsReview = await reviewCode({
  diff: refactorWithTestsDiff,
  commitMessage: "refactor(order): simplify service and expand unit tests",
  cwd: tempRepo
});
ok(!refactorTestsReview.findings.some(f => f.rule.includes("LOC Inflation")), "test files excluded from refactoring LOC inflation in reviewCode()");

// 10. Canonical z-craft UI Anti-Slop delegation in reviewCode()
const uiCanonicalDiff = `
diff --git a/src/components/SlopCard.tsx b/src/components/SlopCard.tsx
--- a/src/components/SlopCard.tsx
+++ b/src/components/SlopCard.tsx
@@ -1,3 +1,6 @@
+export function SlopCard() {
+  return (
+    <div className="bg-gradient-to-r from-purple-500 to-indigo-500 backdrop-blur-md">
+      <button onClick={() => {}}>🚀 Launch</button>
+    </div>
+  );
+}
`;

const uiCanonicalReview = await reviewCode({
  diff: uiCanonicalDiff,
  commitMessage: "feat(ui): add slop card",
  cwd: tempRepo,
  focus: "ui"
});
ok(uiCanonicalReview.findings.some(f => f.category === "CRAFTSMANSHIP" && f.severity === "P2" && f.rule.includes("AS-06")), "reviewCode() delegates to z-craft and flags AS-06 gradient");
ok(uiCanonicalReview.findings.some(f => f.category === "CRAFTSMANSHIP" && f.severity === "P2" && f.rule.includes("AS-I1")), "reviewCode() delegates to z-craft and flags AS-I1 dead click");
ok(uiCanonicalReview.findings.some(f => f.category === "CRAFTSMANSHIP" && f.severity === "P2" && f.rule.includes("AS-05")), "reviewCode() delegates to z-craft and flags AS-05 emoji");
ok(uiCanonicalReview.findings.some(f => f.category === "CRAFTSMANSHIP" && f.severity === "P2" && f.rule.includes("AS-08")), "reviewCode() delegates to z-craft and flags AS-08 backdrop-blur");

// Verify canonical rule IDs in nev-auditor.mjs as well
ok(auditSlop.warnings.some(w => w.includes("AS-06")), "auditDiff uses canonical AS-06 rule ID");
const blurAudit = auditDiff({
  diff: `
diff --git a/src/components/GlassModal.tsx b/src/components/GlassModal.tsx
--- a/src/components/GlassModal.tsx
+++ b/src/components/GlassModal.tsx
@@ -1,2 +1,3 @@
+  <div className="backdrop-blur-md bg-surface">Modal</div>
`,
  commitMessage: "feat(ui): add glass modal",
  cwd: tempRepo
});
ok(blurAudit.warnings.some(w => w.includes("AS-08")), "auditDiff detects backdrop-blur as canonical AS-08");

const emojiAudit = auditDiff({
  diff: `
diff --git a/src/components/Header.tsx b/src/components/Header.tsx
--- a/src/components/Header.tsx
+++ b/src/components/Header.tsx
@@ -1,2 +1,3 @@
+  <h1>🚀 Dashboard</h1>
`,
  commitMessage: "feat(ui): add header",
  cwd: tempRepo
});
ok(emojiAudit.warnings.some(w => w.includes("AS-05")), "auditDiff detects UI emoji as canonical AS-05");

// 11. Windows DLC ESM URL fix in mcp-server.mjs
const mcpServerSrc = fs.readFileSync(path.resolve(here, "../plugins/z-gate/scripts/mcp-server.mjs"), "utf8");
ok(mcpServerSrc.includes("pathToFileURL"), "mcp-server.mjs imports and uses pathToFileURL");
ok(!mcpServerSrc.includes("`file://${"), "mcp-server.mjs has no raw file://${...} template import");

// 12. File-first --output=<path> in z-gate CLI
const cliGitRepo = fs.mkdtempSync(path.join(os.tmpdir(), "zgate-cli-out-"));
cp.execSync("git init", { cwd: cliGitRepo, stdio: "ignore" });
cp.execSync('git config user.email "test@example.com" && git config user.name "Test"', { cwd: cliGitRepo, stdio: "ignore" });
fs.writeFileSync(path.join(cliGitRepo, "Demo.cs"), "public class Demo {}\n", "utf8");
cp.execSync("git add Demo.cs && git commit -m \"chore: init\"", { cwd: cliGitRepo, stdio: "ignore" });
fs.writeFileSync(path.join(cliGitRepo, "Demo.cs"), "public class Demo { public int Ok() => 1; }\n", "utf8");
cp.execSync("git add Demo.cs", { cwd: cliGitRepo, stdio: "ignore" });
const cliOutFile = path.join(cliGitRepo, "reports", "review.md");
const cliPath = path.resolve(here, "../plugins/z-gate/scripts/cli.mjs");
const cliStdout = cp.execFileSync(process.execPath, [cliPath, "review", "--format=markdown", `--output=${cliOutFile}`], {
  cwd: cliGitRepo,
  encoding: "utf8",
});
ok(fs.existsSync(cliOutFile), "z-gate CLI --output writes report file on disk");
ok(fs.readFileSync(cliOutFile, "utf8").includes("Z-Gate Code Review Report"), "written report file contains full markdown review");
ok(cliStdout.includes("Report written to:") && !cliStdout.includes("## Summary"), "stdout prints compact summary + path without full dump");
fs.rmSync(cliGitRepo, { recursive: true, force: true });

// 13. Blast Radius God Node scoping: ignore cross-file same-name collisions and non-production bench/test files
console.log("z-gate: blast radius scoping regression tests");
const benchDir = path.join(tempRepo, "bench");
fs.mkdirSync(benchDir, { recursive: true });
const measureFile = path.join(benchDir, "measure.mjs");
fs.writeFileSync(measureFile, "function main() {} function runBenchmark() {}", "utf8");
const measureStat = fs.statSync(measureFile);
storeSymbolsForFile(tempRepo, "bench/measure.mjs", [
  {
    name: "main",
    kind: "function",
    line: 1,
    signature: "function main()",
    calls: ["M1", "M2", "M3", "M4", "M5", "M6", "M7", "M8", "M9", "M10"]
  },
  {
    name: "runBenchmark",
    kind: "function",
    line: 1,
    signature: "function runBenchmark()",
    calls: ["B1", "B2", "B3", "B4", "B5", "B6", "B7", "B8", "B9", "B10"]
  }
], measureStat.mtimeMs);

const otherServiceFile = path.join(coreHubDir, "OtherService.cs");
fs.writeFileSync(otherServiceFile, "public class OtherService { public void RunTask() {} }", "utf8");
const otherStat = fs.statSync(otherServiceFile);
storeSymbolsForFile(tempRepo, "Services/OtherService.cs", [
  {
    name: "RunTask",
    kind: "method",
    line: 1,
    signature: "public void RunTask()",
    calls: ["T1", "T2", "T3", "T4", "T5", "T6", "T7", "T8", "T9", "T10"]
  }
], otherStat.mtimeMs);

// Case 1: Editing Services/NewWorker.mjs with same symbol names (main / RunTask) must NOT flag unrelated God Nodes
const crossFileDiff = `
diff --git a/Services/NewWorker.mjs b/Services/NewWorker.mjs
--- a/Services/NewWorker.mjs
+++ b/Services/NewWorker.mjs
@@ -1,2 +1,4 @@
+async function main() {}
+public void RunTask() {}
`;
const crossFileReview = await reviewCode({
  diff: crossFileDiff,
  commitMessage: "feat(worker): add isolated worker entrypoint",
  cwd: tempRepo
});
ok(
  !crossFileReview.findings.some(f => f.severity === "P0" && f.rule.includes("God Node")),
  "must NOT report P0 God Node when diff only modifies Services/NewWorker.mjs, not bench/measure.mjs or Services/OtherService.cs"
);

// Case 2: Editing bench/measure.mjs itself must NOT trigger P0 God Node hazard
const benchOnlyDiff = `
diff --git a/bench/measure.mjs b/bench/measure.mjs
--- a/bench/measure.mjs
+++ b/bench/measure.mjs
@@ -1,2 +1,3 @@
+function runBenchmark() { return 42; }
`;
const benchOnlyReview = await reviewCode({
  diff: benchOnlyDiff,
  commitMessage: "test(bench): update benchmark harness",
  cwd: tempRepo
});
ok(
  !benchOnlyReview.findings.some(f => f.severity === "P0" && f.rule.includes("God Node")),
  "must NOT report P0 God Node for non-production bench/ file"
);

// 14. New-Symbol Churn Guard (MSR '26, arXiv:2601.17627): duplicate helpers & orphan new symbols
console.log("z-gate: new-symbol churn guard (DUPLICATE_HELPER_SYMBOL, ORPHAN_NEW_SYMBOL)");
const churnRepo = fs.mkdtempSync(path.join(os.tmpdir(), "zgate-churn-"));
fs.mkdirSync(path.join(churnRepo, "Helpers"), { recursive: true });
fs.mkdirSync(path.join(churnRepo, "Utils"), { recursive: true });
fs.mkdirSync(path.join(churnRepo, "src"), { recursive: true });
fs.writeFileSync(
  path.join(churnRepo, "Helpers", "DateTimeHelper.cs"),
  `namespace ERP.Helpers {
    public static class DateTimeHelper {
        public static string FormatVnDate(DateTime dt) => dt.ToString("dd/MM/yyyy");
    }
}`
);
fs.writeFileSync(
  path.join(churnRepo, "Utils", "textUtils.js"),
  "export function slugifyTitle(text) { return String(text).toLowerCase().replace(/\\s+/g, '-'); }\n"
);
// Existing on-disk caller for a symbol the diff (re)introduces in another file
fs.writeFileSync(path.join(churnRepo, "src", "legacy.js"), "export function cleanup(rows) { return pruneStaleRows(rows); }\n");

const churnKinds = (review) => review.findings.filter(f => f.category === "DUPLICATE_HELPER_SYMBOL" || f.category === "ORPHAN_NEW_SYMBOL");
const runChurnReview = (diff) => reviewCode({ diff, commitMessage: "feat(core): add symbols", cwd: churnRepo });

// Positive 1: near-duplicate helpers of Helpers/ (C#) and Utils/ (JS)
const dupReview = await runChurnReview(`
diff --git a/Services/InvoiceService.cs b/Services/InvoiceService.cs
--- a/Services/InvoiceService.cs
+++ b/Services/InvoiceService.cs
@@ -1,2 +1,4 @@
+    public static string FormatVnDateText(DateTime d) => d.ToString("dd/MM/yyyy");
diff --git a/src/posts.js b/src/posts.js
--- a/src/posts.js
+++ b/src/posts.js
@@ -1,2 +1,4 @@
+export function slugifyTitleText(text) { return String(text).toLowerCase(); }
`);
const dupFindings = dupReview.findings.filter(f => f.category === "DUPLICATE_HELPER_SYMBOL");
ok(dupFindings.some(f => f.severity === "P2" && f.file === "Services/InvoiceService.cs" && f.message.includes("FormatVnDate") && f.message.includes("Helpers/DateTimeHelper.cs")),
  "flags C# helper duplicating Helpers/DateTimeHelper.FormatVnDate as DUPLICATE_HELPER_SYMBOL");
ok(dupFindings.some(f => f.file === "src/posts.js" && f.message.includes("slugifyTitle") && f.message.includes("Utils/textUtils.js")),
  "flags JS helper duplicating Utils/textUtils.slugifyTitle as DUPLICATE_HELPER_SYMBOL");
ok(!dupReview.findings.some(f => f.category === "ORPHAN_NEW_SYMBOL"), "exported/public duplicates are not also flagged as orphans");

// Positive 2: private helper with zero callers in diff and repo
const orphanReview = await runChurnReview(`
diff --git a/src/report.js b/src/report.js
--- a/src/report.js
+++ b/src/report.js
@@ -1,2 +1,6 @@
+function buildLegacyFooter(rows) {
+  return rows.length;
+}
+export function renderReport(rows) { return rows.map(String); }
`);
const orphanFindings = orphanReview.findings.filter(f => f.category === "ORPHAN_NEW_SYMBOL");
ok(orphanFindings.length === 1 && orphanFindings[0].severity === "P2" && orphanFindings[0].message.includes("buildLegacyFooter"),
  `flags unexported zero-caller helper as ORPHAN_NEW_SYMBOL (got: ${orphanFindings.map(f => f.message).join(" | ")})`);
ok(orphanFindings[0].file === "src/report.js" && orphanFindings[0].line === 1, "orphan finding points at declaration line");

// Negative 1: exported public API, CLI entrypoint, DI registrar
const apiReview = await runChurnReview(`
diff --git a/src/invoice.js b/src/invoice.js
--- a/src/invoice.js
+++ b/src/invoice.js
@@ -1,2 +1,3 @@
+export function computeInvoiceTotal(items) { return items.length; }
diff --git a/Services/PricingService.cs b/Services/PricingService.cs
--- a/Services/PricingService.cs
+++ b/Services/PricingService.cs
@@ -1,2 +1,3 @@
+    public decimal CalculateDiscountRate(Customer c) => 0m;
diff --git a/bin/tool.mjs b/bin/tool.mjs
--- a/bin/tool.mjs
+++ b/bin/tool.mjs
@@ -1,2 +1,4 @@
+function runToolCommand(argv) { return argv; }
+async function main() {}
diff --git a/Composition/AppRegistrar.cs b/Composition/AppRegistrar.cs
--- a/Composition/AppRegistrar.cs
+++ b/Composition/AppRegistrar.cs
@@ -1,2 +1,3 @@
+    private static void WireRepositories(IServiceCollection services) {}
`);
ok(churnKinds(apiReview).length === 0, `0 churn false positives on public API / CLI entrypoint / DI registrar (got: ${churnKinds(apiReview).map(f => f.message).join(" | ")})`);

// Negative 2: internal helper called within the diff, and one with an existing repo caller
const calledReview = await runChurnReview(`
diff --git a/src/amounts.js b/src/amounts.js
--- a/src/amounts.js
+++ b/src/amounts.js
@@ -1,2 +1,5 @@
+function normalizeAmount(v) { return Number(v) || 0; }
+export function sumAmounts(list) { return list.reduce((a, v) => a + normalizeAmount(v), 0); }
diff --git a/src/rows.js b/src/rows.js
--- a/src/rows.js
+++ b/src/rows.js
@@ -1,2 +1,3 @@
+function pruneStaleRows(rows) { return rows.filter(Boolean); }
`);
ok(churnKinds(calledReview).length === 0, `0 churn false positives when helper is called in diff or repo (got: ${churnKinds(calledReview).map(f => f.message).join(" | ")})`);

// Negative 3: test helpers in test/ are ignored, even when they mirror helper names
const testHelperReview = await runChurnReview(`
diff --git a/test/helpers.mjs b/test/helpers.mjs
--- a/test/helpers.mjs
+++ b/test/helpers.mjs
@@ -1,2 +1,4 @@
+function makeFakeOrderFixture() { return {}; }
+export function FormatVnDate(d) { return String(d); }
`);
ok(churnKinds(testHelperReview).length === 0, "test/ helpers ignored by churn guard (0 false positives)");

// Negative 4: opposite prefixes, singular/plural pairs, [RelayCommand], markdown snippets, and no .zero-gate cache side effect
fs.writeFileSync(
  path.join(churnRepo, "Utils", "htmlUtils.js"),
  "export function escapeHtml(s) { return s; }\nexport function getUserById(id) { return id; }\n"
);
const semanticPairReview = await runChurnReview(`
diff --git a/src/render.js b/src/render.js
--- a/src/render.js
+++ b/src/render.js
@@ -1,2 +1,4 @@
+export function unescapeHtml(s) { return s; }
+export function getUserByIds(ids) { return ids; }
`);
ok(semanticPairReview.findings.filter(f => f.category === "DUPLICATE_HELPER_SYMBOL").length === 0,
  `opposite prefix / plural pairs are not flagged as duplicate helpers (got: ${semanticPairReview.findings.filter(f => f.category === "DUPLICATE_HELPER_SYMBOL").map(f => f.message).join(" | ")})`);

const relayCmdReview = await runChurnReview(`
diff --git a/ViewModels/OrderViewModel.cs b/ViewModels/OrderViewModel.cs
--- a/ViewModels/OrderViewModel.cs
+++ b/ViewModels/OrderViewModel.cs
@@ -1,2 +1,5 @@
+    [RelayCommand]
+    private async Task SaveOrder() { await Task.CompletedTask; }
diff --git a/Views/OrderView.xaml b/Views/OrderView.xaml
--- a/Views/OrderView.xaml
+++ b/Views/OrderView.xaml
@@ -1,2 +1,3 @@
+    <Button Command="{Binding SaveOrderCommand}" />
`);
ok(relayCmdReview.findings.filter(f => f.category === "ORPHAN_NEW_SYMBOL").length === 0,
  `[RelayCommand] method is not flagged as orphan (got: ${relayCmdReview.findings.filter(f => f.category === "ORPHAN_NEW_SYMBOL").map(f => f.message).join(" | ")})`);

const mdExampleReview = await runChurnReview(`
diff --git a/docs/guide.md b/docs/guide.md
--- a/docs/guide.md
+++ b/docs/guide.md
@@ -1,2 +1,5 @@
+\`\`\`js
+function computeInvoiceExample(items) {
+  return items.length;
+}
+\`\`\`
`);
ok(mdExampleReview.findings.filter(f => f.category === "ORPHAN_NEW_SYMBOL").length === 0,
  `markdown sample code is not flagged as orphan (got: ${mdExampleReview.findings.filter(f => f.category === "ORPHAN_NEW_SYMBOL").map(f => f.message).join(" | ")})`);
ok(!fs.existsSync(path.join(churnRepo, ".zero-gate")), "reviewCode churn guard does not write .zero-gate cache directory");

fs.rmSync(churnRepo, { recursive: true, force: true });

// Cleanup
fs.rmSync(tempRepo, { recursive: true, force: true });

console.log("\nall z-gate tests passed!");
