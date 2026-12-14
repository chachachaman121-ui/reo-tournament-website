const { createClient } = require('@supabase/supabase-js');

module.exports = async (req, res) => {
    if (req.method !== 'POST') {
        return res.status(405).json({ error: 'Method not allowed' });
    }

    const supabaseAdmin = createClient(
        process.env.SUPABASE_URL,
        process.env.SUPABASE_SERVICE_ROLE_KEY
    );

    const { action } = req.body || {};

    // 1. एडमिन लॉगिन (Supabase Authentication का उपयोग करके)
    if (action === 'login') {
        const { email, password } = req.body;
        const { data, error } = await supabaseAdmin.auth.signInWithPassword({ email, password });
        if (error || !data.session) {
            return res.status(401).json({ error: 'गलत ईमेल या पासवर्ड!' });
        }
        return res.status(200).json({ token: data.session.access_token });
    }

    // अन्य सभी कामों के लिए टोकन वेरिफिकेशन अनिवार्य
    const authHeader = req.headers.authorization || '';
    const token = authHeader.replace('Bearer ', '');
    if (!token) return res.status(401).json({ error: 'Unauthorized' });

    const { data: userData, error: authError } = await supabaseAdmin.auth.getUser(token);
    if (authError || !userData?.user) {
        return res.status(401).json({ error: 'Invalid session' });
    }

    try {
        // टूर्नामेंट रिकॉर्ड प्राप्त करें
        const { data: tournament } = await supabaseAdmin
            .from('tournaments')
            .select('*')
            .ilike('title', '%REO Free Fire Solo Tournament%')
            .limit(1)
            .single();

        // 2. सारा डेटा भेजें
        if (action === 'get_data') {
            const { data: players } = await supabaseAdmin
                .from('registrations')
                .select('*')
                .order('created_at', { ascending: true });

            return res.status(200).json({ players: players || [], tournament });
        }

        // 3. Room ID & Password अपडेट करें
        if (action === 'update_room') {
            const { room_id, room_password, is_published } = req.body;
            if (!tournament) return res.status(404).json({ error: 'Tournament not found' });

            const { error } = await supabaseAdmin
                .from('tournaments')
                .update({ room_id, room_password, is_published: !!is_published })
                .eq('id', tournament.id);

            if (error) return res.status(500).json({ error: error.message });
            return res.status(200).json({ success: true });
        }

        // 4. विजेताओं की घोषणा करें
        if (action === 'update_winners') {
            const { winner_1, winner_2, winner_3 } = req.body;
            if (!tournament) return res.status(404).json({ error: 'Tournament not found' });

            const { error } = await supabaseAdmin
                .from('tournaments')
                .update({ winner_1, winner_2, winner_3 })
                .eq('id', tournament.id);

            if (error) return res.status(500).json({ error: error.message });
            return res.status(200).json({ success: true });
        }

        // 5. खिलाड़ी को रिजेक्ट करें
        if (action === 'reject_player') {
            const { id } = req.body;
            const { error } = await supabaseAdmin
                .from('registrations')
                .update({ payment_status: 'rejected', slot_number: null })
                .eq('id', id);

            if (error) return res.status(500).json({ error: error.message });
            return res.status(200).json({ success: true });
        }

        // 6. स्लॉट नंबर असाइन करें (डुप्लीकेट स्लॉट चेक के साथ)
        if (action === 'set_slot') {
            const { id, slot_number } = req.body;
            if (!slot_number || slot_number < 1 || slot_number > 50) {
                return res.status(400).json({ error: 'स्लॉट 1 से 50 के बीच होना चाहिए।' });
            }

            const { data: taken } = await supabaseAdmin
                .from('registrations')
                .select('id')
                .eq('slot_number', slot_number)
                .neq('id', id)
                .limit(1);

            if (taken && taken.length > 0) {
                return res.status(400).json({ error: `स्लॉट #${slot_number} पहले से किसी और को मिला हुआ है!` });
            }

            const { error } = await supabaseAdmin
                .from('registrations')
                .update({ slot_number })
                .eq('id', id);

            if (error) return res.status(500).json({ error: error.message });
            return res.status(200).json({ success: true });
        }

        return res.status(400).json({ error: 'Unknown action' });
    } catch (err) {
        return res.status(500).json({ error: 'Server error' });
    }
};
