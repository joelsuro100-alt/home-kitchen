/* ============================================================
   Home Kitchen — phone app
   ============================================================

   ---------- CRASH & ERROR NOTES ----------
   Log every crash here: date, symptom, cause, fix.

   2026-12-24  White screen for connected user after the
               Shopping/Money update; gear unresponsive.
               Cause 1: route() ran mid-file, before the
               money helpers (const money/monthTotal) were
               defined -> TDZ crash in renderHome.
               Fix: route() startup moved to end of file.
               Cause 2: db() returned undefined when the
               phone held old-format cache (no .data), so
               d.settings threw. Fix: db() falls back to {}.
               Safety net added: route() catches errors and
               shows "Something went wrong" + message, and
               logs the crash to localStorage 'crashLog'
               (last 10, with time + page) instead of a
               white screen. Check crashLog when debugging.

   ---------- NOTES FOR MUSE ----------
   - Before pushing any update, test THREE states, not one:
     (1) fresh visitor, (2) connected user with data,
     (3) connected user with OLD-format cache. Fresh-only
     testing missed both 2026-12-24 crashes.
   - route() must stay at the very END of this file; helpers
     defined with const/let below it are not hoisted.
   - db() and config() must always return objects, never
     undefined, whatever is in localStorage.
   - Dates from the sheet may not be strings: always
     String(...).slice(0,10) before string methods.
   - Every push: bump ?v=N in index.html AND the CACHE
     name in sw.js, or phones keep the cached old files.
   - Joel's data/connection live in localStorage + the
     Google Sheet; never clear them to "fix" a crash.
   - Receipt import (v9, 2026-12-27): receipt.js holds the
     parser (pure functions, testable in node). pdf.min.mjs and
     pdf.worker.min.mjs are pdf.js 6.5.438 (legacy build,
     Apache-2.0): don't edit them; they load only on #receipt.
     Saving uses the server 'checkout' action, which needs
     Code.gs with SCHEMA_VERSION 4 (receiptNames column).
   - v11: server reports serverVersion (= SCHEMA_VERSION) in
     ping/getAll; app warns when it's below SERVER_NEEDED, since
     Code.gs is updated by hand and can lag (2026-12-27 crash:
     "Product not found: undefined" = old Code.gs, no newProduct).
   - Receipt OCR (v10): Shufersal's digital receipt PDF is a
     single picture (jsPDF), no text. readReceiptLines() then
     renders it with pdf.js and runs Tesseract.js 7.0.0
     (tesseract.min.js, worker.min.js, tesseract-core-*-lstm
     .wasm.js, heb/eng.traineddata.gz best_int, Apache-2.0).
     Don't edit those files. Parser fixes OCR slips with
     weight x price = total arithmetic (receipt.js fixCents).
   - Repo: github.com/joelsuro100-alt/home-kitchen
     Live: joelsuro100-alt.github.io/home-kitchen
   ============================================================ */
'use strict';

// ===================== Saved on this phone =====================
const store = {
  get(k, fallback) { try { const v = localStorage.getItem(k); return v === null ? fallback : JSON.parse(v); } catch { return fallback; } },
  set(k, v) { localStorage.setItem(k, JSON.stringify(v)); },
  del(k) { localStorage.removeItem(k); }
};
const config = () => store.get('config', { serverUrl: '', key: '' }) || { serverUrl: '', key: '' };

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
const db = () => store.get('cache', { at: null, data: {} })?.data || {};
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
const daysUntil = (dateStr) => Math.round((new Date(String(dateStr).slice(0, 10) + 'T00:00:00') - new Date(todayStr() + 'T00:00:00')) / 86400000);
const fmtQty = (n) => (n === null || n === undefined ? '' : Number.isInteger(n) ? String(n) : String(Math.round(n * 100) / 100));

let toastTimer;
function toast(msg, isError) {
  let el = document.getElementById('toast');
  if (!el) { el = document.createElement('div'); el.id = 'toast'; document.body.appendChild(el); }
  el.textContent = msg; el.className = 'toast show' + (isError ? ' err' : '');
  clearTimeout(toastTimer); toastTimer = setTimeout(() => { el.className = 'toast'; }, isError ? Math.max(4500, msg.length * 70) : 2200);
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
  { icon: '🛒', name: 'Shopping list', href: '#shop' },
  { icon: '💰', name: 'Money', href: '#money' },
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
    ${connected && c?.at && (d.serverVersion || 0) < SERVER_NEEDED ? '<div class="banner">⚙ The server code in your Google Sheet needs updating. Paste the new Code.gs in Apps Script and deploy a new version (see SETUP.md).</div>' : ''}
    ${connected && (expiring || low) ? `<a href="#pantry" class="banner link">${expiring ? `⏰ ${expiring} item${expiring > 1 ? 's' : ''} expiring within 3 days. ` : ''}${low ? `📉 ${low} item${low > 1 ? 's' : ''} running low.` : ''}</a>` : ''}
    <div class="tiles">
      ${FEATURES.map((f) => f.href && connected
        ? `<a class="tile" href="${f.href}"><span class="icon" aria-hidden="true">${f.icon}</span><span class="name">${esc(f.name)}</span><span class="soon">${tileInfo(f.href, d)}</span></a>`
        : `<div class="tile disabled" aria-disabled="true"><span class="icon" aria-hidden="true">${f.icon}</span><span class="name">${esc(f.name)}</span><span class="soon">${f.phase ? 'Coming in phase ' + f.phase : 'Connect first'}</span></div>`).join('')}
    </div>`;
  if (connected && navigator.onLine) refreshData().then(() => { if (currentPage() === 'home') renderHome(); }).catch(() => {});
}

function tileInfo(href, d) {
  if (href === '#pantry') return (d.Inventory || []).length + ' items';
  if (href === '#products') return (d.Products || []).length + ' products';
  if (href === '#shop') { const n = (d.ShoppingList || []).length; return n ? n + ' to buy' : 'List is empty'; }
  if (href === '#money') return money(monthTotal(d, monthKey(new Date()))) + ' this month';
  return '';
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
    .sort((a, b) => String(a.expiryDate || '9999').localeCompare(String(b.expiryDate || '9999')) || a.p.name.localeCompare(b.p.name));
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
      ${item ? `<button type="button" class="secondary" id="toList">Add to shopping list</button>
                <button type="button" class="danger" id="del">Delete from home</button>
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
  const toList = document.getElementById('toList');
  if (toList) toList.addEventListener('click', () => busy(toList, async () => {
    await addToList(item.productId, 1, item.unit, 'manual'); toast(`${p?.name} added to the shopping list`);
  }));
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
  try { routeInner(); } catch (err) {
    try { const log = store.get('crashLog', []); log.push({ at: new Date().toISOString(), page: location.hash, message: err.message }); store.set('crashLog', log.slice(-10)); } catch {}
    $view().innerHTML = '<h1>Something went wrong</h1><p class="muted">' + esc(err.message) + '</p><a href="#setup" class="btn">Open Settings</a> <a href="#home" class="btn">Home</a>';
  }
}
function routeInner() {
  const [page, sub] = (location.hash || '#home').slice(1).split('/');
  const needsConnection = ['pantry', 'products', 'shop', 'checkout', 'money', 'receipt'].includes(page);
  if (needsConnection && !config().key) { location.hash = '#setup'; return; }
  if (page === 'setup') renderSetup();
  else if (page === 'pantry') sub ? renderPantryForm(sub === 'new' ? null : sub) : renderPantry();
  else if (page === 'products') sub ? renderProductForm(sub === 'new' ? null : sub) : renderProducts();
  else if (page === 'shop') sub ? renderShopForm(sub === 'new' ? null : sub) : renderShop();
  else if (page === 'checkout') renderCheckout(null);
  else if (page === 'money') sub === 'new' ? renderCheckout('manual') : sub ? renderPurchaseForm(sub) : renderMoney();
  else if (page === 'receipt') renderReceipt();
  else renderHome();
  showNet();
  window.scrollTo(0, 0);
}
window.addEventListener('hashchange', route);
window.addEventListener('online', showNet);
window.addEventListener('offline', showNet);

