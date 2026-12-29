
// api/account.js
import { Redis } from '@upstash/redis/cloudflare';

const json = (data, status = 200) =>
  new Response(JSON.stringify(data), {
    status,
    headers: {
      'Content-Type': 'application/json',
      'Cache-Control': 'no-store',
      'Access-Control-Allow-Origin': '*',
      'Access-Control-Allow-Methods': 'GET, POST, OPTIONS',
      'Access-Control-Allow-Headers': 'Content-Type, Authorization, x-session-token'
    }
  });

const norm = value => String(value || '').trim().toLowerCase();
const validUsername = value => /^[a-zA-Z0-9_]{3,24}$/.test(value);

const randomToken = () =>
  crypto.randomUUID() + crypto.randomUUID().replaceAll('-', '');

const encode = buffer =>
  btoa(String.fromCharCode(...new Uint8Array(buffer)));

const decode = value =>
  Uint8Array.from(atob(value), c => c.charCodeAt(0));

async function hashPassword(password, salt) {
  const key = await crypto.subtle.importKey(
    'raw',
    new TextEncoder().encode(password),
    'PBKDF2',
    false,
    ['deriveBits']
  );

  const result = await crypto.subtle.deriveBits(
    {
      name: 'PBKDF2',
      salt,
      iterations: 210000,
      hash: 'SHA-256'
    },
    key,
    256
  );

  return encode(result);
}

async function makePassword(password) {
  const salt = crypto.getRandomValues(new Uint8Array(16));

  return {
    salt: encode(salt),
    passwordHash: await hashPassword(password, salt)
  };
}

async function verifyPassword(password, user) {
  if (!user?.salt || !user?.passwordHash) return false;

  const calculated = await hashPassword(
    password,
    decode(user.salt)
  );

  return calculated === user.passwordHash;
}

function getToken(request) {
  return (
    (request.headers.get('Authorization') || '')
      .replace(/^Bearer\s+/i, '') ||
    request.headers.get('x-session-token') ||
    ''
  );
}

async function getAuth(redis, request) {
  const token = getToken(request);
  if (!token) return null;

  const session = await redis.get(`account:session:${token}`);
  if (!session) return null;

  const data =
    typeof session === 'string' ? JSON.parse(session) : session;

  const user = await redis.get(`account:user:${data.username}`);

  if (!user || user.status !== 'active') return null;

  return { token, user };
}

function safeUser(user) {
  return {
    id: user.id,
    username: user.username,
    role: user.role,
    status: user.status,
    createdAt: user.createdAt,
    updatedAt: user.updatedAt,
    lastLogin: user.lastLogin,
    bypassCount: user.bypassCount || 0
  };
}

