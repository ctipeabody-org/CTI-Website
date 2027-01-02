"""Scheduled CTI D1 backup: encrypt locally, send only ciphertext to owner-only Drive."""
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
FIELDS = "id,name,mimeType,parents,ownedByMe,shared,trashed,permissions(type,role),size,sha256Checksum"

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

def must_private(meta, expected_id, folder=False, parent=None):
    if meta.get("id") != expected_id or meta.get("ownedByMe") is not True or meta.get("shared") is not False or meta.get("trashed") is not False:
        raise BackupError("Drive object is not verified owner-only and active")
    if meta.get("permissions") != [{"type":"user","role":"owner"}]:
        raise BackupError("Drive permissions are not exactly one owner")
    if folder and meta.get("mimeType") != "application/vnd.google-apps.folder":
        raise BackupError("Backup destination is not a folder")
    if parent is not None and meta.get("parents") != [parent]:
        raise BackupError("Uploaded backup is not in the approved folder")

def drive_meta(token, ident):
    return get_json("Drive metadata", "https://www.googleapis.com/drive/v3/files/" + urllib.parse.quote(ident,safe="") + "?" + urllib.parse.urlencode({"fields":FIELDS}), {"Authorization":"Bearer "+token})

def oauth_token(credential):
    required = ("client_id","client_secret","refresh_token")
    if not all(isinstance(credential.get(k),str) and credential[k] for k in required):
        raise BackupError("OAuth credential is incomplete")
    _,_,body = request("Google OAuth", "https://oauth2.googleapis.com/token", "POST", {"Content-Type":"application/x-www-form-urlencoded"}, urllib.parse.urlencode({**{k:credential[k] for k in required},"grant_type":"refresh_token"}).encode())
    result = json.loads(body)
    if set(result.get("scope","").split()) != {"https://www.googleapis.com/auth/drive.file"}:
        raise BackupError("OAuth token must be restricted to drive.file; no broad Drive access accepted")
    token = result.get("access_token")
    if not isinstance(token,str) or not token:
        raise BackupError("Google OAuth did not return access token")
    return token

def command(args, label, cwd, env=None):
    result = subprocess.run(args,cwd=cwd,env=env,stdout=subprocess.PIPE,stderr=subprocess.PIPE,timeout=600)
    if result.returncode:
        raise BackupError(label + " failed (exit " + str(result.returncode) + "); output withheld")
    return result.stdout

def fingerprint_from_listing(output):
    lines = output.decode().splitlines()
    primary = []
    waiting = False
    for line in lines:
        parts = line.split(":")
        if parts[0] == "pub":
            waiting = True
        elif parts[0] == "fpr" and waiting:
            primary.append(parts[9].upper())
            waiting = False
    if len(primary) != 1:
        raise BackupError("Exactly one primary encryption key required")
    return primary[0]

def encrypt(source, dest, public_key, fingerprint, tmp):
    fingerprint = fingerprint.strip().upper()
    if not re.fullmatch(r"[0-9A-F]{40}|[0-9A-F]{64}", fingerprint):
        raise BackupError("Invalid recovery key fingerprint")
    home = tmp / "gpg"
    home.mkdir(mode=0o700)
    keypath = tmp / "recovery-public.asc"
    if "PRIVATE KEY" in public_key or "PUBLIC KEY BLOCK" not in public_key:
        raise BackupError("Only an armored public key may be configured")
    keypath.write_text(public_key)
    base = ["gpg","--homedir",str(home),"--batch","--no-tty"]
    command(base+["--import",str(keypath)],"Public key import",tmp)
    listing = command(base+["--with-colons","--fingerprint","--list-keys"],"Public key validation",tmp)
    if fingerprint_from_listing(listing) != fingerprint:
        raise BackupError("Recovery public key fingerprint mismatch")
    secret = command(base+["--with-colons","--list-secret-keys"],"Private-key absence check",tmp)
    if any(line.startswith(b"sec:") for line in secret.splitlines()):
        raise BackupError("Private key must not be present in backup runner")
    command(base+["--trust-model","always","--cipher-algo","AES256","--compress-algo","zlib","--recipient",fingerprint,"--output",str(dest),"--encrypt",str(source)],"Database encryption",tmp)
    if not dest.is_file() or dest.stat().st_size == 0:
        raise BackupError("Encrypted export empty")

def file_hash(path):
    h = hashlib.sha256()
    with path.open("rb") as f:
        for chunk in iter(lambda:f.read(1024*1024), b""):
            h.update(chunk)
    return h.hexdigest()

