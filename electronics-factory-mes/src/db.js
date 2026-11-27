const path = require('node:path');
const fs = require('node:fs');
const { DatabaseSync } = require('node:sqlite');
const {
  DEFAULT_LINES,
  PROCESS_TEMPLATES,
  computeWorkOrderMetrics,
  computeDashboardSummary
} = require('./calc');

class FactoryDB {
  constructor(dbPath) {
    const dir = path.dirname(dbPath);
    fs.mkdirSync(dir, { recursive: true });
    this.db = new DatabaseSync(dbPath);
    this.db.exec('PRAGMA journal_mode = WAL;');
    this.db.exec('PRAGMA foreign_keys = ON;');
    this._initSchema();
  }

  _initSchema() {
    this.db.exec(`
      CREATE TABLE IF NOT EXISTS production_lines (
        id TEXT PRIMARY KEY,
        name TEXT NOT NULL,
        category TEXT NOT NULL DEFAULT 'CUSTOM'
      );

      CREATE TABLE IF NOT EXISTS work_orders (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        order_no TEXT NOT NULL UNIQUE,
        product_name TEXT NOT NULL,
        target_qty INTEGER NOT NULL,
        line_name TEXT NOT NULL,
        due_at TEXT NOT NULL,
        notes TEXT DEFAULT '',
        manual_issue TEXT DEFAULT '',
        created_at TEXT NOT NULL
      );

      CREATE TABLE IF NOT EXISTS work_order_steps (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        work_order_id INTEGER NOT NULL,
        step_order INTEGER NOT NULL,
        step_name TEXT NOT NULL,
        FOREIGN KEY (work_order_id) REFERENCES work_orders(id) ON DELETE CASCADE
      );

      CREATE TABLE IF NOT EXISTS progress_logs (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        work_order_id INTEGER NOT NULL,
        step_id INTEGER NOT NULL,
        reported_qty INTEGER NOT NULL DEFAULT 0,
        defect_qty INTEGER NOT NULL DEFAULT 0,
        start_time TEXT,
        end_time TEXT,
        operator_name TEXT DEFAULT '',
        has_issue INTEGER NOT NULL DEFAULT 0,
        issue_note TEXT DEFAULT '',
        issue_resolved INTEGER NOT NULL DEFAULT 0,
        created_at TEXT NOT NULL,
        FOREIGN KEY (work_order_id) REFERENCES work_orders(id) ON DELETE CASCADE,
        FOREIGN KEY (step_id) REFERENCES work_order_steps(id) ON DELETE CASCADE
      );
    `);

    const lineCount = this.db.prepare('SELECT COUNT(*) AS cnt FROM production_lines').get().cnt;
    if (lineCount === 0) {
      const insertLine = this.db.prepare(
        'INSERT INTO production_lines (id, name, category) VALUES (?, ?, ?)'
      );
      for (const l of DEFAULT_LINES) {
        insertLine.run(l.id, l.name, l.category);
      }
    }

    const orderCount = this.db.prepare('SELECT COUNT(*) AS cnt FROM work_orders').get().cnt;
    if (orderCount === 0) {
      this.seedDemoData();
    }
  }

  getLines() {
    return this.db.prepare('SELECT id, name, category FROM production_lines ORDER BY rowid ASC').all();
  }

  addLine({ id, name, category = 'CUSTOM' }) {
    const cleanId = String(id || '').trim();
    const cleanName = String(name || cleanId).trim();
    if (!cleanId || !cleanName) {
      throw new Error('產線代碼與名稱不可為空');
    }
    this.db
      .prepare('INSERT INTO production_lines (id, name, category) VALUES (?, ?, ?)')
      .run(cleanId, cleanName, String(category || 'CUSTOM').trim());
    return this.getLines();
  }

  deleteLine(id) {
    this.db.prepare('DELETE FROM production_lines WHERE id = ?').run(id);
    return this.getLines();
  }

  _mapOrderRow(row) {
    return {
      id: row.id,
      orderNo: row.order_no,
      productName: row.product_name,
      targetQty: row.target_qty,
      lineName: row.line_name,
      dueAt: row.due_at,
      notes: row.notes || '',
      manualIssue: row.manual_issue || '',
      createdAt: row.created_at
    };
  }

  _mapStepRow(row) {
    return {
      id: row.id,
      workOrderId: row.work_order_id,
      stepOrder: row.step_order,
      stepName: row.step_name
    };
  }

  _mapLogRow(row) {
    return {
      id: row.id,
      workOrderId: row.work_order_id,
      stepId: row.step_id,
      reportedQty: row.reported_qty,
      defectQty: row.defect_qty,
      startTime: row.start_time,
      endTime: row.end_time,
      operatorName: row.operator_name || '',
      hasIssue: Boolean(row.has_issue),
      issueNote: row.issue_note || '',
      issueResolved: Boolean(row.issue_resolved),
      createdAt: row.created_at
    };
  }

