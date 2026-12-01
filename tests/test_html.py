import re
from pathlib import Path

import pytest
from jinja2 import UndefinedError

from release_reporter.report import build_report, write_html_report
from test_cli import ISSUE, PASSING_TEST, REQUIREMENT, read_report, run_cli, write_inputs


@pytest.mark.parametrize("html_path", ["reports/release-report.html", "custom/quality.html"])
def test_sample_html(tmp_path, html_path):
    args = [] if html_path.startswith("reports/") else ["--html", html_path]
    result = run_cli(tmp_path, "--sample", *args)
    assert result.returncode == 1
    assert result.stderr == ""
    html = (tmp_path / html_path).read_text(encoding="utf-8")
    report = read_report(tmp_path)
    assert report["generated_at"] in html
    assert report["recommendation"] in html
    assert "Advisory — not a release approval" in html
    assert html.count(">NOT MET</td>") == 3
    assert "0.5 (1/2)" in html
    assert "0.3333 (1/3)" in html
    assert "http://" not in html and "https://" not in html


def test_untrusted_report_text_is_escaped(tmp_path):
    payload = '<script>alert(1)</script> "onmouseover='
    args = write_inputs(
        tmp_path,
        tests=[dict(PASSING_TEST, id=f"test {payload}")] * 2,
        requirements=[dict(REQUIREMENT, title=f"requirement {payload}")],
        issues=[dict(ISSUE, assignee=f"assignee {payload}")],
    )
    html_path = tmp_path / "report.html"
    assert run_cli(tmp_path, *args, "--html", str(html_path)).returncode == 0
    html = html_path.read_text(encoding="utf-8")
    for field in ("test", "requirement", "assignee"):
        assert f"{field} &lt;script&gt;alert(1)&lt;/script&gt; &#34;onmouseover=" in html
    assert "<script>" not in html
    assert '"onmouseover=' not in html
    assert html.count(">MET</td>") == 3


def test_html_preserves_na_and_exit_codes(tmp_path):
    args = write_inputs(tmp_path, tests=[])
    assert run_cli(tmp_path, *args).returncode == 1
    assert not (tmp_path / "reports/release-report.html").exists()

    path = tmp_path / "report.html"
    assert run_cli(tmp_path, *args, "--html", str(path)).returncode == 1
    html = path.read_text(encoding="utf-8")
    assert len(re.findall(r"<td>\s*N/A\s*</td>", html)) == 5
    assert "N/A (" not in html

    (tmp_path / "tests.json").unlink()
    assert run_cli(tmp_path, *args, "--html", str(path)).returncode == 2
    assert path.read_text(encoding="utf-8") == html


def test_html_cannot_overwrite_json(tmp_path):
    path = "reports/release-report.json"
    result = run_cli(tmp_path, "--sample", "--html", path)
    assert result.returncode == 2
    assert not (tmp_path / path).exists()


def test_template_has_no_safe_filter():
    template = Path(__file__).resolve().parents[1] / "release_reporter/templates/report.html.j2"
    assert not re.search(r"\|\s*safe\b", template.read_text(encoding="utf-8"))


def test_html_rejects_missing_report_fields(tmp_path):
    samples = Path(__file__).resolve().parents[1] / "samples"
    report = build_report(**{
        name: samples / f"{name}.json"
        for name in ("tests", "issues", "requirements", "policy")
    })
    del report["requirements"][0]["title"]
    with pytest.raises(UndefinedError, match="title"):
        write_html_report(report, tmp_path / "report.html")
