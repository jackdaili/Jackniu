/**
 * 天堂M LINE 王表機器人
 * Time zone: Asia/Taipei
 * Commands: kb / k 王 / k 王 敵 / k 王 HHmm / k 王 HHmm 敵 / 牛牛 重置
 */
const TZ = 'Asia/Taipei';

export default {
  async fetch(request, env, ctx) {
    const url = new URL(request.url);
    if (url.pathname === '/health') return new Response('LINE BOSS BOT OK', {headers:{'content-type':'text/plain; charset=utf-8'}});
    if (url.pathname !== '/webhook' || request.method !== 'POST') return new Response('Not found', {status:404});
    const raw = await request.text();
    const signature = request.headers.get('x-line-signature') || '';
    if (!(await verifySignature(raw, signature, env.LINE_CHANNEL_SECRET))) return new Response('Unauthorized', {status:401});
    const body = JSON.parse(raw);
    for (const event of body.events || []) ctx.waitUntil(handleEvent(event, env));
    return new Response('OK');
  },
  async scheduled(event, env, ctx) { ctx.waitUntil(sendDueReminders(env)); }
};

async function verifySignature(body, signature, secret) {
  if (!secret || !signature) return false;
  const key = await crypto.subtle.importKey('raw', new TextEncoder().encode(secret), {name:'HMAC',hash:'SHA-256'}, false, ['sign']);
  const mac = await crypto.subtle.sign('HMAC', key, new TextEncoder().encode(body));
  const bytes = new Uint8Array(mac);
  let binary = '';
  for (const b of bytes) binary += String.fromCharCode(b);
  return btoa(binary) === signature;
}

async function handleEvent(event, env) {
  if (event.type !== 'message' || event.message.type !== 'text' || !event.replyToken) return;
  const text = event.message.text.trim().replace(/^牛牛\s*/, '');
  const source = event.source || {};
  const groupId = source.groupId || source.roomId || source.userId;
  const userId = source.userId || '';
  const isPrivate = source.type === 'user';
  if (!groupId) return;
  let answer;
  try {
    await ensureGroup(groupId, env);
    answer = await command(text, groupId, userId, isPrivate, env, source.type);
  }
  catch (e) { answer = '操作失敗：' + (e.message || '未知錯誤'); }
  if (answer) await reply(event.replyToken, answer, env);
}

