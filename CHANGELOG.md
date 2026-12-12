# 更新日志 / Changelog

## 3.0.0 — 2026-12-12

### 简体中文

- 简单修改由 Luna 完成并自验，常规开发由 Sol 负责实现和测试。复杂任务可由 Astra 独立完成，或由 Astra 规划和复核、Sol 实施。遇到问题时，只升级失败的子任务。
- 从本地模型目录自动选择兼容版本，也可手动固定模型。保留原有的 Sol 和 Luna 双模型命令。状态信息会说明候选模型、回退原因，并区分计划使用的模型与已确认运行的模型。
- Node.js 与 PowerShell 共用安装器，安装失败时自动回滚。受管的 1.x 和 2.x 工作流配置可迁移至 schema 3，旧双模型策略可迁移至 schema 2。保留原有命令和全局激活规则，遇到自定义文件冲突时停止写入。
- 新增路由、迁移、打包和本地 Codex 请求验证。保留全局默认模型和计费设置。
- 修复通过 macOS 临时目录或 Windows 目录联接运行路由和模型解析脚本时，脚本未输出 JSON 的问题。

### English

- Route simple tasks to Luna, routine work to Sol and complex work to optional Astra. Support continuous execution, selective handoffs and bounded, evidence-based escalation.
- Add local three-family selection, optional Astra pinning, capability and fallback reporting, and distinct planned versus confirmed model reporting.
- Share the transactional installer across Node and PowerShell. Migrate recognized v1/v2 workflow documents to schema 3 and legacy model pairs to model-policy schema 2. Preserve existing command names, global activation and protected files.
- Add deterministic route, migration, package and local Codex request checks. No default model or billing changes.
- Fix missing JSON output when running the routing and model selection scripts through macOS temporary directory aliases or Windows directory junctions.

## 2.1.1

将 Luna 的离线默认模型恢复为 `gpt-6-luna`，同时保留从本地模型目录自动选择版本的功能。

Restored the offline Luna default to `gpt-6-luna` while retaining local automatic selection.