  listWorkOrders(now = new Date()) {
    const orders = this.db.prepare('SELECT * FROM work_orders ORDER BY id DESC').all().map((r) => this._mapOrderRow(r));
    const steps = this.db
      .prepare('SELECT * FROM work_order_steps ORDER BY step_order ASC')
      .all()
      .map((r) => this._mapStepRow(r));
    const logs = this.db
      .prepare('SELECT * FROM progress_logs ORDER BY id DESC')
      .all()
      .map((r) => this._mapLogRow(r));

    const stepsByOrder = new Map();
    for (const s of steps) {
      if (!stepsByOrder.has(s.workOrderId)) stepsByOrder.set(s.workOrderId, []);
      stepsByOrder.get(s.workOrderId).push(s);
    }

    const logsByOrder = new Map();
    for (const l of logs) {
      if (!logsByOrder.has(l.workOrderId)) logsByOrder.set(l.workOrderId, []);
      logsByOrder.get(l.workOrderId).push(l);
    }

    return orders.map((order) => {
      const orderSteps = stepsByOrder.get(order.id) || [];
      const orderLogs = logsByOrder.get(order.id) || [];
      const metrics = computeWorkOrderMetrics(order, orderSteps, orderLogs, now);
      return {
        ...metrics,
        logs: orderLogs.map((l) => {
          const step = orderSteps.find((s) => s.id === l.stepId);
          return {
            ...l,
            stepName: step ? step.stepName : ''
          };
        })
      };
    });
  }

  getWorkOrderById(id, now = new Date()) {
    const row = this.db.prepare('SELECT * FROM work_orders WHERE id = ?').get(id);
    if (!row) return null;
    const order = this._mapOrderRow(row);
    const steps = this.db
      .prepare('SELECT * FROM work_order_steps WHERE work_order_id = ? ORDER BY step_order ASC')
      .all(id)
      .map((r) => this._mapStepRow(r));
    const logs = this.db
      .prepare('SELECT * FROM progress_logs WHERE work_order_id = ? ORDER BY id DESC')
      .all(id)
      .map((r) => this._mapLogRow(r));

    const metrics = computeWorkOrderMetrics(order, steps, logs, now);
    return {
      ...metrics,
      logs: logs.map((l) => {
        const step = steps.find((s) => s.id === l.stepId);
        return {
          ...l,
          stepName: step ? step.stepName : ''
        };
      })
    };
  }

  getDashboard(now = new Date()) {
    const workOrders = this.listWorkOrders(now);
    const lines = this.getLines();
    const summary = computeDashboardSummary(workOrders, lines);
    return {
      generatedAt: now.toISOString(),
      ...summary,
      lines,
      workOrders
    };
  }

  createWorkOrder({
    orderNo,
    productName,
    targetQty,
    lineName,
    dueAt,
    notes = '',
    steps = PROCESS_TEMPLATES.standard_pcba.steps,
    createdAt = new Date().toISOString()
  }) {
    const cleanOrderNo = String(orderNo || '').trim();
    const cleanProduct = String(productName || '').trim();
    const qty = Number(targetQty);
    const cleanLine = String(lineName || '').trim();
    const dueIso = new Date(dueAt).toISOString();

    if (!cleanOrderNo) throw new Error('請輸入訂單編號');
    if (!cleanProduct) throw new Error('請輸入產品名稱');
    if (!Number.isInteger(qty) || qty <= 0) throw new Error('數量必須為大於 0 的整數');
    if (!cleanLine) throw new Error('請選擇負責產線');
    if (!dueAt || Number.isNaN(Date.parse(dueAt))) throw new Error('請輸入有效的預計完成時間');

    const stepList = (Array.isArray(steps) ? steps : [])
      .map((s) => String(s || '').trim())
      .filter(Boolean);
    if (stepList.length === 0) throw new Error('至少需要一道加工工序');

    const existing = this.db
      .prepare('SELECT id FROM work_orders WHERE order_no = ?')
      .get(cleanOrderNo);
    if (existing) throw new Error(`訂單編號「${cleanOrderNo}」已存在`);

    const result = this.db
      .prepare(
        `INSERT INTO work_orders (order_no, product_name, target_qty, line_name, due_at, notes, manual_issue, created_at)
         VALUES (?, ?, ?, ?, ?, ?, '', ?)`
      )
      .run(cleanOrderNo, cleanProduct, qty, cleanLine, dueIso, String(notes || '').trim(), createdAt);

    const workOrderId = Number(result.lastInsertRowid);
    const insertStep = this.db.prepare(
      'INSERT INTO work_order_steps (work_order_id, step_order, step_name) VALUES (?, ?, ?)'
    );
    stepList.forEach((stepName, index) => {
      insertStep.run(workOrderId, index + 1, stepName);
    });

    return this.getWorkOrderById(workOrderId);
  }

