const express = require('express'),
  Database = require('better-sqlite3'),
  bcrypt = require('bcryptjs'),
  jwt = require('jsonwebtoken'),
  helmet = require('helmet'),
  compression = require('compression'),
  rateLimit = require('express-rate-limit'),
  multer = require('multer'),
  path = require('path'),
  fs = require('fs'),
  crypto = require('crypto');

const app = express(),
  PORT = +(process.env.PORT || 3000),
  ROOT = __dirname,
  DATA = process.env.DATA_DIR || path.join(ROOT, 'data'),
  UPLOADS = process.env.UPLOADS_DIR || path.join(ROOT, 'uploads');

fs.mkdirSync(DATA, { recursive: true });
fs.mkdirSync(UPLOADS, { recursive: true });

const db = new Database(path.join(DATA, 'amora.sqlite'));
db.pragma('journal_mode=WAL');
db.pragma('foreign_keys=ON');

db.exec(`CREATE TABLE IF NOT EXISTS users(id INTEGER PRIMARY KEY,username TEXT UNIQUE,password_hash TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS products(id INTEGER PRIMARY KEY,name TEXT NOT NULL,category TEXT NOT NULL CHECK(category IN('file','account')),description TEXT DEFAULT '',price INTEGER NOT NULL CHECK(price>=0),image TEXT DEFAULT '',active INTEGER DEFAULT 1,created_at TEXT DEFAULT CURRENT_TIMESTAMP);
CREATE TABLE IF NOT EXISTS stock(id INTEGER PRIMARY KEY,product_id INTEGER NOT NULL REFERENCES products(id),kind TEXT NOT NULL,payload TEXT NOT NULL,delivered INTEGER DEFAULT 0,order_id TEXT,created_at TEXT DEFAULT CURRENT_TIMESTAMP);
CREATE TABLE IF NOT EXISTS orders(id TEXT PRIMARY KEY,customer TEXT NOT NULL,email TEXT DEFAULT '',product_id INTEGER NOT NULL REFERENCES products(id),product_name TEXT NOT NULL,amount INTEGER NOT NULL,status TEXT DEFAULT 'pending',payment_ref TEXT UNIQUE,delivered_at TEXT,created_at TEXT DEFAULT CURRENT_TIMESTAMP);
CREATE INDEX IF NOT EXISTS stock_available ON stock(product_id,delivered);`);

const env = (k, d = '') => process.env[k] || d;
const adminName = env('ADMIN_USERNAME', 'admin');
const adminPass = env('ADMIN_PASSWORD', 'ChangeThisPasswordNow!');

if (!db.prepare('SELECT id FROM users WHERE username=?').get(adminName)) {
  db.prepare('INSERT INTO users(username,password_hash) VALUES(?,?)').run(adminName, bcrypt.hashSync(adminPass, 12));
}

if (!db.prepare('SELECT COUNT(*) n FROM products').get().n) {
  let q = db.prepare('INSERT INTO products(name,category,description,price) VALUES(?,?,?,?)');
  q.run('File cấu hình mẫu', 'file', 'Sản phẩm demo — thay bằng mô tả và file của bạn.', 29000);
  q.run('Tài khoản game mẫu', 'account', 'Sản phẩm demo — chỉ thêm tài khoản bạn có quyền phân phối.', 99000);
}

app.set('trust proxy', 1);
app.use(helmet({ contentSecurityPolicy: false }));
app.use(compression());
app.use(express.json({ limit: '1mb' }));
app.use(express.urlencoded({ extended: true }));
app.use(express.static(path.join(ROOT, 'public')));
app.use('/api/', rateLimit({ windowMs: 60000, limit: 120, standardHeaders: true, legacyHeaders: false }));

const tokenFor = u => jwt.sign({ id: u.id, username: u.username }, env('JWT_SECRET', 'dev-secret-change-this'), { expiresIn: '12h' });

