import { mkdirSync, writeFileSync } from "node:fs";
import { EOL } from "node:os";
import { dirname } from "node:path";
import { float_text, JsonFloat } from "./json";
import type { build_report } from "./report";

type Report = ReturnType<typeof build_report>;

function required<T extends object, K extends keyof T>(record: T, field: K): Exclude<T[K], undefined> {
  const value = record[field];
  if (!Object.hasOwn(record, field) || value === undefined) {
    throw new TypeError("Missing report field: " + String(field));
  }
  return value as Exclude<T[K], undefined>;
}

const entities = new Map([
  ["&", "&amp;"], ["<", "&lt;"], [">", "&gt;"], ['"', "&#34;"], ["'", "&#39;"],
]);

function escape_html(value: unknown): string {
  const text = value instanceof JsonFloat ? float_text(value.value) : String(value);
  return text.replace(/[&<>"']/g, (character) => entities.get(character)!);
}

function field<T extends object, K extends keyof T>(record: T, key: K): string {
  return escape_html(required(record, key));
}

function metric_value(value: number | "N/A", metric: Report["metrics"]["planned"], rate: boolean): string {
  if (value === "N/A") return "N/A";
  const display = escape_html(rate && typeof value === "number" ? float_text(value) : value);
  return `${display} (${field(metric, "numerator")}/${field(metric, "denominator")})`;
}

function is_rate(name: string): boolean {
  return name.endsWith("_rate") || name.endsWith("_coverage");
}

function counts_table(caption: string, label: string, counts: Iterable<[string, number]>): string {
  const rows = Array.from(counts, ([name, count]) =>
    `      <tr><th scope="row">${escape_html(name)}</th><td>${escape_html(count)}</td></tr>\n`).join("");
  return `  <table>
    <caption>${escape_html(caption)}</caption>
    <thead>
      <tr><th scope="col">${escape_html(label)}</th><th scope="col">Count</th></tr>
    </thead>
    <tbody>
${rows || '      <tr><td colspan="2">None</td></tr>\n'}    </tbody>
  </table>
`;
}

export function render_html(report: Report): string {
  const generated_at = field(report, "generated_at");
  const metrics = required(report, "metrics");
  const gate_rows = required(report, "gates").map((gate) => {
    const name = required(gate, "name");
    const metric = required(metrics, name);
    const threshold = required(gate, "threshold");
    const actual = required(gate, "actual");
    const status = required(gate, "status");
    return `            <tr>
              <th scope="row">${escape_html(name)}</th>
              <td>${threshold === null ? "N/A" : escape_html(threshold)}</td>
              <td>
                ${name === "open_blockers" ? escape_html(actual) : metric_value(actual, metric, is_rate(name))}
              </td>
              <td class="gate-status ${escape_html(status.toLowerCase().replaceAll("_", "-"))}">${escape_html(status.replaceAll("_", " "))}</td>
              <td>${field(gate, "reason")}</td>
            </tr>
`;
  }).join("");
  const metric_rows = Object.entries(metrics).map(([name, metric]) => `          <tr>
            <th scope="row">${escape_html(name)}</th>
            <td>${metric_value(required(metric, "value"), metric, is_rate(name))}</td>
          </tr>
`).join("");
  const tests_table = counts_table("Tests by status", "Status", Object.entries(required(report, "tests_by_status")));
  const import_counts = report.flaky === undefined ? "" :
    `      <p>Flaky tests: ${field(report, "flaky")}. Unlinked tests: ${field(report, "unlinked")}.</p>\n`;
  const requirement_rows = required(report, "requirements").map((requirement) => {
    const title = required(requirement, "title");
    return `            <tr>
              <th scope="row">${field(requirement, "id")}</th>
              <td>${title === null ? "N/A" : escape_html(title)}</td>
              <td>${field(requirement, "tests")}</td>
              <td>${field(requirement, "executed_tests")}</td>
              <td>${required(requirement, "covered") ? "Yes" : "No"}</td>
              <td>${required(requirement, "executed") ? "Yes" : "No"}</td>
            </tr>
`;
  }).join("");
  const severity = counts_table("By severity", "Severity", required(report, "issues_by_severity"));
  const status = counts_table("By status", "Status", required(report, "issues_by_status"));
  const module = counts_table("By module", "Module", required(report, "issues_by_module"));
  const assignee = counts_table("By assignee", "Assignee", required(report, "issues_by_assignee"));
  const data_issues = required(report, "data_issues").map((issue) => {
    const id = required(issue, "id");
    const label = id === null ? "" : ` (${escape_html(id)})`;
    return `        <li><strong>${field(issue, "type")}${label}</strong> — ${field(issue, "detail")}</li>\n`;
  }).join("");
  const definitions = Object.entries(required(report, "definitions")).map(([name, definition]) =>
    `        <li><strong>${escape_html(name)}</strong> — ${escape_html(definition)}</li>\n`).join("");

  return `<!doctype html>
<html lang="en">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width, initial-scale=1">
  <title>Release quality report</title>
  <style>
    :root { color-scheme: light; }
    body {
      max-width: 68rem;
      margin: 0 auto;
      padding: 1.25rem;
      background: #fff;
      color: #1e293b;
      font: 1rem/1.5 system-ui, sans-serif;
      overflow-wrap: anywhere;
    }
    header { border-bottom: 2px solid #cbd5e1; }
    h1, h2 { line-height: 1.2; }
    h1 { margin: .25rem 0; }
    section { margin-block: 1.75rem; }
    table { width: 100%; border-collapse: collapse; }
    caption { text-align: left; font-weight: 700; padding-block: .25rem; }
    th, td { border-bottom: 1px solid #cbd5e1; padding: .4rem .6rem; text-align: left; vertical-align: top; }
    thead { background: #f1f5f9; }
    .table-scroll { overflow-x: auto; }
    .issue-tables {
      display: grid;
      grid-template-columns: repeat(auto-fit, minmax(min(100%, 14rem), 1fr));
      gap: 1rem;
      align-items: start;
    }
    .gate-status { font-weight: 700; white-space: nowrap; }
    .met { color: #166534; }
    .not-met { color: #991b1b; }
    li + li { margin-top: .35rem; }
    @media print {
      body { max-width: none; padding: 0; color: #000; font-size: 10pt; }
      h2, caption { break-after: avoid; }
      thead { display: table-header-group; }
      tr { break-inside: avoid; }
      .table-scroll { overflow: visible; }
      .gate-status { color: inherit; }
      .issue-tables { display: block; }
      .issue-tables table + table { margin-top: .75rem; }
    }
  </style>
</head>
<body>
  <header>
    <h1>Release quality report</h1>
    <p>Generated <time datetime="${generated_at}">${generated_at}</time></p>
    <p>Advisory — not a release approval</p>
  </header>
  <main>
    <section>
      <h2>Recommendation</h2>
      <p>${field(report, "recommendation")}</p>
    </section>
    <section>
      <h2>Gates</h2>
      <div class="table-scroll">
        <table>
          <thead>
            <tr>
              <th scope="col">Name</th>
              <th scope="col">Threshold</th>
              <th scope="col">Actual</th>
              <th scope="col">Status</th>
              <th scope="col">Reason</th>
            </tr>
          </thead>
          <tbody>
${gate_rows}          </tbody>
        </table>
      </div>
    </section>
    <section>
      <h2>Metrics</h2>
      <table>
        <thead>
          <tr><th scope="col">Metric</th><th scope="col">Value (numerator/denominator)</th></tr>
        </thead>
        <tbody>
${metric_rows}        </tbody>
      </table>
    </section>
    <section>
      ${tests_table}
${import_counts}    </section>
    <section>
      <h2>Requirements</h2>
      <div class="table-scroll">
        <table>
          <thead>
            <tr>
              <th scope="col">ID</th>
              <th scope="col">Title</th>
              <th scope="col">Tests</th>
              <th scope="col">Executed tests</th>
              <th scope="col">Covered</th>
              <th scope="col">Executed</th>
            </tr>
          </thead>
          <tbody>
${requirement_rows || '            <tr><td colspan="6">None</td></tr>\n'}          </tbody>
        </table>
      </div>
    </section>
    <section>
      <h2>Issues</h2>
      <div class="issue-tables">
        ${severity}
        ${status}
        ${module}
        ${assignee}
      </div>
    </section>
    <section>
      <h2>Data issues</h2>
${data_issues ? `      <ul>\n${data_issues}      </ul>\n` : "      <p>None</p>\n"}    </section>
    <section>
      <h2>Definitions</h2>
      <ul>
${definitions}      </ul>
    </section>
  </main>
</body>
</html>
`;
}

export function write_html_report(report: Report, path: string) {
  const html = render_html(report);
  mkdirSync(dirname(path), { recursive: true });
  writeFileSync(path, html.replace(/\n/g, EOL), "utf8");
}