  updateWorkOrder(id, payload) {
    const existing = this.db.prepare('SELECT * FROM work_orders WHERE id = ?').get(id);
    if (!existing) throw new Error('找不到指定工單');

    const orderNo = payload.orderNo !== undefined ? String(payload.orderNo).trim() : existing.order_no;
    const productName =
      payload.productName !== undefined ? String(payload.productName).trim() : existing.product_name;
    const targetQty = payload.targetQty !== undefined ? Number(payload.targetQty) : existing.target_qty;
    const lineName = payload.lineName !== undefined ? String(payload.lineName).trim() : existing.line_name;
    const dueAt = payload.dueAt !== undefined ? new Date(payload.dueAt).toISOString() : existing.due_at;
    const notes = payload.notes !== undefined ? String(payload.notes).trim() : existing.notes;
    const manualIssue =
      payload.manualIssue !== undefined ? String(payload.manualIssue).trim() : existing.manual_issue;

    if (!orderNo || !productName || !lineName) throw new Error('訂單編號、產品、產線不可為空');
    if (!Number.isInteger(targetQty) || targetQty <= 0) throw new Error('數量必須為正整數');

    this.db
      .prepare(
        `UPDATE work_orders
         SET order_no = ?, product_name = ?, target_qty = ?, line_name = ?, due_at = ?, notes = ?, manual_issue = ?
         WHERE id = ?`
      )
      .run(orderNo, productName, targetQty, lineName, dueAt, notes, manualIssue, id);

    return this.getWorkOrderById(id);
  }

  deleteWorkOrder(id) {
    const info = this.db.prepare('DELETE FROM work_orders WHERE id = ?').run(id);
    return info.changes > 0;
  }

  addProgressLog({
    workOrderId,
    stepId,
    reportedQty = 0,
    defectQty = 0,
    startTime = null,
    endTime = null,
    operatorName = '',
    hasIssue = false,
    issueNote = ''
  }) {
    const order = this.db.prepare('SELECT * FROM work_orders WHERE id = ?').get(workOrderId);
    if (!order) throw new Error('找不到指定工單');

    const step = this.db
      .prepare('SELECT * FROM work_order_steps WHERE id = ? AND work_order_id = ?')
      .get(stepId, workOrderId);
    if (!step) throw new Error('找不到指定工序');

    const qty = Number(reportedQty);
    const defects = Number(defectQty || 0);
    if (!Number.isInteger(qty) || qty < 0) throw new Error('已完成數量必須為大於或等於 0 的整數');
    if (!Number.isInteger(defects) || defects < 0) throw new Error('不良數量必須為大於或等於 0 的整數');

    const startIso = startTime ? new Date(startTime).toISOString() : null;
    const endIso = endTime ? new Date(endTime).toISOString() : null;
    if (startTime && Number.isNaN(Date.parse(startTime))) throw new Error('開始時間格式無效');
    if (endTime && Number.isNaN(Date.parse(endTime))) throw new Error('結束時間格式無效');
    if (startIso && endIso && Date.parse(endIso) < Date.parse(startIso)) {
      throw new Error('結束時間不可早於開始時間');
    }

    if (qty === 0 && !startIso && !endIso && !hasIssue) {
      throw new Error('請輸入完成數量、時間或異常說明');
    }

    const cleanIssueNote = String(issueNote || '').trim();
    const issueFlag = hasIssue || cleanIssueNote.length > 0 ? 1 : 0;

    this.db
      .prepare(
        `INSERT INTO progress_logs
         (work_order_id, step_id, reported_qty, defect_qty, start_time, end_time, operator_name, has_issue, issue_note, issue_resolved, created_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 0, ?)`
      )
      .run(
        workOrderId,
        stepId,
        qty,
        defects,
        startIso,
        endIso,
        String(operatorName || '').trim(),
        issueFlag,
        cleanIssueNote,
        new Date().toISOString()
      );

    return this.getWorkOrderById(workOrderId);
  }

  deleteProgressLog(logId) {
    const row = this.db.prepare('SELECT work_order_id FROM progress_logs WHERE id = ?').get(logId);
    if (!row) throw new Error('找不到回報紀錄');
    this.db.prepare('DELETE FROM progress_logs WHERE id = ?').run(logId);
    return this.getWorkOrderById(row.work_order_id);
  }

  resolveOrderIssues(workOrderId) {
    this.db
      .prepare('UPDATE progress_logs SET issue_resolved = 1 WHERE work_order_id = ? AND has_issue = 1')
      .run(workOrderId);
    this.db.prepare("UPDATE work_orders SET manual_issue = '' WHERE id = ?").run(workOrderId);
    return this.getWorkOrderById(workOrderId);
  }

