import { createClient } from '@supabase/supabase-js';

const SUPABASE_URL = process.env.SUPABASE_URL;
const SUPABASE_SERVICE_KEY = process.env.SUPABASE_SERVICE_ROLE_KEY;
const SUPABASE_ANON_KEY = process.env.SUPABASE_ANON_KEY;

function getServiceClient() {
    if (!SUPABASE_URL || !SUPABASE_SERVICE_KEY) {
        throw new Error('Missing SUPABASE_URL or SUPABASE_SERVICE_ROLE_KEY environment variable');
    }
    return createClient(SUPABASE_URL, SUPABASE_SERVICE_KEY, {
        auth: { persistSession: false, autoRefreshToken: false }
    });
}

async function isAuthorizedAdmin(req, supabase) {
    const authHeader = req.headers.authorization || req.headers.Authorization || '';
    const token = authHeader.startsWith('Bearer ') ? authHeader.slice(7).trim() : '';
    if (!token) return { ok: false, email: null };

    const authClient = createClient(SUPABASE_URL, SUPABASE_ANON_KEY || SUPABASE_SERVICE_KEY, {
        auth: { persistSession: false, autoRefreshToken: false }
    });

    const { data, error } = await authClient.auth.getUser(token);
    if (error || !data?.user) {
        return { ok: false, email: null };
    }

    const email = (data.user.email || '').toLowerCase();
    const allowedAdmins = (process.env.ADMIN_EMAILS || '')
        .split(',')
        .map(s => s.trim().toLowerCase())
        .filter(Boolean);

    if (allowedAdmins.length > 0 && !allowedAdmins.includes(email)) {
        return { ok: false, email };
    }

    return { ok: true, email: email || data.user.id };
}

function generateRefundCode() {
    const rand = Math.floor(100000 + Math.random() * 900000);
    return `REO-RF-${rand}`;
}

async function writeRefundLog(supabase, payload) {
    const { error } = await supabase.from('refund_logs').insert([payload]);
    if (error) {
        console.error('Failed to write refund_logs:', error);
    }
}

async function verifyRegistrationAndPayment(supabase, freefireUid, paymentId) {
    const { data: rows, error } = await supabase
        .from('registrations')
        .select('*')
        .eq('freefire_uid', String(freefireUid).trim());

    if (error) {
        return { ok: false, code: 'DB_ERROR', message: 'Transaction सत्यापन में सर्वर त्रुटि हुई।' };
    }

    if (!rows || rows.length === 0) {
        return {
            ok: false,
            code: 'REG_NOT_FOUND',
            message: 'इस Free Fire UID का कोई रजिस्ट्रेशन रिकॉर्ड नहीं मिला।'
        };
    }

    const normalizedInputTx = String(paymentId || '').trim().toLowerCase();
    const matchedReg = rows.find(r => {
        const tx = String(r.transaction_id || r.payment_id || r.order_id || '').trim().toLowerCase();
        return tx && tx === normalizedInputTx;
    });

    if (!matchedReg) {
        return {
            ok: false,
            code: 'PAYMENT_MISMATCH',
            message: 'दिया गया Payment / Transaction ID इस UID के रजिस्ट्रेशन से मेल नहीं खाता।'
        };
    }

    const status = String(matchedReg.payment_status || '').trim().toLowerCase();
    if (status !== 'success' && status !== 'paid' && status !== 'completed') {
        return {
            ok: false,
            code: 'PAYMENT_NOT_SUCCESSFUL',
            message: `इस रजिस्ट्रेशन का पेमेंट स्टेटस "${matchedReg.payment_status || 'pending'}" है। केवल सफल (success) पेमेंट के लिए रिफंड अनुरोध मान्य है।`
        };
    }

    const resolvedTxId = String(
        matchedReg.transaction_id || matchedReg.payment_id || matchedReg.order_id || paymentId
    ).trim();

    return {
        ok: true,
        registration: matchedReg,
        verifiedPaymentId: resolvedTxId,
        amountInr: Number(matchedReg.amount || matchedReg.amount_inr || 21)
    };
}

async function processGatewayHookPlaceholder({ refundRequest, action, adminEmail }) {
    return {
        gateway_mode: refundRequest.gateway_mode || 'manual_review_ready',
        gateway_refund_id: refundRequest.gateway_refund_id || null,
        gateway_status: action === 'approved' ? 'queued_for_payout' : refundRequest.gateway_status || null,
        note: `Hook ready for authorized gateway (${adminEmail})`
    };
}