if ('serviceWorker' in navigator) navigator.serviceWorker.register('sw.js').catch(() => {});

// ===================== Shopping list =====================
const isLow = (i) => i.quantity === 0 || (i.lowStockAt !== null && i.lowStockAt !== undefined && i.quantity <= i.lowStockAt);

// Add a product to the list, or raise its quantity if it's already there.
async function addToList(productId, quantity, unit, reason, note) {
  const existing = (db().ShoppingList || []).find((r) => r.productId === productId && !r.bought);
  if (existing) return mutate('update', 'ShoppingList', { id: existing.id, data: { quantity: (existing.quantity || 0) + Number(quantity || 1) } });
  return mutate('add', 'ShoppingList', { data: { productId, quantity: quantity || 1, unit: unit || byId('Products', productId)?.unit || 'unit', reason, note: note || '', bought: false } });
}

function lowSuggestions() {
  const d = db();
  const onList = new Set((d.ShoppingList || []).map((r) => r.productId));
  const seen = new Set();
  return (d.Inventory || []).filter((i) => isLow(i) && !onList.has(i.productId) && byId('Products', i.productId) && !seen.has(i.productId) && seen.add(i.productId));
}

function renderShop() {
  const d = db();
  const rows = (d.ShoppingList || []).map((r) => ({ ...r, p: byId('Products', r.productId) })).filter((r) => r.p);
  const sortFn = (a, b) => (a.p.priority === 'optional') - (b.p.priority === 'optional') || (a.p.foodGroup || 'zz').localeCompare(b.p.foodGroup || 'zz') || a.p.name.localeCompare(b.p.name);
  const toBuy = rows.filter((r) => !r.bought).sort(sortFn);
  const inCart = rows.filter((r) => r.bought).sort(sortFn);
  const low = lowSuggestions();
  $view().innerHTML = `
    <div class="row-between"><h1>Shopping list</h1><span class="btns"><a href="#receipt" class="btn small secondary">📄 Receipt</a><a href="#shop/new" class="btn small">+ Add</a></span></div>
    ${low.length ? `<button class="secondary wide" id="addLow">Add ${low.length} low or used-up item${low.length > 1 ? 's' : ''} from home</button>` : ''}
    ${toBuy.length ? `<h2>To buy</h2><div class="list">${toBuy.map(shopRow).join('')}</div>` : ''}
    ${inCart.length ? `<h2>In the cart</h2><div class="list">${inCart.map(shopRow).join('')}</div>` : ''}
    ${!rows.length ? '<div class="empty">The list is empty. Tap <b>+ Add</b>, or add low items from home.</div>' : ''}
    ${inCart.length ? `<div class="sticky-bottom"><a href="#checkout" class="btn wide">Finish shopping (${inCart.length} in cart)</a></div>` : ''}`;

  const addLow = document.getElementById('addLow');
  if (addLow) addLow.addEventListener('click', () => busy(addLow, async () => {
    for (const i of low) {
      const want = i.lowStockAt ? Math.max(1, i.lowStockAt * 2 - i.quantity) : 1;
      await mutate('add', 'ShoppingList', { data: { productId: i.productId, quantity: want, unit: i.unit, reason: 'low stock', bought: false } });
    }
    toast(`Added ${low.length} item${low.length > 1 ? 's' : ''}`); renderShop();
  }));
  $view().querySelectorAll('[data-tick]').forEach((cb) => cb.addEventListener('change', async () => {
    const id = cb.dataset.tick;
    try { await mutate('update', 'ShoppingList', { id, data: { bought: cb.checked } }); renderShop(); }
    catch (err) { cb.checked = !cb.checked; toast(err.message, true); }
  }));
}

