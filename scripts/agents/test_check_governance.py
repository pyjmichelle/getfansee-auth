"""Behavior tests use synthetic repositories and never read credentials."""
import importlib.util
import json
from pathlib import Path
import tempfile
import unittest

SPEC = importlib.util.spec_from_file_location('governance', Path(__file__).with_name('check-governance.py'))
GOVERNANCE = importlib.util.module_from_spec(SPEC)
SPEC.loader.exec_module(GOVERNANCE)


class GovernanceTests(unittest.TestCase):
    def setUp(self):
        self.temp = tempfile.TemporaryDirectory()
        self.addCleanup(self.temp.cleanup)
        self.root = Path(self.temp.name)
        for directory in ('.cursor/agents', 'docs/agents', '.cursor/skills', '.agents/skills'):
            (self.root / directory).mkdir(parents=True)
        self.write('.cursor/agents/test.md', '---\nname: example-agent\n---\nAgent instructions\n')
        self.write('docs/agents/01-test.md', 'Independent role documentation\n')
        self.write('AGENTS.md', '## Agent Dispatch Table\n\n| Role | `example-agent` | `.cursor/agents/test.md` | `docs/agents/01-test.md` |\n\n## Context\n')
        self.write('.cursor/skills/one/SKILL.md', '---\nname: one\n---\nOne\n')
        self.write('.agents/skills/two/SKILL.md', '---\nname: two\n---\nTwo\n')
        self.write('.cursor/worktrees.json', json.dumps({'setup-worktree': ['pnpm install --frozen-lockfile']}))
        self.write('tests/e2e/example.spec.ts', '// test\n')
        self.write('package.json', json.dumps({'scripts': {name: 'playwright test tests/e2e/example.spec.ts' for name in ('test:e2e', 'test:e2e:stable', 'test:e2e:smoke')}}))

    def write(self, path, content):
        target = self.root / path
        target.parent.mkdir(parents=True, exist_ok=True)
        target.write_text(content)

    def findings(self):
        return '\n'.join(GOVERNANCE.check(self.root))

    def test_valid_repository_allows_different_mirror_prose(self):
        self.assertEqual(GOVERNANCE.check(self.root), [])

    def test_wrong_canonical_name(self):
        self.write('.cursor/agents/test.md', '---\nname: wrong\n---\n')
        self.assertIn('must match dispatch canonical name', self.findings())

    def test_agent_without_frontmatter(self):
        self.write('.cursor/agents/test.md', '# Missing metadata\n')
        self.assertIn('missing name frontmatter', self.findings())

    def test_model_binding(self):
        self.write('.cursor/agents/test.md', '---\nname: example-agent\nmodel: fast\n---\n')
        self.assertIn('remove model binding', self.findings())

    def test_missing_agent_definition(self):
        (self.root / '.cursor/agents/test.md').unlink()
        self.assertIn('missing dispatch definition', self.findings())

    def test_unlisted_agent(self):
        self.write('.cursor/agents/unlisted.md', '---\nname: unlisted\n---\n')
        self.assertIn('agent is missing from dispatch', self.findings())

    def test_missing_directory(self):
        (self.root / '.cursor/agents/test.md').unlink()
        (self.root / '.cursor/agents').rmdir()
        self.assertIn('missing required directory', self.findings())

    def test_missing_required_file(self):
        (self.root / 'package.json').unlink()
        self.assertIn('missing required file', self.findings())

    def test_missing_dispatch_table(self):
        self.write('AGENTS.md', '# Instructions\n')
        self.assertIn('missing or empty agent dispatch table', self.findings())

    def test_mirror_wrong_or_empty(self):
        self.write('docs/agents/01-other.md', 'Other role\n')
        guide = self.root / 'AGENTS.md'
        guide.write_text(guide.read_text().replace('01-test.md', '01-other.md'))
        self.assertIn('mirror belongs to a different agent', self.findings())
        guide.write_text(guide.read_text().replace('01-other.md', '01-test.md'))
        self.write('docs/agents/01-test.md', '')
        self.assertIn('docs mirror is empty', self.findings())

    def test_missing_skill_name_and_duplicate(self):
        self.write('.cursor/skills/one/SKILL.md', '# No metadata\n')
        self.assertIn('missing skill name', self.findings())
        self.write('.cursor/skills/one/SKILL.md', '---\nname: two\n---\n')
        self.assertIn('duplicate skill name', self.findings())

    def test_unsafe_and_missing_bootstrap(self):
        self.write('.cursor/worktrees.json', json.dumps({'setup-worktree': ['pnpm install --frozen-lockfile || pnpm install', 'cp ../.env .env']}))
        self.assertIn('without fallback', self.findings())
        self.assertIn('references environment files', self.findings())
        self.write('.cursor/worktrees.json', '{}')
        self.assertIn('nonempty command list', self.findings())

    def test_missing_test(self):
        (self.root / 'tests/e2e/example.spec.ts').unlink()
        self.assertIn('test path missing or invalid', self.findings())


if __name__ == '__main__':
    unittest.main()
