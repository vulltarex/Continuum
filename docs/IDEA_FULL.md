# Continuum: Product Vision & Scope Map

> **Recover Fast. Stay Compliant. Keep Control.**

**What this document is.** It captures the broader **Continuum** product vision (originally researched under the *CarbonClear* codename, whose internal `@carbonclear/*` workspace packages remain unchanged in the codebase) alongside an honest, code-verified boundary between **what is actually implemented today** and **what belongs to the post-hackathon roadmap**.

Figures and claims are labeled consistently with the project research:
- **[V]** verified in a 2026 primary or public source
- **[E]** team estimate
- **[S]** synthetic demonstration data
- **[H]** unvalidated commercial hypothesis

---

## 1. One-Liner and Elevator Pitch

**One-liner.** Continuum is an agent-native procurement and supply chain recovery application for European industrial manufacturers importing steel (`CN 72083800`). When a supplier fails — or when a buyer initiates a new sourcing request — Continuum's bounded agents discover quotes across isolated supplier peers over **A2A v1.0**, retrieve missing lot-level compliance evidence, optimize supplier–route–quantity–CBAM–stock combinations deterministically, negotiate non-binding counteroffers behind an anti-leak **Policy Gateway**, and stream ranked, confirmed alternatives over **AG-UI 1.0** for role-checked human approval.

**Elevator pitch (30 seconds).**
"Your steel supplier just shut down, and your factory has 48 hours of stock. Today, a procurement manager spends days on email, the phone, and Excel — chasing backup suppliers, requesting origin certificates by hand, and guessing freight and CBAM exposure. Continuum compresses that into seconds:
- `RecoveryAgent` interprets the disruption notice and halts for clarification if PO release proof is missing;
- `PolicyGateway` dispatches parallel non-binding **A2A v1.0** RFQs to isolated supplier peers;
- deterministic code screens 5 provenance dimensions (with `ComplianceAgent` autonomously requesting missing lot evidence over A2A) and simulates day-by-day stock plus CBAM-inclusive landed cost;
- `NegotiationAgent` conditionally negotiates the budget gap without ever leaking raw budgets, downtime costs, or rival quotes;
- **AG-UI 1.0** streams up to three confirmed alternatives (`Recommended`, `Trusted alternative`, `Lowest purchase cost`) for one server-verified human approval before atomically committing local purchase orders.

In our synthetic reference scenario, downtime drops from 4 days to 0, the €380k budget is respected, and the illustrative net economic benefit is €288k on a single order [S]."

---

## 2. The Problem and Why Now

European manufacturers dependent on imported steel face overlapping operational and regulatory shocks in 2026:

| Shock | Evidence | Label |
|---|---|---|
| **Supplier collapse** | Ukraine's nominal steel capacity fell 81% versus 2013, from 42.5 to 8 Mt/yr (Reuters, March 2026). | [V] |
| **CBAM definitive regime (1 Jan 2026)** | Imports without verified emissions pay on default values (+10% markup in 2026, +20% in 2027, +30% from 2028; Q1–Q3 2026 certificate prices €75.36 / €75.28 / €82.32 per t CO₂; CBAM free-allocation factor steps down from 97.5% in 2026 to 0% in 2034). | [V] |
| **EU steel safeguard & traceability (Reg. 2026/1384 & 2026/1963)** | Reduced quotas with 50% above-quota duties from July 2026 and mandatory lot-level melt-and-pour documentary proof from October 2026. | [V] |
| **Trade restrictions (Reg. 833/2014 Art. 3g)** | Prohibits Russian-origin / Russian-input Annex XVII iron & steel (including CN 7208), requiring origin/input evidence for third-country processing (with the specific slab CN 7207 12 10 transition until October 2028). | [V] |
| **Route & downtime exposure** | Lean plants hold ~48 hours of stock; a stopped production line costs tens of thousands of euros per day (€80k/day in our synthetic baseline). | [S] |

Because the optimal supplier changes with inventory timing, express vs. standard routes, CBAM exposure, compliance provenance, and supplier negotiation flexibility, manual spreadsheets break down under crisis time pressure.