async function command(text, groupId, userId, isPrivate, env, sourceType) {
  if (/^(kb|王表|查看王表)$/i.test(text)) return renderTable(groupId, env);

  const lookupMatch = text.match(/^(?:查|c)\s+(.+)$/i);
  if (lookupMatch) return lookupBoss(groupId, lookupMatch[1].trim(), env, sourceType);

  if (/^cx$/i.test(text)) return renderAliases();

  if (/^(我的ID|myid)$/i.test(text)) return isAdmin(userId, env) ? (userId ? '你的 LINE User ID：\n' + userId : '目前無法取得你的 LINE User ID。') : '只有管理員可以使用此指令。';

  if (/^(管理員檢查|管理员检查)$/.test(text)) {
    if (!isAdmin(userId, env)) return '只有管理員可以使用此指令。';
    const raw = typeof env.ADMIN_USER_IDS === 'string' ? env.ADMIN_USER_IDS : '';
    const ids = raw.split(',').map(x => x.trim()).filter(Boolean);
    const matched = !!userId && ids.includes(userId);
    return [
      '🔎 管理員設定診斷',
      'ADMIN_USER_IDS：' + (raw ? '已讀取' : '未讀取或空白'),
      '設定帳號數量：' + ids.length,
      '目前訊息的 LINE User ID：' + (userId ? '已取得' : '未取得'),
      '管理員匹配：' + (matched ? '成功' : '失敗'),
      '此檢查不會顯示或修改任何帳號 ID。'
    ].join('\n');
  }

  if (/^(幫助|帮助|指令|help)$/i.test(text)) {
    return [
      '📖 天堂M王表機器人指令',
      'kb：查看全部王表',
      'k 王：自己吃，記錄當前時間',
      'k 王 敵：敵人吃，記錄當前時間',
      'k 王 時間：自己吃，記錄指定時間',
      'k 王 時間 敵：敵人吃，記錄指定時間',
      'cx：查看全部 BOSS 簡稱（不區分大小寫）',
      '時間使用台北時間 24 小時制，例如：k 861 1111',
      '王名可使用簡稱，詳情請查看管理員提供的對照表。',
      '查 王名／c 王名：查詢最近一次擊殺及登記人',
      '顏色說明：🟢 自己方擊殺　🟣 敵方擊殺　🔴 已過期（後方數字為過期次數）　⚪ 尚未記錄',
      '管理員：修正王名（更新舊王名，不刪除擊殺紀錄）\\n管理員：牛牛 重置'
    ].join('\\n');
  }
  if (/^(導入週期王表|导入周期王表|匯入週期王表)$/.test(text)) {
    if (!isAdmin(userId, env)) return '只有管理員可以匯入週期王表。';
    const data = [
      ['伊弗利特★',120],['861左飛龍',120],['862右飛龍',120],['綠王★',120],['紅王★',120],['四色',120],['魔法師★',120],['巨型蠕蟲',120],
      ['大黑長者',180],['83飛龍',180],['85飛龍',180],['強盜頭目',180],['曼波兔王',180],['賽尼斯',180],['樹精',180],['巨大鱷魚',180],['大腳瑪幽★',180],
      ['變形怪首領★',210],['大螞蟻★',210],['死亡騎士',240],['奈克諾斯★',240],['蜘蛛',240],
      ['巨大飛龍★',360],['惡魔監視者',360],['大將軍★',360],['烏勒庫斯★',360],
      ['卡司特王★',450],['不死鳥★',480],['力卡溫★',480],['古代巨人★',510],['克特★',600]
    ];
    const targetGroups = isPrivate ? await getAllGroupIds(env) : [groupId];
    let added = 0, skipped = 0;
    for (const targetGroupId of targetGroups) {
      await ensureGroup(targetGroupId, env);
      for (const [name, minutes] of data) {
        const exists = await getBoss(targetGroupId, name, env);
        if (exists) { skipped++; continue; }
        await env.DB.prepare("INSERT INTO bosses (group_id,name,kind,interval_min,enabled) VALUES (?,?,'cycle',?,1)").bind(targetGroupId,name,minutes).run();
        added++;
      }
    }
    return isPrivate
      ? `✅ 已同步匯入所有群組及私聊：新增 ${added} 隻，略過已存在的 ${skipped} 隻。`
      : `✅ 本群週期王表匯入完成：新增 ${added} 隻，略過已存在的 ${skipped} 隻。\n輸入 kb 查看全部王表。`;
  }

  if (/^(修正王名|更新王名)$/.test(text)) {
    if (!isAdmin(userId, env)) return '只有管理員可以修正王名。';
    const renames = [
      ['賽尼斯的分身', '賽尼斯'],
      ['暗黑大將軍貝里斯★', '大將軍★'],
      ['巨大守護螞蟻★', '大螞蟻★'],
      ['巨型蠕蟲（海底）', '巨型蠕蟲']
    ];
    let updated = 0;
    for (const [oldName, newName] of renames) {
      const result = isPrivate
        ? await env.DB.prepare('UPDATE bosses SET name=? WHERE name=?').bind(newName, oldName).run()
        : await env.DB.prepare('UPDATE bosses SET name=? WHERE group_id=? AND name=?').bind(newName, groupId, oldName).run();
      updated += result.meta?.changes || 0;
    }
    return (isPrivate ? '✅ 已同步修正所有群組及私聊王名：' : '✅ 本群王名修正完成：') + '更新 ' + updated + ' 筆。\n原有擊殺紀錄已保留。';
  }

  if (/^重置$/.test(text)) {
    if (!isAdmin(userId, env)) return '只有管理員可以重置王表。';
    if (isPrivate) {
      await env.DB.prepare('DELETE FROM kills').run();
      await env.DB.prepare('DELETE FROM reminders_sent').run();
      return '✅ 已重置所有群組及私聊的擊殺紀錄與提醒記錄；BOSS 名稱、刷新週期均已保留。';
    }
    await env.DB.prepare('DELETE FROM kills WHERE group_id=?').bind(groupId).run();
    await env.DB.prepare('DELETE FROM reminders_sent WHERE reminder_key LIKE ?').bind(groupId + ':%').run();
    return '✅ 已重置本群擊殺紀錄及提醒記錄；其他群組不受影響。';
  }

  const m = text.match(/^k\s+(.+)$/i);
  if (m) {
    const args = m[1].trim().split(/\s+/);
    let enemy = false;
    if (args.length && /^(敵|敌)$/i.test(args[args.length - 1])) {
      enemy = true;
      args.pop();
    }
    let timeText = null;
    if (args.length > 1) timeText = args.pop();
    const bossName = args.join(' ').trim();
    if (!bossName) return '請輸入 BOSS 名稱。';
    const boss = await getBoss(groupId, bossName, env);
    if (!boss) return '找不到這隻 BOSS：' + bossName;

    const killedAt = timeText ? parseTaipeiTime(timeText) : Date.now();
    if (!killedAt) return '時間格式錯誤，請使用 24 小時制，例如：k 861 1111';
    if (killedAt > Date.now()) return '擊殺時間不能晚於當前時間。';

    await ensureGroup(groupId, env);
    await env.DB.prepare(`
      INSERT INTO kills (group_id, boss_id, killed_at, user_id)
      VALUES (?, ?, ?, ?)
    `).bind(groupId, boss.id, killedAt, enemy ? 'enemy:' + userId : userId).run();

    return [
      '✅ 擊殺紀錄成功',
      'BOSS：' + boss.name,
      '擊殺方：' + (enemy ? '敵人吃' : '自己吃'),
      '擊殺時間：' + fmt(killedAt),
      '預計重生：' + (boss.kind === 'cycle' ? fmt(killedAt + boss.interval_min * 60000) : '依固定刷新規則計算')
    ].join('\n');
  }

  return null;
}

