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
  const sentMessages: Array<{
    url: string;
    phone: string;
    text: string;
    buttons?: unknown[];
    isMultipartImage?: boolean;
  }> = [];

  const mockGowa = http.createServer(async (req, res) => {
    const chunks: Buffer[] = [];
    for await (const chunk of req) chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk));
    const rawBody = Buffer.concat(chunks).toString('utf8');
    const contentType = String(req.headers['content-type'] || '');
    if (contentType.includes('multipart/form-data')) {
      const phoneMatch = /name="phone"\r?\n\r?\n([^\r\n]+)/i.exec(rawBody);
      const captionMatch = /name="caption"\r?\n\r?\n([\s\S]*?)\r?\n--/i.exec(rawBody);
      sentMessages.push({
        url: req.url || '',
        phone: (phoneMatch?.[1] || '').trim(),
        text: (captionMatch?.[1] || '').trim(),
        isMultipartImage: true,
      });
    } else {
      const parsed = JSON.parse(rawBody || '{}') as {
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
    }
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
  const { registerMessagingRoutes } = await import('./controllers/messaging');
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
    'CONNECTED',
    { business_mode: 'support' }
  );
  await db.updateDeviceConnection(device.id, 'CONNECTED', '+919876543210');

  const sampleQrPng =
    'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==';
  await db.upsertPaymentProfile(created.user.id, {
    business_display_name: 'Test Merchant Studio',
    allow_customer_choice: true,
    default_currency: 'INR',
    owner_confirm_mode: 'smart',
    owner_send_self_receipt: true,
    payment_link_enabled: false,
    payment_link_url: '',
    payment_link_label: 'Pay Online',
    upi_enabled: true,
    upi_id: 'merchant@upi',
    upi_payee_name: 'Test Merchant',
    qr_enabled: true,
    qr_image_data_url: sampleQrPng,
    qr_caption: 'Scan QR with any UPI app',
    bank_enabled: false,
    bank_name: '',
    bank_account_holder: '',
    bank_account_number: '',
    bank_routing_code: '',
    cod_enabled: false,
    cod_note: '',
  });

  const app = express();
  app.use(express.json());
  registerOwnerCommandRoutes(app);
  registerCommerceRoutes(app);
  registerMessagingRoutes(app);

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

    // Destination receives QR image (/send/image) + exact previewed payment body (/send/interactive) without any links; receipt goes to owner self-chat
    const destQrMsg = sentMessages[1];
    assert.equal(destQrMsg.url, '/send/image');
    assert.equal(destQrMsg.isMultipartImage, true);
    assert.equal(destQrMsg.phone, '919674222014');
    assert.match(destQrMsg.text, /₹100/);

    const destMsg = sentMessages[2];
    assert.equal(destMsg.url, '/send/interactive');
    assert.equal(destMsg.phone, '919674222014');
    assert.doesNotMatch(destMsg.text, /https?:\/\/|wa\.me/i);
    assert.match(destMsg.text, /100/);
    assert.ok(
      sentMessages[0].text.includes(destMsg.text),
      'Self confirmation message should contain exact body sent to customer'
    );

    const shortRef1 = pending[0].id.replace(/[^a-z0-9]/gi, '').toUpperCase().slice(0, 6);
    const receiptMsg = sentMessages[3];
    assert.equal(receiptMsg.phone, '919876543210');
    assert.match(receiptMsg.text, /\+919674222014/);
    assert.match(receiptMsg.text, new RegExp(`Ref: ${shortRef1}`));
    assert.match(receiptMsg.text, new RegExp(pending[0].id));

    const taskAfter = await db.findCustomerFollowupById(pending[0].id, created.user.id);
    assert.equal(taskAfter?.status, 'SENT');
    assert.equal(taskAfter?.currency_code, 'INR');
    assert.ok(taskAfter?.outbound_message_id);
    assert.match(destMsg.text, new RegExp(`Ref: ${shortRef1}\\b`));
    assert.doesNotMatch(destMsg.text, new RegExp(pending[0].id));
    assert.match(destMsg.text, /₹100/);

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

    // 5. Customer 919674222014 texts "get qr" -> receives QR image (/send/image) + ₹100 payment instructions & Payment Done button
    const callCustomerInbound = async (payload: Record<string, unknown>) => {
      const resp = await fetch(`${baseUrl}/api/internal/n8n/process-and-send`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'x-internal-secret': INTERNAL_N8N_SECRET,
        },
        body: JSON.stringify(payload),
      });
      assert.equal(resp.status, 200);
      return (await resp.json()) as { allowed?: boolean; sent?: boolean; reason?: string };
    };

    const countBeforeQr = sentMessages.length;
    const qrRes = await callCustomerInbound({
      gowa_device_id: 'wa-test-device',
      sender_phone: '919674222014',
      message_text: 'get qr',
      message_id: 'cust-in-getqr-1',
    });
    assert.equal(qrRes.allowed, true);
    assert.equal(qrRes.sent, true);

    const qrSlice = sentMessages.slice(countBeforeQr);
    assert.equal(qrSlice.length, 2);
    assert.equal(qrSlice[0].url, '/send/image');
    assert.equal(qrSlice[0].isMultipartImage, true);
    assert.equal(qrSlice[0].phone, '919674222014');
    assert.match(qrSlice[0].text, /₹100/);
    assert.match(qrSlice[0].text, new RegExp(`Ref: ${shortRef1}\\b`));
    assert.doesNotMatch(qrSlice[0].text, new RegExp(pending[0].id));

    assert.equal(qrSlice[1].url, '/send/interactive');
    assert.equal(qrSlice[1].phone, '919674222014');
    assert.match(qrSlice[1].text, /₹100/);
    assert.match(qrSlice[1].text, new RegExp(`Ref: ${shortRef1}\\b`));
    assert.doesNotMatch(qrSlice[1].text, new RegExp(pending[0].id));
    const qrButtons = qrSlice[1].buttons as Array<{ params: { display_text: string; id: string } }>;
    assert.equal(qrButtons[0].params.display_text, 'Payment Done');

    const taskAfterQr = await db.findCustomerFollowupById(pending[0].id, created.user.id);
    assert.ok(taskAfterQr?.outbound_message_id);

    // 6. Customer replies quoting the QR payment message with "payment done" -> task becomes PAID & owner self-chat receives Customer Paid receipt with all identifiers + ₹100
    const countBeforePaid = sentMessages.length;
    const paidRes = await callCustomerInbound({
      gowa_device_id: 'wa-test-device',
      sender_phone: '919674222014',
      message_text: 'payment done',
      message_id: 'cust-in-paid-1',
      quoted_message_id: taskAfterQr!.outbound_message_id,
    });
    assert.equal(paidRes.allowed, true);
    assert.equal(paidRes.sent, true);

    const paidSlice = sentMessages.slice(countBeforePaid);
    // Owner self receipt is sent during payment confirmation, followed by customer confirmation message
    const ownerReceipt = paidSlice.find((m) => m.phone === '919876543210');
    const custConfirm = paidSlice.find((m) => m.phone === '919674222014');
    assert.ok(ownerReceipt, 'Owner self number must receive Customer Paid notification');
    assert.match(ownerReceipt.text, /Customer Paid/i);
    assert.match(ownerReceipt.text, /₹100/);
    assert.match(ownerReceipt.text, /INR/);
    assert.match(ownerReceipt.text, /"payment done"/i);
    assert.match(ownerReceipt.text, new RegExp(`Ref: ${shortRef1}\\b`));
    assert.match(ownerReceipt.text, new RegExp(pending[0].id));
    assert.match(ownerReceipt.text, /cust-in-paid-1/);
    assert.match(ownerReceipt.text, new RegExp(taskAfterQr!.outbound_message_id!));
    assert.match(ownerReceipt.text, /Ledger Key:/i);

    assert.ok(custConfirm);
    assert.match(custConfirm.text, /₹100/);
    assert.match(custConfirm.text, new RegExp(`Ref: ${shortRef1}\\b`));
    assert.doesNotMatch(custConfirm.text, new RegExp(pending[0].id));

    const taskAfterPaid = await db.findCustomerFollowupById(pending[0].id, created.user.id);
    assert.equal(taskAfterPaid?.status, 'PAID');
    assert.equal(taskAfterPaid?.customer_feedback, 'payment done');

    // 7. When QR image wasn't uploaded (UPI-only profile), "9674222019 qr 250" treats QR as payment,
    // auto-generates a UPI QR PNG for /send/image, and unquoted "payment done Ref: <6char>" resolves cleanly.
    await db.upsertPaymentProfile(created.user.id, {
      business_display_name: 'Test Merchant Studio',
      allow_customer_choice: true,
      default_currency: 'INR',
      owner_confirm_mode: 'smart',
      owner_send_self_receipt: true,
      payment_link_enabled: false,
      payment_link_url: '',
      payment_link_label: 'Pay Online',
      upi_enabled: true,
      upi_id: 'merchant@upi',
      upi_payee_name: 'Test Merchant',
      qr_enabled: false,
      qr_image_data_url: '',
      qr_caption: 'Scan UPI QR to pay',
      bank_enabled: false,
      bank_name: '',
      bank_account_holder: '',
      bank_account_number: '',
      bank_routing_code: '',
      cod_enabled: false,
      cod_note: '',
    });

    const countBeforeQrCmd = sentMessages.length;
    const qrCmdStep = await callOwnerEndpoint({
      owner_command: true,
      gowa_device_id: 'wa-test-device',
      chat_jid: '919876543210@s.whatsapp.net',
      sender_jid: '919876543210:0@s.whatsapp.net',
      owner_jid: '919876543210:0@s.whatsapp.net',
      message_id: 'msg-self-qr-250',
      message_text: '9674222019 qr 250',
    });
    assert.equal(qrCmdStep.reason, 'OWNER_CONFIRMATION_REQUESTED');
    const qrCmdBtns = sentMessages[countBeforeQrCmd].buttons as Array<{
      params: { display_text: string; id: string };
    }>;

    const qrConfirmStep = await callOwnerEndpoint({
      owner_command: true,
      gowa_device_id: 'wa-test-device',
      chat_jid: '919876543210@s.whatsapp.net',
      sender_jid: '919876543210:0@s.whatsapp.net',
      owner_jid: '919876543210:0@s.whatsapp.net',
      message_id: 'msg-self-qr-confirm',
      selection_id: qrCmdBtns[0].params.id,
    });
    assert.equal(qrConfirmStep.reason, 'OWNER_BATCH_CONFIRMED');

    const sentAfterQrConfirm = sentMessages.slice(countBeforeQrCmd + 1);
    const autoQrImg = sentAfterQrConfirm.find(
      (m) => m.phone === '919674222019' && m.url === '/send/image'
    );
    const autoQrBody = sentAfterQrConfirm.find(
      (m) => m.phone === '919674222019' && m.url === '/send/interactive'
    );
    assert.ok(autoQrImg, 'Generated UPI QR PNG must be dispatched when qr_image_data_url is empty');
    assert.ok(autoQrBody);
    assert.ok(
      sentMessages[countBeforeQrCmd].text.includes(autoQrBody.text),
      'Preview body and dispatched customer body must stay identical'
    );

    const refMatch = /Ref:\s*([A-Z0-9]{4,9})/.exec(autoQrBody.text);
    assert.ok(refMatch, 'Customer body must include 4-9 char Ref');
    const shortRef2 = refMatch[1];

    const unquotedPaidRes = await callCustomerInbound({
      gowa_device_id: 'wa-test-device',
      sender_phone: '919674222019',
      message_text: `payment done Ref: ${shortRef2}`,
      message_id: 'cust-in-paid-shortref',
    });
    assert.equal(unquotedPaidRes.allowed, true);
    assert.equal(unquotedPaidRes.sent, true);

    const tasks2019 = (await db.listCustomerFollowups(created.user.id, 20)).filter(
      (t) => t.customer_contact === '919674222019'
    );
    assert.equal(tasks2019[0]?.status, 'PAID');
  } finally {
    apiServer.closeAllConnections?.();
    mockGowa.closeAllConnections?.();
    await new Promise<void>((resolve) => apiServer.close(() => resolve()));
    await new Promise<void>((resolve) => mockGowa.close(() => resolve()));
    process.chdir(prevCwd);
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});
