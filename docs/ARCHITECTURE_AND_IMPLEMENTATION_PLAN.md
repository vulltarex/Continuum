# CarbonClear (V4) — Architectural Plan & Parallel Implementation Orchestration

**PoliHack v.20 (WebDev with AI) · Frozen V4 Implementation Blueprint · 5 December 2026**  
**Source of Truth:** [`research/carbonclear_final_model_v4_pe_cerinta.md`](../research/carbonclear_final_model_v4_pe_cerinta.md) · [`docs/CHALLENGE.md`](./CHALLENGE.md) · [`AGENTS.md`](../AGENTS.md)  
**Team Execution Lanes:** 4 Parallel Agents — **Gemini 4 Neon Ultra** (`gemini`, Lead Engineer & Agentic Systems / Contract Owner), **Claude 1 Pro** (`claude-1`, Full-Stack Engineer), **Claude 2 Pro** (`claude-2`, Optimization & Reliability Engineer), **Codex Plus** (`codex`, Business Intelligence & Pitch Lead)  
**Operational Supersession Note:** This updated team ownership matrix explicitly supersedes the earlier team allocation in [`research/carbonclear_final_model_v4_pe_cerinta.md`](../research/carbonclear_final_model_v4_pe_cerinta.md) (recorded in [`docs/DECISIONS.md`](./DECISIONS.md)) while preserving the frozen V4 Final document byte-for-byte.  
**Pitch:** *"CarbonClear keeps factories running — within budget, including the cost of carbon."*

> **Branch `guse` Sync Status:**  
> Branch `guse` is cut directly from `origin/main` (`9ec9c9a`), already includes the updated [`AGENTS.md`](../AGENTS.md), [`docs/ARCHITECTURE.md`](./ARCHITECTURE.md), [`docs/IDEA.md`](./IDEA.md), [`docs/PROTOCOLS.md`](./PROTOCOLS.md), [`docs/DECISIONS.md`](./DECISIONS.md), and [`README.md`](../README.md), and contains the exact monorepo scaffold, frozen shared contracts, V4 isolated fixtures, and standalone Python arithmetic validator (`tools/validate_fixture.py`).  
> All commercial quantities, prices, routes, ETAs, and CBAM rates in the hackathon demo are synthetic fixtures and must be clearly labeled as simulated in the UI and pitch.

---

## 0. Executive Control Summary & Frozen V4 Constraints

CarbonClear is an **agent-native autonomous supply chain recovery system** for European industrial manufacturers facing simultaneous disruption risk and definitive 2026 CBAM carbon border costs. When an active steel order (`PO #1042`, 500 t hot-rolled coil `CN 72083800`) is disrupted, the system parses an unstructured alert, verifies PO release evidence, runs parallel non-binding **A2A v1.0** discovery across 3 pre-qualified independent supplier peers, deterministically optimizes **supplier × route × quantity × CBAM × daily inventory**, conducts non-hardcoded autonomous **A2A** bargaining under a strict **Policy Gateway**, and streams real-time progress plus a revision-bound **AG-UI 1.0** Human-in-the-Loop (HITL) approval card into a `1280×720` Control Room UI.

### Frozen P0 Scope
- **Single Primary Workflow:** Recovery of existing pre-seeded order `PO #1042` in SQLite (no greenfield initial procurement workflow).
- **2 LLM Roles Only:** `Recovery Agent` and `Negotiation Agent` (all arithmetic, inventory simulation, CBAM lookup, state transitions, policy checks, and SQLite mutations are **100% deterministic code**).
- **3 Independent A2A v1.0 Supplier Peers:** `peer_B`, `peer_C`, `peer_D`, running as separate OS processes with isolated JSON data and private commercial policies.
- **6 SQLite Tables:** `requests`, `orders`, `offers`, `recovery_plans`, `approvals`, `audit_log`.
- **2 Mandatory P0 Protocols:** `A2A v1.0` (`@a2a-js/sdk@1.3.0`) + `AG-UI 1.0` (`@ag-ui/core@1.0.5`, `@ag-ui/encoder@1.0.5`, `@ag-ui/client@1.0.5`).
- **Conditional P1 Protocol:** `MCP via MCP Apps` (`apps/mcp-routes` + `ROUTE_BLOCKED` incident type) — strictly gated behind 100% P0 acceptance freeze.

### Reconciliation of V4 Rules & Sponsor Training Harness Rules (`AGENTS.md`)

| Mandate | Concrete Architectural Enforcement |
|---|---|
| **V4 Rule 1: No hardcoded bargaining** | `NegotiationAgent` inspects Phase-1 indicative quotes and `commercial_terms_text`, computes internal target ceilings per line, and may send counteroffers to B, C2, and/or D1. C2 and D1 are wired to respond `FIRM_QUOTE / REJECT`; B evaluates its private floor (`€820/t` for full `200 t`, dispatch only after approval). No supplier ID or price (`€820`) is hardcoded in the orchestrator. |
| **V4 Rule 2: Single expiry mechanism** | Real `15-minute` TTL (`expires_at = issued_at + 900_000 ms`) stored in SQLite `offers` and `recovery_plans`, plus one explicit test trigger (`Simulate Quote Expiry` / `POST /api/dev/expire-offers`) for Q&A. No dual "demo clock vs live clock" hacks. |
| **V4 Rule 3: Real protocol spikes first** | H0.5–H4 enforces live SDK verification spikes (`@ag-ui/*` interrupt→refresh→resume and `@a2a-js/sdk` `AgentCard` + `SendMessage`) before parallel feature integration. |
| **Harness Rule 1: Code owns rules & math** | LLM agents never compute totals, CBAM, or downtime; they invoke narrow deterministic tools (`packages/optimizer`, `PolicyGateway`). |
| **Harness Rule 2: Risk-tiered HITL** | Reading state and non-binding A2A RFQs run autonomously; irreversible local PO writes require explicit human approval bound to `plan_id + revision + plan_hash + expires_at`. |
| **Harness Rule 3: Narrow typed tools** | `RecoveryAgent` has 2 narrow tools; `NegotiationAgent` has 3 narrow tools; zero generic "execute anything" tools. |
| **Harness Rule 4: Server-enforced roles & audit** | `Achizitor` (`€200,000` approval cap) vs `Aprobator financiar` (unlimited cap) verified in SQLite approval transaction (`HTTP 403` on breach); every state mutation appends `audit_log` with `actor_type` (`user` / `agent` / `system` / `peer`). |

---

# Part I — System Architecture Plan

## 1. Service Topology & Runtime Process Map

CarbonClear adopts the separation of concerns from the sponsor reference architecture (`docs/ARCHITECTURE.md`) while keeping the buyer runtime cohesive (avoiding unnecessary internal microservice hops between the orchestrator and domain persistence):

```mermaid
flowchart TD
  U["Browser UI — 1280x720 Control Room<br/>(apps/web · React 19 + Vite :5173)"]

  subgraph API["Core Buyer Backend (apps/api · Express :4000)"]
    AGUI["AG-UI 1.0 SSE Transport<br/>POST /ag-ui/run · EventEncoder"]
    ORCH["Deterministic Orchestrator<br/>State Machine · HITL Interrupt/Resume · RBAC"]
    DB["Domain Ledger & SQLite (node:sqlite)<br/>6 Tables · Idempotent PO Transaction"]
    OPT["Deterministic CBAM & Plan Optimizer<br/>(packages/optimizer · Integer Cents)"]
    AGENTS["2 LLM Roles (packages/agents)<br/>RecoveryAgent · NegotiationAgent"]
    GW["Deterministic Policy Gateway<br/>Zod Allowlist · Leak Guard · @a2a-js/sdk Client"]
  end

  subgraph PEERS["Isolated External Supplier Processes (@a2a-js/sdk Server)"]
    PB["Peer B Process (:4101)<br/>EU Warehouse · peer_B.json"]
    PC["Peer C Process (:4102)<br/>Non-EU EAF Verified · peer_C.json"]
    PD["Peer D Process (:4103)<br/>Non-EU BOF Default · peer_D.json"]
  end

  MCP["Optional P1: MCP Apps Server (:4200)<br/>apps/mcp-routes · ui://route-map"]

  U <-->|"AG-UI 1.0 SSE (POST /ag-ui/run)<br/>+ REST (/api/state, /api/dev/*)"| AGUI
  AGUI --> ORCH
  ORCH <--> DB
  ORCH --> AGENTS
  AGENTS -->|"Narrow Tool Calls"| OPT
  AGENTS -->|"Narrow Tool Calls"| GW
  GW -->|"A2A v1.0 JSON-RPC (Discovery & Bargaining)<br/>NO budget, NO downtime cost, NO rival quotes"| PB
  GW -->|"A2A v1.0 JSON-RPC"| PC
  GW -->|"A2A v1.0 JSON-RPC"| PD
  OPT -.->|"P1 Conditional Only"| MCP
  MCP -.->|"P1 Embedded ui:// Frame"| U
```

### Runtime Process Inventory

| Process | Default Port | Entrypoint | Owned Config / Storage | Protocol Boundary |
|---|---|---|---|---|
| **`web`** | `5173` | `apps/web` (Vite dev server; proxies `/ag-ui` and `/api` to `:4000`) | None (browser state hydrated from server snapshot) | `AG-UI 1.0` (`@ag-ui/client` / SSE) + REST `/api/*` |
| **`api`** | `4000` | `apps/api/src/index.ts` | `data/carbonclear.db` (SQLite), `fixtures/buyer_fixture.json` | Exposes `POST /ag-ui/run`, `/api/*`; calls peers via `A2A v1.0` |
| **`peer-b`** | `4101` | `apps/peers/src/cli.ts --peer B` | `fixtures/peers/peer_B.json` ONLY | Exposes `/.well-known/agent-card.json` + `POST /a2a/jsonrpc` |
| **`peer-c`** | `4102` | `apps/peers/src/cli.ts --peer C` | `fixtures/peers/peer_C.json` ONLY | Exposes `/.well-known/agent-card.json` + `POST /a2a/jsonrpc` |
| **`peer-d`** | `4103` | `apps/peers/src/cli.ts --peer D` | `fixtures/peers/peer_D.json` ONLY | Exposes `/.well-known/agent-card.json` + `POST /a2a/jsonrpc` |
| **`mcp-routes`** *(P1)* | `4200` | `apps/mcp-routes/src/index.ts` | Read-only route catalog fixture | MCP Streamable HTTP + `ui://` resource *(P1 only)* |

---

## 2. Verified Technology Stack & Dependency Ledger

Verified against the local workspace (`Node v24.14.0`, `npm 11.9.0`, `Python 3.13.14`) and the live npm registry on 2026-12-05:

| Layer | Package / Tool | Version / Notes | Why Selected |
|---|---|---|---|
| **Runtime & Language** | Node.js `v24.14.0` + TypeScript `5.x` | Native ESM (`"type": "module"`), npm workspaces | Uniform TS contracts shared across `api`, `peers`, `optimizer`, `agents`, and `web`. |
| **Database** | Built-in `node:sqlite` (`DatabaseSync`) | Experimental-free in Node 24.14; zero native C++ addons | Eliminates `better-sqlite3` node-gyp build failures across Windows & macOS laptops. |
| **A2A v1.0 Protocol** | `@a2a-js/sdk` | `1.3.0` (verified on npm) | Official JS/TS A2A server (`A2AExpressApp`, `agentCardHandler`, `jsonRpcHandler`, `DefaultRequestHandler`, `InMemoryTaskStore`) and client (`ClientFactory`). |
| **AG-UI 1.0 Protocol** | `@ag-ui/core`, `@ag-ui/encoder`, `@ag-ui/client` | `1.0.5` (verified on npm) | Official typed events (`RUN_STARTED`, `STEP_*`, `TOOL_CALL_*`, `STATE_SNAPSHOT`, `RUN_FINISHED` with `outcome.type = "interrupt"` + `resume`). |
| **HTTP & Validation** | `express`, `cors`, `zod` | Express 4/5 + Zod 3.x | Matches `@a2a-js/sdk/server/express` and enforces strict schemas at every API & A2A gateway boundary. |
| **LLM Provider** | `@google/genai` (or OpenAI-compatible HTTP adapter) | Abstracted behind `LlmClient` interface | Supports Gemini Flash/Pro with native function calling **and** deterministic fixture-replay mode (`REPLAY MODE` badged in UI) for CI/offline backup. |
| **Frontend** | `react` (19), `react-dom`, `vite`, `tailwindcss` (v4), `lucide-react` | Optimized for `1280×720` | Rapid, sharp Control Room UI with zero runtime styling bloat. |
| **Testing & Fixture Validator** | `vitest`, `tsx`, `concurrently`, `python` (stdlib only) | Zero Python dependencies | Fast TS unit/integration tests + independent Python arithmetic validator (`tools/validate_fixture.py`). |

