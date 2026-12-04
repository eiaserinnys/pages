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

    def set_category_failure(page):
        page.add_init_script("""window.failCategories = true; const originalFetch = window.fetch; window.fetch = (...args) => String(args[0]) === '/api/categories' && window.failCategories ? Promise.resolve(new Response(JSON.stringify({error:'시험 오류'}), {status:503,headers:{'Content-Type':'application/json'}})) : originalFetch(...args);""")

    def failed_detail(page, ctx):
        set_category_failure(page)
        page.goto(url + '/dashboard')
        page.locator('[data-category-panel] [data-category-action="retry"]').wait_for()
        page.locator('[data-select-item]').nth(2).click()
        field = page.locator('[data-detail-category]')
        field.wait_for()
        assert field.is_disabled()
        assert field.locator('option:checked').inner_text() == '엠버 앤 블레이드'
        retry = page.locator('[data-detail-content] [data-category-action="retry"]')
        assert retry.is_visible()
        page.evaluate('window.failCategories = false')
        retry.click()
        page.wait_for_function("!document.querySelector('[data-detail-category]').disabled")
        assert field.input_value() == 'category-2'

    def pending_detail(page, ctx):
        page.add_init_script("""const originalFetch = window.fetch; window.fetch = (...args) => String(args[0]) === '/api/categories' ? new Promise(() => {}) : originalFetch(...args);""")
        page.goto(url + '/dashboard')
        page.locator('[data-select-item]').nth(2).click()
        field = page.locator('[data-detail-category]')
        field.wait_for()
        assert field.is_disabled() and field.locator('option:checked').inner_text() == '엠버 앤 블레이드'
        assert page.locator('[data-detail-content] [data-category-retry]').is_hidden()

    def failed_detail_view(page, ctx):
        set_category_failure(page)
        page.goto(url + '/dashboard')
        page.locator('[data-category-panel] [data-category-action="retry"]').wait_for()
        page.locator('[data-select-item]').nth(2).click()
        field = page.locator('[data-detail-category]')
        field.wait_for()
        assert field.is_disabled() and field.locator('option:checked').inner_text() == '엠버 앤 블레이드'
        assert page.locator('[data-detail-content] [data-category-retry]').is_visible()

    def standalone(page, ctx):
        page.goto(url + '/dashboard/documents/sample-document-2')
        field = page.locator('[data-detail-category]')
        field.wait_for()
        box = field.bounding_box()
        card = page.locator('[data-standalone-category]').bounding_box()
        assert page.evaluate('document.documentElement.scrollWidth <= innerWidth')
        assert box['width'] <= 320 and box['x'] + box['width'] <= card['x'] + card['width'] + 1
        assert page.locator('[data-standalone-category] [data-category-retry]').is_hidden()
        assert field.evaluate("e => getComputedStyle(e).fontSize") == page.locator('[data-standalone-category] dt').first.evaluate("e => getComputedStyle(e).fontSize")
        assert field.evaluate("e => {const a=document.querySelector('[data-standalone-category] label').getBoundingClientRect(), b=e.getBoundingClientRect();return Math.abs((a.top+a.bottom-b.top-b.bottom)/2) <= 2}")

    def standalone_pending(page, ctx):
        page.add_init_script("""const originalFetch = window.fetch; window.fetch = (...args) => String(args[0]) === '/api/categories' ? new Promise(() => {}) : originalFetch(...args);""")
        page.goto(url + '/dashboard/documents/sample-document-2')
        field = page.locator('[data-detail-category]')
        field.wait_for(timeout=3000)
        assert field.is_disabled() and field.locator('option:checked').inner_text() == '엠버 앤 블레이드'

    def standalone_failure_view(page, ctx):
        set_category_failure(page)
        page.goto(url + '/dashboard/documents/sample-document-2')
        field = page.locator('[data-detail-category]')
        field.wait_for()
        retry = page.locator('[data-standalone-category] [data-category-retry]')
        retry.wait_for()
        select_box, retry_box = field.bounding_box(), retry.bounding_box()
        assert abs(retry_box['x'] - select_box['x']) <= 1, f"가로 시작점: {select_box}, {retry_box}"
        assert abs(retry_box['y'] - (select_box['y'] + select_box['height']) - 4) <= 1, f"세로 간격: {select_box}, {retry_box}"
        assert page.evaluate('document.documentElement.scrollWidth <= innerWidth')

    def standalone_failure(page, ctx):
        set_category_failure(page)
        page.goto(url + '/dashboard/documents/sample-document-2')
        field = page.locator('[data-detail-category]')
        field.wait_for()
        assert field.is_disabled() and field.locator('option:checked').inner_text() == '엠버 앤 블레이드'
        page.evaluate('window.failCategories = false')
        page.locator('[data-standalone-category] [data-category-action="retry"]').click()
        page.wait_for_function("!document.querySelector('[data-detail-category]').disabled")

    def error_input(page, ctx):
        manage(page, ctx)
        page.evaluate("""() => { const o = window.fetch; window.fetch = (...a) => ['POST','PATCH'].includes(a[1]?.method) && String(a[0]).startsWith('/api/categories') ? Promise.resolve(new Response(JSON.stringify({error:'이미 있는 카테고리 이름입니다.'}), {status:409,headers:{'Content-Type':'application/json'}})) : o(...a); }""")
        field = page.get_by_label('새 카테고리 이름')
        field.fill('중복으로 입력한 이름')
        field.press('Enter')
        page.get_by_role('alert').wait_for()
        assert field.input_value() == '중복으로 입력한 이름'
        assert field.evaluate('(e) => e === document.activeElement')
        assert field.evaluate("e => e.parentElement.contains(document.querySelector('[role=alert]'))")
        page.get_by_role('button', name='조사와 에세이 이름 바꾸기').click()
        rename = page.get_by_label('새 이름')
        rename.fill('다른 중복 이름')
        rename.press('Enter')
        page.get_by_role('alert').wait_for()
        assert rename.input_value() == '다른 중복 이름'
        assert rename.evaluate('(e) => e === document.activeElement')
        assert rename.evaluate("e => e.closest('[data-category-id]').contains(document.querySelector('[role=alert]'))")

    def dialog_focus(page, ctx):
        manage(page, ctx)
        edit = page.get_by_role('button', name='조사와 에세이 이름 바꾸기')
        edit.click()
        page.keyboard.press('Escape')
        assert edit.evaluate('(e) => e === document.activeElement')
        edit.click()
        page.get_by_role('button', name='이름 바꾸기 취소').click()
        assert edit.evaluate('(e) => e === document.activeElement')
        edit.click()
        page.get_by_label('새 이름').press('Enter')
        page.wait_for_function("document.activeElement.getAttribute('aria-label') === '조사와 에세이 이름 바꾸기'")
        delete = page.get_by_role('button', name='크랙 캐릭터 삭제')
        delete.click()
        page.keyboard.press('Escape')
        assert delete.evaluate('(e) => e === document.activeElement')
        delete.click()
        page.get_by_role('button', name='취소', exact=True).click()
        assert delete.evaluate('(e) => e === document.activeElement')
        delete.click()
        page.get_by_role('button', name='삭제', exact=True).click()
        page.wait_for_function("document.activeElement.getAttribute('aria-label') === 'LoL 전적 분석 삭제'")

    def delay_detail(page):
        page.add_init_script("""const o=window.fetch; window.fetch=(...a)=>String(a[0]).startsWith('/api/dashboard/documents/') ? new Promise(resolve => window.releaseDetail=()=>o(...a).then(resolve)) : o(...a);""")

    def wide_loading(page, ctx):
        delay_detail(page)
        open_page(page, ctx)
        page.locator('[data-select-item]').nth(1).click()
        assert page.locator('[data-detail-content] [data-close-detail]').count() == 0
        assert page.locator('[data-detail-content] .detail-placeholder').is_visible()

    def drawer_loading(page, ctx):
        delay_detail(page)
        open_page(page, ctx)
        page.locator('[data-select-item]').nth(1).focus()
        page.keyboard.press('Enter')
        close = page.locator('[data-detail-content] [data-close-detail]')
        assert close.evaluate('(e) => e === document.activeElement')
        assert page.locator('[data-detail-content] .detail-header').count() == 1

    def drawer_focus(page, ctx):
        delay_detail(page)
        open_page(page, ctx)
        row = page.locator('[data-select-item]').nth(1)
        row.focus()
        page.keyboard.press('Enter')
        close = page.locator('[data-detail-content] [data-close-detail]')
        assert close.evaluate('(e) => e === document.activeElement')
        before = close.bounding_box()
        page.evaluate('window.releaseDetail()')
        page.locator('[data-detail-category]').wait_for()
        after = close.bounding_box()
        assert abs(before['x'] - after['x']) <= 1 and abs(before['y'] - after['y']) <= 1, f"닫기 위치: {before}, {after}"
        assert close.evaluate('(e) => e === document.activeElement')
        page.keyboard.press('Escape')
        assert row.evaluate('(e) => e === document.activeElement')

    def wide_focus(page, ctx):
        open_page(page, ctx)
        row = page.locator('[data-select-item]').nth(1)
        row.focus()
        page.keyboard.press('Enter')
        page.locator('[data-detail-category]').wait_for()
        assert row.evaluate('(e) => e === document.activeElement')

    def picker_height(page, ctx):
        page.add_init_script("""window.categoryMode='wait'; const o=window.fetch; window.fetch=(...a)=>String(a[0])==='/api/categories' && window.categoryMode==='wait' ? new Promise(resolve => window.resolveCategory=()=>o(...a).then(resolve)) : String(a[0])==='/api/categories' && window.categoryMode==='fail' ? Promise.resolve(new Response(JSON.stringify({error:'시험 오류'}),{status:503,headers:{'Content-Type':'application/json'}})) : o(...a);""")
        page.goto(url + '/dashboard')
        picker = page.locator('[data-category-picker]')
        assert picker.locator('select:disabled').is_visible()
        start = picker.bounding_box()['height']
        top = page.locator('.list-toolbar').bounding_box()['y']
        page.evaluate("window.categoryMode='ok'; window.resolveCategory()")
        page.locator('[data-category-filter]').wait_for()
        assert abs(picker.bounding_box()['height'] - start) <= 1
        assert abs(page.locator('.list-toolbar').bounding_box()['y'] - top) <= 1
        assert page.get_by_role('button', name='카테고리 관리', exact=True).filter(visible=True).evaluate("e => getComputedStyle(e).borderStyle !== 'none' && parseFloat(getComputedStyle(e).borderWidth) > 0")
        page.add_init_script("window.categoryMode='fail'")
        page.reload()
        page.locator('[data-category-picker] [data-category-action=retry]').wait_for()
        assert abs(picker.bounding_box()['height'] - start) <= 1
        assert abs(page.locator('.list-toolbar').bounding_box()['y'] - top) <= 1

    def detail_alignment(page, ctx):
        open_page(page, ctx)
        if ctx['width'] <= 640:
            page.locator('[data-category-filter]').select_option('category-2')
        else:
            page.locator('[data-category-value="category-2"]').click()
        page.locator('[data-select-item]').first.click()
        page.locator('[data-detail-category]').wait_for()
        def aligned():
            return page.locator('.field-row').evaluate("e => {const a=e.querySelector('label').getBoundingClientRect(), b=e.querySelector('select').getBoundingClientRect();return Math.abs((a.top+a.bottom-b.top-b.bottom)/2) <= 1}")
        assert aligned()
        page.evaluate("""() => { const o=window.fetch; window.fetch=(...a)=>a[1]?.method==='PUT'?Promise.resolve(new Response(JSON.stringify({error:'시험 오류'}),{status:500,headers:{'Content-Type':'application/json'}})):o(...a); }""")
        page.locator('[data-detail-category]').select_option('category-0')
        page.locator('[data-category-error]').get_by_text('저장하지 못했습니다.', exact=False).wait_for()
        assert aligned()

    for name, fn, widths in [
        ('selected-detail', selected_detail, [1440]), ('all', all_view, [1440]),
        ('manage', manage, [1440]), ('rename', rename, [1440]), ('confirm', confirm, [1440]),
        ('mobile-picker', mobile_picker, [360]), ('mobile-detail', mobile_detail, [360]),
        ('loading', loading, [1440]), ('load-failure', failure, [1440]), ('save-failure', save_failure, [1440]),
        ('pages-tab', pages_tab, [820]), ('op14-focus', focus_return, [1440]), ('op15-keyboard', tab_escape, [1440]),
        ('op16-narrow', narrow, [360]), ('op17-error', save_failure, [1440]), ('op18-resize', resize, [1440]),
        ('manage-actions', edit_management, [1440]), ('move-document', move_document, [1440]),
        ('pending-detail', pending_detail, [1440]), ('failed-detail-view', failed_detail_view, [1440]), ('failed-detail-retry', failed_detail, [1440]), ('standalone', standalone, [1440, 820, 360]),
        ('standalone-pending', standalone_pending, [360]), ('standalone-failure', standalone_failure, [360]), ('standalone-failure-view', standalone_failure_view, [1440, 820, 360]), ('error-input', error_input, [1440, 360]),
        ('dialog-focus', dialog_focus, [1440]), ('drawer-focus', drawer_focus, [820, 360]), ('drawer-loading', drawer_loading, [820, 360]), ('wide-loading', wide_loading, [1440]),
        ('wide-focus', wide_focus, [1440]), ('picker-height', picker_height, [360]),
        ('detail-alignment', detail_alignment, [1440, 820, 360]),
    ]:
        probe.state(name, fn, widths=widths, themes=['light'], allow=(
            {'rule': 'contrast', 'selector': '.manage-count', 'why': '기준 미달 기존 결함: 관리 대화상자 개수 글자 대비'},
            {'rule': 'contrast', 'selector': '.status-pill', 'why': '대상 밖 기존 결함: 기존 공개 상태와 리비전 배지 대비'},
            {'rule': 'contrast', 'selector': '.tab, .tab-count', 'why': '대상 밖 기존 결함: 기존 탭 대비'},
            {'rule': 'contrast', 'selector': '.topbar code, .comment-row details p', 'why': '대상 밖 기존 결함: 독립 상세의 기존 slug와 닫힌 코멘트 대비'},
            {'rule': 'contrast', 'selector': '.load-sentinel, .revision-item > a', 'why': '기준 미달 기존 결함: 목록의 끝 안내와 리비전 열기 대비'},
            {'rule': 'clipped-text', 'selector': '.table-wrap table', 'why': '대상 밖 기존 결함: 독립 상세 기존 리비전 표의 잘림 감지'},
        ))
