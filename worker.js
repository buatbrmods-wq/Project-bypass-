// worker.js - Router Utama
import bypassHandler from './api/bypass.js';
import maintenanceHandler from './api/maintenance.js';
import servicesHandler from './api/services.js';
import broadcastHandler from './api/broadcast.js';
import statsHandler from './api/stats.js';
import healthHandler from './api/health.js';
import contactHandler from './api/contact.js';
import welcomeHandler from './api/welcome.js';
import infoHandler from './api/info.js';
import panicHandler from './api/panic.js';
import usersHandler from './api/users.js';
import feedbackHandler from './api/feedback.js';
import healthCheckHandler from './api/health-check.js';
import updatesHandler from './api/updates.js';
import adminAuthHandler from './api/admin-auth.js';
import accountHandler from './api/account.js';

const routes = {
  '/api/bypass': bypassHandler,
  '/api/maintenance': maintenanceHandler,
  '/api/services': servicesHandler,
  '/api/broadcast': broadcastHandler,
  '/api/stats': statsHandler,
  '/api/health': healthHandler,
  '/api/contact': contactHandler,
  '/api/welcome': welcomeHandler,
  '/api/info': infoHandler,
  '/api/panic': panicHandler,
  '/api/users': usersHandler,
  '/api/feedback': feedbackHandler,
  '/api/updates': updatesHandler,
  '/api/health-check': healthCheckHandler,
  '/api/admin-auth': adminAuthHandler,
  '/api/account': accountHandler,
};

export default {
  async fetch(request, env, ctx) {
    const url = new URL(request.url);
    const path = url.pathname;

    // CORS Preflight
    if (request.method === 'OPTIONS') {
      return new Response(null, {
        headers: {
          'Access-Control-Allow-Origin': '*',
          'Access-Control-Allow-Methods': 'GET, POST, OPTIONS',
          'Access-Control-Allow-Headers':
            'Content-Type, x-apikey, Authorization, x-session-token',
        }
      });
    }

    // Cari handler yang sesuai
    const handler = routes[path];

    if (handler) {
      return handler(request, env, ctx);
    }

    // Jika rute tidak ditemukan
    return new Response(JSON.stringify({
      error: 'API Not Found'
    }), {
      status: 404,
      headers: {
        'Content-Type': 'application/json',
        'Access-Control-Allow-Origin': '*'
      }
    });
  }
};
