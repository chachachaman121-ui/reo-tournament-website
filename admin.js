let adminToken = localStorage.getItem('reo_admin_token') || '';
let allPlayers = [];

// Winner input boxes ke placeholders update karna
function setupWinnerPlaceholders() {
    const w1 = document.getElementById('winner1');
    const w2 = document.getElementById('winner2');
    const w3 = document.getElementById('winner3');
    if (w1) w1.placeholder = '1st Winner: Name | @insta_id';
    if (w2) w2.placeholder = '2nd Winner: Name | @insta_id';
    if (w3) w3.placeholder = '3rd Winner: Name | @insta_id';
}
setupWinnerPlaceholders();

// Helper: Winner value ko clean format ("Name | IG: @id" ya "Name | WA: number") mein format karna
function formatWinnerEntry(raw) {
    const text = String(raw || '').trim();
    if (!text) return '';
    if (!text.includes('|')) return text;

    const parts = text.split('|');
    const name = (parts[0] || '').trim();
    let contact = (parts[1] || '')
        .replace(/^(ig|insta|instagram|wa|whatsapp)\s*:?\s*/i, '')
        .trim();

    if (!name) return '';
    if (!contact) return name;

    // Agar '@' hai ya letters hain to Instagram, warna WhatsApp
    if (contact.startsWith('@') || /[a-zA-Z]/.test(contact)) {
        const handle = contact.startsWith('@') ? contact : '@' + contact;
        return `${name} | IG: ${handle}`;
    } else {
        return `${name} | WA: ${contact}`;
    }
}

// पेज लोड होते ही चेक करें कि एडमिन लॉगिन है या नहीं
if (adminToken) {
    showDashboard();
}

// एडमिन लॉगिन फॉर्म
document.getElementById('adminLoginForm').addEventListener('submit', async function(e) {
    e.preventDefault();
    const email = document.getElementById('adminEmail').value.trim();
    const password = document.getElementById('adminPassword').value;
    const btn = document.getElementById('loginBtn');
    const errBox = document.getElementById('loginError');

    btn.disabled = true;
    btn.innerText = 'Logging in...';
    errBox.classList.add('hidden');

    try {
        const res = await fetch('/api/admin', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ action: 'login', email, password })
        });
        const data = await res.json();

        if (res.ok && data.token) {
            adminToken = data.token;
            localStorage.setItem('reo_admin_token', adminToken);
            showDashboard();
        } else {
            errBox.innerText = '❌ ' + (data.error || 'Login failed');
            errBox.classList.remove('hidden');
        }
    } catch (err) {
        errBox.innerText = '⚠️ Server error. Check Vercel/Supabase setup.';
        errBox.classList.remove('hidden');
    } finally {
        btn.disabled = false;
        btn.innerText = 'Login to Dashboard';
    }
});

function showDashboard() {
    document.getElementById('loginSection').classList.add('hidden');
    document.getElementById('dashboardSection').classList.remove('hidden');
    document.getElementById('logoutBtn').classList.remove('hidden');
    setupWinnerPlaceholders();
    loadAdminData();
}

function logoutAdmin() {
    localStorage.removeItem('reo_admin_token');
    adminToken = '';
    location.reload();
}

// सारा डेटा लोड करना (Players, Room ID, Winners)
async function loadAdminData() {
    try {
        const res = await fetch('/api/admin', {
            method: 'POST',
            headers: {
                'Content-Type': 'application/json',
                'Authorization': `Bearer ${adminToken}`
            },
            body: JSON.stringify({ action: 'get_data' })
        });

        if (res.status === 401) {
            logoutAdmin();
            return;
        }

        const data = await res.json();
        allPlayers = data.players || [];
        document.getElementById('totalCount').innerText = allPlayers.length;

        if (data.tournament) {
            document.getElementById('roomIdInput').value = data.tournament.room_id || '';
            document.getElementById('roomPassInput').value = data.tournament.room_password || '';
            document.getElementById('publishRoomCheck').checked = !!data.tournament.is_published;
            document.getElementById('winner1').value = data.tournament.winner_1 || '';
            document.getElementById('winner2').value = data.tournament.winner_2 || '';
            document.getElementById('winner3').value = data.tournament.winner_3 || '';
        }

        renderPlayers(allPlayers);
    } catch (e) {
        document.getElementById('playersTableBody').innerHTML = '<tr><td colspan="6">⚠️ Backend not connected yet.</td></tr>';
    }
}