function shopRow(r) {
  return `
    <div class="item${r.bought ? ' done' : ''}">
      <input type="checkbox" class="tick" data-tick="${esc(r.id)}"${r.bought ? ' checked' : ''} aria-label="In the cart">
      <a class="item-main plain" href="#shop/${esc(r.id)}">
        <div class="item-name" dir="auto">${esc(r.p.name)}</div>
        <div class="item-meta">${kosherBadge(r.p)} ${r.p.priority === 'optional' ? '<span class="tag">Optional</span>' : ''} ${r.reason === 'low stock' ? '<span class="tag warn">Low at home</span>' : ''} ${r.note ? `<span class="tag" dir="auto">${esc(r.note)}</span>` : ''}</div>
      </a>
      <span class="qty">${fmtQty(r.quantity)} <small>${esc(r.unit || '')}</small></span>
    </div>`;
}

function renderShopForm(id) {
  const d = db();
  const row = id ? (d.ShoppingList || []).find((r) => r.id === id) : null;
  if (id && !row) { location.hash = '#shop'; return; }
  const p = row ? byId('Products', row.productId) : null;
  const products = [...(d.Products || [])].sort((a, b) => a.name.localeCompare(b.name));
  $view().innerHTML = `
    <a href="#shop" class="back">‹ Shopping list</a>
    <h1>${row ? 'Edit list item' : 'Add to list'}</h1>
    <form id="f" class="card">
      <label for="prod">Product</label>
      ${row ? `<div class="readonly" dir="auto">${esc(p?.name)} ${kosherBadge(p)}</div>` : productPicker(products)}
      <div class="grid2">
        <div><label for="qty">Quantity</label><input id="qty" type="number" inputmode="decimal" min="0" step="any" value="${esc(row ? fmtQty(row.quantity) : '1')}" required></div>
        <div><label for="unit">Unit</label><select id="unit">${options(UNITS, row?.unit || 'unit')}</select></div>
      </div>
      <label for="note">Note</label>
      <input id="note" placeholder="optional, e.g. the big pack" value="${esc(row?.note || '')}" dir="auto">
      <button type="submit">${row ? 'Save' : 'Add to list'}</button>
      ${row ? '<button type="button" class="danger" id="del">Remove from list</button>' : ''}
    </form>`;
  const pick = row ? null : wireProductPicker(products);
  document.getElementById('f').addEventListener('submit', (e) => {
    e.preventDefault();
    busy(e.target.querySelector('button[type=submit]'), async () => {
      const data = { quantity: document.getElementById('qty').value, unit: document.getElementById('unit').value, note: document.getElementById('note').value.trim() };
      if (row) await mutate('update', 'ShoppingList', { id: row.id, data });
      else { const prod = await pick.resolve(data.unit); await addToList(prod.id, data.quantity, data.unit, 'manual', data.note); }
      toast('Saved'); location.hash = '#shop';
    });
  });
  const del = document.getElementById('del');
  if (del) del.addEventListener('click', () => busy(del, async () => { await mutate('remove', 'ShoppingList', { id: row.id }); toast('Removed'); location.hash = '#shop'; }));
}

// Product picker: choose an existing product or create a new one on the spot.
function productPicker(products) {
  return `
    <input id="prod" list="prodlist" placeholder="Start typing, e.g. Milk" autocomplete="off" dir="auto" required>
    <datalist id="prodlist">${products.map((x) => `<option value="${esc(x.name)}"></option>`).join('')}</datalist>
    <p class="hint" id="prodhint">Pick a product, or type a new name to create it.</p>
    <div id="newprod" hidden>${productFields({})}</div>`;
}
function wireProductPicker(products) {
  const find = (name) => products.find((x) => x.name.trim().toLowerCase() === name.trim().toLowerCase());
  const prodEl = document.getElementById('prod');
  prodEl.addEventListener('input', () => {
    const match = find(prodEl.value); const isNew = prodEl.value.trim() && !match;
    document.getElementById('newprod').hidden = !isNew;
    document.getElementById('prodhint').innerHTML = match ? `Found: ${kosherBadge(match)}` : isNew ? 'New product. Fill in its kosher type below.' : 'Pick a product, or type a new name to create it.';
    const unitEl = document.getElementById('unit'); if (match?.unit && unitEl) unitEl.value = match.unit;
  });
  wireProductFields($view());
  return {
    async resolve(unit) {
      const name = prodEl.value.trim();
      return find(name) || mutate('add', 'Products', { data: { ...readProductFields($view()), name, unit } });
    }
  };
}

// ===================== Finish shopping / add a purchase =====================
function storeOptions() {
  const chains = String(db().settings?.storeChains || 'Shufersal,Rami Levy').split(',').map((x) => x.trim()).filter(Boolean);
  return [...chains, 'Other'];
}