---

## 3. Target Users and Customers

| Role | Who | What They Need |
|---|---|---|
| **Primary customer (target)** | EU industrial manufacturers (Tier-1/Tier-2 automotive, metalworking, machinery) importing steel with pre-qualified backup panels and high downtime cost [H]. | Keep lines running within budget and import compliance boundaries |
| **Buyer (`Achizitor`)** | Procurement / supply chain manager | Fast recovery and day-to-day sourcing without manual chasing; approves up to role limit (`≤ €200,000` [S]) |
| **Financial Approver (`Aprobator financiar`)** | Finance / commercial authority | Hard spend control (`> €200,000`), deterministic math, full audit trail |
| **Economic buyer** | COO / Head of Procurement / CFO [H] | Avoided downtime, budget discipline, verifiable compliance trail |
| **Supplier network (vision)** | EU stockists and non-EU mills | Respond to structured RFQs over A2A or hosted portals and reuse verified documentation |

---

## 4. Conventional Process vs. Continuum

**Conventional:** Email/phone alert → manual ERP/Excel stock check → sequential supplier calls → manual chasing of Mill Test Certificates and origin declarations → rough or skipped CBAM estimation → dozens of negotiation emails → email sign-off → manual ERP entry. Takes **days**, risking production stops, budget overruns, or non-compliant lots.

**With Continuum (Implemented Today):**
1. **Two workspaces on one shared workflow engine:**
   - **PO #1042 Recovery (`RECOVERY`):** Unstructured notice → `RecoveryAgent` diagnosis (with `NEEDS_CLARIFICATION` guard if release proof is missing) → marks `PO-1042` `AT_RISK` (never auto-cancels).
   - **New Procurement (`SOURCING`):** 3-step progressive wizard (`Select material → Configure requirements → Review & launch`) on an isolated thread so recovery runs are untouched.
2. **Parallel A2A v1.0 discovery:** `PolicyGateway` sends strict allowlist RFQs to 3 isolated deterministic supplier peer processes (`Peer B`, `Peer C`, `Peer D`).
3. **Deterministic compliance & autonomous evidence retrieval:** On compliance scenarios (`demo_recovery_compliance`, `demo_restricted_origin`), the deterministic engine screens 6 domains across 5 provenance dimensions (`supplierRegistrationCountry`, `shipmentOriginCountry`, `customsOriginCountry`, `meltAndPourCountry`, `steelInputOriginCountry`). When lot proof is missing, `ComplianceAgent` requests it over A2A while deterministic code validates returned documents.
4. **Deterministic optimization:** Integer-cent arithmetic evaluates 1- and 2-supplier combinations (`MAX_SUPPLIERS_PER_PLAN = 2`), respects shared lots (`C1`/`C2`), validates CBAM lookup rates, and simulates 12-day closing stock.
5. **Conditional A2A bargaining:** Only when no within-budget continuity plan exists and a flexible offer is available, `NegotiationAgent` sends structured non-binding counteroffers via `PolicyGateway` (never seeing raw budget or downtime cost).
6. **Multi-alternative decision set & HITL:** Pre-confirms up to **3** non-conflicting executable alternatives (1 on `v4_frozen` baseline) tagged transparently (`Recommended`, `Fastest recovery`, `Lowest purchase cost`, `Trusted alternative`), supports deterministic favorite/trusted-only re-ranking (`POST /api/preferences`, zero LLM/A2A), on-demand confirmation of indicative favorites (`confirm-candidate`), read-only explanations via **Ask Continuum**, and atomic/idempotent SQLite local PO creation after server-checked HITL authorization.

---

## 5. Implemented Capabilities vs. Future Product Vision

To avoid conflating the working hackathon system with long-term product roadmap items, the table below maps every module honestly against the current repository:

| Module | Implemented Today (Verified in Code) | Future Vision (Not Yet Implemented) |
|---|---|---|
| **Workflows** | Shared engine supporting both **PO #1042 Recovery (`RECOVERY`)** and **New Procurement (`SOURCING`)** with 3-step wizard and thread isolation. | Multi-plant, multi-commodity (aluminium, cement, CRC) procurement & automated ERP event triggers. |
| **Disruption Intake / Sentinel** | Free-text notice intake + presets (`Nominal Shutdown`, `Ambiguous Rumor`), `RecoveryAgent` diagnosis & `NEEDS_CLARIFICATION` interrupt. | Automated external signal monitoring (GDELT, IMF PortWatch, Open-Meteo, GDACS, ACLED, OpenSanctions, inbound supplier email parsing). |
| **LLM Agent Roster** | **3 bounded function-calling agents** (`RecoveryAgent` 2 tools, `ComplianceAgent` 2 tools, `NegotiationAgent` 3 tools) + **1 read-only `ContextualAssistant`** ("Ask Continuum", 0 tools) via Gemini `LIVE` (`@google/genai`, default `gemini-3.5-flash-lite`) or deterministic `REPLAY`. | Expanded multi-round negotiation across larger panels, automated customs dossier drafting (human-signed). |
| **Supplier Network (A2A v1.0)** | **3 isolated deterministic supplier peer processes** (`apps/peers`, `@a2a-js/sdk@1.3.0`) on `:4101–:4103` handling `rfq.discovery`, `quote.counteroffer`, `quote.confirm`, and `compliance.evidence_request` over synthetic JSON fixtures. | Zero-install hosted supplier web/email adapter wrapping real suppliers as A2A agents; mTLS/OAuth signed Agent Cards. |
| **Policy Gateway** | Strict Zod allowlist builders, LLM rationale stripping, anti-leak string scanning (`POLICY_LEAK_BLOCKED`), `TrustedOfferRegistry`, 8 s timeout, `<untrusted_supplier_quote>` isolation. | Enterprise DLP integration, per-tenant redaction policies, circuit breakers and configurable retry policies. |
| **Deterministic Optimizer & CBAM** | Safe integer EUR cents, 12-day daily stock simulation, 1- and 2-supplier enumeration (`MAX_SUPPLIERS_PER_PLAN = 2`), shared-lot guard, `CN 72083800`, synthetic CBAM lookup (`€0` / `€25` / `€65` per t), ex-CBAM counterfactual, transparent 4-tag candidate classification. | MILP solver for >2 suppliers and 100+ offers, real country/installation CBAM formulas (`2026–2034`), tariff-quota 50% over-quota duty & anti-dumping modeling, FX & freight unbundling. |
| **Compliance & Regulatory** | Deterministic 6-domain / 5-provenance-dimension engine (`packages/optimizer/src/compliance/engine.ts`), manual read-only **EUR-Lex OJ-L RSS check** (`autoRulesCreated: 0`), and explicitly **simulated mid-flight regulatory replay** (`simulated: true`). **Limitation:** active `fixtures/compliance/rules_catalog.json` is still `UNVERIFIED_DEV_STUB` (0 verified / 6 stub rules); verified research rules in `research/compliance/rules_catalog.verified.json` are not yet loaded by the engine. | Integrating primary-source verified rules into `RegulatoryCatalogSchema`, lawyer-reviewed catalog governance, CBAM Registry XML / HMRC filing drafts, Verified Emissions Passports, co-funded verification. |
| **Trusted Suppliers & Preferences** | Synthetic `SupplierProfile` history, favorite stars & `Prefer trusted suppliers only` deterministic re-ranking (`POST /api/preferences`, 0 LLM/A2A), explicit `confirm-candidate` for indicative favorites, hard rule that favorites never override compliance blocks. | Live supplier performance feeds from ERP goods receipts and quality inspections. |
| **Frontend & AG-UI 1.0** | React 19 Control Room (`apps/web`), `@ag-ui/client` SSE streaming (`POST /ag-ui/run`), paced Claude-style live Agent Activity feed, `interrupt`/`resume`, `F5` SQLite hydration, `InventoryChart`, `OfferPlanDetailDrawer`, `AuditDrawer`, `RegulatoryAlertStrip`. | Multi-user live collaboration, real-time notifications, A2UI dynamic exception cards (not currently implemented). |
| **Route & Risk MCP Apps** | **Standalone** read-only Streamable HTTP server (`apps/mcp-routes`, `:4200`, `evaluate_routes` + `ui://carbonclear/route-map`) verified by E2E tests, **not wired** into `apps/api` or `apps/web`. | Wiring `apps/mcp-routes` into the core orchestrator/UI, global maritime/rail/road risk graph, correlated-risk chokepoint verifier. |
| **HITL, RBAC & Persistence** | Built-in Node 24 `node:sqlite` (6 tables + 2 cross-run quantity-cap triggers), atomic `BEGIN IMMEDIATE` approval transaction, idempotency key + SHA-256 operation fingerprint, 10-term live offer check, single-clock 15-min TTL, server-side RBAC threshold (`Achizitor ≤ €200k`, `Aprobator financiar > €200k`) using **demo role fields** (no auth), local POs only (`CREATED_LOCAL`). | Enterprise SSO/OIDC authentication, multi-tenant PostgreSQL, persistent mid-flight decision-set context across restarts, bidirectional ERP connectors (SAP/Oracle/Dynamics). |

