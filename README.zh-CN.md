# Sol-Luna Handoff 3.0

[English](README.md) · [当前路由规则](skill/sol-luna-handoff/SKILL.md) · [变更记录](CHANGELOG.md)

2.x 把所有实现交给 Luna，复杂任务还要在 Sol 与 Luna 之间交接两次。3.0 让常规开发由同一个 Sol 完成，复杂任务可让 Astra 连续推理、实验和验证，减少设计信息丢失。**Astra 可选，仓库名、Skill 名和调用方式不变。** 目标是降低从规划到验收的总成本，包括交接与返工。

## 安装、升级与卸载

需要 Node.js 18+（PowerShell 入口也需要）。在本地检出目录运行 `node ./bin/cli.mjs install`；用 `node ./bin/cli.mjs doctor` 检查。下列 npx 命令使用 GitHub 默认分支上的版本。第一条也用于升级；最后一条仅在卸载时使用。

```bash
npx -y github:shangzhimingge/sol-luna-handoff install
npx -y github:shangzhimingge/sol-luna-handoff doctor
npx -y github:shangzhimingge/sol-luna-handoff models status
npx -y github:shangzhimingge/sol-luna-handoff models refresh
npx -y github:shangzhimingge/sol-luna-handoff models set --astra gpt-6.3-astra --sol gpt-6.2-sol --luna gpt-6-luna
npx -y github:shangzhimingge/sol-luna-handoff models auto
npx -y github:shangzhimingge/sol-luna-handoff uninstall
```

Windows 可用 `powershell -NoProfile -ExecutionPolicy Bypass -File ./skill/sol-luna-handoff/scripts/install-agents.ps1`，加 `-WhatIf` 预检，或 `-AgentsOnly` 仅刷新角色和模型策略。旧版工作流必须先完整执行 install，再单独刷新角色或切换模型。默认目标为 `~/.codex`，可设置 `CODEX_HOME`。不修改全局默认模型、审批、服务档位或其他 Skill。

**Codex 兼容性**：三家族自定义角色的本地请求验证基线是 Codex CLI 0.177.1，建议使用该版或更新版本并检查当前客户端目录。不是所有客户端或订阅都提供相同模型；未测得 Astra 的最低版本。旧版文档中 Sol 6.2 的 0.166.0 要求不代表支持整套 3.0。终端 `codex --version` 与桌面端版本可能不同。角色的只读/工作区写入是任务约束，实际隔离取决于父会话；[自定义 Agent 说明](https://developers.openai.com/codex/subagents/)中列出的父级限制仍然有效。

## 如何选路

先判断 Tier 3，再检查 Tier 1，其他有界任务归 Tier 2。一般问答、翻译和纯文本写作不触发。仅在缺少关键证据时使用 Luna Low 侦察。优先复用已匹配的主会话，不为形式上的分工重复扫描或启动新会话。

| 分级 | 判定与示例 | 默认执行 |
| --- | --- | --- |
| Tier 1 | 单子系统、≤2 文件、≤100 行、验收明确的简单低风险修改，如拼写或配置 | Luna Low 自验，必要时 Medium；当前会话更省时可直接完成 |
| Tier 2 | 普通 Python 插件、Java 方法、WebUI 调整、有限重构 | Sol Medium 连续实现并测试；已定方案且易验收的低风险子任务可交 Luna Medium |
| Tier 3 直做 | 超过 8 文件，或涉及架构、未知根因、跨模块兼容、安全、迁移、公共接口、并发、复杂 UI、范围未定等 | Astra Medium 同一上下文规划、执行和验证；架构、疑难及复杂审查用 High |
| Tier 3 分工 | 阶段清楚、设计稳定且独立复核有收益 | Astra High 只读规划 → Sol Medium/High 实施 → 同一 Astra 复核；只把可独立交付的机械工作分给 Luna |

7 个基础角色包括 Luna 的 scout、fast_executor、executor 和 Sol 的 compact_planner、planner、executor、high_executor。Astra 有候选时增加 planner、executor、high_executor。planner 兼任只读复核，执行角色按档位分开，避免假设运行时能覆盖 TOML。委派不递归，不并发改同一文件。大型任务复用现有检查点，保存目标、约束、决策、范围、已完成内容、失败证据、测试和待办。

**失败处理**：同一原因最多一次有新证据的同级修正，然后只升级失败子任务。可跳级：Luna Low → Medium → Sol Medium → High → Astra Medium → High。Astra 缺席时复杂任务回退到 Sol High；缺 Sol 时只选择胜任的候选，否则报告阻塞。权限、网络、服务和额度问题直接报告，不切换付费 API 或追加 Credits。默认不启用 Fast、Ultrafast、Persistent。订阅五小时/每周额度与 API 价格不同，未测得的额度不从 Token 换算。

## 模型策略与生效检查

- `models status` 只读；`installed` 是落盘选择，`selected` 是建议，`candidates`、`availability`、`reasons` 解释选择。自动模式只读取最近七天的本地 `models_cache.json`，检查可见性、精确家族和所需推理强度，按数字版本排序，排除预览与特殊后缀，不查询网络。桌面端与终端共享目录时，低于 0.166.0 的客户端写入的缓存按不兼容处理，保留已有选择。请检查 catalogClient，待新版 Codex 会话更新目录后再固定版本。
- 缺失、过期或暂时缺少某家族时保留既有选择。首次离线安装只生成 Sol/Luna 兼容模板，未确认可用时需当前客户端佐证；新鲜目录中消失的模型不会继续派发。固定模型必须在新鲜目录内。原有 `models set --sol gpt-6.2-sol --luna gpt-6-luna` 仍适用，Astra 跟随自动发现。三模型固定时保留暂时不可用的固定值。模型文件为 `sol-luna-models.json`，与工作流配置独立。
- `doctor` 检查文件而非线上调用。安装或切换后按 `restartRequired` 提示新建 Codex 任务，确认 `sol-luna-handoff.json` 为 `{"schemaVersion":3,"workflow":"adaptive-multi-model"}`，并检查角色和路由。实际模型以调度事件或请求为准，未确认时标为 unconfirmed。
- `assets/route.mjs` 读取协调者给出的结构化事实，返回决策，不会自行调用模型。可在仓库用 PowerShell 离线检查：`'{"files":4}' | node ./skill/sol-luna-handoff/assets/route.mjs "$HOME/.codex"`。示例：

```text
Route: Tier 2 | Strategy: direct | Scout: none | Planner: inline
Executor: Sol/Medium | Reviewer: conditional | Reason: bounded plugin | Runtime: unconfirmed
```

## 迁移保护与测试

仅迁移已识别的 1.x、2.x 受管内容，保留旧双模型固定设置。安装前检查冲突，自定义内容需人工处理；仅清理哈希匹配的旧 Terra。安装失败回滚，重复安装保留时间戳，卸载保留无关 Agent 与全局规则。历史设计见 [docs/superpowers](docs/superpowers)，不再指导路由。

```powershell
npm test
powershell -NoProfile -ExecutionPolicy Bypass -File ./test/install-agents.tests.ps1
```

可选：`node ./test/codex-runtime.mjs "Codex 可执行文件的绝对路径"` 在临时目录用回环模拟服务检查 CLI 实际发送的模型与推理档位。它不测试线上权限、质量或额度。许可证：MIT。
