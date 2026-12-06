"""Calendar: mouse drags on desktop, touch holds on a phone, outside events.
Needs a fresh data dir (MARGIN_DATA_DIR, shared with the server) and the built
server on :8787. Outside events are inserted directly, as if already fetched."""
import json, os, sqlite3, time
from datetime import datetime, timedelta
from zoneinfo import ZoneInfo
from playwright.sync_api import sync_playwright
URL = 'http://localhost:8787'; OUT = os.environ.get('SHOTS', '/tmp/shots/'); DB = os.environ['MARGIN_DATA_DIR'] + '/margin.db'
Z = ZoneInfo('Australia/Sydney'); now = datetime.now(Z); day = lambda n: (now + timedelta(days=n)).strftime('%Y-%m-%d')
ms = lambda n, h, m=0: int((now + timedelta(days=n)).replace(hour=h, minute=m, second=0, microsecond=0).timestamp() * 1000)
errors = []
def get(title):
    c = sqlite3.connect(DB); r = c.execute("select data from records where kind='task' and json_extract(data,'$.title')=?", (title,)).fetchone(); c.close(); return json.loads(r[0]) if r else {}
def check(title, date, t, dur=None):
    for _ in range(30):
        x = get(title); ok = (x.get('date'), x.get('time'), x.get('durationMin')) == (date, t, dur)
        if ok: print('ok  ', title, date, t, dur); return
        time.sleep(.2)
    raise AssertionError((title, x.get('date'), x.get('time'), x.get('durationMin'), 'wanted', date, t, dur))
def signin(pg, new):
    pg.on('pageerror', lambda e: errors.append(str(e))); pg.goto(URL + '/settings')
    pg.get_by_label('Email').fill('me@example.com'); pg.get_by_label('Password').fill('a long test password')
    if new: pg.wait_for_selector('text=no account yet')
    pg.get_by_role('button', name='Create account' if new else 'Sign in').last.click(); pg.wait_for_selector('text=Signed in as'); pg.wait_for_timeout(800)
def point(pg, date, minutes):
    """screen position of a time on the grid, scrolled into view"""
    pg.evaluate("m => { const s = document.querySelector('.cal-scroll'); s.scrollTop = m / 60 * 48 - 120 }", minutes); pg.wait_for_timeout(60)
    b = pg.locator(f'.cal-col[data-date="{date}"]').bounding_box(); return b['x'] + b['width'] / 2, b['y'] + minutes / 60 * 48
