import csv
import json
from pathlib import Path

import pytest

from release_reporter.adapters import load_jira, load_playwright
from test_cli import POLICY, read_report, run_cli, write_inputs


SAMPLES = Path(__file__).resolve().parents[1] / "samples"
PLAYWRIGHT = SAMPLES / "playwright/results.json"
REQUIREMENT_MAP = SAMPLES / "playwright/requirement-map.json"
JIRA = SAMPLES / "jira/issues.csv"
JIRA_HEADER = ("Issue key", "Summary", "Priority", "Status", "Labels", "Component/s", "Assignee")


def test_real_playwright_sample():
    data_issues = []
    records = load_playwright(PLAYWRIGHT, data_issues, requirement_map=REQUIREMENT_MAP)

    assert len(records) == len({record["id"] for record in records.values()}) == 12
    assert sum(record["status"] == "passed" for record in records.values()) == 11
    known_bug = records["api/errors.spec.ts > rejects an unknown sort column without a server error [chromium]"]
    assert known_bug["status"] == "failed"
    assert known_bug["known_issue"] == "Known bug TS-002: unknown sort column returns HTTP 500"
    for record in records.values():
        expected = "R2" if record["id"].startswith("api/errors.spec.ts > ") else "R3"
        assert record["requirement"] == expected
    assert data_issues == []


def test_nested_playwright_projects_and_unlinked_tests(tmp_path):
    path = tmp_path / "playwright.json"
    file = "api/errors.spec.ts"
    spec = {
        "file": file,
        "title": "retries by project",
        "tags": ["@smoke", "@R1"],
        "tests": [
            {"projectName": "chromium", "results": [{"status": "failed"}, {"status": "passed"}]},
            {"projectName": "firefox", "results": [{"status": "skipped"}]},
        ],
    }
    unlinked = {
        "file": "other.spec.ts",
        "title": "unlinked",
        "tests": [{"projectName": "chromium", "results": [{"status": "passed"}]}],
    }
    path.write_text(json.dumps({"suites": [{"suites": [{"specs": [spec, unlinked]}]}]}), encoding="utf-8")
    data_issues = []
    records = load_playwright(path, data_issues, requirement_map=REQUIREMENT_MAP)
    retried = records[f"{file} > retries by project [chromium]"]
    skipped = records[f"{file} > retries by project [firefox]"]
    unlinked_id = "other.spec.ts > unlinked [chromium]"
    assert (retried["status"], retried["flaky"], retried["requirement"]) == ("passed", True, "R1")
    assert (skipped["status"], skipped["requirement"]) == ("not_run", "R1")
    assert "flaky" not in skipped
    assert "requirement" not in records[unlinked_id]
    assert [(issue["type"], issue["id"]) for issue in data_issues] == [("unlinked_test", unlinked_id)]

    native_args = write_inputs(tmp_path, policy=dict(POLICY, min_pass_rate=1, min_executed_coverage=1))
    result = run_cli(tmp_path, "--playwright", str(path), *native_args[2:])
    assert result.returncode == 0
    report = read_report(tmp_path)
    assert report["flaky"] == report["unlinked"] == 1
    assert report["metrics"]["pass_rate"] == {"numerator": 2, "denominator": 2, "value": 1.0}


@pytest.mark.parametrize("result_status", ["failed", "timedOut", "interrupted"])
def test_playwright_last_result_controls_failure(tmp_path, result_status):
    path = tmp_path / "playwright.json"
    test = {"projectName": "chromium", "results": [{"status": "passed"}, {"status": result_status}]}
    spec = {"file": "example.spec.ts", "title": "fails", "tags": ["@R1"], "tests": [test]}
    path.write_text(json.dumps({"suites": [{"specs": [spec]}]}), encoding="utf-8")

    records = load_playwright(path, [])
    assert records == {
        "example.spec.ts > fails [chromium]": {
            "id": "example.spec.ts > fails [chromium]", "requirement": "R1", "status": "failed",
        },
    }


