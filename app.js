let currentLang = 'hi';
let latestWinnersData = null;
let latestMatchTitle = 'REO Free Fire Solo Tournament';

// Razorpay स्क्रिप्ट को लोड करने का 100% सही फंक्शन
function ensureRazorpayLoaded() {
    return new Promise((resolve, reject) => {
        if (typeof Razorpay !== 'undefined') {
            resolve();
            return;
        }
        const script = document.createElement('script');
        const rzpHost = ['checkout', 'razorpay', 'com'].join('.');
        script.src = 'https://' + rzpHost + '/v1/checkout.js';

        script.onload = () => resolve();
        script.onerror = () => reject(new Error('Razorpay script failed to load'));
        document.head.appendChild(script);
    });
}
ensureRazorpayLoaded().catch(() => {});

// Winner string से Name और Contact (Instagram या WhatsApp) अलग करना
function parseWinnerInfo(rawValue) {
    const text = String(rawValue || '').trim();
    const parts = text.split('|');
    const name = (parts[0] || '').trim();
    let contactValue = '';
    let contactType = '';

    if (parts[1]) {
        const rawContact = parts[1].trim();
        if (/^(ig|insta|instagram)\b/i.test(rawContact) || rawContact.includes('@')) {
            contactType = 'insta';
            contactValue = rawContact.replace(/^(ig|insta|instagram)\s*:?\s*/i, '').trim();
            if (contactValue && !contactValue.startsWith('@')) {
                contactValue = '@' + contactValue;
            }
        } else if (/^(wa|whatsapp)\b/i.test(rawContact)) {
            contactType = 'wa';
            contactValue = rawContact.replace(/^(wa|whatsapp)\s*:?\s*/i, '').trim();
        } else {
            contactValue = rawContact;
            contactType = /[a-zA-Z]/.test(rawContact) ? 'insta' : 'wa';
        }
    }

    return { name, contactType, contactValue };
}

// पिछले मैच के विजेता और मैच का नाम रेंडर करना
function renderWinnersSection() {
    const matchNameEl = document.getElementById('winnerMatchName');
    const titleDisplayEl = document.getElementById('tournamentTitleDisplay');
    const winnersListEl = document.getElementById('winnersList');

    if (matchNameEl) {
        matchNameEl.innerText = latestMatchTitle;
    }
    if (titleDisplayEl) {
        titleDisplayEl.innerText = latestMatchTitle;
    }
    if (!winnersListEl) return;

    const w = latestWinnersData || {};
    const entries = [
        { medal: '🥇', label: '1st Winner', value: w.first },
        { medal: '🥈', label: '2nd Winner', value: w.second },
        { medal: '🥉', label: '3rd Winner', value: w.third }
    ].filter(item => item.value && String(item.value).trim() !== '');

    if (entries.length === 0) {
        winnersListEl.innerHTML = `<p style="color:#a1a1aa; font-size:14px;">${
            currentLang === 'hi'
                ? 'अभी इस मैच के विजेता घोषित नहीं हुए हैं।'
                : 'Winners for this match have not been announced yet.'
        }</p>`;
        return;
    }

    winnersListEl.innerHTML = entries.map(item => {
        const info = parseWinnerInfo(item.value);
        let contactHtml = '';

        if (info.contactValue) {
            if (info.contactType === 'insta') {
                const igLabel = currentLang === 'hi' ? 'Instagram ID' : 'Instagram ID';
                contactHtml = `<div style="font-size:12px; color:#d4d4d8; margin-top:4px;">📸 ${igLabel}: <span style="color:#facc15;">${info.contactValue}</span></div>`;
            } else {
                const waLabel = currentLang === 'hi' ? 'WhatsApp' : 'WhatsApp';
                contactHtml = `<div style="font-size:12px; color:#d4d4d8; margin-top:4px;">📱 ${waLabel}: <span style="color:#4ade80;">${info.contactValue}</span></div>`;
            }
        }

        return `
            <div style="padding:10px 12px; margin-bottom:8px; background:rgba(212,175,55,0.08); border:1px solid rgba(212,175,55,0.3); border-radius:8px;">
                <div style="display:flex; justify-content:space-between; align-items:center; gap:10px; flex-wrap:wrap;">
                    <span><strong>${item.medal} ${item.label}:</strong></span>
                    <span style="color:#facc15; font-weight:600; word-break:break-word;">${info.name}</span>
                </div>
                ${contactHtml}
            </div>
        `;
    }).join('');
}

