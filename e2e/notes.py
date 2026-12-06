"""Note formatting, links between notes, tables and folding.
Needs a fresh data dir (MARGIN_DATA_DIR, shared with the server) and the built
server on :8787."""
import json, os, sqlite3, time
from playwright.sync_api import sync_playwright
URL = 'http://localhost:8787'; OUT = os.environ.get('SHOTS', '/tmp/shots/'); DB = os.environ['MARGIN_DATA_DIR'] + '/margin.db'
errors = []
def notes():
    c = sqlite3.connect(DB); r = {json.loads(x[0])['title']: json.loads(x[0]) for x in c.execute("select data from records where kind='note' and deleted_at is null")}; c.close(); return r
lines = lambda title: [(b['type'], b.get('indent') or 0, b['text']) for b in notes()[title]['blocks']]
def wait(what, f):
    for _ in range(40):
        try:
            if f(): print('ok  ', what); return
        except (KeyError, IndexError): pass
        time.sleep(.15)
    raise AssertionError((what, {k: lines(k) for k in notes()}))
def signin(pg, new):
    pg.on('pageerror', lambda e: errors.append(str(e))); pg.goto(URL + '/settings'); pg.get_by_label('Email').fill('me@example.com'); pg.get_by_label('Password').fill('a long test password')
    if new: pg.wait_for_selector('text=no account yet')
    pg.get_by_role('button', name='Create account' if new else 'Sign in').last.click(); pg.wait_for_selector('text=Signed in as'); pg.wait_for_timeout(800)
