# 按实力排序

一个仅在宿主机运行的 DSH 模型选择增强插件：在模型选择器中新增「按实力排序」虚拟分组，动态汇聚你已配置的所有 provider 模型，按 [AIHOT 模型榜](https://aihot.news/leaderboard.md) 评分从高到低排列，并在模型名后显示 `· 评分 (#名次)`；未收录模型统一标记为 `· 未收录` 并排在已评分模型之后。

> 非 AIHOT / DeepSeek 官方项目。榜单数据来自 AIHOT，代码以 MIT 许可发布；榜单数据本身不在 MIT 许可覆盖范围内。

## 功能

- **自动发现模型**：动态枚举所有已启用 provider（TokenBank、阿里云、WorkBuddy、ModelGo、DeepSeek 官方等），无需手动维护清单；新增或删除 provider/模型后，排序分组会自动反映变化。
- **直接显示评分**：模型名后追加评分与名次，例如 `DeepSeek-V4.1-Flash · 68.8 (#19)`；描述中包含评分、名次、上线日期、榜单条目名、来源 provider 与原模型 ID，可直接被模型搜索匹配。
- **保留来源信息**：badge 标明来源 provider（如 TokenBank、阿里云、WorkBuddy）；若原模型自带 badge，则追加显示。WorkBuddy 名称中的促销倍率（如 `· x0.10`）会在展示与匹配时清理，避免付费/免费同模型被误判为未收录。
- **界面简洁、来源可追溯**：模型选择器分组名只显示「按实力排序」，不在分组名中展示外部品牌；模型描述（机器可读的 `description` 字段）与 README 保留数据来源 AIHOT 模型榜、评分规则与授权说明。
- **透明转发请求**：选择排序分组中的模型后，真实请求仍由原 provider 适配器发出；stream、工具调用、图片输入、推理强度、replayState 重放、计费与重试策略全部沿用底层实现。排序插件不会绕过或修改原 provider 的登录、额度与计费，也不另存凭据。
- **自动刷新榜单**：内置榜单快照 `leaderboard.json`；插件启动时后台尝试拉取最新榜单，之后每 6 小时刷新一次，失败时保留当前快照并在 1 小时后重试。刷新成功后自动通知模型选择器更新。
- **零运行时依赖**：只需要 DSH 提供的运行时与 Node.js 内置能力。

## 效果示例

```text
DeepSeek-V4.1-Flash · 68.8 (#19)   [DeepSeek API · 1214]
Kimi-K3.2-Flash · 67.9 (#21)       [WorkBuddy]
Kimi-K3.1-Pro · 67.9 (#22)         [WorkBuddy · 订阅优先]
Qwen4-Max · 67.8 (#23)             [TokenBank]
MiniMax-M4 · 67.6 (#25)            [WorkBuddy]
…
快速 · 未收录                       [WorkBuddy]
Hy4.1 flash · 未收录                [WorkBuddy · 限时免费]
```

示例中的分数与名次来自内置快照；实际内容以当前榜单和你的账号配置为准。

## 安装

本仓库以本地 DSH bundle 形式提供，没有预编译 npm 包。需要支持 `dsh.bundle.patch` 的 DSH 版本（已在 DSH Desktop 上验证）。

1. 克隆仓库：

   ```bash
   git clone https://github.com/luckyzOvO/dsh-aihot-strength-rank.git
   ```

2. 在 DSH 的插件管理中选择从本地目录安装 bundle，指向克隆后的 `dsh-aihot-strength-rank` 目录（其中包含 `package.json` 与 `cordis.patch.yml`）。
3. 安装后确认插件状态为 `enabled: true`、`fiberPhase: active`；重新打开模型选择菜单即可看到新分组。

包名保留为 `@local/dsh-aihot-strength-rank`，用于本地 bundle 的命名约定，不需要发布到 npm。

## 用法

1. 打开对话输入框的「模型」选择菜单。
2. 找到「按实力排序」分组。
3. 在列表中选择任意模型即可开始对话；已评分模型按 AIHOT 分数从高到低排列，同分时按榜单名次、provider 顺序、原模型顺序排列。

## 评分与映射规则

- 榜单权重：编程 38% / 科研 19% / 专业办公 19% / 知识问答 14% / 真人盲选 10%；50 分为参照平均，每 15 分约 1 个标准差，分差 3 分内可视为同一梯队。
- 名称归一化匹配（忽略大小写与符号）；显式版本化 ID 优先精确匹配，例如 `deepseek-v4.1-flash-1214` 匹配「DeepSeek V4.1 Flash 1214」。
- 别名：未带版本的 `DeepSeek-V4.1-Flash` 映射「DeepSeek V4.1 Flash 1214」（最新版）；`deepseek-v4-pro` 映射「DeepSeek V4 Pro 0813」；WorkBuddy 的 `kimi-k3-1`（显示名 Kimi-K3）映射「Kimi K3」。
- 未在榜单出现的名称（如 WorkBuddy 的快速/均衡/极致路由、Hy4.1 flash、DeepSeek-Flash、GLM-5.2、Space-Bunny、高速变体、图像模型等）不猜测分数，统一标记为「未收录」。
- 榜单数据来自 AIHOT（仅限个人非商业使用；请遵循 AIHOT 的使用条款）。

## 自动刷新

- 内置快照更新于 `2026-12-31 08:05`（北京时间，94 条）。
- 启动后立即在后台请求 `https://aihot.news/leaderboard.md`（匿名只读 GET，不读取、不保存任何密钥或对话内容）。
- 刷新成功后 6 小时再刷新；失败保留当前快照，1 小时后重试；每 15 分钟检查一次是否到期。
- 返回行数少于 10 条视为异常，不会覆盖现有快照。

## 排序分组的显示位置与兼容性

DSH 的模型选择器把第三方 provider 按其适配器注册顺序分组，且没有拖拽排序界面。本插件注册虚拟 provider 后，会把自身注册项移到第三方分组最前，并在适配器列表更新时重新置前，因此「按实力排序」位于第三方分组最前；官方账号/官方 API 内置组仍按 DSH 规则排在前面。各原始 provider 分组仍保留在下方，顺序不会被本插件改变。

这是依赖 DSH 当前实现的兼容性处理（读取并重排 `llm.adapters` Map 的注册顺序）；若未来 DSH 变更注册表结构，排序分组可能退到后面，但排序与转发功能本身不受影响。

## 限制与说明

- 结果严格忠于 AIHOT 榜单快照与名称映射；榜上无同名条目且不在别名表中的模型不会被臆测评分。
- 高速版/限免版/付费版等同名渠道可能共享同一个榜单条目；来源 provider 与原始模型 ID 始终显示在 badge 与描述中，便于区分。
- 未收录模型保留原顺序排在最后。
- 刷新失败不会中断排序功能，继续使用内置或上一次成功的快照。
- 插件不包含图形界面，模型选择器 UI 完全复用 DSH 自身实现。

## 开发与测试

需要 Node.js 18 及以上版本（开发环境使用 Node.js 24）。

```bash
npm run check   # 语法检查
npm test        # 6 个单元测试，无外部依赖与网络请求
```

测试通过模拟的 DSH 运行时覆盖：榜单排序与未收录兜底、WorkBuddy 促销后缀清理、badge 与描述、虚拟 provider 置前、模型解析、流式请求转发、replayState 重写与跨适配器剥离、资源释放，以及刷新失败时保留快照。

```text
index.js           插件实现（宿主侧 Cordis 插件）
cordis.patch.yml   插件条目声明
leaderboard.json   内置 AIHOT 榜单快照
locale/            中英文插件元数据
icon.svg           插件图标
test/              Node.js 内置测试运行器的单元测试
.github/workflows/ GitHub Actions CI
```

## 许可证与数据来源

- 本仓库代码以 MIT License 发布，详见 [LICENSE](LICENSE)。
- `leaderboard.json` 及运行时从 AIHOT 获取的榜单数据来自 [AIHOT](https://aihot.news/leaderboard)，仅限个人非商业使用；MIT License 不覆盖榜单数据。使用或再分发榜单数据前请自行确认并遵守 AIHOT 的使用条款。
- 本项目与 AIHOT、DeepSeek 官方无关联。

## 卸载

在 DSH 的插件管理器中移除本 bundle，或在 profile 中停用 `aihot-strength-rank` 后重启即可；原始 provider 分组不受影响。