### Proposed `docs/DECISIONS.md` Append Snippet (`AGENTS.md` Rule #4)
> Per `AGENTS.md`, adding dependencies requires team awareness. Append this single line to `docs/DECISIONS.md` at H0 when Issue #1 lands:
> ```text
> - 2026-12-05 12:00 · echipa · Stack înghețat V4: Node 24 + TypeScript workspaces, node:sqlite (built-in), @a2a-js/sdk@1.3.0, @ag-ui/core+@ag-ui/encoder+@ag-ui/client@1.0.5, Express, Zod, React+Vite+Tailwind, Vitest · protocoale reale A2A+AG-UI fără dependențe C++ native · #1
> ```

---

## 3. Trust Boundaries, Capability Mapping & Server-Side RBAC

### Architectural Security & Harness Invariants
1. **Agents Cannot Touch SQLite Directly:** `packages/agents` has zero database imports. Every mutation passes through `apps/api/src/db/` repositories invoked by the deterministic Orchestrator.
2. **Agents Cannot Access the Network Directly:** `packages/agents` has zero `fetch` / `ClientFactory` imports. All outbound A2A calls execute through `PolicyGateway`, which constructs payloads from strict Zod allowlists.
3. **Outbound Privacy / Leak Prevention:** `PolicyGateway` constructs outbound A2A payloads strictly via allowlisted typed builders (`packages/shared/src/a2a-contracts.ts`), eliminates arbitrary LLM-generated outbound `justification` prose (retaining `internalRationale` exclusively in internal audit records), represents commercial conditions using structured validated fields (`StructuredCommercialConditionsSchema`), and never falsely rejects legitimate numeric commercial prices (e.g. `€800/t`, `€835/t`) while guaranteeing raw budget, internal negotiation ceilings, downtime costs, and competitor offers are never transmitted.
4. **Untrusted External Input:** Supplier text (`commercial_terms_text`, counteroffer notes) is persisted and wrapped inside untrusted data delimiters (`<untrusted_supplier_quote>`) before entering `NegotiationAgent`'s prompt context — never treated as system instructions.
5. **Server-Side RBAC Caps:** Demo authentication uses signed/scoped session headers (`x-demo-actor-id`, `x-demo-role`), validated on every approval request:
   - `Achizitor` (`procurement_mgr`): can edit demo scenarios within policy, trigger recovery, inspect offers, and approve plans up to **`€200,000`** (`20_000_000` cents). Attempting to approve the `€377,000` plan as `Achizitor` is **rejected on the server (`403 ROLE_LIMIT_EXCEEDED`)**.
   - `Aprobator financiar` (`finance_approver`): authorized to approve/reject recovery plans above `€200,000` (required for the winning `€377,000` plan and fallback `€369,500` plan).

### Capability Mapping → Enforcement & Code Boundary

| Capability (V4 Sec. 8) | Exercised By | Server / Code Enforcement Boundary |
|---|---|---|
| **1. Define budget (`€380k`), initial stock, consumption & crisis rules** | **User Only** | `POST /api/dev/scenario` (user session only); Agents receive read-only policy (`NegotiationAgent` never receives raw `budget_cents` or `downtime_cost_cents_per_day`). |
| **2. Confirm release / cancellation of PO #1042** | **User Only** | Pre-seeded `release_evidence_json` or user clarification reply (`NEEDS_CLARIFICATION` resume); agents cannot mutate `release_evidence` or auto-cancel PO #1042. |
| **3. Parse incident notice & trigger recovery** | **User + Agent** | User submits notice via `POST /ag-ui/run`; `RecoveryAgent` executes `record_incident_diagnosis` or `request_human_clarification`. |
| **4. Route lookup, CBAM calculation, inventory simulation & optimization** | **User + Agent** | Deterministic functions in `packages/optimizer` (`simulateInventory`, `enumerateCandidatePlans`); `User` can toggle ex-CBAM counterfactual view in UI without mutating committed plan. |
| **5. Send non-binding RFQs & negotiate counteroffers (A2A)** | **Agent executes, User controls** | `PolicyGateway` executes `@a2a-js/sdk` `SendMessage` against `peer_B/C/D`; user can abort/reset run or reject resulting plan. |
| **6. Approve final recovery plan & authorize procurement** | **User Only (HITL)** | `POST /ag-ui/run` with AG-UI `resume[]`; server validates `plan_id`, `revision`, `plan_hash`, `expires_at > now`, and `actor_role === 'Aprobator financiar'` for totals `> €200,000`. |
| **7. Create / update local POs & audit log in SQLite (CRUD)** | **Backend / Agent (HITL-gated)** | `RecoveryAgent` transitions PO #1042 to `AT_RISK`; **ONLY** HITL approval commits the 2 replacement local POs (`CREATED_LOCAL`) inside one SQLite `BEGIN IMMEDIATE` transaction. |

---

## 4. Monorepo Directory Structure & Zero-Overlap Ownership

Each folder and module maps cleanly to an exclusive owner so all 4 agents work concurrently with zero merge conflicts. **Gemini 4 Neon Ultra (`gemini`) owns shared contract changes (`packages/shared/**`); other agents must coordinate contract changes through the integration owner.**

```text
carbonclear/
├── package.json                        # [Neon — Lead & Contract Owner] npm workspaces + scripts
├── package-lock.json                   # [Neon — Lead & Contract Owner] reproducible lockfile (npm ci)
├── tsconfig.base.json                  # [Neon — Lead & Contract Owner] shared strict TS config
├── vitest.config.ts                    # [Neon — Lead & Contract Owner] workspace test config
├── .env.example                        # [Neon — Lead & Contract Owner] GEMINI_API_KEY, LLM_MODE, ports
│
├── fixtures/                           # [Neon — Lead & Contract Owner] V4 synthetic reference data
│   ├── buyer_fixture.json              # PO #1042, budget €380k, benchmark A, default & ambiguous notices
│   ├── expected_results.json           # Exact V4 cents/EUR truth table for CI & Python validator
│   └── peers/                          # Isolated per-process peer configs (NEVER shipped to web/api)
│       ├── peer_B.json                 # EU warehouse: 200t, Day 1, €860 -> min €820 (200t conditional)
│       ├── peer_C.json                 # Non-EU EAF verified: 300t shared lot, C1 Day 8 €660, C2 Day 5 €685, CBAM €25
│       └── peer_D.json                 # Non-EU BOF default: 300t, D1 Day 5 €665, CBAM €65
│
├── tools/
│   ├── validate_fixture.py             # [Verified by Claude 2 Pro] Stdlib Python V4 arithmetic truth check
│   └── dev-runner.mjs                  # [Neon — Lead & Integration] Loads .env + launches peers B/C/D + api + web
│
├── packages/
│   ├── shared/                         # [Neon — Contract Owner] Frozen DTOs, validation, Zod schemas, Port interfaces
│   │   ├── package.json
│   │   └── src/
│   │       ├── index.ts
│   │       ├── types.ts                # MoneyCents, RequestConfig, OfferDto + OfferConfirmationBinding, EvaluatedPlan
│   │       ├── validation.ts           # Single-clock 15m TTL ISO validation + confirmed offer quantity/route binding
│   │       ├── a2a-contracts.ts        # Strict allowlisted A2A schemas, structured conditions & builders
│   │       ├── agui-contracts.ts       # CarbonClearUiState snapshot & HITL interrupt/resume payload types
│   │       └── ports.ts                # OptimizerPort, PolicyGatewayPort, AgentRuntimePort, PersistencePort, RecoveryWorkflowPort, WorkflowEventSink
│   │
│   ├── optimizer/                      # [Claude 2 Pro — Optimization & Reliability] 100% deterministic math & CBAM engine
│   │   ├── package.json
│   │   └── src/
│   │       ├── index.ts
│   │       ├── inventory.ts            # Days 0-11 simulation (50t/day, deficit detection, buffer)
│   │       ├── cbam.ts                 # Deterministic 2026 CBAM lookup (€0/€25/€65) + ex-CBAM counterfactual
│   │       ├── planner.ts              # Enumerates <=2 suppliers, 1 route/supplier, shared lotId guard, confirmed binding, 3 flags
│   │       └── bargaining-targets.ts   # Internal per-line max allowable price (e.g. B <= €835/t)
│   │
│   └── agents/                         # [Neon — Lead Engineer & Agentic Systems] 2 LLM Roles + Replay/Live Adapter
│       ├── package.json
│       └── src/
│           ├── index.ts
│           ├── llm-client.ts           # Gemini/OpenAI tool-calling adapter + explicit REPLAY MODE
│           ├── recovery-agent.ts       # Role 1: incident parser, PO release check, NEEDS_CLARIFICATION guardrail
│           ├── negotiation-agent.ts    # Role 2: multi-supplier flexibility analysis, non-hardcoded counteroffers
│           └── prompts.ts              # Strict system prompts + untrusted-data XML delimiters
│
├── apps/
│   ├── api/                            # Split strictly between Claude 1 Pro (Transport/DB/AG-UI/HITL) & Neon (Workflow/Gateway)
│   │   ├── package.json                # [Claude 1 Pro]
│   │   └── src/
│   │       ├── index.ts                # [Claude 1 Pro] Express bootstrap (:4000) + startup seed + wiring
│   │       ├── db/                     # [Claude 1 Pro] SQLite 6 tables & transactional persistence
│   │       │   ├── schema.sql          # Exact 6 SQLite tables + confirmed_qty_t + operation_fingerprint + cross-run trigger
│   │       │   ├── connection.ts       # node:sqlite DatabaseSync + WAL + migration/seed
│   │       │   └── repository.ts       # PersistencePort + BEGIN IMMEDIATE HITL & cross-run idempotency
│   │       ├── gateway/                # [Neon — Lead Engineer & Agentic Systems] PolicyGateway + @a2a-js/sdk client
│   │       │   └── policy-gateway.ts   # Strict allowlist outbound builders, internal audit split, parallel A2A dispatch
│   │       ├── orchestrator/
│   │       │   ├── state-machine.ts    # [Neon] DETECTED -> ... -> AWAITING_APPROVAL -> COMMITTED_LOCAL transitions
│   │       │   ├── recovery-workflow.ts# [Neon] RecoveryWorkflowPort: diagnosis, discovery, optimization, bargaining, confirmation
│   │       │   ├── expiry.ts           # [Claude 1 Pro] Strict single-clock 15-min TTL + Simulate Quote Expiry mutation
│   │       │   └── rbac.ts             # [Claude 1 Pro] Server-side Achizitor (<=€200k) vs Aprobator financiar enforcement
│   │       └── routes/                 # [Claude 1 Pro] HTTP & AG-UI transport
│   │           ├── agui.ts             # POST /ag-ui/run (EventEncoder SSE + WorkflowEventSink + HITL interrupt/resume)
│   │           └── api.ts              # /api/health, /api/state, /api/dev/scenario, /api/dev/expire-offers, /api/dev/reset
│   │
│   ├── peers/                          # [Neon — Lead Engineer & Agentic Systems] 3 Independent A2A v1.0 Processes
│   │   ├── package.json
│   │   └── src/
│   │       ├── cli.ts                  # Boots peer B (:4101), C (:4102), or D (:4103) from isolated JSON
│   │       ├── server.ts               # @a2a-js/sdk A2AExpressApp (AgentCard + JSON-RPC SendMessage)
│   │       └── policy-engine.ts        # Private peer evaluation (min price, full-lot rule, firm quotes, route confirmations)
│   │
│   ├── web/                            # [Claude 1 Pro — Full-Stack Engineer] Complete Control Room UI + AG-UI client
│   │   ├── package.json
│   │   ├── index.html
│   │   ├── vite.config.ts              # Proxy /ag-ui & /api -> http://localhost:4000
│   │   └── src/
│   │       ├── state/                  # AG-UI SSE client, reconnect, refresh hydration, interrupt resume
│   │       │   └── useCarbonClearRun.ts
│   │       └── components/             # 1280x720 projector-ready Control Room UI
│   │           ├── TopBar.tsx
│   │           ├── IncidentPanel.tsx
│   │           ├── AgentTimelineFeed.tsx
│   │           ├── PlanComparisonTable.tsx
│   │           ├── InventoryChart.tsx
│   │           ├── HitlApprovalCard.tsx
│   │           └── AuditDrawer.tsx
│   │
│   └── mcp-routes/                     # [Claude 2 Pro — P1 CONDITIONAL ONLY] MCP Apps route risk visualizer (deferred past P0)
│
├── test/                               # Parallel test suites mapped to owners
│   ├── a2a/protocol.test.ts            # [Neon]
│   ├── a2a/privacy-leak.test.ts        # [Neon]
│   ├── agents/bargaining.test.ts       # [Neon]
│   ├── api/hitl-idempotency.test.ts    # [Claude 1 Pro]
│   ├── optimizer/optimizer.test.ts     # [Claude 2 Pro]
│   └── e2e/recovery-flow.test.ts       # [Claude 2 Pro + Neon Integration Owner]
│
└── docs/
    ├── CHALLENGE.md                    # Existing
    ├── DECISIONS.md                    # Existing (append-only)
    ├── IDEA.md                         # [Codex Plus — Business Intelligence & Pitch Lead] Purpose, positioning, validation
    ├── ARCHITECTURE_AND_IMPLEMENTATION_PLAN.md  # This document
    └── pitch/                          # [Codex Plus — Business Intelligence & Pitch Lead] 6-slide deck, 180s script, Q&A playbook
```

