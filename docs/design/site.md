# 官网与品牌

## 官网（`site/`）

一张英文静态页，由 Vercel 的 Git 集成构建并部署到 `difftab.vercel.app`。PR 出 preview 部署，main 出 production。构建配置在仓库根的 `vercel.json`，Vercel 控制台负责连仓库。

本地开发用 `pnpm site:dev`。验证部署产物先跑 `pnpm site:build`，再用 `pnpm exec vite preview --config site/vite.config.ts` 打开。

- **官网的构建检查是 Vercel 部署挂在 PR 上的那条状态检查，不得并进 `ci.yml`**：`ci.yml` 会被 `release.yml` 在 release commit 上复跑，并进去等于官网红了挡发版。没有 PR 上这道时 CI 全绿合进 main、部署才失败，线上静默停在上一版。**fork 来的 PR 受 Vercel 的 Git Fork Protection 约束，维护者在 Vercel 上授权后才构建**——未授权时那条检查根本不出现，不是绿，合并前要看一眼它在不在。
- **`vercel.json` 里四个键不能交给默认值**：`framework` 必须是 `null`（即 Other）——devDependencies 里有 vite，探测会认成 Vite 预设，去跑产品那份 `pnpm build`、拿 `dist/` 当站点；`buildCommand` / `outputDirectory` 因此显式指向 `site:build` / `site/dist`；`installCommand` 显式带 `--frozen-lockfile`，不赌 Vercel 的构建环境里有没有 `CI`。项目的 Root Directory 必须留在仓库根：页面引 `../assets/…`，锁文件也在根。
- **`ignoreCommand` 的路径清单决定哪些提交会重新部署**（清单以 `vercel.json` 为准）：`assets` 在里面是因为截图由 Vite 从那里打包，`package.json` 是因为 `site:build` 写在那里。exit 0 是跳过，**漏列一项的症状是那类改动既不检查也不部署**。比较基准是本分支上次成功部署的 `VERCEL_GIT_PREVIOUS_SHA`；变量为空（分支首次推送）或那个 SHA 不在 depth=10 的浅克隆里时 `git diff` 以 128 退出，由末尾的 `|| exit 1` 归成「构建」——**这个 `|| exit 1` 不能删**，Vercel 只约定了 0 与 1。**不用 Vercel 文档示例里的 `HEAD^`**：PR 多提交时只比最后一个，前面改了 `site/`、最后一个只改 `src/` 的 PR 会被跳过。
- **pnpm 版本按[包管理器约定](build.md#包管理器pnpm)以 `packageManager` 为准**：Vercel 按 `lockfileVersion: 9.0` 先选 pnpm 9/10，pnpm 自带的 `managePackageManagerVersions`（默认开）再切到 `packageManager` 那个版本。构建日志里版本对不上时，兜底是 Vercel 项目的环境变量 `ENABLE_EXPERIMENTAL_COREPACK=1`，那将是唯一一项不在 `vercel.json` 里的构建配置。
- **Tailwind 走仓库已有的 `@tailwindcss/vite`，不新增依赖**；配置是独立的 `site/vite.config.ts`，不复用根目录那份——后者 import 后端模块、配 dev proxy。产物落在 `site/dist/`，由 `.gitignore` 的 `dist/` 挡住。**不用 `cdn.tailwindcss.com`**：那是运行时 JS，且是一条第三方请求。
- **站点挂在域名根，`base` 用 Vite 默认的 `/`，别再写回子路径**（从 GitHub Pages 项目站迁来前是 `/difftab/`）。`base` 与挂载点不一致时 HTML 照常打开、样式与脚本全部 404；`pnpm site:dev` 看不出来，只有 `vite preview --config site/vite.config.ts` 看得见。
- **不发第三方请求**：字体用系统等宽栈，不接统计，Vercel 的 Web Analytics / Speed Insights 也不开。截图在 `site/index.html` 里写相对路径 `../assets/…`，由 Vite 构建时带 hash 打进 `site/dist/assets/`、与页面同源由 Vercel 提供——曾写 GitHub raw 绝对地址，那是一条慢的第三方请求。不往 `site/` 复制二进制，改截图仍只改 `assets/` 一处。社交预览图仍写 raw 绝对地址：`og:image` 给的是爬虫，要绝对 URL。
- **不写会过期的数据**：版本号、日期、star 数一律不进页面，它们过期了没有任何东西会响。
- **明暗只跟随系统**：主题 token 写成 `light-dark()` 双值、由 `color-scheme` 切换，类名里不写 `dark:`；双值 token 不得加不透明度修饰符（`bg-ink/10`），Tailwind 会把它塞进 `color-mix()`、整条声明作废。
- **favicon 与产品页同一段，页眉符号也是生成的**：`scripts/logo.mjs` 回写两份 `index.html` 的 favicon 与 `site/index.html` 的 `<!-- mark -->` 一段，`logo.test.ts` 全都钉。页眉符号不要 Chrome，没有 Chrome 的机器上照样回写。**别把标记之间那段改成手写**——下次跑脚本会被整段覆盖，而只改几何不跑脚本时红的是测试。
- **文案是 README 的子集。** 两处同步由 [对外文档约定](../../AGENTS.md#对外文档) 触发。


## 品牌标识

**符号是「一段 diff hunk」：三条圆角色条，上下文（灰）、删除（红）、新增（绿），没有外框，没有字标。** 24 网格（与 Lucide 同一坐标系），包围盒横竖都以 12 为中心；由填充不由描边——16px 下 2 单位描边的线稿糊成一团。为什么换成这版、颜色为什么固定、字标为什么退役，见 [`../decisions/web.md`](../decisions/web.md)。

- **几何只有一份，在 `brand/geometry.mjs`**（纯 JS + 一份 `.d.mts`）：`components/Logo.tsx` 与 `scripts/logo.mjs` 都从它取。写成 `.mjs` 是因为脚本零依赖、import 不了 TS；反过来让组件 import 脚本会把拉起 Chrome 的模块打进前端产物。更新图形或品牌色后运行 `node scripts/logo.mjs`，同步 SVG、两份 `index.html` 的 favicon 与官网页眉。Chrome 可用时同时更新 PNG favicon 和社交预览图，生成的社交预览图需在 GitHub Settings 重新上传。
- **红绿是固定的品牌色，明暗两档不切，常量与几何同住 `geometry.mjs`，不进 `app.css`**：favicon、社交预览、README 头图三处于是逐字节相同。不用 `--color-git-added` / `--color-git-deleted`（给文字调的，铺成色块不好看），也不另立 token（CSS 里没有引用处，会被 Tailwind 裁掉）。**只有上下文那条跟主题走**：组件里 `fill: currentColor` 跟顶栏文字色；独立 SVG 内嵌一条媒体查询，取值由脚本从 `app.css` 的 `light-dark()` 里读，不另抄一份。
- **顶栏那枚由 `createLucideIcon` 造出来**，与其它图标同一类型、走同一个 `Icon` 外壳。**每条 rect 自带 `stroke: 'none'`**——Lucide 把描边写在 `<svg>` 上，rect 继承后会被描一圈边，症状只是「色条偏胖发暗」。
- **没有字标**：README 头图是 `assets/mark.svg` 与「difftab」同住一个 `<h1>`（只能用 `align`，GitHub 的 sanitizer 不放行 `style`）。社交预览里的文字是 Chrome 截成 PNG 后定型的，符号与名字的间距按符号的**可见包围盒**量、不按 24 网格，否则右侧留白叠进间距。
- **favicon 是两条 data URI 的 `<link rel="icon">`，不加静态路由**：CSP 已放行 `img-src data:`，加文件则 `assets.ts` 白名单与冒烟的 `WEB_ASSETS` 各要补一处。**SVG 那条排在 PNG 之后**——Chrome / Firefox 取靠后的那条，Safari 不认 SVG favicon、退到 PNG。
- **`assets/` 刻意不进 `files`**：它只给 GitHub、README 与官网构建用（`check:pack` 会拦）。
## 更新截图

1. 用临时演示仓库和占位作者，隐藏本机路径，移开左栏上的指针。视口设为 1680×1000、DPR 1，确认 diff 并排显示。
2. 主题保留跟随系统，切换浏览器的 `prefers-color-scheme`，同时替换 `assets/screenshot-light.png` 和 `assets/screenshot-dark.png`。
3. 压成调色板 PNG，核对 [官网](../../site/index.html) 的 `width` 和 `height`，运行 `pnpm test` 检查格式与尺寸。

```bash
pngquant --quality=80-95 --speed 1 --strip --force --ext .png assets/screenshot-*.png
```

两份 README 的暗色 `srcset` 指向 main 的 raw 地址，PR 预览会读到主分支的图。npm 对相对路径的改写只验证过 `img src`，见[待验项](../gates.md#桌面验收)。