def upload(token, folder, path):
    size = path.stat().st_size
    auth = {"Authorization":"Bearer "+token}
    metadata = {"name":path.name,"mimeType":"application/octet-stream","parents":[folder]}
    _, headers, _ = request("Drive upload initiation","https://www.googleapis.com/upload/drive/v3/files?uploadType=resumable&fields=id","POST",
        {**auth,"Content-Type":"application/json","X-Upload-Content-Type":"application/octet-stream","X-Upload-Content-Length":str(size)},json.dumps(metadata).encode())
    session = headers.get("Location","")
    parsed = urllib.parse.urlparse(session)
    if parsed.scheme != "https" or not (parsed.hostname == "googleapis.com" or (parsed.hostname or "").endswith(".googleapis.com")) or parsed.username or parsed.password:
        raise BackupError("Invalid Google upload session host")
    offset = 0
    with path.open("rb") as file:
        while offset < size:
            file.seek(offset)
            chunk = file.read(8*1024*1024)
            status, result_headers, body = request("Drive encrypted upload",session,"PUT",
                {**auth,"Content-Type":"application/octet-stream","Content-Length":str(len(chunk)),"Content-Range":f"bytes {offset}-{offset+len(chunk)-1}/{size}"},chunk,allow308=True)
            if status in (200,201):
                if offset+len(chunk) != size:
                    raise BackupError("Drive upload completed prematurely")
                ident = json.loads(body).get("id")
                if not ident:
                    raise BackupError("No uploaded file identifier returned")
                return ident
            match = re.fullmatch(r"bytes=0-(\d+)",result_headers.get("Range",""))
            if status != 308 or not match:
                raise BackupError("Could not verify upload progress")
            next_offset = int(match.group(1))+1
            if not offset < next_offset <= offset+len(chunk) or next_offset >= size:
                raise BackupError("Invalid upload progress")
            offset = next_offset
    raise BackupError("Drive upload completion not verified")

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

def main():
    root = pathlib.Path.cwd()
    required = ("CTI_BACKUP_DRIVE_OAUTH","CTI_BACKUP_DRIVE_FOLDER_ID","CTI_BACKUP_GPG_PUBLIC_KEY","CTI_BACKUP_GPG_FINGERPRINT","CLOUDFLARE_ACCOUNT_ID","CLOUDFLARE_API_TOKEN")
    if not all(os.environ.get(k) for k in required):
        raise BackupError("Required backup configuration is missing; no export performed")
    folder = os.environ["CTI_BACKUP_DRIVE_FOLDER_ID"].strip()
    if not re.fullmatch(r"[A-Za-z0-9_-]+",folder):
        raise BackupError("Invalid Drive folder identifier")
    token = oauth_token(json.loads(os.environ["CTI_BACKUP_DRIVE_OAUTH"]))
    must_private(drive_meta(token,folder),folder,folder=True)
    with tempfile.TemporaryDirectory(prefix="cti-private-backup-") as directory:
        tmp = pathlib.Path(directory)
        os.chmod(tmp,0o700)
        # Validate the public encryption key before touching production.
        probe = tmp/"synthetic-probe.txt"; probe.write_text("CTI backup key validation, no production data")
        probe_cipher = tmp/"synthetic-probe.gpg"
        encrypt(probe,probe_cipher,os.environ["CTI_BACKUP_GPG_PUBLIC_KEY"],os.environ["CTI_BACKUP_GPG_FINGERPRINT"],tmp)
        import shutil
        shutil.rmtree(tmp/"gpg")
        dump = tmp/"backup.sql"
        export_production(tmp,dump,root)
        stamp = datetime.datetime.now(datetime.timezone.utc).strftime("%Y%m%dT%H%M%SZ")
        encrypted = tmp/("cti-d1-"+stamp+"-"+os.environ.get("GITHUB_RUN_ID","manual")+".sql.gpg")
        encrypt(dump,encrypted,os.environ["CTI_BACKUP_GPG_PUBLIC_KEY"],os.environ["CTI_BACKUP_GPG_FINGERPRINT"],tmp)
        dump.unlink()
        digest = file_hash(encrypted)
        size = encrypted.stat().st_size
        must_private(drive_meta(token,folder),folder,folder=True)
        ident = upload(token,folder,encrypted)
        uploaded = drive_meta(token,ident)
        must_private(uploaded,ident,parent=folder)
        if uploaded.get("name") != encrypted.name or uploaded.get("sha256Checksum") != digest or int(uploaded.get("size",-1)) != size:
            raise BackupError("Encrypted Drive upload checksum/size/name mismatch")
        print("PASS: encrypted D1 backup uploaded to verified owner-only Drive folder; SHA-256 and size match. No plaintext uploaded.")

if __name__ == "__main__":
    try:
        main()
    except BackupError as exc:
        print("BACKUP FAILED: "+str(exc),file=sys.stderr)
        sys.exit(1)
    except Exception as exc:
        print("BACKUP FAILED: "+type(exc).__name__+" (details withheld)",file=sys.stderr)
        sys.exit(1)
