import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { existsSync, mkdtempSync, readFileSync, readdirSync, rmdirSync, unlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { test, TestContext } from "node:test";
import { load_jira, load_playwright } from "../src/adapters";
import { DataIssue } from "../src/load";
import { render_html, write_html_report } from "../src/html";
import { build_report } from "../src/report";

const CLI = resolve(__dirname, "../src/cli.js");
const SAMPLES = resolve(__dirname, "../../samples");
const PLAYWRIGHT = join(SAMPLES, "playwright", "results.json");
const REQUIREMENT_MAP = join(SAMPLES, "playwright", "requirement-map.json");
const JIRA = join(SAMPLES, "jira", "issues.csv");
const PASSING_TEST = { id: "T1", requirement: "R1", status: "passed" };
const REQUIREMENT = { id: "R1", title: "Checkout" };
const ISSUE = { id: "BUG-1", severity: "medium", status: "closed", blocking: false,
  module: "checkout", assignee: "Developer A" };
const POLICY = { max_open_blockers: 0, min_pass_rate: 0.95, min_executed_coverage: 0.9, missing_data: "not_met" };

function remove_directory(directory: string) {
  for (const entry of readdirSync(directory, { withFileTypes: true })) {
    const path = join(directory, entry.name);
    if (entry.isDirectory()) remove_directory(path);
    else unlinkSync(path);
  }
  rmdirSync(directory);
}

function temp_dir(context: TestContext) {
  const directory = mkdtempSync(join(tmpdir(), "qa-release-test-"));
  context.after(() => remove_directory(directory));
  return directory;
}

function run_cli(directory: string, ...args: string[]) {
  const result = spawnSync(process.execPath, [CLI, ...args], { cwd: directory, encoding: "utf8" });
  if (result.error) throw result.error;
  return { status: result.status, stdout: result.stdout.replaceAll("\r\n", "\n"), stderr: result.stderr.replaceAll("\r\n", "\n") };
}

function write_inputs(directory: string, overrides: Record<string, unknown> = {}) {
  const inputs = { tests: [PASSING_TEST], issues: [], requirements: [REQUIREMENT], policy: POLICY, ...overrides };
  return Object.entries(inputs).flatMap(([name, records]) => {
    const path = join(directory, name + ".json");
    writeFileSync(path, JSON.stringify(records), "utf8");
    return ["--" + name, path];
  });
}

function read_json(path: string) {
  return JSON.parse(readFileSync(path, "utf8"));
}

function read_report(directory: string) {
  return read_json(join(directory, "reports", "release-report.json"));
}

test("test_sample_cli", (context) => {
  const directory = temp_dir(context);
  const result = run_cli(directory, "--sample");
  assert.equal(result.status, 1);
  assert.equal(result.stderr, "");
  assert.match(result.stdout, /pass_rate: 1\/2 = 0\.5 \(NOT_MET\)/);
  assert.match(result.stdout, /executed_coverage: 1\/3 = 0\.3333 \(NOT_MET\)/);
  const report = read_report(directory);
  assert.match(report.generated_at, /\+00:00$/);
  assert.ok(Number.isFinite(Date.parse(report.generated_at)));
  assert.equal(report.recommendation, "Gates not met: open_blockers, pass_rate, executed_coverage (advisory \u2014 not a release approval).");
});

test("test_passing_custom_cli", (context) => {
  const directory = temp_dir(context);
  const out = join(directory, "custom", "report.json");
  const result = run_cli(directory, ...write_inputs(directory), "--out", out);
  assert.equal(result.status, 0);
  assert.equal(result.stderr, "");
  assert.match(result.stdout, /pass_rate: 1\/1 = 1\.0 \(MET\)/);
  const report = read_json(out);
  assert.equal(report.inputs.tests, join(directory, "tests.json"));
  assert.equal(report.recommendation, "All gates met (advisory).");
});

for (const [name, contents] of [
  ["missing", null], ["invalid_json", "["], ["invalid_constant", "[NaN]"], ["wrong_type", "{}"],
] as const) {
  test("test_cli_input_errors[" + name + "]", (context) => {
    const directory = temp_dir(context);
    const args = write_inputs(directory);
    const path = join(directory, "tests.json");
    if (contents === null) unlinkSync(path);
    else writeFileSync(path, contents, "utf8");
    const result = run_cli(directory, ...args);
    assert.equal(result.status, 2);
    assert.equal(result.stdout, "");
    assert.match(result.stderr, /^error: [^\n]*tests\.json[^\n]*\n$/);
    assert.ok(!existsSync(join(directory, "reports")));
  });
}

test("test_empty_tests_make_all_rates_unavailable", (context) => {
  const directory = temp_dir(context);
  assert.equal(run_cli(directory, ...write_inputs(directory, { tests: [] })).status, 1);
  const { metrics } = read_report(directory);
  for (const name of ["pass_rate", "requirement_coverage", "executed_coverage"]) {
    assert.equal(metrics[name].value, "N/A");
  }
  assert.equal(metrics.requirement_coverage.denominator, 1);
});

test("test_duplicate_ids_and_missing_fields_are_reported", (context) => {
  const directory = temp_dir(context);
  const args = write_inputs(directory, {
    tests: [PASSING_TEST, { ...PASSING_TEST, status: "failed" }],
    issues: [ISSUE, { ...ISSUE, status: "open", blocking: true }],
    requirements: [{ id: "R1" }, REQUIREMENT],
  });
  assert.equal(run_cli(directory, ...args).status, 0);
  const report = read_report(directory);
  assert.equal(report.metrics.planned.value, 1);
  assert.equal(report.metrics.pass_rate.value, 1);
  assert.equal(report.metrics.open_blockers.value, 0);
  const raw = readFileSync(join(directory, "reports", "release-report.json"), "utf8");
  assert.match(raw, /"planned": \{[^}]*"value": 1\s*\}/);
  assert.match(raw, /"pass_rate": \{[^}]*"value": 1\.0\s*\}/);
  assert.match(raw, /"open_blockers": \{[^}]*"value": 0\s*\}/);
  assert.equal(report.requirements[0].title, null);
  assert.deepEqual(report.data_issues.map(({ type, id }: DataIssue) => [type, id]), [
    ["duplicate_test_id", "T1"], ["duplicate_issue_id", "BUG-1"],
    ["missing_field", "R1"], ["duplicate_requirement_id", "R1"],
  ]);
});

