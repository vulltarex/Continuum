# Continuum

**Continuum — Recover Fast. Stay Compliant. Keep Control.**

Continuum is an agent-native industrial procurement and supply chain recovery web application built for European manufacturers buying imported steel (`CN 72083800`). When a supplier fails or a plant starts a new sourcing request, Continuum's bounded AI agents interpret unstructured disruption notices, discover quotes in parallel from isolated supplier peers over **A2A v1.0**, autonomously request missing compliance evidence, negotiate non-binding commercial counteroffers through an anti-leak **Policy Gateway**, and stream ranked, confirmed purchasing alternatives to a human decision-maker over **AG-UI 1.0** — while keeping every financial calculation, compliance verdict, and local purchase-order commitment deterministic and strictly behind server-enforced human authorization.

---

## Hackathon Requirements

This section directly addresses the four mandatory requirements in [docs/CHALLENGE.md](docs/CHALLENGE.md).

### 1. Purpose

> *"Define the problem and how it is solved conventionally, and how the user can solve it with the help of an agent-native application."*

#### The Industrial Problem
European manufacturers importing hot-rolled steel coil (`CN 72083800`) operate lean, just-in-time inventories — often holding only 48 hours of stock — while facing simultaneous supply and regulatory pressures in 2026:
1. **Severe supply disruptions:** When a primary supplier stops delivering, every day of factory downtime costs tens of thousands of euros (`€80,000/day` in Continuum's synthetic reference scenario).
2. **Definitive EU CBAM & import compliance:** Since January 1, 2026, EU Carbon Border Adjustment Mechanism (CBAM) exposure penalizes imports lacking verified installation emissions, alongside EU iron-and-steel origin restrictions and lot-level melt-and-pour traceability requirements. A supplier with a lower headline price can exceed the authorized commercial budget once carbon cost is added, or be legally blocked on restricted steel input provenance.

#### Conventional Workflow vs. Continuum (Agent-Native)

| Dimension | Conventional Process | Continuum (Agent-Native) |
|---|---|---|
| **Disruption triage** | Procurement manager receives an email/phone call, manually inspects ERP/Excel stock, and verifies whether the original PO was released. | `RecoveryAgent` interprets the free-text notice via validated function calling, checks release evidence, halts in `NEEDS_CLARIFICATION` on ambiguity, and marks the original PO `AT_RISK` (never auto-cancels it). |
| **Supplier outreach** | Sequential phone calls and emails across time zones to backup suppliers, waiting hours or days for replies. | Central orchestrator dispatches parallel non-binding **A2A v1.0** RFQs through `PolicyGateway` to isolated supplier peer services (`Peer B`, `Peer C`, `Peer D`). |
| **Compliance & evidence** | Manual email chasing for Mill Test Certificates (MTCs) and origin declarations; compliance often checked late or inconsistently. | Deterministic compliance engine screens all 5 provenance dimensions; when lot-specific evidence is missing, `ComplianceAgent` autonomously requests it over A2A while code validates returned documents. |
| **Cost, route & stock analysis** | Spreadsheets built under pressure, frequently separating freight, CBAM, shared-lot capacity, and day-by-day inventory outage risk. | Deterministic integer-cent optimizer enumerates valid 1- and 2-supplier plans, simulates daily closing stock across the 12-day horizon, enforces shared-lot limits, and computes CBAM-inclusive landed and economic costs. |
| **Negotiation** | Dozens of manual back-and-forth messages while quotes expire and internal budget ceilings risk leaking. | `NegotiationAgent` conditionally negotiates non-binding counteroffers through a strict allowlist `PolicyGateway` that strips free-text rationale and blocks raw budget, downtime cost, internal ceilings, and rival quotes from ever leaving the buyer boundary. |
| **Decision & execution** | Email sign-off and manual ERP entry prone to duplicate orders, stale quotes, or exceeded approval thresholds. | **AG-UI 1.0** streams live progress and pauses via native `interrupt`/`resume` for human selection and role-checked authorization (`Achizitor` `≤ €200,000`; `Aprobator financiar` `> €200,000`), then commits local POs in one atomic, idempotent SQLite transaction. |

#### Why Agents Are Architectural (Not a Bolt-On Chatbot)
AI agents in Continuum are not an optional chat sidebar over a static CRUD dashboard:
- Unstructured disruption notices, commercial flexibility cues in supplier terms, targeted counteroffer strategy, and missing-evidence retrieval require bounded language reasoning coupled to real typed tools.
- Every numerical calculation (integer EUR cents, CBAM, daily stock simulation, plan ranking), compliance verdict (`PASS` / `BLOCKED` / `EVIDENCE_REQUESTED`), outbound privacy filter, and database write remains deterministic code.
- In the synthetic V4 reference scenario (`fixtures/buyer_fixture.json`, `fixtures/expected_results.json`), autonomous recovery with A2A negotiation turns a `4-day` downtime manual benchmark (`A`: `€345,000` landed + `€320,000` downtime = `€665,000` economic cost) into **`B1+C2`** (`€377,000` landed after `-€8,000` negotiated savings on Peer B, `0` outage days, `1-day` buffer) — an illustrative **`+€288,000` net economic benefit** within the `€380,000` budget (all figures are explicitly labeled synthetic demonstration data).

---

### 2. Capability Mapping

> *"Create a table for the application's capabilities, indicating which capabilities can be exercised by both agent and user and which only by the regular user. Another important topic is to map the rights and roles for each user and agent in this table."*

#### Legend
- **Execute** — Actor directly performs or triggers the capability within its verified permission boundary.
- **Initiate** — Actor starts the workflow or request; backend orchestrator/code carries out execution.
- **Request Tool** — LLM agent selects a bounded, schema-validated tool call; deterministic backend/gateway validates and executes the actual operation.
- **Assist (Read-Only)** — Actor inspects or explains state without any write, network, or mutation capability.
- **No Permission** — Actor cannot exercise or invoke this capability (enforced in backend code, tool allowlists, and `PolicyGateway`).

| Capability | Category | Procurement Manager / Achizitor | Financial Approver / Aprobator financiar | Recovery Agent | Negotiation Agent | Compliance Agent | Contextual Assistant | Enforcement & Backend Ownership |
|---|---|---|---|---|---|---|---|---|
| **Start recovery workflow (`RECOVERY`)** | Human-initiated | Initiate (`POST /ag-ui/run`) | Initiate (`POST /ag-ui/run`) | No Permission | No Permission | No Permission | No Permission | Orchestrator runs `DETECTED → DIAGNOSING`; requires `rawNotice`. |
| **Start procurement workflow (`SOURCING`)** | Human-initiated | Initiate (`POST /api/requests` + `POST /ag-ui/run`) | Initiate (`POST /api/requests` + `POST /ag-ui/run`) | No Permission | No Permission | No Permission | No Permission | Backend validates CN code (`72083800`), lot step, and isolates thread (`DETECTED → DISCOVERY`). |
| **Configure purchasing constraints & demo overrides** | Human-exclusive | Execute (wizard / `POST /api/requests`, `/api/dev/scenario`) | Execute (wizard / `POST /api/requests`, `/api/dev/scenario`) | Assist (Read-Only) | No Permission (raw budget hidden) | Assist (Read-Only, CN/lot only) | Assist (Read-Only) | Agents can never alter budget, deadline, lot step, or downtime parameters. |
| **Interpret disruption notifications** | Shared (Human + Agent) | Initiate (submits/edits notice) | Assist (Read-Only) | Request Tool (`record_incident_diagnosis`) | No Permission | No Permission | Assist (Read-Only) | Deterministic ambiguity/release guard overrides to `NEEDS_CLARIFICATION`; backend marks original PO `AT_RISK` (never cancels). |
| **Request and provide clarifications** | Shared (Human + Agent) | Execute (submits signed release proof & qty via AG-UI `resume`) | Execute (submits signed release proof & qty via AG-UI `resume`) | Request Tool (`request_human_clarification`) | No Permission | No Permission | Assist (Read-Only) | Orchestrator emits AG-UI `needs_clarification` interrupt; zero A2A calls occur before release verification. |
| **Discover supplier offers (A2A Phase 1)** | Autonomous (Backend-executed) | Initiate (via workflow run) | Initiate (via workflow run) | No Permission (hands off to orchestrator) | No Permission | No Permission | No Permission | Central orchestrator invokes `PolicyGateway.discoverAll` over A2A v1.0 using server-owned `RequestConfig`. |
| **Evaluate compliance & optimize plans** | Deterministic Backend | Assist (Read-Only, ex-CBAM toggle) | Assist (Read-Only, ex-CBAM toggle) | No Permission | No Permission | No Permission (zero verdict authority) | Assist (Read-Only) | **100% deterministic code** (`packages/optimizer`): integer-cent math, CBAM lookup, daily stock simulation, and rule verdicts (`PASS`/`BLOCKED`/`EVIDENCE_REQUESTED`). |
| **Request compliance evidence (A2A)** | Autonomous Agent | No Permission (triggers via workflow or simulated replay) | No Permission | No Permission | No Permission | Request Tool (`request_supplier_evidence`, `conclude_compliance_screening`) | No Permission | Bounded to ≤2 rounds / ≤2 LLM calls; `PolicyGateway` dispatches `compliance.evidence_request`; deterministic engine validates returned documents. |
| **Negotiate commercial terms (A2A Phase 2)** | Autonomous Agent | No Permission (controls constraints/reset) | No Permission | No Permission | Request Tool (`send_counteroffer`, `conclude_negotiation`) | No Permission | No Permission | Conditional (only when no within-budget continuity plan exists); ≤2 rounds / ≤3 LLM calls; non-binding; `PolicyGateway` strips rationale & enforces anti-leak allowlist. |
| **Confirm supplier offers (non-binding A2A)** | Shared (Agent / Human-initiated via Backend) | Initiate for indicative favorite (`POST /api/runs/:threadId/confirm-candidate`) | Initiate for indicative favorite (`POST /api/runs/:threadId/confirm-candidate`) | No Permission | Request Tool (`request_firm_confirmation`) | No Permission | No Permission | Orchestrator / `PolicyGateway` sends `quote.confirm` with `dispatchAfterHumanApproval: true` (15-min TTL) and enforces non-conflicting confirmation integrity. |
| **Manage supplier preferences (favorites / trusted-only)** | Human-exclusive | Execute (`POST /api/preferences`) | Execute (`POST /api/preferences`) | No Permission | No Permission | No Permission | No Permission | Deterministic SQLite re-ranking only (zero LLM, zero A2A); favorites never override compliance blocks. |
| **Inspect evaluated plans & offers** | Human + Read-Only Assistant | Execute (table, chart, detail drawer) | Execute (table, chart, detail drawer) | No Permission | No Permission | No Permission | Assist (Read-Only) | Read-only UI views hydrated from `GET /api/state` and AG-UI `STATE_SNAPSHOT`. |
| **Select executable alternative** | Human-exclusive | Execute (`POST /api/runs/:threadId/select-candidate`) | Execute (`POST /api/runs/:threadId/select-candidate`) | No Permission | No Permission | No Permission | No Permission | Server-authoritative selection persisted in SQLite (`HUMAN_SELECTED_CANDIDATE` audit entry); survives browser refresh. |
| **Approve or reject plans (HITL)** | Human-exclusive | Execute (`≤ €200,000` approve; any reject) | Execute (all values, required `> €200,000`) | No Permission | No Permission | No Permission | No Permission | AG-UI `resume` bound to `planId + revision + planHash + decisionSetId + selectedCandidateId + complianceSnapshotHash + 15-min TTL`. |
| **Authorize financial commitments** | Human-exclusive (Role-tiered) | Execute (`≤ €200,000` default `achizitorApprovalLimitCents`) | Execute (`> €200,000`, e.g., `€377,000` winner) | No Permission | No Permission | No Permission | No Permission | Server-side RBAC check (`apps/api/src/orchestrator/rbac.ts`) returns `ROLE_LIMIT_EXCEEDED` when `Achizitor` attempts `> €200,000`. |
| **Create local purchase orders (SQLite CRUD)** | Backend-executed (Human-gated) | Initiate (only via valid HITL approval) | Initiate (only via valid HITL approval) | No Permission | No Permission | No Permission | No Permission | Executed exclusively by `executeHitlApprovalTransaction` (`BEGIN IMMEDIATE`) in SQLite after passing all 10-term offer, RBAC, expiry, idempotency, and cross-run quantity-cap checks. |
| **Inspect audit history & A2A leak proof** | Human + Read-Only Assistant | Execute (`AuditDrawer`) | Execute (`AuditDrawer`) | No Permission | No Permission | No Permission | Assist (Read-Only) | Append-only `audit_log` with `actor_type` (`user`, `agent`, `system`, `peer`) and redacted outbound/inbound A2A payloads. |
| **Explain workflow decisions & tradeoffs** | Read-Only Assistant | Initiate (`POST /api/assistant/ask`) | Initiate (`POST /api/assistant/ask`) | No Permission | No Permission | No Permission | Execute (tool-free, `readOnly: true`) | Grounded strictly in `< 4 KB` redacted `CarbonClearUiState` packet; refuses mutation commands and unavailable private facts. |

#### Clear Separation of Responsibilities
- **Human-exclusive:** Configuring budgets/constraints, providing signed PO release clarification, managing supplier favorites/trusted-only preferences, selecting the target candidate, rejecting plans, and authorizing financial commitments (with server-checked role limits: `Achizitor ≤ €200,000`, `Aprobator financiar > €200,000`).
- **Autonomous agent capabilities (tool requests validated by code):** Incident diagnosis (`RecoveryAgent`), bounded missing-evidence retrieval over A2A (`ComplianceAgent`), and conditional non-binding counteroffers/confirmations over A2A (`NegotiationAgent`).
- **Read-only assistant boundary:** `ContextualAssistant` ("Ask Continuum") has **zero tools**, enforces `readOnly: true` on the server, never accesses SQLite, peer fixtures, or A2A, and degrades safely to `DEGRADED_FALLBACK` if the LLM is unavailable.
- **Deterministic backend responsibilities (never delegated to an LLM):** Integer-cent arithmetic, CBAM rate validation, 12-day stock simulation, exhaustive 1- and 2-supplier plan enumeration, compliance rule verdicts (`PASS` / `BLOCKED` / `EVIDENCE_REQUESTED`), `PolicyGateway` outbound allowlist/anti-leak enforcement, and atomic/idempotent SQLite transactions.

---

### 3. Agent Execution

> *"Implement at least one agent that performs a real, demonstrable action, not just generating text responses."*

Continuum executes multi-step, verifiable actions across isolated processes and persistent SQLite state — not text-only replies:

1. **Bounded LLM Agents & Gemini Function Calling (`packages/agents/src/`):**
   - `RecoveryAgent` (`recovery-agent.ts`): 2 Zod-validated tools (`record_incident_diagnosis`, `request_human_clarification`), 1 LLM call per run, zero A2A access. Unstructured notices are wrapped in `<untrusted_supplier_quote>` delimiters; deterministic code overrides to `NEEDS_CLARIFICATION` if release evidence is missing or notice wording is ambiguous.
   - `ComplianceAgent` (`compliance-agent.ts`): 2 Zod-validated tools (`request_supplier_evidence`, `conclude_compliance_screening`), capped at ≤2 rounds / ≤2 LLM calls. Dispatches real A2A `compliance.evidence_request` calls via `PolicyGateway` only for offers with actionable missing evidence; never decides `PASS` or `BLOCKED`.
   - `NegotiationAgent` (`negotiation-agent.ts`): 3 Zod-validated tools (`send_counteroffer`, `request_firm_confirmation`, `conclude_negotiation`), capped at ≤2 rounds / ≤3 LLM calls. Operates only via `PolicyGateway`, never receives raw plant budget or downtime cost, and is guarded in code against hallucinated `offerId`s, duplicate attempts, invalid quantities, or prices exceeding internal ceilings.
   - `ContextualAssistant` (`contextual-assistant.ts`): 0 tools, tool-free `llm.generateText`, strictly read-only Q&A with clickable citations into the UI detail drawer.
   - In `LLM_MODE=live`, `createGeminiLlmClient` (`llm-client.ts`) uses `@google/genai` (default `gemini-3.5-flash-lite`, `temperature: 0`, `FunctionCallingConfigMode.ANY`, `allowedFunctionNames`, 15 s timeout). In `LLM_MODE=replay`, a deterministic heuristic replay client drives the exact same tool schemas, orchestrator, A2A peers, optimizer, and SQLite ledger.
2. **Central Workflow Orchestration (`apps/api/src/orchestrator/recovery-workflow.ts`, `state-machine.ts`):**
   - Drives a strict 12-state machine across both `RECOVERY` (`DETECTED → DIAGNOSING → ...`) and `SOURCING` (`DETECTED → DISCOVERY → ...`) modes.
   - Coordinates internal agents, invokes deterministic `ComplianceEngine` and `Optimizer`, calls `PolicyGateway` for A2A communication, pre-confirms up to 3 non-conflicting executable alternatives (1 on `v4_frozen` baseline), and pauses in `AWAITING_APPROVAL` via AG-UI `interrupt`.
3. **Human-Authorized Transactional Execution (`apps/api/src/db/repository.ts`):**
   - On AG-UI `resume` with `decision: 'APPROVED'`, `executeHitlApprovalTransaction` runs a single SQLite `BEGIN IMMEDIATE` transaction that checks idempotency + SHA-256 operation fingerprint, revision, `planHash`, `complianceSnapshotHash`, 15-minute single-clock TTL, 10-term live offer integrity, cross-run quantity caps (reinforced by 2 SQLite triggers), and server-side RBAC threshold — then atomically inserts local `CREATED_LOCAL` purchase orders, transitions `PO-1042` to `RECOVERY_AUTHORIZED_LOCAL` (never cancelling it), and writes append-only audit entries.

#### Agent Execution Flow

```mermaid
flowchart TD
  START["User triggers RECOVERY notice or SOURCING request"] --> MODE{"Workflow mode"}
  MODE -->|"RECOVERY"| DIAG["DIAGNOSING: RecoveryAgent LLM function calling"]
  DIAG --> CLARIFY{"Ambiguous or missing release proof?"}
  CLARIFY -->|"Yes (0 A2A calls)"| INT_CL["NEEDS_CLARIFICATION: AG-UI interrupt"]
  INT_CL -->|"Human submits release proof (AG-UI resume)"| DIAG
  CLARIFY -->|"Confirmed"| ATRISK["Backend marks PO-1042 AT_RISK (never cancels)"]
  ATRISK --> DISC["DISCOVERY: PolicyGateway parallel A2A v1.0 RFQs to Peers B, C, D"]
  MODE -->|"SOURCING"| DISC

  DISC --> HAS_OFFERS{"Any offers returned?"}
  HAS_OFFERS -->|"No"| NO_PLAN["NO_FEASIBLE_PLAN"]
  HAS_OFFERS -->|"Yes"| COMP_GATE{"Compliance mode active? (compliance/restricted scenarios)"}

  COMP_GATE -->|"Yes"| COMP_SCREEN["Deterministic ComplianceEngine screens 5 provenance dimensions"]
  COMP_SCREEN --> GAP{"Missing evidence on non-blocked offers?"}
  GAP -->|"Yes"| COMP_AGENT["ComplianceAgent (LLM, max 2 rounds): A2A compliance.evidence_request via PolicyGateway"]
  COMP_AGENT --> COMP_REVAL["Deterministic evidence validation & re-evaluation"]
  GAP -->|"No"| OPT1
  COMP_REVAL --> OPT1
  COMP_GATE -->|"No (v4_frozen baseline)"| OPT1

  OPT1["OPTIMIZING: Deterministic integer-cent CBAM, 12-day stock & 1-2 supplier plan enumeration"]
  OPT1 --> ANY_PLAN{"Any valid plan?"}
  ANY_PLAN -->|"No"| NO_PLAN
  ANY_PLAN -->|"Yes"| NEED_BARG{"No within-budget continuity plan AND flexible offer exists?"}

  NEED_BARG -->|"Yes"| BARG["BARGAINING: NegotiationAgent (LLM, max 2 rounds) A2A counteroffers via PolicyGateway"]
  BARG --> REVAL
  NEED_BARG -->|"No (skip bargaining)"| REVAL

  REVAL["REVALIDATING: Classify up to 3 non-conflicting candidates (1 on v4_frozen) & A2A quote.confirm"]
  REVAL --> EXEC_OK{"Primary candidate confirmed & within budget?"}
  EXEC_OK -->|"No"| NO_PLAN
  EXEC_OK -->|"Yes"| HITL["AWAITING_APPROVAL: AG-UI STATE_SNAPSHOT + interrupt"]

  HITL -->|"Optional REST actions"| SIDE["Select candidate / Preferences re-rank / Confirm favorite / Simulated regulatory replay"]
  SIDE --> HITL
  HITL -->|"Human Reject (AG-UI resume)"| REJ["REJECTED: 0 POs created, PO-1042 STILL_AT_RISK"]
  HITL -->|"Human Approve + RBAC + TTL + 10-term check (AG-UI resume)"| COMMIT["COMMITTED_LOCAL: Atomic SQLite transaction creates local POs & audit log"]
```

#### Reproducible Demonstration Scenario (State-Changing Execution)
On `v4_frozen` (the default seeded baseline):
1. `PO-1042` (`500 t CN 72083800`, `100 t` stock, `50 t/day` consumption, `€380,000` budget, `€80,000/day` downtime) starts in `CONFIRMED`.
2. Submitting the nominal disruption notice triggers `RecoveryAgent` → `PO-1042` transitions to `AT_RISK` in SQLite → `PolicyGateway` dispatches parallel A2A RFQs to Peers B (`:4101`), C (`:4102`), and D (`:4103`).
3. Pre-negotiation, the optimizer finds zero within-budget continuity plans (`B1+C2 = €385,000 > €380,000`, `B1+D1 = €391,000 > €380,000`), computes an internal bargaining ceiling of `€835/t` for Peer B (kept strictly internal), and invokes `NegotiationAgent`.
4. `NegotiationAgent` sends structured A2A counteroffers via `PolicyGateway`: Peers C and D respond `FIRM_QUOTE`; Peer B conditionally accepts `€820/t` for the full `200 t` lot (`-€8,000` savings), unlocking **`B1+C2`** at **`€377,000`** (`0` outage days, `1-day` buffer) while **`B1+D1`** (`€383,000`) stays over budget due to CBAM (`€6,000` CBAM rank flip).
5. Switching to `Achizitor` and approving fails closed on the server (`ROLE_LIMIT_EXCEEDED`); switching to `Aprobator financiar` and approving atomically creates **2 local POs** (`200 t` B1 + `300 t` C2), transitions `PO-1042` to `RECOVERY_AUTHORIZED_LOCAL`, and survives browser refresh (`F5`) and duplicate retry without creating extra orders.

#### Explicit Boundary: Real Execution vs. Synthetic Demo Data
- **Real software & protocol execution:** Gemini function calling (in `LIVE` mode), A2A v1.0 JSON-RPC across 4 independent OS processes (`api` + 3 peers), `PolicyGateway` allowlist filtering, deterministic optimization & compliance evaluation, AG-UI 1.0 SSE streaming + interrupt/resume, and transactional SQLite persistence.
- **Synthetic & local boundaries:** Supplier prices, capacities, ETAs, private negotiation policies, CBAM per-tonne rates (`€0` / `€25` / `€65`), downtime cost (`€80,000/day`), supplier histories, compliance rule catalog (`UNVERIFIED_DEV_STUB`), and local SQLite purchase orders (no real ERP write-back, binding supplier contracts, or financial payments).

---

### 4. Interoperability

> *"Functionally integrate at least 2 of the AG-UI, A2UI, A2A, or MCP (via MCP Apps) protocols and explain their role in the app."*

Continuum functionally integrates **two** protocols end-to-end in its primary workflow — **A2A v1.0** and **AG-UI 1.0** — plus a **standalone** (non-integrated) MCP Apps server.

#### A2A v1.0 — Agent-to-Agent Protocol (Functionally Integrated)
- **Why A2A:** Buyer and suppliers represent separate companies that do not share databases, internal budgets, or pricing policies. A2A provides standardized capability discovery (`AgentCard`) and structured JSON-RPC messaging across organizational boundaries.
- **Boundary:** Internal agents (`RecoveryAgent`, `ComplianceAgent`, `NegotiationAgent`) do **not** talk to each other over A2A — they are coordinated by the central deterministic orchestrator (`apps/api/src/orchestrator/recovery-workflow.ts`). A2A operates strictly between `PolicyGateway` (`apps/api/src/gateway/policy-gateway.ts`) and **3 independent external supplier peer processes** (`apps/peers`: Peer B `:4101`, Peer C `:4102`, Peer D `:4103`), each running deterministic policy logic over its own isolated fixture file with zero LLM keys or shared state.
- **SDK, Transport & Endpoints:** `@a2a-js/sdk@1.3.0` (`ClientFactory` on buyer side; `DefaultRequestHandler`, `InMemoryTaskStore`, `agentCardHandler`, `jsonRpcHandler` on peer servers). Each peer exposes `GET /.well-known/agent-card.json` and `POST /a2a/jsonrpc` (`SendMessage` with structured JSON `data` parts).
- **Wire Message Types (`packages/shared/src/a2a-contracts.ts`):**
  - Outbound (strict allowlist): `rfq.discovery`, `quote.counteroffer`, `quote.confirm`, `compliance.evidence_request`.
  - Inbound (Zod-validated & identity-bound): `quote.indicative`, `quote.no_offer`, `quote.response` (`CONFIRMED` / `COUNTER` / `REJECTED` / `FIRM_QUOTE`), `compliance.evidence_response` (`PROVIDED` / `PARTIAL` / `UNAVAILABLE` / `REFUSED`).
- **Policy Gateway & Confidentiality Safeguards:** Resolves offer/peer identity strictly from server-owned `TrustedOfferRegistry`, strips free-text LLM `internalRationale` before transmission (storing it only in internal audit), enforces strict Zod schemas, and scans outbound strings to block budget, downtime cost, internal ceilings, and rival references (`POLICY_LEAK_BLOCKED`) without false positives on legitimate numeric prices.
- **Timeout & Failure Handling:** `PolicyGateway` enforces an `8,000 ms` per-call `AbortSignal.timeout` on `sendMessage` with **zero automatic retries** (failed `AgentCard` client promises are evicted from cache for subsequent calls). Phase 1 `discoverAll` uses `Promise.allSettled` so healthy peers still return offers when another peer is unreachable; `ComplianceAgent` isolates per-offer evidence failures via `try/catch`; `NegotiationAgent` surfaces gateway errors to the orchestrator.

#### AG-UI 1.0 — Agent-User Interaction Protocol (Functionally Integrated)
- **Why AG-UI:** Multi-agent discovery, compliance retrieval, and negotiation unfold across multiple stages and must pause durably for human clarification or financial authorization while surviving browser refreshes.
- **SDK, Transport & Endpoint:** `@ag-ui/core@1.0.5`, `@ag-ui/encoder@1.0.5`, and `@ag-ui/client@1.0.5` (`HttpAgent` in `apps/web/src/state/useCarbonClearRun.ts` ↔ `POST /ag-ui/run` in `apps/api/src/routes/agui.ts`), locked to `text/event-stream` (SSE).
- **Streamed Events:** `RUN_STARTED`, `STEP_STARTED` / `STEP_FINISHED`, `TOOL_CALL_START` / `TOOL_CALL_ARGS` / `TOOL_CALL_END` / `TOOL_CALL_RESULT`, `CUSTOM` (`carbonclear.timeline` for paced live agent activity and `carbonclear.hitl_replay` for idempotent approval replay), `STATE_SNAPSHOT` (full `CarbonClearUiState`), `RUN_FINISHED` (`outcome.type: 'success' | 'interrupt'`), and structured `RUN_ERROR`.
- **Interrupt, Resume & Persistence:** Both `needs_clarification` and `hitl_plan_approval` pause execution via AG-UI `interrupt` metadata and resume on the same `threadId` via `resume[]` (`ClarificationResumePayload` or `HitlResumePayload` carrying `decisionSetId`, `selectedCandidateId`, `expectedRevision`, `expectedPlanHash`, `expectedComplianceSnapshotHash`, `idempotencyKey`, `actorId`, `actorRole`). Thread IDs persist in `?thread=` and `sessionStorage` so `F5` reloads hydrate the exact state and pending interrupt from SQLite (`GET /api/state`).
- **REST Endpoints Used Alongside AG-UI:** Non-streaming CRUD, hydration, preference, monitoring, and demo controls use ordinary JSON REST (`apps/api/src/routes/api.ts`): `GET /api/health`, `GET /api/state`, `GET /api/catalog`, `POST /api/requests`, `GET /api/suppliers`, `POST /api/runs/:threadId/select-candidate`, `POST /api/preferences`, `POST /api/runs/:threadId/confirm-candidate`, `POST /api/compliance/check-eurlex-updates`, `POST /api/assistant/ask`, and `POST /api/dev/{scenario,expire-offers,reset,regulatory-replay}`.

#### MCP via MCP Apps (Standalone — Not Integrated into Primary Workflow)
- `apps/mcp-routes` (`:4200`, `@modelcontextprotocol/sdk@1.32.2`) implements a working, read-only Streamable HTTP MCP server exposing 1 logistics tool (`evaluate_routes`) and 1 MCP Apps HTML/SVG view (`ui://carbonclear/route-map`) verified by `test/e2e/mcp-routes.test.ts`.
- **Honest status:** It is **not wired** into `apps/api`, `apps/web`, or `tools/dev-runner.mjs` and is **not counted** as a third integrated protocol in the primary workflow.
- **A2UI:** Not implemented.

---

### 5. Requirement Traceability

| Mandatory requirement | Implementation | Evidence / Source code |
|---|---|---|
| **Purpose** | Agent-native industrial supply chain recovery & initial procurement solving disruption downtime, CBAM cost flips, and compliance evidence gaps | [docs/IDEA.md](docs/IDEA.md), [docs/IDEA_FULL.md](docs/IDEA_FULL.md), [fixtures/expected_results.json](fixtures/expected_results.json) |
| **Capability Mapping** | Explicit human-exclusive, shared, autonomous-agent, and read-only assistant permissions enforced server-side (RBAC, narrow Zod tools, `PolicyGateway` allowlist, SQLite triggers) | [apps/api/src/orchestrator/rbac.ts](apps/api/src/orchestrator/rbac.ts), [apps/api/src/gateway/policy-gateway.ts](apps/api/src/gateway/policy-gateway.ts), [packages/agents/src/prompts.ts](packages/agents/src/prompts.ts), [packages/agents/src/contextual-assistant.ts](packages/agents/src/contextual-assistant.ts), [apps/api/src/db/repository.ts](apps/api/src/db/repository.ts) |
| **Agent Execution** | 3 bounded function-calling agents (`RecoveryAgent`, `ComplianceAgent`, `NegotiationAgent`) + read-only `ContextualAssistant`, central orchestrator, deterministic optimizer/compliance engine, and atomic HITL SQLite PO commits | [packages/agents/src/recovery-agent.ts](packages/agents/src/recovery-agent.ts), [packages/agents/src/compliance-agent.ts](packages/agents/src/compliance-agent.ts), [packages/agents/src/negotiation-agent.ts](packages/agents/src/negotiation-agent.ts), [apps/api/src/orchestrator/recovery-workflow.ts](apps/api/src/orchestrator/recovery-workflow.ts), [packages/optimizer/src/planner.ts](packages/optimizer/src/planner.ts) |
| **Interoperability** | Functional **A2A v1.0** (`@a2a-js/sdk` across `PolicyGateway` and 3 isolated supplier peers) + **AG-UI 1.0** (`@ag-ui/*` SSE streaming with `interrupt`/`resume` and `F5` hydration) | [packages/shared/src/a2a-contracts.ts](packages/shared/src/a2a-contracts.ts), [apps/api/src/gateway/policy-gateway.ts](apps/api/src/gateway/policy-gateway.ts), [apps/peers/src/server.ts](apps/peers/src/server.ts), [packages/shared/src/agui-contracts.ts](packages/shared/src/agui-contracts.ts), [apps/api/src/routes/agui.ts](apps/api/src/routes/agui.ts), [apps/web/src/state/useCarbonClearRun.ts](apps/web/src/state/useCarbonClearRun.ts) |

---

## Product Features

- **Dual Workspaces on One Shared Engine:**
  - **PO #1042 Recovery (`RECOVERY`):** Disruption intake with presets (`Nominal Shutdown`, `Ambiguous Rumor`), release-evidence verification, clarification interrupt/resume, Benchmark A economic comparison, and recovery authorization.
  - **New Procurement (`SOURCING`):** 3-step progressive-disclosure wizard (`1. Select material` → `2. Configure requirements` → `3. Review & launch`) backed by `GET /api/catalog` and `POST /api/requests` on isolated threads so recovery runs are never overwritten.
- **Paced Live Agent Activity Feed:** Smooth step-by-step live playback with Claude-style active working shimmer, actor handoff pauses, live phase badge, progressive A2A message count, and zero-replay instant hydration on `F5` reloads (`apps/web/src/components/AgentTimelineFeed.tsx`).
- **Multi-Alternative Decision Sets & Ex-CBAM Counterfactual:** Pre-confirms up to 3 non-conflicting executable alternatives (on compliance scenarios; 1 on `v4_frozen`) tagged transparently (`Recommended`, `Fastest recovery`, `Lowest purchase cost`, `Trusted alternative`), with an `Ex-CBAM Counterfactual` toggle illustrating CBAM rank flips and an interactive `InventoryChart` + read-only `OfferPlanDetailDrawer`.
- **Trusted Suppliers & Buyer Preferences:** Synthetic supplier history profiles (`SupplierProfile`), favorite toggling, and `Prefer trusted suppliers only` deterministic re-ranking (`POST /api/preferences`, zero LLM/A2A), plus explicit on-demand confirmation of indicative favorite alternatives (`POST /api/runs/:threadId/confirm-candidate`).
- **Compliance Screening, Simulated Regulatory Replay & EUR-Lex RSS Check:**
  - Deterministic screening across 6 rule domains and 5 provenance dimensions (`packages/optimizer/src/compliance/engine.ts`).
  - Manual **Check EUR-Lex RSS** button (`POST /api/compliance/check-eurlex-updates`) fetching live EUR-Lex OJ-L RSS in read-only mode (`autoRulesCreated: 0`) with clean fallback to the local catalog.
  - Explicitly badged **Simulated Regulatory Replay** (`POST /api/dev/regulatory-replay`, `simulated: true`) demonstrating mid-flight revision invalidation and targeted A2A supplemental evidence retrieval.
- **Ask Continuum (Read-Only Contextual Assistant):** Inline Q&A widget (`POST /api/assistant/ask`) answering grounded questions about the current run, offers, plans, compliance checks, and audit trail with clickable citations.

---

## System Architecture

```mermaid
flowchart LR
  UI["React 19 Control Room\n(apps/web :5173)"]

  subgraph API["Core Buyer Backend (apps/api :4000)"]
    AGUI["AG-UI 1.0 SSE\nPOST /ag-ui/run"]
    REST["REST API\n/api/state, /api/requests,\n/api/preferences, /api/assistant/*"]
    ORCH["Orchestrator & State Machine\n(recovery-workflow.ts)"]
    AGENTS["LLM Agents (packages/agents)\nRecovery · Compliance · Negotiation\n+ Read-Only ContextualAssistant"]
    DET["Deterministic Core (packages/optimizer)\nCBAM · 12-Day Stock · 1-2 Supplier Planner\nCompliance Engine · EUR-Lex RSS"]
    GW["PolicyGateway\nAllowlist · Anti-Leak · @a2a-js/sdk"]
    DB["SQLite (node:sqlite)\n6 Tables · 2 Triggers · BEGIN IMMEDIATE"]
  end

  subgraph PEERS["Isolated Supplier Peers (Deterministic A2A v1.0)"]
    PB["Peer B (:4101)\nEU Warehouse"]
    PC["Peer C (:4102)\nNon-EU EAF"]
    PD["Peer D (:4103)\nNon-EU BOF / Scenario"]
  end

  EURLEX["EUR-Lex OJ-L RSS\n(Manual Read-Only Fetch)"]
  MCP["Standalone MCP Server\n(apps/mcp-routes :4200\nNot wired into core workflow)"]

  UI <-->|"AG-UI 1.0 SSE\n(interrupt / resume)"| AGUI
  UI <-->|"JSON REST"| REST
  AGUI --> ORCH
  REST --> ORCH
  REST <--> DB
  REST --> DET
  REST --> AGENTS
  ORCH <--> DB
  ORCH --> AGENTS
  ORCH --> DET
  ORCH --> GW
  AGENTS -->|"Validated tool requests"| GW
  GW <-->|"A2A v1.0 JSON-RPC\n(no budget/downtime/rivals)"| PB
  GW <-->|"A2A v1.0 JSON-RPC"| PC
  GW <-->|"A2A v1.0 JSON-RPC"| PD
  DET -.->|"On-demand RSS only"| EURLEX
```

For detailed architecture diagrams (agent execution and HITL authorization sequences) and wire contracts, see [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md) and [docs/PROTOCOLS.md](docs/PROTOCOLS.md).

---

## Technology Stack

- **Runtime & Language:** Node.js `>= 24.14.0`, TypeScript `5.8.2` (strict ESM npm workspaces).
- **Protocols:** `@a2a-js/sdk@1.3.0` (A2A v1.0), `@ag-ui/core@1.0.5`, `@ag-ui/encoder@1.0.5`, `@ag-ui/client@1.0.5` (AG-UI 1.0), `@modelcontextprotocol/sdk@1.32.2` (standalone `apps/mcp-routes`).
- **LLM Integration:** `@google/genai@^1.0.0` (default `gemini-3.5-flash-lite` in `LIVE` mode) + deterministic `REPLAY` client.
- **Backend & Persistence:** Express `^4.21.2`, Zod `^4.1.0`, built-in `node:sqlite` (`DatabaseSync`, WAL mode, 6 tables + 2 triggers).
- **Frontend:** React `19.1.0`, Vite `7.3.8`, Tailwind CSS `4.1.0`, `lucide-react`.
- **Testing & Verification:** Vitest `3.1.1`, Python stdlib arithmetic verifier (`tools/validate_fixture.py`), compliance catalog validator (`tools/validate_compliance_catalog.mjs`).

---

## Repository Structure

```text
├── apps/
│   ├── api/            # Express :4000 — AG-UI SSE, REST routes, SQLite 6-table ledger, PolicyGateway, workflow orchestrator
│   ├── peers/          # 3 deterministic A2A v1.0 supplier processes (Peer B :4101, Peer C :4102, Peer D :4103)
│   ├── web/            # React 19 + Vite :5173 — Recovery & New Procurement Control Room, Ask Continuum, Audit & Detail drawers
│   └── mcp-routes/     # Standalone read-only MCP + MCP Apps route server (:4200, not wired into api/web)
├── packages/
│   ├── shared/         # Shared TypeScript types, Zod A2A/AG-UI/compliance contracts, SHA-256 & 10-term binding validators, ports
│   ├── optimizer/      # Deterministic integer-cent CBAM, 12-day stock simulator, 1-2 supplier planner, compliance engine, EUR-Lex RSS
│   └── agents/         # RecoveryAgent, ComplianceAgent, NegotiationAgent, read-only ContextualAssistant, Gemini/Replay LlmClient
├── fixtures/           # Frozen V4 fixtures, isolated peer policies, compliance dev-stub catalog, scenario overlays
├── tools/              # dev-runner.mjs (5-process isolated launcher), validate_fixture.py, validate_compliance_catalog.mjs
├── test/               # 28 Vitest suites (a2a, agents, api, e2e, optimizer, shared, web)
├── docs/               # Challenge spec, product vision, architecture, protocols, decision log, pitch script
└── research/           # Historical V4 spec, legal verification notes, project bible & jury Q&A
```

---

## Installation and Configuration

### Prerequisites
- **Node.js `>= 24.14.0`** (required for built-in `node:sqlite` and `process.loadEnvFile`)
- **npm** (workspaces support)
- **Python 3** (optional, for `npm run validate:fixtures`)

### Install Dependencies
```bash
npm ci
```

### Environment Variables
Copy `.env.example` to `.env` (never commit `.env`; `tools/dev-runner.mjs` loads root `.env` automatically and isolates child process environments so supplier peers never receive LLM keys, database paths, or sibling peer URLs):

| Variable | Default | Scope | Purpose |
|---|---|---|---|
| `LLM_MODE` | `replay` | `api` | `live` (Gemini via `@google/genai`) or `replay` (deterministic heuristic replay, badged in UI). Missing `GEMINI_API_KEY` with `live` degrades explicitly to `replay`. |
| `GEMINI_API_KEY` | *(empty)* | `api` | Google Gemini API key required for `LLM_MODE=live`. |
| `GEMINI_MODEL` | `gemini-3.5-flash-lite` | `api` | Gemini model ID for live agent function calling & text generation (15 s timeout). |
| `WORKFLOW_MODE` | `live` | `api` | `live` (real orchestrator + peers) or `mock` (isolated mock workflow & assistant in `mock-ports.ts`). |
| `MOCK_STEP_DELAY_MS` | `450` | `api` | Artificial step delay when `WORKFLOW_MODE=mock`. |
| `API_PORT` / `PORT` | `4000` | `api` | Core buyer backend port. |
| `WEB_PORT` | `5173` | `web` | Vite frontend port (proxies `/ag-ui` and `/api` to `:4000`). |
| `PEER_B_PORT` / `PEER_C_PORT` / `PEER_D_PORT` | `4101` / `4102` / `4103` | `peers` | Isolated A2A peer server ports (`127.0.0.1`). |
| `PEER_B_URL` / `PEER_C_URL` / `PEER_D_URL` | `http://localhost:4101..4103` | `api` | Peer base URLs consumed exclusively by `PolicyGateway`. |
| `SQLITE_DB_PATH` | `./data/carbonclear.db` | `api` | SQLite database file path (or `:memory:` in tests). |
| `CORS_ORIGIN` | `http://localhost:5173,http://127.0.0.1:5173` | `api` | Optional comma-separated allowed browser origins. |
| `MCP_ROUTES_PORT` / `MCP_ROUTES_SCENARIO` | `4200` / `NOMINAL` | `mcp-routes` | Standalone MCP server port and scenario (`NOMINAL` or `ROUTE_BLOCKED`). |

---

## Running the Application

Start all 5 core local services (`peer-b`, `peer-c`, `peer-d`, `api`, `web`) with isolated environments:

```bash
npm run dev
```

Open `http://localhost:5173` in a browser.

Individual services can also be started separately:
```bash
npm run dev:peer-b
npm run dev:peer-c
npm run dev:peer-d
npm run dev:api
npm run dev:web
```

Standalone MCP server (optional, separate from the primary workflow):
```bash
npm --workspace @carbonclear/mcp-routes run dev
```

### Runtime Modes (`LIVE` vs. `REPLAY` vs. `MOCK`)
- **`LIVE` (`LLM_MODE=live` + `GEMINI_API_KEY`):** Live Gemini function calling for `RecoveryAgent`, `ComplianceAgent`, `NegotiationAgent`, plus live text generation for `ContextualAssistant` and optional EUR-Lex RSS summaries; badged `LIVE LLM` in the top bar.
- **`REPLAY` (`LLM_MODE=replay`, default):** Deterministic heuristic LLM client driving the real orchestrator, real A2A peers, real `PolicyGateway`, real deterministic optimizer/compliance engine, and real SQLite ledger; badged `REPLAY MODE` in the top bar.
- **`MOCK` (`WORKFLOW_MODE=mock`):** API-level mock workflow and mock assistant (`apps/api/src/routes/mock-ports.ts`) with no external peer or Gemini calls; reports `workflowProvider: 'mock'` on `GET /api/health` and `llmMode: 'REPLAY'`.

---

## Demonstration Scenarios

All scenarios are selectable from the top bar's **Q&A controls** popover (or via `POST /api/dev/scenario`):

1. **`v4_frozen` (Default Baseline):** Classic PO-1042 recovery (`€380,000` budget, `100 t` stock). Demonstrates `A` (`4d` outage, `€665,000`), `B1+C1` (`2d` outage, `€529,500`), `B1+D1` (`€383,000` over budget after CBAM with a `€6,000` ex-CBAM rank flip), autonomous A2A negotiation cutting Peer B from `€860/t` to `€820/t` (`-€8,000`), winner `B1+C2` (`€377,000`, `0d` outage), RBAC enforcement, and `F5` persistence.
2. **`demo_recovery_compliance` (Compliance & Trusted Alternative):** Activates deterministic compliance screening and multi-candidate pre-confirmation (up to 3 executable alternatives). Peer D (favorite supplier, `B1+D1 = €378,500`) initially lacks lot-specific melt-and-pour and origin proof (`EVIDENCE_REQUESTED`); `ComplianceAgent` autonomously requests and retrieves the missing documents over A2A, unblocking `B1+D1` as a `Trusted alternative` alongside `B1+C2` (`Recommended`) and `B1+C1` (`Lowest purchase cost`). Also supports **Replay Regulatory Update (Simulated)** mid-flight.
3. **`demo_restricted_origin` (Unconditional Compliance Blocking):** Peer D offers the lowest headline price (`€610/t`, `B1+D1 = €354,500`) and is favorited, but its lot carries restricted `RU` melt-and-pour and steel input origin — deterministically `BLOCKED` regardless of price or favorite status.
4. **New Procurement (`SOURCING`):** Click the **New Procurement** tab to launch a 3-step sourcing wizard on an independent thread without touching PO-1042.
5. **Q&A Stress Controls:** `Budget €370k` (selects `B1+C1` fallback at `€369,500` / `2d` outage), `Peer B max 150 t` (surfaces `C1+D1_300_200` fallback at `€351,500` / `3d` outage), `Simulate Quote Expiry` (exercises the single-clock 15-min TTL path), `Ambiguous Rumor` preset (`NEEDS_CLARIFICATION` with 0 A2A calls), and `AuditDrawer` (exact outbound A2A JSON leak proof).

---

## Testing and Validation

```bash
# Type-check all 6 core packages/apps
npm run typecheck

# Type-check standalone MCP server separately
npm --workspace @carbonclear/mcp-routes run typecheck

# Build the React frontend bundle
npm --workspace @carbonclear/web run build

# Run the full Vitest suite (28 test files across a2a, agents, api, e2e, optimizer, shared, web)
npm test

# Independent Python stdlib verification of frozen V4 integer-cent arithmetic
npm run validate:fixtures

# Validate compliance rule catalog, replay fixtures & supplier profiles
node tools/validate_compliance_catalog.mjs
# Strict mode (fails while catalog rules remain UNVERIFIED_DEV_STUB):
node tools/validate_compliance_catalog.mjs --strict-verified
```

---

## Security and Data Integrity

- **Zero Direct Agent DB/Network Access:** LLM agents never touch SQLite or raw `fetch`. Every A2A call passes through `PolicyGateway`, and every DB mutation runs through `apps/api/src/db/repository.ts`.
- **Anti-Leak Outbound Allowlist:** Outbound A2A payloads are built solely from strict Zod-validated allowlisted fields, strip LLM free-text rationale, and block strings referencing budgets, downtime costs, internal ceilings, or competing suppliers (`POLICY_LEAK_BLOCKED`).
- **Prompt Injection Isolation:** Untrusted supplier notices and `commercialTermsText` are wrapped in `<untrusted_supplier_quote>` delimiters; incoming compliance evidence is also screened for fabricated placeholders and prompt-injection patterns before deterministic evaluation.
- **Transactional & Idempotent HITL:** Approval executes inside one SQLite `BEGIN IMMEDIATE` transaction binding `idempotencyKey`, SHA-256 `operationFingerprint`, `revision`, `planHash`, `complianceSnapshotHash`, single-clock 15-minute `expiresAt`, 10-term live offer integrity, cross-run quantity caps (backed by 2 SQLite triggers), and server-side RBAC threshold checks.
- **Process Environment Isolation:** `tools/dev-runner.mjs` isolates environment variables per child process so supplier peers never receive API keys, SQLite paths, or sibling peer addresses.

---

## Current Limitations

- **Compliance Catalog Is Still `UNVERIFIED_DEV_STUB`:** The active runtime catalog (`fixtures/compliance/rules_catalog.json`, version `2026.12.05-dev-stub.1`) has `0` verified rules and `6` `UNVERIFIED_DEV_STUB` rules. Primary-source research rules in `research/compliance/rules_catalog.verified.json` are **not** loaded or integrated into the runtime engine. A `PASS` result confirms only that implemented checks passed on available synthetic evidence and is not legal certification.
- **Compliance Gate Default:** On the default `v4_frozen` scenario in `apps/api/src/index.ts`, compliance screening and multi-candidate pre-confirmation are disabled to preserve the frozen V4 single-candidate baseline; switching to `demo_recovery_compliance` or `demo_restricted_origin` activates them.
- **EUR-Lex RSS Is Read-Only Monitoring:** `POST /api/compliance/check-eurlex-updates` performs an on-demand RSS fetch and emits review alerts with `autoRulesCreated: 0`; it does not poll in the background or update executable rules. Mid-flight rule invalidation is demonstrated via the explicitly simulated replay fixture (`POST /api/dev/regulatory-replay`, `simulated: true`).
- **Local Purchase Orders Only:** Approval commits `CREATED_LOCAL` rows in SQLite and marks `PO-1042` as `RECOVERY_AUTHORIZED_LOCAL`; no ERP write-back, binding external supplier PO transmission, or payment execution occurs.
- **Demonstration RBAC (No Authentication):** `Achizitor` and `Aprobator financiar` thresholds are enforced server-side, but `actorRole` and `actorId` are unauthenticated demo fields supplied by the client request without login, JWTs, or user sessions.
- **Optimizer Scope:** Supports `CN 72083800` only and enforces `MAX_SUPPLIERS_PER_PLAN = 2` (1-supplier and 2-supplier plans only, even if a sourcing form requests more). CBAM rates are fixed synthetic lookup values (`€0` / `€25` / `€65` per tonne), and tariff-quota over-quota duties (`50%`) are not modeled in landed cost.
- **Deterministic Local Peers & Synthetic Data:** Supplier peers B, C, and D run deterministic local policy engines over synthetic JSON fixtures (no live third-party supplier endpoints).
- **Partial Server-Restart Persistence for Mid-Flight Actions:** `GET /api/state` and HITL approve/reject survive API restarts via SQLite, but `POST /api/runs/:threadId/confirm-candidate` and `POST /api/dev/regulatory-replay` depend on an in-memory `threads` map in `recovery-workflow.ts`.
- **Unused `TIMED_OUT` State & Standalone MCP:** `TIMED_OUT` is defined in the state machine and schema but unreachable in `recovery-workflow.ts` (if all peers time out, discovery records peer errors and transitions to `NO_FEASIBLE_PLAN`). `apps/mcp-routes` is standalone and not connected to `apps/api` or `apps/web`.

---

## Future Development

- **Verified Compliance Catalog Integration:** Align and load primary-source verified rules (such as `research/compliance/rules_catalog.verified.json`) into `RegulatoryCatalogSchema`, add tariff-quota exposure modeling, and expand CN-code coverage beyond `72083800`.
- **Production Auth & Persistence:** Replace demo role selectors with SSO/RBAC identity providers, migrate persistence from local SQLite to multi-tenant PostgreSQL, and persist active decision-set context across server restarts for all mid-flight actions.
- **Supplier Adapter Portal & Real ERP Connectors:** Add a zero-install hosted supplier web/email adapter exposing real suppliers over A2A v1.0, plus bidirectional ERP connectors (SAP/Oracle/Dynamics).
- **MCP Route-Risk Integration:** Wire `apps/mcp-routes` (`evaluate_routes` and `ui://carbonclear/route-map`) into the core workflow and Control Room UI, and generalize the optimizer to support >2 suppliers via MILP for larger supplier panels.
