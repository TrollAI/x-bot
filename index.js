// bot.js
import 'dotenv/config';
import { TwitterApi } from 'twitter-api-v2';
import fetch from 'node-fetch';

// ---------- Config ----------
const MENTION_POLL_SECONDS = 10;
const AI_ENDPOINT = 'https://trollai.app/api/grok1';

// ---------- X client ----------
const twitter = new TwitterApi({
  appKey: process.env.X_APP_KEY,
  appSecret: process.env.X_APP_SECRET,
  accessToken: process.env.X_ACCESS_TOKEN,
  accessSecret: process.env.X_ACCESS_SECRET,
}).readWrite;

let selfUserId = null;
let selfUsername = process.env.X_USERNAME || null;
let lastMentionId = null;

// ---------- AI helper ----------
async function aiGenerate({ prompt, agent }) {
  const res = await fetch(AI_ENDPOINT, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      'Authorization': `Bearer ${process.env.AI_BEARER}`,
      'Accept': 'application/json',
    },
    body: JSON.stringify({
      prompt,
      agent: agent || process.env.AI_AGENT || 'trollface',
    }),
  });

  if (!res.ok) {
    const text = await res.text().catch(() => '');
    throw new Error(`AI API ${res.status}: ${text || 'Request failed'}`);
  }
  const data = await res.json();
  const output = data?.text ?? data?.message ?? data?.response ?? JSON.stringify(data);
  return String(output).trim().slice(0, 270);
}

// ---------- Reply to mentions ----------
async function fetchMentionsAndReply() {
  if (!selfUserId) return;

  try {
    const params = {
      expansions: 'author_id',
      'tweet.fields': 'created_at,author_id,conversation_id',
      max_results: 25,
      ...(lastMentionId ? { since_id: lastMentionId } : {}),
    };

    const mentions = await twitter.v2.userMentionTimeline(selfUserId, params);
    const tweets = mentions.tweets ?? [];

    if (tweets.length > 0) {
      lastMentionId = tweets[0].id;
    }

    for (const t of tweets.reverse()) {
      if (String(t.author_id) === String(selfUserId)) continue;

      const user = await twitter.v2.user(t.author_id);
      const screen = user?.data?.username ? `@${user.data.username}` : '';

      const replyPrompt = `${process.env.AI_REPLY_PREFIX || ''}User ${screen} mentioned the bot. Original text: "${t.text}". Reply concisely, friendly, and relevant.`;

      let replyText = await aiGenerate({ prompt: replyPrompt });
      if (screen && !replyText.startsWith(screen)) {
        replyText = `${screen} ${replyText}`;
      }

      await twitter.v2.tweet({
        text: replyText,
        reply: { in_reply_to_tweet_id: t.id },
      });

      console.log(`[REPLIED] to ${screen} :: ${replyText}`);
    }
  } catch (e) {
    console.error('mention loop error:', e.message);
  }
}

// ---------- Boot ----------
(async function main() {
  try {
    const me = await twitter.v2.me();
    selfUserId = me?.data?.id;
    selfUsername = selfUsername || me?.data?.username;
    console.log(`Logged in as @${selfUsername} (id ${selfUserId})`);

    try {
      const recent = await twitter.v2.userMentionTimeline(selfUserId, { max_results: 5 });
      if (recent?.meta?.newest_id) lastMentionId = recent.meta.newest_id;
    } catch {}

    setInterval(fetchMentionsAndReply, MENTION_POLL_SECONDS * 1000);

    console.log('Bot is running...');
  } catch (e) {
    console.error('Fatal init error:', e);
    process.exit(1);
  }
})();