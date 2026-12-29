#!/usr/bin/env python3
"""Save Jira issues as .md files designc can import.

    JIRA_TOKEN=... python3 scripts/fetch-jira.py <base-url> <output-folder> [<issue-key>...] [--jql "<query>"] [--max N]
    JIRA_TOKEN=... python3 scripts/fetch-jira.py <base-url> --discover [--jql "<query>"] [--max N]

<base-url> is the Jira Cloud site root (https://example.atlassian.net). Each issue
named, and each issue the JQL query finds (at most --max, default 500), is read from
/rest/api/3/issue/<key>?fields=summary,description,updated,issuetype,labels,components,assignee,priority and written as
`<KEY>.md` with front matter id (the key), title (the summary), source (the browse url), version (the `updated` time)
and `jira:` (one line of JSON: type, labels, components, priority; the assignee is never written), then the description, which the v3
API returns as Atlassian Document Format and is written as plain markdown-style text (headings, lists, code, links). Image
attachments (png, jpeg, gif, webp; at most 20 an issue and 5 MB each, only from the base url's host) are saved in
`<KEY>.assets/`, where designc's import finds them, and listed under "## Images"; `--no-images` skips them. The query
uses /rest/api/3/search/jql. Auth comes from the environment, never an argument: a personal access token in JIRA_TOKEN (Bearer), or, when
JIRA_USER is also set, that user and the token as basic auth (Cloud API token). `--token-env` and `--user-env` name
other variables. `--discover` lists the labels, components and issue types in use (with counts) among the issues the
query finds, so a jira-mapping.yaml can be written; it saves nothing and prints no page text. Standard library only. Read-only: the script only issues GET requests. Issue text is never printed:
the report is counts and reasons only, so it is safe to paste back from a work machine. Contract:
docs/requirement-import.md.
"""
import base64
import json
import os
import re
import sys
import urllib.error
import urllib.parse
import urllib.request

PAGE = 100

IMAGE_EXT = re.compile(r'\.(png|jpe?g|gif|webp)$', re.I)
IMAGE_MAX = 5 * 1024 * 1024
IMAGES_PER_PAGE = 20


def safe_image_name(name):
    """A plain file name designc's importer accepts (paths.js ASSET_NAME), or None for anything that is not an image."""
    base = re.sub(r'[^A-Za-z0-9._ -]', '_', os.path.basename(str(name or '')).strip())[:128].lstrip('._ -')
    return base if base and IMAGE_EXT.search(base) else None


def _origin(url):
    u = urllib.parse.urlparse(url)
    return (u.scheme, u.hostname, u.port or {'http': 80, 'https': 443}.get(u.scheme))


def same_origin(url, base):
    return _origin(url) == _origin(base)


class _Redirects(urllib.request.HTTPRedirectHandler):
    """Follows redirects, but the credentials only ever travel to the base url's origin: a redirect to any other scheme, host
    or port is followed without the Authorization header (and any cookie), never with it."""
    def __init__(self, base):
        self.base = base

    def redirect_request(self, req, fp, code, msg, headers, newurl):
        new = super().redirect_request(req, fp, code, msg, headers, newurl)
        if new is not None and not same_origin(newurl, self.base):
            for h in ('Authorization', 'Cookie', 'Proxy-authorization'):
                for d in (new.headers, new.unredirected_hdrs):
                    for k in [k for k in d if k.lower() == h.lower()]:
                        del d[k]
        return new


def save_image(fetcher, url, folder, name, taken):
    """Downloads one image into folder (created on first use) as name, never over IMAGE_MAX and never from another host
    than the base url (the token is only ever sent there). Returns the name written; raises RuntimeError with a reason."""
    if not same_origin(url, fetcher.base):
        raise RuntimeError('on another host than the base url, so the token is not sent there')
    stem, dot, ext = name.rpartition('.')
    final, n = name, 2
    while final.lower() in taken:
        final, n = f'{stem}-{n}.{ext}', n + 1
    data = fetcher.get_bytes(url)
    os.makedirs(folder, exist_ok=True)
    with open(os.path.join(folder, final), 'wb') as fh:
        fh.write(data)
    taken.add(final.lower())
    return final
