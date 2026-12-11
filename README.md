# FitFlow Web / PWA

FitFlow is a Web/PWA app built with React, TypeScript, Vite, React Router, Dexie, and IndexedDB. It uses local browser storage and does not connect to a backend or AI service.

## UI: liquid glass controls

The interface is frosted throughout, in two layers that must not be confused:

- **Real glass (WebGL)** — only the kit's own components: `GlassTabs`, `GlassButton`, `GlassButtonGroup`, `GlassLayer`, `GlassToaster`. These refract the page behind them and need a WebGL2 context; without it they fall back to their own CSS look.
- **CSS frost** — `.card`, `.tab-bar`, and 14 button classes: `primary-button`, `secondary-button`, `ghost-button`, `danger-button`, `icon-button`, `back-button`, `month-arrow`, `history-delete`, `history-copy`, `schedule-option`, `exercise-add`, `exercise-add-set`, `exercise-delete`, `end-button`. A semi-transparent fill plus `backdrop-filter` gives the translucent, lit-from-within look at no JavaScript cost and with no markup change. It does not refract.

  The frost answers the pointer in place of the shader: the four main classes lift 1px on hover with a darker cast shadow and a highlight that sweeps across the face (`::after`, so no markup changed), then push back down and scale to .974 on press over 60 ms. The smaller controls (`icon-button`, `back-button`, `month-arrow`, `history-delete`, `history-copy`, `exercise-add`, `exercise-delete`, `end-button`, `exercise-add-set`, `set-delete`) take the lift and press but no sweep — at 34–44px a sweep reads as a flicker. Every hover rule is guarded with `:not(:disabled)`, so a disabled button stays still.

  All 120 `<button className=…>` call sites in the app are accounted for: **80 are frosted**, 28 keep a transparent background, and 12 are left alone. The two exclusions are deliberate. *Text buttons* (`text-button`, `section-action`, `meal-action`) are transparent by design — frosting them would turn a quiet text link into a pill and change the hierarchy rather than the finish. *Full-width row triggers* (`menu-item`, `history-record-open`, `food-pick`, `exercise-group-head`, `plan-exercise-summary`, `date-today-button`, `set-delete`, `body-summary`, `exercise-toggle`) are either row separators or layout containers with no surface of their own; frosting them produces raised bands instead of buttons, or stacks a second blur inside an already frosted card.

Two colours were darkened to keep the frost readable: `--muted` (`#77847d` → `#64716a`, 3.85:1 → 5.04:1) and the idle tab label (`#8b9690` → `#5a665f`, 2.76:1 → 5.40:1). Both were below the 4.5:1 AA floor before this change; the frost would have made them worse.
The background photograph is `public/app-background.jpg` (750×1334, 34 kB, generated), painted on `.app-shell` with `background-attachment: fixed` so it is painted once instead of on every scroll frame. `#e7f2ec` underneath is the first-paint stand-in. It is in `globPatterns` in `vite.config.ts`, so it is precached and survives offline. The card scrim is 86%: at the photo's darkest luminance a 78% card put `.muted` at 4.28:1, under the 4.5:1 AA floor; 86% brings it to 4.57:1. Re-check that number before swapping the photo for a darker one.
Where the real glass is installed:

| Component | Where | Note |
| --- | --- | --- |
| `GlassTabs` | history, workout, daily schedule sheet | segmented controls |
| `GlassButton` | home hero buttons, plan save bar, mini-workout CTA | one glass CTA per screen |
| `GlassButtonGroup` | in-session 上一动作 / 下一动作 bar | one body of glass; items are plain buttons |
| `GlassLayer` | mini-workout floating card | the card itself is the host |
| `GlassToaster` | every toast | behind the unchanged `useToast()` hook |

`tailwind.css` carries the Tailwind v4 setup for those components:

- Preflight is not imported, so `styles.css` keeps the browser defaults its rules rely on.
- `styles.css` is imported into the `components` layer, and the layer order is declared up front, so utilities still outrank it.
- `[data-glass-host]` gets `border-style: solid; border-width: 0`. Without Preflight, `<button>` keeps the browser's `outset` border, which the glass engine treats as unpaintable and then never draws.

