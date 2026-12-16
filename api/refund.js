// /api/refund.js
import { createClient } from '@supabase/supabase-js';

const SUPABASE_URL = process.env.SUPABASE_URL;
const SUPABASE_SERVICE_ROLE_KEY = process.env.SUPABASE_SERVICE_ROLE_KEY;
const SUPABASE_ANON_KEY = process.env.SUPABASE_ANON_KEY;

// Optional: future Razorpay credentials (kept safe; no fake refund claimed when absent)
const RAZORPAY_KEY_ID = process.env.RAZORPAY_KEY_ID || '';
const RAZORPAY_KEY_SECRET = process.env.RAZORPAY_KEY_SECRET || '';
const ENABLE_LIVE_GATEWAY_REFUND = process.env.ENABLE_LIVE_GATEWAY_REFUND === 'true';

function getAdminSupabase() {
    if (!SUPABASE_URL || !SUPABASE_SERVICE_ROLE_KEY) {
        throw new Error('Supabase server environment variables are not configured.');
    }
    return createClient(SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY, {
        auth: { persistSession: false }
    });
}

async function verifyAdminRequest(req) {
    const authHeader = req.headers.authorization || '';
    const token = authHeader.startsWith('Bearer ') ? authHeader.slice(7).trim() : '';
    if (!token || !SUPABASE_URL || !SUPABASE_ANON_KEY) {
        return { ok: false, error: 'Unauthorized: Admin token required.' };
    }

    const authClient = createClient(SUPABASE_URL, SUPABASE_ANON_KEY, {
        auth: { persistSession: false }
    });
    const { data, error } = await authClient.auth.getUser(token);
    if (error || !data?.user) {
        return { ok: false, error: 'Invalid or expired admin session.' };
    }

    return { ok: true, user: data.user };
}

function generateRefundCode() {
    const rand = Math.floor(100000 + Math.random() * 900000);
    return `REO-RF-${rand}`;
}

async function writeRefundLog(supabase, entry) {
    const { error } = await supabase.from('refund_logs').insert({
        refund_request_id: entry.refund_request_id,
        refund_code: entry.refund_code,
        event_type: entry.event_type,
        from_status: entry.from_status || null,
        to_status: entry.to_status || null,
        actor_type: entry.actor_type || 'system',
        actor_id: entry.actor_id || null,
        message: entry.message,
        metadata: entry.metadata || {}
    });
    if (error) {
        console.error('Failed to write refund_logs:', error.message);
    }
}

/**
 * Future Razorpay Refund Hook:
 * Jab live Razorpay credentials + refund/payout permissions configure honge,
 * tab yahan real Razorpay Refund API call integrate ki ja sakegi.
 * Bina credentials ke yeh kabhi fake refund ya live payout ka daawa nahi karta.
 */
async function processGatewayRefund(refundRecord) {
    const hasCredentials = Boolean(RAZORPAY_KEY_ID && RAZORPAY_KEY_SECRET);

    if (!ENABLE_LIVE_GATEWAY_REFUND || !hasCredentials) {
        return {
            attempted: false,
            liveExecuted: false,
            nextStatus: 'approved',
            gatewayMode: 'manual_review_ready',
            gatewayRefundId: null,
            gatewayStatus: 'pending_gateway_credentials',
            logEvent: 'APPROVED_MANUAL_QUEUE',
            message:
                'Refund request approved in system. Live gateway refund is not executed because live gateway credentials/permissions are not active.'
        };
    }

    // Future Live Razorpay Refund Integration point:
    // POST https://api.razorpay.com/v1/payments/${refundRecord.payment_id}/refund
    // with Basic Auth (RAZORPAY_KEY_ID:RAZORPAY_KEY_SECRET) and amount in paise.
    return {
        attempted: true,
        liveExecuted: false,
        nextStatus: 'approved',
        gatewayMode: 'razorpay_ready',
        gatewayRefundId: null,
        gatewayStatus: 'hook_ready_awaiting_activation',
        logEvent: 'GATEWAY_HOOK_READY',
        message:
            'Gateway refund hook reached. Confirm live Razorpay refund API execution before enabling automatic settlement.'
    };
}

