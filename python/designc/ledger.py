"""The Python ledger append path: validate against ledger_schema.json (generated from renderer/ledger.js),
stamp the designc_v1 envelope and append to the kind's stream file. One validated append path per runtime:
this module is the only code in python/ that writes ledger/*.jsonl."""
import json
import re
import os
import time
import uuid

with open(os.path.join(os.path.dirname(__file__), 'ledger_schema.json'), encoding='utf-8') as _f:
    SCHEMA = json.load(_f)

_TYPE_NAMES = {'boolean': 'a boolean', 'string': 'a string', 'array': 'an array', 'object': 'an object', 'number': 'a number', 'string|null': 'a string or null'}


_CAUSE_RE = re.compile(r'^(stalled|abandoned|parked|gate_failed:[a-z0-9_.-]+)$')
_REF_KINDS = {'outcome': ['ci', 'qa', 'parity', 'integration'], 'escape': ['jira']}


def _is_type(v, t):
    if t == 'null': return v is None
    if t == 'array': return isinstance(v, list)
    if t == 'boolean': return isinstance(v, bool)
    if t == 'string': return isinstance(v, str)
    if t == 'object': return isinstance(v, dict)
    if t == 'number': return _is_num(v)
    return False


_PROGRESS_STATES = {'ready': 'running', 'running': 'running', 'verifying': 'running', 'reviewing': 'running', 'blocked': 'blocked', 'passed': 'passed', 'failed': 'failed'}
_PROGRESS_COUNTS = ('turns', 'max_turns', 'verify_attempts', 'max_verify_attempts', 'review_rounds', 'max_review_rounds', 'open_findings')
_PROGRESS_KEYS = {'state', 'phase', 'started', *_PROGRESS_COUNTS}


def _is_num(v): return isinstance(v, (int, float)) and not isinstance(v, bool)


