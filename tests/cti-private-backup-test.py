"""No network or production data: exercise encryption, Git bundle and private guards."""
import importlib.util
import json
import pathlib
import subprocess
import tempfile
from unittest.mock import patch

base = pathlib.Path(__file__).resolve().parents[1]
spec = importlib.util.spec_from_file_location("backup",base/"scripts/cti-private-backup.py")
backup = importlib.util.module_from_spec(spec); spec.loader.exec_module(backup)
secret = "synthetic-test-only-not-a-real-secret-0987654321"
with tempfile.TemporaryDirectory() as d:
    tmp = pathlib.Path(d)
    p=tmp/"plain"; p.write_bytes(b"synthetic recovery test")
    cipher=tmp/"cipher.gpg"
    backup.encrypt_verified(p,cipher,secret,tmp)
    assert not p.exists() and cipher.stat().st_size and b"synthetic recovery test" not in cipher.read_bytes()
    try:
        p.write_text("test")
        backup.encrypt_verified(p,tmp/"weak.gpg","weak",tmp)
        raise AssertionError("weak password accepted")
    except backup.BackupError:
        assert p.exists()
    for private in (False,True):
        meta={"full_name":backup.DEST,"private":private,"visibility":"private" if private else "public","permissions":{"push":True}}
        with patch.object(backup,"gh",return_value=json.dumps(meta).encode()):
            try:
                backup.require_private(tmp)
                assert private
            except backup.BackupError:
                assert not private
    repo=tmp/"source"
    repo.mkdir()
    def git(*args):
        subprocess.run(["git",*args],cwd=repo,check=True,stdout=subprocess.PIPE,stderr=subprocess.PIPE)
    git("init","-b","main")
    git("config","user.email","synthetic@example.invalid")
    git("config","user.name","Synthetic Test")
    (repo/"example.txt").write_text("example")
    git("add","."); git("commit","-m","Synthetic source")
    git("branch","assets")
    git("tag","test-release")
    snapshot=tmp/"snapshot"; snapshot.mkdir()
    with patch.object(backup,"SOURCE",str(repo)),patch.object(backup,"release_info",return_value=None),patch.object(backup,"publish") as publish:
        tag=backup.site_snapshot(snapshot,secret)
        assert tag.startswith("site-") and publish.call_count==1
        assert (snapshot/"cti-website.tar.gpg").stat().st_size
    with patch.object(backup,"SOURCE",str(repo)),patch.object(backup,"release_info",return_value={"isDraft":False,"assets":[{"name":"cti-website.tar.gpg","size":10}]}),patch.object(backup,"publish") as publish:
        second=tmp/"second"; second.mkdir()
        assert backup.site_snapshot(second,secret)==tag
        assert not publish.called
print("PASS: synthetic encryption/recovery, private destination guard, complete Git bundle, unchanged snapshot reuse")
