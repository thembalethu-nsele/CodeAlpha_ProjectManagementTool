const API = '/api';

// ---------- Session ----------
function getUser() { return JSON.parse(localStorage.getItem('user') || 'null'); }
function getToken() { return localStorage.getItem('token'); }
function saveSession(data) {
  localStorage.setItem('token', data.token);
  localStorage.setItem('user', JSON.stringify(data.user));
}
function logout() {
  localStorage.removeItem('token');
  localStorage.removeItem('user');
  window.location.href = 'login.html';
}
function requireLogin() {
  if (!getToken()) { window.location.href = 'login.html'; return false; }
  return true;
}

// ---------- Helpers ----------
function esc(s) {
  return String(s ?? '').replace(/[&<>"']/g, (c) =>
    ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c])
  );
}

function timeAgo(date) {
  const s = Math.floor((Date.now() - new Date(date)) / 1000);
  if (s < 60) return 'just now';
  const m = Math.floor(s / 60);
  if (m < 60) return m + ' min ago';
  const h = Math.floor(m / 60);
  if (h < 24) return h + ' h ago';
  const d = Math.floor(h / 24);
  if (d < 7) return d + ' d ago';
  return new Date(date).toLocaleDateString();
}

function showToast(text) {
  const t = document.createElement('div');
  t.className = 'toast';
  t.textContent = text;
  document.body.appendChild(t);
  setTimeout(() => t.remove(), 2200);
}

// Coloured circle with the first letter of a name (the colour comes from the name)
function avatar(name, size = '') {
  const text = String(name || '?');
  let hash = 0;
  for (const ch of text) hash = (hash * 31 + ch.charCodeAt(0)) % 360;
  return `<span class="avatar ${size}" style="background:hsl(${hash}, 60%, 50%)" title="${esc(text)}">${esc(text[0].toUpperCase())}</span>`;
}

async function apiFetch(path, options = {}) {
  const headers = { 'Content-Type': 'application/json' };
  const token = getToken();
  if (token) headers.Authorization = 'Bearer ' + token;

  // Give up after 12 seconds instead of waiting forever
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 12000);
  try {
    const res = await fetch(API + path, { ...options, headers, signal: controller.signal });
    const data = await res.json().catch(() => ({}));
    if (res.status === 401 && token) logout();
    return { ok: res.ok, status: res.status, data };
  } catch (err) {
    const timedOut = err && err.name === 'AbortError';
    return {
      ok: false,
      status: 0,
      data: { message: timedOut ? 'The server did not answer in time. Check that it is running.' : 'Cannot reach the server' },
    };
  } finally {
    clearTimeout(timer);
  }
}

// ---------- Navbar ----------
async function loadBadge() {
  const badge = document.getElementById('nav-badge');
  if (!badge || !getToken()) return;
  const { ok, data } = await apiFetch('/notifications');
  if (!ok) return;
  badge.textContent = data.unread;
  badge.classList.toggle('hidden', data.unread === 0);
}

function renderNav() {
  const el = document.getElementById('nav-links');
  if (!el) return;
  const u = getUser();
  if (u) {
    el.innerHTML = `
      <a href="index.html">Projects</a>
      <a href="notifications.html">Notifications <span class="badge-count hidden" id="nav-badge">0</span></a>
      <span class="nav-user">${esc(u.name)}</span>
      <a href="#" onclick="logout(); return false;">Logout</a>`;
    loadBadge();
    setInterval(loadBadge, 30000);
  } else {
    el.innerHTML = '<a href="login.html">Login</a><a href="register.html">Register</a>';
  }
}

// ---------- Register / Login ----------
async function sendAuth(path, body) {
  const msg = document.getElementById('msg');
  const { ok, data } = await apiFetch('/auth/' + path, { method: 'POST', body: JSON.stringify(body) });
  if (!ok) { msg.textContent = data.message || 'Something went wrong'; return; }
  saveSession(data);
  window.location.href = 'index.html';
}
function register() {
  sendAuth('register', {
    name: document.getElementById('name').value,
    email: document.getElementById('email').value,
    password: document.getElementById('password').value,
  });
}
function login() {
  sendAuth('login', {
    email: document.getElementById('email').value,
    password: document.getElementById('password').value,
  });
}

// Pressing Enter in a form field clicks the main button
document.addEventListener('keydown', (e) => {
  if (e.key === 'Enter' && e.target.tagName === 'INPUT') {
    const btn = document.querySelector('[data-enter]');
    if (btn) btn.click();
  }
});

renderNav();
