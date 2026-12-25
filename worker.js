/**
 * 天堂M LINE 王表机器人 - Cloudflare Worker MVP
 * Time zone: Pacific/Auckland
 * Commands: 王表 / 今日王表 / 查询 名称 / 击杀 名称 / 补录 名称 HH:mm
 * Admin commands (set ADMIN_USER_IDS): 添加周期 名称 分钟 / 添加固定 名称 星期列表 HH:mm / 删除 名称
 */
const TZ = 'Pacific/Auckland';
const WEEK = ['日','一','二','三','四','五','六'];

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
  const bytes = new Uint8Array(mac); let binary=''; for (const b of bytes) binary += String.fromCharCode(b);
  return btoa(binary) === signature;
}
async function handleEvent(event, env) {
  if (event.type !== 'message' || event.message.type !== 'text' || !event.replyToken) return;
  const text = event.message.text.trim().replace(/^牛牛\\s*/, ''), source = event.source || {};
  const groupId = source.groupId || source.roomId || source.userId, userId = source.userId || '';
  if (!groupId) return;
  await env.DB.prepare('INSERT OR IGNORE INTO groups (group_id, created_at) VALUES (?, ?)').bind(groupId, Date.now()).run();
  let answer;
  try { answer = await command(text, groupId, userId, env); } catch (e) { answer = '操作失败：' + (e.message || '未知错误'); }
  if (answer) await reply(event.replyToken, answer, env);
}
async function command(text, groupId, userId, env) {
  if (/^(我的ID|myid)$/i.test(text)) return userId ? `你的 LINE User ID：\\n${userId}` : '目前无法取得你的 LINE User ID，请在群组中发送此指令。';
  if (/^(帮助|help|指令)$/.test(text)) return '📖 天堂M王表指令\n王表：查看全部BOSS\n查询 名称：查看单只BOSS\n击杀 名称：记录现在击杀\n补录 名称 HH:mm：补录今天的击杀时间\n\n管理员：导入周期王表（一次导入31只周期BOSS）；添加周期 名称 分钟；添加固定 名称 星期列表 HH:mm；删除 名称';
  if (/^(王表|今日王表)$/.test(text)) return renderTable(groupId, env);
  if (text === '导入周期王表') {
    if (!isAdmin(userId, env)) return '只有管理员可以导入王表。';
    const data = [
      ['伊弗利特★',120],['861左飛龍',120],['862右飛龍',120],['綠王★',120],['紅王★',120],['四色',120],['魔法師★',120],['巨型蠕蟲（海底）',120],
      ['大黑長者',180],['83飛龍',180],['85飛龍',180],['強盜頭目',180],['曼波兔王',180],['賽尼斯的分身',180],['樹精',180],['巨大鱷魚',180],['大腳瑪幽★',180],
      ['變形怪首領★',210],['巨大守護螞蟻★',210],['死亡騎士',240],['奈克諾斯★',240],['蜘蛛',240],
      ['巨大飛龍★',360],['惡魔監視者',360],['暗黑大將軍貝里斯★',360],['烏勒庫斯★',360],
      ['卡司特王★',450],['不死鳥★',480],['力卡溫★',480],['古代巨人★',510],['克特★',600]
    ];
    let added=0, skipped=0;
    for (const [name,minutes] of data) {
      const exists=await env.DB.prepare('SELECT id FROM bosses WHERE group_id=? AND lower(name)=lower(?) AND enabled=1').bind(groupId,name).first();
      if (exists) { skipped++; continue; }
      await env.DB.prepare("INSERT INTO bosses (group_id,name,kind,interval_min,enabled) VALUES (?,?, 'cycle', ?,1)").bind(groupId,name,minutes).run(); added++;
    }
    return `✅ 周期王表导入完成：新增 ${added} 只，跳过已存在的 ${skipped} 只。`;
  }
  let m = text.match(/^查询\s+(.+)$/);
  if (m) return renderOne(groupId, m[1].trim(), env);
  m = text.match(/^击杀\s+(.+)$/);
  if (m) { const boss = await getBoss(groupId, m[1].trim(), env); if (!boss) return '找不到这只BOSS：' + m[1]; const now = Date.now(); await env.DB.prepare('INSERT INTO kills (group_id,boss_id,killed_at,user_id) VALUES (?,?,?,?)').bind(groupId,boss.id,now,userId).run(); return `✅ 已记录「${boss.name}」击杀时间：${fmt(now)}（新西兰时间）`; }
  m = text.match(/^补录\s+(.+?)\s+(\d{1,2}:\d{2})$/);
  if (m) { const boss = await getBoss(groupId,m[1].trim(),env); if (!boss) return '找不到这只BOSS：'+m[1]; const stamp = todayAt(m[2]); if (!stamp) return '时间格式不正确，请使用例如：补录 红王 10:25'; await env.DB.prepare('INSERT INTO kills (group_id,boss_id,killed_at,user_id) VALUES (?,?,?,?)').bind(groupId,boss.id,stamp,userId).run(); return `✅ 已补录「${boss.name}」击杀时间：${fmt(stamp)}\n预计下次重生：${boss.kind==='cycle'?fmt(stamp+boss.interval_min*60000):'按固定刷新表计算'}`; }
  if (!isAdmin(userId, env)) return '未识别指令。输入「帮助」查看用法。';
  m = text.match(/^添加周期\s+(.+?)\s+(\d+)$/);
  if (m) { const minutes=Number(m[2]); if(minutes<1||minutes>10080) return '周期请填写1至10080分钟。'; await env.DB.prepare("INSERT INTO bosses (group_id,name,kind,interval_min,enabled) VALUES (?,?, 'cycle', ?,1)").bind(groupId,m[1],minutes).run(); return `✅ 已添加周期BOSS「${m[1]}」，周期${minutes}分钟。`; }
  m = text.match(/^添加固定\s+(.+?)\s+([一二三四五六日,，]+)\s+(\d{1,2}:\d{2})$/);
  if (m) { const days=[...new Set(m[2].replaceAll('，',',').replaceAll(',','').split('').map(x=>WEEK.indexOf(x)))].filter(x=>x>=0); if(!days.length) return '星期格式例如：一二三四五 20:00'; await env.DB.prepare("INSERT INTO bosses (group_id,name,kind,days_json,time_hm,enabled) VALUES (?,?, 'fixed', ?, ?,1)").bind(groupId,m[1],JSON.stringify(days),m[3]).run(); return `✅ 已添加固定BOSS「${m[1]}」：星期${m[2]} ${m[3]}（新西兰时间）。`; }
  m = text.match(/^删除\s+(.+)$/);
  if (m) { const b=await getBoss(groupId,m[1].trim(),env); if(!b)return '找不到这只BOSS。'; await env.DB.prepare('DELETE FROM bosses WHERE id=?').bind(b.id).run(); return `🗑 已删除「${b.name}」。`; }
  return '未识别指令。输入「帮助」查看用法。';
}
function isAdmin(userId, env) { return (env.ADMIN_USER_IDS||'').split(',').map(x=>x.trim()).includes(userId); }
async function getBoss(groupId,name,env) { return await env.DB.prepare('SELECT * FROM bosses WHERE group_id=? AND lower(name)=lower(?) AND enabled=1').bind(groupId,name).first(); }
async function renderTable(groupId,env) {
  const {results=[]}=await env.DB.prepare('SELECT * FROM bosses WHERE group_id=? AND enabled=1 ORDER BY kind,name').bind(groupId).all();
  if(!results.length) return '📜 王表目前是空的。管理员可以输入：\n添加周期 红王 120\n添加固定 巴风特 六日 19:00';
  const lines=['📜 天堂M BOSS 王表','🕒 新西兰时间 · '+fmt(Date.now()),''];
  for(const b of results) lines.push(`${b.kind==='cycle'?'🔵':'🟢'} ${b.name}  ${await nextStatus(b,groupId,env)}`);
  lines.push('','🔵 周期重生　🟢 固定时间'); return lines.join('\n');
}
async function renderOne(groupId,name,env) { const b=await getBoss(groupId,name,env); if(!b)return '找不到这只BOSS。'; return `${b.kind==='cycle'?'🔵':'🟢'} ${b.name}\n${await nextStatus(b,groupId,env)}`; }
async function nextStatus(b,groupId,env) {
  if(b.kind==='cycle') { const k=await env.DB.prepare('SELECT killed_at FROM kills WHERE group_id=? AND boss_id=? ORDER BY killed_at DESC LIMIT 1').bind(groupId,b.id).first(); if(!k)return `周期${b.interval_min}分钟 · 尚未记录击杀`; const t=k.killed_at+b.interval_min*60000; return `预计 ${fmt(t)}（${duration(t-Date.now())}）`; }
  return `固定：星期${(JSON.parse(b.days_json||'[]')).map(d=>WEEK[d]).join('、')} ${b.time_hm}`;
}
async function sendDueReminders(env) {
  const {results=[]}=await env.DB.prepare("SELECT b.*,g.group_id FROM bosses b JOIN groups g ON g.group_id=b.group_id WHERE b.enabled=1").all(), now=Date.now();
  for(const b of results) {
    if(b.kind!=='cycle') continue;
    const k=await env.DB.prepare('SELECT killed_at FROM kills WHERE group_id=? AND boss_id=? ORDER BY killed_at DESC LIMIT 1').bind(b.group_id,b.id).first(); if(!k)continue;
    const due=k.killed_at+b.interval_min*60000, bucket=Math.floor(due/60000);
    if(now>=due && now<due+60000) { const key=`${b.group_id}:${b.id}:${bucket}`; const exists=await env.DB.prepare('SELECT id FROM reminders_sent WHERE reminder_key=?').bind(key).first(); if(!exists) { await push(b.group_id,`🔔 BOSS预计重生\n「${b.name}」已到预计刷新时间。`,env); await env.DB.prepare('INSERT INTO reminders_sent (reminder_key,sent_at) VALUES (?,?)').bind(key,now).run(); } }
  }
}
function todayAt(hm) {
  const [h,m]=hm.split(':').map(Number); if(h>23||m>59)return null;
  const parts=new Intl.DateTimeFormat('en-CA',{timeZone:TZ,year:'numeric',month:'2-digit',day:'2-digit'}).formatToParts(new Date()), o=Object.fromEntries(parts.map(p=>[p.type,p.value]));
  const iso=`${o.year}-${o.month}-${o.day}T${String(h).padStart(2,'0')}:${String(m).padStart(2,'0')}:00`;
  let guess=Date.parse(iso+'Z');
  for(let i=0;i<3;i++){const z=new Intl.DateTimeFormat('en-US',{timeZone:TZ,timeZoneName:'longOffset'}).formatToParts(new Date(guess)).find(p=>p.type==='timeZoneName')?.value||'GMT+00:00'; const mm=z.match(/GMT([+-])(\d{2}):(\d{2})/); const off=mm?(mm[1]==='-'?-1:1)*(+mm[2]*60+(+mm[3])):0; guess=Date.parse(iso+'Z')-off*60000;}
  return guess;
}
function fmt(ms) { return new Intl.DateTimeFormat('zh-CN',{timeZone:TZ,month:'2-digit',day:'2-digit',hour:'2-digit',minute:'2-digit',hour12:false}).format(new Date(ms)); }
function duration(ms) { if(ms<=0)return '已到预计时间'; const n=Math.floor(ms/60000); return `${Math.floor(n/60)}小时${n%60}分钟后`; }
async function reply(token,text,env) { await fetch('https://api.line.me/v2/bot/message/reply',{method:'POST',headers:{'content-type':'application/json','authorization':`Bearer ${env.LINE_CHANNEL_ACCESS_TOKEN}`},body:JSON.stringify({replyToken:token,messages:[{type:'text',text:text.slice(0,4900)}]})}); }
async function push(to,text,env) { await fetch('https://api.line.me/v2/bot/message/push',{method:'POST',headers:{'content-type':'application/json','authorization':`Bearer ${env.LINE_CHANNEL_ACCESS_TOKEN}`},body:JSON.stringify({to,messages:[{type:'text',text}]})}); }
