// api/account.js

import { Redis } from '@upstash/redis/cloudflare';

const SESSION_TTL = 7 * 24 * 60 * 60;
const PASSWORD_ITERATIONS = 120000;

const cors = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Methods': 'POST, OPTIONS',
  'Access-Control-Allow-Headers': 'Content-Type, Authorization',
  'Content-Type': 'application/json',
  'Cache-Control': 'no-store'
};

function response(data, status = 200) {
  return new Response(JSON.stringify(data), {
    status,
    headers: cors
  });
}

function normalizeUsername(value) {
  return String(value || '').trim().toLowerCase();
}

function randomHex(length = 32) {
  const bytes = new Uint8Array(length);
  crypto.getRandomValues(bytes);

  return Array.from(bytes)
    .map(byte => byte.toString(16).padStart(2, '0'))
    .join('');
}

function toBase64(bytes) {
  return btoa(String.fromCharCode(...new Uint8Array(bytes)));
}

function fromBase64(value) {
  return Uint8Array.from(atob(value), char => char.charCodeAt(0));
}

async function hashPassword(password, salt) {
  const encoder = new TextEncoder();

  const key = await crypto.subtle.importKey(
    'raw',
    encoder.encode(password),
    'PBKDF2',
    false,
    ['deriveBits']
  );

  const bits = await crypto.subtle.deriveBits(
    {
      name: 'PBKDF2',
      salt: fromBase64(salt),
      iterations: PASSWORD_ITERATIONS,
      hash: 'SHA-256'
    },
    key,
    256
  );

  return toBase64(bits);
}

async function verifyPassword(password, salt, storedHash) {
  const calculated = await hashPassword(password, salt);

  const a = fromBase64(calculated);
  const b = fromBase64(storedHash);

  if (a.length !== b.length) return false;

  let difference = 0;

  for (let i = 0; i < a.length; i++) {
    difference |= a[i] ^ b[i];
  }

  return difference === 0;
}

function safeUser(user) {
  return {
    id: user.id,
    username: user.username,
    role: user.role,
    createdAt: user.createdAt
  };
}

async function createPasswordRecord(password) {
  const salt = randomHex(16);
  const saltBase64 = toBase64(
    Uint8Array.from(salt.match(/.{2}/g), x => parseInt(x, 16))
  );

  const passwordHash = await hashPassword(password, saltBase64);

  return {
    salt: saltBase64,
    passwordHash
  };
}

async function seedOwner(redis, env) {
  const username = normalizeUsername(env.OWNER_USERNAME);
  const password = String(env.OWNER_PASSWORD || '');

  if (!username || !password) return;

  if (!/^[a-z0-9_]{3,20}$/.test(username)) {
    throw new Error('OWNER_USERNAME tidak valid');
  }

  if (password.length < 8) {
    throw new Error('OWNER_PASSWORD minimal 8 karakter');
  }

  const key = `account:user:${username}`;
  const existing = await redis.get(key);

  if (existing) return;

  const credentials = await createPasswordRecord(password);

  const owner = {
    id: randomHex(16),
    username,
    role: 'owner',
    salt: credentials.salt,
    passwordHash: credentials.passwordHash,
    createdAt: new Date().toISOString()
  };

  const result = await redis.set(
    key,
    JSON.stringify(owner),
    { nx: true }
  );

  if (result) {
    await redis.sadd('account:usernames', username);
  }
}

async function getSession(request, redis) {
  const authorization = request.headers.get('Authorization') || '';
  const match = authorization.match(/^Bearer ([a-f0-9]{64})$/i);

  if (!match) return null;

  const token = match[1];
  const raw = await redis.get(`account:session:${token}`);

  if (!raw) return null;

  const session = typeof raw === 'string' ? JSON.parse(raw) : raw;
  const rawUser = await redis.get(`account:user:${session.username}`);

  if (!rawUser) return null;

  const user = typeof rawUser === 'string'
    ? JSON.parse(rawUser)
    : rawUser;

  return { token, user };
}

