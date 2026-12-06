"""Forces the situations that could lose a change. Needs a fresh data dir
(MARGIN_DATA_DIR, shared with the server) and the built server on :8787."""
import json, os, sqlite3, time, urllib.request
from playwright.sync_api import sync_playwright
URL = 'http://localhost:8787'; DB = os.environ['MARGIN_DATA_DIR'] + '/margin.db'; OUT = os.environ.get('SHOTS', '/tmp/shots/'); errors = []
def recs(kind):
    c = sqlite3.connect(DB); r = [json.loads(x[0]) for x in c.execute('select data from records where kind=? and deleted_at is null', (kind,))]; c.close(); return r
titles = lambda: sorted(t['title'] for t in recs('task') if not t.get('seriesId'))
task = lambda t: next(x for x in recs('task') if x['title'] == t and not x.get('seriesId'))
def wait(what, f):
    for _ in range(60):
        try:
            if f(): print('ok  ', what); return
        except (StopIteration, KeyError): pass
        time.sleep(.15)
    raise AssertionError((what, titles()))
def signin(pg, email='me@example.com', new=False, goto=True):
    if goto: pg.goto(URL + '/settings')
    pg.get_by_label('Email').fill(email); pg.get_by_label('Password').fill('a long test password')
    if new: pg.wait_for_selector('text=no account yet')
    pg.get_by_role('button', name='Create account' if new else 'Sign in').last.click(); pg.wait_for_selector('text=Signed in as'); pg.wait_for_timeout(900)
