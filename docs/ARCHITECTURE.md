# ARCHITECTURE — CarbonClear V4 (Autonomous Supply Chain Recovery)

> **Arhitectura înghețată de implementare V4** pentru PoliHack v.20 (`WebDev with AI`).  
> Adaptată după principiile de separare a responsabilităților din exemplul de la training-ul sponsorilor ([trainingWebMap.jpg](../trainingWebMap.jpg): API separat de agenți, reguli de business în cod determinist, HITL în UI, roluri verificate pe server) și aliniată 1:1 cu [research/carbonclear_final_model_v4_pe_cerinta.md](../research/carbonclear_final_model_v4_pe_cerinta.md).  
> Pentru planul complet de execuție paralelă, issue-urile GitHub și checklist-ul de verificare, vezi [ARCHITECTURE_AND_IMPLEMENTATION_PLAN.md](ARCHITECTURE_AND_IMPLEMENTATION_PLAN.md).

---

## 1. Topologia serviciilor (5 procese locale + 1 P1 condițional)

```mermaid
flowchart TD
  U["Browser UI — 1280×720 Control Room<br/>(apps/web · React 19 + Vite :5173)"]

  subgraph API["Core Buyer Backend (apps/api · Express :4000)"]
    AGUI["AG-UI 1.0 SSE Transport<br/>POST /ag-ui/run · EventEncoder"]
    ORCH["Deterministic Orchestrator<br/>State Machine · HITL Interrupt/Resume · RBAC"]
    DB["Domain Ledger & SQLite (node:sqlite)<br/>6 Tables · Idempotent PO Transaction"]
    OPT["Deterministic Compliance, CBAM & Plan Optimizer<br/>(packages/optimizer · Integer Cents · Candidate Classifier)"]
    AGENTS["3 Bounded LLM Roles + Read-Only Q&A (packages/agents)<br/>RecoveryAgent · ComplianceAgent · NegotiationAgent · Ask Continuum"]
    GW["Deterministic Policy Gateway<br/>Zod Allowlist · Leak Guard · @a2a-js/sdk Client"]
  end

  subgraph PEERS["Isolated External Supplier Processes (@a2a-js/sdk Server)"]
    PB["Peer B (:4101)<br/>EU Warehouse · peer_B.json"]
    PC["Peer C (:4102)<br/>Non-EU EAF Verified · peer_C.json"]
    PD["Peer D (:4103)<br/>Non-EU BOF Default · peer_D.json"]
  end

  MCP["P1 Conditional: MCP Apps (:4200)<br/>apps/mcp-routes · ui://route-map"]

  U <-->|"AG-UI 1.0 SSE (POST /ag-ui/run)<br/>+ REST (/api/state, /api/dev/*)"| AGUI
  AGUI --> ORCH
  ORCH <--> DB
  ORCH --> AGENTS
  AGENTS -->|"Narrow Tool Calls"| OPT
  AGENTS -->|"Narrow Tool Calls"| GW
  GW -->|"A2A v1.0 JSON-RPC (Discovery & Bargaining)<br/>Fără buget, fără downtime, fără oferte rivale"| PB
  GW -->|"A2A v1.0 JSON-RPC"| PC
  GW -->|"A2A v1.0 JSON-RPC"| PD
  OPT -.->|"P1 Conditional Only"| MCP
  MCP -.->|"P1 Embedded ui:// Frame"| U
```

| Proces | Port | Entrypoint | Date / Izolare | Graniță de protocol |
|---|---:|---|---|---|
| `web` | `5173` | `apps/web` (Vite + proxy `/ag-ui`, `/api` → `:4000`) | Fără stocare locală de adevăr; hidratare din `/api/state` | `AG-UI 1.0` (`@ag-ui/client` / SSE) + REST |
| `api` | `4000` | `apps/api/src/index.ts` | `data/carbonclear.db` (SQLite), `fixtures/buyer_fixture.json` | Server `AG-UI 1.0` + Client `A2A v1.0` (doar via `PolicyGateway`) |
| `peer-b` | `4101` | `apps/peers/src/cli.ts --peer B` | **Doar** `fixtures/peers/peer_B.json` | Server `A2A v1.0` (`/.well-known/agent-card.json`, `/a2a/jsonrpc`) |
| `peer-c` | `4102` | `apps/peers/src/cli.ts --peer C` | **Doar** `fixtures/peers/peer_C.json` | Server `A2A v1.0` (`/.well-known/agent-card.json`, `/a2a/jsonrpc`) |
| `peer-d` | `4103` | `apps/peers/src/cli.ts --peer D` | **Doar** `fixtures/peers/peer_D.json` | Server `A2A v1.0` (`/.well-known/agent-card.json`, `/a2a/jsonrpc`) |
| `mcp-routes` *(P1)* | `4200` | `apps/mcp-routes` | Catalog rute read-only | MCP Apps (`ui://carbonclear/route-map`) — doar dacă P0 e 100% stabil |

