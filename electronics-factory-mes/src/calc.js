/**
 * Electronics Factory Progress & Delay Calculation Engine
 * Pure functions for computing process-level and work-order-level metrics.
 */

const DEFAULT_LINES = [
  { id: 'SMT-1', name: 'SMT-1 高速貼片線', category: 'SMT' },
  { id: 'SMT-2', name: 'SMT-2 精密貼片線', category: 'SMT' },
  { id: 'DIP-1', name: 'DIP-1 插件波峰焊線', category: 'DIP' },
  { id: 'ASSY-1', name: 'ASSY-1 組裝測試線', category: 'ASSY' },
  { id: 'PACK-1', name: 'PACK-1 包裝出貨線', category: 'PACK' }
];

const PROCESS_TEMPLATES = {
  standard_pcba: {
    label: '標準 PCBA 全製程 (SMT → DIP → 測試 → 組裝 → 包裝)',
    steps: ['SMT 貼片', 'DIP 插件焊接', 'ICT/AOI 測試', '成品組裝', '終測與包裝']
  },
  smt_only: {
    label: '純 SMT 加工製程 (印刷 → 貼片 → 迴焊 → AOI → 包裝)',
    steps: ['錫膏印刷', 'SMT 貼片', '迴焊爐焊接', 'AOI 光學檢測', '包裝入庫']
  },
  assembly_only: {
    label: '後段組裝測試製程 (組裝 → 燒錄 → 老化測試 → 包裝)',
    steps: ['機構組裝', '韌體燒錄', '老化測試', '功能終測', '包裝出貨']
  }
};

/**
 * Format duration in milliseconds to readable Traditional Chinese string.
 * @param {number} ms
 * @returns {string}
 */
function formatDurationZh(ms) {
  const absMs = Math.abs(ms);
  const totalMinutes = Math.round(absMs / 60000);
  if (totalMinutes < 60) {
    return `${totalMinutes} 分鐘`;
  }
  const hours = Math.floor(totalMinutes / 60);
  const minutes = totalMinutes % 60;
  if (hours < 24) {
    return minutes > 0 ? `${hours} 小時 ${minutes} 分` : `${hours} 小時`;
  }
  const days = Math.floor(hours / 24);
  const remHours = hours % 24;
  return remHours > 0 ? `${days} 天 ${remHours} 小時` : `${days} 天`;
}

/**
 * Compute metrics for a single process step within a work order.
 * @param {object} step - Process definition { id, stepOrder, stepName }
 * @param {number} targetQty - Work order target quantity
 * @param {Array<object>} logs - Progress logs belonging to this step
 * @returns {object}
 */
function computeStepMetrics(step, targetQty, logs) {
  const stepLogs = (logs || []).filter((l) => l.stepId === step.id);
  const safeTarget = Math.max(1, Number(targetQty) || 1);

  let completedQty = 0;
  let defectQty = 0;
  let firstStartTime = null;
  let lastEndTime = null;
  let hasUnresolvedIssue = false;
  let latestIssueNote = null;

  for (const log of stepLogs) {
    completedQty += Number(log.reportedQty) || 0;
    defectQty += Number(log.defectQty) || 0;

    if (log.startTime) {
      const sMs = Date.parse(log.startTime);
      if (!Number.isNaN(sMs) && (firstStartTime === null || sMs < Date.parse(firstStartTime))) {
        firstStartTime = new Date(sMs).toISOString();
      }
    }
    if (log.endTime) {
      const eMs = Date.parse(log.endTime);
      if (!Number.isNaN(eMs) && (lastEndTime === null || eMs > Date.parse(lastEndTime))) {
        lastEndTime = new Date(eMs).toISOString();
      }
    }
    if (log.hasIssue && !log.issueResolved) {
      hasUnresolvedIssue = true;
      latestIssueNote = log.issueNote || '現場回報製程異常';
    }
  }

  const cappedCompleted = Math.min(completedQty, safeTarget);
  const remainingQty = Math.max(0, safeTarget - completedQty);
  const completionRate = Math.min(100, Math.round((cappedCompleted / safeTarget) * 1000) / 10);

  let status = '待開始';
  if (completedQty >= safeTarget) {
    status = '已完成';
  } else if (hasUnresolvedIssue) {
    status = '異常';
  } else if (completedQty > 0 || firstStartTime !== null || stepLogs.length > 0) {
    status = '進行中';
  }

  const totalInspected = completedQty + defectQty;
  const defectRate = totalInspected > 0 ? Math.round((defectQty / totalInspected) * 1000) / 10 : 0;

  return {
    id: step.id,
    stepOrder: step.stepOrder,
    stepName: step.stepName,
    completedQty,
    defectQty,
    defectRate,
    remainingQty,
    completionRate,
    firstStartTime,
    lastEndTime,
    status,
    hasUnresolvedIssue,
    latestIssueNote,
    logCount: stepLogs.length
  };
}

