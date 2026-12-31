// api/report.js

import { Redis } from '@upstash/redis/cloudflare';

const SERVICE_NAMES = {
  adlink: 'AdLinkSumo',
  arahlink: 'ArahLink',
  sfl: 'SFL',
  delta: 'Delta',
  linkvertise: 'Linkvertise',
  move2link: 'Move2Link',
  bicolink: 'Bicolink',
  adsafe: 'Adsafe',
  link2unlock: 'Link2Unlock',
  sub2unlock: 'Sub2Unlock',
  sub4unlock: 'Sub4Unlock',
  universal: 'Universal'
};

async function sendTelegram(text, env) {
  const token = env.TELEGRAM_TOKEN;
  const chatId = env.TELEGRAM_CHAT_ID;

  if (!token || !chatId) {
    throw new Error('Konfigurasi Telegram belum tersedia');
  }

  const response = await fetch(
    `https://api.telegram.org/bot${token}/sendMessage`,
    {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        chat_id: chatId,
        text
      })
    }
  );

  if (!response.ok) {
    throw new Error('Gagal mengirim notifikasi Telegram');
  }
}

export default async function(request, env) {
  const cors = {
    'Access-Control-Allow-Origin': '*',
    'Access-Control-Allow-Methods': 'POST, OPTIONS',
    'Access-Control-Allow-Headers': 'Content-Type',
    'Content-Type': 'application/json'
  };

  const json = (data, status = 200) =>
    new Response(JSON.stringify(data), {
      status,
      headers: cors
    });

  if (request.method === 'OPTIONS') {
    return new Response(null, { headers: cors });
  }

  if (request.method !== 'POST') {
    return json({ success: false, error: 'Method not allowed' }, 405);
  }

  try {
    const body = await request.json();
    const service = String(body.service || '');
    const description = String(body.description || '').trim();

    if (!SERVICE_NAMES[service]) {
      return json({ success: false, error: 'Layanan tidak valid' }, 400);
    }

    if (description.length < 5) {
      return json({
        success: false,
        error: 'Jelaskan masalah minimal 5 karakter'
      }, 400);
    }

    if (description.length > 1000) {
      return json({
        success: false,
        error: 'Deskripsi maksimal 1000 karakter'
      }, 400);
    }

    const endpoint = `/api/bypass/${service === 'delta' ? 'izen' : service === 'adlink' ? 'adlink' : service}`;

    const ip =
      request.headers.get('cf-connecting-ip') ||
      request.headers.get('x-forwarded-for')?.split(',')[0].trim() ||
      'Unknown';

    const device = request.headers.get('user-agent') || 'Unknown';
    const time = new Date().toLocaleString('id-ID', {
      timeZone: 'Asia/Jakarta'
    });

    const report = {
      id: String(Date.now()),
      service,
      serviceName: SERVICE_NAMES[service],
      endpoint,
      description,
      ip,
      device,
      time: new Date().toISOString()
    };

    const redis = new Redis({
      url: env.UPSTASH_REDIS_REST_URL,
      token: env.UPSTASH_REDIS_REST_TOKEN
    });

    await redis.lpush('user_reports', JSON.stringify(report));
    await redis.ltrim('user_reports', 0, 99);

    const message =
      `🚩 REPORT BUG BARU\n\n` +
      `📌 Layanan: ${report.serviceName}\n` +
      `🔗 Endpoint: GET ${endpoint}\n\n` +
      `📝 Deskripsi:\n${description}\n\n` +
      `🌐 IP: ${ip}\n` +
      `📱 Device: ${device.substring(0, 150)}\n` +
      `⏰ Waktu: ${time}`;

    await sendTelegram(message, env);

    return json({
      success: true,
      message: 'Laporan berhasil dikirim'
    });

  } catch (error) {
    console.error('Report error:', error);

    return json({
      success: false,
      error: 'Gagal mengirim laporan. Silakan coba lagi.'
    }, 500);
  }
}
