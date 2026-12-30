/**
 * 天堂M LINE 王表機器人
 * Time zone: Asia/Taipei
 * Commands: kb / k 王 / k 王 敵 / k 王 HHmm / k 王 HHmm 敵 / 牛牛 重置
 */
const TZ = 'Asia/Taipei';

const MAIN_BOSS_GROUP_ID = 'C710aab2f274073bd0d5755db97958c44';

export default {
  async fetch(request, env, ctx) {
    const url = new URL(request.url);
    if (url.pathname === '/health') return new Response('LINE BOSS BOT OK', {headers:{'content-type':'text/plain; charset=utf-8'}});
    if (url.pathname === '/auth/line/login') return appLineLogin(request, env);
    if (url.pathname === '/auth/line/callback') return appLineCallback(request, env);
    if (url.pathname.startsWith('/api/')) return handleAppApi(request, env);
    if (url.pathname !== '/webhook' || request.method !== 'POST') {
      if (env.ASSETS) return env.ASSETS.fetch(request);
      return new Response('Not found', {status:404});
    }
    const raw = await request.text();
    const signature = request.headers.get('x-line-signature') || '';
    if (!(await verifySignature(raw, signature, env.LINE_CHANNEL_SECRET))) return new Response('Unauthorized', {status:401});
    const body = JSON.parse(raw);
    for (const event of body.events || []) ctx.waitUntil(handleEvent(event, env));
    return new Response('OK');
  },
  async scheduled(event, env, ctx) { ctx.waitUntil(sendDueReminders(env)); }
};

const APP_SESSION_COOKIE = 'tianm_app_session';
const APP_STATE_COOKIE = 'tianm_line_state';

