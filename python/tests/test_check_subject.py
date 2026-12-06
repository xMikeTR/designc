"""check_needs_subject in the gate's ledger reader: decision | criterion | element+property. Mirrors renderer/ledger.js."""
import sys, pathlib, unittest
sys.path.insert(0, str(pathlib.Path(__file__).resolve().parents[1]))
from designc import registry

BASE = {'schema_version': 1, 'event_id': 'e1', 'ts': 1, 'kind': 'check', 'by': 't', 'check': 'c', 'outcome': 'pass', 'source': 'local'}


def kept(**extra): return registry._valid({**BASE, **extra})


class CheckSubject(unittest.TestCase):
    def test_decision_check_kept(self): self.assertTrue(kept(decision='D-1'))
    def test_criterion_check_kept(self): self.assertTrue(kept(criterion='AC-1', p_hash='h'))
    def test_element_property_check_kept(self): self.assertTrue(kept(element='Api', property='idempotent', proof='model', commit='abc'))
    def test_no_subject_dropped(self): self.assertFalse(kept())
    def test_element_without_property_dropped(self): self.assertFalse(kept(element='Api'))
    def test_bad_proof_dropped(self): self.assertFalse(kept(decision='D-1', proof='guess'))


if __name__ == '__main__':
    unittest.main()
