import json
import shutil
import subprocess
import tempfile
import unittest
from pathlib import Path
from prepare_video import draft_segments, prepare, digest


def segment(start, end, text='Texto ficticio de la clase de prueba, sin contenido comercial.'):
    return dict(start=start, end=end, text=text)


class DraftTests(unittest.TestCase):
    def test_membership_and_review_required(self):
        for level in (1, 2, 3):
            result = draft_segments([segment(0.4, 2.1)], 'Clase ficticia', level)
            self.assertEqual(result[0]['level'], level)
            self.assertIs(result[0]['approved'], False)
            self.assertEqual((result[0]['startSeconds'], result[0]['endSeconds']), (0, 3))

    def test_timestamp_order(self):
        for items in ([segment(0,1),segment(4,5),segment(2,3)],
                      [segment(0,4),segment(1,2)], [segment(-1,1)],
                      [segment(2,1)], [segment(float('nan'),1)]):
            with self.subTest(items=items), self.assertRaises(ValueError):
                draft_segments(items, 'Prueba', 1)

    def test_invalid_levels_and_empty(self):
        for level in (0, 4, True, '1'):
            with self.assertRaises(ValueError):
                draft_segments([segment(0,1)], 'Prueba', level)
        for items in ([], [segment(0,1,'   ')], {}, ['invalid']):
            with self.assertRaises(ValueError):
                draft_segments(items, 'Prueba', 1)

    def test_chunk_boundaries(self):
        result = draft_segments([segment(0,10,'a'*700),segment(12,20,'b'*700),segment(90,100)], 'Prueba', 2)
        self.assertEqual(len(result), 3)
        self.assertEqual([x['startSeconds'] for x in result], [0,12,90])
        self.assertTrue(all(not x['approved'] for x in result))


@unittest.skipUnless(shutil.which('ffmpeg') and shutil.which('ffprobe'), 'FFmpeg required')
class VideoTests(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.tmp = tempfile.TemporaryDirectory()
        cls.root = Path(cls.tmp.name)
        cls.video = cls.root / 'fixture.mp4'
        subprocess.run(['ffmpeg','-nostdin','-v','error','-f','lavfi','-i','color=c=blue:s=320x180:r=10:d=11','-f','lavfi','-i','sine=frequency=440:duration=11','-c:v','mpeg4','-c:a','aac','-shortest',str(cls.video)],check=True,timeout=60)

    @classmethod
    def tearDownClass(cls):
        cls.tmp.cleanup()

    def test_real_media_and_manifest(self):
        transcript = self.root / 'valid.json'
        transcript.write_text(json.dumps([segment(0,3),segment(6,9)]),encoding='utf8')
        out = self.root / 'valid'
        m = prepare(self.video,out,'Prueba ALFA',1,transcript=transcript,frame_interval=5)
        self.assertEqual(m['status'],'review_required')
        self.assertEqual(m['transcriptSource'],'provided')
        self.assertEqual(m['sourceSha256'],digest(self.video))
        self.assertEqual(m['frameSeconds'],[0,5,10])
        self.assertTrue(all((out/'frames'/f'{s:06d}.jpg').stat().st_size > 0 for s in m['frameSeconds']))
        self.assertFalse((out/'audio.wav').exists())
        drafts = json.loads((out/'draft.json').read_text())
        self.assertTrue(all(x['approved'] is False for x in drafts))
        with self.assertRaises(ValueError):
            prepare(self.video,out,'Prueba ALFA',1,transcript=transcript,frame_interval=5)

    def test_failure_cleans_temporary_files(self):
        transcript = self.root/'bad.json'
        transcript.write_text(json.dumps([segment(0,999)]),encoding='utf8')
        out=self.root/'bad'
        with self.assertRaises(ValueError):
            prepare(self.video,out,'Prueba',3,transcript=transcript,frame_interval=5)
        self.assertFalse(out.exists())
        self.assertFalse(list(self.root.glob('.trenoro-draft-*')))


if __name__ == '__main__':
    unittest.main()
