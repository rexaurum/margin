"""Sections, boards (mouse and touch), filters and templates.
Needs a fresh data dir (MARGIN_DATA_DIR, shared with the server) and the built
server on :8787."""
import json, os, sqlite3, time
from playwright.sync_api import sync_playwright
URL = 'http://localhost:8787'; OUT = os.environ.get('SHOTS', '/tmp/shots/'); DB = os.environ['MARGIN_DATA_DIR'] + '/margin.db'
errors = []
def recs(kind):
    c = sqlite3.connect(DB); r = [json.loads(x[0]) for x in c.execute('select data from records where kind=? and deleted_at is null', (kind,))]; c.close(); return r
def wait(what, f):
    for _ in range(40):
        try:
            if f(): print('ok  ', what); return
        except (IndexError, StopIteration, KeyError): pass
        time.sleep(.15)
    raise AssertionError(what)
def column(project, section):
    p = next(x for x in recs('project') if x['name'] == project); sid = next((s['id'] for s in p.get('sections') or [] if s['name'] == section), None)
    return [t['title'] for t in sorted(recs('task'), key=lambda t: t['order']) if t['projectId'] == p['id'] and not t.get('completedAt') and (t.get('sectionId') or None) == sid]
mid = lambda l: (lambda b: (b['x'] + b['width'] / 2, b['y'] + b['height'] / 2))(l.bounding_box())
fits = lambda pg: pg.evaluate('document.documentElement.scrollWidth') <= pg.viewport_size['width']
def signin(pg, new):
    pg.on('pageerror', lambda e: errors.append(str(e))); pg.goto(URL + '/settings'); pg.get_by_label('Email').fill('me@example.com'); pg.get_by_label('Password').fill('a long test password')
    if new: pg.wait_for_selector('text=no account yet')
    pg.get_by_role('button', name='Create account' if new else 'Sign in').last.click(); pg.wait_for_selector('text=Signed in as'); pg.wait_for_timeout(800)
