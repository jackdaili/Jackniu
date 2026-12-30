import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { reply, parseLocalTime, parseBootTime, nextCycleAt, buildBossTableFlex, resolveBossName } from '../worker.js';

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

test('BOSS table uses green for own kills and red for enemy kills', () => {
  const rows = [
    {boss:{name:'變形怪首領★',kind:'cycle',latest_user_id:'enemy:U123'},respawn:'01:46',expiredCount:0,marker:'🔴',hasKill:true},
    {boss:{name:'紅王★',kind:'cycle',latest_user_id:'U456'},respawn:'02:00',expiredCount:0,marker:'🟢',hasKill:true},
    {boss:{name:'蜘蛛',kind:'cycle'},respawn:'尚未記錄',expiredCount:0,marker:'⚪',hasKill:false}
  ];
  const flex = buildBossTableFlex(rows, Date.parse('2026-12-29T01:30:00+08:00'), 'Asia/Taipei');
  assert.equal(flex.type, 'flex');
  const bossRows = flex.contents.body.contents.filter(item => item.type === 'box');
  assert.equal(bossRows[0].contents[1].text, '變形怪首領★');
  assert.equal(bossRows[0].contents[1].color, '#EF4444');
  assert.equal(bossRows[0].contents[0].text.startsWith('🔴'), true);
  assert.equal(bossRows[1].contents[1].color, '#22C55E');
  assert.equal(bossRows[1].contents[0].text.startsWith('🟢'), true);
  assert.equal(bossRows[2].contents[1].color, '#FFFFFF');
});

test('reply sends Flex table payload without converting it to plain text', async () => {
  let captured;
  const originalFetch = globalThis.fetch;
  globalThis.fetch = async (url, options) => {
    captured = JSON.parse(options.body);
    return new Response('{}', {status:200});
  };
  try {
    const flex = buildBossTableFlex([], Date.parse('2026-12-29T01:30:00+08:00'));
    await reply('token', flex, {LINE_CHANNEL_ACCESS_TOKEN:'test-token'});
  } finally {
    globalThis.fetch = originalFetch;
  }
  assert.equal(captured.messages[0].type, 'flex');
  assert.equal(captured.messages[0].contents.type, 'bubble');
});

test('K boss lookup accepts both full canonical name and shorthand', () => {
  const bosses = [
    {id:7,name:'變形怪首領★'},
    {id:8,name:'大黑長者'}
  ];
  for (const input of ['變形怪首領★','變形怪','變']) {
    assert.equal(resolveBossName(bosses, input)?.id, 7, input);
  }
  assert.equal(resolveBossName(bosses, '大黑長者')?.id, 8);
  assert.equal(resolveBossName(bosses, '大黑')?.id, 8);
});

test('full BOSS names resolve before aliases and retain the exact database record', () => {
  const boss = {id:12,name:'巨大飛龍★',kind:'cycle'};
  assert.equal(resolveBossName([boss], '巨大飛龍★'), boss);
  assert.equal(resolveBossName([boss], '巨飛'), boss);
});

test('PWA shell is public and does not require LINE login', async () => {
  const html = await readFile(new URL('../app/index.html', import.meta.url), 'utf8');
  const manifest = JSON.parse(await readFile(new URL('../app/manifest.webmanifest', import.meta.url), 'utf8'));
  const sw = await readFile(new URL('../app/sw.js', import.meta.url), 'utf8');
  assert.match(html, /公開使用 · 無需登入/);
  assert.doesNotMatch(html, /使用 LINE 登入/);
  assert.match(html, /\/api\/groups/);
  assert.equal(manifest.name, '天堂M BOSS');
  assert.equal(manifest.display, 'standalone');
  assert.match(sw, /addEventListener/);
});

test('public BOSS App API does not require login or LINE membership verification', async () => {
  const source = await readFile(new URL('../worker.js', import.meta.url), 'utf8');
  const apiStart = source.indexOf('async function handleAppApi');
  const apiEnd = source.indexOf('async function verifySignature', apiStart);
  const api = source.slice(apiStart, apiEnd);
  assert.ok(apiStart >= 0 && apiEnd > apiStart);
  assert.doesNotMatch(api, /appRequireSession|appIsGroupMember/);
  assert.match(api, /SELECT group_id FROM groups/);
  assert.match(api, /public-app/);
  assert.match(api, /INSERT INTO kills/);
});