function renderCheckout(mode) {
  const d = db();
  const manual = mode === 'manual';
  const cart = manual ? [] : (d.ShoppingList || []).filter((r) => r.bought).map((r) => ({ ...r, p: byId('Products', r.productId) })).filter((r) => r.p);
  if (!manual && !cart.length) { location.hash = '#shop'; return; }
  const products = [...(d.Products || [])].sort((a, b) => a.name.localeCompare(b.name));
  const last = lastStore();
  $view().innerHTML = `
    <a href="${manual ? '#money' : '#shop'}" class="back">‹ ${manual ? 'Money' : 'Shopping list'}</a>
    <h1>${manual ? 'Add a purchase' : 'Finish shopping'}</h1>
    <form id="f">
      <div class="card">
        <div class="grid2">
          <div><label for="store">Store</label><select id="store">${options(storeOptions(), last)}</select></div>
          <div><label for="date">Date</label><input id="date" type="date" value="${todayStr()}" required></div>
        </div>
      </div>
      ${manual ? `
        <div class="card">
          <label for="prod">Product</label>${productPicker(products)}
          <div class="grid2">
            <div><label for="qty">Quantity</label><input id="qty" type="number" inputmode="decimal" min="0" step="any" value="1" required></div>
            <div><label for="unit">Unit</label><select id="unit">${options(UNITS, 'unit')}</select></div>
          </div>
          <label for="price">Price paid (₪, total for this line)</label>
          <input id="price" type="number" inputmode="decimal" min="0" step="0.01" placeholder="e.g. 12.90">
          <label class="check"><input type="checkbox" id="home" checked> Also add it to At home</label>
        </div>` : `
        <p class="muted">Enter what each line cost in total. Leave a price empty if you don't know it.</p>
        <div class="list">${cart.map((r) => `
          <div class="item col">
            <div class="item-name" dir="auto">${esc(r.p.name)} ${kosherBadge(r.p)}</div>
            <div class="grid3">
              <label>Qty<input type="number" inputmode="decimal" min="0" step="any" data-qty="${esc(r.id)}" value="${esc(fmtQty(r.quantity))}"></label>
              <label>Unit<select data-unit="${esc(r.id)}">${options(UNITS, r.unit || r.p.unit || 'unit')}</select></label>
              <label>₪ total<input type="number" inputmode="decimal" min="0" step="0.01" data-price="${esc(r.id)}" placeholder="${esc(lastPrice(r.productId) ?? '')}"></label>
            </div>
          </div>`).join('')}
        </div>
        <div class="card total">Total: <b id="total">₪0.00</b></div>`}
      <button type="submit" class="wide">Save${manual ? '' : ' and update At home'}</button>
    </form>`;

  const pick = manual ? wireProductPicker(products) : null;
  const totalEl = document.getElementById('total');
  if (totalEl) $view().addEventListener('input', () => {
    const t = [...$view().querySelectorAll('[data-price]')].reduce((s, el) => s + (Number(el.value) || 0), 0);
    totalEl.textContent = money(t);
  });

  document.getElementById('f').addEventListener('submit', (e) => {
    e.preventDefault();
    busy(e.target.querySelector('button[type=submit]'), async () => {
      const store = document.getElementById('store').value, date = document.getElementById('date').value;
      let items;
      if (manual) {
        const unit = document.getElementById('unit').value;
        const prod = await pick.resolve(unit);
        const price = document.getElementById('price').value;
        items = [{ productId: prod.id, quantity: document.getElementById('qty').value, unit, pricePaid: price === '' ? '' : price, addToHome: document.getElementById('home').checked }];
      } else {
        items = cart.map((r) => {
          const price = $view().querySelector(`[data-price="${CSS.escape(r.id)}"]`).value;
          return { listId: r.id, productId: r.productId, quantity: $view().querySelector(`[data-qty="${CSS.escape(r.id)}"]`).value,
            unit: $view().querySelector(`[data-unit="${CSS.escape(r.id)}"]`).value, pricePaid: price === '' ? '' : price, addToHome: true };
        });
      }
      const all = await api('checkout', { store, date, items });
      saveDb(all);
      toast(manual ? 'Purchase saved' : 'Saved! At home and Money are updated.');
      location.hash = '#money';
    });
  });
}

function lastStore() {
  const ps = [...(db().Purchases || [])].sort((a, b) => String(b.updatedAt || '').localeCompare(String(a.updatedAt || '')));
  return ps[0]?.store || storeOptions()[0];
}
function lastPrice(productId) {
  const ps = (db().Purchases || []).filter((x) => x.productId === productId && x.pricePaid !== null).sort((a, b) => String(b.date || '').localeCompare(String(a.date || '')));
  return ps[0] ? 'last ' + ps[0].pricePaid : null;
}

// ===================== Money =====================
const money = (n) => '₪' + (Number(n) || 0).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
const moneyShort = (n) => '₪' + Math.round(Number(n) || 0).toLocaleString('en-US');
const monthKey = (dt) => dt.getFullYear() + '-' + String(dt.getMonth() + 1).padStart(2, '0');
const monthName = (key, short) => new Date(key + '-01T00:00:00').toLocaleString('en-US', short ? { month: 'short' } : { month: 'long', year: 'numeric' });
const shiftMonth = (key, n) => { const [y, m] = key.split('-').map(Number); return monthKey(new Date(y, m - 1 + n, 1)); };
const inMonth = (d, key) => (d.Purchases || []).filter((p) => String(p.date || '').slice(0, 10).startsWith(key));
const monthTotal = (d, key) => inMonth(d, key).reduce((s, p) => s + (p.pricePaid || 0), 0);
let moneyMonth = monthKey(new Date());