function appCookie(request, name) {
  const raw = request.headers.get('cookie') || '';
  const item = raw.split(';').map(v=>v.trim()).find(v=>v.startsWith(name+'='));
  return item ? decodeURIComponent(item.slice(name.length+1)) : '';
}
function appBase64Url(bytes) {
  let binary = '';
  for (const b of bytes) binary += String.fromCharCode(b);
  return btoa(binary).replace(/\+/g,'-').replace(/\//g,'_').replace(/=+$/,'');
}
async function appSign(value, secret) {
  const key = await crypto.subtle.importKey('raw',new TextEncoder().encode(secret),{name:'HMAC',hash:'SHA-256'},false,['sign']);
  return appBase64Url(new Uint8Array(await crypto.subtle.sign('HMAC',key,new TextEncoder().encode(value))));
}
async function appMakeSession(profile, env) {
  const secret = env.APP_SESSION_SECRET;
  if (!secret) throw new Error('APP_SESSION_SECRET 尚未設定');
  const payload = appBase64Url(new TextEncoder().encode(JSON.stringify({sub:profile.sub,name:profile.name||'LINE 玩家',picture:profile.picture||'',exp:Date.now()+7*86400000})));
  return payload+'.'+await appSign(payload,secret);
}
async function appReadSession(request, env) {
  const token = appCookie(request,APP_SESSION_COOKIE);
  const [payload,signature] = token.split('.');
  if (!payload || !signature || !env.APP_SESSION_SECRET) return null;
  if (await appSign(payload,env.APP_SESSION_SECRET) !== signature) return null;
  try {
    const data = JSON.parse(new TextDecoder().decode(Uint8Array.from(atob(payload.replace(/-/g,'+').replace(/_/g,'/')),c=>c.charCodeAt(0))));
    return data.exp>Date.now()?data:null;
  } catch { return null; }
}
function appJson(data,status=200,headers={}) {
  return new Response(JSON.stringify(data),{status,headers:{'content-type':'application/json; charset=utf-8','cache-control':'no-store',...headers}});
}
function appCookieHeader(name,value,maxAge) {
  return name+'='+encodeURIComponent(value)+'; Path=/; HttpOnly; Secure; SameSite=Lax; Max-Age='+maxAge;
}
async function appLineLogin(request, env) {
  if (!env.LINE_LOGIN_CHANNEL_ID) return appJson({error:'尚未設定 LINE Login Channel ID'},503);
  const url = new URL(request.url);
  const state = appBase64Url(crypto.getRandomValues(new Uint8Array(24)));
  const callback = url.origin+'/auth/line/callback';
  const target = new URL('https://access.line.me/oauth2/v2.1/authorize');
  target.search = new URLSearchParams({response_type:'code',client_id:env.LINE_LOGIN_CHANNEL_ID,redirect_uri:callback,state,scope:'openid profile'}).toString();
  return new Response(null,{status:302,headers:{location:target.toString(),'set-cookie':APP_STATE_COOKIE+'='+encodeURIComponent(state)+'; Path=/auth/line/callback; Secure; HttpOnly; SameSite=Lax; Max-Age=600'}});
}
async function appLineCallback(request, env) {
  const url = new URL(request.url);
  const code = url.searchParams.get('code')||'';
  const state = url.searchParams.get('state')||'';
  if (!code || !state || state!==appCookie(request,APP_STATE_COOKIE)) return new Response('LINE 登入驗證失敗，請返回 App 重試。',{status:400});
  if (!env.LINE_LOGIN_CHANNEL_ID || !env.LINE_LOGIN_CHANNEL_SECRET || !env.APP_SESSION_SECRET) return new Response('LINE Login 尚未完成伺服器設定。',{status:503});
  const tokenResponse = await fetch('https://api.line.me/oauth2/v2.1/token',{method:'POST',headers:{'content-type':'application/x-www-form-urlencoded'},body:new URLSearchParams({grant_type:'authorization_code',code,redirect_uri:url.origin+'/auth/line/callback',client_id:env.LINE_LOGIN_CHANNEL_ID,client_secret:env.LINE_LOGIN_CHANNEL_SECRET})});
  const tokenData = await tokenResponse.json();
  if (!tokenResponse.ok || !tokenData.id_token) return new Response('LINE 登入授權失敗。',{status:401});
  const verifyResponse = await fetch('https://api.line.me/oauth2/v2.1/verify',{method:'POST',headers:{'content-type':'application/x-www-form-urlencoded'},body:new URLSearchParams({id_token:tokenData.id_token,client_id:env.LINE_LOGIN_CHANNEL_ID})});
  const profile = await verifyResponse.json();
  if (!verifyResponse.ok || !profile.sub) return new Response('LINE 身分驗證失敗。',{status:401});
  const session = await appMakeSession(profile,env);
  const headers=new Headers({location:'/'});
  headers.append('set-cookie',appCookieHeader(APP_SESSION_COOKIE,session,604800));
  headers.append('set-cookie',APP_STATE_COOKIE+'=; Path=/auth/line/callback; Secure; HttpOnly; SameSite=Lax; Max-Age=0');
  return new Response(null,{status:302,headers});
}
async function appRequireSession(request,env) {
  const session=await appReadSession(request,env);
  if (!session) throw Object.assign(new Error('請先使用 LINE 登入。'),{status:401});
  return session;
}
async function appIsGroupMember(groupId,userId,env) {
  if (!env.LINE_CHANNEL_ACCESS_TOKEN) return false;
  let start='';
  for (let page=0;page<20;page++) {
    const endpoint='https://api.line.me/v2/bot/group/'+encodeURIComponent(groupId)+'/members/ids'+(start?'?start='+encodeURIComponent(start):'');
    const response=await fetch(endpoint,{headers:{authorization:'Bearer '+env.LINE_CHANNEL_ACCESS_TOKEN}});
    if (!response.ok) return false;
    const data=await response.json();
    if ((data.memberIds||[]).includes(userId)) return true;
    if (!data.next) return false;
    start=data.next;
  }
  return false;
}
async function appMemberGroups(userId,env) {
  const {results=[]}=await env.DB.prepare("SELECT group_id FROM groups WHERE group_id LIKE 'C%' OR group_id LIKE 'R%' ORDER BY created_at DESC").all();
  const found=[];
  for(let i=0;i<results.length;i+=5) {
    const batch=results.slice(i,i+5);
    const checks=await Promise.all(batch.map(async row=>({groupId:row.group_id,ok:await appIsGroupMember(row.group_id,userId,env)})));
    found.push(...checks.filter(x=>x.ok).map(x=>x.groupId));
  }
  return found;
}
async function appBossRows(groupId,userId,env) {
  const timezone=await getUserTimezone(userId,env);
  const {results=[]}=await env.DB.prepare(`SELECT b.*,k.killed_at AS latest_killed_at,k.user_id AS latest_user_id
    FROM bosses b LEFT JOIN (
      SELECT group_id,boss_id,killed_at,user_id,ROW_NUMBER() OVER(PARTITION BY group_id,boss_id ORDER BY killed_at DESC,id DESC) rn
      FROM kills WHERE group_id=?
    ) k ON k.group_id=b.group_id AND k.boss_id=b.id AND k.rn=1
    WHERE b.group_id=? AND b.enabled=1`).bind(groupId,groupId).all();
  const now=Date.now();
  const bootAt=await getBootTime(groupId,env);
  const bootBaseAt=bootAt==null?null:bootAt+60000;
  const rows=results.map(b=>{
    const effectiveKillAt=b.kind==='cycle'&&bootBaseAt!=null&&b.latest_killed_at!=null&&b.latest_killed_at<=bootBaseAt?null:b.latest_killed_at;
    const hasKill=effectiveKillAt!=null;
    let respawn='尚未記錄',respawnAt=null,expiredCount=0,marker='⚪';
    if(b.kind==='fixed') {
      const fixed=getFixedBossStatus(b.name,now,timezone);
      respawn=fixed.label;respawnAt=fixed.nextAt;marker='⏰';
    } else if(b.kind==='cycle') {
      const interval=b.interval_min*60000;
      const baseAt=hasKill?effectiveKillAt:bootBaseAt;
      if(baseAt!=null){respawnAt=nextCycleAt(baseAt,interval,now);expiredCount=Math.max(0,Math.floor((now-baseAt)/interval));if(expiredCount>0)marker='🔴';}
      if(hasKill){const enemy=(b.latest_user_id||'').startsWith('enemy:');marker=enemy?'🔴':'🟢';if(expiredCount>0)marker='🔴';}
      respawn=fmtTime(respawnAt,timezone);
    }
    return {id:b.id,name:b.name,kind:b.kind,interval_min:b.interval_min,hasKill,killSide:hasKill?((b.latest_user_id||'').startsWith('enemy:')?'enemy':'own'):null,killedAt:effectiveKillAt||null,respawn,respawnAt,expiredCount,marker};
  });
  rows.sort((a,b)=>a.respawnAt===null?(b.respawnAt===null?a.name.localeCompare(b.name,'zh-Hant'):1):(b.respawnAt===null?-1:a.respawnAt-b.respawnAt));
  return {rows,timezone,now,bootAt,cycleBaseAt:bootBaseAt};
}
async function handleAppApi(request,env) {
  try {
    const url=new URL(request.url);
    if(url.pathname==='/api/me'&&request.method==='GET') return appJson({public:true,loginRequired:false});
    if(url.pathname==='/api/groups'&&request.method==='GET') {
      const {results=[]}=await env.DB.prepare('SELECT group_id FROM groups ORDER BY created_at DESC').all();
      return appJson({groups:results.map(row=>row.group_id)});
    }
    const match=url.pathname.match(/^\/api\/groups\/([^/]+)\/bosses$/);
    if(match&&request.method==='GET') {
      const groupId=decodeURIComponent(match[1]);
      const exists=await env.DB.prepare('SELECT group_id FROM groups WHERE group_id=?').bind(groupId).first();
      if(!exists) return appJson({error:'找不到這個群組。'},404);
      const data=await appBossRows(groupId,'',env);
      return appJson({groupId,...data});
    }
    const killMatch=url.pathname.match(/^\/api\/groups\/([^/]+)\/kills$/);
    if(killMatch&&request.method==='POST') {
      const groupId=decodeURIComponent(killMatch[1]);
      const body=await request.json();
      const bossId=Number(body.bossId);
      if(!Number.isSafeInteger(bossId)||bossId<=0) return appJson({error:'BOSS 資料錯誤。'},400);
      if(body.side!=='own'&&body.side!=='enemy') return appJson({error:'擊殺方資料錯誤。'},400);
      const boss=await env.DB.prepare('SELECT id,name,kind FROM bosses WHERE id=? AND group_id=? AND enabled=1').bind(bossId,groupId).first();
      if(!boss) return appJson({error:'找不到這隻 BOSS。'},404);
      if(boss.kind==='fixed') return appJson({error:'固定王不支援擊殺登記。'},400);
      const enemy=body.side==='enemy';
      // Public, no-login App: use a shared marker rather than claiming a verified LINE identity.
      await env.DB.prepare('INSERT INTO kills(group_id,boss_id,killed_at,user_id) VALUES(?,?,?,?)').bind(groupId,bossId,Date.now(),enemy?'enemy:public-app':'public-app').run();
      return appJson({ok:true,boss:boss.name,side:enemy?'enemy':'own'});
    }
    return appJson({error:'找不到 API。'},404);
  } catch(error) {
    return appJson({error:error.message||'伺服器錯誤'},error.status||500);
  }
}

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
    // 只把真正的群組／聊天室寫入 groups；私人 userId 不得混入群組清單。
    if (source.type === 'group' || source.type === 'room') await ensureGroup(groupId, env);
    answer = await command(text, groupId, userId, isPrivate, env, source.type);
  }
  catch (e) { answer = '操作失敗：' + (e.message || '未知錯誤'); }
  if (answer) await reply(event.replyToken, answer, env);
}