function renderPlayers(players) {
    const tbody = document.getElementById('playersTableBody');
    if (players.length === 0) {
        tbody.innerHTML = '<tr><td colspan="6">No players registered yet.</td></tr>';
        return;
    }

    tbody.innerHTML = players.map(p => `
        <tr>
            <td><strong>${p.slot_number ? '#' + p.slot_number : '-'}</strong></td>
            <td>${p.player_name}<br><small style="color:#d4af37;">${p.ign}</small></td>
            <td>${p.freefire_uid}</td>
            <td>${p.whatsapp}</td>
            <td><span class="badge-status st-${p.payment_status}">${p.payment_status.toUpperCase()}</span></td>
            <td class="action-btns">
                ${p.payment_status !== 'rejected' ? `<button class="btn-xs" style="background:#ef4444;color:#fff;" onclick="updatePlayer('${p.id}', 'reject')">Reject</button>` : ''}
                <button class="btn-xs" style="background:#3f3f46;color:#fff;" onclick="assignManualSlot('${p.id}')">Slot</button>
            </td>
        </tr>
    `).join('');
}

function filterPlayers() {
    const q = document.getElementById('adminSearch').value.toLowerCase();
    const filtered = allPlayers.filter(p => 
        p.player_name.toLowerCase().includes(q) || 
        p.ign.toLowerCase().includes(q) || 
        String(p.freefire_uid).includes(q)
    );
    renderPlayers(filtered);
}

async function saveRoomDetails() {
    const room_id = document.getElementById('roomIdInput').value.trim();
    const room_password = document.getElementById('roomPassInput').value.trim();
    const is_published = document.getElementById('publishRoomCheck').checked;

    const res = await fetch('/api/admin', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'Authorization': `Bearer ${adminToken}` },
        body: JSON.stringify({ action: 'update_room', room_id, room_password, is_published })
    });
    if (res.ok) alert('✅ Room details updated!');
    else alert('❌ Failed to update room.');
}

async function saveWinners() {
    const winner_1 = formatWinnerEntry(document.getElementById('winner1').value);
    const winner_2 = formatWinnerEntry(document.getElementById('winner2').value);
    const winner_3 = formatWinnerEntry(document.getElementById('winner3').value);

    document.getElementById('winner1').value = winner_1;
    document.getElementById('winner2').value = winner_2;
    document.getElementById('winner3').value = winner_3;

    const res = await fetch('/api/admin', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'Authorization': `Bearer ${adminToken}` },
        body: JSON.stringify({ action: 'update_winners', winner_1, winner_2, winner_3 })
    });
    if (res.ok) alert('🏆 Winners details saved!');
    else alert('❌ Failed to save winners.');
}

async function updatePlayer(id, subAction) {
    if (!confirm('Are you sure?')) return;
    const res = await fetch('/api/admin', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'Authorization': `Bearer ${adminToken}` },
        body: JSON.stringify({ action: 'reject_player', id })
    });
    if (res.ok) loadAdminData();
}

async function assignManualSlot(id) {
    const slot = prompt('Enter Slot Number (1 to 50):');
    if (!slot) return;
    const res = await fetch('/api/admin', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'Authorization': `Bearer ${adminToken}` },
        body: JSON.stringify({ action: 'set_slot', id, slot_number: parseInt(slot) })
    });
    const data = await res.json();
    if (res.ok) loadAdminData();
    else alert('❌ ' + (data.error || 'Error setting slot'));
}
