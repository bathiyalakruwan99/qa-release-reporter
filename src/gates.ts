import { float_text, JsonFloat } from "./json";
import { DataIssue, Policy, Threshold } from "./load";
import { Metric } from "./metrics";

const GATE_RULES = [
  ["open_blockers", "max_open_blockers"],
  ["pass_rate", "min_pass_rate"],
  ["executed_coverage", "min_executed_coverage"],
] as const;

type GateName = typeof GATE_RULES[number][0];

function exact_ratio(threshold: Threshold): [bigint, bigint] {
  const text = threshold instanceof JsonFloat ? float_text(threshold.value) : String(threshold);
  const [mantissa, exponent = "0"] = text.split("e");
  const [whole, decimals = ""] = mantissa.split(".");
  const numerator = BigInt(whole + decimals);
  const scale = decimals.length - Number(exponent);
  if (scale > 0) return [numerator, 10n ** BigInt(scale)];
  return [numerator * 10n ** BigInt(-scale), 1n];
}

export function evaluate_gates(metrics: Record<GateName, Metric>, policy: Policy, data_issues: DataIssue[]) {
  const affected = data_issues.some(({ type }) => type === "unknown_status" || type === "unknown_requirement");
  return GATE_RULES.map(([name, threshold_key]) => {
    const threshold = policy[threshold_key] ?? null;
    const metric = metrics[name];
    const actual = metric.value;
    let status = "NOT_MET";
    let reason: string;
    if (affected && name !== "open_blockers") {
      reason = "data issues affect this metric";
    } else if (threshold === null) {
      reason = "policy threshold " + threshold_key + " is missing";
    } else if (actual === "N/A") {
      reason = "metric is N/A";
    } else {
      const [numerator, denominator] = exact_ratio(threshold);
      const left = BigInt(metric.numerator) * denominator;
      const right = numerator * BigInt(metric.denominator);
      if (name === "open_blockers" ? left <= right : left >= right) {
        status = "MET";
        reason = "threshold met";
      } else {
        reason = "unrounded metric does not meet threshold";
      }
    }
    return { name, threshold, actual, status, reason };
  });
}
