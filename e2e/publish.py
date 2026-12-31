"""Connecting pages, uploading, scheduling, results and retries, against a stand-in
for Post for Me on :8799. Needs a fresh data dir and the built server on :8787 with
MARGIN_POSTFORME_KEY=test and MARGIN_POSTFORME_URL=http://localhost:8799."""
import json, os, re, threading, time
from datetime import datetime, timedelta
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from playwright.sync_api import sync_playwright
URL = 'http://localhost:8787'; ME = 'http://localhost:8799'; OUT = os.environ.get('SHOTS', '/tmp/shots/'); errors = []
os.makedirs(OUT, exist_ok=True)
accounts, posts, results, puts = [], {}, {}, []

class PostForMe(BaseHTTPRequestHandler):
    def log_message(self, *a): pass
    def reply(self, code, d):
        self.send_response(code)
        for k, v in {'Access-Control-Allow-Origin': '*', 'Access-Control-Allow-Methods': '*', 'Access-Control-Allow-Headers': '*', 'Content-Type': 'application/json'}.items(): self.send_header(k, v)
        self.end_headers(); self.wfile.write(json.dumps(d).encode())
    def do_OPTIONS(self): self.reply(200, {})
    def handle_any(self):
        raw = self.rfile.read(int(self.headers.get('Content-Length') or 0)); p = self.path.split('?')[0].replace('/v1', ''); m = self.command
        if p.startswith('/up/'): puts.append(len(raw)); return self.reply(200, {})
        body = json.loads(raw) if raw else {}
        if p == '/social-accounts': return self.reply(200, {'data': accounts, 'meta': {'next': None}})
        if p == '/social-accounts/auth-url': return self.reply(200, {'url': 'https://example.com/login'})
        if p == '/media/create-upload-url': return self.reply(200, {'media_url': f'{ME}/m/{len(puts)}.mp4', 'upload_url': f'{ME}/up/{len(puts)}'})
        if p == '/social-post-results': return self.reply(200, {'data': results.get(re.search('post_id=([^&]+)', self.path)[1], [])})
        status = 'draft' if body.get('isDraft') else 'scheduled' if body.get('scheduled_at') else 'processing'
        if p == '/social-posts' and m == 'POST': x = {**body, 'id': f'sp_{len(posts) + 1}', 'status': status}; posts[x['id']] = x; return self.reply(201, x)
        if p == '/social-posts': return self.reply(200, {'data': []})
        i = p.split('/')[-1]
        if m == 'PUT': posts[i] = {**body, 'id': i, 'status': status}
        if m == 'DELETE': posts.pop(i, None); return self.reply(200, {'success': True})
        self.reply(200, posts[i]) if i in posts else self.reply(404, {})
    do_GET = do_POST = do_PUT = do_DELETE = handle_any
threading.Thread(target=ThreadingHTTPServer(('127.0.0.1', 8799), PostForMe).serve_forever, daemon=True).start()

def check(what, ok):
    print('ok  ' if ok else 'FAIL', what)
    if not ok: errors.append(what)

