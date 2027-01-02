"""Social Studio from connecting to results, against pretend platforms.
npm run build && npx tsx e2e/studio-server.ts /tmp/fresh-dir   # then: python3 e2e/studio.py"""
import os, re, subprocess, time
from datetime import datetime, timedelta
from urllib.parse import parse_qs, urlparse
from playwright.sync_api import sync_playwright
URL = 'http://localhost:8787'; OUT = os.environ.get('SHOTS', '/tmp/shots/'); errors = []; os.makedirs(OUT, exist_ok=True)
VIDEO, PIC = OUT + 'episode-3.mp4', OUT + 'wide.png'
subprocess.run(['ffmpeg', '-y', '-loglevel', 'error', '-f', 'lavfi', '-i', 'testsrc2=size=540x960:rate=30:duration=9', '-f', 'lavfi', '-i', 'sine=frequency=300:duration=9', '-c:v', 'libx264', '-x264-params', 'nal-hrd=cbr', '-b:v', '12M', '-minrate', '12M', '-maxrate', '12M', '-bufsize', '24M', '-pix_fmt', 'yuv420p', '-movflags', '+faststart', '-c:a', 'aac', VIDEO], check=True)
subprocess.run(['ffmpeg', '-y', '-loglevel', 'error', '-f', 'lavfi', '-i', 'mandelbrot=size=2400x1600', '-frames:v', '1', PIC], check=True)

def check(what, ok):
    print('ok  ' if ok else 'FAIL', what)
    if not ok: errors.append(what)

