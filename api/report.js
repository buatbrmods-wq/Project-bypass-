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

const VALID_STATUSES = ['Pending', 'Diproses', 'Selesai'];

async function sendTelegram(text, env) {
  const token = env.TELEGRAM_TOKEN;
  const chatId = env.TELEGRAM_CHAT_ID;

  if (!token || !chatId) return;

  try {
    await fetch(`https://api.telegram.org/bot${token}/sendMessage`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ chat_id: chatId, text })
    });
  } catch (error) {
    console.error('Telegram error:', error);
  }
}

export default async function(request, env) {
  const cors = {
    'Access-Control-Allow-Origin': '*',
    'Access-Control-Allow-Methods': 'GET, POST, OPTIONS',
    'Access-Control-Allow-Headers': 'Content-Type',
    'Content-Type': 'application/json'
  };

  const json = (data, status = 200) =>
    new Response(JSON.stringify(data), { status, headers: cors });

  if (request.method === 'OPTIONS') {
    return new Response(null, { headers: cors });
  }

  try {
    const redis = new Redis({
      url: env.UPSTASH_REDIS_REST_URL,
      token: env.UPSTASH_REDIS_REST_TOKEN
    });

    const url = new URL(request.url);

    // ======================================
    // CEK STATUS LAPORAN (PUBLIK)
    // ======================================
    if (request.method === 'GET' && url.searchParams.get('action') === 'status') {
      const id = String(url.searchParams.get('id') || '').trim();

      if (!id) {
        return json({ success: false, error: 'ID laporan wajib diisi' }, 400);
      }

      const reports = await redis.lrange('user_reports', 0, 99) || [];

      for (const raw of reports) {
        let report;

        try {
          report = typeof raw === 'string' ? JSON.parse(raw) : raw;
        } catch {
          continue;
        }

        if (String(report.id) === id) {
          return json({
            success: true,
            report: {
              id: report.id,
              serviceName: report.serviceName,
              status: report.status || 'Pending',
              time: report.time
            }
          });
        }
      }

      return json({
        success: false,
        error: 'Laporan tidak ditemukan. Periksa kembali ID laporan.'
      }, 404);
    }

    // ======================================
    // AMBIL DAFTAR LAPORAN (ADMIN)
    // ======================================
    if (request.method === 'GET' && url.searchParams.get('action') === 'admin-list') {
      const key1 = url.searchParams.get('key1');
      const key2 = url.searchParams.get('key2');

      if (!env.ADMIN_KEY_1 || !env.ADMIN_KEY_2 ||
          key1 !== env.ADMIN_KEY_1 || key2 !== env.ADMIN_KEY_2) {
        return json({ success: false, error: 'Forbidden' }, 403);
      }

      const rawReports = await redis.lrange('user_reports', 0, 99) || [];
      const reports = [];

      for (const raw of rawReports) {
        try {
          const report = typeof raw === 'string' ? JSON.parse(raw) : raw;
          reports.push({
            ...report,
            status: report.status || 'Pending'
          });
        } catch {}
      }

      return json({ success: true, total: reports.length, reports });
    }

    // ======================================
    // UPDATE STATUS LAPORAN (ADMIN)
    // ======================================
    if (request.method === 'POST') {
      const body = await request.json();

      if (body.action === 'update-status') {
        if (!env.ADMIN_KEY_1 || !env.ADMIN_KEY_2 ||
            body.key1 !== env.ADMIN_KEY_1 ||
            body.key2 !== env.ADMIN_KEY_2) {
          return json({ success: false, error: 'Forbidden' }, 403);
        }

        const id = String(body.id || '').trim();
        const status = String(body.status || '');

        if (!id || !VALID_STATUSES.includes(status)) {
          return json({ success: false, error: 'Data laporan atau status tidak valid' }, 400);
        }

        const rawReports = await redis.lrange('user_reports', 0, 99) || [];

        for (let i = 0; i < rawReports.length; i++) {
          let report;

          try {
            report = typeof rawReports[i] === 'string'
              ? JSON.parse(rawReports[i])
              : rawReports[i];
          } catch {
            continue;
          }

          if (String(report.id) === id) {
            report.status = status;
            await redis.lset('user_reports', i, JSON.stringify(report));

            return json({
              success: true,
              message: 'Status laporan berhasil diperbarui',
              status
            });
          }
        }

        return json({ success: false, error: 'Laporan tidak ditemukan' }, 404);
      }

      // ======================================
      // KIRIM LAPORAN BARU (PUBLIK)
      // ======================================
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

      const endpoint = `/api/bypass/${service === 'delta' ? 'izen' : service}`;

      const ip =
        request.headers.get('cf-connecting-ip') ||
        request.headers.get('x-forwarded-for')?.split(',')[0].trim() ||
        'Unknown';

      const device = request.headers.get('user-agent') || 'Unknown';

      const report = {
        id: crypto.randomUUID(),
        service,
        serviceName: SERVICE_NAMES[service],
        endpoint,
        description,
        status: 'Pending',
        ip,
        device,
        time: new Date().toISOString()
      };

      await redis.lpush('user_reports', JSON.stringify(report));
      await redis.ltrim('user_reports', 0, 99);

      const time = new Date().toLocaleString('id-ID', {
        timeZone: 'Asia/Jakarta'
      });

      const message =
        `🚩 REPORT BUG BARU\n\n` +
        `🆔 ID: ${report.id}\n` +
        `📌 Layanan: ${report.serviceName}\n` +
        `📝 Deskripsi:\n${description}\n\n` +
        `🌐 IP: ${ip}\n` +
        `📱 Device: ${device.substring(0, 150)}\n` +
        `⏰ Waktu: ${time}`;

      await sendTelegram(message, env);

      return json({
        success: true,
        message: 'Laporan berhasil dikirim',
        id: report.id
      });
    }

    return json({ success: false, error: 'Method not allowed' }, 405);

  } catch (error) {
    console.error('Report error:', error);

    return json({
      success: false,
      error: 'Terjadi kesalahan pada server'
    }, 500);
  }
}
