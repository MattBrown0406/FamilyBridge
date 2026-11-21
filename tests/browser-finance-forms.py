"""Exercise export:web demo finance forms. Serve dist on a private loopback port first.
Requires Playwright/Chromium. Set FB_BROWSER and FB_SCREENS optionally.
"""
import os
import sys
from pathlib import Path
from urllib.parse import urlparse
from playwright.sync_api import sync_playwright

origin = sys.argv[1].rstrip('/')
assert urlparse(origin).hostname == '127.0.0.1'
out = Path(os.environ.get('FB_SCREENS', '.'))
with sync_playwright() as pw:
    browser = pw.chromium.launch(executable_path=os.environ.get('FB_BROWSER'), args=['--disable-background-networking', '--host-resolver-rules=MAP * ~NOTFOUND, EXCLUDE 127.0.0.1'])
    results = {}
    for case in ['negative', 'range', 'cap', 'threshold']:
        ctx = browser.new_context(service_workers='block', viewport={'width': 390, 'height': 844})
        ctx.route('**/*', lambda r: r.continue_() if r.request.url.startswith(origin + '/') else r.abort())
        ctx.route_web_socket('**/*', lambda ws: ws.close())
        g = ctx.new_page()
        def click(text):
            g.get_by_text(text, exact=True).filter(visible=True).last.click()
        g.goto(origin)
        click('As a family')
        g.get_by_text('The Carter Family', exact=True).wait_for()
        g.goto(origin + '/tools/finances')
        inputs = g.locator('input:visible,textarea:visible')
        if case in ('negative', 'range'):
            click('New request')
            inputs.nth(0).fill('-12' if case == 'negative' else '12-15')
            inputs.nth(1).fill('QA invalid ' + case)
            click('Food')
            click('Send to family')
            g.wait_for_timeout(500)
            results[case] = 'Enter an amount' in g.locator('body').inner_text()
        else:
            click('Money rules')
            inputs.nth(0 if case == 'cap' else 1).fill('41.25' if case == 'cap' else '-3')
            results[case] = g.get_by_role('button', name='Save', exact=True).is_disabled()
            if not results[case]:
                click('Save')
                g.wait_for_timeout(500)
        g.screenshot(path=str(out / (case + '.png')))
        (out / (case + '.txt')).write_text(g.locator('body').inner_text())
        ctx.close()
    browser.close()
    print(results)
    assert all(results.values()), results
