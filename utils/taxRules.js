// GST rates and HSN codes of the products, found from the product name.
// The rates are the ones in force after 22 September 2025 (most home appliances: 18%).
// Please check every code and rate with your accountant, and change this table when the law changes.
const RULES = [
    [/refrigerator|fridge|freezer/i, '8418', 18],
    [/washing machine|washer/i, '8450', 18],
    [/air ?conditioner|\bac\b|split ac|window ac/i, '8415', 18],
    [/television|\btv\b|\bled\b|\blcd\b/i, '8528', 18],
    [/microwave|\boven\b|air ?fryer|kettle|toaster|induction|\biron\b|geyser|water heater|room heater|hair ?dryer|straightener/i, '8516', 18],
    [/mixer|grinder|juicer|blender|chopper|food processor/i, '8509', 18],
    [/vacuum/i, '8508', 18],
    [/purifier/i, '8421', 18],
    [/headphone|earphone|earbud|neckband|speaker|soundbar|home theat/i, '8518', 18],
    [/\bfan\b/i, '8414', 18],
    [/trimmer|shaver|clipper|epilator/i, '8510', 18]
];

// HSN code and GST rate of one order line (a line can also carry its own hsn and gstRate)
const taxOf = (item) => {
    if (item.hsn || item.gstRate != null) return { hsn: String(item.hsn || ''), rate: Number(item.gstRate ?? 18) };
    const hit = RULES.find(([pattern]) => pattern.test(`${item.name || ''} ${item.category || ''}`));
    return hit ? { hsn: hit[1], rate: hit[2] } : { hsn: '', rate: 18 };
};

// GST state codes (the first two digits of a GSTIN)
const STATES = {
    '01': 'Jammu and Kashmir', '02': 'Himachal Pradesh', '03': 'Punjab', '04': 'Chandigarh', '05': 'Uttarakhand', '06': 'Haryana',
    '07': 'Delhi', '08': 'Rajasthan', '09': 'Uttar Pradesh', '10': 'Bihar', '11': 'Sikkim', '12': 'Arunachal Pradesh',
    '13': 'Nagaland', '14': 'Manipur', '15': 'Mizoram', '16': 'Tripura', '17': 'Meghalaya', '18': 'Assam', '19': 'West Bengal',
    '20': 'Jharkhand', '21': 'Odisha', '22': 'Chhattisgarh', '23': 'Madhya Pradesh', '24': 'Gujarat',
    '26': 'Dadra and Nagar Haveli and Daman and Diu', '27': 'Maharashtra', '29': 'Karnataka', '30': 'Goa', '31': 'Lakshadweep',
    '32': 'Kerala', '33': 'Tamil Nadu', '34': 'Puducherry', '35': 'Andaman and Nicobar Islands', '36': 'Telangana',
    '37': 'Andhra Pradesh', '38': 'Ladakh'
};

const stateCode = (name) =>
    Object.keys(STATES).find((code) => STATES[code].toLowerCase() === String(name || '').trim().toLowerCase()) || '';
const stateName = (code) => STATES[code] || '';

module.exports = { taxOf, stateCode, stateName };