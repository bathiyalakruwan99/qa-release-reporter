"""Build and write a JSON release report in a stable field order."""

import json
from collections import Counter
from datetime import UTC, datetime
from pathlib import Path

from release_reporter.gates import evaluate_gates
from release_reporter.load import load_issues, load_policy, load_requirements, load_tests
from release_reporter.metrics import DEFINITIONS, calculate_metrics


def _issue_counts(issues, field):
    return dict(sorted(Counter(issue[field] for issue in issues.values() if field in issue).items()))


def build_report(*, tests, issues, requirements, policy):
    inputs = {
        "tests": str(tests),
        "issues": str(issues),
        "requirements": str(requirements),
        "policy": str(policy),
    }
    data_issues = []
    test_records = load_tests(tests, data_issues)
    issue_records = load_issues(issues, data_issues)
    requirement_records = load_requirements(requirements, data_issues)
    policy_rules = load_policy(policy, data_issues)
    metrics, tests_by_status, requirement_rows = calculate_metrics(
        test_records, issue_records, requirement_records, data_issues
    )
    gates = evaluate_gates(metrics, policy_rules, data_issues)
    failed = [gate["name"] for gate in gates if gate["status"] == "NOT_MET"]
    recommendation = (
        f"Gates not met: {', '.join(failed)} (advisory — not a release approval)."
        if failed else "All gates met (advisory)."
    )
    return {
        "generated_at": datetime.now(UTC).isoformat(),
        "inputs": inputs,
        "definitions": DEFINITIONS,
        "metrics": metrics,
        "tests_by_status": tests_by_status,
        "issues_by_severity": _issue_counts(issue_records, "severity"),
        "issues_by_status": _issue_counts(issue_records, "status"),
        "issues_by_module": _issue_counts(issue_records, "module"),
        "issues_by_assignee": _issue_counts(issue_records, "assignee"),
        "requirements": requirement_rows,
        "data_issues": data_issues,
        "gates": gates,
        "recommendation": recommendation,
    }


def write_report(report, path):
    path = Path(path)
    path.parent.mkdir(parents=True, exist_ok=True)
    path.write_text(json.dumps(report, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")
