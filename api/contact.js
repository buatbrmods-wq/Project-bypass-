  // api/contact.js
// Kontak Admin + Status ON/OFF WhatsApp dan Telegram

import { Redis } from '@upstash/redis/cloudflare';

export default async (request, env, ctx) => {
  const cors = {
    'Access-Control-Allow-Origin': '*',
    'Access-Control-Allow-Methods': 'GET, OPTIONS',
    'Access-Control-Allow-Headers': 'Content-Type',
    'Content-Type': 'application/json'
  };

  if (request.method === 'OPTIONS') {
    return new Response(null, { headers: cors });
  }

  let redis;

  try {
    redis = new Redis({
      url: env.UPSTASH_REDIS_REST_URL,
      token: env.UPSTASH_REDIS_REST_TOKEN
    });
  } catch (e) {
    return new Response(JSON.stringify({
      error: 'Redis config error'
    }), { status: 500, headers: cors });
  }

  const url = new URL(request.url);
  const action = url.searchParams.get('action');

  const waInput = url.searchParams.get('wa');
  const tgInput = url.searchParams.get('telegram');
  const waStatusInput = url.searchParams.get('waStatus');
  const tgStatusInput = url.searchParams.get('tgStatus');

  const key1 = url.searchParams.get('key1');
  const key2 = url.searchParams.get('key2');

  // ==========================================
  // CEK KONTAK (PUBLIK)
  // ==========================================
  if (!action) {
    const wa = await redis.get('contact_wa') || '';
    const telegram = await redis.get('contact_telegram') || '';

    const savedWaStatus = await redis.get('contact_wa_status');
    const savedTgStatus = await redis.get('contact_telegram_status');

    return new Response(JSON.stringify({
      wa,
      telegram,
      waStatus: savedWaStatus || (wa ? 'on' : 'off'),
      tgStatus: savedTgStatus || (telegram ? 'on' : 'off'),
      active: !!(
        (wa && savedWaStatus !== 'off') ||
        (telegram && savedTgStatus !== 'off')
      )
    }), { status: 200, headers: cors });
  }

  // ==========================================
  // VALIDASI ADMIN
  // ==========================================
  if (key1 !== env.ADMIN_KEY_1 || key2 !== env.ADMIN_KEY_2) {
    return new Response(JSON.stringify({
      error: 'Forbidden'
    }), { status: 403, headers: cors });
  }

  // ==========================================
  // SIMPAN KONTAK + STATUS
  // ==========================================
  if (action === 'set') {
    const waStatus = waStatusInput === 'off' ? 'off' : 'on';
    const tgStatus = tgStatusInput === 'off' ? 'off' : 'on';

    await redis.set('contact_wa', waInput || '');
    await redis.set('contact_telegram', tgInput || '');

    await redis.set('contact_wa_status', waStatus);
    await redis.set('contact_telegram_status', tgStatus);

    return new Response(JSON.stringify({
      success: true,
      message: 'Kontak dan status berhasil disimpan'
    }), { status: 200, headers: cors });
  }

  // ==========================================
  // HAPUS SEMUA KONTAK
  // ==========================================
  if (action === 'off') {
    await redis.set('contact_wa', '');
    await redis.set('contact_telegram', '');

    await redis.set('contact_wa_status', 'off');
    await redis.set('contact_telegram_status', 'off');

    return new Response(JSON.stringify({
      success: true,
      message: 'Semua kontak berhasil dihapus'
    }), { status: 200, headers: cors });
  }

  return new Response(JSON.stringify({
    error: 'Action tidak dikenal'
  }), { status: 400, headers: cors });
};
