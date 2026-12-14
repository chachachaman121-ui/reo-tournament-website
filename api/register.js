const { createClient } = require('@supabase/supabase-js');

// रेट लिमिटिंग (एक IP से बार-बार स्पैम रोकने के लिए)
const rateLimitMap = new Map();

module.exports = async (req, res) => {
    if (req.method !== 'POST') {
        return res.status(405).json({ error: 'Method not allowed' });
    }

    // सामान्य स्पैम सुरक्षा
    const ip = req.headers['x-forwarded-for'] || 'unknown';
    const now = Date.now();
    if (rateLimitMap.has(ip) && now - rateLimitMap.get(ip) < 5000) {
        return res.status(429).json({ error: 'कृपया 5 सेकंड बाद प्रयास करें।' });
    }
    rateLimitMap.set(ip, now);

    const { player_name, freefire_uid, ign, whatsapp } = req.body || {};

    // इनपुट वैलिडेशन
    if (!player_name || !freefire_uid || !ign || !whatsapp) {
        return res.status(400).json({ error: 'सभी जानकारी भरना अनिवार्य है।' });
    }
    if (!/^\d{6,15}$/.test(String(freefire_uid))) {
        return res.status(400).json({ error: 'Free Fire UID केवल 6 से 15 अंकों का नंबर होना चाहिए।' });
    }
    if (!/^\d{10}$/.test(String(whatsapp))) {
        return res.status(400).json({ error: 'कृपया 10 अंकों का सही WhatsApp नंबर डालें।' });
    }

    try {
        const supabase = createClient(
            process.env.SUPABASE_URL,
            process.env.SUPABASE_SERVICE_ROLE_KEY
        );

        // 1. टूर्नामेंट खोजें
        const { data: tournament } = await supabase
            .from('tournaments')
            .select('id, max_players')
            .ilike('title', '%REO Free Fire Solo Tournament%')
            .limit(1)
            .single();

        const tournamentId = tournament ? tournament.id : null;
        const maxPlayers = tournament?.max_players || 50;

        // 2. कुल रजिस्ट्रेशन गिनें (अधिकतम 50)
        const { count } = await supabase
            .from('registrations')
            .select('*', { count: 'exact', head: true })
            .neq('payment_status', 'rejected');

        if (count >= maxPlayers) {
            return res.status(400).json({ error: 'क्षमा करें! सभी 50 स्लॉट भर चुके हैं।' });
        }

        // 3. डुप्लीकेट UID चेक करें
        const { data: existing } = await supabase
            .from('registrations')
            .select('id')
            .eq('freefire_uid', String(freefire_uid))
            .limit(1);

        if (existing && existing.length > 0) {
            return res.status(400).json({ error: 'यह Free Fire UID पहले से रजिस्टर्ड है!' });
        }

        // 4. सुरक्षित एंट्री सेव करें (Demo Mode - पेमेंट Pending रहेगा और स्लॉट खाली रहेगा)
        const insertData = {
            player_name: String(player_name).slice(0, 60),
            freefire_uid: String(freefire_uid),
            ign: String(ign).slice(0, 40),
            whatsapp: String(whatsapp),
            payment_status: 'pending',
            slot_number: null
        };
        if (tournamentId) insertData.tournament_id = tournamentId;

        const { error: insertError } = await supabase
            .from('registrations')
            .insert([insertData]);

        if (insertError) {
            return res.status(500).json({ error: 'डेटाबेस में सेव करने में त्रुटि हुई।' });
        }

        return res.status(200).json({ success: true, message: 'Registration recorded in Demo Mode' });
    } catch (err) {
        return res.status(500).json({ error: 'सर्वर त्रुटि।' });
    }
};
