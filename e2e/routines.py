"""Habits, focus timer and weekly review, with a sped-up clock.
Needs a fresh data dir (MARGIN_DATA_DIR, shared with the server) and the built
server on :8787."""
import json, os, sqlite3, time
from datetime import datetime, timedelta
from zoneinfo import ZoneInfo
from playwright.sync_api import sync_playwright
URL = 'http://localhost:8787'; OUT = os.environ.get('SHOTS', '/tmp/shots/'); DB = os.environ['MARGIN_DATA_DIR'] + '/margin.db'
Z = ZoneInfo('Australia/Sydney'); now = datetime.now(Z); day = lambda n: (now + timedelta(days=n)).strftime('%Y-%m-%d')
errors = []
def recs(kind):
    c = sqlite3.connect(DB); r = [json.loads(x[0]) for x in c.execute('select data from records where kind=? and deleted_at is null', (kind,))]; c.close(); return r
def wait(what, f, pg):
    for _ in range(40):
        try:
            if f(): print('ok  ', what); return
        except (IndexError, KeyError, StopIteration): pass
        pg.clock.run_for(300); time.sleep(.1)
    raise AssertionError(what)
task = lambda t: next(x for x in recs('task') if x['title'] == t)
fits = lambda pg: pg.evaluate('document.documentElement.scrollWidth') <= pg.viewport_size['width']
def signin(pg, new):
    pg.on('pageerror', lambda e: errors.append(str(e))); pg.goto(URL + '/settings'); pg.get_by_label('Email').fill('me@example.com'); pg.get_by_label('Password').fill('a long test password')
    if new: pg.wait_for_selector('text=no account yet')
    pg.get_by_role('button', name='Create account' if new else 'Sign in').last.click(); pg.wait_for_selector('text=Signed in as'); time.sleep(.5)
