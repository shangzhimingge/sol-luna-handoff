# Sol-Luna Handoff 3.0

[简体中文](README.zh-CN.md) · [Routing contract](skill/sol-luna-handoff/SKILL.md) · [Changelog](CHANGELOG.md)

In 2.x Luna implemented every tier. Complex work crossed the Sol/Luna boundary twice. Now one Sol context owns routine development, and **optional Astra** can keep a difficult design, experiments and verification together. Optimize total planning, implementation, handoff, verification and rework cost, not the share of calls assigned to one model.

## Install or upgrade

Use Node.js 18+ (including for PowerShell). From a local checkout run `node ./bin/cli.mjs install`, then `node ./bin/cli.mjs doctor`. The following npx commands use the GitHub default branch. The first command also upgrades. Run the last only to uninstall.

```bash
npx -y github:shangzhimingge/sol-luna-handoff install
npx -y github:shangzhimingge/sol-luna-handoff doctor
npx -y github:shangzhimingge/sol-luna-handoff models status
npx -y github:shangzhimingge/sol-luna-handoff models refresh
npx -y github:shangzhimingge/sol-luna-handoff models set --astra gpt-6.3-astra --sol gpt-6.2-sol --luna gpt-6-luna
npx -y github:shangzhimingge/sol-luna-handoff models auto
npx -y github:shangzhimingge/sol-luna-handoff uninstall
```

On Windows, `powershell -NoProfile -ExecutionPolicy Bypass -File ./skill/sol-luna-handoff/scripts/install-agents.ps1` uses the same engine. Use `-WhatIf` for preflight or `-AgentsOnly` for roles and model policy only; use a full install for upgrades. Model-only changes are blocked while a legacy workflow is active. The target is `CODEX_HOME` (default `~/.codex`). Global default model, approvals, service tier and other Skills are left alone.

**Codex compatibility:** CLI 0.177.1 is the local three-family request-probe baseline. Use that version or newer and check the active client's catalog. The minimum Astra version is unverified. The previous 0.166.0 floor for Sol 6.2 does not establish support for this whole workflow. Desktop and the CLI on PATH may differ. Read-only planning/review and workspace-limited execution are role contracts; enforce isolation in the parent session, not by relying solely on TOML. See [Codex custom agents](https://developers.openai.com/codex/subagents/).

## Routes

Check Tier 3 first, then Tier 1; other bounded work is Tier 2. General Q&A, translation and non-project prose are excluded. Use Luna Low discovery only for missing evidence. Prefer a matching current context over delegation and avoid duplicate scans.

| Route | Examples and bounds | Default |
| --- | --- | --- |
| Tier 1 | Simple low-risk typo, config or local fix; ≤2 files, ≤100 lines, one subsystem, explicit acceptance | Luna Low self-checks; Medium if needed, or inline when cheaper |
| Tier 2 | Ordinary Python plugin, Java method, UI change or bounded refactor | Sol Medium owns implementation and tests. A predefined low-risk subtask may use Luna Medium |
| Tier 3 direct | >8 files, architecture, unknown causes, cross-module compatibility, security, migrations, public API, concurrency, complex UI, unbounded scope and other high risks | Astra Medium plans, implements and verifies in context; High for architecture, difficult diagnosis or complex review |
| Tier 3 handoff | Stable separate phases benefiting from review | Astra High plans read-only → Sol Medium/High implements → same Astra verifies. Only independent mechanical work goes to Luna |

Seven core roles cover Luna scout, fast executor and executor, plus Sol compact planner, planner and Medium/High executors. A selected Astra adds a planner and Medium/High executors. Planners double as read-only reviewers; separate executor roles avoid relying on effort overrides. No nested routing or overlapping writers. Reuse existing checkpoints for large tasks: preserve goals, constraints, decisions, scope, completed work, failure evidence, checks and open questions.

Allow one evidence-backed correction per cause, then escalate only the failed subtask. Skip unsuitable rungs: Luna Low → Medium → Sol Medium → High → Astra Medium → High. With no Astra, use Sol High for complex work. Without Sol, use a suitable available family or report the blocker. Permissions, service, network and quota failures stop the loop. No automatic paid API, extra credits, Fast, Ultrafast or Persistent. API prices do not measure five-hour or weekly subscription usage; report unknown consumption as unmeasured.

## Selection and verification

- Read-only `models status` distinguishes `installed` from proposed `selected`, with `candidates`, `availability` and `reasons`. Auto reads only local `models_cache.json` (up to seven days old). It checks visibility, exact family and required efforts, sorts numeric versions and excludes special/preview suffixes. No network lookup. When desktop and CLI share a home, a cache marked as coming from a client below 0.166.0 is treated as incompatible. Check catalogClient and let a current Codex session refresh its catalog before pinning.
- A missing, stale or incomplete cache retains prior selections. First offline install provisions only legacy Sol/Luna templates. Unconfirmed choices need live client evidence; models absent from a fresh catalog are not dispatched. Pins require a fresh compatible entry. The old `models set --sol gpt-6.2-sol --luna gpt-6-luna` pins the pair with automatic Astra. Triple pins survive temporary disappearance. `sol-luna-models.json` is separate from workflow state.
- `doctor` checks files, not online access. Start a new task after install or a switch (see `restartRequired`). Check for `{"schemaVersion":3,"workflow":"adaptive-multi-model"}` in `sol-luna-handoff.json`, selectable roles and a route like the one below. Actual model and effort require dispatch or request evidence; otherwise report unconfirmed.
- `assets/route.mjs` decides from structured coordinator evidence, not raw prose. It never invokes a model. Example in PowerShell: `'{"files":4}' | node ./skill/sol-luna-handoff/assets/route.mjs "$HOME/.codex"`.

```text
Route: Tier 2 | Strategy: direct | Scout: none | Planner: inline
Executor: Sol/Medium | Reviewer: conditional | Reason: bounded plugin | Runtime: unconfirmed
```

## Migration and verification

Only recognized managed 1.x/2.x content migrates; existing pair pins survive. Customized targets stop preflight; only exact allowlisted Terra agents are removed. Installation rolls back on failure, reinstall preserves mtimes and uninstall preserves unrelated agents and global rules. [Historical designs](docs/superpowers) are superseded.

```powershell
npm test
powershell -NoProfile -ExecutionPolicy Bypass -File ./test/install-agents.tests.ps1
```

Optional: `node ./test/codex-runtime.mjs "/absolute/path/to/codex"` inspects actual CLI model and effort requests against a loopback fixture in a temporary home. It does not test online entitlement, quality or quota. License: MIT.