mid = lambda l: (lambda b: (b['x'] + b['width'] / 2, b['y'] + b['height'] / 2))(l.bounding_box())
with sync_playwright() as p:
    b = p.chromium.launch(channel='chrome', args=['--no-sandbox'])
    ctx = b.new_context(viewport={'width': 1280, 'height': 820}, timezone_id='Australia/Sydney', locale='en-AU'); pg = ctx.new_page(); signin(pg, True)
    pg.goto(URL + '/')
    for t in ['Plan the week today at 9am', 'Renew passport today', 'Stretch every day at 7:30am', 'Deep work today at 2pm for 90 min', (now + timedelta(days=6)).strftime('Book flights %-d %B at 2pm')]:
        pg.locator('.add-inline input').first.fill(t); pg.keyboard.press('Enter'); pg.wait_for_timeout(120)
    pg.goto(URL + '/inbox')
    for t in ['Buy running shoes', 'Draft the pickleball page p2']:
        pg.locator('.add-inline input').first.fill(t); pg.keyboard.press('Enter'); pg.wait_for_timeout(120)
    pg.wait_for_timeout(1200)
    c = sqlite3.connect(DB); uid = c.execute('select id from users').fetchone()[0]
    c.execute("insert into calendars(id,user_id,name,color,url,created_at,fetched_at) values('c1',?,'Work',0,'https://calendar.invalid/x.ics','2026','2026-12-07T00:00:00Z')", (uid,))
    c.execute("insert into calendars(id,user_id,name,color,url,created_at,fetched_at) values('c2',?,'Family',1,'https://calendar.invalid/y.ics','2026','2026-12-07T00:00:00Z')", (uid,))
    for cal, i, title, a, z in [('c1', 'e1', 'Team meeting', ms(0, 9, 15), ms(0, 10)), ('c2', 'e2', 'Dinner with friends', ms(1, 18), ms(1, 20)), ('c1', 'e3', 'Night shift', ms(2, 21), ms(3, 7, 30))]:
        c.execute('insert into cal_events values(?,?,?,?)', (cal, a, z, json.dumps({'id': i, 'title': title, 'allDay': False, 'start': a, 'end': z, 'location': 'Ward 3' if i == 'e3' else None})))
    c.execute('insert into cal_events values(?,?,?,?)', ('c2', ms(1, 0), ms(3, 0), json.dumps({'id': 'e4', 'title': 'Shirt sale', 'allDay': True, 'startDate': day(1), 'endDate': day(3)})))
    c.commit(); c.close()

    # --- desktop, mouse ---
    pg.goto(URL + '/calendar'); pg.get_by_role('button', name='3 days').click(); pg.wait_for_selector('.cal-block.event')
    blk = lambda t, page=pg: page.locator('.cal-block.task-b:not(.future)', has_text=t)
    def drag(src, dst):
        pg.mouse.move(*src); pg.mouse.down(); pg.mouse.move(src[0] + 6, src[1] + 6); pg.mouse.move(*dst, steps=8)
    x, y = point(pg, day(1), 600); drag(mid(pg.locator('.cal-chip', has_text='Buy running')), (x, y)); pg.screenshot(path=OUT + 'c1-drag.png'); pg.mouse.up()
    check('Buy running shoes', day(1), '10:00')
    x, y = point(pg, day(1), 600); bx = blk('Buy running').bounding_box(); drag((x, bx['y'] + 4), (mid(pg.locator(f'.cal-col[data-date="{day(0)}"]'))[0], bx['y'] + 4 + 48)); pg.mouse.up()
    check('Buy running shoes', day(0), '11:00')
    pg.wait_for_timeout(400); bx = blk('Buy running').bounding_box(); s = (bx['x'] + bx['width'] / 2, bx['y'] + bx['height'] - 3); drag(s, (s[0], s[1] + 24)); pg.mouse.up()
    check('Buy running shoes', day(0), '11:00', 60)
    pg.locator('.toast', has_text='now ends').get_by_role('button', name='Undo').click(); check('Buy running shoes', day(0), '11:00')
    drag(mid(pg.locator('.cal-mini', has_text='Renew passport')), mid(pg.locator(f'.cal-allday[data-date="{day(2)}"]'))); pg.mouse.up(); check('Renew passport', day(2), None)
    blk('Buy running').focus(); pg.keyboard.press('Alt+ArrowDown'); check('Buy running shoes', day(0), '11:15')
    drag(mid(blk('Buy running')), mid(pg.locator('.cal-tray .small').first)); pg.keyboard.press('Escape'); pg.mouse.up(); pg.wait_for_timeout(800); check('Buy running shoes', day(0), '11:15')
    drag(mid(blk('Buy running')), mid(pg.locator('.cal-tray .small').first)); pg.mouse.up(); check('Buy running shoes', None, None)
    # moving one occurrence keeps the repeat's rhythm; later ones can't be dragged
    point(pg, day(1), 450); fut = pg.locator('.cal-block.future', has_text='Stretch').first; drag(mid(fut), (mid(fut)[0], mid(fut)[1] + 96)); pg.mouse.up(); pg.wait_for_timeout(700)
    assert get('Stretch')['time'] == '07:30' and pg.locator('.cal-sheet').count() == 0
    if pg.get_by_label('Close task').count(): pg.get_by_label('Close task').click()
    # click an empty slot
    x, y = point(pg, day(1), 780); pg.wait_for_timeout(400); pg.mouse.click(x, y + 5); pg.get_by_placeholder('What needs doing?').fill('Call the bank'); pg.keyboard.press('Enter'); check('Call the bank', day(1), '13:00')
    pg.locator('.cal-block.event', has_text='Team meeting').click(); pg.wait_for_selector('text=From Work'); pg.keyboard.press('Escape')
    pg.get_by_role('button', name='Week', exact=True).click(); point(pg, day(0), 600); pg.wait_for_timeout(6500); pg.screenshot(path=OUT + 'c2-week.png')
    pg.get_by_role('button', name='Month', exact=True).click(); pg.wait_for_timeout(300)
    cell = pg.locator(f'.cal-cell[data-date="{day(4)}"]'); drag(mid(pg.locator('.cal-mini', has_text='Book flights')), mid(cell)); pg.mouse.up(); check('Book flights', day(4), '14:00')
    pg.wait_for_timeout(500); pg.screenshot(path=OUT + 'c3-month.png')

    # --- phone, touch ---
    m = b.new_context(viewport={'width': 360, 'height': 780}, timezone_id='Australia/Sydney', locale='en-AU', has_touch=True, is_mobile=True); ph = m.new_page(); signin(ph, False)
    ph.goto(URL + '/calendar'); ph.wait_for_selector('.cal-block.event'); assert ph.evaluate('document.documentElement.scrollWidth') <= 360
    cdp = m.new_cdp_session(ph); T = lambda kind, x=0, y=0: cdp.send('Input.dispatchTouchEvent', {'type': kind, 'touchPoints': [] if kind == 'touchEnd' else [{'x': x, 'y': y}]})
    def touch(src, dst, hold, shot=None):
        T('touchStart', *src); ph.wait_for_timeout(hold)
        for i in range(1, 11): T('touchMove', src[0] + (dst[0] - src[0]) * i / 10, src[1] + (dst[1] - src[1]) * i / 10); ph.wait_for_timeout(16)
        if shot: ph.screenshot(path=OUT + shot)
        T('touchEnd'); ph.wait_for_timeout(300)
    x, y = point(ph, day(1), 900); touch(mid(ph.locator('.cal-chip', has_text='Draft the')), (x, y), 420, 'c4-phone-drag.png'); check('Draft the pickleball page', day(1), '15:00')
    point(ph, day(0), 600); before = ph.evaluate("document.querySelector('.cal-scroll').scrollTop"); s = mid(blk('Plan the week', ph)); touch(s, (s[0], s[1] - 100), 20)
    ph.wait_for_timeout(600); assert ph.evaluate("document.querySelector('.cal-scroll').scrollTop") > before + 40; check('Plan the week', day(0), '09:00')  # a swipe scrolls
    point(ph, day(0), 600); s = mid(blk('Plan the week', ph)); touch(s, (s[0], s[1] + 96), 420); check('Plan the week', day(0), '11:00')
    blk('Plan the week', ph).tap(); ph.wait_for_selector('.detail.open'); ph.get_by_label('Close task').click()
    point(ph, day(0), 720); ph.wait_for_timeout(6500); ph.screenshot(path=OUT + 'c5-phone.png')
    ph.get_by_role('button', name='Month', exact=True).click(); ph.wait_for_timeout(300); ph.screenshot(path=OUT + 'c6-phone-month.png')
    m.set_offline(True); ph.get_by_role('button', name='3 days').click(); ph.wait_for_timeout(400); assert ph.locator('.cal-block.event').count() > 0; m.set_offline(False)
    ph.goto(URL + '/settings#calendars'); ph.wait_for_selector('text=Family'); ph.wait_for_timeout(500); ph.screenshot(path=OUT + 'c7-settings.png'); assert ph.evaluate('document.documentElement.scrollWidth') <= 360
    ph.get_by_label('Calendar link').fill('https://localhost/x'); ph.get_by_role('button', name='Add', exact=True).click(); ph.wait_for_selector('text=starts with https')
    ph.get_by_label('Show Family').uncheck(); ph.wait_for_timeout(500); ph.goto(URL + '/calendar'); ph.wait_for_timeout(1200); assert ph.get_by_text('Shirt sale').count() == 0
    b.close()
print('ERRORS:', errors); assert not errors
