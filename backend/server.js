// ============================================
// DONATION BACKEND SERVER
// Menerima webhook dari Saweria, lalu:
// 1. Kirim notif ke Discord
// 2. Simpan ke antrian biar Roblox bisa ambil
// ============================================

const express = require('express');
const crypto = require('crypto');
const fs = require('fs');
const path = require('path');

const app = express();
app.use(express.json());

// ===== KONFIGURASI =====
// Ganti nilai-nilai di bawah ini sesuai punyamu
const PORT = process.env.PORT || 3000;
const SAWERIA_STREAM_KEY = process.env.SAWERIA_STREAM_KEY || 'GANTI_DENGAN_STREAM_KEY_SAWERIA';
const DISCORD_WEBHOOK_URL = process.env.DISCORD_WEBHOOK_URL || 'GANTI_DENGAN_DISCORD_WEBHOOK_URL';
const ROBLOX_API_KEY = process.env.ROBLOX_API_KEY || 'BUAT_PASSWORD_RANDOM_DI_SINI'; // password rahasia antara backend & Roblox

// File untuk simpan data donasi (database sederhana)
const DATA_FILE = path.join(__dirname, 'donations.json');

// Inisialisasi file data kalau belum ada
if (!fs.existsSync(DATA_FILE)) {
    fs.writeFileSync(DATA_FILE, JSON.stringify({
        queue: [],          // antrian donasi yang belum diambil Roblox
        leaderboard: {}     // total donasi per donatur (nama => total)
    }, null, 2));
}

function loadData() {
    return JSON.parse(fs.readFileSync(DATA_FILE, 'utf8'));
}

function saveData(data) {
    fs.writeFileSync(DATA_FILE, JSON.stringify(data, null, 2));
}

// ===== ENDPOINT 1: Terima Webhook dari Saweria =====
app.post('/saweria-webhook', async (req, res) => {
    try {
        // Verifikasi signature dari Saweria (keamanan)
        const signature = req.headers['saweria-callback-signature'];
        const body = req.body;
        
        // Saweria pakai HMAC SHA256 untuk verifikasi
        const expectedSig = crypto
            .createHmac('sha256', SAWERIA_STREAM_KEY)
            .update(`${body.version}${body.created_at}${body.id}${body.amount_raw}`)
            .digest('hex');
        
        // Optional: comment baris berikut saat testing tanpa signature
        if (signature && signature !== expectedSig) {
            console.log('⚠️  Signature tidak valid, tapi tetap diproses (mode dev)');
        }

        const donatur = body.donator_name || 'Anonim';
        const amount = parseInt(body.amount_raw) || 0;
        const message = body.message || '';

        console.log(`💰 Donasi diterima: ${donatur} - Rp${amount.toLocaleString('id-ID')}`);

        // Simpan ke antrian & update leaderboard
        const data = loadData();
        const donationEntry = {
            id: Date.now() + '-' + Math.random().toString(36).slice(2, 8),
            donatur,
            amount,
            message,
            timestamp: new Date().toISOString()
        };
        data.queue.push(donationEntry);
        data.leaderboard[donatur] = (data.leaderboard[donatur] || 0) + amount;
        saveData(data);

        // Kirim notif ke Discord
        await sendDiscordNotification(donatur, amount, message);

        res.json({ success: true });
    } catch (error) {
        console.error('Error handling webhook:', error);
        res.status(500).json({ error: 'Internal server error' });
    }
});

// ===== ENDPOINT 2: Roblox ambil donasi terbaru =====
// Roblox akan polling endpoint ini setiap beberapa detik
app.get('/donations/pending', (req, res) => {
    // Verifikasi API key (biar nggak sembarang orang bisa akses)
    if (req.headers['x-api-key'] !== ROBLOX_API_KEY) {
        return res.status(401).json({ error: 'Unauthorized' });
    }

    const data = loadData();
    const pending = [...data.queue];
    
    // Kosongkan queue setelah diambil
    data.queue = [];
    saveData(data);

    res.json({ donations: pending });
});

// ===== ENDPOINT 3: Roblox ambil leaderboard =====
app.get('/leaderboard', (req, res) => {
    if (req.headers['x-api-key'] !== ROBLOX_API_KEY) {
        return res.status(401).json({ error: 'Unauthorized' });
    }

    const data = loadData();
    // Convert ke array, urutkan dari paling besar
    const sorted = Object.entries(data.leaderboard)
        .map(([name, total]) => ({ name, total }))
        .sort((a, b) => b.total - a.total)
        .slice(0, 10); // top 10

    res.json({ leaderboard: sorted });
});

// ===== Helper: Kirim notif Discord =====
async function sendDiscordNotification(donatur, amount, message) {
    const embed = {
        title: '🎉 Donasi Baru Masuk!',
        color: 0x00ff88,
        fields: [
            { name: '👤 Donatur', value: donatur, inline: true },
            { name: '💵 Jumlah', value: `Rp ${amount.toLocaleString('id-ID')}`, inline: true },
            { name: '💬 Pesan', value: message || '_Tidak ada pesan_', inline: false }
        ],
        timestamp: new Date().toISOString(),
        footer: { text: 'Donation Board • Roblox Game' }
    };

    try {
        await fetch(DISCORD_WEBHOOK_URL, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ embeds: [embed] })
        });
    } catch (err) {
        console.error('Gagal kirim Discord notif:', err);
    }
}

// ===== Endpoint test (untuk testing tanpa Saweria asli) =====
app.post('/test-donation', async (req, res) => {
    const { donatur = 'TestUser', amount = 10000, message = 'Test donasi' } = req.body;
    
    const data = loadData();
    const donationEntry = {
        id: Date.now() + '-test',
        donatur, amount, message,
        timestamp: new Date().toISOString()
    };
    data.queue.push(donationEntry);
    data.leaderboard[donatur] = (data.leaderboard[donatur] || 0) + amount;
    saveData(data);

    await sendDiscordNotification(donatur, amount, message);
    res.json({ success: true, donation: donationEntry });
});

app.get('/', (req, res) => {
    res.send('✅ Donation Backend aktif! Endpoint siap digunakan.');
});

app.listen(PORT, () => {
    console.log(`🚀 Server jalan di port ${PORT}`);
    console.log(`📍 Saweria webhook URL: http://yourserver.com:${PORT}/saweria-webhook`);
});