---

## 6. Agent Roster & Capability Summary (Current Implementation)

| Component | Kind | Bounded Tools / Operations | Hard Boundaries |
|---|---|---|---|
| **RecoveryAgent** | LLM (`LIVE`/`REPLAY`) | `record_incident_diagnosis`, `request_human_clarification` (1 call/run) | Zero A2A access; cannot cancel PO-1042, alter budget, or write final POs; code overrides ambiguous notices to `NEEDS_CLARIFICATION`. |
| **ComplianceAgent** | LLM (`LIVE`/`REPLAY`) | `request_supplier_evidence`, `conclude_compliance_screening` (≤2 rounds / ≤2 calls) | A2A via `PolicyGateway` only; **zero legal verdict authority** (`ComplianceEngine` decides `PASS`/`BLOCKED`). |
| **NegotiationAgent** | LLM (`LIVE`/`REPLAY`) | `send_counteroffer`, `request_firm_confirmation`, `conclude_negotiation` (≤2 rounds / ≤3 calls) | A2A via `PolicyGateway` only; never sees raw budget or downtime cost; non-binding only; blocked from exceeding internal per-line ceilings. |
| **ContextualAssistant** ("Ask Continuum") | LLM (`LIVE`/`REPLAY`/`DEGRADED_FALLBACK`) | **0 tools** (tool-free `generateText`) | Strictly `readOnly: true`, grounded in `< 4 KB` redacted `CarbonClearUiState`; refuses mutations and unverified facts. |
| **Orchestrator, Optimizer, Compliance Engine, PolicyGateway, SQLite Repository** | **Deterministic Code** | State transitions, integer-cent math, stock simulation, rule evaluation, allowlist filtering, atomic HITL transactions | Sole owner of financial math, compliance verdicts, outbound privacy, RBAC checks, and database writes. |