Do not edit files in `src/components/liquid-glass/`: customise through props, `className`, and the `--glass-tint` variable. `@ui-sdk/core` and `@ui-sdk/react` are pinned to `0.1.0-beta.13`, the version the components were published against.

Without WebGL2 each component falls back to its own CSS look; no fallback of our own is added. The app-wide `prefers-reduced-motion` rule in `styles.css` only applies when a visitor asks for less motion, which is also when the kit freezes its springs.
## Run locally

```sh
npm install
npm run dev
```

For a phone on the same Wi-Fi network, run:

```sh
npm run dev -- --host 0.0.0.0
```

Open `http://<computer-lan-ip>:5173` on the phone. The Vite development server is for layout and interaction checks; service-worker installation needs a secure context. Use an HTTPS preview/deployment to verify installation and offline behavior.

## Build

```sh
npm run typecheck
npm run build
npm run preview
```

`dist/` is static output. Configure the static host to serve `index.html` for application routes. For Cloudflare Workers static assets, retain the existing SPA fallback configuration (for example, `assets.not_found_handling: "single-page-application"`).

## GitHub Pages build

```sh
npm run build:github
npm run preview -- --mode github
```

Open `http://localhost:4173/fitflow/` to preview. The `github` Vite mode uses `/fitflow/`; ordinary development and `npm run build` use `/`. Both commands write to `dist/`, so build for the intended host before using that output. The GitHub Pages target is `https://wu63924-bot.github.io/fitflow/`.

React Router reads `import.meta.env.BASE_URL` as its basename. Internal route paths stay unchanged; generated links include the deployment prefix. Vite applies the same base to HTML, assets, the manifest link, and service-worker registration. The manifest's `start_url`, `scope`, and icons use that base; the worker is registered at `/fitflow/sw.js` with scope `/fitflow/` for GitHub Pages. It precaches the app shell and static resources without runtime API caching.

The GitHub build also copies `index.html` to `404.html` and writes `.nojekyll`. Publish the complete contents of `dist/` at the repository site's root, including these files. GitHub Pages uses `404.html` for direct visits to client-side paths such as `/fitflow/history`; React Router then renders that page at its original URL. The initial response has HTTP 404 status, although the app loads. After service-worker activation, navigation can use the cached app shell. Vite preview has an SPA fallback, so it does not reproduce this initial 404 status.

`.github/workflows/deploy-pages.yml` builds and deploys on pushes to `main` and supports manual dispatch. It uses Node 22, `npm ci`, and `npm run build:github`, then uploads `dist/` through the official Pages Actions. Set the repository's Settings → Pages → Source to GitHub Actions before the first run. Verify installation on HTTPS after deployment; localhost verification does not establish physical-device installation. IndexedDB schema and database name are unchanged. Cloudflare and GitHub Pages are different origins, so transfer existing local data with the backup export/import flow if needed.

## Local database

`FitFlowDB` is wrapped by Dexie. Page components call repositories; only `src/db/` and repository modules access Dexie directly.

| Table | Primary key | Purpose |
| --- | --- | --- |
| `trainingPlans` | `id` | Editable seven-day plans and planned movements |
| `exercises` | `id` | Seeded and custom exercise definitions |
| `workoutSessions` | `id` | In-progress and completed sessions, set values, start/end times, and rest timer timestamps |
| `dailySchedules` | `date` | Per-day strength, cardio, rest, and notes; starting a strength plan creates its session |
| `meals` | `id` | Date and meal groups, with item-level nutrition snapshots |
| `foods` | `id` | Editable local food catalog and custom foods |
| `favoriteFoods` | `foodId` | Favorite food references |
| `recentFoods` | `foodId` | Recent food references and use times |
| `bodyRecords` | `date` | Weight and height history |
| `nutritionTargets` | `id` | Current daily nutrition targets |
| `settings` | `id` | Current plan, training preferences, and local profile |