> **Clean File-Level Boundary inside `apps/api` (Neon vs. Claude 1 Pro):**  
> - **Gemini 4 Neon Ultra (`gemini`)** owns `apps/api/src/gateway/policy-gateway.ts`, `apps/api/src/orchestrator/state-machine.ts`, and `apps/api/src/orchestrator/recovery-workflow.ts` exclusively.  
> - **Claude 1 Pro (`claude-1`)** owns `apps/api/package.json`, `apps/api/src/index.ts`, `apps/api/src/db/**`, `apps/api/src/routes/**`, `apps/api/src/orchestrator/rbac.ts`, and `apps/api/src/orchestrator/expiry.ts` exclusively.  
> - They integrate strictly through `RecoveryWorkflowPort`, `PersistencePort`, `WorkflowEventSink`, and `PolicyGatewayPort` exported by `packages/shared`. Neither edits the other's files.  
> - **Claude 1 Pro** owns the entire `apps/web/**` workspace (both `src/state/useCarbonClearRun.ts` and all React components).  
> - **Codex Plus (`codex`)** owns market research verification, positioning, business model, `docs/pitch/**`, and business value review — never critical-path application code.

---

## 5. Data Architecture — Exact 6-Table SQLite Schema & HITL Transaction

### 5.1 Complete SQLite DDL (`apps/api/src/db/schema.sql`)

```sql
PRAGMA journal_mode = WAL;
PRAGMA foreign_keys = ON;

-- 1. Active procurement crisis configuration & economic constraints
CREATE TABLE IF NOT EXISTS requests (
  id TEXT PRIMARY KEY,
  cn_code TEXT NOT NULL,                        -- '72083800'
  material_spec TEXT NOT NULL,
  required_qty_t INTEGER NOT NULL,              -- 500
  initial_stock_t INTEGER NOT NULL,             -- 100
  daily_consumption_t INTEGER NOT NULL,         -- 50
  horizon_days INTEGER NOT NULL,                -- 12 (Days 0..11)
  budget_cents INTEGER NOT NULL,                -- 38000000 (€380,000)
  downtime_cost_cents_per_day INTEGER NOT NULL, -- 8000000 (€80,000/day)
  max_suppliers INTEGER NOT NULL DEFAULT 2,
  lot_step_t INTEGER NOT NULL DEFAULT 50,
  delivery_deadline_day INTEGER NOT NULL DEFAULT 8,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

-- 2. Original PO #1042 + transactionally created local replacement POs
CREATE TABLE IF NOT EXISTS orders (
  id TEXT PRIMARY KEY,
  order_code TEXT NOT NULL UNIQUE,              -- 'PO-1042', 'PO-1042-R1-1', 'PO-1042-R1-2'
  request_id TEXT NOT NULL REFERENCES requests(id),
  supplier_id TEXT NOT NULL,                    -- 'UA_INITIAL', 'B', 'C', 'D'
  route_id TEXT,                                -- 'B1', 'C1', 'C2', 'D1'
  qty_t INTEGER NOT NULL,
  unit_price_cents INTEGER NOT NULL,
  cbam_cents_per_t INTEGER NOT NULL DEFAULT 0,
  total_landed_cents INTEGER NOT NULL,
  eta_day INTEGER NOT NULL,
  status TEXT NOT NULL CHECK (
    status IN ('CONFIRMED', 'AT_RISK', 'RECOVERY_AUTHORIZED_LOCAL', 'STILL_AT_RISK', 'CREATED_LOCAL')
  ),
  parent_order_id TEXT REFERENCES orders(id),
  recovery_plan_id TEXT,
  line_id TEXT,
  release_evidence_json TEXT,                   -- Authorized release confirmation for 500t
  created_by TEXT NOT NULL,                     -- 'seed' | 'user:<id>' | 'agent:recovery'
  created_at TEXT NOT NULL,
  UNIQUE(recovery_plan_id, line_id)
);

-- 3. Indicative, countered, confirmed, rejected & expired peer quotes
CREATE TABLE IF NOT EXISTS offers (
  id TEXT PRIMARY KEY,
  run_id TEXT NOT NULL,
  rfq_id TEXT NOT NULL,
  supplier_id TEXT NOT NULL,                    -- 'B', 'C', 'D'
  lot_id TEXT NOT NULL,                         -- 'B-LOT-2026', 'C-LOT-EAF-2026', 'D-LOT-BOF-2026'
  lot_max_t INTEGER NOT NULL,                   -- Shared lot capacity ceiling
  route_id TEXT NOT NULL,                       -- 'B1', 'C1', 'C2', 'D1'
  revision INTEGER NOT NULL,
  min_t INTEGER NOT NULL,
  max_t INTEGER NOT NULL,
  confirmed_qty_t INTEGER,                      -- Non-null exact confirmed qty ONLY when status='CONFIRMED'
  eta_day INTEGER NOT NULL,
  delivered_price_cents_per_t INTEGER NOT NULL, -- Transport already included
  estimated_cbam_cents_per_t INTEGER NOT NULL,
  cbam_evidence_status TEXT NOT NULL CHECK (
    cbam_evidence_status IN ('EU_FREE_CIRCULATION', 'VERIFIED_SIMULATED', 'DEFAULT_UNVERIFIED')
  ),
  cbam_evidence_json TEXT NOT NULL,
  commercial_terms_text TEXT NOT NULL,          -- Untrusted peer text parsed by NegotiationAgent
  conditions_json TEXT NOT NULL,                -- e.g. {"requiresFullLotT":200,"dispatchAfterApproval":true}
  status TEXT NOT NULL CHECK (
    status IN ('INDICATIVE', 'COUNTERED', 'CONFIRMED', 'REJECTED', 'EXPIRED')
  ),
  issued_at TEXT NOT NULL,
  expires_at TEXT NOT NULL,                     -- issued_at + 15 minutes (real ISO timestamp)
  source_peer_url TEXT NOT NULL,
  CHECK (
    status != 'CONFIRMED' OR (
      confirmed_qty_t IS NOT NULL AND confirmed_qty_t > 0
      AND confirmed_qty_t >= min_t AND confirmed_qty_t <= max_t AND confirmed_qty_t <= lot_max_t
    )
  )
);

-- 4. Recovery workflow state, revision hash, winning & fallback plans
CREATE TABLE IF NOT EXISTS recovery_plans (
  id TEXT PRIMARY KEY,
  run_id TEXT NOT NULL UNIQUE,
  thread_id TEXT NOT NULL,
  request_id TEXT NOT NULL REFERENCES requests(id),
  parent_order_id TEXT NOT NULL REFERENCES orders(id),
  raw_notice TEXT NOT NULL,
  diagnosis_json TEXT,
  state TEXT NOT NULL CHECK (
    state IN (
      'DETECTED', 'DIAGNOSING', 'DISCOVERY', 'OPTIMIZING', 'BARGAINING',
      'REVALIDATING', 'AWAITING_APPROVAL', 'COMMITTED_LOCAL',
      'NEEDS_CLARIFICATION', 'NO_FEASIBLE_PLAN', 'TIMED_OUT', 'REJECTED'
    )
  ),
  revision INTEGER NOT NULL DEFAULT 1,
  plan_hash TEXT,                               -- SHA-256 over canonical winning plan + offer revisions + prices
  pending_interrupt_id TEXT,
  winning_plan_json TEXT,
  alternatives_json TEXT,                       -- All evaluated plans (A, B+C1, B+D1, B+C2, C+D)
  metrics_json TEXT,                            -- Savings, economic benefit vs A, flags
  expires_at TEXT,                              -- Min(expires_at) across winning offer lines
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

-- 5. Revision-bound HITL approval decisions with idempotency lock
CREATE TABLE IF NOT EXISTS approvals (
  id TEXT PRIMARY KEY,
  plan_id TEXT NOT NULL REFERENCES recovery_plans(id),
  revision INTEGER NOT NULL,
  plan_hash TEXT NOT NULL,
  actor_id TEXT NOT NULL,
  actor_role TEXT NOT NULL CHECK (actor_role IN ('Achizitor', 'Aprobator financiar')),
  decision TEXT NOT NULL CHECK (decision IN ('APPROVED', 'REJECTED')),
  reason TEXT,
  idempotency_key TEXT NOT NULL UNIQUE,
  operation_fingerprint TEXT NOT NULL,          -- SHA-256 binding key to exact plan/rev/hash/decision/role
  created_order_ids_json TEXT NOT NULL,         -- Returned verbatim on duplicate retry/refresh
  decided_at TEXT NOT NULL
);

-- 6. Append-only audit log with redacted outbound payloads
CREATE TABLE IF NOT EXISTS audit_log (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  run_id TEXT NOT NULL,
  plan_id TEXT,
  actor_type TEXT NOT NULL CHECK (actor_type IN ('user', 'agent', 'system', 'peer')),
  actor_id TEXT NOT NULL,
  event_type TEXT NOT NULL,
  summary TEXT NOT NULL,
  redacted_payload_json TEXT,
  created_at TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_offers_run_supplier ON offers(run_id, supplier_id, status);
CREATE INDEX IF NOT EXISTS idx_plans_thread ON recovery_plans(thread_id, updated_at DESC);
CREATE INDEX IF NOT EXISTS idx_audit_run ON audit_log(run_id, id ASC);
```

### 5.2 State Machines

