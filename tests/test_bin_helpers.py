"""Unit and smoke tests for bin/ helper scripts."""

from __future__ import annotations

import sqlite3
import subprocess
import sys
from pathlib import Path

import pytest

REPO_ROOT = Path(__file__).resolve().parent.parent
BIN_DIR = REPO_ROOT / "bin"


def run_bin(name: str, *args: str, cwd: Path | None = None) -> subprocess.CompletedProcess[str]:
    return subprocess.run(
        [sys.executable, str(BIN_DIR / name), *args],
        cwd=cwd,
        capture_output=True,
        text=True,
        check=False,
    )


def test_md_toc_extracts_headings_and_skips_fences(tmp_path: Path) -> None:
    md = tmp_path / "doc.md"
    md.write_text(
        "# Title\n\nIntro\n\n```md\n# Not a heading\n```\n\n## Section A\nBody\n## Section B\n",
        encoding="utf-8",
    )
    res = run_bin("md-toc", str(md))
    assert res.returncode == 0
    assert "FILE\tdoc.md\tlines=11\theadings=3" in res.stdout
    assert "L1-L11\t# Title" in res.stdout
    assert "L9-L10\t  ## Section A" in res.stdout
    assert "L11-L11\t  ## Section B" in res.stdout
    assert "Not a heading" not in res.stdout


def test_sql_peek_sqlite_csv_and_env(tmp_path: Path) -> None:
    db = tmp_path / "sample.sqlite3"
    con = sqlite3.connect(db)
    con.execute("CREATE TABLE items (id INTEGER, name TEXT)")
    con.execute("INSERT INTO items VALUES (1, 'a'), (2, 'b')")
    con.commit()
    con.close()

    csv_file = tmp_path / "data.csv"
    csv_file.write_text("col1,col2\nval1,val2\n", encoding="utf-8")

    env_file = tmp_path / ".env"
    env_file.write_text("API_KEY=supersecret\nEMPTY_VAR=\n# comment\n", encoding="utf-8")

    res = run_bin("sql-peek", str(db), str(csv_file), str(env_file))
    assert res.returncode == 0
    assert "SQLITE\tsample.sqlite3\ttables=1" in res.stdout
    assert "items\trows=2" in res.stdout
    assert "CSV\tdata.csv\trows=1\tcols=2" in res.stdout
    assert "ENV\t.env\tkeys=2" in res.stdout
    assert "API_KEY=SET" in res.stdout
    assert "EMPTY_VAR=EMPTY" in res.stdout
    assert "supersecret" not in res.stdout


def test_mv_ref_rewrites_relative_links(tmp_path: Path) -> None:
    (tmp_path / ".git").mkdir()
    docs = tmp_path / "docs"
    docs.mkdir()
    target = tmp_path / "guide.md"
    target.write_text("# Guide\n", encoding="utf-8")
    index = tmp_path / "README.md"
    index.write_text("See [guide](guide.md#intro).\n", encoding="utf-8")

    res = run_bin("mv-ref", str(target), str(docs / "guide.md"), cwd=tmp_path)
    assert res.returncode == 0
    assert not target.exists()
    assert (docs / "guide.md").is_file()
    assert "[guide](docs/guide.md#intro)" in index.read_text(encoding="utf-8")


@pytest.mark.parametrize(
    "tool",
    [
        "md-toc",
        "mv-ref",
        "sql-peek",
        "openapi-peek",
        "pdf-toc",
        "xlsx-peek",
        "web-peek",
        "web-search",
        "text-probe",
        "zip-peek",
        "env-diff",
        "url-codec",
        "img-peek",
        "time-conv",
        "dep-peek",
        "gh-assets",
        "repo-pulse",
        "run-compact",
    ],
)
def test_bin_help_smoke(tool: str) -> None:
    res = run_bin(tool, "--help")
    assert res.returncode == 0
    assert "usage:" in res.stdout.lower()


def test_md_toc_max_lines_truncates(tmp_path: Path) -> None:
    md = tmp_path / "many.md"
    md.write_text("\n".join(f"## Heading {i}\nbody" for i in range(1, 11)) + "\n", encoding="utf-8")
    res = run_bin("md-toc", str(md), "--max-lines", "3")
    assert res.returncode == 0
    assert "... (truncated, showing 3 of 11 lines)" in res.stdout


