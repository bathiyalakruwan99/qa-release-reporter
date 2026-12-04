# Learning guide: qa-release-reporter

> **Version note (2026-12-04):** this guide was written for the Python v1, kept at tag `v1-python`. The code is now TypeScript (`src/`, `test/`). The business rules below still hold (the port matches the Python v1 golden files), but the file and function names are those of the Python version. A TypeScript rewrite of this guide is planned.

> How this guide was made: drafted with AI assistance from the code as of 2026-12-01, then checked by script (every `file:line` exists and is in range; every function and test named exists). If code and guide disagree, the code wins. Run the commands yourself while reading.

Release decisions need verifiable numbers for planned tests, executed tests, pass rate, requirement coverage, and open blocking defects. `qa-release-reporter` reads test results, defects, requirements, and a policy file (from native JSON or Playwright JSON and Jira CSV), computes each metric with explicit numerators and denominators, and evaluates release gates while recording every data problem it finds. It outputs an advisory JSON report, an optional self-contained HTML page, and a process exit code (`0`, `1`, or `2`)—never a final release approval.

## How it works

1. **Parse CLI flags and check arguments** — `main` (`cli.py:14`) reads flags (`--sample`, `--tests`/`--playwright`, `--issues`/`--jira`, `--map`, `--requirements`, `--policy`, `--out`, `--html`), rejects conflicting or missing inputs, sets the default HTML path when importing or running `--sample`, and ensures `--out` and `--html` do not point to the same file (`cli.py:50-51`).
2. **Start report assembly** — `build_report` (`release_reporter/report.py:30`) records input paths and creates a shared `data_issues` list (`release_reporter/report.py:39`) that later steps append to.
3. **Load tests** — Either `load_tests` (`release_reporter/load.py:63`) reads native JSON via `_load_records` (`release_reporter/load.py:29`) and `_read_json` (`release_reporter/load.py:16`), or `load_playwright` (`release_reporter/adapters.py:84`) walks nested Playwright suites via `_playwright_specs` (`release_reporter/adapters.py:78`) and deduplicates with `_add_record` (`release_reporter/adapters.py:51`).
4. **Load issues** — Either `load_issues` (`release_reporter/load.py:67`) reads native JSON, or `load_jira` (`release_reporter/adapters.py:137`) reads a Jira CSV export.
5. **Load requirements and policy** — `load_requirements` (`release_reporter/load.py:72`) loads requirement records, and `load_policy` (`release_reporter/load.py:76`) loads and validates gate thresholds and `missing_data`.
6. **Compute metrics and coverage** — `calculate_metrics` (`release_reporter/metrics.py:51`) counts tests by status, logs `unknown_status` and `unknown_requirement` issues, calculates per-requirement coverage, counts open blockers, and builds metric objects with `_count` (`release_reporter/metrics.py:46`) and `_metric` (`release_reporter/metrics.py:41`).
7. **Evaluate gates** — `evaluate_gates` (`release_reporter/gates.py:19`) compares exact `Fraction` ratios against policy thresholds and marks each gate `MET` or `NOT_MET`.
8. **Build final report dictionary** — `build_report` (`release_reporter/report.py:51-80`) writes the advisory recommendation string, groups issue counts with `_issue_counts` (`release_reporter/report.py:26`), adds Playwright `flaky` and `unlinked` totals (`release_reporter/report.py:60-64`), and stamps a UTC `generated_at` time.
9. **Write files and print summary** — `write_report` (`release_reporter/report.py:83`) writes JSON, `write_html_report` (`release_reporter/report.py:89`) renders `release_reporter/templates/report.html.j2`, and `main` (`cli.py:60-68`) prints gate results and returns exit code `0`, `1`, or `2`.

Example command from `README.md:18`:

```powershell
python cli.py --sample
```

Output (`README.md:27-32`):

```text
open_blockers: 1 (NOT_MET)
pass_rate: 1/2 = 0.5 (NOT_MET)
executed_coverage: 1/3 = 0.3333 (NOT_MET)
Gates not met: open_blockers, pass_rate, executed_coverage (advisory — not a release approval).
```

This command exits with code `1` and writes `reports/release-report.json` and `reports/release-report.html`.

## Python you need for this repo

