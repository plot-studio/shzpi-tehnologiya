"""Exercise the unmodified catalog importer against a disposable loopback Grist."""
import hashlib
import http.cookiejar
import json
import shutil
import socket
import subprocess
import tempfile
import time
import urllib.error
import urllib.request
import uuid
from pathlib import Path


PILOT = Path(__file__).resolve().parent
IMAGE = "gristlabs/grist-oss:1.7.22"


def exercise(port, folder):
    origin = f"http://127.0.0.1:{port}"
    client = urllib.request.build_opener(
        urllib.request.ProxyHandler({}),
        urllib.request.HTTPCookieProcessor(http.cookiejar.CookieJar()),
    )
    client.addheaders = [("X-Requested-With", "XMLHttpRequest")]

    def api(path, data=None):
        body = json.dumps(data).encode() if data is not None else None
        request = urllib.request.Request(origin + "/o/shariki/api/" + path, data=body,
                                         headers={"Content-Type": "application/json"})
        with client.open(request, timeout=60) as reply:
            if path == "profile/apikey":
                return reply.read().decode().strip()
            return json.load(reply)

    for attempt in range(60):
        try:
            with client.open(origin + "/status", timeout=2):
                break
        except (urllib.error.URLError, OSError):
            if attempt == 59:
                raise
            time.sleep(1)
    with client.open(origin + "/login", timeout=15):
        pass
    workspace = next(row for row in api("orgs/current/workspaces") if row["name"] == "Home")
    doc = "docs/" + api(f"workspaces/{workspace['id']}/docs", {"name": "Import verification"})

    def apply(*actions):
        return api(doc + "/apply?noparse=true", list(actions))

    def records(table):
        return api(doc + "/tables/" + table + "/records")["records"]

    def columns(table):
        return api(doc + "/tables/" + table + "/columns")["columns"]

    def snapshot():
        return [api(doc + "/states")["states"][0]["h"], columns("Variants"), columns("Operations"),
                records("Variants"), records("Operations")]

    def schema(pairs):
        return [{"id": key, "type": kind, "isFormula": False} for key, kind in pairs.items()]

    catalog = json.loads((PILOT / "catalog-data.json").read_text(encoding="utf-8-sig"))
    first = catalog["operations"][0]
    apply(
        ["AddTable", "Variants", schema(dict(Key="Text", DiameterUm="Int", Grade="Text",
                                             Status="Text", Source="Text"))],
        ["AddTable", "Operations", schema(dict(Variant="Ref:Variants", Step="Int",
                                               DiameterMm="Numeric", SourceCell="Text", Draft="Text"))],
        ["AddColumn", "Operations", "Stage", {"type": "Text", "isFormula": True, "formula": "'locked'"}],
        ["AddRecord", "Variants", 7, {"Key": first["variantKey"], "Status": "old"}],
        ["AddRecord", "Operations", 8, {"Variant": 7, "Step": first["step"], "Draft": "local draft"}],
    )

    directory = folder / "pilot"
    directory.mkdir()
    script = directory / "import-catalog.ps1"
    shutil.copy2(PILOT / script.name, script)
    workbook = catalog["source"]["file"]
    shutil.copy2(PILOT.parent / workbook, folder / workbook)
    key = api("profile/apikey", {"force": False})
    (directory / ".env").write_text(
        f"BALL_PILOT_GRIST_PORT={port}\nBALL_PILOT_GRIST_DOC={doc.split('/')[1]}\nBALL_PILOT_GRIST_API_KEY={key}\n",
        encoding="utf-8",
    )

    def run(*args, expect_error=None):
        result = subprocess.run(["pwsh", "-NoProfile", "-NonInteractive", "-File", str(script),
                                 "-CatalogPath", str(PILOT / "catalog-data.json"), *args],
                                capture_output=True, encoding="utf-8", errors="replace", timeout=120)
        if expect_error:
            assert result.returncode and expect_error in result.stderr, result.stderr
        elif result.returncode:
            raise RuntimeError(result.stderr)
        return result.stdout

    before = snapshot()
    run(expect_error="-PrepareSchema")
    assert snapshot() == before
    run("-PrepareSchema")
    before = snapshot()
    run(expect_error="formula column Stage")
    assert snapshot() == before, "Failed import changed the revision, schema or data"
    print("Late operation error rolled back both tables and the schema.")
    apply(["ModifyColumn", "Operations", "Stage", {"isFormula": False, "formula": ""}])
    # Build a saved review through the same content-addressed storage as the workbench.
    (directory / "web").mkdir()
    for module in ("catalog-revisions.server.mjs", "snapshot-storage.server.mjs"):
        shutil.copy2(PILOT / "web" / module, directory / "web" / module)
    admin_script = directory / "apply-catalog-revision.mjs"
    shutil.copy2(PILOT / admin_script.name, admin_script)
    local_catalog = directory / "catalog-data.json"
    shutil.copy2(PILOT / "catalog-data.json", local_catalog)
    pdf = next(PILOT.parent.glob("*.pdf"))
    shutil.copy2(pdf, folder / pdf.name)
    report = json.loads(run("-Preview"))
    report["workbookSha256"] = report["workbookSha256"].lower()
    report["sketchComparison"] = {"pdfSha256": hashlib.sha256(pdf.read_bytes()).hexdigest()}
    (directory / "report.json").write_text(json.dumps(report), encoding="utf-8")
    save = """
        import { readFile } from 'node:fs/promises';
        import { saveCatalogRevision } from './web/catalog-revisions.server.mjs';
        const report = JSON.parse(await readFile('report.json', 'utf8'));
        const record = await saveCatalogRevision(report, await readFile('catalog-data.json'),
                                                 await readFile('../' + report.workbook));
        console.log(record.id);
    """
    revision = subprocess.check_output(["node", "--input-type=module", "-e", save], cwd=directory, text=True).strip()

    def admin(mode, expect_error=False):
        result = subprocess.run(["node", str(admin_script), mode, revision], cwd=directory, capture_output=True,
                                encoding="utf-8", errors="replace", timeout=150)
        assert (result.returncode != 0) == expect_error, result.stderr

    with local_catalog.open("ab") as stream:
        stream.write(b" ")
    before = snapshot()
    admin("--apply-grist", expect_error=True)
    assert snapshot() == before, "Source drift changed Grist"
    shutil.copy2(PILOT / "catalog-data.json", local_catalog)
    apply(["UpdateRecord", "Variants", 7, {"Status": "concurrent edit"}])
    before = snapshot()
    admin("--apply-grist", expect_error=True)
    assert snapshot() == before, "Stale draft changed Grist"
    apply(["UpdateRecord", "Variants", 7, {"Status": "old"}])
    admin("--check")
    admin("--apply-grist")
    variants = records("Variants")
    operations = records("Operations")
    assert len(variants) == len(catalog["variants"])
    assert len(operations) == len(catalog["operations"])
    by_id = {row["id"]: row["fields"]["Key"] for row in variants}
    assert by_id[7] == first["variantKey"]
    assert {(by_id[row["fields"]["Variant"]], row["fields"]["Step"]) for row in operations} == {
        (row["variantKey"], row["step"]) for row in catalog["operations"]}
    assert next(row for row in operations if row["id"] == 8)["fields"]["Draft"] == "local draft"
    after = snapshot()
    admin("--apply-grist")
    assert snapshot() == after, "Repeating the import changed the revision, schema or data"
    report = json.loads(run("-Preview"))
    for name in ("variants", "operations"):
        assert report[name]["unchanged"] == len(catalog[name]) and not report[name]["changed"]
    print(f"Verified {len(variants)} variants, {len(operations)} linked operations, draft retention and unchanged retry.")
    print("Saved revision checked and applied by ID; stale baseline and mismatched source rejected.")


