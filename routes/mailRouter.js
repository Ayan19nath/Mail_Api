const express = require('express');
const router = express.Router();
const nodemailer = require('nodemailer');
const buildInvoice = require('../utils/invoice');

// Gmail sender: the website's official Gmail account
const transporter = nodemailer.createTransport({
    service: 'gmail',
    auth: { user: process.env.GMAIL_USER, pass: process.env.GMAIL_APP_PASSWORD },
    tls: { rejectUnauthorized: false }
});

const FROM = `HomeHub <${process.env.GMAIL_USER}>`;
const OFFICIAL = process.env.OFFICIAL_EMAIL || process.env.GMAIL_USER; // gets a hidden copy of order and admin-request emails

// Only requests with the secret key are allowed to send mail (Project_Api sends it)
const requireKey = (req, res, next) => {
    const key = process.env.MAIL_API_KEY;
    if (key && req.header('x-api-key') === key) return next();
    res.status(401).json({ error: 'Unauthorized' });
};

// Send one email. copy = true also sends a hidden copy to the official inbox.
const deliver = (to, subject, content, copy) =>
    transporter.sendMail({ from: FROM, to, subject, ...content, ...(copy && OFFICIAL && OFFICIAL !== to ? { bcc: OFFICIAL } : {}) });

// Check that the API is running
router.get('/', (req, res) => res.send('Welcome to the Mail API.'));

// Check the Gmail connection
router.get('/check', async (req, res) => {
    try {
        await transporter.verify();
        res.json({ message: 'Gmail SMTP connection successful' });
    } catch (err) {
        console.error('SMTP verification failed:', err.message);
        res.status(500).json({ message: 'Gmail SMTP connection failed' });
    }
});

// Send any plain email (secret key needed)
router.post('/send', requireKey, async (req, res) => {
    const { to, subject, message, copy } = req.body;
    if (!to || !subject || !message) {
        return res.status(400).json({ error: 'to, subject and message are required' });
    }
    try {
        const info = await deliver(to, subject, { text: message }, copy === true);
        res.json({ message: 'Email sent successfully', messageId: info.messageId });
    } catch (err) {
        console.error('Error sending email:', err);
        res.status(500).json({ error: 'Failed to send the email' });
    }
});

/* ===== ORDER EMAILS (secret key needed) ===== */

// Escape text before placing it inside HTML
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const money = (n) => '₹' + Number(n || 0).toLocaleString('en-IN');

// Common look of every order email: HomeHub header, white card, footer
const layout = (title, body) => `
<div style="background:#f1f6fb;padding:24px 12px;font-family:Arial,Helvetica,sans-serif">
  <div style="max-width:560px;margin:auto;background:#fff;border-radius:10px;overflow:hidden;border:1px solid #dde7f0">
    <div style="background:#071a2e;padding:18px 24px;color:#fff;font-size:22px;font-weight:bold">Home<span style="color:#ff9d00">Hub</span></div>
    <div style="padding:24px;color:#14304d;font-size:14px;line-height:1.6">
      <h2 style="margin:0 0 14px;font-size:19px;color:#071a2e">${title}</h2>
      ${body}
    </div>
    <div style="padding:14px 24px;background:#f7fafd;color:#7b8fa1;font-size:12px">Thank you for shopping with HomeHub. Need help? Just reply to this email.</div>
  </div>
</div>`;

// One line of the order summary table
const row = (label, value) =>
    `<tr><td style="padding:6px 0;color:#6a8196;border-bottom:1px solid #e3ecf4">${label}</td><td style="padding:6px 0;text-align:right;font-weight:bold;border-bottom:1px solid #e3ecf4">${value}</td></tr>`;

// The customer's delivery code in a clear box
const codeBox = (otp) => otp
    ? `<div style="margin:18px 0;padding:16px;border:2px dashed #087ee8;border-radius:10px;background:#f0f8ff;text-align:center"><div style="font-size:12px;color:#6a8196">YOUR DELIVERY CODE</div><div style="font-size:30px;font-weight:bold;letter-spacing:8px;color:#087ee8;margin:4px 0">${esc(otp)}</div><div style="font-size:12px;color:#6a8196">Give this code to the delivery person only when you receive your order. Never share it with anyone else.</div></div>`
    : '';