---

## 2. Stack tehnic înghețat

- **Runtime & Limbaj:** Node.js `v24.14+` + TypeScript strict (npm workspaces, ESM).
- **Bază de date:** `node:sqlite` (`DatabaseSync` nativ în Node 24, WAL mode) — zero compilare nativă C++ pe Windows și macOS.
- **Protocoale reale (SDK-uri oficiale):**
  - **A2A v1.0:** `@a2a-js/sdk@1.3.0` (`ClientFactory`, `DefaultRequestHandler`, `InMemoryTaskStore`, `agentCardHandler`, `jsonRpcHandler`).
  - **AG-UI 1.0:** `@ag-ui/core@1.0.5`, `@ag-ui/encoder@1.0.5` (`EventEncoder`), `@ag-ui/client@1.0.5` (`HttpAgent`).
- **Backend & Validare:** `express`, `cors`, `zod`.
- **LLM Adapter:** `LlmClient` abstractizat (`@google/genai` pentru execuție live + mod explicit `REPLAY MODE` etichetat în UI pentru teste CI și fallback de avarie).
- **Frontend:** React 19 + Vite + Tailwind CSS v4 + `lucide-react`, optimizat `1280×720`.
- **Teste & Validare:** `vitest` + validator independent Python stdlib (`tools/validate_fixture.py`) + validator catalog compliance (`tools/validate_compliance_catalog.mjs`, cu mod `--strict-verified`).
- **Extensii Continuum (Business Mentor Upgrade — zero procese peer suplimentare, zero API-uri legale externe în P0):**
  - Motor determinist de conformitate `CN 72083800` (`packages/optimizer/src/compliance/`) peste catalog local validat prin schemă (`fixtures/compliance/rules_catalog.json`), distingând cele 5 dimensiuni de proveniență (`supplierRegistrationCountry`, `shipmentOriginCountry`, `customsOriginCountry`, `meltAndPourCountry`, `steelInputOriginCountry`) și reutilizând direct `packages/optimizer/src/cbam.ts`.
  - `ComplianceAgent` mărginit (≤2 runde / ≤2 apeluri LLM) care solicită dovezi lipsă prin `PolicyGateway.requestComplianceEvidence` (`compliance.evidence_request` → `compliance.evidence_response` peste `@a2a-js/sdk`), fără autoritate de a decide `PASS`/`BLOCKED`.
  - Clasificare deterministă multi-candidat (`<= 3` alternative executabile neconflictuale cu protecție împotriva suprascrierii reviziilor), selecție autoritativă pe server (`POST /api/runs/:threadId/select-candidate`), preferințe deterministe zero-LLM/zero-A2A (`POST /api/preferences`), confirmare explicită a alternativei favorite (`confirm-candidate`) și replay regulatoriu explicit simulat (`POST /api/dev/regulatory-replay`, `simulated: true`) care invalidează revizia anterioară și re-verifică A2A doar ofertele afectate.

---

## 3. Granițe de încredere, RBAC & Reguli de Harness (`AGENTS.md`)

1. **Agenții nu ating SQLite și nu fac apeluri HTTP directe:** toate scrierile trec prin `apps/api/src/db/repository.ts`; toate apelurile externe trec prin `apps/api/src/gateway/policy-gateway.ts`.
2. **Policy Gateway anti-leak (strict allowlist):** construiește payload-urile A2A strict din câmpuri tipizate allowlist (`packages/shared/src/a2a-contracts.ts`), elimină textul arbitrar `justification` generat de LLM din mesajele outbound (păstrând `internalRationale` exclusiv în auditul intern), reprezintă condițiile comerciale structurat (`StructuredCommercialConditionsSchema`) și nu blochează fals prețurile comerciale legitime (`€800/t`, `€835/t`), garantând că bugetul brut, plafoanele interne, costul de downtime și ofertele concurente nu sunt niciodată transmise.
3. **Date externe neîncrezătoare:** textul comercial primit de la furnizori este izolat în delimitatori `<untrusted_supplier_quote>` și nu poate modifica politica agentului.
4. **RBAC verificat pe server (nu doar ascuns în UI):**
   - `Achizitor`: poate aproba planuri până la `€200.000` (`20_000_000` cenți). Aprobarea planului câștigător de `€377.000` returnează `403 ROLE_LIMIT_EXCEEDED`.
   - `Aprobator financiar`: autorizat pentru praguri `> €200.000` (obligatoriu pentru `B+C2` de `€377.000` și fallback-ul `B+C1` de `€369.500`).