async function command(text, groupId, userId, isPrivate, env, sourceType) {
  const checkinMatch = text.match(/^簽到\s+(.+)$/);
  if (checkinMatch) return saveCheckin(groupId, userId, checkinMatch[1].trim(), env, sourceType);
  if (/^簽到名單$/.test(text)) return renderCheckinList(groupId, env);
  const lootMatch = text.match(/^掉寶\s+(.+)$/);
  if (lootMatch) return saveLoot(groupId, lootMatch[1], userId, env);
  const shortLootMatch = text.match(/^b\s+(.+)$/i);
  if (shortLootMatch) return saveLoot(groupId, shortLootMatch[1], userId, env);
  const lootStatsMatch = text.match(/^掉寶統計(?:\s+(.+))?$/);
  if (lootStatsMatch) return renderLootStats(groupId, lootStatsMatch[1]?.trim() || '', env);
  const deleteLootMatch = text.match(/^刪除掉寶\s+(\d+)$/);
  if (deleteLootMatch) {
    if (!isAdmin(userId, env)) return '只有管理員可以刪除掉寶紀錄。';
    return deleteLoot(groupId, Number(deleteLootMatch[1]), env);
  }
  const deleteCheckinMatch = text.match(/^刪除簽到\s+(.+)$/);
  if (deleteCheckinMatch) {
    if (!isAdmin(userId, env)) return '只有管理員可以刪除簽到記錄。';
    return deleteCheckin(groupId, deleteCheckinMatch[1].trim(), env);
  }
  const timezoneMatch = text.match(/^綁定時區\s+(.+)$/);
  if (timezoneMatch) return bindTimezone(userId, timezoneMatch[1].trim(), env);
  if (/^我的時區$/.test(text)) return showTimezone(userId, env);
  const timezone = await getUserTimezone(userId, env);
  const bootMatch = text.match(/^(?:開機|kj)(?:\s+(.+))?$/i);
  if (bootMatch) {
    if (!isAdmin(userId, env)) return '只有管理員可以設定開機時間。';
    const targetGroupId = isPrivate ? MAIN_BOSS_GROUP_ID : groupId;
    const now = Date.now();
    const bootAt = bootMatch[1] ? parseBootTime(bootMatch[1].trim(), now) : now;
    if (!bootAt) return '時間格式錯誤，請使用 24 小時制，例如：kj 12:30。';
    await setBootTime(targetGroupId, bootAt, env);
    return '✅ 開機時間已設定：' + fmt(bootAt, TZ) + '（台北時間）\\n所有週期王已按此時間重新計算；固定王時間不變。\\n下次可直接輸入 kj，以當下時間重新設定。';
  }
  if (/^(kb|王表|查看王表)$/i.test(text)) return renderTable(groupId, env, timezone);

  const lookupMatch = text.match(/^(?:查|c)\s+(.+)$/i);
  if (lookupMatch) return lookupBoss(groupId, lookupMatch[1].trim(), env, sourceType, timezone);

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
      '時間依個人綁定時區解讀；例如先輸入：綁定時區 奧克蘭',
      '綁定時區 城市：設定個人時區，例如：綁定時區 奧克蘭',
      '我的時區：查看目前綁定的時區',
      '簽到 遊戲名：登記或更新自己的遊戲名稱',
      '簽到名單：查看本群所有群員的 LINE 名稱與遊戲名稱',
      '掉寶／B BOSS 物品 參加人員：登記本群掉寶（B 不分大小寫；也可用逗號分隔）',
      '掉寶統計：查看本群最近掉寶紀錄；掉寶統計 BOSS：篩選指定 BOSS',
      '管理員：刪除掉寶 編號（先用掉寶統計查看編號）',
      '管理員：刪除簽到 遊戲名（刪除該遊戲名稱的簽到記錄）',
      '王名可使用簡稱，詳情請查看管理員提供的對照表。',
      '查 王名／c 王名：查詢最近一次擊殺及登記人',
      '顏色說明：🟢 自己方擊殺　🟣 敵方擊殺　🔴 已過期（後方數字為過期次數）　⚪ 尚未記錄',
      '★：隨機出現的週期王。',
      '管理員：導入王表（一次匯入週期王及固定王）',
      '管理員：牛牛 重置',
      '管理員：開機／kj：設定週期王開機時間；不輸入時間即使用當下時間'
    ].join('\n');
  }
  if (/^(刪除測試王|删除测试王|清除測試王|清除测试王)$/.test(text)) {
    if (!isAdmin(userId, env)) return '只有管理員可以刪除測試王。';
    const targetGroups = [...new Set([...(await getAllGroupIds(env)), groupId])];
    let removed = 0;
    for (const targetGroupId of targetGroups) {
      const boss = await env.DB.prepare("SELECT id FROM bosses WHERE group_id=? AND name IN ('測試王','测试王')").bind(targetGroupId).first();
      if (!boss) continue;
      await env.DB.prepare('DELETE FROM kills WHERE group_id=? AND boss_id=?').bind(targetGroupId, boss.id).run();
      const result = await env.DB.prepare('DELETE FROM bosses WHERE group_id=? AND id=?').bind(targetGroupId, boss.id).run();
      removed += result.meta?.changes || 0;
    }
    return '🗑️ 已從所有群組及目前私聊範圍刪除測試王，共 ' + removed + ' 隻；其他週期王及固定王不受影響。';
  }

  if (/^(修正王表資料|修正王表资料)$/.test(text)) {
    if (!isPrivate || !isAdmin(userId, env)) return '只有管理員可以在機器人私聊中執行王表修正。';

    // 主王表群組已由管理員確認；固定定位，避免把私人帳號或簽到群組當成目標。
    const targetGroupId = 'C710aab2f274073bd0d5755db97958c44';
    const plainMage = await env.DB.prepare(
      "SELECT id FROM bosses WHERE group_id=? AND name='魔法師' AND enabled=1"
    ).bind(targetGroupId).first();
    const markedMage = await env.DB.prepare(
      "SELECT id FROM bosses WHERE group_id=? AND name='魔法師★' AND enabled=1"
    ).bind(targetGroupId).first();
    const testBoss = await env.DB.prepare(
      "SELECT id FROM bosses WHERE group_id=? AND name IN ('测试王','測試王') AND enabled=1"
    ).bind(targetGroupId).first();

    // 已清理過就回報完成，不再要求原始記錄存在，也不重複操作。
    if (!plainMage && !testBoss && markedMage) {
      return '✅ 主王表已經是清理後狀態，無需再次修改。\n「魔法師」及「测试王」不存在，「魔法師★」仍然保留。';
    }
    if (!markedMage) return '停止修正：主王表找不到「魔法師★」，資料未修改。';

    const statements = [];
    if (plainMage) {
      statements.push(env.DB.prepare('UPDATE kills SET boss_id=? WHERE group_id=? AND boss_id=?').bind(markedMage.id,targetGroupId,plainMage.id));
      statements.push(env.DB.prepare('DELETE FROM bosses WHERE group_id=? AND id=?').bind(targetGroupId,plainMage.id));
    }
    statements.push(env.DB.prepare("UPDATE bosses SET kind='fixed', interval_min=0 WHERE group_id=? AND id=?").bind(targetGroupId,markedMage.id));
    if (testBoss) {
      statements.push(env.DB.prepare('DELETE FROM kills WHERE group_id=? AND boss_id=?').bind(targetGroupId,testBoss.id));
      statements.push(env.DB.prepare('DELETE FROM bosses WHERE group_id=? AND id=?').bind(targetGroupId,testBoss.id));
    }
    await env.DB.batch(statements);
    return '✅ 主王表清理完成。\n1. 已刪除「魔法師」，保留「魔法師★」。\n2. 原「魔法師」擊殺紀錄已轉移至「魔法師★」（如有）。\n3. 已刪除「测试王」及其測試擊殺紀錄（如有）。\n4. 另外兩個簽到群組完全沒有修改。\n請輸入 kb 檢查結果。';
  }

  if (/^(檢查王表資料|检查王表资料)$/.test(text)) {
    if (!isAdmin(userId, env) || !isPrivate) return '請由管理員在機器人私聊中執行此檢查。';
    const {results = []} = await env.DB.prepare(
      "SELECT g.group_id, COUNT(b.id) AS total, " +
      "SUM(CASE WHEN b.kind='cycle' THEN 1 ELSE 0 END) AS cycle_count, " +
      "SUM(CASE WHEN b.kind='fixed' THEN 1 ELSE 0 END) AS fixed_count, " +
      "SUM(CASE WHEN b.name IN ('測試王','测试王') THEN 1 ELSE 0 END) AS test_count, " +
      "SUM(CASE WHEN b.name IN ('魔法師','魔法師★') THEN 1 ELSE 0 END) AS mage_count " +
      "FROM groups g LEFT JOIN bosses b ON b.group_id=g.group_id AND b.enabled=1 " +
      "WHERE g.group_id LIKE 'C%' OR g.group_id LIKE 'R%' " +
      "GROUP BY g.group_id ORDER BY g.group_id"
    ).all();
    const lines = ['🔎 王表資料檢查（唯讀，不會修改資料）', '資料庫登記的群組／聊天室數：' + results.length];
    for (let i=0; i<results.length; i++) {
      const r = results[i];
      const kind = String(r.group_id || '').startsWith('C') ? 'LINE群組' : 'LINE聊天室';
      lines.push((i+1) + '. ' + kind + '（' + r.group_id + '）｜啟用王 ' + (r.total || 0) +
        '（週期 ' + (r.cycle_count || 0) + '、固定 ' + (r.fixed_count || 0) +
        '）｜測試王 ' + (r.test_count || 0) + '｜魔法師 ' + (r.mage_count || 0));
    }
    lines.push('私人帳號 ID 不會列入匯入目標。');
    return lines.join('\n');
  }

  if (/^(導入王表|导入王表|匯入王表|導入固定王表|导入固定王表|匯入固定王表|導入週期王表|导入周期王表|匯入週期王表)$/.test(text)) {
    if (!isPrivate) return '⚠️ 導入王表只能在機器人私聊中操作，群組內不能執行。';
    if (!isAdmin(userId, env)) return '只有管理員可以匯入王表。';

    // 名稱沿用現有資料庫慣例；匯入只新增缺少的王，不替使用者改名或刪除資料。
    const cycleData = [
      ['伊弗利特★',120],['861左飛龍',120],['862右飛龍',120],['綠王★',120],['紅王★',120],['四色',120],['巨型蠕蟲',120],
      ['大黑長者',180],['83飛龍',180],['85飛龍',180],['強盜頭目',180],['曼波兔王',180],['賽尼斯',180],['樹精',180],['巨大鱷魚',180],['大腳瑪幽★',180],
      ['變形怪首領★',210],['大螞蟻★',210],['死亡騎士',240],['奈克諾斯★',240],['蜘蛛',240],
      ['巨大飛龍★',360],['惡魔監視者',360],['大將軍★',360],['烏勒庫斯★',360],
      ['卡司特王★',450],['不死鳥★',480],['力卡溫★',480],['古代巨人★',510],['克特★',600]
    ];
    const fixedData = [
      '魔法師','巴風特','奇岩地監1F王','奇岩地監2F王','奇岩地監3F王','奇岩地監4F王',
      '暗黑地監4F王（日）','雪壁三王','惡魔','古代兵器復仇者','異界的惡魔','烈焰的死亡騎士','暗黑地監4F王（夜）'
    ];

    const targetGroups = await getAllGroupIds(env);
    const statements = [];
    for (const targetGroupId of targetGroups) {
      // 舊版曾把魔法師★匯入週期王；只修正分類，不改名稱、不刪擊殺紀錄。
      statements.push(env.DB.prepare("UPDATE bosses SET kind='fixed', interval_min=0 WHERE group_id=? AND name='魔法師★' AND enabled=1").bind(targetGroupId));

      const cycleValues = cycleData.map(() => '(?,?)').join(',');
      const cycleArgs = cycleData.flatMap(([name, minutes]) => [name, minutes]);
      statements.push(env.DB.prepare(
        "INSERT INTO bosses (group_id,name,kind,interval_min,enabled) " +
        "SELECT ?, v.column1, 'cycle', v.column2, 1 FROM (VALUES " + cycleValues + ") AS v " +
        "WHERE NOT EXISTS (SELECT 1 FROM bosses b WHERE b.group_id=? AND b.name=v.column1 AND b.enabled=1)"
      ).bind(targetGroupId, ...cycleArgs, targetGroupId));

      const fixedValues = fixedData.map(() => '(?)').join(',');
      statements.push(env.DB.prepare(
        "INSERT INTO bosses (group_id,name,kind,interval_min,enabled) " +
        "SELECT ?, v.column1, 'fixed', 0, 1 FROM (VALUES " + fixedValues + ") AS v " +
        "WHERE NOT EXISTS (SELECT 1 FROM bosses b WHERE b.group_id=? AND b.name=v.column1 AND b.enabled=1)"
      ).bind(targetGroupId, ...fixedData, targetGroupId));
    }
    const results = statements.length ? await env.DB.batch(statements) : [];
    let addedCycle = 0, addedFixed = 0, skipped = 0;
    for (let i=0; i<targetGroups.length; i++) {
      const base=i*3;
      addedCycle += results[base+1]?.meta?.changes || 0;
      addedFixed += results[base+2]?.meta?.changes || 0;
    }
    skipped = targetGroups.length * (cycleData.length + fixedData.length) - addedCycle - addedFixed;
    const prefix = '✅ 已同步匯入所有群組';
    return prefix + '王表完成：新增週期王 ' + addedCycle + ' 隻、固定王 ' + addedFixed + ' 隻；略過已存在 ' + skipped + ' 隻。\n沒有修改既有王名或擊殺紀錄，也沒有匯入測試王。輸入 kb 查看王表。';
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
    if (boss.kind === 'fixed') return '⚠️「' + boss.name + '」是固定王，不支援擊殺登記。\n此 BOSS 按預設星期及時間刷新，輸入 k 不會改變刷新時間。';

    const killedAt = timeText ? parseLocalTime(timeText, timezone) : Date.now();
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
      '擊殺時間：' + fmt(killedAt, timezone),
      '預計重生：' + (boss.kind === 'cycle' ? fmt(killedAt + boss.interval_min * 60000, timezone) : '依固定刷新規則計算')
    ].join('\n');
  }

  return null;
}