// भाषा बदलने का फंक्शन (Hindi / English)
function toggleLanguage() {
    currentLang = currentLang === 'hi' ? 'en' : 'hi';
    const btn = document.getElementById('langToggle');
    btn.innerText = currentLang === 'hi' ? 'English' : 'हिंदी';

    document.querySelectorAll('[data-hi]').forEach(el => {
        el.innerText = el.getAttribute(`data-${currentLang}`);
    });

    renderWinnersSection();
}

// स्लॉट काउंटर और विजेता डेटा अपडेट करना
async function loadTournamentStats() {
    const slotEl = document.getElementById('slots-counter');
    try {
        const res = await fetch('/api/status');
        if (res.ok) {
            const data = await res.json();
            slotEl.innerText = `Slots: ${data.confirmedCount || 0}/50`;
            if (data.tournament_title) {
                latestMatchTitle = data.tournament_title;
            }
            latestWinnersData = data.winners || null;
            renderWinnersSection();
            return;
        }
    } catch (e) {}
    slotEl.innerText = 'Slots: 0/50';
    renderWinnersSection();
}

// रजिस्ट्रेशन और पेमेंट शुरू करना
document.getElementById('registrationForm').addEventListener('submit', async function(e) {
    e.preventDefault();

    const termsCheckbox = document.getElementById('agreeTerms');
    if (termsCheckbox && !termsCheckbox.checked) {
        showMessage('❌ कृपया आगे बढ़ने से पहले Terms & Conditions स्वीकार करें।', true);
        termsCheckbox.focus();
        return;
    }
    
    const btn = document.getElementById('submitBtn');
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
    btn.innerText = currentLang === 'hi' ? '⏳ प्रोसेस हो रहा है...' : '⏳ Processing...';

    try {
        const regRes = await fetch('/api/register', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify(payload)
        });
        const regData = await regRes.json();

        if (!regRes.ok) {
            showMessage(`❌ ${regData.error || 'रजिस्ट्रेशन विफल रहा।'}`, true);
            return;
        }

        await startRazorpayPayment(payload.freefire_uid);
    } catch (err) {
        showMessage('⚠️ सर्वर से संपर्क नहीं हो पाया।', true);
    } finally {
        btn.disabled = false;
        btn.innerText = currentLang === 'hi' ? 'रजिस्टर करें और ₹21 पेमेंट करें' : 'Register & Pay ₹21';
    }
});

// Razorpay पेमेंट बॉक्स खोलना और वेरिफाई करना
async function startRazorpayPayment(uid, btnEl) {
    if (btnEl) {
        btnEl.disabled = true;
        btnEl.innerText = '⏳ खुल रहा है...';
    }
    showMessage('⏳ पेमेंट गेटवे खुल रहा है, कृपया प्रतीक्षा करें...', false);

    try {
        await ensureRazorpayLoaded();

        const orderRes = await fetch('/api/payment', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ action: 'create_order', freefire_uid: uid })
        });
        const orderData = await orderRes.json();

        if (!orderRes.ok) {
            showMessage(`❌ ${orderData.error || 'पेमेंट ऑर्डर नहीं बन सका।'}`, true);
            return;
        }

        const options = {
            key: orderData.key_id,
            amount: orderData.amount,
            currency: 'INR',
            name: 'Royal Esports Organization',
            description: 'REO Free Fire Solo Tournament Entry (₹21)',
            order_id: orderData.order_id,
            prefill: {
                name: orderData.player_name,
                contact: orderData.whatsapp
            },
            theme: { color: '#d4af37' },
            handler: async function (response) {
                showMessage('🔄 पेमेंट वेरिफाई हो रहा है और आपका स्लॉट बुक किया जा रहा है...', false);

                const verifyRes = await fetch('/api/payment', {
                    method: 'POST',
                    headers: { 'Content-Type': 'application/json' },
                    body: JSON.stringify({
                        action: 'verify_payment',
                        freefire_uid: uid,
                        razorpay_order_id: response.razorpay_order_id,
                        razorpay_payment_id: response.razorpay_payment_id,
                        razorpay_signature: response.razorpay_signature
                    })
                });
                const verifyData = await verifyRes.json();

                if (verifyRes.ok && verifyData.success) {
                    showMessage(`
                        🎉 <strong>पेमेंट सफल और स्लॉट कन्फर्म!</strong><br>
                        आपका स्लॉट नंबर: <strong style="color:#4ade80; font-size:18px;">#${verifyData.slot_number}</strong><br>
                        Transaction ID: <small>${verifyData.payment_id}</small>
                    `, false);
                    document.getElementById('registrationForm').reset();
                    loadTournamentStats();
                    checkStatus();
                } else {
                    showMessage(`❌ पेमेंट वेरिफिकेशन में समस्या: ${verifyData.error}`, true);
                }
            }
        };

        const rzp = new Razorpay(options);
        rzp.on('payment.failed', function (response) {
            showMessage(`❌ पेमेंट विफल रहा (Failed): ${response.error.description}<br><br>
                <button onclick="startRazorpayPayment('${uid}', this)" class="btn-gold-small">दोबारा पेमेंट करें (Pay ₹21)</button>`, true);
        });
        rzp.open();

        showMessage(`
            ✅ पेमेंट बॉक्स खुल गया है! अगर बंद हो जाए तो नीचे बटन दबाएं:<br><br>
            <button onclick="startRazorpayPayment('${uid}', this)" class="btn-gold-small">Pay ₹21 Now</button>
        `, false);

    } catch (e) {
        showMessage('⚠️ पेमेंट गेटवे लोड करने में त्रुटि हुई: ' + e.message, true);
    } finally {
        if (btnEl) {
            btnEl.disabled = false;
            btnEl.innerText = 'Pay ₹21 Now';
        }
    }
}

