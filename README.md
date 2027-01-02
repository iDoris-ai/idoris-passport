# idoris-passport

iDoris 的统一登录服务（Passport）。纯 [Better Auth](https://www.better-auth.com/) 实现，运行在 Cloudflare Workers + D1 上，对外提供标准 OIDC/OAuth2 授权码流程（PKCE S256），目前内置的登录方式是邮箱验证码（email OTP）。

不包含任何 4Seas 专有逻辑：没有问答门槛、没有旧 /v1/connect 协议、没有积分签到。默认关闭 AirAccount Passkey 登录。

## 功能概览

- 邮箱验证码登录：6 位数字码，10 分钟有效，5 次尝试机会，验证码以哈希形式存库，通过 Resend HTTP API 发送。
- OIDC Provider：`authorization_code` + `refresh_token` 授权码流程，强制 PKCE S256，id_token 用 EdDSA（Ed25519）签名，公钥通过 `/api/auth/jwks` 发布，发现文档在 `/.well-known/openid-configuration`。
- 登录页 `/sign-in`、同意页 `/consent`：中英双语，无外部资源。同意后跳回授权请求里签名过的 redirect_uri；跳转目标只有三类：本源站的 `/consent`、`/sign-in`；原生 App 的自定义 scheme 回调（如 `dev.pilothouse.passport:/callback`）；网页回调（如 `https://town.aastar.io/auth/callback`）。后两类去掉 query / hash 后必须与本次已签名授权请求的 redirect_uri 完全一致才会跳转，其余 http(s) 地址一律拒绝；`javascript:` / `data:` / `blob:` / `file:` 一律拒绝。页面带 CSP（含 `frame-ancestors 'none'`）和 `X-Frame-Options: DENY`。
- 第一方客户端登记：Pilothouse macOS（native）、Community Town 网页（web）与 Pilothouse Cloud 管理网页（web）以代码声明的客户端表登记（见下），会话用户无法通过 `/oauth2/create-client` 等接口登记、修改、删除、轮换或列出任何 OAuth 客户端（官方 `clientPrivileges` 全部拒绝）；provider 提供 `openid`、`offline_access`、`email` 三个 scope（开启 AirAccount 时再加 `wallet`）。`profile` 不在其中。某个客户端没有登记的 scope，authorize 端点以 `invalid_scope` 拒绝：因此只有 `nextstop-web`、`eduai-web` 和 `pilothouse-cloud-console` 能申请 `email`，`pilothouse-macos`、`community-town-web`、`airaccount-demo-web` 申请 `email` 仍会被拒。
- 发信失败会让发码接口返回错误，不会回成功；日志只输出 warn 及以上，不记录验证码、令牌、cookie。
- **AirAccount Passkey 登录（开关式）**：仅当 `AIRACCOUNT=on` 时启用。启用后登录页多一个「用 AirAccount 登录」按钮（WebAuthn discoverable credential，`rpId` 默认为 `aastar.io`），另有 `/airaccount` 页面用于查看/绑定 Passkey（绑定需要已登录且会话足够新鲜）；OIDC 的 scope 多出 `wallet`（携带链上地址 claim，目前插件第一阶段 address 为空，不会出 claim）；第一方客户端多一个 `airaccount-demo-web`。开关为其他任何值（含未设置）时，插件不注册、页面无按钮、`/airaccount` 404、`wallet` scope 以 `invalid_scope` 拒绝，认证行为和接口与 main 一致（migration 0001 会建一张开关关闭时不读写的表）。实现依赖插件包 `@aastar/better-auth-airaccount`。

> 依赖说明：AirAccount 插件来自 npm 包 [`@aastar/better-auth-airaccount`](https://github.com/AAStarCommunity/better-auth-airaccount)（锁定 `0.1.0-alpha.1`；peer `@better-auth/core@1.7.29` 与本仓库 better-auth 1.7.29 对齐）。

## 配置项

| 环境变量 | 说明 |
| --- | --- |
| `BETTER_AUTH_URL` | 服务根地址，如 `https://passport.idoris.ai`。开启 AirAccount 且 `ENVIRONMENT` 非 `local` 时，必须使用 HTTPS 且主机必须是 `aastar.io` 的子域 |
| `BETTER_AUTH_SECRET` | 签名密钥，至少 32 个随机字符；不足 32 字符会在启动时报错 |
| `MAIL_FROM` | 发信发件人 |
| `RESEND_API_KEY` | Resend API key；缺失时发码接口直接失败 |
| `RESEND_API_URL` | 仅本地测试：指向 loopback 收信服务 |
| `ENVIRONMENT` | `local` 时放宽验证码限流；生产按 `src/rate-limit.ts` 执行：同一 IP 每分钟可发送、校验验证码各 200 次（每小时最多发 1000 封），同一邮箱每分钟最多 3 封、每小时最多 10 封 |
| `PILOTHOUSE_REDIRECT_URI` | Pilothouse 原生回调地址，默认 `dev.pilothouse.passport:/callback`；只接受「反向域名 scheme + `:/callback`」的无 host 格式（如本地预览构建用 `dev.pilothouse.preview:/callback`），非法值启动时报错 |
| `COMMUNITY_TOWN_REDIRECT_URIS` | Community Town 网页回调，逗号分隔可多个，默认 `https://town.aastar.io/auth/callback`；每项必须是 `https://<host>/auth/callback`（仅 `127.0.0.1` / `localhost` 允许 `http:`，供本地开发），不得带用户名密码、query、hash（末尾单独的 `?`、`#` 也不行），且须与规范化形式一致，非法值启动时报错。回环 `http:` 回调只在 `ENVIRONMENT=local` 时可用，其他环境（含未设置）里配置了也会在授权时被拒 |
| `PILOTHOUSE_CLOUD_CONSOLE_REDIRECT_URIS` | Pilothouse Cloud 管理网页的授权码回调，规则与 `COMMUNITY_TOWN_REDIRECT_URIS` 相同，默认 `https://cloud-console.idoris.ai/auth/callback` 和会员中心 `https://my.idoris.ai/auth/callback`（两个 Pilothouse 网站共用这个网页客户端）。登出跳回地址不走这个变量，固定为 `https://cloud-console.idoris.ai/` 和 `https://my.idoris.ai/` |
| `CONNECT_GOOGLE_CLIENT_ID` / `CONNECT_GOOGLE_CLIENT_SECRET` | 连接器授权中转用的 Google web 客户端（secret 用 Worker secret）。两个都不设即关闭（默认），见「连接器授权中转」 |
| `AIRACCOUNT` | 仅当值恰好为 `on` 时启用 AirAccount Passkey 登录；其他任何值（含未设置）行为与开关前一致 |
| `ADMIN_EMAILS` | 社区审核管理员，逗号分隔，邮箱须已验证，匹配时忽略大小写。仅用 Worker secret 保存，部署检查禁止写入任何 `vars` 块。未配置时仍接收申请，管理员页面返回 404，日志会提示通知未发送 |
| `PASSKEY_SIGN_IN` | 仅当值恰好为 `on` 时启用指纹 / Face ID 登录（见下）。不能与 `AIRACCOUNT=on` 同时使用，否则拒绝启动 |
| `AIRACCOUNT_RP_ID` | AirAccount 的 WebAuthn rpId，默认 `aastar.io`（仅 `ENVIRONMENT=local` 可覆盖）；本地测试用 `localhost` |
| `AIRACCOUNT_KMS_URL` | KMS 地址，默认 `https://kms.aastar.io`。非 `local` 环境必须使用 HTTPS，不能带用户名、密码、query 或 fragment。本地测试指向 loopback 假 KMS |
| `AIRACCOUNT_KMS_API_KEY` | 可选，作为 `x-api-key` 发给 KMS（生产环境属 secret，用 `wrangler secret put`，不要写进 vars） |
| `AIRACCOUNT_DEMO_REDIRECT_URIS` | `airaccount-demo-web` 客户端的网页回调，规则同 `COMMUNITY_TOWN_REDIRECT_URIS`，但路径可以是 `/auth/callback`（自己处理授权码的站）或 `/api/auth/callback/airaccount`（用 Better Auth `genericOAuth` 接入的站），默认 `https://demo.aastar.io/api/auth/callback/airaccount`；只在 `AIRACCOUNT=on` 时读取 |

## 指纹 / Face ID 登录（`PASSKEY_SIGN_IN`）

只给 `passport.idoris.ai` 增加 Passkey 登录：登录页最上方的指纹按钮、刚登录后的绑定提示页 `/passkey-setup`、管理页 `/passkeys`，以及绑定和删除后的通知邮件。Passkey 的 rpId 是 `aastar.io`，但不调用 KMS、不建钱包，也不新增 scope 或 claim。默认关闭，关闭时页面和接口与原来一致。

| `AIRACCOUNT` | `PASSKEY_SIGN_IN` | 行为 |
| --- | --- | --- |
| 关 | 关 | 只有邮箱验证码和已配置的 Google / GitHub |
| 关 | 开 | 只增加指纹登录、绑定页和管理页 |
| 开 | 关 | `passport.aastar.io` 的现有行为 |
| 开 | 开 | 拒绝启动，部署预检报错 |

**前提**：`https://aastar.io/.well-known/webauthn` 必须直接（无跳转）返回 200、`Content-Type: application/json`，内容为 `{ "origins": ["https://passport.idoris.ai"] }`。这个文件失效时，指纹登录和绑定都会失败，用户只能用其他方式登录。

**启用顺序**：

1. 导出线上数据库备份，再执行迁移。`0003_passkey_login_only.sql` 会重建 `airAccountPasskey` 表，让 `kmsEndpoint` 和 `kmsKeyId` 可空。
2. 开关保持关闭，部署代码。
3. 确认上面的授权文件已上线且内容正确。
4. 在 `wrangler.jsonc` 顶层 `vars` 加 `"PASSKEY_SIGN_IN": "on"`，重新部署并用真机验收。`env.aastar` 不能设置这一项。

**回退**：删掉这个变量并重新部署。已绑定的 Passkey 留在数据库里，再次打开后仍可使用。

## 连接器授权中转（`/connect/*`）

桌面 App 经 Passport 完成 Google 授权（目前只有 `gmail`，scope `gmail.readonly`）。Google 客户端密钥只在 Passport；Passport 不保存、不缓存、不记录任何用户令牌，邮件内容也不经过它。不要求登录 Passport。

**默认关闭**：两个变量都没设时 `/connect/*` 返回 404。只设一个、或与登录用的 `GOOGLE_CLIENT_ID` 属于同一个 Google 项目（ID 开头的项目编号相同）时返回 503，登录不受影响。项目必须分开：Google 登录带 `include_granted_scopes=true`，同一项目下的授权会合并，登录令牌可能带上读邮件权限并存进 `account` 表。

| 接口 | 说明 |
| --- | --- |
| `GET /connect/start` | 参数 `connector`、`redirect_uri`（只接受 `http://127.0.0.1:<1024–65535>`，无路径）、`state`（1–256 字符）、`code_challenge`、`code_challenge_method=S256`。合法时 302 到 Google，否则 400 页面、不跳转 |
| `GET /connect/callback` | Google 回调。成功时 302 到 `redirect_uri/?code=<票据>&state=…`，拒绝时 `error=access_denied`，其他错误 `error=server_error`。必须与发起时是同一个浏览器，10 分钟内完成 |
| `POST /connect/token` | 表单。`grant_type=authorization_code`：`connector`、`code`（票据，5 分钟有效）、`code_verifier`、`redirect_uri`；`grant_type=refresh_token`：`connector`、`refresh_token`。成功只返回 `access_token`、`expires_in`、`scope`、`token_type`、`refresh_token` |

令牌接口的错误：`invalid_grant`（400，需要重新连接）、`invalid_request` / `invalid_target`（400）、`slow_down`（429）、`temporarily_unavailable`（502；配置错误时 503）。只有 `invalid_grant` 表示授权失效。按 IP 限流：`start`、`callback` 每分钟各 200 次，`token` 每分钟 600 次。

**启用**：

1. 另建一个 Google 项目，创建 web 应用类型的 OAuth 客户端，回调填 `<BETTER_AUTH_URL>/connect/callback`。
2. `CONNECT_GOOGLE_CLIENT_ID` 写进 `vars` 或用 secret；`CONNECT_GOOGLE_CLIENT_SECRET` 只能用 `pnpm wrangler secret put`。
3. 部署后打开 `/connect/start`（不带参数）：400 表示已启用，404 表示未启用，503 表示配置错误。部署预检读不到 Worker secret，以这一步为准。

Workers Logs 里所有请求网址都不带查询参数（`wrangler.jsonc` 的 `observability.redact_query_string`），因为回调网址里有 Google 的授权码。

`state` 和票据的加密密钥从 `BETTER_AUTH_SECRET` 派生，轮换它会让进行中的连接失败，已发给 App 的 refresh token 不受影响。

## 社区申请和审核

在已应用 `0002_community_application.sql` 且 `AIRACCOUNT=on` 的部署上，申请人从 `/apply` 用已验证邮箱登录，提交社区信息、官网和 1–5 个回调地址。每人最多同时有 3 条待审申请，滚动 24 小时内最多提交 5 次，全站待审上限 200 条。开通中的申请也计入个人和全站待审限额。待审超过 30 天的申请标为已过期，只从全站限额中扣除，仍可审核。申请人可查看最近 20 条申请，撤回自己的待审申请，或查看拒绝理由和集成链接。

管理员从 `/sign-in?next=/admin/communities` 登录并审核。页面按提交时间显示最早的 100 条待审或开通中申请和最近 50 条其他申请。开通中断超过 2 分钟后，刷新页面即可用原 client_id 重试开通。通过后，Passport 签发使用 PKCE 和授权码的公开 Web 客户端，权限为 `openid wallet`，需要用户同意。邮件包含 client_id、回调和使用首个获批回调的集成链接。关闭 AIRACCOUNT 后，社区客户端无法授权或换取令牌。停用客户端后保留审核记录，并从首页移除。通知失败会记录错误，已保存的决定仍然生效。

`src/community-applications.ts` 导出 `listedSites(env, language = "en")`，语言可选 `"zh"` 或 `"en"`。返回的 `{ name, url, description, demo? }[]` 以 Cos72 演示站开头，其后是最近通过且同意公开展示的最多 50 个启用站点。

## 本地开发

```bash
pnpm install
cp .dev.vars.example .dev.vars   # 填入 BETTER_AUTH_SECRET、RESEND_API_KEY；本地测试可配 RESEND_API_URL 指向本地收信服务
pnpm db:migrate:local             # 应用 migrations 到本地 D1
pnpm dev                          # 启动 wrangler dev（默认 127.0.0.1:8787）
```

`.dev.vars` 已被 `.gitignore` 忽略，不要提交。

## 测试

```bash
pnpm test        # 端到端测试：自动起 wrangler dev + 本地 D1 + 本地邮件截获服务，跑完整 OIDC 流程
pnpm typecheck   # tsc --noEmit
```

`pnpm test` 分四个阶段跑：`ENVIRONMENT=local` 下跑 `test/e2e.test.ts`（完整流程 + 否定用例，含 AIRACCOUNT 关闭时 `/airaccount` 404、airaccount 端点 404、`wallet` scope 被 `invalid_scope` 拒），再以 `ENVIRONMENT=production` 跑 `test/rate-limit.test.ts`（发码超限返回 429），最后以 `AIRACCOUNT=on`、`AIRACCOUNT_RP_ID=localhost`、`BETTER_AUTH_URL=http://localhost:<端口>` 加一个 loopback 假 KMS 跑 `test/airaccount.test.ts`（软件认证器走 HTTP 层 WebAuthn）。每个用例用独立邮箱并取该邮箱最新一封邮件里的验证码。断言覆盖：JWKS 含 EdDSA 公钥、OIDC 发现文档（含 `scopes_supported` 为 openid/offline_access/email；开关开时再含 wallet）、authorize 跳 /sign-in、发验证码 → 验证 → 首次授权必须出现并提交同意页 → 拿到原生 scheme 回调、PKCE 换 token、JWKS 验签 id_token（alg/iss/aud/nonce/sub）、refresh_token 换新 id_token、缺 code_challenge 的 authorize 被拒、授权码二次使用被拒、refresh 轮换后旧 token 失效且重放使整组作废、authorize 上未登记的 redirect_uri 不进入登录页、未登记 `email` 的客户端单独申请 `email`、以及任何客户端申请 `profile` 被 `invalid_scope` 拒绝、`pilothouse-macos` / `community-town-web` / 只申请 `openid` 的 `pilothouse-cloud-console` 即使带 `claims` 请求 email 时 UserInfo 与 id_token 都不含 `email` 或 `email_verified`、`pilothouse-cloud-console` 以 `openid email` 换到的 id_token 与 UserInfo 含 `email` 与 `email_verified` 且无 refresh_token、已登录会话调用 create/list/update/delete-client 均 401、错误 code_verifier / redirect_uri / 未登记 client_id 被拒、同邮箱 sub 稳定、不同邮箱 sub 不同、生产配置下发码超限 429；AirAccount 阶段覆盖：发现文档含 wallet、邮箱 OTP 登录后 register/options + register/verify 绑定成功且 /airaccount/status 可见、退出后仅用 Passkey 走完整 OIDC（authorize → sign-in/options → sign-in/verify 带 oauth_query → 同意 → 回调 code → 换 token → EdDSA 验签；插件第一阶段 address 为空，断言 id_token 不含 wallet_address/chain_id）、错误 origin 断言 401、未登录调 register/options 401。另用本地 D1 写入模拟地址，核验仅申请 `openid`、同意 `openid wallet` 和解绑后 `id_token` 与 UserInfo 的钱包字段。

第四阶段测 `PASSKEY_SIGN_IN=on`：`test/passkey-unit.test.ts` 在进程内用生产配置运行 Worker（开关组合、限流、Google / GitHub、授权过期、发信失败、迁移 0003），`test/passkey.test.ts` 在 `wrangler dev` 上跑完整 OIDC 流程，并确认假 KMS 没有收到请求。端口可用 `TEST_PORT`、`TEST_PORT_PROD`、`TEST_PORT_AIR`、`TEST_PORT_PASSKEY` 指定。

## 部署

首次部署顶层 iDoris 服务前，请确保 `CLOUDFLARE_ENV` 未设置或为空。若非空，`pnpm deploy` 会拒绝执行。

1. 创建 D1 数据库 `pnpm wrangler d1 create idoris-passport`，将 UUID 填入 `wrangler.jsonc` 顶层 `DB` 绑定的 `database_id`。已有数据库可跳过此步。
2. 执行迁移 `pnpm wrangler d1 migrations apply idoris-passport --remote`。
3. 分别执行 `pnpm wrangler secret put BETTER_AUTH_SECRET` 和 `pnpm wrangler secret put RESEND_API_KEY`。
4. 运行 `pnpm deploy`，确认配置中声明的自定义域名 `passport.idoris.ai` 已生效。
5. 运行 `node scripts/register-client.ts https://passport.idoris.ai` 登记并核验客户端。

## passport.aastar.io（AAStar 部署）

`wrangler.jsonc` 的 `env.aastar` 使用独立 Worker 和 D1。预检要求 Worker 名为 `aastar-passport`、`BETTER_AUTH_URL=https://passport.aastar.io`、`AIRACCOUNT=on`，且两个环境的 `DB` 绑定使用不同的非零 UUID。若设置了非空的 `CLOUDFLARE_ENV`，其值必须为 `aastar`。

1. 运行 `pnpm wrangler d1 create aastar-passport --env aastar`，把新 UUID 填入 `env.aastar.d1_databases[0].database_id`，替换全零占位。执行 `node scripts/check-deploy.mjs --env aastar` 核对配置。
2. 运行 `pnpm wrangler d1 migrations apply aastar-passport --env aastar --remote`，包括创建 `airAccountPasskey` 表的 `0001_airaccount.sql`。
3. 分别执行 `pnpm wrangler secret put BETTER_AUTH_SECRET --env aastar` 和 `pnpm wrangler secret put RESEND_API_KEY --env aastar`。若 KMS 需要 API key，执行 `pnpm wrangler secret put AIRACCOUNT_KMS_API_KEY --env aastar`。把该密钥写入任何 `vars` 都会导致预检失败。
4. 确认 KMS 可达、Resend 已验证发信域名，并将 `env.aastar.vars.MAIL_FROM` 改为确认后的地址。运行 `pnpm deploy:aastar`，确认 `env.aastar.routes` 声明的自定义域名 `passport.aastar.io` 已生效。
5. 运行 `AIRACCOUNT=on node scripts/register-client.ts https://passport.aastar.io` 登记并核验七个客户端。脚本按各自声明的 scope 发起授权，`airaccount-demo-web` 使用 `openid wallet`，`pilothouse-cloud-console` 使用 `openid email`。若部署覆盖了默认回调，请给脚本传入相同的回调环境变量。

**远端核验**通过目标服务的授权端点确认每个客户端都能跳转到同源 `/sign-in`，不查询 D1。**本地核验**在 `pnpm dev` 启动后运行 `node scripts/register-client.ts`（本地开启 AirAccount 时也需传入 `AIRACCOUNT=on`）。仅当服务地址是回环地址时，脚本才会额外查询本地 `idoris-passport` 的 `oauthClient` 表。

**钱包字段**仅在用户同意 `wallet` scope 后才可能出现在 `id_token` 和 UserInfo 中。`airAccountWalletClaims` 按数据库返回顺序取第一条仍有关联 `account` 且地址非空的 Passkey，返回其 `wallet_address` 和 `chain_id`。没有符合条件的记录时省略这两个字段。当前没有固定排序，第二阶段需要明确多钱包场景的主钱包选择规则。

AirAccount 相关的页面取舍：登录成功后的「绑定 AirAccount」提示只做在 `/airaccount` 页面本身（绑定入口 + 状态查看），没有在邮箱验证码登录成功后弹跳转提示——避免让登录成功路径的跳转逻辑复杂化；用户可从 `/airaccount` 自行进入。

## Pilothouse（macOS 客户端）怎么接入

Pilothouse 是第一方公开客户端（public client），参数写死：

| 参数 | 值 |
| --- | --- |
| client_id | `pilothouse-macos` |
| redirect_uri | `dev.pilothouse.passport:/callback`（可用 `PILOTHOUSE_REDIRECT_URI` 改，如预览构建的 `dev.pilothouse.preview:/callback`） |
| token_endpoint_auth_method | `none`（无 secret） |
| PKCE | 强制 S256 |
| grant types | `authorization_code`、`refresh_token` |
| scope | `openid offline_access` |
| 同意页 | 需要（`/consent`） |

客户端在代码里声明（`src/trusted-clients.ts`），通过 Better Auth oauth-provider 插件官方的 `clientDiscovery` 扩展解析，首次解析时由 Better Auth 自己的数据库 adapter 写入 `oauthClient` 表；`scripts/register-client.ts` 触发 authorize 请求完成登记，连接本地服务时额外核验 D1 记录。新增第一方客户端时在同一文件加一条记录即可。

接入流程：

```
GET /api/auth/oauth2/authorize?response_type=code&client_id=pilothouse-macos
  &redirect_uri=dev.pilothouse.passport:/callback&scope=openid offline_access
  &state=...&nonce=...&code_challenge=...&code_challenge_method=S256
→ 302 /sign-in（带签名的 oauth_query）
→ 邮箱验证码登录 → /consent 同意
→ dev.pilothouse.passport:/callback?code=...&state=...
→ POST /api/auth/oauth2/token（code + code_verifier + client_id，无 secret）换 id_token + refresh_token
→ POST /api/auth/oauth2/token grant_type=refresh_token 换新 id_token
```

发现文档：`https://passport.idoris.ai/.well-known/openid-configuration`；公钥：`https://passport.idoris.ai/api/auth/jwks`。

## Community Town（网页）怎么接入

Community Town 是第二个第一方公开客户端（`kind: web`，浏览器里的网页应用，无法保密 secret，所以靠 PKCE）：

| 参数 | 值 |
| --- | --- |
| client_id | `community-town-web` |
| redirect_uri | `https://town.aastar.io/auth/callback`（可用 `COMMUNITY_TOWN_REDIRECT_URIS` 配多个；本地开发可加 `http://127.0.0.1:<端口>/auth/callback`） |
| 授权端点 | `https://passport.idoris.ai/api/auth/oauth2/authorize` |
| 令牌端点 | `https://passport.idoris.ai/api/auth/oauth2/token` |
| token_endpoint_auth_method | `none`（无 secret） |
| PKCE | 强制 S256 |
| grant types | `authorization_code`、`refresh_token` |
| scope | `openid offline_access` |
| 同意页 | 需要（`/consent`） |

流程与 Pilothouse 相同，只是最后跳回 https 回调：`.../auth/callback?code=...&state=...`。**由 Community Town 的服务端（它的 Worker）** 用 `code` + `code_verifier` + `client_id`（无 secret）向令牌端点 POST 换 id_token 与 refresh_token；令牌端点没有 CORS，浏览器里的脚本不能直接换（表单 POST 会用掉授权码却读不到回复）。id_token 的 `aud` 是 `community-town-web`，服务端必须核对。

## Pilothouse Cloud（管理网页）怎么接入

Pilothouse Cloud 管理网页是第一方公开客户端（`kind: web`），写法与 Community Town 相同：无 secret、强制 PKCE S256、需要同意页。它登记 `openid` 和标准 OIDC `email`。`profile` 仍然不是 provider scope（authorize 返回 `invalid_scope`）。它不登记 `offline_access`，令牌响应因此没有 refresh_token。oauth-provider 把登记了 `authorization_code` 的客户端也视为允许 `refresh_token` 这个 grant；不签发 refresh token 靠的是 scope 里没有 `offline_access`。

申请 `openid email` 时，id_token 和 UserInfo 都带 `email`（用户邮箱）和 `email_verified`。oauth-provider 1.7.29 只在 UserInfo 里按 `STANDARD_CLAIMS` 解析这两个 claim（`email` ← `user.email`，`email_verified` ← `user.emailVerified ?? false`），id_token 默认用 `ID_TOKEN_SCOPE_CLAIM_GUARDS` 把它们置空。这里用官方的 `customIdTokenClaims`，在授予了 `email` scope 时按同一规则写入。邮箱验证码登录会把新用户的 `emailVerified` 存成 `true`，所以走这条登录路径时 `email_verified` 为 `true`。只申请 `openid` 时这两个 claim 不出现。

`email` 留在 provider 的 `scopes` 里时，插件会把 `email` 和 `email_verified` 算进默认的 `claims_supported`，而 `claims.userinfo` 只对照这份全局列表、不对照客户端登记的 scope。因此这里用官方的 `advertisedMetadata.claims_supported` 显式列出结构 claim（`sub`、`iss`、`aud`、`exp`、`iat`、`sid`、`scope`、`azp`），不含那两个名字。插件的 `getSupportedClaims` 优先用这份列表，同时用于发现文档和丢掉未列出的 `claims.userinfo` 名字。没被授予 `email` scope 的客户端，即使 authorize 带 `claims={"userinfo":{"email":null,"email_verified":null}}`，id_token 和 UserInfo 也不会出现这两个字段。授予了 `email` 的请求仍走 scope 分支，不受这份列表影响。直接传插件的 `claims` 选项不起作用：初始化时会按 scope 重算并覆盖它。

| 参数 | 值 |
| --- | --- |
| client_id | `pilothouse-cloud-console` |
| redirect_uri | `https://cloud-console.idoris.ai/auth/callback`、`https://my.idoris.ai/auth/callback`（会员中心共用本客户端；可用 `PILOTHOUSE_CLOUD_CONSOLE_REDIRECT_URIS` 配多个，校验与 Community Town 相同） |
| 授权端点 | `https://passport.idoris.ai/api/auth/oauth2/authorize` |
| 令牌端点 | `https://passport.idoris.ai/api/auth/oauth2/token` |
| token_endpoint_auth_method | `none`（无 secret） |
| PKCE | 强制 S256 |
| grant types | `authorization_code` |
| scope | `openid email` |
| 同意页 | 需要（`/consent`） |
| post_logout_redirect_uri | `https://cloud-console.idoris.ai/`、`https://my.idoris.ai/`（官方字段 `postLogoutRedirectUris`；`enableEndSession: true`，否则 end-session 拒绝该客户端） |

换票与 Community Town 相同，只是请求的 scope 是 `openid` 或 `openid email`，响应里有 id_token、没有 refresh_token。id_token 的 `aud` 是 `pilothouse-cloud-console`。因为 `enableEndSession` 为真，这份 id_token 带 `sid`。scope 含 `email` 时另有 `email` 与 `email_verified`。

登出是 OIDC RP-Initiated Logout，端点 `GET` 或 `POST /api/auth/oauth2/end-session`（POST 可用 `application/x-www-form-urlencoded`）。参数都可选：

| 参数 | 作用 |
| --- | --- |
| `id_token_hint` | 本客户端签出的 id_token。可验证、且 `sid` 等于当前浏览器会话时，直接结束该会话 |
| `client_id` | 没有 hint、或 hint 解不出客户端时用来找到本客户端 |
| `post_logout_redirect_uri` | 必须与登记值逐字相同，否则不跳转 |
| `state` | 跳转时附加到该 URI 的 query |

不带可用的 `id_token_hint` 时不会立刻登出。浏览器导航会先看到确认页，再 `POST /api/auth/oauth2/end-session/confirm`（表单字段 `action=confirm`）才结束会话；确认后若 URI 已登记则跳到 `https://cloud-console.idoris.ai/`。没有浏览器会话的导航同样先出确认页，确认后按已登记 URI 跳转。非浏览器请求在没有可用 hint 时返回 400，不登出。hint 无效、或 hint 的 `sid` 不是当前浏览器会话时，浏览器同样先要确认，而不是直接跳走。

## 第一方客户端表与两类客户端

所有第一方客户端登记在 `src/trusted-clients.ts` 的 `FIRST_PARTY_CLIENTS` 表里，每行声明 `clientId`、`name`、`kind`（`native` 或 `web`）和读取各自环境变量的回调地址函数。新增客户端只需加一行。两类都是公开客户端、强制 PKCE S256、需要同意页；`applicationType` 按 `kind` 设置。

| kind | 回调规则 | 例子 |
| --- | --- | --- |
| `native` | 反向域名 scheme + `:/callback`，无 host、无 query / hash / 凭据 | `dev.pilothouse.passport:/callback` |
| `web` | `https://<host>/auth/callback`；仅 `127.0.0.1` / `localhost` 允许 `http:`（本地开发）；无 query / hash / 凭据；须与规范化形式一致 | `https://town.aastar.io/auth/callback` |

回调只属于登记它的客户端：用 pilothouse 的 client_id 配 web 回调（或反过来）会在 authorize 阶段被拒。

## 安全说明

- **客户端登记**。动态注册（`POST /oauth2/register`）关闭，官方 `clientPrivileges` 对 create/update/delete/rotate/list/read 全部拒绝。第一方客户端由代码声明，社区客户端由管理员审核通过后使用 Better Auth adapter 开通。
- **权限范围**。provider 签发 `openid`、`offline_access`、`email`。只有登记了 `email` 的 `nextstop-web`、`eduai-web`、`idoris-subsites-web`、`life-mentor-web`、`life-mentor-macos` 和 `pilothouse-cloud-console` 能申请它，并在 id_token 和 UserInfo 里拿到 `email` 与 `email_verified`。发现文档的 `claims_supported` 不含这两个名字，所以其他客户端不能靠 OIDC `claims` 参数把它们要出来。开启 AirAccount 时，demo 和获批社区客户端可以申请 `openid wallet`。`profile` 不签发。
- **自定义 scheme 的平台限制**：`dev.pilothouse.passport` 这类自定义 scheme 可以被另一只 macOS App 声明。PKCE S256 能挡住「截走别人发起的授权码」，挡不住「恶意 App 自己发起授权、用户在真登录页上同意、回调落回这只 App」——这是公开客户端 + 自定义 scheme 的平台限制，不是实现漏洞。
- **jwt 插件的 `/api/auth/token`**：该端点会签发一把与 id_token 同源（同一 JWKS 私钥）的 JWT，但它的 `aud` 是 issuer 自己、载荷是用户记录，不是 OAuth id_token。Pilothouse 必须核对 `aud === pilothouse-macos`，不能只认 issuer 和签名。
- **密钥**：`BETTER_AUTH_SECRET` 至少 32 个随机字符，短密钥启动即报错；日志只输出 warn 及以上，不记录验证码、令牌、cookie。

## 目录结构

```
src/auth.ts               Better Auth 配置（jwt / oauthProvider / emailOTP 插件）
src/index.ts              Worker 入口：/sign-in、/consent、well-known、/api/auth 转发
src/pages.ts              登录页 / 同意页（中英双语、内联、CSP nonce）
src/passkey.ts            指纹登录绑定提示的出现条件与「已提示」cookie（PASSKEY_SIGN_IN=on）
src/connect.ts            连接器授权中转 /connect/*（不依赖 Better Auth）
src/trusted-clients.ts    第一方客户端的代码声明（clientDiscovery 扩展）
src/communities.ts        社区申请、审核、停用与邮件通知
src/community-applications.ts   申请校验、限额、客户端开通与首页站点
src/community-pages.ts    双语申请和审核页面
src/email/resend.ts       Resend HTTP API 发信（支持 RESEND_API_URL 本地截获）
migrations/               Better Auth 迁移和社区申请表建表 SQL
src/rate-limit.ts                登录各接口的限流（按一个班共用一个 IP 设计）与每个邮箱的发码上限
scripts/generate-migrations.ts   重新生成 migrations
scripts/register-client.ts       按配置登记和核验第一方客户端
scripts/run-tests.mjs            e2e 测试编排（wrangler dev + 本地 D1 + 邮件截获 + loopback 假 KMS）
scripts/check-deploy.mjs         部署前检查环境、D1 UUID、AAStar 配置与密钥存放位置
test/e2e.test.ts                 端到端测试（开关关闭）
test/community-store.test.ts     内存 SQLite 测试，覆盖回滚、邮件失败和公开列表
test/communities.test.ts         社区申请与审核端到端测试（第三阶段）
test/airaccount.test.ts         AirAccount Passkey 端到端测试（开关打开，第三阶段）
test/passkey-unit.test.ts        指纹登录的进程内测试（生产配置，第四阶段）
test/passkey.test.ts             指纹登录端到端测试（第四阶段）
test/passkey-browser.ts          上面两个测试共用的浏览器模拟
test/authenticator.ts            软件 WebAuthn 认证器（来自插件仓库 test/authenticator.ts）
```

NextStop (`nextstop-web`) 使用授权码、PKCE 和 `openid email`。回调为 https://nextstop.im/auth/callback。本地环境仅允许 http://127.0.0.1:8801/auth/callback 。

EDUAI (`eduai-web`) 使用授权码、PKCE 和 `openid email`，不登记 `offline_access`（不签发 refresh_token，12 小时会话由 EDUAI 自己维护）。回调为 https://edu.idoris.ai/auth/callback；本地环境（`ENVIRONMENT=local`）另允许 http://127.0.0.1:3088/auth/callback。支持 RP-Initiated Logout（`enableEndSession: true`），登出跳回 https://edu.idoris.ai/saas/ 。

iDoris 内部子站 (`idoris-subsites-web`) 使用授权码、PKCE 和 `openid email`，三个站共用一个客户端。回调为 https://e.idoris.ai/auth/callback 、https://cloud.idoris.ai/auth/callback 和 https://agent24.idoris.ai/auth/callback 。Passport 不限制谁能登录，由子站自己按 `email_verified` 和邮箱域名放行。

Life Mentor 有网页 (`life-mentor-web`) 和桌面 (`life-mentor-macos`) 两个客户端，都使用授权码、PKCE 和 `openid offline_access email`（可以签发 refresh_token）。网页回调为 https://mentor.idoris.ai/api/auth/callback （由它的 Worker 处理）；本地环境（`ENVIRONMENT=local`）另允许 `http://localhost:3200/api/auth/callback` 和 `http://127.0.0.1:3200/api/auth/callback`。桌面回调为 `ai.idoris.lifementor:/callback`。