  clearAllOrders() {
    this.db.exec('DELETE FROM progress_logs; DELETE FROM work_order_steps; DELETE FROM work_orders;');
  }

  seedDemoData() {
    this.clearAllOrders();
    const now = Date.now();
    const h = (offsetHours) => new Date(now + offsetHours * 3600 * 1000).toISOString();

    // 1. Delayed + Issue order on SMT-1
    const wo1 = this.createWorkOrder({
      orderNo: 'WO-20261127-001',
      productName: '工控主機板 IPC-8200',
      targetQty: 500,
      lineName: 'SMT-1',
      dueAt: h(-2.5),
      notes: '急單，客戶優先出貨',
      steps: PROCESS_TEMPLATES.standard_pcba.steps,
      createdAt: h(-18)
    });
    this.addProgressLog({
      workOrderId: wo1.id,
      stepId: wo1.steps[0].id,
      reportedQty: 500,
      defectQty: 4,
      startTime: h(-16),
      endTime: h(-11),
      operatorName: '陳志明'
    });
    this.addProgressLog({
      workOrderId: wo1.id,
      stepId: wo1.steps[1].id,
      reportedQty: 360,
      defectQty: 6,
      startTime: h(-10),
      endTime: h(-4),
      operatorName: '林雅婷',
      hasIssue: true,
      issueNote: '波峰焊錫爐溫控飄移，已通知設備工程師校正'
    });

    // 2. At-Risk order on DIP-1
    const wo2 = this.createWorkOrder({
      orderNo: 'WO-20261127-002',
      productName: '車載電源模組 PM-48V',
      targetQty: 300,
      lineName: 'DIP-1',
      dueAt: h(2.5),
      notes: '需全檢耐壓測試',
      steps: PROCESS_TEMPLATES.standard_pcba.steps,
      createdAt: h(-12)
    });
    this.addProgressLog({
      workOrderId: wo2.id,
      stepId: wo2.steps[0].id,
      reportedQty: 300,
      defectQty: 2,
      startTime: h(-11),
      endTime: h(-8),
      operatorName: '張家豪'
    });
    this.addProgressLog({
      workOrderId: wo2.id,
      stepId: wo2.steps[1].id,
      reportedQty: 300,
      defectQty: 3,
      startTime: h(-7.5),
      endTime: h(-4),
      operatorName: '張家豪'
    });
    this.addProgressLog({
      workOrderId: wo2.id,
      stepId: wo2.steps[2].id,
      reportedQty: 180,
      defectQty: 1,
      startTime: h(-3.5),
      endTime: h(-0.5),
      operatorName: '黃淑芬'
    });

    // 3. On-track order on SMT-2
    const wo3 = this.createWorkOrder({
      orderNo: 'WO-20261127-003',
      productName: 'Wi-Fi 7 路由器主板 WR-900',
      targetQty: 1000,
      lineName: 'SMT-2',
      dueAt: h(16),
      notes: '雙面貼片製程',
      steps: PROCESS_TEMPLATES.smt_only.steps,
      createdAt: h(-6)
    });
    this.addProgressLog({
      workOrderId: wo3.id,
      stepId: wo3.steps[0].id,
      reportedQty: 1000,
      defectQty: 3,
      startTime: h(-5.5),
      endTime: h(-3.5),
      operatorName: '王建國'
    });
    this.addProgressLog({
      workOrderId: wo3.id,
      stepId: wo3.steps[1].id,
      reportedQty: 750,
      defectQty: 2,
      startTime: h(-3),
      endTime: h(-0.2),
      operatorName: '王建國'
    });

    // 4. Completed On-Time order on ASSY-1
    const wo4 = this.createWorkOrder({
      orderNo: 'WO-20261126-018',
      productName: '智慧電錶通訊板 SM-105',
      targetQty: 400,
      lineName: 'ASSY-1',
      dueAt: h(-1),
      notes: '已完成入庫檢驗',
      steps: PROCESS_TEMPLATES.assembly_only.steps,
      createdAt: h(-24)
    });
    wo4.steps.forEach((step, idx) => {
      this.addProgressLog({
        workOrderId: wo4.id,
        stepId: step.id,
        reportedQty: 400,
        defectQty: idx === 2 ? 2 : 0,
        startTime: h(-20 + idx * 3),
        endTime: h(-17.5 + idx * 3),
        operatorName: '李美玲'
      });
    });

    // 5. Not started order on PACK-1
    this.createWorkOrder({
      orderNo: 'WO-20261127-004',
      productName: 'PD 140W 快充控制板 PC-140',
      targetQty: 800,
      lineName: 'PACK-1',
      dueAt: h(28),
      notes: '待料齊套後開線',
      steps: PROCESS_TEMPLATES.assembly_only.steps,
      createdAt: h(-1)
    });
  }
}

module.exports = { FactoryDB };
