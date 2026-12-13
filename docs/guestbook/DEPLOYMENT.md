# 留言板部署与维护

当前架构：Astro 静态站 + Pages Functions + D1。保留原生 TypeScript，不引入 React 或 Astro SSR。

## 正式站入口

- [访客留言簿](https://orangy-zc.pages.dev/guestbook/)：填写昵称和正文，完成验证后发送。只有站主审核通过后，其他人才能看到留言。
- [站主管理](https://orangy-zc.pages.dev/admin/guestbook/)：使用指定的 GitHub 账号登录，选择「待审核」处理新留言。邮箱不再用作管理凭证。退出后台不会退出 GitHub。
- 日常更新：向 GitHub `main` 推送后，检查 Pages 的 Production 部署是否对应本次提交。正式库为 `orangy-guestbook-prod`；本地和预览默认关闭访客写入。
- 临时暂停：将 `wrangler.jsonc` 中 `env.production.vars.GUESTBOOK_ENABLED` 改为字符串 `"false"`，提交并推送 `main`。部署完成后重新打开留言簿，确认提示暂停。此时暂停新留言和点赞变更，仍可审核、隐藏和回复。恢复时改回 `"true"` 并部署。

## 代码入口

| 文件 | 职责 |
| --- | --- |
| `src/pages/guestbook/index.astro` | 匿名留言页面 |
| `src/pages/admin/guestbook/index.astro` | 管理页面 |
| `functions/api/[[path]].ts` | API 入口 |
| `src/server/guestbook/handler.ts` | 留言、点赞、审核、站主回复 |
| `src/server/guestbook/core.ts` | 校验、同源保护、签名身份、限流 |
| `src/server/guestbook/auth.ts` | GitHub OAuth、站主数字账号 ID 与登录会话 |
| `migrations/guestbook/0002_admin_sessions.sql` | 可撤销的管理会话，仅保存随机凭证的摘要 |
| `migrations/guestbook/0001_init.sql` | 数据库结构 |
| `tests/guestbook/` | 数据约束和主要安全/业务流程测试 |

匿名访客留言进入待审核状态。公开列表只返回审核通过的留言；站主可以回复、隐藏或拒绝。点赞由签名 Cookie 识别，不能保证一人一票，清理 Cookie 后身份会变化。

## 上线前配置

1. 创建独立 preview / production D1，查询并核实真实 UUID。`00000000-0000-0000-0000-000000000000` 是无效占位，禁止部署。分别应用 `migrations/guestbook/` 迁移，并核验表结构。
2. 核对 `wrangler.jsonc` 默认、`env.preview`、`env.production` 的数据库绑定；避免测试写进正式库。
3. 在 GitHub → Settings → Developer settings → OAuth Apps 登记 `ORANGY ZC Guestbook`。生产主页 `https://orangy-zc.pages.dev/`，回调 `https://orangy-zc.pages.dev/api/admin/guestbook/callback`，不启用设备流程。预览需独立应用，使用固定预览域名替换这两个地址中的主机名。预览站已有的 Access 保护与站内登录相互独立。
4. 为正式域和固定预览别名配置独立 Turnstile，使用真实站点密钥。`GUESTBOOK_TURNSTILE_SECRET`、`GUESTBOOK_VISITOR_SECRET`、`GUESTBOOK_IP_SECRET` 仅存于 Cloudflare Secret，后两个应分别随机生成，至少32字符。不要提交 `.dev.vars` 或运维 secrets 文件。
5. 在对应 Pages 环境设置 `GUESTBOOK_GITHUB_CLIENT_ID` 和 `GUESTBOOK_GITHUB_CLIENT_SECRET`（加密变量），并在 `wrangler.jsonc` 对应的 `vars` 中指定站主数字 ID `GUESTBOOK_ADMIN_GITHUB_ID`。不使用邮箱或用户名鉴权，不申请仓库权限。未配置时后台拒绝访问。不要将密钥放入 Git、页面、聊天或日志。
6. 设置准确的 `GUESTBOOK_ALLOWED_ORIGINS` 与 `GUESTBOOK_ALLOWED_HOSTNAMES`。生产为 `https://orangy-zc.pages.dev` / `orangy-zc.pages.dev`；预览需使用所验收的固定分支别名。
7. 新环境首次部署时先将对应的 `GUESTBOOK_ENABLED` 设为 `"false"`。验证站主登录、待审核列表和退出后，再开启 `"true"` 并重新部署。使用已有正式站时无需重新创建应用、密钥或数据库。

## 日常审核

打开 `/admin/guestbook/`，使用站主 GitHub 账号登录。默认列出待审核留言，点「通过并公开」后访客可见。在「已公开」中可以保存站主回复或隐藏留言；拒绝后可恢复到待审核。操作结束点「退出登录」。登录有效期为八小时，退出即时撤销。管理页本身是公开静态页面，审核数据和修改操作由服务端逐次验证身份。

## 实际验收

先在预览完成：匿名提交进入待审、公开列表不可见；管理员登录审核后可见；站主回复、点赞/取消、隐藏后不可见；重复请求不会产生重复记录；伪造/无效登录无管理权限；跨站请求与缺失人机校验被拒绝。确认预览库和生产库隔离。最后才推送 `main`，等待 Pages 完成，并在正式域重新验收。

自动测试通过不等于云端验收成功。部署日志显示成功、数据库绑定有效和浏览器完整交互都需要证据。

## 回退与数据

异常时先关闭写入开关并重新部署。关闭开关不会隐藏页面或阻止公开读取。需要全面下线应同时调整页面与 API。通过 Pages 回退到已知稳定部署，保留 D1，不要删库回退。迁移前导出备份，例如 `wrangler d1 export orangy-guestbook-prod --remote --output=<本地私密备份路径>`；备份含用户内容，应放在仓库外，测试恢复时使用独立数据库。

日常在管理页处理待审留言；暂不提供访客注册、访客相互回复、图片上传或论坛发帖。扩展前应先明确内容审核、存储与用户隐私规则。
