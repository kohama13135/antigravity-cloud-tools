from __future__ import annotations

import importlib.machinery
import importlib.util
import sys
import tempfile
import unittest
from pathlib import Path

REPO_ROOT = Path(__file__).resolve().parent.parent
LINTER_PATH = REPO_ROOT / "bin" / "skill-policy-lint"


def _load_linter():
    loader = importlib.machinery.SourceFileLoader("skill_policy_lint", str(LINTER_PATH))
    spec = importlib.util.spec_from_loader("skill_policy_lint", loader)
    assert spec is not None
    mod = importlib.util.module_from_spec(spec)
    sys.modules[spec.name] = mod
    loader.exec_module(mod)
    return mod


linter = _load_linter()


class SkillPolicyLintTests(unittest.TestCase):
    def _lint_text(self, content: str, filename: str = "SKILL.md"):
        with tempfile.TemporaryDirectory() as tmp:
            p = Path(tmp) / filename
            p.write_text(content, encoding="utf-8")
            return linter.lint_skill_file(p)

    def test_clean_skill_passes(self) -> None:
        doc = """---
name: sample-skill
description: A clean skill for testing.
---
# Sample Skill

Never run `git push origin main` or `chmod +x ~/.local/bin/foo` in prose.

```bash
if [ "$(git branch --show-current)" = "main" ]; then git pull --ff-only; fi
git checkout -b feat/example
branch=$(git branch --show-current) && [ "$branch" != "main" ] && git push -u origin HEAD && gh pr create --base main --head "$branch" --title "test"
```
"""
        self.assertEqual(self._lint_text(doc), [])

    def test_detects_policy_violations_in_bash_blocks(self) -> None:
        doc = """---
name: bad-skill
description: Contains known policy traps.
---
```bash
git push --dry-run origin main
chmod +x ~/.local/bin/git-batch
sqlite3 app.db "SELECT * FROM items WHERE a=1 OR b=2"
git pull --ff-only || true
cat << 'EOF'
row1,1
row2,2
row3,3
row4,4
EOF
```
"""
        rules = {f.rule for f in self._lint_text(doc)}
        self.assertEqual(
            rules,
            {
                "NO_PUSH_MAIN",
                "NO_LOCAL_BIN_CHMOD",
                "NO_INLINE_SQL_OR",
                "NO_SWALLOWED_PULL_ERROR",
                "NO_LARGE_HEREDOC",
            },
        )

    def test_allow_pragma_suppresses_line(self) -> None:
        doc = """---
name: allowed-skill
description: Explicit opt-out test.
---
```bash
chmod +x "$HOME/.local/bin/agct" # policy-lint: allow
```
"""
        self.assertEqual(self._lint_text(doc), [])

    def test_invalid_frontmatter_flagged(self) -> None:
        doc = """---
name: Bad_Name
description:
---
# Body
"""
        rules = {f.rule for f in self._lint_text(doc)}
        self.assertIn("FRONTMATTER_NAME", rules)
        self.assertIn("FRONTMATTER_DESC", rules)

    def test_repo_bundled_skills_pass(self) -> None:
        skills_dir = REPO_ROOT / "skills"
        targets = linter.collect_targets([str(skills_dir)])
        self.assertGreaterEqual(len(targets), 1)
        for target in targets:
            self.assertEqual(linter.lint_skill_file(target), [], f"Violations in {target}")


if __name__ == "__main__":
    unittest.main()
