# Bad0RANG3's Studio

基于 Astro 5 的静态个人博客与数字工作台，采用手写轻量 CSS 工具类（无 Tailwind / DaisyUI 运行时依赖）、双主题 sRGB 设计令牌与完整的内容/性能/兼容性校验流水线。

## 主要特性

- **双主题视觉系统**：`paper` / `paper-dark` 令牌统一收口于 `src/styles/theme.css`（同时驱动 OG 分享图与背景粒子色）。
- **长文阅读体验**：桌面侧栏 / 平板抽屉 / 手机底栏三端目录、阅读进度与续读、图片灯箱、代码块标签切换与一键复制、标题锚点直链复制、打印样式（`@media print`）。
- **写作扩展指令**：支持 `:::note`、`:::tip`、`:::important`、`:::warning`、`:::caution`、`:::details[标题]`、`:::lyric`、`:::album[图注]`。
- **全文检索与内容索引**：支持分类（`/categories/`）、标签（`/tags/`）、系列（`/series/`）、归档（`/archive/`），文章列表支持前端筛选与排序；站内搜索对标题与完整清洗后正文建立索引。
- **订阅与 SEO**：RSS / Atom / JSON Feed 全文输出，独立碎碎念 RSS（`/thoughts/rss.xml`），自动生成 `robots.txt`，Sitemap 自动过滤 `noindex` 页面。
- **可开关模块**：`src/config/site.ts` 的 `features` 可独立开关 `atmosphere`、`musicIsland`、`mascot`、`search`、`comments`。
- **老浏览器基线**：目标基线 Chrome 64 / Edge 79 / Firefox 63 / Safari 12，所有构建产物由 `compat:audit` 把关。

## 快速开始

```bash
pnpm install
pnpm dev
```

常用命令：

```bash
pnpm new:post -- my-post --title "标题" --description "摘要" --category "教程" --tags "Astro,Blog"
pnpm new:thought
pnpm new:project
pnpm validate:content
pnpm check
pnpm build
pnpm smoke
pnpm test:highlight
pnpm test:cache
pnpm perf:audit
pnpm compat:audit
```

## 作为视觉模板复用

如果要把这套视觉抽离为自己的站点模板：

1. 修改 `src/config/site.ts` 中的站点信息、作者、导航、社交链接、`STORAGE_PREFIX` 与 `features` 开关。
2. 更新 `astro.config.mjs` 的 `site`（`robots.txt` 与 Feed 均由此自动推导）。
3. 调整 `src/styles/theme.css` 的主色；需要重新计算 `--mix-*` 令牌以保持旧浏览器兼容时运行：
   ```bash
   node scripts/generate-theme.mjs --mode=light --accent=#5467e8 --secondary=#7d7ce8
   node scripts/generate-theme.mjs --mode=dark --accent=#93a1ff --secondary=#b6a8ff
   ```
4. 清理个人内容与专属资产：`src/content/`、`public/media/`、`public/mascot/` 与 `src/pages/tools/`。
5. **重要说明**：当前 `src/data/atmosphere-keyframes.json` 的粒子关键帧灵感及数据复刻自 `https://synthion.space/`，公开发布可复用模板时请先替换为原创动画或关闭 `features.atmosphere`。

## 许可协议

- 站点源码采用 [MIT License](./LICENSE)。
- `src/content/` 下的原创文章正文默认按 `siteConfig.license`（当前为 `CC BY-NC-SA 4.0`）标注。
- `public/media/`、`public/mascot/` 中的第三方音乐、立绘及灵感来源资产（包括 `src/data/atmosphere-keyframes.json`）各自遵循原著作权方条款，不包含在 MIT 代码授权范围内。

## 架构与文档

详细的模块边界、插件顺序、页面控制器重入契约与验证方法见 [ARCHITECTURE.md](./ARCHITECTURE.md)。