async function getAllGroupIds(env) {
  const { results = [] } = await env.DB.prepare('SELECT group_id FROM groups').all();
  return [...new Set(results.map(row => row.group_id).filter(Boolean))];
}

async function ensureGroup(groupId, env) {
  await env.DB.prepare('INSERT OR IGNORE INTO groups (group_id, created_at) VALUES (?, ?)').bind(groupId, Date.now()).run();
}

function isAdmin(userId, env) {
  return (env.ADMIN_USER_IDS || '').split(',').map(x => x.trim()).includes(userId);
}

const BOSS_ALIASES = [
  ['83飛龍', ['83']],
  ['85飛龍', ['85']],
  ['861左飛龍', ['861']],
  ['862右飛龍', ['862']],
  ['不死鳥★', ['鳥', '不死鳥']],
  ['伊弗利特★', ['EF']],
  ['克特★', ['克特']],
  ['力卡溫★', ['狼']],
  ['卡司特王★', ['卡王']],
  ['古代巨人★', ['古巨']],
  ['四色', ['4']],
  ['大腳瑪幽★', ['大腳']],
  ['大黑長者', ['大黑', '863']],
  ['奈克諾斯★', ['57']],
  ['巨型蠕蟲', ['大蟲', '巨型蠕蟲（海底）']],
  ['大螞蟻★', ['大螞蟻', '螞蟻']],
  ['巨大飛龍★', ['巨飛']],
  ['巨大鱷魚', ['2', '鱷魚']],
  ['強盜頭目', ['強盜']],
  ['大將軍★', ['大將軍', '將軍']],
  ['曼波兔王', ['兔王', '曼波']],
  ['樹精', ['231', '樹']],
  ['死亡騎士', ['死騎', '05']],
  ['烏勒庫斯★', ['23']],
  ['紅王★', ['R']],
  ['綠王★', ['G']],
  ['變形怪首領★', ['變']],
  ['賽尼斯', ['賽尼斯', '304']]
];

function renderAliases() {
  return [
    '📖 BOSS 簡稱對照表',
    ...BOSS_ALIASES.map(([boss, aliases]) => boss + '：' + aliases.join('、'))
  ].join('\n');
}

