import unittest
import tempfile
from pathlib import Path
from unittest.mock import patch
from review import load_review,save_review,edit_decision,approved_payload

class ReviewTests(unittest.TestCase):
    def setUp(self):
        self.tmp=tempfile.TemporaryDirectory()
        self.folder=Path(self.tmp.name)
        self.rows=[dict(text='Texto ficticio de prueba suficientemente largo.',lesson='ALFA',level=2,startSeconds=0,approved=False),dict(text='Otro fragmento de prueba para el laboratorio.',lesson='ALFA',level=2,startSeconds=10,approved=False)]
    def tearDown(self):
        self.tmp.cleanup()
    def test_persistence(self):
        d=load_review(self.folder,self.rows)
        d[0].update(text='Texto corregido que contiene una explicación ficticia.',state='approved')
        d[1]['state']='rejected'
        save_review(self.folder,self.rows,d)
        self.assertEqual(load_review(self.folder,self.rows),d)
        payload=approved_payload(self.rows,d)
        self.assertEqual(len(payload),1)
        self.assertEqual(payload[0]['level'],2)
        self.assertIs(payload[0]['approved'],True)
    def test_edit_invalidates(self):
        d=load_review(self.folder,self.rows)
        d[0]['state']='approved';d[1]['state']='rejected'
        edit_decision(d[0],d[0]['text']+' Cambio.')
        save_review(self.folder,self.rows,d)
        self.assertEqual(load_review(self.folder,self.rows)[0]['state'],'pending')
        with self.assertRaises(ValueError):approved_payload(self.rows,d)
    def test_wrong_draft(self):
        save_review(self.folder,self.rows,load_review(self.folder,self.rows))
        self.rows[0]['level']=1
        with self.assertRaises(ValueError):load_review(self.folder,self.rows)
    def test_failed_write_preserves_previous(self):
        d=load_review(self.folder,self.rows);save_review(self.folder,self.rows,d)
        old=(self.folder/'review.json').read_bytes()
        d[0]['state']='approved'
        with patch('review.os.replace',side_effect=OSError('simulated failure')):
            with self.assertRaises(OSError):save_review(self.folder,self.rows,d)
        self.assertEqual((self.folder/'review.json').read_bytes(),old)
        self.assertFalse(list(self.folder.glob('.review-*')))
    def test_reject_empty_or_short(self):
        d=load_review(self.folder,self.rows)
        for item in d:item['state']='rejected'
        with self.assertRaises(ValueError):approved_payload(self.rows,d)
        d[0].update(state='approved',text='corto')
        with self.assertRaises(ValueError):approved_payload(self.rows,d)
    def test_invalid_state(self):
        d=load_review(self.folder,self.rows);d[0]['state']='unknown'
        with self.assertRaises(ValueError):save_review(self.folder,self.rows,d)

if __name__=='__main__':unittest.main()
