const express = require('express');
const router = express.Router();
const nodemailer = require('nodemailer');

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

// [subject, sentence] for the emails sent to the customer
const messages = {
    placed: ['Order confirmed', 'has been placed.'],
    shipped: ['Order shipped', 'has been shipped.'],
    out_for_delivery: ['Out for delivery', 'is out for delivery and will reach you soon.'],
    delivered: ['Order delivered', 'has been delivered. We hope you enjoy your purchase!'],
    cancelled: ['Order cancelled', 'has been cancelled.']
};

const build = ({ type, name, orderId, total, items, payment, address, reason, customer }) => {
    const rows = (Array.isArray(items) ? items : []).slice(0, 20)
        .map((i) => `<li>${esc(i.name)} × ${esc(i.quantity)} - ${money(i.price * i.quantity)}</li>`).join('');
    const details = `<ul>${rows}</ul><p>Total: <b>${money(total)}</b><br>Payment: ${esc(payment)}<br>Deliver to: ${esc(address)}</p>`;
    const hi = `<p>Hi ${esc(name || 'Customer')},</p>`;

    // email to the head admin when someone orders
    if (type === 'new_order') {
        return {
            subject: `New order #${orderId}`,
            html: `${hi}<p>A new order <b>#${esc(orderId)}</b> was just placed on HomeHub.</p><p>Customer: ${esc(customer?.name)}<br>Email: ${esc(customer?.email)}<br>Mobile: ${esc(customer?.mobile || '-')}</p>${details}<p>Open the admin dashboard and go to Orders to process it.</p>`
        };
    }

    const text = messages[type];
    if (!text) return null;
    const extra = type === 'placed' ? details
        : type === 'cancelled' ? `<p>Reason: ${esc(reason)}<br>If you paid online, your refund is being processed.</p>` : '';
    return {
        subject: `${text[0]} #${orderId}`,
        html: `${hi}<p>Your order <b>#${esc(orderId)}</b> ${text[1]}</p>${extra}<p>Thank you for shopping with HomeHub.</p>`
    };
};

router.post('/order-mail', requireKey, async (req, res) => {
    const { to, orderId } = req.body;
    const valid = /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(to) && /^[\w-]{1,30}$/.test(orderId);
    const mail = valid && build(req.body);
    if (!mail) return res.status(400).json({ error: 'Invalid request' });
    try {
        await deliver(to, mail.subject, { html: mail.html }, true); // the official inbox gets a hidden copy
        res.json({ message: 'Email sent' });
    } catch (err) {
        console.error('Order mail failed:', err.message);
        res.status(500).json({ error: 'Failed to send the email' });
    }
});

module.exports = router;