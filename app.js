/* Home Kitchen phone app, Phase 1: connect to the household server and show the home screen. */
'use strict';

// ---------- Saved on this phone only ----------
const store = {
  get(k, fallback) { try { const v = localStorage.getItem(k); return v === null ? fallback : JSON.parse(v); } catch { return fallback; } },
  set(k, v) { localStorage.setItem(k, JSON.stringify(v)); },
  del(k) { localStorage.removeItem(k); }
};

const config = () => store.get('config', { serverUrl: '', key: '' });

// ---------- Talking to the Apps Script server ----------
// text/plain avoids the browser's extra "preflight" request, which Apps Script cannot answer.
async function api(action, payload = {}) {
  const { serverUrl, key } = config();
  if (!serverUrl || !key) throw new Error('Not connected yet. Open Settings first.');
  const res = await fetch(serverUrl, {
    method: 'POST',
    headers: { 'Content-Type': 'text/plain;charset=utf-8' },
    body: JSON.stringify({ key, action, ...payload })
  });
  if (!res.ok) throw new Error('Server answered ' + res.status);
  const data = await res.json();
  if (!data.ok) throw new Error(data.error || 'Unknown server error');
  return data.result;
}

// Fetch everything and keep a copy for offline use.
async function refreshData() {
  const all = await api('getAll');
  store.set('cache', { at: new Date().toISOString(), data: all });
  return all;
}
const cached = () => store.get('cache', null);

// ---------- Small helpers ----------
const $view = () => document.getElementById('view');
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

function showNet() {
  const el = document.getElementById('net');
  el.textContent = navigator.onLine ? '' : 'Offline';
}

// ---------- Screens ----------
const FEATURES = [
  { icon: '🥫', name: 'At home', phase: 2 },
  { icon: '🛒', name: 'Shopping list', phase: 3 },
  { icon: '💰', name: 'Money', phase: 3 },
  { icon: '🍲', name: 'Meals', phase: 4 },
  { icon: '📅', name: 'Meal prep', phase: 5 },
  { icon: '🥗', name: 'Health', phase: 7 }
];

function renderHome() {
  const c = cached();
  const name = c?.data?.settings?.householdName || 'Our home';
  const connected = !!config().key;
  $view().innerHTML = `
    <h1>${esc(name)}</h1>
    <p class="muted">${connected ? (c ? 'Last synced ' + new Date(c.at).toLocaleString() : 'Connected.') : 'Welcome! Connect to your household sheet to begin.'}</p>
    ${connected ? '' : '<a href="#setup"><button>Connect</button></a>'}
    ${installHint()}
    <div class="tiles">
      ${FEATURES.map((f) => `
        <div class="tile disabled" aria-disabled="true">
          <span class="icon" aria-hidden="true">${f.icon}</span>
          <span class="name">${esc(f.name)}</span>
          <span class="soon">Coming in phase ${f.phase}</span>
        </div>`).join('')}
    </div>`;
  if (connected && navigator.onLine) refreshData().then(() => { if (location.hash === '#home' || !location.hash) paintSync(); }).catch(() => {});
}

function paintSync() {
  const c = cached();
  const p = $view().querySelector('p.muted');
  if (p && c) p.textContent = 'Last synced ' + new Date(c.at).toLocaleString();
  const h = $view().querySelector('h1');
  if (h && c?.data?.settings?.householdName) h.textContent = c.data.settings.householdName;
}

function renderSetup() {
  const { serverUrl, key } = config();
  const c = cached();
  const settings = c?.data?.settings || {};
  $view().innerHTML = `
    <h1>Settings</h1>
    <div class="card">
      <form id="connect">
        <label for="url">Server address</label>
        <input id="url" type="url" inputmode="url" autocomplete="off" placeholder="https://script.google.com/macros/s/.../exec" value="${esc(serverUrl)}" required>
        <label for="key">Secret key</label>
        <input id="key" type="password" autocomplete="off" value="${esc(key)}" required>
        <button type="submit">Connect</button>
        ${key ? '<button type="button" class="secondary" id="forget">Disconnect this phone</button>' : ''}
      </form>
      <div id="status"></div>
    </div>
    <h2>Household settings</h2>
    <div class="card">
      ${Object.keys(settings).length
        ? `<table class="kv">${Object.entries(settings).map(([k, v]) => `<tr><td>${esc(label(k))}</td><td dir="auto">${esc(v || '-')}</td></tr>`).join('')}</table>
           <p class="muted">To change these for now, edit the Settings tab in the Google Sheet.</p>`
        : '<p class="muted">Connect to see them.</p>'}
    </div>`;

  document.getElementById('connect').addEventListener('submit', async (e) => {
    e.preventDefault();
    const status = document.getElementById('status');
    const btn = e.target.querySelector('button[type=submit]');
    store.set('config', { serverUrl: document.getElementById('url').value.trim(), key: document.getElementById('key').value.trim() });
    btn.disabled = true;
    status.className = 'status'; status.textContent = 'Connecting…';
    try {
      await api('ping');
      await refreshData();
      status.className = 'status ok'; status.textContent = 'Connected! Everything is synced.';
      setTimeout(renderSetup, 900);
    } catch (err) {
      status.className = 'status err'; status.textContent = 'Could not connect: ' + err.message;
    } finally { btn.disabled = false; }
  });
  const forget = document.getElementById('forget');
  if (forget) forget.addEventListener('click', () => { store.del('config'); store.del('cache'); renderSetup(); });
}

function label(k) {
  return ({
    householdName: 'Home name', meatToDairyWaitHours: 'Hours between meat and dairy',
    keepFishAndMeatApart: 'Keep fish and meat apart', shoppingReminderDay: 'Shopping reminder day',
    shoppingReminderTime: 'Shopping reminder time', storeCity: 'Store city', storeChains: 'Stores, in order',
    includeDeals: 'Include special deals', monthlyBudget: 'Monthly budget', currency: 'Currency'
  })[k] || k;
}

// ---------- Install on the phone ----------
let deferredPrompt = null;
window.addEventListener('beforeinstallprompt', (e) => { e.preventDefault(); deferredPrompt = e; route(); });

function installHint() {
  const standalone = matchMedia('(display-mode: standalone)').matches || navigator.standalone;
  if (standalone) return '';
  if (deferredPrompt) return '<div class="banner">Install this app on your phone: <button id="install" class="secondary">Install</button></div>';
  if (/iphone|ipad|ipod/i.test(navigator.userAgent)) return '<div class="banner">To install on iPhone: tap the Share button in Safari, then <b>Add to Home Screen</b>.</div>';
  return '';
}
document.addEventListener('click', async (e) => {
  if (e.target.id === 'install' && deferredPrompt) { deferredPrompt.prompt(); await deferredPrompt.userChoice; deferredPrompt = null; route(); }
});

// ---------- Routing ----------
function route() {
  const page = (location.hash || '#home').slice(1);
  if (page === 'setup') renderSetup(); else renderHome();
  showNet();
}
window.addEventListener('hashchange', route);
window.addEventListener('online', showNet);
window.addEventListener('offline', showNet);
route();

if ('serviceWorker' in navigator) navigator.serviceWorker.register('sw.js').catch(() => {});
