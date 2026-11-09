require('dotenv').config();
const express = require('express');
const cors = require('cors');

const app = express();
app.set('trust proxy', 1); // real client IP behind Vercel
app.use(cors({ origin: (process.env.FRONTEND_URL || '').split(',') })); // only your website
app.use(express.json());
app.use('/', require('./routes/mailRouter'));

// local run only; Vercel uses the exported app
if (require.main === module) app.listen(process.env.PORT || 5000, () => console.log('Server is running'));

module.exports = app;