def test_code_outline_python_and_shell(tmp_path: Path) -> None:
    py_file = tmp_path / "sample.py"
    py_file.write_text("class Greeter:\n    def hi(self, name):\n        return name\n", encoding="utf-8")
    res_py = run_bin("code-outline", str(py_file))
    assert res_py.returncode == 0
    assert "class Greeter" in res_py.stdout
    assert "def hi(self, name)" in res_py.stdout

    sh_file = tmp_path / "sample.sh"
    sh_file.write_text("#!/usr/bin/env bash\nhelper_fn() {\n  echo ok\n}\n", encoding="utf-8")
    res_sh = run_bin("code-outline", str(sh_file))
    assert res_sh.returncode == 0
    assert "sh-fn\thelper_fn() {" in res_sh.stdout


def test_docx_peek_and_pptx_peek(tmp_path: Path) -> None:
    import zipfile

    docx_p = tmp_path / "sample.docx"
    with zipfile.ZipFile(docx_p, "w") as z:
        z.writestr(
            "word/document.xml",
            '<?xml version="1.0"?>'
            '<w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main">'
            "<w:body>"
            '<w:p><w:pPr><w:pStyle w:val="Heading1"/></w:pPr><w:r><w:t>Overview</w:t></w:r></w:p>'
            "<w:p><w:r><w:t>Body text</w:t></w:r></w:p>"
            "</w:body></w:document>",
        )
    res_docx = run_bin("docx-peek", str(docx_p), "--preview", "2")
    assert res_docx.returncode == 0
    assert "FILE\tsample.docx\tparagraphs=2\ttables=0\theadings=1" in res_docx.stdout
    assert "[Heading1]\tOverview" in res_docx.stdout

    pptx_p = tmp_path / "sample.pptx"
    with zipfile.ZipFile(pptx_p, "w") as z:
        z.writestr(
            "ppt/slides/slide1.xml",
            '<?xml version="1.0"?>'
            '<p:sld xmlns:p="http://schemas.openxmlformats.org/presentationml/2006/main"'
            ' xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main">'
            "<p:cSld><p:spTree><p:sp><p:txBody>"
            "<a:p><a:r><a:t>Title Slide</a:t></a:r></a:p>"
            "<a:p><a:r><a:t>Subtitle text</a:t></a:r></a:p>"
            "</p:txBody></p:sp></p:spTree></p:cSld></p:sld>",
        )
    res_pptx = run_bin("pptx-peek", str(pptx_p))
    assert res_pptx.returncode == 0
    assert "FILE\tsample.pptx\tslides=1" in res_pptx.stdout
    assert "S1\tTitle Slide\t:: Subtitle text" in res_pptx.stdout


def test_git_brief_in_repo() -> None:
    res = run_bin("git-brief", str(REPO_ROOT))
    assert res.returncode == 0
    assert "BRANCH\t" in res.stdout
    assert "RECENT_COMMITS" in res.stdout


def test_web_peek_modes_query_and_dedup(tmp_path: Path) -> None:
    sample_html = (
        '<html lang="en"><head>'
        "<title>Demo Docs</title>"
        '<meta name="description" content="Compact doc guide">'
        '<link rel="canonical" href="https://example.com/docs">'
        '<script type="application/ld+json">{"@type": "TechArticle"}</script>'
        "<style>.hidden{display:none}</style>"
        "</head><body>"
        "<nav><a href='/home'>Ignore Nav</a></nav>"
        "<main>"
        "<h1>Overview</h1>"
        "<p>This shared boilerplate paragraph is intentionally long enough to trigger cross-page deduplication cleanly across multiple pages.</p>"
        "<h2>Performance Tuning</h2>"
        "<p>Use parallel HTTP range downloads and zstd compression to bootstrap cloud environments rapidly.</p>"
        '<p>See <a href="https://example.com/guide">Guide</a> and <a href="https://other.org/ref">External</a>.</p>'
        "<pre><code>web-peek https://example.com</code></pre>"
        "</main>"
        "<footer>Copyright notice</footer>"
        "</body></html>"
    )
    p1 = tmp_path / "page1.html"
    p2 = tmp_path / "page2.html"
    p1.write_text(sample_html, encoding="utf-8")
    p2.write_text(
        sample_html.replace("Performance Tuning", "Caching Strategy"),
        encoding="utf-8",
    )

    # md mode strips script/style/nav/footer and keeps main content
    res_md = run_bin("web-peek", str(p1))
    assert res_md.returncode == 0
    assert "TITLE\tDemo Docs" in res_md.stdout
    assert "# Overview" in res_md.stdout
    assert "Ignore Nav" not in res_md.stdout
    assert "Copyright notice" not in res_md.stdout
    assert "web-peek https://example.com" in res_md.stdout

    # headings mode
    res_h = run_bin("web-peek", str(p1), "--mode", "headings")
    assert res_h.returncode == 0
    assert "# Overview" in res_h.stdout
    assert "  ## Performance Tuning" in res_h.stdout

    # meta mode
    res_meta = run_bin("web-peek", str(p1), "--mode", "meta")
    assert res_meta.returncode == 0
    assert "description\tCompact doc guide" in res_meta.stdout
    assert "TechArticle" in res_meta.stdout

    # links mode with filter
    res_links = run_bin("web-peek", str(p1), "--mode", "links", "--filter", "guide")
    assert res_links.returncode == 0
    assert "https://example.com/guide" in res_links.stdout
    assert "https://other.org/ref" not in res_links.stdout

    # query-focused excerpt
    res_q = run_bin("web-peek", str(p1), "-q", "zstd range downloads")
    assert res_q.returncode == 0
    assert "zstd compression" in res_q.stdout

    # batch deduplication drops repeated boilerplate paragraph on page2
    res_batch = run_bin("web-peek", str(p1), str(p2), "--json")
    assert res_batch.returncode == 0
    import json

    items = json.loads(res_batch.stdout)
    assert len(items) == 2
    assert items[1]["dedup_dropped"] >= 1


