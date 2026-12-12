---
name: sol-luna-handoff
description: Use when creating, modifying, fixing, refactoring, reviewing, testing, configuring or documenting software or project artifacts.
---

# Adaptive project workflow

Only the coordinator routes. A delegated agent follows its bounded brief, reports evidence and stops; never launch a nested workflow. Optimize for a correct result at the lowest **total** planning, execution, handoff, verification and rework cost. Advance without routine confirmation; approvals still apply.

## Preflight (local, no network)

1. Resolve this Skill's absolute root and `CODEX_HOME` (default `~/.codex`). Expect `sol-luna-handoff.json` with exactly `{"schemaVersion":3,"workflow":"adaptive-multi-model"}`. A missing document selects this workflow. Use the full installer for exact managed v1/v2 migrations; report NEEDS_CONTEXT for malformed or customized state. Never edit global model defaults.
2. Run `node "$SKILL_ROOT/assets/model-policy.mjs" resolve "$CODEX_HOME"`. Read selected, installed, availability, reasons and changed. Stop on configuration errors. For a managed install with a pending model change, refresh within permission using `node "$SKILL_ROOT/scripts/installer.mjs" models refresh` or `scripts/install-agents.ps1 -AgentsOnly` and resolve again. If changes are out of scope, keep the installed configuration and restrict work to matching confirmed roles. Do not reinstall repeatedly.
3. Check selectable roles and the active client's model/effort list when exposed. Never infer entitlement from API support, a TOML, a cache, or a different CLI. Intersect that list with policy; reject absent/incompatible pins. If cache is stale/missing, retained models require live confirmation. When roles are stale, use the matching current context or a supported explicit model and effort under the same restrictions, otherwise exclude that role or request a new session. An advertised role is not proof of actual execution.
4. Preserve parent sandbox, approvals, network restrictions and billing. Planner, scout and review work is read-only; executors write only assigned workspace paths. TOML sandbox requests alone may not enforce isolation. If a required boundary is not enforceable, stop. Never opt into Fast, Ultrafast, Persistent, paid API, extra credits or elevated permissions to finish a task.

## Decide once, from evidence

Use `node "$SKILL_ROOT/assets/route.mjs" "$CODEX_HOME"` with one JSON object on stdin. This read-only decision helper does **not** start agents. Supply counts `files`, `lines`, `subsystems` when known, booleans `simple` (mechanical/local low risk), `acceptance` (explicit), and `risks`. Include `live` as a map of offered exact IDs to supported effort arrays when known, and `unavailable` as role names that cannot be used. Example:
```json
{"files":2,"lines":45,"subsystems":1,"simple":true,"acceptance":true,"risks":[]}
```

Classify in this order:

- **Tier 3**: more than 8 expected changed files or any of `architecture`, `unknown-cause`, `unbounded`, `security`, `permissions`, `migration`, `public-api`, `concurrency`, `state`, `destructive`, `deployment`, `compatibility`, `complex-ui`, `large-project`, `full-verification`. Include authentication/cryptography, data or dependency migrations, cross-module compatibility risk, async/state hazards and explicit full verification. Resolve ambiguity or mark unbounded.
- **Tier 1**: simple, at most 2 expected changed files, at most 100 expected changed lines, one subsystem and explicit acceptance. Unknown bounds fail this test. Typos, small config adjustments, local syntax fixes. Luna Low implements and self-verifies; Luna Medium if needed. No separate scout, plan, review or Astra. A cheaper capable current context may finish inline instead.
- **Tier 2**: other bounded tasks, including ordinary plugin, Java, UI, tests and limited refactors. One Sol Medium context plans inline, implements and tests. Set `lowRiskBrief` only for a predefined low-risk, separately checkable subtask suitable for Luna Medium. Use read-only `sol_compact_planner` (≤400 output tokens) only for a real unresolved bounded decision. Review only on failed/incomplete checks, scope drift or residual concern. Reclassify new architecture, unknown cause or integration risk before further edits.

Set `missingEvidence` only if targeted local inspection is insufficient (unclear cross-module chain, broad search or >500 log lines with a missing fact). Use at most one read-only Luna Low scout (≤250 output tokens); reuse its paths, symbols and findings. Recompute the route from its evidence, never repeat the scan.

**Tier 3 direct** by default: keep planning, experiments, implementation and full verification in one Astra Medium context. Use High for architecture, hard root causes, security or complex review. Set `coupled` when decisions depend on implementation feedback. For **handoff**, set `separable` only for independent phases with stable decisions and a real review benefit: read-only Astra High plans → Sol Medium (High for `difficultPlan`) implements → reuse the same Astra planner for read-only verification. Optional Luna work must be isolated and cheaper. If Astra is unavailable, use Sol High; if Sol is unavailable use suitable Astra or bounded Luna only, else report BLOCKED. Direct verification is mandatory, a separate reviewer is not. Set `independentReview` for required independent checks; `astra_planner` also serves as reviewer, with `sol_planner` as fallback. Set `reviewOnly` for review-only requests; never assign them a write role.

Prefer the matching active context; use the returned named role only for necessary delegation. Use fresh bounded briefs, not full history. Keep one owner per file; parallelize only disjoint, independently testable work with an integration owner. If a role is unavailable, record it and decide again without that role; never retry an unavailable role or reuse a rejected selection. If the helper reports blocked, stop and state the missing capability.

Emit a concise route **before** execution, e.g.:
`Route: Tier 2 | Strategy: direct | Scout: none | Planner: inline | Executor: Sol/Medium | Reviewer: conditional | Reason: bounded plugin | Runtime: unconfirmed`
Label the planned model separately from actual model/effort; confirm only from client dispatch or request evidence. Report deviations, fallback reason and session reload needs.

## Corrections and continuity

- Preserve a compact record: goal, confirmed requirements, files/owners, decisions, exclusions, completed changes, failed cause and evidence, acceptance criteria, check commands/results and open questions. For large work checkpoint it using the existing task/auto-resume mechanism, otherwise a task-local note. On resume inspect only new evidence and continue the unfinished step. No unrelated logs, full chat or source dumps.
- Stop before expanding scope (UPGRADE_NEEDED). For the affected subtask only, pass the same availability facts plus e.g. `{"failure":{"from":"luna/medium","cause":"tests","scope":"parser","corrections":0,"newEvidence":"failing empty-input assertion"}}` to the helper. Track the returned count per cause and scope across agents and replans. Allow **at most one** evidence-backed same-level correction for tests/acceptance, then escalate. Use `cross-module`, `architecture`, `unknown-cause`, `security` or `scope` to skip unsuitable rungs. Reclassify increased risk; never downgrade after editing.
- Optional ladder: Luna Low → Luna Medium → Sol Medium → Sol High → Astra Medium → Astra High. Never repeat a failed rung after escalation. Stop at exhaustion. For permission, approval, network, service, quota or billing blockers report the external dependency immediately. Emit `Escalation: Luna -> Sol | Reason: cross-module | Scope: parser only`.
- Verify fresh checks, diff and acceptance; Tier 3 includes integration, regression and failure paths. Report unresolved evidence. Execution summaries ≤300 output tokens plus relevant log paths. Where available record input, cached input, output, elapsed time, calls, corrections and measured usage; mark unknown subscription consumption unmeasured, never infer it from token prices.
