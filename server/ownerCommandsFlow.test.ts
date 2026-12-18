import test from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import { once } from 'node:events';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import express from 'express';

test('self-message "9674222014 payment due amount of 100" confirms to self first and sends to destination after confirmation', async () => {
  const prevCwd = process.cwd();
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'relaywa-owner-flow-'));
  const sentMessages: Array<{ url: string; phone: string; text: string; buttons?: unknown[] }> = [];

  const mockGowa = http.createServer(async (req, res) => {
    let body = '';
    for await (const chunk of req) body += chunk;
    const parsed = JSON.parse(body || '{}') as {
      phone: string;
      message?: string;
      body?: string;
      buttons?: unknown[];
    };
    sentMessages.push({
      url: req.url || '',
      phone: parsed.phone,
      text: parsed.message || parsed.body || '',
      buttons: parsed.buttons,
    });
    res.writeHead(200, { 'Content-Type': 'application/json' });
    res.end(
      JSON.stringify({
        code: 'SUCCESS',
        results: { message_id: `mock-msg-${sentMessages.length}` },
      })
    );
  });
  mockGowa.listen(0, '127.0.0.1');
  await once(mockGowa, 'listening');
  const gowaPort = (mockGowa.address() as { port: number }).port;

  // Isolate temp workspace & SQLite database cleanly
  process.chdir(tmpDir);
  process.env.NODE_ENV = 'test';
  process.env.DATABASE_URL = '';
  process.env.TENANT_RLS_ENABLED = 'false';
  process.env.GOWA_BASE_URL = `http://127.0.0.1:${gowaPort}`;
  process.env.GOWA_PRIVATE_HOST = '127.0.0.1';
  process.env.INTERNAL_N8N_SECRET = 'test-internal-secret-value';
  delete process.env.OWNER_COMMANDS_ENABLED;
  process.env.SELF_KEYWORD_REPLIES_ENABLED = 'true';

  const db = await import('./db');
  await db.initDatabase();

  const { registerOwnerCommandRoutes } = await import('./controllers/ownerCommands');
  const { registerCommerceRoutes } = await import('./controllers/commerce');
  const { INTERNAL_N8N_SECRET, OWNER_COMMANDS_ENABLED } = await import('./runtime');

  assert.equal(OWNER_COMMANDS_ENABLED, true);

  const created = await db.createUserWithFreeSubscription(
    'owner@test.local',
    'hash',
    'Test Merchant',
    'USER'
  );
  const device = await db.createDeviceRecord(
    created.user.id,
    'wa-test-device',
    'WHATSAPP_GOWA',
    'CONNECTED'
  );
  await db.updateDeviceConnection(device.id, 'CONNECTED', '+919876543210');

  const app = express();
  app.use(express.json());
  registerOwnerCommandRoutes(app);
  registerCommerceRoutes(app);

  const apiServer = http.createServer(app);
  apiServer.listen(0, '127.0.0.1');
  await once(apiServer, 'listening');
  const apiPort = (apiServer.address() as { port: number }).port;
  const baseUrl = `http://127.0.0.1:${apiPort}`;

  const callOwnerEndpoint = async (payload: Record<string, unknown>) => {
    const resp = await fetch(`${baseUrl}/api/internal/n8n/owner-command`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'x-internal-secret': INTERNAL_N8N_SECRET,
      },
      body: JSON.stringify(payload),
    });
    assert.equal(resp.status, 200);
    return (await resp.json()) as {
      handled: boolean;
      sent: boolean;
      deduplicated: boolean;
      reason: string;
    };
  };

  try {
    // 1. Owner sends self-message using multi-device companion JID ":0"
    const step1 = await callOwnerEndpoint({
      owner_command: true,
      gowa_device_id: 'wa-test-device',
      chat_jid: '919876543210@s.whatsapp.net',
      sender_jid: '919876543210:0@s.whatsapp.net',
      owner_jid: '919876543210:0@s.whatsapp.net',
      message_id: 'msg-self-100',
      message_text: '9674222014 payment due amount of 100',
    });

    assert.equal(step1.handled, true);
    assert.equal(step1.reason, 'OWNER_CONFIRMATION_REQUESTED');
    assert.equal(sentMessages.length, 1);
    assert.equal(sentMessages[0].phone, '919876543210');
    assert.match(sentMessages[0].text, /\+919674222014/);
    assert.match(sentMessages[0].text, /100/);
    assert.match(sentMessages[0].text, /Message body:/i);
    assert.match(sentMessages[0].text, /payment options for your order/i);

    const buttons1 = sentMessages[0].buttons as Array<{ params: { display_text: string; id: string } }>;
    assert.equal(buttons1.length, 2);
    assert.equal(buttons1[0].params.display_text, 'Confirm / Send');
    assert.equal(buttons1[1].params.display_text, 'Reject');

    const pending = await db.listPendingOwnerConfirmations(created.user.id, device.id);
    assert.equal(pending.length, 1);
    assert.equal(pending[0].customer_contact, '919674222014');

    // 2. Owner taps the Confirm / Send button (using selection_id from sentMessages[0])
    const step2 = await callOwnerEndpoint({
      owner_command: true,
      gowa_device_id: 'wa-test-device',
      chat_jid: '919876543210@s.whatsapp.net',
      sender_jid: '919876543210:0@s.whatsapp.net',
      owner_jid: '919876543210@s.whatsapp.net',
      message_id: 'msg-self-confirm-tap',
      selection_id: buttons1[0].params.id,
    });

    assert.equal(step2.handled, true);
    assert.equal(step2.sent, true);
    assert.equal(step2.reason, 'OWNER_BATCH_CONFIRMED');

    // Destination message goes cleanly to 919674222014 without any links and matches previewed body; receipt goes to owner self-chat
    const destMsg = sentMessages[1];
    assert.equal(destMsg.phone, '919674222014');
    assert.doesNotMatch(destMsg.text, /https?:\/\/|wa\.me/i);
    assert.match(destMsg.text, /100/);
    assert.ok(
      sentMessages[0].text.includes(destMsg.text),
      'Self confirmation message should contain exact body sent to customer'
    );

    const receiptMsg = sentMessages[2];
    assert.equal(receiptMsg.phone, '919876543210');
    assert.match(receiptMsg.text, /\+919674222014/);

    const taskAfter = await db.findCustomerFollowupById(pending[0].id, created.user.id);
    assert.equal(taskAfter?.status, 'SENT');

    // 3. Reject button cancels without sending to customer
    const countBeforeRejectFlow = sentMessages.length;
    const step3 = await callOwnerEndpoint({
      owner_command: true,
      gowa_device_id: 'wa-test-device',
      chat_jid: '919876543210@s.whatsapp.net',
      sender_jid: '919876543210:0@s.whatsapp.net',
      owner_jid: '919876543210@s.whatsapp.net',
      message_id: 'msg-self-reject-1',
      message_text: '9674222015 payment due amount of 250',
    });
    assert.equal(step3.reason, 'OWNER_CONFIRMATION_REQUESTED');
    const promptBtns = sentMessages[countBeforeRejectFlow].buttons as Array<{
      params: { display_text: string; id: string };
    }>;
    assert.equal(promptBtns[1].params.display_text, 'Reject');
    const pendingReject = await db.listPendingOwnerConfirmations(created.user.id, device.id);
    assert.equal(pendingReject.length, 1);

    const step4 = await callOwnerEndpoint({
      owner_command: true,
      gowa_device_id: 'wa-test-device',
      chat_jid: '919876543210@s.whatsapp.net',
      sender_jid: '919876543210:0@s.whatsapp.net',
      owner_jid: '919876543210@s.whatsapp.net',
      message_id: 'msg-self-reject-tap',
      selection_id: promptBtns[1].params.id,
    });
    assert.equal(step4.handled, true);
    assert.equal(step4.sent, false);
    assert.equal(step4.reason, 'OWNER_BATCH_CANCELLED');

    const rejectedTask = await db.findCustomerFollowupById(pendingReject[0].id, created.user.id);
    assert.equal(rejectedTask?.status, 'CANCELLED');
    // Ensure NO message was dispatched to 919674222015
    assert.equal(
      sentMessages.some((m) => m.phone === '919674222015'),
      false
    );
    assert.match(sentMessages.at(-1)!.text, /Rejected/i);

    // 4. Dashboard Single Customer /api/followups/tasks with confirm_in_self_chat drops body + buttons to self number
    const { signAccessToken } = await import('./runtime');
    const jti = 'test-session-jti-1';
    await db.createSessionRecord({
      userId: created.user.id,
      jti,
      refreshToken: 'refresh-tok-1',
      ipHash: '127.0.0.1',
      userAgentSummary: 'test-agent',
      expiresAtIso: new Date(Date.now() + 3600_000).toISOString(),
    });
    const token = signAccessToken(
      {
        id: created.user.id,
        email: created.user.email,
      },
      jti
    );
    const uiResp = await fetch(`${baseUrl}/api/followups/tasks`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${token}`,
      },
      body: JSON.stringify({
        device_id: device.id,
        trigger_type: 'PAYMENT_REQUEST',
        customer_name: 'Riya',
        customer_contact: '+919674222016',
        order_id: 'ORD-901',
        product_name: 'Silk Saree',
        amount_display: '₹799',
        send_now: true,
        confirm_in_self_chat: true,
      }),
    });
    assert.equal(uiResp.status, 201);
    const uiJson = (await uiResp.json()) as {
      confirmation_required?: boolean;
      self_prompt_dispatched?: boolean;
      task: { status: string; id: string };
    };
    assert.equal(uiJson.confirmation_required, true);
    assert.equal(uiJson.self_prompt_dispatched, true);
    assert.equal(uiJson.task.status, 'PENDING_CONFIRMATION');

    const selfDrop = sentMessages.at(-1)!;
    assert.equal(selfDrop.phone, '919876543210');
    assert.match(selfDrop.text, /\+919674222016/);
    assert.match(selfDrop.text, /Riya/);
    assert.match(selfDrop.text, /Silk Saree/);
    assert.match(selfDrop.text, /ORD-901/);
    const dropBtns = selfDrop.buttons as Array<{ params: { display_text: string } }>;
    assert.equal(dropBtns[0].params.display_text, 'Confirm / Send');
    assert.equal(dropBtns[1].params.display_text, 'Reject');
  } finally {
    apiServer.closeAllConnections?.();
    mockGowa.closeAllConnections?.();
    await new Promise<void>((resolve) => apiServer.close(() => resolve()));
    await new Promise<void>((resolve) => mockGowa.close(() => resolve()));
    process.chdir(prevCwd);
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});
