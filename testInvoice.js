require('dotenv').config();
const fs = require('fs');
const buildInvoice = require('./utils/invoice');

// Sample products (the names decide the HSN code and the GST rate)
const names = ['Samsung Refrigerator 253 L', 'LG Washing Machine 7 kg', 'Voltas AC 1.5 Ton', 'Sony TV 43"', 'Philips Mixer Grinder', 'Kent Water Purifier', 'JBL Tune 720BT Bluetooth Headphone', 'Geepas Microwave Oven'];

const make = (count, state) => {
    const items = Array.from({ length: count }, (_, i) => ({
        name: names[i % 8] + (i >= 8 ? ` (${i + 1})` : ''), brand: 'Sample', category: '', quantity: (i % 3) + 1, price: 1999 + i * 700, oldPrice: 2999 + i * 700
    }));
    const subtotal = items.reduce((s, i) => s + i.price * i.quantity, 0);
    return {
        invoiceNo: 'HH/26-27/000001', invoiceDate: new Date(), orderId: 'HH1796294220653', date: new Date(),
        items, subtotal, discount: 0, couponCode: 'HOME10', couponDiscount: 500, shipping: 0, total: subtotal - 500,
        customer: { name: 'Ayan Nath', email: 'test@example.com', phone: '9999999999' },
        address: { name: 'Ayan Nath', phone: '9999999999', address: '16 Sodepur K.K. Road', city: 'Kolkata', state, pincode: '700082', country: 'India' },
        paymentMethod: 'Online Payment', paymentStatus: 'Paid', paidAt: new Date(), paymentId: 'pay_TEST123456'
    };
};

(async () => {
    fs.writeFileSync('test-invoice-same-state.pdf', await buildInvoice(make(25, 'West Bengal')));   // CGST + SGST, two pages
    fs.writeFileSync('test-invoice-other-state.pdf', await buildInvoice(make(3, 'Maharashtra')));   // IGST, one page
    console.log('Saved test-invoice-same-state.pdf and test-invoice-other-state.pdf');
})();