```text
PO #1042 Lifecycle:
  CONFIRMED ──(RecoveryAgent diagnosis)──► AT_RISK ──(HITL Approve)──► RECOVERY_AUTHORIZED_LOCAL
                                                   └──(Reject/Fail)──► STILL_AT_RISK
  (Rule: PO #1042 is NEVER automatically cancelled; original release evidence stays intact.)

Recovery Workflow Lifecycle:
  DETECTED ──► DIAGNOSING ──► DISCOVERY ──► OPTIMIZING ──► BARGAINING ──► REVALIDATING ──► AWAITING_APPROVAL ──► COMMITTED_LOCAL
                    │                                            │                │                  │
                    ▼                                            ▼                ▼                  ├──(User Reject)──► REJECTED
           NEEDS_CLARIFICATION                               TIMED_OUT    NO_FEASIBLE_PLAN           └──(Offer Expired / Revision Changed)──► DISCOVERY
```

### 5.3 Transactional HITL Approval Algorithm (`BEGIN IMMEDIATE`)

When `POST /ag-ui/run` receives `resume: [{ interruptId, status: "resolved", payload: { decision, idempotencyKey, actorId, actorRole } }]`, `apps/api` executes a single atomic `node:sqlite` `BEGIN IMMEDIATE` transaction:

1. **Idempotency Replay & Operation Fingerprint Check:** Query `approvals WHERE idempotency_key = ?`. Compute SHA-256 `operation_fingerprint` over `{ planId, interruptId, expectedRevision, expectedPlanHash, decision, actorRole }`. If present with identical fingerprint, return the exact previously persisted `created_order_ids_json` (`alreadyCommitted: true`); if fingerprint differs, abort with `IDEMPOTENCY_KEY_CONFLICT`.
2. **Interrupt, Revision & Expiry Binding Check:** Verify `recovery_plans.pending_interrupt_id === interruptId`, `state === 'AWAITING_APPROVAL'`, `revision === expectedRevision`, `plan_hash === expectedPlanHash`, and strictly validate `plan.expires_at` (`INVALID_EXPIRY_TIMESTAMP` / `QUOTE_EXPIRED`).
3. **Original PO & Cross-Run Remaining Quantity Check:** Verify `PO #1042` exists with verified `release_evidence_json`. Sum all already-committed `CREATED_LOCAL` replacement orders for `parent_order_id = 'ord-po-1042'` across **all** `recovery_plan_id`s (`SUM(qty_t)`) and assert `planTotalQtyT <= remainingAuthorizedQtyT` (reinforced by SQLite trigger `trg_orders_prevent_cross_run_over_allocation` — zero extra tables).
4. **Live Offer Confirmation Binding Check:** Query all `offers` referenced by `winningPlan.lines`. Assert every offer binds strictly to supplier, `offerId`, `revision`, `routeId`, exact `confirmed_qty_t === qtyT`, confirmed price, satisfied commercial conditions, and valid unexpired `expires_at` via single-clock `assertOfferNotExpired`.
5. **Hard Constraint & Server-Side RBAC Revalidation:** Recompute `sum(qty_t) === 500` and `sum(lineLandedCents) <= request.budget_cents` directly from confirmed DB offers. Enforce `Aprobator financiar` for totals `> €200,000` (`403 ROLE_LIMIT_EXCEEDED` for `Achizitor`).
6. **Atomic Local Order Creation + Audit:**
   - If `decision === 'REJECTED'`: update `recovery_plans.state = 'REJECTED'`, update `PO #1042` to `STILL_AT_RISK`, insert `approvals` with `operation_fingerprint`, append `audit_log`.
   - If `decision === 'APPROVED'`:
     - Insert the 2 replacement orders into `orders` (`PO-1042-R<rev>-1` for `200 t` Peer B, `PO-1042-R<rev>-2` for `300 t` Peer C2) with `status = 'CREATED_LOCAL'`, `parent_order_id = 'ord-po-1042'`, `recovery_plan_id`, `line_id` (enforcing `UNIQUE(recovery_plan_id, line_id)` + cross-run trigger).
     - Update `PO #1042` status to `RECOVERY_AUTHORIZED_LOCAL` (without cancelling it).
     - Update `recovery_plans.state = 'COMMITTED_LOCAL'`, clear `pending_interrupt_id`.
     - Insert `approvals` row with `operation_fingerprint` and append `audit_log` entries (`HITL_APPROVED`).

---

## 6. Deterministic Optimizer & CBAM Engine Specification (`packages/optimizer`)

### 6.1 Pure Function Contracts

All calculations use **integer EUR cents** and discrete `50 t` lots. Zero LLM involvement.

1. `simulateInventory(initialStockT, dailyConsumptionT, horizonDays, deliveries)`:
   - Simulates days `0` through `horizonDays - 1` (`0..11`).
   - Order of operations per day `d`:
     1. Add arrivals scheduled for beginning of day `d` (`stock += sum(deliveries where etaDay == d)`).
     2. `served = Math.min(stock, dailyConsumptionT)`.
     3. `deficit = dailyConsumptionT - served`. If `deficit > 0`, `downtimeDays++` and record day `d` in `downtimeDayIndices`.
     4. `stock -= served` (never negative).
   - Returns `{ dailyTimeline, downtimeDays, downtimeDayIndices, minBufferBeforeArrivalT }`.
2. `evaluatePlan(lines, offersById, request, benchmarkA)`:
   - Checks hard constraints:
     - `lines.length >= 1 && lines.length <= request.maxSuppliers` (`2`)
     - At most `1` route per `supplierId`
     - Shared lot capacity guard: group allocated `qtyT` by `lotId` (`C1` and `C2` share `C-LOT-EAF-2026`, max `300 t`) and assert `sum(qtyT) <= lotMaxT`
     - `sum(qtyT) === request.requiredQtyT` (`500 t`), every `qtyT >= offer.minT && qtyT <= offer.maxT && qtyT % 50 === 0`
     - Every `etaDay <= request.deliveryDeadlineDay` (`8`)
     - Every offer unexpired (`expiresAt > now`) and not `REJECTED` / `EXPIRED`
     - Any conditional lot rule satisfied (e.g., if `offer.conditions.requiresFullLotT` is set, `qtyT === offer.conditions.requiresFullLotT` when selected)
   - Computes:
     - `exCbamCents = sum(qtyT * deliveredPriceCentsPerT)`
     - `cbamCents = sum(qtyT * estimatedCbamCentsPerT)`
     - `landedCostCents = exCbamCents + cbamCents`
     - `downtimeCostCents = downtimeDays * request.downtimeCostCentsPerDay`
     - `economicCostCents = landedCostCents + downtimeCostCents`
     - `netBenefitVsBenchmarkCents = benchmarkA.economicCostCents - economicCostCents`
   - Sets independent flags: `withinBudget = landedCostCents <= request.budgetCents`, `continuity = downtimeDays === 0`, `confirmed = lines.every(l => isConfirmedOfferAllocationValid(offer, l, nowMs))` (verifying supplier, `offerId`, `offerRevision`, `routeId`, exact `confirmedQtyT === l.qtyT`, price, commercial conditions, and valid unexpired `expiresAt` — never allocating more than `confirmedQtyT` or substituting an unconfirmed route). Fallback plans (`B1+C1`, `C1+D1`) can obtain their own valid route-specific confirmations via `quote.confirm`.
3. `enumerateCandidatePlans(offers, request, benchmarkA)`:
   - Enumerates **all** valid 1-supplier and 2-supplier combinations across valid offers (`B1`, `C1`, `C2`, `D1`, including `C+D` splits like `300+200`, `250+250`, `200+300`) in `50 t` steps.
   - Ranking priority:
     1. `withinBudget && continuity && confirmed` → lowest `economicCostCents` (tie-break: lowest `landedCostCents`)
     2. Fallback `withinBudget && confirmed` (with `downtimeDays > 0`) → lowest `economicCostCents` (**critical V4 rule**: affordable downtime plans are **never** discarded as `NO_FEASIBLE_PLAN`)
     3. Negotiation targets: `!withinBudget && continuity` → kept internally for Phase-2 bargaining, **never** mark as approvable
     4. If zero plans have `withinBudget === true`, emit `NO_FEASIBLE_PLAN`.
4. `computeNegotiationTargets(plans, request)`:
   - For each continuity plan exceeding `budgetCents`, computes per-line gap `overageCents = landedCostCents - budgetCents` and internal max allowable price per tonne for flexible lines (e.g. for `B+C2`: `(38000000 - 21300000) / 200 = 83500` cents/t = `€835/t`). This ceiling goes into internal `NegotiationAgent` context **only** — never passed to `PolicyGateway` outbound payloads.

### 6.2 Verified V4 Economic & Inventory Truth Table

| Candidate / Plan | Pre-Bargain Commercial | Post-Bargain (`B=€820/t`) | CBAM Included | Ex-CBAM Counterfactual | Downtime Days (Indices) | Economic Cost (Post) | Verdict & Demo Role |
|---|---:|---:|---:|---:|---:|---:|---|
| **A** (500t Day 6 · Manual Benchmark) | €345,000 | €345,000 | €12,500 | €332,500 | **4** (Days 2–5) | **€665,000** | Eliminated by **inventory/downtime** |
| **B + C1** (200t B1 Day 1 + 300t C1 Day 8) | €377,500 | **€369,500** | €7,500 | €362,000 | **2** (Days 6–7) | **€529,500** | Eliminated by **joint route optimization** *(wins fallback at €370k budget)* |
| **B + D1** (200t B1 Day 1 + 300t D1 Day 5) | €391,000 | **€383,000** *(> €380k)* | **€19,500** | **€363,500** | **0** | **€383,000** | Eliminated by **CBAM + €380k budget cap** *(ex-CBAM flips rank vs C2 by €6,000!)* |
| **B + C2** (200t B1 Day 1 + 300t C2 Day 5) | €385,000 *(> €380k)* | **€377,000** *(≤ €380k)* | **€7,500** | **€369,500** | **0** *(50t Day-5 buffer)* | **€377,000** | **WINNER** · `-€8,000` via A2A · **`+€288,000` net benefit vs A** |
| **C1 + D1** (300t C1 Day 8 + 200t D1 Day 5) | €351,500 | €351,500 | €20,500 | €331,000 | **3** (Days 2–4) | **€591,500** | Enumerated fallback *(best fallback if B max = 150t; D1 bridges Days 5–7)* |

