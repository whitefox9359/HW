const state = {
  dashboard: null,
  templates: {},
  activeTab: 'dashboard',
  selectedReportOrderId: null,
  selectedReportStepId: null,
  autoRefresh: true,
  refreshTimer: null
};

// Utilities
function escapeHtml(str) {
  return String(str ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function formatDateTime(iso) {
  if (!iso) return '-';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '-';
  const pad = (n) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())} ${pad(d.getHours())}:${pad(d.getMinutes())}`;
}

function toLocalDatetimeValue(date) {
  const d = date instanceof Date ? date : new Date(date);
  if (Number.isNaN(d.getTime())) return '';
  const pad = (n) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`;
}

function showToast(message, type = 'info') {
  const container = document.getElementById('toastContainer');
  const el = document.createElement('div');
  el.className = `toast ${type}`;
  el.textContent = message;
  container.appendChild(el);
  setTimeout(() => {
    el.remove();
  }, 3200);
}

async function api(url, options = {}) {
  const res = await fetch(url, {
    headers: { 'Content-Type': 'application/json' },
    ...options
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    throw new Error(data.error || `請求失敗 (${res.status})`);
  }
  return data;
}

function progressPill(status) {
  switch (status) {
    case '已完成':
      return `<span class="pill pill-success">已完成</span>`;
    case '異常警示':
      return `<span class="pill pill-danger">異常警示</span>`;
    case '進行中':
      return `<span class="pill pill-info">進行中</span>`;
    default:
      return `<span class="pill pill-neutral">未開始</span>`;
  }
}

function delayPill(order) {
  switch (order.delayLevel) {
    case 'critical':
      return `<span class="pill pill-danger" title="${escapeHtml(order.delayDetail)}">⚠ ${escapeHtml(order.delayStatus)}</span>`;
    case 'warning':
      return `<span class="pill pill-warning" title="${escapeHtml(order.delayDetail)}">⏱ ${escapeHtml(order.delayStatus)}</span>`;
    case 'done_late':
      return `<span class="pill pill-warning" title="${escapeHtml(order.delayDetail)}">${escapeHtml(order.delayStatus)}</span>`;
    case 'done_ontime':
      return `<span class="pill pill-success" title="${escapeHtml(order.delayDetail)}">${escapeHtml(order.delayStatus)}</span>`;
    default:
      return `<span class="pill pill-neutral" title="${escapeHtml(order.delayDetail)}">${escapeHtml(order.delayStatus)}</span>`;
  }
}

// Navigation
function switchTab(tabName) {
  state.activeTab = tabName;
  document.querySelectorAll('.nav-tab').forEach((btn) => {
    btn.classList.toggle('active', btn.dataset.tab === tabName);
  });
  document.querySelectorAll('.tab-panel').forEach((panel) => {
    panel.classList.toggle('active', panel.id === `tab-${tabName}`);
  });
  if (tabName === 'report') {
    renderReportTab();
  } else if (tabName === 'orders') {
    renderManageOrders();
  } else if (tabName === 'lines') {
    renderLinesTab();
  }
}

// Data Loading
async function loadMeta() {
  const meta = await api('/api/meta');
  state.templates = meta.templates || {};

  const tplSelect = document.getElementById('ordTemplate');
  tplSelect.innerHTML = Object.entries(state.templates)
    .map(([key, tpl]) => `<option value="${escapeHtml(key)}">${escapeHtml(tpl.label)}</option>`)
    .join('');

  populateLineSelects(meta.lines || []);
}

function populateLineSelects(lines) {
  const lineOptions = lines
    .map((l) => `<option value="${escapeHtml(l.id)}">${escapeHtml(l.name)}</option>`)
    .join('');

  const dashLineFilter = document.getElementById('dashLineFilter');
  const prevDash = dashLineFilter.value;
  dashLineFilter.innerHTML = `<option value="">全部產線</option>${lineOptions}`;
  dashLineFilter.value = prevDash;

  const repLineFilter = document.getElementById('reportLineFilter');
  const prevRep = repLineFilter.value;
  repLineFilter.innerHTML = `<option value="">全部產線</option>${lineOptions}`;
  repLineFilter.value = prevRep;

  const ordLine = document.getElementById('ordLine');
  const prevOrd = ordLine.value;
  ordLine.innerHTML = lineOptions;
  if (prevOrd) ordLine.value = prevOrd;
}

async function refreshDashboard(silent = true) {
  try {
    const data = await api('/api/dashboard');
    state.dashboard = data;
    populateLineSelects(data.lines || []);
    renderDashboard();
    if (state.activeTab === 'report') renderReportTab();
    if (state.activeTab === 'orders') renderManageOrders();
    if (state.activeTab === 'lines') renderLinesTab();
    if (!silent) showToast('已更新最新現場進度', 'success');
  } catch (err) {
    if (!silent) showToast(err.message, 'error');
  }
}

// Dashboard Rendering
function renderDashboard() {
  if (!state.dashboard) return;
  const { kpi, lineSummaries, alerts, workOrders } = state.dashboard;

  // KPI cards
  document.getElementById('kpiGrid').innerHTML = `
    <div class="kpi-card">
      <div class="kpi-label">總工單數 / 進行中</div>
      <div class="kpi-value">${kpi.totalOrders} <span class="subtext">/ 進行中 ${kpi.inProgressOrders}</span></div>
      <div class="kpi-sub">已完成 ${kpi.completedOrders} 筆 · 未開始 ${kpi.notStartedOrders} 筆</div>
    </div>
    <div class="kpi-card success">
      <div class="kpi-label">平均整體完成率</div>
      <div class="kpi-value">${kpi.avgCompletionRate}%</div>
      <div class="kpi-sub">終站產出 ${kpi.totalFinalCompletedUnits.toLocaleString()} / 目標 ${kpi.totalTargetUnits.toLocaleString()} 件 (剩餘 ${kpi.totalRemainingUnits.toLocaleString()})</div>
    </div>
    <div class="kpi-card ${kpi.delayedOrders > 0 ? 'danger' : kpi.atRiskOrders > 0 ? 'warning' : 'success'}">
      <div class="kpi-label">交期延遲 / 風險警示</div>
      <div class="kpi-value">${kpi.delayedOrders} <span class="subtext">/ 風險 ${kpi.atRiskOrders}</span></div>
      <div class="kpi-sub">${kpi.delayedOrders > 0 ? '有工單已超過預計完成時間' : '目前無逾時工單'}</div>
    </div>
    <div class="kpi-card ${kpi.abnormalOrders > 0 ? 'danger' : 'success'}">
      <div class="kpi-label">製程異常 / 良率警示</div>
      <div class="kpi-value">${kpi.abnormalOrders}</div>
      <div class="kpi-sub">${kpi.abnormalOrders > 0 ? '請立即檢視右側異常清單' : '全線製程運作正常'}</div>
    </div>
  `;

  // Line summaries
  const activeLineFilter = document.getElementById('dashLineFilter').value;
  document.getElementById('btnClearLineFilter').style.display = activeLineFilter ? 'inline-flex' : 'none';

  document.getElementById('lineSummaryGrid').innerHTML = lineSummaries
    .map((line) => {
      const selected = activeLineFilter === line.lineId ? 'selected' : '';
      const barClass = line.delayedOrders > 0 ? 'delayed' : line.atRiskOrders > 0 ? 'warning' : line.avgCompletionRate >= 100 ? 'done' : '';
      return `
        <div class="line-card ${selected}" data-line-pick="${escapeHtml(line.lineId)}">
          <div class="line-card-top">
            <span class="line-title">${escapeHtml(line.lineName)}</span>
            ${
              line.delayedOrders > 0
                ? `<span class="pill pill-danger">延遲 ${line.delayedOrders}</span>`
                : line.abnormalOrders > 0
                ? `<span class="pill pill-danger">異常 ${line.abnormalOrders}</span>`
                : line.atRiskOrders > 0
                ? `<span class="pill pill-warning">風險 ${line.atRiskOrders}</span>`
                : `<span class="pill pill-neutral">${line.totalOrders} 單</span>`
            }
          </div>
          <div class="progress-bar">
            <div class="progress-fill ${barClass}" style="width:${line.avgCompletionRate}%"></div>
          </div>
          <div class="line-stats">
            <span>平均達成 ${line.avgCompletionRate}%</span>
            <span>產出 ${line.totalCompletedUnits}/${line.totalTargetUnits}</span>
          </div>
        </div>
      `;
    })
    .join('');

  document.querySelectorAll('[data-line-pick]').forEach((card) => {
    card.addEventListener('click', () => {
      const lineId = card.dataset.linePick;
      const select = document.getElementById('dashLineFilter');
      select.value = select.value === lineId ? '' : lineId;
      renderDashboard();
    });
  });

  // Alerts
  document.getElementById('alertCountBadge').textContent = `${alerts.length} 項注意`;
  const alertsEl = document.getElementById('alertsList');
  if (alerts.length === 0) {
    alertsEl.innerHTML = `<div class="empty-state">目前沒有延遲或異常工單，全廠生產正常。</div>`;
  } else {
    alertsEl.innerHTML = alerts
      .map((o) => {
        const isCritical = o.isDelayed || o.hasIssue;
        const reasons = [];
        if (o.isDelayed || o.isAtRisk) reasons.push(o.delayDetail);
        if (o.issueMessages.length > 0) reasons.push(...o.issueMessages);
        return `
          <div class="alert-item ${isCritical ? '' : 'warning'}">
            <div>
              <div class="alert-title">
                <span class="mono">${escapeHtml(o.orderNo)}</span> · ${escapeHtml(o.productName)} (${escapeHtml(o.lineName)})
              </div>
              <div class="alert-desc">${reasons.map((r) => escapeHtml(r)).join(' ｜ ')}</div>
            </div>
            <div class="alert-actions">
              <button class="btn btn-secondary btn-sm" data-open-modal="${o.id}" type="button">詳情</button>
              ${
                o.hasIssue
                  ? `<button class="btn btn-secondary btn-sm" data-resolve-issue="${o.id}" type="button">排除異常</button>`
                  : ''
              }
            </div>
          </div>
        `;
      })
      .join('');
  }

  // Filter table
  const q = document.getElementById('dashSearchInput').value.trim().toLowerCase();
  const lineFilter = document.getElementById('dashLineFilter').value;
  const statusFilter = document.getElementById('dashStatusFilter').value;

  const filtered = workOrders.filter((o) => {
    if (lineFilter && o.lineName !== lineFilter) return false;
    if (q) {
      const hay = `${o.orderNo} ${o.productName} ${o.notes} ${o.lineName}`.toLowerCase();
      if (!hay.includes(q)) return false;
    }
    if (statusFilter === 'delayed') return o.isDelayed && o.progressStatus !== '已完成';
    if (statusFilter === 'atRisk') return o.isAtRisk && o.progressStatus !== '已完成';
    if (statusFilter === 'abnormal') return o.hasIssue;
    if (statusFilter) return o.progressStatus === statusFilter;
    return true;
  });

  const tbody = document.getElementById('dashboardTableBody');
  if (filtered.length === 0) {
    tbody.innerHTML = `<tr><td colspan="9" class="empty-state">找不到符合條件的工單</td></tr>`;
  } else {
    tbody.innerHTML = filtered
      .map((o) => {
        const barClass =
          o.progressStatus === '已完成'
            ? 'done'
            : o.isDelayed || o.hasIssue
            ? 'delayed'
            : o.isAtRisk
            ? 'warning'
            : '';

        const miniSteps = o.steps
          .map((s) => {
            const cls =
              s.status === '已完成'
                ? 'done'
                : s.status === '異常'
                ? 'issue'
                : s.status === '進行中'
                ? 'active'
                : '';
            return `<span class="step-mini-chip ${cls}" title="${escapeHtml(s.stepName)}: ${s.completedQty}/${o.targetQty}">${escapeHtml(s.stepName)} ${s.completionRate}%</span>`;
          })
          .join('');

        return `
          <tr>
            <td>
              <div><strong class="mono">${escapeHtml(o.orderNo)}</strong></div>
              <div>${escapeHtml(o.productName)}</div>
              ${o.notes ? `<div class="subtext">${escapeHtml(o.notes)}</div>` : ''}
            </td>
            <td><span class="pill pill-neutral">${escapeHtml(o.lineName)}</span></td>
            <td>
              <div><strong>${o.finalCompletedQty.toLocaleString()}</strong> / ${o.targetQty.toLocaleString()}</div>
              <div class="subtext">剩餘 ${o.remainingQty.toLocaleString()} 件${o.totalDefectQty > 0 ? ` · 不良 ${o.totalDefectQty}` : ''}</div>
            </td>
            <td><div class="step-mini-strip">${miniSteps}</div></td>
            <td style="min-width:130px;">
              <div style="display:flex;justify-content:space-between;font-size:12px;font-weight:700;margin-bottom:4px;">
                <span>${o.overallCompletionRate}%</span>
                <span class="subtext">${escapeHtml(o.currentStepName)}</span>
              </div>
              <div class="progress-bar">
                <div class="progress-fill ${barClass}" style="width:${o.overallCompletionRate}%"></div>
              </div>
            </td>
            <td>${progressPill(o.progressStatus)}</td>
            <td>
              <div>${delayPill(o)}</div>
              <div class="subtext">${escapeHtml(o.delayDetail)}</div>
            </td>
            <td class="mono">${formatDateTime(o.dueAt)}</td>
            <td>
              <div class="btn-group">
                <button class="btn btn-secondary btn-sm" data-open-modal="${o.id}" type="button">詳情</button>
                <button class="btn btn-primary btn-sm" data-goto-report="${o.id}" type="button">回報</button>
              </div>
            </td>
          </tr>
        `;
      })
      .join('');
  }

  bindRowActionButtons();
}

function bindRowActionButtons() {
  document.querySelectorAll('[data-open-modal]').forEach((btn) => {
    btn.onclick = () => openOrderModal(Number(btn.dataset.openModal));
  });
  document.querySelectorAll('[data-goto-report]').forEach((btn) => {
    btn.onclick = () => {
      state.selectedReportOrderId = Number(btn.dataset.gotoReport);
      state.selectedReportStepId = null;
      switchTab('report');
    };
  });
  document.querySelectorAll('[data-resolve-issue]').forEach((btn) => {
    btn.onclick = async () => {
      try {
        await api(`/api/work-orders/${btn.dataset.resolveIssue}/resolve-issues`, { method: 'POST' });
        showToast('已標記異常排除', 'success');
        await refreshDashboard();
      } catch (err) {
        showToast(err.message, 'error');
      }
    };
  });
}

// Shop-Floor Progress Reporting Tab
function renderReportTab() {
  if (!state.dashboard) return;
  const lineFilter = document.getElementById('reportLineFilter').value;
  const orders = state.dashboard.workOrders.filter((o) => !lineFilter || o.lineName === lineFilter);

  const pickerEl = document.getElementById('reportOrderPicker');
  if (orders.length === 0) {
    pickerEl.innerHTML = `<div class="empty-state">此產線目前無工單</div>`;
  } else {
    pickerEl.innerHTML = orders
      .map((o) => {
        const active = o.id === state.selectedReportOrderId ? 'active' : '';
        return `
          <div class="picker-card ${active}" data-pick-order="${o.id}">
            <div style="display:flex;justify-content:space-between;align-items:center;gap:6px;">
              <strong class="mono">${escapeHtml(o.orderNo)}</strong>
              ${progressPill(o.progressStatus)}
            </div>
            <div style="margin:4px 0;font-size:13px;">${escapeHtml(o.productName)}</div>
            <div class="subtext">${escapeHtml(o.lineName)} · 完成率 ${o.overallCompletionRate}% · 剩餘 ${o.remainingQty} 件</div>
          </div>
        `;
      })
      .join('');

    pickerEl.querySelectorAll('[data-pick-order]').forEach((card) => {
      card.onclick = () => {
        state.selectedReportOrderId = Number(card.dataset.pickOrder);
        state.selectedReportStepId = null;
        renderReportTab();
      };
    });
  }

  const selectedOrder = state.dashboard.workOrders.find((o) => o.id === state.selectedReportOrderId);
  const emptyState = document.getElementById('reportEmptyState');
  const activeArea = document.getElementById('reportActiveArea');

  if (!selectedOrder) {
    emptyState.style.display = 'block';
    activeArea.style.display = 'none';
    return;
  }

  emptyState.style.display = 'none';
  activeArea.style.display = 'block';

  document.getElementById('selectedOrderBanner').innerHTML = `
    <div>
      <div style="font-size:16px;font-weight:700;">
        <span class="mono">${escapeHtml(selectedOrder.orderNo)}</span> · ${escapeHtml(selectedOrder.productName)}
      </div>
      <div style="font-size:12px;color:#cbd5e1;margin-top:4px;">
        產線：${escapeHtml(selectedOrder.lineName)} ｜ 目標數量：${selectedOrder.targetQty} ｜ 整體完成率：${selectedOrder.overallCompletionRate}% ｜ 剩餘數量：${selectedOrder.remainingQty} ｜ 預計完成：${formatDateTime(selectedOrder.dueAt)}
      </div>
    </div>
    <div>${delayPill(selectedOrder)}</div>
  `;

  // Auto-select first incomplete step if none selected
  if (
    !state.selectedReportStepId ||
    !selectedOrder.steps.some((s) => s.id === state.selectedReportStepId)
  ) {
    const firstPending = selectedOrder.steps.find((s) => s.completedQty < selectedOrder.targetQty);
    state.selectedReportStepId = firstPending
      ? firstPending.id
      : selectedOrder.steps[selectedOrder.steps.length - 1]?.id;
  }

  const stepCardsEl = document.getElementById('reportStepCards');
  stepCardsEl.innerHTML = selectedOrder.steps
    .map((s) => {
      const active = s.id === state.selectedReportStepId ? 'active' : '';
      return `
        <div class="step-card ${active}" data-pick-step="${s.id}">
          <div style="display:flex;justify-content:space-between;align-items:center;gap:4px;">
            <strong>${s.stepOrder}. ${escapeHtml(s.stepName)}</strong>
            <span class="subtext">${s.completionRate}%</span>
          </div>
          <div class="progress-bar" style="margin:6px 0;">
            <div class="progress-fill ${s.status === '已完成' ? 'done' : s.status === '異常' ? 'delayed' : ''}" style="width:${s.completionRate}%"></div>
          </div>
          <div class="subtext">已完成 ${s.completedQty} / ${selectedOrder.targetQty} (剩 ${s.remainingQty})</div>
          <div class="subtext">狀態：${escapeHtml(s.status)}</div>
        </div>
      `;
    })
    .join('');

  stepCardsEl.querySelectorAll('[data-pick-step]').forEach((card) => {
    card.onclick = () => {
      state.selectedReportStepId = Number(card.dataset.pickStep);
      renderReportTab();
    };
  });

  const activeStep = selectedOrder.steps.find((s) => s.id === state.selectedReportStepId);
  if (activeStep) {
    document.getElementById('repStepName').value = `${activeStep.stepOrder}. ${activeStep.stepName}`;
    document.getElementById('repQtyHint').textContent = `此工序目前已累計完成 ${activeStep.completedQty} 件，尚餘 ${activeStep.remainingQty} 件`;
    document.getElementById('btnFillRemaining').onclick = () => {
      document.getElementById('repCompletedQty').value = activeStep.remainingQty;
    };
  }

  // History
  const historyBody = document.getElementById('reportHistoryBody');
  if (!selectedOrder.logs || selectedOrder.logs.length === 0) {
    historyBody.innerHTML = `<tr><td colspan="8" class="empty-state">尚無現場回報紀錄</td></tr>`;
  } else {
    historyBody.innerHTML = selectedOrder.logs
      .map(
        (log) => `
      <tr>
        <td><strong>${escapeHtml(log.stepName)}</strong></td>
        <td>+${log.reportedQty}</td>
        <td>${log.defectQty}</td>
        <td class="mono">${formatDateTime(log.startTime)}</td>
        <td class="mono">${formatDateTime(log.endTime)}</td>
        <td>${escapeHtml(log.operatorName || '-')}</td>
        <td>
          ${
            log.hasIssue
              ? `<span class="pill ${log.issueResolved ? 'pill-neutral' : 'pill-danger'}">${log.issueResolved ? '已排除' : '異常'}</span> <span class="subtext">${escapeHtml(log.issueNote)}</span>`
              : '<span class="subtext">正常</span>'
          }
        </td>
        <td>
          <button class="btn btn-danger-outline btn-sm" data-del-log="${log.id}" type="button">刪除</button>
        </td>
      </tr>
    `
      )
      .join('');

    historyBody.querySelectorAll('[data-del-log]').forEach((btn) => {
      btn.onclick = async () => {
        if (!confirm('確定要刪除此筆現場回報紀錄嗎？')) return;
        try {
          await api(`/api/reports/${btn.dataset.delLog}`, { method: 'DELETE' });
          showToast('已刪除回報紀錄並重新計算進度', 'success');
          await refreshDashboard();
        } catch (err) {
          showToast(err.message, 'error');
        }
      };
    });
  }
}

// Manage Orders Tab
function renderManageOrders() {
  if (!state.dashboard) return;
  const tbody = document.getElementById('manageOrdersBody');
  const orders = state.dashboard.workOrders;
  if (orders.length === 0) {
    tbody.innerHTML = `<tr><td colspan="7" class="empty-state">目前沒有工單，請從左側建立新工單</td></tr>`;
    return;
  }

  tbody.innerHTML = orders
    .map(
      (o) => `
    <tr>
      <td><strong class="mono">${escapeHtml(o.orderNo)}</strong></td>
      <td>${escapeHtml(o.productName)}</td>
      <td>${escapeHtml(o.lineName)}</td>
      <td>${o.targetQty.toLocaleString()}</td>
      <td>${o.overallCompletionRate}%</td>
      <td>${progressPill(o.progressStatus)} ${delayPill(o)}</td>
      <td>
        <div class="btn-group">
          <button class="btn btn-secondary btn-sm" data-open-modal="${o.id}" type="button">詳情</button>
          <button class="btn btn-danger-outline btn-sm" data-del-order="${o.id}" type="button">刪除</button>
        </div>
      </td>
    </tr>
  `
    )
    .join('');

  bindRowActionButtons();
  tbody.querySelectorAll('[data-del-order]').forEach((btn) => {
    btn.onclick = async () => {
      if (!confirm('確定要刪除此工單及所有回報紀錄嗎？')) return;
      try {
        await api(`/api/work-orders/${btn.dataset.delOrder}`, { method: 'DELETE' });
        showToast('工單已刪除', 'success');
        await refreshDashboard();
      } catch (err) {
        showToast(err.message, 'error');
      }
    };
  });
}

// Lines Tab
function renderLinesTab() {
  if (!state.dashboard) return;
  const lines = state.dashboard.lines || [];
  document.getElementById('lineTotalCount').textContent = lines.length;
  const tbody = document.getElementById('linesTableBody');
  tbody.innerHTML = lines
    .map(
      (l) => `
    <tr>
      <td class="mono"><strong>${escapeHtml(l.id)}</strong></td>
      <td>${escapeHtml(l.name)}</td>
      <td><span class="pill pill-neutral">${escapeHtml(l.category)}</span></td>
      <td>
        <button class="btn btn-danger-outline btn-sm" data-del-line="${escapeHtml(l.id)}" type="button">移除</button>
      </td>
    </tr>
  `
    )
    .join('');

  tbody.querySelectorAll('[data-del-line]').forEach((btn) => {
    btn.onclick = async () => {
      if (!confirm(`確定移除產線 ${btn.dataset.delLine} 嗎？`)) return;
      try {
        await api(`/api/lines/${encodeURIComponent(btn.dataset.delLine)}`, { method: 'DELETE' });
        showToast('已移除產線', 'success');
        await refreshDashboard();
      } catch (err) {
        showToast(err.message, 'error');
      }
    };
  });
}

// Detail Modal
async function openOrderModal(orderId) {
  try {
    const { workOrder: o } = await api(`/api/work-orders/${orderId}`);
    document.getElementById('modalTitle').textContent = `${o.orderNo} · ${o.productName}`;
    document.getElementById('modalSubtitle').textContent = `負責產線：${o.lineName} ｜ 預計完成：${formatDateTime(o.dueAt)} ｜ 建立時間：${formatDateTime(o.createdAt)}`;

    const body = document.getElementById('modalBody');
    body.innerHTML = `
      <div class="modal-metrics">
        <div class="metric-box">
          <div class="label">整體完成率</div>
          <div class="val">${o.overallCompletionRate}%</div>
        </div>
        <div class="metric-box">
          <div class="label">最終產出 / 剩餘數量</div>
          <div class="val">${o.finalCompletedQty} / ${o.remainingQty}</div>
        </div>
        <div class="metric-box">
          <div class="label">進度狀態</div>
          <div class="val">${progressPill(o.progressStatus)}</div>
        </div>
        <div class="metric-box">
          <div class="label">延遲判斷</div>
          <div class="val">${delayPill(o)}</div>
          <div class="subtext">${escapeHtml(o.delayDetail)}</div>
        </div>
        <div class="metric-box">
          <div class="label">累計不良數 / 比率</div>
          <div class="val">${o.totalDefectQty} (${o.overallDefectRate}%)</div>
        </div>
      </div>

      ${
        o.issueMessages.length > 0
          ? `<div class="alert-item">
               <div>
                 <div class="alert-title">異常提醒</div>
                 <div class="alert-desc">${o.issueMessages.map((m) => escapeHtml(m)).join('<br>')}</div>
               </div>
               <button class="btn btn-secondary btn-sm" id="modalResolveBtn" type="button">標記已排除</button>
             </div>`
          : ''
      }

      <div>
        <h3 class="section-subtitle">各工序自動計算明細</h3>
        <div class="table-wrap">
          <table class="data-table data-table-compact">
            <thead>
              <tr>
                <th>順序</th>
                <th>工序名稱</th>
                <th>已完成</th>
                <th>剩餘數量</th>
                <th>完成率</th>
                <th>不良數</th>
                <th>最早開始時間</th>
                <th>最後結束時間</th>
                <th>狀態</th>
              </tr>
            </thead>
            <tbody>
              ${o.steps
                .map(
                  (s) => `
                <tr>
                  <td>${s.stepOrder}</td>
                  <td><strong>${escapeHtml(s.stepName)}</strong></td>
                  <td>${s.completedQty}</td>
                  <td>${s.remainingQty}</td>
                  <td>${s.completionRate}%</td>
                  <td>${s.defectQty} (${s.defectRate}%)</td>
                  <td class="mono">${formatDateTime(s.firstStartTime)}</td>
                  <td class="mono">${formatDateTime(s.lastEndTime)}</td>
                  <td>${progressPill(s.status === '待開始' ? '未開始' : s.status === '異常' ? '異常警示' : s.status)}</td>
                </tr>
              `
                )
                .join('')}
            </tbody>
          </table>
        </div>
      </div>

      <div style="display:flex;justify-content:flex-end;gap:10px;">
        <button class="btn btn-primary" id="modalReportBtn" type="button">前往現場進度回報</button>
      </div>
    `;

    document.getElementById('modalReportBtn').onclick = () => {
      closeOrderModal();
      state.selectedReportOrderId = o.id;
      state.selectedReportStepId = null;
      switchTab('report');
    };

    const resolveBtn = document.getElementById('modalResolveBtn');
    if (resolveBtn) {
      resolveBtn.onclick = async () => {
        await api(`/api/work-orders/${o.id}/resolve-issues`, { method: 'POST' });
        showToast('已排除工單異常', 'success');
        await refreshDashboard();
        await openOrderModal(o.id);
      };
    }

    document.getElementById('orderModal').style.display = 'flex';
  } catch (err) {
    showToast(err.message, 'error');
  }
}

function closeOrderModal() {
  document.getElementById('orderModal').style.display = 'none';
}

// CSV Export (UTF-8 BOM for Excel)
function exportCsv() {
  if (!state.dashboard || !state.dashboard.workOrders.length) {
    showToast('目前沒有可匯出的工單資料', 'error');
    return;
  }
  const headers = [
    '訂單編號',
    '產品',
    '目標數量',
    '負責產線',
    '已完成數量',
    '剩餘數量',
    '整體完成率(%)',
    '進度狀態',
    '延遲判斷',
    '延遲說明',
    '預計完成時間',
    '不良總數',
    '不良率(%)'
  ];
  const rows = state.dashboard.workOrders.map((o) => [
    o.orderNo,
    o.productName,
    o.targetQty,
    o.lineName,
    o.finalCompletedQty,
    o.remainingQty,
    o.overallCompletionRate,
    o.progressStatus,
    o.delayStatus,
    o.delayDetail,
    formatDateTime(o.dueAt),
    o.totalDefectQty,
    o.overallDefectRate
  ]);
  const csv =
    '\uFEFF' +
    [headers, ...rows]
      .map((r) => r.map((cell) => `"${String(cell ?? '').replace(/"/g, '""')}"`).join(','))
      .join('\r\n');

  const blob = new Blob([csv], { type: 'text/csv;charset=utf-8;' });
  const a = document.createElement('a');
  a.href = URL.createObjectURL(blob);
  a.download = `電子廠加工進度報表_${new Date().toISOString().slice(0, 10)}.csv`;
  a.click();
  URL.revokeObjectURL(a.href);
  showToast('已匯出 Excel 相容 CSV 報表', 'success');
}

function generateOrderNo() {
  const now = new Date();
  const ymd = `${now.getFullYear()}${String(now.getMonth() + 1).padStart(2, '0')}${String(
    now.getDate()
  ).padStart(2, '0')}`;
  const seq = String(Math.floor(Math.random() * 900) + 100);
  document.getElementById('ordOrderNo').value = `WO-${ymd}-${seq}`;
}

function initClockAndAutoRefresh() {
  const updateClock = () => {
    const now = new Date();
    document.getElementById('clockText').textContent = now.toLocaleTimeString('zh-TW', {
      hour12: false
    });
  };
  updateClock();
  setInterval(updateClock, 1000);

  const startTimer = () => {
    if (state.refreshTimer) clearInterval(state.refreshTimer);
    state.refreshTimer = setInterval(() => {
      if (state.autoRefresh) refreshDashboard(true);
    }, 5000);
  };
  startTimer();

  document.getElementById('autoRefreshToggle').addEventListener('change', (e) => {
    state.autoRefresh = e.target.checked;
    document.getElementById('livePulse').classList.toggle('paused', !state.autoRefresh);
  });
}

// Event Bindings
function bindEvents() {
  document.querySelectorAll('.nav-tab').forEach((btn) => {
    btn.addEventListener('click', () => switchTab(btn.dataset.tab));
  });

  document.getElementById('btnQuickCreate').addEventListener('click', () => switchTab('orders'));
  document.getElementById('btnRefreshNow').addEventListener('click', () => refreshDashboard(false));
  document.getElementById('btnExportCsv').addEventListener('click', exportCsv);
  document.getElementById('btnCloseModal').addEventListener('click', closeOrderModal);
  document.getElementById('orderModal').addEventListener('click', (e) => {
    if (e.target.id === 'orderModal') closeOrderModal();
  });

  document.getElementById('dashSearchInput').addEventListener('input', renderDashboard);
  document.getElementById('dashLineFilter').addEventListener('change', renderDashboard);
  document.getElementById('dashStatusFilter').addEventListener('change', renderDashboard);
  document.getElementById('btnClearLineFilter').addEventListener('click', () => {
    document.getElementById('dashLineFilter').value = '';
    renderDashboard();
  });

  document.getElementById('reportLineFilter').addEventListener('change', renderReportTab);

  // Quick qty & time buttons
  document.querySelectorAll('.qty-quick').forEach((btn) => {
    btn.addEventListener('click', () => {
      const input = document.getElementById('repCompletedQty');
      input.value = (Number(input.value) || 0) + Number(btn.dataset.add);
    });
  });

  document.getElementById('btnStartNow').addEventListener('click', () => {
    document.getElementById('repStartTime').value = toLocalDatetimeValue(new Date());
  });
  document.getElementById('btnEndNow').addEventListener('click', () => {
    document.getElementById('repEndTime').value = toLocalDatetimeValue(new Date());
  });

  // Progress report submit
  document.getElementById('progressReportForm').addEventListener('submit', async (e) => {
    e.preventDefault();
    if (!state.selectedReportOrderId || !state.selectedReportStepId) {
      return showToast('請先選擇工單與工序', 'error');
    }
    try {
      await api(`/api/work-orders/${state.selectedReportOrderId}/reports`, {
        method: 'POST',
        body: JSON.stringify({
          stepId: state.selectedReportStepId,
          reportedQty: Number(document.getElementById('repCompletedQty').value || 0),
          defectQty: Number(document.getElementById('repDefectQty').value || 0),
          startTime: document.getElementById('repStartTime').value || null,
          endTime: document.getElementById('repEndTime').value || null,
          operatorName: document.getElementById('repOperator').value,
          hasIssue: document.getElementById('repHasIssue').checked,
          issueNote: document.getElementById('repIssueNote').value
        })
      });
      showToast('現場回報成功，系統已自動重新計算進度與延遲狀態！', 'success');
      document.getElementById('repCompletedQty').value = 0;
      document.getElementById('repDefectQty').value = 0;
      document.getElementById('repHasIssue').checked = false;
      document.getElementById('repIssueNote').value = '';
      await refreshDashboard();
    } catch (err) {
      showToast(err.message, 'error');
    }
  });

  // Order creation
  document.getElementById('btnGenOrderNo').addEventListener('click', generateOrderNo);
  document.getElementById('ordTemplate').addEventListener('change', (e) => {
    const tpl = state.templates[e.target.value];
    if (tpl) {
      document.getElementById('ordStepsInput').value = tpl.steps.join(', ');
    }
  });

  document.getElementById('createOrderForm').addEventListener('submit', async (e) => {
    e.preventDefault();
    const steps = document
      .getElementById('ordStepsInput')
      .value.split(/[,，]/)
      .map((s) => s.trim())
      .filter(Boolean);

    try {
      const { workOrder } = await api('/api/work-orders', {
        method: 'POST',
        body: JSON.stringify({
          orderNo: document.getElementById('ordOrderNo').value,
          productName: document.getElementById('ordProduct').value,
          targetQty: Number(document.getElementById('ordQty').value),
          lineName: document.getElementById('ordLine').value,
          dueAt: document.getElementById('ordDueAt').value,
          notes: document.getElementById('ordNotes').value,
          steps
        })
      });
      showToast(`已建立工單 ${workOrder.orderNo}`, 'success');
      generateOrderNo();
      document.getElementById('ordProduct').value = '';
      document.getElementById('ordNotes').value = '';
      await refreshDashboard();
    } catch (err) {
      showToast(err.message, 'error');
    }
  });

  // Demo tools
  document.getElementById('btnSeedDemo').addEventListener('click', async () => {
    if (!confirm('載入範例工單會覆蓋目前所有工單資料，確定繼續嗎？')) return;
    await api('/api/demo/seed', { method: 'POST' });
    showToast('已重載電子廠範例工單資料', 'success');
    await refreshDashboard();
  });

  document.getElementById('btnClearAll').addEventListener('click', async () => {
    if (!confirm('確定要清空全部工單資料嗎？此操作無法復原。')) return;
    await api('/api/demo/clear', { method: 'POST' });
    state.selectedReportOrderId = null;
    state.selectedReportStepId = null;
    showToast('已清空所有工單', 'success');
    await refreshDashboard();
  });

  // Line creation
  document.getElementById('createLineForm').addEventListener('submit', async (e) => {
    e.preventDefault();
    try {
      await api('/api/lines', {
        method: 'POST',
        body: JSON.stringify({
          id: document.getElementById('lineIdInput').value,
          name: document.getElementById('lineNameInput').value,
          category: document.getElementById('lineCatInput').value
        })
      });
      document.getElementById('lineIdInput').value = '';
      document.getElementById('lineNameInput').value = '';
      showToast('已新增產線', 'success');
      await refreshDashboard();
    } catch (err) {
      showToast(err.message, 'error');
    }
  });
}

async function init() {
  bindEvents();
  initClockAndAutoRefresh();
  generateOrderNo();
  document.getElementById('ordDueAt').value = toLocalDatetimeValue(
    new Date(Date.now() + 12 * 3600 * 1000)
  );
  const nowVal = toLocalDatetimeValue(new Date());
  document.getElementById('repStartTime').value = nowVal;
  document.getElementById('repEndTime').value = nowVal;

  await loadMeta();
  await refreshDashboard();
}

init();
