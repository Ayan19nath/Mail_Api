const fs = require('fs');
const path = require('path');
const { PDFDocument, StandardFonts, rgb } = require('pdf-lib');
const fontkit = require('@pdf-lib/fontkit');

// Shop details printed on the invoice (set the STORE_* variables)
const STORE = {
    name: process.env.STORE_NAME || 'HomeHub',
    address: process.env.STORE_ADDRESS || '',
    phone: process.env.STORE_PHONE || '',
    email: process.env.STORE_EMAIL || process.env.OFFICIAL_EMAIL || process.env.GMAIL_USER || '',
    gstin: process.env.STORE_GSTIN || ''
};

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

// Date and time in India, e.g. "03 Dec 2026, 09:30 pm"
const when = (v) => {
    const d = new Date(v);
    return Number.isNaN(d.getTime())
        ? ''
        : d.toLocaleString('en-IN', { timeZone: 'Asia/Kolkata', day: '2-digit', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit' });
};

// Builds the PDF invoice and returns it as a Buffer
const buildInvoice = async (inv) => {
    if (!inv || !Array.isArray(inv.items)) throw new Error('No invoice data');

    const doc = await PDFDocument.create();
    doc.registerFontkit(fontkit);
    doc.setTitle(`Invoice ${inv.orderId}`);
    doc.setAuthor(STORE.name);

    // Fonts: Noto Sans (has the rupee sign) or the plain built-in font
    let regular;
    let bold;
    let unicode = false;
    try {
        const a = tryRead(files.regular);
        const b = tryRead(files.bold);
        if (a && b) {
            regular = await doc.embedFont(a, { subset: true });
            bold = await doc.embedFont(b, { subset: true });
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
    const rs = (n) => `${unicode ? '₹' : 'Rs. '}${Number(n || 0).toLocaleString('en-IN')}`;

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

    // ===== HEADER: logo (or shop name) and the word INVOICE =====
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
    right('INVOICE', W - M, H - 52, 26, bold, WHITE);
    right(`Invoice no. ${inv.orderId}`, W - M, H - 74, 10, regular, rgb(0.75, 0.87, 1));

    // ===== THREE INFO COLUMNS: seller, customer, invoice details =====
    y = H - 130;
    const column = (x, title, lines) => {
        draw(title, x, y, 8.5, bold, BLUE);
        let yy = y - 15;
        for (const [t, font, color] of lines.filter(([t]) => String(t || '').trim())) {
            for (const l of wrap(t, font, 9.5, 160)) {
                draw(l, x, yy, 9.5, font, color);
                yy -= 13;
            }
        }
        return yy;
    };

    const a = inv.address || {};
    const c = inv.customer || {};
    const paid = inv.paymentStatus === 'Paid';
    const status = paid ? 'Paid' : inv.paymentMethod === 'Cash on Delivery' ? 'Pay on delivery' : 'Payment pending';

    const y1 = column(M, 'SOLD BY', [
        [STORE.name, bold, INK],
        [STORE.address, regular, GREY],
        [STORE.phone && `Phone: ${STORE.phone}`, regular, GREY],
        [STORE.email && `Email: ${STORE.email}`, regular, GREY],
        [STORE.gstin && `GSTIN: ${STORE.gstin}`, regular, GREY]
    ]);
    const y2 = column(M + 180, 'BILL TO / SHIP TO', [
        [a.name || c.name, bold, INK],
        [a.address, regular, GREY],
        [[a.city, a.state].filter(Boolean).join(', ') + (a.pincode ? ` - ${a.pincode}` : ''), regular, GREY],
        [a.country, regular, GREY],
        [(a.phone || c.phone) && `Phone: ${a.phone || c.phone}`, regular, GREY],
        [c.email && `Email: ${c.email}`, regular, GREY]
    ]);
    const y3 = column(M + 360, 'INVOICE DETAILS', [
        [`Invoice no.: ${inv.orderId}`, regular, INK],
        [`Date: ${when(inv.date)}`, regular, INK],
        [`Payment: ${inv.paymentMethod}`, regular, INK],
        [`Status: ${status}`, bold, paid ? GREEN : INK]
    ]);

    y = Math.min(y1, y2, y3) - 14;
    page.drawLine({ start: { x: M, y }, end: { x: W - M, y }, thickness: 0.8, color: LINE });
    y -= 22;

    // ===== PRODUCT TABLE =====
    const head = () => {
        page.drawRectangle({ x: M, y: y - 22, width: W - 2 * M, height: 22, color: NAVY });
        draw('#', M + 10, y - 15, 8.5, bold, WHITE);
        draw('PRODUCT', M + 34, y - 15, 8.5, bold, WHITE);
        right('QTY', 360, y - 15, 8.5, bold, WHITE);
        right('PRICE', 455, y - 15, 8.5, bold, WHITE);
        right('AMOUNT', W - M - 10, y - 15, 8.5, bold, WHITE);
        y -= 22;
    };

    // New page for long orders (the table heading repeats)
    const ensure = (height, withHead = true) => {
        if (y - height >= 110) return;
        page = doc.addPage([W, H]);
        y = H - M;
        draw(`${STORE.name} - Invoice ${inv.orderId} (continued)`, M, y - 10, 9, regular, GREY);
        y -= 30;
        if (withHead) head();
    };

    head();
    inv.items.slice(0, 60).forEach((it, n) => {
        const lines = wrap(it.name, regular, 10, 255);
        const height = lines.length * 13 + (it.brand ? 12 : 0) + 12;
        ensure(height);

        let yy = y - 17;
        draw(String(n + 1), M + 10, yy, 9.5, regular, GREY);
        lines.forEach((l) => {
            draw(l, M + 34, yy, 10);
            yy -= 13;
        });
        if (it.brand) draw(it.brand, M + 34, yy, 8.5, regular, GREY);
        right(String(it.quantity), 360, y - 17);
        right(rs(it.price), 455, y - 17);
        right(rs(it.price * it.quantity), W - M - 10, y - 17, 10, bold);

        y -= height;
        page.drawLine({ start: { x: M, y }, end: { x: W - M, y }, thickness: 0.6, color: LINE });
    });

    // ===== PAYMENT (left) AND TOTALS (right) =====
    y -= 24;
    ensure(170, false);
    const top = y;

    let py = top;
    draw('PAYMENT', M, py, 8.5, bold, BLUE);
    py -= 15;
    [`Method: ${inv.paymentMethod}`, paid ? `Paid${inv.paidAt ? ` on ${when(inv.paidAt)}` : ''}` : `${status} - amount due ${rs(inv.total)}`, inv.paymentId && `Payment ID: ${inv.paymentId}`]
        .filter(Boolean)
        .forEach((t, i) => wrap(t, i === 1 && paid ? bold : regular, 9.5, 240).forEach((l) => {
            draw(l, M, py, 9.5, i === 1 && paid ? bold : regular, i === 1 && paid ? GREEN : INK);
            py -= 13;
        }));

    const x0 = W - M - 230;
    let ty = top;
    const sum = (label, value, color = INK) => {
        draw(label, x0, ty, 10, regular, GREY);
        right(value, W - M, ty, 10, regular, color);
        ty -= 18;
    };
    sum('Subtotal', rs(inv.subtotal));
    if (Number(inv.couponDiscount) > 0) sum(`Coupon (${inv.couponCode})`, `- ${rs(inv.couponDiscount)}`, GREEN);
    sum('Shipping', Number(inv.shipping) > 0 ? rs(inv.shipping) : 'Free');

    page.drawRectangle({ x: x0 - 8, y: ty - 9, width: 238, height: 28, color: LIGHT });
    draw('TOTAL', x0, ty, 12, bold, NAVY);
    right(rs(inv.total), W - M - 8, ty, 13, bold, BLUE);
    ty -= 26;

    const saved = (Number(inv.discount) || 0) + (Number(inv.couponDiscount) || 0);
    if (saved > 0) draw(`You saved ${rs(saved)} on this order`, x0 - 8, ty, 9.5, bold, GREEN);

    // ===== FOOTER ON EVERY PAGE =====
    const pages = doc.getPages();
    pages.forEach((p, i) => {
        const centre = (t, size, font, yy, color) => p.drawText(fix(t), { x: (W - font.widthOfTextAtSize(fix(t), size)) / 2, y: yy, size, font, color });
        p.drawLine({ start: { x: M, y: 62 }, end: { x: W - M, y: 62 }, thickness: 0.6, color: LINE });
        centre(`Thank you for shopping with ${STORE.name}!`, 10, bold, 46, NAVY);
        centre('This is a computer-generated invoice and needs no signature. All prices are in Indian Rupees and include all taxes.', 7.5, regular, 33, GREY);
        const label = `Page ${i + 1} of ${pages.length}`;
        p.drawText(label, { x: W - M - regular.widthOfTextAtSize(label, 8), y: 20, size: 8, font: regular, color: GREY });
    });

    return Buffer.from(await doc.save());
};

module.exports = buildInvoice;