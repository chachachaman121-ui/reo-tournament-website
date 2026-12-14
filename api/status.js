const { createClient } = require('@supabase/supabase-js');

module.exports = async (req, res) => {
    if (req.method !== 'GET') {
        return res.status(405).json({ error: 'Method not allowed' });
    }

    try {
        const supabase = createClient(
            process.env.SUPABASE_URL,
            process.env.SUPABASE_SERVICE_ROLE_KEY
        );

        // कन्फर्म स्लॉट्स गिनें
        const { count: confirmedCount } = await supabase
            .from('registrations')
            .select('*', { count: 'exact', head: true })
            .eq('payment_status', 'success');

        const uid = req.query.uid;
        if (!uid) {
            return res.status(200).json({ confirmedCount: confirmedCount || 0 });
        }

        // खिलाड़ी की जानकारी खोजें
        const { data: player } = await supabase
            .from('registrations')
            .select('player_name, ign, freefire_uid, payment_status, slot_number')
            .eq('freefire_uid', String(uid).trim())
            .limit(1)
            .single();

        if (!player) {
            return res.status(404).json({ error: 'Not found' });
        }

        // Room ID तभी भेजें जब पब्लिश हो और पेमेंट success हो
        let room = { is_published: false };
        if (player.payment_status === 'success') {
            const { data: tourney } = await supabase
                .from('tournaments')
                .select('room_id, room_password, is_published')
                .ilike('title', '%REO Free Fire Solo Tournament%')
                .limit(1)
                .single();

            if (tourney && tourney.is_published) {
                room = {
                    is_published: true,
                    room_id: tourney.room_id,
                    room_password: tourney.room_password
                };
            }
        }

        return res.status(200).json({
            confirmedCount: confirmedCount || 0,
            player,
            room
        });
    } catch (err) {
        return res.status(500).json({ error: 'Server error' });
    }
};