function auth(req, res, next) {
  try {
    req.admin = jwt.verify((req.headers.authorization || '').replace(/^Bearer\s+/i, ''), env('JWT_SECRET', 'dev-secret-change-this'));
    next();
  } catch {
    res.status(401).json({ error: 'Vui lòng đăng nhập quản trị.' });
  }
}

const countStock = id => db.prepare('SELECT COUNT(*) n FROM stock WHERE product_id=? AND delivered=0').get(id).n;
const publicProduct = p => ({ id: p.id, name: p.name, category: p.category, description: p.description, price: p.price, image: p.image, active: p.active, stock: countStock(p.id) });

const storage = multer.diskStorage({
  destination: (_, f, cb) => cb(null, UPLOADS),
  filename: (_, f, cb) => cb(null, Date.now() + '-' + crypto.randomBytes(5).toString('hex') + path.extname(f.originalname).slice(0, 10))
});

const upload = multer({
  storage,
  limits: { fileSize: 50 * 1024 * 1024 },
  fileFilter: (_, f, cb) => cb(null, !/\.(php|js|html?|exe|sh|bat)$/i.test(f.originalname))
});

function payment(id, amount) {
  let bank = env('BANK_ID', 'VCB');
  let account = env('BANK_ACCOUNT', '1069108824');
  let accountName = env('BANK_ACCOUNT_NAME', 'DINH VAN HIEU');
  return {
    bank,
    account,
    accountName,
    amount,
    content: id,
    qr: bank && account ? `https://img.vietqr.io/image/${encodeURIComponent(bank)}-${encodeURIComponent(account)}-compact2.png?amount=${amount}&addInfo=${encodeURIComponent(id)}&accountName=${encodeURIComponent(accountName)}` : ''
  };
}

function fulfillOrder(orderId, txRef) {
  let o = db.prepare('SELECT * FROM orders WHERE id=?').get(orderId);
  if (!o) throw Error('Không tìm thấy đơn hàng.');
  if (o.status === 'paid') return;

  db.transaction(() => {
    let s = db.prepare('SELECT * FROM stock WHERE product_id=? AND delivered=0 ORDER BY id LIMIT 1').get(o.product_id);
    if (!s) throw Error('Sản phẩm trong kho đã hết hàng!');
    db.prepare('UPDATE stock SET delivered=1,order_id=? WHERE id=?').run(o.id, s.id);
    db.prepare("UPDATE orders SET status='paid',payment_ref=?,delivered_at=CURRENT_TIMESTAMP WHERE id=?").run(String(txRef), o.id);
  })();
}

app.get('/api/config', (_, r) => r.json({ shopName: 'AMORA SHOP', bankConfigured: true }));

app.get('/api/products', (req, r) => {
  let c = ['file', 'account'].includes(req.query.category) ? req.query.category : null;
  let rows = c
    ? db.prepare('SELECT * FROM products WHERE active=1 AND category=? ORDER BY id DESC').all(c)
    : db.prepare('SELECT * FROM products WHERE active=1 ORDER BY id DESC').all();
  r.json(rows.map(publicProduct));
});

app.post('/api/orders', (req, r) => {
  let { productId, customer, email = '' } = req.body || {};
  if (!Number.isInteger(+productId) || !String(customer || '').trim() || String(customer).length > 80 || String(email).length > 120) {
    return r.status(400).json({ error: 'Thông tin đặt hàng không hợp lệ.' });
  }
  let p = db.prepare('SELECT * FROM products WHERE id=? AND active=1').get(+productId);
  if (!p) return r.status(404).json({ error: 'Không tìm thấy sản phẩm.' });
  if (!countStock(p.id)) return r.status(409).json({ error: 'Sản phẩm đã hết hàng.' });

  let id = 'AMO' + Date.now().toString(36).toUpperCase() + crypto.randomBytes(3).toString('hex').toUpperCase();
  db.prepare('INSERT INTO orders(id,customer,email,product_id,product_name,amount) VALUES(?,?,?,?,?,?)').run(id, String(customer).trim(), String(email).trim(), p.id, p.name, p.price);
  r.status(201).json({ id, amount: p.price, productName: p.name, payment: payment(id, p.price) });
});