- **`dict`, `.get()`, `dict.fromkeys()`**: Key-value map where `.get(k, default)` safely avoids `KeyError` and `fromkeys` initializes keys to one value. TS equivalent: `Record<string, T>` and `obj[k] ?? default`. Used at `release_reporter/metrics.py:52` and `release_reporter/metrics.py:66`.
- **`tuple` (`(...)`)**: Immutable ordered list used for fixed constants like statuses, CSV columns, and gate rules. TS equivalent: `readonly [...] as const`. Used at `release_reporter/gates.py:12`.
- **`set` (`{...}`)**: Unique unordered collection for membership checks with `in`. TS equivalent: `Set<string>` and `.has()`. Used at `release_reporter/adapters.py:48`.
- **List, dict, and generator comprehensions**: Inline expressions to build lists (`[...]`), dicts (`{k: v ...}`), or lazy iterables inside `sum()`/`any()`. TS equivalent: `.map()`, `.filter()`, `.some()`, `Object.fromEntries()`. Used at `release_reporter/report.py:51`, `release_reporter/metrics.py:53`, and `release_reporter/gates.py:20`.
- **Generator function (`yield from`)**: Function that yields items lazily and delegates to recursive calls. TS equivalent: `function*` with `yield*`. Used at `release_reporter/adapters.py:78-81`.
- **Keyword-only arguments (`*`)**: Parameters after `*` must be passed by name so callers cannot swap positions. TS equivalent: destructured options object `({ tests, issues })`. Used at `release_reporter/report.py:30`.
- **Sequence and dict unpacking (`*items`, `**mapping`)**: Expands a sequence into positional arguments/tuples or a dict into keyword arguments or another dict. TS equivalent: spread syntax `...items` and `{ ...obj }`. Used at `cli.py:52`, `release_reporter/load.py:36`, and `release_reporter/report.py:71`.
- **`with` statement**: Opens a resource and guarantees cleanup when the block ends, even on error. TS equivalent: `try { ... } finally { handle.close(); }`. Used at `release_reporter/load.py:18`.
- **`pathlib.Path`**: Path object with `/` joining, `.resolve()`, `.mkdir()`, `.open()`, `.read_text()`, and `.write_text()`. TS equivalent: Node `path` plus `fs` methods on one object. Used at `release_reporter/report.py:84-86`.
- **Custom exception class and `raise ... from error`**: Subclasses `ValueError` for domain errors while keeping the original cause attached. TS equivalent: `class InputError extends Error` with `{ cause: error }`. Used at `release_reporter/load.py:8` and `release_reporter/load.py:21`.
- **`isinstance()` vs `type(...)`**: `isinstance(x, int)` is `True` for `bool` because `bool` subclasses `int`; `type(x) not in (int, float)` rejects booleans. TS equivalent: `typeof x === "number"` / `x instanceof T`. Used at `release_reporter/load.py:56` and `release_reporter/load.py:90`.
- **`fractions.Fraction` and `operator.ge` / `operator.le`**: Exact rational numbers (no floating-point rounding drift) and comparison operators passed as values. TS equivalent: exact numerator/denominator ratio math (like big-decimal comparisons) and `(a, b) => a >= b` callbacks. Used at `release_reporter/gates.py:8-16` and `release_reporter/gates.py:36-38`.
- **`collections.Counter`**: Dict subclass that counts how often each key occurs in an iterable. TS equivalent: `.reduce()` counting into a `Record<string, number>`. Used at `release_reporter/report.py:27`.
- **Booleans as `1`/`0` in `sum()` and `int()`**: `True == 1` and `False == 0`, so `sum(cond for x in xs)` counts matches and `int(any(...))` produces exit code `1` or `0`. TS equivalent: `xs.filter(...).length` and `failed ? 1 : 0`. Used at `release_reporter/metrics.py:96` and `cli.py:68`.
- **f-strings and `!r`**: Interpolates expressions into strings; `!r` formats values with `repr()` (showing quotes around strings). TS equivalent: template literals `` `${x}` `` and `JSON.stringify(x)`. Used at `release_reporter/load.py:41`.
- **Leading underscore (`_name`)**: Convention marking functions as internal to a module. TS equivalent: non-exported module helper. Used at `release_reporter/load.py:16`.
- **`if __name__ == "__main__":`**: Runs CLI entry code only when executed directly, not when imported by tests. TS equivalent: checking whether a file is the entry module (`require.main === module`). Used at `cli.py:71-72`.
- **`argparse`**: Standard-library CLI flag parser with types, defaults, and mutually exclusive groups. TS equivalent: `commander`, `yargs`, or Node `util.parseArgs`. Used at `cli.py:15-28`.
- **Jinja2 templates (`StrictUndefined`, autoescape, macros)**: HTML templating with `{{ ... }}` autoescaping, `{% macro %}` helpers, and errors on missing variables. TS equivalent: Handlebars/Nunjucks/JSX autoescaping with strict property checks. Used at `release_reporter/report.py:16-23` and `release_reporter/templates/report.html.j2:1-18`.
- **`pytest` fixtures (`tmp_path`), `@pytest.mark.parametrize`, `pytest.raises`**: Built-in temp folder per test, table-driven test cases, and exception assertions. TS equivalent: Playwright `testInfo.outputPath()`, loops generating `test(...)`, and `expect(() => ...).toThrow()`. Used at `tests/test_cli.py:40`, `tests/test_gates.py:18`, and `tests/test_html.py:81`.

## File by file

### `cli.py`
Command-line entry point that parses flags, validates source combinations, generates JSON/HTML reports, prints the summary, and returns the exit code.

| Function | What it does | Called by |
| --- | --- | --- |
| `main` (`cli.py:14`) | Parses CLI flags, enforces input rules, runs `build_report`, `write_report`, and optional `write_html_report`, prints gate lines and recommendation, and returns `0`, `1`, or `2`. | `if __name__ == "__main__":` (`cli.py:72`); subprocess in `run_cli` (`tests/test_cli.py:18`) |

### `release_reporter/__init__.py`
Marks `release_reporter` as a Python package with a one-line docstring (`release_reporter/__init__.py:1`). Defines no functions or classes.

### `release_reporter/load.py`
Loads and validates native JSON inputs (`tests`, `issues`, `requirements`, `policy`) and records missing fields and duplicate IDs without dropping problems.