with sync_playwright() as pw:
    b = pw.chromium.launch(channel='chrome')
    ctx = b.new_context(viewport={'width': 390, 'height': 800}, timezone_id='Australia/Sydney', locale='en-AU', has_touch=True, is_mobile=True, permissions=['clipboard-read', 'clipboard-write'])
    ctx.route(re.compile(r'^https://'), lambda r: r.fulfill(body=''))
    p = ctx.new_page(); p.on('pageerror', lambda e: errors.append(str(e))); said = []
    p.on('console', lambda m: errors.append(m.text) if m.type == 'error' and not re.search('40\\d|ERR_FAILED', m.text) else None)
    p.on('dialog', lambda d: (said.append(d.message), d.accept()))
    shot = lambda n, full=True: p.screenshot(path=f'{OUT}studio-{n}.png', full_page=full)
    fits = lambda what: check(f'{what} fits the screen', not p.evaluate('document.documentElement.scrollWidth > innerWidth || document.querySelector("main").scrollWidth > document.querySelector("main").clientWidth + 1'))
    sent = lambda: p.evaluate("fetch('/api/test/sent').then(r=>r.json())")
    api = lambda path='': p.evaluate("path => fetch('/api/social'+path,{headers:{Authorization:'Bearer '+localStorage.getItem('margin.token')}}).then(r=>r.text())", path)
    p.goto(URL + '/studio'); p.get_by_text('Social Studio posts from your Margin server').wait_for(); check('signed out, it says what it needs', True)
    p.evaluate("""async () => { const r = await (await fetch('/api/auth/signup', {method:'POST', headers:{'Content-Type':'application/json'}, body: JSON.stringify({email:'me@example.com', password:'correct horse battery', tz:'Australia/Sydney'})})).json(); localStorage.setItem('margin.token', r.token); localStorage.setItem('margin.email', 'me@example.com'); }""")
    p.goto(URL + '/browse'); p.get_by_role('link', name='Social Studio').click(); p.get_by_role('link', name='Connect an account').wait_for(); shot('start')

    # accounts
    p.get_by_role('link', name='Connect an account').click(); p.get_by_role('button', name='Connect Bluesky').click()
    p.get_by_label('Handle').fill('noynoy.bsky.social'); p.get_by_label('App password').fill('wrong-one'); p.get_by_role('button', name='Connect', exact=True).click(); p.get_by_text('didn’t accept that handle').wait_for()
    p.get_by_label('App password').fill('good-pass'); p.get_by_role('button', name='Connect', exact=True).click(); p.locator('.pub-acc').get_by_text('Noynoy Films').first.wait_for()
    for name, idl, secret in [('YouTube', 'Client ID', 'Client secret'), ('TikTok', 'Client key', 'Client secret'), ('Facebook', 'App ID', 'App secret')]:
        p.get_by_role('button', name=f'Set up {name}').click(); p.get_by_text(f'/api/social/callback/{name.lower()}').wait_for()
        if name == 'YouTube': shot('setup', False); fits('setup')
        p.get_by_label(idl, exact=True).fill('my-id'); p.get_by_label(secret, exact=True).fill('my-secret'); p.get_by_role('button', name='Save', exact=True).click()
        with ctx.expect_page() as tab: p.get_by_role('button', name=f'Connect {name}').click()
        tab.value.get_by_text('You can close this tab').wait_for()
        if name == 'YouTube': tab.value.screenshot(path=f'{OUT}studio-connected.png')
        tab.value.close(); p.bring_to_front(); p.evaluate("window.dispatchEvent(new Event('focus'))"); p.get_by_label(f'Options for Noynoy Films on {name}').wait_for()
    check('four platforms are connected through their own sign-in', p.locator('.pub-acc details.menu').count() == 4)
    p.get_by_role('button', name='New brand').click(); p.get_by_label('Name').fill('Noynoy Films'); p.get_by_label('Usual hashtags').fill('#pinoy #stickman'); p.get_by_role('button', name='Save', exact=True).click()
    for n in ['Bluesky', 'YouTube', 'TikTok']: p.get_by_label(f'Options for Noynoy Films on {n}').click(); p.get_by_role('button', name='Move to Noynoy Films').click(); p.wait_for_timeout(250)
    p.wait_for_timeout(300); shot('accounts'); fits('accounts')
    check('no login or secret reaches this device', not re.search('SECRET|my-secret|good-pass', api() + api('/apps')))

    # a post
    p.goto(URL + '/studio/new'); p.get_by_role('button', name='Schedule', exact=True).click(); check('it names what’s missing', p.get_by_text('Choose at least one account.').is_visible())
    p.get_by_role('button', name='Choose all').click(); check('a brand is chosen at once, with its hashtags', p.locator('.pub-picks input:checked').count() == 3 and p.get_by_label('Hashtags', exact=True).input_value() == '#pinoy #stickman')
    p.get_by_label('Caption', exact=True).fill('Bakit laging trapik sa EDSA?\nPanoorin hanggang dulo.')
    ctx.set_offline(False); drop = {'n': 0}
    def flaky(r):
        drop['n'] += 1; r.abort() if drop['n'] == 2 else r.continue_()
    p.route('**/api/social/media/*/data*', flaky)
    p.locator('.pub-form input[type=file]').first.set_input_files(VIDEO); p.locator('.st-strip img').first.wait_for(timeout=60_000); p.unroute('**/api/social/media/*/data*')
    size = os.path.getsize(VIDEO); m = __import__('json').loads(api())['media'][0]; check(f'a {size // 1_000_000} MB video survives a dropped connection, whole', m['ready'] and m['size'] == size and drop['n'] >= 3); check('its shape and length are known', (m['width'], m['height'], round(m['duration'])) == (540, 960, 9))
    p.get_by_label(re.compile('^Title')).fill('Bakit laging trapik sa EDSA?'); p.get_by_label('Is it made for kids?').select_option('false')
    p.get_by_text('Change it for one account').click(); p.get_by_label('Caption for Noynoy Films on Bluesky').fill('Maikling bersyon para dito.'); p.get_by_text('YouTube will show this as a Short').wait_for()
    check('the preview follows the account', p.locator('.pv').count() == 1); p.wait_for_timeout(500); shot('composer'); fits('composer')
    f, n = p.locator('.pub-foot').bounding_box(), p.locator('.bottom-nav').bounding_box(); check('the buttons sit on the bottom bar', abs(f['y'] + f['height'] - n['y']) < 3)
    p.go_back(); p.goto(URL + '/studio'); p.get_by_role('link', name='New post').click()
    p.goto(URL + '/studio/new') if not p.get_by_label('Caption', exact=True).is_visible() else None
    # work in progress lives in memory, so write it again after the reload above
    def write(text, plats, video=True):
        for x in plats: p.locator('.pub-picks label', has=p.get_by_label(x, exact=True)).locator('input').check()
        p.get_by_label('Caption', exact=True).fill(text)
        if video: p.get_by_role('button', name='From the library').click(); p.locator('.st-grid button').first.click(); p.get_by_role('button', name='Done').click()
        if 'YouTube' in plats: p.get_by_label(re.compile('^Title')).fill(text.split('\n')[0]); p.get_by_label('Is it made for kids?').select_option('false')
    write('Bakit laging trapik sa EDSA?', ['YouTube', 'TikTok', 'Bluesky']); day = (datetime.now() + timedelta(days=2)).strftime('%Y-%m-%d'); p.get_by_label('Day', exact=True).fill(day); p.get_by_label('Time', exact=True).fill('18:30'); p.get_by_label('Time zone').select_option('Asia/Manila'); check('it shows your own time too', p.get_by_text(re.compile('That’s .* for you')).is_visible())
    p.get_by_role('link', name='All posts').click(); p.get_by_role('link', name='New post').click(); check('leaving and coming back keeps the work', 'EDSA' in p.get_by_label('Caption', exact=True).input_value())
    p.get_by_role('button', name='Schedule', exact=True).click(); p.locator('.pub-list').get_by_text('Bakit laging trapik').wait_for(); check('nothing was sent early', not any('init' in s['path'] or 'createRecord' in s['path'] for s in sent())); p.wait_for_timeout(600); shot('list'); fits('list')

    # the calendar: hold and drag to another day
    p.get_by_role('link', name='Calendar').first.click(); chip = p.locator('.st-chip').first; chip.wait_for(); chip.scroll_into_view_if_needed()
    frm = p.locator('.st-chip').first.evaluate('e => e.closest("[data-day]").dataset.day'); to = (datetime.fromisoformat(frm) + timedelta(days=1)).strftime('%Y-%m-%d')
    a, z = chip.bounding_box(), p.locator(f'[data-day="{to}"]').bounding_box(); cdp = ctx.new_cdp_session(p); pt = lambda x, y: [{'x': x, 'y': y}]
    cdp.send('Input.dispatchTouchEvent', {'type': 'touchStart', 'touchPoints': pt(a['x'] + 9, a['y'] + 6)}); p.wait_for_timeout(450)
    for k in range(1, 6): cdp.send('Input.dispatchTouchEvent', {'type': 'touchMove', 'touchPoints': pt(a['x'] + 9 + (z['x'] + 20 - a['x'] - 9) * k / 5, a['y'] + 6 + (z['y'] + 40 - a['y'] - 6) * k / 5)}); p.wait_for_timeout(40)
    cdp.send('Input.dispatchTouchEvent', {'type': 'touchEnd', 'touchPoints': []}); p.get_by_text('Moved to').wait_for(); check('holding and dragging moves it a day', p.locator(f'[data-day="{to}"] .st-chip').count() == 1); p.wait_for_timeout(500); shot('calendar'); fits('calendar')
    p.goto(URL + '/calendar'); p.get_by_role('button', name='Later').click(); p.get_by_role('button', name=re.compile('Post: Bakit')).first.wait_for(); check('it’s on Margin’s own calendar too', True)
    p.get_by_role('button', name=re.compile('Post: Bakit')).first.click(); p.get_by_role('heading', name='Scheduled post').wait_for()

    # post now, for real (to the pretend platforms)
    p.get_by_role('button', name='Post now').click(); check('posting now asks first', 'right now' in said[-1]); p.get_by_role('heading', name='Finish it in TikTok').wait_for(timeout=60_000); s = sent()
    check('YouTube got the whole file', any(x['path'].startswith('/upload/youtube') and x['body'].get('bytes') == size for x in s)); check('TikTok’s next step is spelled out', p.get_by_text('It’s in your TikTok inbox').is_visible() and p.get_by_role('button', name='Copy caption').is_visible()); check('each account has a receipt', p.get_by_role('link', name='View').count() == 2)
    n = len([x for x in s if x['path'].endswith('createRecord')]); p.wait_for_timeout(4000); check('and it went out once', n == 1 and len([x for x in sent() if x['path'].endswith('createRecord')]) == 1); p.get_by_text('What happened').click(); p.locator('.st-log li').first.wait_for(); shot('receipt'); fits('receipt')

    # one account refuses
    p.goto(URL + '/studio/new'); write('Text only, with a link', ['Bluesky', 'Facebook'], video=False); p.get_by_label('Link', exact=True).fill('https://example.com/a'); p.get_by_role('button', name='Post now').click(); p.get_by_role('heading', name='Needs a look').wait_for(timeout=30_000)
    check('the reason is the platform’s own', p.get_by_text('Pretend Facebook says no.').first.is_visible()); check('only the failed one is offered again', p.get_by_role('button', name='Try that one again').is_visible())
    # a lost answer
    p.goto(URL + '/studio/new'); write('An answer goes missing', ['Bluesky'], video=False); p.evaluate("fetch('/api/test/lose',{method:'POST'})"); p.get_by_role('button', name='Post now').click(); p.get_by_text('Checking whether it went out').wait_for(timeout=20_000); check('a lost answer is checked, not repeated', len([x for x in sent() if x['path'].endswith('createRecord')]) == 3)

    # from a note
    p.goto(URL + '/notes'); p.evaluate("location.href='/?capture=1'"); p.get_by_role('button', name='Note', exact=True).click(); p.get_by_placeholder(re.compile('Title|title')).first.fill('Rice prices'); p.locator('.capture-input').fill('Regular milled rice is P45 a kilo.'); p.get_by_role('button', name=re.compile('Save')).first.click(); p.wait_for_timeout(700)
    p.goto(URL + '/notes'); p.get_by_text('Rice prices').first.click(); p.get_by_label('Note actions').click(); p.get_by_role('menuitem', name='Make a social post').click(); p.get_by_label('Caption', exact=True).wait_for(); check('a note becomes a post, and links back', 'P45' in p.get_by_label('Caption', exact=True).input_value() and p.get_by_role('link', name='Rice prices').is_visible())
    p.get_by_role('button', name='Writing help').click(); p.get_by_role('button', name='Copy a request for your assistant').click(); check('it hands over to your assistant without a key', 'draft_social_post' in p.evaluate('navigator.clipboard.readText()')); p.get_by_role('button', name='Close').click()
    p.get_by_label('Post options').click(); p.get_by_role('button', name='Save as a template').click(); p.get_by_label('Name').fill('Price update'); p.get_by_role('button', name='Save', exact=True).click(); p.get_by_text('Template saved').wait_for(); p.get_by_role('button', name='Save draft').click(); p.get_by_text('Drafts · 1').wait_for()

    # several at once, and repeating
    p.get_by_label('More ways to post').click(); p.get_by_role('button', name='Schedule several').click(); p.get_by_label('Paste captions').fill('Una\n\nPangalawa\n\nPangatlo'); p.get_by_role('button', name='Add these captions').click(); p.locator('.pub-picks label', has=p.get_by_label('Bluesky', exact=True)).locator('input').check(); p.get_by_label('Times').fill('09:00, 18:00'); check('slots fill in order', p.locator('.st-lines li').count() == 3 and '9am' in p.locator('.st-lines li').nth(0).inner_text() and '6pm' in p.locator('.st-lines li').nth(1).inner_text()); shot('bulk'); fits('bulk'); p.get_by_role('button', name='Schedule 3 posts').click(); p.get_by_text('Pangatlo').first.wait_for()
    p.goto(URL + '/studio/repeat/new'); p.get_by_label('Name').fill('Friday tip'); p.locator('.pub-picks label', has=p.get_by_label('Bluesky', exact=True)).locator('input').check(); p.get_by_label('Caption 1', exact=True).fill('Tip one'); p.get_by_role('button', name='Another caption').click(); p.get_by_label('Caption 2', exact=True).fill('Tip two'); p.get_by_label('Monday').click(); p.get_by_label('Friday').click(); shot('repeat'); fits('repeating'); p.get_by_role('button', name='Start', exact=True).click(); p.get_by_text('Tip two').first.wait_for(); check('repeats show two weeks ahead', True)

    # nothing typed is lost, and a planned day survives a draft
    p.goto(URL + '/studio'); p.get_by_label('More ways to post').click(); p.get_by_role('button', name='Schedule several').click(); p.get_by_label('Paste captions').fill('Half typed'); p.get_by_role('link', name='All posts').click(); p.get_by_label('More ways to post').click(); p.get_by_role('button', name='Schedule several').click(); check('several-at-once keeps what you typed', p.get_by_label('Paste captions').input_value() == 'Half typed'); p.get_by_label('Paste captions').fill('')
    far = (datetime.now() + timedelta(days=9)).strftime('%Y-%m-%d'); p.goto(URL + '/studio/new?date=' + far); p.get_by_label('Caption', exact=True).fill('A plan'); p.get_by_role('button', name='Save draft').click(); p.get_by_text('A plan').first.click(); p.get_by_label('Day', exact=True).wait_for(); check('a draft keeps its planned day', p.get_by_label('Day', exact=True).input_value() == far)
    p.get_by_label('Caption', exact=True).fill('My edit'); p.evaluate("""async () => { const h = {Authorization: 'Bearer ' + localStorage.getItem('margin.token'), 'Content-Type': 'application/json'}, d = await (await fetch('/api/social', {headers: h})).json(), x = d.posts.find((x) => x.text === 'A plan'); await fetch('/api/social/posts/' + x.id + '/time', {method: 'PUT', headers: h, body: JSON.stringify({at: new Date(Date.parse(x.scheduledAt) + 864e5).toISOString(), updatedAt: x.updatedAt})}); document.dispatchEvent(new Event('visibilitychange')); }""")
    p.get_by_text('changed somewhere else since').wait_for(); p.get_by_role('button', name='Keep mine').click(); p.get_by_role('button', name='Save draft').click(); p.get_by_text('My edit').first.wait_for(); check('a clash offers a way out, and keeps your words', True)
    p.goto(URL + '/studio/calendar'); p.get_by_role('button', name='Plan ahead').click(); p.get_by_role('button', name='Copy a request for your assistant').click(); check('planning ahead works without a key', 'draft_social_post' in p.evaluate('navigator.clipboard.readText()')); p.get_by_role('button', name='Close').click()
    p.goto(URL + '/studio'); p.wait_for_timeout(200)

    # library
    p.get_by_role('link', name='Library').click(); p.locator('.page-head input[type=file]').set_input_files(PIC); p.locator('.st-grid').get_by_text('wide.png').wait_for(timeout=30_000); p.wait_for_timeout(300); m = [x for x in __import__('json').loads(api())['media'] if x['name'] == 'wide.png'][0]; check('pictures become JPEG at a sensible size', m['mime'] == 'image/jpeg' and m['width'] == 2160); shot('library'); fits('library')

    # videos that stay in Google Drive
    def pick(button):
        with ctx.expect_page() as tab: button.click()
        p.wait_for_timeout(100); tab.value.get_by_role('link', name='Choose both').click(); tab.value.get_by_role('heading', name='2 videos added').wait_for(); tab.value.close(); p.bring_to_front(); p.evaluate("window.dispatchEvent(new Event('focus'))")
    J = lambda: __import__('json').loads(api()); before = J()['space']['used']
    p.goto(URL + '/studio/accounts'); p.get_by_role('button', name='Connect and choose videos').scroll_into_view_if_needed(); shot('drive-start', False); pick(p.get_by_role('button', name='Connect and choose videos')); p.get_by_text('noynoy@example.com').wait_for(); p.wait_for_timeout(300); shot('drive-accounts'); fits('accounts with Drive')
    p.goto(URL + '/studio/new'); p.get_by_label('Caption', exact=True).fill('Mula sa Drive'); p.locator('.pub-picks label', has=p.get_by_label('YouTube', exact=True)).locator('input').check(); pick(p.get_by_role('button', name='Google Drive')); p.locator('.st-strip li').nth(1).wait_for(); check('choosing from Drive keeps the caption and adds the videos in order', p.get_by_label('Caption', exact=True).input_value() == 'Mula sa Drive' and 'pinya' in p.locator('.st-strip button').first.get_attribute('aria-label')); p.wait_for_timeout(400); shot('drive-composer'); fits('composer with Drive')
    p.locator('.st-strip button').nth(1).click(); p.get_by_role('button', name='Take off this post').click(); p.get_by_label(re.compile('^Title')).fill('Mula sa Drive'); p.get_by_label('Is it made for kids?').select_option('false'); k = len(sent()); p.get_by_role('button', name='Post now').click(); p.get_by_role('heading', name='Posted').wait_for(timeout=60_000)
    up = [x for x in sent()[k:] if x['path'].startswith('/upload/youtube') and x['body'].get('bytes')]; check('YouTube got the whole video from Drive', len(up) == 1 and up[0]['body']['bytes'] == os.path.getsize(os.environ.get('STUDIO_DIR', '/tmp/studio') + '/film.mp4')); p.wait_for_timeout(1500); check('and it takes no room afterwards', J()['space']['used'] - before < 400_000)
    p.goto(URL + '/studio/bulk'); pick(p.get_by_role('button', name='Google Drive')); p.locator('.st-lines li').nth(1).wait_for(); check('several at once takes them too', 'Lola at ang robot' in p.locator('.st-lines textarea').nth(1).input_value()); shot('drive-bulk'); fits('several with Drive')
    p.goto(URL + '/studio/library'); p.get_by_text('Alamat ng pinya.mp4').click(); p.get_by_role('link', name='Watch it in Google Drive').wait_for(); shot('drive-item', False); p.get_by_role('button', name='Close').click(); shot('drive-library'); fits('library with Drive')

    # an assistant sends videos straight in, and they wait for a tap
    import json, subprocess, urllib.request, datetime
    key = p.evaluate("async () => (await (await fetch('/api/tokens', {method:'POST', headers:{'Content-Type':'application/json', Authorization:'Bearer '+localStorage.getItem('margin.token')}, body: JSON.stringify({kind:'mcp', name:'Claude'})})).json()).token")
    def tool(name, **a):
        r = urllib.request.urlopen(urllib.request.Request(f'{URL}/mcp/{key}', json.dumps({'jsonrpc': '2.0', 'id': 1, 'method': 'tools/call', 'params': {'name': name, 'arguments': a}}).encode(), {'Content-Type': 'application/json', 'Accept': 'application/json, text/event-stream'})).read().decode()
        return json.loads(next((l[6:] for l in r.splitlines() if l.startswith('data: ')), r))['result']['content'][0]['text']
    film = os.environ.get('STUDIO_DIR', '/tmp/studio') + '/film.mp4'; accs = {a['platform']: a['id'] for a in J()['accounts']}; day = (datetime.date.today() + datetime.timedelta(days=3)).isoformat(); k = len(sent())
    for i, name in enumerate(['Si Lola at ang robot', 'Alamat ng pinya', 'Torotot o videoke']):
        t = tool('add_social_video', file_name=name + '.mp4', size_bytes=os.path.getsize(film)); mid = re.search('Media id: (\\S+)', t)[1]
        for cmd in re.findall('^(?:curl|ffmpeg) .*$', t, re.M)[:2]: out = subprocess.run(re.sub('\\bFILE\\b', film, cmd), shell=True, capture_output=True, text=True, cwd='/tmp').stdout
        check(f'{name}: the commands work as written', '"ready":true' in out)
        t = tool('draft_social_post', text=f'{name} 😂', hashtags='#PinoyAnimation', title=name, account_ids=[accs['youtube'], accs['bluesky']], media_ids=[mid], suggested_date=day, suggested_time=f'{18 + i}:00', youtube_privacy='private', **({} if i == 2 else {'made_for_kids': False}))
    check('the assistant hears what is missing', 'made for kids' in t)
    p.goto(URL + '/studio'); p.get_by_text('3 posts waiting for your OK').wait_for(); p.wait_for_timeout(400); shot('ask', False); p.get_by_role('link', name='Review').or_(p.locator('.st-banner')).first.click(); p.get_by_role('heading', name='Waiting for your OK').wait_for(); p.wait_for_timeout(600); shot('approve'); shot('approve-top', False); fits('approval')
    card = lambda n: p.get_by_role('listitem', name=n); check('one that isn’t complete can’t be approved', card('Torotot o videoke').get_by_role('button', name='Approve').is_disabled())
    card('Si Lola at ang robot').get_by_role('button', name=re.compile('on Bluesky')).click(); check('each account can be looked at', card('Si Lola at ang robot').get_by_text('Bluesky · Post').is_visible())
    card('Si Lola at ang robot').get_by_role('button', name='Approve').click(); card('Si Lola at ang robot').wait_for(state='detached'); p.get_by_role('button', name='Approve the one that’s ready').click(); card('Alamat ng pinya').wait_for(state='detached')
    st = {x['title']: x['status'] for x in J()['posts'] if x['by'] == 'assistant'}; check('approved ones are scheduled, the other still waits', st == {'Si Lola at ang robot': 'scheduled', 'Alamat ng pinya': 'scheduled', 'Torotot o videoke': 'draft'}); check('and nothing was sent yet', len(sent()) == k)
    card('Torotot o videoke').get_by_role('button', name='Turn down').click(); p.get_by_text('Nothing is waiting').wait_for(); shot('approve-none', False)

    # results
    p.evaluate("fetch('/api/test/stats',{method:'POST'})"); p.wait_for_timeout(1500); p.get_by_role('link', name='Insights').click(); p.locator('.st-tiles').wait_for(); p.locator('.st-line').hover(position={'x': 60, 'y': 40}); p.wait_for_timeout(300); shot('insights'); fits('insights'); check('times come from real posts', p.get_by_text(re.compile('from \\d+ posts')).is_visible())
    with p.expect_download() as dl: p.get_by_role('button', name='Export CSV').click()
    check('the report downloads', 'EDSA' in open(dl.value.path(), encoding='utf-8-sig').read())

    # desktop, dark
    d = b.new_context(viewport={'width': 1320, 'height': 880}, timezone_id='Australia/Sydney', locale='en-AU'); st = p.evaluate('({...localStorage})'); q = d.new_page(); q.on('pageerror', lambda e: errors.append(str(e))); q.goto(URL); q.evaluate('s => { for (const k in s) localStorage.setItem(k, s[k]) }', st)
    p = q; p.on('dialog', lambda x: x.accept())
    for path, n in [('', 'list'), ('/calendar', 'calendar'), ('/insights', 'insights'), ('/accounts', 'accounts')]: p.goto(URL + '/studio' + path); p.locator('.st-tabs').wait_for(); p.wait_for_timeout(900); shot(f'desk-{n}', False); fits(f'desktop {n}')
    p.goto(URL + '/studio/calendar'); chip = p.locator('.st-chip.s-scheduled').first; frm = chip.evaluate('e => e.closest("[data-day]").dataset.day'); chip.focus(); p.keyboard.press('Alt+ArrowRight'); p.get_by_text('Moved to').wait_for(); check('the keyboard moves a post too', True)
    p.goto(URL + '/studio/new'); p.locator('.pub-picks label').nth(1).click(); p.get_by_label('Caption', exact=True).fill('Isla sa umaga 🌴 #Mindanao'); p.get_by_role('button', name='From the library').click(); p.locator('.st-grid button').first.click(); p.get_by_role('button', name='Done').click(); p.wait_for_timeout(500); shot('desk-composer', False); fits('desktop composer')
    p.evaluate("document.documentElement.dataset.theme = 'dark'"); p.wait_for_timeout(200); shot('desk-dark', False)
    b.close()
print('\n'.join(errors) or 'all good'); raise SystemExit(bool(errors))