function renderMoney() {
  const d = db();
  const key = moneyMonth;
  const rows = inMonth(d, key).map((x) => ({ ...x, p: byId('Products', x.productId) }));
  const total = rows.reduce((s, x) => s + (x.pricePaid || 0), 0);
  const essential = rows.filter((x) => x.priority !== 'optional').reduce((s, x) => s + (x.pricePaid || 0), 0);
  const optional = total - essential;
  const budget = Number(d.settings?.monthlyBudget) || 0;
  const noPrice = rows.filter((x) => x.pricePaid === null).length;

  // last 6 months, oldest first
  const months = [...Array(6)].map((_, i) => shiftMonth(key, i - 5));
  const series = months.map((m) => ({ m, v: monthTotal(d, m) }));
  const maxV = Math.max(...series.map((s) => s.v), 1);

  const byStore = {};
  rows.forEach((x) => { const k = x.store || 'Unknown'; byStore[k] = (byStore[k] || 0) + (x.pricePaid || 0); });
  const storeRows = Object.entries(byStore).sort((a, b) => b[1] - a[1]);
  const byGroup = {};
  rows.forEach((x) => { const k = x.p?.foodGroup || 'Other'; byGroup[k] = (byGroup[k] || 0) + (x.pricePaid || 0); });
  const groupRows = Object.entries(byGroup).sort((a, b) => b[1] - a[1]);

  const pct = (v) => (total ? Math.round((v / total) * 100) : 0);
  const days = [...new Set(rows.map((x) => x.date))].sort().reverse();

  $view().innerHTML = `
    <div class="row-between"><h1>Money</h1><span class="btns"><a href="#receipt" class="btn small secondary">📄 Receipt</a><a href="#money/new" class="btn small">+ Purchase</a></span></div>
    <div class="monthnav">
      <button class="secondary" id="prev" aria-label="Previous month">‹</button>
      <span>${esc(monthName(key))}</span>
      <button class="secondary" id="next" aria-label="Next month"${key >= monthKey(new Date()) ? ' disabled' : ''}>›</button>
    </div>

    <div class="card viz">
      <div class="hero-label">Spent on groceries</div>
      <div class="hero">${money(total)}</div>
      ${budget ? `
        <div class="budget"><div class="budget-fill${total > budget ? ' over' : ''}" style="width:${Math.min(100, (total / budget) * 100)}%"></div></div>
        <div class="muted small">${total > budget ? `⚠ ${money(total - budget)} over the ${moneyShort(budget)} budget` : `${money(budget - total)} left of ${moneyShort(budget)} budget`}</div>` : ''}
      ${noPrice ? `<div class="muted small">${noPrice} item${noPrice > 1 ? 's' : ''} without a price ${noPrice > 1 ? 'are' : 'is'} not counted.</div>` : ''}
    </div>

    <h2>Essential vs optional</h2>
    <div class="card viz">
      ${total ? `
      <div class="split" role="img" aria-label="Essential ${money(essential)}, optional ${money(optional)}">
        ${essential ? `<div class="seg ess" style="flex:${essential}" title="Essential: ${money(essential)} (${pct(essential)}%)"></div>` : ''}
        ${optional ? `<div class="seg opt" style="flex:${optional}" title="Optional: ${money(optional)} (${pct(optional)}%)"></div>` : ''}
      </div>
      <div class="legend">
        <span><i class="sw ess"></i>Essential <b>${money(essential)}</b> · ${pct(essential)}%</span>
        <span><i class="sw opt"></i>Optional <b>${money(optional)}</b> · ${pct(optional)}%</span>
      </div>` : '<p class="muted">No purchases this month yet.</p>'}
    </div>

    <h2>Last 6 months</h2>
    <div class="card viz">
      <div class="bars" role="img" aria-label="Monthly totals">
        ${series.map((s) => `
          <button class="bar-col${s.m === key ? ' on' : ''}" data-month="${s.m}" title="${esc(monthName(s.m))}: ${money(s.v)}">
            <span class="bar-val">${s.v ? moneyShort(s.v) : ''}</span>
            <span class="bar" style="height:${(s.v / maxV) * 82}%"></span>
            <span class="bar-lbl">${esc(monthName(s.m, true))}</span>
          </button>`).join('')}
      </div>
    </div>

    ${storeRows.length ? `<h2>By store</h2><div class="card viz">${hbars(storeRows)}</div>` : ''}
    ${groupRows.length ? `<h2>By food group</h2><div class="card viz">${hbars(groupRows)}</div>` : ''}

    <h2>Purchases</h2>
    ${days.length ? days.map((day) => `
      <div class="day-h">${esc(new Date(day + 'T00:00:00').toLocaleDateString('en-GB', { weekday: 'short', day: 'numeric', month: 'short' }))}</div>
      <div class="list">${rows.filter((x) => x.date === day).map((x) => `
        <a class="item" href="#money/${esc(x.id)}">
          <div class="item-main">
            <div class="item-name" dir="auto">${esc(x.p?.name || 'Deleted product')}</div>
            <div class="item-meta"><span class="tag">${esc(x.store || '')}</span> <span class="tag">${fmtQty(x.quantity)} ${esc(x.unit || '')}</span> ${x.priority === 'optional' ? '<span class="tag">Optional</span>' : ''}</div>
          </div>
          <span class="price">${x.pricePaid === null ? '<span class="muted">no price</span>' : money(x.pricePaid)}</span>
        </a>`).join('')}</div>`).join('') : '<div class="empty">Nothing bought this month yet. Purchases appear here when you finish shopping.</div>'}`;

  document.getElementById('prev').addEventListener('click', () => { moneyMonth = shiftMonth(key, -1); renderMoney(); });
  document.getElementById('next').addEventListener('click', () => { moneyMonth = shiftMonth(key, 1); renderMoney(); });
  $view().querySelectorAll('[data-month]').forEach((b) => b.addEventListener('click', () => { moneyMonth = b.dataset.month; renderMoney(); }));
}

function hbars(entries) {
  const max = Math.max(...entries.map((e) => e[1]), 1);
  return entries.map(([k, v]) => `
    <div class="hbar" title="${esc(k)}: ${money(v)}">
      <span class="hbar-lbl" dir="auto">${esc(k)}</span>
      <span class="hbar-track"><span class="hbar-fill" style="width:${(v / max) * 100}%"></span></span>
      <span class="hbar-val">${moneyShort(v)}</span>
    </div>`).join('');
}

function renderPurchaseForm(id) {
  const x = (db().Purchases || []).find((r) => r.id === id);
  if (!x) { location.hash = '#money'; return; }
  const p = byId('Products', x.productId);
  $view().innerHTML = `
    <a href="#money" class="back">‹ Money</a>
    <h1>Edit purchase</h1>
    <form id="f" class="card">
      <div class="readonly" dir="auto">${esc(p?.name || 'Deleted product')} ${kosherBadge(p)}</div>
      <div class="grid2">
        <div><label for="store">Store</label><select id="store">${options([...new Set([...storeOptions(), x.store].filter(Boolean))], x.store)}</select></div>
        <div><label for="date">Date</label><input id="date" type="date" value="${esc(x.date)}" required></div>
      </div>
      <div class="grid2">
        <div><label for="qty">Quantity</label><input id="qty" type="number" inputmode="decimal" min="0" step="any" value="${esc(fmtQty(x.quantity))}"></div>
        <div><label for="price">Price (₪)</label><input id="price" type="number" inputmode="decimal" min="0" step="0.01" value="${esc(x.pricePaid ?? '')}"></div>
      </div>
      <label for="prio">Counted as</label>
      <select id="prio">${[['essential', 'Essential'], ['optional', 'Optional']].map(([v, t]) => `<option value="${v}"${(x.priority || 'essential') === v ? ' selected' : ''}>${t}</option>`).join('')}</select>
      <p class="hint">Changing this purchase doesn't change At home.</p>
      <button type="submit">Save</button>
      <button type="button" class="danger" id="del">Delete purchase</button>
    </form>`;
  document.getElementById('f').addEventListener('submit', (e) => {
    e.preventDefault();
    busy(e.target.querySelector('button[type=submit]'), async () => {
      await mutate('update', 'Purchases', { id, data: { store: document.getElementById('store').value, date: document.getElementById('date').value,
        quantity: document.getElementById('qty').value, pricePaid: document.getElementById('price').value, priority: document.getElementById('prio').value } });
      toast('Saved'); location.hash = '#money';
    });
  });
  const del = document.getElementById('del');
  del.addEventListener('click', () => { if (!confirmTwice(del, 'Tap again to delete')) return; busy(del, async () => { await mutate('remove', 'Purchases', { id }); toast('Deleted'); location.hash = '#money'; }); });
}

