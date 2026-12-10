# 留言板部署与维护

当前架构：Astro 静态站 + Pages Functions + D1。保留原生 TypeScript，不引入 React 或 Astro SSR。

## 代码入口

| 文件 | 职责 |
| --- | --- |
| `src/pages/guestbook/index.astro` | 匿名留言页面 |
| `src/pages/admin/guestbook/index.astro` | 管理页面 |
| `functions/api/[[path]].ts` | API 入口 |
| `src/server/guestbook/handler.ts` | 留言、点赞、审核、站主回复 |
| `src/server/guestbook/core.ts` | 校验、同源保护、签名身份、限流 |
| `src/server/guestbook/auth.ts` | Access JWT 与邮箱白名单 |
| `migrations/guestbook/0001_init.sql` | 数据库结构 |
| `tests/guestbook/` | 数据约束和主要安全/业务流程测试 |

匿名访客留言进入待审核状态。公开列表只返回审核通过的留言；站主可以回复、隐藏或拒绝。点赞由签名 Cookie 识别，不能保证一人一票，清理 Cookie 后身份会变化。

## 上线前配置

1. 创建独立 preview / production D1，查询并核实真实 UUID。`00000000-0000-0000-0000-000000000000` 是无效占位，禁止部署。分别应用 `migrations/guestbook/` 迁移，并核验表结构。
2. 核对 `wrangler.jsonc` 默认、`env.preview`、`env.production` 的数据库绑定；避免测试写进正式库。
3. 用 Cloudflare Access 保护生产和预览的 `/admin` 与 `/api/admin` 全部路径及路径变体；核验其他公开页面正常访问。取得正确 team domain 与应用 AUD。后端另设同样的管理员邮箱白名单；只保护预览域不能代替生产路径保护。
4. 为正式域和固定预览别名配置独立 Turnstile，使用真实站点密钥。`GUESTBOOK_TURNSTILE_SECRET`、`GUESTBOOK_VISITOR_SECRET`、`GUESTBOOK_IP_SECRET` 仅存于 Cloudflare Secret，后两个应分别随机生成，至少32字符。不要提交 `.dev.vars` 或运维 secrets 文件。
5. 设置 `GUESTBOOK_ACCESS_TEAM_DOMAIN`、`GUESTBOOK_ACCESS_AUD`、`GUESTBOOK_ADMIN_EMAILS`。管理员邮箱属于运营配置，不写入公开源码。
6. 设置准确的 `GUESTBOOK_ALLOWED_ORIGINS` 与 `GUESTBOOK_ALLOWED_HOSTNAMES`。生产为 `https://orangy-zc.pages.dev` / `orangy-zc.pages.dev`；预览需使用所验收的固定分支别名。
7. 配置就绪后才开启 `GUESTBOOK_ENABLED=true` 并重新部署。

## 实际验收

先在预览完成：匿名提交进入待审、公开列表不可见；管理员登录审核后可见；站主回复、点赞/取消、隐藏后不可见；重复请求不会产生重复记录；伪造/无效登录无管理权限；跨站请求与缺失人机校验被拒绝。确认预览库和生产库隔离。最后才推送 `main`，等待 Pages 完成，并在正式域重新验收。

自动测试通过不等于云端验收成功。部署日志显示成功、数据库绑定有效和浏览器完整交互都需要证据。

## 回退与数据

异常时先关闭写入开关并重新部署。关闭开关不会隐藏页面或阻止公开读取。需要全面下线应同时调整页面与 API。通过 Pages 回退到已知稳定部署，保留 D1，不要删库回退。迁移前导出备份，例如 `wrangler d1 export orangy-guestbook-prod --remote --output=<本地私密备份路径>`；备份含用户内容，应放在仓库外，测试恢复时使用独立数据库。

日常在管理页处理待审留言；暂不提供访客注册、访客相互回复、图片上传或论坛发帖。扩展前应先明确内容审核、存储与用户隐私规则。