with sync_playwright() as pw:
    b = pw.chromium.launch(channel='chrome')
    ctx = b.new_context(viewport={'width': 360, 'height': 780}, timezone_id='Australia/Sydney', locale='en-AU', has_touch=True, is_mobile=True)
    p = ctx.new_page(); p.on('pageerror', lambda e: errors.append(str(e))); said = []
    p.on('dialog', lambda d: (said.append(d.message), d.accept('Noynoy Films') if d.type == 'prompt' else d.accept()))
    shot = lambda n, full=True: p.screenshot(path=f'{OUT}publish-{n}.png', full_page=full)
    wide = lambda: p.evaluate('document.documentElement.scrollWidth > innerWidth')
    p.goto(URL + '/publish'); p.get_by_text('Publishing runs on your Margin server').wait_for()
    p.evaluate("""async () => { const r = await (await fetch('/api/auth/signup', {method:'POST', headers:{'Content-Type':'application/json'}, body: JSON.stringify({email:'me@example.com', password:'correct horse battery', tz:'Australia/Sydney'})})).json(); localStorage.setItem('margin.token', r.token); localStorage.setItem('margin.email', 'me@example.com'); }""")

    # pages
    p.goto(URL + '/browse'); p.get_by_role('link', name='Publish').click(); p.get_by_role('link', name='Connect a page').click()
    ctx.route('https://example.com/**', lambda r: r.fulfill(body='login'))
    with ctx.expect_page() as other: p.get_by_role('button', name='TikTok').click()
    other.value.wait_for_url('**/login'); check('connecting opens the sign-in page', True)
    accounts += [{'id': f'spc_{n}', 'platform': n, 'username': 'Noynoy Films', 'status': 'connected', 'access_token': 'SECRET'} for n in ['youtube', 'facebook', 'instagram', 'tiktok', 'threads']] + [{'id': 'spc_yt2', 'platform': 'youtube', 'username': 'Philippine data channel', 'status': 'connected'}, {'id': 'spc_old', 'platform': 'facebook', 'username': 'Old page', 'status': 'disconnected'}]
    other.value.close(); p.bring_to_front(); p.get_by_role('button', name='Check again').click(); p.get_by_text('Philippine data channel').wait_for()
    for n in ['YouTube', 'Facebook', 'Instagram', 'TikTok', 'Threads']:
        p.get_by_label(f'Options for Noynoy Films on {n}').click(); p.get_by_role('button', name='Set brand').click(); p.wait_for_timeout(250)
    check('pages are grouped by brand', p.get_by_role('heading', name='Noynoy Films').count() == 1); check('pages fit a phone', not wide()); shot('pages')

    # a post
    p.get_by_role('link', name='Posts').click(); p.get_by_role('button', name='New post').click()
    p.get_by_role('button', name='Schedule').click(); check('missing parts are named', p.get_by_text('Add a video.').is_visible())
    p.locator('input[type=file]').set_input_files({'name': 'episode-3.mp4', 'mimeType': 'video/mp4', 'buffer': b'0' * 300_000})
    p.get_by_text('episode-3.mp4 is uploaded').wait_for(); check('the file goes straight to storage', puts == [300_000])
    p.get_by_label('Caption', exact=True).fill('Bakit laging trapik sa EDSA?\n#pinoy #animation')
    p.get_by_role('button', name='Choose all').first.click(); check('a brand is chosen in one tap', p.locator('.pub-picks input:checked').count() == 5)
    p.get_by_label(re.compile('^Title')).fill('Bakit laging trapik sa EDSA?'); check('no TikTok choice is made for you', p.locator('#tt-who').input_value() == '')
    p.get_by_role('button', name='Schedule').click(); check('TikTok visibility is required', p.get_by_text('Choose who can see it on TikTok.').is_visible()); check('nothing was sent yet', not posts)
    p.locator('#tt-who').select_option('public'); p.get_by_text('Different captions').click(); p.locator('#cap-spc_threads').fill('Short one for Threads')
    f, n = p.locator('.pub-foot').bounding_box(), p.locator('.bottom-nav').bounding_box(); check('the Schedule bar sits on the bottom bar', abs(f['y'] + f['height'] - n['y']) < 3)
    shot('composer'); check('the form fits a phone', not wide())
    p.go_back(); p.get_by_role('button', name='New post').click(); check('leaving and coming back keeps the work', 'EDSA' in p.get_by_label('Caption', exact=True).input_value())
    day = (datetime.now() + timedelta(days=2)).strftime('%Y-%m-%d'); p.get_by_label('Day').fill(day); p.get_by_label('Time').fill('18:30')
    p.get_by_role('button', name='Schedule').click(); p.locator('.pub-list').get_by_text('Bakit laging trapik').wait_for()
    x = posts['sp_1']; at = datetime.fromisoformat(x['scheduled_at'].replace('Z', '+00:00'))
    check('it is scheduled for the right moment', at.astimezone(__import__('zoneinfo').ZoneInfo('Australia/Sydney')).strftime('%Y-%m-%d %H:%M') == f'{day} 18:30')
    check('Threads gets its own caption', x['account_configurations'][0]['configuration']['caption'] == 'Short one for Threads')
    check('the main button is readable', p.get_by_role('button', name='New post').evaluate('e => getComputedStyle(e).color') == 'rgb(255, 255, 255)'); p.wait_for_timeout(400); shot('list')

    # change the time, then see it on the calendar
    p.locator('.pub-list a').first.click(); p.get_by_label('Time').fill('19:15'); p.get_by_role('button', name='Save changes').click(); p.get_by_text('7:15').first.wait_for()
    check('moving it keeps one post', len(posts) == 1)
    p.goto(URL + '/calendar'); p.get_by_role('button', name=re.compile('Post: Bakit')).first.wait_for(); shot('calendar', False)
    p.get_by_role('button', name=re.compile('Post: Bakit')).first.click(); p.get_by_role('heading', name='Scheduled post').wait_for(); check('the calendar opens the post', True)

    # post now, one page fails, try it again
    p.get_by_role('button', name='Post now').click(); check('posting now asks first', 'right now' in said[-1]); p.get_by_text('Posting now').first.wait_for()
    posts['sp_1']['status'] = 'processed'; results['sp_1'] = [{'post_id': 'sp_1', 'social_account_id': a['id'], 'success': a['id'] != 'spc_tiktok', 'error': 'Video is too short' if a['id'] == 'spc_tiktok' else None, 'platform_data': {'url': 'https://example.com/v'}} for a in accounts[:5]]
    p.get_by_text('Some pages failed').wait_for(timeout=60_000); p.locator('.pub-list a').first.click(); p.get_by_text('Video is too short').wait_for(); check('each page shows its own result', p.get_by_role('link', name='View').count() == 4); p.wait_for_timeout(4500); shot('results')
    p.get_by_role('button', name='Try the failed pages again').click(); p.get_by_role('heading', name='Draft').wait_for()
    check('a retry has only the failed page', p.locator('.pub-picks input:checked').count() == 1 and p.get_by_text('Choose a video').is_visible())
    check('login tokens never reach the browser', 'SECRET' not in p.evaluate("fetch('/api/publish',{headers:{Authorization:'Bearer '+localStorage.getItem('margin.token')}}).then(r=>r.text())"))

    p.set_viewport_size({'width': 1280, 'height': 860}); p.goto(URL + '/publish'); p.locator('.pub-list').first.wait_for(); shot('desktop', False)
    p.evaluate("document.documentElement.dataset.theme = 'dark'"); p.locator('.pub-list a').first.click(); p.wait_for_timeout(500); shot('dark', False)
    b.close()
print('\n'.join(errors) or 'all good'); raise SystemExit(bool(errors))
