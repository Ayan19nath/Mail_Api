const fs = require('fs');
const path = require('path');
const { PDFDocument, StandardFonts, rgb } = require('pdf-lib');
const fontkit = require('@pdf-lib/fontkit');
const { taxOf, stateCode, stateName } = require('./taxRules');

// Shop details printed on the invoice (set the STORE_* variables)
const STORE = {
    name: process.env.STORE_NAME || 'HomeHub',
    address: (process.env.STORE_ADDRESS || '').replace(/,(?=\S)/g, ', '), // adds a space after commas
    phone: process.env.STORE_PHONE || '',
    email: process.env.STORE_EMAIL || process.env.OFFICIAL_EMAIL || process.env.GMAIL_USER || '',
    gstin: String(process.env.STORE_GSTIN || '').trim().toUpperCase()
};

// With a valid GSTIN the document is a GST TAX INVOICE. Without one it is a plain invoice with no tax shown
// (a shop that is not registered under GST must not charge or print GST).
const REGISTERED = /^\d{2}[A-Z]{5}\d{4}[A-Z][1-9A-Z]Z[0-9A-Z]$/.test(STORE.gstin);
if (STORE.gstin && !REGISTERED) console.warn('STORE_GSTIN is not a valid GSTIN, so no GST is shown on invoices.');
const SELLER_CODE = REGISTERED ? STORE.gstin.slice(0, 2) : stateCode(process.env.STORE_STATE);

// Font and logo files (a missing file is skipped: plain font, or no logo)
const tryRead = (read) => { try { return read(); } catch { return null; } };
const files = {
    regular: () => fs.readFileSync(path.join(__dirname, '../assets/fonts/NotoSans-Regular.ttf')),
    bold: () => fs.readFileSync(path.join(__dirname, '../assets/fonts/NotoSans-Bold.ttf')),
    png: () => fs.readFileSync(path.join(__dirname, '../assets/logo.png')),
    jpg: () => fs.readFileSync(path.join(__dirname, '../assets/logo.jpg'))
};

// Colours and A4 page size
const NAVY = rgb(0.027, 0.102, 0.18);
const BLUE = rgb(0.031, 0.494, 0.91);
const INK = rgb(0.08, 0.19, 0.3);
const GREY = rgb(0.42, 0.51, 0.59);
const LIGHT = rgb(0.94, 0.97, 1);
const LINE = rgb(0.86, 0.91, 0.95);
const GREEN = rgb(0.09, 0.51, 0.28);
const WHITE = rgb(1, 1, 1);
const W = 595.28;
const H = 841.89;
const M = 40; // page margin

/* ===== SMALL HELPERS ===== */

// Money is counted in paise (whole numbers) so nothing is lost in rounding
const paise = (n) => Math.round(Number(n || 0) * 100);
const n2 = (p) => (p / 100).toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 });

// Date in India: with the time ("03 Dec 2026, 09:30 pm") or only the day ("03 Dec 2026")
const IST = { timeZone: 'Asia/Kolkata', day: '2-digit', month: 'short', year: 'numeric' };
const when = (v) => {
    const d = new Date(v);
    return Number.isNaN(d.getTime()) ? '' : d.toLocaleString('en-IN', { ...IST, hour: '2-digit', minute: '2-digit' });
};
const day = (v) => {
    const d = new Date(v);
    return Number.isNaN(d.getTime()) ? '' : d.toLocaleDateString('en-IN', IST);
};

