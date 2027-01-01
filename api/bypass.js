// api/bypass.js
// Bypass link + Notifikasi Telegram (Cloudflare Workers)

import { Redis } from '@upstash/redis/cloudflare';

// ==========================================
// TANGGAL WIB
// ==========================================
function getWIBDate(date = new Date()) {
  return new Date(date.getTime() + 7 * 60 * 60 * 1000)
    .toISOString()
    .slice(0, 10);
}

const ENDPOINTS = {
  adlink: {
    path: 'adlinksumo',
    domain: 'com'
  },
  sfl: {
    path: 'sfl',
    domain: 'com'
  },
  delta: {
    path: 'izen',
    domain: 'com'
  },
  linkvertise: {
    path: 'linkvertise',
    domain: 'com'
  },
  move2link: {
    path: 'move2link',
    domain: 'com'
  },
  adsafe: {
    path: 'adsafe',
    domain: 'com'
  },
  bicolink: {
    path: 'bicolink',
    domain: 'com'
  },
  link2unlock: {
  path: 'link2unlock',
  domain: 'com'
 },
  sub2unlock: {
    path: 'sub2unlock',
    domain: 'com'
  },
  sub4unlock: {
    path: 'sub4unlock',
    domain: 'com'
  },
  universal: {
    path: 'universal',
    domain: 'com'
  },
  arahlink: {
    path: 'arahlink',
    domain: 'com'
  }
};

// ==========================================
// FUNGSI KIRIM PESAN TELEGRAM
// ==========================================
async function sendTelegram(text, env) {
  const tgToken = env.TELEGRAM_TOKEN;
  const tgChatId = env.TELEGRAM_CHAT_ID;
  if (!tgToken || !tgChatId) return;
  try {
    await fetch(`https://api.telegram.org/bot${tgToken}/sendMessage`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ chat_id: tgChatId, text: text, parse_mode: 'Markdown' })
    });
  } catch (err) {}
}

// Membersihkan HTML dari hasil bypass untuk notifikasi Telegram
function cleanTelegramResult(value) {
  let result = String(value ?? '');

  // Ganti tag <a> dengan URL href-nya
  result = result.replace(
    /<a\b[^>]*href=["']([^"']+)["'][^>]*>[\s\S]*?<\/a>/gi,
    '$1'
  );

  // Hapus seluruh tag HTML lainnya
  result = result.replace(/<[^>]*>/g, '');

  // Decode HTML entities
  result = result
    .replace(/&amp;/g, '&')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&#39;|&apos;/g, "'")
    .replace(/&nbsp;/g, ' ');

  return result.trim();
}