/**
 * Compute comprehensive metrics for a work order and all its process steps.
 * @param {object} workOrder
 * @param {Array<object>} steps
 * @param {Array<object>} logs
 * @param {Date|string|number} [nowInput]
 * @returns {object}
 */
function computeWorkOrderMetrics(workOrder, steps, logs, nowInput = new Date()) {
  const nowMs = nowInput instanceof Date ? nowInput.getTime() : Date.parse(nowInput);
  const safeNowMs = Number.isNaN(nowMs) ? Date.now() : nowMs;

  const targetQty = Math.max(1, Number(workOrder.targetQty) || 1);
  const sortedSteps = [...(steps || [])].sort((a, b) => a.stepOrder - b.stepOrder);
  const stepMetrics = sortedSteps.map((s) => computeStepMetrics(s, targetQty, logs));

  const stepCount = stepMetrics.length || 1;
  const sumCapped = stepMetrics.reduce((acc, s) => acc + Math.min(s.completedQty, targetQty), 0);
  const overallCompletionRate = Math.min(
    100,
    Math.round((sumCapped / (stepCount * targetQty)) * 1000) / 10
  );

  // Final process step represents finished output of the work order
  const finalStep = stepMetrics[stepMetrics.length - 1] || null;
  const finalCompletedQty = finalStep ? finalStep.completedQty : 0;
  const remainingQty = Math.max(0, targetQty - finalCompletedQty);

  const totalDefectQty = stepMetrics.reduce((acc, s) => acc + s.defectQty, 0);
  const totalReportedUnits = stepMetrics.reduce((acc, s) => acc + s.completedQty, 0);
  const totalProcessed = totalReportedUnits + totalDefectQty;
  const overallDefectRate =
    totalProcessed > 0 ? Math.round((totalDefectQty / totalProcessed) * 1000) / 10 : 0;

  const allCompleted = stepMetrics.length > 0 && stepMetrics.every((s) => s.completedQty >= targetQty);
  const anyStarted = stepMetrics.some(
    (s) => s.completedQty > 0 || s.firstStartTime !== null || s.logCount > 0
  );
  const unresolvedSteps = stepMetrics.filter((s) => s.hasUnresolvedIssue);
  const hasHighDefect = overallDefectRate >= 5 && totalDefectQty >= 3;
  const hasIssue = unresolvedSteps.length > 0 || Boolean(workOrder.manualIssue) || hasHighDefect;

  // Determine current active step (first non-completed step, or last step if all done)
  const currentStep =
    stepMetrics.find((s) => s.completedQty < targetQty) || finalStep || null;

  // Progress status
  let progressStatus = '未開始';
  if (allCompleted) {
    progressStatus = '已完成';
  } else if (hasIssue) {
    progressStatus = '異常警示';
  } else if (anyStarted) {
    progressStatus = '進行中';
  }

  // Actual start & end timestamps across the order
  const startTimes = stepMetrics
    .map((s) => (s.firstStartTime ? Date.parse(s.firstStartTime) : null))
    .filter((v) => v !== null);
  const endTimes = stepMetrics
    .map((s) => (s.lastEndTime ? Date.parse(s.lastEndTime) : null))
    .filter((v) => v !== null);

  const actualStartTime = startTimes.length > 0 ? new Date(Math.min(...startTimes)).toISOString() : null;
  const actualEndTime =
    allCompleted && endTimes.length > 0 ? new Date(Math.max(...endTimes)).toISOString() : null;

  // Delay evaluation
  const dueMs = Date.parse(workOrder.dueAt);
  const createdMs = Date.parse(workOrder.createdAt);
  let delayStatus = '正常';
  let delayLevel = 'normal'; // 'normal' | 'warning' | 'critical' | 'done_ontime' | 'done_late'
  let isDelayed = false;
  let isAtRisk = false;
  let delayDetail = '進度符合預期';

  if (allCompleted) {
    const finishMs = actualEndTime ? Date.parse(actualEndTime) : safeNowMs;
    if (!Number.isNaN(dueMs) && finishMs > dueMs) {
      delayStatus = '延遲完成';
      delayLevel = 'done_late';
      isDelayed = true;
      delayDetail = `較預計時間晚 ${formatDurationZh(finishMs - dueMs)} 完成`;
    } else {
      delayStatus = '準時完成';
      delayLevel = 'done_ontime';
      delayDetail = '已於預計完成時間內完工';
    }
  } else if (!Number.isNaN(dueMs)) {
    const timeRemainingMs = dueMs - safeNowMs;
    if (timeRemainingMs < 0) {
      delayStatus = '已延遲';
      delayLevel = 'critical';
      isDelayed = true;
      delayDetail = `已超過預計完成時間 ${formatDurationZh(Math.abs(timeRemainingMs))}`;
    } else {
      // Check pace lag or imminent deadline
      const totalWindowMs = !Number.isNaN(createdMs) && dueMs > createdMs ? dueMs - createdMs : null;
      const elapsedRatio = totalWindowMs
        ? Math.max(0, Math.min(1, (safeNowMs - createdMs) / totalWindowMs))
        : 0;
      const expectedPct = elapsedRatio * 100;
      const paceGap = expectedPct - overallCompletionRate;

      const fourHoursMs = 4 * 60 * 60 * 1000;
      if (timeRemainingMs <= fourHoursMs && overallCompletionRate < 90) {
        delayStatus = '延遲風險';
        delayLevel = 'warning';
        isAtRisk = true;
        delayDetail = `距離交期僅剩 ${formatDurationZh(timeRemainingMs)}，完成率 ${overallCompletionRate}%`;
      } else if (elapsedRatio >= 0.3 && paceGap >= 25) {
        delayStatus = '進度落後';
        delayLevel = 'warning';
        isAtRisk = true;
        delayDetail = `時間已過 ${Math.round(elapsedRatio * 100)}%，完成率僅 ${overallCompletionRate}%`;
      } else {
        delayStatus = '正常';
        delayLevel = 'normal';
        delayDetail = `距離預計完成尚餘 ${formatDurationZh(timeRemainingMs)}`;
      }
    }
  }

  const issueMessages = [];
  if (workOrder.manualIssue) {
    issueMessages.push(workOrder.manualIssue);
  }
  for (const s of unresolvedSteps) {
    issueMessages.push(`[${s.stepName}] ${s.latestIssueNote}`);
  }
  if (hasHighDefect) {
    issueMessages.push(`不良率偏高 (${overallDefectRate}%，累計不良 ${totalDefectQty} 件)`);
  }

  return {
    ...workOrder,
    targetQty,
    steps: stepMetrics,
    currentStepName: currentStep ? currentStep.stepName : '-',
    finalCompletedQty,
    remainingQty,
    overallCompletionRate,
    totalDefectQty,
    overallDefectRate,
    progressStatus,
    delayStatus,
    delayLevel,
    isDelayed,
    isAtRisk,
    delayDetail,
    hasIssue,
    issueMessages,
    actualStartTime,
    actualEndTime
  };
}

