"""Calculate report metrics and record problems in retained test records.

Planned tests are distinct test IDs. Valid test statuses are passed, failed,
blocked, and not_run. Other statuses raise unknown_status and count only in
planned and unknown. Executed tests are passed plus failed. Pass rate is
passed divided by executed. Blocked and not_run are reported separately.

Requirement coverage is requirements with at least one linked test divided
by all requirements. Executed coverage (D9) uses requirements with at least
one linked passed or failed test over the same denominator. All rates are N/A
when there are no planned tests, and a zero denominator also gives N/A.

Open blockers count issues with status open and blocking true. Count metrics
use a denominator of 1. Numeric metric values are rounded to four decimals.
"""

STATUSES = ("passed", "failed", "blocked", "not_run")
EXECUTED_STATUSES = ("passed", "failed")

DEFINITIONS = {
    "test_statuses": (
        "Valid statuses are passed, failed, blocked, and not_run. Other statuses "
        "raise unknown_status and count only in planned and unknown."
    ),
    "planned": "Number of distinct test IDs.",
    "executed": "Passed plus failed tests.",
    "pass_rate": "Passed divided by executed. Blocked and not_run are reported separately.",
    "requirement_coverage": "Requirements with at least one linked test divided by all requirements.",
    "executed_coverage": (
        "Requirements with at least one linked passed or failed test divided by all requirements (D9)."
    ),
    "open_blockers": "Number of issues with status open and blocking true.",
    "metric_values": (
        "Counts have denominator 1. Rates are N/A when there are no planned tests "
        "or when the denominator is zero. Numeric values are rounded to four decimals. "
        "Gates compare against unrounded ratios."
    ),
}


def _metric(numerator, denominator=1, *, available=True):
    value = round(numerator / denominator, 4) if denominator and available else "N/A"
    return {"numerator": numerator, "denominator": denominator, "value": value}


def _count(number):
    """Counts keep an integer value (denominator 1) so reports show 1, not 1.0."""
    return {"numerator": number, "denominator": 1, "value": number}


def calculate_metrics(tests, issues, requirements, data_issues):
    tests_by_status = dict.fromkeys((*STATUSES, "unknown"), 0)
    requirement_rows = {
        record_id: {
            "id": record_id,
            "title": record.get("title"),
            "tests": 0,
            "executed_tests": 0,
            "covered": False,
            "executed": False,
        }
        for record_id, record in requirements.items()
    }

    for record_id, test in tests.items():
        status = test.get("status")
        valid_status = status in STATUSES
        tests_by_status[status if valid_status else "unknown"] += 1
        if not valid_status and "status" in test:
            data_issues.append({
                "type": "unknown_status",
                "id": record_id,
                "detail": f"Unrecognized test status {status!r}",
            })

        if "requirement" not in test:
            continue
        requirement_id = test["requirement"]
        if requirement_id not in requirement_rows:
            data_issues.append({
                "type": "unknown_requirement",
                "id": record_id,
                "detail": f"Test links to unknown requirement {requirement_id!r}",
            })
        elif valid_status:
            row = requirement_rows[requirement_id]
            row["tests"] += 1
            row["covered"] = True
            if status in EXECUTED_STATUSES:
                row["executed_tests"] += 1
                row["executed"] = True

    rows = list(requirement_rows.values())
    passed = tests_by_status["passed"]
    executed = passed + tests_by_status["failed"]
    open_blockers = sum(
        issue.get("status") == "open" and issue.get("blocking") is True
        for issue in issues.values()
    )
    metrics = {
        "planned": _count(len(tests)),
        "executed": _count(executed),
        "pass_rate": _metric(passed, executed),
        "requirement_coverage": _metric(sum(row["covered"] for row in rows), len(rows), available=bool(tests)),
        "executed_coverage": _metric(sum(row["executed"] for row in rows), len(rows), available=bool(tests)),
        "open_blockers": _count(open_blockers),
    }
    return metrics, tests_by_status, rows
