"""change_sent and the handover event's change/units (C5): the same cases as test/handover-manifest.test.js, so ledger.py and ledger.js cannot drift."""
import sys, json, pathlib, unittest
sys.path.insert(0, str(pathlib.Path(__file__).resolve().parents[1]))
from designc import ledger

DATA = json.loads((pathlib.Path(__file__).resolve().parents[2] / 'test' / 'data' / 'change-sent-cases.json').read_text(encoding='utf-8'))


class ChangeSentCases(unittest.TestCase):
    def test_every_case_matches_the_shared_file(self):
        for c in DATA['cases']:
            with self.subTest(c['name']):
                self.assertEqual(ledger.validate(c['event']), c['errors'])

    def test_change_sent_goes_to_designc_stream(self):
        self.assertEqual(ledger.SCHEMA['kinds']['change_sent']['stream'], 'designc.jsonl')
