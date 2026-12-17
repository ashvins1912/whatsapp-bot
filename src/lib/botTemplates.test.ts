import test from 'node:test';
import assert from 'node:assert/strict';
import {
  BOT_PRESET_TEMPLATES,
  buildLogsCsv,
  escapeCsvCell,
  simulateBotDryRun,
} from './botTemplates';

test('simulateBotDryRun matches keywords first, avoids charging unmatched Free tier messages', () => {
  const rules = BOT_PRESET_TEMPLATES[0].keyword_rules;

  const hit = simulateBotDryRun('Tell me pricing', rules, false, '', '');
  assert.equal(hit.wouldSend, true);
  assert.equal(hit.route, 'keyword');
  assert.equal(hit.matchedTrigger, 'pricing');

  const missFree = simulateBotDryRun('Random question', rules, false, '', '');
  assert.equal(missFree.wouldSend, false);
  assert.equal(missFree.route, 'no_match');

  const missProAi = simulateBotDryRun('Random question', rules, true, 'Helpful agent', '');
  assert.equal(missProAi.wouldSend, true);
  assert.equal(missProAi.route, 'ai_agent');
});

test('escapeCsvCell neutralizes spreadsheet formula injection prefixes', () => {
  assert.equal(escapeCsvCell('=CMD|"/C calc"!A0'), `"'=CMD|""/C calc""!A0"`);
  assert.equal(escapeCsvCell('+14155550100'), `"'${'+14155550100'}"`);
  assert.equal(escapeCsvCell('@SUM(A1:A2)'), `"'@SUM(A1:A2)"`);
  assert.equal(escapeCsvCell('Normal message'), `"Normal message"`);
});

test('buildLogsCsv produces RFC4180 CSV with header and sanitized rows', () => {
  const csv = buildLogsCsv([
    {
      id: 'log-1',
      user_id: 'u-1',
      device_id: 'd-1',
      gowa_device_id: 'acme-01',
      recipient_phone: '+14155550100',
      direction: 'OUTBOUND',
      status: 'SENT',
      message_preview: '=HYPERLINK("http://evil.test","click")',
      created_at: '2026-12-16T08:00:00.000Z',
    },
  ]);

  const rows = csv.split('\r\n');
  assert.equal(rows.length, 2);
  assert.ok(rows[1].includes(`"'=HYPERLINK(""http://evil.test"",""click"")"`));
});

test('WhatsApp dry-run matches active webhook fallback without enabling paid AI or custom greeting',()=>{
  const rules=BOT_PRESET_TEMPLATES[0].keyword_rules;
  const hit=simulateBotDryRun('PRICIGN',rules,false,'','',{allowDefaultReply:true});
  assert.equal(hit.route,'keyword');
  const miss=simulateBotDryRun('unmatched zebra',rules,false,'','',{allowDefaultReply:true,responseLanguage:'en'});
  assert.equal(miss.wouldSend,true);
  assert.equal(miss.route,'welcome');
  assert.equal(miss.replyText,'Thanks for your message. Could you share a little more about what you need?');
});
