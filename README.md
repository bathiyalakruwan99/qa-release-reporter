# qa-release-reporter

Imports tests, defects and requirements, computes release metrics with explicit numerators and denominators, applies configurable gates, and writes an advisory JSON report plus a self-contained HTML page. The recommendation is advisory and is never a release approval.

## Why

Release decisions need numbers that can be re-checked: what was planned, what executed, what passed, which requirements have coverage, and which blockers are open. This tool computes each metric from a stated numerator and denominator, applies gates from a policy file, and lists every data problem it finds instead of silently dropping it. The HTML report states at the top that the recommendation is advisory — not a release approval.

## Status

| Part | Status | Proof |
|---|---|---|
| Metrics, gates, data issues, Playwright JSON and Jira CSV importers | Implemented | `npm test`: 37 tests (36 ported from the Python v1 + 1 sample check) |
| Parity with the Python v1 (JSON report, HTML report, stdout, exit codes) | Implemented | `npm run parity`: 11 of 11 scenarios in `parity/scenarios.json` |
| HTML dashboard, pass and fail examples | Implemented | [pass](samples/reports/pass/release-report.html), [fail](samples/reports/fail/release-report.html); CI regenerates them and fails on any difference |
| Reading live Jira or CI systems directly | Planned | inputs are files only |

## Quick start

Node.js 22.13 or newer. No runtime dependencies; TypeScript and @types/node are the only dev dependencies.

```powershell
npm ci
npm test               # build + unit tests
npm run parity         # compare with the Python v1 golden files
npm run report -- --sample
```

`--sample` runs the bundled fictional fixtures and writes `reports/release-report.json` and `reports/release-report.html`. `npm run samples` regenerates the pass and fail dashboards in `samples/reports/`.

## How the port was proven

Version 1 was Python (tag `v1-python`). Before the TypeScript port, `parity/generate-golden.mjs` ran the Python CLI on the 11 scenarios in `parity/scenarios.json` and stored the exit code, stdout, stderr and the JSON and HTML reports in `parity/golden/`. `parity/check.mjs` requires the TypeScript CLI to reproduce them; it normalises only line endings, the `generated_at` timestamp and machine-specific input paths, and checks that the OS error message names the missing file in the one missing-file case. The stdout golden files were recorded again with `PYTHONIOENCODING=utf-8`, because the first Windows recording had stored the em dash in the advisory line as `�`.

## Example

The bundled policy is max_open_blockers 0, min_pass_rate 0.95, min_executed_coverage 0.9, missing_data "not_met". `npm run report -- --sample` prints:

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

**Playwright** — `npm run report -- --playwright <results.json> ...` reads Playwright's JSON reporter output. Nested suites are flattened to one test per spec and project (ID `<file> > <title> [<projectName>]`); the last result sets the status, so retries ending in a pass count as passed and are flagged flaky; a test marked `test.fail` keeps its expected failure, counts as failed, and carries the first issue annotation as a known issue. Requirement links come from `@R1`-style tags or a `--map` file keyed by spec file; tests without either are reported as unlinked. `samples/playwright/results.json` is a sanitized real report from the companion playwright-test-framework project: 12 tests, 11 passed, and 1 known-bug test marked `test.fail` that counts as failed with its issue annotation.

**Jira** — `npm run report -- --jira <issues.csv> ...` reads a CSV export with columns Issue key, Summary, Priority, Status, Labels, Component/s, Assignee. Priorities map Highest/Blocker → critical, High → high, Medium → medium, Low/Lowest → low (unknown priorities raise a data issue); statuses Done/Closed/Resolved → closed, everything else open; the label `release-blocker` makes an issue blocking. The bundled Jira sample is fictional.

Running both importers together on the bundled samples:

```powershell
npm run report -- --playwright samples/playwright/results.json --map samples/playwright/requirement-map.json --jira samples/jira/issues.csv --requirements samples/requirements.json --policy samples/policy.json
```

Result: open_blockers 2, pass_rate 11/12 = 0.9167, executed_coverage 2/3, exit 1.

## Exit codes

| Code | Meaning |
| --- | --- |
| 0 | All gates met. |
| 1 | Any gate not met. |
| 2 | Input error (unreadable or malformed input, conflicting arguments). |

## Tests

`npm test` runs 37 tests (the 36 Python tests ported one to one, plus a check that the committed sample dashboards match a fresh run); `npm run parity` checks 11 scenarios against the Python v1. Both passed locally on 2026-12-04.

CI: `.github/workflows/tests.yml` (Node 22) runs the tests, the parity check, a sample-dashboard reproducibility check and the `--sample` report, and keeps the report as an artifact for 7 days.

## Limitations

- No live Jira or API access; imports read files only.
- Requirement links must come from tags or a map file.
- No trend history across releases.
- Excel export not implemented.

## Licence

MIT — see [LICENSE](LICENSE).

## Learning guide

[LEARNING.md](LEARNING.md) explains every source file, function, business rule and test for a reader new to the project. It was written for the Python v1 (tag `v1-python`); a TypeScript rewrite of it is planned.
