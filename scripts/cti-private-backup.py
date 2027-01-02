"""Scheduled CTI database and website backup to a verified private GitHub repository."""
import datetime
import hashlib
import json
import os
import pathlib
import re
import subprocess
import sys
import tempfile
import urllib.error
import urllib.parse
import urllib.request

class BackupError(Exception):
    pass

class NoRedirect(urllib.request.HTTPRedirectHandler):
    def redirect_request(self, req, fp, code, msg, headers, newurl):
        return None

OPENER = urllib.request.build_opener(NoRedirect())
def request(label, url, method="GET", headers=None, payload=None, allow308=False):
    req = urllib.request.Request(url, method=method, headers=headers or {}, data=payload)
    try:
        with OPENER.open(req, timeout=180) as res:
            return res.status, res.headers, res.read()
    except urllib.error.HTTPError as exc:
        if allow308 and exc.code == 308:
            return 308, exc.headers, b""
        raise BackupError(label + " HTTP " + str(exc.code)) from None
    except (OSError, TimeoutError):
        raise BackupError(label + " network failure") from None

def get_json(label, url, headers):
    _, _, body = request(label, url, headers=headers)
    return json.loads(body)

def command(args, label, cwd, env=None):
    env = dict(os.environ if env is None else env)
    for key in ("GH_TOKEN","CTI_BACKUP_PASSPHRASE"):
        env.pop(key,None)
    result = subprocess.run(args,cwd=cwd,env=env,stdout=subprocess.PIPE,stderr=subprocess.PIPE,timeout=600)
    if result.returncode:
        raise BackupError(label + " failed (exit " + str(result.returncode) + "); output withheld")
    return result.stdout

def file_hash(path):
    h = hashlib.sha256()
    with path.open("rb") as f:
        for chunk in iter(lambda:f.read(1024*1024), b""):
            h.update(chunk)
    return h.hexdigest()

def export_production(tmp, output, root):
    cfg = json.loads((root/"cloudflare/wrangler.jsonc").read_text())
    db = next(x for x in cfg["d1_databases"] if x["binding"]=="CTI_V2_DB")
    account = os.environ["CLOUDFLARE_ACCOUNT_ID"]
    auth = {"Authorization":"Bearer "+os.environ["CLOUDFLARE_API_TOKEN"]}
    api = "https://api.cloudflare.com/client/v4/accounts/"+account
    settings = get_json("Worker binding verification",api+"/workers/scripts/"+cfg["name"]+"/settings",auth)
    binding = next((x for x in settings.get("result",{}).get("bindings",[]) if x.get("name")=="CTI_V2_DB"),{})
    if not settings.get("success") or binding.get("id") != db["database_id"]:
        raise BackupError("Production D1 binding mismatch")
    info = get_json("D1 database identity",api+"/d1/database/"+db["database_id"],auth)
    if not info.get("success") or info.get("result",{}).get("uuid") != db["database_id"]:
        raise BackupError("Production D1 identity mismatch")
    name = info["result"]["name"]
    isolated = tmp/"wrangler.json"
    isolated.write_text(json.dumps({"name":"cti-backup-export","compatibility_date":"2026-12-01","d1_databases":[{"binding":"BACKUP_SOURCE","database_name":name,"database_id":db["database_id"]}]}))
    command(["npx","--yes","wrangler@4","d1","export",name,"--remote","--skip-confirmation","--output",str(output),"--config",str(isolated)],"Production read-only D1 export",tmp)
    if not output.is_file() or output.stat().st_size == 0:
        raise BackupError("Production export empty")


import shutil
import tarfile

DEST = "ctipeabody-org/CTI-Backups"
SOURCE = "https://github.com/ctipeabody-org/CTI-Website.git"
MAX_ASSET = 1900 * 1024 * 1024