def test_jira_sample_mappings():
    data_issues = []
    records = load_jira(JIRA, data_issues)
    fields = ("severity", "status", "blocking", "module", "assignee")
    assert {key: tuple(record[field] for field in fields) for key, record in records.items()} == {
        "TOY-1": ("critical", "open", True, "checkout", "Developer A"),
        "TOY-2": ("medium", "closed", False, "catalog", "Developer B"),
        "TOY-3": ("high", "open", True, "checkout", "Unassigned"),
        "TOY-4": ("low", "closed", False, "auth", "Developer A"),
    }
    assert not data_issues


def test_jira_bom_csv_fields_and_unknown_priority(tmp_path):
    path = tmp_path / "jira.csv"
    summary = '=HYPERLINK("https://example.test","<b>text</b>")'
    with path.open("w", newline="", encoding="utf-8-sig") as source:
        writer = csv.writer(source)
        writer.writerow(JIRA_HEADER)
        writer.writerows([
            ("TOY-1", summary, "Blocker", "Resolved", "ui, release-blocker", "auth, catalog", ""),
            ("TOY-2", "Low priority", "Lowest", "Reopened", "release-blocker-extra", "catalog", ""),
            ("TOY-3", "Unmapped priority", "Other", "To Do", "-", "auth", "Developer A"),
        ])
    data_issues = []
    records = load_jira(path, data_issues)
    assert records["TOY-1"] == {
        "id": "TOY-1", "summary": summary, "severity": "critical", "status": "closed",
        "blocking": True, "module": "auth", "assignee": "Unassigned",
    }
    assert records["TOY-2"]["severity"] == "low"
    assert not records["TOY-2"]["blocking"]
    assert "severity" not in records["TOY-3"]
    assert [(issue["type"], issue["id"]) for issue in data_issues] == [("unknown_priority", "TOY-3")]


def test_missing_jira_columns_exit_two(tmp_path):
    path = tmp_path / "jira.csv"
    path.write_text("Issue key,Summary,Priority,Status,Labels\n", encoding="utf-8")
    native_args = write_inputs(tmp_path)
    result = run_cli(tmp_path, *native_args[:2], "--jira", str(path), *native_args[4:])
    assert result.returncode == 2
    assert "missing required columns: Component/s, Assignee" in result.stderr
    assert not (tmp_path / "reports").exists()


@pytest.mark.parametrize(("native", "imported"), [("--tests", "--playwright"), ("--issues", "--jira")])
def test_conflicting_sources_exit_two(tmp_path, native, imported):
    result = run_cli(tmp_path, native, "native.json", imported, "imported")
    assert result.returncode == 2
    assert native in result.stderr and imported in result.stderr


def test_import_cli_reports_match_native_metrics(tmp_path):
    result = run_cli(
        tmp_path, "--playwright", str(PLAYWRIGHT), "--jira", str(JIRA),
        "--requirements", str(SAMPLES / "requirements.json"), "--policy", str(SAMPLES / "policy.json"),
        "--map", str(REQUIREMENT_MAP),
    )
    assert result.returncode == 1
    assert not result.stderr
    assert "open_blockers: 2 (NOT_MET)" in result.stdout
    assert "pass_rate: 11/12 = 0.9167 (NOT_MET)" in result.stdout
    report = read_report(tmp_path)
    assert next(row for row in report["requirements"] if row["id"] == "R1")["tests"] == 0
    assert report["tests_by_status"]["failed"] == 1
    assert report["flaky"] == report["unlinked"] == 0
    assert "timedOut" in report["definitions"]["imports"]
    assert "release-blocker" in report["definitions"]["imports"]
    html = (tmp_path / "reports/release-report.html").read_text(encoding="utf-8")
    assert "0.9167 (11/12)" in html
    assert "Flaky tests: 0. Unlinked tests: 0." in html

    native_args = write_inputs(
        tmp_path,
        tests=list(load_playwright(PLAYWRIGHT, [], requirement_map=REQUIREMENT_MAP).values()),
        issues=list(load_jira(JIRA, []).values()),
        requirements=json.loads((SAMPLES / "requirements.json").read_text(encoding="utf-8")),
    )
    assert run_cli(tmp_path, *native_args).returncode == 1
    native = read_report(tmp_path)
    for field in ("metrics", "gates", "requirements", "tests_by_status", "issues_by_severity", "recommendation"):
        assert native[field] == report[field]
