const Razorpay = require('razorpay');
const crypto = require('crypto');
const { createClient } = require('@supabase/supabase-js');

module.exports = async (req, res) => {
    if (req.method !== 'POST') {
        return res.status(405).json({ error: 'Method not allowed' });
    }

    const { action, freefire_uid } = req.body || {};

    if (!process.env.RAZORPAY_KEY_ID || !process.env.RAZORPAY_KEY_SECRET) {
        return res.status(500).json({ error: 'Razorpay keys are not configured on server.' });
    }

    const razorpay = new Razorpay({
        key_id: process.env.RAZORPAY_KEY_ID,
        key_secret: process.env.RAZORPAY_KEY_SECRET
    });

    const supabase = createClient(
        process.env.SUPABASE_URL,
        process.env.SUPABASE_SERVICE_ROLE_KEY
    );

    try {
        // 1. नया ₹21 का पेमेंट ऑर्डर बनाना
        if (action === 'create_order') {
            if (!freefire_uid) {
                return res.status(400).json({ error: 'Free Fire UID आवश्यक है।' });
            }

            // खिलाड़ी और स्लॉट की उपलब्धता जाँचें
            const { data: player } = await supabase
                .from('registrations')
                .select('id, player_name, whatsapp, payment_status')
                .eq('freefire_uid', String(freefire_uid))
                .limit(1)
                .single();

            if (!player) {
                return res.status(404).json({ error: 'पहले रजिस्ट्रेशन फॉर्म भरें।' });
            }
            if (player.payment_status === 'success') {
                return res.status(400).json({ error: 'आपका पेमेंट पहले से पूरा हो चुका है!' });
            }

            const { count } = await supabase
                .from('registrations')
                .select('*', { count: 'exact', head: true })
                .eq('payment_status', 'success');

            if (count >= 50) {
                return res.status(400).json({ error: 'क्षमा करें! सभी 50 स्लॉट भर चुके हैं।' });
            }

            // ₹21 = 2100 paise (Fixed server-side amount)
            const order = await razorpay.orders.create({
                amount: 2100,
                currency: 'INR',
                receipt: `reo_${freefire_uid}_${Date.now()}`.slice(0, 40)
            });

            return res.status(200).json({
                order_id: order.id,
                amount: order.amount,
                key_id: process.env.RAZORPAY_KEY_ID,
                player_name: player.player_name,
                whatsapp: player.whatsapp
            });
        }

        // 2. पेमेंट पूरा होने पर सिग्नेचर वेरिफाई करके स्लॉट देना
        if (action === 'verify_payment') {
            const { razorpay_order_id, razorpay_payment_id, razorpay_signature } = req.body;

            const bodyStr = razorpay_order_id + '|' + razorpay_payment_id;
            const expectedSignature = crypto
                .createHmac('sha256', process.env.RAZORPAY_KEY_SECRET)
                .update(bodyStr.toString())
                .digest('hex');

            if (expectedSignature !== razorpay_signature) {
                return res.status(400).json({ error: 'पेमेंट सिग्नेचर अमान्य है!' });
            }

            // Atomic Slot Allocation (SQL Function से सुरक्षित स्लॉट देना)
            const { data: slotNumber, error: rpcError } = await supabase.rpc(
                'confirm_payment_and_assign_slot',
                {
                    p_uid: String(freefire_uid),
                    p_txn_id: String(razorpay_payment_id)
                }
            );

            if (rpcError) {
                return res.status(400).json({ error: rpcError.message });
            }

            return res.status(200).json({
                success: true,
                slot_number: slotNumber,
                payment_id: razorpay_payment_id
            });
        }

        return res.status(400).json({ error: 'Invalid action' });
    } catch (err) {
        return res.status(500).json({ error: 'Payment Error: ' + err.message });
    }
};