async function ensureCheckinTable(env) {
  await env.DB.prepare(`CREATE TABLE IF NOT EXISTS member_checkins (
    group_id TEXT NOT NULL,
    user_id TEXT NOT NULL,
    line_name TEXT NOT NULL,
    game_name TEXT NOT NULL,
    updated_at INTEGER NOT NULL,
    PRIMARY KEY (group_id, user_id)
  )`).run();
}

async function getLineDisplayName(groupId, userId, sourceType, env) {
  if (!userId || !env.LINE_CHANNEL_ACCESS_TOKEN) return null;
  let url;
  if (sourceType === 'group') url = `https://api.line.me/v2/bot/group/${groupId}/member/${userId}`;
  else if (sourceType === 'room') url = `https://api.line.me/v2/bot/room/${groupId}/member/${userId}`;
  else url = `https://api.line.me/v2/bot/profile/${userId}`;
  try {
    const response = await fetch(url, {headers:{authorization:`Bearer ${env.LINE_CHANNEL_ACCESS_TOKEN}`}});
    if (!response.ok) return null;
    const profile = await response.json();
    return profile.displayName || null;
  } catch (_) {
    return null;
  }
}

async function saveCheckin(groupId, userId, gameName, env, sourceType) {
  if (!userId) return '無法取得你的 LINE User ID，請重新簽到。';
  if (!gameName || gameName.length > 40) return '遊戲名稱請控制在 1 至 40 個字元。';
  await ensureCheckinTable(env);
  const lineName = await getLineDisplayName(groupId, userId, sourceType, env);
  if (!lineName) return '暫時無法取得你的 LINE 顯示名稱，請稍後再試。';
  const previous = await env.DB.prepare('SELECT game_name FROM member_checkins WHERE group_id=? AND user_id=?').bind(groupId,userId).first();
  await env.DB.prepare(`INSERT INTO member_checkins (group_id,user_id,line_name,game_name,updated_at)
    VALUES (?,?,?,?,?)
    ON CONFLICT(group_id,user_id) DO UPDATE SET
      line_name=excluded.line_name,
      game_name=excluded.game_name,
      updated_at=excluded.updated_at`).bind(groupId,userId,lineName,gameName,Date.now()).run();
  return (previous ? '🔄 簽到資料已更新' : '✅ 簽到成功') +
    '\nLINE 名稱：' + lineName + '\n遊戲名稱：' + gameName;
}

