"""The tombstone a Remove leaves for a bug line: { id, removed: true }. Mirrors renderer/work.js validate.
A unittest.TestCase so it runs under pytest and, where pytest is absent (the selfcheck image), under unittest."""
import sys, pathlib, unittest
sys.path.insert(0, str(pathlib.Path(__file__).resolve().parents[1]))
from designc import work

REQS = [{'id': 'R-1', 'elements': ['Api']}]


def item(evidence):
    return {'id': 'W-x', 'title': 'T', 'kind': 'bug', 'requirement': 'R-1', 'elements': ['Api'], 'done_when': [{'gate': 'true'}], 'evidence': evidence}


def problems(evidence): return work.validate(item(evidence), REQS, {'W-x'})


class RemovedLineTombstone(unittest.TestCase):
    def test_removed_line_is_accepted(self):
        self.assertEqual(problems([{'bug': 'A', 'id': 'B1'}, {'id': 'B2', 'removed': True}]), [])

    def test_removed_line_must_be_exactly_id_and_true(self):
        for ev in ([{'id': 'B2', 'removed': True, 'bug': 'x'}], [{'id': 'B2', 'removed': False}], [{'id': 'B 2', 'removed': True}]):
            self.assertTrue(any('removed line' in m for m in problems(ev)), ev)


if __name__ == '__main__':
    unittest.main()
