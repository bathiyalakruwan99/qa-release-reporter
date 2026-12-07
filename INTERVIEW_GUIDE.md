# Interview guide

## 1. What problem does the reporter solve?

It brings test results, issues, and requirements together so a reviewer can check whether a release meets its QA policy.
The JSON and HTML reports show gate results, the counts behind the rates, and data issues that need attention.
Release approval stays with the reviewer.

[Report builder](src/report.ts#L29) Ã‚Â· [Fail report](samples/reports/fail/release-report.html)

## 2. Why separate the importers, metrics, gates, and rendering?

The importers convert Playwright JSON and Jira CSV into records the tool can also load from native JSON files.
That lets each input format use the same metric calculations and gate rules. Both output formats use the resulting
report, so the HTML renderer can display the decision without recalculating it.

[Report builder](src/report.ts#L29) Ã‚Â· [HTML renderer](src/html.ts#L54) Ã‚Â· [Import test](test/cli.test.ts#L273)

## 3. What is a tricky gate boundary?

With a minimum pass rate of 0.95, 95 out of 100 passes meets the gate. A rate of 94,999 out of 100,000 falls short
of that threshold even though it displays as 0.95. The gate cross-multiplies the metric and threshold fractions
using `BigInt`.

[Gate evaluator](src/gates.ts#L13) Ã‚Â· [Boundary tests](test/metrics.test.ts#L19)

## 4. How do you handle missing or suspect data?

A pass rate with zero executed tests is `N/A` and fails its gate. Unknown test statuses or requirement IDs fail both
the pass-rate and executed-coverage gates. The blocker gate still uses its own threshold and count.

[Metrics](src/metrics.ts#L37) Ã‚Â· [Gate evaluator](src/gates.ts#L23) Ã‚Â· [Data tests](test/metrics.test.ts#L34)

## 5. How do you handle retries and expected failures from Playwright?

The importer creates one record per spec and project and uses the last result to set its status. A retry that finishes
with a pass counts as passed and is flagged as flaky. An expected failure that ends in a failure counts as failed,
and the first issue annotation is recorded when present.

[Playwright importer](src/adapters.ts#L67) Ã‚Â· [Playwright tests](test/cli.test.ts#L155)

## 6. How did you verify the TypeScript port against Python v1?

The 36 ported tests cover the rules and CLI behavior, and a 37th checks that fresh CLI reports match the saved samples.
The parity checker passed all 11 scenarios against captured Python v1 exit codes, stdout, stderr, and report files.
It accounts for line endings, timestamps, and input paths, and checks the missing-file error for the expected filename.

[Workflow](.github/workflows/tests.yml) Ã‚Â· [Sample test](test/samples.test.ts) Ã‚Â· [Checker](parity/check.mjs) Ã‚Â·
[Scenarios](parity/scenarios.json) Ã‚Â· [Golden HTML](parity/golden/sample/out/release-report.html)

## 7. How do I run it and interpret the exit code?

With Node.js 22.13 or newer, run `npm ci` and then `npm run report -- --sample`. The sample writes JSON and HTML under
`reports/` and exits with 1 because all three gates miss their thresholds. Exit code 0 means all gates met, and 2
means an input error.

[Package scripts](package.json#L6) Ã‚Â· [CLI](src/cli.ts#L84) Ã‚Â· [Sample test](test/cli.test.ts#L61)

## 8. What are its current limitations?

The CLI reads files, with no direct integration with Jira or CI systems. Playwright requirement links need a tag or
a map file. Release history and Excel export are outside the current scope.

[Limitations](README.md#limitations) Ã‚Â· [CLI options](src/cli.ts#L95) Ã‚Â· [Importer](src/adapters.ts#L83)

## 9. What would you do next?

I'd start with the planned direct Jira integration so a user can run a report without first exporting a CSV.
I'd use the current Jira mapping and import parity test to verify that the same issues produce the same metrics
through either input path.

[Project status](README.md#status) Ã‚Â· [Jira importer](src/adapters.ts#L167) Ã‚Â· [Import test](test/cli.test.ts#L273)