KEY = re.compile(r'[A-Z][A-Z0-9_]{0,30}-\d{1,10}')


class HttpError(RuntimeError):
    def __init__(self, code):
        super().__init__(f'HTTP {code} (check the key or query, the base url and that the token may read it)')
        self.code = code


class Fetcher:
    def __init__(self, base, headers):
        self.base = base.rstrip('/')
        self.headers = headers
        self.opener = urllib.request.build_opener(_Redirects(self.base))

    def get(self, path, params):
        url = self.base + path + '?' + urllib.parse.urlencode(params)
        req = urllib.request.Request(url, headers=self.headers, method='GET')
        try:
            with self.opener.open(req, timeout=60) as r:
                return json.loads(r.read().decode('utf-8'))
        except urllib.error.HTTPError as e:
            raise HttpError(e.code)
        except urllib.error.URLError as e:
            raise RuntimeError(f'could not connect: {e.reason}')
        except ValueError:
            raise RuntimeError('the response was not JSON (is the base url the site root?)')

    def get_bytes(self, url):
        headers = {k: v for k, v in self.headers.items() if k != 'Accept'}
        req = urllib.request.Request(url, headers=headers, method='GET')
        try:
            with self.opener.open(req, timeout=60) as r:
                data = r.read(IMAGE_MAX + 1)
        except urllib.error.HTTPError as e:
            raise RuntimeError(f'HTTP {e.code}')
        except urllib.error.URLError as e:
            raise RuntimeError(f'could not connect: {e.reason}')
        if len(data) > IMAGE_MAX:
            raise RuntimeError(f'larger than {IMAGE_MAX // 1048576} MB')
        return data

    def issue(self, key):
        q = urllib.parse.quote(key, safe='')
        return self.get(f'/rest/api/3/issue/{q}', {'fields': 'summary,description,updated,issuetype,labels,components,assignee,priority,attachment'})

    def search(self, jql, limit, fields='summary'):
        """The issues (dicts with key and fields) the query finds, at most limit."""
        found, token = [], None
        while len(found) < limit:
            params = {'jql': jql, 'fields': fields, 'maxResults': PAGE}
            if token:
                params['nextPageToken'] = token
            r = self.get('/rest/api/3/search/jql', params)
            found += [x for x in (r.get('issues') or []) if 'key' in x]
            token = r.get('nextPageToken')
            if not token or r.get('isLast'):
                break
        return found[:limit]


def one_line(s):
    return re.sub(r'\s+', ' ', str(s or '')).strip()


def adf_text(node):
    """Atlassian Document Format to plain markdown-style text. Unknown nodes keep their children's text."""
    if isinstance(node, str):
        return node
    if not isinstance(node, dict):
        return ''
    t, kids, attrs = node.get('type'), node.get('content') or [], node.get('attrs') or {}
    inner = ''.join(adf_text(k) for k in kids)
    if t == 'text':
        text = node.get('text') or ''
        for m in node.get('marks') or []:
            if m.get('type') == 'link' and (m.get('attrs') or {}).get('href'):
                text = f'[{text}]({m["attrs"]["href"]})'
        return text
    if t == 'hardBreak':
        return '\n'
    if t == 'mention':
        return attrs.get('text') or ''
    if t in ('inlineCard', 'blockCard'):
        return attrs.get('url') or ''
    if t == 'emoji':
        return attrs.get('text') or attrs.get('shortName') or ''
    if t == 'heading':
        return '#' * int(attrs.get('level') or 1) + ' ' + inner + '\n\n'
    if t == 'paragraph':
        return inner + '\n\n'
    if t == 'codeBlock':
        return '```\n' + inner + '\n```\n\n'
    if t == 'blockquote':
        return ''.join('> ' + ln + '\n' for ln in inner.strip().split('\n')) + '\n'
    if t in ('bulletList', 'orderedList'):
        out = []
        for i, k in enumerate(kids):
            mark = f'{i + 1}. ' if t == 'orderedList' else '- '
            out.append(mark + adf_text(k).strip().replace('\n\n', '\n').replace('\n', '\n  '))
        return '\n'.join(out) + '\n\n'
    if t == 'rule':
        return '---\n\n'
    if t == 'tableRow':
        return ' | '.join(adf_text(k).strip().replace('\n', ' ') for k in kids) + '\n'
    if t == 'table':
        return inner + '\n'
    return inner


