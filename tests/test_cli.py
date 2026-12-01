import json
import subprocess
import sys
from datetime import datetime, timedelta
from pathlib import Path

import pytest


CLI = Path(__file__).resolve().parents[1] / "cli.py"
PASSING_TEST = dict(id="T1", requirement="R1", status="passed")
REQUIREMENT = dict(id="R1", title="Checkout")
ISSUE = dict(id="BUG-1", severity="medium", status="closed", blocking=False,
             module="checkout", assignee="Developer A")
POLICY = dict(max_open_blockers=0, min_pass_rate=0.95, min_executed_coverage=0.9, missing_data="not_met")


def run_cli(directory, *args):
    return subprocess.run(
        [sys.executable, "-X", "utf8", str(CLI), *args],
        cwd=directory, capture_output=True, encoding="utf-8", check=False,
    )


def write_inputs(directory, **overrides):
    inputs = dict(tests=[PASSING_TEST], issues=[], requirements=[REQUIREMENT], policy=POLICY)
    inputs.update(overrides)
    arguments = []
    for name, records in inputs.items():
        path = directory / f"{name}.json"
        path.write_text(json.dumps(records), encoding="utf-8")
        arguments.extend((f"--{name}", str(path)))
    return arguments


def read_report(directory):
    return json.loads((directory / "reports/release-report.json").read_text(encoding="utf-8"))


def test_sample_cli(tmp_path):
    result = run_cli(tmp_path, "--sample")
    assert result.returncode == 1
    assert result.stderr == ""
    assert "pass_rate: 1/2 = 0.5 (NOT_MET)" in result.stdout
    assert "executed_coverage: 1/3 = 0.3333 (NOT_MET)" in result.stdout
    report = read_report(tmp_path)
    assert datetime.fromisoformat(report["generated_at"]).utcoffset() == timedelta(0)
    assert report["recommendation"] == (
        "Gates not met: open_blockers, pass_rate, executed_coverage (advisory — not a release approval)."
    )


def test_passing_custom_cli(tmp_path):
    out = tmp_path / "custom/report.json"
    result = run_cli(tmp_path, *write_inputs(tmp_path), "--out", str(out))
    assert result.returncode == 0
    assert result.stderr == ""
    report = json.loads(out.read_text(encoding="utf-8"))
    assert report["inputs"]["tests"] == str(tmp_path / "tests.json")
    assert report["recommendation"] == "All gates met (advisory)."


@pytest.mark.parametrize("contents", [None, "[", "[NaN]", "{}"], ids=[
    "missing", "invalid_json", "invalid_constant", "wrong_type",
])
def test_cli_input_errors(tmp_path, contents):
    args = write_inputs(tmp_path)
    path = tmp_path / "tests.json"
    if contents is None:
        path.unlink()
    else:
        path.write_text(contents, encoding="utf-8")
    result = run_cli(tmp_path, *args)
    assert result.returncode == 2
    assert result.stdout == ""
    assert len(result.stderr.splitlines()) == 1
    assert "tests.json" in result.stderr
    assert not (tmp_path / "reports").exists()


def test_empty_tests_make_all_rates_unavailable(tmp_path):
    result = run_cli(tmp_path, *write_inputs(tmp_path, tests=[]))
    assert result.returncode == 1
    metrics = read_report(tmp_path)["metrics"]
    for name in ("pass_rate", "requirement_coverage", "executed_coverage"):
        assert metrics[name]["value"] == "N/A"
    assert metrics["requirement_coverage"]["denominator"] == 1


def test_duplicate_ids_and_missing_fields_are_reported(tmp_path):
    args = write_inputs(
        tmp_path,
        tests=[PASSING_TEST, dict(PASSING_TEST, status="failed")],
        issues=[ISSUE, dict(ISSUE, status="open", blocking=True)],
        requirements=[{"id": "R1"}, REQUIREMENT],
    )
    assert run_cli(tmp_path, *args).returncode == 0
    report = read_report(tmp_path)
    assert report["metrics"]["planned"]["value"] == 1
    assert isinstance(report["metrics"]["planned"]["value"], int)
    assert report["metrics"]["pass_rate"]["value"] == 1.0
    assert report["metrics"]["open_blockers"]["value"] == 0
    assert isinstance(report["metrics"]["open_blockers"]["value"], int)
    assert report["requirements"][0]["title"] is None
    assert [(issue["type"], issue["id"]) for issue in report["data_issues"]] == [
        ("duplicate_test_id", "T1"), ("duplicate_issue_id", "BUG-1"),
        ("missing_field", "R1"), ("duplicate_requirement_id", "R1"),
    ]


@pytest.mark.parametrize(("override", "issue_type"), [
    ({"status": "skipped"}, "unknown_status"),
    ({"requirement": "R9"}, "unknown_requirement"),
])
def test_bad_test_data_blocks_affected_gates(tmp_path, override, issue_type):
    tests = [PASSING_TEST, dict(PASSING_TEST, id="T2", **override)]
    assert run_cli(tmp_path, *write_inputs(tmp_path, tests=tests)).returncode == 1
    report = read_report(tmp_path)
    assert [(issue["type"], issue["id"]) for issue in report["data_issues"]] == [(issue_type, "T2")]
    assert report["metrics"]["pass_rate"]["value"] == 1.0
    assert report["metrics"]["executed_coverage"]["value"] == 1.0
    gates = {gate["name"]: gate for gate in report["gates"]}
    for name in ("pass_rate", "executed_coverage"):
        assert gates[name]["status"] == "NOT_MET"
        assert gates[name]["reason"] == "data issues affect this metric"
