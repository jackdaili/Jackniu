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

## 天堂M BOSS 手機 App（公開版 PWA）

App 直接公開使用，任何人打開網址都可以使用，不需要 LINE 登入、不需要帳號，也不核實 LINE 群組成員身分。

### 功能
- 公開查看 D1 中已登記的 LINE 群組及其 BOSS 王表。
- 查看 BOSS 刷新時間及最近擊殺方。
- 登記「自己吃」或「敵人吃」，立即寫入既有 D1 `kills` 資料表，LINE Bot 會讀取同一份紀錄。
- iPhone Safari／Android Chrome 可加入主畫面，作為 App 使用。

### 部署
1. 不需要建立 LINE Login Channel。
2. 不需要設定 `LINE_LOGIN_CHANNEL_ID`、`LINE_LOGIN_CHANNEL_SECRET` 或 `APP_SESSION_SECRET`。
3. 保留既有 LINE Messaging API secrets 與 D1 設定，部署最新 `main`。
4. App 網址：`https://jackniu.1909606.workers.dev/`。

### 公開使用的影響
- 任何人都可以查看所有已登記群組的王表，也可以登記擊殺；沒有登入或成員驗證。
- App 的「自己吃」會以公開 App 共用標記寫入，不代表已核實的 LINE 使用者身分。
- 請勿在 App 公開介面放入管理員重置、刪除或其他高權限功能。
- 公開 API 可被外部呼叫或濫用；如日後需要防止惡意大量寫入，可再加上不要求登入的速率限制。
