from pathlib import Path

from release_reporter.metrics import calculate_metrics
from release_reporter.report import build_report


def test_sample_metrics():
    samples = Path(__file__).resolve().parents[1] / "samples"
    report = build_report(**{
        name: samples / f"{name}.json"
        for name in ("tests", "issues", "requirements", "policy")
    })
    assert report["metrics"] == {
        "planned": {"numerator": 4, "denominator": 1, "value": 4.0},
        "executed": {"numerator": 2, "denominator": 1, "value": 2.0},
        "pass_rate": {"numerator": 1, "denominator": 2, "value": 0.5},
        "requirement_coverage": {"numerator": 2, "denominator": 3, "value": 0.6667},
        "executed_coverage": {"numerator": 1, "denominator": 3, "value": 0.3333},
        "open_blockers": {"numerator": 1, "denominator": 1, "value": 1.0},
    }
    assert report["tests_by_status"] == dict(passed=1, failed=1, blocked=1, not_run=1, unknown=0)
    assert report["issues_by_severity"] == {"critical": 1, "medium": 1}
    assert report["issues_by_status"] == {"open": 1, "closed": 1}
    assert report["issues_by_module"] == {"checkout": 1, "catalog": 1}
    assert report["issues_by_assignee"] == {"Developer A": 1, "Developer B": 1}
    assert report["requirements"] == [
        dict(id="R1", title="Checkout", tests=2, executed_tests=2, covered=True, executed=True),
        dict(id="R2", title="Catalog", tests=2, executed_tests=0, covered=True, executed=False),
        dict(id="R3", title="Authentication", tests=0, executed_tests=0, covered=False, executed=False),
    ]
    assert report["data_issues"] == []
    assert {gate["name"]: gate["status"] for gate in report["gates"]} == dict(
        open_blockers="NOT_MET", pass_rate="NOT_MET", executed_coverage="NOT_MET"
    )


def test_unknown_status_counts_only_as_planned_and_unknown():
    data_issues = []
    metrics, counts, rows = calculate_metrics(
        {"T1": {"status": "skipped", "requirement": "R1"}},
        {}, {"R1": {"title": "Checkout"}}, data_issues,
    )
    assert counts == dict(passed=0, failed=0, blocked=0, not_run=0, unknown=1)
    assert metrics["planned"]["value"] == 1.0
    assert metrics["executed"]["value"] == 0.0
    assert metrics["pass_rate"] == {"numerator": 0, "denominator": 0, "value": "N/A"}
    assert rows[0]["tests"] == 0
    assert [(issue["type"], issue["id"]) for issue in data_issues] == [("unknown_status", "T1")]