for (const [override, issue_type] of [
  [{ status: "skipped" }, "unknown_status"],
  [{ requirement: "R9" }, "unknown_requirement"],
] as const) {
  test("test_bad_test_data_blocks_affected_gates[" + issue_type + "]", (context) => {
    const directory = temp_dir(context);
    const tests = [PASSING_TEST, { ...PASSING_TEST, id: "T2", ...override }];
    assert.equal(run_cli(directory, ...write_inputs(directory, { tests })).status, 1);
    const report = read_report(directory);
    assert.deepEqual(report.data_issues.map(({ type, id }: DataIssue) => [type, id]), [[issue_type, "T2"]]);
    assert.equal(report.metrics.pass_rate.value, 1);
    assert.equal(report.metrics.executed_coverage.value, 1);
    for (const gate of report.gates.filter(({ name }: { name: string }) => name !== "open_blockers")) {
      assert.equal(gate.status, "NOT_MET");
      assert.equal(gate.reason, "data issues affect this metric");
    }
  });
}

test("test_real_playwright_sample", () => {
  const data_issues: DataIssue[] = [];
  const records = load_playwright(PLAYWRIGHT, data_issues, REQUIREMENT_MAP);
  assert.equal(records.size, 12);
  assert.equal(new Set(Array.from(records.values(), (record) => record.id)).size, 12);
  assert.equal(Array.from(records.values()).filter((record) => record.status === "passed").length, 11);
  const known_bug = records.get("api/errors.spec.ts > rejects an unknown sort column without a server error [chromium]")!;
  assert.equal(known_bug.status, "failed");
  assert.equal(known_bug.known_issue, "Known bug TS-002: unknown sort column returns HTTP 500");
  for (const [id, record] of records) {
    assert.equal(record.requirement, id.startsWith("api/errors.spec.ts > ") ? "R2" : "R3");
  }
  assert.deepEqual(data_issues, []);
});

