"""Evaluate inclusive policy thresholds against the exact metric ratios.

With missing_data set to not_met, N/A metrics fail their gates. Unknown test
statuses or requirement links fail both the pass rate and executed coverage
gates. The open blockers gate is independent of those data issues.
"""

from fractions import Fraction
from operator import ge, le


GATE_RULES = (
    ("open_blockers", "max_open_blockers", le),
    ("pass_rate", "min_pass_rate", ge),
    ("executed_coverage", "min_executed_coverage", ge),
)


def evaluate_gates(metrics, policy, data_issues):
    affected = any(issue["type"] in {"unknown_status", "unknown_requirement"} for issue in data_issues)
    gates = []
    for name, threshold_key, compare in GATE_RULES:
        threshold = policy.get(threshold_key)
        metric = metrics[name]
        actual = metric["value"]
        status = "NOT_MET"
        if affected and name in ("pass_rate", "executed_coverage"):
            reason = "data issues affect this metric"
        elif threshold is None:
            reason = f"policy threshold {threshold_key} is missing"
        elif actual == "N/A":
            reason = "metric is N/A"
        else:
            # Compare exact fractions because a value displayed as 0.95
            # can still be below a minimum threshold of 0.95.
            actual_ratio = Fraction(metric["numerator"], metric["denominator"])
            threshold_ratio = Fraction(str(threshold))
            if compare(actual_ratio, threshold_ratio):
                status = "MET"
                reason = "threshold met"
            else:
                reason = "unrounded metric does not meet threshold"

        gates.append({
            "name": name,
            "threshold": threshold,
            "actual": actual,
            "status": status,
            "reason": reason,
        })
    return gates
