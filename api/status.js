import { createClient } from '@supabase/supabase-js';

const supabase = createClient(
  process.env.SUPABASE_URL,
  process.env.SUPABASE_SERVICE_ROLE_KEY
);

export default async function handler(req, res) {
  if (req.method !== 'GET') {
    return res.status(405).json({ error: 'Method not allowed' });
  }

  try {
    const { uid } = req.query;

    // 1. Fetch tournament details including title & winners
    const { data: tournament, error: tourneyError } = await supabase
      .from('tournaments')
      .select('id, title, max_players, room_id, room_password, is_published, winner_1, winner_2, winner_3')
      .limit(1)
      .single();

    if (tourneyError || !tournament) {
      return res.status(500).json({ error: 'Failed to load tournament details' });
    }

    // 2. Count confirmed players
    const { count: confirmedCount, error: countError } = await supabase
      .from('registrations')
      .select('*', { count: 'exact', head: true })
      .eq('tournament_id', tournament.id)
      .eq('payment_status', 'success');

    if (countError) {
      return res.status(500).json({ error: 'Failed to fetch slot count' });
    }

    const responseData = {
      tournament_title: tournament.title || 'REO Free Fire Solo Tournament',
      confirmedCount: confirmedCount || 0,
      max_players: tournament.max_players || 50,
      winners: {
        first: tournament.winner_1 || null,
        second: tournament.winner_2 || null,
        third: tournament.winner_3 || null
      },
      player: null,
      room: null
    };

    // 3. If UID is provided, fetch player status & Room ID if published
    if (uid) {
      const cleanUid = String(uid).trim();
      const { data: player } = await supabase
        .from('registrations')
        .select('player_name, freefire_uid, ign, payment_status, slot_number')
        .eq('tournament_id', tournament.id)
        .eq('freefire_uid', cleanUid)
        .maybeSingle();

      if (player) {
        responseData.player = {
          player_name: player.player_name,
          freefire_uid: player.freefire_uid,
          ign: player.ign,
          payment_status: player.payment_status,
          slot_number: player.slot_number
        };

        if (tournament.is_published && player.payment_status === 'success') {
          responseData.room = {
            is_published: true,
            room_id: tournament.room_id,
            room_password: tournament.room_password
          };
        }
      }
    }

    return res.status(200).json(responseData);
  } catch (err) {
    console.error('Status API error:', err);
    return res.status(500).json({ error: 'Internal server error' });
  }
}