def main():
    instance = "balls-import-test-" + uuid.uuid4().hex[:12]
    with socket.socket() as probe:
        probe.bind(("127.0.0.1", 0))
        port = probe.getsockname()[1]
    subprocess.run([
        "docker", "run", "-d", "--rm", "--pull", "never", "--name", instance,
        "-p", f"127.0.0.1:{port}:8484", "--tmpfs", "/persist",
        "-e", f"APP_HOME_URL=http://127.0.0.1:{port}", "-e", "GRIST_SINGLE_ORG=shariki",
        "-e", "GRIST_DEFAULT_EMAIL=import-test@example.invalid", "-e", "GRIST_IN_SERVICE=true",
        "-e", "GRIST_SANDBOX_FLAVOR=gvisor", "-e", f"GRIST_SESSION_SECRET={uuid.uuid4().hex}",
        "-e", "GRIST_ALLOW_AUTOMATIC_VERSION_CHECKING=false", IMAGE,
    ], check=True, stdout=subprocess.DEVNULL)
    try:
        with tempfile.TemporaryDirectory(prefix="balls-import-test-") as temp:
            exercise(port, Path(temp))
    finally:
        subprocess.run(["docker", "stop", "--timeout", "4", instance], check=True, stdout=subprocess.DEVNULL)


if __name__ == "__main__":
    main()
