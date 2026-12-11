let token = localStorage.getItem('amora_admin') || '';
const $ = s => document.querySelector(s),
  esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c])),
  money = n => new Intl.NumberFormat('vi-VN').format(n) + 'đ';

async function api(url, opt = {}) {
  let r = await fetch(url, { ...opt, headers: { ...(opt.headers || {}), Authorization: 'Bearer ' + token } });
  let d = await r.json().catch(() => ({}));
  if (!r.ok) throw Error(d.error || 'Lỗi máy chủ');
  return d;
}

async function login() {
  try {
    let r = await fetch('/api/admin/login', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ username: $('#username').value, password: $('#password').value })
    });
    let d = await r.json();
    if (!r.ok) throw Error(d.error);
    token = d.token;
    localStorage.setItem('amora_admin', token);
    init();
  } catch (e) {
    $('#msg').textContent = e.message;
  }
}

function logout() {
  localStorage.removeItem('amora_admin');
  token = '';
  $('#panel').hidden = true;
  $('#login').hidden = false;
}

async function init() {
  try {
    await api('/api/admin/summary');
    $('#login').hidden = true;
    $('#panel').hidden = false;
    tab('dashboard');
  } catch {
    logout();
  }
}

async function tab(name) {
  let c = $('#content');
  try {
    if (name === 'dashboard') {
      let d = await api('/api/admin/summary');
      c.innerHTML = `<div class="box"><h2>Tổng quan</h2><p>Sản phẩm: <b>${d.products}</b> &nbsp;|&nbsp; Đơn chờ: <b>${d.pending}</b> &nbsp;|&nbsp; Đơn đã thanh toán: <b>${d.paid}</b> &nbsp;|&nbsp; Doanh thu: <b>${money(d.revenue)}</b></p></div>`;
    }
    if (name === 'products') {
      let a = await api('/api/admin/products');
      c.innerHTML = `<div class="box"><h2>Thêm sản phẩm</h2>
        <input id="pn" placeholder="Tên sản phẩm">
        <select id="pc"><option value="file">File</option><option value="account">Tài khoản game</option></select>
        <input id="pp" type="number" placeholder="Giá (VNĐ)">
        <textarea id="pd" placeholder="Mô tả"></textarea>
        <button onclick="addProduct()">Thêm sản phẩm</button>
      </div>
      <div class="box"><h2>Danh sách sản phẩm</h2>
        <table><tr><th>Tên</th><th>Loại</th><th>Giá</th><th>Kho</th><th>Trạng thái</th></tr>
        ${a.map(p => `<tr>
          <td>${esc(p.name)}</td>
          <td>${p.category}</td>
          <td>${money(p.price)}</td>
          <td>${p.stock}</td>
          <td><button onclick="toggleProduct(${p.id},${p.active})">${p.active ? 'Đang hiện (Bấm để ẩn)' : 'Đang ẩn (Bấm để hiện)'}</button></td>
        </tr>`).join('')}
        </table>
      </div>`;
    }
    if (name === 'stock') {
      let a = await api('/api/admin/products');
      c.innerHTML = `<div class="box"><h2>Nạp kho</h2><p>Chọn sản phẩm rồi thêm file hoặc thông tin tài khoản tương ứng.</p>
        <select id="sp">${a.map(p => `<option value="${p.id}" data-kind="${p.category}">${esc(p.name)} (${p.category})</option>`).join('')}</select>
        <div id="stockinput"></div>
        <button onclick="addStock()">Thêm vào kho</button>
      </div>`;
      stockForm();
      $('#sp').onchange = stockForm;
    }
    if (name === 'orders') {
      let a = await api('/api/admin/orders');
      c.innerHTML = `<div class="box"><h2>Đơn hàng gần đây</h2>
        <table><tr><th>Mã</th><th>Khách</th><th>Sản phẩm</th><th>Tiền</th><th>Trạng thái</th><th>Hành động</th></tr>
        ${a.map(o => `<tr>
          <td><b>${esc(o.id)}</b></td>
          <td>${esc(o.customer)}</td>
          <td>${esc(o.product_name)}</td>
          <td>${money(o.amount)}</td>
          <td>${o.status === 'paid' ? '<span style="color:#70e5d1">Đã giao</span>' : '<span style="color:#ffb86c">Chờ thanh toán</span>'}</td>
          <td>${o.status === 'pending' ? `<button onclick="approveOrder('${esc(o.id)}')">Duyệt & Giao hàng</button>` : '✓ Hoàn tất'}</td>
        </tr>`).join('')}
        </table>
      </div>`;
    }
    if (name === 'settings') {
      let d = await api('/api/admin/settings');
      c.innerHTML = `<div class="box"><h2>Cấu hình thanh toán</h2>
        <p>Ngân hàng: <b>${esc(d.bank)}</b> · STK: <b>${esc(d.account)}</b> · Chủ TK: <b>${esc(d.accountName)}</b></p>
        <p>Webhook tự động: ${d.webhookConfigured ? 'Đã đặt secret' : 'Chưa đặt secret (Có thể duyệt tay ở tab Đơn hàng)'}</p>
      </div>`;
    }
  } catch (e) {
    c.innerHTML = '<div class="box">' + esc(e.message) + '</div>';
  }
}

function stockForm() {
  let s = $('#sp').selectedOptions[0];
  if (!s) return;
  let kind = s.dataset.kind;
  $('#stockinput').innerHTML = kind === 'file'
    ? '<label>Chọn file (tối đa 50MB)</label><input id="sf" type="file">'
    : '<label>Thông tin tài khoản / mật khẩu / hướng dẫn bàn giao</label><textarea id="sa" placeholder="Nhập thông tin tài khoản"></textarea>';
}

async function addProduct() {
  try {
    await api('/api/admin/products', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ name: $('#pn').value, category: $('#pc').value, price: Number($('#pp').value), description: $('#pd').value })
    });
    alert('Đã thêm sản phẩm');
    tab('products');
  } catch (e) {
    alert(e.message);
  }
}

async function toggleProduct(id, active) {
  try {
    await api('/api/admin/products/' + id, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ active: !active })
    });
    tab('products');
  } catch (e) {
    alert(e.message);
  }
}

async function addStock() {
  try {
    let fd = new FormData();
    fd.append('productId', $('#sp').value);
    let kind = $('#sp').selectedOptions[0].dataset.kind;
    fd.append('kind', kind);
    if (kind === 'file') {
      let f = $('#sf').files[0];
      if (!f) return alert('Chọn file');
      fd.append('file', f);
    } else {
      fd.append('payload', $('#sa').value);
    }
    await api('/api/admin/stock', { method: 'POST', body: fd });
    alert('Đã nạp kho');
    tab('stock');
  } catch (e) {
    alert(e.message);
  }
}

async function approveOrder(id) {
  if (!confirm('Xác nhận bạn đã nhận được tiền cho đơn ' + id + ' và xuất kho giao hàng?')) return;
  try {
    await api('/api/admin/orders/' + encodeURIComponent(id) + '/approve', { method: 'POST' });
    alert('Đã duyệt đơn và giao hàng thành công!');
    tab('orders');
  } catch (e) {
    alert(e.message);
  }
}

if (token) init();
