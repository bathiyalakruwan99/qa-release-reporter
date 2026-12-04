import { readFileSync } from "node:fs";
import { JsonFloat, parse_json } from "./json";

export class InputError extends Error {}

export type RecordData = Record<string, unknown>;
export type Records = Map<string, RecordData>;
export type DataIssue = { type: string; id?: string | null; detail?: string };

export const THRESHOLD_KEYS = ["max_open_blockers", "min_pass_rate", "min_executed_coverage"] as const;
export type Threshold = number | bigint | JsonFloat;
export type Policy = Partial<Record<typeof THRESHOLD_KEYS[number], Threshold>> & { missing_data?: "not_met" };

export function is_object(value: unknown): value is RecordData {
  return value !== null && typeof value === "object" && !Array.isArray(value) && !(value instanceof JsonFloat);
}

export function read_text(path: string, strip_bom = false): string {
  return new TextDecoder("utf-8", { fatal: true, ignoreBOM: !strip_bom }).decode(readFileSync(path));
}

export function _read_json(path: string, expected: "array"): unknown[];
export function _read_json(path: string, expected: "object"): RecordData;
export function _read_json(path: string, expected: "array" | "object"): unknown {
  let data: unknown;
  try {
    data = parse_json(read_text(path));
  } catch (error) {
    if (!(error instanceof Error)) throw error;
    throw new InputError(path + ": " + error.message);
  }
  if (expected === "array" ? !Array.isArray(data) : !is_object(data)) {
    throw new InputError(path + ": expected a JSON " + expected);
  }
  return data;
}

function _load_records(
  path: string, kind: string, fields: Record<string, "str" | "bool" | "object">, data_issues: DataIssue[],
): Records {
  const records: Records = new Map();
  for (const [index, record] of _read_json(path, "array").entries()) {
    const row = index + 1;
    if (!is_object(record)) throw new InputError(path + ": row " + row + " must be an object");
    const id = record.id;
    for (const field of ["id", ...Object.keys(fields)]) {
      if (!Object.hasOwn(record, field)) {
        data_issues.push({
          type: "missing_field", id: typeof id === "string" ? id : null,
          detail: kind + " row " + row + " is missing '" + field + "'",
        });
      }
    }
    if (!Object.hasOwn(record, "id")) continue;
    if (typeof id !== "string") throw new InputError(path + ": row " + row + " id must be a string");
    if (records.has(id)) {
      data_issues.push({ type: "duplicate_" + kind + "_id", id, detail: "Ignored duplicate " + kind + " at row " + row });
      continue;
    }
    for (const [field, expected] of Object.entries(fields)) {
      const type = expected === "str" ? "string" : "boolean";
      if (expected !== "object" && Object.hasOwn(record, field) && typeof record[field] !== type) {
        throw new InputError(path + ": row " + row + " '" + field + "' must be " + expected);
      }
    }
    records.set(id, record);
  }
  return records;
}

export function load_tests(path: string, data_issues: DataIssue[]): Records {
  return _load_records(path, "test", { requirement: "str", status: "object" }, data_issues);
}

export function load_issues(path: string, data_issues: DataIssue[]): Records {
  const fields = { severity: "str", status: "str", blocking: "bool", module: "str", assignee: "str" } as const;
  return _load_records(path, "issue", fields, data_issues);
}

export function load_requirements(path: string, data_issues: DataIssue[]): Records {
  return _load_records(path, "requirement", { title: "str" }, data_issues);
}

export function load_policy(path: string, data_issues: DataIssue[]): Policy {
  const policy = _read_json(path, "object");
  for (const field of [...THRESHOLD_KEYS, "missing_data"] as const) {
    if (!Object.hasOwn(policy, field)) {
      data_issues.push({ type: "missing_field", id: null, detail: "Policy is missing '" + field + "'" });
    } else if (field === "missing_data") {
      if (policy[field] !== "not_met") throw new InputError(path + ": missing_data must be 'not_met'");
    } else {
      const value = policy[field];
      if (typeof value !== "bigint" && !Number.isFinite(value instanceof JsonFloat ? value.value : value)) {
        throw new InputError(path + ": " + field + " must be a finite number");
      }
    }
  }
  return policy as Policy;
}
