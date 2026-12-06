"""Up next, folded habits and Find time. Needs a fresh data dir (MARGIN_DATA_DIR,
shared with the server) and the built server on :8787."""
import json, os, sqlite3, time
from datetime import datetime, timedelta
from zoneinfo import ZoneInfo
from playwright.sync_api import sync_playwright
URL = 'http://localhost:8787'; OUT = os.environ.get('SHOTS', '/tmp/shots/'); DB = os.environ['MARGIN_DATA_DIR'] + '/margin.db'; errors = []
Z = ZoneInfo('Australia/Sydney'); now = datetime.now(Z); day = lambda n: (now + timedelta(days=n)).strftime('%Y-%m-%d'); ms = lambda n, h, m=0: int((now + timedelta(days=n)).replace(hour=h, minute=m, second=0, microsecond=0).timestamp() * 1000)
def recs(kind):
    c = sqlite3.connect(DB); r = [json.loads(x[0]) for x in c.execute('select data from records where kind=? and deleted_at is null', (kind,))]; c.close(); return r
task = lambda t: next(x for x in recs('task') if x['title'] == t)
def wait(what, f):
    for _ in range(50):
        try:
            if f(): print('ok  ', what); return
        except (StopIteration, IndexError): pass
        time.sleep(.15)
    raise AssertionError(what)
fits = lambda pg: pg.evaluate('document.documentElement.scrollWidth') <= pg.viewport_size['width']
def signin(pg, new):
    pg.on('pageerror', lambda e: errors.append(str(e))); pg.goto(URL + '/settings'); pg.get_by_label('Email').fill('me@example.com'); pg.get_by_label('Password').fill('a long test password')
    if new: pg.wait_for_selector('text=no account yet')
    pg.get_by_role('button', name='Create account' if new else 'Sign in').last.click(); pg.wait_for_selector('text=Signed in as'); pg.wait_for_timeout(800)
