"""Load JSON inputs and record missing fields and duplicate IDs."""

import json
import math
from pathlib import Path


class InputError(ValueError):
    """An input file could not be read or interpreted."""


def _reject_non_json_constant(value):
    raise ValueError(f"invalid JSON constant {value}")


def _read_json(path, expected_type):
    try:
        with Path(path).open(encoding="utf-8") as source:
            data = json.load(source, parse_constant=_reject_non_json_constant)
    except (OSError, ValueError) as error:
        raise InputError(f"{path}: {error}") from error

    if not isinstance(data, expected_type):
        expected = "array" if expected_type is list else "object"
        raise InputError(f"{path}: expected a JSON {expected}")
    return data


def _load_records(path, kind, fields, data_issues):
    records = {}
    for row, record in enumerate(_read_json(path, list), start=1):
        if not isinstance(record, dict):
            raise InputError(f"{path}: row {row} must be an object")

        record_id = record.get("id")
        for field in ("id", *fields):
            if field not in record:
                data_issues.append({
                    "type": "missing_field",
                    "id": record_id,
                    "detail": f"{kind} row {row} is missing {field!r}",
                })
        if "id" not in record:
            continue
        if not isinstance(record_id, str):
            raise InputError(f"{path}: row {row} id must be a string")
        if record_id in records:
            data_issues.append({
                "type": f"duplicate_{kind}_id",
                "id": record_id,
                "detail": f"Ignored duplicate {kind} at row {row}",
            })
            continue

        for field, expected_type in fields.items():
            if field in record and not isinstance(record[field], expected_type):
                raise InputError(f"{path}: row {row} {field!r} must be {expected_type.__name__}")
        records[record_id] = record

    return records


def load_tests(path, data_issues):
    return _load_records(path, "test", {"requirement": str, "status": object}, data_issues)


def load_issues(path, data_issues):
    fields = {"severity": str, "status": str, "blocking": bool, "module": str, "assignee": str}
    return _load_records(path, "issue", fields, data_issues)


def load_requirements(path, data_issues):
    return _load_records(path, "requirement", {"title": str}, data_issues)


def load_policy(path, data_issues):
    policy = _read_json(path, dict)
    for field in ("max_open_blockers", "min_pass_rate", "min_executed_coverage", "missing_data"):
        if field not in policy:
            data_issues.append({
                "type": "missing_field",
                "id": None,
                "detail": f"Policy is missing {field!r}",
            })
        elif field == "missing_data":
            if policy[field] != "not_met":
                raise InputError(f"{path}: missing_data must be 'not_met'")
        else:
            threshold = policy[field]
            if type(threshold) not in (int, float) or (
                isinstance(threshold, float) and not math.isfinite(threshold)
            ):
                raise InputError(f"{path}: {field} must be a finite number")
    return policy
