# 方案：在 passport.idoris.ai 用指纹 / Face ID 登录

状态：**已批准开工**（2026-12-25），上线各步仍需逐项批准
参与方：Passport（本仓库，主笔）、AirAccount（KMS 与 Passkey 插件）、EDUAI（第一个使用方）

## 1. 结论

- 用户先用邮箱验证码登录一次，绑定本设备的 Passkey，之后直接用指纹 / Face ID 登录。
- Passkey 的 rpId 沿用 `aastar.io`，所以它就是 AirAccount Passkey。`passport.idoris.ai` 通过 WebAuthn 关联域名（Related Origin Requests）获得使用权。
- 绑定时**只用于登录**：不调用 KMS，不建钱包，不产生链上费用。用户以后要钱包时再补建，不必重新录指纹。
- 接入方不用改 OIDC 对接：不新增 scope 和 claim，同一用户的 `sub` 不变。
- 浏览器不支持时，始终可以用邮箱验证码登录。

第一阶段需要改三处：Passkey 插件、本仓库、`aastar.io` 网站的一个静态文件。**KMS 不用改。**

## 2. 用户看到什么

**首次绑定**
1. 点「用 iDoris 登录」，进入 Passport 登录页，用邮箱验证码（或 Google、GitHub）登录。
2. 验证成功后出现一页：「下次用指纹 / Face ID 登录？只在你自己的设备上开启」，有「开启」和「跳过」两个按钮。
3. 选「开启」会弹出系统指纹框，成功后回到应用。选「跳过」、取消或出错，也都回到应用，登录不受影响。
4. 这一页按「用户 + 浏览器」判断：该用户在这个浏览器上绑定过、用 Passkey 登录过或选过「跳过」，就不再出现。所以老师换了新设备、用邮箱登录后，会再提示一次。之后也可在「登录方式」页绑定。

**之后登录**：登录页最上方是「用指纹 / Face ID 登录」，点一下、验证指纹，回到应用。邮箱、Google、GitHub 登录都保留。

**管理**：「登录方式」页（`/passkeys`）列出已绑定的 Passkey，可新增、可删除，超过时效时先要求重新登录。页面不出现钱包字段。登录页和通知邮件里都有入口。

系统指纹框里显示的域名是 `aastar.io`，不是 `idoris.ai`。这由 rpId 决定，改不了，所以绑定页要提前说明一句。

## 3. 浏览器支持

