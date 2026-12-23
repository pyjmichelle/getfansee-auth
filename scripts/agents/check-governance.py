#!/usr/bin/env python3
"""Read-only repository governance checks; this is not product acceptance."""
import json
from pathlib import Path
import re
import shlex
import sys

ROOT = Path(__file__).resolve().parents[2]


def frontmatter(path):
    text = path.read_text(encoding='utf-8')
    if not text.startswith('---\n') or '\n---' not in text[4:]:
        return {}
    header = text.split('---', 2)[1]
    return dict(re.findall(r'^([\w-]+):[ \t]*(.*?)[ \t]*$', header, re.M))


def check(root):
    errors = []
    for directory in ('.cursor/agents', 'docs/agents', '.cursor/skills', '.agents/skills'):
        if not (root / directory).is_dir():
            errors.append(f'missing required directory: {directory}')
    for path in ('AGENTS.md', '.cursor/worktrees.json', 'package.json'):
        if not (root / path).is_file():
            errors.append(f'missing required file: {path}')
    if errors:
        return errors

    guide = (root / 'AGENTS.md').read_text(encoding='utf-8')
    # Dispatch entries are Markdown table cells containing backticks, not links.
    section = guide.partition('## Agent Dispatch Table')[2].split('\n## ', 1)[0]
    entries = []
    for line in section.splitlines():
        cells = [cell.strip().strip('`') for cell in line.strip().strip('|').split('|')]
        if len(cells) == 4 and cells[2].startswith('.cursor/agents/'):
            entries.append((cells[1], cells[2], cells[3]))
    if not entries:
        errors.append('AGENTS.md: missing or empty agent dispatch table')

    agents = sorted((root / '.cursor/agents').glob('*.md'))
    if not agents:
        errors.append('no agent definitions found')
    by_path = {}
    canonical = {}
    for name, path, mirror in entries:
        if path in by_path:
            errors.append(f'duplicate dispatch path: {path}')
        by_path[path] = name
        if name in canonical:
            errors.append(f'duplicate dispatch canonical name: {name}')
        canonical[name] = path
        definition = root / path
        if not definition.is_file():
            errors.append(f'missing dispatch definition: {path}')
        else:
            fields = frontmatter(definition)
            if fields.get('name') != name:
                errors.append(f'{path}: name must match dispatch canonical name {name}')
        # Mirrors contain separate role prose; require the declared file and matching
        # agent filename suffix, not byte-identical text or copied frontmatter.
        if not mirror.startswith('docs/agents/') or not (root / mirror).is_file():
            errors.append(f'{path}: missing declared docs mirror: {mirror}')
        elif not Path(mirror).name.endswith('-' + Path(path).name):
            errors.append(f'{path}: declared mirror belongs to a different agent: {mirror}')
        elif not (root / mirror).read_text(encoding='utf-8').strip():
            errors.append(f'{path}: docs mirror is empty')

    for agent in agents:
        path = str(agent.relative_to(root))
        fields = frontmatter(agent)
        if not fields.get('name'):
            errors.append(f'{path}: missing name frontmatter')
        if fields.get('model'):
            errors.append(f'{path}: remove model binding to inherit host configuration')
        if path not in by_path:
            errors.append(f'{path}: agent is missing from dispatch table')

    names = {}
    for directory in ('.cursor/skills', '.agents/skills'):
        skills = sorted((root / directory).rglob('SKILL.md'))
        if not skills:
            errors.append(f'{directory}: no skill definitions found')
        for path in skills:
            name = frontmatter(path).get('name')
            if not name:
                errors.append(f'{path.relative_to(root)}: missing skill name frontmatter')
            else:
                names.setdefault(name, []).append(str(path.relative_to(root)))
    for name, paths in names.items():
        if len(paths) > 1:
            errors.append(f'duplicate skill name {name}: {", ".join(paths)}')

    setup = json.loads((root / '.cursor/worktrees.json').read_text()).get('setup-worktree')
    if not isinstance(setup, list) or not setup or not all(isinstance(c, str) for c in setup):
        errors.append('worktree setup must be a nonempty command list')
    else:
        for command in setup:
            if '.env' in command:
                errors.append('worktree setup references environment files; provision isolated credentials separately')
            if 'install' in command and ('--frozen-lockfile' not in command or '||' in command):
                errors.append('worktree install must use frozen lockfile without fallback')

    package = json.loads((root / 'package.json').read_text())
    for name in ('test:e2e', 'test:e2e:stable', 'test:e2e:smoke'):
        command = package.get('scripts', {}).get(name, '')
        paths = [part for part in shlex.split(command) if part.endswith('.spec.ts')]
        if not paths or any(not (root / path).is_file() for path in paths):
            errors.append(f'{name}: test path missing or invalid: {command}')
    for target in re.findall(r'\]\(([^)#]+)(?:#[^)]*)?\)', guide):
        if '://' not in target and not (root / target).exists():
            errors.append(f'AGENTS.md: broken link {target}')
    standards = 'docs/design/review-standards.md'
    for entry in ['AGENTS.md'] + [f'.agents/skills/gfs-{skill}/SKILL.md'
            for skill in ('delivery', 'ui-review', 'data-boundaries', 'acceptance')]:
        if not (root / entry).is_file() or standards not in (root / entry).read_text():
            errors.append(f'{entry}: missing review standards reference')
    if not (root / standards).is_file():
        errors.append(f'missing {standards}')
    else:
        rules = re.findall(r'^(?:\||-)\s*([A-Z]+-\d+)\b', (root / standards).read_text(), re.M)
        if not rules or len(rules) != len(set(rules)):
            errors.append('empty or duplicate review rule identifiers')
    return errors


def main():
    try:
        errors = check(ROOT)
    except (OSError, ValueError, TypeError, KeyError) as error:
        errors = [f'cannot read governance configuration: {error}']
    for error in errors:
        print(f'FAIL: {error}')
    print(f'{"FAIL" if errors else "PASS"}: governance ({len(errors)} findings)')
    return 1 if errors else 0


if __name__ == '__main__':
    sys.exit(main())