// Amount in words, Indian style ("Rupees Thirty Two Thousand ... Only")
const ONES = ['', 'One', 'Two', 'Three', 'Four', 'Five', 'Six', 'Seven', 'Eight', 'Nine', 'Ten', 'Eleven', 'Twelve', 'Thirteen', 'Fourteen', 'Fifteen', 'Sixteen', 'Seventeen', 'Eighteen', 'Nineteen'];
const TENS = ['', '', 'Twenty', 'Thirty', 'Forty', 'Fifty', 'Sixty', 'Seventy', 'Eighty', 'Ninety'];
const below100 = (n) => (n < 20 ? ONES[n] : `${TENS[Math.floor(n / 10)]}${n % 10 ? ` ${ONES[n % 10]}` : ''}`);
const below1000 = (n) => `${n >= 100 ? `${ONES[Math.floor(n / 100)]} Hundred${n % 100 ? ' ' : ''}` : ''}${below100(n % 100)}`;
const words = (n) => {
    if (n === 0) return 'Zero';
    let out = '';
    for (const [value, name] of [[10000000, 'Crore'], [100000, 'Lakh'], [1000, 'Thousand']]) {
        if (n >= value) {
            out += `${below1000(Math.floor(n / value))} ${name} `;
            n %= value;
        }
    }
    return (out + (n ? below1000(n) : '')).trim();
};
const inWords = (p) => `Rupees ${words(Math.floor(p / 100))}${p % 100 ? ` and ${words(p % 100)} Paise` : ''} Only`;

/* ===== TAX CALCULATION ===== */

// Splits every line into taxable value and GST. Shop prices include tax, so the tax is taken out of the price.
// Every amount is a whole number of paise, so the lines add up exactly to what the customer paid.
const calculate = (inv) => {
    const a = inv.address || {};
    const india = !a.country || /^india$/i.test(a.country);
    const buyerCode = india ? stateCode(a.state) : '';
    const intra = REGISTERED && india && Boolean(buyerCode) && buyerCode === SELLER_CODE; // same state: CGST + SGST, otherwise IGST

    const rows = inv.items.map((it) => {
        const qty = Math.max(1, Number(it.quantity) || 1);
        const { hsn, rate } = taxOf(it);
        return { ...it, qty, hsn, rate: REGISTERED && india ? rate : 0, gross: paise(it.price) * qty };
    });

    // the coupon is shared between the lines in proportion to their value
    const gross = rows.reduce((s, r) => s + r.gross, 0);
    const off = Math.min(paise(inv.couponDiscount), gross);
    let left = off;
    rows.forEach((r) => {
        r.off = gross ? Math.floor((off * r.gross) / gross) : 0;
        left -= r.off;
    });
    for (let i = 0; left > 0 && i < rows.length; i++, left--) rows[i].off += 1; // the leftover paise

    rows.forEach((r) => {
        r.net = r.gross - r.off;                                 // what the customer pays for this line, tax included
        r.base = Math.round((r.gross * 100) / (100 + r.rate));   // value before tax and before the coupon
        r.taxable = Math.round((r.net * 100) / (100 + r.rate));  // value on which GST is charged
        r.disc = r.base - r.taxable;
        const tax = r.net - r.taxable;
        r.cgst = intra ? Math.floor(tax / 2) : 0;
        r.sgst = intra ? tax - r.cgst : 0;
        r.igst = intra ? 0 : tax;
        r.unit = r.base / r.qty;
    });

    const total = (key) => rows.reduce((s, r) => s + r[key], 0);
    return {
        rows, india, intra, buyerCode,
        sum: { gross, off, taxable: total('taxable'), cgst: total('cgst'), sgst: total('sgst'), igst: total('igst'), net: total('net') }
    };
};

/* ===== THE PDF ===== */