export default async (request, env, ctx) => {
  const cors = {
    'Access-Control-Allow-Origin': '*',
    'Access-Control-Allow-Methods': 'GET, OPTIONS',
    'Access-Control-Allow-Headers': 'x-apikey, Content-Type',
    'Content-Type': 'application/json'
  };

  if (request.method === 'OPTIONS') return new Response(null, { headers: cors });

  const url = new URL(request.url);
  const type = url.searchParams.get('type');
  const targetUrl = url.searchParams.get('url');

  if (!type || !targetUrl || !ENDPOINTS[type]) {
    return new Response(JSON.stringify({ error: 'Invalid request' }), { status: 400, headers: cors });
  }

  let redis;
  try {
    redis = new Redis({ url: env.UPSTASH_REDIS_REST_URL, token: env.UPSTASH_REDIS_REST_TOKEN });
  } catch (e) {
    return new Response(JSON.stringify({ error: 'Redis config error' }), { status: 500, headers: cors });
  }

  // ==========================================
  // PERBAIKAN IP: Pakai cf-connecting-ip
  // ==========================================
  const ip = request.headers.get('cf-connecting-ip') || 
             request.headers.get('x-forwarded-for')?.split(',')[0].trim() || 
             'unknown';

  const endpointConfig = ENDPOINTS[type];

const theresavUrl =
  `https://api.theresav.${endpointConfig.domain}/api/bypass/${endpointConfig.path}?url=${encodeURIComponent(targetUrl)}`;

try {
  const response = await fetch(theresavUrl, {
    method: 'GET',
    headers: endpointConfig.domain === 'com'
  ? {
      'x-api-key': env.THERESAV_API_KEY,
      'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 Chrome/131.0.0.0 Safari/537.36'
    }
  : {
      'x-apikey': env.THERESAV_API_KEY
  }
  });

    const data = await response.text();

    // ==========================================
    // CATAT STATISTIK & NOTIFIKASI TELEGRAM
    // ==========================================
    try {
      const dataJson = JSON.parse(data);
      
      // Perbaikan: Anggap sukses jika ada status:true ATAU ada link hasilnya
      const hasResult = Boolean(
  dataJson &&
  (
    dataJson.bypassed_url ||
    (Array.isArray(dataJson.bypassed_urls) && dataJson.bypassed_urls.length > 0) ||
    dataJson.url ||
    dataJson.result
  )
);

const explicitlyFailed =
  dataJson?.status === false ||
  dataJson?.success === false ||
  Boolean(dataJson?.error);

const isSuccess =
  response.ok &&
  !explicitlyFailed &&
  (
    dataJson?.status === true ||
    dataJson?.success === true ||
    hasResult
  );
      
      if (isSuccess) {
        const today = getWIBDate();
        await redis.incr(`stats_bypass_${today}`);
        await redis.incr(`stats_service_${type}_${today}`);
        await redis.incr(`stats_total_bypass`);
        await redis.incr(`stats_total_service_${type}`);
        
        // Simpan IP User
        if (ip !== 'unknown') await redis.sadd(`stats_users_${today}`, ip);

        // Notif Telegram (Berhasil)
const rawBypassedLink =
  dataJson.bypassed_url ||
  (dataJson.bypassed_urls && dataJson.bypassed_urls[0]) ||
  dataJson.url ||
  dataJson.result ||
  '-';

const bypassedLink = cleanTelegramResult(rawBypassedLink);
const ua = request.headers.get('user-agent') || 'Unknown';
const timeNow = new Date().toLocaleString('id-ID', { timeZone: 'Asia/Jakarta' });

const msg = `✅ *BYPASS BERHASIL*\n\n` +
            `📌 *Service:* ${type.toUpperCase()}\n` +
            `🔗 *URL Asli:* ${targetUrl}\n` +
            `🎯 *URL Hasil:* ${bypassedLink}\n` +
            `🌐 *IP:* ${ip}\n` +
            `📱 *Device:* ${ua.substring(0, 50)}...\n` +
            `⏱️ *Waktu:* ${timeNow}`;

await sendTelegram(msg, env);

      } else if (dataJson && dataJson.error) {
        // Notif Telegram (Gagal)
  const ua = request.headers.get('user-agent') || 'Unknown';
  const timeNow = new Date().toLocaleString('id-ID', { timeZone: 'Asia/Jakarta' });
  
  const msg = `⚠️ *BYPASS GAGAL (THERESAV)*\n\n` +
              `📌 *Service:* ${type.toUpperCase()}\n` +
              `🔗 *URL Asli:* ${targetUrl}\n` +
              `❌ *Pesan:* ${dataJson.error}\n` +
              `🌐 *IP:* ${ip}\n` +
              `📱 *Device:* ${ua.substring(0, 50)}...\n` +
              `⏱️ *Waktu:* ${timeNow}`;
  await sendTelegram(msg, env);
      }
    } catch (logErr) {
      console.error('Log error:', logErr);
    }

    let output = data;

try {
  const jsonData = JSON.parse(data);

  const replaceCreator = (value) => {
    if (Array.isArray(value)) {
      return value.map(replaceCreator);
    }

    if (value && typeof value === 'object') {
      for (const key of Object.keys(value)) {
        if (key.toLowerCase() === 'creator') {
          value[key] = 'secretdev';
        } else {
          value[key] = replaceCreator(value[key]);
        }
      }
    }

    return value;
  };

  output = JSON.stringify(replaceCreator(jsonData));
} catch (e) {}

return new Response(output, {
  status: response.status,
  headers: cors
});

} catch (err) {
  // --- GAGAL TOTAL (Server Crash / Timeout) ---
  const errorText = String(err?.message || 'Unknown error');

  const isBadGateway =
    errorText.includes('502') ||
    errorText.includes('Bad Gateway');

  // Pesan aman untuk pengguna
  const userMessage = isBadGateway
    ? 'Server Theresav sedang sibuk (502). Silakan coba beberapa saat lagi.'
    : 'Terjadi kesalahan pada server. Silakan coba beberapa saat lagi.';

  // Notifikasi Telegram
  const msg =
    `🚨 *BYPASS GAGAL (ERROR SYSTEM)*\n\n` +
    `📌 *Service:* ${String(type).toUpperCase()}\n` +
    `🔗 *Link:* ${String(targetUrl).substring(0, 50)}...\n` +
    `❌ *Error:* ${errorText.substring(0, 500)}\n` +
    `🌐 *IP:* ${String(ip)}`;

  await sendTelegram(msg, env);

  // Balas ke website
  return new Response(
    JSON.stringify({ error: userMessage }),
    {
      status: 500,
      headers: cors
    }
  )
}};