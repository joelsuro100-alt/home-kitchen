/* Home Kitchen: reading a store receipt PDF.
   Pure functions only (no screen code), so they can be tested on their own.
   1. buildLines(): turns the PDF's text pieces into lines, in reading order.
   2. parseReceipt(): finds the store, date, total and the bought items.
   3. matchProduct(): links each receipt line to a product you already have. */
(function (root) {
  'use strict';

  const HEB = /[\u0590-\u05FF]/;
  const LETTER = /[A-Za-z\u0590-\u05FF]/g;

  // ---------- 1. Lines ----------
  // items: [{ str, x, y, w, h, page }] from pdf.js getTextContent (x/y = transform[4]/[5]).
  function buildLines(items) {
    const pieces = items.filter((it) => it.str && it.str.trim() !== '');
    const rows = [];
    // Pages top to bottom; within a page, PDF y grows upward.
    pieces.sort((a, b) => (a.page - b.page) || (b.y - a.y));
    for (const it of pieces) {
      const tol = Math.max(2, (it.h || 8) * 0.45);
      const row = rows.find((r) => r.page === it.page && Math.abs(r.y - it.y) <= tol);
      if (row) row.items.push(it); else rows.push({ page: it.page, y: it.y, items: [it] });
    }
    return rows.map((r) => {
      const rtl = r.items.some((it) => HEB.test(it.str));
      // Hebrew lines are read right to left, so the rightmost piece comes first.
      const sorted = [...r.items].sort((a, b) => (rtl ? b.x - a.x : a.x - b.x));
      return sorted.map((it) => it.str.trim()).join(' ').replace(/\s+/g, ' ').trim();
    }).filter(Boolean);
  }

  // ---------- 2. Parsing ----------
  const round2 = (n) => Math.round(n * 100) / 100;
  const SKIP = /(סה["״']?כ|לתשלום|תשלום|מע["״']?מ|עודף|מזומן|אשראי|ויזה|ישראכרט|מאסטרקארד|אמריקן|כרטיס|קופה|קופאי|ח\.?פ|עוסק|טל[:']|טלפון|סניף|תאריך|שעה|חשבונית|קבלה|מספר עסקה|עסקה|תודה|ברקוד|פריט|כמות|מחיר|נקודות|חבר מועדון|יתרה|total|subtotal|vat|change|cash|visa|card|thank)/i;
  const DISCOUNT = /(הנחה|הנחת|מבצע|קופון|זיכוי|discount|coupon)/i;
  const KG = /(ק["״']?ג|קג|קילו|kg)/i;
  const NUM = /-?\d+(?:\.\d+)?-?/g;

  const toNum = (s) => {
    const neg = s.startsWith('-') || s.endsWith('-');
    const n = Number(s.replace(/[-,]/g, ''));
    return neg ? -n : n;
  };

  function tokens(line) {
    return (line.replace(/\d+(?:\.\d+)?\s*%/g, ' ').match(NUM) || []).map((raw) => {
      const clean = raw.replace(/[-,]/g, '');
      const dec = (clean.split('.')[1] || '').length;
      return { raw, n: toNum(raw), dec, digits: clean.replace('.', '').length };
    });
  }

  function storeOf(text) {
    if (/שופרסל|shufersal/i.test(text)) return 'Shufersal';
    if (/רמי\s*לוי|rami\s*levy/i.test(text)) return 'Rami Levy';
    if (/ויקטורי|victory/i.test(text)) return 'Victory';
    if (/יוחננוף/.test(text)) return 'Yochananof';
    if (/אושר\s*עד/.test(text)) return 'Osher Ad';
    return '';
  }

  function datesIn(line) {
    const out = [];
    const re = /\b(\d{1,2})[/.](\d{1,2})[/.](\d{2}|\d{4})\b/g;
    let m;
    while ((m = re.exec(line))) {
      let [, d, mo, y] = m;
      if (y.length === 2) y = '20' + y;
      d = Number(d); mo = Number(mo);
      if (d >= 1 && d <= 31 && mo >= 1 && mo <= 12) out.push(`${y}-${String(mo).padStart(2, '0')}-${String(d).padStart(2, '0')}`);
    }
    return out;
  }
  // The purchase date: a date on a "date" line first, else the latest date that isn't in the future.
  function dateOf(lines) {
    const labeled = lines.filter((l) => /תאריך|date/i.test(l)).flatMap(datesIn);
    if (labeled.length) return labeled[0];
    const today = new Date(Date.now() + 86400000).toISOString().slice(0, 10);
    const all = lines.flatMap(datesIn).filter((d) => d <= today).sort();
    return all.length ? all[all.length - 1] : '';
  }

  function cleanName(line) {
    return line
      .replace(/\b\d{7,14}\b/g, ' ')                 // barcodes
      .replace(/\d+(?:\.\d+)?\s*[xX×*]\s*\d+(?:\.\d+)?/g, ' ') // 3 X 4.50
      .replace(/(?:^|\s)-?\d{1,3}(?:,\d{3})*\.\d{2,3}-?(?=\s|$)/g, ' ') // prices / weights
      .replace(new RegExp('(?:^|\\s)' + KG.source + '(?=\\s|$)', 'gi'), ' ')
      .replace(/(?:^|\s)\d{1,2}(?=\s*$)/, ' ')       // a trailing lone quantity
      .replace(/^\d{1,6}\s+(?=[A-Za-z\u0590-\u05FF])/, ' ') // a short item code before the name
      .replace(/\s+/g, ' ').trim();
  }

  // One line -> { name, quantity, unit, price, barcode } or null.
  function readItem(line) {
    const nums = tokens(line);
    const barcodeTok = nums.find((t) => t.dec === 0 && t.digits >= 7 && t.digits <= 14);
    let barcode = barcodeTok ? barcodeTok.raw.replace(/[-,]/g, '') : '';
    if (/^2\d{12}$/.test(barcode)) barcode = ''; // in-store weighed items: the code changes with the weight
    const rest = nums.filter((t) => t !== barcodeTok);
    const prices = rest.filter((t) => t.dec === 2);
    const weights = rest.filter((t) => t.dec === 3);
    const ints = rest.filter((t) => t.dec === 0 && t.digits <= 3 && t.n > 0 && t.n < 100);

    const name = cleanName(line);
    if (!prices.length) return { name, quantity: weights.length ? weights[0].n : 1, unit: weights.length ? 'kg' : 'unit', price: null, barcode };

    // Quantity candidates: a weight (3 decimals) first, then small whole numbers.
    const cands = [...weights.map((t) => ({ q: t.n, unit: 'kg' })), ...ints.map((t) => ({ q: t.n, unit: 'unit' }))];
    // The line total is the price that equals quantity x unit price.
    for (const c of cands) {
      for (const a of prices) for (const b of prices) {
        if (a !== b && Math.abs(a.n * c.q - b.n) < 0.06) return { name, quantity: c.q, unit: c.unit, price: round2(b.n), barcode };
      }
    }
    // No match: the last price read is the line total.
    const price = prices[prices.length - 1].n;
    if (weights.length) return { name, quantity: weights[0].n, unit: 'kg', price: round2(price), barcode };
    if (prices.length >= 2 && Math.abs(prices[0].n - price) < 0.01) return { name, quantity: 1, unit: 'unit', price: round2(price), barcode };
    return { name, quantity: 1, unit: 'unit', price: round2(price), barcode };
  }

  const despace = (l) => l.replace(/\s+/g, '');
  const isHeader = (l) => /(תאור|תיאור|פריט|description)/i.test(l) && /(קוד|ברקוד|כמות|מחיר|לתשלום|סה["״']?כ|price|qty)/i.test(l);
  const isTotal = (l) => /לתש|תשלום|סה["״']?כ|total/i.test(despace(l)) && !/מע["״']?מ|vat|חסכת/i.test(l);
  const isEnd = (l) => isTotal(l) || /^(שולם|ויזה|אשראי|מזומן|cash|visa)/.test(l.trim());
  const UNIT_ONLY = /^(?:ל?ק["״'׳ ]?ג|ל?יח['׳]?|x|X|×|א|\*|-+|_+)$/;
  const WEIGHT_LINE = new RegExp(KG.source.replace('ק["״\']?ג', 'ק["״\'׳ ]?ג'), 'i');

  // A total written without its decimal point ("565" for 5.65) is fixed when weight x price matches.
  function fixCents(item, line) {
    if (item.unit !== 'kg') return item;
    const nums = tokens(line);
    const unitPrice = nums.find((t) => t.dec === 2);
    const bare = nums.filter((t) => t.dec === 0 && t.digits >= 2 && t.digits <= 5);
    if (!unitPrice) return item;
    const expected = unitPrice.n * item.quantity;
    if (item.price !== null && Math.abs(item.price - expected) <= Math.max(0.1, expected * 0.08) && item.price !== unitPrice.n) return item;
    for (const t of bare) if (Math.abs(t.n / 100 - expected) <= Math.max(0.1, expected * 0.08)) return { ...item, price: round2(t.n / 100) };
    // No total with a decimal point: a bare number is the total in agorot,
    // and the weight is worked out from it (OCR misreads digits in weights too).
    if (item.price === unitPrice.n && bare.length) {
      const price = round2(bare[bare.length - 1].n / 100);
      return { ...item, price, quantity: Math.round((price / unitPrice.n) * 1000) / 1000, estimated: true };
    }
    if (item.price === unitPrice.n) return { ...item, price: round2(expected), estimated: true };
    return item;
  }

  function parseReceipt(lines) {
    const result = { store: storeOf(lines.join('\n')), date: dateOf(lines), total: null, items: [], skipped: [] };

    // Item lines sit between the column header ("code / description / to pay") and the total line.
    const h = lines.findIndex(isHeader);
    const from = h >= 0 ? h + 1 : 0;
    let to = lines.findIndex((l, i) => i >= from && isEnd(l) && (isTotal(l) ? tokens(l).some((t) => t.dec === 2) || true : true));
    if (to < 0) to = lines.length;
    // Receipt total: the price on the total line, or on the line or two after it.
    for (let i = to; i < Math.min(lines.length, to + 3); i++) {
      const ps = tokens(lines[i]).filter((t) => t.dec === 2 && t.n > 0);
      if (ps.length) { result.total = Math.max(...ps.map((t) => t.n)); break; }
    }

    let pending = null; // an item whose name is on one line and amount on the next
    const push = (it) => { result.items.push(it); pending = null; };
    for (let idx = from; idx < to; idx++) {
      const line = lines[idx].trim();
      const letters = (line.match(LETTER) || []).length;
      if (!line || UNIT_ONLY.test(line)) continue;
      if (idx < from + 2 && h < 0 && storeOf(line)) continue;
      const nums = tokens(line);
      const negative = nums.find((t) => t.dec === 2 && t.n < 0);
      if (negative || (DISCOUNT.test(line) && nums.some((t) => t.dec === 2))) {
        // A discount line belongs to the item before it.
        const amount = Math.abs((negative || nums.filter((t) => t.dec === 2).pop()).n);
        const last = pending ? null : result.items[result.items.length - 1];
        if (last) { last.price = round2((last.price || 0) - amount); last.discount = round2((last.discount || 0) + amount); }
        continue;
      }
      if (SKIP.test(line) && !(pending && WEIGHT_LINE.test(line))) { pending = null; result.skipped.push(line); continue; }

      const isAmountLine = letters < 2 || (WEIGHT_LINE.test(line) && cleanName(line).replace(/[^A-Za-z\u0590-\u05FF]/g, '').length <= 3);
      if (isAmountLine) {
        if (pending) {
          let it = readItem(line);
          if (it && it.unit === 'kg') it = fixCents(it, line);
          if (it && it.price !== null) push({ ...it, name: pending.name, raw: pending.raw + ' | ' + line, barcode: it.barcode || pending.barcode });
        }
        continue;
      }
      const it = readItem(line);
      if (!it || it.name.replace(/[^A-Za-z\u0590-\u05FF]/g, '').length < 2) { result.skipped.push(line); continue; }
      if (it.price === null) { pending = { name: it.name, raw: line, barcode: it.barcode }; continue; }
      push({ ...it, raw: line });
    }
    result.itemsTotal = round2(result.items.reduce((s, i) => s + (i.price || 0), 0));
    return result;
  }

  // ---------- 3. Matching ----------
  const norm = (s) => String(s || '').toLowerCase().replace(/["״'׳`.,()\-%]/g, ' ').replace(/\s+/g, ' ').trim();
  const words = (s) => norm(s).split(' ').filter((w) => w.length > 1 && !/^\d+$/.test(w));

  // Returns { product, how: 'barcode' | 'learned' | 'name' | 'guess' } or null.
  function matchProduct(item, products) {
    if (item.barcode) {
      const p = products.find((x) => x.barcode && String(x.barcode) === item.barcode);
      if (p) return { product: p, how: 'barcode' };
    }
    const n = norm(item.name);
    const learned = products.find((x) => String(x.receiptNames || '').split('|').map(norm).includes(n));
    if (learned) return { product: learned, how: 'learned' };
    const exact = products.find((x) => norm(x.name) === n);
    if (exact) return { product: exact, how: 'name' };
    // Best word overlap, e.g. "חלב 3% שופרסל 1 ליטר" -> "חלב 3%".
    const iwList = words(item.name);
    const iw = new Set(iwList);
    let best = null, bestScore = 0;
    for (const p of products) {
      const pw = words(p.name);
      // Hebrew product names start with the main word ("חלב 3%", "שוקולד פרה"),
      // so a guess must share the first word: "שוקולד פרה חלב" is not milk.
      if (!pw.length || pw[0] !== iwList[0]) continue;
      const hit = pw.filter((w) => iw.has(w)).length;
      const score = hit / pw.length - (pw.length > 1 && hit === 1 ? 0.25 : 0);
      if (hit && score > bestScore) { best = p; bestScore = score; }
    }
    return best && bestScore >= 0.6 ? { product: best, how: 'guess' } : null;
  }

  root.Receipt = { buildLines, parseReceipt, matchProduct, readItem };
})(typeof window !== 'undefined' ? window : globalThis);
