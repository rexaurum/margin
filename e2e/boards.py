"""Boards, their other views, automations, fields, mirrors and the project archive.
Needs a fresh data dir (MARGIN_DATA_DIR, shared with the server) and the built server on :8787."""
import datetime, json, os, sqlite3, time
from playwright.sync_api import sync_playwright
URL = 'http://localhost:8787'; OUT = os.environ.get('SHOTS', '/tmp/shots/'); DB = os.environ['MARGIN_DATA_DIR'] + '/margin.db'; errors = []
def recs(kind):
    c = sqlite3.connect(DB); r = [json.loads(x[0]) for x in c.execute('select data from records where kind=? and deleted_at is null', (kind,))]; c.close(); return r
proj = lambda n: next(x for x in recs('project') if x['name'] == n)
task = lambda t: next(x for x in recs('task') if x['title'] == t)
def inlist(t, project='Sungka'): s = task(t).get('sectionId'); return next((x['name'] for x in proj(project).get('sections') or [] if x['id'] == s), None)
def wait(what, f):
    for _ in range(50):
        try:
            if f(): print('ok  ', what); return
        except (StopIteration, IndexError, KeyError): pass
        time.sleep(.15)
    raise AssertionError(what)
day = lambda n: (datetime.datetime.now(datetime.timezone(datetime.timedelta(hours=11))).date() + datetime.timedelta(days=n)).isoformat()
mid = lambda l: (lambda b: (b['x'] + b['width'] / 2, b['y'] + b['height'] / 2))(l.bounding_box())
fits = lambda pg: pg.evaluate('document.documentElement.scrollWidth') <= pg.viewport_size['width']
def signin(pg, new):
    pg.on('pageerror', lambda e: errors.append(str(e))); pg.goto(URL + '/settings'); pg.get_by_label('Email').fill('me@example.com'); pg.get_by_label('Password').fill('a long test password')
    if new: pg.wait_for_selector('text=no account yet')
    pg.get_by_role('button', name='Create account' if new else 'Sign in').last.click(); pg.wait_for_selector('text=Signed in as'); pg.wait_for_timeout(800)