| Function | What it does | Called by |
| --- | --- | --- |
| `InputError` (`release_reporter/load.py:8`) | `ValueError` subclass for unreadable, malformed, or invalid inputs (no custom methods). | Raised in `cli.py:51`, `load.py`, `adapters.py`; caught in `main` (`cli.py:56`) |
| `_reject_non_json_constant` (`release_reporter/load.py:12`) | Raises `ValueError` when JSON contains `NaN`, `Infinity`, or `-Infinity`. | `json.load` inside `_read_json` (`release_reporter/load.py:19`) |
| `_read_json` (`release_reporter/load.py:16`) | Opens UTF-8 JSON, parses strictly, checks root type (`list` or `dict`), and wraps errors in `InputError`. | `_load_records` (`release_reporter/load.py:31`), `load_policy` (`release_reporter/load.py:77`), `load_playwright` (`release_reporter/adapters.py:86`, `release_reporter/adapters.py:89`) |
| `_load_records` (`release_reporter/load.py:29`) | Reads an array of record dicts into an ID-keyed dict; logs `missing_field` and `duplicate_<kind>_id`, skips rows missing `"id"`, and checks field types. | `load_tests` (`release_reporter/load.py:64`), `load_issues` (`release_reporter/load.py:69`), `load_requirements` (`release_reporter/load.py:73`) |
| `load_tests` (`release_reporter/load.py:63`) | Loads native test records expecting `requirement` (`str`) and `status` (`object`). | `build_report` (`release_reporter/report.py:41`) |
| `load_issues` (`release_reporter/load.py:67`) | Loads native issue records expecting `severity`, `status`, `module`, `assignee` (`str`) and `blocking` (`bool`). | `build_report` (`release_reporter/report.py:44`) |
| `load_requirements` (`release_reporter/load.py:72`) | Loads requirement records expecting `title` (`str`). | `build_report` (`release_reporter/report.py:45`) |
| `load_policy` (`release_reporter/load.py:76`) | Loads the policy dict, logs missing keys, enforces `missing_data == "not_met"`, and enforces finite `int`/`float` thresholds. | `build_report` (`release_reporter/report.py:46`) |

### `release_reporter/adapters.py`
Converts Playwright JSON test reports and Jira CSV exports into the same normalized record format used by native JSON loaders.

| Function | What it does | Called by |
| --- | --- | --- |
| `_add_record` (`release_reporter/adapters.py:51`) | Stores a record by ID; if already present, appends `duplicate_<kind>_id` to `data_issues` and returns `False`. | `load_playwright` (`release_reporter/adapters.py:126`), `load_jira` (`release_reporter/adapters.py:161`) |
| `_object_list` (`release_reporter/adapters.py:64`) | Returns an optional list field (default `[]`) and raises `ValueError` unless every item is a `dict`. | `_playwright_specs` (`release_reporter/adapters.py:79-80`), `load_playwright` (`release_reporter/adapters.py:107`, `110`, `122`) |
| `_text_field` (`release_reporter/adapters.py:71`) | Reads a required string field from a dict and raises `ValueError` if missing or not a `str`. | `load_playwright` (`release_reporter/adapters.py:96-97`, `108`, `114`) |
| `_playwright_specs` (`release_reporter/adapters.py:78`) | Recursively yields every spec dict from `specs` and nested `suites`. | `load_playwright` (`release_reporter/adapters.py:95`), `_playwright_specs` (`release_reporter/adapters.py:81`) |
| `load_playwright` (`release_reporter/adapters.py:84`) | Flattens Playwright suites into test records with IDs, mapped statuses, `flaky`, `known_issue`, requirement links, and `unlinked_test` issues. | `build_report` (`release_reporter/report.py:43`); `tests/test_adapters.py` |
| `load_jira` (`release_reporter/adapters.py:137`) | Reads UTF-8/BOM Jira CSV strictly, validates all 7 columns, maps priority/status/labels/module/assignee, and logs `unknown_priority` issues. | `build_report` (`release_reporter/report.py:44`); `tests/test_adapters.py` |

### `release_reporter/metrics.py`
Defines metric descriptions and computes test status counts, requirement coverage rows, open blockers, and all numerator/denominator metrics.

| Function | What it does | Called by |
| --- | --- | --- |
| `_metric` (`release_reporter/metrics.py:41`) | Returns `{"numerator", "denominator", "value"}` rounded to 4 decimals, or `"N/A"` when unavailable or denominator is zero. | `calculate_metrics` (`release_reporter/metrics.py:103-105`) |
| `_count` (`release_reporter/metrics.py:46`) | Returns an integer count metric with `denominator: 1` and `value: number`. | `calculate_metrics` (`release_reporter/metrics.py:101-102`, `106`) |
| `calculate_metrics` (`release_reporter/metrics.py:51`) | Counts tests by status, logs `unknown_status` and `unknown_requirement`, builds requirement coverage rows, counts open blockers, and returns `(metrics, tests_by_status, rows)`. | `build_report` (`release_reporter/report.py:47`); `tests/test_gates.py:34`, `tests/test_metrics.py:39` |

### `release_reporter/gates.py`
Evaluates the three policy gates against exact unrounded metric ratios and data-quality conditions.

| Function | What it does | Called by |
| --- | --- | --- |
| `evaluate_gates` (`release_reporter/gates.py:19`) | Evaluates `open_blockers`, `pass_rate`, and `executed_coverage` using `Fraction` comparisons and returns gate status/reason dicts. | `build_report` (`release_reporter/report.py:50`); `tests/test_gates.py:26`, `35`, `43` |

### `release_reporter/report.py`
Orchestrates loading, calculation, and gate evaluation, and writes JSON and HTML report files.

