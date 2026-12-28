import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { reply, parseLocalTime } from '../worker.js';

async function captureReply(message) {
  let captured;
  const originalFetch = globalThis.fetch;
  globalThis.fetch = async (url, options) => {
    captured = { url, options };
    return new Response('{}', { status: 200 });
  };
  try {
    await reply('test-reply-token', message, { LINE_CHANNEL_ACCESS_TOKEN: 'test-token' });
  } finally {
    globalThis.fetch = originalFetch;
  }
  return captured;
}

test('normalizes literal backslash-n sequences to actual line feeds', async () => {
  const sent = await captureReply('第一行\\n第二行\\n第三行');
  const payload = JSON.parse(sent.options.body);
  assert.equal(payload.messages[0].text, '第一行\n第二行\n第三行');
  assert.equal(payload.messages[0].text.includes('\\n'), false);
});

test('preserves actual line feeds through JSON serialization and parsing', async () => {
  const sent = await captureReply('第一行\n第二行');
  const payload = JSON.parse(sent.options.body);
  assert.equal(payload.messages[0].text, '第一行\n第二行');
  assert.equal(payload.messages[0].text.split('\n').length, 2);
});

test('does not alter ordinary single-line replies', async () => {
  const sent = await captureReply('找不到這隻 BOSS：測試王');
  const payload = JSON.parse(sent.options.body);
  assert.equal(payload.messages[0].text, '找不到這隻 BOSS：測試王');
});

test('applies LINE text length limit after newline normalization', async () => {
  const sent = await captureReply('甲'.repeat(4898) + '\\n乙丙丁');
  const payload = JSON.parse(sent.options.body);
  assert.equal(payload.messages[0].text.length, 4900);
  assert.equal(payload.messages[0].text.slice(-2), '\n乙');
});

test('all webhook text replies pass through the guarded reply transport', async () => {
  const source = await readFile(new URL('../worker.js', import.meta.url), 'utf8');
  assert.match(source, /if \(answer\) await reply\(event\.replyToken, answer, env\)/);
  assert.match(source, /String\(message\)\.replace\(\/\\\\n\/g, '\\n'\)/);
});

test('interprets 22:16 as yesterday when current Taipei time is 01:26', () => {
  const now = Date.parse('2026-12-29T01:26:00+08:00');
  assert.equal(parseLocalTime('2216', 'Asia/Taipei', now), Date.parse('2026-12-28T22:16:00+08:00'));
});

test('keeps a near-future time as future so the command rejects it', () => {
  const now = Date.parse('2026-12-29T01:26:00+08:00');
  const parsed = parseLocalTime('0146', 'Asia/Taipei', now);
  assert.equal(parsed, Date.parse('2026-12-29T01:46:00+08:00'));
  assert.ok(parsed > now);
});

test('parses clock time using the user-bound Auckland timezone', () => {
  const now = Date.parse('2026-12-29T06:26:00+13:00');
  assert.equal(parseLocalTime('2216', 'Pacific/Auckland', now), Date.parse('2026-12-28T22:16:00+13:00'));
});

test('BOSS commands load the sender timezone instead of hard-coding Taipei', async () => {
  const source = await readFile(new URL('../worker.js', import.meta.url), 'utf8');
  assert.ok(source.includes('const timezone = await getUserTimezone(userId, env)'));
  assert.ok(source.includes('parseLocalTime(timeText, timezone)'));
});
test('變形怪 is a recognized alias for 變形怪首領★', async () => {
  const source = await readFile(new URL('../worker.js', import.meta.url), 'utf8');
  assert.match(source, /\['變形怪首領★', \['變', '變形怪'\]\]/);
});
