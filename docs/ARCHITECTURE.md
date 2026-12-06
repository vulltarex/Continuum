# ARCHITECTURE — Continuum

> Arhitectura implementată curent în codul sursă (pachete interne `@carbonclear/*`, brand **Continuum**).
>
> Specificația istorică V4 rămâne în [research/carbonclear_final_model_v4_pe_cerinta.md](../research/carbonclear_final_model_v4_pe_cerinta.md); contractele detaliate de protocol sunt în [PROTOCOLS.md](PROTOCOLS.md).

---

## 1. Arhitectura de sistem (High-Level)

Aplicația rulează local ca **5 procese core izolate** (lansate prin `npm run dev` / `tools/dev-runner.mjs`) plus **1 server MCP standalone** (neconectat la fluxul principal):

```mermaid
flowchart LR
  UI["React 19 Control Room (apps/web :5173)\nRecovery & 3-Step Sourcing Wizard · Ask Continuum\nPaced Agent Activity · Audit & Detail Drawers"]

  subgraph API["Core Buyer Backend (apps/api :4000 · Express)"]
    AGUI["AG-UI 1.0 SSE Transport\nPOST /ag-ui/run (EventEncoder)"]
    REST["14 JSON REST Endpoints\n/api/state · /api/requests · /api/preferences\n/api/runs/* · /api/assistant/ask · /api/compliance/* · /api/dev/*"]
    ORCH["Central Orchestrator & 12-State Machine\nrecovery-workflow.ts · state-machine.ts"]
    AGENTS["Bounded LLM Layer (packages/agents)\nRecoveryAgent · ComplianceAgent · NegotiationAgent\nContextualAssistant (Read-Only, 0 tools)"]
    OPT["Deterministic Core (packages/optimizer)\nInteger-Cent CBAM · 12-Day Stock · 1-2 Supplier Planner\nCompliance Engine (6 domains) · EUR-Lex RSS"]
    GW["PolicyGateway & TrustedOfferRegistry\nStrict Zod Allowlist · Anti-Leak · @a2a-js/sdk"]
    DB["SQLite Ledger (node:sqlite · WAL)\n6 Tables · 2 Triggers · BEGIN IMMEDIATE"]
  end

  subgraph PEERS["Isolated External Supplier Processes (Deterministic · Zero LLMs)"]
    PB["Peer B (:4101)\nEU Warehouse · peer_B.json"]
    PC["Peer C (:4102)\nNon-EU EAF · peer_C.json"]
    PD["Peer D (:4103)\nNon-EU BOF / Scenario Overlay"]
  end

  EURLEX["EUR-Lex OJ-L RSS Feed\n(On-Demand Read-Only Fetch)"]
  MCP["Standalone MCP Server (apps/mcp-routes :4200)\nStreamable HTTP · evaluate_routes · ui://carbonclear/route-map\nNot wired into api or web"]

  UI <-->|"AG-UI 1.0 SSE (streaming + interrupt/resume)"| AGUI
  UI <-->|"JSON REST (hydration, preferences, Q&A, dev)"| REST
  AGUI --> ORCH
  REST --> ORCH
  REST <--> DB
  REST --> OPT
  REST --> AGENTS
  ORCH <--> DB
  ORCH --> AGENTS
  ORCH --> OPT
  ORCH --> GW
  AGENTS -->|"Validated tool requests only"| GW
  GW <-->|"A2A v1.0 JSON-RPC (no budget/downtime/rivals)"| PB
  GW <-->|"A2A v1.0 JSON-RPC"| PC
  GW <-->|"A2A v1.0 JSON-RPC"| PD
  OPT -.->|"Manual Check EUR-Lex RSS (0 auto-rules)"| EURLEX
```