test("test_nested_playwright_projects_and_unlinked_tests", (context) => {
  const directory = temp_dir(context);
  const path = join(directory, "playwright.json");
  const file = "api/errors.spec.ts";
  const spec = {
    file, title: "retries by project", tags: ["@smoke", "@R1"],
    tests: [
      { projectName: "chromium", results: [{ status: "failed" }, { status: "passed" }] },
      { projectName: "firefox", results: [{ status: "skipped" }] },
    ],
  };
  const unlinked = {
    file: "other.spec.ts", title: "unlinked",
    tests: [{ projectName: "chromium", results: [{ status: "passed" }] }],
  };
  writeFileSync(path, JSON.stringify({ suites: [{ suites: [{ specs: [spec, unlinked] }] }] }), "utf8");
  const data_issues: DataIssue[] = [];
  const records = load_playwright(path, data_issues, REQUIREMENT_MAP);
  const retried = records.get(file + " > retries by project [chromium]")!;
  const skipped = records.get(file + " > retries by project [firefox]")!;
  const unlinked_id = "other.spec.ts > unlinked [chromium]";
  assert.deepEqual([retried.status, retried.flaky, retried.requirement], ["passed", true, "R1"]);
  assert.deepEqual([skipped.status, skipped.requirement], ["not_run", "R1"]);
  assert.ok(!Object.hasOwn(skipped, "flaky"));
  assert.ok(!Object.hasOwn(records.get(unlinked_id)!, "requirement"));
  assert.deepEqual(data_issues.map(({ type, id }) => [type, id]), [["unlinked_test", unlinked_id]]);

  const args = write_inputs(directory, { policy: { ...POLICY, min_pass_rate: 1, min_executed_coverage: 1 } });
  assert.equal(run_cli(directory, "--playwright", path, ...args.slice(2)).status, 0);
  const report = read_report(directory);
  assert.equal(report.flaky, 1);
  assert.equal(report.unlinked, 1);
  assert.deepEqual(report.metrics.pass_rate, { numerator: 2, denominator: 2, value: 1 });
});

for (const result_status of ["failed", "timedOut", "interrupted"]) {
  test("test_playwright_last_result_controls_failure[" + result_status + "]", (context) => {
    const path = join(temp_dir(context), "playwright.json");
    const result = { projectName: "chromium", results: [{ status: "passed" }, { status: result_status }] };
    const spec = { file: "example.spec.ts", title: "fails", tags: ["@R1"], tests: [result] };
    writeFileSync(path, JSON.stringify({ suites: [{ specs: [spec] }] }), "utf8");
    const id = "example.spec.ts > fails [chromium]";
    assert.deepEqual(load_playwright(path, []), new Map([[id, { id, requirement: "R1", status: "failed" }]]));
  });
}

test("test_jira_sample_mappings", () => {
  const data_issues: DataIssue[] = [];
  const records = load_jira(JIRA, data_issues);
  const fields = ["severity", "status", "blocking", "module", "assignee"];
  assert.deepEqual(Object.fromEntries(Array.from(records, ([key, record]) => [
    key, fields.map((field) => record[field]),
  ])), {
    "TOY-1": ["critical", "open", true, "checkout", "Developer A"],
    "TOY-2": ["medium", "closed", false, "catalog", "Developer B"],
    "TOY-3": ["high", "open", true, "checkout", "Unassigned"],
    "TOY-4": ["low", "closed", false, "auth", "Developer A"],
  });
  assert.deepEqual(data_issues, []);
});

test("test_jira_bom_csv_fields_and_unknown_priority", (context) => {
  const path = join(temp_dir(context), "jira.csv");
  const summary = '=HYPERLINK("https://example.test","<b>text</b>")';
  const rows = [
    ["Issue key", "Summary", "Priority", "Status", "Labels", "Component/s", "Assignee"],
    ["TOY-1", summary, "Blocker", "Resolved", "ui, release-blocker", "auth, catalog", ""],
    ["TOY-2", "Low priority", "Lowest", "Reopened", "release-blocker-extra", "catalog", ""],
    ["TOY-3", "Unmapped\r\npriority", "Other", "To Do", "-", "auth", "Developer A"],
  ];
  const csv = rows.map((row) => row.map((cell) => '"' + cell.replaceAll('"', '""') + '"').join(",")).join("\r\n");
  writeFileSync(path, "\ufeff" + csv + "\r\n", "utf8");
  const data_issues: DataIssue[] = [];
  const records = load_jira(path, data_issues);
  assert.deepEqual(records.get("TOY-1"), {
    id: "TOY-1", summary, severity: "critical", status: "closed", blocking: true, module: "auth", assignee: "Unassigned",
  });
  assert.equal(records.get("TOY-2")!.severity, "low");
  assert.equal(records.get("TOY-2")!.blocking, false);
  assert.equal(records.get("TOY-3")!.summary, "Unmapped\r\npriority");
  assert.ok(!Object.hasOwn(records.get("TOY-3")!, "severity"));
  assert.deepEqual(data_issues.map(({ type, id }) => [type, id]), [["unknown_priority", "TOY-3"]]);
});