async function renderCheckinList(groupId, env) {
  let results = [];
  try {
    const response = await env.DB.prepare(
      'SELECT line_name,game_name FROM member_checkins WHERE group_id=? ORDER BY line_name COLLATE NOCASE, game_name COLLATE NOCASE'
    ).bind(groupId).all();
    results = response.results || [];
  } catch (e) {
    if (!String(e.message || e).toLowerCase().includes('no such table')) throw e;
  }
  if (!results.length) return '📋 本群目前還沒有人簽到。\n輸入：簽到 遊戲名';
  const lines = ['📋 群員簽到名單','LINE 名稱｜遊戲名稱'];
  for (let i=0;i<results.length;i++) lines.push((i+1)+'. '+results[i].line_name+'｜'+results[i].game_name);
  lines.push('簽到人數：'+results.length);
  return lines.join('\n');
}

async function ensureLootTable(env) {
  await env.DB.prepare(`CREATE TABLE IF NOT EXISTS loot_records (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    group_id TEXT NOT NULL,
    kill_id INTEGER NOT NULL,
    boss_name TEXT NOT NULL,
    killed_at INTEGER NOT NULL,
    item_name TEXT NOT NULL,
    participants TEXT NOT NULL,
    reporter_id TEXT,
    created_at INTEGER NOT NULL
  )`).run();
  await env.DB.prepare('CREATE INDEX IF NOT EXISTS idx_loot_group_created ON loot_records(group_id,created_at DESC)').run();
  await env.DB.prepare('CREATE INDEX IF NOT EXISTS idx_loot_group_kill ON loot_records(group_id,kill_id)').run();
}

async function saveLoot(groupId, input, userId, env) {
  const parts = /[，,]/.test(input)
    ? input.split(/[，,]/).map(x => x.trim()).filter(Boolean)
    : input.trim().split(/\s+/).filter(Boolean);
  if (parts.length < 3) return '格式：掉寶 BOSS，物品，參加人員1，參加人員2';
  const bossName = parts[0];
  const itemName = parts[1];
  const participants = parts.slice(2).join('、').split(/[、，,]/).map(x => x.trim()).filter(Boolean);
  if (!bossName || !itemName || !participants.length) return '格式：掉寶 BOSS，物品，參加人員1，參加人員2';
  const boss = await getBoss(groupId, bossName, env);
  if (!boss) return '找不到這隻 BOSS：' + bossName;
  const kill = await env.DB.prepare(
    'SELECT id,killed_at FROM kills WHERE group_id=? AND boss_id=? ORDER BY killed_at DESC,id DESC LIMIT 1'
  ).bind(groupId,boss.id).first();
  if (!kill) return '目前找不到「' + boss.name + '」的擊殺紀錄。請先輸入 k ' + boss.name + '，再登記掉寶。';
  await ensureLootTable(env);
  const uniqueParticipants = [...new Set(participants)];
  await env.DB.prepare(
    'INSERT INTO loot_records (group_id,kill_id,boss_name,killed_at,item_name,participants,reporter_id,created_at) VALUES (?,?,?,?,?,?,?,?)'
  ).bind(groupId,kill.id,boss.name,kill.killed_at,itemName,uniqueParticipants.join('、'),userId || null,Date.now()).run();
  return [
    '✅ 掉寶紀錄成功',
    'BOSS：' + boss.name,
    '場次時間：' + fmtTime(kill.killed_at),
    '掉落物品：' + itemName,
    '參加人員：' + uniqueParticipants.join('、')
  ].join('\n');
}