def _rule(rid, ev):
    """Conditional rules named in the schema; mirrored from RULES in renderer/ledger.js."""
    if rid == 'check_needs_subject':
        if 'decision' not in ev and 'criterion' not in ev and not ('element' in ev and 'property' in ev):
            return 'decision: required (or criterion, for an acceptance criterion)'
    elif rid == 'rel_shape':
        r = ev.get('rel')
        if 'rel' in ev and not (isinstance(r, dict) and isinstance(r.get('from'), str) and r['from'] and isinstance(r.get('to'), str) and r['to']): return 'rel: must be {from, to}'
    elif rid == 'fail_needs_evidence':
        if ev.get('outcome') == 'fail' and 'exit_code' not in ev and not ev.get('reason'):
            return "exit_code: required when outcome is 'fail' (or give reason)"
    elif rid == 'preview_rendered_shape':
        hexre = re.compile(r'^[0-9a-f]{64}$')
        if isinstance(ev.get('spec_hash'), str) and not hexre.match(ev['spec_hash']): return 'spec_hash: must be 64 hex characters'
        if isinstance(ev.get('files'), dict):
            for k, v in ev['files'].items():
                if not (isinstance(v, str) and hexre.match(v)): return f"files: '{k}' must map to 64 hex characters"
    elif rid == 'preview_approved_shape':
        hexre = re.compile(r'^[0-9a-f]{64}$')
        if isinstance(ev.get('spec'), str) and not hexre.match(ev['spec']): return 'spec: must be 64 hex characters'
        if isinstance(ev.get('files'), dict):
            for k, v in ev['files'].items():
                if not (isinstance(v, str) and hexre.match(v)): return f"files: '{k}' must map to 64 hex characters"
    elif rid == 'spec_bound_shape':
        if isinstance(ev.get('hash'), str) and not re.match(r'^[0-9a-f]{64}$', ev['hash']): return 'hash: must be 64 hex characters'
    elif rid == 'change_sent_shape':
        if 'merge_commit' in ev: return None
        if 'pr' not in ev: return 'pr: required (or merge_commit, on a row from before the registry PR)'
        if 'commit' not in ev: return 'commit: required with pr'
    elif rid == 'failures_shape':
        fs = ev.get('failures')
        if not isinstance(fs, list): return None
        if len(fs) > 50: return 'failures: at most 50 (the report holds the rest)'
        for i, f in enumerate(fs):
            if not (isinstance(f, dict) and _is_num(f.get('step')) and float(f['step']).is_integer() and not isinstance(f.get('step'), bool)
                    and isinstance(f.get('key'), str) and isinstance(f.get('kind'), str) and isinstance(f.get('msg'), str)):
                return f'failures[{i}]: must be {{step, key, kind, msg}}'
        if ev.get('outcome') == 'fail' and not fs: return "failures: name at least one when outcome is 'fail'"
    elif rid == 'journeys_shape':
        js = ev.get('journeys')
        if not isinstance(js, list): return None
        if not js: return 'journeys: name at least one journey'
        for i, j in enumerate(js):
            if not (isinstance(j, dict) and isinstance(j.get('journey'), str) and (isinstance(j.get('entry'), str) or ('entry' in j and j['entry'] is None))):
                return f'journeys[{i}]: must be {{journey, entry, outcome}}'
            if j.get('outcome') not in ('pass', 'fail', 'could_not_run'): return f'journeys[{i}].outcome: must be pass, fail or could_not_run'
            if 'failures' in j:
                fl = j['failures']
                if not isinstance(fl, list): return f'journeys[{i}].failures: must be a list'
                if len(fl) > 50: return f'journeys[{i}].failures: at most 50 (the report holds the rest)'
                for k, f in enumerate(fl):
                    st = f.get('step') if isinstance(f, dict) else None
                    if not (isinstance(f, dict) and _is_num(st) and not isinstance(st, bool) and float(st).is_integer() and st >= 0
                            and f.get('kind') in ('step', 'state', 'effect', 'ready') and isinstance(f.get('msg'), str)):
                        return f'journeys[{i}].failures[{k}]: must be {{step, kind, msg}}'
            if j['outcome'] == 'fail' and not (isinstance(j.get('failures'), list) and j['failures']):
                return f"journeys[{i}].failures: name at least one when the journey outcome is 'fail'"
        outs = [j['outcome'] for j in js]
        want = 'fail' if 'fail' in outs else 'could_not_run' if 'could_not_run' in outs else 'pass'
        if ev.get('outcome') != want:
            return f"outcome: must be '{want}' when " + {'fail': 'a journey failed', 'pass': 'every journey passed', 'could_not_run': 'a journey could not run and none failed'}[want]
    elif rid == 'budget_shape':
        for k in ('limit_tokens', 'spent_tokens'):
            if k in ev and not (_is_num(ev[k]) and float(ev[k]).is_integer() and ev[k] >= 0):
                return f'{k}: must be a whole number of at least 0'
        if 'status' in ev and ev['status'] != 'within':
            for k in ('limit_tokens', 'spent_tokens'):
                if k not in ev: return f"{k}: required when status is not 'within'"
    elif rid == 'usage_shape':
        if 'usage' not in ev: return None
        us = ev['usage']
        if not isinstance(us, list): return 'usage: must be a list of {model, turns, tokens_in, tokens_out}'
        for i, u in enumerate(us):
            at = f'usage[{i}]'
            if not isinstance(u, dict): return f'{at}: must be an object'
            if not isinstance(u.get('model'), str) or not u['model']: return f'{at}.model: must be a non-empty string'
            if 'tier' in u and not isinstance(u['tier'], str): return f'{at}.tier: must be a string'
            for k in ('turns', 'tokens_in', 'tokens_out'):
                v = u.get(k)
                if not (_is_num(v) and float(v).is_integer() and v >= 0): return f'{at}.{k}: must be a whole number of at least 0'
            if 'cost' in u and not _is_num(u['cost']): return f'{at}.cost: must be a number'
            for k in ('cache_read', 'cache_write'):
                v = u.get(k)
                if k in u and not (_is_num(v) and float(v).is_integer() and v >= 0): return f'{at}.{k}: must be a whole number of at least 0'
            if u.get('cache_read', 0) + u.get('cache_write', 0) > u['tokens_in']:
                return f'{at}: cache_read and cache_write are part of tokens_in, so together at most tokens_in'
    elif rid == 'by_role_shape':
        if 'by_role' not in ev: return None
        us = ev['by_role']
        if not isinstance(us, list): return 'by_role: must be a list of {role, turns, tokens_in, tokens_out}'
        for i, u in enumerate(us):
            at = f'by_role[{i}]'
            if not isinstance(u, dict): return f'{at}: must be an object'
            if not isinstance(u.get('role'), str) or not u['role']: return f'{at}.role: must be a non-empty string'
            for k in ('turns', 'tokens_in', 'tokens_out'):
                v = u.get(k)
                if not (_is_num(v) and float(v).is_integer() and v >= 0): return f'{at}.{k}: must be a whole number of at least 0'
            if 'cold' in u:
                c = u['cold']
                if not (_is_num(c) and float(c).is_integer() and c >= 0): return f'{at}.cold: must be a whole number of at least 0'
                if c > u['turns']: return f'{at}.cold: cannot be more than turns'
    elif rid == 'suite_run_shape':
        t = ev.get('trials')
        if 'trials' in ev and not (_is_num(t) and float(t).is_integer() and t >= 1): return 'trials: must be a whole number of at least 1'
        tasks = ev.get('tasks')
        if not isinstance(tasks, dict): return None
        if not tasks: return 'tasks: must name at least one eval task'
        names = lambda v: isinstance(v, list) and all(isinstance(x, str) and x for x in v)
        for tid, task in tasks.items():
            if not isinstance(task, dict) or not isinstance(task.get('hash'), str) or not task['hash']: return f'tasks.{tid}: needs a hash'
            if not names(task.get('gates')) or not task['gates']: return f'tasks.{tid}: needs at least one gate grader'
            if 'gradients' in task and not names(task['gradients']): return f'tasks.{tid}: gradients must be a list of grader names'
    elif rid == 'checkpoint_shape':
        c = ev.get('checkpoint')
        if not isinstance(c, dict): return None
        if c.get('kind') not in ('unit', 'full_check', 'drift', 'replan'): return 'checkpoint.kind: must be one of unit|full_check|drift|replan'
        if 'unit' in c and (not isinstance(c['unit'], str) or not c['unit']): return 'checkpoint.unit: must be a non-empty string'
        if 'findings' in c and not isinstance(c['findings'], str): return 'checkpoint.findings: must be a string'
    elif rid == 'resume_shape':
        r = ev.get('resume')
        if not isinstance(r, dict): return None
        a = r.get('args')
        if not isinstance(a, list) or not a or not all(isinstance(x, str) for x in a): return 'resume.args: must be a non-empty list of strings'
    elif rid == 'ended_needs_reason':
        if 'status' in ev and ev['status'] != 'succeeded' and not ev.get('reason'): return "reason: required when status is not 'succeeded'"
    elif rid == 'cause_shape':
        if 'cause' not in ev: return None
        c = ev['cause']
        st = ev.get('outcome') if ev.get('kind') == 'trace' else ev.get('status')
        if not isinstance(c, str) or not _CAUSE_RE.fullmatch(c): return 'cause: must be stalled, abandoned, parked or gate_failed:<gate> (a-z, 0-9, _ . -)'
        if c in ('stalled', 'abandoned') and st != 'failed': return f'cause: {c} needs status failed'
        if c == 'parked' and st != 'blocked': return 'cause: parked needs status blocked'
        if c.startswith('gate_failed:') and st not in ('failed', 'blocked'): return 'cause: gate_failed needs status failed or blocked'
    elif rid == 'progress_shape':
        if 'progress' not in ev: return None
        p = ev['progress']
        if not isinstance(p, dict): return 'progress: must be an object'
        for k in p:
            if k not in _PROGRESS_KEYS: return f'progress.{k}: unknown field'
        if p.get('state') not in _PROGRESS_STATES: return 'progress.state: must be one of ' + '|'.join(_PROGRESS_STATES)
        if 'status' in ev and _PROGRESS_STATES[p['state']] != ev['status']: return f"progress.state: {p['state']} needs status {_PROGRESS_STATES[p['state']]}"
        if 'phase' in p and p['phase'] not in ('tests', 'implementing'): return 'progress.phase: must be tests or implementing'
        for k in _PROGRESS_COUNTS:
            if k in p and not (isinstance(p[k], int) and not isinstance(p[k], bool) and p[k] >= 0): return f'progress.{k}: must be a whole number of at least 0'
        if 'started' in p and not (_is_num(p['started']) and p['started'] >= 0 and p['started'] == p['started'] and p['started'] != float('inf')): return 'progress.started: must be a time in ms since the epoch'
    elif rid == 'trace_shape':
        if isinstance(ev.get('models'), list):
            for i, m in enumerate(ev['models']):
                if not isinstance(m, str) or not m: return f'models[{i}]: must be a non-empty string (a model id, else its tier)'
        if isinstance(ev.get('procedures'), list):
            for i, p in enumerate(ev['procedures']):
                if not isinstance(p, dict) or any(not isinstance(p.get(k), str) or not p[k] for k in ('id', 'version', 'hash')): return f'procedures[{i}]: must be {{id, version, hash}}'
        for k in ('tokens_in', 'tokens_out'):
            if k in ev and not (_is_num(ev[k]) and float(ev[k]).is_integer() and ev[k] >= 0): return f'{k}: must be a whole number of at least 0'
    elif rid == 'landing_key':
        if ('requirement' in ev) == ('item' in ev): return 'landing_approved names its layer: requirement or item, exactly one'
    elif rid == 'ref_shape':
        if 'ref' not in ev: return None
        kinds = _REF_KINDS.get(ev.get('kind'), [])
        r = ev['ref']
        if not (isinstance(r, dict) and r.get('kind') in kinds and isinstance(r.get('id'), str) and r['id']): return f"ref: must be {{kind: {'|'.join(kinds)}, id}}"
    elif rid == 'fail_needs_note':
        if ev.get('verdict') == 'fail' and isinstance(ev.get('note'), str) and not ev['note'].strip():
            return "note: say what went wrong when verdict is 'fail'"
    elif rid == 'aborted_needs_reason':
        if ev.get('outcome') == 'aborted' and not ev.get('reason'): return "reason: required when outcome is 'aborted'"
    elif rid == 'caught_by_member':
        v = ev.get('caught_by')
        if 'caught_by' in ev and v is not None and v not in SCHEMA['caught_by']:
            return f"caught_by: must be null or one of {'|'.join(SCHEMA['caught_by'])}"
    elif rid == 'bucket_member':
        v = ev.get('bucket')
        if 'bucket' in ev and v is not None and v not in SCHEMA['escape_buckets']:
            return f"bucket: must be null or one of {'|'.join(SCHEMA['escape_buckets'])}"
    elif rid == 'verdict_shape':
        ct, ts = ev.get('change_ts'), ev.get('ts')
        if _is_num(ct) and _is_num(ts) and ct > ts: return 'change_ts: must not be later than ts'
        if 'round' in ev and ev.get('stage') != 'review': return "round: allowed only when stage is 'review'"
        if 'round' in ev and not (_is_num(ev['round']) and float(ev['round']).is_integer() and ev['round'] >= 1): return 'round: must be a whole number of at least 1'
        if isinstance(ev.get('failures'), list):
            for i, f in enumerate(ev['failures']):
                if not isinstance(f, dict): return f'failures[{i}]: must be an object'
                for k, v in f.items():
                    if k not in ('state', 'kind', 'placement', 'criterion'): return f"failures[{i}]: only state, kind, placement and criterion are allowed (got '{k}')"
                    if not isinstance(v, str): return f'failures[{i}].{k}: must be a string'
    elif rid == 'origin_member':
        v = ev.get('origin')
        if 'origin' in ev and v is not None and v not in SCHEMA['origins']:
            return f"origin: must be null or one of {'|'.join(SCHEMA['origins'])}"
    return None


