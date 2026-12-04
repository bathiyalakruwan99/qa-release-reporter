import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { existsSync, mkdtempSync, readFileSync, rmdirSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve, sep, win32 } from 'node:path';

const root = resolve(import.meta.dirname, '..');
const read = (path) => readFileSync(path, 'utf8');
const lf = (text) => text.replaceAll('\r\n', '\n');
const { scenarios } = JSON.parse(read(join(root, 'parity/scenarios.json')));

function relocate_inputs(report, sample) {
  // Only rewrite path strings in the recorded inputs block. Keep every other report byte.
  return report.replace(/("inputs": \{\n)([\s\S]*?)(\n  \},)/, (_, open, inputs, close) => {
    const local = inputs.replace(/(: )("(?:[^"\\]|\\.)*")(?=,?$)/gm, (_match, prefix, quoted) => {
      const path = JSON.parse(quoted);
      return prefix + JSON.stringify(sample
        ? join(root, 'samples', win32.basename(path))
        : path.replaceAll('\\', sep));
    });
    return open + local + close;
  });
}

function without_timestamp(report) {
  return report.replace(/^  "generated_at": "[^"\n]+",\n/m, '');
}

function check(id, out) {
  const golden = join(root, 'parity/golden', id);
  const expected = JSON.parse(read(join(golden, 'result.json')));
  const prefix = 'parity/golden/' + id + '/out/';
  const args = expected.args.map((arg) => arg.startsWith(prefix) ? join(out, arg.slice(prefix.length)) : arg);
  const run = spawnSync(process.execPath, [join(root, 'dist/src/cli.js'), ...args], {
    cwd: root, encoding: 'utf8',
  });
  if (run.error) throw run.error;
  assert.equal(run.status, expected.exitCode, 'exit code');
  assert.equal(lf(run.stdout), lf(expected.stdout), 'stdout');
  const stderr = lf(run.stderr);
  if (expected.exitCode === 2) {
    assert.match(stderr, /^error:/, 'stderr');
    if (id === 'error-missing-file') assert.match(stderr, /missing\.json/, 'stderr');
    else assert.equal(stderr, lf(expected.stderr), 'stderr');
  } else {
    assert.equal(stderr, '', 'stderr');
  }
  const captured = join(golden, 'out/release-report.json');
  const produced = join(out, 'release-report.json');
  assert.equal(existsSync(produced), existsSync(captured), 'JSON report existence');
  if (existsSync(captured)) {
    const expectedJson = without_timestamp(relocate_inputs(lf(read(captured)), args.includes('--sample')));
    assert.equal(without_timestamp(lf(read(produced))), expectedJson, 'JSON report bytes');
  }
  const capturedHtml = join(golden, 'out/release-report.html');
  const producedHtml = join(out, 'release-report.html');
  assert.equal(existsSync(producedHtml), existsSync(capturedHtml), 'HTML report existence');
  if (existsSync(capturedHtml)) {
    assert.equal(stderr, '', 'stderr for HTML report');
    const withoutHtmlTimestamp = (html) => lf(html).replace(
      /<time datetime="[^"]+">[^<]+<\/time>/, '<time datetime=""></time>');
    assert.equal(withoutHtmlTimestamp(read(producedHtml)), withoutHtmlTimestamp(read(capturedHtml)), 'HTML report bytes');
  }
}

let failed = false;
for (const { id } of scenarios) {
  const out = mkdtempSync(join(tmpdir(), 'qa-release-parity-'));
  try {
    check(id, out);
    console.log('PASS ' + id);
  } catch (error) {
    failed = true;
    console.log('FAIL ' + id + ' (' + error.message.split('\n', 1)[0] + ')');
  } finally {
    rmSync(join(out, 'release-report.html'), { force: true });
    rmSync(join(out, 'release-report.json'), { force: true });
    rmdirSync(out);
  }
}
process.exitCode = Number(failed);