test("test_missing_jira_columns_exit_two", (context) => {
  const directory = temp_dir(context);
  const path = join(directory, "jira.csv");
  writeFileSync(path, "Issue key,Summary,Priority,Status,Labels\n", "utf8");
  const args = write_inputs(directory);
  const result = run_cli(directory, ...args.slice(0, 2), "--jira", path, ...args.slice(4));
  assert.equal(result.status, 2);
  assert.match(result.stderr, /missing required columns: Component\/s, Assignee/);
  assert.ok(!existsSync(join(directory, "reports")));
});

for (const [native, imported] of [["--tests", "--playwright"], ["--issues", "--jira"]]) {
  test("test_conflicting_sources_exit_two[" + native + "-" + imported + "]", (context) => {
    const result = run_cli(temp_dir(context), native, "native.json", imported, "imported");
    assert.equal(result.status, 2);
    assert.ok(result.stderr.includes(native) && result.stderr.includes(imported));
  });
}

test("test_import_cli_reports_match_native_metrics", (context) => {
  const directory = temp_dir(context);
  const result = run_cli(
    directory, "--playwright", PLAYWRIGHT, "--jira", JIRA, "--requirements", join(SAMPLES, "requirements.json"),
    "--policy", join(SAMPLES, "policy.json"), "--map", REQUIREMENT_MAP,
  );
  assert.equal(result.status, 1);
  assert.equal(result.stderr, "");
  assert.match(result.stdout, /open_blockers: 2 \(NOT_MET\)/);
  assert.match(result.stdout, /pass_rate: 11\/12 = 0\.9167 \(NOT_MET\)/);
  const report = read_report(directory);
  assert.equal(report.requirements.find(({ id }: { id: string }) => id === "R1").tests, 0);
  assert.equal(report.tests_by_status.failed, 1);
  assert.equal(report.flaky, 0);
  assert.equal(report.unlinked, 0);
  assert.match(report.definitions.imports, /timedOut/);
  assert.match(report.definitions.imports, /release-blocker/);
  assert.ok(existsSync(join(directory, "reports", "release-report.html")));

  const args = write_inputs(directory, {
    tests: Array.from(load_playwright(PLAYWRIGHT, [], REQUIREMENT_MAP).values()),
    issues: Array.from(load_jira(JIRA, []).values()),
    requirements: read_json(join(SAMPLES, "requirements.json")),
  });
  assert.equal(run_cli(directory, ...args).status, 1);
  const native = read_report(directory);
  for (const field of ["metrics", "gates", "requirements", "tests_by_status", "issues_by_severity", "recommendation"]) {
    assert.deepEqual(native[field], report[field], field);
  }
});

for (const html_path of ["reports/release-report.html", "custom/quality.html"]) {
  test("test_sample_html[" + html_path + "]", (context) => {
    const directory = temp_dir(context);
    const args = html_path.startsWith("reports/") ? [] : ["--html", html_path];
    const result = run_cli(directory, "--sample", ...args);
    assert.equal(result.status, 1);
    assert.equal(result.stderr, "");
    const html = readFileSync(join(directory, html_path), "utf8");
    const report = read_report(directory);
    assert.ok(html.includes(report.generated_at));
    assert.ok(html.includes(report.recommendation));
    assert.ok(html.includes("Advisory \u2014 not a release approval"));
    assert.equal((html.match(/>NOT MET<\/td>/g) ?? []).length, 3);
    assert.ok(html.includes("0.5 (1/2)"));
    assert.ok(html.includes("0.3333 (1/3)"));
    assert.ok(!html.includes("http://") && !html.includes("https://"));
    assert.equal(read_report(directory).gates.filter(({ status }: { status: string }) => status === "NOT_MET").length, 3);
  });
}