The first open seeds the PPL plan, exercise library, local food catalog, sample body records, and default targets. It does not create meal entries, completed workouts, or calendar schedules. Food nutrition values are estimates and can be edited; each meal item keeps the name and nutrition values used when it was recorded. Data stays local to the browser origin. Core data is never written to `localStorage`. The “复制到今天” action appears only in the details of a completed workout, so a clean browser profile has no source to copy until a workout is completed.

## Backup and restore

`我的 → 数据管理` exports version 3 `FitFlow` JSON containing training plans, workouts, schedules, meal snapshots, the editable food catalog, favorites, recent foods, nutrition targets, body records, and settings. Version 1 and 2 backups are normalized on import; older meal values are kept as historical snapshots. Confirming restore replaces local tables in one IndexedDB transaction. “清理本机数据” initializes the starter plan and food catalog without adding meal entries.

## PWA

The Vite PWA plugin generates a standalone manifest and service worker. The worker precaches the built HTML, JavaScript, CSS, icons, and fonts; it does not cache API or arbitrary network requests. The temporary FitFlow icon is in `public/`. On Android Chrome/Edge, use the browser's install option. On iPhone, open the HTTPS site in Safari and choose Share → Add to Home Screen.

## Manual acceptance

- Check the five tabs and page layout at 375, 390, 430, and 768 px, then at a desktop width. Confirm no horizontal scrolling and usable inputs with the keyboard open.
- Create a plan; edit a day; add, reorder, configure, and remove movements; duplicate a plan; switch the active plan.
- Start a workout; change weight and reps; set an action's rest duration, complete a set, and adjust or skip rest; switch exercises; add/delete a set; finish and open its report.
- While a session is active, refresh the page or close/reopen the installed app. Continue the saved session and confirm both elapsed time and rest time recalibrate.
- Finish a session and confirm the calendar, date details, sets, and volume show that record after reopening the browser.
- In “日历”, select today, choose “安排今天 → 力量训练”, and save. Refresh, start it, complete a set, and confirm the rest timer starts. Finish and confirm the schedule and session both show completed.
- Select a future date and schedule strength or cardio. Confirm it remains after refresh and cannot start before that day. Schedule a rest day, delete it, and save a note; confirm these changes persist after refresh.
- With no other plan for today, schedule cardio, then enter actual duration, optional distance, and a note. Refresh and confirm the values remain.
- Open a past completed workout and choose “复制到今天”. Confirm it first creates a planned schedule, then creates a new session only when started. Edit today's set data and confirm the source workout is unchanged.
- In “饮食”, add eggs to breakfast, record two pieces, and confirm the calculated values. Change the amount, move it to another meal, remove it, and undo the removal.
- Favorite a food, add it once, and confirm “常吃” and “最近吃过” display it. Create a custom food and edit an existing catalog item.
- Navigate to yesterday and copy its breakfast into today. Change a copied amount and confirm yesterday's entry is unchanged. Confirm future dates cannot save meal entries.
- Refresh and reopen the app; confirm meal records remain, the home nutrition totals update, and a past history detail shows its food names, amounts, and totals.
- Export version 3 and confirm `data.foods`, `data.favoriteFoods`, `data.recentFoods`, `data.meals`, and `data.nutritionTarget` are present. Clear the test data, restore the export, and confirm the food catalog and meals return. Import version 1 and 2 backups to verify migration.
- Install on HTTPS, load the app once, disconnect the network, then reopen it and search the food catalog, add a meal item, and view local history.
- Install on HTTPS, load the app once, disconnect the network, then reopen it and save a training change.

## Current limits

- Browser storage is isolated by browser and site origin, including different ports on the same computer. Data can be transferred with a FitFlow backup file.
- Production AI photo recognition uses a local Mock provider: choose a JPEG/PNG/WebP image, review and edit the demo foods and gram weights, then save to the existing meal records. Images are compressed to at most 1600 px on the longest side and 1 MB; originals above 20 MB or 60 megapixels are rejected. HEIC needs conversion. No image is uploaded or stored in IndexedDB, and no real AI request is made. See [Phase 6A acceptance](docs/phase6a-acceptance.md).
- Training counts, durations, calendars, and session details use IndexedDB records. The capacity percentage trend remains the existing Mock sample.
- Browser sound and notification behavior is not implemented. Vibration is attempted only when `navigator.vibrate` exists and is enabled.

