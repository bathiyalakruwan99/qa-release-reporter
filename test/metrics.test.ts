import assert from "node:assert/strict";
import { resolve, join } from "node:path";
import { test } from "node:test";
import { evaluate_gates } from "../src/gates";
import { DataIssue, Policy, Records } from "../src/load";
import { calculate_metrics } from "../src/metrics";
import { build_report } from "../src/report";

const POLICY: Policy = { max_open_blockers: 1, min_pass_rate: 0.95, min_executed_coverage: 0.9, missing_data: "not_met" };

function good_metrics() {
  return {
    open_blockers: { numerator: 1, denominator: 1, value: 1 },
    pass_rate: { numerator: 95, denominator: 100, value: 0.95 },
    executed_coverage: { numerator: 9, denominator: 10, value: 0.9 },
  };
}

for (const [passed, executed, value, status] of [
  [95, 100, 0.95, "MET"],
  [9499, 10000, 0.9499, "NOT_MET"],
  [94999, 100000, 0.95, "NOT_MET"],
] as const) {
  test("test_pass_rate_boundaries[" + [passed, executed, value, status].join("-") + "]", () => {
    const metrics = good_metrics();
    metrics.pass_rate = { numerator: passed, denominator: executed, value };
    const gates = new Map(evaluate_gates(metrics, POLICY, []).map((gate) => [gate.name, gate]));
    assert.equal(gates.get("pass_rate")!.status, status);
    assert.equal(gates.get("open_blockers")!.status, "MET");
    assert.equal(gates.get("executed_coverage")!.status, "MET");
  });
}

test("test_zero_executed_tests", () => {
  const tests: Records = new Map([["T1", { status: "blocked", requirement: "R1" }]]);
  const requirements: Records = new Map([["R1", { title: "Checkout" }]]);
  const { metrics } = calculate_metrics(tests, new Map(), requirements, []);
  const gates = new Map(evaluate_gates(metrics, POLICY, []).map((gate) => [gate.name, gate]));
  assert.equal(gates.get("pass_rate")!.actual, "N/A");
  assert.equal(gates.get("pass_rate")!.status, "NOT_MET");
  assert.equal(metrics.executed_coverage.value, 0);
});

for (const type of ["unknown_status", "unknown_requirement"]) {
  test("test_data_issues_fail_affected_gates[" + type + "]", () => {
    const gates = new Map(evaluate_gates(good_metrics(), POLICY, [{ type }]).map((gate) => [gate.name, gate]));
    for (const name of ["pass_rate", "executed_coverage"] as const) {
      assert.equal(gates.get(name)!.status, "NOT_MET");
      assert.equal(gates.get(name)!.reason, "data issues affect this metric");
    }
    assert.equal(gates.get("open_blockers")!.status, "MET");
  });
}

test("test_sample_metrics", () => {
  const samples = resolve(__dirname, "../../samples");
  const report = build_report({
    tests: join(samples, "tests.json"), issues: join(samples, "issues.json"),
    requirements: join(samples, "requirements.json"), policy: join(samples, "policy.json"),
  });
  assert.deepEqual(report.metrics, {
    planned: { numerator: 4, denominator: 1, value: 4 },
    executed: { numerator: 2, denominator: 1, value: 2 },
    pass_rate: { numerator: 1, denominator: 2, value: 0.5 },
    requirement_coverage: { numerator: 2, denominator: 3, value: 0.6667 },
    executed_coverage: { numerator: 1, denominator: 3, value: 0.3333 },
    open_blockers: { numerator: 1, denominator: 1, value: 1 },
  });
  assert.deepEqual(report.tests_by_status, { passed: 1, failed: 1, blocked: 1, not_run: 1, unknown: 0 });
  assert.deepEqual(Object.fromEntries(report.issues_by_severity), { critical: 1, medium: 1 });
  assert.deepEqual(Object.fromEntries(report.issues_by_status), { open: 1, closed: 1 });
  assert.deepEqual(Object.fromEntries(report.issues_by_module), { checkout: 1, catalog: 1 });
  assert.deepEqual(Object.fromEntries(report.issues_by_assignee), { "Developer A": 1, "Developer B": 1 });
  assert.deepEqual(report.requirements, [
    { id: "R1", title: "Checkout", tests: 2, executed_tests: 2, covered: true, executed: true },
    { id: "R2", title: "Catalog", tests: 2, executed_tests: 0, covered: true, executed: false },
    { id: "R3", title: "Authentication", tests: 0, executed_tests: 0, covered: false, executed: false },
  ]);
  assert.deepEqual(report.data_issues, []);
  assert.deepEqual(Object.fromEntries(report.gates.map(({ name, status }) => [name, status])), {
    open_blockers: "NOT_MET", pass_rate: "NOT_MET", executed_coverage: "NOT_MET",
  });
});

test("test_unknown_status_counts_only_as_planned_and_unknown", () => {
  const data_issues: DataIssue[] = [];
  const { metrics, tests_by_status, requirements } = calculate_metrics(
    new Map([["T1", { status: "skipped", requirement: "R1" }]]),
    new Map(), new Map([["R1", { title: "Checkout" }]]), data_issues,
  );
  assert.deepEqual(tests_by_status, { passed: 0, failed: 0, blocked: 0, not_run: 0, unknown: 1 });
  assert.equal(metrics.planned.value, 1);
  assert.equal(metrics.executed.value, 0);
  assert.deepEqual(metrics.pass_rate, { numerator: 0, denominator: 0, value: "N/A" });
  assert.equal(requirements[0].tests, 0);
  assert.deepEqual(data_issues.map(({ type, id }) => [type, id]), [["unknown_status", "T1"]]);
});
