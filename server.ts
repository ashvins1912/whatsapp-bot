import 'dotenv/config';
import { databaseReady } from './server/db';
import { tenantRlsEnabled } from './server/tenantScope';
import { telemetryMiddleware, metricsText, startTraceExporter } from './server/telemetry';
import { startQueueWorker, INBOUND_QUEUE_ENABLED } from './server/services/queueWorker';
import { queueSnapshot } from './server/db';
import { constantTimeEqualStrings } from './server/crypto';
import { INTERNAL_N8N_SECRET } from './server/runtime';
import fs from 'node:fs';
import path from 'node:path';
import express from 'express';
import { initDatabase } from './server/db';
import { resolveGeoCurrencyContext } from './src/lib/geoCurrency';

import { PORT, GOWA_BASE_URL, allowedOrigins, type RawBodyRequest } from './server/runtime';
import { registerSpeak } from './server/controllers/speak';
import { registerAuthRoutes } from './server/controllers/auth';
import { registerTenantRoutes } from './server/controllers/tenant';
import { registerDevicesRoutes } from './server/controllers/devices';
import { registerChannelsRoutes } from './server/controllers/channels';
import { registerCommerceRoutes } from './server/controllers/commerce';
import { registerMessagingRoutes } from './server/controllers/messaging';

