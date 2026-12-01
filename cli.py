"""Generate an advisory release report from sample or custom JSON inputs."""

import argparse
import sys
from pathlib import Path

from release_reporter.load import InputError
from release_reporter.report import build_report, write_html_report, write_report


INPUTS = ("tests", "issues", "requirements", "policy")


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--sample", action="store_true", help="use the bundled sample files")
    for name in INPUTS:
        parser.add_argument(f"--{name}", type=Path)
    parser.add_argument("--out", type=Path, default=Path("reports/release-report.json"))
    parser.add_argument("--html", type=Path, help="write an HTML report (default with --sample)")
    args = parser.parse_args()
    paths = {name: getattr(args, name) for name in INPUTS}
    if args.sample and any(paths.values()):
        sys.stderr.write("error: --sample cannot be combined with custom inputs\n")
        return 2
    if args.sample:
        sample_dir = Path(__file__).resolve().parent / "samples"
        paths = {name: sample_dir / f"{name}.json" for name in INPUTS}
    elif not all(paths.values()):
        missing = [f"--{name}" for name, path in paths.items() if path is None]
        sys.stderr.write(f"error: missing required arguments {', '.join(missing)}\n")
        return 2

    try:
        html_path = args.html
        if args.sample and html_path is None:
            html_path = Path("reports/release-report.html")
        if html_path is not None and html_path.resolve() == args.out.resolve():
            raise InputError("--out and --html must use different paths")
        report = build_report(**paths)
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