export default async function handler(req, res) {
    res.setHeader('Content-Type', 'application/json');

    try {
        const supabase = getAdminSupabase();

        // 1. Player Refund Tracking (GET ?uid=... or ?code=...)
        if (req.method === 'GET') {
            const uid = String(req.query.uid || '').trim();
            const code = String(req.query.code || '').trim().toUpperCase();

            if (!uid && !code) {
                return res.status(400).json({ error: 'Free Fire UID या Refund Code आवश्यक है।' });
            }

            let query = supabase
                .from('refund_requests')
                .select(
                    'id, refund_code, freefire_uid, player_name, ign, payment_id, amount_inr, reason_category, reason_details, status, gateway_mode, gateway_status, admin_note, created_at, updated_at, reviewed_at'
                )
                .order('created_at', { ascending: false });

            if (code) {
                query = query.eq('refund_code', code);
            } else {
                query = query.eq('freefire_uid', uid);
            }

            const { data: requests, error } = await query.limit(20);
            if (error) {
                return res.status(500).json({ error: 'Refund status fetch करने में त्रुटि हुई।' });
            }

            const ids = (requests || []).map(r => r.id);
            let logsByRequest = {};

            if (ids.length > 0) {
                const { data: logs } = await supabase
                    .from('refund_logs')
                    .select('refund_request_id, event_type, to_status, message, created_at')
                    .in('refund_request_id', ids)
                    .order('created_at', { ascending: true });

                for (const l of logs || []) {
                    if (!logsByRequest[l.refund_request_id]) {
                        logsByRequest[l.refund_request_id] = [];
                    }
                    logsByRequest[l.refund_request_id].push(l);
                }
            }

            const enriched = (requests || []).map(r => ({
                ...r,
                history: logsByRequest[r.id] || []
            }));

            return res.status(200).json({ refunds: enriched });
        }

        if (req.method !== 'POST') {
            return res.status(405).json({ error: 'Method not allowed' });
        }

        const body = req.body || {};
        const action = body.action;

        // 2. Player Submit Refund Request
        if (action === 'create_request') {
            const freefireUid = String(body.freefire_uid || '').trim();
            const playerName = String(body.player_name || '').trim();
            const ign = String(body.ign || '').trim();
            const whatsapp = String(body.whatsapp || '').trim();
            const paymentId = String(body.payment_id || '').trim();
            const reasonCategory = String(body.reason_category || '').trim();
            const reasonDetails = String(body.reason_details || '').trim();

            if (!freefireUid || freefireUid.length < 6) {
                return res.status(400).json({ error: 'मान्य Free Fire UID आवश्यक है।' });
            }
            if (!playerName || !ign || !/^[0-9]{10}$/.test(whatsapp)) {
                return res.status(400).json({ error: 'नाम, IGN और 10 अंकों का WhatsApp नंबर सही से भरें।' });
            }
            if (!paymentId || paymentId.length < 4) {
                return res.status(400).json({ error: 'मान्य Payment / Transaction ID आवश्यक है।' });
            }
            if (!reasonDetails || reasonDetails.length < 10) {
                return res.status(400).json({ error: 'कृपया रिफंड का कारण स्पष्ट रूप से (कम से कम 10 अक्षर) लिखें।' });
            }

            // Transaction & Registration Verification against existing registrations table
            const { data: regRecord, error: regError } = await supabase
                .from('registrations')
                .select('freefire_uid, player_name, ign, payment_status, payment_id, order_id')
                .eq('freefire_uid', freefireUid)
                .maybeSingle();

            if (regError) {
                return res.status(500).json({ error: 'Transaction सत्यापन में सर्वर त्रुटि हुई।' });
            }
            if (!regRecord) {
                return res.status(404).json({ error: 'इस Free Fire UID का कोई रजिस्ट्रेशन रिकॉर्ड नहीं मिला।' });
            }
            if (regRecord.payment_status !== 'success') {
                return res.status(400).json({
                    error: 'केवल सफल (SUCCESS) भुगतान वाले रजिस्ट्रेशन के लिए ही Refund Request दर्ज की जा सकती है।'
                });
            }
            if (!regRecord.payment_id || regRecord.payment_id.trim() !== paymentId) {
                return res.status(400).json({
                    error: 'दिया गया Payment / Transaction ID इस UID के सत्यापित भुगतान रिकॉर्ड से मेल नहीं खाता।'
                });
            }

            // Duplicate Refund Prevention
            const { data: existingRefund } = await supabase
                .from('refund_requests')
                .select('id, refund_code, status')
                .eq('payment_id', paymentId)
                .in('status', ['pending', 'approved', 'processing', 'completed'])
                .maybeSingle();

            if (existingRefund) {
                return res.status(409).json({
                    error: `इस Transaction ID के लिए पहले से एक Refund Request (${existingRefund.refund_code} - ${existingRefund.status.toUpperCase()}) मौजूद है।`
                });
            }

            const refundCode = generateRefundCode();
            const amountInr = 21; // Tournament entry fee in INR

            const { data: created, error: insertError } = await supabase
                .from('refund_requests')
                .insert({
                    refund_code: refundCode,
                    freefire_uid: freefireUid,
                    player_name: playerName,
                    ign: ign,
                    whatsapp: whatsapp,
                    payment_id: paymentId,
                    order_id: regRecord.order_id || null,
                    amount_inr: amountInr,
                    reason_category: reasonCategory || 'other',
                    reason_details: reasonDetails,
                    status: 'pending',
                    gateway_mode: 'manual_review_ready',
                    gateway_status: 'awaiting_admin_review'
                })
                .select()
                .single();

            if (insertError) {
                if (insertError.code === '23505') {
                    return res.status(409).json({
                        error: 'Duplicate Refund Prevention: इस Payment ID पर पहले से refund प्रक्रिया सक्रिय है।'
                    });
                }
                return res.status(500).json({ error: 'Refund Request सहेजने में त्रुटि हुई।' });
            }

            await writeRefundLog(supabase, {
                refund_request_id: created.id,
                refund_code: created.refund_code,
                event_type: 'REQUEST_CREATED',
                from_status: null,
                to_status: 'pending',
                actor_type: 'player',
                actor_id: freefireUid,
                message: `Refund request submitted for Payment ID ${paymentId} (₹${amountInr}). Transaction verified against registration.`,
                metadata: { reason_category: created.reason_category, payment_id: paymentId }
            });

            return res.status(201).json({
                success: true,
                refund: created
            });
        }

        // 3. Admin Actions (Require authenticated Supabase Admin user)
        const adminCheck = await verifyAdminRequest(req);
        if (!adminCheck.ok) {
            return res.status(401).json({ error: adminCheck.error });
        }

        if (action === 'list_all') {
            const statusFilter = String(body.status || 'all').trim().toLowerCase();

            let reqQuery = supabase
                .from('refund_requests')
                .select('*')
                .order('created_at', { ascending: false })
                .limit(100);

            if (statusFilter && statusFilter !== 'all') {
                reqQuery = reqQuery.eq('status', statusFilter);
            }

            const { data: requests, error: reqErr } = await reqQuery;
            if (reqErr) {
                return res.status(500).json({ error: 'Refund requests लोड नहीं हो सकीं।' });
            }

            const { data: logs, error: logErr } = await supabase
                .from('refund_logs')
                .select('*')
                .order('created_at', { ascending: false })
                .limit(100);

            if (logErr) {
                return res.status(500).json({ error: 'Refund logs लोड नहीं हो सके।' });
            }

            return res.status(200).json({
                requests: requests || [],
                logs: logs || []
            });
        }

        if (action === 'update_status') {
            const refundId = String(body.id || '').trim();
            const targetStatus = String(body.status || '').trim().toLowerCase();
            const adminNote = String(body.admin_note || '').trim();

            if (!refundId || !['pending', 'approved', 'rejected'].includes(targetStatus)) {
                return res.status(400).json({ error: 'मान्य Refund ID और Status (pending / approved / rejected) आवश्यक है।' });
            }

            const { data: currentReq, error: fetchErr } = await supabase
                .from('refund_requests')
                .select('*')
                .eq('id', refundId)
                .single();

            if (fetchErr || !currentReq) {
                return res.status(404).json({ error: 'Refund request नहीं मिली।' });
            }

            // Prevent approving an already completed or rejected record blindly without explicit re-review
            if (currentReq.status === 'completed' && targetStatus !== 'completed') {
                return res.status(409).json({
                    error: 'Completed refund का status बदला नहीं जा सकता।'
                });
            }

            let finalStatus = targetStatus;
            let gatewayMode = currentReq.gateway_mode;
            let gatewayRefundId = currentReq.gateway_refund_id;
            let gatewayStatus = currentReq.gateway_status;
            let logEvent = `STATUS_${targetStatus.toUpperCase()}`;
            let logMessage = `Admin updated status from ${currentReq.status} to ${targetStatus}.`;

            if (targetStatus === 'approved') {
                const gwResult = await processGatewayRefund(currentReq);
                finalStatus = gwResult.nextStatus;
                gatewayMode = gwResult.gatewayMode;
                gatewayRefundId = gwResult.gatewayRefundId;
                gatewayStatus = gwResult.gatewayStatus;
                logEvent = gwResult.logEvent;
                logMessage = `${gwResult.message}${adminNote ? ' Note: ' + adminNote : ''}`;
            } else if (targetStatus === 'rejected') {
                gatewayStatus = 'rejected_by_admin';
                logMessage = `Refund request rejected by admin.${adminNote ? ' Reason/Note: ' + adminNote : ''}`;
            } else if (targetStatus === 'pending') {
                gatewayStatus = 'awaiting_admin_review';
                logMessage = `Refund request moved back to pending.${adminNote ? ' Note: ' + adminNote : ''}`;
            }

            const { data: updated, error: updateErr } = await supabase
                .from('refund_requests')
                .update({
                    status: finalStatus,
                    gateway_mode: gatewayMode,
                    gateway_refund_id: gatewayRefundId,
                    gateway_status: gatewayStatus,
                    admin_note: adminNote || currentReq.admin_note,
                    reviewed_by: adminCheck.user.email || adminCheck.user.id,
                    reviewed_at: new Date().toISOString()
                })
                .eq('id', refundId)
                .select()
                .single();

            if (updateErr) {
                return res.status(500).json({ error: 'Refund status अपडेट करने में त्रुटि हुई।' });
            }

            await writeRefundLog(supabase, {
                refund_request_id: currentReq.id,
                refund_code: currentReq.refund_code,
                event_type: logEvent,
                from_status: currentReq.status,
                to_status: finalStatus,
                actor_type: 'admin',
                actor_id: adminCheck.user.email || adminCheck.user.id,
                message: logMessage,
                metadata: {
                    payment_id: currentReq.payment_id,
                    gateway_mode: gatewayMode,
                    gateway_status: gatewayStatus
                }
            });

            return res.status(200).json({
                success: true,
                refund: updated
            });
        }

        return res.status(400).json({ error: 'अमान्य action।' });
    } catch (err) {
        console.error('Refund API error:', err);
        return res.status(500).json({ error: err.message || 'Internal server error' });
    }
}