| Function | What it does | Called by |
| --- | --- | --- |
| `_issue_counts` (`release_reporter/report.py:26`) | Counts issues by a given field (skipping records without that field) and returns an alphabetically sorted dict. | `build_report` (`release_reporter/report.py:72-75`) |
| `build_report` (`release_reporter/report.py:30`) | Runs loaders/adapters, metrics, and gates; adds UTC timestamp, definitions, Playwright counts, and advisory recommendation; returns the report dict. | `main` (`cli.py:52`); `tests/test_html.py:76`, `tests/test_metrics.py:9` |
| `write_report` (`release_reporter/report.py:83`) | Creates parent directories and writes indented UTF-8 JSON with a trailing newline. | `main` (`cli.py:53`) |
| `write_html_report` (`release_reporter/report.py:89`) | Renders `report.html.j2` via `HTML_ENV` (autoescape + `StrictUndefined`) and writes UTF-8 HTML. | `main` (`cli.py:55`); `tests/test_html.py:82` |

### `release_reporter/templates/report.html.j2`
Self-contained Jinja2 HTML template with inline screen and print CSS, advisory banner, and no external assets or `| safe` filters.

| Function | What it does | Called by |
| --- | --- | --- |
| `metric_value` macro (`release_reporter/templates/report.html.j2:1`) | Formats `value (numerator/denominator)`, omitting the fraction when `value == "N/A"`. | `report.html.j2:101`, `report.html.j2:124` |
| `counts_table` macro (`release_reporter/templates/report.html.j2:4`) | Renders a two-column key/count HTML table, or a `None` row when empty. | `report.html.j2:131`, `report.html.j2:170-173` |

## Business rules