app.get('/api/orders/:id', (req, r) => {
  let o = db.prepare('SELECT id,customer,product_name,amount,status,delivered_at,created_at FROM orders WHERE id=?').get(req.params.id);
  if (!o) return r.status(404).json({ error: 'Không tìm thấy đơn.' });
  let items = o.status === 'paid'
    ? db.prepare('SELECT kind,payload FROM stock WHERE order_id=?').all(o.id).map(s => ({
        kind: s.kind,
        value: s.kind === 'account' ? s.payload : null,
        download: s.kind === 'file' ? '/api/delivery/' + o.id + '/' + encodeURIComponent(path.basename(s.payload)) : null
      }))
    : [];
  r.json({ ...o, payment: payment(o.id, o.amount), items });
});

app.get('/api/delivery/:id/:filename', (req, r) => {
  let o = db.prepare("SELECT id FROM orders WHERE id=? AND status='paid'").get(req.params.id);
  let s = o && db.prepare("SELECT payload FROM stock WHERE order_id=? AND kind='file'").get(o.id);
  if (!s || path.basename(s.payload) !== req.params.filename) return r.status(403).send('Không có quyền tải file.');
  let full = path.resolve(ROOT, s.payload);
  if (!full.startsWith(UPLOADS + path.sep) || !fs.existsSync(full)) return r.status(404).send('File không tồn tại.');
  r.download(full);
});

app.post('/api/webhooks/payment', (req, r) => {
  let expected = env('PAYMENT_WEBHOOK_SECRET');
  let given = String(req.headers['x-amora-webhook-secret'] || '');
  if (!expected || Buffer.byteLength(given) !== Buffer.byteLength(expected) || !crypto.timingSafeEqual(Buffer.from(given), Buffer.from(expected))) {
    return r.status(401).json({ error: 'Webhook authentication failed' });
  }
  let { orderId, amount, transactionId, status } = req.body || {};
  let o = db.prepare('SELECT * FROM orders WHERE id=?').get(orderId);
  if (!o) return r.status(404).json({ error: 'Không tìm thấy đơn.' });
  if (status !== 'success' || !transactionId || +amount !== o.amount) return r.status(400).json({ error: 'Giao dịch không hợp lệ.' });

  try {
    fulfillOrder(o.id, transactionId);
    r.json({ ok: true });
  } catch (e) {
    r.status(409).json({ error: e.message });
  }
});

app.post('/api/webhooks/sepay', (req, r) => {
  let expected = env('PAYMENT_WEBHOOK_SECRET');
  let authHeader = String(req.headers['authorization'] || '');
  let given = authHeader.replace(/^Apikey\s+/i, '').trim();

  if (!expected || Buffer.byteLength(given) !== Buffer.byteLength(expected) || !crypto.timingSafeEqual(Buffer.from(given), Buffer.from(expected))) {
    return r.status(401).json({ success: false, message: 'Sai API Key Webhook' });
  }

  let { transferType, transferAmount, content, code, id } = req.body || {};
  if (transferType !== 'in') return r.json({ success: true });

  let rawText = String(code || content || '').toUpperCase();
  let match = rawText.match(/AMO[A-Z0-9]+/);
  if (!match) return r.json({ success: true });

  let orderId = match[0];
  let o = db.prepare('SELECT * FROM orders WHERE id=?').get(orderId);
  if (!o) return r.json({ success: true });

  if (Number(transferAmount) < o.amount) {
    return r.json({ success: false, message: 'Chuyển thiếu tiền' });
  }

  try {
    fulfillOrder(o.id, 'SEPAY-' + (id || Date.now()));
    return r.status(201).json({ success: true });
  } catch (e) {
    return r.status(409).json({ success: false, message: e.message });
  }
});

app.post('/api/admin/login', rateLimit({ windowMs: 900000, limit: 10 }), (req, r) => {
  let u = db.prepare('SELECT * FROM users WHERE username=?').get(String(req.body.username || ''));
  if (!u || !bcrypt.compareSync(String(req.body.password || ''), u.password_hash)) {
    return r.status(401).json({ error: 'Sai tài khoản hoặc mật khẩu.' });
  }
  r.json({ token: tokenFor(u), username: u.username });
});

