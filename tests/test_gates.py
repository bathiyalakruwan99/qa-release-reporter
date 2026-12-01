import pytest

from release_reporter.gates import evaluate_gates
from release_reporter.metrics import calculate_metrics


POLICY = dict(max_open_blockers=1, min_pass_rate=0.95, min_executed_coverage=0.9, missing_data="not_met")


def good_metrics():
    return {
        "open_blockers": dict(numerator=1, denominator=1, value=1.0),
        "pass_rate": dict(numerator=95, denominator=100, value=0.95),
        "executed_coverage": dict(numerator=9, denominator=10, value=0.9),
    }


@pytest.mark.parametrize(("passed", "executed", "value", "status"), [
    (95, 100, 0.95, "MET"),
    (9499, 10000, 0.9499, "NOT_MET"),
    (94999, 100000, 0.95, "NOT_MET"),
])
def test_pass_rate_boundaries(passed, executed, value, status):
    metrics = good_metrics()
    metrics["pass_rate"] = dict(numerator=passed, denominator=executed, value=value)
    gates = {gate["name"]: gate for gate in evaluate_gates(metrics, POLICY, [])}
    assert gates["pass_rate"]["status"] == status
    assert gates["open_blockers"]["status"] == "MET"
    assert gates["executed_coverage"]["status"] == "MET"


def test_zero_executed_tests():
    tests = {"T1": {"status": "blocked", "requirement": "R1"}}
    metrics, _, _ = calculate_metrics(tests, {}, {"R1": {"title": "Checkout"}}, [])
    gates = {gate["name"]: gate for gate in evaluate_gates(metrics, POLICY, [])}
    assert gates["pass_rate"]["actual"] == "N/A"
    assert gates["pass_rate"]["status"] == "NOT_MET"
    assert metrics["executed_coverage"]["value"] == 0.0


@pytest.mark.parametrize("issue_type", ["unknown_status", "unknown_requirement"])
def test_data_issues_fail_affected_gates(issue_type):
    gates = {gate["name"]: gate for gate in evaluate_gates(good_metrics(), POLICY, [{"type": issue_type}])}
    for name in ("pass_rate", "executed_coverage"):
        assert gates[name]["status"] == "NOT_MET"
        assert gates[name]["reason"] == "data issues affect this metric"
    assert gates["open_blockers"]["status"] == "MET"
