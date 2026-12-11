const $ = s => document.querySelector(s),
  money = n => new Intl.NumberFormat('vi-VN').format(n) + 'đ';
let products = [],
  category = 'all',
  pollTimer = null;

const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

function stopPoll() {
  if (pollTimer) {
    clearInterval(pollTimer);
    pollTimer = null;
  }
}

async function load(cat = 'all') {
  category = cat;
  try {
    let r = await fetch('/api/products' + (cat === 'all' ? '' : '?category=' + cat));
    products = await r.json();
    renderProducts();
  } catch {
    $('#products').textContent = 'Không tải được sản phẩm. Vui lòng thử lại.';
  }
}

function renderProducts() {
  let q = ($('#search')?.value || '').trim().toLowerCase(),
    list = products.filter(p => (p.name + ' ' + p.description).toLowerCase().includes(q));
  $('#products').innerHTML = list.length
    ? list.map(p => `<article class="product">
        <div class="thumb">${p.category === 'file' ? '▤' : '◈'}</div>
        <span class="tag">${p.category === 'file' ? 'FILE KỸ THUẬT SỐ' : 'TÀI KHOẢN GAME'}</span>
        <h3>${esc(p.name)}</h3>
        <p>${esc(p.description)}</p>
        <div class="foot">
          <b class="price">${money(p.price)}</b>
          <button class="buy" onclick="buy(${p.id})" ${p.stock < 1 ? 'disabled' : ''}>${p.stock < 1 ? 'Hết hàng' : 'Mua ngay ↗'}</button>
        </div>
        <div class="stock">Còn ${p.stock} sản phẩm</div>
      </article>`).join('')
    : '<p>Không tìm thấy sản phẩm phù hợp.</p>';
}

document.querySelectorAll('.filters button').forEach(b => b.onclick = () => {
  document.querySelectorAll('.filters button').forEach(x => x.classList.remove('active'));
  b.classList.add('active');
  load(b.dataset.cat);
});

function show(h) {
  $('#body').innerHTML = h;
  $('#modal').classList.remove('hidden');
}

function closeModal() {
  stopPoll();
  $('#modal').classList.add('hidden');
}

$('#close').onclick = closeModal;
$('#modal').onclick = e => {
  if (e.target.id === 'modal') closeModal();
};

function buy(id) {
  stopPoll();
  let p = products.find(x => x.id === id);
  if (!p) return;
  show(`<h2>Đặt hàng</h2>
    <p>${esc(p.name)} · <b>${money(p.price)}</b></p>
    <label>Tên người mua</label>
    <input id="buyer" maxlength="80" placeholder="Tên của bạn">
    <label>Email (không bắt buộc)</label>
    <input id="email" type="email" maxlength="120" placeholder="email@example.com">
    <button class="cta" onclick="createOrder(${p.id})">Tạo đơn hàng</button>`);
}

async function createOrder(id) {
  let customer = $('#buyer').value.trim(),
    email = $('#email').value.trim();
  if (!customer) return alert('Nhập tên người mua.');
  let r = await fetch('/api/orders', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ productId: id, customer, email })
    }),
    d = await r.json();
  if (!r.ok) return alert(d.error);

  show(`<h2>Đơn hàng ${esc(d.id)}</h2>
    <p>${esc(d.productName)} · <b>${money(d.amount)}</b></p>
    ${d.payment.qr ? `<img class="qr" src="${d.payment.qr}" alt="QR thanh toán">` : '<div class="notice">Shop chưa cấu hình tài khoản ngân hàng.</div>'}
    <div class="notice">
      Ngân hàng: <b>${esc(d.payment.bank)}</b><br>
      Số tài khoản: <b>${esc(d.payment.account)}</b><br>
      Chủ tài khoản: <b>${esc(d.payment.accountName)}</b><br>
      Số tiền: <b>${money(d.amount)}</b><br>
      Nội dung chuyển khoản: <b style="color:#70e5d1">${esc(d.id)}</b>
    </div>
    <p class="stock" id="pay-status">⏳ Đang chờ xác nhận chuyển khoản tự động (tự kiểm tra mỗi 3 giây)...</p>
    <button class="cta" onclick="checkOrder('${d.id}', false)">Kiểm tra ngay</button>`);

  stopPoll();
  pollTimer = setInterval(() => checkOrder(d.id, true), 3000);
}

async function checkOrder(id, silent = false) {
  if (!id) return alert('Vui lòng nhập mã đơn hàng.');
  let r = await fetch('/api/orders/' + encodeURIComponent(id)),
    d = await r.json();
  if (!r.ok) {
    if (!silent) alert(d.error);
    return;
  }
  if (d.status !== 'paid') {
    if (!silent) alert('Hệ thống chưa nhận được tiền. Nếu vừa chuyển khoản, vui lòng đợi 5-10 giây.');
    return;
  }

  stopPoll();
  load(category);
  show(`<h2>Thanh toán thành công ✓</h2>
    <p>Đơn <b>${esc(d.id)}</b> đã được giao tự động.</p>
    ${d.items.map(x => x.download ? `<a class="cta" href="${x.download}">Tải file về máy ↘</a>` : `<div class="notice">${esc(x.value)}</div>`).join('')}`);
}

function lookupOrder() {
  stopPoll();
  show(`<h2>Tra cứu đơn hàng</h2>
    <p>Nhập mã đơn hàng để xem trạng thái và nhận sản phẩm.</p>
    <label>Mã đơn hàng</label>
    <input id="orderCode" placeholder="Ví dụ: AMO...">
    <button class="cta" onclick="checkOrder($('#orderCode').value.trim(), false)">Tra cứu đơn</button>`);
}

$('#year').textContent = new Date().getFullYear();
load();
