import { mkdirSync, writeFileSync } from "node:fs";
import { EOL } from "node:os";
import { dirname } from "node:path";
import { IMPORT_DEFINITIONS, load_jira, load_playwright } from "./adapters";
import { evaluate_gates } from "./gates";
import { JsonFloat, stringify_json } from "./json";
import { DataIssue, load_issues, load_policy, load_requirements, load_tests, Records } from "./load";
import { DEFINITIONS, calculate_metrics } from "./metrics";

type ReportInputs = {
  tests?: string;
  issues?: string;
  playwright?: string;
  jira?: string;
  requirements: string;
  policy: string;
  requirement_map?: string;
};

function _issue_counts(issues: Records, field: string): Map<string, number> {
  const counts = new Map<string, number>();
  for (const issue of issues.values()) {
    const value = issue[field];
    if (typeof value === "string") counts.set(value, (counts.get(value) ?? 0) + 1);
  }
  return new Map(Array.from(counts).sort(([a], [b]) => Buffer.compare(Buffer.from(a), Buffer.from(b))));
}

export function build_report(options: ReportInputs) {
  const { tests, issues, requirements, policy, playwright, jira, requirement_map } = options;
  const inputs = {
    [playwright === undefined ? "tests" : "playwright"]: playwright ?? tests!,
    [jira === undefined ? "issues" : "jira"]: jira ?? issues!,
    requirements,
    policy,
    ...(requirement_map === undefined ? {} : { map: requirement_map }),
  };
  const data_issues: DataIssue[] = [];
  const test_records = playwright === undefined
    ? load_tests(tests!, data_issues)
    : load_playwright(playwright, data_issues, requirement_map);
  const issue_records = jira === undefined ? load_issues(issues!, data_issues) : load_jira(jira, data_issues);
  const requirement_records = load_requirements(requirements, data_issues);
  const policy_rules = load_policy(policy, data_issues);
  const calculated = calculate_metrics(test_records, issue_records, requirement_records, data_issues);
  const gates = evaluate_gates(calculated.metrics, policy_rules, data_issues);
  const failed = gates.filter((gate) => gate.status === "NOT_MET").map((gate) => gate.name);
  const recommendation = failed.length
    ? "Gates not met: " + failed.join(", ") + " (advisory \u2014 not a release approval)."
    : "All gates met (advisory).";
  const definitions = {
    ...DEFINITIONS,
    ...(playwright !== undefined || jira !== undefined ? { imports: IMPORT_DEFINITIONS } : {}),
  };
  const import_counts = playwright === undefined ? {} : {
    flaky: Array.from(test_records.values()).filter((test) => test.flaky === true).length,
    unlinked: Array.from(test_records.values()).filter((test) => !Object.hasOwn(test, "requirement")).length,
  };
  return {
    generated_at: new Date().toISOString().replace(/Z$/, "+00:00"),
    inputs,
    definitions,
    metrics: calculated.metrics,
    tests_by_status: calculated.tests_by_status,
    ...import_counts,
    issues_by_severity: _issue_counts(issue_records, "severity"),
    issues_by_status: _issue_counts(issue_records, "status"),
    issues_by_module: _issue_counts(issue_records, "module"),
    issues_by_assignee: _issue_counts(issue_records, "assignee"),
    requirements: calculated.requirements,
    data_issues,
    gates,
    recommendation,
  };
}

export function write_report(report: ReturnType<typeof build_report>, path: string) {
  const metrics = Object.fromEntries(Object.entries(report.metrics).map(([name, metric]) => {
    const value = name.endsWith("_rate") || name.endsWith("_coverage") ? as_float(metric.value) : metric.value;
    return [name, { ...metric, value }];
  }));
  const gates = report.gates.map((gate) => ({
    ...gate,
    actual: gate.name === "open_blockers" ? gate.actual : as_float(gate.actual),
  }));
  mkdirSync(dirname(path), { recursive: true });
  writeFileSync(path, (stringify_json({ ...report, metrics, gates }) + "\n").replace(/\n/g, EOL), "utf8");
}

function as_float(value: number | "N/A") {
  return typeof value === "number" ? new JsonFloat(value) : value;
}