export default async function accountHandler(request, env) {
  if (request.method === 'OPTIONS') {
    return new Response(null, { headers: cors });
  }

  if (request.method !== 'POST') {
    return response({ success: false, error: 'Method not allowed' }, 405);
  }

  let redis;

  try {
    redis = new Redis({
      url: env.UPSTASH_REDIS_REST_URL,
      token: env.UPSTASH_REDIS_REST_TOKEN
    });

    await seedOwner(redis, env);

    const body = await request.json();
    const action = String(body.action || '');

    // =====================================
    // REGISTER
    // =====================================
    if (action === 'register') {
      const username = normalizeUsername(body.username);
      const password = String(body.password || '');

      if (!/^[a-z0-9_]{3,20}$/.test(username)) {
        return response({
          success: false,
          error: 'Username 3-20 karakter. Gunakan huruf, angka, atau underscore.'
        }, 400);
      }

      if (password.length < 8 || password.length > 128) {
        return response({
          success: false,
          error: 'Password harus 8-128 karakter.'
        }, 400);
      }

      const key = `account:user:${username}`;
      const existing = await redis.get(key);

      if (existing) {
        return response({
          success: false,
          error: 'Username sudah digunakan.'
        }, 409);
      }

      const credentials = await createPasswordRecord(password);

      const user = {
        id: randomHex(16),
        username,
        role: 'member',
        salt: credentials.salt,
        passwordHash: credentials.passwordHash,
        createdAt: new Date().toISOString()
      };

      const saved = await redis.set(
        key,
        JSON.stringify(user),
        { nx: true }
      );

      if (!saved) {
        return response({
          success: false,
          error: 'Username sudah digunakan.'
        }, 409);
      }

      await redis.sadd('account:usernames', username);

      return response({
        success: true,
        message: 'Pendaftaran berhasil.',
        user: safeUser(user)
      }, 201);
    }

    // =====================================
    // LOGIN
    // =====================================
    if (action === 'login') {
      const username = normalizeUsername(body.username);
      const password = String(body.password || '');

      if (!username || !password) {
        return response({
          success: false,
          error: 'Username dan password wajib diisi.'
        }, 400);
      }

      const rawUser = await redis.get(`account:user:${username}`);

      if (!rawUser) {
        return response({
          success: false,
          error: 'Username atau password salah.'
        }, 401);
      }

      const user = typeof rawUser === 'string'
        ? JSON.parse(rawUser)
        : rawUser;

      const valid = await verifyPassword(
        password,
        user.salt,
        user.passwordHash
      );

      if (!valid) {
        return response({
          success: false,
          error: 'Username atau password salah.'
        }, 401);
      }

      const token = randomHex(32);

      await redis.set(
        `account:session:${token}`,
        JSON.stringify({
          username: user.username,
          createdAt: new Date().toISOString()
        }),
        { ex: SESSION_TTL }
      );

      return response({
        success: true,
        message: 'Login berhasil.',
        token,
        expiresIn: SESSION_TTL,
        user: safeUser(user)
      });
    }

    // =====================================
    // CEK SESSION
    // =====================================
    if (action === 'me') {
      const session = await getSession(request, redis);

      if (!session) {
        return response({
          success: false,
          error: 'Session tidak valid atau sudah berakhir.'
        }, 401);
      }

      return response({
        success: true,
        user: safeUser(session.user)
      });
    }

    // =====================================
    // LOGOUT
    // =====================================
    if (action === 'logout') {
      const session = await getSession(request, redis);

      if (session) {
        await redis.del(`account:session:${session.token}`);
      }

      return response({
        success: true,
        message: 'Logout berhasil.'
      });
    }

    return response({
      success: false,
      error: 'Action tidak dikenal.'
    }, 400);

    } catch (error) {
    console.error('Account API error:', error);

    return response({
      success: false,
      error: 'Terjadi kesalahan pada server.',
      detail: String(error?.message || error)
    }, 500);
  }
}