def names(items, field='name'):
    return [one_line(x.get(field)) for x in (items or []) if isinstance(x, dict) and x.get(field)]


def jira_block(fields):
    out = {}
    t = (fields.get('issuetype') or {}).get('name')
    if t:
        out['type'] = one_line(t)
    out['labels'] = [one_line(x) for x in (fields.get('labels') or []) if x]
    out['components'] = names(fields.get('components'))
    p = (fields.get('priority') or {}).get('name')
    if p:
        out['priority'] = one_line(p)
    return out


def issue_images(f, issue, out):
    """Saves the issue's image attachments. Returns (saved names, [(name, reason)])."""
    rows = ((issue.get('fields') or {}).get('attachment')) or []
    saved, skipped, taken = [], [], set()
    folder = os.path.join(out, issue['key'] + '.assets')
    for a in sorted(rows, key=lambda x: str(x.get('created') or '') + str(x.get('filename') or '')):
        raw = str(a.get('filename') or '')
        if not str(a.get('mimeType') or '').startswith('image/'):
            continue
        name = safe_image_name(raw)
        if not name:
            skipped.append((raw, 'not a png, jpeg, gif or webp image'))
        elif len(saved) >= IMAGES_PER_PAGE:
            skipped.append((raw, f'more than {IMAGES_PER_PAGE} images on the issue'))
        elif isinstance(a.get('size'), int) and a['size'] > IMAGE_MAX:
            skipped.append((raw, f'larger than {IMAGE_MAX // 1048576} MB'))
        elif not a.get('content'):
            skipped.append((raw, 'no download link'))
        else:
            try:
                saved.append(save_image(f, str(a['content']), folder, name, taken))
            except RuntimeError as e:
                skipped.append((raw, str(e)))
    return saved, skipped


def render(issue, base, images=()):
    key = issue['key']
    fields = issue.get('fields') or {}
    title = one_line(fields.get('summary'))
    head = ['---', f'id: {key}', f'title: {title}', f'source: {base.rstrip("/")}/browse/{key}']
    if fields.get('updated'):
        head.append(f'version: {one_line(fields["updated"])}')
    head.append('description-format: ' + ('markdown' if isinstance(fields.get('description'), dict) else 'auto'))
    head.append('jira: ' + json.dumps(jira_block(fields), ensure_ascii=False, separators=(', ', ': ')))
    head.append('---')
    d = fields.get('description')
    desc = (adf_text(d) if isinstance(d, dict) else str(d or '')).replace('\r\n', '\n').strip()
    pics = ''.join(f'- {n}\n' for n in images)
    return '\n'.join(head) + f'\n# {title}\n\n' + desc + '\n' + (f'\n## Images\n\n{pics}' if pics else '')


def headers_from_env(token_env, user_env):
    token = os.environ.get(token_env, '')
    if not token:
        return None
    user = os.environ.get(user_env, '')
    if user:
        raw = base64.b64encode(f'{user}:{token}'.encode('utf-8')).decode('ascii')
        return {'Authorization': 'Basic ' + raw, 'Accept': 'application/json'}
    return {'Authorization': 'Bearer ' + token, 'Accept': 'application/json'}


