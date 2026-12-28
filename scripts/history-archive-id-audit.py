"""Read-only audit of legacy Archive IDs and all database/repository references.
No data values other than Archive identifiers and public schema are printed.
"""
import json
import os
import re
import subprocess
import urllib.request
from pathlib import Path

DB_ID = "988109b4-e6db-4521-856d-5e173669f235"
API = f"https://api.cloudflare.com/client/v4/accounts/{os.environ['CF_ACCOUNT']}/d1/database/{DB_ID}/query"

def query(sql, params=None):
    req = urllib.request.Request(API, data=json.dumps({"sql": sql, "params": params or []}).encode(),
        headers={"Authorization": "Bearer " + os.environ["CF_TOKEN"], "Content-Type": "application/json"})
    with urllib.request.urlopen(req, timeout=60) as response:
        result = json.load(response)
    assert result["success"] and all(x["success"] for x in result["result"]), "D1 query failed"
    return result["result"][0]["results"]

def qi(name):
    assert re.fullmatch(r"[A-Za-z_][A-Za-z_0-9]*", name), name
    return '"' + name + '"'

def audit():
    rows = query("SELECT collection_id,publication_status,presentation_type FROM item_collections WHERE collection_id GLOB 'CTI-[0-9][0-9][0-9]' ORDER BY collection_id")
    ids = [x["collection_id"] for x in rows]
    print("LEGACY_ARCHIVES", json.dumps(rows), flush=True)
    tables = query("SELECT name,sql FROM sqlite_schema WHERE type='table' AND name NOT LIKE 'sqlite_%' ORDER BY name")
    foreign = []
    hits = []
    for t in tables:
        name = t["name"]
        if not re.fullmatch(r"[A-Za-z_][A-Za-z_0-9]*", name):
            raise RuntimeError("Unrecognized table name")
        # D1 system tables are not application tables.
        if name.startswith("_cf_"):
            continue
        cols = query("PRAGMA table_info(" + qi(name) + ")")
        fks = query("PRAGMA foreign_key_list(" + qi(name) + ")")
        for fk in fks:
            if fk["table"] == "item_collections":
                foreign.append({"table": name, **fk})
        if not ids:
            continue
        textual = [c["name"] for c in cols if "BLOB" not in (c["type"] or "").upper()]
        if not textual:
            continue
        expr = [
            "coalesce(sum(CASE WHEN EXISTS(SELECT 1 FROM legacy WHERE instr(CAST(t." + qi(col) + " AS TEXT),legacy.id)>0) THEN 1 ELSE 0 END),0) AS " + qi(col)
            for col in textual
        ]
        stmt = "WITH legacy(id) AS (SELECT collection_id FROM item_collections WHERE collection_id GLOB 'CTI-[0-9][0-9][0-9]') SELECT " + ",".join(expr) + " FROM " + qi(name) + " t"
        d = query(stmt)[0]
        for col, count in d.items():
            if count:
                hits.append({"table":name,"column":col,"rows":count})
    relevant = {"item_collections", "item_collection_memberships", *[fk["table"] for fk in foreign]}
    print("FOREIGN_KEYS",json.dumps(foreign),flush=True)
    print("DATABASE_REFERENCES",json.dumps(hits),flush=True)
    print("SCHEMA",json.dumps([t for t in tables if t["name"] in relevant]),flush=True)
    triggers = query("SELECT name,tbl_name,sql FROM sqlite_schema WHERE type='trigger' AND (tbl_name IN ('item_collections','item_collection_memberships','archive_creators','collection_persons') OR instr(lower(sql),'item_collections')>0) ORDER BY name")
    print("TRIGGERS", json.dumps(triggers), flush=True)
    if ids:
        p=Path("/tmp/history-numeric-ids.txt")
        p.write_text("\n".join(ids)+"\n")
        proc=subprocess.run(["git","grep","-I","-l","-F","-f",str(p),"--","."],capture_output=True,text=True)
        assert proc.returncode in (0,1),proc.stderr
        print("REPOSITORY_REFERENCES",json.dumps(proc.stdout.splitlines()),flush=True)
    checks=query("SELECT (SELECT count(*) FROM item_collections) AS archives_and_other_collections,(SELECT count(*) FROM item_collection_memberships) AS membership_rows,(SELECT count(*) FROM items) AS items,(SELECT count(*) FROM item_files) AS item_files")
    print("COUNTS",json.dumps(checks),flush=True)

if __name__ == "__main__":
    audit()
