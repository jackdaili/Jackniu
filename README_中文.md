# 天堂M LINE 王表机器人（MVP）

这是一个可部署到 Cloudflare Workers + D1 的 LINE Messaging API 机器人起步版。默认时区 `Pacific/Auckland`，会自动按新西兰夏令时计算。

## 已实现
- LINE webhook 签名验证
- 群聊自动登记
- `王表`、`今日王表`、`查询 名称`
- `击杀 名称`、`补录 名称 HH:mm`
- 管理员指令：`添加周期 名称 分钟`、`添加固定 名称 星期列表 HH:mm`、`删除 名称`
- 每分钟检查周期 BOSS 到期并推送群提醒

## 重要限制 / 待完善
- 固定王目前能保存星期和时间，但固定王自动提醒逻辑尚未加入本 MVP。
- 目前补录只支持今天的新西兰本地时间；跨日补录、编辑/撤销击杀、别名、管理员群内授权等下一阶段完善。
- 没有预置未经核实的游戏 BOSS 刷新数据。管理员可按已核实资料自行录入。
- Cloudflare Cron 每分钟执行会受平台免费额度与调度延迟影响；免费额度不是无限，不能保证零费用或精确到秒。
- LINE 主动推送受官方账号所在地区的消息额度限制；不是无限免费。

## 部署步骤
1. 创建 LINE Official Account，并在 LINE Developers 建立 Messaging API channel。
2. 取得 Channel secret 与 Channel access token。
3. 建立 Cloudflare D1 数据库，执行 `schema.sql`。
4. 将 `wrangler.toml` 中 `database_id` 换成实际 ID。
5. 设置 secrets：
   - `wrangler secret put LINE_CHANNEL_SECRET`
   - `wrangler secret put LINE_CHANNEL_ACCESS_TOKEN`
   - `wrangler secret put ADMIN_USER_IDS`（逗号分隔的 LINE userId）
6. `npx wrangler deploy`
7. 在 LINE Developers Webhook URL 填入 `https://你的worker域名/webhook`，启用 Use webhook。
8. 开启 LINE Official Account 的允许加入群组设置，把机器人加入目标群。
9. 在群内发送 `王表`，机器人会登记群组并返回空表指引。

## 管理指令
- `添加周期 红王 120`
- `添加固定 巴风特 六日 19:00`
- `击杀 红王`
- `补录 红王 10:25`
- `查询 红王`
- `王表`

固定王的星期字符：日、一、二、三、四、五、六。示例 `添加固定 周末王 六日 20:00`。

## 天堂M BOSS 手機 App（PWA）

已新增可安裝式 PWA，與 LINE Bot 共用同一個 Cloudflare Worker 和 D1 資料庫。

### App 功能（第一階段）
- 使用 LINE Login 登入。
- 只顯示登入者實際加入、且機器人所在的 LINE 群組。
- 查看該群組 BOSS 王表、重生時間與最近擊殺方。
- 直接登記「自己吃」或「敵人吃」，同步寫入既有 `kills` 資料表。
- iPhone Safari／Android Chrome 可透過「加入主畫面／安裝 App」使用。

### Cloudflare 設定
1. 在 LINE Developers 建立 LINE Login Channel，並與現有 Messaging API Channel 放在同一 Provider。
2. 在 LINE Login Channel 設定 Callback URL：`https://jackniu.1909606.workers.dev/auth/line/callback`。
3. 在 Cloudflare Worker `jackniu` 設定以下 Secrets：
   - `LINE_LOGIN_CHANNEL_ID`
   - `LINE_LOGIN_CHANNEL_SECRET`
   - `APP_SESSION_SECRET`（使用至少 32 bytes 的隨機長密鑰）
4. 保留既有 `LINE_CHANNEL_ACCESS_TOKEN`，App 會用它向 LINE Bot API 核實登入者是否為群組成員。
5. 部署最新 `main`。PWA 首頁為 Worker 根網址：`https://jackniu.1909606.workers.dev/`。

### 注意
- App 登入使用 LINE Login；Messaging API 的 Channel Secret 與 Access Token 不可代替 LINE Login Channel 設定。
- App API 每次讀取或登記前都會向 LINE Bot API 核實群組成員身分。
- 第一階段提供王表查看與即時擊殺登記；歷史補錄、擊殺撤銷、管理員工具及推播通知尚未包含。
