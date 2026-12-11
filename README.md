# idoris-passport

iDoris 的统一登录服务（Passport）。纯 [Better Auth](https://www.better-auth.com/) 实现，运行在 Cloudflare Workers + D1 上，对外提供标准 OIDC/OAuth2 授权码流程（PKCE S256），目前内置的登录方式是邮箱验证码（email OTP）。

不包含任何 4Seas 专有逻辑：没有问答门槛、没有旧 /v1/connect 协议、没有积分签到、没有 passkey。

## 功能概览

- 邮箱验证码登录：6 位数字码，10 分钟有效，5 次尝试机会，验证码以哈希形式存库，通过 Resend HTTP API 发送。
- OIDC Provider：`authorization_code` + `refresh_token` 授权码流程，强制 PKCE S256，id_token 用 EdDSA（Ed25519）签名，公钥通过 `/api/auth/jwks` 发布，发现文档在 `/.well-known/openid-configuration`。
- 登录页 `/sign-in`、同意页 `/consent`：中英双语，无外部资源。同意后跳回授权请求里签名过的 redirect_uri；跳转目标只有三类：本源站的 `/consent`、`/sign-in`；原生 App 的自定义 scheme 回调（如 `dev.pilothouse.passport:/callback`）；网页回调（如 `https://town.aastar.io/auth/callback`）。后两类去掉 query / hash 后必须与本次已签名授权请求的 redirect_uri 完全一致才会跳转，其余 http(s) 地址一律拒绝；`javascript:` / `data:` / `blob:` / `file:` 一律拒绝。页面带 CSP（含 `frame-ancestors 'none'`）和 `X-Frame-Options: DENY`。
- 第一方客户端登记：Pilothouse macOS（native）与 Community Town 网页（web）两个客户端以代码声明的客户端表登记（见下），会话用户无法通过 `/oauth2/create-client` 等接口登记、修改、删除、轮换或列出任何 OAuth 客户端（官方 `clientPrivileges` 全部拒绝）；provider 只提供 `openid`、`offline_access` 两个 scope，申请 `email` / `profile` 会在 authorize 端点以 `invalid_scope` 拒绝。
- 发信失败会让发码接口返回错误，不会回成功；日志只输出 warn 及以上，不记录验证码、令牌、cookie。

## 配置项

| 环境变量 | 说明 |
| --- | --- |
| `BETTER_AUTH_URL` | 服务根地址，如 `https://passport.idoris.ai` |
| `BETTER_AUTH_SECRET` | 签名密钥，至少 32 个随机字符；不足 32 字符会在启动时报错 |
| `MAIL_FROM` | 发信发件人 |
| `RESEND_API_KEY` | Resend API key；缺失时发码接口直接失败 |
| `RESEND_API_URL` | 仅本地测试：指向 loopback 收信服务 |
| `ENVIRONMENT` | `local` 时放宽限流；生产保持 3 次/60 秒 |
| `PILOTHOUSE_REDIRECT_URI` | Pilothouse 原生回调地址，默认 `dev.pilothouse.passport:/callback`；只接受「反向域名 scheme + `:/callback`」的无 host 格式（如本地预览构建用 `dev.pilothouse.preview:/callback`），非法值启动时报错 |
| `COMMUNITY_TOWN_REDIRECT_URIS` | Community Town 网页回调，逗号分隔可多个，默认 `https://town.aastar.io/auth/callback`；每项必须是 `https://<host>/auth/callback`（仅 `127.0.0.1` / `localhost` 允许 `http:`，供本地开发），不得带用户名密码、query、hash（末尾单独的 `?`、`#` 也不行），且须与规范化形式一致，非法值启动时报错。回环 `http:` 回调只在 `ENVIRONMENT=local` 时可用，其他环境（含未设置）里配置了也会在授权时被拒 |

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

`pnpm test` 分两个阶段跑：`ENVIRONMENT=local` 下跑 `test/e2e.test.ts`（完整流程 + 否定用例），再以 `ENVIRONMENT=production` 跑 `test/rate-limit.test.ts`（发码超限返回 429）。每个用例用独立邮箱并取该邮箱最新一封邮件里的验证码。断言覆盖：JWKS 含 EdDSA 公钥、OIDC 发现文档（含 `scopes_supported` 只有 openid/offline_access）、authorize 跳 /sign-in、发验证码 → 验证 → 首次授权必须出现并提交同意页 → 拿到原生 scheme 回调、PKCE 换 token、JWKS 验签 id_token（alg/iss/aud/nonce/sub）、refresh_token 换新 id_token、缺 code_challenge 的 authorize 被拒、授权码二次使用被拒、refresh 轮换后旧 token 失效且重放使整组作废、authorize 上未登记的 redirect_uri 不进入登录页、申请 email/profile scope 被 `invalid_scope` 拒绝、已登录会话调用 create/list/update/delete-client 均 401、错误 code_verifier / redirect_uri / 未登记 client_id 被拒、同邮箱 sub 稳定、不同邮箱 sub 不同、生产配置下发码超限 429。

## 部署

1. 建 D1 数据库：`pnpm wrangler d1 create idoris-passport`，把返回的 UUID 填进 `wrangler.jsonc` 的 `d1_databases[0].database_id`（当前是全 0 占位；`pnpm deploy` 会在占位未替换时拒绝执行）。
2. 跑迁移：`pnpm wrangler d1 migrations apply idoris-passport --remote`。
3. 设 secret：`pnpm wrangler secret put BETTER_AUTH_SECRET`（以及 `RESEND_API_KEY`）。
4. 登记客户端：`node scripts/register-client.ts https://passport.idoris.ai`（可重复执行，幂等）。
5. 部署：`pnpm deploy`，然后在 Cloudflare 仪表盘把 `passport.idoris.ai` 路由到这个 Worker（本仓库不配置 routes）。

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

客户端在代码里声明（`src/trusted-clients.ts`），通过 Better Auth oauth-provider 插件官方的 `clientDiscovery` 扩展解析，首次解析时由 Better Auth 自己的数据库 adapter 写入 `oauthClient` 表；`scripts/register-client.ts` 触发一次 authorize 请求即可完成登记并校验 D1 里的行。新增第一方客户端时在同一文件加一条记录即可。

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

## 第一方客户端表与两类客户端

所有第一方客户端登记在 `src/trusted-clients.ts` 的 `FIRST_PARTY_CLIENTS` 表里，每行声明 `clientId`、`name`、`kind`（`native` 或 `web`）和读取各自环境变量的回调地址函数。新增客户端只需加一行。两类都是公开客户端、强制 PKCE S256、需要同意页；`applicationType` 按 `kind` 设置。

| kind | 回调规则 | 例子 |
| --- | --- | --- |
| `native` | 反向域名 scheme + `:/callback`，无 host、无 query / hash / 凭据 | `dev.pilothouse.passport:/callback` |
| `web` | `https://<host>/auth/callback`；仅 `127.0.0.1` / `localhost` 允许 `http:`（本地开发）；无 query / hash / 凭据；须与规范化形式一致 | `https://town.aastar.io/auth/callback` |

回调只属于登记它的客户端：用 pilothouse 的 client_id 配 web 回调（或反过来）会在 authorize 阶段被拒。

## 安全说明

- **客户端登记完全关闭**：动态注册（`POST /oauth2/register`）关闭，且官方 `clientPrivileges` 对 create/update/delete/rotate/list/read 全部拒绝——任何已登录会话都无法登记自己的 OAuth 客户端。唯一存在的客户端是代码声明的第一方客户端（`clientDiscovery` 扩展，存量行以代码定义为准）。
- **scope 收窄**：provider 只签发 `openid`、`offline_access`；id_token 不含 email 等用户属性。
- **自定义 scheme 的平台限制**：`dev.pilothouse.passport` 这类自定义 scheme 可以被另一只 macOS App 声明。PKCE S256 能挡住「截走别人发起的授权码」，挡不住「恶意 App 自己发起授权、用户在真登录页上同意、回调落回这只 App」——这是公开客户端 + 自定义 scheme 的平台限制，不是实现漏洞。
- **jwt 插件的 `/api/auth/token`**：该端点会签发一把与 id_token 同源（同一 JWKS 私钥）的 JWT，但它的 `aud` 是 issuer 自己、载荷是用户记录，不是 OAuth id_token。Pilothouse 必须核对 `aud === pilothouse-macos`，不能只认 issuer 和签名。
- **密钥**：`BETTER_AUTH_SECRET` 至少 32 个随机字符，短密钥启动即报错；日志只输出 warn 及以上，不记录验证码、令牌、cookie。

## 目录结构

```
src/auth.ts               Better Auth 配置（jwt / oauthProvider / emailOTP 插件）
src/index.ts              Worker 入口：/sign-in、/consent、well-known、/api/auth 转发
src/pages.ts              登录页 / 同意页（中英双语、内联、CSP nonce）
src/trusted-clients.ts    第一方客户端的代码声明（clientDiscovery 扩展）
src/email/resend.ts       Resend HTTP API 发信（支持 RESEND_API_URL 本地截获）
migrations/               Better Auth 官方迁移 API 生成的建表 SQL
scripts/generate-migrations.ts   重新生成 migrations
scripts/register-client.ts       登记/校验 pilothouse-macos 与 community-town-web 客户端
scripts/run-tests.mjs            e2e 测试编排（wrangler dev + 本地 D1 + 邮件截获）
scripts/check-deploy.mjs         deploy 前检查 database_id 不是占位
test/e2e.test.ts                 端到端测试
```