async function renderLootStats(groupId, filter, env) {
  await ensureLootTable(env);
  let query = 'SELECT id,boss_name,killed_at,item_name,participants FROM loot_records WHERE group_id=?';
  const args = [groupId];
  if (filter) {
    query += ' AND (boss_name LIKE ? OR item_name LIKE ?)';
    args.push('%' + filter + '%','%' + filter + '%');
  }
  query += ' ORDER BY killed_at DESC,id DESC LIMIT 30';
  const {results = []} = await env.DB.prepare(query).bind(...args).all();
  if (!results.length) return filter ? '找不到符合「' + filter + '」的掉寶紀錄。' : '📦 本群目前還沒有掉寶紀錄。';
  const lines = ['📦 BOSS 掉寶統計' + (filter ? '｜' + filter : '')];
  for (const row of results) {
    lines.push('\n編號：' + row.id + '｜' + row.boss_name + '｜' + fmtTime(row.killed_at));
    lines.push('掉落：' + row.item_name);
    lines.push('參加：' + row.participants);
  }
  lines.push('\n顯示最近 ' + results.length + ' 筆紀錄');
  return lines.join('\n');
}

async function deleteLoot(groupId, id, env) {
  await ensureLootTable(env);
  const result = await env.DB.prepare(
    'DELETE FROM loot_records WHERE group_id=? AND id=?'
  ).bind(groupId,id).run();
  const count = result.meta?.changes || 0;
  return count ? '🗑️ 已刪除本群掉寶紀錄 #' + id + '。' : '找不到本群掉寶紀錄 #' + id + '。';
}

async function deleteCheckin(groupId, gameName, env) {
  await ensureCheckinTable(env);
  const result = await env.DB.prepare('DELETE FROM member_checkins WHERE group_id=? AND game_name=?').bind(groupId,gameName).run();
  const count = result.meta?.changes || 0;
  return count ? '🗑️ 已刪除遊戲名稱「'+gameName+'」的 '+count+' 筆簽到記錄。' : '找不到遊戲名稱「'+gameName+'」的簽到記錄。';
}

async function getAllGroupIds(env) {
  // LINE 群組 ID 以 C 開頭，聊天室 ID 以 R 開頭；U 開頭的是私人帳號。
  const { results = [] } = await env.DB.prepare('SELECT group_id FROM groups WHERE group_id LIKE \'C%\' OR group_id LIKE \'R%\'').all();
  return [...new Set(results.map(row => row.group_id).filter(Boolean))];
}

async function ensureBootTable(env) {
  await env.DB.prepare('CREATE TABLE IF NOT EXISTS group_boot_times (group_id TEXT PRIMARY KEY, boot_at INTEGER NOT NULL, updated_at INTEGER NOT NULL)').run();
}
async function getBootTime(groupId, env) {
  await ensureBootTable(env);
  const row = await env.DB.prepare('SELECT boot_at FROM group_boot_times WHERE group_id=?').bind(groupId).first();
  return row?.boot_at ?? null;
}
async function setBootTime(groupId, bootAt, env) {
  await ensureBootTable(env);
  await env.DB.prepare('INSERT INTO group_boot_times (group_id,boot_at,updated_at) VALUES (?,?,?) ON CONFLICT(group_id) DO UPDATE SET boot_at=excluded.boot_at, updated_at=excluded.updated_at').bind(groupId,bootAt,Date.now()).run();
}
export function nextCycleAt(baseAt, intervalMs, nowMs) {
  if (!Number.isFinite(baseAt) || !Number.isFinite(intervalMs) || intervalMs <= 0) return null;
  return baseAt + (Math.floor((nowMs - baseAt) / intervalMs) + 1) * intervalMs;
}
export function parseBootTime(input, nowMs = Date.now()) {
  const match = String(input).trim().match(/^(\d{2})(\d{2})$/) || String(input).trim().match(/^(\d{2}):(\d{2})$/);
  if (!match) return null;
  const hour = Number(match[1]), minute = Number(match[2]);
  if (hour > 23 || minute > 59) return null;
  const parts = new Intl.DateTimeFormat('en-CA', {timeZone:TZ,year:'numeric',month:'2-digit',day:'2-digit'}).formatToParts(new Date(nowMs));
  const date = Object.fromEntries(parts.map(p=>[p.type,p.value]));
  const iso = date.year+'-'+date.month+'-'+date.day+'T'+String(hour).padStart(2,'0')+':'+String(minute).padStart(2,'0')+':00';
  let guess = Date.parse(iso+'Z');
  for (let i=0;i<3;i++) {
    const zone = new Intl.DateTimeFormat('en-US',{timeZone:TZ,timeZoneName:'longOffset'}).formatToParts(new Date(guess)).find(p=>p.type==='timeZoneName')?.value || 'GMT+00:00';
    const offset = zone.match(/GMT([+-])(\d{2}):(\d{2})/);
    const minutes = offset ? (offset[1]==='-'?-1:1)*(Number(offset[2])*60+Number(offset[3])) : 0;
    guess = Date.parse(iso+'Z')-minutes*60000;
  }
  return guess;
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
  ['變形怪首領★', ['變', '變形怪']],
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
  // ★ / ⭐ are display markers only; users do not need to type them in commands.
  return [...String(value).trim().toLowerCase()].map(ch => map.get(ch) || ch).join('').replace(/[★⭐️]/g, '');
}

async function getBoss(groupId, name, env) {
  const { results = [] } = await env.DB.prepare(
    'SELECT * FROM bosses WHERE group_id=? AND enabled=1'
  ).bind(groupId).all();

  return resolveBossName(results, name);
}

export function resolveBossName(results, name) {
  const wanted = normalizeBossName(name);
  // First match the stored canonical BOSS name, including its ★ marker.
  const exact = results.find(b => normalizeBossName(b.name) === wanted);
  if (exact) return exact;
  // Then resolve any configured shorthand to the same canonical BOSS record.
  const alias = BOSS_ALIASES.find(([boss, names]) =>
    normalizeBossName(boss) === wanted ||
    names.some(a => normalizeBossName(a) === wanted)
  );
  if (!alias) return null;
  const canonical = normalizeBossName(alias[0]);
  return results.find(b => normalizeBossName(b.name) === canonical) || null;
}

const FIXED_BOSS_SCHEDULES = {
  '魔法師': {days:'daily', times:['01:00','03:00','05:00','07:00','09:00','11:00','13:00','15:00','17:00','19:00','21:00','23:00']},
  '魔法師★': {days:'daily', times:['01:00','03:00','05:00','07:00','09:00','11:00','13:00','15:00','17:00','19:00','21:00','23:00']},
  '巴風特': {days:'daily', times:['14:00','20:00'], windows:['14:00~14:30','20:00~20:30']},
  '奇岩地監1F王': {days:'weekdays', times:['00:00','06:00','12:00','18:00']},
  '奇岩地監2F王': {days:'weekdays', times:['07:00','14:00','21:00']},
  '奇岩地監3F王': {days:'weekdays', times:['20:15']},
  '奇岩地監4F王': {days:'weekdays', times:['21:15']},
  '暗黑地監4F王（日）': {days:'daily', times:['18:00']},
  '雪壁三王': {days:'daily', times:['19:15'], note:'三王同時出現'},
  '惡魔': {days:'daily', times:['22:00']},
  '古代兵器復仇者': {days:'daily', times:['22:30']},
  '異界的惡魔': {days:'daily', times:['23:00']},
  '烈焰的死亡騎士': {days:'daily', times:['23:30']},
  '暗黑地監4F王（夜）': {days:'daily', times:['00:00']}
};