def add(pg, t): pg.goto(URL + '/'); pg.get_by_label('Add a task for today').fill(t); pg.keyboard.press('Enter'); pg.wait_for_selector(f'.task:has-text("{t}")')
with sync_playwright() as p:
    b = p.chromium.launch(channel='chrome', args=['--no-sandbox'])
    def device():
        c = b.new_context(viewport={'width': 1200, 'height': 800}, timezone_id='Australia/Sydney', locale='en-AU', accept_downloads=True); g = c.new_page(); g.on('pageerror', lambda e: errors.append(str(e))); g.on('dialog', lambda d: d.accept()); return c, g
    c1, a = device()
    # a device with its own work joins a new account
    add(a, 'Local first'); signin(a, new=True); wait('local work uploads', lambda: titles() == ['Local first'])
    a.get_by_role('button', name='Create connection').click(); mcp = a.get_by_test_id('mcp-url').inner_text().replace('https:', 'http:')
    def claude(name, args):
        r = urllib.request.Request(mcp, data=json.dumps({'jsonrpc': '2.0', 'id': 1, 'method': 'tools/call', 'params': {'name': name, 'arguments': args}}).encode(), headers={'Content-Type': 'application/json', 'Accept': 'application/json, text/event-stream'})
        return json.loads(urllib.request.build_opener(urllib.request.ProxyHandler({})).open(r).read())['result']['content'][0]['text']
    # Claude adds to a note while it's being typed in
    claude('create_note', {'title': 'Shared', 'markdown': 'First\nSecond'}); nid = recs('note')[0]['id']; a.goto(URL + '/notes'); a.locator('.note-item', has_text='Shared').click(); a.wait_for_selector('.blk textarea')
    a.locator('.blk textarea').first.focus(); a.keyboard.press('End'); a.keyboard.type(' typed'); claude('append_to_note', {'id': nid, 'markdown': 'From Claude'})
    for ch in ' slowly': a.keyboard.type(ch); a.evaluate("window.dispatchEvent(new Event('online'))"); a.wait_for_timeout(120)  # pulls while still typing
    wait('typing and Claude both survive', lambda: [x['text'] for x in recs('note')[0]['blocks']] == ['First typed slowly', 'Second', 'From Claude']); a.wait_for_timeout(800); assert a.locator('.blk textarea').count() == 3
    # leaving the instant after a change
    a.goto(URL + '/'); a.get_by_label('Add a task for today').fill('Quick exit'); a.keyboard.press('Enter'); a.goto('about:blank'); a.goto(URL + '/'); wait('a change made just before closing', lambda: 'Quick exit' in titles())
    # tick, undo, tick a repeat
    a.goto(URL + '/'); a.get_by_label('Add a task for today').fill('Stretch every day'); a.keyboard.press('Enter'); a.wait_for_selector('section .task:has-text("Stretch")'); first = None; wait('repeat added', lambda: task('Stretch')); first = task('Stretch')['date']
    tick = a.locator('section .task', has_text='Stretch').locator('.check'); tick.click(); a.locator('.toast', has_text='Completed').get_by_role('button', name='Undo').click(); a.wait_for_timeout(300); tick.click(); wait('tick, undo, tick moves it on', lambda: task('Stretch')['date'] > first)

    # --- signing out, keeping the data, and back in ---
    c2, d = device(); signin(d); d.goto(URL + '/'); d.wait_for_selector('.task:has-text("Local first")'); d.goto(URL + '/settings'); d.get_by_role('button', name='Sign out, keep data here').click(); d.wait_for_selector('text=Sign in with that account')
    add(d, 'Made while signed out')
    a.goto(URL + '/'); a.locator('.task .body', has_text='Local first').click(); a.get_by_label('Task title').fill('Renamed elsewhere'); a.keyboard.press('Enter'); wait('renamed on the other device', lambda: 'Renamed elsewhere' in titles())
    d.goto(URL + '/settings'); d.wait_for_selector('text=1 change waiting to sync'); assert d.get_by_label('Email').input_value() == 'me@example.com'; signin(d, goto=False)
    wait('newer data wins, own change still sent', lambda: {'Renamed elsewhere', 'Made while signed out'} <= set(titles()) and 'Local first' not in titles()); d.goto(URL + '/'); d.wait_for_selector('.task:has-text("Renamed elsewhere")')
    # the session is ended by the server
    c = sqlite3.connect(DB); c.execute("update tokens set revoked_at='2026' where kind='session'"); c.commit(); c.close()
    add(d, 'After the session ended'); d.goto(URL + '/settings'); signin(d, goto=False); wait('ended session keeps its queue', lambda: 'After the session ended' in titles())
    signin(a)

    # --- the server refuses one change ---
    def refuse(route):
        ops = json.loads(route.request.post_data)['ops']; route.fulfill(json={'results': [{'opId': o['opId'], 'ok': False, 'error': 'test refusal'} for o in ops], 'rev': 0})
    d.route('**/api/sync/push', refuse); add(d, 'Refused once'); d.wait_for_selector('text=1 change needs attention'); d.reload(); d.wait_for_selector('text=1 change needs attention'); print('ok   a refused change survives a reload')
    d.unroute('**/api/sync/push'); d.get_by_role('link', name='Have a look').click(); d.wait_for_selector('text=test refusal'); d.screenshot(path=OUT + 's1-attention.png'); d.get_by_role('button', name='Try again').click(); wait('and can be sent again', lambda: 'Refused once' in titles()); d.wait_for_timeout(500); assert d.get_by_text('needs attention').count() == 0
    # --- the device can't store ---
    d.goto(URL + '/'); d.evaluate("() => { const t = IDBDatabase.prototype.transaction; window.__t = t; IDBDatabase.prototype.transaction = function (s, m) { if (m === 'readwrite') throw new DOMException('full', 'QuotaExceededError'); return t.apply(this, arguments); }; }")
    d.get_by_label('Add a task for today').fill('No room'); d.keyboard.press('Enter'); d.wait_for_selector('text=out of storage'); d.evaluate('() => { IDBDatabase.prototype.transaction = window.__t; }'); d.wait_for_selector('text=out of storage', state='detached'); wait('saved once there is room', lambda: titles().count('No room') == 1)

    # --- restore ---
    d.goto(URL + '/settings'); d.wait_for_selector('#b-imp')
    with d.expect_download() as dl: d.get_by_role('button', name='Full archive').click()
    path = '/tmp/archive.json'; dl.value.save_as(path); arc = json.load(open(path)); n = len(arc['tasks'])
    bad = {**arc, 'notes': arc['notes'] + [{'id': 'x'}]}; json.dump(bad, open('/tmp/bad.json', 'w')); d.locator('#b-imp').set_input_files('/tmp/bad.json'); d.wait_for_selector('text=1 of its notes are damaged'); print('ok   a damaged archive is refused')
    c3, f = device(); f.goto(URL + '/settings'); f.locator('#b-imp').set_input_files(path); f.get_by_role('button', name='Restore', exact=True).click(); f.wait_for_selector('text=Restored'); f.goto(URL + '/'); f.wait_for_selector('.task:has-text("Renamed elsewhere")')
    assert f.evaluate("() => new Promise(r => { const q = indexedDB.open('margin'); q.onsuccess = () => { const g = q.result.transaction('records').objectStore('records').getAllKeys(); g.onsuccess = () => r(g.result.filter(k => k.startsWith('task:')).length); } })") == n; print('ok   a good archive restores in full')
    # an old copy joining the account doesn't undo newer work
    a.goto(URL + '/'); a.locator('.task .body', has_text='Renamed elsewhere').click(); a.get_by_label('Task title').fill('Newest name'); a.keyboard.press('Enter'); wait('newest name', lambda: 'Newest name' in titles()); signin(f); f.wait_for_timeout(800); assert 'Newest name' in titles() and 'Renamed elsewhere' not in titles(); print('ok   an old copy joining later changes nothing')
    b.close()
print('ERRORS:', errors); assert not errors
