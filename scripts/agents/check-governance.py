#!/usr/bin/env python3
"""Read-only governance checks; failure is not a product acceptance result."""
import json
from pathlib import Path
import re
import shlex
import sys

ROOT = Path(__file__).resolve().parents[2]
errors = []


def fail(message):
    errors.append(message)


def frontmatter(path):
    text = path.read_text()
    if not text.startswith('---\n'):
        return {}
    header = text.split('---', 2)[1]
    return dict(re.findall(r'^([\w-]+):\s*(.*?)\s*$', header, re.M))


agents = sorted((ROOT / '.cursor/agents').glob('*.md'))
mirrors = list((ROOT / 'docs/agents').glob('*.md'))
for agent in agents:
    fields = frontmatter(agent)
    if fields.get('model'):
        fail(f'{agent.relative_to(ROOT)}: remove model binding to inherit host configuration')
    # Mirror prose intentionally differs from dispatch definitions; match file suffix,
    # rather than requiring frontmatter or byte-identical content.
    matching = [p for p in mirrors if p.name.endswith('-' + agent.name)]
    if len(matching) != 1:
        fail(f'{agent.relative_to(ROOT)}: expected one docs mirror, found {len(matching)}')

names = {}
for directory in ('.cursor/skills', '.agents/skills'):
    for path in sorted((ROOT / directory).rglob('SKILL.md')):
        name = frontmatter(path).get('name')
        if name:
            names.setdefault(name, []).append(str(path.relative_to(ROOT)))
for name, paths in names.items():
    if len(paths) > 1:
        fail(f'duplicate skill name {name}: {", ".join(paths)}')

setup = json.loads((ROOT / '.cursor/worktrees.json').read_text()).get('setup-worktree', [])
for command in setup:
    if '.env' in command:
        fail('worktree setup references environment files; provision isolated credentials separately')
    if 'install' in command and ('--frozen-lockfile' not in command or '||' in command):
        fail('worktree install must use frozen lockfile without fallback')

package = json.loads((ROOT / 'package.json').read_text())
for name in ('test:e2e', 'test:e2e:stable', 'test:e2e:smoke'):
    command = package['scripts'].get(name, '')
    paths = [part for part in shlex.split(command) if part.endswith('.spec.ts')]
    if not paths or any(not (ROOT / path).is_file() for path in paths):
        fail(f'{name}: test path missing or invalid: {command}')

# Dispatch links must resolve, including mirrors (table and prose links).
for target in re.findall(r'\]\(([^)#]+)(?:#[^)]*)?\)', (ROOT / 'AGENTS.md').read_text()):
    if '://' not in target and not (ROOT / target).exists():
        fail(f'AGENTS.md: broken link {target}')

for error in errors:
    print(f'FAIL: {error}')
print(f'{"FAIL" if errors else "PASS"}: governance ({len(errors)} findings)')
sys.exit(1 if errors else 0)