## Phase 4：数据统计与趋势

入口为“日历 → 趋势”，直接地址 `/history?view=trends`。统计读取现有 IndexedDB，默认最近 30 天；图表无需外部依赖，支持离线。

计算口径、测试结果、已知边界与人工验收步骤见 [Phase 4 验收报告](docs/phase4-acceptance.md)。分析层断言运行：`node scripts/test-analytics.mjs`（Node 24）。

## Phase 6B-1：本地 Qwen 食物识别

本阶段仅增加本地 API。真实 Qwen 验收需自行在本地配置凭据；本轮已完成模拟测试，未部署。推荐 Node 22.18+ 或 Node 24。

在本项目目录（`C:\Users\wy\Documents\ChatGPT\健身小程序\web`）：

1. `Copy-Item .env.example .env`，在本地编辑被 Git 忽略的 `.env`。
2. 填写后端 `DASHSCOPE_API_KEY`、实际北京工作空间 `QWEN_BASE_URL`；模型默认 `qwen3-vl-flash`。不要在聊天、前端变量或 Git 中放 Key。
3. 将 `VITE_FOOD_RECOGNITION_PROVIDER` 改为 `remote`，公开 API 地址为 `VITE_FOOD_RECOGNITION_API_URL=http://localhost:8788`。
4. 终端 A：`npm run dev:api`；终端 B：`npm run dev`。更改环境后重启。
5. 打开 Vite 显示的本地 URL，饮食 → AI 拍照识别 → 选择真实餐食照片 → 识别 → 确认 AI估算的名称、重量与整份营养 → 保存。

本地 API 使用 Node 原生 HTTP，默认监听 `0.0.0.0:8788`（HOST/PORT 可由服务器环境变量设置），路由 `POST /api/food-recognition`。图片只在内存用于本次调用，不保存原图；AI 路径直接返回名称、克数、整份热量/蛋白质/碳水/脂肪与置信度，不匹配本地 Food 库。确认后直接保存营养快照，并标记“AI估算”；手动添加仍使用本地 Food 库。重量和营养独立编辑，修改重量不自动修改整份营养。

### 访问密码（仅限本人使用）

在后端 `.env` 设置 `AI_ACCESS_PASSWORD=值` 并重启 API，识别接口就只接受携带 `x-access-password` 请求头的调用；未设置时接口保持开放，升级不会打断已有部署。

密码只在服务端校验，前端产物里没有它。前端在首次使用时弹出一张密码卡，密码存在本机 `localStorage`，因此只需输入一次；服务端返回 401 时会自动清除并要求重新输入。校验在读取请求体和限流之前完成，未授权请求既不消耗解析资源，也不占用限流额度。

注意：这是使用门槛，不是强身份认证。`localStorage` 里的值可被本机读取，且传输层依赖 HTTPS —— 公开部署请务必走 HTTPS。

将 provider 改回 `mock` 并重启前端即可回退。Provider 由 `VITE_FOOD_RECOGNITION_PROVIDER` 决定，不再根据开发或生产环境强制 Mock。`build:github` 使用 `.env.github` 中的 Remote 配置，调用 `https://fitflow-ai-tgazjqiieu.cn-beijing.fcapp.run`。前端配置仅包含公开地址，不包含 Qwen API Key。GitHub `/fitflow/` 和 Cloudflare `/` 构建方式保持原样。

验证命令：`npm run typecheck`、`npm run typecheck:api`、`npm run test:recognition`、`npm run build`、`npm run build:github`。

当前 AI 直接营养快照流程、73 项接口检查和浏览器回归结果见 [AI 食物识别简化验收](docs/ai-food-simplification-acceptance.md)。早期 [Phase 6B-1 报告](docs/phase6b1-acceptance.md) 中的 Food 匹配流程已被本次简化替代。本地 API 需要重启才会使用新 Prompt 和七字段响应校验。

Phase 6B-2A 的生产编译、代码包结构、FC 环境变量和本地验收见 [Server 启动说明](docs/phase6b2a-server.md)。
