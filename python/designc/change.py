"""Changes: the Python mirror of renderer/change.js (read, validate, units_of). A change is a git branch of the registry
(change/<id>) with one record, changes/<id>.yaml, holding work units in build order. Same sentences as the JS module;
test/data/change-cases.json holds the cases both run."""
import re

ID = re.compile(r'[a-z0-9][a-z0-9-]*')
STATUSES = ('open', 'sent')
KINDS = ('requirement', 'item')


def _str(v):
    """String(v).trim() as JavaScript writes it, for the values YAML gives."""
    if v is None: return ''
    if isinstance(v, bool): return ('true' if v else 'false')
    if isinstance(v, float) and v.is_integer(): return str(int(v))
    return str(v).strip()


def _list(v): return v if isinstance(v, list) else []


def _read_unit(u):
    if not isinstance(u, dict): return {'kind': None, 'id': ''}
    named = [k for k in KINDS if u.get(k) is not None and _str(u[k]) != '']
    present = [k for k in KINDS if u.get(k) is not None]
    if len(named) == 1 and len(present) == 1: return {'kind': named[0], 'id': _str(u[named[0]])}
    return {'kind': None, 'id': ''}


def read(rec):
    """The record as the rest of the code uses it. Lenient: validate reports a defect, this never raises."""
    r = rec if isinstance(rec, dict) else {}
    return {'id': _str(r.get('id')), 'base': _str(r.get('base')), 'status': _str(r.get('status')), 'handover': _str(r.get('handover')),
            'units': [_read_unit(u) for u in _list(r.get('units'))]}


def units_of(rec):
    """The units that are well formed, in build order: [{kind, id}]."""
    return [u for u in read(rec)['units'] if u['kind']]


def holder_of(unit, records, except_id=None):
    """The open change, among records, that holds the unit, or None."""
    for o in (read(x) for x in _list(records)):
        if o['status'] != 'open' or o['id'] == except_id: continue
        if any(u['kind'] == unit['kind'] and u['id'] == unit['id'] for u in o['units']): return o['id']
    return None


def validate(rec, ctx=None):
    """What is wrong with this change record. Plain sentences, identical to Change.validate in change.js.
    ctx: {requirements: [ids], items: [ids], others: [records of the other changes]}; an existence check runs only for the id lists given."""
    ctx = ctx or {}
    if not isinstance(rec, dict): return ['The change record is not a mapping.']
    out, r = [], read(rec)
    tag = r['id'] or '(no id)'
    if not r['id']: out.append('The change has no id.')
    elif not ID.fullmatch(r['id']): out.append(f'Change {tag}: the id must be lowercase letters, digits and hyphens, starting with a letter or digit.')
    if not r['base']: out.append(f'Change {tag}: name the base branch it was started from.')
    if r['status'] not in STATUSES: out.append(f'Change {tag}: status must be open or sent, not "{r["status"]}".')
    if r['status'] == 'sent' and not r['handover']: out.append(f'Change {tag}: status is sent but there is no handover. Name the handover it was sent as.')
    if rec.get('units') is not None and not isinstance(rec.get('units'), list):
        out.append(f'Change {tag}: units must be a list.')
        return out
    known = {'requirement': [_str(x) for x in ctx['requirements']] if isinstance(ctx.get('requirements'), list) else None,
             'item': [_str(x) for x in ctx['items']] if isinstance(ctx.get('items'), list) else None}
    seen = set()
    for i, u in enumerate(r['units']):
        if not u['kind']:
            out.append(f'Change {tag}: unit {i + 1} must name exactly one of requirement or item.')
            continue
        text = f"{u['kind']} {u['id']}"
        if known[u['kind']] is not None and u['id'] not in known[u['kind']]: out.append(f'Change {tag}: {text} does not exist.')
        key = f"{u['kind']}:{u['id']}"
        if key in seen:
            out.append(f'Change {tag}: {text} is listed twice.')
            continue
        seen.add(key)
        if r['status'] == 'open':
            h = holder_of(u, ctx.get('others'), r['id'])
            if h: out.append(f'Change {tag}: {text} is already in the open change {h}.')
    return out