See [README.md](../README.md#2-capability-mapping) for the full 7-column human-vs-agent Capability Mapping matrix.

---

## 7. Interoperability Summary

| Protocol | Status Today | Role |
|---|---|---|
| **A2A v1.0** (`@a2a-js/sdk@1.3.0`) | **Functionally integrated** | Buyer `PolicyGateway` ↔ 3 isolated deterministic supplier peer servers (`:4101–:4103`) for Agent Card discovery, RFQs, counteroffers, confirmations, and compliance evidence exchange. |
| **AG-UI 1.0** (`@ag-ui/*@1.0.5`) | **Functionally integrated** | Orchestrator ↔ React Control Room (`POST /ag-ui/run` SSE) for live workflow events, state snapshots, native `interrupt`/`resume` (clarification + HITL approval), and `F5` reload recovery. |
| **MCP via MCP Apps** (`@modelcontextprotocol/sdk@1.32.2`) | **Standalone only (not wired)** | Separate read-only route server (`apps/mcp-routes`, `:4200`) with `evaluate_routes` and `ui://carbonclear/route-map`. Not connected to `apps/api`, `apps/web`, or `tools/dev-runner.mjs`. |
| **A2UI** | **Not implemented** | Future vision item only. |

---

## 8. Reference Scenarios (Synthetic Demonstration Data [S])

1. **`v4_frozen` (Baseline Recovery):** `PO-1042` (`500 t CN 72083800`, `100 t` stock, `50 t/day`, `€380k` budget, `€80k/day` downtime).
   - `A` (manual benchmark): `€345k` landed + `4d` outage (`€320k`) = `€665k` economic.
   - `B1+C1`: `€369.5k` landed + `2d` outage = `€529.5k` economic (becomes valid fallback at `€370k` budget).
   - `B1+D1`: `€383k` landed (`€363.5k` ex-CBAM) — eliminated by CBAM + budget cap (`€6k` rank flip).
   - **`B1+C2` (Winner):** `€385k → €377k` after A2A negotiation (`Peer B` `€860 → €820/t`, `-€8k`), `0d` outage, `1d` buffer, **`+€288k` illustrative net economic benefit vs. A**.
   - Edge case `Peer B max = 150 t`: surfaces `C1+D1_300_200` (`€351.5k`, `3d` outage) as fallback.
2. **`demo_recovery_compliance`:** Activates deterministic compliance screening and up to 3 pre-confirmed alternatives (`Recommended` `B1+C2` `€377k`, `Lowest purchase cost` `B1+C1` `€369.5k`, `Trusted alternative` `B1+D1` `€378.5k` unlocked after `ComplianceAgent` retrieves missing lot evidence over A2A). Supports **Simulated Regulatory Replay** (`simulated: true`) invalidating rev 1 → rev 2 mid-flight.
3. **`demo_restricted_origin`:** Peer D is cheapest (`€610/t`, `B1+D1 = €354.5k`) and favorited, yet carries `RU` melt-and-pour and steel input origin → deterministically **`BLOCKED`**.
4. **New Procurement (`SOURCING`):** Launches fresh sourcing requests (e.g., `500 t` continuity or `250 t` scheduled) on isolated threads without altering `PO-1042`.

---

## 9. Market, Competition, Business Model & Risks [H]

- **Competitive landscape (2026 [V]):**
  - *CBAM reporting:* CBAMBOO, Dubrink, CBAM Partner, EcoComply, CarbonChain — reporting alone is commoditized.
  - *Supply chain risk & mitigation:* **Prewave** (already offers multi-agent orchestration, inventory impact, and mitigation plans), Resilinc, Everstream — never claim competitors "only send alerts".
  - *Autonomous negotiation & sourcing:* Tacto, Didero, LightSource, Pactum, Keelvar, SAP Ariba.
- **Continuum's wedge [H]:** Combining operational recovery + routine sourcing, joint 1–2 supplier/route/stock/CBAM optimization, deterministic provenance screening with A2A evidence retrieval, anti-leak non-binding negotiation, multi-alternative selection, and server-verified HITL commit in one execution.
- **Commercial hypotheses requiring post-hackathon validation [H]:**
  - Target beachhead: EU Tier-1/Tier-2 automotive and metalworking plants importing CBAM-covered steel.
  - Pricing hypothesis: per-plant SaaS (e.g., `€2k–€5k/month`), free supplier adapter portal to drive network adoption, optional ERP setup and future CBAM verification co-funding.
  - No paying customers, pilots, or LOIs exist yet; illustrative OEM references in `fixtures/sourcing_fixture.json` are explicitly synthetic non-endorsement examples.
- **Top risks:** ERP data integration friction, slow real-world supplier A2A adoption (mitigated by a future hosted web/email → A2A adapter), incumbent bundling (Prewave, SAP Ariba), and legal catalog maintenance as EU trade regulations evolve.
