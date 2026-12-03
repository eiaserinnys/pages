'use strict';

const DASHBOARD_CATEGORIES_SCRIPT = `
function createCategoryController(config) {
  const panel = document.querySelector('[data-category-panel]');
  const picker = document.querySelector('[data-category-picker]');
  const root = document.querySelector('[data-dialog-root]');
  const gear = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12.22 2h-.44a2 2 0 0 0-2 2v.18a2 2 0 0 1-1 1.73l-.43.25a2 2 0 0 1-2 0l-.15-.08a2 2 0 0 0-2.73.73l-.22.38a2 2 0 0 0 .73 2.73l.15.1a2 2 0 0 1 1 1.72v.51a2 2 0 0 1-1 1.74l-.15.09a2 2 0 0 0-.73 2.73l.22.38a2 2 0 0 0 2.73.73l.15-.08a2 2 0 0 1 2 0l.43.25a2 2 0 0 1 1 1.73V20a2 2 0 0 0 2 2h.44a2 2 0 0 0 2-2v-.18a2 2 0 0 1 1-1.73l.43-.25a2 2 0 0 1 2 0l.15.08a2 2 0 0 0 2.73-.73l.22-.39a2 2 0 0 0-.73-2.73l-.15-.08a2 2 0 0 1-1-1.74v-.5a2 2 0 0 1 1-1.74l.15-.09a2 2 0 0 0 .73-2.73l-.22-.38a2 2 0 0 0-2.73-.73l-.15.08a2 2 0 0 1-2 0l-.43-.25a2 2 0 0 1-1-1.73V4a2 2 0 0 0-2-2z"/><circle cx="12" cy="12" r="3"/></svg>';
  const icons = { edit: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M21 5 8 19l-6 2 2-6L18 2z M15 5l4 4"/></svg>', delete: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M3 6h18M5 6v14h14V6M8 6V3h8v3"/></svg>', save: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M20 6 9 17l-5-5"/></svg>', cancel: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M18 6 6 18M6 6l12 12"/></svg>' };
  let data = null;
  let selected = '';
  let dialog = '';
  let target = null;
  let editing = null;
  let previousFocus = null;
  let focusArea = null;
  let error = '';
  let loadError = '';
  let errorField = '';
  let addDraft = '';
  let renameDraft = '';
  const esc = (value) => String(value == null ? '' : value).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;').replace(/'/g, '&#39;');
  const button = (action, label, icon, extra = '', disabled = false) => '<button type="button" class="icon-button quiet ' + extra + '" data-category-action="' + action + '" aria-label="' + esc(label) + '" title="' + esc(label) + '"' + (disabled ? ' disabled' : '') + '>' + icon + '</button>';
  async function call(url, method = 'GET', body) {
    const response = await fetch(url, { method, headers: body === undefined ? {} : { 'Content-Type': 'application/json' }, body: body === undefined ? undefined : JSON.stringify(body) });
    const result = await response.json();
    if (!response.ok) throw new Error(result.error || '요청을 처리하지 못했습니다.');
    return result;
  }
  function options(value, all, currentName) {
    const current = !data && value !== 'uncategorized' && currentName ? [{ id: value, name: currentName }] : [];
    const choices = (all ? [{ id: '', name: '전체' }] : []).concat(data ? data.categories : current, [{ id: 'uncategorized', name: '미분류' }]);
    return choices.map((c) => '<option value="' + esc(c.id) + '"' + (c.id === value ? ' selected' : '') + '>' + esc(c.name) + '</option>').join('');
  }
  function render() {
    if (!panel || !picker) return;
    const head = '<div class="category-head"><span>카테고리</span>' + button('manage', '카테고리 관리', gear) + '</div>';
    if (!data) {
      panel.innerHTML = head + '<div class="category-list" aria-live="polite">' + (loadError ? '<div class="category-message">카테고리를 불러오지 못했습니다.<br><button class="button secondary compact" type="button" data-category-action="retry">다시 시도</button></div>' : '<p class="category-message">불러오는 중…</p>') + '</div>';
      picker.innerHTML = (loadError ? '<button class="button secondary" type="button" data-category-action="retry">카테고리 다시 시도</button>' : '<select class="category-select" aria-label="카테고리" disabled><option>카테고리 불러오는 중…</option></select>') + button('manage', '카테고리 관리', gear, '', true).replace('icon-button quiet ', 'icon-button ');
      return;
    }
    function item(id, name, count, cls) {
      return '<button type="button" class="category-item ' + cls + '" data-category-value="' + esc(id) + '"' + (id === selected ? ' aria-current="true"' : '') + '><span class="category-name">' + esc(name) + '</span><span class="category-count">' + count + '</span></button>';
    }
    panel.innerHTML = head + '<div class="category-list">' + item('', '전체', data.totalCount, 'is-all') + data.categories.map((c) => item(c.id, c.name, c.documentCount, '')).join('') + item('uncategorized', '미분류', data.uncategorizedCount, 'is-uncategorized') + '</div>';
    picker.innerHTML = '<select class="category-select" data-category-filter aria-label="카테고리">' + options(selected, true) + '</select>' + button('manage', '카테고리 관리', gear).replace('icon-button quiet ', 'icon-button ');
  }
  async function load() {
    loadError = ''; data = null; render(); syncDetail();
    try { data = await call('/api/categories'); } catch (e) { loadError = e.message; }
    render(); syncDetail();
  }
  function syncDetail() {
    document.querySelectorAll('[data-detail-category]').forEach((field) => {
      field.innerHTML = options(field.dataset.previous, false, field.dataset.categoryName);
      field.disabled = !data;
      const retry = field.parentElement.querySelector('[data-category-retry]');
      if (retry) retry.hidden = !loadError;
    });
  }
  async function refresh() {
    data = await call('/api/categories'); render(); syncDetail();
  }
  function select(value) { selected = value; render(); config.onFilter(value); }
  function categoryField(detail) {
    const value = detail.category ? detail.category.id : 'uncategorized';
    const name = detail.category ? detail.category.name : '미분류';
    return '<div class="field-row"><dt><label for="detail-category">카테고리</label></dt><dd><select class="category-select" id="detail-category" data-detail-category data-slug="' + esc(detail.slug) + '" data-previous="' + esc(value) + '" data-category-name="' + esc(name) + '"' + (!data ? ' disabled' : '') + '>' + options(value, false, name) + '</select><span class="category-error" data-category-error role="status"></span><button class="button secondary compact category-retry" type="button" data-category-action="retry" data-category-retry' + (!loadError ? ' hidden' : '') + '>다시 시도</button></dd></div>';
  }
  async function saveDocument(selectElement) {
    const previous = selectElement.dataset.previous;
    selectElement.disabled = true;
    const message = selectElement.parentElement.querySelector('[data-category-error]');
    message.textContent = '';
    try {
      const result = await call('/api/documents/' + encodeURIComponent(selectElement.dataset.slug) + '/category', 'PUT', { categoryId: selectElement.value === 'uncategorized' ? null : selectElement.value });
      selectElement.dataset.previous = selectElement.value;
      selectElement.dataset.categoryName = result.category ? result.category.name : '미분류';
      await refresh();
      config.onChanged(result);
    } catch (e) { selectElement.value = previous; message.textContent = '저장하지 못했습니다. 다시 시도해 주세요. ' + e.message; }
    finally { selectElement.disabled = false; }
  }
  function renderDialog(focus) {
    if (!root) return;
    const shell = document.querySelector('.dashboard-shell');
    if (shell) shell.inert = Boolean(dialog);
    if (!dialog) { root.innerHTML = ''; if (previousFocus && previousFocus.isConnected) previousFocus.focus(); else if (focusArea) focusArea.querySelector('[data-category-action="manage"]')?.focus(); return; }
    if (dialog === 'confirm') {
      root.innerHTML = '<div class="dialog-backdrop"><section class="dialog is-confirm" role="alertdialog" aria-modal="true" aria-labelledby="confirm-title" aria-describedby="confirm-text"><header class="dialog-header"><h2 class="detail-title" id="confirm-title">' + esc(target.name) + ' 카테고리를 지울까요?</h2></header><p class="dialog-text" id="confirm-text">문서 ' + target.documentCount + '건은 미분류로 옮겨집니다.<br>문서는 지워지지 않습니다.</p>' + (error ? '<p class="category-error" role="alert">' + esc(error) + '</p>' : '') + '<div class="dialog-actions"><button class="button secondary" type="button" data-category-action="cancel-delete">취소</button><button class="button danger" type="button" data-category-action="confirm-delete">삭제</button></div></section></div>';
      if (focus) root.querySelector('[data-category-action="cancel-delete"]').focus();
      return;
    }
    const rows = data.categories.map((c) => '<div class="manage-row" data-category-id="' + esc(c.id) + '">' + (editing === c.id ? '<input class="text-input" data-rename maxlength="40" aria-label="새 이름" value="' + esc(renameDraft) + '">' : '<span class="manage-name" title="' + esc(c.name) + '">' + esc(c.name) + '</span>') + '<span class="manage-count">' + c.documentCount + '</span><span class="row-actions">' + (editing === c.id ? button('save-rename', '이름 저장', icons.save) + button('cancel-rename', '이름 바꾸기 취소', icons.cancel) : button('rename', c.name + ' 이름 바꾸기', icons.edit) + button('delete', c.name + ' 삭제', icons.delete, 'danger-hover')) + '</span>' + (editing === c.id && errorField === 'rename' ? '<p class="category-error manage-error" role="alert">' + esc(error) + '</p>' : '') + '</div>').join('');
    root.innerHTML = '<div class="dialog-backdrop"><section class="dialog" role="dialog" aria-modal="true" aria-labelledby="manage-title"><header class="dialog-header detail-header"><h2 class="detail-title" id="manage-title">카테고리 관리</h2><button class="icon-button" type="button" data-category-action="close" aria-label="닫기">×</button></header><div class="dialog-body">' + rows + '<div class="manage-row"><span class="manage-name is-fixed">미분류</span><span class="manage-count">' + data.uncategorizedCount + '</span><span class="row-actions">' + button('', '미분류는 이름을 바꿀 수 없음', icons.edit, '', true) + button('', '미분류는 지울 수 없음', icons.delete, '', true) + '</span></div></div><form class="manage-add" data-category-add><input class="text-input" name="name" maxlength="40" placeholder="새 카테고리 이름" aria-label="새 카테고리 이름" value="' + esc(addDraft) + '"><button class="button" type="submit">추가</button>' + (errorField === 'add' ? '<p class="category-error manage-error" role="alert">' + esc(error) + '</p>' : '') + '</form></section></div>';
    if (focus && typeof focus === 'object') {
      const row = Array.from(root.querySelectorAll('[data-category-id]')).find((element) => element.dataset.categoryId === focus.id);
      (row?.querySelector('[data-category-action="' + focus.action + '"]') || root.querySelector('[name="name"]')).focus();
    } else if (focus) { const input = root.querySelector(editing ? '[data-rename]' : '[name="name"]'); input.focus(); if (editing && !error) input.select(); }
  }
  async function mutate(method, url, body) {
    error = ''; errorField = '';
    const editedId = editing;
    if (method === 'PATCH') renameDraft = body.name; else addDraft = body.name;
    try {
      await call(url, method, body);
      editing = null; addDraft = ''; await refresh();
      renderDialog(editedId ? { id: editedId, action: 'rename' } : true);
    } catch (e) { error = e.message; errorField = editedId ? 'rename' : 'add'; renderDialog(true); }
  }
  async function click(event) {
    const choice = event.target.closest('[data-category-value]');
    if (choice) return select(choice.dataset.categoryValue);
    const action = event.target.closest('[data-category-action]');
    if (!action) return;
    const cmd = action.dataset.categoryAction;
    const row = action.closest('[data-category-id]');
    const item = row && data.categories.find((c) => c.id === row.dataset.categoryId);
    if (cmd === 'retry') return load();
    if (cmd === 'manage' && data) { previousFocus = action; focusArea = action.closest('[data-category-panel], [data-category-picker]'); dialog = 'manage'; error = ''; return renderDialog(true); }
    if (cmd === 'close') { dialog = ''; editing = null; return renderDialog(false); }
    if (cmd === 'rename') { editing = item.id; renameDraft = item.name; error = ''; errorField = ''; return renderDialog(true); }
    if (cmd === 'cancel-rename') { const id = editing; editing = null; error = ''; errorField = ''; return renderDialog({ id, action: 'rename' }); }
    if (cmd === 'save-rename') return mutate('PATCH', '/api/categories/' + encodeURIComponent(editing), { name: root.querySelector('[data-rename]').value });
    if (cmd === 'delete') { target = item; dialog = 'confirm'; error = ''; return renderDialog(true); }
    if (cmd === 'cancel-delete') { dialog = 'manage'; error = ''; return renderDialog({ id: target.id, action: 'delete' }); }
    if (cmd === 'confirm-delete') {
      try {
        const index = data.categories.findIndex((c) => c.id === target.id);
        const neighbor = data.categories[index + 1] || data.categories[index - 1];
        action.disabled = true; await call('/api/categories/' + encodeURIComponent(target.id), 'DELETE');
        if (selected === target.id) select('');
        await refresh(); dialog = 'manage'; error = ''; renderDialog(neighbor ? { id: neighbor.id, action: 'delete' } : true); config.onDeleted(target.id);
      } catch (e) { error = e.message; renderDialog(true); }
    }
  }
  document.addEventListener('click', click);
  document.addEventListener('change', (event) => {
    if (event.target.matches('[data-category-filter]')) select(event.target.value);
    if (event.target.matches('[data-detail-category]')) saveDocument(event.target);
  });
  document.addEventListener('submit', (event) => {
    if (!event.target.matches('[data-category-add]')) return;
    event.preventDefault(); mutate('POST', '/api/categories', { name: event.target.elements.name.value });
  });
  document.addEventListener('keydown', (event) => {
    if (!dialog) return;
    if (event.key === 'Escape') { event.preventDefault(); event.stopImmediatePropagation(); let focus = true; if (dialog === 'confirm') { dialog = 'manage'; error = ''; focus = { id: target.id, action: 'delete' }; } else if (editing) { focus = { id: editing, action: 'rename' }; editing = null; error = ''; errorField = ''; } else dialog = ''; renderDialog(focus); }
    if (event.key === 'Enter' && editing && event.target.matches('[data-rename]') && !event.isComposing) { event.preventDefault(); root.querySelector('[data-category-action="save-rename"]').click(); }
    if (event.key === 'Tab') { const focusable = Array.from(root.querySelectorAll('button:not(:disabled), input:not(:disabled), select:not(:disabled)')); const first = focusable[0], last = focusable[focusable.length - 1]; if (event.shiftKey && document.activeElement === first) { event.preventDefault(); last.focus(); } else if (!event.shiftKey && document.activeElement === last) { event.preventDefault(); first.focus(); } }
  }, true);
  load();
  return { categoryField, get selected() { return selected; }, get totalCount() { return data?.totalCount; }, load };
}
`;
module.exports = { DASHBOARD_CATEGORIES_SCRIPT };
