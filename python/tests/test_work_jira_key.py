"""The optional `jira:` key on a work item. Mirrors test/work-jira-key.test.js."""
import sys, pathlib, unittest
sys.path.insert(0, str(pathlib.Path(__file__).resolve().parents[1]))
from designc import work

REQS = [{'id': 'R-1', 'elements': ['Api']}]


def repo(**o): return {'id': 'W-a', 'requirement': 'R-1', 'elements': ['Api'], 'done_when': [{'gate': 'true'}], **o}


def v(item, others=()): return work.validate(item, REQS, [], jira_keys=work.jira_held(list(others)))


class JiraKey(unittest.TestCase):
    def test_no_key_valid(self): self.assertEqual(v(repo()), [])

    def test_good_key_valid(self): self.assertEqual(v(repo(jira='ABC-123')), [])

    def test_bad_key(self):
        for bad in ('abc-1', 'ABC123', 'ABC-', 42, ['ABC-1']):
            self.assertTrue(any('not a Jira key' in m for m in v(repo(jira=bad))), bad)

    def test_duplicate_names_both(self):
        p = v(repo(jira='ABC-123'), [repo(id='W-b', jira='ABC-123')])
        self.assertTrue(any('W-a' in m and 'W-b' in m and 'one ticket per work item' in m for m in p), p)
        self.assertEqual(v(repo(jira='ABC-124'), [repo(id='W-b', jira='ABC-123')]), [])

    def test_target_jira_holds_key(self):
        t = {'id': 'W-t', 'target': {'jira': 'ABC-123'}, 'done_when': [{'checklist': 'x'}]}
        self.assertTrue(any('W-t' in m for m in v(repo(jira='ABC-123'), [t])))

    def test_target_with_jira_is_error(self):
        t = {'id': 'W-t', 'target': {'jira': 'ABC-123'}, 'jira': 'ABC-123', 'done_when': [{'checklist': 'x'}]}
        self.assertTrue(any('already the ticket' in m for m in v(t)))

    def test_report_flags_duplicates(self):
        r = work.report([repo(jira='ABC-1'), repo(id='W-b', jira='ABC-1')], REQS, [])
        self.assertTrue(all(any('one ticket' in m for m in row['problems']) for row in r['items']))


if __name__ == '__main__': unittest.main()


class BugGiven(unittest.TestCase):
    def test_given_accepted_and_typed(self):
        ok = repo(evidence=[{'bug': 'x', 'id': 'B1', 'given': 'on login'}])
        self.assertEqual(v(ok), [])
        bad = repo(evidence=[{'bug': 'x', 'id': 'B1', 'given': 5}])
        self.assertTrue(any('given must be text' in m for m in v(bad)))
