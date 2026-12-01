# qa-release-reporter

Imports tests, defects and requirements, computes release metrics with explicit numerators and denominators, applies configurable gates, and writes an advisory JSON report plus a self-contained HTML page. The recommendation is advisory and is never a release approval.

## Why

Release decisions need numbers that can be re-checked: what was planned, what executed, what passed, which requirements have coverage, and which blockers are open. This tool computes each metric from a stated numerator and denominator, applies gates from a policy file, and lists every data problem it finds instead of silently dropping it. The HTML report states at the top that the recommendation is advisory — not a release approval.

## Quick start

Python >= 3.11. Dependencies: Jinja2 3.1.6 (HTML rendering with autoescape on and StrictUndefined) and pytest 9.2.0.

```powershell
python -m venv .venv
.venv\Scripts\Activate.ps1   # on Linux/macOS: source .venv/bin/activate
pip install -r requirements.txt
pytest
python cli.py --sample
```

`--sample` runs the bundled fictional fixtures and writes `reports/release-report.json` and `reports/release-report.html`. If pytest's shared temp folder is locked (seen on one Windows machine), run `pytest --basetemp .pytest-tmp`.

## Example

The bundled policy is max_open_blockers 0, min_pass_rate 0.95, min_executed_coverage 0.9, missing_data "not_met". `python cli.py --sample` prints:

```text
open_blockers: 1 (NOT_MET)
pass_rate: 1/2 = 0.5 (NOT_MET)
executed_coverage: 1/3 = 0.3333 (NOT_MET)
Gates not met: open_blockers, pass_rate, executed_coverage (advisory — not a release approval).
```

Exit code 1: all three gates are not met. The HTML version of the same report:

![Sample HTML report](docs/report.png)

The image is a real screenshot of the sample report. The page is self-contained: everything is inline (no external fonts, scripts or links) and untrusted text is escaped — the tests check that a `<script>` payload renders as literal text.

## Metric definitions

| Metric | Definition |
| --- | --- |
| planned | Number of distinct test IDs. |
| executed | Passed plus failed tests. |
| pass_rate | Passed / (passed + failed). Blocked and not_run tests are excluded and reported separately. |
| requirement_coverage | Requirements with at least one linked test / all requirements. |
| executed_coverage | Requirements with at least one linked passed or failed test / all requirements. |
| open_blockers | Issues that are open and blocking. |

A rate is N/A when its denominator is zero (or when there are no planned tests). Counts are integers; rates are rounded to four decimals for display only — the gates compare exact fractions, not the rounded value.

## Gates and missing data

Three gates, evaluated with inclusive thresholds (equality meets the threshold):

| Gate | Rule |
| --- | --- |
| open_blockers | open_blockers <= max_open_blockers |
| pass_rate | pass_rate >= min_pass_rate |
| executed_coverage | executed_coverage >= min_executed_coverage |

With `missing_data: "not_met"` in the policy:

- an N/A metric fails its gate;
- unknown test statuses, or tests linked to unknown requirements, fail the pass-rate and executed-coverage gates.

Data issues — duplicate IDs, unknown statuses, unknown requirements, missing fields, unlinked tests — are listed in the report, never dropped.

## Importers

**Playwright** — `python cli.py --playwright <results.json> ...` reads Playwright's JSON reporter output. Nested suites are flattened to one test per spec and project (ID `<file> > <title> [<projectName>]`); the last result sets the status, so retries ending in a pass count as passed and are flagged flaky; a test marked `test.fail` keeps its expected failure, counts as failed, and carries the first issue annotation as a known issue. Requirement links come from `@R1`-style tags or a `--map` file keyed by spec file; tests without either are reported as unlinked. `samples/playwright/results.json` is a sanitized real report from the companion playwright-test-framework project: 12 tests, 11 passed, and 1 known-bug test marked `test.fail` that counts as failed with its issue annotation.

**Jira** — `python cli.py --jira <issues.csv> ...` reads a CSV export with columns Issue key, Summary, Priority, Status, Labels, Component/s, Assignee. Priorities map Highest/Blocker → critical, High → high, Medium → medium, Low/Lowest → low (unknown priorities raise a data issue); statuses Done/Closed/Resolved → closed, everything else open; the label `release-blocker` makes an issue blocking. The bundled Jira sample is fictional.

Running both importers together on the bundled samples:

```powershell
python cli.py --playwright samples/playwright/results.json --map samples/playwright/requirement-map.json --jira samples/jira/issues.csv --requirements samples/requirements.json --policy samples/policy.json
```

Result: open_blockers 2, pass_rate 11/12 = 0.9167, executed_coverage 2/3, exit 1.

## Exit codes

| Code | Meaning |
| --- | --- |
| 0 | All gates met. |
| 1 | Any gate not met. |
| 2 | Input error (unreadable or malformed input, conflicting arguments). |

## Tests

`pytest` runs 36 tests; the last full run (2026-12-01) finished 36 passed.

CI: `.github/workflows/tests.yml` runs the tests and the `--sample` report on Python 3.11 and 3.14 and keeps the report as an artifact for 7 days First run 2026-12-01: passed on both versions.

## Limitations

- No live Jira or API access; imports read files only.
- Requirement links must come from tags or a map file.
- No trend history across releases.
- Excel export not implemented.

## Licence

MIT — see [LICENSE](LICENSE).

## Learning guide

[LEARNING.md](LEARNING.md) explains every source file, function, business rule and test for a reader new to Python.
