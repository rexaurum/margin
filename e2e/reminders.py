"""Reminders and overdue rescheduling on a phone-sized screen.
Needs a fresh data dir and the built server on :8787. The push service itself
is stubbed; the service worker, its buttons and the server are real."""
import json, os, base64, hashlib, hmac, sqlite3, time
from datetime import datetime, timedelta
from zoneinfo import ZoneInfo
from playwright.sync_api import sync_playwright
URL = 'http://localhost:8787'; OUT = os.environ.get('SHOTS', '/tmp/shots/'); DB = os.environ['MARGIN_DATA_DIR'] + '/margin.db'
errors = []
STUB = """
const fake = { endpoint: 'https://fcm.googleapis.com/fcm/send/e2e', options: {}, unsubscribe: async () => { window.__sub = null; return true; },
  toJSON() { return { endpoint: this.endpoint, keys: { p256dh: 'k', auth: 'a' } }; } };
PushManager.prototype.subscribe = async function (o) { fake.options = { applicationServerKey: o.applicationServerKey.buffer }; window.__sub = fake; return fake; };
PushManager.prototype.getSubscription = async () => window.__sub || null;
"""
def click(sw, action):
    sw.evaluate("""async (action) => { const [n] = await self.registration.getNotifications();
      self.dispatchEvent(new NotificationEvent('notificationclick', { notification: n, action })); }""", action)
def token(tid, date):
    c = sqlite3.connect(DB); key = c.execute("select value from meta where key='push_act_key'").fetchone()[0]; uid = c.execute('select id from users').fetchone()[0]; c.close()
    b64 = lambda b: base64.urlsafe_b64encode(b).decode().rstrip('=')
    body = b64(json.dumps({'u': uid, 't': tid, 'o': date, 'k': f'{tid}:{time.time()}', 'x': int(time.time() * 1000) + 60000}).encode())
    return body + '.' + b64(hmac.new(key.encode(), body.encode(), hashlib.sha256).digest())
with sync_playwright() as p:
    b = p.chromium.launch(channel='chrome', args=['--no-sandbox'])
    ctx = b.new_context(viewport={'width': 360, 'height': 780}, timezone_id='Australia/Sydney', locale='en-AU', has_touch=True, is_mobile=True, permissions=['notifications'])
    ctx.add_init_script(STUB)
    pg = ctx.new_page(); pg.on('pageerror', lambda e: errors.append(str(e)))
    pg.goto(URL + '/settings')
    pg.wait_for_selector('text=Your Margin server sends the reminders')
    pg.get_by_label('Email').fill('me@example.com'); pg.get_by_label('Password').fill('a long test password')
    pg.get_by_role('button', name='Create account').last.click(); pg.wait_for_selector('text=Signed in as')
    pg.get_by_role('button', name='Turn on reminders').click(); pg.wait_for_selector('text=arrive here even when')
    pg.get_by_role('heading', name='Reminders on this device').scroll_into_view_if_needed(); pg.screenshot(path=OUT + 'r1-settings.png')

    now = datetime.now(ZoneInfo('Australia/Sydney')); day = lambda n: (now + timedelta(days=n)).strftime('%Y-%m-%d')
    pg.goto(URL + '/')
    def add(text):
        pg.locator('.add-inline input').first.fill(text); pg.keyboard.press('Enter'); pg.wait_for_timeout(150)
    for t in ['Pay the electricity bill', 'Call Ana about the venue booking at 3pm', 'Water the plants']: add(t)
    for title in ['Pay the electricity bill', 'Call Ana about the venue booking', 'Water the plants']:
        pg.locator('.task .body', has_text=title).click()
        pg.locator('#f-date').fill(day(-2)); pg.get_by_label('Close task').click()
    pg.wait_for_selector('text=Overdue · 3'); pg.wait_for_timeout(6500); pg.screenshot(path=OUT + 'r2-overdue.png')
    assert pg.evaluate('document.documentElement.scrollWidth') <= 360
    pg.get_by_role('button', name='Move “Water the plants” to today').click(); pg.wait_for_selector('text=Overdue · 2')
    pg.get_by_role('group', name='Move all overdue tasks').get_by_role('button', name='Tomorrow').click()
    pg.wait_for_selector('text=Moved 2 tasks to tomorrow'); assert pg.locator('#h-overdue').count() == 0
    pg.locator('.toast', has_text='Moved 2 tasks').get_by_role('button', name='Undo').click(); pg.wait_for_selector('text=Overdue · 2')
    pg.get_by_role('group', name='Move all overdue tasks').get_by_role('button', name='Today').click(); pg.wait_for_timeout(1500)

    # a push arrives; use its buttons
    tid = sqlite3.connect(DB).execute("select id from records where data like '%Call Ana%'").fetchone()[0]
    sw = ctx.service_workers[0]; cdp = ctx.new_cdp_session(pg); regs = []
    cdp.on('ServiceWorker.workerRegistrationUpdated', lambda e: regs.extend(e['registrations'])); cdp.send('ServiceWorker.enable'); pg.wait_for_timeout(300)
    def push():
        cdp.send('ServiceWorker.deliverPushMessage', {'origin': URL, 'registrationId': regs[0]['registrationId'], 'data': json.dumps({'title': 'Call Ana', 'body': 'Today 3pm', 'tag': 'x', 'url': f'/?task={tid}', 'act': token(tid, day(0)), 'api': ''})})
        pg.wait_for_timeout(500)
    shown = lambda: sw.evaluate("async () => (await self.registration.getNotifications()).map(n => [n.title, n.body, n.actions.map(a => a.title)])")
    push(); print('notification:', shown()); assert shown()[0][2] == ['Done', 'Snooze 10 min']
    sw.evaluate("() => { self.__f = self.fetch; self.fetch = async () => { throw new Error('offline'); }; }")
    click(sw, 'done'); pg.wait_for_timeout(500); print('offline:', shown()); assert 'Couldn’t' in shown()[0][1]
    sw.evaluate("() => { self.fetch = self.__f; }")
    click(sw, 'snooze'); pg.wait_for_timeout(1500); assert shown() == []
    push(); click(sw, ''); pg.wait_for_selector('text=Snoozed until')   # plain tap opens the task
    pg.get_by_text('Snoozed until').scroll_into_view_if_needed(); pg.wait_for_timeout(6500); pg.screenshot(path=OUT + 'r3-detail.png')
    pg.get_by_label('Close task').click()
    push(); click(sw, 'done'); pg.wait_for_selector('summary:has-text("Done today")')
    assert pg.locator('section .task', has_text='Call Ana').count() == 0
    pg.goto(URL + '/settings')
    b.close()
print('ERRORS:', errors); assert not errors