app.get('/api/admin/summary', auth, (_, r) => r.json({
  products: db.prepare('SELECT COUNT(*) n FROM products').get().n,
  pending: db.prepare("SELECT COUNT(*) n FROM orders WHERE status='pending'").get().n,
  paid: db.prepare("SELECT COUNT(*) n FROM orders WHERE status='paid'").get().n,
  revenue: db.prepare("SELECT COALESCE(SUM(amount),0) n FROM orders WHERE status='paid'").get().n
}));

app.get('/api/admin/products', auth, (_, r) => r.json(db.prepare('SELECT * FROM products ORDER BY id DESC').all().map(publicProduct)));

app.post('/api/admin/products', auth, (req, r) => {
  let b = req.body || {};
  if (!String(b.name || '').trim() || !['file', 'account'].includes(b.category) || !Number.isInteger(+b.price) || +b.price < 0) {
    return r.status(400).json({ error: 'Dữ liệu sản phẩm không hợp lệ.' });
  }
  let x = db.prepare('INSERT INTO products(name,category,description,price,image) VALUES(?,?,?,?,?)').run(b.name, b.category, b.description || '', +b.price, b.image || '');
  r.status(201).json({ id: x.lastInsertRowid });
});

app.patch('/api/admin/products/:id', auth, (req, r) => {
  let p = db.prepare('SELECT * FROM products WHERE id=?').get(req.params.id);
  if (!p) return r.status(404).json({ error: 'Không tìm thấy sản phẩm' });
  let b = req.body || {};
  db.prepare('UPDATE products SET name=?,description=?,price=?,active=? WHERE id=?').run(b.name ?? p.name, b.description ?? p.description, b.price === undefined ? p.price : +b.price, b.active === undefined ? p.active : (b.active ? 1 : 0), p.id);
  r.json({ ok: true });
});

app.post('/api/admin/stock', auth, upload.single('file'), (req, r) => {
  let { productId, kind, payload } = req.body || {};
  let p = db.prepare('SELECT * FROM products WHERE id=?').get(+productId);
  if (!p || p.category !== kind) return r.status(400).json({ error: 'Loại kho không khớp sản phẩm.' });
  if (kind === 'file' && !req.file) return r.status(400).json({ error: 'Chọn file trước.' });
  if (kind === 'account' && !String(payload || '').trim()) return r.status(400).json({ error: 'Nhập thông tin tài khoản.' });
  let savedPath = kind === 'file' ? path.relative(ROOT, req.file.path) : String(payload).trim();
  db.prepare('INSERT INTO stock(product_id,kind,payload) VALUES(?,?,?)').run(p.id, kind, savedPath);
  r.json({ ok: true });
});

app.get('/api/admin/orders', auth, (_, r) => r.json(db.prepare('SELECT * FROM orders ORDER BY created_at DESC LIMIT 300').all()));

app.post('/api/admin/orders/:id/approve', auth, (req, r) => {
  try {
    fulfillOrder(req.params.id, 'MANUAL-' + Date.now());
    r.json({ ok: true });
  } catch (e) {
    r.status(400).json({ error: e.message });
  }
});

app.get('/api/admin/settings', auth, (_, r) => r.json({
  bankConfigured: true,
  bank: env('BANK_ID', 'VCB'),
  account: env('BANK_ACCOUNT', '1069108824'),
  accountName: env('BANK_ACCOUNT_NAME', 'DINH VAN HIEU'),
  webhookConfigured: !!env('PAYMENT_WEBHOOK_SECRET')
}));

app.get('/health', (_, r) => r.json({ ok: true }));
app.get('/admin', (req, r) => r.sendFile(path.join(ROOT, 'public', 'admin.html')));
app.get('*', (req, r) => r.sendFile(path.join(ROOT, 'public', 'index.html')));

app.listen(PORT, () => console.log('AMORA SHOP listening on ' + PORT));
