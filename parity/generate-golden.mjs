#!/usr/bin/env node
// Records what the current CLI does for every scenario in parity/scenarios.json, as golden files.
// Run once with the Python CLI before the TypeScript port; the port is checked against these files.
// Historical: Python was retired after parity; check out tag v1-python to re-run it, and set
// PYTHONIOENCODING=utf-8 so Windows does not record the em dash in stdout as U+FFFD.
// Usage: node parity/generate-golden.mjs <command...>   e.g. node parity/generate-golden.mjs .venv/Scripts/python cli.py
import { spawnSync } from 'node:child_process';
import { mkdirSync, readFileSync, writeFileSync, existsSync, rmSync } from 'node:fs';
import { join, resolve } from 'node:path';

const root = resolve(import.meta.dirname, '..');
const [command, ...prefix] = process.argv.slice(2);
if (!command) {
  console.error('Usage: node parity/generate-golden.mjs <command...>');
  process.exit(2);
}
const { scenarios } = JSON.parse(readFileSync(join(root, 'parity/scenarios.json'), 'utf8'));

for (const { id, args } of scenarios) {
  const dir = join(root, 'parity/golden', id);
  rmSync(dir, { recursive: true, force: true });
  const out = join(dir, 'out');
  mkdirSync(out, { recursive: true });
  // Every run writes into its own folder: the JSON report always, the HTML report when asked or by default.
  const finalArgs = args.map((a) => a.replace('@OUT', 'parity/golden/' + id + '/out'));
  if (!finalArgs.includes('--out')) finalArgs.push('--out', `parity/golden/${id}/out/release-report.json`);
  const defaultHtml = (finalArgs.includes('--sample') || finalArgs.includes('--playwright') || finalArgs.includes('--jira'))
    && !finalArgs.includes('--html');
  if (defaultHtml) finalArgs.push('--html', `parity/golden/${id}/out/release-report.html`);
  const run = spawnSync(command, [...prefix, ...finalArgs], { cwd: root, encoding: 'utf8' });
  writeFileSync(join(dir, 'result.json'), `${JSON.stringify({ args: finalArgs, exitCode: run.status, stdout: run.stdout, stderr: run.stderr }, null, 2)}\n`);
  const files = ['release-report.json', 'release-report.html'].filter((f) => existsSync(join(out, f)));
  console.log(`${id}: exit ${run.status}, files: ${files.join(', ') || 'none'}`);
}
