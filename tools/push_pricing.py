"""Upload private files to the admin API (pricing files, or the curation catalog), from your PC.

  set ADMIN_USER=admin & set ADMIN_PASS=...        (credentials ONLY from the environment; nothing is stored)
  python tools\\push_pricing.py "C:\\path\\to\\pricing" [--api https://quadspectat.com/api] [--delete-missing]
  python tools\\push_pricing.py --catalog "C:\\path\\to\\catalog.json" [--api ...]

Pricing mode uploads every *.html / *.csv / *.json / *.md directly inside the folder (names: letters, digits, _ . -).
This repo is PUBLIC: never put pricing data, catalogs or credentials inside it.
"""
import json, os, sys, urllib.request, urllib.error

def req(api, method, path, token=None, data=None, ctype='application/octet-stream'):
    r = urllib.request.Request(api + path, data=data, method=method)
    if token: r.add_header('Authorization', 'Bearer ' + token)
    if data is not None: r.add_header('Content-Type', ctype)
    try:
        with urllib.request.urlopen(r, timeout=120) as resp: return resp.status, json.loads(resp.read() or b'{}')
    except urllib.error.HTTPError as e:
        try: body = json.loads(e.read())
        except Exception: body = {}
        return e.code, body

def main():
    args = sys.argv[1:]
    api = 'https://quadspectat.com/api'
    if '--api' in args:
        i = args.index('--api'); api = args[i + 1].rstrip('/'); del args[i:i + 2]
    catalog = None
    if '--catalog' in args:
        i = args.index('--catalog'); catalog = args[i + 1]; del args[i:i + 2]
    delete_missing = '--delete-missing' in args
    args = [a for a in args if a != '--delete-missing']
    user, pw = os.environ.get('ADMIN_USER'), os.environ.get('ADMIN_PASS')
    if not user or not pw: sys.exit('Set ADMIN_USER and ADMIN_PASS in the environment first.')
    st, j = req(api, 'POST', '/auth/login', data=json.dumps({'username': user, 'password': pw}).encode(), ctype='application/json')
    if st != 200 or 'token' not in j: sys.exit(f'Login failed ({st}): {j.get("error", "")}')
    token = j['token']
    if catalog:
        data = open(catalog, 'rb').read()
        st, j = req(api, 'PUT', '/curation/catalog', token, data, 'application/json'); print('catalog', st, j); sys.exit(0 if st == 200 else 1)
    if len(args) != 1 or not os.path.isdir(args[0]): sys.exit(__doc__)
    folder = args[0]; ok = True; sent = set()
    for name in sorted(os.listdir(folder)):
        p = os.path.join(folder, name)
        if not os.path.isfile(p) or os.path.splitext(name)[1].lower() not in ('.html', '.csv', '.json', '.md'): continue
        st, j = req(api, 'PUT', '/pricing/file/' + urllib.request.quote(name), token, open(p, 'rb').read())
        print(f'{"OK  " if st == 200 else "FAIL"} {name}  {st} {j.get("error", j.get("bytes", ""))}'); sent.add(name); ok &= st == 200
    if delete_missing:
        st, j = req(api, 'GET', '/pricing', token)
        for f in j.get('files', []):
            if f['name'] not in sent:
                st2, _ = req(api, 'DELETE', '/pricing/file/' + urllib.request.quote(f['name']), token); print('deleted', f['name'], st2)
    sys.exit(0 if ok else 1)

if __name__ == '__main__': main()