with sync_playwright() as p:
    b = p.chromium.launch(channel='chrome', args=['--no-sandbox'])
    ctx = b.new_context(viewport={'width': 360, 'height': 780}, timezone_id='Australia/Sydney', locale='en-AU', has_touch=True, is_mobile=True); pg = ctx.new_page()
    signin(pg, True); pg.clock.install()
    # --- habits ---
    pg.goto(URL + '/browse'); pg.get_by_role('link', name='Habits').tap()
    pg.get_by_label('Add a habit').fill('Morning run'); pg.keyboard.press('Enter'); pg.wait_for_selector('h1:has-text("Morning run")')
    pg.locator('.heat button[title="Yesterday"]').tap(); pg.locator(f'.heat button:not([disabled])').nth(-3).tap(); pg.locator('.heat button[title="Today"]').tap(); pg.wait_for_selector('.stat-line:has-text("3 days in a row")'); assert fits(pg)
    pg.get_by_label('Remind me at').fill('06:30'); wait('habit saved with history', lambda: recs('habit')[0]['time'] == '06:30' and sum(d['done'] for d in recs('habitDay')) == 3, pg); pg.screenshot(path=OUT + 'h1-habit.png')
    pg.get_by_label('All habits').tap(); pg.get_by_label('Add a habit').fill('Read 10 pages'); pg.keyboard.press('Enter'); pg.get_by_label('How often').select_option('times'); pg.get_by_label('Times a week').select_option('2'); pg.get_by_label('All habits').tap(); pg.wait_for_selector('text=0 of 2'); assert fits(pg); pg.screenshot(path=OUT + 'h2-habits.png')
    pg.goto(URL + '/'); pg.locator('.habit-chip', has_text='Read 10').tap(); pg.wait_for_selector('text=Habits · 2 of 2'); wait('ticked from Today', lambda: sum(d['done'] for d in recs('habitDay')) == 4, pg)
    # --- focus ---
    for t in ['Write the report', 'Tidy the desk']: pg.get_by_label('Add a task for today').fill(t); pg.keyboard.press('Enter')
    pg.screenshot(path=OUT + 'h3-today.png')
    pg.locator('.task .body', has_text='Write the report').tap(); pg.locator('.detail').get_by_role('link', name='Focus').tap(); pg.wait_for_selector('.focus-dial'); assert pg.get_by_label('Working on').locator('option:checked').inner_text() == 'Write the report'
    pg.get_by_role('button', name='Start', exact=True).tap(); pg.clock.run_for(10 * 60_000); assert pg.get_by_role('timer').inner_text() == '15:00'; pg.screenshot(path=OUT + 'h4-focus.png'); print('ok   counts down')
    pg.get_by_role('button', name='Pause').tap(); pg.clock.run_for(5 * 60_000); assert pg.get_by_role('timer').inner_text() == '15:00'; pg.get_by_role('button', name='Resume').tap(); print('ok   pause holds')
    pg.locator('.bottom-nav').get_by_text('Calendar').tap(); pg.wait_for_selector('.focus-bar:has-text("Write the report")'); assert fits(pg); pg.screenshot(path=OUT + 'h5-bar.png')
    pg.reload(); pg.wait_for_selector('.focus-bar'); pg.clock.run_for(15 * 60_000 + 1500); pg.wait_for_selector('.focus-bar.break'); wait('session logged once on the task', lambda: task('Write the report')['actualMin'] == 25 and [f['minutes'] for f in recs('focus')] == [25], pg)
    pg.locator('.focus-bar').tap(); pg.get_by_role('button', name='Skip the break').tap(); pg.clock.run_for(8 * 60_000); pg.get_by_role('button', name='Finish the task').tap(); wait('stopping early keeps the time', lambda: task('Write the report')['actualMin'] == 33 and task('Write the report')['completedAt'], pg)
    # the app is closed when the session ends
    pg.get_by_role('button', name='Start', exact=True).tap(); pg.goto('about:blank'); pg.clock.fast_forward(3 * 3600_000); pg.goto(URL + '/focus'); pg.wait_for_selector('text=Ready'); wait('a session that ended while closed counts in full', lambda: sorted(f['minutes'] for f in recs('focus')) == [8, 25, 25], pg)
    pg.get_by_label('Remove 8 minutes on Write the report').tap(); wait('removing a session takes its time off', lambda: task('Write the report')['actualMin'] == 25, pg); pg.locator('.toast', has_text='Removed').get_by_role('button', name='Undo').tap(); wait('undo puts it back', lambda: task('Write the report')['actualMin'] == 33, pg); pg.clock.run_for(7000); assert fits(pg); pg.screenshot(path=OUT + 'h6-focus-log.png', full_page=True)
    # --- review ---
    pg.goto(URL + '/review'); pg.wait_for_selector('h1:has-text("Look back")'); later = pg.get_by_label('Later week')
    if later.is_enabled(): later.tap()
    pg.wait_for_selector('.stats:has-text("58 min")'); pg.wait_for_selector('.task:has-text("Write the report")'); assert fits(pg); pg.screenshot(path=OUT + 'h7-review.png')
    for s in ['Inbox', 'Overdue', 'Week ahead']: pg.get_by_role('button', name='Next: ' + s).tap(); pg.wait_for_selector(f'h1:has-text("{s}")')
    pg.get_by_label('Add a task for').fill('Book the venue'); pg.keyboard.press('Enter'); pg.get_by_label('Make P1: “Book the venue”').tap(); wait('starred as P1', lambda: task('Book the venue')['priority'] == 1, pg); pg.screenshot(path=OUT + 'h8-ahead.png')
    pg.get_by_role('button', name='Next: Finish').tap(); pg.get_by_label('What went well?').fill('Slept **well**'); pg.reload(); pg.wait_for_selector('h1:has-text("Finish")'); assert pg.get_by_label('What went well?').input_value() == 'Slept **well**'; print('ok   a half-done review is kept')
    pg.get_by_role('button', name='Remind me on Sundays').tap(); wait('weekly task', lambda: task('Weekly review')['recurrence']['byDay'] == [0] and task('Weekly review')['time'] == '17:00', pg); assert pg.get_by_role('button', name='Remind me on Sundays').count() == 0
    pg.get_by_role('button', name='Save review').tap(); pg.wait_for_selector('.editor'); n = lambda: next(x for x in recs('note') if 'weekly-review' in x['tags']); wait('review saved as a note', lambda: {'Slept **well**', 'Book the venue', 'Write the report', 'Focused for 58 min'} <= {x['text'] for x in n()['blocks']}, pg); pg.clock.run_for(7000); pg.screenshot(path=OUT + 'h9-note.png')
    # --- desktop, second device ---
    d = b.new_context(viewport={'width': 1280, 'height': 820}, timezone_id='Australia/Sydney', locale='en-AU'); dp = d.new_page(); signin(dp, False); dp.goto(URL + '/habits'); dp.wait_for_selector('.habit:has-text("3 days in a row")'); dp.screenshot(path=OUT + 'h10-desktop.png')
    dp.locator('.habit-name', has_text='Read 10').click(); dp.get_by_label('Habit options').click(); dp.get_by_role('button', name='Pause this habit').click(); dp.wait_for_selector('text=Paused. Its history'); dp.wait_for_timeout(800); dp.goto(URL + '/'); dp.wait_for_selector('text=Habits · 1 of 1'); print('ok   synced and paused')
    b.close()
print('ERRORS:', errors); assert not errors
