import { spawnSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmdirSync, unlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";

const directory = resolve(__dirname, "../../samples/reports");
const cli = join(__dirname, "cli.js");
export const sample_results = { pass: 0, fail: 1 } as const;
export const report_files = ["release-report.json", "release-report.html"] as const;

export function run_sample(name: keyof typeof sample_results) {
  const cwd = join(directory, name);
  const out = mkdtempSync(join(tmpdir(), "qa-release-sample-"));
  const [json, html] = report_files.map((file) => join(out, file));
  try {
    const result = spawnSync(process.execPath, [
      cli, "--tests", "tests.json", "--issues", "issues.json",
      "--requirements", "requirements.json", "--policy", "policy.json", "--out", json, "--html", html,
    ], { cwd, encoding: "utf8" });
    if (result.error) throw result.error;
    if (result.status !== sample_results[name] || result.stderr !== "") {
      throw new Error(`Sample ${name} exited with ${result.status}: ${result.stderr || result.stdout}`);
    }
    return [json, html].map((path) => readFileSync(path, "utf8").replaceAll("\r\n", "\n"));
  } finally {
    for (const path of [json, html]) {
      try {
        unlinkSync(path);
      } catch (error) {
        if ((error as NodeJS.ErrnoException).code !== "ENOENT") throw error;
      }
    }
    rmdirSync(out);
  }
}

if (require.main === module) {
  // Use a fixed display timestamp so regeneration produces identical files.
  const timestamp = "2026-01-01T00:00:00+00:00";
  for (const name of ["pass", "fail"] as const) {
    const [json, html] = run_sample(name);
    const generated_at = JSON.parse(json).generated_at as string;
    writeFileSync(join(directory, name, report_files[0]), json.replace(
      `"generated_at": "${generated_at}"`, `"generated_at": "${timestamp}"`), "utf8");
    writeFileSync(join(directory, name, report_files[1]), html.replace(
      `<time datetime="${generated_at}">${generated_at}</time>`,
      `<time datetime="${timestamp}">${timestamp}</time>`), "utf8");
  }
}