test('PWA is bound to Worker assets without replacing the LINE webhook', async () => {
  const wrangler = await readFile(new URL('../wrangler.toml', import.meta.url), 'utf8');
  const source = await readFile(new URL('../worker.js', import.meta.url), 'utf8');
  assert.match(wrangler, /binding = "ASSETS"/);
  assert.match(source, /url\.pathname !== '\/webhook' \|\| request\.method !== 'POST'/);
  assert.match(source, /if \(env\.ASSETS\) return env\.ASSETS\.fetch\(request\)/);
});

test('boot command accepts kj case-insensitively and supports current-time default', async () => {
  const source = await readFile(new URL('../worker.js', import.meta.url), 'utf8');
  assert.match(source, /text\.match\(\/\^\(\?:開機\|kj\)/i);
  assert.match(source, /bootMatch\[1\] \? parseBootTime\(bootMatch\[1\]\.trim\(\), now\) : now/);
  assert.match(source, /if \(!isAdmin\(userId, env\)\) return '只有管理員可以設定開機時間。'/);
});

test('boot time parses a manually selected Taipei clock on the current date', () => {
  const now = Date.parse('2026-12-30T01:00:00+08:00');
  assert.equal(parseBootTime('23:30', now), Date.parse('2026-12-30T23:30:00+08:00'));
  assert.equal(parseBootTime('0735', now), Date.parse('2026-12-30T07:35:00+08:00'));
  assert.equal(parseBootTime('24:00', now), null);
});

test('boot reset starts every cycle at boot plus one minute and recurring respawns advance by intervals', () => {
  const bootAt = Date.parse('2026-12-30T08:00:00+08:00');
  const cycleBaseAt = bootAt + 60_000;
  const interval = 2 * 60 * 60 * 1000;
  const firstRespawnAt = cycleBaseAt + interval;
  assert.equal(firstRespawnAt, Date.parse('2026-12-30T10:01:00+08:00'));
  assert.equal(firstRespawnAt, cycleBaseAt + interval);
  assert.equal(nextCycleAt(cycleBaseAt, interval, Date.parse('2026-12-30T12:30:00+08:00')), Date.parse('2026-12-30T14:01:00+08:00'));
});

test('fixed boss schedules are not routed through cycle boot-time reset', async () => {
  const source = await readFile(new URL('../worker.js', import.meta.url), 'utf8');
  assert.match(source, /if \(boss\.kind === 'fixed'\) \{[\s\S]*?getFixedBossStatus\(boss\.name, now, TZ\)/);
  assert.match(source, /if\(b\.kind==='fixed'\) \{[\s\S]*?getFixedBossStatus\(b\.name,now,timezone\)/);
});


test('boot reset applies a one-minute baseline to every cycle boss and ignores kills at or before it', async () => {
  const source = await readFile(new URL('../worker.js', import.meta.url), 'utf8');
  assert.match(source, /const bootBaseAt\s*=\s*bootAt\s*==\s*null\s*\?\s*null\s*:\s*bootAt\s*\+\s*60000/);
  assert.match(source, /boss\.latest_killed_at\s*<=\s*bootBaseAt/);
  assert.match(source, /b\.latest_killed_at\s*<=\s*bootBaseAt/);
  assert.match(source, /hasCycleBaseline/);
  assert.match(source, /row\.hasKill\s*\|\|\s*row\.hasCycleBaseline/);
});


test('star markers are optional when recording kills and 卡王 resolves to 卡司特王', () => {
  const bosses = [
    {id: 1, name: '卡司特王★'},
    {id: 2, name: '不死鳥★'},
    {id: 3, name: '巨大飛龍★'}
  ];
  for (const input of ['卡司特王★', '卡司特王', '卡王']) {
    assert.equal(resolveBossName(bosses, input)?.id, 1, input);
  }
  for (const input of ['不死鳥★', '不死鳥', '⭐不死鳥']) {
    assert.equal(resolveBossName(bosses, input)?.id, 2, input);
  }
  assert.equal(resolveBossName(bosses, '巨大飛龍')?.id, 3);
});


test('cycle bosses automatically respawn on each interval and show the number of passed cycles', async () => {
  const source = await readFile(new URL('../worker.js', import.meta.url), 'utf8');
  assert.match(source, /respawnAt\s*=\s*nextCycleAt\(baseAt,\s*interval,\s*now\)/);
  assert.match(source, /expiredCount\s*=\s*Math\.max\(0,\s*Math\.floor\(\(now\s*-\s*baseAt\)\s*\/\s*interval\)\)/);
  assert.match(source, /expiredCount=Math\.max\(0,Math\.floor\(\(now-baseAt\)\/interval\)\)/);
});