// ===================== Receipt import (PDF) =====================
// Reads the PDF on the phone itself (pdf.js): the receipt is never sent anywhere
// except the lines you approve, which go to your own sheet.
let receiptState = null; // { fileName, parsed, rows, lines }

let pdfjsPromise = null;
function loadPdfJs() {
  if (!pdfjsPromise) {
    pdfjsPromise = import('./pdf.min.mjs').then((lib) => { lib.GlobalWorkerOptions.workerSrc = './pdf.worker.min.mjs'; return lib; })
      .catch((err) => { pdfjsPromise = null; throw new Error('Could not load the PDF reader. Check your connection and try again. (' + err.message + ')'); });
  }
  return pdfjsPromise;
}

// ---- Reading text from a receipt ----
// 1. A PDF with real text (most chains): read the text directly.
// 2. A PDF that is only a picture (Shufersal's digital receipt) or a photo/screenshot:
//    read it with OCR (Tesseract, Hebrew + English), also on the phone itself.
async function readReceiptLines(file, onProgress) {
  const isPdf = file.type === 'application/pdf' || /\.pdf$/i.test(file.name);
  if (!isPdf) {
    onProgress('Reading the picture…');
    const img = await createImageBitmap(file);
    const canvas = document.createElement('canvas');
    const scale = Math.min(2, Math.max(1, 1200 / img.width));
    canvas.width = Math.round(img.width * scale); canvas.height = Math.round(img.height * scale);
    canvas.getContext('2d').drawImage(img, 0, 0, canvas.width, canvas.height);
    return window.Receipt.buildLines(await ocrCanvas(canvas, 1, onProgress));
  }
  const lib = await loadPdfJs();
  const doc = await lib.getDocument({ data: new Uint8Array(await file.arrayBuffer()) }).promise;
  const items = [];
  for (let i = 1; i <= doc.numPages; i++) {
    const tc = await (await doc.getPage(i)).getTextContent();
    tc.items.forEach((it) => items.push({ str: it.str, x: it.transform[4], y: it.transform[5], w: it.width, h: it.height, page: i }));
  }
  if (items.filter((it) => it.str.trim()).length >= 5) return window.Receipt.buildLines(items);

  // No text inside: draw each page and read it with OCR.
  const words = [];
  for (let i = 1; i <= doc.numPages; i++) {
    onProgress(`Reading page ${i} of ${doc.numPages}…`);
    const page = await doc.getPage(i);
    const base = page.getViewport({ scale: 1 });
    let scale = Math.min(3, Math.max(1, 1200 / base.width));
    if (base.width * base.height * scale * scale > 15e6) scale = Math.sqrt(15e6 / (base.width * base.height)); // phone canvas limit
    const vp = page.getViewport({ scale });
    const canvas = document.createElement('canvas');
    canvas.width = Math.floor(vp.width); canvas.height = Math.floor(vp.height);
    const ctx = canvas.getContext('2d'); ctx.fillStyle = '#fff'; ctx.fillRect(0, 0, canvas.width, canvas.height);
    await page.render({ canvasContext: ctx, viewport: vp }).promise;
    words.push(...await ocrCanvas(canvas, i, onProgress));
  }
  return window.Receipt.buildLines(words);
}

let ocrWorkerPromise = null;
function loadScript(src) {
  return new Promise((resolve, reject) => {
    const el = document.createElement('script'); el.src = src; el.onload = resolve;
    el.onerror = () => reject(new Error('Could not load ' + src + '. Check your connection.'));
    document.head.appendChild(el);
  });
}
// SIMD makes OCR about twice as fast; older phones get the plain version.
const hasSimd = () => { try { return WebAssembly.validate(new Uint8Array([0, 97, 115, 109, 1, 0, 0, 0, 1, 5, 1, 96, 0, 1, 123, 3, 2, 1, 0, 10, 10, 1, 8, 0, 65, 0, 253, 15, 253, 98, 11])); } catch { return false; } };
let ocrProgress = () => {};
function getOcrWorker() {
  if (!ocrWorkerPromise) {
    ocrWorkerPromise = (async () => {
      if (!window.Tesseract) await loadScript('./tesseract.min.js');
      const here = new URL('./', location.href).href;
      return window.Tesseract.createWorker(['heb', 'eng'], 1, {
        workerPath: here + 'worker.min.js',
        corePath: here + (hasSimd() ? 'tesseract-core-simd-lstm.wasm.js' : 'tesseract-core-lstm.wasm.js'),
        langPath: here.replace(/\/$/, ''),
        logger: (m) => { if (m.status === 'recognizing text') ocrProgress(`Reading the receipt… ${Math.round(m.progress * 100)}%`); else if (/load/.test(m.status)) ocrProgress('Getting the reader ready (first time takes a little longer)…'); }
      });
    })().catch((err) => { ocrWorkerPromise = null; throw err; });
  }
  return ocrWorkerPromise;
}
async function ocrCanvas(canvas, pageNo, onProgress) {
  ocrProgress = onProgress;
  const worker = await getOcrWorker();
  const { data } = await worker.recognize(canvas, {}, { blocks: true });
  const words = [];
  for (const b of data.blocks || []) for (const p of b.paragraphs) for (const l of p.lines) for (const w of l.words) {
    // OCR measures y downward; the line builder expects PDF-style y (upward).
    words.push({ str: w.text, x: w.bbox.x0, y: -w.bbox.y0, w: w.bbox.x1 - w.bbox.x0, h: w.bbox.y1 - w.bbox.y0, page: pageNo });
  }
  return words;
}

