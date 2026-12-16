/**
 * Atomic Subscription Quota & Tenant Configuration Service (PostgreSQL / pg)
 *
 * Guarantees that concurrent n8n webhook bursts can NEVER exceed a tenant's
 * monthly_message_limit by performing a single atomic UPDATE guarded by
 * `messages_used_this_cycle < monthly_message_limit AND status = 'ACTIVE'`.
 */

export const PLAN_CATALOG = {
  FREE: {
    plan_code: 'FREE',
    label: 'Free',
    price_monthly: 0,
    max_devices: 1,
    monthly_message_limit: 100,
    ai_enabled: false,
    webhook_forwarding: false,
    custom_welcome: false,
  },
  PRO: {
    plan_code: 'PRO',
    label: 'Pro',
    price_monthly: 29,
    max_devices: 2,
    monthly_message_limit: 2500,
    ai_enabled: true,
    webhook_forwarding: false,
    custom_welcome: true,
  },
  BUSINESS: {
    plan_code: 'BUSINESS',
    label: 'Business',
    price_monthly: 99,
    max_devices: 5,
    monthly_message_limit: 15000,
    ai_enabled: true,
    webhook_forwarding: true,
    custom_welcome: true,
  },
};

/**
 * Atomically verifies tenant bot state and consumes 1 outbound message quota unit.
 *
 * @param {import('pg').Pool} pool
 * @param {string} gowaDeviceId
 * @param {string} senderPhone
 * @param {string} [messagePreview]
 * @returns {Promise<{
 *   allowed: boolean,
 *   reason?: 'DEVICE_NOT_FOUND' | 'BOT_INACTIVE' | 'SUBSCRIPTION_INACTIVE' | 'QUOTA_EXCEEDED',
 *   user_id?: string,
 *   device_id?: string,
 *   plan_code?: string,
 *   ai_enabled?: boolean,
 *   welcome_message?: string,
 *   system_prompt?: string,
 *   keyword_rules?: Array<{ trigger: string, reply: string, matchType?: string }>,
 *   remaining_quota?: number,
 *   monthly_message_limit?: number,
 *   messages_used_this_cycle?: number
 * }>}
 */
export async function consumeMessageQuota(pool, gowaDeviceId, senderPhone, messagePreview = '') {
  const client = await pool.connect();
  try {
    await client.query('BEGIN');

    // 1. Lookup device + subscription metadata (locked for consistency during cycle reset check)
    const lookupRes = await client.query(
      `SELECT
         d.id AS device_id,
         d.user_id,
         d.bot_active,
         d.welcome_message,
         d.system_prompt,
         d.keyword_rules,
         s.id AS subscription_id,
         s.plan_code,
         s.status AS subscription_status,
         s.monthly_message_limit,
         s.messages_used_this_cycle,
         s.cycle_reset_at,
         s.ai_enabled
       FROM whatsapp_devices d
       JOIN subscriptions s ON s.user_id = d.user_id
       WHERE d.gowa_device_id = $1
       LIMIT 1`,
      [gowaDeviceId]
    );

    if (lookupRes.rowCount === 0) {
      await client.query('ROLLBACK');
      return { allowed: false, reason: 'DEVICE_NOT_FOUND' };
    }

    const tenant = lookupRes.rows[0];

    if (!tenant.bot_active) {
      await client.query('ROLLBACK');
      return {
        allowed: false,
        reason: 'BOT_INACTIVE',
        user_id: tenant.user_id,
        device_id: tenant.device_id,
      };
    }

    if (tenant.subscription_status !== 'ACTIVE') {
      await client.query(
        `INSERT INTO message_logs (user_id, device_id, recipient_phone, direction, status, message_preview)
         VALUES ($1, $2, $3, 'OUTBOUND', 'BLOCKED_QUOTA_EXCEEDED', $4)`,
        [tenant.user_id, tenant.device_id, senderPhone, messagePreview.slice(0, 240)]
      );
      await client.query('COMMIT');
      return {
        allowed: false,
        reason: 'SUBSCRIPTION_INACTIVE',
        user_id: tenant.user_id,
        device_id: tenant.device_id,
      };
    }

    // 2. Roll billing cycle automatically if cycle_reset_at has elapsed
    if (new Date(tenant.cycle_reset_at) <= new Date()) {
      await client.query(
        `UPDATE subscriptions
         SET messages_used_this_cycle = 0,
             cycle_reset_at = NOW() + INTERVAL '30 days',
             updated_at = NOW()
         WHERE id = $1 AND cycle_reset_at <= NOW()`,
        [tenant.subscription_id]
      );
    }

    // 3. Single atomic check-and-increment UPDATE
    const updateRes = await client.query(
      `UPDATE subscriptions
       SET messages_used_this_cycle = messages_used_this_cycle + 1,
           updated_at = NOW()
       WHERE user_id = $1
         AND status = 'ACTIVE'
         AND messages_used_this_cycle < monthly_message_limit
       RETURNING plan_code, monthly_message_limit, messages_used_this_cycle, ai_enabled`,
      [tenant.user_id]
    );

    if (updateRes.rowCount === 0) {
      // Limit reached: log BLOCKED_QUOTA_EXCEEDED atomically
      await client.query(
        `INSERT INTO message_logs (user_id, device_id, recipient_phone, direction, status, message_preview)
         VALUES ($1, $2, $3, 'OUTBOUND', 'BLOCKED_QUOTA_EXCEEDED', $4)`,
        [tenant.user_id, tenant.device_id, senderPhone, messagePreview.slice(0, 240)]
      );
      await client.query('COMMIT');
      return {
        allowed: false,
        reason: 'QUOTA_EXCEEDED',
        user_id: tenant.user_id,
        device_id: tenant.device_id,
        plan_code: tenant.plan_code,
        monthly_message_limit: tenant.monthly_message_limit,
        messages_used_this_cycle: tenant.messages_used_this_cycle,
        remaining_quota: 0,
      };
    }

    const updatedSub = updateRes.rows[0];

    // 4. Record successful outbound authorization
    await client.query(
      `INSERT INTO message_logs (user_id, device_id, recipient_phone, direction, status, message_preview)
       VALUES ($1, $2, $3, 'OUTBOUND', 'SENT', $4)`,
      [tenant.user_id, tenant.device_id, senderPhone, messagePreview.slice(0, 240)]
    );

    await client.query('COMMIT');

    return {
      allowed: true,
      user_id: tenant.user_id,
      device_id: tenant.device_id,
      plan_code: updatedSub.plan_code,
      ai_enabled: updatedSub.ai_enabled,
      welcome_message: updatedSub.ai_enabled ? tenant.welcome_message : '',
      system_prompt: updatedSub.ai_enabled ? tenant.system_prompt : '',
      keyword_rules: Array.isArray(tenant.keyword_rules) ? tenant.keyword_rules : [],
      messages_used_this_cycle: updatedSub.messages_used_this_cycle,
      monthly_message_limit: updatedSub.monthly_message_limit,
      remaining_quota: Math.max(0, updatedSub.monthly_message_limit - updatedSub.messages_used_this_cycle),
    };
  } catch (err) {
    await client.query('ROLLBACK').catch(() => {});
    throw err;
  } finally {
    client.release();
  }
}
