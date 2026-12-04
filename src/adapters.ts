import { python_repr } from "./json";
import { _read_json, DataIssue, InputError, is_object, read_text, RecordData, Records } from "./load";

export const IMPORT_DEFINITIONS = [
  'Playwright JSON recursively imports nested suites as one test per spec and',
  'project. The ID is "<file> > <title> [<projectName>]". The last result sets the',
  'status: passed stays passed, failed/timedOut/interrupted become failed, and',
  'skipped or an empty results list becomes not_run. Other statuses count as',
  'unknown. An expectedStatus of failed preserves this status and copies the',
  'first issue annotation description into known_issue when available. A final',
  'pass after multiple results sets flaky to true and increments the flaky count.',
  'Pass rate is still passed divided by executed tests. The first @R followed',
  'by digits on a spec supplies the requirement ID. Otherwise the optional',
  'file-to-requirement map supplies it. Tests without either link count as',
  'unlinked and raise an informational unlinked_test issue.',
  '',
  'Jira CSV uses UTF-8 with an optional BOM and requires Issue key, Summary,',
  'Priority, Status, Labels, Component/s, and Assignee. Issue key supplies the ID',
  'and Summary is preserved as literal text. Highest and Blocker map to critical,',
  'High to high, Medium to medium, and Low and Lowest to low. Other priorities',
  'raise unknown_priority and leave severity unset. Done, Closed, and Resolved',
  'map to closed and all other statuses map to open. The release-blocker label',
  'sets blocking when present among comma- or whitespace-separated labels. The',
  'first comma-separated component supplies the module. An empty Assignee becomes',
  'Unassigned. For either import, duplicate IDs retain the first record and',
  'raise a data issue.',
].join("\n");

const PLAYWRIGHT_STATUSES = new Map([
  ["passed", "passed"], ["failed", "failed"], ["timedOut", "failed"], ["interrupted", "failed"], ["skipped", "not_run"],
]);
const JIRA_COLUMNS = ["Issue key", "Summary", "Priority", "Status", "Labels", "Component/s", "Assignee"];
const JIRA_SEVERITIES = new Map([
  ["Highest", "critical"], ["Blocker", "critical"], ["High", "high"],
  ["Medium", "medium"], ["Low", "low"], ["Lowest", "low"],
]);
const JIRA_CLOSED = new Set(["Done", "Closed", "Resolved"]);

function _add_record(records: Records, record: RecordData & { id: string }, kind: string, data_issues: DataIssue[]) {
  if (records.has(record.id)) {
    data_issues.push({
      type: "duplicate_" + kind + "_id", id: record.id, detail: "Ignored duplicate imported " + kind,
    });
    return false;
  }
  records.set(record.id, record);
  return true;
}

function _object_list(container: RecordData, field: string): RecordData[] {
  const values = Object.hasOwn(container, field) ? container[field] : [];
  if (!Array.isArray(values) || !values.every(is_object)) throw new InputError(field + " must be an array of objects");
  return values;
}

function _text_field(record: RecordData, field: string): string {
  const value = record[field];
  if (typeof value !== "string") throw new InputError(field + " must be a string");
  return value;
}

function* _playwright_specs(container: RecordData): Generator<RecordData> {
  yield* _object_list(container, "specs");
  for (const suite of _object_list(container, "suites")) yield* _playwright_specs(suite);
}

function _playwright_record(test: RecordData, id: string, requirement: unknown) {
  const results = _object_list(test, "results");
  const last_status = results.length ? _text_field(results.at(-1)!, "status") : "skipped";
  const status = PLAYWRIGHT_STATUSES.get(last_status) ?? "unknown";
  const record: RecordData & { id: string } = { id, status };
  if (requirement !== undefined) record.requirement = requirement;
  if (results.length > 1 && status === "passed") record.flaky = true;
  if (test.expectedStatus === "failed") {
    const annotation = _object_list(test, "annotations").find(
      (item) => item.type === "issue" && typeof item.description === "string",
    );
    if (annotation) record.known_issue = annotation.description;
  }
  return record;
}