1. **R1 — Exit codes**: Return `0` when all gates are `MET`, `1` when any gate is `NOT_MET`, and `2` on input, CLI, or OS errors (writing no `reports/` folder). Enforced at `cli.py:33`, `cli.py:44`, `cli.py:56-58`, `cli.py:68`. Proved by `test_passing_custom_cli`, `test_sample_cli`, `test_cli_input_errors`.
2. **R2 — Conflicting and required CLI arguments**: `--tests` conflicts with `--playwright`; `--issues` conflicts with `--jira`; `--sample` cannot be combined with custom inputs or `--map`; `--map` requires `--playwright`; non-sample runs require all four input groups. Enforced at `cli.py:17-22`, `cli.py:31-44`. Proved by `test_conflicting_sources_exit_two` (the `--sample` combination, `--map` without `--playwright`, and missing-argument branches have no direct test in the current suite).
3. **R3 — HTML output default and no-overwrite check**: HTML defaults to `reports/release-report.html` for `--sample`, `--playwright`, or `--jira`, and is omitted for native custom runs unless `--html` is given; `--html` and `--out` must resolve to different paths or exit `2`. Enforced at `cli.py:47-51`. Proved by `test_sample_html`, `test_html_preserves_na_and_exit_codes`, `test_html_cannot_overwrite_json`, `test_import_cli_reports_match_native_metrics`.
4. **R4 — Strict JSON validation**: JSON files must be valid UTF-8, contain no `NaN`/`Infinity`/`-Infinity`, and match the expected root type (`list` for tests/issues/requirements, `dict` for policy/Playwright/map); errors exit `2` with one error line on `stderr`. Enforced at `release_reporter/load.py:12-26`, `cli.py:56-58`. Proved by `test_cli_input_errors`.
5. **R5 — Duplicate IDs keep first record**: Across native JSON and both importers, a duplicate ID keeps the first record, ignores the later one, and appends `duplicate_test_id`, `duplicate_issue_id`, or `duplicate_requirement_id` to `data_issues`. Enforced at `release_reporter/load.py:47-53`, `release_reporter/adapters.py:51-61`. Proved by `test_duplicate_ids_and_missing_fields_are_reported`.
6. **R6 — Missing fields and type checks on native records**: Missing required fields append `missing_field` to `data_issues`; rows without `"id"` are skipped; `"id"` must be a `str` and present fields must match their declared Python type or raise `InputError`. Enforced at `release_reporter/load.py:32-58`. Proved by `test_duplicate_ids_and_missing_fields_are_reported`.
7. **R7 — Policy validation**: Missing policy keys append `missing_field`; `missing_data` must be `"not_met"`; numeric thresholds must be finite `int` or `float` (booleans rejected). Enforced at `release_reporter/load.py:76-94`. Valid policy loading is exercised by `test_sample_metrics` and `test_passing_custom_cli` (negative invalid-policy branches have no dedicated test in the current suite).
8. **R8 — Valid test statuses**: Only `passed`, `failed`, `blocked`, and `not_run` are valid. Any other present status logs `unknown_status`, counts only in `planned` and `tests_by_status["unknown"]`, and never counts as executed or requirement coverage. Enforced at `release_reporter/metrics.py:17`, `release_reporter/metrics.py:66-74`, `release_reporter/metrics.py:85-91`. Proved by `test_unknown_status_counts_only_as_planned_and_unknown`, `test_bad_test_data_blocks_affected_gates`.
9. **R9 — Unknown requirement links**: A test linking to a requirement ID not in `requirements` logs `unknown_requirement` and updates no requirement row. Enforced at `release_reporter/metrics.py:78-84`. Proved by `test_bad_test_data_blocks_affected_gates`.
10. **R10 — Metric formulas, integer counts, and `N/A`**: `planned`, `executed`, and `open_blockers` stay integer counts with denominator `1`; `pass_rate = passed / executed`; `requirement_coverage` and `executed_coverage` divide covered/executed requirements by total requirements; rates are rounded to 4 decimals for display and become `"N/A"` when the denominator is `0` or there are no planned tests; `open_blockers` counts issues with `status == "open"` and `blocking is True`. Enforced at `release_reporter/metrics.py:41-48`, `release_reporter/metrics.py:85-107`. Proved by `test_sample_metrics`, `test_empty_tests_make_all_rates_unavailable`, `test_zero_executed_tests`, `test_duplicate_ids_and_missing_fields_are_reported`.
11. **R11 — Inclusive gates using exact fractions**: Gates run in fixed order (`open_blockers <= max_open_blockers`, `pass_rate >= min_pass_rate`, `executed_coverage >= min_executed_coverage`) using `Fraction(numerator, denominator)` vs `Fraction(str(threshold))`, so equality passes and `94999/100000` still fails `0.95`. Enforced at `release_reporter/gates.py:12-16`, `release_reporter/gates.py:36-42`. Proved by `test_pass_rate_boundaries`.
12. **R12 — Missing data and `N/A` fail gates**: An `"N/A"` metric or missing threshold marks its gate `NOT_MET`. Any `unknown_status` or `unknown_requirement` issue fails both `pass_rate` and `executed_coverage` with `"data issues affect this metric"`, while `open_blockers` remains independent. Enforced at `release_reporter/gates.py:20`, `release_reporter/gates.py:27-32`. Proved by `test_zero_executed_tests`, `test_data_issues_fail_affected_gates`, `test_bad_test_data_blocks_affected_gates`.
13. **R13 — Playwright import rules**: Nested suites flatten to `<file> > <title> [<projectName>]`; last result sets status (`passed` -> `passed`; `failed`/`timedOut`/`interrupted` -> `failed`; `skipped` or empty -> `not_run`; other -> `unknown`); `len(results) > 1` ending in `passed` sets `flaky: True`; `expectedStatus == "failed"` keeps failure and copies the first `type == "issue"` annotation description into `known_issue`; first `@R<digits>` tag overrides `--map` file mapping; missing link logs informational `unlinked_test` (does not fail gates). Enforced at `release_reporter/adapters.py:32-38`, `release_reporter/adapters.py:78-134`. Proved by `test_real_playwright_sample`, `test_nested_playwright_projects_and_unlinked_tests`, `test_playwright_last_result_controls_failure`.
14. **R14 — Jira CSV import rules**: Reads UTF-8 with optional BOM (`utf-8-sig`) in strict CSV mode; all 7 required columns and exact row widths are mandatory or exit `2`; `Summary` is stored verbatim; priorities map `Highest`/`Blocker` -> `critical`, `High` -> `high`, `Medium` -> `medium`, `Low`/`Lowest` -> `low`, and others log `unknown_priority` with `severity` omitted; `Done`/`Closed`/`Resolved` -> `closed`, others -> `open`; exact token `release-blocker` in comma/whitespace labels sets `blocking: True`; first comma-separated `Component/s` entry sets `module`; blank `Assignee` becomes `"Unassigned"`. Enforced at `release_reporter/adapters.py:39-48`, `release_reporter/adapters.py:137-169`. Proved by `test_jira_sample_mappings`, `test_jira_bom_csv_fields_and_unknown_priority`, `test_missing_jira_columns_exit_two`.
15. **R15 — Report format, ordering, and advisory text**: `generated_at` is UTC ISO-8601; `issues_by_*` dicts are sorted alphabetically by key and omit records lacking that field; recommendation is always advisory; Playwright runs add `flaky` and `unlinked` counts; any import adds `definitions["imports"]`. Enforced at `release_reporter/report.py:26-27`, `release_reporter/report.py:51-80`. Proved by `test_sample_cli`, `test_passing_custom_cli`, `test_sample_metrics`, `test_import_cli_reports_match_native_metrics`.
16. **R16 — HTML escaping, self-containment, and strict template fields**: Untrusted text is HTML-escaped with no `| safe` filter, no `http://`/`https://` external URLs exist, `"N/A"` renders without `(num/den)`, and missing report keys raise `UndefinedError`. Enforced at `release_reporter/report.py:16-23`, `release_reporter/templates/report.html.j2:1-3`, `release_reporter/templates/report.html.j2:71`. Proved by `test_sample_html`, `test_untrusted_report_text_is_escaped`, `test_html_preserves_na_and_exit_codes`, `test_template_has_no_safe_filter`, `test_html_rejects_missing_report_fields`.

## Tests

