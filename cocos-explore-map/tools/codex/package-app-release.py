"""Build the forest web client and Go profile-api for an existing App deployment."""
import argparse
import hashlib
import json
import os
from pathlib import Path
import shutil
import subprocess
import tarfile
import tempfile
from zipfile import ZIP_DEFLATED, ZipFile

PROJECT = Path(__file__).resolve().parents[2]


def revision(repo):
    def git(*args):
        return subprocess.check_output(["git", *args], cwd=repo, text=True).strip()
    return {"commit": git("rev-parse", "HEAD"), "dirty": bool(git("status", "--porcelain"))}


def checksum(path):
    digest = hashlib.sha256()
    with path.open("rb") as stream:
        for chunk in iter(lambda: stream.read(1024 * 1024), b""):
            digest.update(chunk)
    return digest.hexdigest()


def build(go_repo):
    if not (go_repo / "cmd/profile-api/main.go").is_file():
        raise SystemExit("请传入 fun-game-server 仓库目录")
    subprocess.run(["node", "tools/codex/build-web.mjs", "server"], cwd=PROJECT, check=True)
    out = PROJECT / "build/app-deploy"
    out.mkdir(parents=True, exist_ok=True)
    with tempfile.TemporaryDirectory(prefix=".forest-release-", dir=out) as temp:
        staging = Path(temp)
        release = staging / "forest-release"
        web = release / "public/explore"
        shutil.copytree(PROJECT / "build/explore-server", web, ignore=shutil.ignore_patterns(".DS_Store"))
        if not (web / "save-forest-selection.mjs").is_file():
            raise SystemExit("实际版构建缺少 App 选择模块")
        for arch in ("amd64", "arm64"):
            binary = release / "bin" / ("linux-" + arch) / "profile-api"
            binary.parent.mkdir(parents=True)
            env = dict(os.environ, GOWORK="off", GOTOOLCHAIN="local", GOFLAGS="-mod=readonly",
                       GOPROXY="off", CGO_ENABLED="0", GOOS="linux", GOARCH=arch)
            subprocess.run(["go", "build", "-trimpath", "-buildvcs=false", "-ldflags=-s -w",
                            "-o", str(binary), "./cmd/profile-api"], cwd=go_repo, env=env, check=True)
        sql = release / "sql"
        sql.mkdir()
        for name in ("001_init.sql", "002_explore_loadout.sql"):
            shutil.copy2(go_repo / "deploy/postgres/init" / name, sql / name)
        shutil.copytree(go_repo / "config/gameplay", release / "config/gameplay")
        shutil.copy2(go_repo / "docs/森林关卡部署.md", release / "部署说明.md")
        sources = {"cocos-explore-map": revision(PROJECT), "fun-game-server": revision(go_repo)}
        (release / "release.json").write_text(json.dumps(sources, indent=2) + "\n", encoding="utf-8")

        web_zip = staging / "explore-web.zip"
        with ZipFile(web_zip, "w", ZIP_DEFLATED, compresslevel=6) as archive:
            for item in sorted(web.rglob("*")):
                if item.is_file():
                    archive.write(item, item.relative_to(web.parent))
        full = staging / "forest-go-release.tar.gz"
        with tarfile.open(full, "w:gz", compresslevel=6) as archive:
            archive.add(release, arcname=release.name)
        sums = staging / "SHA256SUMS"
        sums.write_text("".join(f"{checksum(p)}  {p.name}\n" for p in (full, web_zip)), encoding="ascii")
        shutil.copy2(release / "部署说明.md", staging / "部署说明.md")
        for item in (full, web_zip, staging / "部署说明.md", sums):
            os.replace(item, out / item.name)
    print(out / "forest-go-release.tar.gz")


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("go_repository", type=Path, help="fun-game-server source checkout")
    build(parser.parse_args().go_repository.resolve())
