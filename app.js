/* Home Kitchen phone app. Phase 2: everything is added and changed from the app. */
'use strict';

// ===================== Saved on this phone =====================
const store = {
  get(k, fallback) { try { const v = localStorage.getItem(k); return v === null ? fallback : JSON.parse(v); } catch { return fallback; } },
  set(k, v) { localStorage.setItem(k, JSON.stringify(v)); },
  del(k) { localStorage.removeItem(k); }
};
const config = () => store.get('config', { serverUrl: '', key: '' });

// ===================== Server =====================
// text/plain avoids the browser's "preflight" request, which Apps Script cannot answer.
async function api(action, payload = {}) {
  const { serverUrl, key } = config();
  if (!serverUrl || !key) throw new Error('Not connected yet. Open Settings first.');
  if (!navigator.onLine) throw new Error('You are offline. Changes need an internet connection.');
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

// Local copy of all data, used to draw screens instantly and offline.
const db = () => store.get('cache', { at: null, data: {} }).data;
function saveDb(data) { store.set('cache', { at: new Date().toISOString(), data }); }
async function refreshData() { const all = await api('getAll'); saveDb(all); return all; }

// Add / update / remove a row on the server, then patch the local copy (no full reload).
async function mutate(action, table, { id, data } = {}) {
  const result = await api(action, { table, id, data });
  const d = db(); d[table] = d[table] || [];
  if (action === 'add') d[table].push(result);
  if (action === 'update') d[table] = d[table].map((r) => (r.id === id ? result : r));
  if (action === 'remove') d[table] = d[table].filter((r) => r.id !== id);
  saveDb(d);
  return result;
}

// ===================== Helpers =====================
const $view = () => document.getElementById('view');
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const byId = (table, id) => (db()[table] || []).find((r) => r.id === id);
const todayStr = () => new Date().toISOString().slice(0, 10);
const daysUntil = (dateStr) => Math.round((new Date(dateStr + 'T00:00:00') - new Date(todayStr() + 'T00:00:00')) / 86400000);
const fmtQty = (n) => (n === null || n === undefined ? '' : Number.isInteger(n) ? String(n) : String(Math.round(n * 100) / 100));

let toastTimer;
function toast(msg, isError) {
  let el = document.getElementById('toast');
  if (!el) { el = document.createElement('div'); el.id = 'toast'; document.body.appendChild(el); }
  el.textContent = msg; el.className = 'toast show' + (isError ? ' err' : '');
  clearTimeout(toastTimer); toastTimer = setTimeout(() => { el.className = 'toast'; }, isError ? 4500 : 2200);
}

function showNet() { document.getElementById('net').textContent = navigator.onLine ? '' : 'Offline'; }

const KOSHER = { meat: 'Meat', dairy: 'Dairy', parve: 'Parve' };
const kosherBadge = (p) => p ? `<span class="badge ${esc(p.kosherType)}">${esc(KOSHER[p.kosherType] || '?')}${p.isFish ? ' · fish' : ''}</span>` : '';
const LOCATIONS = ['Fridge', 'Freezer', 'Pantry', 'Other'];
const UNITS = ['unit', 'pack', 'kg', 'g', 'liter', 'ml', 'can', 'bottle', 'jar', 'bag'];
const FOOD_GROUPS = ['Vegetables', 'Fruit', 'Meat and chicken', 'Fish', 'Dairy and eggs', 'Grains and bread', 'Legumes', 'Snacks and sweets', 'Drinks', 'Spices and sauces', 'Other'];
const options = (list, selected) => list.map((o) => `<option value="${esc(o)}"${o === selected ? ' selected' : ''}>${esc(o)}</option>`).join('');

// Run a button action with a busy state and friendly errors.
async function busy(btn, fn) {
  if (btn) btn.disabled = true;
  try { return await fn(); } catch (err) { toast(err.message, true); return undefined; } finally { if (btn) btn.disabled = false; }
}

// ===================== Home =====================
const FEATURES = [
  { icon: '🥫', name: 'At home', href: '#pantry' },
  { icon: '🏷️', name: 'Products', href: '#products' },
  { icon: '🛒', name: 'Shopping list', phase: 3 },
  { icon: '💰', name: 'Money', phase: 3 },
  { icon: '🍲', name: 'Meals', phase: 4 },
  { icon: '📅', name: 'Meal prep', phase: 5 },
  { icon: '🥗', name: 'Health', phase: 7 }
];

function renderHome() {
  const c = store.get('cache', null);
  const d = db();
  const name = d.settings?.householdName || 'Our home';
  const connected = !!config().key;
  const inv = d.Inventory || [];
  const expiring = inv.filter((i) => i.expiryDate && daysUntil(i.expiryDate) <= 3).length;
  const low = inv.filter((i) => i.quantity === 0 || (i.lowStockAt !== null && i.lowStockAt !== undefined && i.quantity <= i.lowStockAt)).length;
  $view().innerHTML = `
    <h1>${esc(name)}</h1>
    <p class="muted" id="synced">${connected ? (c?.at ? 'Last synced ' + new Date(c.at).toLocaleString() : 'Connected.') : 'Welcome! Connect to your household sheet to begin.'}</p>
    ${connected ? '' : '<a href="#setup" class="btn">Connect</a>'}
    ${installHint()}
    ${connected && (expiring || low) ? `<a href="#pantry" class="banner link">${expiring ? `⏰ ${expiring} item${expiring > 1 ? 's' : ''} expiring within 3 days. ` : ''}${low ? `📉 ${low} item${low > 1 ? 's' : ''} running low.` : ''}</a>` : ''}
    <div class="tiles">
      ${FEATURES.map((f) => f.href && connected
        ? `<a class="tile" href="${f.href}"><span class="icon" aria-hidden="true">${f.icon}</span><span class="name">${esc(f.name)}</span><span class="soon">${f.href === '#pantry' ? inv.length + ' items' : (d.Products || []).length + ' products'}</span></a>`
        : `<div class="tile disabled" aria-disabled="true"><span class="icon" aria-hidden="true">${f.icon}</span><span class="name">${esc(f.name)}</span><span class="soon">${f.phase ? 'Coming in phase ' + f.phase : 'Connect first'}</span></div>`).join('')}
    </div>`;
  if (connected && navigator.onLine) refreshData().then(() => { if (currentPage() === 'home') renderHome(); }).catch(() => {});
}

// ===================== At home (inventory) =====================
let pantryFilter = { q: '', loc: 'All' };

function renderPantry() {
  const d = db();
  const q = pantryFilter.q.trim().toLowerCase();
  const items = (d.Inventory || [])
    .map((i) => ({ ...i, p: byId('Products', i.productId) }))
    .filter((i) => i.p && (!q || i.p.name.toLowerCase().includes(q)))
    .filter((i) => pantryFilter.loc === 'All' || (i.location || 'Other') === pantryFilter.loc)
    .sort((a, b) => (a.expiryDate || '9999').localeCompare(b.expiryDate || '9999') || a.p.name.localeCompare(b.p.name));
  const groups = LOCATIONS.map((loc) => ({ loc, items: items.filter((i) => (LOCATIONS.includes(i.location) ? i.location : 'Other') === loc) })).filter((g) => g.items.length);

  $view().innerHTML = `
    <div class="row-between"><h1>At home</h1><a href="#pantry/new" class="btn small">+ Add</a></div>
    <input id="q" type="search" placeholder="Search what we have" value="${esc(pantryFilter.q)}" dir="auto">
    <div class="chips">${['All', ...LOCATIONS].map((l) => `<button class="chip${pantryFilter.loc === l ? ' on' : ''}" data-loc="${l}">${l}</button>`).join('')}</div>
    ${groups.length ? groups.map((g) => `
      <h2>${esc(g.loc)}</h2>
      <div class="list">${g.items.map(itemRow).join('')}</div>`).join('')
      : `<div class="empty">${(d.Inventory || []).length ? 'Nothing matches.' : 'Nothing here yet. Tap <b>+ Add</b> to add what you have at home.'}</div>`}
    <p class="muted center"><a href="#products">Manage products</a></p>`;

  const qEl = document.getElementById('q');
  qEl.addEventListener('input', () => { pantryFilter.q = qEl.value; const pos = qEl.selectionStart; renderPantry(); const n = document.getElementById('q'); n.focus(); n.setSelectionRange(pos, pos); });
  $view().querySelectorAll('[data-loc]').forEach((b) => b.addEventListener('click', () => { pantryFilter.loc = b.dataset.loc; renderPantry(); }));
  $view().querySelectorAll('[data-step]').forEach((b) => b.addEventListener('click', (e) => { e.preventDefault(); stepQty(b.dataset.id, Number(b.dataset.step)); }));
}

function itemRow(i) {
  let exp = '';
  if (i.expiryDate) {
    const n = daysUntil(i.expiryDate);
    exp = n < 0 ? `<span class="tag bad">Expired</span>` : n <= 3 ? `<span class="tag warn">${n === 0 ? 'Today' : n + 'd left'}</span>` : `<span class="tag">${esc(i.expiryDate.slice(5).split('-').reverse().join('/'))}</span>`;
  }
  const low = i.quantity === 0 ? '<span class="tag bad">Used up</span>' : i.lowStockAt !== null && i.lowStockAt !== undefined && i.quantity <= i.lowStockAt ? '<span class="tag warn">Low</span>' : '';
  return `
    <a class="item" href="#pantry/${esc(i.id)}">
      <div class="item-main">
        <div class="item-name" dir="auto">${esc(i.p.name)}</div>
        <div class="item-meta">${kosherBadge(i.p)} ${exp} ${low}</div>
      </div>
      <div class="stepper">
        <button class="step" data-id="${esc(i.id)}" data-step="-1" aria-label="One less">−</button>
        <span class="qty" id="qty-${esc(i.id)}">${fmtQty(i.quantity)} <small>${esc(i.unit || '')}</small></span>
        <button class="step" data-id="${esc(i.id)}" data-step="1" aria-label="One more">+</button>
      </div>
    </a>`;
}

// Quick − / + : update the screen at once, send to the server after a short pause.
const pendingSteps = {};
function stepQty(id, delta) {
  const d = db(); const item = (d.Inventory || []).find((r) => r.id === id); if (!item) return;
  item.quantity = Math.max(0, (item.quantity || 0) + delta);
  saveDb(d);
  const el = document.getElementById('qty-' + id);
  if (el) el.innerHTML = `${fmtQty(item.quantity)} <small>${esc(item.unit || '')}</small>`;
  clearTimeout(pendingSteps[id]);
  pendingSteps[id] = setTimeout(async () => {
    try {
      await mutate('update', 'Inventory', { id, data: { quantity: item.quantity } });
      if (item.quantity === 0) toast(`${byId('Products', item.productId)?.name || 'Item'} is used up. Delete it or keep it at 0.`);
    } catch (err) { toast('Not saved: ' + err.message, true); refreshData().then(route).catch(() => {}); }
  }, 700);
}

function renderPantryForm(id) {
  const d = db();
  const item = id ? (d.Inventory || []).find((r) => r.id === id) : null;
  if (id && !item) { location.hash = '#pantry'; return; }
  const p = item ? byId('Products', item.productId) : null;
  const products = [...(d.Products || [])].sort((a, b) => a.name.localeCompare(b.name));
  $view().innerHTML = `
    <a href="#pantry" class="back">‹ At home</a>
    <h1>${item ? 'Edit item' : 'Add to home'}</h1>
    <form id="f" class="card">
      <label for="prod">Product</label>
      ${item ? `<div class="readonly" dir="auto">${esc(p?.name)} ${kosherBadge(p)}</div>` : `
        <input id="prod" list="prodlist" placeholder="Start typing, e.g. Milk" autocomplete="off" dir="auto" required>
        <datalist id="prodlist">${products.map((x) => `<option value="${esc(x.name)}"></option>`).join('')}</datalist>
        <p class="hint" id="prodhint">Pick a product, or type a new name to create it.</p>
        <div id="newprod" hidden>${productFields({})}</div>`}
      <div class="grid2">
        <div><label for="qty">Quantity</label><input id="qty" type="number" inputmode="decimal" min="0" step="any" value="${esc(item ? fmtQty(item.quantity) : '1')}" required></div>
        <div><label for="unit">Unit</label><select id="unit">${options(UNITS, item?.unit || p?.unit || 'unit')}</select></div>
      </div>
      <label for="loc">Where</label>
      <select id="loc">${options(LOCATIONS, item?.location || 'Pantry')}</select>
      <div class="grid2">
        <div><label for="exp">Expiry date</label><input id="exp" type="date" value="${esc(item?.expiryDate || '')}"></div>
        <div><label for="low">Low when at or below</label><input id="low" type="number" inputmode="decimal" min="0" step="any" placeholder="optional" value="${esc(item?.lowStockAt ?? '')}"></div>
      </div>
      <button type="submit">${item ? 'Save' : 'Add'}</button>
      ${item ? `<button type="button" class="danger" id="del">Delete from home</button>
                <a class="btn secondary" href="#products/${esc(p?.id)}">Edit product details</a>` : ''}
    </form>`;

  const findProduct = (name) => products.find((x) => x.name.trim().toLowerCase() === name.trim().toLowerCase());
  if (!item) {
    const prodEl = document.getElementById('prod');
    const sync = () => {
      const match = findProduct(prodEl.value);
      const isNew = prodEl.value.trim() && !match;
      document.getElementById('newprod').hidden = !isNew;
      document.getElementById('prodhint').innerHTML = match ? `Found: ${kosherBadge(match)}` : isNew ? 'New product. Fill in its kosher type below.' : 'Pick a product, or type a new name to create it.';
      if (match?.unit) document.getElementById('unit').value = match.unit;
    };
    prodEl.addEventListener('input', sync);
    wireProductFields($view());
  }

  document.getElementById('f').addEventListener('submit', (e) => {
    e.preventDefault();
    busy(e.target.querySelector('button[type=submit]'), async () => {
      const lowVal = document.getElementById('low').value;
      const data = {
        quantity: document.getElementById('qty').value,
        unit: document.getElementById('unit').value,
        location: document.getElementById('loc').value,
        expiryDate: document.getElementById('exp').value,
        lowStockAt: lowVal === '' ? '' : lowVal
      };
      if (item) {
        await mutate('update', 'Inventory', { id: item.id, data });
        toast('Saved');
      } else {
        const name = document.getElementById('prod').value.trim();
        let prod = findProduct(name);
        if (!prod) prod = await mutate('add', 'Products', { data: { ...readProductFields($view()), name, unit: data.unit } });
        await mutate('add', 'Inventory', { data: { ...data, productId: prod.id } });
        toast(`Added ${prod.name}`);
      }
      location.hash = '#pantry';
    });
  });
  const del = document.getElementById('del');
  if (del) del.addEventListener('click', () => {
    if (!confirmTwice(del, 'Tap again to delete')) return;
    busy(del, async () => { await mutate('remove', 'Inventory', { id: item.id }); toast('Deleted'); location.hash = '#pantry'; });
  });
}

// Two-tap delete instead of a pop-up dialog.
function confirmTwice(btn, msg) {
  if (btn.dataset.armed) return true;
  btn.dataset.armed = '1'; const old = btn.textContent; btn.textContent = msg;
  setTimeout(() => { delete btn.dataset.armed; btn.textContent = old; }, 3000);
  return false;
}

// ===================== Products =====================
let productQuery = '';

function renderProducts() {
  const d = db();
  const q = productQuery.trim().toLowerCase();
  const list = [...(d.Products || [])].filter((p) => !q || p.name.toLowerCase().includes(q)).sort((a, b) => a.name.localeCompare(b.name));
  $view().innerHTML = `
    <div class="row-between"><h1>Products</h1><a href="#products/new" class="btn small">+ New</a></div>
    <p class="muted">Everything you buy, with its kosher type. Set it once and the whole app uses it.</p>
    <input id="q" type="search" placeholder="Search products" value="${esc(productQuery)}" dir="auto">
    <div class="list">${list.map((p) => `
      <a class="item" href="#products/${esc(p.id)}">
        <div class="item-main">
          <div class="item-name" dir="auto">${esc(p.name)}</div>
          <div class="item-meta">${kosherBadge(p)} <span class="tag">${esc(p.priority === 'optional' ? 'Optional' : 'Essential')}</span> ${p.foodGroup ? `<span class="tag">${esc(p.foodGroup)}</span>` : ''} ${p.needsKosherCheck ? '<span class="tag warn">Check kosher</span>' : ''}</div>
        </div><span class="chev">›</span>
      </a>`).join('') || `<div class="empty">${(d.Products || []).length ? 'Nothing matches.' : 'No products yet. Add one here, or straight from <a href="#pantry/new">At home</a>.'}</div>`}
    </div>`;
  const qEl = document.getElementById('q');
  qEl.addEventListener('input', () => { productQuery = qEl.value; const pos = qEl.selectionStart; renderProducts(); const n = document.getElementById('q'); n.focus(); n.setSelectionRange(pos, pos); });
}

// The kosher and category fields, shared by the product form and "add new product" inside At home.
function productFields(p) {
  const kt = p.kosherType || '';
  return `
    <fieldset class="kosher">
      <legend>Kosher type</legend>
      ${['meat', 'dairy', 'parve'].map((k) => `<label class="radio ${k}"><input type="radio" name="kt" value="${k}"${kt === k ? ' checked' : ''}> ${KOSHER[k]}</label>`).join('')}
    </fieldset>
    <label class="check" id="certrow"><input type="checkbox" id="cert"${p.kosherCertified || !p.id ? ' checked' : ''}> Has a kosher certification (hechsher)</label>
    <p class="hint warn" id="certwarn" hidden>Meat must have a kosher certification. It can't be saved without one.</p>
    <label class="check"><input type="checkbox" id="fish"${p.isFish ? ' checked' : ''}> This is fish (parve, never mixed with meat)</label>
    <label for="prio">Essential or optional?</label>
    <select id="prio">${[['essential', 'Essential (we always need it)'], ['optional', 'Optional (treats, extras)']].map(([v, t]) => `<option value="${v}"${(p.priority || 'essential') === v ? ' selected' : ''}>${t}</option>`).join('')}</select>
    <label for="group">Food group</label>
    <select id="group"><option value="">Choose…</option>${options(FOOD_GROUPS, p.foodGroup)}</select>`;
}

function wireProductFields(root) {
  const fish = root.querySelector('#fish');
  const sync = () => {
    const kt = root.querySelector('input[name=kt]:checked')?.value;
    if (fish.checked) { const parve = root.querySelector('input[name=kt][value=parve]'); parve.checked = true; }
    root.querySelectorAll('input[name=kt]').forEach((r) => { r.disabled = fish.checked && r.value !== 'parve'; });
    root.querySelector('#certwarn').hidden = !(kt === 'meat' && !root.querySelector('#cert').checked);
    if (fish.checked && root.querySelector('#group').value === '') root.querySelector('#group').value = 'Fish';
  };
  root.querySelectorAll('input[name=kt], #cert, #fish').forEach((el) => el.addEventListener('change', sync));
  sync();
}

function readProductFields(root) {
  const kt = root.querySelector('input[name=kt]:checked')?.value;
  if (!kt) throw new Error('Choose the kosher type: meat, dairy or parve.');
  const cert = root.querySelector('#cert').checked;
  if (kt === 'meat' && !cert) throw new Error('Meat must have a kosher certification.');
  return { kosherType: kt, kosherCertified: cert, isFish: root.querySelector('#fish').checked, priority: root.querySelector('#prio').value, foodGroup: root.querySelector('#group').value, needsKosherCheck: false };
}

function renderProductForm(id) {
  const p = id ? byId('Products', id) : null;
  if (id && !p) { location.hash = '#products'; return; }
  const usedAtHome = p ? (db().Inventory || []).filter((i) => i.productId === p.id).length : 0;
  $view().innerHTML = `
    <a href="#products" class="back">‹ Products</a>
    <h1>${p ? 'Edit product' : 'New product'}</h1>
    <form id="f" class="card">
      <label for="name">Name</label>
      <input id="name" value="${esc(p?.name || '')}" placeholder="e.g. חלב 3% or Chicken breast" dir="auto" required>
      ${productFields(p || {})}
      <div class="grid2">
        <div><label for="unit">Usual unit</label><select id="unit">${options(UNITS, p?.unit || 'unit')}</select></div>
        <div><label for="barcode">Barcode</label><input id="barcode" inputmode="numeric" placeholder="optional" value="${esc(p?.barcode || '')}"></div>
      </div>
      <button type="submit">${p ? 'Save' : 'Create product'}</button>
      ${p ? `<button type="button" class="danger" id="del">Delete product</button>${usedAtHome ? '<p class="hint">It is in At home right now, so remove it there before deleting.</p>' : ''}` : ''}
    </form>`;
  wireProductFields($view());
  document.getElementById('f').addEventListener('submit', (e) => {
    e.preventDefault();
    busy(e.target.querySelector('button[type=submit]'), async () => {
      const name = document.getElementById('name').value.trim();
      const dup = (db().Products || []).find((x) => x.name.trim().toLowerCase() === name.toLowerCase() && x.id !== p?.id);
      if (dup) throw new Error('A product with this name already exists.');
      const data = { ...readProductFields($view()), name, unit: document.getElementById('unit').value, barcode: document.getElementById('barcode').value.trim() };
      if (p) await mutate('update', 'Products', { id: p.id, data }); else await mutate('add', 'Products', { data });
      toast('Saved'); history.length > 1 ? history.back() : (location.hash = '#products');
    });
  });
  const del = document.getElementById('del');
  if (del) del.addEventListener('click', () => {
    if (!confirmTwice(del, 'Tap again to delete')) return;
    busy(del, async () => { await mutate('remove', 'Products', { id: p.id }); toast('Deleted'); location.hash = '#products'; });
  });
}

// ===================== Settings =====================
const SETTING_FIELDS = [
  { k: 'householdName', label: 'Home name', type: 'text' },
  { k: 'meatToDairyWaitHours', label: 'Hours between meat and dairy', type: 'number' },
  { k: 'keepFishAndMeatApart', label: 'Keep fish and meat apart', type: 'bool' },
  { k: 'shoppingReminderDay', label: 'Shopping reminder day', type: 'select', options: ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'] },
  { k: 'shoppingReminderTime', label: 'Shopping reminder time', type: 'time' },
  { k: 'storeCity', label: 'Store city', type: 'text' },
  { k: 'storeChains', label: 'Stores, in order (comma between)', type: 'text' },
  { k: 'includeDeals', label: 'Include special deals', type: 'bool' },
  { k: 'monthlyBudget', label: 'Monthly grocery budget (₪, optional)', type: 'number' }
];

function renderSetup() {
  const { serverUrl, key } = config();
  const s = db().settings || {};
  const connected = !!key && Object.keys(s).length > 0;
  $view().innerHTML = `
    <h1>Settings</h1>
    ${connected ? `
    <h2>Household</h2>
    <form id="sf" class="card">
      ${SETTING_FIELDS.map((f) => settingInput(f, s[f.k] ?? '')).join('')}
      <button type="submit">Save settings</button>
    </form>` : ''}
    <h2>Connection</h2>
    <div class="card">
      <form id="connect">
        <label for="url">Server address</label>
        <input id="url" type="url" inputmode="url" autocomplete="off" placeholder="https://script.google.com/macros/s/.../exec" value="${esc(serverUrl)}" required>
        <label for="key">Secret key</label>
        <input id="key" type="password" autocomplete="off" value="${esc(key)}" required>
        <button type="submit">${connected ? 'Reconnect' : 'Connect'}</button>
        ${key ? '<button type="button" class="secondary" id="forget">Disconnect this phone</button>' : ''}
      </form>
      <div id="status"></div>
    </div>`;

  const sf = document.getElementById('sf');
  if (sf) sf.addEventListener('submit', (e) => {
    e.preventDefault();
    busy(sf.querySelector('button[type=submit]'), async () => {
      let changed = 0, latest = null;
      for (const f of SETTING_FIELDS) {
        const el = document.getElementById('set-' + f.k);
        const val = f.type === 'bool' ? String(el.checked) : el.value.trim();
        if (val !== String(s[f.k] ?? '')) { latest = await api('setSetting', { name: f.k, value: val }); changed++; }
      }
      if (latest) { const d = db(); d.settings = latest; saveDb(d); }
      toast(changed ? 'Settings saved' : 'Nothing changed');
    });
  });

  document.getElementById('connect').addEventListener('submit', async (e) => {
    e.preventDefault();
    const status = document.getElementById('status');
    const btn = e.target.querySelector('button[type=submit]');
    store.set('config', { serverUrl: document.getElementById('url').value.trim(), key: document.getElementById('key').value.trim() });
    btn.disabled = true;
    status.className = 'status'; status.textContent = 'Connecting…';
    try {
      await api('ping'); await refreshData();
      status.className = 'status ok'; status.textContent = 'Connected! Everything is synced.';
      setTimeout(renderSetup, 900);
    } catch (err) {
      status.className = 'status err'; status.textContent = 'Could not connect: ' + err.message;
    } finally { btn.disabled = false; }
  });
  const forget = document.getElementById('forget');
  if (forget) forget.addEventListener('click', () => { if (!confirmTwice(forget, 'Tap again to disconnect')) return; store.del('config'); store.del('cache'); renderSetup(); });
}

function settingInput(f, v) {
  const id = 'set-' + f.k;
  if (f.type === 'bool') return `<label class="check"><input type="checkbox" id="${id}"${v === 'true' ? ' checked' : ''}> ${esc(f.label)}</label>`;
  if (f.type === 'select') return `<label for="${id}">${esc(f.label)}</label><select id="${id}">${options(f.options, v)}</select>`;
  const extra = f.type === 'number' ? ' inputmode="decimal" min="0" step="any"' : '';
  return `<label for="${id}">${esc(f.label)}</label><input id="${id}" type="${f.type}" value="${esc(v)}"${extra} dir="auto">`;
}

// ===================== Install on the phone =====================
let deferredPrompt = null;
window.addEventListener('beforeinstallprompt', (e) => { e.preventDefault(); deferredPrompt = e; if (currentPage() === 'home') renderHome(); });
function installHint() {
  const standalone = matchMedia('(display-mode: standalone)').matches || navigator.standalone;
  if (standalone) return '';
  if (deferredPrompt) return '<div class="banner">Install this app on your phone: <button id="install" class="secondary">Install</button></div>';
  if (/iphone|ipad|ipod/i.test(navigator.userAgent)) return '<div class="banner">To install on iPhone: tap the Share button in Safari, then <b>Add to Home Screen</b>.</div>';
  return '';
}
document.addEventListener('click', async (e) => {
  if (e.target.id === 'install' && deferredPrompt) { deferredPrompt.prompt(); await deferredPrompt.userChoice; deferredPrompt = null; renderHome(); }
});

// ===================== Routing =====================
const currentPage = () => (location.hash || '#home').slice(1).split('/')[0];
function route() {
  const [page, sub] = (location.hash || '#home').slice(1).split('/');
  const needsConnection = ['pantry', 'products'].includes(page);
  if (needsConnection && !config().key) { location.hash = '#setup'; return; }
  if (page === 'setup') renderSetup();
  else if (page === 'pantry') sub ? renderPantryForm(sub === 'new' ? null : sub) : renderPantry();
  else if (page === 'products') sub ? renderProductForm(sub === 'new' ? null : sub) : renderProducts();
  else renderHome();
  showNet();
  window.scrollTo(0, 0);
}
window.addEventListener('hashchange', route);
window.addEventListener('online', showNet);
window.addEventListener('offline', showNet);
route();

if ('serviceWorker' in navigator) navigator.serviceWorker.register('sw.js').catch(() => {});