### `tests/test_adapters.py`
- `test_real_playwright_sample` (`tests/test_adapters.py:18`) -> Imports `samples/playwright/results.json` with `requirement-map.json`; proves 12 unique tests (11 passed, 1 failed with `known_issue`), `R2`/`R3` links, and zero data issues.
- `test_nested_playwright_projects_and_unlinked_tests` (`tests/test_adapters.py:33`) -> Proves nested suite flattening, `@R1` tag overriding `--map`, retry-to-pass `flaky` flag, `skipped` -> `not_run`, `unlinked_test` logging without failing gates, and CLI `flaky`/`unlinked` counts.
- `test_playwright_last_result_controls_failure` (`tests/test_adapters.py:71`) -> Parametrized over `failed`, `timedOut`, and `interrupted`; proves the final result controls failure even after an earlier pass.
- `test_jira_sample_mappings` (`tests/test_adapters.py:85`) -> Proves `samples/jira/issues.csv` maps priority, status, `release-blocker`, module, and blank assignee -> `"Unassigned"` with no data issues.
- `test_jira_bom_csv_fields_and_unknown_priority` (`tests/test_adapters.py:98`) -> Proves UTF-8 BOM reading, literal summary preservation, `Blocker`/`Lowest` mapping, exact `release-blocker` token matching, first component selection, and `unknown_priority` omitting `severity`.
- `test_missing_jira_columns_exit_two` (`tests/test_adapters.py:121`) -> Proves missing Jira CSV columns exit `2`, list the missing columns on `stderr`, and do not create `reports/`.
- `test_conflicting_sources_exit_two` (`tests/test_adapters.py:132`) -> Parametrized over `--tests`/`--playwright` and `--issues`/`--jira`; proves conflicting flags exit `2` with an error naming both flags.
- `test_import_cli_reports_match_native_metrics` (`tests/test_adapters.py:138`) -> Proves Playwright + Jira CLI output matches running the same normalized data through native JSON inputs, and checks HTML output and import definitions.

### `tests/test_cli.py`
- `test_sample_cli` (`tests/test_cli.py:40`) -> Proves `--sample` exits `1`, prints expected gate summaries, stamps UTC `generated_at`, and outputs the advisory failure recommendation.
- `test_passing_custom_cli` (`tests/test_cli.py:53`) -> Proves passing custom inputs exit `0`, write to a custom `--out` path, record input paths, and print `"All gates met (advisory)."`.
- `test_cli_input_errors` (`tests/test_cli.py:66`) -> Parametrized over missing file, broken JSON, `NaN`, and wrong root type; proves exit `2`, single-line `stderr` mentioning the file, empty `stdout`, and no `reports/` directory.
- `test_empty_tests_make_all_rates_unavailable` (`tests/test_cli.py:81`) -> Proves empty tests make all three rate metrics `"N/A"`, keep `requirement_coverage` denominator `1`, and exit `1`.
- `test_duplicate_ids_and_missing_fields_are_reported` (`tests/test_cli.py:90`) -> Proves duplicate IDs keep first records, count values remain `int`, missing fields become `None`, and all four data issues appear while exit code stays `0`.
- `test_bad_test_data_blocks_affected_gates` (`tests/test_cli.py:115`) -> Parametrized over `unknown_status` and `unknown_requirement`; proves bad test data fails `pass_rate` and `executed_coverage` (`exit 1`) even when calculated rates are `1.0`.

### `tests/test_gates.py`
- `test_pass_rate_boundaries` (`tests/test_gates.py:23`) -> Parametrized over `95/100`, `9499/10000`, and `94999/100000`; proves inclusive thresholds and exact `Fraction` checks against unrounded ratios.
- `test_zero_executed_tests` (`tests/test_gates.py:32`) -> Proves blocked-only tests give `pass_rate` `"N/A"` (`NOT_MET`) and `executed_coverage` `0.0`.
- `test_data_issues_fail_affected_gates` (`tests/test_gates.py:42`) -> Parametrized over `unknown_status` and `unknown_requirement`; proves both fail `pass_rate` and `executed_coverage` while leaving `open_blockers` `MET`.

### `tests/test_html.py`
- `test_sample_html` (`tests/test_html.py:12`) -> Parametrized over default and custom `--html` paths; proves timestamp, advisory text, three `NOT MET` cells, fraction formatting, and no `http://`/`https://` links.
- `test_untrusted_report_text_is_escaped` (`tests/test_html.py:28`) -> Proves `<script>` and quote payloads in test IDs, requirement titles, and assignees are HTML-escaped.
- `test_html_preserves_na_and_exit_codes` (`tests/test_html.py:46`) -> Proves native CLI skips HTML without `--html`, renders `"N/A"` without `(num/den)`, and does not overwrite existing HTML on an exit-`2` error.
- `test_html_cannot_overwrite_json` (`tests/test_html.py:62`) -> Proves pointing `--html` at the `--out` JSON file exits `2` and creates no file.
- `test_template_has_no_safe_filter` (`tests/test_html.py:69`) -> Proves `report.html.j2` never uses `| safe`.
- `test_html_rejects_missing_report_fields` (`tests/test_html.py:74`) -> Proves `StrictUndefined` raises `UndefinedError` if a required field is deleted from the report dict.

### `tests/test_metrics.py`
- `test_sample_metrics` (`tests/test_metrics.py:7`) -> Proves exact metrics, `tests_by_status`, all four `issues_by_*` dicts, requirement rows, empty `data_issues`, and `NOT_MET` gates on `samples/*.json`.
- `test_unknown_status_counts_only_as_planned_and_unknown` (`tests/test_metrics.py:37`) -> Proves an unrecognized native test status counts only in `planned` and `unknown`, leaves `executed` at `0` and `pass_rate` at `"N/A"`, does not cover its requirement, and logs `unknown_status`.

## Run and debug

### 1. Virtual environment setup (Windows PowerShell)

```powershell
python -m venv .venv
.venv\Scripts\Activate.ps1
pip install -r requirements.txt
```

### 2. Run all tests

```powershell
.venv\Scripts\python -m pytest -q --basetemp .pytest-tmp
```