def test_web_peek_normalize_and_search_ddg_parser() -> None:
    import importlib.machinery
    import importlib.util

    def load_script(name: str):
        path = BIN_DIR / name
        loader = importlib.machinery.SourceFileLoader(f"{name.replace('-', '_')}_mod", str(path))
        spec = importlib.util.spec_from_loader(loader.name, loader)
        assert spec is not None and spec.loader is not None
        mod = importlib.util.module_from_spec(spec)
        spec.loader.exec_module(mod)
        return mod

    wp = load_script("web-peek")
    raw_url, rewritten = wp.normalize_url("https://github.com/owner/repo/blob/main/README.md")
    assert rewritten is True
    assert raw_url == "https://raw.githubusercontent.com/owner/repo/main/README.md"

    ws = load_script("web-search")
    ddg_html = (
        '<div class="result">'
        '<a class="result__a" href="//duckduckgo.com/l/?uddg=https%3A%2F%2Fexample.com%2Fdoc">Example Doc</a>'
        '<a class="result__snippet">Fast token-efficient CLI tools.</a>'
        "</div>"
    )
    parser = ws._DDGParser()
    parser.feed(ddg_html)
    parser.close()
    assert parser.results == [
        {
            "title": "Example Doc",
            "url": "https://example.com/doc",
            "snippet": "Fast token-efficient CLI tools.",
            "date": "",
        }
    ]


def test_text_probe_detect_and_convert(tmp_path: Path) -> None:
    f = tmp_path / "win.txt"
    f.write_bytes("あいう\r\nえお\r\n".encode("cp932"))
    res = run_bin("text-probe", str(f))
    assert res.returncode == 0
    assert "enc=cp932" in res.stdout
    assert "eol=CRLF" in res.stdout

    res_conv = run_bin("text-probe", str(f), "--to", "utf-8", "--eol", "lf", "-i")
    assert res_conv.returncode == 0
    assert f.read_bytes() == "あいう\nえお\n".encode()


def test_zip_peek_and_zip_slip_block(tmp_path: Path) -> None:
    import zipfile

    zpath = tmp_path / "safe.zip"
    with zipfile.ZipFile(zpath, "w") as zf:
        zf.writestr("hello.txt", "world")
    res = run_bin("zip-peek", str(zpath), "--extract", str(tmp_path / "out"))
    assert res.returncode == 0
    assert "ZIP\tsafe.zip\tentries=1" in res.stdout
    assert (tmp_path / "out" / "hello.txt").read_text(encoding="utf-8") == "world"

    bad = tmp_path / "bad.zip"
    with zipfile.ZipFile(bad, "w") as zf:
        zf.writestr("../escape.txt", "nope")
    res_bad = run_bin("zip-peek", str(bad), "--extract", str(tmp_path / "out2"))
    assert res_bad.returncode == 2
    assert "UNSAFE" in res_bad.stdout


def test_env_diff_never_leaks_values(tmp_path: Path) -> None:
    base = tmp_path / ".env.example"
    tgt = tmp_path / ".env"
    base.write_text("KEY_A=\nKEY_B=\nKEY_C=\n", encoding="utf-8")
    tgt.write_text("KEY_A=super_secret_value\nKEY_B=\nKEY_EXTRA=other_secret\n", encoding="utf-8")
    res = run_bin("env-diff", str(base), str(tgt), "--strict")
    assert res.returncode == 1
    assert "MISSING\tKEY_C" in res.stdout
    assert "EMPTY\tKEY_B" in res.stdout
    assert "EXTRA\tKEY_EXTRA" in res.stdout
    assert "super_secret_value" not in res.stdout
    assert "other_secret" not in res.stdout