def run(args, label, cwd, data=None, optional=False):
    # Never print raw stderr/stdout, which can contain secrets or record data.
    env = dict(os.environ)
    for key in ("CTI_BACKUP_PASSPHRASE","CLOUDFLARE_API_TOKEN","CLOUDFLARE_ACCOUNT_ID"):
        env.pop(key,None)
    if args[0] != "gh":
        env.pop("GH_TOKEN",None)
    result = subprocess.run(args, cwd=cwd, env=env, input=data, stdout=subprocess.PIPE,
                            stderr=subprocess.PIPE, timeout=1200)
    if result.returncode:
        if optional:
            return None
        raise BackupError(label + " failed (exit " + str(result.returncode) + "); output withheld")
    return result.stdout

def encrypt_verified(source, dest, passphrase, tmp):
    if not (len(passphrase) >= 28 and "\n" not in passphrase and "\r" not in passphrase):
        raise BackupError("Use a randomly generated recovery passphrase of at least 28 characters")
    home = tmp / "gnupg"
    home.mkdir(mode=0o700, exist_ok=True)
    base = ["gpg","--homedir",str(home),"--batch","--no-tty","--pinentry-mode","loopback","--passphrase-fd","0"]
    password = (passphrase+"\n").encode()
    run(base+["--cipher-algo","AES256","--s2k-mode","3","--s2k-digest-algo","SHA512","--compress-algo","none","--output",str(dest),"--symmetric",str(source)],"AES-256 encryption",tmp,password)
    recovered = tmp / "roundtrip"
    run(base+["--output",str(recovered),"--decrypt",str(dest)],"Encryption recovery check",tmp,password)
    if file_hash(source) != file_hash(recovered):
        raise BackupError("Recovery checksum mismatch")
    recovered.unlink()
    if not 0 < dest.stat().st_size < MAX_ASSET:
        raise BackupError("Ciphertext is empty or exceeds private release asset limit")
    source.unlink()

def gh(args, label, tmp, optional=False):
    return run(["gh"]+args,label,tmp,optional=optional)

def require_private(tmp):
    meta = json.loads(gh(["api","repos/"+DEST],"Private backup repository verification",tmp))
    if meta.get("full_name") != DEST or meta.get("private") is not True or meta.get("visibility") != "private" or meta.get("archived") is True:
        raise BackupError("Backup destination is not the expected active private repository")
    if not meta.get("permissions",{}).get("push"):
        raise BackupError("Backup token lacks write access to private destination")

def release_info(tag,tmp):
    result = gh(["release","view",tag,"--repo",DEST,"--json","isDraft,assets,tagName"],"Release lookup",tmp,optional=True)
    return json.loads(result) if result else None

def publish(tag, path, notes, tmp):
    require_private(tmp)
    if release_info(tag,tmp):
        raise BackupError("Backup release already exists; inspect before retrying")
    gh(["release","create",tag,str(path),"--repo",DEST,"--target","main","--draft","--title",tag,"--notes",notes],"Draft encrypted release upload",tmp)
    verify = tmp / "download"
    verify.mkdir()
    gh(["release","download",tag,"--repo",DEST,"--pattern",path.name,"--dir",str(verify)],"Download ciphertext for verification",tmp)
    if file_hash(verify/path.name) != file_hash(path):
        raise BackupError("Private release download checksum mismatch")
    shutil.rmtree(verify)
    require_private(tmp)
    gh(["release","edit",tag,"--repo",DEST,"--draft=false"],"Publish checked private release",tmp)
    info = release_info(tag,tmp)
    if not info or info.get("isDraft") is not False or not any(a.get("name")==path.name and a.get("size")==path.stat().st_size for a in info.get("assets",[])):
        raise BackupError("Published private release verification failed")
    path.unlink()

