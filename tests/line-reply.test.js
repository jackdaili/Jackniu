import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { reply } from '../worker.js';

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
