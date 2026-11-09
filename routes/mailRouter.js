const express = require('express');
const router = express.Router();
const nodemailer = require('nodemailer');

// Gmail sender
const transporter = nodemailer.createTransport({
    service: 'gmail',
    auth: { user: process.env.GMAIL_USER, pass: process.env.GMAIL_APP_PASSWORD },
    tls: { rejectUnauthorized: false }
});

// Only requests with the secret key are allowed to send mail (Project_Api sends it)
const requireKey = (req, res, next) => {
    const key = process.env.MAIL_API_KEY;
    if (key && req.header('x-api-key') === key) return next();
    res.status(401).json({ error: 'Unauthorized' });
};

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

// Send any email (secret key needed)
router.post('/send', requireKey, async (req, res) => {
    const { to, subject, message } = req.body;
    if (!to || !subject || !message) {
        return res.status(400).json({ error: 'to, subject and message are required' });
    }
    try {
        const info = await transporter.sendMail({ from: process.env.GMAIL_USER, to, subject, text: message });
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

// [subject, sentence] for each email type
const messages = {
    placed: ['Order confirmed', 'has been placed.'],
    shipped: ['Order shipped', 'has been shipped.'],
    out_for_delivery: ['Out for delivery', 'is out for delivery and will reach you soon.'],
    delivered: ['Order delivered', 'has been delivered. We hope you enjoy your purchase!'],
    cancelled: ['Order cancelled', 'has been cancelled.']
};

const build = ({ type, name, orderId, total, items, payment, address, reason }) => {
    const text = messages[type];
    if (!text) return null;

    const list = (Array.isArray(items) ? items : []).slice(0, 20)
        .map((i) => `<li>${esc(i.name)} × ${esc(i.quantity)} - ${money(i.price * i.quantity)}</li>`).join('');

    // extra details for some types
    const extra = {
        placed: `<ul>${list}</ul><p>Total: <b>${money(total)}</b><br>Payment: ${esc(payment)}<br>Deliver to: ${esc(address)}</p>`,
        cancelled: `<p>Reason: ${esc(reason)}<br>If you paid online, your refund is being processed.</p>`
    }[type] || '';

    return {
        subject: `${text[0]} #${orderId}`,
        html: `<p>Hi ${esc(name || 'Customer')},</p><p>Your order <b>#${esc(orderId)}</b> ${text[1]}</p>${extra}<p>Thank you for shopping with HomeHub.</p>`
    };
};

router.post('/order-mail', requireKey, async (req, res) => {
    const { to, orderId } = req.body;
    const valid = /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(to) && /^[\w-]{1,30}$/.test(orderId);
    const mail = valid && build(req.body);
    if (!mail) return res.status(400).json({ error: 'Invalid request' });
    try {
        await transporter.sendMail({ from: `HomeHub <${process.env.GMAIL_USER}>`, to, ...mail });
        res.json({ message: 'Email sent' });
    } catch (err) {
        console.error('Order mail failed:', err.message);
        res.status(500).json({ error: 'Failed to send the email' });
    }
});

module.exports = router;