def site_snapshot(tmp, passphrase):
    # Fetch all actual branches and tags; public assets on the asset branches are included.
    mirror = tmp / "site.git"
    run(["git","init","--bare",str(mirror)],"Initialize isolated Git backup",tmp)
    run(["git","remote","add","origin",SOURCE],"Configure canonical source",mirror)
    run(["git","fetch","--no-tags","origin","+refs/heads/*:refs/heads/*","+refs/tags/*:refs/tags/*"],"Fetch website branches and tags",mirror)
    refs = run(["git","for-each-ref","--format=%(objectname) %(refname)","refs/heads","refs/tags"],"Snapshot ref manifest",mirror)
    if not any(line.endswith(b" refs/heads/main") for line in refs.splitlines()):
        raise BackupError("Website snapshot has no main branch")
    digest = hashlib.sha256(refs).hexdigest()
    tag = "site-"+digest
    existing = release_info(tag,tmp)
    if existing:
        assets = existing.get("assets",[])
        if existing.get("isDraft") is not False or not any(a.get("name")=="cti-website.tar.gpg" and a.get("size",0)>0 for a in assets):
            raise BackupError("Existing site backup incomplete; inspect draft")
        return tag
    bundle = tmp / "website.bundle"
    run(["git","bundle","create",str(bundle),"--all"],"Create complete website Git bundle",mirror)
    run(["git","bundle","verify",str(bundle)],"Verify website Git bundle",mirror)
    heads = run(["git","bundle","list-heads",str(bundle)],"Verify bundled refs",mirror)
    if not set(refs.splitlines()).issubset(set(heads.splitlines())):
        raise BackupError("Git bundle does not contain every branch and tag")
    lfs = run(["git","lfs","ls-files","--all"],"Check for Git LFS assets",mirror)
    if lfs.strip():
        run(["git","lfs","fetch","--all","origin"],"Fetch original Git LFS objects",mirror)
        if not (mirror/"lfs"/"objects").exists():
            raise BackupError("Git LFS objects missing")
    manifest = tmp/"website-refs.txt"; manifest.write_bytes(refs)
    archive = tmp/"cti-website.tar"
    with tarfile.open(archive,"w") as tf:
        tf.add(bundle,arcname="website.bundle")
        tf.add(manifest,arcname="website-refs.txt")
        if lfs.strip():
            tf.add(mirror/"lfs"/"objects",arcname="lfs/objects")
    encrypted = tmp/"cti-website.tar.gpg"
    encrypt_verified(archive,encrypted,passphrase,tmp)
    publish(tag,encrypted,"Encrypted full website branch/tag bundle and any Git LFS assets. Ref manifest SHA-256: "+digest,tmp)
    return tag

def main():
    root = pathlib.Path.cwd()
    required = ("CTI_BACKUP_PASSPHRASE","GH_TOKEN","CLOUDFLARE_ACCOUNT_ID","CLOUDFLARE_API_TOKEN")
    if not all(os.environ.get(k) for k in required):
        raise BackupError("Required backup configuration missing; no production export performed")
    secret = os.environ["CTI_BACKUP_PASSPHRASE"]
    with tempfile.TemporaryDirectory(prefix="cti-private-backup-") as folder:
        tmp = pathlib.Path(folder); os.chmod(tmp,0o700)
        require_private(tmp)
        # Validate recovery before accessing production.
        probe = tmp/"synthetic.txt"; probe.write_text("CTI synthetic key verification, no production data")
        encrypt_verified(probe,tmp/"key-probe.gpg",secret,tmp)
        site = site_snapshot(tmp,secret)
        dump = tmp/"backup.sql"
        export_production(tmp,dump,root)
        cipher = tmp/"cti-d1.sql.gpg"
        encrypt_verified(dump,cipher,secret,tmp)
        stamp = datetime.datetime.now(datetime.timezone.utc).strftime("%Y%m%dT%H%M%SZ")
        tag = "db-"+stamp+"-"+os.environ.get("GITHUB_RUN_ID","manual")+"-"+os.environ.get("GITHUB_RUN_ATTEMPT","1")
        publish(tag,cipher,"Encrypted D1 export. Matching verified website snapshot: "+site,tmp)
        print("PASS: encrypted D1 backup and matching website snapshot in verified private repository; recovery and upload checks passed.")

if __name__ == "__main__":
    try:
        main()
    except BackupError as exc:
        print("BACKUP FAILED: "+str(exc),file=sys.stderr); sys.exit(1)
    except Exception as exc:
        print("BACKUP FAILED: "+type(exc).__name__+" (details withheld)",file=sys.stderr); sys.exit(1)