export default async function handler(req, res) {
    res.setHeader('Content-Type', 'application/json');

    if (req.method !== 'POST') {
        return res.status(405).json({ error: 'Method not allowed. Use POST.' });
    }

    let supabase;
    try {
        supabase = getServiceClient();
    } catch (err) {
        return res.status(500).json({ error: err.message });
    }

    const body = req.body || {};
    const action = String(body.action || '').trim();

    try {
        if (action === 'submit_request') {
            const player_name = String(body.player_name || '').trim();
            const freefire_uid = String(body.freefire_uid || '').trim();
            const ign = String(body.ign || '').trim();
            const whatsapp = String(body.whatsapp || '').trim();
            const payment_id = String(body.payment_id || '').trim();
            const reason_category = String(body.reason_category || '').trim();
            const reason_details = String(body.reason_details || '').trim();

            if (!player_name || !freefire_uid || !ign || !whatsapp || !payment_id || !reason_category || !reason_details) {
                return res.status(400).json({ error: 'कृपया सभी आवश्यक फ़ील्ड सही से भरें।' });
            }

            if (!/^[0-9]{10}$/.test(whatsapp)) {
                return res.status(400).json({ error: 'कृपया वैध 10 अंकों का WhatsApp नंबर दर्ज करें।' });
            }

            const verification = await verifyRegistrationAndPayment(supabase, freefire_uid, payment_id);
            if (!verification.ok) {
                await writeRefundLog(supabase, {
                    refund_code: 'UNVERIFIED',
                    freefire_uid,
                    payment_id,
                    event_type: 'verification_failed',
                    to_status: 'rejected_check',
                    actor_type: 'player',
                    actor_id: freefire_uid,
                    message: verification.message,
                    metadata: { reason_code: verification.code }
                });
                return res.status(400).json({ error: verification.message, code: verification.code });
            }

            const { data: existing, error: dupErr } = await supabase
                .from('refund_requests')
                .select('id, refund_code, status')
                .eq('payment_id', verification.verifiedPaymentId)
                .in('status', ['pending', 'approved', 'processing', 'completed'])
                .limit(1);

            if (dupErr) {
                return res.status(500).json({ error: 'Duplicate refund जांच में त्रुटि हुई।' });
            }

            if (existing && existing.length > 0) {
                return res.status(409).json({
                    error: `इस Transaction ID के लिए पहले से एक Refund Request (${existing[0].refund_code} - ${existing[0].status}) मौजूद है।`
                });
            }

            const refund_code = generateRefundCode();
            const insertPayload = {
                refund_code,
                freefire_uid,
                player_name,
                ign,
                whatsapp,
                payment_id: verification.verifiedPaymentId,
                registration_id: verification.registration.id ? String(verification.registration.id) : null,
                amount_inr: verification.amountInr,
                reason_category,
                reason_details,
                status: 'pending',
                gateway_mode: 'manual_review_ready',
                gateway_status: 'awaiting_admin_review'
            };

            const { data: created, error: insertErr } = await supabase
                .from('refund_requests')
                .insert([insertPayload])
                .select()
                .single();

            if (insertErr) {
                if (insertErr.code === '23505') {
                    return res.status(409).json({
                        error: 'इस पेमेंट/UID के लिए पहले से रिफंड अनुरोध दर्ज है।'
                    });
                }
                return res.status(500).json({ error: 'Refund Request सहेजने में त्रुटि हुई।' });
            }

            await writeRefundLog(supabase, {
                refund_request_id: created.id,
                refund_code: created.refund_code,
                freefire_uid: created.freefire_uid,
                payment_id: created.payment_id,
                event_type: 'request_submitted',
                from_status: null,
                to_status: 'pending',
                actor_type: 'player',
                actor_id: freefire_uid,
                message: `Refund request ${created.refund_code} submitted after payment verification.`,
                metadata: { reason_category, amount_inr: created.amount_inr }
            });

            return res.status(201).json({
                ok: true,
                refund_code: created.refund_code,
                status: created.status,
                request: created
            });
        }

        if (action === 'track_request') {
            const query = String(body.query || '').trim();
            if (!query) {
                return res.status(400).json({ error: 'कृपया Free Fire UID या Refund Code दर्ज करें।' });
            }

            const isCode = query.toUpperCase().startsWith('REO-RF-');
            const { data: requests, error: reqErr } = await supabase
                .from('refund_requests')
                .select('*')
                .eq(isCode ? 'refund_code' : 'freefire_uid', isCode ? query.toUpperCase() : query)
                .order('created_at', { ascending: false });

            if (reqErr) {
                return res.status(500).json({ error: 'स्टेटस खोजने में त्रुटि हुई।' });
            }

            if (!requests || requests.length === 0) {
                return res.status(404).json({ error: 'इस UID या Refund Code के लिए कोई Refund Request नहीं मिली।' });
            }

            const codes = requests.map(r => r.refund_code);
            const { data: logs } = await supabase
                .from('refund_logs')
                .select('*')
                .in('refund_code', codes)
                .order('created_at', { ascending: false });

            return res.status(200).json({
                ok: true,
                requests,
                logs: logs || []
            });
        }

        if (action === 'list_all') {
            const adminCheck = await isAuthorizedAdmin(req, supabase);
            if (!adminCheck.ok) {
                return res.status(401).json({ error: 'Unauthorized admin access.' });
            }

            const statusFilter = String(body.status || 'all').trim().toLowerCase();
            let q = supabase.from('refund_requests').select('*').order('created_at', { ascending: false });
            if (statusFilter && statusFilter !== 'all') {
                q = q.eq('status', statusFilter);
            }

            const { data: requests, error: listErr } = await q;
            if (listErr) {
                return res.status(500).json({ error: 'Failed to load refund requests.' });
            }

            const { data: logs, error: logErr } = await supabase
                .from('refund_logs')
                .select('*')
                .order('created_at', { ascending: false })
                .limit(100);

            if (logErr) {
                return res.status(500).json({ error: 'Failed to load refund logs.' });
            }

            return res.status(200).json({
                ok: true,
                requests: requests || [],
                logs: logs || []
            });
        }

        if (action === 'update_status') {
            const adminCheck = await isAuthorizedAdmin(req, supabase);
            if (!adminCheck.ok) {
                return res.status(401).json({ error: 'Unauthorized admin access.' });
            }

            const id = String(body.id || '').trim();
            const nextStatus = String(body.status || '').trim().toLowerCase();
            const admin_note = String(body.admin_note || '').trim();

            const allowedStatuses = ['pending', 'approved', 'rejected', 'processing', 'completed', 'failed'];
            if (!id || !allowedStatuses.includes(nextStatus)) {
                return res.status(400).json({ error: 'Invalid refund ID or status.' });
            }

            const { data: current, error: getErr } = await supabase
                .from('refund_requests')
                .select('*')
                .eq('id', id)
                .single();

            if (getErr || !current) {
                return res.status(404).json({ error: 'Refund request not found.' });
            }

            const hookResult = await processGatewayHookPlaceholder({
                refundRequest: current,
                action: nextStatus,
                adminEmail: adminCheck.email
            });

            const updatePayload = {
                status: nextStatus,
                admin_note: admin_note || current.admin_note || null,
                reviewed_by: adminCheck.email,
                reviewed_at: new Date().toISOString(),
                updated_at: new Date().toISOString(),
                gateway_mode: hookResult.gateway_mode,
                gateway_refund_id: hookResult.gateway_refund_id,
                gateway_status: hookResult.gateway_status
            };

            const { data: updated, error: updErr } = await supabase
                .from('refund_requests')
                .update(updatePayload)
                .eq('id', id)
                .select()
                .single();

            if (updErr) {
                return res.status(500).json({ error: 'Failed to update refund status.' });
            }

            await writeRefundLog(supabase, {
                refund_request_id: updated.id,
                refund_code: updated.refund_code,
                freefire_uid: updated.freefire_uid,
                payment_id: updated.payment_id,
                event_type: `status_${nextStatus}`,
                from_status: current.status,
                to_status: nextStatus,
                actor_type: 'admin',
                actor_id: adminCheck.email,
                message: admin_note
                    ? `Status changed from ${current.status} to ${nextStatus}. Note: ${admin_note}`
                    : `Status changed from ${current.status} to ${nextStatus}.`,
                metadata: {
                    gateway_mode: hookResult.gateway_mode,
                    gateway_status: hookResult.gateway_status
                }
            });

            return res.status(200).json({
                ok: true,
                request: updated
            });
        }

        return res.status(400).json({ error: 'Unsupported action.' });
    } catch (err) {
        console.error('Refund API error:', err);
        return res.status(500).json({ error: 'Internal server error in /api/refund.' });
    }
}
