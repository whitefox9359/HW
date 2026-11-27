const test = require('node:test');
const assert = require('node:assert/strict');
const os = require('node:os');
const path = require('node:path');
const fs = require('node:fs');
const { computeWorkOrderMetrics, computeDashboardSummary } = require('../src/calc');
const { FactoryDB } = require('../src/db');
const { createServer } = require('../src/server');

test('computeWorkOrderMetrics calculates completion rate, remaining qty, and on-track status', () => {
  const now = new Date('2026-11-27T12:00:00.000Z');
  const order = {
    id: 1,
    orderNo: 'WO-001',
    productName: '主板 A1',
    targetQty: 100,
    lineName: 'SMT-1',
    createdAt: '2026-11-27T08:00:00.000Z',
    dueAt: '2026-11-27T20:00:00.000Z'
  };
  const steps = [
    { id: 10, stepOrder: 1, stepName: 'SMT 貼片' },
    { id: 11, stepOrder: 2, stepName: '測試包裝' }
  ];
  const logs = [
    {
      id: 1,
      stepId: 10,
      reportedQty: 100,
      defectQty: 0,
      startTime: '2026-11-27T08:30:00.000Z',
      endTime: '2026-11-27T10:00:00.000Z',
      hasIssue: false
    },
    {
      id: 2,
      stepId: 11,
      reportedQty: 50,
      defectQty: 1,
      startTime: '2026-11-27T10:30:00.000Z',
      endTime: '2026-11-27T11:30:00.000Z',
      hasIssue: false
    }
  ];

  const m = computeWorkOrderMetrics(order, steps, logs, now);
  assert.equal(m.overallCompletionRate, 75);
  assert.equal(m.finalCompletedQty, 50);
  assert.equal(m.remainingQty, 50);
  assert.equal(m.progressStatus, '進行中');
  assert.equal(m.delayStatus, '正常');
  assert.equal(m.isDelayed, false);
});

test('computeWorkOrderMetrics detects overdue delay and completed status', () => {
  const now = new Date('2026-11-27T15:00:00.000Z');
  const order = {
    id: 2,
    orderNo: 'WO-002',
    productName: '電源板 B2',
    targetQty: 200,
    lineName: 'DIP-1',
    createdAt: '2026-11-27T08:00:00.000Z',
    dueAt: '2026-11-27T12:00:00.000Z'
  };
  const steps = [{ id: 20, stepOrder: 1, stepName: '插件' }];
  const logs = [{ id: 1, stepId: 20, reportedQty: 100, defectQty: 0, hasIssue: false }];

  const delayed = computeWorkOrderMetrics(order, steps, logs, now);
  assert.equal(delayed.isDelayed, true);
  assert.equal(delayed.delayStatus, '已延遲');
  assert.equal(delayed.remainingQty, 100);

  // Now complete the remaining 100 before due time -> 準時完成
  const onTimeLogs = [
    {
      id: 1,
      stepId: 20,
      reportedQty: 200,
      defectQty: 0,
      startTime: '2026-11-27T09:00:00.000Z',
      endTime: '2026-11-27T11:30:00.000Z',
      hasIssue: false
    }
  ];
  const completed = computeWorkOrderMetrics(order, steps, onTimeLogs, now);
  assert.equal(completed.progressStatus, '已完成');
  assert.equal(completed.delayStatus, '準時完成');
  assert.equal(completed.remainingQty, 0);
  assert.equal(completed.overallCompletionRate, 100);
});

test('End-to-end API flow: create order, report progress, and verify supervisor dashboard', async () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'mes-test-'));
  const dbPath = path.join(tmpDir, 'test.sqlite');
  const db = new FactoryDB(dbPath);
  db.clearAllOrders();

  const { server } = createServer(db);
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const port = server.address().port;
  const baseUrl = `http://127.0.0.1:${port}`;

  try {
    // 1. Create work order
    const createRes = await fetch(`${baseUrl}/api/work-orders`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        orderNo: 'WO-TEST-99',
        productName: '測試主板 X1',
        targetQty: 100,
        lineName: 'SMT-1',
        dueAt: new Date(Date.now() + 10 * 3600 * 1000).toISOString(),
        steps: ['SMT 貼片', '終測包裝']
      })
    });
    assert.equal(createRes.status, 201);
    const { workOrder } = await createRes.json();
    assert.equal(workOrder.steps.length, 2);

    // 2. Submit shop-floor report on step 1
    const repRes = await fetch(`${baseUrl}/api/work-orders/${workOrder.id}/reports`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        stepId: workOrder.steps[0].id,
        reportedQty: 100,
        defectQty: 1,
        startTime: new Date(Date.now() - 3600 * 1000).toISOString(),
        endTime: new Date().toISOString(),
        operatorName: '林測試'
      })
    });
    assert.equal(repRes.status, 201);
    const { workOrder: updated } = await repRes.json();
    assert.equal(updated.overallCompletionRate, 50);
    assert.equal(updated.progressStatus, '進行中');

    // 3. Check dashboard
    const dashRes = await fetch(`${baseUrl}/api/dashboard`);
    assert.equal(dashRes.status, 200);
    const dash = await dashRes.json();
    assert.equal(dash.kpi.totalOrders, 1);
    assert.equal(dash.kpi.inProgressOrders, 1);
    assert.equal(dash.workOrders[0].orderNo, 'WO-TEST-99');
  } finally {
    await new Promise((resolve) => server.close(resolve));
    db.db.close();
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});