/**
 * Aggregate dashboard summary & per-line progress from enriched work orders.
 * @param {Array<object>} enrichedOrders
 * @param {Array<object>} lines
 */
function computeDashboardSummary(enrichedOrders, lines = DEFAULT_LINES) {
  const totalOrders = enrichedOrders.length;
  const completedOrders = enrichedOrders.filter((o) => o.progressStatus === '已完成').length;
  const inProgressOrders = enrichedOrders.filter(
    (o) => o.progressStatus === '進行中' || o.progressStatus === '異常警示'
  ).length;
  const notStartedOrders = enrichedOrders.filter((o) => o.progressStatus === '未開始').length;
  const delayedOrders = enrichedOrders.filter((o) => o.isDelayed && o.progressStatus !== '已完成').length;
  const atRiskOrders = enrichedOrders.filter((o) => o.isAtRisk && o.progressStatus !== '已完成').length;
  const abnormalOrders = enrichedOrders.filter((o) => o.hasIssue).length;

  const avgCompletionRate =
    totalOrders > 0
      ? Math.round(
          (enrichedOrders.reduce((acc, o) => acc + o.overallCompletionRate, 0) / totalOrders) * 10
        ) / 10
      : 0;

  const totalTargetUnits = enrichedOrders.reduce((acc, o) => acc + o.targetQty, 0);
  const totalFinalCompletedUnits = enrichedOrders.reduce((acc, o) => acc + o.finalCompletedQty, 0);
  const totalRemainingUnits = enrichedOrders.reduce((acc, o) => acc + o.remainingQty, 0);

  // Build per-line summary (include any custom line names found on orders)
  const lineMap = new Map();
  for (const line of lines) {
    lineMap.set(line.id, {
      lineId: line.id,
      lineName: line.name,
      category: line.category || 'CUSTOM',
      totalOrders: 0,
      activeOrders: 0,
      completedOrders: 0,
      delayedOrders: 0,
      atRiskOrders: 0,
      abnormalOrders: 0,
      avgCompletionRate: 0,
      totalTargetUnits: 0,
      totalCompletedUnits: 0,
      _rateSum: 0
    });
  }

  for (const order of enrichedOrders) {
    const key = order.lineName || '未指定產線';
    if (!lineMap.has(key)) {
      lineMap.set(key, {
        lineId: key,
        lineName: key,
        category: 'CUSTOM',
        totalOrders: 0,
        activeOrders: 0,
        completedOrders: 0,
        delayedOrders: 0,
        atRiskOrders: 0,
        abnormalOrders: 0,
        avgCompletionRate: 0,
        totalTargetUnits: 0,
        totalCompletedUnits: 0,
        _rateSum: 0
      });
    }
    const stat = lineMap.get(key);
    stat.totalOrders += 1;
    if (order.progressStatus === '已完成') {
      stat.completedOrders += 1;
    } else if (order.progressStatus !== '未開始') {
      stat.activeOrders += 1;
    }
    if (order.isDelayed && order.progressStatus !== '已完成') stat.delayedOrders += 1;
    if (order.isAtRisk && order.progressStatus !== '已完成') stat.atRiskOrders += 1;
    if (order.hasIssue) stat.abnormalOrders += 1;
    stat.totalTargetUnits += order.targetQty;
    stat.totalCompletedUnits += order.finalCompletedQty;
    stat._rateSum += order.overallCompletionRate;
  }

  const lineSummaries = Array.from(lineMap.values()).map((stat) => ({
    lineId: stat.lineId,
    lineName: stat.lineName,
    category: stat.category,
    totalOrders: stat.totalOrders,
    activeOrders: stat.activeOrders,
    completedOrders: stat.completedOrders,
    delayedOrders: stat.delayedOrders,
    atRiskOrders: stat.atRiskOrders,
    abnormalOrders: stat.abnormalOrders,
    avgCompletionRate:
      stat.totalOrders > 0 ? Math.round((stat._rateSum / stat.totalOrders) * 10) / 10 : 0,
    totalTargetUnits: stat.totalTargetUnits,
    totalCompletedUnits: stat.totalCompletedUnits
  }));

  const alerts = enrichedOrders
    .filter(
      (o) =>
        (o.isDelayed && o.progressStatus !== '已完成') ||
        o.isAtRisk ||
        o.hasIssue
    )
    .sort((a, b) => {
      const score = (o) => (o.isDelayed ? 3 : 0) + (o.hasIssue ? 2 : 0) + (o.isAtRisk ? 1 : 0);
      return score(b) - score(a);
    });

  return {
    kpi: {
      totalOrders,
      inProgressOrders,
      completedOrders,
      notStartedOrders,
      delayedOrders,
      atRiskOrders,
      abnormalOrders,
      avgCompletionRate,
      totalTargetUnits,
      totalFinalCompletedUnits,
      totalRemainingUnits
    },
    lineSummaries,
    alerts
  };
}

module.exports = {
  DEFAULT_LINES,
  PROCESS_TEMPLATES,
  formatDurationZh,
  computeStepMetrics,
  computeWorkOrderMetrics,
  computeDashboardSummary
};