with sync_playwright() as p:
    b = p.chromium.launch(channel='chrome', args=['--no-sandbox'])
    m = b.new_context(viewport={'width': 360, 'height': 780}, timezone_id='Australia/Sydney', locale='en-AU', has_touch=True, is_mobile=True); pg = m.new_page(); signin(pg, True)
    pg.goto(URL + '/habits')
    for h in ['Run', 'Read']: pg.get_by_label('Add a habit').fill(h); pg.keyboard.press('Enter'); pg.wait_for_selector(f'h1:has-text("{h}")'); pg.goto(URL + '/habits')
    pg.goto(URL + '/')
    for t in ['Write the report p2', 'Call the council', 'Tidy the desk']: pg.get_by_label('Add a task for today').fill(t); pg.keyboard.press('Enter')
    pg.locator('.habit-chip', has_text='Run').tap(); pg.wait_for_selector('text=Habits · 1 of 2'); print('ok   habits count up')
    pg.get_by_role('button', name='Choose what’s next').tap(); assert pg.locator('.pick').first.inner_text().startswith('Write the report'); pg.locator('.pick', has_text='Write the report').tap(); pg.wait_for_selector('.up-next .title:has-text("Write the report")'); assert pg.locator('section .tasks .task', has_text='Write the report').count() == 0; assert fits(pg); pg.screenshot(path=OUT + 't1-today.png'); wait('up next syncs', lambda: task('Write the report').get('nextAt'))
    pg.locator('.habit-chip', has_text='Read').tap(); pg.wait_for_selector('summary:has-text("Habits done · 2")'); pg.locator('summary', has_text='Habits done').tap(); pg.locator('.habit-chip', has_text='Read').tap(); pg.wait_for_selector('text=Habits · 1 of 2'); print('ok   finished habits fold, and can be unticked')
    pg.get_by_role('button', name='Choose another').tap(); pg.locator('.pick', has_text='Tidy the desk').tap(); wait('only one at a time', lambda: task('Tidy the desk').get('nextAt') and not task('Write the report').get('nextAt'))
    pg.get_by_role('button', name='Start focus').tap(); pg.wait_for_selector('.focus-task:has-text("Tidy the desk")'); pg.goto(URL + '/'); pg.wait_for_selector('.up-next >> text=Open the timer'); pg.locator('.up-next .check').tap(); pg.wait_for_selector('.up-next', state='detached'); pg.wait_for_selector('text=Choose what’s next'); print('ok   one tap to focus; done clears it')
    # --- find time ---
    pg.wait_for_timeout(700); c = sqlite3.connect(DB); uid = c.execute('select id from users').fetchone()[0]
    c.execute("insert into calendars(id,user_id,name,color,url,created_at,fetched_at) values('c1',?,'Work',0,'https://calendar.invalid/x.ics','2026','2026-12-07T00:00:00Z')", (uid,))
    for i, (a, z) in enumerate([(ms(1, 8), ms(1, 11)), (ms(1, 12), ms(1, 20, 30))]): c.execute('insert into cal_events values(?,?,?,?)', ('c1', a, z, json.dumps({'id': f'e{i}', 'title': 'Shift', 'allDay': False, 'start': a, 'end': z})))
    c.commit(); c.close()
    pg.locator('.task .body', has_text='Call the council').tap(); pg.get_by_role('button', name='Find time').tap(); pg.wait_for_selector('text=How long will it take?'); pg.get_by_role('button', name='45 min', exact=True).tap(); pg.get_by_label('Look from').fill(day(1)); pg.wait_for_selector('text=Around your tasks and calendar')
    first = pg.locator('.slot').first; assert 'Tomorrow 11am to 11:45am' in first.inner_text(), first.inner_text(); assert pg.locator('.slot').count() == 3; assert fits(pg); pg.screenshot(path=OUT + 't2-find.png')
    pg.get_by_role('button', name='More times').tap(); assert pg.locator('.slot').count() == 6; first.tap(); wait('one tap books it', lambda: (task('Call the council')['date'], task('Call the council')['time'], task('Call the council')['durationMin']) == (day(1), '11:00', 45))
    pg.locator('.toast', has_text='Booked').get_by_role('button', name='Undo').tap(); wait('undo', lambda: task('Call the council')['date'] == day(0) and not task('Call the council')['time'])
    pg.get_by_role('button', name='Find time').tap(); pg.get_by_role('button', name='45 min', exact=True).tap(); pg.get_by_label('Look from').fill(day(1)); pg.get_by_label('Not before').fill('13:00'); pg.get_by_label('Not after').fill('20:00'); pg.wait_for_timeout(400); assert 'Tomorrow' not in pg.locator('.slots').inner_text(); print('ok   hours respected and remembered')
    pg.get_by_role('button', name='Close', exact=True).tap(); pg.get_by_role('button', name='Do next').tap(); pg.get_by_role('button', name='Not next').wait_for(); pg.get_by_label('Close task').tap(); pg.wait_for_selector('.up-next .title:has-text("Call the council")'); m.set_offline(True); pg.locator('.up-next .body').tap(); pg.get_by_role('button', name='Find time').tap(); pg.get_by_role('button', name='30 min', exact=True).tap(); pg.get_by_label('Look from').fill(day(3)); pg.wait_for_selector('text=couldn’t be reached'); print('ok   says when the calendar can’t be checked'); m.set_offline(False)
    d = b.new_context(viewport={'width': 1280, 'height': 820}, timezone_id='Australia/Sydney', locale='en-AU'); dp = d.new_page(); signin(dp, False); dp.goto(URL + '/'); dp.wait_for_selector('.up-next .title:has-text("Call the council")'); dp.locator('.up-next .body').click(); dp.wait_for_timeout(400); dp.screenshot(path=OUT + 't3-desktop.png')
    b.close()
print('ERRORS:', errors); assert not errors
