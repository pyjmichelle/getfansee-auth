"""Validate local GetFanSee roles and upstream references with Python 3.11+."""
import hashlib
import json
from pathlib import Path
import re
import tomllib

ROOT = Path(__file__).resolve().parents[2]
CATALOG = ROOT / "docs/agents/upstream-2026-12-14"
SKILLS = ROOT / ".agents/skills"
READERS = {"mvp-product", "independent-qa-auditor", "independent-ui-walkthrough",
           "independent-security-auditor"}
WRITERS = {"mvp-backend", "mvp-frontend", "mvp-infra", "mvp-payment-boundary"}


def require(ok, label):
    if not ok:
        raise ValueError(label)


def check():
    catalog = (CATALOG / "README.md").read_text()
    skills = {"gfs-delivery", "gfs-acceptance", "gfs-ui-review", "gfs-data-boundaries"}
    for name in skills:
        path = SKILLS / name / "SKILL.md"
        content = path.read_text()
        require(content.startswith(f"---\nname: {name}\ndescription: "), path)
        for link in re.findall(r'\]\((references/[^)]+)\)', content):
            require((path.parent / link).is_file(), link)
    for name in READERS | WRITERS:
        path = ROOT / ".codex/agents" / (name + ".toml")
        role = tomllib.loads(path.read_text())
        require(set(role) == {"name", "description", "sandbox_mode", "developer_instructions"}, path)
        require(role["name"] == name and name in catalog and role["description"].strip(), name)
        expected = "read-only" if name in READERS else "workspace-write"
        require(role["sandbox_mode"] == expected, f"unexpected sandbox for {name}")
        refs = set(re.findall(r'\bgfs-[a-z]+(?:-[a-z]+)*', role["developer_instructions"]))
        require(refs and refs <= skills, f"wrong skill references for {name}")
    sources = json.loads((CATALOG / "sources.json").read_text())
    for entry in sources:
        for key, size in [("blob", 40), ("commit", 40), ("sha256", 64)]:
            require(re.fullmatch('[a-f0-9]{'+str(size)+'}', entry[key]), entry["path"])
        require(entry["url"] == "https://github.com/{repo}/blob/{commit}/{path}".format(**entry),
                entry["path"])
        local = None
        if entry["path"] == "LICENSE":
            local = CATALOG / (entry["repo"].split("/")[0] + ".LICENSE")
        elif entry["repo"] == "supabase/agent-skills":
            local = SKILLS / "gfs-data-boundaries/references" / Path(entry["path"]).name
        if local:
            require(hashlib.sha256(local.read_bytes()).hexdigest() == entry["sha256"], local)
    require(len({s['repo'] for s in sources}) == 4, "upstream catalog incomplete")
    print(f"PASS: {len(READERS | WRITERS)} roles, {len(skills)} skills, {len(sources)} pinned inputs")


if __name__ == "__main__":
    check()
