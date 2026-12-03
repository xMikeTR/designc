"""The tombstone a Remove leaves for a bug line: { id, removed: true }. Mirrors renderer/work.js validate."""
import sys, pathlib
sys.path.insert(0, str(pathlib.Path(__file__).resolve().parents[1]))
from designc import work

REQS = [{'id': 'R-1', 'elements': ['Api']}]


def item(evidence):
    return {'id': 'W-x', 'title': 'T', 'kind': 'bug', 'requirement': 'R-1', 'elements': ['Api'], 'done_when': [{'gate': 'true'}], 'evidence': evidence}


def problems(evidence): return work.validate(item(evidence), REQS, {'W-x'})


def test_removed_line_is_accepted():
    assert problems([{'bug': 'A', 'id': 'B1'}, {'id': 'B2', 'removed': True}]) == []


def test_removed_line_must_be_exactly_id_and_true():
    assert any('removed line' in m for m in problems([{'id': 'B2', 'removed': True, 'bug': 'x'}]))
    assert any('removed line' in m for m in problems([{'id': 'B2', 'removed': False}]))
    assert any('removed line' in m for m in problems([{'id': 'B 2', 'removed': True}]))