def validate(ev):
    """Same errors, in the same order, as Ledger.validate in renderer/ledger.js."""
    if not isinstance(ev, dict): return ['event must be an object']
    kind = ev.get('kind')
    spec = SCHEMA['kinds'].get(kind) if isinstance(kind, str) else None
    if not spec: return [f"kind: unknown kind '{kind}'"]
    errors = []
    if not isinstance(ev.get('by'), str) or not ev['by']: errors.append('by: required string')
    if 'schema_version' in ev and ev['schema_version'] != SCHEMA['schema_version']:
        errors.append(f"schema_version: must be {SCHEMA['schema_version']}, got {ev['schema_version']}")
    if 'envelope_version' in ev: errors.append('envelope_version: not allowed on a designc kind')
    if ev.get('ts') is not None and not _is_num(ev['ts']): errors.append('ts: must be a number (epoch ms)')
    for k in ev:
        if k.startswith('_'): errors.append(f"{k}: '_'-prefixed keys are reserved")
    if 'payload' in ev and not isinstance(ev['payload'], dict): errors.append('payload: must be an object')
    known = {'schema_version', 'event_id', 'ts', 'kind', 'by', *SCHEMA['envelope_optional'], *spec['required'], *spec['optional']}
    for k in ev:
        if k not in known and not k.startswith('_'): errors.append(f"{k}: unknown field for kind '{kind}' (put extra data under payload)")
    for r in spec['required']:
        if r not in ev: errors.append(f'{kind}.{r}: required')
    for f, vals in spec['enums'].items():
        if f in ev and ev[f] not in vals: errors.append(f"{kind}.{f}: must be one of {'|'.join(vals)}")
    for f, t in spec['types'].items():
        if f in ev and not any(_is_type(ev[f], x) for x in t.split('|')): errors.append(f'{kind}.{f}: must be {_TYPE_NAMES.get(t, t)}')
    for rid in spec['rules']:
        msg = _rule(rid, ev)
        if msg: errors.append(f'{kind}.{msg}')
    return errors


def append_event(root, event, now=None, new_id=None):
    """Validate, stamp and append. Returns {'ok': True, 'event': stamped} or {'ok': False, 'errors': [...]};
    writes nothing when invalid."""
    errors = validate(event)
    if errors: return {'ok': False, 'errors': errors}
    stamped = {**event, 'schema_version': SCHEMA['schema_version'],
               'event_id': event.get('event_id') or (new_id or (lambda: str(uuid.uuid4())))(),
               'ts': event['ts'] if event.get('ts') is not None else int((now or time.time)() * 1000)}
    path = os.path.join(root, 'ledger', SCHEMA['kinds'][event['kind']]['stream'])
    os.makedirs(os.path.dirname(path), exist_ok=True)
    with open(path, 'a', encoding='utf-8') as f: f.write(json.dumps(stamped, ensure_ascii=False, separators=(',', ':')) + '\n')
    return {'ok': True, 'event': stamped}