async function startServer() {
  const dbInfo = await initDatabase();
  if (INBOUND_QUEUE_ENABLED && dbInfo.engine !== 'postgres') throw Error('Inbound queue requires PostgreSQL');
  const app = express();
  app.use(telemetryMiddleware);
  app.disable('x-powered-by');
  app.set('trust proxy', 1);
  app.use((req, res, next) => {
    const origin = req.get('Origin');
    const trusted = origin && (allowedOrigins.has(origin) || origin === req.protocol + '://' + req.get('host'));
    if (trusted) {
      res.setHeader('Access-Control-Allow-Origin', origin);
      res.setHeader('Access-Control-Allow-Credentials', 'true');
      res.setHeader('Access-Control-Allow-Headers', 'Content-Type, Authorization, X-Requested-With, X-Currency');
      res.setHeader('Access-Control-Allow-Methods', 'GET, POST, PUT, PATCH, DELETE, OPTIONS');
      res.vary('Origin');
      if (req.method === 'OPTIONS') return res.sendStatus(204);
    }
    if (origin && !trusted && ['POST','PUT','PATCH','DELETE'].includes(req.method) && !req.path.startsWith('/api/widget/') && !req.path.startsWith('/api/webhooks/')) return res.sendStatus(403);
    next();
  });
  app.use(
    express.json({
      limit: '1mb',
      verify: (req, _res, buf) => {
        (req as RawBodyRequest).rawBody = buf;
      },
    })
  );

  // Global security headers & strict no-store cache control on APIs
  app.use((req, res, next) => {
    const isSecure = req.secure || req.headers['x-forwarded-proto'] === 'https';
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Referrer-Policy', 'strict-origin-when-cross-origin');
    res.setHeader('Permissions-Policy', 'camera=(), microphone=(), geolocation=(self)');
    if (isSecure) {
      res.setHeader('Strict-Transport-Security', 'max-age=31536000; includeSubDomains');
    }
    if (req.path.startsWith('/api/')) {
      res.setHeader('Cache-Control', 'no-store, no-cache, must-revalidate, private');
      res.setHeader('Pragma', 'no-cache');
    }
    next();
  });

  app.get('/api/health', async (_req, res) => {
    try { await databaseReady(); } catch { return res.status(503).json({ok:false,db:'unavailable'}); }
    res.json({
      ok: true,
      db: dbInfo.engine,
      db_ssl: dbInfo.sslActive,
      gowa_mode: GOWA_BASE_URL ? 'live' : 'sandbox',
      queue_enabled: INBOUND_QUEUE_ENABLED, tenant_rls: tenantRlsEnabled,
    });
  });

  app.get('/api/locale/context', (req, res) => {
    const rawLat = req.query.lat !== undefined ? Number(req.query.lat) : NaN;
    const rawLon = req.query.lon !== undefined ? Number(req.query.lon) : NaN;
    const hasValidCoords =
      Number.isFinite(rawLat) &&
      Number.isFinite(rawLon) &&
      rawLat >= -90 &&
      rawLat <= 90 &&
      rawLon >= -180 &&
      rawLon <= 180;

    const headerCountry = String(
      req.headers['cf-ipcountry'] ||
        req.headers['x-vercel-ip-country'] ||
        req.headers['x-appengine-country'] ||
        req.headers['x-country-code'] ||
        req.headers['x-geo-country'] ||
        ''
    ).trim();

    const tz = typeof req.query.tz === 'string' ? req.query.tz.slice(0, 80) : undefined;
    const acceptLanguage = String(req.headers['accept-language'] || '');

    const ctx = resolveGeoCurrencyContext({
      lat: hasValidCoords ? rawLat : undefined,
      lon: hasValidCoords ? rawLon : undefined,
      headerCountry: headerCountry || undefined,
      timeZone: tz,
      acceptLanguage,
    });
    return res.json(ctx);
  });

  // ============================================================================
  // Auth & Revocable Session Routes
  // ============================================================================


  registerSpeak(app);
  registerAuthRoutes(app);
  registerTenantRoutes(app, dbInfo);
  registerDevicesRoutes(app);
  registerChannelsRoutes(app);
  registerCommerceRoutes(app);
  registerMessagingRoutes(app);

  app.get('/api/metrics', async (req, res) => {
    const token=process.env.METRICS_TOKEN||INTERNAL_N8N_SECRET;
    const authorization=String(req.headers.authorization||'');
    const provided=authorization.startsWith('Bearer ')?authorization.slice(7):'';
    if(!constantTimeEqualStrings(token,provided))return res.sendStatus(401);
    try {
      const rows=await queueSnapshot();
      const gauge='# TYPE relaywa_queue_jobs gauge\n'+['QUEUED','RUNNING','SENT','SKIPPED','REVIEW'].map(state=>'relaywa_queue_jobs{state="'+state+'"} '+(rows.find(r=>r.state===state)?.count||0)).join('\n')+'\n';
      return res.type('text/plain').send(metricsText()+gauge);
    }catch{return res.sendStatus(503);}
  });

  // ============================================================================
  // Owner Commands (messages the business owner sends from their own linked number)
  //   Self-chat:      "pay 98765 43210 ₹500 #ORD12"  → payment request to that number
  //   Customer chat:  "/remind"                      → reminder to that chat's customer
  // n8n forwards every is_from_me message here; anything that is not a command is ignored.
  // ============================================================================

  app.post('/api/internal/n8n/owner-command', internalSecretMiddleware, async (req, res) => {
    const gowaDeviceId = String(req.body?.gowa_device_id || '').trim().slice(0, 100);
    const chatJid = String(req.body?.chat_jid || '').trim().slice(0, 200);
    const senderJid = String(req.body?.sender_jid || '').trim().slice(0, 200);
    const messageText = String(req.body?.message_text || '').trim().slice(0, 1000);
    const messageId = String(
      req.headers['x-idempotency-key'] || req.body?.message_id || ''
    ).trim();

    if (!gowaDeviceId || !chatJid) {
      return res.status(400).json({ error: 'gowa_device_id and chat_jid are required' });
    }
    if (!messageText || isGroupJid(chatJid)) {
      return res.json({ handled: false, reason: 'IGNORED' });
    }

    try {
      const found = await findChannelWithSecretsBySlug(gowaDeviceId);
      if (!found || found.device.channel_type !== 'WHATSAPP_GOWA') {
        return res.status(404).json({ error: 'WhatsApp channel not found' });
      }
      const device = found.device;
      const chatDigits = jidToDigits(chatJid);
      const ownerDigits =
        jidToDigits(String(req.body?.owner_jid || '')) || String(device.phone_number || '').replace(/\D/g, '');
      const isSelfChat =
        (Boolean(ownerDigits) && chatDigits === ownerDigits) ||
        (Boolean(senderJid) && jidToDigits(senderJid) === chatDigits);

      // A customer chat must be addressed by phone number to send to it.
      if (!isSelfChat && (!/@s\.whatsapp\.net/i.test(chatJid) || !chatDigits)) {
        return res.json({ handled: false, reason: 'UNSUPPORTED_CHAT' });
      }

      const parsed = parseOwnerCommand(messageText, {
        chat: isSelfChat ? 'self' : 'customer',
        ownerDigits,
        chatDigits,
      });
      if (parsed.kind === 'not_command') {
        return res.json({ handled: false, reason: 'NOT_A_COMMAND' });
      }

      if (messageId && !(await claimIdempotencyKey(`owner-cmd:${gowaDeviceId}:${messageId}`, gowaDeviceId))) {
        return res.json({ handled: true, deduplicated: true });
      }

      // Confirmations always go to the owner's "Message yourself" chat, never to the customer.
      const confirmTo = isSelfChat ? ownerDigits || chatDigits : ownerDigits;
      const confirm = async (text: string) => {
        if (!confirmTo || !GOWA_BASE_URL) return false;
        try {
          await sendGowaTextMessage(getGowaContext(), gowaDeviceId, confirmTo, text);
          return true;
        } catch (err) {
          console.error('Owner command confirmation failed:', err);
          return false;
        }
      };

      if (parsed.kind === 'error') {
        await confirm(ownerCommandErrorText(parsed.keyword, parsed.error));
        return res.json({ handled: true, sent: false, error: parsed.error });
      }

      const command = parsed.command;
      if (command.action === 'HELP') {
        await confirm(ownerCommandHelpText());
        return res.json({ handled: true, action: 'HELP' });
      }

      const userId = device.user_id;
      const profile = await getPaymentProfile(userId);
      const task = await createCustomerFollowup(userId, {
        device_id: device.id,
        trigger_type: command.action,
        customer_name: '',
        customer_contact: command.target_phone,
        order_id: command.order_id,
        product_name: command.note,
        amount_display: formatAmountWithCurrency(command.amount_display, profile.default_currency),
        status: 'SCHEDULED',
      });

      const label = OWNER_COMMAND_LABELS[command.action];
      try {
        const sent = await dispatchFollowupTaskMessage({ userId, taskId: task.id });
        if (sent.dispatched) {
          await confirm(`✅ ${label} sent to +${command.target_phone}\n\n${sent.rendered_message}`);
        } else {
          await confirm(
            `⚠️ ${label} for +${command.target_phone} was saved but WhatsApp did not deliver it. Check the device connection, then resend from Orders & Payments.`
          );
        }
        return res.json({
          handled: true,
          action: command.action,
          target_phone: command.target_phone,
          task_id: task.id,
          sent: sent.dispatched,
          remaining_quota: sent.remaining_quota,
        });
      } catch (err) {
        const reason = err instanceof Error ? err.message : '';
        if (reason === 'QUOTA_EXCEEDED' || reason === 'SUBSCRIPTION_INACTIVE') {
          await confirm(
            reason === 'QUOTA_EXCEEDED'
              ? `⚠️ ${label} not sent: your monthly message limit is used up. Upgrade your plan to send more.`
              : `⚠️ ${label} not sent: your plan is not active.`
          );
          return res.json({ handled: true, sent: false, error: reason, task_id: task.id });
        }
        throw err;
      }
    } catch (err) {
      console.error('Owner command error:', err);
      return res.status(500).json({ error: 'Owner command failed' });
    }
  });

  // ============================================================================
  // Vite / Static Frontend Serving
  // ============================================================================

  if (process.env.NODE_ENV !== 'production') {
    const { createServer: createViteServer } = await import('vite');
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else if (process.env.RELAYWA_SPLIT_DEPLOYMENT !== 'true') {
    const distPath = path.resolve(process.cwd(), 'dist');
    if (fs.existsSync(distPath)) {
      app.use(express.static(distPath));
      app.get('*', (req, res) => {
        if (req.path.startsWith('/api/')) {
          return res.status(404).json({ error: 'API route not found' });
        }
        return res.sendFile(path.join(distPath, 'index.html'));
      });
    } else {
      console.warn(`Static UI directory not found at ${distPath}; run "npm run build" first.`);
    }
  }

  const stopWorker=startQueueWorker(),stopExporter=startTraceExporter();
  const listener=app.listen(PORT, '0.0.0.0', () => {
    console.log(
      `RelayWA server running on http://0.0.0.0:${PORT} (db=${dbInfo.engine}, ssl=${dbInfo.sslActive})`
    );
  });
  for(const signal of ['SIGTERM','SIGINT'] as const)process.once(signal,()=>{
    stopExporter();
    const serverClosed=new Promise<void>(resolve=>listener.close(()=>resolve()));
    void Promise.all([stopWorker(),serverClosed]).then(()=>process.exit(0));
    setTimeout(()=>process.exit(0),40000).unref();
  });
}

startServer().catch((err) => {
  console.error('Fatal server startup error:', err);
  process.exit(1);
});