5. **Un singur mecanism de expirare (strict ISO-8601):** TTL real de **15 minute** (`expires_at = issued_at + 900_000 ms`) cu respingere fail-closed pentru timestamp-uri invalide (`INVALID_EXPIRY_TIMESTAMP`) + trigger de test `Simulate Quote Expiry` (`POST /api/dev/expire-offers`) care scrie un timestamp real trecut și parcurge exact aceeași cale de validare ca expirarea naturală.
6. **Fără hardcoding în negociere:** `NegotiationAgent` analizează flexibilitatea comercială a tuturor furnizorilor din Faza 1 și poate trimite contraoferte către B, C2 și/sau D1; C2/D1 răspund cu `FIRM_QUOTE / REJECT`, iar B își evaluează politica privată (`€820/t` minim, lot integral `200 t`, livrare după aprobare).

---

## 4. Persistență SQLite (6 tabele) & Tranzacția HITL

Schema completă este în [apps/api/src/db/schema.sql](../apps/api/src/db/schema.sql):
1. `requests` — parametrii crizei (`CN 72083800`, `500 t`, `100 t` stoc ziua 0, `50 t/zi`, `12` zile, `€380.000` buget, `€80.000/zi` downtime).
2. `orders` — `PO-1042` pre-populat (`CONFIRMED → AT_RISK → RECOVERY_AUTHORIZED_LOCAL / STILL_AT_RISK`, niciodată anulat autonom) + cele 2 PO-uri locale de înlocuire cu `UNIQUE(recovery_plan_id, line_id)`.
3. `offers` — oferte indicative, contraoferte, confirmate, respinse și expirate (`lot_id`, `lot_max_t`, `route_id`, `confirmed_qty_t` nenul obligatoriu pentru `CONFIRMED`, `delivered_price_cents_per_t`, `estimated_cbam_cents_per_t`, `expires_at`).
4. `recovery_plans` — starea state machine-ului, `revision`, `plan_hash` SHA-256, `pending_interrupt_id`, liniile și metricile JSON.
5. `approvals` — decizii HITL legate de `plan_id + revision + plan_hash + actor_role`, `idempotency_key` unic și `operation_fingerprint` (retry identic returnează rezultatul inițial; reutilizarea cheii pentru altă operațiune este respinsă).
6. `audit_log` — jurnal append-only cu `actor_type` (`user | agent | system | peer`) și payload-uri redactate.

**Tranzacția atomică (`BEGIN IMMEDIATE`) la aprobarea HITL:**
1. Verifică `idempotency_key` + `operation_fingerprint` (la retry identic returnează exact aceleași 2 ID-uri de PO; la operațiune diferită respinge `IDEMPOTENCY_KEY_CONFLICT`).
2. Verifică `pending_interrupt_id`, `revision`, `plan_hash` și validitatea `expires_at`.
3. Verifică `PO-1042`, dovada de eliberare și **cantitatea rămasă autorizată cross-run** (`SUM(qty_t)` din `orders` cu `status = 'CREATED_LOCAL'` pe același `parent_order_id`, dublată de trigger-ul SQLite `trg_orders_prevent_cross_run_over_allocation`).
4. Revalidează live toate ofertele din plan (`status === 'CONFIRMED'`, potrivire strictă pe furnizor, `offerId`, `revision`, `routeId`, `confirmed_qty_t === qtyT`, preț, condiții comerciale și `expires_at > now`).
5. Revalidează constrângerile tari (`500 t` exact, `landedCost <= budget`) și pragul de rol (`Aprobator financiar` pentru `> €200.000`).
6. Inserează atomic cele 2 PO-uri locale, trece `PO-1042` în `RECOVERY_AUTHORIZED_LOCAL`, salvează `approvals` și scrie în `audit_log`.

---

## 5. Modelul decizional determinist (`packages/optimizer`)