with sync_playwright() as p:
    b = p.chromium.launch(channel='chrome', args=['--no-sandbox'])
    ctx = b.new_context(viewport={'width': 1280, 'height': 820}, timezone_id='Australia/Sydney', locale='en-AU'); pg = ctx.new_page(); signin(pg, True)
    add = lambda box, text, page=pg: (page.get_by_label(box, exact=True).fill(text), page.keyboard.press('Enter'), page.wait_for_timeout(120))
    def clear_lists(): # start from no lists, like a project made before boards
        pg.wait_for_timeout(1500); pid = recs('project')[0]['id']; tok = pg.evaluate("localStorage.getItem('margin.token')")
        pg.request.post(URL + '/api/sync/push', headers={'Authorization': 'Bearer ' + tok}, data={'ops': [{'t': 'put', 'kind': 'project', 'id': pid, 'opId': 'clr', 'at': '2026-12-25T00:00:00Z', 'fields': {'sections': [], 'rules': []}}]}); pg.reload(); pg.wait_for_selector('.start-board')
    # --- lists in an outline ---
    pg.goto(URL + '/projects'); add('New project name', 'Court website'); pg.wait_for_selector('.board'); clear_lists(); pg.get_by_role('button', name='Outline').click()
    for s in ['To do', 'Doing', 'Done soon']: add('New list name', s)
    add('Add to Court website', 'Loose idea')
    for t in ['Design the booking page p1', 'Pick a payment service friday', 'Write the rules @copy']: add('Add to To do', t)
    add('Add to Doing', 'Draw the logo')
    wait('sections hold their tasks', lambda: column('Court website', 'To do') == ['Design the booking page', 'Pick a payment service', 'Write the rules'])
    # --- board, mouse ---
    pg.get_by_role('button', name='Board', exact=True).click(); card = lambda t, page=pg: page.locator('.card-t', has_text=t)
    col = lambda t, page=pg: page.locator(f'.board-col[aria-label="{t}"]')
    def drag(src, dst): pg.mouse.move(*src); pg.mouse.down(); pg.mouse.move(src[0] + 6, src[1] + 4); pg.mouse.move(*dst, steps=8)
    top = card('Draw the logo').bounding_box(); drag(mid(card('Write the rules')), (top['x'] + 120, top['y'] + 6)); pg.screenshot(path=OUT + 'o1-board.png'); pg.mouse.up()
    wait('dropped above a card', lambda: column('Court website', 'Doing') == ['Write the rules', 'Draw the logo'])
    top = card('Design the').bounding_box(); drag(mid(card('Pick a payment')), (top['x'] + 120, top['y'] + 4)); pg.mouse.up()
    wait('reordered in a column', lambda: column('Court website', 'To do') == ['Pick a payment service', 'Design the booking page'])
    drag(mid(card('Draw the logo')), mid(col('Done soon').locator('.section-head'))); pg.keyboard.press('Escape'); pg.mouse.up(); pg.wait_for_timeout(700)
    wait('Escape cancels', lambda: column('Court website', 'Doing') == ['Write the rules', 'Draw the logo'])
    card('Draw the logo').locator('.body').focus(); pg.keyboard.press('Alt+ArrowRight'); wait('keyboard move', lambda: column('Court website', 'Done soon') == ['Draw the logo'])
    col('Doing').get_by_label('Options for Doing').click(); pg.get_by_role('button', name='Remove list, keep cards').click(); wait('removed section keeps tasks', lambda: len(recs('project')[0]['sections']) == 2)
    assert 'Write the rules' in col('No list').inner_text()
    pg.locator('.toast', has_text='List removed').get_by_role('button', name='Undo').click(); wait('undo brings it back', lambda: len(recs('project')[0]['sections']) == 3)
    assert 'Write the rules' in col('Doing').inner_text()
    card('Draw the logo').locator('.body').click(); pg.locator('#f-sec').select_option(label='Doing'); wait('section field', lambda: 'Draw the logo' in column('Court website', 'Doing')); pg.get_by_label('Close task').click()
    # --- template from the project ---
    pg.get_by_label('Project options').click(); pg.get_by_role('button', name='Save as template').click(); pg.wait_for_selector('text=Use this template')
    pg.get_by_label('Day for Draw the logo').fill('3'); pg.keyboard.press('Enter'); wait('template day saved', lambda: next(t for t in recs('template')[0]['tasks'] if t['title'] == 'Draw the logo')['day'] == 3)
    pg.screenshot(path=OUT + 'o2-template.png', full_page=True)
    pg.get_by_label('Project name').fill('Second court'); pg.get_by_label('Start date').fill('2027-01-04'); pg.get_by_role('button', name='Create project').click(); pg.wait_for_selector('h1:has-text("Second court")')
    wait('project made from template', lambda: next(t for t in recs('task') if t['title'] == 'Draw the logo' and t.get('date'))['date'] == '2027-01-07'); assert pg.locator('.board-col').count() >= 4
    pg.locator('.toast', has_text='Added 5 tasks').get_by_role('button', name='Undo').click(); wait('undo removes it', lambda: len(recs('project')) == 1 and len(recs('task')) == 5)
    # --- filters ---
    pg.goto(URL + '/filters'); pg.get_by_role('link', name='New filter').click(); pg.locator('#fl-name').fill('Copy work')
    pg.get_by_role('group', name='Any of these labels').get_by_role('button', name='@copy').click(); pg.wait_for_selector('text=1 task matches now'); pg.get_by_role('button', name='Save filter').click()
    pg.wait_for_selector('h1:has-text("Copy work")'); add('Add a task', 'Edit the about page'); pg.wait_for_selector('.task:has-text("Edit the about page")')
    wait('new tasks fit the filter', lambda: next(t for t in recs('task') if t['title'] == 'Edit the about page')['labels'] == ['copy'])
    pg.get_by_role('button', name='Edit', exact=True).click(); pg.get_by_label('Group by').select_option('project'); pg.get_by_role('button', name='Save filter').click(); pg.wait_for_selector('.group-title:has-text("Court website")'); pg.screenshot(path=OUT + 'o3-filter.png')

    # --- phone ---
    m = b.new_context(viewport={'width': 360, 'height': 780}, timezone_id='Australia/Sydney', locale='en-AU', has_touch=True, is_mobile=True); ph = m.new_page(); signin(ph, False)
    ph.goto(URL + '/projects'); ph.locator('.tiles').get_by_text('Court website').click(); ph.wait_for_selector('.board'); assert fits(ph)
    cdp = m.new_cdp_session(ph); T = lambda kind, x=0, y=0: cdp.send('Input.dispatchTouchEvent', {'type': kind, 'touchPoints': [] if kind == 'touchEnd' else [{'x': x, 'y': y}]})
    def touch(src, dst, hold, shot=None, linger=0):
        T('touchStart', *src); ph.wait_for_timeout(hold)
        for i in range(1, 11): T('touchMove', src[0] + (dst[0] - src[0]) * i / 10, src[1] + (dst[1] - src[1]) * i / 10); ph.wait_for_timeout(16)
        ph.wait_for_timeout(linger)
        if shot: ph.screenshot(path=OUT + shot)
        T('touchEnd'); ph.wait_for_timeout(400)
    left = lambda: ph.evaluate("document.querySelector('.board').scrollLeft")
    ph.evaluate("document.querySelector('.board').scrollLeft = 0"); touch((300, 400), (80, 400), 20); ph.wait_for_timeout(500); assert left() > 60; print('ok   swipe scrolls the board')
    tabs = ph.get_by_role('group', name='Lists'); tabs.get_by_role('button', name='To do').tap(); ph.wait_for_timeout(700); assert tabs.get_by_role('button', name='To do').get_attribute('aria-pressed') == 'true'
    box = col('To do', ph).bounding_box(); assert box['x'] >= 0 and box['x'] + box['width'] <= 360 and box['width'] > 320; ph.screenshot(path=OUT + 'o4-phone-board.png'); print('ok   one full column')
    ph.get_by_label('Move “Pick a payment service”').tap(); ph.locator('.menu[open]').get_by_role('button', name='Move to Done soon').tap(); wait('Move to', lambda: 'Pick a payment service' in column('Court website', 'Done soon'))
    tabs.get_by_role('button', name='Doing').tap(); ph.wait_for_timeout(700); s = mid(card('Draw the logo', ph)); touch(s, (350, s[1]), 420, None, 1000); wait('a held card still reaches the next column', lambda: 'Draw the logo' in column('Court website', 'Done soon'))
    ph.get_by_role('button', name='Outline').click(); ph.wait_for_timeout(6500); assert fits(ph); ph.screenshot(path=OUT + 'o5-phone-list.png')
    ph.goto(URL + '/browse'); ph.get_by_role('link', name='Copy work').click(); ph.get_by_role('button', name='Edit', exact=True).click(); ph.wait_for_timeout(300); assert fits(ph); ph.screenshot(path=OUT + 'o6-phone-filter.png')
    ph.get_by_role('button', name='Cancel').click(); ph.get_by_label('Filter options').click(); ph.get_by_role('button', name='Move to Trash').click(); wait('filter in Trash', lambda: recs('filter') == [])
    ph.goto(URL + '/trash'); ph.locator('.task', has_text='Copy work').get_by_role('button', name='Restore').click(); wait('filter restored', lambda: len(recs('filter')) == 1)
    ph.goto(URL + '/templates'); ph.get_by_role('button', name='Trip').click(); ph.wait_for_selector('text=Use this template'); assert fits(ph); ph.screenshot(path=OUT + 'o7-phone-template.png', full_page=True)
    b.close()
print('ERRORS:', errors); assert not errors
