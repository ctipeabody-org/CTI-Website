"""Disposable remote D1 export/encrypt/decrypt/import drill. Never targets production."""
import hashlib
import json
import os
import pathlib
import secrets
import subprocess
import tempfile
import urllib.error
import urllib.request
import uuid

def main():
    config = json.loads(pathlib.Path("cloudflare/wrangler.jsonc").read_text())
    protected = {str(x["database_id"]) for x in config["d1_databases"]}
    root = "https://api.cloudflare.com/client/v4/accounts/" + os.environ["CLOUDFLARE_ACCOUNT_ID"] + "/d1/database"
    headers = {"Authorization": "Bearer " + os.environ["CLOUDFLARE_API_TOKEN"], "Content-Type": "application/json"}
    created = []
    handles = {}
    stem = "cti-phase3-recovery-" + secrets.token_hex(6)

    def request(method, path="", payload=None):
        req = urllib.request.Request(root + path, method=method, headers=headers,
                                     data=json.dumps(payload).encode() if payload is not None else None)
        try:
            with urllib.request.urlopen(req, timeout=60) as response:
                result = json.load(response)
        except urllib.error.HTTPError as exc:
            raise RuntimeError("Cloudflare " + method + " returned HTTP " + str(exc.code)) from None
        if not result.get("success"):
            raise RuntimeError("Cloudflare " + method + " request unsuccessful")
        return result.get("result")

    def create(suffix):
        name = stem + "-" + suffix
        data = request("POST", payload={"name": name})
        ident = str(uuid.UUID(data["uuid"]))
        if ident in protected or data["name"] != name or not name.startswith("cti-phase3-recovery-"):
            raise RuntimeError("Unsafe test database identifier")
        created.append((name, ident))
        handles[name] = ident
        verify(name, ident)
        return name, ident

    def verify(name, ident):
        if ident in protected or handles.get(name) != ident or not name.startswith(stem + "-"):
            raise RuntimeError("Refusing non-test D1 identifier")
        info = request("GET", "/" + ident)
        if info.get("uuid") != ident or info.get("name") != name:
            raise RuntimeError("Test D1 identity mismatch")

    def query(name, ident, sql):
        verify(name, ident)
        rows = request("POST", "/" + ident + "/query", {"sql": sql})
        if not all(row.get("success") for row in rows):
            raise RuntimeError("Synthetic D1 query failed")
        return rows[-1]["results"]

    def run(args, label, cwd):
        result = subprocess.run(args, cwd=cwd, stdout=subprocess.PIPE, stderr=subprocess.PIPE, timeout=240)
        if result.returncode:
            raise RuntimeError(label + " failed (exit " + str(result.returncode) + "); output withheld")

    succeeded = False
    cleanup_failed = False
    try:
        source, source_id = create("source")
        target, target_id = create("target")
        if source_id == target_id:
            raise RuntimeError("Test databases must be different")
        query(source, source_id, "CREATE TABLE drill_person(id TEXT PRIMARY KEY); CREATE TABLE drill_contact(id TEXT PRIMARY KEY, person_id TEXT NOT NULL REFERENCES drill_person(id)); INSERT INTO drill_person VALUES ('synthetic-person'); INSERT INTO drill_contact VALUES ('synthetic-contact','synthetic-person');")
        with tempfile.TemporaryDirectory(prefix="cti-d1-recovery-drill-") as directory:
            tmp = pathlib.Path(directory)
            os.chmod(tmp, 0o700)
            cfg = tmp / "wrangler.json"
            cfg.write_text(json.dumps({"name":"cti-recovery-drill", "compatibility_date":"2026-12-01",
                "d1_databases":[{"binding":"SYNTHETIC_SOURCE","database_name":source,"database_id":source_id},
                                {"binding":"SYNTHETIC_TARGET","database_name":target,"database_id":target_id}]}))
            dump = tmp / "synthetic.sql"
            encrypted = tmp / "synthetic.sql.gpg"
            restored = tmp / "restored.sql"
            passfile = tmp / "ephemeral-passphrase"
            passfile.write_text(secrets.token_hex(32))
            os.chmod(passfile, 0o600)
            verify(source, source_id)
            run(["npx","--yes","wrangler@4","d1","export",source,"--remote","--skip-confirmation","--output",str(dump),"--config",str(cfg)],"Remote D1 export",tmp)
            if not dump.is_file() or not dump.stat().st_size:
                raise RuntimeError("Export is empty")
            digest = hashlib.sha256(dump.read_bytes()).digest()
            gpg = ["gpg","--batch","--yes","--pinentry-mode","loopback","--passphrase-file",str(passfile)]
            run(gpg + ["--symmetric","--cipher-algo","AES256","--output",str(encrypted),str(dump)],"Encryption",tmp)
            dump.unlink()
            run(gpg + ["--decrypt","--output",str(restored),str(encrypted)],"Decryption",tmp)
            if hashlib.sha256(restored.read_bytes()).digest() != digest:
                raise RuntimeError("Decrypted export checksum mismatch")
            query(source, source_id, "DELETE FROM drill_contact")
            verify(target, target_id)
            run(["npx","--yes","wrangler@4","d1","execute",target,"--remote","--yes","--file",str(restored),"--config",str(cfg)],"Remote D1 import",tmp)
            if query(target,target_id,"SELECT id,person_id FROM drill_contact") != [{"id":"synthetic-contact","person_id":"synthetic-person"}]:
                raise RuntimeError("Recovered record mismatch")
            if query(target,target_id,"SELECT id FROM drill_person") != [{"id":"synthetic-person"}]:
                raise RuntimeError("Recovered parent mismatch")
            if query(target,target_id,"PRAGMA quick_check") != [{"quick_check":"ok"}]:
                raise RuntimeError("Recovered database integrity check failed")
            if query(target,target_id,"PRAGMA foreign_key_check"):
                raise RuntimeError("Recovered foreign key check failed")
            if query(source,source_id,"SELECT COUNT(*) AS n FROM drill_contact") != [{"n":0}]:
                raise RuntimeError("Source/target isolation check failed")
        print("PASS: real remote D1 export; encrypted/decrypted checksum; restore into separate D1; records, integrity, foreign keys and isolation verified.")
        succeeded = True
    finally:
        for name, ident in reversed(created):
            try:
                verify(name, ident)
                request("DELETE", "/" + ident)
                print("Disposable test database removed: " + name)
            except Exception:
                cleanup_failed = True
                print("WARNING: isolated synthetic database cleanup failed; review " + name)
    if cleanup_failed or not succeeded:
        raise RuntimeError("Recovery drill or cleanup incomplete")

if __name__ == "__main__":
    main()