// Builds the invoice and returns it as a Buffer
const buildInvoice = async (inv) => {
    if (!inv || !Array.isArray(inv.items) || !inv.items.length) throw new Error('No invoice data');

    const { rows, india, intra, buyerCode, sum } = calculate(inv);
    const no = inv.invoiceNo || inv.orderId;
    const a = inv.address || {};
    const c = inv.customer || {};
    const paid = inv.paymentStatus === 'Paid';
    const status = paid ? 'Paid' : inv.paymentMethod === 'Cash on Delivery' ? 'Pay on delivery' : 'Payment pending';

    const doc = await PDFDocument.create();
    doc.registerFontkit(fontkit);
    doc.setTitle(`${REGISTERED ? 'Tax invoice' : 'Invoice'} ${no}`);
    doc.setAuthor(STORE.name);

    // Fonts: Noto Sans (has the rupee sign) or the plain built-in font.
    // The whole font is embedded (subset: false). "subset: true" drops letters and digits from the PDF.
    let regular;
    let bold;
    let unicode = false;
    try {
        const r = tryRead(files.regular);
        const b = tryRead(files.bold);
        if (r && b) {
            regular = await doc.embedFont(r, { subset: false });
            bold = await doc.embedFont(b, { subset: false });
            unicode = true;
        }
    } catch {
        unicode = false;
    }
    if (!unicode) {
        regular = await doc.embedFont(StandardFonts.Helvetica);
        bold = await doc.embedFont(StandardFonts.HelveticaBold);
    }

    // Text helpers (the plain font cannot draw every character, so those become "?")
    const fix = (s) => {
        const t = String(s ?? '').replace(/\s+/g, ' ').trim();
        return unicode ? t : t.replace(/[^\x20-\x7E\u00A0-\u00FF]/g, '?');
    };
    const rs = (p) => `${unicode ? '₹' : 'Rs. '}${n2(p)}`;

    // Split a text into lines that fit a width
    const wrap = (t, font, size, max) => {
        const lines = [];
        let line = '';
        for (const word of fix(t).split(' ')) {
            const next = line ? `${line} ${word}` : word;
            if (font.widthOfTextAtSize(next, size) <= max) {
                line = next;
                continue;
            }
            if (line) lines.push(line);
            let rest = word; // a very long word is cut into pieces
            while (font.widthOfTextAtSize(rest, size) > max && rest.length > 1) {
                let n = rest.length;
                while (n > 1 && font.widthOfTextAtSize(rest.slice(0, n), size) > max) n--;
                lines.push(rest.slice(0, n));
                rest = rest.slice(n);
            }
            line = rest;
        }
        if (line) lines.push(line);
        return lines.length ? lines : [''];
    };

    let page = doc.addPage([W, H]);
    let y = H - M;
    const draw = (t, x, yy, size = 10, font = regular, color = INK) => page.drawText(fix(t), { x, y: yy, size, font, color });
    const right = (t, xr, yy, size = 10, font = regular, color = INK) => {
        const s = fix(t);
        page.drawText(s, { x: xr - font.widthOfTextAtSize(s, size), y: yy, size, font, color });
    };
    const rule = (yy, color = LINE) => page.drawLine({ start: { x: M, y: yy }, end: { x: W - M, y: yy }, thickness: 0.6, color });

    // ===== HEADER: logo (or shop name), TAX INVOICE and the invoice number =====
    page.drawRectangle({ x: 0, y: H - 100, width: W, height: 100, color: NAVY });
    let logo = null;
    try {
        const png = tryRead(files.png);
        const jpg = png ? null : tryRead(files.jpg);
        logo = png ? await doc.embedPng(png) : jpg ? await doc.embedJpg(jpg) : null;
    } catch {
        logo = null;
    }
    if (logo) {
        const scale = 54 / logo.height;
        page.drawImage(logo, { x: M, y: H - 77, width: logo.width * scale, height: 54 });
    } else {
        draw(STORE.name, M, H - 62, 26, bold, WHITE);
    }
    right(REGISTERED ? 'TAX INVOICE' : 'INVOICE', W - M, H - 52, 24, bold, WHITE);
    right(`Invoice no. ${no}`, W - M, H - 72, 10, regular, rgb(0.75, 0.87, 1));
    if (REGISTERED) right('Original for recipient', W - M, H - 86, 8, regular, rgb(0.75, 0.87, 1));

    // ===== THREE INFO COLUMNS: seller, buyer, invoice details (a line is [text, font, colour, size]) =====
    y = H - 130;
    const column = (x, title, lines) => {
        draw(title, x, y, 8.5, bold, BLUE);
        let yy = y - 15;
        for (const [t, font, color, size = 9.5] of lines.filter(([t]) => String(t || '').trim())) {
            for (const l of wrap(t, font, size, 172)) {
                draw(l, x, yy, size, font, color);
                yy -= 13;
            }
        }
        return yy;
    };

    const place = india ? `${a.state || '-'}${buyerCode ? ` (${buyerCode})` : ''}` : `${a.country} (export)`;
    const y1 = column(M, 'SOLD BY', [
        [STORE.name, bold, INK],
        [STORE.address, regular, GREY],
        [REGISTERED && `GSTIN: ${STORE.gstin}`, bold, INK],
        [SELLER_CODE && `State: ${stateName(SELLER_CODE)} (${SELLER_CODE})`, regular, GREY],
        [STORE.phone && `Phone: ${STORE.phone}`, regular, GREY],
        [STORE.email && `Email: ${STORE.email}`, regular, GREY, 8.5]
    ]);
    const y2 = column(M + 180, 'BILL TO / SHIP TO', [
        [a.name || c.name, bold, INK],
        [a.address, regular, GREY],
        [[a.city, a.state].filter(Boolean).join(', ') + (a.pincode ? ` - ${a.pincode}` : ''), regular, GREY],
        [a.country, regular, GREY],
        [(a.phone || c.phone) && `Phone: ${a.phone || c.phone}`, regular, GREY],
        [c.email && `Email: ${c.email}`, regular, GREY, 8.5]
    ]);
    const y3 = column(M + 360, 'INVOICE DETAILS', [
        [`Invoice no.: ${no}`, regular, INK],
        [`Invoice date: ${day(inv.invoiceDate || inv.date)}`, regular, INK],
        [`Order no.: ${inv.orderId}`, regular, INK],
        [`Order date: ${day(inv.date)}`, regular, INK],
        [REGISTERED && `Place of supply: ${place}`, regular, INK],
        [`Payment: ${inv.paymentMethod}`, regular, INK],
        [`Status: ${status}`, bold, paid ? GREEN : INK],
        [REGISTERED && 'Reverse charge: No', regular, GREY]
    ]);

    y = Math.min(y1, y2, y3) - 12;
    rule(y, LINE);
    y -= 16;
    draw('All amounts are in Indian Rupees (INR)', M, y, 8, regular, GREY);
    y -= 10;

    // ===== PRODUCT TABLE (columns: [key, heading, right edge]) =====
    const COLS = !REGISTERED
        ? [['qty', 'Qty', 340], ['rate', 'Price', 450], ['total', 'Amount', 551]]
        : intra
            ? [['qty', 'Qty', 214], ['rate', 'Rate', 268], ['disc', 'Disc.', 314], ['taxable', 'Taxable', 370], ['cgst', 'CGST', 426], ['sgst', 'SGST', 482], ['total', 'Total', 551]]
            : [['qty', 'Qty', 214], ['rate', 'Rate', 280], ['disc', 'Disc.', 340], ['taxable', 'Taxable', 410], ['igst', 'IGST', 480], ['total', 'Total', 551]];
    const descWidth = REGISTERED ? 138 : 255;

    // text of each cell: [amount, small line below it]
    const cell = {
        qty: (r) => [String(r.qty)],
        rate: (r) => [n2(r.unit)],
        disc: (r) => [r.disc ? n2(r.disc) : '-'],
        taxable: (r) => [n2(r.taxable)],
        cgst: (r) => [n2(r.cgst), `${r.rate / 2}%`],
        sgst: (r) => [n2(r.sgst), `${r.rate / 2}%`],
        igst: (r) => [n2(r.igst), `${r.rate}%`],
        total: (r) => [n2(REGISTERED ? r.net : r.gross)]
    };

    const head = () => {
        page.drawRectangle({ x: M, y: y - 24, width: W - 2 * M, height: 24, color: NAVY });
        draw('#', M + 6, y - 16, 8, bold, WHITE);
        draw('DESCRIPTION', M + 22, y - 16, 8, bold, WHITE);
        COLS.forEach(([, label, x]) => right(label.toUpperCase(), x, y - 16, 7.5, bold, WHITE));
        y -= 24;
    };

    // New page when the next block does not fit (the table heading repeats)
    const ensure = (height, withHead = true) => {
        if (y - height >= 80) return; // the footer starts at 62
        page = doc.addPage([W, H]);
        y = H - M;
        draw(`${STORE.name} - Invoice ${no} (continued)`, M, y - 10, 9, regular, GREY);
        y -= 30;
        if (withHead) head();
    };

    y -= 8;
    head();
    rows.forEach((r, n) => {
        const lines = wrap(r.name, regular, 9.5, descWidth);
        const sub = [r.brand, REGISTERED && r.hsn && `HSN ${r.hsn}`].filter(Boolean).join('  |  ');
        const height = Math.max(lines.length * 12 + (sub ? 11 : 0) + 10, REGISTERED ? 32 : 0);
        ensure(height);

        let yy = y - 14;
        draw(String(n + 1), M + 6, yy, 9, regular, GREY);
        lines.forEach((l) => {
            draw(l, M + 22, yy, 9.5);
            yy -= 12;
        });
        if (sub) draw(sub, M + 22, yy, 7.5, regular, GREY);

        COLS.forEach(([key, , x]) => {
            const [text, small] = cell[key](r);
            right(text, x, y - 14, 8, key === 'total' ? bold : regular);
            if (small) right(small, x, y - 24, 7, regular, GREY);
        });
        y -= height;
        rule(y);
    });
    y -= 20;

    // ===== TAX SUMMARY by HSN code and rate (tax invoice only) =====
    if (REGISTERED) {
        const groups = {};
        rows.forEach((r) => {
            const g = (groups[`${r.hsn}|${r.rate}`] ||= { hsn: r.hsn, rate: r.rate, taxable: 0, cgst: 0, sgst: 0, igst: 0 });
            ['taxable', 'cgst', 'sgst', 'igst'].forEach((k) => { g[k] += r[k]; });
        });
        const list = Object.values(groups);
        const SUM = intra
            ? [['taxable', 'Taxable value', 270], ['cgst', 'CGST', 360], ['sgst', 'SGST', 450], ['tax', 'Total tax', 551]]
            : [['taxable', 'Taxable value', 300], ['igst', 'IGST', 430], ['tax', 'Total tax', 551]];

        ensure(40 + list.length * 16, false);
        draw('TAX SUMMARY', M, y, 8.5, bold, BLUE);
        y -= 8;
        page.drawRectangle({ x: M, y: y - 20, width: W - 2 * M, height: 20, color: LIGHT });
        draw('HSN', M + 6, y - 14, 7.5, bold, NAVY);
        right('RATE', 170, y - 14, 7.5, bold, NAVY);
        SUM.forEach(([, label, x]) => right(label.toUpperCase(), x, y - 14, 7.5, bold, NAVY));
        y -= 20;
        list.forEach((g) => {
            draw(g.hsn || '-', M + 6, y - 13, 9);
            right(`${g.rate}%`, 170, y - 13, 9);
            SUM.forEach(([key, , x]) => right(n2(key === 'tax' ? g.cgst + g.sgst + g.igst : g[key]), x, y - 13, 9));
            y -= 17;
            rule(y);
        });
        y -= 20;
    }

    // ===== PAYMENT (left) AND TOTALS (right) =====
    ensure(215, false); // space for the totals, the amount in words and the signature
    const top = y;

    let py = top;
    draw('PAYMENT', M, py, 8.5, bold, BLUE);
    py -= 15;
    [
        [`Method: ${inv.paymentMethod}`, regular, INK],
        [paid ? `Paid${inv.paidAt ? ` on ${when(inv.paidAt)}` : ''}` : `${status} - amount due ${rs(sum.net)}`, paid ? bold : regular, paid ? GREEN : INK],
        [inv.paymentId && `Payment ID: ${inv.paymentId}`, regular, GREY]
    ].filter(([t]) => t).forEach(([t, font, color]) => wrap(t, font, 9.5, 230).forEach((l) => {
        draw(l, M, py, 9.5, font, color);
        py -= 13;
    }));

    const x0 = W - M - 230;
    let ty = top;
    const sumRow = (label, value, color = INK) => {
        draw(label, x0, ty, 10, regular, GREY);
        right(value, W - M, ty, 10, regular, color);
        ty -= 18;
    };
    if (REGISTERED) {
        sumRow('Taxable value', rs(sum.taxable));
        if (intra) {
            sumRow('CGST', rs(sum.cgst));
            sumRow('SGST', rs(sum.sgst));
        } else {
            sumRow(india ? 'IGST' : 'IGST (export)', rs(sum.igst));
        }
    } else {
        sumRow('Subtotal', rs(sum.gross));
        if (sum.off > 0) sumRow(`Coupon (${inv.couponCode})`, `- ${rs(sum.off)}`, GREEN);
        sumRow('Shipping', 'Free');
    }

    ty -= 8; // space, so the box does not cover the last tax line
    page.drawRectangle({ x: x0 - 8, y: ty - 9, width: 238, height: 28, color: LIGHT });
    draw('GRAND TOTAL', x0, ty, 11, bold, NAVY);
    right(rs(sum.net), W - M - 8, ty, 13, bold, BLUE);
    ty -= 24;

    if (REGISTERED && sum.off > 0) {
        wrap(`Coupon ${inv.couponCode} (${rs(sum.off)}) is already deducted in the values above.`, regular, 7.5, 230).forEach((l) => {
            draw(l, x0 - 8, ty, 7.5, regular, GREY);
            ty -= 10;
        });
    }
    const saved = rows.reduce((s, r) => s + Math.max(0, paise(r.oldPrice) - paise(r.price)) * r.qty, 0) + sum.off;
    if (saved > 0) {
        draw(`You saved ${rs(saved)} on this order`, x0 - 8, ty - 4, 9.5, bold, GREEN);
        ty -= 16;
    }

    // amount in words, then the signature box
    let wy = Math.min(py, ty) - 12;
    rule(wy + 8);
    wy -= 8;
    wrap(`Amount in words: ${inWords(sum.net)}`, bold, 9.5, W - 2 * M).forEach((l) => {
        draw(l, M, wy, 9.5, bold, NAVY);
        wy -= 13;
    });
    wy -= 8;
    right(`For ${STORE.name}`, W - M, wy, 9.5, bold, INK);
    right('Authorised signatory', W - M, wy - 40, 8, regular, GREY);

    // ===== FOOTER ON EVERY PAGE =====
    const pages = doc.getPages();
    pages.forEach((p, i) => {
        const centre = (t, size, font, yy, color) => p.drawText(fix(t), { x: (W - font.widthOfTextAtSize(fix(t), size)) / 2, y: yy, size, font, color });
        p.drawLine({ start: { x: M, y: 62 }, end: { x: W - M, y: 62 }, thickness: 0.6, color: LINE });
        centre(`Thank you for shopping with ${STORE.name}!`, 10, bold, 46, NAVY);
        centre(`This is a computer-generated invoice and does not need a signature (IT Act, 2000).${REGISTERED ? '' : ' No GST is shown on this invoice.'}`, 7.5, regular, 33, GREY);
        const label = `Page ${i + 1} of ${pages.length}`;
        p.drawText(label, { x: W - M - regular.widthOfTextAtSize(label, 8), y: 20, size: 8, font: regular, color: GREY });
    });

    return Buffer.from(await doc.save());
};

module.exports = buildInvoice;