fits = lambda pg: pg.evaluate('document.documentElement.scrollWidth') <= pg.viewport_size['width']
with sync_playwright() as p:
    b = p.chromium.launch(channel='chrome', args=['--no-sandbox'])
    ctx = b.new_context(viewport={'width': 1280, 'height': 860}, timezone_id='Australia/Sydney', locale='en-AU'); pg = ctx.new_page(); signin(pg, True); K = pg.keyboard
    pg.goto(URL + '/notes'); pg.get_by_role('button', name='New note').click(); pg.get_by_label('Note title').fill('Court plan'); K.press('Enter')
    # typing, shortcuts and nesting
    K.type('# Opening'); K.press('Enter'); K.type('We open in March'); K.press('Shift+Home'); K.press('Control+b'); K.press('End'); K.press('Enter')
    K.type('1. Get the permit'); K.press('Enter'); K.press('Tab'); K.type('Call the council'); K.press('Enter'); K.press('Shift+Tab'); K.type('Paint the lines'); K.press('Enter'); K.press('Enter')
    wait('shortcuts and nesting', lambda: lines('Court plan') == [('h1', 0, 'Opening'), ('p', 0, '**We open in March**'), ('number', 0, 'Get the permit'), ('number', 1, 'Call the council'), ('number', 0, 'Paint the lines'), ('p', 0, '')])
    assert pg.locator('.num').all_inner_texts() == ['1.', '1.', '2.']; assert pg.locator('.view strong').inner_text() == 'We open in March'
    # [[ picker creates and links
    K.type('Costs are in [[Budget'); pg.wait_for_selector('.note-pick >> text=Create “Budget”'); pg.screenshot(path=OUT + 'n1-picker.png'); K.press('Enter'); K.type(' for now'); K.press('Enter'); K.type('---')
    wait('picker made a note', lambda: 'Budget' in notes() and ('p', 0, 'Costs are in [[Budget]] for now') in lines('Court plan') and lines('Court plan')[-2][0] == 'divider')
    K.type('See https://example.com/a_b now'); pg.get_by_label('Note title').click(); pg.wait_for_selector('.view a[href="https://example.com/a_b"]')
    # follow the link, rename, and come back by the backlink
    pg.locator('.note-link', has_text='Budget').click(); pg.wait_for_selector('.backlinks >> text=Court plan'); assert pg.get_by_label('Note title').input_value() == 'Budget'
    pg.get_by_label('Note title').fill('Money'); K.press('Enter'); pg.wait_for_selector('text=Updated 1 link'); wait('rename updates links', lambda: ('p', 0, 'Costs are in [[Money]] for now') in lines('Court plan'))
    # table
    pg.get_by_label('Insert table').click(); pg.wait_for_timeout(200); K.type('Item'); K.press('Tab'); K.type('Cost'); pg.get_by_label('Row 1, column 1').click(); K.type('Net'); K.press('Tab'); K.type('$90'); K.press('Enter'); pg.wait_for_timeout(150); K.type('Paint')
    wait('table', lambda: lines('Money')[0][2] == '| Item | Cost |\n| --- | --- |\n| Net | $90 |\n| Paint |  |')
    pg.get_by_label('Table options').click(); pg.get_by_role('button', name='Add column after').click(); pg.wait_for_timeout(150); pg.get_by_label('Heading, column 2').fill('Who'); wait('column added', lambda: lines('Money')[0][2].startswith('| Item | Who | Cost |'))
    pg.locator('.backlinks .hit').click(); pg.wait_for_selector('.blk.flash'); assert pg.locator('.blk.flash textarea').input_value() == 'Costs are in [[Money]] for now'; print('ok   backlink opens the line')
    # tapping formatted text puts the caret there
    pg.get_by_label('Note title').click(); box = pg.locator('.view strong').bounding_box(); pg.mouse.click(box['x'] + box['width'] - 1, box['y'] + box['height'] / 2); K.type('!'); wait('caret lands in place', lambda: lines('Court plan')[1][2] == '**We open in March!**')
    # folding
    pg.get_by_label('Hide what’s under “Opening”').click(); assert pg.locator('.num').count() == 0; pg.goto(URL + '/notes'); pg.locator('.note-item', has_text='Court plan').click(); pg.wait_for_selector('.fold.shut'); pg.get_by_label('Show what’s under “Opening”').click(); assert pg.locator('.num').count() == 3; print('ok   folding is remembered')
    # paste: a link over words, and Markdown
    pg.get_by_label('number 5').select_text() if pg.get_by_label('number 5').count() else None; K.press('End')
    paste = lambda text: pg.evaluate("t => { const d = new DataTransfer(); d.setData('text/plain', t); document.activeElement.dispatchEvent(new ClipboardEvent('paste', { clipboardData: d, bubbles: true, cancelable: true })) }", text)
    pg.get_by_label('number 5').focus(); pg.evaluate('document.activeElement.setSelectionRange(0, 5)'); paste('https://paint.com/x'); wait('link over words', lambda: lines('Court plan')[4][2] == '[Paint](https://paint.com/x) the lines')
    pg.get_by_role('button', name='+ Line').click(); paste('Pasted\n\n| a | b |\n|---|---|\n| 1 | 2 |'); wait('Markdown paste', lambda: [x[0] for x in lines('Court plan')][-3:] == ['p', 'table', 'p'] or [x[0] for x in lines('Court plan')][-4:] == ['p', 'p', 'table', 'p'])
    # tasks from formatted lines
    pg.get_by_label('number 4').focus(); K.press('Control+a'); K.press('Control+i'); pg.get_by_role('button', name='Make tasks from lines').click(); pg.locator('.blk', has_text='Call the council').click(); pg.get_by_role('button', name='Review tasks').click()
    assert pg.get_by_label('Task title').input_value() == 'Call the council'; pg.get_by_role('button', name='Create 1 task').click(); pg.wait_for_selector('.link-chip'); pg.wait_for_timeout(6500); pg.screenshot(path=OUT + 'n2-desktop.png')

    # --- phone ---
    m = b.new_context(viewport={'width': 360, 'height': 780}, timezone_id='Australia/Sydney', locale='en-AU', has_touch=True, is_mobile=True); ph = m.new_page(); signin(ph, False)
    ph.goto(URL + '/notes'); ph.locator('.note-item', has_text='Court plan').tap(); ph.wait_for_selector('.view'); assert fits(ph); ph.screenshot(path=OUT + 'n3-phone.png')
    ph.get_by_role('button', name='+ Line').tap(); ph.wait_for_selector('.format-bar'); ph.keyboard.type('bring water'); ph.get_by_label('Bold').tap(); ph.wait_for_timeout(150)
    assert ph.evaluate('document.activeElement.tagName') == 'TEXTAREA'; wait('toolbar keeps the caret', lambda: lines('Court plan')[-1][2] == 'bring **water**')
    ph.get_by_label('Line type').select_option('bullet'); wait('line type', lambda: lines('Court plan')[-1][0] == 'bullet'); ph.wait_for_timeout(200); assert ph.evaluate('document.activeElement.tagName') == 'TEXTAREA'
    ph.keyboard.press('End'); ph.keyboard.type(' '); ph.get_by_label('Link to a note').tap(); ph.keyboard.type('mon'); ph.wait_for_selector('.note-pick >> text=Money'); ph.screenshot(path=OUT + 'n4-phone-edit.png'); ph.locator('.note-pick button', has_text='Money').first.tap()
    wait('tap to link', lambda: lines('Court plan')[-1][2] == 'bring **water** [[Money]]'); assert fits(ph)
    ph.goto(URL + '/notes'); ph.locator('.note-item', has_text='Money').tap(); ph.wait_for_selector('.note-table'); assert fits(ph); ph.wait_for_timeout(300); ph.screenshot(path=OUT + 'n5-phone-table.png')
    b.close()
print('ERRORS:', errors); assert not errors
