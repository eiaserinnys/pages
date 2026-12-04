'use strict';

const DASHBOARD_VIEW_LINKS_SCRIPT = `
function createViewLinkController(config) {
  const root = document.querySelector('[data-dialog-root]');
  const esc = (value) => String(value == null ? '' : value).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;').replace(/'/g, '&#39;');
  const icons = {
    copy: '<svg viewBox="0 0 24 24" aria-hidden="true"><rect x="8" y="8" width="12" height="12" rx="2"/><path d="M16 8V6a2 2 0 0 0-2-2H6a2 2 0 0 0-2 2v8a2 2 0 0 0 2 2h2"/></svg>',
    check: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M20 6 9 17l-5-5"/></svg>',
    delete: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M3 6h18M5 6v14h14V6M8 6V3h8v3"/></svg>',
  };
  let detail = null;
  let selected = null;
  let trigger = null;
  let busy = false;
  let error = '';
  function button(action, label, icon) {
    return '<button type="button" class="icon-button quiet" data-view-action="' + action + '" aria-label="' + label + '" title="' + label + '">' + icon + '</button>';
  }
  function render(detailValue) {
    detail = detailValue;
    if (!detail.private) return '';
    const rows = (detail.viewLinks || []).map((link) => {
      const status = { active: '유효', expired: '만료', revoked: '폐기됨' }[link.status];
      const actions = link.status === 'active' ? '<span class="row-actions">' + button('copy', '링크 복사', icons.copy) + button('revoke', '링크 폐기', icons.delete) + '</span>' : '<span></span>';
      const ended = link.status !== 'active';
      const date = link.status === 'revoked' ? link.revokedAt : link.expiresAt;
      return '<article class="revision-item' + (ended ? ' is-ended' : '') + '" data-view-link-id="' + esc(link.id) + '"><span class="status-pill">' + status + '</span><span class="revision-meta">' + '<span class="view-link-date">' + (link.status === 'revoked' ? '' : '~ ') + esc(config.formatDate(date)) + '</span>' + (link.latest ? '' : ' · <span class="view-link-date">이전 판</span>') + '</span>' + actions + '</article>';
    }).join('');
    return '<section data-view-links><h3 class="revision-heading">보기 링크</h3><div class="detail-actions view-link-controls"><select class="category-select" data-view-days aria-label="유효기간"><option value="1">1일</option><option value="7" selected>7일</option><option value="30">30일</option></select><button class="button compact" type="button" data-view-action="issue">발급</button></div><p class="category-error view-link-error" data-view-error role="status"></p><div class="revision-list">' + rows + '</div></section>';
  }
  function showError(message) {
    const target = document.querySelector('[data-view-error]');
    if (target) target.textContent = message;
  }
  async function call(url, method, body) {
    const response = await fetch(url, { method, headers: body ? { 'Content-Type': 'application/json' } : {}, body: body ? JSON.stringify(body) : undefined });
    if (!response.ok) throw new Error('request failed');
    return response.json();
  }
  async function issue(section) {
    if (busy) return;
    busy = true;
    const select = section.querySelector('[data-view-days]');
    const issueButton = section.querySelector('[data-view-action="issue"]');
    select.disabled = issueButton.disabled = true;
    showError('');
    try {
      const endpoint = '/api/dashboard/' + detail.kind + '/' + encodeURIComponent(detail.kind === 'documents' ? detail.slug : detail.id) + '/view-links';
      const link = await call(endpoint, 'POST', { days: Number(select.value) });
      if (!section.isConnected) return;
      detail.viewLinks.unshift(link);
      const days = select.value;
      section.outerHTML = render(detail);
      const next = document.querySelector('[data-view-days]');
      next.value = days;
      document.querySelector('[data-view-action="issue"]').focus();
    } catch { if (section.isConnected) showError('발급하지 못했습니다. 다시 시도해 주세요.'); }
    finally { busy = false; if (section.isConnected) select.disabled = issueButton.disabled = false; }
  }
  function closeDialog() {
    selected = null;
    root.innerHTML = '';
    const shell = document.querySelector('.dashboard-shell');
    if (shell) shell.inert = false;
    if (trigger && trigger.isConnected) trigger.focus();
  }
  function openDialog(link, buttonElement) {
    selected = link; trigger = buttonElement;
    document.querySelector('.dashboard-shell').inert = true;
    root.innerHTML = '<div class="dialog-backdrop"><section class="dialog is-confirm" role="alertdialog" aria-modal="true" aria-labelledby="view-confirm-title"><header class="dialog-header"><h2 class="detail-title" id="view-confirm-title">보기 링크를 폐기할까요?</h2></header><p class="dialog-text">폐기하면 이 링크로 열 수 없습니다.</p><p class="category-error" data-view-dialog-error role="alert"></p><div class="dialog-actions"><button class="button secondary" type="button" data-view-dialog="cancel">취소</button><button class="button danger" type="button" data-view-dialog="confirm">폐기</button></div></section></div>';
    root.querySelector('[data-view-dialog="cancel"]').focus();
  }
  async function confirmDialog(buttonElement) {
    buttonElement.disabled = true;
    try {
      const result = await call('/api/dashboard/view-links/' + encodeURIComponent(selected.id), 'DELETE');
      const index = detail.viewLinks.findIndex((link) => link.id === result.id);
      detail.viewLinks[index] = result;
      const section = document.querySelector('[data-view-links]');
      const days = section.querySelector('[data-view-days]').value;
      closeDialog();
      section.outerHTML = render(detail);
      document.querySelector('[data-view-days]').value = days;
      document.querySelector('[data-view-action="issue"]').focus();
    } catch {
      root.querySelector('[data-view-dialog-error]').textContent = '폐기하지 못했습니다. 다시 시도해 주세요.';
      buttonElement.disabled = false;
    }
  }
  document.addEventListener('click', async (event) => {
    const dialogButton = event.target.closest('[data-view-dialog]');
    if (dialogButton) {
      if (dialogButton.dataset.viewDialog === 'cancel') closeDialog();
      else await confirmDialog(dialogButton);
      return;
    }
    const action = event.target.closest('[data-view-action]');
    if (!action) return;
    const section = action.closest('[data-view-links]');
    if (action.dataset.viewAction === 'issue') return issue(section);
    const row = action.closest('[data-view-link-id]');
    const link = detail.viewLinks.find((item) => item.id === row.dataset.viewLinkId);
    if (action.dataset.viewAction === 'revoke') return openDialog(link, action);
    if (action.dataset.viewAction === 'copy') {
      showError('');
      try {
        await navigator.clipboard.writeText(link.url);
        action.innerHTML = icons.check; action.setAttribute('aria-label', '복사됨'); action.title = '복사됨';
        setTimeout(() => { if (action.isConnected) { action.innerHTML = icons.copy; action.setAttribute('aria-label', '링크 복사'); action.title = '링크 복사'; } }, 1800);
      } catch { showError('복사하지 못했습니다. 다시 시도해 주세요.'); }
    }
  });
  document.addEventListener('keydown', (event) => {
    if (!selected) return;
    if (event.key === 'Escape') { event.preventDefault(); event.stopImmediatePropagation(); closeDialog(); }
    if (event.key === 'Tab') {
      const buttons = Array.from(root.querySelectorAll('button:not(:disabled)'));
      if (event.shiftKey && document.activeElement === buttons[0]) { event.preventDefault(); buttons[buttons.length - 1].focus(); }
      else if (!event.shiftKey && document.activeElement === buttons[buttons.length - 1]) { event.preventDefault(); buttons[0].focus(); }
    }
  }, true);
  return { render };
}
`;
module.exports = { DASHBOARD_VIEW_LINKS_SCRIPT };