| Proces | Port | Entrypoint | Izolare & Date | Protocol |
|---|---:|---|---|---|
| `web` | `5173` | `apps/web` (Vite + proxy `/ag-ui`, `/api` → `:4000`) | Fără stare de adevăr locală; `threadId` în `?thread=` + `sessionStorage`; hidratare din `GET /api/state` | AG-UI 1.0 SSE (`@ag-ui/client`) + REST |
| `api` | `4000` | `apps/api/src/index.ts` | `data/carbonclear.db` (SQLite), fixture-uri buyer/sourcing/compliance, chei LLM izolate aici | Server AG-UI 1.0 + REST + Client A2A v1.0 |
| `peer-b` | `4101` | `apps/peers/src/cli.ts --peer B` | Doar `peer_B.json` (+ overlay scenariu); **0 chei LLM, 0 DB** (`buildPeerChildEnv`) | Server A2A v1.0 (`127.0.0.1`) |
| `peer-c` | `4102` | `apps/peers/src/cli.ts --peer C` | Doar `peer_C.json` (+ overlay scenariu); **0 chei LLM, 0 DB** | Server A2A v1.0 (`127.0.0.1`) |
| `peer-d` | `4103` | `apps/peers/src/cli.ts --peer D` | Doar `peer_D.json` (+ overlay scenariu); **0 chei LLM, 0 DB** | Server A2A v1.0 (`127.0.0.1`) |
| `mcp-routes` *(standalone)* | `4200` | `apps/mcp-routes/src/cli.ts` | Coridoare logistice sintetice read-only (fără prețuri/buget); **nepornit de `dev-runner.mjs`** | MCP Streamable HTTP (`POST /mcp`) + MCP Apps |

---

## 2. Separarea responsabilităților: LLM vs. Cod determinist & Intern vs. Extern

- **Raționament LLM (`packages/agents`) — strict mărginit:**
  - `RecoveryAgent` (2 tool-uri Zod: `record_incident_diagnosis`, `request_human_clarification`; 1 apel LLM/rulare; 0 acces A2A). Codul determinist suprascrie necondiționat la `NEEDS_CLARIFICATION` dacă lipsește dovada de eliberare sau textul e ambiguu.
  - `ComplianceAgent` (2 tool-uri Zod: `request_supplier_evidence`, `conclude_compliance_screening`; max 2 runde / max 2 apeluri LLM). Solicită doar dovezi lipsă pe oferte non-blocate prin `PolicyGateway`; **nu are autoritate de verdict (`PASS`/`BLOCKED`)**.
  - `NegotiationAgent` (3 tool-uri Zod: `send_counteroffer`, `request_firm_confirmation`, `conclude_negotiation`; max 2 runde / max 3 apeluri LLM). Nu primește niciodată bugetul brut sau costul downtime; codul blochează `offerId`-uri halucinate, dubluri, cantități invalide sau prețuri peste plafonul intern pe linie.
  - `ContextualAssistant` (**Ask Continuum**): 0 tool-uri (`llm.generateText`), `readOnly: true` forțat pe server, pachet de context redactat `< 4 KB` din `CarbonClearUiState`, degradare sigură la `DEGRADED_FALLBACK`.
  - **Moduri LLM & workflow:** `LLM_MODE=live` (`@google/genai`, implicit `gemini-3.5-flash-lite`, `FunctionCallingConfigMode.ANY`, timeout `15 s`; dacă lipsește `GEMINI_API_KEY`, degradează explicit la `REPLAY`); `LLM_MODE=replay` (implicit, replay heuristic determinist peste orchestratorul și peer-ii reali); `WORKFLOW_MODE=mock` (nivel `apps/api/src/index.ts`, folosește `mock-ports.ts` fără peer-i/Gemini).
