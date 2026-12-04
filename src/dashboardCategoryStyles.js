'use strict';

const DASHBOARD_CATEGORY_STYLES = `
.tab, .button, .icon-button, .category-item, .item-select { user-select: none; -webkit-user-select: none; }


.dashboard-workspace.has-categories { grid-template-columns: 232px minmax(0, 1fr); }
.dashboard-workspace.has-categories.detail-open { grid-template-columns: 232px minmax(0, 1fr) minmax(340px, 430px); }

.category-panel {
  display: flex;
  flex-direction: column;
  min-width: 0;
  min-height: 0;
  border-right: 1px solid var(--line);
  background: #fbfbfc;
}
.category-head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 12px;
  min-height: 46px;
  padding: 0 8px 0 18px;
  border-bottom: 1px solid var(--line);
  color: var(--muted);
  font-size: 13px;
  font-weight: 650;
}
.category-list {
  display: grid;
  align-content: start;
  gap: 2px;
  min-height: 0;
  padding: 8px;
  overflow-y: auto;
  overscroll-behavior: contain;
}
.category-item {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 10px;
  min-width: 0;
  min-height: 38px;
  padding: 0 10px;
  border: 0;
  border-radius: 9px;
  background: transparent;
  color: var(--text);
  cursor: pointer;
  font-size: 13px;
  font-weight: 650;
  text-align: left;
}
.category-item:hover { background: rgba(0, 0, 0, 0.045); }
.category-item[aria-current="true"] { background: var(--blue-soft); color: #0058b3; }
.category-item.is-all { margin-bottom: 8px; }
.category-item.is-uncategorized { margin-top: 8px; }
.category-name { min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.category-count {
  flex: 0 0 auto;
  color: var(--muted);
  font-size: 12px;
  font-variant-numeric: tabular-nums;
}
.category-item[aria-current="true"] .category-count { color: inherit; }


.icon-button { display: inline-grid; place-items: center; padding: 0; color: var(--text); }
.icon-button svg { width: 16px; height: 16px; fill: none; stroke: currentColor; stroke-width: 1.7; stroke-linecap: round; stroke-linejoin: round; }
.icon-button.quiet { border-color: transparent; background: transparent; color: var(--muted); }
.icon-button.quiet:hover { background: rgba(0, 0, 0, 0.055); color: var(--text); }
.icon-button.quiet.danger-hover:hover { background: rgba(215, 0, 21, 0.07); color: var(--red); }
.button:disabled, .icon-button:disabled { cursor: default; opacity: 0.32; }
.icon-button:disabled:hover { background: transparent; color: var(--muted); }


.item-category { color: var(--text); font-weight: 650; }
.item-category.is-uncategorized { color: var(--muted); }


.category-select, .text-input {
  width: 100%;
  min-width: 0;
  min-height: 34px;
  border: 1px solid var(--line);
  border-radius: 9px;
  outline: none;
  background-color: #fff;
  color: var(--text);
}
.category-select {
  padding: 0 34px 0 11px;
  background-image: url("data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 24 24' fill='none' stroke='%236e6e73' stroke-width='2.2' stroke-linecap='round' stroke-linejoin='round'%3E%3Cpath d='m6 9 6 6 6-6'/%3E%3C/svg%3E");
  background-position: right 12px center;
  background-repeat: no-repeat;
  background-size: 14px 14px;
  font-size: 13px;
  appearance: none;
  -webkit-appearance: none;
  cursor: pointer;
}
.text-input { padding: 0 12px; font-size: 15px; }
.category-select:focus, .text-input:focus {
  border-color: rgba(0, 113, 227, 0.5);
  box-shadow: 0 0 0 4px var(--blue-soft);
}


.detail-meta .field-row { align-items: start; padding: 6px 0; }
.detail-meta .field-row dt { line-height: 34px; }


.category-picker { display: none; }


.dialog-backdrop {
  position: fixed;
  z-index: 60;
  inset: 0;
  display: grid;
  place-items: center;
  padding: 24px;
  background: rgba(0, 0, 0, 0.28);
}
.dialog {
  display: flex;
  flex-direction: column;
  width: min(480px, 100%);
  max-height: calc(100vh - 48px);
  border: 1px solid var(--line);
  border-radius: 16px;
  overflow: hidden;
  background: var(--surface-strong);
  box-shadow: 0 24px 64px rgba(0, 0, 0, 0.18);
}
.dialog.is-confirm { width: min(400px, 100%); }
.dialog-header { padding: 22px 22px 8px; }
.dialog-header .detail-title { margin-top: 0; }
.dialog-body { min-height: 0; padding: 0 22px; overflow-y: auto; overscroll-behavior: contain; }
.manage-row {
  display: grid;
  grid-template-columns: minmax(0, 1fr) auto auto;
  align-items: center;
  gap: 12px;
  min-height: 50px;
  border-bottom: 1px solid rgba(0, 0, 0, 0.07);
}
.manage-row:last-child { border-bottom: 0; }
.manage-name { min-width: 0; overflow: hidden; font-size: 15px; font-weight: 650; text-overflow: ellipsis; white-space: nowrap; }
.manage-name.is-fixed { color: var(--muted); }
.manage-count { min-width: 3ch; color: var(--muted); font-size: 12px; font-variant-numeric: tabular-nums; text-align: right; }
.row-actions { display: inline-flex; gap: 2px; }
.manage-add {
  display: grid;
  grid-template-columns: minmax(0, 1fr) auto;
  gap: 8px;
  padding: 14px 22px 22px;
  border-top: 1px solid var(--line);
}
.dialog-text { margin-top: 10px; padding: 0 22px; font-size: 14px; line-height: 1.5; }
.dialog-actions { display: flex; justify-content: flex-end; gap: 8px; padding: 20px 22px 22px; }

@media (max-width: 900px) {
  .dashboard-workspace.has-categories.detail-open { grid-template-columns: 232px minmax(0, 1fr); }
}
@media (max-width: 640px) {
  .dashboard-workspace.has-categories,
  .dashboard-workspace.has-categories.detail-open { grid-template-columns: minmax(0, 1fr); }
  .category-panel { display: none; }
  .category-picker {
    display: grid;
    grid-template-columns: minmax(0, 1fr) auto;
    align-items: center;
    gap: 8px;
  }
  .category-picker .category-select, .category-picker .button { min-height: 42px; border-radius: 12px; }
  .category-picker .icon-button { width: 42px; height: 42px; }
  .category-select, .text-input { font-size: 16px; }
}


.dialog .detail-title, .dialog-text { word-break: keep-all; overflow-wrap: anywhere; text-wrap: pretty; }

.manage-row .text-input { width: calc(100% + 13px); margin-left: -13px; }
[hidden] { display: none !important; }
.detail-title { word-break: keep-all; overflow-wrap: anywhere; }
.category-message button { color: #0058b3; }
.category-message { word-break: keep-all; overflow-wrap: anywhere; padding: 12px; color: var(--muted); font-size: 13px; }
.category-error { display: block; color: var(--red); font-size: 13px; padding: 4px 22px; word-break: keep-all; overflow-wrap: anywhere; }
.category-error:empty { display: none; }
.manage-error { grid-column: 1 / -1; padding: 0 0 8px; margin: 0; }
.manage-row .manage-error { margin-top: -8px; }
.category-retry { margin-top: 4px; }
.meta[data-standalone-category] { grid-template-columns: minmax(0, 110px) minmax(0, 1fr); align-items: baseline; }
.meta[data-standalone-category] dd { min-width: 0; margin: 0; overflow-wrap: anywhere; }
.meta[data-standalone-category] .category-select { max-width: 320px; font-size: inherit; }
.meta[data-standalone-category] .category-retry { display: flex; width: max-content; margin-top: 4px; }
.field-row .category-error { padding: 4px 0; }
.view-link-error { padding: 4px 0 0; }
[data-view-links] .revision-list { grid-template-columns: auto minmax(0, 1fr) auto; }
[data-view-links] .revision-item { grid-column: 1 / -1; grid-template-columns: subgrid; column-gap: 8px; }
[data-view-links] .revision-item > span:last-child:empty { height: 34px; }
[data-view-links] .revision-item.is-ended .revision-meta { color: var(--muted); }
.view-link-controls.detail-actions { margin-top: 10px; }
[data-view-links] .status-pill { color: var(--text); }
[data-view-links] .revision-meta { white-space: normal; color: var(--text); }
.view-link-date { display: inline-block; white-space: nowrap; }
.view-link-controls .category-select { width: auto; }

`;
module.exports = { DASHBOARD_CATEGORY_STYLES };