| 浏览器 | 支持关联域名的版本 | 依据 |
|---|---|---|
| Mac Safari | macOS 15 起 | [passkeys.dev](https://passkeys.dev/device-support/)（2026-09-21 更新） |
| iPad / iPhone Safari | iOS / iPadOS 18 起 | 同上 |
| Chrome、Edge（桌面） | 128 起 | 同上 |
| iPad 上的 Chrome | 资料未写明 | 需实测 |

目前只在 Mac Chrome 159 加虚拟认证器上实测过关联域名：能新建、能登录，两个域名可用同一把，未授权的域名被拒绝。**Safari、iPad 和真实指纹还没有测过**，是上线前的必过项。

Firefox 不在支持范围，不做适配和测试；下面的通用降级规则对它同样生效。

**降级规则**
1. 浏览器没有 `PublicKeyCredential`，或 `getClientCapabilities()` 明确返回 `relatedOrigins: false`：不显示指纹按钮，绑定页自动跳过。检测本身出错时按「未知」处理。
2. 该项缺失表示「未知」，不代表不支持：照常显示按钮，由点击结果决定。
3. 点击后报 `SecurityError`：提示「此浏览器不支持，请用邮箱验证码登录」，并把光标放到邮箱框。
4. 用户取消、超时，或选了一把没绑定过的 Passkey：恢复按钮，提示重试或改用邮箱。
5. 任何一种失败都不隐藏或锁住邮箱表单。

## 4. 各仓库的改动

### 4.1 Passkey 插件（`better-auth-airaccount`）

登录现在就是插件在本地验签，不经过 KMS；只有注册会调用 KMS。需要：

1. **加「只登录」模式**：由插件生成注册 challenge 和参数，本地验证后保存，不调用 KMS 的 `BeginRegistration` / `CompleteRegistration`。
2. **算法只允许 ES256（P-256）**，并保持现有的用户验证要求（`userVerification: required`）。KMS 钱包只认 P-256，其他算法的 Passkey 以后无法补建钱包。这两项只能在绑定时定下来，事后改不了。
3. **`kmsEndpoint`、`kmsKeyId` 改为可空**。`kmsKeyId` 为空表示只登录、还没有钱包。
4. **加关联域名白名单**：现在只接受 rpId 自身及其子域名，`passport.idoris.ai` 会在启动时报错。新增的配置只放行明确列出的域名，原检查保留。
5. **注册时传 `excludeCredentials`**，避免同一设备重复绑定。
6. **缩短绑定所需的登录时效**：做成插件自己的配置项，Passport 设为 10 分钟，原因见第 5 节。不改 Better Auth 全局的 `freshAge`，否则会影响其他接口。
7. **用户标识由插件生成**：现在取自 KMS，只登录模式改为每次随机生成 32 字节，并随 Passkey 保存。
8. **加专用删除接口**：按 `credentialId` 删除，校验归属，同时删掉 Passkey 和对应的 `account` 记录，并让该用户的其他会话失效。
9. **加绑定成功和删除成功的回调**，供 Passport 发通知邮件。
10. 默认行为不变，现有接入方升级后不受影响。

### 4.2 Passport（本仓库）

**1. 独立开关 `PASSKEY_SIGN_IN`**

现有的 `AIRACCOUNT=on` 会同时打开首页、社区申请、审核页、演示客户端和 `wallet` scope，不能用来只开指纹登录。

| `AIRACCOUNT` | `PASSKEY_SIGN_IN` | 行为 |
|---|---|---|
| 关 | 关 | 与现在的 `passport.idoris.ai` 一致 |
| 关 | 开 | 只增加指纹登录、绑定页和「登录方式」页 |
| 开 | 关 | 与现在的 `passport.aastar.io` 一致 |
| 开 | 开 | 拒绝启动，部署预检也报错 |

登录页的 `next` 返回地址白名单现在也依赖 `AIRACCOUNT`，要让新开关下能返回「登录方式」页。

**2. 启动检查**：`src/auth.ts` 现在要求站点是 `aastar.io` 的子域名，改为另外只允许 `https://passport.idoris.ai`。

**3. 数据库**

线上库还没有 `airAccountPasskey` 表。依次执行 `0001`、`0002`（社区申请表，暂时用不到）和新的 `0003`。SQLite 不能直接把必填列改为可空，所以 `0003` 要重建 `airAccountPasskey` 表：建新表、复制数据、替换旧表，唯一约束、外键和索引都要保留。执行前先导出备份。

**4. 绑定提示页**

使用 `@better-auth/oauth-provider` 自带的 `postLogin`：登录后、授权前插入一页，用户处理完再调用 `/oauth2/continue` 继续。这样不论用邮箱还是 Google、GitHub 登录，都能看到提示，并能回到原来的应用。

- 只在刚用邮箱、Google 或 GitHub 登录，且该用户在这个浏览器上没有绑定过、没有用 Passkey 登录过、没有选过「跳过」时出现。
- 这个标记存在按用户区分的 cookie 里，不影响同一浏览器上的下一个用户。
- 如果 Passkey 已同步到这台设备，点「开启」时浏览器会报告已存在，按成功处理并回到应用。
- 登录成功后，组件会先去掉 `prompt=login` 再进入提示页，所以点「继续」不会要求再次登录（读代码得出，列入测试）。
- 从提示页继续时不再重复提示，避免循环。
- `prompt=none` 的静默授权不能因提示页而失败，这类请求一律不插入。如果组件没有提供判断所需的信息，就在 Passport 入口处识别。
- 授权参数 10 分钟过期。应用自己的时限可能更早到：EDUAI 从用户点登录按钮时就开始计 10 分钟，收邮件、输验证码、绑定都算在内。Passport 超时由 Passport 提示，EDUAI 超时由 EDUAI 提示；用户回到应用重新点一次登录即可，已绑定的 Passkey 仍有效。

**5. 登录页**：指纹按钮放最上方，加能力检测和降级。

**6. 「登录方式」页**：列出、新增、删除。删除走插件的专用接口。不使用 Better Auth 的解绑接口：它不允许删除唯一的一个账户，而放开这个限制会连带影响 Google、GitHub。

**7. 通知邮件**：绑定或删除成功后发到账号邮箱，附「登录方式」页链接。发送失败不影响操作结果，只记录错误。

**8. 限流**

学校里的老师通常共用一个出口 IP，集中登录会碰到上限：

| 接口 | 现在（每 IP） | 建议 |
|---|---|---|
| 指纹登录 | 每 60 秒 10 次 | 每 60 秒 60 次 |
| 绑定 | 每 60 秒 10 次 | 每 60 秒 60 次 |
| 发送、校验邮箱验证码 | 各每 60 秒 3 次 | 见第 10 节，需要决定 |

计数要等该 IP 连续 60 秒没有请求才清零，持续有人登录时会一直累加。所以要按「30 人在几分钟内登录」实测，不能只看数字。

**9. 对 `passport.aastar.io` 的影响**：它和本站共用代码与迁移文件。本阶段不重新部署它，也不对它的库执行 `0003`；以后如需部署，必须先备份并执行迁移。它的停用另行安排。

### 4.3 `aastar.io` 网站

线上 `https://aastar.io/.well-known/webauthn` 现在返回网站首页 HTML。需要改为返回：

```json
{ "origins": ["https://passport.idoris.ai"] }
```

- 新增 `public/.well-known/webauthn`，并在 `public/_headers` 里为它设置 `Content-Type: application/json`。
- 按该仓库 README，网站部署在 Cloudflare Pages，合并到 `main` 会自动发布。**所以合并就等于上线。**
- 这个文件要一直可用。它失效后，`passport.idoris.ai` 上的指纹登录和绑定会失败，用户要退回邮箱验证码。

### 4.4 AirAccount KMS

第一阶段零改动，也**不要**把 `passport.idoris.ai` 加进 `KMS_ORIGIN`，原因见第 5 节。

为以后补建钱包，`CreateKey` 增加可选字段 `CredentialId`，定义见第 6 节。它和指纹登录可以并行，不影响上线。

### 4.5 EDUAI

Passport 上线并验收后：
1. 登录页只留「用 iDoris 登录」。
2. 去掉自己的老师 Touch ID 和「下次用指纹吗」提示。
3. 提示已绑定 EDUAI 指纹的老师到 Passport 重新绑定。旧指纹属于另一个域名，不能迁移。

学生端不变。在此之前，EDUAI 现有的指纹登录继续保留。

## 5. 安全

| 风险 | 处理 |
|---|---|
| 授权后，`passport.idoris.ai` 的页面能请求用户所有 `aastar.io` Passkey 的签名 | KMS 会拒绝来源不在 `KMS_ORIGIN` 里的签名。只要不加入 `passport.idoris.ai`，在 Passport 得到的签名就不能操作钱包。这还要求 KMS 不接受任何不检查来源的旧签名方式，由 AirAccount 会话在上线前确认 |
| 共用电脑上有人忘记退出，下一个人绑上自己的指纹，从此能一直登录这个账号 | 绑定要求 10 分钟内刚登录过（现在是 24 小时）；绑定成功后给账号邮箱发通知；删除 Passkey 时，用它登录的会话一并失效。应用自己的登录状态由应用管理，不会因此立即退出 |
| 在共用设备上绑定，知道设备密码的人都能登录 | 绑定页写明「只在你自己的设备上开启」；默认不绑定，由用户主动选择 |
| 应用要求重新登录（`prompt=login`）时 | Passkey 登录会新建会话，`auth_time` 应为新时间，列入测试 |
| 日志泄露 | 不记录 challenge、签名和 Passkey 标识 |

Passkey 可能通过 iCloud 钥匙串等在用户自己的设备间同步。这种情况下，在 Mac 上绑定后 iPad 可直接使用，不必再绑。

## 6. 以后怎么补建钱包（不在本次范围）

第一阶段会保存 Passkey 标识、公钥、用户标识和传输方式，以后补建已经够用，不需要用户重新录指纹：

1. 用户主动点「开通钱包」，按一次 Passkey 表示同意，由插件验证。
2. 插件把保存的公钥转成 KMS 要求的 65 字节格式，连同 `CredentialId` 调用 `CreateKey`。
3. KMS 在后台推导地址，插件查询 `KeyStatus`，就绪后写回 `kmsKeyId` 和 `address`。

**`CreateKey` 的 `CredentialId` 字段**（Passport 与 AirAccount 会话已对齐）

| 项 | 定义 |
|---|---|
| 类型 | 可选字符串 |
| 格式 | 与浏览器 `PublicKeyCredential.id` 一致，base64url，无填充 |
| 校验 | 解码后 1 到 1023 字节；不合法返回 400，不建钱包 |
| 不传 | 行为与现在完全一样 |
| 用途 | 签名时直接定位到这把 Passkey，用户不用从列表里挑 |
| 由插件保证 | `CredentialId` 与公钥取自同一条记录；一把 Passkey 只建一个钱包 |

由 AirAccount 会话修改 KMS，只改 host，不动 TA。`CreateKey` 重复调用会重复建钱包，所以插件要先占位再调用，并处理「建成了但没写回」的情况。

据 AirAccount 会话的测试记录，只凭 P-256 公钥建钱包、再认证和签名，已在真机上跑通，但签名是测试脚本生成的。**真实浏览器 Passkey 和公钥格式转换还没有测过**，开通钱包前必须补测。

开放补建之前，`CredentialId` 和 KMS 注册限速（AirAccount#233）都要先上线。另外还要定两件事：
- 钱包签名在哪个域名的页面完成。建议放在 `aastar.io` 的页面，保住第 5 节第一条的隔离。
- 新建额度、每用户上限和总开关。

## 7. 顺序和分工

| 步 | 内容 | 谁做 | 前置条件 |
|---|---|---|---|
| 0 | 三方评审本方案，维护者批准开工 | 三方 | — |
| 1 | 插件 PR：4.1 全部内容和测试 | Passport 会话写，AirAccount 会话评审 | 0 |
| 2 | 插件发布新的 alpha 版到 npm | 维护者批准后发布 | 1 |
| 3 | Passport PR：4.2 全部内容和测试，开关默认关 | Passport 会话 | 2（开发可与 1 并行） |
| 4 | `aastar.io` PR：授权文件，合并即上线 | Passport 会话写，维护者批准合并 | 0 |
| 5 | 执行线上数据库迁移，部署 Passport，开关仍关 | Passport 会话，维护者批准 | 3 |
| 6 | 打开开关，立即做真机验收；不通过就关掉 | Passport 会话操作，维护者或老师用真机测 | 4、5 |
| 7 | 通知老师到 Passport 绑定，留出时间 | EDUAI | 6 通过 |
| 8 | EDUAI 切换登录页：先只隐藏旧指纹入口，数据和接口保留两周后再删 | EDUAI 会话 | 7 |
| 并行 | KMS：`CreateKey` 加 `CredentialId` | AirAccount 会话写，维护者批准合并和部署 | 不阻塞 1–8 |

**回退**：关掉 `PASSKEY_SIGN_IN` 并重新部署，登录页恢复原样，已绑定的数据保留。第 8 步之前，EDUAI 一直有自己的指纹登录可用。第 8 步之后如果要关开关，EDUAI 在两周保留期内可以同时恢复旧入口；过了保留期，老师只能用邮箱、Google 或 GitHub 登录。

## 8. 怎么证明做好了

**自动测试**（进各仓库的测试）
- 只登录模式下绑定和登录，对 KMS 的请求数为 0。
- 从 `https://passport.idoris.ai` 绑定和登录成功；未列入白名单的域名被拒绝。
- 非 ES256 的注册被拒绝。
- 邮箱登录和 Passkey 登录拿到的 `sub` 相同；ID token 和 UserInfo 没有新增字段；`scopes_supported` 不变。
- 完整 OIDC 流程只用 Passkey 走通；带 `prompt=login` 时 `auth_time` 为新时间。
- 邮箱和 Google / GitHub 登录后，在绑定提示页分别「开启、跳过、取消、超时」；除超时外都能回到原应用。
- 退出 EDUAI 后点「用 iDoris 登录」（带 `prompt=login`），只按指纹就能回到 EDUAI，且 `auth_time` 通过 EDUAI 的核对。
- 带 `prompt=login` 用邮箱登录后，从绑定提示页继续时不要求再次登录。
- 用户在另一台设备绑定过，换到新浏览器用邮箱登录后，会看到绑定提示；处理后不再出现。
- 从点登录按钮起总时长超过 10 分钟：用户看到能看懂的提示，重新点一次就能登录，刚绑定的 Passkey 可用。
- `prompt=none` 的结果与现在一致，不受提示页影响。
- 登录超过 10 分钟后绑定被拒绝；重新登录后可以绑定。
- 唯一一把 Passkey 可以删除，不能删除别人的；删除后它不能再登录，用它建立的旧会话失效，邮箱仍可登录。
- 绑定和删除后发出通知邮件；邮件发送失败时操作仍成功。
- 同一 IP 下 30 个用户在几分钟内完成绑定和登录，不被限流。
- 从已有数据的库执行迁移，逐行比对数据，并检查唯一约束、外键和索引。
- 第 4.2 节的四种开关组合逐一覆盖；只开指纹登录时，首页、社区申请、`wallet` scope 和演示客户端仍不可用。
- `AIRACCOUNT=on` 时仍经 KMS 注册，旧 Passkey 能登录。
- 第 3 节的五条降级规则逐条覆盖。

**上线检查**：授权文件返回 200、`application/json`，内容正确，没有跳转；所有接入方的授权请求正常；`KMS_ORIGIN` 不含 `passport.idoris.ai`。

**真机验收**：每台都走一遍「邮箱登录、绑定、退出、指纹登录回到 EDUAI、取消后改用邮箱」。

| 设备 | 必须通过 |
|---|---|
| iPad Safari（iPadOS 18 或更新） | 是 |
| Mac Safari（macOS 15 或更新） | 是 |
| Mac Chrome | 是 |
| 旧版 iPad 或 Mac Safari | 是，只要求能顺利退回邮箱登录 |
| Windows Chrome / Edge、iPad Chrome | 记录结果，不阻塞上线 |

## 9. 上线时间

不先承诺固定日期。写代码不是瓶颈，时间主要取决于评审、npm 发布、`aastar.io` 合并和真机测试。

- 批准开工当天：三个 PR 提交评审。
- 目标：批准开工后 3 天内完成第 6 步，前提是各项批准和真机测试当天能完成。
- EDUAI 在验收通过后切换。

## 10. 决定事项

**已定**（由 EDUAI 会话转达）
- 沿用 `aastar.io` 的 AirAccount Passkey，绑定时只用于登录，不建钱包。
- Firefox 不做适配。
- KMS `CreateKey` 增加可选的 `CredentialId`。
- 按本方案开工。
- Passport 登录流程加泰文，在 EDUAI 切换前完成。
- 试点学校的老师没有更旧的设备（macOS 15 / iPadOS 18 以下）。

**需要维护者决定**

| # | 问题 | 建议 |
|---|---|---|
| 1 | 插件由谁改 | Passport 会话改，AirAccount 会话评审 |
| 2 | 邮箱验证码的限流是否放宽。现在同一 IP 每 60 秒只能发 3 次，同校第 4 位老师就可能被拦 | 放宽到每 IP 30 次，同时新增每个邮箱每 60 秒 1 次、每小时 10 次，防止骚扰邮件 |
| 3 | 谁用 iPad 和 Mac 做真机验收 | 维护者先测，再请一位老师测 |

npm 发布、合并 `aastar.io` 授权文件、线上迁移和部署，动手前会逐项请求批准。