- **Cod determinist (`packages/optimizer`, `apps/api/src/gateway`, `apps/api/src/orchestrator`, `apps/api/src/db`):**
  - **Optimizator (`planner.ts`, `cbam.ts`, `inventory.ts`, `candidate-classifier.ts`):** aritmetică în cenți întregi (`MoneyCents`), suport exclusiv `CN 72083800`, `MAX_SUPPLIERS_PER_PLAN = 2` (doar planuri cu 1 sau 2 furnizori, chiar dacă `request.maxSuppliers > 2`), lot comun protejat (`C1`/`C2` pe `C-LOT-EAF-2026`), simulare stoc zilnic `0..11`, rate CBAM validate din lookup sintetic (`€0` / `€25` / `€65` per tonă), clasificare transparentă pe 4 etichete (`RECOMMENDED`, `FASTEST_RECOVERY`, `LOWEST_PURCHASE_COST`, `TRUSTED_ALTERNATIVE`).
  - **Motor de conformitate (`packages/optimizer/src/compliance/engine.ts`):** 6 domenii de reguli și 5 dimensiuni de proveniență (`supplierRegistrationCountry`, `shipmentOriginCountry`, `customsOriginCountry`, `meltAndPourCountry`, `steelInputOriginCountry`). Încarcă la runtime `fixtures/compliance/rules_catalog.json` (`2026.12.05-dev-stub.1`, **`UNVERIFIED_DEV_STUB`**, 0 reguli verificate / 6 stub); regulile verificate din `research/compliance/rules_catalog.verified.json` nu sunt integrate în motorul activ.
  - **Orchestrare internă vs. A2A extern:** agenții interni sunt coordonați exclusiv de orchestratorul central (`recovery-workflow.ts`) prin interfețe TypeScript (`ports.ts`), **nu** prin A2A. Protocolul A2A v1.0 rulează exclusiv între `PolicyGateway` și cele 3 procese externe `apps/peers`.
  - **AG-UI vs. REST:** execuția workflow-ului și `interrupt`/`resume` (clarificare + HITL) folosesc `POST /ag-ui/run` (SSE); hidratarea, catalogul, crearea cererilor `SOURCING`, selecția de candidat, preferințele, confirmarea de favorit, verificarea EUR-Lex RSS, Ask Continuum și controalele dev folosesc 14 rute REST JSON (`apps/api/src/routes/api.ts`).

---

## 3. Fluxul de execuție al agenților (Agent Execution Flow)

Diagrama reflectă exact tranzițiile din `state-machine.ts` și ramurile condiționale din `recovery-workflow.ts`:

```mermaid
flowchart TD
  START["Input: RECOVERY notice sau SOURCING requestId"] --> MODE{"workflowMode"}
  MODE -->|"RECOVERY"| DIAG["DIAGNOSING: RecoveryAgent (1 apel LLM)"]
  DIAG --> CL{"Notificare ambiguă sau fără dovadă eliberare?"}
  CL -->|"Da (0 apeluri A2A)"| NEED_CL["NEEDS_CLARIFICATION\nAG-UI interrupt"]
  NEED_CL -->|"ClarificationResumePayload (AG-UI resume)"| DIAG
  CL -->|"Confirmat"| ATRISK["Backend: PO-1042 -> AT_RISK (fără anulare)"]
  ATRISK --> DISC
  MODE -->|"SOURCING (fără RecoveryAgent / Benchmark A)"| DISC

  DISC["DISCOVERY: PolicyGateway.discoverAll\nA2A v1.0 paralel (Promise.allSettled · timeout 8s) -> Peers B, C, D"]
  DISC --> ANY_OFF{"Cel puțin o ofertă?"}
  ANY_OFF -->|"Nu"| NO_PLAN["NO_FEASIBLE_PLAN"]
  ANY_OFF -->|"Da"| CGATE{"complianceActive?\n(false pe v4_frozen; true pe scenarii compliance/restricted)"}

  CGATE -->|"Da"| CSCREEN["ComplianceEngine determinist (6 domenii · 5 dimensiuni proveniență)"]
  CSCREEN --> GAP{"Dovezi lipsă acționabile (non-BLOCKED)?"}
  GAP -->|"Da"| CAGENT["ComplianceAgent (LLM, max 2 runde)\nA2A compliance.evidence_request via PolicyGateway"]
  CAGENT --> CREVAL["Validare deterministă dovezi & re-evaluare ComplianceEngine"]
  GAP -->|"Nu"| OPT1
  CREVAL --> OPT1
  CGATE -->|"Nu"| OPT1

  OPT1["OPTIMIZING: Enumerare 1-2 furnizori · CBAM · stoc 12 zile · plafoane interne"]
  OPT1 --> ANY_P{"Există planuri valide?"}
  ANY_P -->|"Nu"| NO_PLAN
  ANY_P -->|"Da"| BARG_Q{"Lipsă continuitate în buget ȘI există ofertă negociabilă?"}

  BARG_Q -->|"Da"| BARG["BARGAINING: NegotiationAgent (LLM, max 2 runde / 3 apeluri)\nA2A quote.counteroffer via PolicyGateway"]
  BARG --> REVAL
  BARG_Q -->|"Nu (sare negocierea)"| REVAL

  REVAL["REVALIDATING: Clasificare până la 3 candidați neconflictuali (1 pe v4_frozen)\n+ A2A quote.confirm (dispatchAfterHumanApproval: true)"]
  REVAL --> OK_EXEC{"Candidatul principal confirmat și în buget?"}
  OK_EXEC -->|"Nu"| NO_PLAN
  OK_EXEC -->|"Da"| AWAIT["AWAITING_APPROVAL\nAG-UI STATE_SNAPSHOT + interrupt (TTL 15 min)"]

  AWAIT -->|"POST /api/runs/:threadId/select-candidate sau /api/preferences"| AWAIT
  AWAIT -->|"POST /api/runs/:threadId/confirm-candidate (favorit indicativ)"| REVAL
  AWAIT -->|"POST /api/dev/regulatory-replay (simulated: true · rev+1 · țintit)"| REVAL
  AWAIT -->|"AG-UI resume: REJECTED"| REJ["REJECTED: 0 PO-uri create · PO-1042 STILL_AT_RISK"]
  AWAIT -->|"AG-UI resume: APPROVED (RBAC + TTL + 10-term)"| COMM["COMMITTED_LOCAL: PO-uri locale SQLite + audit"]
```

