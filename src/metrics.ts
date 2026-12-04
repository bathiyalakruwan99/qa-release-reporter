import { python_repr } from "./json";
import { DataIssue, Records } from "./load";

export const DEFINITIONS = {
  test_statuses: "Valid statuses are passed, failed, blocked, and not_run. Other statuses "
    + "raise unknown_status and count only in planned and unknown.",
  planned: "Number of distinct test IDs.",
  executed: "Passed plus failed tests.",
  pass_rate: "Passed divided by executed. Blocked and not_run are reported separately.",
  requirement_coverage: "Requirements with at least one linked test divided by all requirements.",
  executed_coverage: "Requirements with at least one linked passed or failed test divided by all requirements.",
  open_blockers: "Number of issues with status open and blocking true.",
  metric_values: "Counts have denominator 1. Rates are N/A when there are no planned tests "
    + "or when the denominator is zero. Numeric values are rounded to four decimals. "
    + "Gates compare against unrounded ratios.",
};

export type Metric = { numerator: number; denominator: number; value: number | "N/A" };
type TestStatus = "passed" | "failed" | "blocked" | "not_run";
const STATUSES = new Set<unknown>(["passed", "failed", "blocked", "not_run"]);

function _metric(numerator: number, denominator: number, available = true): Metric {
  if (!denominator || !available) return { numerator, denominator, value: "N/A" };
  const ratio = numerator / denominator;
  // A binary float halfway between four-place decimals is an odd multiple of 1/32.
  // Python rounds ties to even, whereas toFixed rounds positive ties up.
  const value = ratio * 32 % 2 === 1
    ? Math.round((ratio * 10000) / 2) * 2 / 10000
    : Number(ratio.toFixed(4));
  return { numerator, denominator, value };
}

function _count(number: number): Metric {
  return { numerator: number, denominator: 1, value: number };
}

export function calculate_metrics(tests: Records, issues: Records, requirements: Records, data_issues: DataIssue[]) {
  const tests_by_status = { passed: 0, failed: 0, blocked: 0, not_run: 0, unknown: 0 };
  const requirement_rows = new Map(Array.from(requirements, ([id, record]) => [id, {
    id, title: record.title ?? null, tests: 0, executed_tests: 0, covered: false, executed: false,
  }]));

  for (const [id, test] of tests) {
    const status = test.status;
    const valid_status = STATUSES.has(status);
    tests_by_status[valid_status ? status as TestStatus : "unknown"]++;
    if (!valid_status && Object.hasOwn(test, "status")) {
      data_issues.push({ type: "unknown_status", id, detail: "Unrecognized test status " + python_repr(status) });
    }
    if (typeof test.requirement !== "string") continue;
    const row = requirement_rows.get(test.requirement);
    if (!row) {
      data_issues.push({
        type: "unknown_requirement", id, detail: "Test links to unknown requirement " + python_repr(test.requirement),
      });
    } else if (valid_status) {
      row.tests++;
      row.covered = true;
      if (status === "passed" || status === "failed") {
        row.executed_tests++;
        row.executed = true;
      }
    }
  }

  const rows = Array.from(requirement_rows.values());
  const passed = tests_by_status.passed;
  const executed = passed + tests_by_status.failed;
  const open_blockers = Array.from(issues.values()).filter(
    (issue) => issue.status === "open" && issue.blocking === true,
  ).length;
  const metrics = {
    planned: _count(tests.size),
    executed: _count(executed),
    pass_rate: _metric(passed, executed),
    requirement_coverage: _metric(rows.filter((row) => row.covered).length, rows.length, tests.size > 0),
    executed_coverage: _metric(rows.filter((row) => row.executed).length, rows.length, tests.size > 0),
    open_blockers: _count(open_blockers),
  };
  return { metrics, tests_by_status, requirements: rows };
}
