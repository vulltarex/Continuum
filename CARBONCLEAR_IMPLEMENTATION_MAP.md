# CarbonClear V4 — Team Implementation Map

**Repository:** [vulltarex/polihack-copy-paste](https://github.com/vulltarex/polihack-copy-paste)  
**Authoritative Baseline:** `origin/main` @ `532e4803f11ca53d0fac2d5425cc01bf76bba628`  
**Active Backlog:** 18 GitHub Issues (`#7`–`#24`) — 12 P0 Demo-Critical · 5 P0 Secondary · 1 P1 Conditional

---

## 0. Quickstart & Rules (All 4 Developers)

1. **Always branch from latest `origin/main`** (never push directly to `main`, never force push):
   ```bash
   git fetch origin
   git checkout -b <issue-nr>-<short-desc> origin/main
   ```
2. **Code tracks (`gemini`, `claude-1`, `claude-2`):** Require **Node.js `>= 24.14.0`** (built-in `node:sqlite`) and `npm ci`. Verify locally with `npm run typecheck` and `npm test`.
3. **Read your issue before coding:**
   ```bash
   gh issue view <issue-nr> --comments
   ```
4. **Stay strictly inside your file ownership zone.** If you need a change in another zone, comment in that owner's issue prefixed with `[gemini]`, `[claude-1]`, `[claude-2]`, or `[codex]`.
5. **Never block on unfinished dependencies:** Work against the shared port interfaces (`packages/shared/src/ports.ts`) using mocks until integration checkpoints.
6. **Never commit `.env*` or API keys.** Never modify frozen V4 recovery fixtures (`fixtures/buyer_fixture.json`, `fixtures/expected_results.json`, `fixtures/peers/*.json`, `tools/validate_fixture.py`).

---

## 1. Parallel Execution & Sync Map

```mermaid
flowchart LR
  subgraph G["Lane 1: gemini (Lead & Agentic)"]
    G7["#7 Hour-0 Contracts & Hardening"]
    G8["#8 A2A Spike + Peers + PolicyGateway"]
    G9["#9 LLM Client + Recovery & Neg Agents"]
    G10["#10 Shared Sourcing/Recovery Orchestrator"]
    G11["#11 Read-Only Assistant Backend (P0 Sec)"]
    G12["#12 Live 5-Process Wiring & Debug"]
    G7 --> G8
    G7 --> G9
    G8 --> G10
    G9 --> G10
    G9 --> G11
    G10 --> G12
  end

  subgraph C1["Lane 2: claude-1 (Full-Stack & UI)"]
    C13["#13 SQLite 6-Table + HITL Audit Fixes"]
    C14["#14 AG-UI Spike + Express + Hook"]
    C15["#15 Control Room Core UI (1280x720)"]
    C16["#16 Sourcing Entry + Offer/Plan Drawer (P0 Sec)"]
    C17["#17 Ask CarbonClear Widget + Polish (P0 Sec)"]
    C13 --> C14
    C14 --> C15
    C15 --> C16
    C15 --> C17
  end

  subgraph C2["Lane 3: claude-2 (Optimizer & QA)"]
    O18["#18 Deterministic Optimizer & CBAM"]
    O19["#19 Live E2E Acceptance Suite"]
    O20["#20 Security & Parity Audit Gate (P0 Sec)"]
    O21["#21 MCP Apps Routes (P1 Conditional)"]
    O18 --> O19
    O18 --> O20
    O19 --> O21
    O20 --> O21
  end

  subgraph CX["Lane 4: codex (BI & Pitch)"]
    P22["#22 docs/IDEA.md & Capability Map"]
    P23["#23 Market & 2026 Claim Audit (P0 Sec)"]
    P24["#24 6-Slide Pitch, 180s Script & QA"]
    P23 -.-> P22
    P23 -.-> P24
  end

  G7 -.-> C13
  G7 --> C14
  G7 -.-> O18
  C13 --> G12
  C14 --> G12
  O18 --> G12
  G11 -.-> G12
  G12 --> O19
  G8 --> O20
  C13 --> O20
  G12 -.-> P24
  C15 -.-> P24
```

### Integration Checkpoints
| Gate | When | Required Merged Issues | Exit Proof |
|---|---|---|---|
| **Gate 1 — Hour-0 Contracts** | ~45 min | `#7` | `npm run typecheck && npm test && python tools/validate_fixture.py` green; `claude-1` & `claude-2` rebase cleanly. |
| **Gate 2 — Protocol Spikes & Math** | H1–H4 | `#8`, `#13`, `#14`, `#18` | Real `@a2a-js/sdk` `buyer ↔ peer_B`, real `@ag-ui/*` `interrupt → F5 → resume`, and 100% `validate_fixture.py` parity verified. |
| **Gate 3 — Live Vertical Slice** | H4–H12 | `#9`, `#10`, `#12`, `#15`, `#19` | 5-process `npm run dev` runs `PO #1042` recovery (`B+C2 €377k`, 0d downtime, HITL → 2 local POs → `F5`) and `CN 72083800` sourcing end-to-end. |
| **Gate 4 — Pre-Freeze & Rehearsal** | H12–H24+ | `#11`, `#16`, `#17`, `#20`, `#22`, `#23`, `#24` | All audit regressions pass, `1280×720` projector clean, 3 timed rehearsals `< 180s`. *(Only start `#21` if Gate 4 is 100% green.)* |

---

## 2. Developer 1 — `gemini` (Gemini 4 Neon Ultra · Lead Engineer & Agentic Systems)

**Prerequisites:** Node `>= 24.14.0`, `npm ci`, Python 3, `gh auth login`, and a runtime **`GEMINI_API_KEY`** in local `.env` (never committed) for testing `LLM_MODE=live`.

**Execution Order:** `#7` *(merge FIRST)* → `#8` & `#9` *(parallel)* → `#10` & `#11` → `#12` *(live wiring)*

| Order | Issue | Priority | Size | Suggested Branch | Exclusive File Ownership | Deps | Verification |
|---:|---|---|---|---|---|---|---|
| **1 (Start Now)** | **[#7 — Shared Contract Hardening, Trusted PolicyGateway Contracts, Peer Env Isolation & AGENTS.md Alignment](https://github.com/vulltarex/polihack-copy-paste/issues/7)** | P0 Demo-Critical *(Hour-0 Gate)* | M | `7-shared-contracts-hardening` | `packages/shared/src/**`, `apps/api/src/gateway/policy-gateway.ts` *(stub align)*, `fixtures/sourcing_fixture.json`, `tools/dev-runner.mjs`, `AGENTS.md`, `docs/DECISIONS.md` *(append)*, `test/shared/confirmation-binding.test.ts` | None | `python tools/validate_fixture.py && npm run typecheck && npx vitest run test/shared test/a2a/privacy-leak.test.ts test/api/hitl-idempotency.test.ts test/optimizer/optimizer.test.ts` |
| **2a** | **[#8 — Real A2A v1.0 Protocol Spike (@a2a-js/sdk), Isolated Supplier Peers (B/C/D) & Server-State-Bound PolicyGateway](https://github.com/vulltarex/polihack-copy-paste/issues/8)** | P0 Demo-Critical | L | `8-a2a-peers-policy-gateway` | `apps/peers/src/**`, `apps/api/src/gateway/**`, `test/a2a/protocol.test.ts`, `test/a2a/privacy-leak.test.ts` | Hard: `#7` | `npx vitest run test/a2a && npm run typecheck` |
| **2b** | **[#9 — @google/genai LLM Client (LIVE & Badged REPLAY), RecoveryAgent Guardrail & Non-Hardcoded NegotiationAgent](https://github.com/vulltarex/polihack-copy-paste/issues/9)** | P0 Demo-Critical | L | `9-llm-agents-recovery-negotiation` | `packages/agents/src/{llm-client,prompts,recovery-agent,negotiation-agent,index}.ts`, `test/agents/bargaining.test.ts` | Hard: `#7` · Mock: `PolicyGatewayPort` | `npx vitest run test/agents/bargaining.test.ts && npm run typecheck` |
| **3** | **[#10 — Shared Sourcing & Recovery Workflow Orchestrator and Mode-Aware State Machine](https://github.com/vulltarex/polihack-copy-paste/issues/10)** | P0 Demo-Critical | L | `10-shared-workflow-orchestrator` | `apps/api/src/orchestrator/{state-machine.ts,recovery-workflow.ts}`, `test/agents/workflow-orchestration.test.ts` | Hard: `#7, #8, #9` · Mock: `#13, #14, #18` | `npx vitest run test/agents/workflow-orchestration.test.ts && npm run typecheck` |
| **4** | **[#11 — Read-Only Contextual AI Assistant Backend (ContextualAssistantPort & Deterministic Context Retriever)](https://github.com/vulltarex/polihack-copy-paste/issues/11)** | P0 Secondary | M | `11-contextual-assistant-backend` | `packages/agents/src/contextual-assistant.ts`, `packages/agents/src/index.ts` *(append)*, `test/agents/contextual-assistant.test.ts` | Hard: `#7, #9` | `npx vitest run test/agents/contextual-assistant.test.ts && npm run typecheck` |
| **5** | **[#12 — Cross-Component Live Wiring (apps/api/src/index.ts), 5-Process Stack Verification & Final Integration Debugging](https://github.com/vulltarex/polihack-copy-paste/issues/12)** | P0 Demo-Critical *(Gate 3)* | M | `12-live-stack-wiring` | `apps/api/src/index.ts` *(ONLY after `#14` merges)* + fixes in `gemini` files | Hard: `#10, #13, #14, #18` · Soft: `#11, #15–#17` | `python tools/validate_fixture.py && npm run typecheck && npm test` + live `npm run dev` |

**Key Guardrails for `gemini`:**
- In `#7`, keep `packages/shared` additions backwards-compatible so `npm run typecheck && npm test` passes on merge without touching `claude-1` or `claude-2` files.
- In `#8`, remember `@a2a-js/sdk@1.3.0` uses protobuf `$case: 'data'` on `Part`, numeric `Role.ROLE_USER` / `Role.ROLE_AGENT`, and v1.0 `supportedInterfaces` on `AgentCard`.
- Never let LLM-generated strings reach the A2A wire (`PolicyGateway` resolves `offerId`/`routeId`/`rfqId`/`materialSpec` strictly from trusted server state).

---

## 3. Developer 2 — `claude-1` (Claude 1 Pro · Full-Stack Engineer)

**Prerequisites:** Node `>= 24.14.0`, `npm ci`, `gh auth login`, browser with **`1280×720`** DevTools preset. *(No `GEMINI_API_KEY` needed — develops against `mock-ports.ts` until `#12`.)*

**Execution Order:** `#13` *(start now)* → `#14` → `#15` *(core demo ready)* → `#16` → `#17`

| Order | Issue | Priority | Size | Suggested Branch | Exclusive File Ownership | Deps | Verification |
|---:|---|---|---|---|---|---|---|
| **1 (Start Now)** | **[#13 — SQLite 6-Table Persistence (PersistencePort), HITL Integrity & actorId Idempotency Audit Fixes, and Sourcing/Recovery Ledger](https://github.com/vulltarex/polihack-copy-paste/issues/13)** | P0 Demo-Critical | M | `13-sqlite-hitl-audit-fixes` | `apps/api/src/db/{schema.sql,connection.ts,repository.ts,seed.ts}`, `apps/api/src/orchestrator/{rbac.ts,expiry.ts}`, `test/api/hitl-idempotency.test.ts` | Start now · Rebase on `#7` | `npx vitest run test/api/hitl-idempotency.test.ts && npm run typecheck` |
| **2** | **[#14 — Real AG-UI 1.0 SDK Spike (@ag-ui/*), Express API, REST/Q&A Endpoints & useCarbonClearRun Hook](https://github.com/vulltarex/polihack-copy-paste/issues/14)** | P0 Demo-Critical | L | `14-agui-express-api-hook` | `apps/api/src/index.ts`, `apps/api/src/routes/{agui.ts,api.ts,mock-ports.ts}`, `apps/web/src/state/useCarbonClearRun.ts`, `test/api/agui-stream.test.ts`, `test/api/hitl-idempotency.test.ts` *(resolve AG-UI todo)* | Hard: `#7, #13` · Mock: `#10, #11, #18` | `npx vitest run test/api && npm run typecheck` |
| **3** | **[#15 — Control Room Core Dashboard (1280×720): TopBar, PO #1042 Recovery, Offers vs Evaluated Plans, Inventory Chart & HITL Panel](https://github.com/vulltarex/polihack-copy-paste/issues/15)** | P0 Demo-Critical | L | `15-control-room-core-ui` | `apps/web/index.html`, `apps/web/src/{index.css,App.tsx}`, `apps/web/src/lib/format.ts`, `apps/web/src/components/ui/**`, `apps/web/src/components/{TopBar,IncidentPanel,AgentTimelineFeed,PlanComparisonTable,SupplierOffersStrip,InventoryChart,HitlApprovalCard,AuditDrawer}.tsx` | Hard: `#14` · Runs on `#14` mocks | `npm --workspace @carbonclear/web run build && npm run typecheck` + `1280×720` check |
| **4** | **[#16 — Initial Procurement Entry Workspace (Material Catalog & Sourcing Mode) and Rich Offer & Plan Inspection Drawer](https://github.com/vulltarex/polihack-copy-paste/issues/16)** | P0 Secondary | M | `16-sourcing-ui-detail-drawer` | `apps/web/src/components/{ProcurementEntryPanel,OfferPlanDetailDrawer}.tsx` + wiring in `App.tsx`, `TopBar`, `PlanComparisonTable`, `SupplierOffersStrip` | Hard: `#14, #15` | `npm --workspace @carbonclear/web run build && npm run typecheck` |
| **5** | **[#17 — Optional Expandable Contextual AI Chat Widget ("Ask CarbonClear") & 1280×720 Projector Polish](https://github.com/vulltarex/polihack-copy-paste/issues/17)** | P0 Secondary | S | `17-contextual-chat-widget` | `apps/web/src/components/ContextualChatWidget.tsx`, minor mount in `App.tsx` & `HitlApprovalCard.tsx`, `test/api/assistant-route.test.ts` | Hard: `#14, #15` · Soft: `#11, #16` | `npx vitest run test/api/assistant-route.test.ts && npm --workspace @carbonclear/web run build` |

**Key Guardrails for `claude-1`:**
- Keep **strictly 6 SQLite tables** (`requests`, `orders`, `offers`, `recovery_plans`, `approvals`, `audit_log`) — use nullable `recovery_plans.parent_order_id` + `workflow_mode` + `offer_terms_fingerprint` + `offers.metadata_json`.
- Fix ALL audit regressions in `#13`: add `actorId` to `computeApprovalOperationFingerprint`, revalidate ETA/CBAM/conditions/expiry/deadline/lot-step inside `BEGIN IMMEDIATE`, and add the sourcing over-allocation trigger.
- In `#14`, lock AG-UI 1.0 SSE (`Accept: text/event-stream`, `encodeSSE`, `res.flushHeaders()`) so Vite proxies live chunks without buffering.
- In `#15`–`#17`, protect the `664px` vertical budget at `1280×720`, keep `"Ask CarbonClear"` collapsed by default and gracefully degrading on `503`, and never allow approving partial/indicative/expired/over-budget offers.

---

## 4. Developer 3 — `claude-2` (Claude 2 Pro · Optimization & Reliability Engineer)

**Prerequisites:** Node `>= 24.14.0`, `npm ci`, **Python 3** (stdlib only), `gh auth login`. *(No `GEMINI_API_KEY` needed.)*

**Execution Order:** `#18` *(start now)* → `#20` *(audit regressions)* & `#19` *(live E2E)* → `#21` *(ONLY after 100% P0 freeze)*

| Order | Issue | Priority | Size | Suggested Branch | Exclusive File Ownership | Deps | Verification |
|---:|---|---|---|---|---|---|---|
| **1 (Start Now)** | **[#18 — Deterministic Plan Optimizer, CBAM/Inventory Engine, Generalized Bargaining Targets & Normal Sourcing Support](https://github.com/vulltarex/polihack-copy-paste/issues/18)** | P0 Demo-Critical | L | `18-deterministic-optimizer-cbam` | `packages/optimizer/src/**`, `test/optimizer/optimizer.test.ts`, `test/optimizer/normal-sourcing.test.ts` | Start now · Rebase on `#7` | `python tools/validate_fixture.py && npx vitest run test/optimizer && npm run typecheck` |
| **2** | **[#20 — Independent Security, HITL Tampering & Audit Regression Suite + Cross-Language Fixture Parity Gate](https://github.com/vulltarex/polihack-copy-paste/issues/20)** | P0 Secondary *(Pre-Freeze Gate)* | M | `20-audit-regression-parity-suite` | `test/e2e/audit-regressions.test.ts` | Hard: `#7, #8, #13, #18` · Soft: `#11` | `npx vitest run test/e2e/audit-regressions.test.ts && python tools/validate_fixture.py` |
| **3** | **[#19 — End-to-End Acceptance Suite: PO #1042 Recovery, Q&A Fallbacks & Normal Initial Sourcing Flows](https://github.com/vulltarex/polihack-copy-paste/issues/19)** | P0 Demo-Critical *(Gate 3)* | M | `19-e2e-recovery-sourcing-flows` | `test/e2e/recovery-flow.test.ts`, `test/e2e/normal-sourcing-flow.test.ts` | Hard: `#10, #12, #14, #18` *(can scaffold early against `#14`+`#18`)* | `npx vitest run test/e2e/recovery-flow.test.ts test/e2e/normal-sourcing-flow.test.ts` |
| **4 (Bonus Only)** | **[#21 — MCP Apps Route Risk Server (apps/mcp-routes) & ROUTE_BLOCKED Corridor Evaluation](https://github.com/vulltarex/polihack-copy-paste/issues/21)** | P1 Conditional *(LOCKED until P0 freeze)* | M | `21-p1-mcp-routes-server` | `apps/mcp-routes/**`, `test/e2e/mcp-routes.test.ts` | Hard: **100% P0 freeze** (`#12, #15, #18, #19, #20`) | `npx vitest run test/e2e/mcp-routes.test.ts` |

**Key Guardrails for `claude-2`:**
- Exact frozen V4 cent-for-cent targets: Benchmark `A` `€345k`/`€665k` (4d), `B1+C1` `€369.5k`/`€529.5k` (2d), `B1+D1` `€383k` (`€363.5k` ex-CBAM → `€6k` CBAM flip), `B1+C2` `€385k → €377k` (0d, 50t buffer, `-€8k` savings, `+€288k` net benefit vs A), `€370k` fallback → `B1+C1`, `B = 150 t` → 0 continuity plans + `C1+D1_300_200` (`€351.5k`, 3d).
- Never double shared lot `C-LOT-EAF-2026` (`300 t` max across `C1`/`C2`); never fabricate a benchmark in normal sourcing (`benchmarkA = null`, `netBenefitVsBenchmarkCents = null`); never double-count `-€8,000` inside `+€288,000`.
- **DO NOT touch `#21`** while any P0 issue is still open.

---

## 5. Developer 4 — `codex` (Codex Plus · Business Intelligence & Pitch Lead)

**Prerequisites:** `gh auth login`, web access for 2026 primary-source verification, slide deck tool + stopwatch for `< 180s` rehearsals. *(Zero code, Node, or API-key prerequisites.)*

**Execution Order:** `#23` & `#22` *(start both immediately)* → `#24` *(draft immediately; finalize after Gate 3 live app review)*

| Order | Issue | Priority | Size | Suggested Branch | Exclusive File Ownership | Deps | Verification |
|---:|---|---|---|---|---|---|---|
| **1a (Start Now)** | **[#23 — Market, Competitor & Commercial Positioning Dossier + 2026 External Factual Claim Audit](https://github.com/vulltarex/polihack-copy-paste/issues/23)** | P0 Secondary | M | `23-market-claim-audit` | `docs/pitch/MARKET_AND_CLAIM_AUDIT.md` | None | Verify every `[V]` URL, date, `[S]`/`[H]` label, and anti-overclaim redline |
| **1b (Start Now)** | **[#22 — Finalize docs/IDEA.md: Procurement-to-Recovery Narrative, Full Capability Mapping & Judging Checklist Alignment](https://github.com/vulltarex/polihack-copy-paste/issues/22)** | P0 Demo-Critical | M | `22-idea-capability-mapping` | `docs/IDEA.md` | None · Soft sync: `#23, #16, #17, #21` | Audit 1:1 against `docs/CHALLENGE.md` checklist & `fixtures/expected_results.json` |
| **2** | **[#24 — Finalize 6-Slide Pitch Deck, Timed 180s Recovery-First Demo Narration, Jury Q&A Playbook & Pre-Freeze Commercial Review](https://github.com/vulltarex/polihack-copy-paste/issues/24)** | P0 Demo-Critical | L | `24-pitch-demo-qa-review` | `docs/pitch/{PITCH.md,QA_PLAYBOOK.md,DEMO_COMMERCIAL_REVIEW.md}` | Draft now · Live review after `#12, #15–#17` | 3 timed live rehearsals `< 180s` on `1280×720` logged in `DEMO_COMMERCIAL_REVIEW.md` |

**Key Guardrails for `codex`:**
- Always label **BMW** explicitly as an **illustrative customer scenario `[S]`** — never imply a customer, pilot, or endorsement.
- Never claim competitors like **Prewave** "only send alerts" — use honest 2026 positioning.
- Keep the 180-second live demo **recovery-first** from the independent `PO #1042` entry point (trigger recovery at end of Slide 2 so Slide 3 runs over live AG-UI/A2A streaming with zero dead air); stage initial sourcing and `"Ask CarbonClear"` for Q&A.
- **Honesty Rule:** Never put an MCP Apps badge on Slide 6 unless `#21` is genuinely live-wired and passing tests before code freeze.
