"""Build the CU maintenance package using pinned CU sources and unchanged WASM.

Run after installing the workspace dependencies. Fetch the CU source commit,
then pass the original CU tarball and an output directory as arguments.
"""
from hashlib import sha256
from pathlib import Path
from subprocess import check_call, check_output
from tempfile import TemporaryDirectory
import json
import re
import shutil
import sys

SDK = Path(__file__).resolve().parents[1]
CU = "0e964bed7b242226729367c1fab20569fff72a0b"
BASE = "5e6e09349ce9a9f7213637d698213ebfaa4b40c346fef4d404ea3a2debfcde47"
MODULES = ["utils/felt", "provider/provider", "rpc-provider/provider", "realm-edge-rpc/client"]


def build(root):
    entries = ["src/" + name + ".ts" for name in MODULES]
    ts = json.loads((root / "tsconfig.build.json").read_text())
    ts["include"] = entries
    (root / "selected.json").write_text(json.dumps(ts))
    config = (root / "rollup.config.js").read_text()
    config = config[:config.index("const input")] + "const input = " + json.dumps(entries) + ";\n" + config[config.index("export default"):]
    (root / "selected.js").write_text(config.replace("tsconfig.build.json", "selected.json"))
    check_call(["node_modules/.bin/rollup", "-c", "selected.js"], cwd=root)
    files = {}
    for name in MODULES:
        for ext in ["mjs", "cjs", "d.ts", "d.ts.map"]:
            key = "dist/" + name + "." + ext
            data = (root / key).read_bytes()
            if name == "utils/felt":
                # Resolve pnpm links relative to the packaged module.
                data = re.sub(rb"""(['"])\.\./(?:[^'"]+/)?node_modules/\.pnpm/""",
                              rb"\1../node_modules/.pnpm/", data)
            files[key] = data
    return files


def overlay(root):
    # The CU slot API returns safe numbers as well as bigint. Preserve that
    # behavior and normalize at the public balance and checkpoint boundary.
    for name in MODULES:
        module = "src/" + name + ".ts"
        reviewed = (SDK / module).read_text()
        target = root / module
        if name == "realm-edge-rpc/client":
            guard, = [s for s in reviewed.splitlines() if "Invalid contract state leaf hash" in s]
            anchor = "            const start = Number(slotOffset) * 16;"
            if target.read_text().count(anchor) != 1:
                raise ValueError("CU slot decoder changed")
            reviewed = target.read_text().replace(anchor, guard + "\n" + anchor)
        elif name == "rpc-provider/provider":
            reviewed, n = re.subn(r"return (this\.realmRpcProvider\..*?\.getSlotValue\(.*?\));",
                                  r"return BigInt(await \1);", reviewed)
            if n != 2:
                raise ValueError("CU balance accessors changed")
        target.write_text(reviewed)


def main(archive, output):
    if sha256(archive.read_bytes()).hexdigest() != BASE:
        raise ValueError("Expected the approved 2.1.0-cu.20261216.1 package")
    with TemporaryDirectory() as tmp:
        temp = Path(tmp)
        check_call(["tar", "-xzf", str(archive), "-C", tmp])
        package = temp / "package"
        tree = "psy-ts-sdk/packages/psy-sdk"
        data = check_output(["git", "archive", CU, tree], cwd=SDK)
        (temp / "source.tar").write_bytes(data)
        check_call(["tar", "-xf", str(temp / "source.tar"), "-C", tmp])
        root = temp / tree
        for folder in [root, root.parents[1]]:
            source = SDK if folder == root else SDK.parents[1]
            (folder / "node_modules").symlink_to(source / "node_modules", target_is_directory=True)
        for key, data in build(root).items():
            if data != (package / key).read_bytes():
                raise ValueError("Original CU build differs at " + key)
        overlay(root)
        shutil.rmtree(root / "dist")
        for key, data in build(root).items():
            (package / key).write_bytes(data)
        manifest = package / "package.json"
        manifest.write_text(manifest.read_text().replace("2.1.0-cu.20261216.1", "2.1.0-cu.20261217.1"))
        output.mkdir(parents=True, exist_ok=True)
        check_call(["npm", "pack", "--ignore-scripts", "--silent", "--pack-destination", str(output.resolve())], cwd=package)


if __name__ == "__main__":
    main(*map(Path, sys.argv[1:]))
