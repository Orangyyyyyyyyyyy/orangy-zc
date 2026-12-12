# 内容维护与山水生长

栏目文案集中在 `src/config/copy.ts`。首页保留原水墨画与视差，在其上增加可点击的 SVG 创作标记；下方「山水创作录」提供完整内容索引。

## 发布内容

- 作品：编辑 `src/data/projects.ts`，同步维护 `src/pages/works/[slug].astro` 所用详情和项目资源。默认 `statusTone: 'wip'` 不点亮山水。需要明确控制时设置 `landscapePublished: true/false`；不要为了点亮而把未完成作品设为已发布。
- 实验：编辑 `src/data/experiments.ts`，先确保 `href` 指向的 `/demo/.../` 页面真实存在，再设置 `completed: true`。完成的实验对应一颗星辰。
- 随笔：先创建可访问的文章正文，再加入 `src/data/journal.ts`。`published: false` 表示草稿，不进入公开列表和山水印记。已发布文章对应一枚印记。当前没有文章，计数应保持零。

`src/data/landscape-growth.ts` 从三个内容源派生标记，禁止额外手写计数。作品的 `slug`、实验/文章的 `href` 是稳定标识；重排和新增不会改变既有内容的位置。重复标识和非站内路径会让构建失败。特殊位置可在 `src/shared/landscape-growth.ts` 中调整作品锚点。当前规则为静态构建时生成，更新内容后必须 push 并等待部署。

## 修改与验收

1. `npm run check`：Astro 和 Functions 类型检查。
2. `npm test`：留言核心流程与生长数据规则。
3. `npm run build` 后 `npm run preview`：检查宽屏、手机、键盘焦点、减少动画偏好与链接目的地。
4. 先推预览分支，检查真实 Cloudflare 构建成功，再更新 `main`。

图标保持在 `src/components/Hero/LandscapeGrowth.astro` 中，目录在 `LandscapeLedger.astro`。不要重生成或替换 `public/images/landscape/` 原画来增加标记。未来数量多时应设计密度分组；当前稳定位置算法不保证任意数量下都没有碰撞。
