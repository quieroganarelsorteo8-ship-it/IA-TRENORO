import hashlib
import json
import tempfile
import unittest
from pathlib import Path
from zipfile import ZipFile
from backup import backup, restore

class BackupTests(unittest.TestCase):
    def setUp(self):
        self.tmp=tempfile.TemporaryDirectory()
        self.root=Path(self.tmp.name)
        self.source=self.root/"drafts"
        self.lesson=self.source/("a"*64)
        self.lesson.mkdir(parents=True)
        (self.lesson/"draft.json").write_text('{"example":true}')
        (self.lesson/"review.json").write_text('{"approved":false}')
        (self.lesson/"secret.env").write_text("excluded")
        self.archive=self.root/"backup.zip"
        self.output=self.root/"restored"
    def tearDown(self):
        self.tmp.cleanup()
    def test_roundtrip_and_exclusion(self):
        backup(self.source,self.archive)
        restore(self.archive,self.output)
        for name in ("draft.json","review.json"):
            self.assertEqual((self.output/self.lesson.name/name).read_bytes(),(self.lesson/name).read_bytes())
        self.assertFalse((self.output/self.lesson.name/"secret.env").exists())
    def test_no_overwrite(self):
        backup(self.source,self.archive)
        before=self.archive.read_bytes()
        with self.assertRaises(ValueError):backup(self.source,self.archive)
        self.assertEqual(before,self.archive.read_bytes())
        self.output.mkdir()
        with self.assertRaises(ValueError):restore(self.archive,self.output)
    def test_corrupt_hash(self):
        name=self.lesson.name+"/draft.json"
        with ZipFile(self.archive,"w") as z:
            z.writestr(name,"changed")
            z.writestr("backup.json",json.dumps({"version":1,"files":{name:"0"*64}}))
        with self.assertRaises(ValueError):restore(self.archive,self.output)
        self.assertFalse(self.output.exists())
    def test_path_traversal(self):
        name="../escape.json"; data=b"bad"
        with ZipFile(self.archive,"w") as z:
            z.writestr(name,data)
            z.writestr("backup.json",json.dumps({"version":1,"files":{name:hashlib.sha256(data).hexdigest()}}))
        with self.assertRaises(ValueError):restore(self.archive,self.output)
        self.assertFalse((self.root/"escape.json").exists())
        self.assertFalse(self.output.exists())
if __name__=="__main__":unittest.main()
