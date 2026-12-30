# LINE 天堂M BOSS Bot — Project Handoff
Last updated: 2026-12-28

## Working rules
- Private chat with the bot: the owner is the highest-level administrator. All commands, including destructive/admin commands, execute directly without a second confirmation. Group-chat permissions remain separately restricted.
- All displayed and parsed boss times use Asia/Taipei, 24-hour format, regardless of the user's location.
- P0 regression requirement: LINE reply messages must contain real line breaks; users must never see literal `\\n`. Every worker.js change must scan all reply strings, run automated tests, and verify the actual GitHub file after commit. Never report a planned or attempted edit as completed.
- Preserve existing behavior and data unless the user explicitly asks for a change. Do not touch check-in groups when editing the main boss table.
- Do not ask the user to resend historical boss data before searching chat history and project files. Existing worker.js data is not necessarily the user's authoritative original data.

## Repository and deployment
- GitHub: `jackdaili/Jackniu`, branch `main`, primary file `worker.js`.
- Cloudflare Worker: `jackniu`; D1 binding: `DB`; database: `line-boss-db`.
- Webhook: https://jackniu.1909606.workers.dev/webhook
- Health endpoint: https://jackniu.1909606.workers.dev/health
- A GitHub commit does not prove Cloudflare deployment. Confirm deployment separately.

## Confirmed group IDs and data scope
- Main BOSS table group: `C710aab2f274073bd0d5755db97958c44`.
- Two other groups are check-in groups and must not be modified by main-table cleanup.
- IDs beginning with `U` are private user IDs, not LINE groups. Do not treat them as group-table targets.

## Boss cleanup requested
- Delete plain `魔法師`; retain `魔法師★`.
- Transfer kill records from plain `魔法師` to `魔法師★` before deleting the plain boss.
- Delete `测试王` and its test kill records.
- Do not modify the two check-in groups.
- Latest worker.js commit: `044a9d4d810f5e9b8e36c9e1388b5c4b747182d8` — repair command targets the confirmed main group and is idempotent. If already cleaned, it reports that no further change is needed.
- This commit's Cloudflare deployment status has not been confirmed.

## Recent commits
- `044a9d4d`: make boss-table cleanup idempotent and target confirmed main group.
- `9962ed1`: exclude private U-prefixed IDs from group target search.
- `3073ad6`: show candidate group IDs in ambiguous-target diagnostic.
- `b416e0b`: cleanup logic for mage/test boss.
- `1016921`: timezone regex/label correction.
- Note: an earlier assistant claimed a newline-fix commit `c35981b`, but that claim was not verified and must not be relied on.

## Known schedule information — NOT fully verified
Some periodic boss intervals previously mentioned:
- 2h: 伊弗利特★、861左飛龍、862右飛龍、綠王★、紅王★、四色、巨型蠕蟲（海底）。
- 3h: 大黑長者、83飛龍、85飛龍、強盜頭目、曼波兔王、賽尼斯的分身、樹精、巨大鱷魚、大腳瑪幽★。
- 3.5h: 變形怪首領★、巨大守護螞蟻★。
- 4h: 死亡騎士、奈克諾斯★、蜘蛛。
- 6h: 巨大飛龍★、惡魔監視者、暗黑大將軍貝里斯★、烏勒庫斯★。
- 7.5h: 卡司特王★。
- 8h: 不死鳥★、力卡溫★。
Some fixed times currently present in code have not all been verified against the user's original data. Examples include 雪壁三王 daily 19:15 (user explicitly corrected this), 魔法師★ daily odd hours 01:00–23:00, and other schedules for 巴風特 / 奇岩地監 / 暗黑地監 / 惡魔 / 古代兵器復仇者 / 異界的惡魔 / 烈焰的死亡騎士. Do not treat current code as the authoritative source where original data is absent.

## Installable 天堂M BOSS PWA (2026-12-30)
- Mobile-first installable PWA under `app/` with manifest, service worker, SVG icon, group picker, BOSS status list, and own/enemy kill registration.
- Public access: no LINE login, no session requirement, and no LINE group membership checks. The Worker exposes `/api/me`, `/api/groups`, `/api/groups/:id/bosses`, and `/api/groups/:id/kills`.
- `wrangler.toml` binds PWA static files through `ASSETS` while preserving `/webhook` and scheduled Worker behavior.
- Public kill registration uses shared markers `public-app` (own) and `enemy:public-app`; this is not a verified LINE identity.
- PWA first release is a group-scoped MVP: view BOSS board and register own/enemy kills. Custom historical-time entry, full kill history, admin tools, push notifications, and native store packages are future work.
## K command accepts full names and shorthand (2026-12-29)
- `getBoss()` first resolves an exact normalized canonical BOSS name from the current group's enabled database records, then falls back to configured aliases.
- `K` accepts both full canonical names (including `★`) and configured shorthand; both resolve to the same existing boss record.
- Regression tests cover `變形怪首領★`, `變形怪`, `變`, plus another full-name/alias pair.

