"""Project groups, pins and search with 50 projects. Needs a fresh data dir
(MARGIN_DATA_DIR, shared with the server) and the built server on :8787."""
import json, os, sqlite3, time
from playwright.sync_api import sync_playwright
URL = 'http://localhost:8787'; OUT = os.environ.get('SHOTS', '/tmp/shots/'); DB = os.environ['MARGIN_DATA_DIR'] + '/margin.db'; errors = []
def recs(kind):
    c = sqlite3.connect(DB); r = [json.loads(x[0]) for x in c.execute('select data from records where kind=? and deleted_at is null', (kind,))]; c.close(); return r
def where(name):
    p = next(x for x in recs('project') if x['name'] == name); return next((g['name'] for g in recs('group') if g['id'] == p.get('parentId')), None)
def wait(what, f):
    for _ in range(50):
        try:
            if f(): print('ok  ', what); return
        except (StopIteration, IndexError): pass
        time.sleep(.15)
    raise AssertionError((what, [g['name'] for g in recs('group')]))
fits = lambda pg: pg.evaluate('document.documentElement.scrollWidth') <= pg.viewport_size['width']
def signin(pg, new):
    pg.on('pageerror', lambda e: errors.append(str(e))); pg.goto(URL + '/settings'); pg.get_by_label('Email').fill('me@example.com'); pg.get_by_label('Password').fill('a long test password')
    if new: pg.wait_for_selector('text=no account yet')
    pg.get_by_role('button', name='Create account' if new else 'Sign in').last.click(); pg.wait_for_selector('text=Signed in as'); pg.wait_for_timeout(800)
MINE = ['Ward planner', 'Crowknows', 'Margin', 'Sungka', 'Music Book', 'Tokoy']
with sync_playwright() as p:
    b = p.chromium.launch(channel='chrome', args=['--no-sandbox'])
    m = b.new_context(viewport={'width': 360, 'height': 780}, timezone_id='Australia/Sydney', locale='en-AU', has_touch=True, is_mobile=True); pg = m.new_page(); signin(pg, True)
    pg.goto(URL + '/projects')
    for n in MINE: pg.get_by_label('New project name').fill(n); pg.keyboard.press('Enter')
    pg.get_by_role('button', name='Add all four').tap(); wait('starter groups', lambda: [g['name'] for g in sorted(recs('group'), key=lambda g: g['order'])] == ['Hospital', 'Apps', 'Personal', 'Games'])
    def menu(of, item): pg.get_by_label(of, exact=True).tap(); pg.locator('.menu[open]').get_by_role('button', name=item, exact=True).tap(); pg.wait_for_timeout(150)
    menu('Options for the Apps group', 'Choose its projects'); box = pg.get_by_role('group', name='Projects in Apps')
    for n in ['Crowknows', 'Margin', 'Tokoy']: box.get_by_role('button', name=n).tap()
    pg.screenshot(path=OUT + 'g1-choose.png'); pg.get_by_role('button', name='Done').tap(); wait('chosen in one go', lambda: [where(n) for n in ['Crowknows', 'Margin', 'Tokoy', 'Sungka']] == ['Apps'] * 3 + [None])
    menu('Options for Sungka', 'Move to Games'); menu('Options for Ward planner', 'Move to Hospital'); menu('Options for Music Book', 'Move to Personal'); menu('Options for Crowknows', 'Pin to the top')
    pg.get_by_label('New group name').fill('Study'); pg.keyboard.press('Enter'); pg.get_by_role('button', name='Done').tap(); wait('own group added', lambda: 'Study' in [g['name'] for g in recs('group')])
    pg.get_by_label('New project in Study').fill('Course notes'); pg.keyboard.press('Enter'); wait('project made inside a group', lambda: where('Course notes') == 'Study')
    menu('Options for the Study group', 'Move up'); wait('groups reorder', lambda: [g['name'] for g in sorted(recs('group'), key=lambda g: g['order'])][-2:] == ['Study', 'Games'])
    pg.evaluate("document.querySelector('.main').scrollTo(0,0)"); pg.wait_for_timeout(6500); assert fits(pg); pg.screenshot(path=OUT + 'g2-projects.png')
    pg.goto(URL + '/browse'); pg.wait_for_selector('.page .browse >> text=# Crowknows'); assert pg.locator('.page').get_by_text('# Margin').count() == 0; pg.screenshot(path=OUT + 'g3-browse.png'); print('ok   Browse shows only pinned')
    # 50 projects: search, move, then remove the group offline
    pg.goto(URL + '/projects')
    for i in range(43): pg.get_by_label('New project name').fill(f'Extra {i + 1}'); pg.keyboard.press('Enter')
    wait('fifty projects', lambda: len(recs('project')) == 50); pg.evaluate("document.querySelector('.main').scrollTo(0,0)"); pg.locator('.proj-head', has_text='Apps').locator('button').first.tap()
    pg.get_by_label('Find a project').fill('tok'); pg.wait_for_selector('.proj-row:has-text("Tokoy"):has-text("Apps")'); menu('Options for Tokoy', 'Move to Personal'); wait('found with its group closed, and moved', lambda: where('Tokoy') == 'Personal')
    pg.get_by_label('Find a project').fill(''); m.set_offline(True); menu('Options for the Personal group', 'Remove group, keep projects'); pg.wait_for_selector('.proj-row:has-text("Tokoy")'); m.set_offline(False); pg.evaluate("window.dispatchEvent(new Event('online'))")
    wait('removing a group offline keeps its projects', lambda: 'Personal' not in [g['name'] for g in recs('group')] and where('Tokoy') is None and len(recs('project')) == 50)
    pg.locator('.toast', has_text='to Trash').get_by_role('button', name='Undo').tap(); wait('undo puts them back', lambda: where('Tokoy') == 'Personal' and where('Music Book') == 'Personal')
    # --- desktop ---
    d = b.new_context(viewport={'width': 1280, 'height': 820}, timezone_id='Australia/Sydney', locale='en-AU'); dp = d.new_page(); signin(dp, False); dp.goto(URL + '/filters/new')
    dp.get_by_role('button', name='All of Games').click(); dp.locator('#fl-name').fill('Game work'); dp.get_by_role('button', name='Save filter').click(); dp.wait_for_selector('h1:has-text("Game work")')
    dp.locator('.sidebar').get_by_role('link', name='# Sungka').click(); dp.get_by_label('Add to Sungka').fill('Draw the board'); dp.keyboard.press('Enter'); dp.locator('.sidebar').get_by_role('link', name='Game work').click(); dp.wait_for_selector('.task:has-text("Draw the board")'); print('ok   filter by group')
    dp.locator('.task .body', has_text='Draw the board').click(); assert dp.locator('#f-proj optgroup[label="Apps"]').count() == 1; dp.locator('#f-proj').select_option(label='Margin'); wait('project list is grouped', lambda: recs('task')[0]['projectId'] == next(x for x in recs('project') if x['name'] == 'Margin')['id'])
    dp.get_by_label('Close task').click(); dp.locator('.sidebar').get_by_role('button', name='Apps').click(); assert dp.locator('.sidebar').get_by_role('link', name='# Margin').count() == 0; dp.reload(); dp.wait_for_selector('.sidebar >> text=Apps'); assert dp.locator('.sidebar').get_by_role('link', name='# Margin').count() == 0; print('ok   closed groups are remembered'); dp.goto(URL + '/projects'); dp.wait_for_timeout(400); dp.screenshot(path=OUT + 'g4-desktop.png')
    b.close()
print('ERRORS:', errors); assert not errors