`pyproject.toml:7-9` sets `testpaths = ["tests"]` and `pythonpath = ["."]`, so `pytest` finds both `release_reporter` and helper imports from `tests/test_cli.py`. `--basetemp .pytest-tmp` avoids Windows shared temp folder locks (`README.md:21`).

### 3. Run one test (`-k`)

```powershell
.venv\Scripts\python -m pytest -q --basetemp .pytest-tmp -k test_pass_rate_boundaries
```

`-k` matches any test function name containing that substring.

### 4. Stop at the first failure (`-x`)

```powershell
.venv\Scripts\python -m pytest -x --basetemp .pytest-tmp
```

### 5. Debug with `breakpoint()`

`breakpoint()` is Python's equivalent of TypeScript's `debugger;`. Place `breakpoint()` on a line (for example before `release_reporter/gates.py:36`) and run pytest with `-s` so the debugger can read keyboard input:

```powershell
.venv\Scripts\python -m pytest -s --basetemp .pytest-tmp -k test_pass_rate_boundaries
```

At the `(Pdb)` prompt:
- `p actual_ratio` — print a variable or expression.
- `n` — step to next line (step over).
- `s` — step into a function call.
- `c` — continue running until the next breakpoint or end.
- `q` — quit debugger.

Remove `breakpoint()` before committing.

### 6. Reading a Python traceback

Read Python tracebacks from **bottom to top**:
- The **last line** names the exception class and message (e.g., `jinja2.exceptions.UndefinedError: 'dict object' has no attribute 'title'`).
- The **frame directly above it** shows the exact file, line number, and function where the error fired.
- Earlier frames above that show the call chain leading there (just the reverse of a JavaScript stack trace, which prints the error at the top).

### 7. Run the CLI on samples

Native JSON sample (`README.md:18`):

```powershell
.venv\Scripts\python cli.py --sample
echo $LASTEXITCODE
```

Playwright JSON + Jira CSV sample (`README.md:79`):

```powershell
.venv\Scripts\python cli.py --playwright samples/playwright/results.json --map samples/playwright/requirement-map.json --jira samples/jira/issues.csv --requirements samples/requirements.json --policy samples/policy.json
echo $LASTEXITCODE
```

Both write `reports/release-report.json` and `reports/release-report.html` and exit `1`.

## Change a small feature (exercise)

**Feature goal**: Surface Playwright `known_issue` annotations in the generated JSON report and HTML page. Right now `load_playwright` already captures `record["known_issue"]` (`release_reporter/adapters.py:124`)—and `samples/playwright/results.json:146` already contains `"Known bug TS-002: unknown sort column returns HTTP 500"`—but `build_report` and `report.html.j2` do not display it yet.

**Files to touch**:
1. `tests/test_adapters.py`
2. `tests/test_html.py`
3. `release_reporter/report.py`
4. `release_reporter/templates/report.html.j2`
5. `README.md` (optional, to note the new report section)

**Steps (TDD order)**:
1. **Write the failing tests first**:
   - In `tests/test_adapters.py` (inside `test_import_cli_reports_match_native_metrics` around `tests/test_adapters.py:151-156`, or a new test function), assert that `report["known_issues"]` contains an entry for the failing `api/errors.spec.ts` test with `"Known bug TS-002: unknown sort column returns HTTP 500"`, and assert that text appears in `reports/release-report.html`.
   - In `tests/test_html.py`, add a check proving a `<script>` payload inside a `known_issue` description is escaped in the HTML output.
2. **Run the targeted test and watch it fail**:
   - Run `.venv\Scripts\python -m pytest -q --basetemp .pytest-tmp -k test_import_cli_reports_match_native_metrics`. Confirm it fails with `KeyError: 'known_issues'`.
3. **Add `known_issues` to `build_report`**:
   - In `release_reporter/report.py:59-80`, build a list of dicts (for example `{"id": test["id"], "known_issue": test["known_issue"]}`) for every test in `test_records.values()` that contains `"known_issue"`. Decide whether to include `"known_issues"` always (as `[]` when empty) or only when `playwright is not None`; always including it keeps the template compatible with `StrictUndefined` (`release_reporter/report.py:19`).
4. **Render `known_issues` in the HTML template**:
   - In `release_reporter/templates/report.html.j2` (for example after the `Tests by status` section around `release_reporter/templates/report.html.j2:135`), render a list or table when `known_issues` is non-empty. Rely on default Jinja2 autoescaping—do not add `| safe`.
5. **Run the full test suite and CLI sample**:
   - Run `.venv\Scripts\python -m pytest -q --basetemp .pytest-tmp` so all existing tests (including `test_template_has_no_safe_filter` and `test_html_rejects_missing_report_fields`) still pass.
   - Run the Playwright + Jira sample command and open `reports/release-report.html` to verify the rendered section.

## Interview questions

1. **Why does `evaluate_gates` use `Fraction` instead of comparing `metric["value"]` floats?**
   Display values are rounded to 4 decimals in `_metric` (`release_reporter/metrics.py:42`), so `94999/100000` displays as `0.95` even though it is below `0.95`. `evaluate_gates` compares `Fraction(numerator, denominator)` against `Fraction(str(threshold))` (`release_reporter/gates.py:36-38`) so rounding never lets a failing ratio slip past a gate, as proved by `test_pass_rate_boundaries` (`tests/test_gates.py:21`).