export default async function accountHandler(request, env) {
  if (request.method === 'OPTIONS') {
    return new Response(null, {
      headers: {
        'Access-Control-Allow-Origin': '*',
        'Access-Control-Allow-Methods': 'GET, POST, OPTIONS',
        'Access-Control-Allow-Headers':
          'Content-Type, Authorization, x-session-token'
      }
    });
  }

  if (!['GET', 'POST'].includes(request.method)) {
    return json({ error: 'Method tidak diizinkan.' }, 405);
  }

  if (!env.UPSTASH_REDIS_REST_URL || !env.UPSTASH_REDIS_REST_TOKEN) {
    return json({ error: 'Database Redis belum dikonfigurasi.' }, 500);
  }

  const redis = new Redis({
    url: env.UPSTASH_REDIS_REST_URL,
    token: env.UPSTASH_REDIS_REST_TOKEN
  });

  const url = new URL(request.url);
  const action =
    url.searchParams.get('action') ||
    (request.method === 'GET' ? 'me' : '');

  let body = {};

  if (request.method === 'POST') {
    try {
      body = await request.json();
    } catch {
      return json({ error: 'Format JSON tidak valid.' }, 400);
    }
  }

  try {
    // REGISTER: semua pendaftar otomatis menjadi MEMBER.
    if (action === 'register') {
      const username = norm(body.username);
      const password = String(body.password || '');

      if (!validUsername(username)) {
        return json({
          error: 'Username harus 3-24 karakter dan hanya boleh berisi huruf, angka, atau underscore.'
        }, 400);
      }

      if (password.length < 8 || password.length > 128) {
        return json({
          error: 'Password harus minimal 8 karakter.'
        }, 400);
      }

      if (await redis.get(`account:user:${username}`)) {
        return json({ error: 'Username sudah digunakan.' }, 409);
      }

      const passwordData = await makePassword(password);
      const now = new Date().toISOString();

      const user = {
        id: crypto.randomUUID(),
        username,
        role: 'MEMBER',
        status: 'active',
        createdAt: now,
        updatedAt: now,
        lastLogin: null,
        bypassCount: 0,
        ...passwordData
      };

      await redis.set(
        `account:user:${username}`,
        JSON.stringify(user)
      );

      await redis.sadd('account:usernames', username);

      return json({
        success: true,
        message: 'Registrasi berhasil. Silakan login.'
      }, 201);
    }

    // LOGIN
    if (action === 'login') {
      const username = norm(body.username);
      const password = String(body.password || '');

      const user = await redis.get(`account:user:${username}`);

      if (!user || !(await verifyPassword(password, user))) {
        return json({
          error: 'Username atau password salah.'
        }, 401);
      }

      if (user.status !== 'active') {
        return json({
          error: 'Akun sedang ditangguhkan.'
        }, 403);
      }

      const token = randomToken();
      const now = new Date().toISOString();

      user.lastLogin = now;
      user.updatedAt = now;

      await redis.set(
        `account:user:${username}`,
        JSON.stringify(user)
      );

      await redis.set(
        `account:session:${token}`,
        JSON.stringify({
          username,
          createdAt: now
        }),
        { ex: 604800 }
      );

      return json({
        success: true,
        token,
        user: safeUser(user),
        expiresIn: 604800
      });
    }

    // BOOTSTRAP OWNER PERTAMA
    if (action === 'bootstrap') {
      const secret = String(body.bootstrapSecret || '');
      const username = norm(body.username);
      const password = String(body.password || '');

      if (
        !env.ACCOUNT_BOOTSTRAP_SECRET ||
        secret !== env.ACCOUNT_BOOTSTRAP_SECRET
      ) {
        return json({ error: 'Bootstrap secret tidak valid.' }, 403);
      }

      if (await redis.get('account:owner:initialized')) {
        return json({
          error: 'Akun OWNER sudah dibuat.'
        }, 409);
      }

      if (!validUsername(username) || password.length < 12 || password.length > 128) {
        return json({
          error: 'Username tidak valid atau password OWNER kurang dari 12 karakter.'
        }, 400);
      }

      if (await redis.get(`account:user:${username}`)) {
        return json({ error: 'Username sudah digunakan.' }, 409);
      }

      const passwordData = await makePassword(password);
      const now = new Date().toISOString();

      const user = {
        id: crypto.randomUUID(),
        username,
        role: 'OWNER',
        status: 'active',
        createdAt: now,
        updatedAt: now,
        lastLogin: null,
        bypassCount: 0,
        ...passwordData
      };

      await redis.set(
        `account:user:${username}`,
        JSON.stringify(user)
      );

      await redis.sadd('account:usernames', username);
      await redis.set('account:owner:initialized', '1');

      return json({
        success: true,
        message: 'OWNER berhasil dibuat.'
      }, 201);
    }

    const auth = await getAuth(redis, request);

    // LOGOUT
    if (action === 'logout') {
      if (auth) {
        await redis.del(`account:session:${auth.token}`);
      }

      return json({ success: true });
    }

    // CEK SESI
    if (action === 'me') {
      if (!auth) {
        return json({ error: 'Sesi tidak valid.' }, 401);
      }

      return json({
        success: true,
        user: safeUser(auth.user)
      });
    }

    if (!auth) {
      return json({ error: 'Login diperlukan.' }, 401);
    }

    // ACCOUNT MANAGEMENT HANYA OWNER DAN ADMIN
    if (!['OWNER', 'ADMIN'].includes(auth.user.role)) {
      return json({
        error: 'Akses ditolak. MEMBER tidak boleh mengakses Account System.'
      }, 403);
    }

    // DAFTAR AKUN
    if (action === 'list') {
      const names = await redis.smembers('account:usernames') || [];
      const users = [];

      for (const name of names) {
        const user = await redis.get(`account:user:${name}`);
        if (user) users.push(safeUser(user));
      }

      users.sort((a, b) =>
        String(b.createdAt).localeCompare(String(a.createdAt))
      );

      return json({
        success: true,
        users,
        total: users.length
      });
    }

    // BUAT AKUN MELALUI PANEL
    if (action === 'create') {
      const username = norm(body.username);
      const password = String(body.password || '');

      const role =
        auth.user.role === 'OWNER' &&
        ['ADMIN', 'MEMBER'].includes(body.role)
          ? body.role
          : 'MEMBER';

      if (!validUsername(username)) {
        return json({ error: 'Username tidak valid.' }, 400);
      }

      if (password.length < 8 || password.length > 128) {
        return json({ error: 'Password minimal 8 karakter.' }, 400);
      }

      if (await redis.get(`account:user:${username}`)) {
        return json({ error: 'Username sudah digunakan.' }, 409);
      }

      const passwordData = await makePassword(password);
      const now = new Date().toISOString();

      const user = {
        id: crypto.randomUUID(),
        username,
        role,
        status: 'active',
        createdAt: now,
        updatedAt: now,
        lastLogin: null,
        bypassCount: 0,
        ...passwordData
      };

      await redis.set(
        `account:user:${username}`,
        JSON.stringify(user)
      );

      await redis.sadd('account:usernames', username);

      return json({
        success: true,
        user: safeUser(user)
      }, 201);
    }

    // EDIT AKUN
    if (action === 'update') {
      const target = norm(body.username);
      const user = await redis.get(`account:user:${target}`);

      if (!user) {
        return json({ error: 'Akun tidak ditemukan.' }, 404);
      }

      // OWNER TIDAK BOLEH DIUBAH MELALUI PANEL
      if (user.role === 'OWNER') {
        return json({
          error: 'Akun OWNER dilindungi.'
        }, 403);
      }

      // ADMIN HANYA BOLEH MENGELOLA MEMBER
      if (
        auth.user.role === 'ADMIN' &&
        user.role !== 'MEMBER'
      ) {
        return json({
          error: 'ADMIN hanya boleh mengelola MEMBER.'
        }, 403);
      }

      if (body.role !== undefined) {
        if (auth.user.role !== 'OWNER') {
          return json({
            error: 'Hanya OWNER yang dapat mengubah role.'
          }, 403);
        }

        if (!['ADMIN', 'MEMBER'].includes(body.role)) {
          return json({ error: 'Role tidak valid.' }, 400);
        }

        user.role = body.role;
      }

      if (body.status !== undefined) {
        if (!['active', 'suspended'].includes(body.status)) {
          return json({ error: 'Status tidak valid.' }, 400);
        }

        user.status = body.status;
      }

      if (body.password !== undefined && String(body.password).length) {
        const newPassword = String(body.password);

        if (newPassword.length < 8 || newPassword.length > 128) {
          return json({
            error: 'Password minimal 8 karakter.'
          }, 400);
        }

        Object.assign(user, await makePassword(newPassword));
      }

      user.updatedAt = new Date().toISOString();

      await redis.set(
        `account:user:${target}`,
        JSON.stringify(user)
      );

      return json({
        success: true,
        user: safeUser(user)
      });
    }

    // HAPUS AKUN
    if (action === 'delete') {
      const target = norm(body.username);
      const user = await redis.get(`account:user:${target}`);

      if (!user) {
        return json({ error: 'Akun tidak ditemukan.' }, 404);
      }

      if (user.role === 'OWNER') {
        return json({
          error: 'Akun OWNER tidak dapat dihapus.'
        }, 403);
      }

      if (
        auth.user.role === 'ADMIN' &&
        user.role !== 'MEMBER'
      ) {
        return json({
          error: 'ADMIN hanya boleh menghapus MEMBER.'
        }, 403);
      }

      await redis.del(`account:user:${target}`);
      await redis.srem('account:usernames', target);

      return json({ success: true });
    }

    return json({ error: 'Action tidak dikenal.' }, 404);

  } catch (error) {
    console.error('Account API error:', error);

    return json({
      error: 'Terjadi kesalahan pada server.'
    }, 500);
  }
}