function renderReceipt() {
  if (receiptState?.rows) return renderReceiptReview();
  $view().innerHTML = `
    <a href="#money" class="back">‹ Money</a>
    <h1>Add a receipt</h1>
    <div class="card">
      <p>Choose the receipt PDF (for example Shufersal's digital receipt) or a clear picture or screenshot of it. The app reads it on this phone, and you check every line before anything is saved. Picture receipts take about 10 to 30 seconds to read.</p>
      <label class="btn wide filebtn">📄 Choose receipt (PDF or picture)<input type="file" id="file" accept="application/pdf,.pdf,image/*" hidden></label>
      <div id="status"></div>
    </div>`;
  document.getElementById('file').addEventListener('change', async (e) => {
    const file = e.target.files[0]; if (!file) return;
    const status = document.getElementById('status');
    status.className = 'status'; status.textContent = 'Reading the receipt…';
    try {
      const lines = await readReceiptLines(file, (msg) => { status.textContent = msg; });
      const parsed = window.Receipt.parseReceipt(lines);
      if (!parsed.items.length) {
        status.className = 'status err';
        status.innerHTML = lines.length
          ? `I couldn't find any items in this receipt. Send this receipt to Claude so the reader can learn its layout.<details><summary>Text the app read</summary><pre dir="auto">${esc(lines.join('\n'))}</pre></details>`
          : 'No text could be read from this file. Try a sharper picture, or the PDF itself.';
        return;
      }
      const products = db().Products || [];
      const rows = parsed.items.map((it) => {
        const m = window.Receipt.matchProduct(it, products);
        return { ...it, include: true, addToHome: true, productName: m ? m.product.name : it.name, how: m ? m.how : 'new',
          kosherType: '', kosherCertified: true, priority: 'essential' };
      });
      receiptState = { fileName: file.name, parsed, rows, lines };
      renderReceiptReview();
    } catch (err) {
      status.className = 'status err'; status.textContent = 'Could not read this PDF: ' + err.message;
    }
  });
}

function updateBubbleHead(rowEl, r) {
  const t = rowEl.querySelector('.bubble-title');
  if (!t) return;
  t.querySelector('.item-name').textContent = r.productName || r.name;
  t.querySelector('.small').textContent = `${fmtQty(Number(r.quantity))} ${r.unit} · ${r.price === '' || r.price === null ? 'no price' : money(r.price)}`;
}
function updateReceiptTotal() {
  const inc = receiptState.rows.filter((r) => r.include);
  const el = document.getElementById('rtotal');
  if (el) el.innerHTML = `Saving ${inc.length} items: <b>${money(inc.reduce((s, r) => s + (Number(r.price) || 0), 0))}</b>`;
  const c = $view().querySelector('.rcpt-count');
  if (c) c.textContent = `${receiptState.rows.length} items on the receipt · ${inc.length} will be saved`;
}

// The server code lives in the Google Sheet and is updated by hand, so it can fall behind the app.
const SERVER_NEEDED = 4;
const SERVER_HELP = 'The server code in your Google Sheet is older than the app, so this can\'t be saved yet. Nothing was saved. To fix: open the sheet, Extensions > Apps Script, paste in the new Code.gs, Save, then Deploy > Manage deployments > pencil > Version: New version > Deploy. Then try again.';
async function ensureServer(min) {
  if ((db().serverVersion || 0) >= min) return;
  await refreshData();
  if ((db().serverVersion || 0) < min) throw new Error(SERVER_HELP);
}

function receiptRowState(r) {
  const p = (db().Products || []).find((x) => x.name.trim().toLowerCase() === String(r.productName || '').trim().toLowerCase());
  return p ? { product: p, isNew: false } : { product: null, isNew: true };
}

