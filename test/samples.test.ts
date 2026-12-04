import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { test } from "node:test";
import { report_files, run_sample } from "../src/samples";

test("test_saved_samples_match_fresh_cli_reports", () => {
  for (const name of ["pass", "fail"] as const) {
    const [json, html] = run_sample(name);
    const saved = report_files.map((file) =>
      readFileSync(resolve(__dirname, "../../samples/reports", name, file), "utf8").replaceAll("\r\n", "\n"));
    const without_json_timestamp = (value: string) => value.replace(/^  "generated_at": "[^"\n]+",\n/m, "");
    const without_html_timestamp = (value: string) =>
      value.replace(/<time datetime="[^"]+">[^<]+<\/time>/, '<time datetime=""></time>');
    assert.equal(without_json_timestamp(saved[0]), without_json_timestamp(json), name + " JSON");
    assert.equal(without_html_timestamp(saved[1]), without_html_timestamp(html), name + " HTML");
  }
});
