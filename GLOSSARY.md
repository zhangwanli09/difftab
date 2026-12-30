# difftab 工作区术语

| 术语 | 含义 |
|---|---|
| 工作区（Working Tree） | Git 仓库中一份独立检出的目录树。同一仓库的主工作区和每个关联工作区（linked worktree）各算一个。 |
| 工作区集合（Workspace Set） | 一次审阅包含的一个或多个工作区。重复选择或改变顺序不改变集合。 |
| 活动工作区（Active Working Tree） | 集合中决定提交历史、分支和上游状态的工作区。[切换规则](docs/design/workspaces.md#活动工作区)区分手动选择与标签页激活。 |