def test_url_codec_img_peek_time_conv_dep_peek(tmp_path: Path) -> None:
    import base64
    import json
    import struct

    # url-codec jwt & parse
    hdr = base64.urlsafe_b64encode(b'{"alg":"HS256"}').rstrip(b"=").decode()
    pay = base64.urlsafe_b64encode(b'{"sub":"alice"}').rstrip(b"=").decode()
    res_jwt = run_bin("url-codec", "jwt", f"{hdr}.{pay}.sig")
    assert res_jwt.returncode == 0
    assert json.loads(res_jwt.stdout)["payload"]["sub"] == "alice"

    res_parse = run_bin("url-codec", "parse", "https://example.com/a?x=1&y=2")
    assert res_parse.returncode == 0
    assert "query.x\t1" in res_parse.stdout

    # img-peek minimal PNG header + SVG
    png = tmp_path / "pixel.png"
    ihdr = struct.pack(">IIBBBBB", 64, 32, 8, 6, 0, 0, 0)
    png.write_bytes(b"\x89PNG\r\n\x1a\n" + struct.pack(">I", 13) + b"IHDR" + ihdr + b"\x00\x00\x00\x00")
    res_img = run_bin("img-peek", str(png))
    assert res_img.returncode == 0
    assert "PNG\t64x32" in res_img.stdout
    assert "alpha=True" in res_img.stdout

    svg = tmp_path / "icon.svg"
    svg.write_text('<svg xmlns="http://www.w3.org/2000/svg" width="24" height="24" viewBox="0 0 24 24"></svg>', encoding="utf-8")
    res_svg = run_bin("img-peek", str(svg))
    assert res_svg.returncode == 0
    assert "SVG\t24x24" in res_svg.stdout

    # time-conv
    res_t = run_bin("time-conv", "2026-01-01T00:00:00Z", "--diff", "2026-01-02T03:00:00Z")
    assert res_t.returncode == 0
    assert "DIFF\t1d 3h 0s" in res_t.stdout

    # dep-peek
    pkg = tmp_path / "package.json"
    pkg.write_text(json.dumps({"name": "demo", "dependencies": {"zod": "^3.0.0"}}), encoding="utf-8")
    res_dep = run_bin("dep-peek", str(pkg))
    assert res_dep.returncode == 0
    assert "zod\t^3.0.0" in res_dep.stdout


def test_repo_pulse_and_run_compact(tmp_path: Path) -> None:
    res_pulse = run_bin("repo-pulse", str(REPO_ROOT), "--commits", "2")
    assert res_pulse.returncode == 0
    assert "REPO\t" in res_pulse.stdout
    assert "GIT\tbranch=" in res_pulse.stdout
    assert "TOOLS\t" in res_pulse.stdout

    res_ok = run_bin("run-compact", "--ok-lines", "2", "--", sys.executable, "-c", "print('\\n'.join(str(i) for i in range(10)))")
    assert res_ok.returncode == 0
    assert res_ok.stdout.startswith("OK\t")
    assert "earlier lines omitted" in res_ok.stdout
    assert "9\n" in res_ok.stdout

    res_fail = run_bin("run-compact", "--", sys.executable, "-c", "import sys; print('boom'); sys.exit(3)")
    assert res_fail.returncode == 3
    assert "FAIL(3)" in res_fail.stdout
    assert "boom" in res_fail.stdout


def test_gh_assets_default_filter() -> None:
    import importlib.machinery
    import importlib.util

    loader = importlib.machinery.SourceFileLoader("gh_assets_mod", str(BIN_DIR / "gh-assets"))
    spec = importlib.util.spec_from_loader(loader.name, loader)
    assert spec is not None and spec.loader is not None
    mod = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(mod)

    names = [
        "tool-v1.0-x86_64-unknown-linux-musl.tar.gz",
        "tool-v1.0-x86_64-unknown-linux-musl.tar.gz.sha256",
        "tool-v1.0-aarch64-apple-darwin.tar.gz",
        "tool_1.0_linux_amd64.deb",
    ]
    assert mod._default_filter(names, None, False) == ["tool-v1.0-x86_64-unknown-linux-musl.tar.gz"]