function renderReceiptReview() {
  const st = receiptState;
  const products = [...(db().Products || [])].sort((a, b) => a.name.localeCompare(b.name));
  const included = st.rows.filter((r) => r.include);
  const sum = included.reduce((s, r) => s + (Number(r.price) || 0), 0);
  const stores = [...new Set([...storeOptions(), st.parsed.store].filter(Boolean))];
  const howTag = { barcode: '<span class="tag ok">Matched by barcode</span>', learned: '<span class="tag ok">Matched</span>', name: '<span class="tag ok">Matched</span>', guess: '<span class="tag warn">Best guess, check it</span>' };
  $view().innerHTML = `
    <a href="#money" class="back" id="cancel">‹ Cancel</a>
    <h1>Check the receipt</h1>
    <div class="card">
      <div class="grid2">
        <div><label for="store">Store</label><select id="store">${options(stores, st.parsed.store || lastStore())}</select></div>
        <div><label for="date">Date</label><input id="date" type="date" value="${esc(st.parsed.date || todayStr())}" required></div>
      </div>
      <p class="hint">${st.rows.length} items found in ${esc(st.fileName)}.
        ${st.parsed.total !== null ? (Math.abs(st.parsed.total - st.parsed.itemsTotal) < 0.05 ? `✓ Adds up to the receipt total, ${money(st.parsed.total)}.` : `⚠ The receipt total is ${money(st.parsed.total)}, but the lines found add up to ${money(st.parsed.itemsTotal)}. Check for missing or extra lines.`) : ''}</p>
    </div>
    <datalist id="prodlist">${products.map((x) => `<option value="${esc(x.name)}"></option>`).join('')}</datalist>
    <div class="rcpt-count">${st.rows.length} items on the receipt · ${included.length} will be saved</div>
    ${st.rows.map((r, i) => {
      const s = receiptRowState(r);
      const tag = s.isNew ? '<span class="tag">New product</span>' : (r.how === 'guess' && r.productName === s.product.name ? howTag.guess : howTag[r.how] || howTag.name);
      return `
      <section class="bubble${r.include ? '' : ' off'}${s.isNew && r.include && !r.kosherType ? ' needs' : ''}" data-row="${i}" aria-label="Item ${i + 1} of ${st.rows.length}">
        <header class="bubble-head">
          <span class="num" aria-hidden="true">${i + 1}</span>
          <div class="bubble-title">
            <div class="item-name" dir="auto">${esc(r.productName || r.name)}</div>
            <div class="muted small">${esc(fmtQty(Number(r.quantity)))} ${esc(r.unit)} · ${r.price === '' || r.price === null ? 'no price' : money(r.price)}</div>
          </div>
          <label class="switch" title="Include this item"><input type="checkbox" data-f="include"${r.include ? ' checked' : ''}><span>${r.include ? 'Save' : 'Skip'}</span></label>
        </header>
        ${r.include ? `
        <div class="item-meta">${tag} ${s.isNew ? '' : kosherBadge(s.product)}${r.discount ? ` <span class="tag">Includes ${money(r.discount)} discount</span>` : ''}${r.estimated ? ' <span class="tag warn">Amount worked out, check it</span>' : ''}</div>
        <label class="field">Product <input data-f="productName" list="prodlist" value="${esc(r.productName)}" dir="auto" autocomplete="off"></label>
        ${s.isNew ? `
          <div class="newprod">
            <div class="small strong">Kosher type for this new product</div>
            <div class="kosher-mini">${['meat', 'dairy', 'parve'].map((k) => `<label class="radio ${k}"><input type="radio" name="kt-${i}" data-f="kosherType" value="${k}"${r.kosherType === k ? ' checked' : ''}> ${KOSHER[k]}</label>`).join('')}</div>
            <label class="check"><input type="checkbox" data-f="kosherCertified"${r.kosherCertified ? ' checked' : ''}> Has a kosher certification</label>
            <select data-f="priority">${[['essential', 'Essential'], ['optional', 'Optional']].map(([v, t]) => `<option value="${v}"${r.priority === v ? ' selected' : ''}>${t}</option>`).join('')}</select>
          </div>` : ''}
        <div class="grid3">
          <label>Qty<input type="number" inputmode="decimal" min="0" step="any" data-f="quantity" value="${esc(r.quantity)}"></label>
          <label>Unit<select data-f="unit">${options(UNITS, r.unit)}</select></label>
          <label>₪ total<input type="number" inputmode="decimal" min="0" step="0.01" data-f="price" value="${esc(r.price ?? '')}"></label>
        </div>
        <label class="check"><input type="checkbox" data-f="addToHome"${r.addToHome ? ' checked' : ''}> Add to At home</label>
        <details class="rawline"><summary>What the receipt says</summary><div dir="auto">${esc(r.raw)}</div></details>` : `<p class="muted small">Skipped. Tap Save to include it again.</p>`}
      </section>`;
    }).join('')}
    <div class="card total" id="rtotal">Saving ${included.length} items: <b>${money(sum)}</b></div>
    <button class="wide" id="save">Save to At home and Money</button>`;

  // Keep edits in receiptState; redraw only when the shape of a row changes.
  $view().querySelectorAll('[data-row]').forEach((rowEl) => {
    const r = st.rows[Number(rowEl.dataset.row)];
    rowEl.querySelectorAll('[data-f]').forEach((el) => {
      const f = el.dataset.f;
      const ev = el.type === 'checkbox' || el.type === 'radio' || el.tagName === 'SELECT' ? 'change' : 'input';
      el.addEventListener(ev, () => {
        const before = receiptRowState(r).isNew;
        r[f] = el.type === 'checkbox' ? el.checked : el.value;
        if (f === 'productName') r.how = 'name';
        const redraw = f === 'include' || f === 'kosherType' || (f === 'productName' && receiptRowState(r).isNew !== before);
        if (!redraw) { updateBubbleHead(rowEl, r); updateReceiptTotal(); }
        if (redraw) { const y = window.scrollY; const focusF = f; renderReceiptReview(); window.scrollTo(0, y);
          if (focusF === 'productName' || focusF === 'price') { const n = $view().querySelector(`[data-row="${rowEl.dataset.row}"] [data-f="${focusF}"]`); if (n) { n.focus(); const v = n.value; if (n.type !== 'number') n.setSelectionRange(v.length, v.length); } } }
      });
    });
  });
  document.getElementById('store').addEventListener('change', (e) => { st.parsed.store = e.target.value; });
  document.getElementById('date').addEventListener('change', (e) => { st.parsed.date = e.target.value; });
  document.getElementById('cancel').addEventListener('click', () => { receiptState = null; });

  const save = document.getElementById('save');
  save.addEventListener('click', () => busy(save, async () => {
    const rows = st.rows.filter((r) => r.include);
    if (!rows.length) throw new Error('Tick at least one line to save.');
    const items = rows.map((r) => {
      const s = receiptRowState(r);
      const base = { quantity: r.quantity, unit: r.unit, pricePaid: r.price === '' || r.price === null ? '' : r.price, addToHome: r.addToHome, receiptName: r.name, barcode: r.barcode || '' };
      if (!s.isNew) return { ...base, productId: s.product.id };
      const name = String(r.productName || '').trim();
      if (!name) throw new Error('One line has no product name.');
      if (!r.kosherType) throw new Error(`Choose meat, dairy or parve for "${name}".`);
      if (r.kosherType === 'meat' && !r.kosherCertified) throw new Error(`"${name}" is meat without a kosher certification, so it can't be saved. Untick that line instead.`);
      return { ...base, newProduct: { name, kosherType: r.kosherType, kosherCertified: r.kosherCertified, isFish: false, priority: r.priority, foodGroup: '' } };
    });
    await ensureServer(SERVER_NEEDED);
    let all;
    try { all = await api('checkout', { store: document.getElementById('store').value, date: document.getElementById('date').value, items }); }
    catch (err) { throw /Product not found: undefined/.test(err.message) ? new Error(SERVER_HELP) : err; }
    saveDb(all);
    const newOnes = items.filter((x) => x.newProduct).length;
    receiptState = null;
    toast(`Receipt saved: ${items.length} items${newOnes ? `, ${newOnes} new products (check their details in Products)` : ''}.`);
    moneyMonth = String(document.getElementById('date').value).slice(0, 7) || moneyMonth;
    location.hash = '#money';
  }));
}

// Start only after every screen and helper above is defined.
route();