// [subject, heading, sentence] for the emails sent to the customer
const messages = {
    placed: ['Order confirmed', 'Order confirmed', 'has been placed. Thank you for shopping with us!'],
    shipped: ['Order shipped', 'Your order is on its way', 'has been shipped.'],
    out_for_delivery: ['Out for delivery', 'Out for delivery today', 'is out for delivery and will reach you soon. Please keep your delivery code ready.'],
    delivered: ['Order delivered', 'Order delivered', 'has been delivered. We hope you enjoy your purchase!'],
    cancelled: ['Order cancelled', 'Order cancelled', 'has been cancelled.']
};

// hasInvoice = the PDF was made, so the email shows only the first 3 products
const build = ({ type, name, orderId, total, items, payment, address, reason, customer, deliveryOtp }, hasInvoice) => {
    const list = (Array.isArray(items) ? items : []).slice(0, 20);
    const count = list.reduce((n, i) => n + (Number(i.quantity) || 0), 0);
    const li = (i) => `<li>${esc(i.name)} × ${esc(i.quantity)} - ${money(i.price * i.quantity)}</li>`;
    const hi = `<p style="margin:0 0 12px">Hi ${esc(name || 'Customer')},</p>`;
    const summary = `<table style="width:100%;border-collapse:collapse;margin:14px 0">${row('Order number', `#${esc(orderId)}`)}${row('Items', count)}${row('Total', money(total))}${row('Payment', esc(payment))}</table>`;
    const deliverTo = `<p style="margin:0 0 6px"><b>Deliver to</b><br>${esc(address)}</p>`;

    // email to the head admin when someone orders
    if (type === 'new_order') {
        return {
            subject: `New order #${orderId}`,
            html: layout('New order received', `${hi}<p>A new order <b>#${esc(orderId)}</b> was just placed on HomeHub.</p><p>Customer: ${esc(customer?.name)}<br>Email: ${esc(customer?.email)}<br>Mobile: ${esc(customer?.mobile || '-')}</p>${summary}<ul>${list.map(li).join('')}</ul>${deliverTo}<p>Open the admin dashboard and go to Orders to process it.</p>`)
        };
    }

    const text = messages[type];
    if (!text) return null;

    const shown = hasInvoice ? list.slice(0, 3) : list;
    const more = hasInvoice && list.length > 3
        ? `<p style="margin:0 0 12px;color:#6a8196">+ ${list.length - 3} more item(s). The full list is in the attached invoice.</p>` : '';
    const extra = {
        placed: `${summary}<ul style="padding-left:18px;margin:0 0 8px">${shown.map(li).join('')}</ul>${more}${deliverTo}${codeBox(deliveryOtp)}${hasInvoice ? '<p style="margin:12px 0 0"><b>Your invoice is attached to this email (PDF).</b></p>' : ''}`,
        out_for_delivery: codeBox(deliveryOtp),
        cancelled: `<p>Reason: ${esc(reason)}<br>If you paid online, your refund is being processed.</p>`
    }[type] || '';

    return {
        subject: `${text[0]} #${orderId}`,
        html: layout(text[1], `${hi}<p>Your order <b>#${esc(orderId)}</b> ${text[2]}</p>${extra}`)
    };
};

router.post('/order-mail', requireKey, async (req, res) => {
    const { to, orderId, type, invoice } = req.body;
    const valid = /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(to) && /^[\w-]{1,30}$/.test(orderId);

    // The PDF invoice goes with the "placed" email. If it cannot be made, the email is still sent without it.
    const attachments = [];
    if (valid && type === 'placed' && invoice) {
        try {
            attachments.push({ filename: `Invoice-${orderId}.pdf`, content: await buildInvoice(invoice), contentType: 'application/pdf' });
        } catch (err) {
            console.error('Invoice failed:', err.message);
        }
    }

    const mail = valid && build(req.body, attachments.length > 0);
    if (!mail) return res.status(400).json({ error: 'Invalid request' });
    try {
        await deliver(to, mail.subject, { html: mail.html, attachments }, true); // the official inbox gets a hidden copy
        res.json({ message: 'Email sent' });
    } catch (err) {
        console.error('Order mail failed:', err.message);
        res.status(500).json({ error: 'Failed to send the email' });
    }
});

module.exports = router;