function getFixedBossStatus(name, now, displayTimezone) {
  const schedule = FIXED_BOSS_SCHEDULES[name];
  if (!schedule) return {label:'固定時間未設定', nextAt:null};

  // 固定王的星期與刷新時刻永遠依台北時間（TZ）判斷。
  const parts = new Intl.DateTimeFormat('en-CA', {
    timeZone:TZ, year:'numeric', month:'2-digit', day:'2-digit',
    weekday:'short', hour:'2-digit', minute:'2-digit', hourCycle:'h23'
  }).formatToParts(new Date(now));
  const current = Object.fromEntries(parts.map(p => [p.type,p.value]));
  const today = new Date(Date.UTC(Number(current.year), Number(current.month)-1, Number(current.day)));
  const candidates = [];

  for (let offset=0; offset<=7; offset++) {
    const date = new Date(today.getTime() + offset*86400000);
    const day = date.getUTCDay();
    const allowed = schedule.days === 'daily' ||
      (schedule.days === 'weekdays' && day >= 1 && day <= 5) ||
      (Array.isArray(schedule.days) && schedule.days.includes(day));
    if (!allowed) continue;
    const dateText = date.toISOString().slice(0,10);
    for (const time of schedule.times) {
      const iso = dateText + 'T' + time + ':00';
      let guess = Date.parse(iso + 'Z');
      for (let i=0;i<3;i++) {
        const zone = new Intl.DateTimeFormat('en-US',{timeZone:TZ,timeZoneName:'longOffset'}).formatToParts(new Date(guess)).find(p=>p.type==='timeZoneName')?.value || 'GMT+00:00';
        const match = zone.match(/GMT([+-])(\d{2}):(\d{2})/);
        const minutes = match ? (match[1] === '-' ? -1 : 1)*(Number(match[2])*60+Number(match[3])) : 0;
        guess = Date.parse(iso + 'Z') - minutes*60000;
      }
      if (guess >= now) candidates.push({at:guess,time});
    }
  }

  candidates.sort((a,b)=>a.at-b.at);
  const next = candidates[0];
  if (!next) return {label:'固定時間未設定',nextAt:null};

  const window = schedule.windows?.find(w=>w.startsWith(next.time));
  let label = fmtTime(next.at, displayTimezone);
  if (window) {
    const match = window.match(/^(\d{2}:\d{2})~(\d{2}:\d{2})$/);
    if (match) {
      const [sh,sm] = match[1].split(':').map(Number);
      const [eh,em] = match[2].split(':').map(Number);
      const duration = (eh*60+em)-(sh*60+sm);
      label += '~' + fmtTime(next.at + duration*60000, displayTimezone);
    }
  }
  if (schedule.note) label += '（' + schedule.note + '）';
  return {label,nextAt:next.at};
}

async function renderTable(groupId, env, timezone) {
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
  const bootAt = await getBootTime(groupId, env);
  const bootBaseAt = bootAt == null ? null : bootAt + 60000;
  const rows = [];
  for (const boss of results) {
    const effectiveKillAt = boss.kind === 'cycle' && bootBaseAt != null && boss.latest_killed_at != null && boss.latest_killed_at <= bootBaseAt ? null : boss.latest_killed_at;
    const hasKill = effectiveKillAt != null;
    const hasCycleBaseline = boss.kind === 'cycle' && bootBaseAt != null;
    let respawn = '尚未記錄';
    let respawnAt = null;
    let expiredCount = 0;
    let marker = '⚪';

    if (boss.kind === 'fixed') {
      // 固定王的排程規則以台北時間判斷，但顯示時轉換成使用者綁定時區。
      const fixed = getFixedBossStatus(boss.name, now, TZ);
      respawn = fixed.label;
      respawnAt = fixed.nextAt;
      marker = '⏰';
    } else if (boss.kind === 'cycle') {
      const isEnemy = hasKill && (boss.latest_user_id || '').startsWith('enemy:');
      const baseAt = hasKill ? effectiveKillAt : bootBaseAt;
      if (baseAt != null) {
        const interval = boss.interval_min * 60000;
        respawnAt = nextCycleAt(baseAt, interval, now);
        expiredCount = Math.max(0, Math.floor((now - baseAt) / interval));
        if (hasKill) marker = isEnemy ? '🔴' : '🟢';
        if (expiredCount > 0) marker = '🔴';
        respawn = fmtTime(respawnAt, timezone);
      }
    }

    rows.push({boss, respawn, respawnAt, expiredCount, marker, hasKill, hasCycleBaseline});
  }

  rows.sort((a, b) => {
    if (a.respawnAt === null && b.respawnAt === null) return a.boss.name.localeCompare(b.boss.name, 'zh-Hant');
    if (a.respawnAt === null) return 1;
    if (b.respawnAt === null) return -1;
    return a.respawnAt - b.respawnAt;
  });

  return buildBossTableFlex(rows, now, timezone);
}

export function buildBossTableFlex(rows, now, timezone = TZ) {
  const contents = [
    {type:'text',text:'📜 天堂M BOSS 王表',weight:'bold',size:'xl',color:'#FFFFFF'},
    {type:'text',text:'🕒 台北時間：' + fmtTime(now, TZ),size:'sm',color:'#C9D1D9',margin:'sm'},
    {type:'separator',margin:'md',color:'#475569'}
  ];
  for (const row of rows) {
    const marker = row.expiredCount > 0 ? '🔴' : row.marker;
    const suffix = row.expiredCount > 0 ? '｜' + row.expiredCount : '';
    const left = row.boss.kind === 'fixed'
      ? '⏰ ' + row.respawn
      : (row.hasKill || row.hasCycleBaseline)
        ? marker + ' ' + row.respawn + suffix
        : '⚪ 尚未記錄';
    const isEnemy = !!row.hasKill && (row.boss.latest_user_id || '').startsWith('enemy:');
    contents.push({
      type:'box',layout:'horizontal',spacing:'sm',margin:'sm',alignItems:'center',
      contents:[
        {type:'text',text:left,flex:4,size:'sm',color:'#D1D5DB',wrap:true},
        {type:'text',text:row.boss.name,flex:5,size:'sm',weight:row.hasKill?'bold':'regular',color:row.hasKill?(isEnemy?'#EF4444':'#22C55E'):'#FFFFFF',wrap:true}
      ]
    });
  }
  return {
    type:'flex',
    altText:'📜 天堂M BOSS 王表｜台北時間 ' + fmtTime(now, TZ),
    contents:{
      type:'bubble',
      size:'giga',
      styles:{header:{backgroundColor:'#172033'},body:{backgroundColor:'#111827'}},
      body:{type:'box',layout:'vertical',paddingAll:'lg',spacing:'none',contents}
    }
  };
}