## Kill-side boss name colors (2026-12-29)
- `kb` returns a LINE Flex Message so individual boss names can use font colors; plain LINE text messages cannot style individual words.
- Latest kill by own side: boss name green (`#22C55E`) with green marker. Latest kill by enemy: boss name red (`#EF4444`) with red marker.
- Unrecorded boss names remain white. Expired respawn marker remains red independently of kill-side name color.
- Existing non-table commands continue to use guarded plain-text replies. Regression tests verify own-green/enemy-red styling and Flex transport.


## Timezone and previous-day kill-time fix (2026-12-29)
- BOSS commands now load the sender's saved timezone from `user_timezones` instead of hard-coding Taipei for display and kill-time parsing.
- `k BOSS HHmm` treats a time more than 12 hours ahead of the current local clock as yesterday; near-future times within 12 hours remain rejected by the existing future-time guard. This supports entries such as `k 變 2216` shortly after midnight without silently accepting a near-future `0146`.
- Regression tests cover Taipei yesterday parsing, near-future rejection, Auckland timezone parsing, and use of the sender's bound timezone.

## P0 newline regression work (2026-12-28)
- `worker.js` reply transport normalizes literal backslash-n sequences to real line feeds before LINE JSON serialization; actual line feeds remain real after LINE decodes the JSON payload.
- `reply()` is exported for transport-level regression tests.
- `package.json` runs Node's built-in test runner with `npm test`.
- `tests/line-reply.test.js` covers escaped-newline normalization, real-newline preservation, single-line replies, the 4,900-character limit, and the webhook's guarded reply path.
- `.github/workflows/test.yml` runs the regression suite on pushes and pull requests to `main`.
- Verify the GitHub Actions run and Cloudflare Workers Builds check for the relevant commit before reporting completion.

## Required engineering improvements
- Create/maintain `BOSS_MASTER_DATA` as the authoritative boss source, `PROJECT_RULES.md`, `CHANGELOG.md`, `BUGS.md`, test files, and GitHub Actions.
- P0: automated tests for newline correctness across all LINE reply strings.
- Add regression tests for destructive data operations and ensure only the intended main group is affected.
- Add tests for Taipei timezone conversion and fixed/periodic boss scheduling.
- After edits, fetch the committed GitHub file and verify the exact change. Report commit SHA and clearly distinguish GitHub commit from Cloudflare deployment.

## Handoff checklist for a new conversation
1. Read this file and fetch current `worker.js` from `main`.
2. Confirm current GitHub commit and Cloudflare deployment separately.
3. Inspect D1 state using the bot's read-only diagnostic command `檢查王表資料` if needed.
4. Do not repeat already completed cleanup.
5. Recover original boss data from previous conversation/history before asking the user to resend it.
6. Build P0 newline tests and GitHub Actions before further unrelated refactoring.

## Public BOSS App access change (2026-12-30)
- User explicitly requested that anyone can use the App without verification.
- App is now public: no LINE Login, no session requirement, no LINE group membership checks.
- `GET /api/groups` returns all group IDs already registered in D1; public users can read any registered group board.
- Public kill registration writes to existing `kills` table using shared markers `public-app` (own) and `enemy:public-app` (enemy). This is not a verified LINE identity.
- Do not add login or membership verification back unless the user asks. Keep privileged admin/reset/delete functions out of the public App. Consider rate limiting later if abuse occurs.
- Tests updated to assert public access and absence of auth/membership checks in the App API.


## Manual boot-time reset for cycle bosses (2026-12-30)
- Admin commands: `開機` or `kj` (case-insensitive). Without a time, the current instant is saved. With a time, use `開機 12:30` or `kj 1230`; the selected clock is interpreted as today's Asia/Taipei time.
- Each new setting replaces the previous boot baseline. All cycle bosses share an effective baseline of the saved boot time plus exactly 1 minute; e.g. a 12:30 boot setting starts 2-hour cycles at 12:31 and next refresh is 14:31. The latest actual kill after that effective baseline overrides the baseline for that boss only. Cycle bosses automatically respawn on every interval without requiring a kill. The displayed time is the next scheduled respawn, and the number after it is the count of passed intervals since the baseline; an actual kill resets that boss's own cycle.
- Kill records at or before the effective baseline remain in history but no longer drive the current cycle timer or kill-side color. The LINE table and PWA both show the boot-derived next refresh even when no post-boot kill has been recorded.
- Fixed bosses continue using their existing fixed schedule calculation and are not changed by boot-time settings.
- Settings are stored per group in D1 table `group_boot_times`. When the admin sends the command in private chat, it targets the confirmed main BOSS group `C710aab2f274073bd0d5755db97958c44`; in a group chat, it targets that group.
- Regression tests cover case-insensitive shorthand recognition, default current time, manual Taipei clock parsing, interval advancement, and fixed-boss schedule separation.
