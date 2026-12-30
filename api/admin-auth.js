// api/admin-auth.js
// Verifikasi akses Admin + Notifikasi Telegram

function escapeHTML(value) {
  return String(value ?? '').replace(/[&<>"']/g, char => ({
    '&': '&amp;',
    '<': '&lt;',
    '>': '&gt;',
    '"': '&quot;',
    "'": '&#39;'
  })[char]);
}

async function sendTelegram(text, env) {
  const token = env.TELEGRAM_TOKEN;
  const chatId = env.TELEGRAM_CHAT_ID;

  if (!token || !chatId) return;

  try {
    await fetch(`https://api.telegram.org/bot${token}/sendMessage`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        chat_id: chatId,
        text,
        parse_mode: 'HTML'
      })
    });
  } catch (err) {
    console.error('Telegram error:', err);
  }
}

export default async (request, env) => {
  const headers = {
    'Access-Control-Allow-Origin': '*',
    'Access-Control-Allow-Methods': 'POST, OPTIONS',
    'Access-Control-Allow-Headers': 'Content-Type',
    'Content-Type': 'application/json'
  };

  if (request.method === 'OPTIONS') {
    return new Response(null, { headers });
  }

  if (request.method !== 'POST') {
    return new Response(JSON.stringify({
      error: 'Method not allowed'
    }), { status: 405, headers });
  }

  let body;

  try {
    body = await request.json();
  } catch {
    return new Response(JSON.stringify({
      error: 'Invalid request'
    }), { status: 400, headers });
  }

  const key1 = String(body.key1 || '');
  const key2 = String(body.key2 || '');

  if (!key1 || !key2) {
    return new Response(JSON.stringify({
      error: 'Kedua kunci wajib diisi'
    }), { status: 400, headers });
  }

  const valid =
    key1 === env.ADMIN_KEY_1 &&
    key2 === env.ADMIN_KEY_2;

  if (!valid) {
    const ip =
      request.headers.get('cf-connecting-ip') ||
      request.headers.get('x-forwarded-for') ||
      'Unknown';

    const device =
      request.headers.get('user-agent') || 'Unknown';

    const time = new Date().toLocaleString('id-ID', {
      timeZone: 'Asia/Jakarta'
    });

    const message =
  `🚨 <b>PERCOBAAN LOGIN ADMIN GAGAL</b>\n\n` +
  `⚠️ <b>Status:</b> Password salah\n` +
  `🌐 <b>IP Address:</b> ${escapeHTML(ip)}\n` +
  `📱 <b>Device:</b> ${escapeHTML(device.substring(0, 300))}\n` +
  `⏰ <b>Waktu:</b> ${escapeHTML(time)} WIB\n\n` +
  `🔐 Seseorang mencoba masuk ke Admin Panel.`;

    await sendTelegram(message, env);

    return new Response(JSON.stringify({
      success: false,
      error: 'Kunci admin salah!'
    }), { status: 401, headers });
  }

  return new Response(JSON.stringify({
    success: true,
    message: 'Verifikasi admin berhasil!'
  }), { status: 200, headers });
};
