import atexit
import base64
import hashlib
import hmac
import json
import subprocess
import time
from pathlib import Path

SECRET = b'probe-session-secret'
ROOT = Path(__file__).resolve().parents[2]


def scenario(probe):
    server = subprocess.Popen(['node', str(ROOT / 'scripts/visual-check/categories_fixture.mjs')], cwd=ROOT, stdout=subprocess.PIPE, text=True)
    port = server.stdout.readline().strip()
    if not port.isdigit():
        raise RuntimeError('시험 서버를 열지 못했습니다')
    atexit.register(lambda: server.terminate() if server.poll() is None else None)
    url = f'http://127.0.0.1:{port}'
    encoded = base64.urlsafe_b64encode(json.dumps({'email': 'tester@example.com', 'exp': int(time.time()) + 3600}).encode()).rstrip(b'=')
    signature = base64.urlsafe_b64encode(hmac.new(SECRET, encoded, hashlib.sha256).digest()).rstrip(b'=')
    cookie = (encoded + b'.' + signature).decode()
    probe.context_options(locale='ko-KR', reduced_motion='reduce')
    probe.before_page(lambda context, ctx: context.add_cookies([{'name': 'pages.session', 'value': cookie, 'url': url}]))

    def open_page(page, ctx):
        page.goto(url + '/dashboard')
        page.locator('[data-category-value="category-2"]').wait_for(state='attached')

    def open_manage(page):
        page.get_by_role('button', name='카테고리 관리', exact=True).filter(visible=True).click()
        page.get_by_role('dialog').wait_for()

    def selected_detail(page, ctx):
        open_page(page, ctx)
        page.locator('[data-category-value="category-2"]').click()
        page.locator('[data-select-item]').first.click()
        page.locator('[data-detail-category]').wait_for()
        assert page.locator('[data-detail-category]').input_value() == 'category-2'

    def all_view(page, ctx):
        open_page(page, ctx)
        assert page.locator('.item-category').count() > 0

    def manage(page, ctx):
        open_page(page, ctx)
        open_manage(page)
        assert page.get_by_label('새 카테고리 이름').evaluate('(el) => el === document.activeElement')

    def rename(page, ctx):
        manage(page, ctx)
        page.get_by_role('button', name='조사와 에세이 이름 바꾸기').click()
        assert page.get_by_label('새 이름').evaluate('(el) => el === document.activeElement')

    def confirm(page, ctx):
        manage(page, ctx)
        page.get_by_role('button', name='크랙 캐릭터 삭제').click()
        assert page.get_by_role('button', name='취소', exact=True).evaluate('(el) => el === document.activeElement')

    def mobile_picker(page, ctx):
        open_page(page, ctx)
        assert page.locator('[data-category-filter]').is_visible()
        page.locator('[data-category-filter]').select_option('category-2')
        page.wait_for_function("document.querySelector('[data-result-count]').textContent === '4개'")

    def mobile_detail(page, ctx):
        mobile_picker(page, ctx)
        page.locator('[data-select-item]').first.click()
        page.locator('[data-detail-category]').wait_for()
        assert page.locator('[data-detail-panel]').is_visible()

    def loading(page, ctx):
        page.add_init_script("""const originalFetch = window.fetch; window.fetch = (...args) => String(args[0]) === '/api/categories' ? new Promise(() => {}) : originalFetch(...args);""")
        page.goto(url + '/dashboard')
        assert page.locator('[data-category-panel]').inner_text().find('불러오는 중') >= 0

    def failure(page, ctx):
        page.add_init_script("""const originalFetch = window.fetch; window.fetch = (...args) => String(args[0]) === '/api/categories' ? Promise.resolve(new Response(JSON.stringify({error:'시험 오류'}), {status:503,headers:{'Content-Type':'application/json'}})) : originalFetch(...args);""")
        page.goto(url + '/dashboard')
        page.get_by_role('button', name='다시 시도', exact=True).wait_for()

    def save_failure(page, ctx):
        selected_detail(page, ctx)
        page.evaluate("""() => { const originalFetch = window.fetch; window.fetch = (...args) => String(args[0]).includes('/category') && args[1]?.method === 'PUT' ? Promise.resolve(new Response(JSON.stringify({error:'시험 오류'}), {status:500,headers:{'Content-Type':'application/json'}})) : originalFetch(...args); }""")
        page.locator('[data-detail-category]').select_option('category-0')
        page.locator('[data-category-error]').get_by_text('저장하지 못했습니다.', exact=False).wait_for()
        assert page.locator('[data-detail-category]').input_value() == 'category-2'

    def pages_tab(page, ctx):
        open_page(page, ctx)
        page.get_by_role('tab', name='단발 게시', exact=False).click()
        assert page.locator('[data-category-panel]').is_hidden()
        assert page.locator('[data-category-picker]').is_hidden()

    def focus_return(page, ctx):
        open_page(page, ctx)
        trigger = page.get_by_role('button', name='카테고리 관리', exact=True).filter(visible=True)
        trigger.click()
        assert page.get_by_label('새 카테고리 이름').evaluate('(el) => el === document.activeElement')
        page.get_by_role('button', name='닫기', exact=True).click()
        assert trigger.evaluate('(el) => el === document.activeElement')

    def tab_escape(page, ctx):
        manage(page, ctx)
        page.keyboard.press('Shift+Tab')
        assert page.get_by_role('dialog').evaluate('(el) => el.contains(document.activeElement)')
        page.keyboard.press('Escape')
        assert page.get_by_role('dialog').count() == 0

    def narrow(page, ctx):
        mobile_detail(page, ctx)
        assert page.evaluate('document.documentElement.scrollWidth <= innerWidth')
        assert page.locator('.detail-title').evaluate('(el) => el.getBoundingClientRect().left >= 0 && el.getBoundingClientRect().right <= innerWidth')

    def resize(page, ctx):
        manage(page, ctx)
        field = page.get_by_label('새 카테고리 이름')
        field.fill('작성 중인 이름')
        page.set_viewport_size({'width': 360, 'height': 1000})
        assert field.input_value() == '작성 중인 이름'
        assert page.get_by_role('dialog').is_visible()

    def edit_management(page, ctx):
        manage(page, ctx)
        field = page.get_by_label('새 카테고리 이름')
        field.fill('임시 분류')
        field.press('Enter')
        page.get_by_role('button', name='임시 분류 이름 바꾸기').wait_for()
        page.get_by_label('새 카테고리 이름').fill('임시 분류')
        page.evaluate("""() => { const originalFetch = window.fetch; window.fetch = (...args) => String(args[0]) === '/api/categories' && args[1]?.method === 'POST' ? Promise.resolve(new Response(JSON.stringify({error:'이미 있는 카테고리 이름입니다.'}), {status:409,headers:{'Content-Type':'application/json'}})) : originalFetch(...args); }""")
        page.get_by_role('button', name='추가', exact=True).click()
        page.get_by_role('alert').get_by_text('이미 있는', exact=False).wait_for()
        page.get_by_role('button', name='임시 분류 이름 바꾸기').click()
        page.get_by_label('새 이름').fill('수정한 분류')
        page.get_by_label('새 이름').press('Enter')
        page.get_by_role('button', name='수정한 분류 삭제').click()
        page.get_by_role('button', name='삭제', exact=True).click()
        page.get_by_role('dialog').wait_for()
        assert page.get_by_role('button', name='수정한 분류 삭제').count() == 0

    def move_document(page, ctx):
        selected_detail(page, ctx)
        page.locator('[data-detail-category]').select_option('category-0')
        page.wait_for_function("document.querySelector('[data-result-count]').textContent === '3개'")
        assert page.locator('[data-detail-panel]').is_visible()
        assert page.locator('[data-detail-category]').input_value() == 'category-0'
        page.locator('[data-detail-category]').select_option('category-2')
        page.wait_for_function("document.querySelector('[data-result-count]').textContent === '4개'")

    for name, fn, widths in [
        ('selected-detail', selected_detail, [1440]), ('all', all_view, [1440]),
        ('manage', manage, [1440]), ('rename', rename, [1440]), ('confirm', confirm, [1440]),
        ('mobile-picker', mobile_picker, [360]), ('mobile-detail', mobile_detail, [360]),
        ('loading', loading, [1440]), ('load-failure', failure, [1440]), ('save-failure', save_failure, [1440]),
        ('pages-tab', pages_tab, [820]), ('op14-focus', focus_return, [1440]), ('op15-keyboard', tab_escape, [1440]),
        ('op16-narrow', narrow, [360]), ('op17-error', save_failure, [1440]), ('op18-resize', resize, [1440]),
        ('manage-actions', edit_management, [1440]), ('move-document', move_document, [1440]),
    ]:
        probe.state(name, fn, widths=widths, themes=['light'], allow=(
            {'rule': 'contrast', 'selector': '.status-pill', 'why': '대상 밖 기존 결함: 기존 공개 상태와 리비전 배지 대비'},
            {'rule': 'contrast', 'selector': '.tab, .tab-count', 'why': '대상 밖 기존 결함: 기존 탭 대비'},
        ))