async function lookupBoss(groupId, name, env, sourceType, timezone) {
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
    '擊殺時間：' + fmtTime(kill.killed_at, timezone)
  ];
  if (boss.kind === 'cycle') lines.push('預計重生：' + fmtTime(kill.killed_at + boss.interval_min * 60000, timezone));
  else lines.push('刷新方式：固定刷新');
  return lines.join('\n');
}

const TIMEZONE_CITIES = {
  '奧克蘭':'Pacific/Auckland','紐西蘭':'Pacific/Auckland','新西蘭':'Pacific/Auckland','auckland':'Pacific/Auckland',
  '台北':'Asia/Taipei','臺北':'Asia/Taipei','台灣':'Asia/Taipei','臺灣':'Asia/Taipei','taipei':'Asia/Taipei',
  '香港':'Asia/Hong_Kong','hong kong':'Asia/Hong_Kong','澳門':'Asia/Macau','上海':'Asia/Shanghai','北京':'Asia/Shanghai','中國':'Asia/Shanghai',
  '東京':'Asia/Tokyo','日本':'Asia/Tokyo','tokyo':'Asia/Tokyo','首爾':'Asia/Seoul','韓國':'Asia/Seoul',
  '新加坡':'Asia/Singapore','singapore':'Asia/Singapore','曼谷':'Asia/Bangkok','泰國':'Asia/Bangkok',
  '雪梨':'Australia/Sydney','悉尼':'Australia/Sydney','墨爾本':'Australia/Melbourne','布里斯本':'Australia/Brisbane','珀斯':'Australia/Perth',
  '倫敦':'Europe/London','london':'Europe/London','巴黎':'Europe/Paris','柏林':'Europe/Berlin',
  '洛杉磯':'America/Los_Angeles','舊金山':'America/Los_Angeles','溫哥華':'America/Vancouver','紐約':'America/New_York','多倫多':'America/Toronto'
};
async function ensureTimezoneTable(env) {
  await env.DB.prepare('CREATE TABLE IF NOT EXISTS user_timezones (user_id TEXT PRIMARY KEY, timezone TEXT NOT NULL, updated_at INTEGER NOT NULL)').run();
}
async function getUserTimezone(userId, env) {
  if (!userId) return TZ;
  await ensureTimezoneTable(env);
  const row = await env.DB.prepare('SELECT timezone FROM user_timezones WHERE user_id=?').bind(userId).first();
  return row?.timezone || TZ;
}
async function bindTimezone(userId, city, env) {
  if (!userId) return '無法取得你的 LINE User ID，請重新操作。';
  const timezone = TIMEZONE_CITIES[city] || TIMEZONE_CITIES[city.toLowerCase()];
  if (!timezone) return '找不到這個地區。可用例如：奧克蘭、台北、香港、東京、雪梨、墨爾本、倫敦、洛杉磯、紐約。';
  await ensureTimezoneTable(env);
  await env.DB.prepare('INSERT INTO user_timezones (user_id,timezone,updated_at) VALUES (?,?,?) ON CONFLICT(user_id) DO UPDATE SET timezone=excluded.timezone, updated_at=excluded.updated_at').bind(userId,timezone,Date.now()).run();
  return '✅ 時區綁定成功：' + city + '\n時區：' + timezone + '\n王表及你輸入的擊殺時間將使用此地區時間，夏令時間會自動調整。';
}
async function showTimezone(userId, env) {
  const timezone = await getUserTimezone(userId, env);
  return '🌏 你目前綁定的時區：' + timezone + '\n如需更改，輸入：綁定時區 奧克蘭';
}
function fmtTime(ms, timezone = TZ) {
  return new Intl.DateTimeFormat('zh-TW', {timeZone:timezone, hour:'2-digit', minute:'2-digit', hour12:false}).format(new Date(ms));
}
export function parseLocalTime(input, timezone = TZ, nowMs = Date.now()) {
  const match = input.match(/^(\d{2})(\d{2})$/) || input.match(/^(\d{2}):(\d{2})$/);
  if (!match) return null;
  const h = Number(match[1]), m = Number(match[2]);
  if (h > 23 || m > 59) return null;
  const parts = new Intl.DateTimeFormat('en-CA', {timeZone:timezone,year:'numeric',month:'2-digit',day:'2-digit'}).formatToParts(new Date(nowMs));
  const date = Object.fromEntries(parts.map(p => [p.type,p.value]));
  const toEpoch = (year, month, day) => {
    const iso = year + '-' + month + '-' + day + 'T' + String(h).padStart(2,'0') + ':' + String(m).padStart(2,'0') + ':00';
    let guess = Date.parse(iso + 'Z');
    for (let i=0;i<3;i++) {
      const zone = new Intl.DateTimeFormat('en-US',{timeZone:timezone,timeZoneName:'longOffset'}).formatToParts(new Date(guess)).find(p=>p.type==='timeZoneName')?.value || 'GMT+00:00';
      const offset = zone.match(/GMT([+-])(\d{2}):(\d{2})/);
      const minutes = offset ? (offset[1] === '-' ? -1 : 1) * (Number(offset[2])*60 + Number(offset[3])) : 0;
      guess = Date.parse(iso + 'Z') - minutes*60000;
    }
    return guess;
  };
  let guess = toEpoch(date.year, date.month, date.day);
  // A clock time over 12 hours ahead is treated as yesterday; near-future times remain invalid.
  if (guess - nowMs > 12 * 60 * 60 * 1000) {
    const previous = new Date(Date.UTC(Number(date.year), Number(date.month) - 1, Number(date.day) - 1));
    guess = toEpoch(String(previous.getUTCFullYear()), String(previous.getUTCMonth() + 1).padStart(2,'0'), String(previous.getUTCDate()).padStart(2,'0'));
  }
  return guess;
}
function fmt(ms, timezone = TZ) {
  return new Intl.DateTimeFormat('zh-TW',{timeZone:timezone,month:'2-digit',day:'2-digit',hour:'2-digit',minute:'2-digit',hour12:false}).format(new Date(ms));
}

async function sendDueReminders(env) {
  // 暫時保留排程入口；此版本先驗證王表與擊殺紀錄功能。
}

export async function reply(token, message, env) {
  // Allow rich Flex messages while keeping the text-reply newline guard for all existing commands.
  const lineMessage = message && typeof message === 'object' && message.type === 'flex'
    ? message
    : {type:'text',text:String(message).replace(/\\n/g, '\n').slice(0, 4900)};
  await fetch('https://api.line.me/v2/bot/message/reply',{method:'POST',headers:{'content-type':'application/json','authorization':`Bearer ${env.LINE_CHANNEL_ACCESS_TOKEN}`},body:JSON.stringify({replyToken:token,messages:[lineMessage]})});
}