*(Notă implementare: starea `TIMED_OUT` există în `state-machine.ts` și `schema.sql`, dar `recovery-workflow.ts` nu tranziționează spre ea — eșecurile/timeout-urile parțiale sunt colectate în `discovery.errors`, iar dacă nu rămâne nicio ofertă se intră în `NO_FEASIBLE_PLAN`.)*

---

## 4. Secvența de autorizare umană (HITL, RBAC, Idempotență & Refresh)

```mermaid
sequenceDiagram
  autonumber
  participant U as Browser UI (apps/web)
  participant AG as AG-UI SSE (POST /ag-ui/run)
  participant RS as REST API (/api/*)
  participant DB as SQLite (BEGIN IMMEDIATE · 6 tabele)

  Note over U,DB: Rularea a ajuns în AWAITING_APPROVAL cu DecisionSet (rev N, TTL 15 min)
  opt Acțiuni pregătitoare (REST, fără AG-UI)
    U->>RS: POST /api/preferences (favoriți / trustedOnly)
    RS->>DB: Re-ordonare deterministă (0 LLM, 0 A2A)
    RS-->>U: CarbonClearUiState actualizat
    U->>RS: POST /api/runs/:threadId/select-candidate (candidateId, expectedRevision)
    RS->>DB: Persistă selecția + audit HUMAN_SELECTED_CANDIDATE
    RS-->>U: CarbonClearUiState actualizat
  end

  opt Refresh browser (F5) înainte de decizie
    U->>RS: GET /api/state?threadId=...
    RS->>DB: buildUiStateSnapshot(threadId)
    RS-->>U: Stare exactă + selectedCandidateId + pendingInterrupt
  end

  U->>AG: POST /ag-ui/run (resume: HitlResumePayload + idempotencyKey)
  AG->>DB: BEGIN IMMEDIATE (executeHitlApprovalTransaction)
  DB->>DB: 1. Verifică idempotency_key + SHA-256 operation_fingerprint
  DB->>DB: 2. Verifică AWAITING_APPROVAL, interruptId, revision, planHash, complianceSnapshotHash
  DB->>DB: 3. Verifică TTL 15 min (un singur ceas ISO-8601) pe plan, candidat și oferte
  DB->>DB: 4. Revalidează cele 10 legături comerciale live + offerTermsFingerprint
  DB->>DB: 5. Verifică cap cantitate cross-run (RECOVERY / SOURCING) + dovadă eliberare
  DB->>DB: 6. Verifică RBAC pe server (Achizitor <= €200k vs Aprobator financiar > €200k)
  alt Eroare (ex. ROLE_LIMIT_EXCEEDED, QUOTE_EXPIRED, IDEMPOTENCY_KEY_CONFLICT)
    DB-->>AG: ROLLBACK + eroare tipizată
    AG-->>U: RUN_ERROR (code, message)
  else Retry identic pe aceeași idempotency_key
    DB-->>AG: Returnează PO-urile deja create (0 duplicate)
    AG-->>U: CUSTOM(carbonclear.hitl_replay) + STATE_SNAPSHOT + RUN_FINISHED(success)
  else Prima aprobare validă
    DB->>DB: INSERT orders (CREATED_LOCAL, protejat de 2 trigger-e SQLite)
    DB->>DB: UPDATE PO-1042 -> RECOVERY_AUTHORIZED_LOCAL (dacă RECOVERY)
    DB->>DB: UPDATE recovery_plans -> COMMITTED_LOCAL + INSERT approvals & audit_log
    DB-->>AG: COMMIT
    AG-->>U: TOOL_CALL_* + STATE_SNAPSHOT + RUN_FINISHED(success)
  end
```

