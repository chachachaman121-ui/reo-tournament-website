const { createClient } = require('@supabase/supabase-js');
const crypto = require('crypto');

module.exports = async (req, res) => {
    // जब तक कानूनी और पेमेंट गेटवे की लिखित अनुमति न मिले, यह हमेशा बंद (Disabled) रहेगा
    if (process.env.PAYMENTS_ENABLED !== 'true') {
        return res.status(403).json({
            error: 'Payment webhook is currently disabled (DEMO MODE).'
        });
    }

    if (req.method !== 'POST') {
        return res.status(405).json({ error: 'Method not allowed' });
    }

    try {
        // पेमेंट गेटवे सिग्नेचर वेरिफिकेशन (भविष्य के लिए)
        const signature = req.headers['x-razorpay-signature'] || req.headers['x-webhook-signature'];
        const secret = process.env.PAYMENT_WEBHOOK_SECRET;

        if (!signature || !secret) {
            return res.status(401).json({ error: 'Missing signature or secret' });
        }

        const expectedSig = crypto
            .createHmac('sha256', secret)
            .update(JSON.stringify(req.body))
            .digest('hex');

        if (signature !== expectedSig) {
            return res.status(401).json({ error: 'Invalid payment signature' });
        }

        const { freefire_uid, amount, status, transaction_id } = req.body;

        // केवल ₹21 और 'captured'/'success' पेमेंट ही मान्य होगा
        if (Number(amount) !== 21 || status !== 'success') {
            return res.status(400).json({ error: 'Invalid payment amount or status' });
        }

        const supabase = createClient(
            process.env.SUPABASE_URL,
            process.env.SUPABASE_SERVICE_ROLE_KEY
        );

        // Atomic Slot Allocation (SQL Function के ज़रिए सुरक्षित स्लॉट आवंटन)
        const { data, error } = await supabase.rpc('confirm_payment_and_assign_slot', {
            p_uid: String(freefire_uid),
            p_txn_id: String(transaction_id || '')
        });

        if (error) {
            return res.status(400).json({ error: error.message });
        }

        return res.status(200).json({ success: true, slot: data });
    } catch (err) {
        return res.status(500).json({ error: 'Webhook processing error' });
    }
};
