import sys
from playwright.sync_api import sync_playwright
URL = 'http://localhost:8787'
out = '/home/claude/shots/'
errors = []
with sync_playwright() as p:
    b = p.chromium.launch(args=['--no-sandbox'])
    ctx = b.new_context(viewport={'width': 360, 'height': 780}, timezone_id='Australia/Sydney', locale='en-AU', has_touch=True, is_mobile=True, device_scale_factor=2)
    pg = ctx.new_page()
    pg.on('console', lambda m: m.type == 'error' and errors.append(m.text))
    pg.on('pageerror', lambda e: errors.append(str(e)))
    pg.goto(URL); pg.wait_for_selector('text=Clear for today.')
    pg.screenshot(path=out+'m1-today-empty.png')
    pg.get_by_label('Capture a task or note').click()
    pg.get_by_role('button', name='Note', exact=True).click()
    pg.get_by_label('Note title').fill('Anniversary video')
    pg.get_by_label('Note body').fill('Use the acoustic take for the opening\nAsk Shirlyn to choose the photos by Friday\nExport a portrait cut after the photos are ready')
    pg.screenshot(path=out+'m2-capture-note.png')
    pg.get_by_role('button', name='Save note').click()
    pg.wait_for_selector('.blk textarea')
    pg.wait_for_timeout(300)
    pg.screenshot(path=out+'m3-note.png')
    pg.get_by_role('button', name='Make tasks from lines').click()
    blks = pg.locator('.blk')
    blks.nth(1).click(); blks.nth(2).click()
    pg.screenshot(path=out+'m4-selected.png')
    pg.get_by_role('button', name='Review tasks').click()
    pg.wait_for_selector('text=Review 2 proposed tasks')
    pg.screenshot(path=out+'m5-review.png')
    pg.get_by_role('button', name='Create 2 tasks').click()
    pg.wait_for_timeout(400)
    pg.screenshot(path=out+'m6-linked.png')
    chips = pg.locator('.link-chip').all_inner_texts()
    print('link chips:', chips)
    assert len(chips) == 2, chips
    assert pg.locator('.blk.t-p').count() == 1, 'prose line must stay prose'
    # Today
    pg.locator('.bottom-nav').get_by_text('Today').click()
    pg.wait_for_selector('.task')
    titles = pg.locator('.task .title').all_inner_texts()
    print('today:', titles)
    assert titles == ['Ask Shirlyn to choose the photos'], titles
    pg.screenshot(path=out+'m7-today.png')
    pg.locator('.task .body').first.click()
    pg.wait_for_selector('text=Open source line')
    pg.screenshot(path=out+'m8-detail.png')
    pg.get_by_role('link', name='Open source line').click()
    pg.wait_for_selector('.blk.flash')
    pg.wait_for_timeout(200)
    pg.screenshot(path=out+'m9-source.png')
    flashed = pg.locator('.blk.flash textarea').input_value()
    print('landed on:', flashed); assert 'Shirlyn' in flashed
    pg.go_back(); pg.wait_for_timeout(300)
    pg.go_back(); pg.wait_for_timeout(300)
    pg.wait_for_selector('.task')
    pg.locator('.task .check').first.click()
    pg.wait_for_timeout(300)
    pg.screenshot(path=out+'m10-done.png')
    pg.locator('.bottom-nav').get_by_text('Notes').click()
    pg.get_by_text('Anniversary video').first.click()
    pg.wait_for_selector('.blk')
    checked = pg.locator('.blk.t-check.checked').count()
    print('checked boxes in note:', checked); assert checked == 1
    # re-run conversion: linked lines are not selectable
    pg.get_by_role('button', name='Make tasks from lines').click()
    print('selectable dots:', pg.locator('.sel-dot').count())
    pg.get_by_role('button', name='Cancel').click()
    # reload persists
    pg.reload(); pg.wait_for_selector('.blk')
    assert pg.locator('.link-chip').count() == 2
    pg.screenshot(path=out+'m11-after-reload.png')
    b.close()
print('ERRORS:', errors)
