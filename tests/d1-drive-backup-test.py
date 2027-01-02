"""No real D1, Google account or production secrets are used."""
import importlib.util
import json
import pathlib
import subprocess
import tempfile
import unittest

spec = importlib.util.spec_from_file_location("backup", pathlib.Path(__file__).resolve().parents[1]/"scripts/d1-drive-backup.py")
backup = importlib.util.module_from_spec(spec); spec.loader.exec_module(backup)

class BackupTests(unittest.TestCase):
    def test_private_destination(self):
        valid={"id":"test-folder","ownedByMe":True,"shared":False,"trashed":False,"permissions":[{"type":"user","role":"owner"}],"mimeType":"application/vnd.google-apps.folder"}
        backup.must_private(valid,"test-folder",folder=True)
        for invalid in ({"shared":True},{"shared":None},{"ownedByMe":False},{"trashed":True},{"permissions":[]},{"permissions":[{"type":"user","role":"owner"},{"type":"anyone","role":"reader"}]},{"mimeType":"text/plain"},{"id":"wrong"}):
            with self.assertRaises(backup.BackupError):
                backup.must_private({**valid,**invalid},"test-folder",folder=True)
        backup.must_private({**valid,"parents":["test-parent"]},"test-folder",parent="test-parent")
        with self.assertRaises(backup.BackupError):
            backup.must_private({**valid,"parents":["wrong"]},"test-folder",parent="test-parent")

    def test_encrypt_only_and_recover(self):
        with tempfile.TemporaryDirectory() as td:
            tmp=pathlib.Path(td); owner=tmp/"owner";owner.mkdir(mode=0o700)
            base=["gpg","--homedir",str(owner),"--batch","--pinentry-mode","loopback","--passphrase",""]
            subprocess.run(base+["--quick-generate-key","CTI Synthetic Drill <test@example.invalid>","rsa2048","encrypt","1d"],check=True,stdout=subprocess.DEVNULL,stderr=subprocess.DEVNULL)
            fpr=backup.fingerprint_from_listing(subprocess.check_output(base+["--with-colons","--fingerprint","--list-keys"],stderr=subprocess.DEVNULL))
            pub=subprocess.check_output(base+["--armor","--export",fpr]).decode()
            src=tmp/"synthetic.sql"; src.write_bytes(b"CREATE TABLE synthetic (id INTEGER PRIMARY KEY);")
            out=tmp/"synthetic.sql.gpg"; runner=tmp/"runner";runner.mkdir(mode=0o700)
            backup.encrypt(src,out,pub,fpr,runner)
            self.assertNotEqual(out.read_bytes(),src.read_bytes())
            plain=subprocess.check_output(base+["--decrypt",str(out)],stderr=subprocess.DEVNULL)
            self.assertEqual(plain,src.read_bytes())
            wrong=tmp/"wrong";wrong.mkdir(mode=0o700)
            with self.assertRaises(backup.BackupError):
                backup.encrypt(src,tmp/"wrong.gpg",pub,"0"*40,wrong)
            self.assertFalse((tmp/"wrong.gpg").exists())

    def test_upload_mock(self):
        original=backup.request
        calls=[]
        def mock(label,url,method="GET",headers=None,payload=None,allow308=False):
            calls.append((label,method,headers,payload))
            if method=="POST":
                return 200,{"Location":"https://www.googleapis.com/upload/drive/v3/files?session=mock"},b""
            self.assertEqual(headers["Content-Range"],"bytes 0-3/4")
            self.assertEqual(payload,b"test")
            return 200,{},b'{"id":"mock-upload"}'
        try:
            backup.request=mock
            with tempfile.TemporaryDirectory() as td:
                p=pathlib.Path(td)/"mock.gpg";p.write_bytes(b"test")
                self.assertEqual(backup.upload("mock-token","mock-folder",p),"mock-upload")
            self.assertEqual(json.loads(calls[0][3])["parents"],["mock-folder"])
        finally:
            backup.request=original

if __name__=="__main__":
    unittest.main()
