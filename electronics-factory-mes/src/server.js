const http = require('node:http');
const fs = require('node:fs');
const path = require('node:path');
const { FactoryDB } = require('./db');
const { PROCESS_TEMPLATES } = require('./calc');

const PORT = Number(process.env.PORT || 3000);
const DB_PATH = process.env.DB_PATH || path.join(__dirname, '..', 'data', 'factory.sqlite');
const PUBLIC_DIR = path.join(__dirname, '..', 'public');

const MIME_TYPES = {
  '.html': 'text/html; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.js': 'application/javascript; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.ico': 'image/x-icon'
};

function sendJson(res, statusCode, data) {
  const payload = JSON.stringify(data);
  res.writeHead(statusCode, {
    'Content-Type': 'application/json; charset=utf-8',
    'Cache-Control': 'no-store'
  });
  res.end(payload);
}

function readJsonBody(req) {
  return new Promise((resolve, reject) => {
    let raw = '';
    req.on('data', (chunk) => {
      raw += chunk;
      if (raw.length > 1024 * 1024) {
        reject(new Error('請求內容過大'));
        req.destroy();
      }
    });
    req.on('end', () => {
      if (!raw.trim()) return resolve({});
      try {
        resolve(JSON.parse(raw));
      } catch {
        reject(new Error('無效的 JSON 格式'));
      }
    });
    req.on('error', reject);
  });
}

function serveStatic(reqPath, res) {
  const safePath = reqPath === '/' ? '/index.html' : reqPath;
  const fullPath = path.normalize(path.join(PUBLIC_DIR, safePath));
  if (!fullPath.startsWith(PUBLIC_DIR)) {
    res.writeHead(403);
    res.end('Forbidden');
    return;
  }
  fs.readFile(fullPath, (err, content) => {
    if (err) {
      res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' });
      res.end('Not Found');
      return;
    }
    const ext = path.extname(fullPath).toLowerCase();
    res.writeHead(200, { 'Content-Type': MIME_TYPES[ext] || 'application/octet-stream' });
    res.end(content);
  });
}

function createServer(dbInstance) {
  const db = dbInstance || new FactoryDB(DB_PATH);

  const server = http.createServer(async (req, res) => {
    const url = new URL(req.url, `http://${req.headers.host || 'localhost'}`);
    const pathname = url.pathname;
    const method = req.method;

    try {
      if (pathname === '/api/health' && method === 'GET') {
        return sendJson(res, 200, { ok: true, time: new Date().toISOString() });
      }

      if (pathname === '/api/meta' && method === 'GET') {
        return sendJson(res, 200, {
          lines: db.getLines(),
          templates: PROCESS_TEMPLATES
        });
      }

      if (pathname === '/api/lines' && method === 'POST') {
        const body = await readJsonBody(req);
        const lines = db.addLine(body);
        return sendJson(res, 201, { lines });
      }

      const lineDeleteMatch = pathname.match(/^\/api\/lines\/([^/]+)$/);
      if (lineDeleteMatch && method === 'DELETE') {
        const lines = db.deleteLine(decodeURIComponent(lineDeleteMatch[1]));
        return sendJson(res, 200, { lines });
      }

      if (pathname === '/api/dashboard' && method === 'GET') {
        return sendJson(res, 200, db.getDashboard());
      }

      if (pathname === '/api/work-orders' && method === 'GET') {
        return sendJson(res, 200, { workOrders: db.listWorkOrders() });
      }

      if (pathname === '/api/work-orders' && method === 'POST') {
        const body = await readJsonBody(req);
        const created = db.createWorkOrder(body);
        return sendJson(res, 201, { workOrder: created });
      }

      const orderMatch = pathname.match(/^\/api\/work-orders\/(\d+)$/);
      if (orderMatch) {
        const orderId = Number(orderMatch[1]);
        if (method === 'GET') {
          const order = db.getWorkOrderById(orderId);
          if (!order) return sendJson(res, 404, { error: '找不到指定工單' });
          return sendJson(res, 200, { workOrder: order });
        }
        if (method === 'PATCH') {
          const body = await readJsonBody(req);
          const updated = db.updateWorkOrder(orderId, body);
          return sendJson(res, 200, { workOrder: updated });
        }
        if (method === 'DELETE') {
          const deleted = db.deleteWorkOrder(orderId);
          if (!deleted) return sendJson(res, 404, { error: '找不到指定工單' });
          return sendJson(res, 200, { ok: true });
        }
      }

      const reportMatch = pathname.match(/^\/api\/work-orders\/(\d+)\/reports$/);
      if (reportMatch && method === 'POST') {
        const workOrderId = Number(reportMatch[1]);
        const body = await readJsonBody(req);
        const updated = db.addProgressLog({
          workOrderId,
          ...body
        });
        return sendJson(res, 201, { workOrder: updated });
      }

      const resolveMatch = pathname.match(/^\/api\/work-orders\/(\d+)\/resolve-issues$/);
      if (resolveMatch && method === 'POST') {
        const workOrderId = Number(resolveMatch[1]);
        const updated = db.resolveOrderIssues(workOrderId);
        return sendJson(res, 200, { workOrder: updated });
      }

      const logDeleteMatch = pathname.match(/^\/api\/reports\/(\d+)$/);
      if (logDeleteMatch && method === 'DELETE') {
        const logId = Number(logDeleteMatch[1]);
        const updated = db.deleteProgressLog(logId);
        return sendJson(res, 200, { workOrder: updated });
      }

      if (pathname === '/api/demo/seed' && method === 'POST') {
        db.seedDemoData();
        return sendJson(res, 200, db.getDashboard());
      }

      if (pathname === '/api/demo/clear' && method === 'POST') {
        db.clearAllOrders();
        return sendJson(res, 200, db.getDashboard());
      }

      if (pathname.startsWith('/api/')) {
        return sendJson(res, 404, { error: 'API 路徑不存在' });
      }

      return serveStatic(pathname, res);
    } catch (err) {
      return sendJson(res, 400, { error: err.message || '伺服器處理失敗' });
    }
  });

  return { server, db };
}

if (require.main === module) {
  const { server } = createServer();
  server.listen(PORT, '0.0.0.0', () => {
    console.log(`電子廠加工進度追蹤系統已啟動: http://localhost:${PORT}`);
  });
}

module.exports = { createServer };