function normalizeBossName(value) {
  const pairs = [
    ['測試國際時間記錄擊殺敵人紅綠王表查詢週期週固定刪除幫助飛龍鳥不死鳥伊弗利特力卡溫卡司特王古代巨人大腳瑪幽大黑長者奈克諾斯巨型蠕蟲海底巨大守護螞蟻巨大飛龍巨大鱷魚強盜頭目惡魔監視者暗黑大將軍貝里斯曼波兔王樹精死亡騎士烏勒庫斯變形怪首領賽尼斯的分身魔法師蜘蛛', '测试国际时间记录击杀敌人红绿王表查询周期周固定删除帮助飞龙鸟不死鸟伊弗利特力卡温卡司特王古代巨人大脚玛幽大黑长者奈克诺斯巨型蠕虫海底巨大守护蚂蚁巨大飞龙巨大鳄鱼强盗头目恶魔监视者暗黑大将军贝里斯曼波兔王树精死亡骑士乌勒库斯变形怪首领赛尼斯的分身魔法师蜘蛛']
  ];
  const map = new Map();
  for (const [traditional, simplified] of pairs) {
    const t = [...traditional], s = [...simplified];
    for (let i = 0; i < Math.min(t.length, s.length); i++) map.set(t[i], s[i]);
  }
  return [...String(value).trim().toLowerCase()].map(ch => map.get(ch) || ch).join('');
}

async function getBoss(groupId, name, env) {
  const { results = [] } = await env.DB.prepare(
    'SELECT * FROM bosses WHERE group_id=? AND enabled=1'
  ).bind(groupId).all();

  const wanted = normalizeBossName(name);
  const alias = BOSS_ALIASES.find(([, names]) => names.some(a => normalizeBossName(a) === wanted));
  const canonical = alias ? normalizeBossName(alias[0]) : wanted;
  return results.find(b => normalizeBossName(b.name) === canonical) || null;
}

async function renderTable(groupId, env) {
  const {results = []} = await env.DB.prepare(
    `SELECT b.*,
            k.killed_at AS latest_killed_at,
            k.user_id AS latest_user_id
       FROM bosses b
       LEFT JOIN (
         SELECT group_id, boss_id, killed_at, user_id,
                ROW_NUMBER() OVER (
                  PARTITION BY group_id, boss_id
                  ORDER BY killed_at DESC, id DESC
                ) AS rn
           FROM kills
          WHERE group_id=?
       ) k
         ON k.group_id=b.group_id
        AND k.boss_id=b.id
        AND k.rn=1
      WHERE b.group_id=? AND b.enabled=1`
  ).bind(groupId, groupId).all();
  if (!results.length) return '📜 王表目前是空的。';

  const now = Date.now();
  const rows = [];
  for (const boss of results) {
    const hasKill = boss.latest_killed_at != null;
    let respawn = '尚未記錄';
    let respawnAt = null;
    let expiredCount = 0;
    let marker = '⚪';

    if (hasKill) {
      const isEnemy = (boss.latest_user_id || '').startsWith('enemy:');
      marker = isEnemy ? '🟣' : '🟢';
      if (boss.kind === 'cycle') {
        const interval = boss.interval_min * 60000;
        respawnAt = boss.latest_killed_at + interval;
        if (now > respawnAt) {
          expiredCount = Math.floor((now - respawnAt) / interval) + 1;
          respawnAt += expiredCount * interval;
          marker = '🔴';
        }
        respawn = fmtTime(respawnAt);
      } else {
        respawn = '固定刷新';
      }
    }

    rows.push({boss, respawn, respawnAt, expiredCount, marker, hasKill});
  }

  rows.sort((a, b) => {
    if (a.respawnAt === null && b.respawnAt === null) return a.boss.name.localeCompare(b.boss.name, 'zh-Hant');
    if (a.respawnAt === null) return 1;
    if (b.respawnAt === null) return -1;
    return a.respawnAt - b.respawnAt;
  });

  const lines = ['📜 天堂M BOSS 王表', '🕒 台北時間：' + fmtTime(now), ''];
  for (const row of rows) {
    const marker = row.expiredCount > 0 ? '🔴' : row.marker;
    const suffix = row.expiredCount > 0 ? '｜' + row.expiredCount : '';
    lines.push(row.hasKill
      ? `${marker} ${row.respawn}｜${row.boss.name}${suffix}`
      : `⚪ 尚未記錄｜${row.boss.name}`);
  }
  return lines.join('\n');
}

