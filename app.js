let currentLang = 'hi';

// भाषा बदलने का फंक्शन (Hindi / English)
function toggleLanguage() {
    currentLang = currentLang === 'hi' ? 'en' : 'hi';
    const btn = document.getElementById('langToggle');
    btn.innerText = currentLang === 'hi' ? 'English' : 'हिंदी';

    document.querySelectorAll('[data-hi]').forEach(el => {
        el.innerText = el.getAttribute(`data-${currentLang}`);
    });
}

// स्लॉट काउंटर अपडेट करना (Demo / API से जुड़ेगा)
async function loadTournamentStats() {
    const slotEl = document.getElementById('slots-counter');
    try {
        const res = await fetch('/api/status');
        if (res.ok) {
            const data = await res.json();
            slotEl.innerText = `Slots: ${data.confirmedCount || 0}/50`;
            return;
        }
    } catch (e) {
        // अगर अभी API नहीं जुड़ी है तो डिफ़ॉल्ट दिखाए
    }
    slotEl.innerText = 'Slots: 0/50 (Demo)';
}

// रजिस्ट्रेशन फॉर्म सबमिट करना
document.getElementById('registrationForm').addEventListener('submit', async function(e) {
    e.preventDefault();
    
    const btn = document.getElementById('submitBtn');
    const msgBox = document.getElementById('messageBox');
    
    const payload = {
        player_name: document.getElementById('playerName').value.trim(),
        freefire_uid: document.getElementById('ffUid').value.trim(),
        ign: document.getElementById('ign').value.trim(),
        whatsapp: document.getElementById('whatsapp').value.trim()
    };

    if (payload.freefire_uid.length < 6) {
        showMessage('❌ कृपया सही Free Fire UID डालें।', true);
        return;
    }

    btn.disabled = true;
    btn.innerText = currentLang === 'hi' ? 'प्रोसेस हो रहा है...' : 'Processing...';

    try {
        const response = await fetch('/api/register', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify(payload)
        });

        const result = await response.json();

        if (response.ok) {
            showMessage(`
                ✅ <strong>रजिस्ट्रेशन दर्ज हो गया!</strong><br>
                नाम: ${payload.player_name} (${payload.ign})<br>
                पेमेंट स्टेटस: <span style="color:#eab308;">PENDING (Demo Mode)</span><br>
                स्लॉट नंबर: <strong>पेमेंट वेरिफिकेशन के बाद मिलेगा</strong><br><br>
                <button class="btn-gold-small" disabled style="opacity:0.6; cursor:not-allowed;">Pay ₹21 (Disabled in Demo Mode)</button>
            `, false);
            document.getElementById('registrationForm').reset();
        } else {
            showMessage(`❌ ${result.error || 'रजिस्ट्रेशन विफल रहा।'}`, true);
        }
    } catch (err) {
        showMessage('⚠️ सर्वर से संपर्क नहीं हो पाया। कृपया सुनिश्चित करें कि Vercel और Supabase सेटअप पूरा है।', true);
    } finally {
        btn.disabled = false;
        btn.innerText = currentLang === 'hi' ? 'रजिस्टर करें और आगे बढ़ें (₹21)' : 'Register & Proceed (₹21)';
    }
});

// खिलाड़ी का स्टेटस और Room ID चेक करना
async function checkStatus() {
    const uid = document.getElementById('searchUid').value.trim();
    const resultDiv = document.getElementById('statusResult');
    
    if (!uid) {
        alert('कृपया अपनी Free Fire UID डालें');
        return;
    }

    resultDiv.classList.remove('hidden');
    resultDiv.innerHTML = 'खोजा जा रहा है...';

    try {
        const res = await fetch(`/api/status?uid=${encodeURIComponent(uid)}`);
        const data = await res.json();

        if (!res.ok || !data.player) {
            resultDiv.innerHTML = '❌ इस UID से कोई रजिस्ट्रेशन नहीं मिला।';
            return;
        }

        const p = data.player;
        const roomInfo = data.room && data.room.is_published && p.payment_status === 'success'
            ? `<div style="margin-top:10px; padding:10px; background:#000; border:1px solid #4ade80; border-radius:6px;">
                🎮 <strong>Room ID:</strong> ${data.room.room_id}<br>
                🔑 <strong>Password:</strong> ${data.room.room_password}
               </div>`
            : `<p style="color:#a1a1aa; font-size:12px; margin-top:8px;">🔒 Room ID और Password मैच से पहले केवल कन्फर्म खिलाड़ियों को दिखेगा।</p>`;

        resultDiv.innerHTML = `
            <strong>खिलाड़ी:</strong> ${p.ign} (${p.player_name})<br>
            <strong>पेमेंट स्टेटस:</strong> ${p.payment_status.toUpperCase()}<br>
            <strong>स्लॉट नंबर:</strong> ${p.slot_number ? '#' + p.slot_number : 'Pending'}
            ${roomInfo}
        `;
    } catch (e) {
        resultDiv.innerHTML = '⚠️ अभी स्टेटस उपलब्ध नहीं है (बैकएंड कनेक्ट होना बाकी है)।';
    }
}

function showMessage(html, isError) {
    const msgBox = document.getElementById('messageBox');
    msgBox.classList.remove('hidden');
    msgBox.style.borderColor = isError ? '#ef4444' : '#d4af37';
    msgBox.innerHTML = html;
}

loadTournamentStats();