2. **Why does `load_policy` check `type(threshold) not in (int, float)` instead of `isinstance(threshold, (int, float))`?**
   In Python, `bool` is a subclass of `int`, so `isinstance(True, int)` is `True`. Checking `type(threshold) not in (int, float)` (`release_reporter/load.py:90`) rejects JSON booleans like `true` or `false` as policy thresholds while also rejecting `NaN`/`Infinity` via `math.isfinite` (`release_reporter/load.py:91`).
3. **How does the repo avoid hiding bad QA data?**
   Loaders and metric calculations append structured entries to a shared `data_issues` list for `missing_field`, `duplicate_*_id` (`release_reporter/load.py:38-52`, `release_reporter/adapters.py:54-58`), `unknown_status`, `unknown_requirement` (`release_reporter/metrics.py:70-84`), `unlinked_test` (`release_reporter/adapters.py:127-131`), and `unknown_priority` (`release_reporter/adapters.py:162-166`). Every data issue is printed in the JSON and HTML reports instead of being silently dropped.
4. **Why do `unknown_status` and `unknown_requirement` fail `pass_rate` and `executed_coverage` but not `open_blockers`?**
   `evaluate_gates` checks whether `data_issues` contains `unknown_status` or `unknown_requirement` (`release_reporter/gates.py:20`) and fails only `pass_rate` and `executed_coverage` (`release_reporter/gates.py:27-28`) because those two gates depend on test records. `open_blockers` depends only on defect records, so it stays independent (`tests/test_gates.py:47`).
5. **How does the Playwright adapter handle retries, flaky tests, and `test.fail`?**
   `load_playwright` inspects `results[-1]` as the final status (`release_reporter/adapters.py:112-115`). If `len(results) > 1` and the final status is `"passed"`, it marks `flaky = True` (`release_reporter/adapters.py:119-120`). If `expectedStatus == "failed"` (Playwright's `test.fail`), it keeps the failed status and copies the first `type == "issue"` annotation description to `known_issue` (`release_reporter/adapters.py:121-125`).
6. **How are Playwright tests linked to requirements, and do unlinked tests fail gates?**
   `load_playwright` starts with the optional `--map` lookup by spec `file` (`release_reporter/adapters.py:101`) and overrides it with the first tag matching `@R[0-9]+` (`release_reporter/adapters.py:102-105`). If neither exists, it appends `unlinked_test` (`release_reporter/adapters.py:126-131`), which is informational and does not trigger the `affected` gate failure in `release_reporter/gates.py:20`.
7. **What edge cases does `load_jira` handle when parsing CSV exports?**
   It opens with `encoding="utf-8-sig"` for Excel/Jira BOM headers (`release_reporter/adapters.py:141`), uses `csv.DictReader(..., strict=True)` (`release_reporter/adapters.py:142`), rejects missing columns or uneven row lengths (`release_reporter/adapters.py:143-148`), preserves `Summary` verbatim (`release_reporter/adapters.py:153`), splits labels on commas/whitespace so `release-blocker-extra` does not match `release-blocker` (`release_reporter/adapters.py:155`), and defaults blank `Assignee` to `"Unassigned"` (`release_reporter/adapters.py:157`).
8. **How is the HTML report protected against XSS and missing fields?**
   `HTML_ENV` enables `select_autoescape(["html", "j2"])` and `StrictUndefined` (`release_reporter/report.py:16-23`). Tests verify that `<script>` and quote payloads are escaped (`tests/test_html.py:28-43`), that `report.html.j2` never uses `| safe` (`tests/test_html.py:69-71`), and that deleting a required report key raises `UndefinedError` (`tests/test_html.py:74-82`).
9. **Why are there separate `_count` and `_metric` helpers in `metrics.py`?**
   `_metric` divides `numerator / denominator` and returns a `float` (or `"N/A"`) (`release_reporter/metrics.py:41-43`), whereas `_count` preserves an exact `int` with `denominator: 1` (`release_reporter/metrics.py:46-48`) so integer counts like `planned` and `open_blockers` render as `1` instead of `1.0` (`tests/test_cli.py:100`, `tests/test_cli.py:103`).
10. **What do the three CLI exit codes mean for CI pipelines?**
    `cli.py` returns `0` when all gates are `MET`, `1` when any gate is `NOT_MET` (`cli.py:68`), and `2` when inputs or CLI flags are invalid or unreadable (`cli.py:33`, `cli.py:44`, `cli.py:56-58`). This lets a pipeline tell a release-gate failure (`1`, report written) apart from a broken job configuration or corrupt file (`2`, no report written).

## Self-check

1. Trace `python cli.py --playwright ... --jira ...` from `cli.py:14` to the exit code: which function runs at each stage and what data structure passes between them?
2. If a Playwright test has two results—first `timedOut`, second `passed`—and has both tag `@R1` and a `--map` entry for `R2`, what `status`, `flaky`, and `requirement` fields end up in its record?
3. Why does a single test with `status: "skipped"` in native JSON fail the `pass_rate` and `executed_coverage` gates even if another test passes and covers the only requirement, whereas `"skipped"` in Playwright JSON does not?
4. What happens if `pass_rate` is `94999 / 100000` and `min_pass_rate` is `0.95`—what appears in the JSON `value` field, and what is the gate `status`?
5. If a test in `tests/test_html.py` fails with `UndefinedError`, which setting in `release_reporter/report.py` caused it and how would you isolate and debug just that one test in PowerShell?
