import atexit
import base64
import hashlib
import hmac
import json
import subprocess
import time
from pathlib import Path

ROOT = Path(__file__).resolve().parents[2]


def scenario(probe):
    server = subprocess.Popen(['node', str(ROOT / 'scripts/visual-check/view_links_fixture.mjs')], cwd=ROOT, stdout=subprocess.PIPE, text=True)
    port = server.stdout.readline().strip()
    if not port.isdigit():
        raise RuntimeError('시험 서버를 열지 못했습니다')
    atexit.register(lambda: server.terminate() if server.poll() is None else None)
    url = f'http://127.0.0.1:{port}'
    encoded = base64.urlsafe_b64encode(json.dumps({'email': 'tester@example.com', 'exp': int(time.time()) + 3600}).encode()).rstrip(b'=')
    signature = base64.urlsafe_b64encode(hmac.new(b'probe-session-secret', encoded, hashlib.sha256).digest()).rstrip(b'=')
    cookie = (encoded + b'.' + signature).decode()
    probe.context_options(locale='ko-KR', reduced_motion='reduce')
    probe.before_page(lambda context, ctx: context.add_cookies([{'name': 'pages.session', 'value': cookie, 'url': url}]))

    def open_detail(page, index=0, pages=False):
        page.goto(url + '/dashboard')
        page.locator('[data-category-value="category-0"]').wait_for(state='attached')
        if pages:
            page.get_by_role('tab', name='단발 게시', exact=False).click()
        page.locator('[data-select-item]').nth(index).click()
        page.locator('[data-detail-content] .detail-title').wait_for()

    def document(page, ctx):
        open_detail(page)
        assert page.locator('[data-view-link-id]').count() == 4
        assert page.get_by_text('이전 판', exact=False).count() > 0
        assert page.get_by_text('만료', exact=True).count() > 0
        assert page.get_by_text('폐기됨', exact=True).count() > 0

    def baseline(page, ctx):
        def old_detail(route):
            response = route.fetch()
            html = response.text().replace("'</dl>' + viewLinks.render(detail) + revisions +", "'</dl>' + revisions +")
            route.fulfill(response=response, body=html)
        page.route('**/dashboard', old_detail)
        open_detail(page)
        assert page.locator('[data-view-links]').count() == 0

    def links_visible(page, ctx):
        document(page, ctx)
        page.locator('[data-view-link-id]').last.scroll_into_view_if_needed()
        edges = page.locator('[data-view-links]').evaluate("e => {const a=e.querySelector('h3').getBoundingClientRect(), b=e.querySelector('.revision-item').getBoundingClientRect();return {heading:a.left,row:b.left,rowRight:b.right,sectionRight:e.getBoundingClientRect().right}}")
        assert abs(edges['heading'] - edges['row']) <= 1 and abs(edges['rowRight'] - edges['sectionRight']) <= 1
        print('정렬 좌표', ctx['width'], edges, flush=True)

    def page_detail(page, ctx):
        open_detail(page, pages=True)
        assert page.locator('[data-view-link-id]').count() == 1

    def empty(page, ctx):
        open_detail(page, index=2)
        assert page.locator('[data-view-links]').is_visible()
        assert page.locator('[data-view-link-id]').count() == 0

    def public(page, ctx):
        open_detail(page, index=1)
        assert page.locator('[data-view-links]').count() == 0

    def loading(page, ctx):
        page.add_init_script("""const o=window.fetch; window.fetch=(...a)=>String(a[0]).startsWith('/api/dashboard/documents/')?new Promise(()=>{}):o(...a);""")
        page.goto(url + '/dashboard')
        page.locator('[data-select-item]').first.click()
        assert page.locator('.detail-placeholder').is_visible()

    def issuing(page, ctx):
        document(page, ctx)
        page.evaluate("""() => {const o=window.fetch; window.fetch=(...a)=>a[1]?.method==='POST' && String(a[0]).endsWith('/view-links')?new Promise(()=>{}):o(...a)}""")
        page.get_by_role('button', name='발급', exact=True).click()
        assert page.get_by_role('button', name='발급', exact=True).is_disabled()
        assert page.get_by_label('유효기간').is_disabled()

    def error(page, ctx):
        document(page, ctx)
        page.evaluate("""() => {const o=window.fetch; window.fetch=(...a)=>a[1]?.method==='POST' && String(a[0]).endsWith('/view-links')?Promise.resolve(new Response('{}',{status:500})):o(...a)}""")
        page.get_by_role('button', name='발급', exact=True).click()
        page.locator('[data-view-error]').get_by_text('발급하지 못했습니다', exact=False).wait_for()
        assert page.get_by_role('button', name='발급', exact=True).is_enabled()

    def clipboard(page, fail):
        page.evaluate("""fail => Object.defineProperty(navigator, 'clipboard', {configurable:true,value:{writeText: () => fail ? Promise.reject(new Error('fail')) : Promise.resolve()}})""", fail)
        page.get_by_role('button', name='링크 복사').first.click()

    def copied(page, ctx):
        document(page, ctx)
        clipboard(page, False)
        page.get_by_role('button', name='복사됨').wait_for()

    def copy_error(page, ctx):
        document(page, ctx)
        clipboard(page, True)
        page.locator('[data-view-error]').get_by_text('복사하지 못했습니다', exact=False).wait_for()

    def actions(page, ctx):
        document(page, ctx)
        page.get_by_label('유효기간').select_option('1')
        page.get_by_role('button', name='발급', exact=True).click()
        page.wait_for_function("document.querySelectorAll('[data-view-link-id]').length === 5")
        assert page.get_by_label('유효기간').input_value() == '1'
        page.get_by_role('button', name='링크 폐기').first.click()
        page.get_by_role('button', name='폐기', exact=True).click()
        page.wait_for_function("document.querySelector('[data-view-link-id] .status-pill').textContent === '폐기됨'")
        assert page.locator('[data-view-link-id]').first.get_by_role('button').count() == 0

    def confirm(page, ctx):
        document(page, ctx)
        page.get_by_role('button', name='링크 폐기').first.click()
        assert page.get_by_role('alertdialog').is_visible()
        assert page.get_by_role('button', name='취소', exact=True).evaluate('e => e === document.activeElement')

    def focus(page, ctx):
        confirm(page, ctx)
        page.get_by_role('button', name='취소', exact=True).click()
        assert page.get_by_role('button', name='링크 폐기').first.evaluate('e => e === document.activeElement')

    def keyboard(page, ctx):
        confirm(page, ctx)
        page.keyboard.press('Shift+Tab')
        assert page.get_by_role('alertdialog').evaluate('e => e.contains(document.activeElement)')
        page.keyboard.press('Escape')
        assert page.get_by_role('alertdialog').count() == 0
        assert page.locator('[data-view-links]').is_visible()

    def narrow(page, ctx):
        document(page, ctx)
        assert page.evaluate('document.documentElement.scrollWidth <= innerWidth')
        assert page.locator('[data-view-links]').evaluate('e => e.getBoundingClientRect().right <= innerWidth')
        assert page.get_by_role('button', name='링크 폐기').first.is_visible()
        assert page.locator('[data-view-links]').evaluate("e => {const a=e.querySelector('h3').getBoundingClientRect(), b=e.querySelector('.revision-item').getBoundingClientRect();return Math.abs(a.left-b.left) <= 1}")
        assert page.locator('.view-link-date').evaluate_all("nodes => nodes.every(e => e.getClientRects().length === 1 && e.getBoundingClientRect().left >= 0 && e.getBoundingClientRect().right <= innerWidth)")

    def resize(page, ctx):
        document(page, ctx)
        page.get_by_label('유효기간').select_option('30')
        page.set_viewport_size({'width': 360, 'height': 1000})
        assert page.get_by_label('유효기간').input_value() == '30'
        assert page.locator('[data-view-links]').is_visible()

    allow = (
        {'rule': 'contrast', 'selector': '.list-panel .status-pill, .detail-actions .status-pill', 'why': '대상 밖 기존 결함: 기존 상태 배지 대비'},
        {'rule': 'contrast', 'selector': '.tab, .tab-count', 'why': '대상 밖 기존 결함: 기존 탭 대비'},
        {'rule': 'contrast', 'selector': '.list-panel .button.danger, .load-sentinel', 'why': '대상 밖 기존 결함: 기존 목록 버튼과 끝 안내 대비'},
        {'rule': 'contrast', 'selector': '.unfurl-url, .revision-item > a', 'why': '대상 밖 기존 결함: 기존 미리보기 주소와 리비전 열기 대비'},
    )
    for name, fn, widths in [
        ('baseline', baseline, [1440, 360]), ('documents', document, [1440, 820, 360]), ('links-visible', links_visible, [1440, 360]), ('pages', page_detail, [1440, 820, 360]),
        ('empty', empty, [1440]), ('public', public, [1440]), ('loading', loading, [1440, 360]),
        ('issuing', issuing, [1440]), ('issue-error', error, [1440]), ('copy-success', copied, [1440]),
        ('copy-error', copy_error, [1440]), ('confirm', confirm, [1440]),
        ('op14-focus', focus, [1440]), ('op15-keyboard', keyboard, [1440]),
        ('op16-narrow', narrow, [360]), ('op17-error', error, [1440]), ('op18-resize', resize, [1440]), ('actions', actions, [1440]),
    ]:
        probe.state(name, fn, widths=widths, themes=['light'], allow=allow)
