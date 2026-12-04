import { realpathSync } from "node:fs";
import { EOL } from "node:os";
import { basename, dirname, join, parse, resolve, sep } from "node:path";
import { parseArgs } from "node:util";
import { write_html_report } from "./html";
import { float_text } from "./json";
import { InputError } from "./load";
import { build_report, write_report } from "./report";

const INPUTS = ["tests", "issues", "requirements", "policy"] as const;
const SAMPLE_DIR = resolve(__dirname, "../../samples");
const OPTIONS = {
  help: { type: "boolean", short: "h" },
  sample: { type: "boolean" },
  tests: { type: "string" },
  playwright: { type: "string" },
  issues: { type: "string" },
  jira: { type: "string" },
  map: { type: "string" },
  requirements: { type: "string" },
  policy: { type: "string" },
  out: { type: "string" },
  html: { type: "string" },
} as const;

const USAGE = [
  "usage: cli.js [-h] [--sample] [--tests TESTS | --playwright PLAYWRIGHT]",
  "              [--issues ISSUES | --jira JIRA] [--map MAP]",
  "              [--requirements REQUIREMENTS] [--policy POLICY] [--out OUT]",
  "              [--html HTML]",
].join(EOL);

function path_argument(value: string | undefined): string | undefined {
  if (value === undefined) return undefined;
  const root = sep === "/" && /^\/\/(?:[^/]|$)/.test(value) ? "//" : parse(value).root;
  const separators = sep === "\\" ? /[\\/]+/ : /\/+/;
  const parts = value.slice(root.length).split(separators).filter((part) => part && part !== ".");
  const prefix = sep === "\\" ? root.replaceAll("/", "\\") : root;
  return (prefix + parts.join(sep)) || ".";
}

function resolved_path(path: string): string {
  try {
    return realpathSync.native(path);
  } catch (error) {
    const code = (error as NodeJS.ErrnoException).code;
    if (code !== "ENOENT" && code !== "ENOTDIR") throw error;
    const parent = dirname(path);
    return parent === path ? path : join(resolved_path(parent), basename(path));
  }
}

function same_path(first: string, second: string): boolean {
  const paths = [first, second].map((path) => resolved_path(resolve(path)));
  return sep === "\\" ? paths[0].toLowerCase() === paths[1].toLowerCase() : paths[0] === paths[1];
}

function error_line(message: string): number {
  process.stderr.write("error: " + message.split(/\r\n|[\n\r\v\f\x1c-\x1e\x85\u2028\u2029]/).join(" ") + EOL);
  return 2;
}

function parse_args(argv: string[]) {
  const args = argv.map((argument) => {
    const name = argument.split("=", 1)[0];
    if (!name.startsWith("--") || name === "--") return argument;
    const matches = Object.keys(OPTIONS).filter((key) => ("--" + key).startsWith(name));
    return matches.length === 1 ? "--" + matches[0] + argument.slice(name.length) : argument;
  });
  const { values, tokens } = parseArgs({ args, options: OPTIONS, tokens: true });
  for (const names of [["tests", "playwright"], ["issues", "jira"]]) {
    const sources = tokens.filter((token) => token.kind === "option" && names.includes(token.name));
    const first = sources[0];
    if (first?.kind !== "option") continue;
    for (const token of sources) {
      if (token.kind === "option" && token.name !== first.name) {
        throw new InputError("argument --" + token.name + ": not allowed with argument --" + first.name);
      }
    }
  }
  return values;
}

export function main(argv = process.argv.slice(2)): number {
  let args;
  try {
    args = parse_args(argv);
  } catch (error) {
    if (!(error instanceof Error)) throw error;
    return error_line(error.message);
  }
  if (args.help) {
    process.stdout.write([
      USAGE, "",
      "Generate an advisory release report from native, Playwright, or Jira inputs.", "",
      "options:",
      "  -h, --help            show this help message and exit",
      "  --sample              use the bundled sample files",
      "  --tests TESTS",
      "  --playwright PLAYWRIGHT",
      "                        import Playwright JSON test results",
      "  --issues ISSUES",
      "  --jira JIRA           import a Jira CSV export",
      "  --map MAP             map Playwright file paths to requirement IDs",
      "  --requirements REQUIREMENTS",
      "  --policy POLICY",
      "  --out OUT",
      "  --html HTML           write HTML (default with --sample, --playwright, or --jira)",
      "",
    ].join(EOL));
    return 0;
  }

  const importing = args.playwright !== undefined || args.jira !== undefined;
  if (args.sample && (INPUTS.some((name) => args[name] !== undefined) || importing || args.map !== undefined)) {
    return error_line("--sample cannot be combined with custom inputs");
  }
  if (args.map !== undefined && args.playwright === undefined) return error_line("--map requires --playwright");
  if (!args.sample) {
    const sources = { ...args, tests: args.tests ?? args.playwright, issues: args.issues ?? args.jira };
    const missing = INPUTS.filter((name) => sources[name] === undefined).map((name) => "--" + name);
    if (missing.length) return error_line("missing required arguments " + missing.join(", "));
  }

  const paths = Object.fromEntries(INPUTS.map((name) => [
    name, args.sample ? join(SAMPLE_DIR, name + ".json") : path_argument(args[name]),
  ]));
  const out = path_argument(args.out) ?? join("reports", "release-report.json");
  const html = path_argument(args.html) ?? (args.sample || importing ? join("reports", "release-report.html") : undefined);
  try {
    if (html !== undefined && same_path(html, out)) throw new InputError("--out and --html must use different paths");
    const report = build_report({
      tests: paths.tests,
      issues: paths.issues,
      requirements: paths.requirements!,
      policy: paths.policy!,
      playwright: path_argument(args.playwright),
      jira: path_argument(args.jira),
      requirement_map: path_argument(args.map),
    });
    write_report(report, out);
    if (html !== undefined) write_html_report(report, html);

    for (const gate of report.gates) {
      const metric = report.metrics[gate.name];
      const value = gate.name === "open_blockers" ? gate.actual
        : metric.numerator + "/" + metric.denominator + " = "
        + (typeof gate.actual === "number" ? float_text(gate.actual) : gate.actual);
      process.stdout.write(gate.name + ": " + value + " (" + gate.status + ")" + EOL);
    }
    process.stdout.write(report.recommendation + EOL);
    return Number(report.gates.some((gate) => gate.status === "NOT_MET"));
  } catch (error) {
    if (error instanceof InputError || (error instanceof Error && "code" in error)) return error_line(error.message);
    throw error;
  }
}

if (require.main === module) process.exitCode = main();