---

## 5. Persistență SQLite, Decision Sets, Izolare Thread-uri & Monitorizare

- **Schema SQLite (`apps/api/src/db/schema.sql`, `connection.ts`):** rămân **6 tabele** (`requests`, `orders`, `offers`, `recovery_plans`, `approvals`, `audit_log`) extinse prin 13 migrații aditive de coloane (`workflow_mode`, `preferences_json`, `decision_set_json`, `selected_candidate_id`, `compliance_json`, `offer_terms_fingerprint` etc.) și **2 trigger-e** (`trg_orders_prevent_cross_run_over_allocation`, `trg_orders_prevent_sourcing_over_allocation`) care previn supra-alocarea la nivel de bază de date.
- **Izolarea thread-urilor `RECOVERY` vs. `SOURCING`:** `App.tsx` menține referințe separate (`recoveryThread`, `sourcingThread`); `POST /api/requests` creează un `thread-<requestId>` dedicat pentru fiecare cerere `SOURCING` fără a atinge `PO-1042`, iar `F5` restaurează automat workspace-ul corect din `state.workflowMode`.
- **Limitare de persistență la restart API:** `GET /api/state` și aprobarea/respingerea HITL citesc complet din SQLite și supraviețuiesc restartului serverului API; în schimb, `confirmCandidate` și `replayRegulatoryUpdate` folosesc o hartă `threads` în memorie (`recovery-workflow.ts`), deci după un restart API returnează `NO_OPEN_DECISION_SET` / `NO_ACTIVE_APPROVAL_STATE`.
- **Monitorizare EUR-Lex RSS vs. Replay regulatoriu simulat:**
  - `POST /api/compliance/check-eurlex-updates` (`eurlex-rss.ts`): fetch HTTP live la cerere (fără polling în fundal, timeout implicit `5 s`, limită XML `2 MiB`, protecție XXE `<!DOCTYPE`/`<!ENTITY`), strict read-only (`autoRulesCreated: 0`), cu degradare automată la `FALLBACK_LOCAL_CATALOG`.
  - `POST /api/dev/regulatory-replay`: aplică un patch explicit simulat (`simulated: true`) din `fixtures/compliance/regulatory_replay_updates.json`, incrementează imediat `revision += 1` (invalidând aprobările vechi), declanșează `ComplianceAgent` **doar pentru `affectedOfferIds`** și publică un `DecisionSet` nou.
- **Serviciul MCP standalone (`apps/mcp-routes`):** implementat separat (`:4200`, `evaluate_routes` + `ui://carbonclear/route-map`) și verificat prin `test/e2e/mcp-routes.test.ts`, dar **neconectat** la `apps/api`, `apps/web` sau `tools/dev-runner.mjs`. Detalii în [apps/mcp-routes/README.md](../apps/mcp-routes/README.md).
