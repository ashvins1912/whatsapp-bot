import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import {
  buildInteractiveClosingQuestion,
  buildKnowledgePromptContext,
  buildRollingSummary,
  detectUserEmotion,
  extractConversationKnowledge,
  scrubPii,
} from './conversationMemory';
import {
  buildOttFollowUpChips,
  detectOttIntent,
  formatOttReply,
  recommendOttTitles,
} from './ottRecommendations';
import {
  clearUserKnowledgeProfile,
  getSharedKnowledgeSnapshot,
  getUserKnowledgeProfile,
  recordConversationLearning,
  setKnowledgeStorePathForTests,
} from '../../server/services/assistantKnowledgeStore';
import { preserveGoogleNewsLinks } from '../../server/services/replyPresentation';

test('detects user emotions across English and Hinglish', () => {
  assert.equal(detectUserEmotion('I am feeling really stressed today'), 'stressed');
  assert.equal(detectUserEmotion('bahut bore ho raha hoon yaar'), 'bored');
  assert.equal(detectUserEmotion('mood off hai aaj, feeling low'), 'sad');
  assert.equal(detectUserEmotion('I am so tired after a long day'), 'tired');
  assert.equal(detectUserEmotion('Maza aa gaya, super excited!'), 'excited');
  assert.equal(detectUserEmotion('Date night movie please'), 'romantic');
});

test('extracts personal knowledge & scrubs PII from shared tips', () => {
  const extracted = extractConversationKnowledge(
    'My name is Rahul and I loved Panchayat on Prime Video! I hate horror, prefer Hindi comedy. Fun fact: email me@example.com or call 9876543210 — Panchayat was filmed in Mahodiya village.'
  );
  assert.equal(extracted.preferredName, 'Rahul');
  assert.ok(extracted.likedShows.includes('Panchayat'));
  assert.ok(extracted.platforms.includes('Prime Video'));
  assert.ok(extracted.languages.includes('Hindi'));
  assert.ok(extracted.genresLiked.includes('comedy'));
  assert.ok(extracted.genresDisliked.includes('horror'));
  assert.ok(extracted.safeCommunityTip);
  assert.ok(!extracted.safeCommunityTip!.includes('me@example.com'));
  assert.ok(!extracted.safeCommunityTip!.includes('9876543210'));

  assert.equal(scrubPii('Reach me at test@abc.com +91 98765 43210 https://evil.test/x'), 'Reach me at');
});

test('detects OTT requests and seamless follow-ups while skipping business queries', () => {
  const initial = detectOttIntent('Recommend latest Hindi thriller web series on Netflix');
  assert.equal(initial.isOtt, true);
  assert.equal(initial.platform, 'Netflix');
  assert.equal(initial.language, 'Hindi');
  assert.equal(initial.genre, 'thriller');
  assert.equal(initial.wantsLatest, true);

  const followUp = detectOttIntent('something lighter?', 'ott');
  assert.equal(followUp.isOtt, true);
  assert.equal(followUp.genre, 'feel-good');

  const outsideContext = detectOttIntent('something lighter?', 'social');
  assert.equal(outsideContext.isOtt, false);

  const business = detectOttIntent('Track order #ORD-1042 please', 'ott');
  assert.equal(business.isOtt, false);
});

test('ranks OTT recommendations using emotion, exclusions, and community signals', () => {
  const intent = detectOttIntent("I'm stressed and tired, suggest a show");
  const firstBatch = recommendOttTitles({ intent, limit: 3 });
  assert.equal(firstBatch.length, 3);
  assert.ok(firstBatch.some((p) => p.genres.includes('feel-good') || p.genres.includes('comedy')));

  const secondBatch = recommendOttTitles({
    intent,
    excludeTitles: firstBatch.map((p) => p.title),
    limit: 3,
  });
  for (const item of secondBatch) {
    assert.ok(!firstBatch.some((f) => f.title === item.title));
  }

  const chips = buildOttFollowUpChips({ intent, language: 'en' });
  assert.ok(chips.length >= 2 && chips.length <= 3);
});

test('persists personal memory privately and shares anonymized knowledge with future users', () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'relaywa-knowledge-'));
  const storePath = path.join(tmpDir, 'knowledge.json');
  setKnowledgeStorePathForTests(storePath);

  try {
    const extA = extractConversationKnowledge(
      'My name is Priya, I loved Panchayat and Gullak, Hindi comedy on Prime Video. Fun fact: Gullak episodes are super short and cozy.'
    );
    recordConversationLearning({
      userKey: 'user:alice',
      extracted: extA,
      topic: 'ott',
      emotion: 'happy',
      recommendedTitles: ['Panchayat', 'Gullak'],
      contributeToShared: true,
    });

    const alice = getUserKnowledgeProfile('user:alice');
    assert.ok(alice);
    assert.equal(alice!.preferredName, 'Priya');
    assert.ok(alice!.likedShows.includes('Panchayat'));

    // Another user sees community popularity & tips, NEVER Priya's name
    const shared = getSharedKnowledgeSnapshot();
    assert.ok(shared.popularShows.some((s) => s.title === 'Panchayat' && s.likes >= 1));
    assert.ok(shared.communityTips.length >= 1);
    assert.ok(!JSON.stringify(shared).includes('Priya'));

    const bobPrompt = buildKnowledgePromptContext({
      profile: getUserKnowledgeProfile('user:bob'),
      shared,
      currentEmotion: 'bored',
      activeTopic: 'ott',
      rollingSummary: buildRollingSummary('', [
        { role: 'user', text: 'I finished Kota Factory' },
        { role: 'assistant', text: 'Great choice!' },
        ...Array.from({ length: 12 }, (_, i) => ({
          role: (i % 2 === 0 ? 'user' : 'assistant') as 'user' | 'assistant',
          text: `Turn ${i}`,
        })),
      ]),
    });
    assert.ok(bobPrompt.includes('Community Favorite Shows'));
    assert.ok(bobPrompt.includes('Panchayat'));
    assert.ok(!bobPrompt.includes('Priya'));
    assert.ok(bobPrompt.includes('INTERACTIVE STYLE'));

    // Reply includes live Google News link preserved + interactive closing question
    const reply = formatOttReply({
      picks: recommendOttTitles({
        intent: detectOttIntent('Hindi comedy on OTT'),
        shared,
        limit: 2,
      }),
      liveHeadlines: [
        {
          title: 'New Hindi Web Series Premieres This Friday',
          link: 'https://news.google.com/rss/articles/CBMiTestOtt',
          source: 'Indian Express',
        },
      ],
      intent: detectOttIntent('Hindi comedy on OTT'),
      language: 'en',
      shared,
    });
    assert.ok(reply.includes('https://news.google.com/rss/articles/CBMiTestOtt'));
    assert.ok(preserveGoogleNewsLinks(reply).includes('https://news.google.com/rss/articles/CBMiTestOtt'));
    assert.ok(reply.includes('?'));
    assert.ok(buildInteractiveClosingQuestion({ topic: 'news', emotion: 'stressed', language: 'en' }).includes('feel-good'));

    assert.equal(clearUserKnowledgeProfile('user:alice'), true);
    assert.equal(getUserKnowledgeProfile('user:alice'), null);
  } finally {
    setKnowledgeStorePathForTests(null);
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});