export function load_playwright(path: string, data_issues: DataIssue[], requirement_map?: string): Records {
  const links = requirement_map === undefined ? {} : _read_json(requirement_map, "object");
  if (Object.values(links).some((value) => typeof value !== "string" || !value)) {
    throw new InputError(requirement_map + ": requirement map values must be nonempty strings");
  }
  const report = _read_json(path, "object");
  if (!Object.hasOwn(report, "suites")) throw new InputError(path + ": missing suites");
  const records: Records = new Map();
  try {
    for (const spec of _playwright_specs(report)) {
      const file = _text_field(spec, "file");
      const title = _text_field(spec, "title");
      const tags = Object.hasOwn(spec, "tags") ? spec.tags : [];
      if (!Array.isArray(tags) || !tags.every((tag) => typeof tag === "string")) {
        throw new InputError("tags must be an array of strings");
      }
      const tag = tags.find((tag) => /^@R[0-9]+(?![\s\S])/.test(tag));
      const requirement = tag ? tag.slice(1) : Object.hasOwn(links, file) ? links[file] : undefined;

      for (const test of _object_list(spec, "tests")) {
        const project = _text_field(test, "projectName");
        const id = file + " > " + title + " [" + project + "]";
        const record = _playwright_record(test, id, requirement);
        if (_add_record(records, record, "test", data_issues) && requirement === undefined) {
          data_issues.push({ type: "unlinked_test", id, detail: "No requirement tag or file mapping" });
        }
      }
    }
  } catch (error) {
    if (!(error instanceof InputError || error instanceof RangeError)) throw error;
    throw new InputError(path + ": " + error.message);
  }
  return records;
}

function* csv_rows(text: string): Generator<{ cells: string[]; line: number }> {
  let line = 1;
  let cells: string[] = [];
  let field = "";
  let state: "start" | "plain" | "quoted" | "closed" = "start";
  for (let index = 0; index < text.length; index++) {
    let character = text[index];
    if (character === "\r" && text[index + 1] === "\n") {
      character = "\r\n";
      index++;
    }
    const newline = character.startsWith("\r") || character === "\n";
    if (state === "quoted") {
      if (character === '"' && text[index + 1] === '"') {
        field += '"';
        index++;
      } else if (character === '"') {
        state = "closed";
      } else {
        field += character;
      }
    } else if (newline) {
      if (cells.length || state !== "start") cells.push(field);
      yield { cells, line };
      cells = [];
      field = "";
      state = "start";
    } else if (character === ",") {
      cells.push(field);
      field = "";
      state = "start";
    } else if (state === "closed") {
      throw new InputError("',' expected after '\"'");
    } else if (state === "start" && character === '"') {
      state = "quoted";
    } else {
      field += character;
      state = "plain";
    }
    if (newline) line++;
  }
  if (state === "quoted") throw new InputError("unexpected end of data");
  if (cells.length || state !== "start") yield { cells: [...cells, field], line };
}

function strip(value: string): string {
  return value.replace(/^[\p{White_Space}\x1c-\x1f]+|[\p{White_Space}\x1c-\x1f]+$/gu, "");
}

export function load_jira(path: string, data_issues: DataIssue[]): Records {
  const records: Records = new Map();
  try {
    const rows = csv_rows(read_text(path, true));
    const header: string[] = rows.next().value?.cells ?? [];
    const columns = JIRA_COLUMNS.map((name) => header.lastIndexOf(name));
    const missing = JIRA_COLUMNS.filter((_name, index) => columns[index] < 0);
    if (missing.length) throw new InputError("missing required columns: " + missing.join(", "));

    for (const { cells, line } of rows) {
      if (!cells.length) continue;
      if (cells.length > header.length || columns.some((index) => index >= cells.length)) {
        throw new InputError("malformed CSV row ending at line " + line);
      }
      const [key, summary, jira_priority, status, labels, components, assignee] = columns.map((index) => cells[index]);
      const id = strip(key);
      const priority = strip(jira_priority);
      const severity = JIRA_SEVERITIES.get(priority);
      const record: RecordData & { id: string } = {
        id, summary, status: JIRA_CLOSED.has(strip(status)) ? "closed" : "open",
        blocking: labels.split(/[,\p{White_Space}\x1c-\x1f]+/u).includes("release-blocker"),
        module: strip(components.split(",", 1)[0]),
        assignee: strip(assignee) || "Unassigned",
      };
      if (severity !== undefined) record.severity = severity;
      if (_add_record(records, record, "issue", data_issues) && severity === undefined) {
        data_issues.push({ type: "unknown_priority", id, detail: "Unrecognized Jira priority " + python_repr(priority) });
      }
    }
  } catch (error) {
    if (!(error instanceof Error)) throw error;
    throw new InputError(path + ": " + error.message);
  }
  return records;
}
