"""Changes: runs the same cases as test/change.test.js (test/data/change-cases.json), so the two validators cannot drift."""
import sys, json, pathlib, unittest
sys.path.insert(0, str(pathlib.Path(__file__).resolve().parents[1]))
from designc import change

DATA = json.loads((pathlib.Path(__file__).resolve().parents[2] / 'test' / 'data' / 'change-cases.json').read_text(encoding='utf-8'))


class ChangeCases(unittest.TestCase):
    def test_every_case_matches_the_shared_file(self):
        for c in DATA['cases']:
            with self.subTest(c['name']):
                ctx = {**DATA['ctx'], **c.get('ctx', {})}
                self.assertEqual(change.validate(c['record'], ctx), c['problems'])
                self.assertEqual(change.units_of(c['record']), c['units'])

    def test_holder_of(self):
        others = [{'id': 'b', 'status': 'open', 'units': [{'item': 'wi-x'}]}, {'id': 'c', 'status': 'sent', 'handover': 'h', 'units': [{'item': 'wi-y'}]}]
        self.assertEqual(change.holder_of({'kind': 'item', 'id': 'wi-x'}, others), 'b')
        self.assertIsNone(change.holder_of({'kind': 'item', 'id': 'wi-x'}, others, 'b'))
        self.assertIsNone(change.holder_of({'kind': 'item', 'id': 'wi-y'}, others))


if __name__ == '__main__': unittest.main()
