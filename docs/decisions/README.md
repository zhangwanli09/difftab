# 决策与实测证据

重议方案时先核对实测环境，再查对应领域。默认环境为 2026 年 8 月的 Git 2.50.1、Node 24.14.1、macOS 26。标注 CI 的记录来自 GitHub runner，单条注明的环境优先。

每条记录写清选择、理由和能复核结论的最小证据。只保留容易再次提出的替代方案或难以发现的故障。跨域证据放在主要领域，其余引用。现行规则见[设计](../design/)。

| 文件 | 域 |
|---|---|
| [`git.md`](git.md) | git 行为 |
| [`watch.md`](watch.md) | 文件监听 |
| [`runtime.md`](runtime.md) | Node 运行时与进程 |
| [`web.md`](web.md) | 前端渲染与体积 |
| [`editors.md`](editors.md) | 右侧面板：标签页、分屏与正文视图 |
| [`style.md`](style.md) | 样式层叠 |
| [`security.md`](security.md) | 只读性验证与本地安全 |
| [`toolchain.md`](toolchain.md) | 工具链与发布 |

## 已确认的待实现决策

- [按工作区集合复用实例](../adr/0001-workspace-set.md)记录选择固定审阅范围的理由和重复监听的代价。行为与验收见[多工作区审阅](../design/workspaces.md)。

## 外部参考

- [Node.js `fs.watch` 文档：recursive 支持范围与 Caveats](https://github.com/nodejs/node/blob/v24.x/doc/api/fs.md)
- [nodejs/node PR #61433：为 `fs.watch` 添加 `ignore` 选项（Node 24.14.0）](https://github.com/nodejs/node/pull/61433)
- [nodejs/node `lib/internal/fs/recursive_watch.js`：Linux 用户态递归监听实现](https://github.com/nodejs/node/blob/v24.x/lib/internal/fs/recursive_watch.js)
- [nodejs/Release `schedule.json`：各版本 LTS / 维护期 / EOL 日期](https://github.com/nodejs/Release/blob/main/schedule.json)
- [MDN：CSS Cascade Layers——无层声明与层内声明的优先级](https://developer.mozilla.org/en-US/docs/Web/CSS/@layer)
- [pnpm v10 → v11 迁移指南：`allowBuilds`、配置文件位置变更](https://pnpm.io/migration)
- [pnpm/pnpm#11536：pnpm 11 静默忽略 `package.json` 的 `pnpm` 字段](https://github.com/pnpm/pnpm/issues/11536)
- [pnpm 11 → 12 迁移指南：lockfile 与 store 不变、未识别的 workspace 设置报错](https://pnpm.io/migration-v11)
- [pnpm/action-setup#289：浮动的 `v6` 标签没跟上 v6.1.0（pnpm 12 支持）](https://github.com/pnpm/action-setup/issues/289)
- [Lucide：图标源与 `lucide-preact` 包（ISC，Copyright Lucide Contributors）](https://github.com/lucide-icons/lucide)