// खिलाड़ी का स्टेटस, पेमेंट और Room ID चेक करना
async function checkStatus() {
    const uidInput = document.getElementById('searchUid');
    const uid = uidInput.value.trim();
    const resultDiv = document.getElementById('statusResult');
    const searchBtn = document.querySelector('.search-box button');
    
    if (!uid) {
        alert('कृपया अपनी Free Fire UID डालें');
        return;
    }

    if (searchBtn) {
        searchBtn.disabled = true;
        searchBtn.innerText = '⏳...';
    }
    resultDiv.classList.remove('hidden');
    resultDiv.innerHTML = '⏳ खोजा जा रहा है...';

    try {
        const res = await fetch(`/api/status?uid=${encodeURIComponent(uid)}`);
        const data = await res.json();

        if (!res.ok || !data.player) {
            resultDiv.innerHTML = '❌ इस UID से कोई रजिस्ट्रेशन नहीं मिला।';
            return;
        }

        const p = data.player;
        const payBtn = p.payment_status !== 'success' && p.payment_status !== 'rejected'
            ? `<div style="margin-top:10px;"><button onclick="startRazorpayPayment('${p.freefire_uid}', this)" class="btn-gold-small">Pay ₹21 Now</button></div>`
            : '';

        const roomInfo = data.room && data.room.is_published && p.payment_status === 'success'
            ? `<div style="margin-top:10px; padding:10px; background:#000; border:1px solid #4ade80; border-radius:6px;">
                🎮 <strong>Room ID:</strong> ${data.room.room_id}<br>
                🔑 <strong>Password:</strong> ${data.room.room_password}
               </div>`
            : `<p style="color:#a1a1aa; font-size:12px; margin-top:8px;">🔒 Room ID और Password मैच से पहले केवल कन्फर्म खिलाड़ियों को दिखेगा।</p>`;

        resultDiv.innerHTML = `
            <strong>खिलाड़ी:</strong> ${p.ign} (${p.player_name})<br>
            <strong>पेमेंट स्टेटस:</strong> <span style="color:${p.payment_status === 'success' ? '#4ade80' : '#eab308'}">${p.payment_status.toUpperCase()}</span><br>
            <strong>स्लॉट नंबर:</strong> ${p.slot_number ? '#' + p.slot_number : 'Pending'}
            ${payBtn}
            ${roomInfo}
        `;
    } catch (e) {
        resultDiv.innerHTML = '⚠️ अभी स्टेटस उपलब्ध नहीं है।';
    } finally {
        if (searchBtn) {
            searchBtn.disabled = false;
            searchBtn.innerText = currentLang === 'hi' ? 'खोजें' : 'Check';
        }
    }
}

function showMessage(html, isError) {
    const msgBox = document.getElementById('messageBox');
    msgBox.classList.remove('hidden');
    msgBox.style.borderColor = isError ? '#ef4444' : '#d4af37';
    msgBox.innerHTML = html;
    msgBox.scrollIntoView({ behavior: 'smooth', block: 'center' });
}

loadTournamentStats();
