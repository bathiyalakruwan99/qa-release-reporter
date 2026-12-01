"""Playwright JSON recursively imports nested suites as one test per spec and
project. The ID is "<file> > <title> [<projectName>]". The last result sets the
status: passed stays passed, failed/timedOut/interrupted become failed, and
skipped or an empty results list becomes not_run. Other statuses count as
unknown. An expectedStatus of failed preserves this status and copies the
first issue annotation description into known_issue when available. A final
pass after multiple results sets flaky to true and increments the flaky count.
Pass rate is still passed divided by executed tests. The first @R followed
by digits on a spec supplies the requirement ID. Otherwise the optional
file-to-requirement map supplies it. Tests without either link count as
unlinked and raise an informational unlinked_test issue.

Jira CSV uses UTF-8 with an optional BOM and requires Issue key, Summary,
Priority, Status, Labels, Component/s, and Assignee. Issue key supplies the ID
and Summary is preserved as literal text. Highest and Blocker map to critical,
High to high, Medium to medium, and Low and Lowest to low. Other priorities
raise unknown_priority and leave severity unset. Done, Closed, and Resolved
map to closed and all other statuses map to open. The release-blocker label
sets blocking when present among comma- or whitespace-separated labels. The
first comma-separated component supplies the module. An empty Assignee becomes
Unassigned. For either import, duplicate IDs retain the first record and
raise a data issue.
"""

import csv
import re
from pathlib import Path

from release_reporter.load import InputError, _read_json


PLAYWRIGHT_STATUSES = {
    "passed": "passed",
    "failed": "failed",
    "timedOut": "failed",
    "interrupted": "failed",
    "skipped": "not_run",
}
JIRA_COLUMNS = ("Issue key", "Summary", "Priority", "Status", "Labels", "Component/s", "Assignee")
JIRA_SEVERITIES = {
    "Highest": "critical",
    "Blocker": "critical",
    "High": "high",
    "Medium": "medium",
    "Low": "low",
    "Lowest": "low",
}
JIRA_CLOSED = {"Done", "Closed", "Resolved"}


def _add_record(records, record, kind, data_issues):
    record_id = record["id"]
    if record_id in records:
        data_issues.append({
            "type": f"duplicate_{kind}_id",
            "id": record_id,
            "detail": f"Ignored duplicate imported {kind}",
        })
        return False
    records[record_id] = record
    return True


def _object_list(container, field):
    values = container.get(field, [])
    if not isinstance(values, list) or any(not isinstance(value, dict) for value in values):
        raise ValueError(f"{field} must be an array of objects")
    return values


def _text_field(record, field):
    value = record.get(field)
    if not isinstance(value, str):
        raise ValueError(f"{field} must be a string")
    return value


def _playwright_specs(container):
    yield from _object_list(container, "specs")
    for suite in _object_list(container, "suites"):
        yield from _playwright_specs(suite)


def load_playwright(path, data_issues, *, requirement_map=None):
    """Return imported Playwright tests keyed by test ID."""
    links = {} if requirement_map is None else _read_json(requirement_map, dict)
    if any(not isinstance(value, str) or not value for value in links.values()):
        raise InputError(f"{requirement_map}: requirement map values must be nonempty strings")
    report = _read_json(path, dict)
    if "suites" not in report:
        raise InputError(f"{path}: missing suites")

    records = {}
    try:
        for spec in _playwright_specs(report):
            file = _text_field(spec, "file")
            title = _text_field(spec, "title")
            tags = spec.get("tags", [])
            if not isinstance(tags, list) or any(not isinstance(tag, str) for tag in tags):
                raise ValueError("tags must be an array of strings")
            requirement = links.get(file)
            for tag in tags:
                if re.fullmatch(r"@R[0-9]+", tag):
                    requirement = tag[1:]
                    break

            for test in _object_list(spec, "tests"):
                project = _text_field(test, "projectName")
                record_id = f"{file} > {title} [{project}]"
                results = _object_list(test, "results")
                last_status = "skipped"
                if results:
                    final_result = results[-1]
                    last_status = _text_field(final_result, "status")
                status = PLAYWRIGHT_STATUSES.get(last_status, "unknown")
                record = {"id": record_id, "status": status}
                if requirement is not None:
                    record["requirement"] = requirement
                if len(results) > 1 and status == "passed":
                    record["flaky"] = True
                if test.get("expectedStatus") == "failed":
                    for annotation in _object_list(test, "annotations"):
                        if annotation.get("type") == "issue" and isinstance(annotation.get("description"), str):
                            record["known_issue"] = annotation["description"]
                            break
                if _add_record(records, record, "test", data_issues) and requirement is None:
                    data_issues.append({
                        "type": "unlinked_test",
                        "id": record_id,
                        "detail": "No requirement tag or file mapping",
                    })
    except (ValueError, RecursionError) as error:
        raise InputError(f"{path}: {error}") from error
    return records


def load_jira(path, data_issues):
    """Return imported Jira issues keyed by issue key."""
    records = {}
    try:
        with Path(path).open(encoding="utf-8-sig", newline="") as source:
            rows = csv.DictReader(source, strict=True)
            missing = [name for name in JIRA_COLUMNS if name not in (rows.fieldnames or [])]
            if missing:
                raise InputError(f"{path}: missing required columns: {', '.join(missing)}")
            for row in rows:
                if None in row or any(row[name] is None for name in JIRA_COLUMNS):
                    raise InputError(f"{path}: malformed CSV row ending at line {rows.line_num}")
                priority = row["Priority"].strip()
                severity = JIRA_SEVERITIES.get(priority)
                record = {
                    "id": row["Issue key"].strip(),
                    "summary": row["Summary"],
                    "status": "closed" if row["Status"].strip() in JIRA_CLOSED else "open",
                    "blocking": "release-blocker" in row["Labels"].replace(",", " ").split(),
                    "module": row["Component/s"].split(",", 1)[0].strip(),
                    "assignee": row["Assignee"].strip() or "Unassigned",
                }
                if severity is not None:
                    record["severity"] = severity
                if _add_record(records, record, "issue", data_issues) and severity is None:
                    data_issues.append({
                        "type": "unknown_priority",
                        "id": record["id"],
                        "detail": f"Unrecognized Jira priority {priority!r}",
                    })
    except (OSError, UnicodeError, csv.Error) as error:
        raise InputError(f"{path}: {error}") from error
    return records