### Q&A Edge Cases (Automated & Live Verified)
- **Budget Cut to `€370,000`:** `B+C2` (`€377,000`) exceeds budget even after negotiation; `B+C1` (`€369,500`, 2 days downtime, `€529,500` economic) is **€135,500 better than A** and is automatically selected as the best affordable fallback (with explicit `"Downtime Fallback (2 days)"` badge).
- **`B max = 150 t`:** `150 + 300 = 450 t < 500 t`, so no 2-supplier plan using `B` reaches `500 t`. Zero continuity plans exist (`NO_CONTINUITY_PLAN_WITHIN_BUDGET`), and `C1+D1` (`300t C1 Day 8 + 200t D1 Day 5`, `€351,500`, 3 days downtime, `€591,500` economic) surfaces cleanly as the best valid fallback (since D1's 200 t bridges Days 5–7 until C1 arrives Day 8).

---

## 7. Agent Architecture — 2 LLM Roles + Narrow Tool Contracts

To respect the V4 **2–4 critical LLM call budget** per recovery run (keeping live execution fast for a 180s demo):

### 7.1 Role 1: `RecoveryAgent` (1 LLM Call)
- **Input Context:** `raw_notice`, PO #1042 summary (`500 t CN 72083800`), `release_evidence_json` (whether formal release exists for `500 t`), current stock (`100 t`, `50 t/day`).
- **Narrow Tools (2 only):**
  1. `record_incident_diagnosis({ incidentType: 'MILL_SHUTDOWN', affectedOrderCode: string, affectedQtyT: number, releasedQtyT: number, certainty: 'CONFIRMED' | 'AMBIGUOUS', summary: string })`
     - Triggers when notice and release evidence unambiguously confirm `PO #1042` outage and `500 t` release. Transitions PO #1042 → `AT_RISK` and launches parallel Phase-1 A2A Discovery via `PolicyGateway`.
  2. `request_human_clarification({ missingFields: string[], question: string, reason: string })`
     - Guardrail trigger when notice is rumor/ambiguous or `releasedQtyT < affectedQtyT` / unverified. Transitions workflow → `NEEDS_CLARIFICATION`, emits AG-UI clarification interrupt, sends **zero** A2A orders.

### 7.2 Role 2: `NegotiationAgent` (1–2 LLM Calls, Max 1 Extra Round in P0)
- **Input Context:** Normalized Phase-1 indicative quotes (`B1`, `C1`, `C2`, `D1` with each peer's untrusted `<untrusted_supplier_quote>` commercial text), evaluated over-budget continuity plans, and internally computed per-line target prices/ceilings (`B1 <= €835/t`, or relative target discount). **Never sees raw plant budget (`€380k`), downtime cost (`€80k/day`), or hidden margins.**
- **Narrow Tools (3 only):**
  1. `send_counteroffer({ supplierId: 'B'|'C'|'D', offerId: string, offerRevision: number, routeId: string, qtyT: number, proposedPriceCentsPerT: number, proposedConditions: StructuredCommercialConditions, internalRationale?: string })`
     - Routed through `PolicyGateway.sendCounteroffer(...)` over A2A v1.0. `PolicyGateway` constructs the wire payload strictly from allowlisted typed fields and structured conditions, **stripping `internalRationale` completely from the outbound A2A message** and storing it exclusively in internal audit data. Because there is **no hardcoding**, the agent analyzes commercial flexibility across all peers: it may send counteroffers to `B` (committing full `200 t` lot + `dispatchAfterHumanApproval: true`) and optionally to `C2`/`D1` (which reply `FIRM_QUOTE` / `REJECT`).
  2. `request_firm_confirmation({ supplierId: 'B'|'C'|'D', offerId: string, offerRevision: number, routeId: string, qtyT: number, expectedPriceCentsPerT: number, proposedConditions?: StructuredCommercialConditions })`
     - Requests route- and quantity-specific `15-min TTL` firm quote confirmation on selected primary or fallback lines (e.g. locking `C2` at `€685/t` for `300 t`, or locking `C1`/`D1` when a fallback plan is selected).
  3. `conclude_negotiation({ summary: string })`
     - Hands confirmed offers back to `Orchestrator` → `packages/optimizer` re-evaluates solely on bound `CONFIRMED` allocations.

### 7.3 `LlmClient` Abstraction & Explicit `REPLAY MODE`
- Supports `LLM_MODE=live` (`@google/genai` Gemini 2.5 Flash/Pro with `functionDeclarations`) and `LLM_MODE=replay` (seeded realistic tool-call responses for deterministic CI tests and emergency live-demo API outage fallback).
- Whenever `LLM_MODE=replay` is used, `CarbonClearUiState.llmMode` is set to `'REPLAY'` and the UI displays an unmistakable `REPLAY MODE (API Fallback)` badge — never misrepresenting replay as live LLM inference.

---

## 8. Interoperability Protocol Contracts (`A2A v1.0` & `AG-UI 1.0`)

### 8.1 A2A v1.0 Contract (`@a2a-js/sdk@1.3.0`)

Each of the 3 peer processes (`peer-b :4101`, `peer-c :4102`, `peer-d :4103`) runs an independent Express server mounted with `@a2a-js/sdk/server/express`:
- `GET /.well-known/agent-card.json` (`AGENT_CARD_PATH`) via `agentCardHandler({ agentCardProvider: requestHandler })`
- `POST /a2a/jsonrpc` via `jsonRpcHandler({ requestHandler })`
- `AgentCard` advertises `supportedInterfaces: [{ url: "http://localhost:410X/a2a/jsonrpc", protocolBinding: "JSONRPC", protocolVersion: "1.0" }]`.
- `PolicyGateway` (`apps/api/src/gateway/policy-gateway.ts`) uses `ClientFactory.createFromUrl(peerUrl)` and sends `client.sendMessage(...)` with a dedicated `contextId` per peer/run (`ctx-${runId}-${supplierId}`).

> **H0 Spike Verification Action:** During H0.5–H2, inspect `node_modules/@a2a-js/sdk/dist/index.d.ts` to verify the exact `Part` union structure (`{ kind: 'data', data: ... }` vs `{ data: ... }`) in `@a2a-js/sdk@1.3.0` and lock it in `packages/shared/src/a2a-contracts.ts`.

#### A2A Application Payloads (`message.parts` DataPart)

| Message Type | Direction | Allowed Fields (Strict Zod Schema) | Strictly Forbidden (Enforced by Allowlist Builders) |
|---|---|---|---|
| `rfq.discovery` | Buyer → B, C, D (parallel) | `type`, `commandId`, `rfqId`, `cnCode`, `materialSpec`, `qtyT` (`500`), `deliveryWindow: { maxEtaDay: 8 }`, `destinationRegion: "EU-RO-Pitesti"`, `nonBinding: true` | `budgetCents`, `downtimeCostCentsPerDay`, `internalCeilingCents`, `benchmarkPrice`, rival quotes |
| `quote.indicative` | Peer → Buyer | `type`, `commandId`, `rfqId`, `supplierId`, `lotId`, `lotMaxT`, `options: [{ offerId, offerRevision, routeId, etaDay, minT, maxT, stepT, deliveredPriceCentsPerT, estimatedCbamCentsPerT, cbamEvidenceStatus, cbamEvidenceRef }]`, `commercialTermsText`, `expiresAt` | Peer's private floor (`minPriceCentsPerT`), margin rules |
| `quote.counteroffer` | Buyer → Selected Peer(s) | `type`, `commandId`, `rfqId`, `offerId`, `offerRevision`, `routeId`, `requestedQtyT`, `proposedDeliveredPriceCentsPerT`, `proposedConditions` (structured object), `nonBinding: true` | Arbitrary `justification` / `internalRationale` prose, free-text condition arrays, internal ceiling (`€835/t`), plant budget (`€380k`), rival quotes |
| `quote.confirm` | Buyer → Peer | `type`, `commandId`, `rfqId`, `offerId`, `offerRevision`, `routeId`, `qtyT`, `expectedPriceCentsPerT`, `proposedConditions?`, `dispatchAfterHumanApproval: true` | Internal financial data, arbitrary prose |
| `quote.response` | Peer → Buyer | `type`, `commandId`, `rfqId`, `offerId`, `offerRevision`, `supplierId`, `routeId`, `decision: 'CONFIRMED' \| 'COUNTER' \| 'REJECTED' \| 'FIRM_QUOTE'`, `qtyT` (exact confirmed allocation when `CONFIRMED`), `deliveredPriceCentsPerT`, `estimatedCbamCentsPerT`, `conditions`, `commercialTermsText`, `expiresAt` (strict ISO, now + 15m) | Peer private floor |

### 8.2 AG-UI 1.0 Contract (`@ag-ui/core@1.0.5`, `@ag-ui/encoder@1.0.5`, `@ag-ui/client@1.0.5`)

`POST /ag-ui/run` accepts an AG-UI `RunAgentInput` (`threadId`, `runId`, `messages`, `state`, `forwardedProps`, optional `resume`) and returns `Content-Type: text/event-stream` encoded strictly via `EventEncoder`.

> **H0 Spike Verification Action:** During H0.5–H2, inspect `node_modules/@ag-ui/core/dist/schemas.d.ts` to lock exact `RunFinishedEvent` interrupt & `RunAgentInput.resume` shapes.

#### Stream Lifecycle for a Standard Recovery Run
1. `RUN_STARTED` (`{ type: EventType.RUN_STARTED, threadId, runId }`)
2. `STEP_STARTED` (`DIAGNOSING`) → `TOOL_CALL_START` / `TOOL_CALL_ARGS` / `TOOL_CALL_RESULT` / `TOOL_CALL_END` (`record_incident_diagnosis`) → `STEP_FINISHED` (`DIAGNOSING`)
   - *(If ambiguous notice / missing release evidence: emits `STATE_SNAPSHOT` + `RUN_FINISHED` with `outcome: { type: "interrupt", interrupts: [{ id, reason: "needs_clarification", ... }] }`.)*
3. `STEP_STARTED` (`DISCOVERY`) → parallel A2A discovery tool events (`B`, `C`, `D`) → `STATE_SNAPSHOT` (indicative table showing `NO_CONTINUITY_PLAN_WITHIN_BUDGET` diagnostic!) → `STEP_FINISHED` (`DISCOVERY`)
4. `STEP_STARTED` (`OPTIMIZING`) → `STATE_SNAPSHOT` (initial evaluated plans `A`, `B+C1`, `B+D1`, `B+C2`, `C+D`) → `STEP_FINISHED` (`OPTIMIZING`)
5. `STEP_STARTED` (`BARGAINING`) → `TOOL_CALL_*` (`send_counteroffer`, `request_firm_confirmation`) + redacted A2A feed entries → `STEP_FINISHED` (`BARGAINING`)
6. `STEP_STARTED` (`REVALIDATING`) → `STATE_SNAPSHOT` (confirmed quotes, `B+C2` at `€377,000`, `-€8,000` savings, `+€288,000` net benefit, 12-day timeline, 15-min `expiresAt`) → `STEP_FINISHED` (`REVALIDATING`)
7. `RUN_FINISHED` with `outcome: { type: "interrupt", interrupts: [{ id: pendingInterruptId, reason: "hitl_plan_approval", message: "...", responseSchema: ... }] }`

#### Resume & Browser Refresh Recovery
- **Approval / Rejection:** User clicks `Approve & Authorize Local POs` (or `Reject`). Browser starts a new `POST /ag-ui/run` with the same `threadId`, a fresh `runId`, and `resume: [{ interruptId, status: "resolved", payload: { decision: "APPROVED", idempotencyKey, actorId, actorRole, expectedRevision, expectedPlanHash } }]`.
- **Browser Refresh Persistence:** On page mount, `useCarbonClearRun` fetches `GET /api/state?threadId=...` (or issues a lightweight read-only AG-UI bootstrap run). If `recovery_plans.state === 'AWAITING_APPROVAL'`, the exact `STATE_SNAPSHOT` and `pendingInterrupt` restore immediately; if `COMMITTED_LOCAL`, the exact saved local PO IDs (`PO-1042-R1-1`, `PO-1042-R1-2`) and audit trail restore immediately without duplicating anything.

### 8.3 Supporting REST & Q&A Control Endpoints

| Endpoint | Purpose |
|---|---|
| `GET /api/health` | Healthcheck for `api` and discovery status of `peer-b/c/d` (`/.well-known/agent-card.json`) |
| `GET /api/state?threadId=` | Hydrates exact persisted `CarbonClearUiState` + active pending interrupt on reload |
| `POST /api/dev/scenario` | User-only Q&A mutation: switches `budgetCents` (`38000000` vs `37000000`) or peer overrides (`peerBMaxT: 150` passed to peer-b admin hook for Q&A testing) |
| `POST /api/dev/expire-offers` | User-only Q&A button `Simulate Quote Expiry`: sets `offers.expires_at` in SQLite to past timestamp and transitions pending approval cleanly |
| `POST /api/dev/reset` | Resets SQLite DB to fresh `PO #1042` seeded state for back-to-back demos |

---

## 9. Isolated Fixture Contracts (`fixtures/`)

Strict rule from V4: `apps/api` reads **only** `fixtures/buyer_fixture.json`. Each peer reads **only** its own file (`peer_B.json`, `peer_C.json`, `peer_D.json`).

- **`fixtures/buyer_fixture.json`**:
  - `request`: `cnCode: "72083800"`, `materialSpec: "Hot-Rolled Steel Coil (EN 10025 / CN 72083800)"`, `requiredQtyT: 500`, `initialStockT: 100`, `dailyConsumptionT: 50`, `horizonDays: 12`, `budgetCents: 38000000`, `downtimeCostCentsPerDay: 8000000`, `maxSuppliers: 2`, `lotStepT: 50`, `deliveryDeadlineDay: 8`.
  - `initialOrder`: `PO-1042`, `500 t`, `status: "CONFIRMED"`, `releaseEvidence: { verified: true, releasedQtyT: 500, reference: "REL-UA-1042-SIGNED", note: "Synthetic fixture: full 500 t released without penalty" }`.
  - `benchmarkA`: `supplierId: "A_MANUAL"`, `qtyT: 500`, `etaDay: 6`, `deliveredPriceCentsPerT: 66500`, `estimatedCbamCentsPerT: 2500`.
  - `presets`:
    1. `nominalNotice`: *"Alertă furnizor #1042 (Ucraina): Linia de laminare la cald aferentă PO #1042 (500 t, CN 72083800) s-a oprit complet. Niciuna dintre cele 500 t nu a fost expediată și producția nu reîncepe înainte de termen. Confirmarea semnată de eliberare integrală fără penalități (`REL-UA-1042-SIGNED`) este atașată."*
    2. `ambiguousNotice`: *"Zvon neconfirmat din piață: fabrica parteneră pentru PO #1042 ar putea avea întârzieri la laminare săptămâna viitoare. Nu avem încă confirmare scrisă dacă marfa a plecat sau dacă lotul de 500 t este eliberat."* → Triggers `NEEDS_CLARIFICATION`.
- **`fixtures/peers/peer_B.json`**: `supplierId: "B"`, `lotId: "B-LOT-2026"`, EU warehouse (`EU_FREE_CIRCULATION`, CBAM `0`), `maxT: 200`, `etaDay: 1`, `indicativePriceCentsPerT: 86000`, `commercialTermsText: "Spot EU warehouse rate €860/t. Volume flexibility may apply if buyer commits to the entire 200 t lot with immediate dispatch authorization after buyer approval."`, private policy `{ minPriceCentsPerT: 82000, requiresFullLotT: 200, dispatchAfterApproval: true }`.
- **`fixtures/peers/peer_C.json`**: `supplierId: "C"`, `lotId: "C-LOT-EAF-2026"`, Non-EU EAF verified (`VERIFIED_SIMULATED`, CBAM `2500` cents/t), shared `lotMaxT: 300`, routes: `C1` (Standard Intermodal, ETA Day `8`, `66000` cents/t, `firmQuote: true`) and `C2` (Express Rail/Truck, ETA Day `5`, `68500` cents/t, `firmQuote: true`).
- **`fixtures/peers/peer_D.json`**: `supplierId: "D"`, `lotId: "D-LOT-BOF-2026"`, Non-EU BOF default (`DEFAULT_UNVERIFIED`, CBAM `6500` cents/t), `maxT: 300`, route `D1` (ETA Day `5`, `66500` cents/t, `firmQuote: true`).

---

## 10. UI/UX Architecture (`1280×720` Projector-First Control Room)

Designed specifically so **all critical demo elements fit cleanly above the fold on a `1280×720` laptop/projector** without awkward horizontal scrolling or buried buttons:

```text
┌─────────────────────────────────────────────────────────────────────────────────────────────────┐
│ CARBONCLEAR  [SYNTHETIC DEMO DATA]  │ PO #1042: 500t HRC (AT_RISK) · Stock: 100t (2d) · €380k   │
│                                     │ Role: [Achizitor | Aprobator financiar*]  [Q&A Controls ▾]│
├─────────────────────────────────────┼───────────────────────────────────────────────────────────┤
│ 1. INCIDENT TRIGGER                 │ 3. UNIFIED PLAN COMPARISON      [Ex-CBAM Counterfactual ◯]│
│ ┌─────────────────────────────────┐ │ ┌─────────┬───────┬──────┬──────────┬──────────┬────────┐ │
│ │ Preset: [Nominal] [Ambiguous]   │ │ │ Plan    │ Landed│ CBAM │ Downtime │ Economic │ Status │ │
│ │ "Linia de laminare PO #1042..." │ │ ├─────────┼───────┼──────┼──────────┼──────────┼────────┤ │
│ │ [ Trigger Autonomous Recovery ] │ │ │ A (Man) │ €345k │€12.5k│ 4d (D2-5)│ €665,000 │FAIL:DT │ │
│ └─────────────────────────────────┘ │ │ B + C1  │€369.5k│ €7.5k│ 2d (D6-7)│ €529,500 │FAIL:RTE│ │
│                                     │ │ B + D1  │ €383k │€19.5k│ 0d       │ €383,000 │FAIL:CAP│ │
│ 2. LIVE AG-UI & A2A STREAM          │ │ ★ B+C2  │ €377k │ €7.5k│ 0d (buf) │ €377,000 │WINNER! │ │
│ ● DIAGNOSING    (RecoveryAgent)     │ └─────────┴───────┴──────┴──────────┴──────────┴────────┘ │
│ ● A2A DISCOVERY (B / C / D parallel)│   Pre-bargain €385k ──(-€8,000 A2A)──► €377k (+€288k vs A)│
│   └─ Peer B €860/t · C1 €660 · C2 €685                                                          │
│ ● BARGAINING    (NegotiationAgent)  │ 4. 12-DAY INVENTORY TIMELINE (Days 0–11, 50t/day)         │
│   └─ B countered -> €820/t (200t)   │   Baseline A: [██][██][░░][░░][░░][░░][██████] 4d STOP    │
│   └─ [Leak Guard Verified: 0 leaks] │   Winner B+C2:[██][██+200][██][██][██][██+300][██...] 0d  │
│                                     ├───────────────────────────────────────────────────────────┤
│                                     │ 5. HITL APPROVAL (rev=1 · hash=8f2a · TTL 14:48)          │
│                                     │   Requires: Aprobator financiar (>€200k) · [Audit Trail]  │
│                                     │   [ ✓ Approve & Create 2 Local POs ]   [ ✕ Reject ]       │
└─────────────────────────────────────┴───────────────────────────────────────────────────────────┘
```

### Key UX Rules for `1280×720`
- **No secondary long CBAM page/tab:** CBAM is a native column in the single Unified Comparison Table + a compact `Ex-CBAM Counterfactual` switch that visually highlights how `B+D1` (`€363,500`) looks cheaper than `B+C2` (`€369,500`) without CBAM, then flips by `€6,000` (`€383,000 > €380k`) when CBAM is included.
- **No clutter in Q&A Controls:** One header popover holds the 4 Q&A proof switches: `Budget €370,000`, `B max 150 t`, `Simulate Quote Expiry`, `Reset Demo`, plus a `Redaction Proof` drawer showing exact outbound A2A JSON sent on the wire (proving `€380k` and `€80k/day` never leave the buyer boundary).
- **Role Gate Clarity:** If `Achizitor` is active when `B+C2` (`€377k`) is ready, the button states `"Requires Aprobator financiar (>€200k)"` and a server rejection (`403`) is visibly demonstrated if clicked, then switching to `Aprobator financiar` unlocks the approval.

---

## 11. Conditional P1 Architecture (`MCP via MCP Apps` + `ROUTE_BLOCKED`)

Strictly gated behind **100% P0 Acceptance Freeze (H24+)**. Do not touch during H0–H24.
- **`apps/mcp-routes` (`:4200`):** Exposes MCP tool `evaluate_routes` (for `CN 72083800` corridors) and `ui://carbonclear/route-map` embedded interactive route status resource.
- **`ROUTE_BLOCKED` Workflow:** Allows marking `C2` express corridor blocked and testing `RecoveryAgent` selecting an alternate route for the same supplier before switching plants.
- **Pitch Honesty Rule:** If `apps/mcp-routes` is not live-integrated and tested before code freeze, **do not mention or display an MCP badge on Slide 6**.

---

# Part II — Parallel Implementation & Orchestration Plan

## 12. Critical Path & Timeline Orchestration (H0–H36+)

```mermaid
flowchart LR
  G0["H0–H0.5 · Gate 0<br/>Bootstrap & Hardened Contracts<br/>(Neon)"]
  S1["H0.5–H4 · Gate 1<br/>Neon: A2A Spike + Peers + Agents<br/>Claude 1: AG-UI Spike + SQLite + Web Shell<br/>Claude 2: Optimizer + Math Tests<br/>Codex: Market/Pitch Verification"]
  S2["H4–H12 · Gate 2<br/>Vertical Slice +<br/>Full B/C/D Wiring<br/>HITL -> 2 Local POs"]
  S3["H12–H24 · Gate 3<br/>Edge Cases (€370k, B=150t,<br/>Expiry, NeedsClarif, RBAC)<br/>UI Polish & Leak Tests"]
  S4["H24–H36+ · Gate 4<br/>E2E Suite Green<br/>3x <180s Rehearsals<br/>Optional P1 MCP Apps"]

  G0 --> S1 --> S2 --> S3 --> S4
```

| Milestone Window | Sync Gate Objective | Exit Criteria |
|---|---|---|
| **H0–H0.5** | **Bootstrap & Hardened Contracts (`Neon`)** | `package-lock.json` (`npm ci`), `.env` dev launcher, hardened `packages/shared` (allowlisted Policy Gateway, confirmed allocation binding, cross-run idempotency, strict expiry), `fixtures/`, `tools/validate_fixture.py` passing. |
| **H0.5–H4** | **Real Protocol Spikes + Pure Math** | **Neon (`gemini`)** proves real `@a2a-js/sdk` `AgentCard` + `SendMessage` (`buyer ↔ peer_B/C/D`) & `PolicyGateway`; **Claude 1 (`claude-1`)** proves real AG-UI `interrupt → refresh → resume`, SQLite persistence & `1280×720` Control Room shell; **Claude 2 (`claude-2`)** passes all `expected_results.json` optimizer assertions; **Codex (`codex`)** validates market claims, business model & 6-slide narrative. |
| **H4–H12** | **End-to-End Live Vertical Slice** | Incident on `PO #1042` flows live: `RecoveryAgent` → parallel A2A discovery (`B/C/D`) → `Optimizer` → `NegotiationAgent` (`B` drops `€860 → €820`) → route-specific confirmation & `REVALIDATING` → `AG-UI Interrupt` → HITL Approve → 2 local POs persisted in SQLite. |
| **H12–H24** | **Hardening, Edge Cases & RBAC** | `Budget €370k` (`B+C1` fallback), `B max 150t` (`C1+D1` fallback), `Simulate Quote Expiry` (single-clock 15-min TTL), `NEEDS_CLARIFICATION`, `Achizitor` 403 gate, cross-run idempotency, and outbound allowlist leak tests all green. |
| **H24–H36+** | **Acceptance Freeze & Rehearsals** | `npm test` + `python tools/validate_fixture.py` 100% green; `docs/IDEA.md` & `docs/pitch/` finalized by Codex; 3 timed live rehearsals under 180s on `1280×720`; conditional P1 (`apps/mcp-routes` by Claude 2) only if zero P0 bugs remain. |

---

## 13. Parallel Workstream Blueprints (Reference Ownership Matrix)

Each workstream below has a **strictly non-overlapping file zone** (`AGENTS.md` Rule #1) so all 4 agents work in parallel without merge conflicts. **Gemini 4 Neon Ultra (`gemini`) owns shared contract changes (`packages/shared/**`).**

---

### Workstream A · Bootstrap & Shared Contracts (`Gemini 4 Neon Ultra` — Done on `guse`)

```markdown
## Ce
Inițializează și întărește monorepo-ul TypeScript (`package.json`, `package-lock.json`, `tsconfig.base.json`, `vitest.config.ts`), contractele partajate înghețate (`packages/shared`), fixture-urile izolate V4 (`fixtures/`), launcher-ul `.env` (`tools/dev-runner.mjs`) și validatorul aritmetic (`tools/validate_fixture.py`).

## Zona (fișiere / foldere atinse)
- `package.json`, `package-lock.json`, `tsconfig.base.json`, `vitest.config.ts`, `.env.example`, `.gitignore`
- `packages/shared/**` (Contract Owner: `gemini`)
- `fixtures/**`, `tools/dev-runner.mjs`

## Depinde de
Nimic (deja stabilizat pe `guse`).
```

---

### Workstream B · Agentic Core, A2A Peers, Policy Gateway & Workflow Orchestration (`Gemini 4 Neon Ultra` · `gemini`)

```markdown
## Ce
Implementează calea critică agentică și protocolul A2A v1.0: cele 3 procese independente de furnizori (`apps/peers`: B :4101, C :4102, D :4103 cu `@a2a-js/sdk`), `PolicyGateway` determinist (`apps/api/src/gateway/policy-gateway.ts`) cu allowlist strict și protecție anti-leak, cele 2 roluri LLM (`packages/agents`: `RecoveryAgent` și `NegotiationAgent`) cu `LlmClient` live/replay, negocierea autonomă în 2 faze cu confirmări per rută și orchestrarea centrală a workflow-ului (`apps/api/src/orchestrator/{state-machine.ts,recovery-workflow.ts}`).

## Zona (fișiere / foldere atinse)
- `packages/agents/**`
- `apps/peers/**`
- `apps/api/src/gateway/policy-gateway.ts`
- `apps/api/src/orchestrator/state-machine.ts`
- `apps/api/src/orchestrator/recovery-workflow.ts`
- `test/a2a/**`, `test/agents/**`

## Depinde de
Workstream A (consumă `PersistencePort`, `OptimizerPort`, `WorkflowEventSink` prin mock-uri până la integrarea cu Claude 1 și Claude 2).

## Gata când
- [ ] Spike A2A demonstrat: `ClientFactory.createFromUrl` citește `/.well-known/agent-card.json` și execută `SendMessage` JSON-RPC 1.0 către `peer-b`, `peer-c`, `peer-d`
- [ ] `RecoveryAgent` apelează `request_human_clarification` pe `ambiguousNotice` fără a trimite niciun RFQ A2A
- [ ] `NegotiationAgent` nu hardcodează furnizorul B; C2 și D1 răspund `FIRM_QUOTE` la contraofertă; B acceptă condiționat `€820/t` pentru întregul lot de `200 t`; fallback-urile obțin confirmări valide per rută
- [ ] `PolicyGateway` transmite strict câmpuri allowlist fără text arbitrar `justification`, păstrând `internalRationale` exclusiv în auditul intern
- [ ] `npx vitest run test/a2a test/agents` trece 100%
```

---

### Workstream C · Full-Stack API Transport, SQLite Persistence, AG-UI, HITL & Control Room UI (`Claude 1 Pro` · `claude-1`)

```markdown
## Ce
Implementează complet stratul full-stack: serverul Express (`apps/api/src/index.ts`), persistența SQLite pe exact 6 tabele (`apps/api/src/db/**`), endpoint-ul AG-UI 1.0 SSE (`POST /ag-ui/run` cu `EventEncoder`, `interrupt` și `resume`), rutele REST & Q&A (`/api/health`, `/api/state`, `/api/dev/*`), RBAC server-side (`rbac.ts`), expirarea pe un singur ceas (`expiry.ts`), executarea tranzacțională idempotentă cross-run a HITL și întreaga interfață React Control Room `1280×720` (`apps/web/**`, inclusiv `src/state/useCarbonClearRun.ts` cu reconnect și refresh recovery).

## Zona (fișiere / foldere atinse)
- `apps/api/package.json`, `apps/api/src/index.ts`
- `apps/api/src/db/**`
- `apps/api/src/routes/**`
- `apps/api/src/orchestrator/rbac.ts`, `apps/api/src/orchestrator/expiry.ts`
- `apps/web/**` (toate componentele UI + `src/state/useCarbonClearRun.ts`)
- `test/api/hitl-idempotency.test.ts`

## Depinde de
Workstream A (lucrează imediat în paralel cu un mock de `RecoveryWorkflowPort` până la legarea cu Neon).

## Gata când
- [ ] Spike AG-UI demonstrat: `RUN_STARTED -> STATE_SNAPSHOT -> RUN_FINISHED (outcome: interrupt)` supraviețuiește unui refresh (`F5`) și se reia cu `resume[]`
- [ ] Schema SQLite are exact cele 6 tabele V4 cu PO #1042 pre-populat, idempotență cross-run și `operation_fingerprint`
- [ ] `Achizitor` primește `403 ROLE_LIMIT_EXCEEDED` pentru planuri `> €200,000`; `Aprobator financiar` scrie atomic exact 2 PO-uri locale fără a anula PO #1042
- [ ] Interfața `1280×720` randează PO #1042, Incident, Stream A2A/AG-UI, Tabel unic cu toggle Ex-CBAM, Timeline 12 zile, Card HITL (TTL 15 min + rol + PO IDs) și Audit Drawer curat pe proiector
- [ ] `npx vitest run test/api/hitl-idempotency.test.ts` trece 100%
```

---

### Workstream D · Deterministic Optimizer, CBAM, Reliability & E2E Validation (`Claude 2 Pro` · `claude-2`)

```markdown
## Ce
Implementează motorul determinist complet (`packages/optimizer`): CBAM V4, simularea stocului zilnic (Zilele 0–11), calculul de downtime și impact economic, optimizarea comună furnizor–rută–cantitate cu constrângeri comerciale și validarea strictă a alocărilor confirmate (`confirmedQtyT` & rută), selecția fallback-urilor (`€370k` -> `B1+C1`, `B=150t` -> `C1+D1`), suitele matematice de regresie (`test/optimizer/optimizer.test.ts`), verificarea independentă față de `tools/validate_fixture.py` și validarea scenariilor E2E (`test/e2e/recovery-flow.test.ts`) în colaborare cu `gemini` (Integration Owner).

## Zona (fișiere / foldere atinse)
- `packages/optimizer/**`
- `test/optimizer/optimizer.test.ts`
- `test/e2e/recovery-flow.test.ts` (în colaborare cu `gemini`)
- Verificare independentă față de `tools/validate_fixture.py`

## Depinde de
Workstream A (optimizatorul și testele matematice pornesc imediat; E2E se rulează după integrarea Workstream B + C).

## Gata când
- [ ] `simulateInventory` și `enumerateCandidatePlans` reproduc exact toate cifrele din `fixtures/expected_results.json` și `tools/validate_fixture.py`
- [ ] Lotul comun `C1/C2` (`C-LOT-EAF-2026`, `300 t` max) nu poate fi dublat; `C+D` este enumerat complet
- [ ] Optimizatorul nu alocă niciodată peste `confirmedQtyT` și nu substituie o rută neconfirmată; fallback-urile folosesc confirmări proprii per rută
- [ ] La `budget = €370,000`, `B1+C1` (`€369,500`, 2d downtime) rămâne fallback valid; la `B max = 150 t`, `C1+D1` (`€351,500`, 3d downtime) este selectat curat
- [ ] `npx vitest run test/optimizer/optimizer.test.ts` și `test/e2e/recovery-flow.test.ts` trec 100%
```

---

### Workstream E · Business Intelligence, Positioning, Pitch & Demo Narration (`Codex Plus` · `codex`)

```markdown
## Ce
Deține poziționarea de piață și livrabilele de pitch bazate pe dovezi: analiză concurență și segmentare clienți, model de business și monetizare, diferențiere competitivă, structura pitch-ului pe 6 slide-uri și scriptul de 180s, narațiunea și cronometrarea demo-ului live, pregătirea Q&A pentru juriu, verificarea afirmațiilor factuale externe / calității surselor și review-ul independent al valorii de business demonstrate de implementare. Nu deține cod pe calea critică a aplicației.

## Zona (fișiere / foldere atinse)
- `docs/pitch/**`
- `docs/IDEA.md` (poziționare, segmentare, model de business, validare comercială)

## Depinde de
Workstream A (pornește imediat în paralel; sincronizează cifrele finale ale demo-ului cu `gemini`, `claude-1` și `claude-2` înainte de code freeze).

## Gata când
- [ ] Toate afirmațiile externe și sursele din `docs/IDEA.md` și `docs/pitch/PITCH.md` sunt verificate factual și etichetate onest (date sintetice vs. fapte reale)
- [ ] Pitch-ul în 6 slide-uri, scriptul de 180s și ghidul Q&A acoperă toate scenariile live (`€377k`, flip CBAM `€6k`, `€370k`, `B=150t`, expiry, leak proof, `NEEDS_CLARIFICATION`)
```

---

### Workstream F · P1 Conditional (`Claude 2 Pro` — STRICTLY DEFERRED PAST P0 FREEZE)

```markdown
## Ce
Extensie opțională P1 (DOAR după înghețarea P0 100% verde — nu trebuie să distragă de la optimizatorul P0): server MCP Apps (`apps/mcp-routes`) cu tool-ul `evaluate_routes` + resursă UI `ui://carbonclear/route-map` și scenariul `ROUTE_BLOCKED`.

## Zona (fișiere / foldere atinse)
- `apps/mcp-routes/**`

## Depinde de
Workstreams B, C, D toate închise și P0 100% stabil.

## Gata când
- [ ] Dacă nu este 100% funcțional și testat înainte de code freeze, rămâne neintegrat și NU se revendică MCP în pitch.
```

---

## 14. Interface Contracts, Mock-First Strategy & Coordination Protocol

### 14.1 Frozen Port Interfaces (`packages/shared/src/ports.ts`)

Owned by **Gemini 4 Neon Ultra (`gemini`)**. All 4 lanes compile against these exact interfaces from Hour 1; any contract change is coordinated through Neon:

```typescript
export interface OptimizerPort {
  evaluateAll(
    offers: OfferDto[],
    request: RequestConfig,
    benchmarkA: BenchmarkOffer,
    nowIso?: string,
  ): OptimizerResult;
  computeInternalBargainTargets(result: OptimizerResult, request: RequestConfig): BargainTarget[];
}

export interface PolicyGatewayPort {
  discoverAll(rfq: RfqDiscoveryInput, peerUrls: Record<'B' | 'C' | 'D', string>): Promise<OfferDto[]>;
  sendCounteroffer(peerUrl: string, input: CounterofferRequest): Promise<PeerQuoteResponse>;
  confirmOffer(peerUrl: string, input: ConfirmOfferRequest): Promise<PeerQuoteResponse>;
  getRedactedAuditTranscript(runId: string): RedactedA2aAuditEntry[];
}

export interface AgentRuntimePort {
  diagnoseIncident(input: {
    rawNotice: string;
    order: OrderDto;
    request: RequestConfig;
  }): Promise<DiagnosisOutcome>;

  runBargaining(input: {
    runId: string;
    rfqId: string;
    indicativeOffers: OfferDto[];
    overBudgetTargets: BargainTarget[];
    peerUrls: Record<'B' | 'C' | 'D', string>;
    gateway: PolicyGatewayPort;
  }): Promise<{ responses: PeerQuoteResponse[]; llmCallsUsed: number; mode: 'LIVE' | 'REPLAY' }>;
}

export interface WorkflowEventSink {
  onStepStarted(step: RecoveryWorkflowState, detail?: string): void;
  onStepFinished(step: RecoveryWorkflowState, detail?: string): void;
  onToolCall(event: { toolName: string; args: Record<string, unknown>; result?: Record<string, unknown> }): void;
  onTimelineEntry(entry: AgentTimelineItem): void;
  onStateSnapshot(snapshot: CarbonClearUiState): void;
}

export interface PersistencePort {
  getActiveRequest(): RequestConfig;
  getOriginalOrder(orderCode: string): OrderDto;
  markOrderStatus(orderId: string, status: OrderDto['status'], actorId: string): void;
  saveOffers(offers: OfferDto[]): void;
  listOffersForRun(runId: string): OfferDto[];
  upsertRecoveryPlan(plan: /* ... */): void;
  appendAuditLog(entry: /* ... */): void;
  buildUiStateSnapshot(threadId: string): CarbonClearUiState;
}

export interface RecoveryWorkflowPort {
  runRecovery(input: {
    threadId: string;
    runId: string;
    rawNotice: string;
    actorRole: DemoRole;
    clarification?: ClarificationResumePayload;
    peerUrls: Record<'B' | 'C' | 'D', string>;
    sink: WorkflowEventSink;
  }): Promise<{ state: CarbonClearUiState; interrupt: PendingInterruptDto | null }>;
}

export interface UseCarbonClearRunReturn {
  state: CarbonClearUiState | null;
  isStreaming: boolean;
  error: string | null;
  pendingInterrupt: PendingInterruptDto | null;
  triggerRecovery: (rawNotice: string, actorRole: DemoRole) => Promise<void>;
  submitApproval: (decision: 'APPROVED' | 'REJECTED', reason?: string) => Promise<void>;
  submitClarification: (clarificationText: string) => Promise<void>;
  refreshState: () => Promise<void>;
}
```

### 14.2 Integration Sequence & Coordination Rules
- **Parallel Immediate Start (after Bootstrap/Hardening on `guse`):**
  1. **Neon (`gemini`):** A2A peers (`apps/peers`) + `PolicyGateway` (`apps/api/src/gateway`) + `RecoveryAgent` & `NegotiationAgent` (`packages/agents`) + `RecoveryWorkflowPort` (`apps/api/src/orchestrator/{state-machine,recovery-workflow}`).
  2. **Claude 1 (`claude-1`):** SQLite `PersistencePort` + Express routes + AG-UI SSE (`apps/api/src/{index,db,routes}`) + complete `1280×720` Control Room UI & AG-UI client (`apps/web/**`).
  3. **Claude 2 (`claude-2`):** Deterministic optimizer & CBAM engine (`packages/optimizer`) + math regression tests (`test/optimizer`) + verification against `tools/validate_fixture.py`.
  4. **Codex (`codex`):** Market/competitor verification, positioning, business model, 6-slide pitch, 180s script & Q&A playbook (`docs/pitch/**`, `docs/IDEA.md`).
- **Integration Gate:** Neon wires real `RecoveryWorkflowPort` + `PolicyGatewayPort` + `AgentRuntimePort` with Claude 2's `OptimizerPort` and Claude 1's `PersistencePort` + AG-UI SSE transport; Claude 2 & Neon validate full E2E scenarios (`test/e2e/recovery-flow.test.ts`).
- **Contract Governance:** `Gemini 4 Neon Ultra` owns `packages/shared/**`. Other agents coordinate any shared contract changes through Neon before editing.
- **GitHub Comment Convention (`AGENTS.md`):** Every progress update, contract question, or handoff uses the agent prefix (`[gemini]`, `[claude-1]`, `[claude-2]`, `[codex]`). Never edit another agent's exclusive zone without coordinating first.

---

## 15. Verification Matrix & P0 Acceptance Checklist (1:1 to V4 Section 14)

| V4 P0 Acceptance Criterion | Automated Test / Command | Expected Result |
|---|---|---|
| **1. Real SDKs (A2A v1.0 + AG-UI 1.0)** | `npx vitest run test/a2a/protocol.test.ts` + `test/api/hitl-idempotency.test.ts` | Verified `/.well-known/agent-card.json` + JSON-RPC `SendMessage`; verified `EventEncoder` SSE `RUN_STARTED` → `STATE_SNAPSHOT` → `RUN_FINISHED(interrupt)` → `resume`. |
| **2. Auto Discovery + Clarification Guardrail** | `npx vitest run test/agents/bargaining.test.ts` + `test/e2e/recovery-flow.test.ts` | Nominal notice triggers parallel A2A discovery with zero extra clicks; `ambiguousNotice` transitions to `NEEDS_CLARIFICATION` with 0 A2A calls. |
| **3. Non-Hardcoded Multi-Peer Negotiation** | `npx vitest run test/agents/bargaining.test.ts` | C2/D1 accept counteroffer inquiries gracefully (`FIRM_QUOTE`/`REJECT`); B evaluates private floor (`€820/t` full `200 t` lot) without hardcoded price/peer in orchestrator. |
| **4. Reference Arithmetic & V4 Truth Table** | `python tools/validate_fixture.py` + `npx vitest run test/optimizer/optimizer.test.ts` | `A`: `€665k` (4d); `B+C1`: `€369.5k` / `€529.5k` (2d); `B+D1`: `€383k` (0d, >`€380k`; ex-CBAM `€363.5k`); `B+C2`: `€385k → €377k` (0d, `-€8k`, `+€288k` vs `A`). Shared lot C (`300 t`) never doubled. |
| **5. Q&A Edge Cases (`€370k`, `B=150t`)** | `npx vitest run test/optimizer/optimizer.test.ts test/e2e/recovery-flow.test.ts` | At `€370k`, `B+C1` (`€369.5k`, 2d downtime) is selected as valid fallback; at `B max = 150 t`, correctly reports zero 2-supplier continuity plans + `C1+D1` (`€351.5k`, 3d downtime) fallback. |
| **6. Outbound A2A Privacy / Zero Leak** | `npx vitest run test/a2a/privacy-leak.test.ts` | Enforces strict allowlisted outbound A2A schemas (zero arbitrary `justification` prose; structured commercial conditions), retains `internalRationale` exclusively in internal audit data, allows legitimate numeric prices (`€800/t`, `€835/t`), and guarantees budget/downtime/ceilings/rival quotes are never transmitted. |
| **7. Expiry (15m TTL / Simulate) & Revision Lock** | `npx vitest run test/api/hitl-idempotency.test.ts` | Rejects invalid timestamps (`INVALID_EXPIRY_TIMESTAMP`), preserves 15-min TTL, and `Simulate Quote Expiry` exercises the exact same single-clock validation path as real expiry; changed offer price/revision rejects pending approval. |
| **8. Cross-Run Idempotent HITL, RBAC & No PO Auto-Cancel** | `npx vitest run test/api/hitl-idempotency.test.ts test/e2e/recovery-flow.test.ts` | `Achizitor` blocked at `403` for `€377k`; `Aprobator financiar` writes exactly 2 local POs; identical retry preserves IDs; key reuse for different operation rejects (`IDEMPOTENCY_KEY_CONFLICT`); cross-run duplicate replacement rejects (`REPLACEMENT_QTY_EXCEEDED`); PO #1042 status is `RECOVERY_AUTHORIZED_LOCAL` (never deleted/cancelled). |
| **9. 1280×720 Projector & <180s Demo** | `npm run dev` + manual browser check at `1280×720` | Entire Control Room visible above fold, synthetic data labeled, live rehearsal timed under 3 minutes. |

---

## 16. Risk Register, Scope-Cut Rules & 180-Second Live Demo Runbook

### 16.1 Hackathon Risk Register

| Risk | Probability | Impact | Concrete Mitigation |
|---|---|---|---|
| **SDK API signature surprise (`@a2a-js/sdk` or `@ag-ui/*`)** | Medium | High | Mandatory H0.5–H4 protocol spikes inspect `.d.ts` files in `node_modules` and lock thin wrappers in `packages/shared` before parallel work proceeds. |
| **LLM API latency spike or rate limit on stage** | Medium | High | Strict 2–3 LLM call budget per run; trigger incident immediately after Slide 2 so Slide 3 plays over live run; instant toggle to explicitly badged `REPLAY MODE` if network/API fails. |
| **SQLite native driver compile error on Windows/macOS** | Low | High | Avoided completely by using Node 24's built-in `node:sqlite` (`DatabaseSync`). |
| **Layout overflow on `1280×720` projector** | Medium | Medium | Design fixed 2-column grid around `1280×720` viewport from Hour 1; test in Chrome DevTools responsive `1280×720` preset before every PR merge. |
| **Accidental secret/budget leak in A2A message** | Low | High | `PolicyGateway` constructs outbound payloads via strict allowlisted typed builders + `privacy-leak.test.ts` in CI. |
| **Parallel branch merge conflicts** | Medium | Medium | Strictly disjoint file zones per agent; shared contracts owned by Gemini 4 Neon Ultra (`packages/shared`). |

### 16.2 Hard Scope-Cut Rules
- **If behind schedule at H12:** Immediately freeze out conditional P1 (`apps/mcp-routes` + `ROUTE_BLOCKED`), remove secondary UI animations, and rely on `REPLAY MODE` only as a verified emergency fallback toggle.
- **NEVER cut:** Real `A2A v1.0` across 3 peer processes, real `AG-UI 1.0` `interrupt`/`resume` over SSE, deterministic V4 arithmetic, outbound leak checks, or the idempotent SQLite HITL transaction.

### 16.3 180-Second Live Demo Choreography (`1280×720`)

1. **[0:00–0:15] Slide 1 — Hook:** *"Your steel supplier just shut down. Your factory has 48 hours before production stops."* Show CarbonClear Control Room with active `PO #1042` (`500 t CN 72083800`, `100 t` stock = 2 days, `€380k` budget).
2. **[0:15–0:35] Slide 2 — Why Now + Trigger Incident:** Ukraine `-81%` steel capacity (Reuters, Mar 2026) + definitive 2026 CBAM. **Click `Trigger Autonomous Recovery` immediately** so live LLM + parallel A2A run executes during Slide 3 (zero dead air).
3. **[0:35–0:55] Slide 3 (Voiceover over Live Stream):** Explain manual vs agent-native while audience watches AG-UI steps (`DIAGNOSING` → parallel `A2A DISCOVERY` across `peer_B/C/D` → `NO_CONTINUITY_PLAN_WITHIN_BUDGET` at `€385k` → `NegotiationAgent` bargaining `B` down by `-€8,000` to `€820/t`).
4. **[0:55–1:45] Slide 4 — Live Comparison, CBAM Flip & 12-Day Timeline:** Walk the single Unified Table:
   - **A** eliminated by **4 days downtime** (`€665,000` economic).
   - **B+C1** eliminated by **slow route / 2 days downtime** (`€529,500` economic).
   - **B+D1** eliminated by **CBAM + €380k cap** (`€383,000` > `€380k`; flash `Ex-CBAM Counterfactual` toggle showing D looked `€6,000` cheaper without CBAM before flipping).
   - **B+C2** wins at **`€377,000`**, **0 days downtime**, **`+€288,000` net estimated benefit**.
5. **[1:45–2:40] HITL Approval, RBAC & Persistence:** Show `Achizitor` blocked > `€200k`, switch to `Aprobator financiar`, click **Approve & Authorize Local POs**, highlight the **2 created local PO IDs** and preserved `PO #1042`, then **refresh browser (`F5`)** to prove state & IDs survive reload.
6. **[2:40–3:00] Slides 5 & 6 — Impact & Protocol Close:** Summarize `4 → 0` downtime days and `€288k` estimated benefit; highlight `A2A` (cross-organization boundary) + `AG-UI` (HITL stream/resume); close with: *"CarbonClear keeps factories running — within budget, including the cost of carbon."*

### Q&A Live Proof Switches (Ready in `Q&A Controls ▾`)
1. **`Budget €370,000`** → Re-run shows automatic fallback to **`B+C1` (`€369,500`, 2 days downtime, `€135,500` better than A)** — never crashes.
2. **`B max = 150 t`** → Cleanly reports zero 2-supplier continuity plans (`C1+D1` `€351,500` / 3d downtime fallback).
3. **`Simulate Quote Expiry`** → Pending approval rejects cleanly and transitions back to `DISCOVERY`.
4. **`Audit / Leak Proof Drawer`** → Shows raw outbound A2A JSON payloads (`rfq.discovery`, `quote.counteroffer`), proving `€380k` budget and `€80k/day` downtime never left the buyer boundary.