test("test_html_preserves_na_and_exit_codes", (context) => {
  const directory = temp_dir(context);
  const args = write_inputs(directory, { tests: [] });
  const native = run_cli(directory, ...args);
  assert.equal(native.status, 1);
  assert.equal(native.stderr, "");
  assert.ok(!existsSync(join(directory, "reports", "release-report.html")));

  const path = join(directory, "report.html");
  const result = run_cli(directory, ...args, "--html", path);
  assert.equal(result.status, 1);
  assert.equal(result.stderr, "");
  const html = readFileSync(path, "utf8");
  assert.equal((html.match(/<td>\s*N\/A\s*<\/td>/g) ?? []).length, 5);
  assert.ok(!html.includes("N/A ("));
  const report = read_report(directory);
  assert.equal(Object.values(report.metrics).filter((metric) => (metric as { value: unknown }).value === "N/A").length, 3);
  assert.equal(report.gates.filter(({ actual }: { actual: unknown }) => actual === "N/A").length, 2);

  unlinkSync(join(directory, "tests.json"));
  const failure = run_cli(directory, ...args, "--html", path);
  assert.equal(failure.status, 2);
  assert.match(failure.stderr, /^error:/);
  assert.equal(readFileSync(path, "utf8"), html);
});

test("test_html_cannot_overwrite_json", (context) => {
  const directory = temp_dir(context);
  const path = "reports/release-report.json";
  const result = run_cli(directory, "--sample", "--html", path);
  assert.equal(result.status, 2);
  assert.match(result.stderr, /^error: --out and --html must use different paths/);
  assert.ok(!existsSync(join(directory, path)));
});

test("test_untrusted_report_text_is_escaped", (context) => {
  const directory = temp_dir(context);
  const payload = '<script>alert(1)</script> "onmouseover=';
  const duplicate = { ...PASSING_TEST, id: "test " + payload };
  const args = write_inputs(directory, {
    tests: [duplicate, duplicate],
    requirements: [{ ...REQUIREMENT, title: "requirement " + payload }],
    issues: [{ ...ISSUE, assignee: "assignee " + payload }],
  });
  const path = join(directory, "report.html");
  assert.equal(run_cli(directory, ...args, "--html", path).status, 0);
  const html = readFileSync(path, "utf8");
  for (const field of ["test", "requirement", "assignee"]) {
    assert.ok(html.includes(field + " &lt;script&gt;alert(1)&lt;/script&gt; &#34;onmouseover="));
  }
  assert.ok(!html.includes("<script>"));
  assert.ok(!html.includes('"onmouseover='));
  assert.equal((html.match(/>MET<\/td>/g) ?? []).length, 3);
});

test("test_renderer_never_inserts_unescaped_report_text", () => {
  const report = build_sample_report();
  const payload = `<&>"'`;
  const escaped = "&lt;&amp;&gt;&#34;&#39;";
  report.generated_at = "time" + payload;
  report.recommendation = "recommendation" + payload;
  report.gates[0].reason = "reason" + payload;
  report.gates[0].status = "status" + payload;
  report.requirements[0].id = "requirement-id" + payload;
  report.requirements[0].title = "title" + payload;
  report.data_issues.push({ type: "issue-type" + payload, id: "issue-id" + payload, detail: "detail" + payload });
  Object.assign(report.definitions, { ["definition-key" + payload]: "definition-text" + payload });
  Object.assign(report.metrics, { ["metric-key" + payload]: report.metrics.planned });
  Object.assign(report.tests_by_status, { ["test-status" + payload]: 1 });
  for (const [label, counts] of [
    ["severity", report.issues_by_severity], ["issue-status", report.issues_by_status],
    ["module", report.issues_by_module], ["assignee", report.issues_by_assignee],
  ] as const) {
    counts.set(label + payload, 1);
  }

  const html = render_html(report);
  assert.ok(!html.includes(payload));
  assert.ok(html.includes(`<time datetime="time${escaped}">time${escaped}</time>`));
  assert.ok(html.includes(`class="gate-status status${escaped}">status${escaped}</td>`));
  for (const label of ["recommendation", "reason", "requirement-id", "title", "issue-type", "issue-id",
    "detail", "definition-key", "definition-text", "metric-key", "test-status",
    "severity", "issue-status", "module", "assignee"]) {
    assert.ok(html.includes(label + escaped), label);
  }
});

function build_sample_report() {
  return build_report({
    tests: join(SAMPLES, "tests.json"),
    issues: join(SAMPLES, "issues.json"),
    requirements: join(SAMPLES, "requirements.json"),
    policy: join(SAMPLES, "policy.json"),
  });
}

test("test_html_rejects_missing_report_fields", (context) => {
  const path = join(temp_dir(context), "report.html");
  const report = build_sample_report();
  Reflect.deleteProperty(report.requirements[0], "title");
  assert.throws(() => write_html_report(report, path), { name: "TypeError", message: /title/ });
  assert.ok(!existsSync(path));
});
