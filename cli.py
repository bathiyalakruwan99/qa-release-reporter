"""Generate an advisory release report from native, Playwright, or Jira inputs."""

import argparse
import sys
from pathlib import Path

from release_reporter.load import InputError
from release_reporter.report import build_report, write_html_report, write_report


INPUTS = ("tests", "issues", "requirements", "policy")


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--sample", action="store_true", help="use the bundled sample files")
    tests_source = parser.add_mutually_exclusive_group()
    tests_source.add_argument("--tests", type=Path)
    tests_source.add_argument("--playwright", type=Path, help="import Playwright JSON test results")
    issues_source = parser.add_mutually_exclusive_group()
    issues_source.add_argument("--issues", type=Path)
    issues_source.add_argument("--jira", type=Path, help="import a Jira CSV export")
    parser.add_argument("--map", type=Path, help="map Playwright file paths to requirement IDs")
    for name in ("requirements", "policy"):
        parser.add_argument(f"--{name}", type=Path)
    parser.add_argument("--out", type=Path, default=Path("reports/release-report.json"))
    parser.add_argument("--html", type=Path, help="write HTML (default with --sample, --playwright, or --jira)")
    args = parser.parse_args()
    paths = {name: getattr(args, name) for name in INPUTS}
    importing = args.playwright is not None or args.jira is not None
    if args.sample and (any(paths.values()) or importing or args.map is not None):
        sys.stderr.write("error: --sample cannot be combined with custom inputs\n")
        return 2
    if args.map is not None and args.playwright is None:
        parser.error("--map requires --playwright")
    if args.sample:
        sample_dir = Path(__file__).resolve().parent / "samples"
        paths = {name: sample_dir / f"{name}.json" for name in INPUTS}
    else:
        sources = dict(paths, tests=args.tests or args.playwright, issues=args.issues or args.jira)
        missing = [f"--{name}" for name, path in sources.items() if path is None]
        if missing:
            sys.stderr.write(f"error: missing required arguments {', '.join(missing)}\n")
            return 2

    try:
        html_path = args.html
        if (args.sample or importing) and html_path is None:
            html_path = Path("reports/release-report.html")
        if html_path is not None and html_path.resolve() == args.out.resolve():
            raise InputError("--out and --html must use different paths")
        report = build_report(**paths, playwright=args.playwright, jira=args.jira, requirement_map=args.map)
        write_report(report, args.out)
        if html_path is not None:
            write_html_report(report, html_path)
    except (InputError, OSError) as error:
        print("error:", " ".join(str(error).splitlines()), file=sys.stderr)
        return 2

    for gate in report["gates"]:
        name = gate["name"]
        metric = report["metrics"][name]
        value = gate["actual"]
        if name != "open_blockers":
            value = f"{metric['numerator']}/{metric['denominator']} = {value}"
        print(f"{name}: {value} ({gate['status']})")
    print(report["recommendation"])
    return int(any(gate["status"] == "NOT_MET" for gate in report["gates"]))


if __name__ == "__main__":
    sys.exit(main())