with sync_playwright() as p:
    b = p.chromium.launch(channel='chrome', args=['--no-sandbox'])
    ctx = b.new_context(viewport={'width': 1360, 'height': 860}, timezone_id='Australia/Sydney', locale='en-AU'); pg = ctx.new_page(); signin(pg, True)
    token = pg.evaluate("localStorage.getItem('margin.token')"); n = [0]
    def push(*ops):
        for o in ops: n[0] += 1; o.update(opId=f'seed{n[0]}', at='2026-12-25T00:00:00Z')
        r = pg.request.post(URL + '/api/sync/push', headers={'Authorization': 'Bearer ' + token}, data={'ops': list(ops)}).json(); assert all(x['ok'] for x in r['results']), r
    T = lambda id, title, pid, **f: {'t': 'put', 'kind': 'task', 'id': id, 'fields': {'title': title, 'projectId': pid, 'order': int(id[1:]) * 1000, **f}}
    # projects made before boards, in groups
    push({'t': 'put', 'kind': 'group', 'id': 'g1', 'fields': {'name': 'Games'}},
         *[{'t': 'put', 'kind': 'project', 'id': i, 'fields': {'name': nm, 'parentId': g, 'order': k}} for k, (i, nm, g) in enumerate([('p1', 'Sungka', 'g1'), ('p2', 'Mang Isko', 'g1'), ('p3', 'Crowknows', None), ('p4', 'Allocare', None), ('p5', 'Music Book', None), ('p6', 'Name That Baby', 'g1')])],
         T('t1', 'Draw the shells', 'p1', labels=['Art'], date=day(0), deadline=day(4)), T('t2', 'Rules for a tie', 'p1', labels=['Design'], priority=1, date=day(-2)), T('t3', 'Sound when a shell lands', 'p1', labels=['Audio', 'Art'], deadline=day(9), description='Soft wooden click'),
         T('t4', 'Pick a name for the AI', 'p1'), T('t5', 'Two-player mode', 'p1', date=day(6), deadline=day(16)), T('t6', 'Widget colours', 'p3', date=day(0)))
    # --- no groups; tiles; a board in one tap ---
    pg.goto(URL + '/projects'); pg.wait_for_selector('.tile >> text=Sungka'); assert pg.get_by_text('Games').count() == 0 and pg.get_by_text('group').count() == 0; print('ok   no project groups'); pg.screenshot(path=OUT + 'b1-projects.png')
    pg.locator('.tile', has_text='Sungka').locator('a').click(); pg.get_by_role('button', name='Add To do, Doing and Done').click(); wait('old project becomes a board', lambda: inlist('Two-player mode') == 'To do' and len(proj('Sungka')['rules']) == 2)
    card = lambda t: pg.locator('.card-t', has_text=t); col = lambda t: pg.locator(f'.board-col[aria-label="{t}"]')
    def drag(src, dst): pg.mouse.move(*src); pg.mouse.down(); pg.mouse.move(src[0] + 6, src[1] + 4); pg.mouse.move(*dst, steps=8)
    def menu(of, item): pg.get_by_label(of, exact=True).click(); pg.locator('.menu[open]').get_by_role('button', name=item, exact=True).click(); pg.wait_for_timeout(150)
    # --- the Done list ticks, unticks, and undo takes back both ---
    drag(mid(card('Pick a name')), mid(col('Done').locator('.section-head'))); pg.mouse.up(); wait('dropping in Done ticks it', lambda: task('Pick a name for the AI').get('completedAt')); assert 'Pick a name' in col('Done').inner_text(); print('ok   finished card stays on the board')
    pg.locator('.toast', has_text='Moved to Done').get_by_role('button', name='Undo').click(); wait('undo opens it and puts it back', lambda: not task('Pick a name for the AI').get('completedAt') and inlist('Pick a name for the AI') == 'To do')
    card('Pick a name').locator('.check').click(); wait('ticking moves it to Done', lambda: inlist('Pick a name for the AI') == 'Done')
    drag(mid(card('Pick a name')), mid(col('Doing').locator('.section-head'))); pg.mouse.up(); wait('taking it out opens it', lambda: not task('Pick a name for the AI').get('completedAt') and inlist('Pick a name for the AI') == 'Doing')
    # --- lists: colour, limit, sort, drag, fold ---
    pg.get_by_label('Options for Doing').click(); pg.get_by_role('group', name='Colour of Doing').get_by_label('teal').click(); pg.on('dialog', lambda d: d.accept('1')); menu('Options for Doing', 'Set a card limit')
    wait('list colour and limit', lambda: [(s.get('color'), s.get('limit')) for s in proj('Sungka')['sections']][1] == ('teal', 1)); drag(mid(card('Draw the shells')), mid(col('Doing').locator('.section-head'))); pg.mouse.up(); pg.wait_for_selector('.over-limit >> text=over the limit'); print('ok   over the limit shows')
    menu('Options for To do', 'due date'); wait('sorted by due date', lambda: [c.split('\n')[0] for c in col('To do').locator('.title').all_inner_texts()] == ['Rules for a tie', 'Sound when a shell lands', 'Two-player mode'])
    pg.get_by_label('New list name').fill('Ideas'); pg.keyboard.press('Enter'); pg.wait_for_selector('.board-col[aria-label="Ideas"]'); a = col('Ideas').locator('h2').bounding_box(); t = col('To do').bounding_box(); drag((a['x'] + 20, a['y'] + 8), (t['x'] + 10, a['y'] + 8)); pg.mouse.up(); wait('lists drag into a new order', lambda: [s['name'] for s in proj('Sungka')['sections']] == ['Ideas', 'To do', 'Doing', 'Done'])
    pg.get_by_label('Fold Ideas').click(); pg.wait_for_selector('.board-col.folded'); pg.reload(); pg.wait_for_selector('.board-col.folded'); print('ok   folded lists are remembered')
    # --- custom fields and automations ---
    pg.get_by_label('Project options').click(); pg.get_by_role('button', name='Custom fields').click(); sh = pg.get_by_role('dialog'); sh.get_by_label('New field').fill('Effort'); sh.get_by_label('Type').select_option('choice'); sh.get_by_label('Choices, separated').fill('Small, Big'); sh.get_by_role('button', name='Add field').click()
    sh.get_by_label('New field').fill('Cost'); sh.get_by_label('Type').select_option('number'); sh.get_by_role('button', name='Add field').click(); pg.screenshot(path=OUT + 'b2-fields.png'); sh.get_by_label('Close').click(); wait('fields saved', lambda: [f['name'] for f in proj('Sungka')['fields']] == ['Effort', 'Cost'])
    card('Two-player mode').locator('.body').click(); pg.get_by_label('Effort').select_option('Big'); pg.get_by_label('Cost').fill('12.5'); pg.keyboard.press('Enter'); pg.get_by_label('Add subtask').fill('Lobby screen friday'); pg.keyboard.press('Enter')
    wait('field values and a dated subtask', lambda: sorted(map(str, task('Two-player mode')['custom'].values())) == ['12.5', 'Big'] and task('Lobby screen').get('date')); assert 'Effort: Big' in card('Two-player mode').inner_text()
    pg.get_by_role('group', name='Card colour').get_by_label('violet').click(); pg.get_by_label('Also show on').select_option(label='Crowknows'); wait('mirrored', lambda: task('Two-player mode')['mirrors'][0]['projectId'] == 'p3'); pg.wait_for_timeout(300); pg.screenshot(path=OUT + 'b3-card.png'); pg.get_by_label('Close task').click()
    pg.get_by_label('Project options').click(); pg.get_by_role('button', name='Automations').click(); sh.get_by_role('button', name='New automation').click(); form = sh.locator('.builder'); form.locator('select').first.select_option('button'); sh.get_by_label('Button name').fill('Start it'); form.locator('.act select').first.select_option('move'); sh.get_by_label('Move to').select_option(label='Doing')
    sh.get_by_role('button', name='Another step').click(); form.locator('.act').nth(1).locator('select').first.select_option('label'); sh.get_by_label('Label', exact=True).fill('now'); pg.screenshot(path=OUT + 'b4-rule.png'); sh.get_by_role('button', name='Save automation').click(); wait('automation saved', lambda: len(proj('Sungka')['rules']) == 3); sh.get_by_label('Close').click()
    menu('Move “Rules for a tie”', 'Start it'); wait('card button runs every step', lambda: inlist('Rules for a tie') == 'Doing' and task('Rules for a tie')['labels'] == ['Design', 'now']); pg.wait_for_timeout(6500); pg.screenshot(path=OUT + 'b5-board.png')
    # --- find, archive a card, bring it back ---
    pg.get_by_label('Find cards').first.click(); pg.get_by_role('button', name='@Audio').click(); pg.wait_for_selector('text=1 of 5 cards'); assert pg.locator('.card-t').count() == 1; pg.get_by_role('button', name='Clear').click(); pg.get_by_label('Find cards').first.click()
    menu('Move “Pick a name for the AI”', 'Archive card'); wait('card archived', lambda: task('Pick a name for the AI').get('archivedAt')); assert card('Pick a name').count() == 0
    pg.get_by_label('Project options').click(); pg.locator('.menu[open]').get_by_role('button', name='Archived cards').click(); sh.get_by_role('button', name='Put back').click(); wait('card put back', lambda: not task('Pick a name for the AI').get('archivedAt')); sh.get_by_label('Close').click()
    # --- table, calendar, timeline, dashboard ---
    view = lambda v: (pg.get_by_role('group', name='View').get_by_role('button', name=v).click(), pg.wait_for_timeout(300))
    view('Table'); pg.get_by_label('Priority for Draw the shells').select_option('2'); wait('edit in the table', lambda: task('Draw the shells')['priority'] == 2); pg.get_by_role('button', name='Deadline', exact=True).click(); assert pg.locator('.card-table tbody tr').first.inner_text().startswith('Draw the shells'); pg.wait_for_timeout(6200); pg.screenshot(path=OUT + 'b6-table.png')
    view('Calendar'); src = pg.locator('.chip-t', has_text='Draw the shells'); dst = pg.locator(f'[data-date="{day(1)}"]'); drag(mid(src), mid(dst)); pg.mouse.up(); wait('drag to another day', lambda: task('Draw the shells')['date'] == day(1)); pg.screenshot(path=OUT + 'b7-month.png')
    view('Timeline'); bar = pg.locator('.tl-bar', has_text='Draw the shells'); c = mid(bar); drag(c, (c[0] + 84, c[1])); pg.mouse.up(); wait('bar moves both dates', lambda: (task('Draw the shells')['date'], task('Draw the shells')['deadline']) == (day(3), day(6)))
    c = mid(pg.locator('.tl-bar', has_text='Draw the shells').locator('.tl-end')); drag(c, (c[0] + 42, c[1])); pg.mouse.up(); wait('its end changes the deadline', lambda: (task('Draw the shells')['date'], task('Draw the shells')['deadline']) == (day(3), day(7))); pg.wait_for_timeout(6200); pg.screenshot(path=OUT + 'b8-timeline.png')
    view('Dashboard'); assert 'Doing' in pg.locator('.hbars').first.inner_text(); pg.screenshot(path=OUT + 'b9-dash.png')
    # --- mirror ---
    pg.locator('.sidebar').get_by_role('link', name='Crowknows').click(); pg.wait_for_selector('.card-t:has-text("From Sungka")'); print('ok   mirrored card on the other board'); pg.goto(URL + '/projects/table'); pg.wait_for_selector('.card-table >> text=Widget colours'); pg.screenshot(path=OUT + 'b10-all.png')
    # --- the archive ---
    pg.goto(URL + '/'); pg.wait_for_selector('.task:has-text("Widget colours")'); pg.goto(URL + '/projects'); menu('Options for Crowknows', 'Add to archive'); wait('project archived', lambda: proj('Crowknows').get('archived') and proj('Crowknows').get('archivedAt')); assert pg.locator('.tile', has_text='Crowknows').count() == 0
    pg.goto(URL + '/'); pg.wait_for_selector('h1'); pg.wait_for_timeout(400); assert pg.locator('.task', has_text='Widget colours').count() == 0; print('ok   its tasks leave Today')
    pg.goto(URL + '/projects/archive'); pg.wait_for_selector('.proj-row:has-text("Crowknows")'); pg.screenshot(path=OUT + 'b11-archive.png'); pg.locator('.proj-row', has_text='Crowknows').get_by_role('button', name='Restore').click(); wait('restored', lambda: not proj('Crowknows').get('archived'))

    # --- phone, dark ---
    m = b.new_context(viewport={'width': 360, 'height': 780}, timezone_id='Australia/Sydney', locale='en-AU', has_touch=True, is_mobile=True, color_scheme='dark', device_scale_factor=2); ph = m.new_page(); signin(ph, False)
    ph.goto(URL + '/projects'); ph.wait_for_selector('.tile'); assert fits(ph); ph.screenshot(path=OUT + 'c1-projects.png')
    ph.get_by_label('New project name').fill('Tokoy'); ph.get_by_role('button', name='Create board').tap(); ph.wait_for_selector('.board-col[aria-label="Done"]'); wait('new boards come with lists', lambda: [s['name'] for s in proj('Tokoy')['sections']] == ['To do', 'Doing', 'Done'])
    ph.locator('.board-col[aria-label="To do"]').get_by_label('Add a card').fill('First screen tomorrow p1 @ui'); ph.keyboard.press('Enter'); wait('card added in its list', lambda: inlist('First screen', 'Tokoy') == 'To do')
    ph.get_by_label('Move “First screen”').tap(); ph.wait_for_timeout(200); ph.screenshot(path=OUT + 'c2-cardmenu.png'); ph.locator('.menu[open]').get_by_role('button', name='Move to Done').tap(); wait('move to Done on a phone', lambda: task('First screen').get('completedAt'))
    ph.wait_for_selector('text=Every card here is done'); ph.screenshot(path=OUT + 'c3-finished.png'); ph.get_by_role('button', name='Add to archive').tap(); wait('finished project archived in one tap', lambda: proj('Tokoy').get('archived'))
    ph.goto(URL + '/projects/p1'); ph.wait_for_timeout(500); PV = ph.get_by_role('group', name='View')
    for v, f in [('Board', 'c4'), ('Outline', 'c5'), ('Table', 'c6'), ('Calendar', 'c7'), ('Timeline', 'c8'), ('Dashboard', 'c9')]:
        PV.get_by_role('button', name=v, exact=True).tap(); ph.wait_for_timeout(500); assert fits(ph), v; ph.screenshot(path=OUT + f'{f}-{v.lower()}.png')
    PV.get_by_role('button', name='Board', exact=True).tap(); ph.get_by_label('Project options').tap(); ph.wait_for_timeout(200); ph.screenshot(path=OUT + 'c10-menu.png'); ph.locator('.menu[open]').get_by_role('button', name='Automations').tap(); ph.wait_for_timeout(300); assert fits(ph); ph.screenshot(path=OUT + 'c11-rules.png')
    b.close()
print('ERRORS:', errors); assert not errors
