"""In a disposable demo checkout: git apply tests/fixtures/aftercare-contact-read.patch,
export:web -- --clear, then python tests/browser-aftercare-contacts.py <export-dir>.
Only the synthetic document reader changes; never apply the fixture to a release build.
"""
import functools
import re
import sys
import threading
from http.server import SimpleHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from playwright.sync_api import sync_playwright

class SPA(SimpleHTTPRequestHandler):
    def do_GET(self):
        if not Path(self.translate_path(self.path)).is_file():
            self.path = '/index.html'
        super().do_GET()

    def log_message(self, format, *args):
        pass

server = ThreadingHTTPServer(('127.0.0.1', 0), functools.partial(SPA, directory=sys.argv[1]))
threading.Thread(target=server.serve_forever, daemon=True).start()
origin = f'http://127.0.0.1:{server.server_port}'
failures = []
with sync_playwright() as pw:
    browser = pw.chromium.launch()
    for case in ['mixed', 'invalid']:
        ctx = browser.new_context(service_workers='block')
        ctx.route('**/*', lambda r: r.continue_() if r.request.url.startswith(origin + '/') else r.abort())
        ctx.route_web_socket('**/*', lambda ws: ws.close())
        page = ctx.new_page()
        def team():
            return page.evaluate("JSON.parse(localStorage.getItem('familybridge:v1')).careTeam")
        try:
            page.goto(origin)
            page.get_by_text('As a family', exact=True).click()
            page.get_by_text('The Carter Family', exact=True).wait_for()
            before = team()
            page.goto(origin + '/tools/aftercare')
            page.get_by_text('Paste text', exact=True).click()
            marker = 'Synthetic contact regression: ' + case
            page.get_by_placeholder('Paste the plan text here').fill(marker)
            page.get_by_text('Read this', exact=True).click()
            page.get_by_text(marker, exact=True).wait_for()
            rows = page.get_by_role('checkbox')
            confirm = page.get_by_role('button', name=re.compile(r'Add \d+ items? to our plan'))
            n = 2 if case == 'mixed' else 0
            def expect_count(count):
                assert f'Add {count} item' in confirm.inner_text(), confirm.inner_text()
                assert confirm.is_disabled() == (count == 0)
            print(case, 'rows', rows.count(), 'checked', rows.evaluate_all("rs => rs.map(r => r.getAttribute('aria-checked'))"), confirm.inner_text(), 'disabled', confirm.is_disabled(), flush=True)
            assert team() == before
            assert rows.count() == n, rows.all_inner_texts()
            expect_count(n)
            if n:
                first = rows.filter(has_text='Fixture First')
                later = rows.filter(has_text='Fixture Later')
                assert first.is_checked() and later.is_checked()
                first.click(); expect_count(1)
                later.click(); expect_count(0)
                later.click(); expect_count(1)
                confirm.click()
                page.get_by_text('Added 1 item to your plan', exact=True).wait_for()
            page.goto(origin + '/tools/care-team')
            if n:
                page.get_by_text('Fixture Later', exact=True).wait_for()
            after = team()
            assert after[:len(before)] == before
            delta = [(c['name'], c['role']) for c in after[len(before):]]
            assert delta == ([('Fixture Later', 'Fixture role 5')] if n else []), delta
            print(case, 'persisted delta', delta)
        except AssertionError as exc:
            failures.append((case, str(exc)))
        finally:
            ctx.close()
    browser.close()
server.shutdown()
assert not failures, failures