async function lookupBoss(groupId, name, env, sourceType) {
  const boss = await getBoss(groupId, name, env);
  if (!boss) return '找不到這隻 BOSS：' + name;

  const kill = await env.DB.prepare(
    'SELECT killed_at, user_id FROM kills WHERE group_id=? AND boss_id=? ORDER BY killed_at DESC, id DESC LIMIT 1'
  ).bind(groupId, boss.id).first();
  if (!kill) return '🔎 ' + boss.name + '\n目前沒有擊殺紀錄。';

  const isEnemy = (kill.user_id || '').startsWith('enemy:');
  const reporterId = isEnemy ? kill.user_id.slice(6) : kill.user_id;
  let reporterName = '無法取得名稱';
  if (reporterId && env.LINE_CHANNEL_ACCESS_TOKEN) {
    try {
      let profileUrl;
      if (sourceType === 'group') profileUrl = `https://api.line.me/v2/bot/group/${groupId}/member/${reporterId}`;
      else if (sourceType === 'room') profileUrl = `https://api.line.me/v2/bot/room/${groupId}/member/${reporterId}`;
      else profileUrl = `https://api.line.me/v2/bot/profile/${reporterId}`;
      const response = await fetch(profileUrl, {headers:{authorization:`Bearer ${env.LINE_CHANNEL_ACCESS_TOKEN}`}});
      if (response.ok) {
        const profile = await response.json();
        reporterName = profile.displayName || reporterName;
      }
    } catch (_) {}
  }

  const lines = [
    '🔎 BOSS 擊殺查詢',
    'BOSS：' + boss.name,
    '擊殺方：' + (isEnemy ? '🟣 敵方' : '🟢 自己方'),
    (isEnemy ? '回報人：' : '登記人：') + reporterName,
    '擊殺時間：' + fmtTime(kill.killed_at)
  ];
  if (boss.kind === 'cycle') lines.push('預計重生：' + fmtTime(kill.killed_at + boss.interval_min * 60000));
  else lines.push('刷新方式：固定刷新');
  return lines.join('\n');
}

function fmtTime(ms) {
  return new Intl.DateTimeFormat('zh-TW', {timeZone:TZ, hour:'2-digit', minute:'2-digit', hour12:false}).format(new Date(ms));
}
function parseTaipeiTime(input) {
  const match = input.match(/^(\d{2})(\d{2})$/) || input.match(/^(\d{2}):(\d{2})$/);
  if (!match) return null;
  const h = Number(match[1]), m = Number(match[2]);
  if (h > 23 || m > 59) return null;
  const parts = new Intl.DateTimeFormat('en-CA', {timeZone:TZ,year:'numeric',month:'2-digit',day:'2-digit'}).formatToParts(new Date());
  const date = Object.fromEntries(parts.map(p => [p.type,p.value]));
  const iso = `${date.year}-${date.month}-${date.day}T${String(h).padStart(2,'0')}:${String(m).padStart(2,'0')}:00`;
  let guess = Date.parse(iso + 'Z');
  for (let i=0;i<3;i++) {
    const zone = new Intl.DateTimeFormat('en-US',{timeZone:TZ,timeZoneName:'longOffset'}).formatToParts(new Date(guess)).find(p=>p.type==='timeZoneName')?.value || 'GMT+00:00';
    const offset = zone.match(/GMT([+-])(\d{2}):(\d{2})/);
    const minutes = offset ? (offset[1] === '-' ? -1 : 1) * (Number(offset[2])*60 + Number(offset[3])) : 0;
    guess = Date.parse(iso + 'Z') - minutes*60000;
  }
  return guess;
}

function fmt(ms) {
  return new Intl.DateTimeFormat('zh-TW',{timeZone:TZ,month:'2-digit',day:'2-digit',hour:'2-digit',minute:'2-digit',hour12:false}).format(new Date(ms));
}

async function sendDueReminders(env) {
  // 暫時保留排程入口；此版本先驗證王表與擊殺紀錄功能。
}

async function reply(token, message, env) {
  await fetch('https://api.line.me/v2/bot/message/reply',{method:'POST',headers:{'content-type':'application/json','authorization':`Bearer ${env.LINE_CHANNEL_ACCESS_TOKEN}`},body:JSON.stringify({replyToken:token,messages:[{type:'text',text:message.slice(0,4900)}]})});
}