- **Aritmetică:** 100% deterministă în cenți întregi EUR. `deliveredPriceCentsPerT` include deja transportul.
- **Lot comun:** `C1` (rută standard, Ziua 8, `€660/t`) și `C2` (rută expres, Ziua 5, `€685/t`) împart același lot `C-LOT-EAF-2026` (`max 300 t`) — optimizatorul garantează că nu se dublează niciodată.
- **Trei flag-uri independente:** `withinBudget`, `continuity`, `confirmed`. Planurile accesibile cu downtime (`B+C1` la `€369.500`, 2 zile downtime) rămân fallback-uri valide (nu `NO_FEASIBLE_PLAN`).

| Plan | Înainte de negociere | După negociere (`B=€820/t`) | CBAM inclus | Contrafactual ex-CBAM | Downtime | Cost economic | Rol |
|---|---:|---:|---:|---:|---:|---:|---|
| **A** (manual, 500t D6) | €345.000 | €345.000 | €12.500 | €332.500 | 4 zile (D2–D5) | €665.000 | Respins de **stoc/downtime** |
| **B+C1** (200t D1 + 300t D8) | €377.500 | €369.500 | €7.500 | €362.000 | 2 zile (D6–D7) | €529.500 | Respins de **rută** *(fallback la €370k)* |
| **B+D1** (200t D1 + 300t D5) | €391.000 | €383.000 *(>€380k)* | €19.500 | €363.500 | 0 zile | €383.000 | Respins de **CBAM + buget** *(flip €6k!)* |
| **B+C2** (200t D1 + 300t D5) | €385.000 *(>€380k)* | **€377.000** | €7.500 | €369.500 | **0 zile** *(1d buffer)* | **€377.000** | **CÂȘTIGĂTOR** (`-€8k` A2A, `+€288k` vs A) |
| **C1+D1** (300t D8 + 200t D5) | €351.500 | €351.500 | €20.500 | €331.000 | 3 zile (D2–D4) | €591.500 | Fallback enumerat *(câștigă la B max 150t)* |

---

## 6. Zone de ownership (zero suprapuneri — realocare operațională V4)

> **Guvernanță contracte:** `Gemini 4 Neon Ultra` (`gemini`) deține contractele partajate (`packages/shared/**`) și integrarea cross-component. Ceilalți agenți coordonează orice modificare de contract prin el.  
> **Separare clară în `apps/api`:** `gemini` deține orchestrarea workflow-ului (`apps/api/src/orchestrator/{state-machine.ts,recovery-workflow.ts}`) și `apps/api/src/gateway/**`; `claude-1` deține transportul HTTP/Express, SQLite, AG-UI, HITL, RBAC și expirarea (`apps/api/src/{index.ts,db/**,routes/**}`, `apps/api/src/orchestrator/{rbac.ts,expiry.ts}`). Cele două straturi comunică strict prin `RecoveryWorkflowPort`, `PersistencePort` și `WorkflowEventSink`.

| Zonă / Foldere | Owner | Rol |
|---|---|---|
| `packages/shared/**`, `packages/agents/**`, `apps/peers/**`, `apps/api/src/gateway/**`, `apps/api/src/orchestrator/{state-machine.ts,recovery-workflow.ts}`, `fixtures/**`, `tools/dev-runner.mjs`, root config, `test/a2a/**`, `test/agents/**` | **Gemini 4 Neon Ultra (`gemini`)** | Lead Engineer & Agentic Systems (Contract Owner) |
| `apps/web/**` *(complet: UI `1280×720` + `src/state/useCarbonClearRun.ts`)*, `apps/api/package.json`, `apps/api/src/{index.ts,db/**,routes/**}`, `apps/api/src/orchestrator/{rbac.ts,expiry.ts}`, `test/api/**` | **Claude 1 Pro (`claude-1`)** | Full-Stack Engineer |
| `packages/optimizer/**`, `test/optimizer/**`, verificare `tools/validate_fixture.py`, `test/e2e/**` *(cu `gemini`)* *(+ P1 condițional `apps/mcp-routes/**`)* | **Claude 2 Pro (`claude-2`)** | Optimization & Reliability Engineer |
| `docs/pitch/**`, `docs/IDEA.md` *(poziționare, segmentare, monetizare, validare business)*, verificare surse externe & review valoare business | **Codex Plus (`codex`)** | Business Intelligence & Pitch Lead *(zero cod critic)* |