def discover(f, jql, limit):
    try:
        rows = f.search(jql, limit, 'labels,components,issuetype')
    except RuntimeError as e:
        print(f'discover failed: {e}')
        return 1
    labels, comps, types = {}, {}, {}
    for r in rows:
        fl = r.get('fields') or {}
        for x in set(fl.get('labels') or []):
            labels[x] = labels.get(x, 0) + 1
        for x in set(names(fl.get('components'))):
            comps[x] = comps.get(x, 0) + 1
        t = (fl.get('issuetype') or {}).get('name')
        if t:
            types[t] = types.get(t, 0) + 1
    print(f'{len(rows)} issues')
    for title, d in (('labels', labels), ('components', comps), ('issue types', types)):
        print(f'{title}:')
        for k in sorted(d, key=lambda k: (-d[k], k)):
            print(f'  {one_line(k)} {d[k]}')
        if not d:
            print('  (none)')
    if len(rows) == limit:
        print(f'stopped at --max {limit}; there may be more')
    return 0


def main(argv):
    args, opts = [], {}
    it = iter(argv[1:])
    for a in it:
        if a in ('--discover', '--no-images'):
            opts[a] = True
        elif a in ('--jql', '--max', '--token-env', '--user-env'):
            opts[a] = next(it, '')
        else:
            args.append(a)
    jql = opts.get('--jql', '').strip()
    disc = bool(opts.get('--discover'))
    if disc:
        if len(args) == 1:
            args.append('-')  # no output folder in discover mode
            jql = jql or 'updated >= -30d ORDER BY updated DESC'
    if len(args) < 2 or (len(args) < 3 and not jql):
        print(__doc__.strip().split('\n\n')[0] + '\n', file=sys.stderr)
        return 2
    base, out, keys = args[0], args[1], args[2:]
    u = urllib.parse.urlparse(base)
    local = u.hostname in ('localhost', '127.0.0.1', '::1')
    if not (u.scheme == 'https' or (u.scheme == 'http' and local)) or not u.hostname:
        print('The base url must be https (http is allowed for localhost only).', file=sys.stderr)
        return 2
    if not all(KEY.fullmatch(k) for k in keys):
        print('An issue key looks like ABC-123 (project key in capitals, a dash, a number).', file=sys.stderr)
        return 2
    if not re.fullmatch(r'\d{1,5}', opts.get('--max', '500') or ''):
        print('--max is a whole number.', file=sys.stderr)
        return 2
    limit = int(opts.get('--max', '500'))
    token_env = opts.get('--token-env') or 'JIRA_TOKEN'
    user_env = opts.get('--user-env') or 'JIRA_USER'
    headers = headers_from_env(token_env, user_env)
    if headers is None:
        print(f'Set {token_env} to a personal access token (and {user_env} for Cloud basic auth).', file=sys.stderr)
        return 2
    f = Fetcher(base, headers)
    if disc:
        return discover(f, jql, limit)
    os.makedirs(out, exist_ok=True)
    todo, skipped = list(keys), []
    if jql:
        try:
            found = [x['key'] for x in f.search(jql, limit)]
            todo += found
            if len(found) == limit:
                skipped.append(('query', f'stopped at --max {limit}; there may be more'))
        except RuntimeError as e:
            skipped.append(('query', str(e)))
    saved, seen, images, image_skips = 0, set(), 0, []
    for key in todo:
        if key in seen:
            continue
        seen.add(key)
        try:
            issue = f.issue(key)
            if not KEY.fullmatch(str(issue.get('key') or '')):
                raise RuntimeError('the response carried an unexpected issue key')
            got = []
            if not opts.get('--no-images'):
                got, missed = issue_images(f, issue, out)
                images += len(got)
                image_skips += [(f"{issue['key']}/{n}", why) for n, why in missed]
            with open(os.path.join(out, issue['key'] + '.md'), 'w', encoding='utf-8') as fh:
                fh.write(render(issue, base, got))
            saved += 1
        except Exception as e:  # report the reason, never the content
            skipped.append((key, str(e) if isinstance(e, RuntimeError) else f'{type(e).__name__}'))
    print(f'saved {saved}, skipped {len(skipped)}')
    for key, why in skipped:
        print(f'  skipped {key}: {why}')
    if images or image_skips:
        print(f'images saved {images}, skipped {len(image_skips)}')
        for what, why in image_skips:
            print(f'  image skipped {what}: {why}')
    return 1 if skipped else 0


if __name__ == '__main__':
    sys.exit(main(sys.argv))
