# CarbonClear: the full product vision

> **Keep factories running, within budget, including the cost of carbon.**

**What this document is.** It describes the whole CarbonClear product as it would exist without the limits of a hackathon weekend. It has two uses:
1. **Pitch:** the vision, market, business model and roadmap.
2. **Scaling down:** every module is described in full, and section 16 shows how to cut each one to a pilot MVP or a hackathon demo.

**Where the material comes from.** Everything here was consolidated from every branch and from the git history of the repo (5 December 2026). See the source map in the appendix. Figures are labeled the same way as in the research:
- **[V]** verified in a 2026 source
- **[E]** an estimate by the team
- **[S]** synthetic demo data
- **[H]** a commercial hypothesis that still needs validating

---

## 1. One-liner and elevator pitch

**One-liner.** CarbonClear is a team of AI agents for European manufacturers that buy imported metal. It watches the supply chain. When something breaks, it finds and negotiates the cheapest safe replacement (supplier, route, quantity), including CBAM, quotas and duties. Then it hands a human a single plan that is ready to approve, before the production line stops.

**Elevator pitch (30 seconds).**
"Your steel supplier just shut down, and your factory has 48 hours of stock. Today, a procurement manager spends days on email, the phone and Excel. They chase alternatives, guess the freight and usually ignore the carbon tax. CarbonClear does this in under a minute:
- it detects the disruption;
- it queries pre-qualified suppliers' agents in parallel;
- it computes the real landed cost (price + route + CBAM + quota + duty) against a day-by-day stock simulation;
- it negotiates the gap autonomously, without leaking your budget;
- it asks one person for one approval.

In our reference scenario, downtime drops from 4 days to 0, the budget is respected, and the net economic benefit is about €288k on a single order [S]."

---

## 2. The problem and why now

European manufacturers that depend on imported steel and aluminium face five shocks at the same time in 2026:

| Shock | Evidence | Label |
|---|---|---|
| **Supplier collapse** | Ukraine's nominal steel capacity fell 81% versus 2013, from 42.5 to 8 Mt/yr (Reuters, March 2026). In September 2026, strikes stopped Zaporizhstal, Kametstal and ArcelorMittal Kryvyi Rih, about 90% of Ukrainian output. | [V] |
| **CBAM definitive regime (1 Jan 2026)** | Imports without verified emissions pay on default values, with a markup of +10% in 2026, +20% in 2027 and +30% from 2028. Certificate prices were €75.36 / €75.28 / €82.32 per t CO₂ for Q1–Q3 2026. CBAM on hot-rolled coil (HRC) ranges from about €80/t (Japan, Korea) through €110/t (Turkey) and €278/t (India) to €635/t (Indonesia). | [V] |
| **New EU steel safeguard (Reg. 2026/1384, from 1 Jul 2026)** | Quotas are about 47% lower. Above quota there is a 50% duty, even for free-trade-agreement countries. "Melt and pour" proof is mandatory from 1 Oct 2026. Turkey's Q4 quota was used up on the first day. | [V] |
| **Route risk** | The Black Sea is called the most dangerous trade route (FT, Oct 2026): 570+ ships hit since January, and the Lloyd's war-risk zone (JWC) covers almost all of it. Other risks: Red Sea/Suez traffic only partly recovered, the Hormuz blockade, low Danube water (barges at 25–50% capacity, freight up from $20/t to $92/t). | [V] |
| **Cost of downtime** | A stopped line costs tens of thousands of euros a day (€80k/day in the reference scenario). | [S] |

**The insight for the pitch:** the cheapest supplier keeps changing with the quota, CBAM, route risk and the moment of purchase. In the research example, Ukraine looks cheapest on paper (about €770/t) but cannot deliver. Turkey wins inside the quota and loses by about €275/t above it. India loses on CBAM. An EU mill wins after a disruption [V/E]. Nobody can track all four variables by hand under time pressure, so this needs an agent.

---

## 3. Customers and users

| Role | Who | What they want |
|---|---|---|
| **Primary customer** | EU industrial manufacturers (Tier-1/Tier-2 automotive, metalworking, machinery, fasteners) that import steel or aluminium, have pre-qualified backup suppliers and a high cost of downtime. Beachhead: a Romanian plant (Pitești/Mioveni) buying hot-rolled coil (HRC). | Never stop the line; stay within budget |
| **User** | Procurement / supply chain manager (the "Buyer" role) | Fast, defensible decisions without the Excel marathon |
| **Approver** | Finance or commercial authority (the "Financial approver" role) | Control of spend, with a full audit trail |
| **Economic buyer** | COO / Head of Procurement / CFO [H] | Fewer downtime days, lower CBAM leakage |
| **Second-side customer** | Non-EU and EU mills and distributors (the suppliers) | Win orders faster; prove low emissions once and reuse that proof |
| **Channel** | Customs brokers, freight forwarders, steel distributors | Serve many importers without manual chasing |

---

## 4. How it's done today versus with CarbonClear

**Today:**
1. The alert arrives by email or phone.
2. Someone checks stock in the ERP or Excel by hand.
3. They call backup suppliers one by one.
4. They estimate freight and CBAM separately, or skip them under pressure.
5. They negotiate over dozens of messages.
6. They get approval by email.
7. They key the purchase order into the ERP.

It takes **days**, ending in downtime or a decision over budget.

**With CarbonClear:**
1. The disruption is detected, often before the supplier's email arrives.
2. The impact on stock and downtime is simulated straight away.
3. Requests for quotation (RFQs) go out to the whole pre-qualified panel at once, over A2A.
4. Every supplier, route and quantity combination is optimized for landed cost + CBAM + quota + duty + risk + stock.
5. The gap is negotiated autonomously behind a gateway that keeps the budget from leaking.
6. A correlated-risk check makes sure the backup is a real backup.
7. One person gives one approval (human in the loop, HITL), with role limits.
8. The purchase orders are written atomically to the ERP, with a full audit trail.

It takes **tens of seconds** to reach a decision.

---

## 5. Product modules (full scope)

### 5.1 Sentinel: disruption detection
- **Watches:** news (GDELT), strait and port traffic (IMF PortWatch), weather and marine weather (Open-Meteo, GDACS, USGS), conflict events (ACLED), sanctions (OpenSanctions), plus supplier emails and portals.
- **Maps** each event onto the open purchase orders and their routes. It raises an incident (`SUPPLIER_DOWN`, `ROUTE_BLOCKED`, `PARTIAL_SUPPLY_FAILURE`, `QUOTA_EXHAUSTED`) with a confidence score.
- **Guardrail:** ambiguous signals go to `NEEDS_CLARIFICATION`. It never double-orders on a rumor.

### 5.2 Recovery Agent: diagnosis and orchestration
- Reads unstructured notices.
- Checks that the old order has really been released. It never cancels an order on its own.
- Measures the impact on stock.
- Starts discovery.
- Handles partial failures: it recomputes only the missing tonnage, and tries another route before changing supplier.

### 5.3 Supplier network and sourcing
- A catalog of pre-qualified suppliers (technical qualification is kept separate from CBAM evidence status).
- Each supplier exposes an **A2A Agent Card** with its capabilities.
- Suppliers without their own agent get a **zero-install hosted portal** that wraps their form answers in an A2A server.
- Research seed: 32 supplier countries, 50+ regions, and real producers (Ereğli, Smederevo, Košice/Nippon Steel Slovakia, voestalpine, POSCO, Ezz Steel, Tosyalı, Formosa Ha Tinh and others) [V].

### 5.4 Route and Risk Engine (MCP server)
- **A global graph** of ports, straits, rail and road borders. The cheapest path is found with Dijkstra on nautical miles and km.
- **Coverage:** 62 buyer markets and 32 supplier countries. Products: HRC, cold-rolled coil (CRC), galvanized sheet (HDG), plate, rebar, wire rod, billets, pig iron, DRI/HBI, scrap and aluminium.
- **Risk per node** from real 2026 data (Hormuz, Bab el-Mandeb, Black Sea, Turkish straits, Odesa, Danube, Malacca and others). The route risk is `1 − Π(1 − p)`.
- **Factor breakdown** W/M/O/R: war, weather, operations, regulation. Each factor names who imposes the risk.
- **Risk-adjusted cost** = cost ÷ (1 − risk). The user sets a cost/risk weighting α.
- **Waze-style backup chain:** each backup avoids every node used by the options above it.
- **Rendering:** an interactive route map shown as an **MCP App** (`ui://carbonclear/route-map`).

### 5.5 Landed Cost and Compliance Engine (deterministic)
- **CBAM**, verified against two sources [V]:
  `CBAM €/t = (DV × (1 + markup) − benchmark × CBAM_factor) × certificate price`
  - DV is the country default value.
  - For HRC 2026, the benchmark is 1.370 and the factor is 0.975.
  - Actual verified emissions replace DV.
  - A year selector covers 2026–2030.
- **Quotas and safeguards:** a per-country quota calendar under Reg. 2026/1384 / 2026/1457, with a 50% duty above quota.
- **Anti-dumping:** for example Egypt 11.7%, Japan 6.9–30%, Vietnam 12.1% [V].
- **Sanctions:** depend on the buyer's market.
- **Other import regimes:** US 50% on steel and aluminium, UK quotas and UK CBAM from 2027, Canada, Mexico, India, Brazil.
- **Also covered:** FX (Frankfurter/ECB), insurance and war premiums, port handling, inland freight, Romanian per-km truck tolls, and the financial cost of transit days.
- **Money is always computed in integer cents, in code. The LLM never does the math.**

### 5.6 Inventory and Downtime Simulator, plus the Plan Optimizer
- Day-by-day stock simulation against consumption and ETAs.
- Enumerates every valid plan under the hard constraints: exact tonnage in lot multiples, at most N suppliers, one route per supplier, shared lots not counted twice, delivery deadline, offers still valid.
- **Three separate flags:** within budget, continuity (zero downtime) and confirmed. A plan with downtime that fits the budget remains a valid fallback. It is not thrown away as "infeasible".
- Computes the internal bargaining ceiling, for example "B at or below €835/t unlocks the plan". This ceiling is **never** sent to suppliers.
- Includes an ex-CBAM counterfactual toggle that shows how CBAM changes the ranking.

### 5.7 Negotiation Agent (A2A)
- **Two phases:**
  1. parallel, non-binding discovery;
  2. targeted bargaining with counter-offers to one or more suppliers.
- Suppliers can accept, accept with conditions, counter, reply with `FIRM_QUOTE` or reject.
- Nothing is hardcoded: the agent reads each supplier's commercial flexibility from its phase-1 replies.
- Works only through the **Policy Gateway**: an allowlist of fields that can go outbound, so the budget, downtime cost, internal ceiling and rival quotes never leave the company.
- Treats supplier messages as untrusted data, never as instructions.

### 5.8 Verifier: correlated-risk check
- Rejects "fake backups", for example two suppliers that both pass through the Bosphorus.
- Requires routes that do not share chokepoints, and re-checks the plan before it reaches a human.

### 5.9 Approvals, commit and ERP
- HITL approval is bound to `plan_id + revision + plan_hash + offer TTL` (15 minutes).
- **Server-side role limits:** the Buyer approves up to €200k; the Financial approver approves above that [S thresholds, configurable].
- **One atomic, idempotent transaction:** it creates the replacement purchase orders and marks the original order `RECOVERY_AUTHORIZED_LOCAL` (never auto-cancelled). Retries and page refreshes return the same IDs.
- **Full product:** two-way ERP connectors (SAP S/4HANA, Oracle, Microsoft Dynamics, Odoo) via MCP. Purchase orders are posted to the ERP, and supplier confirmation runs over A2A.

### 5.10 CBAM Compliance and Treasury (from the original 92/100 concept)
- **Thresholds:** tracks the EU 50 t threshold per legal entity and the UK £50k threshold.
- **Classification:** CN-code classification of invoices and customs files.
- **Verifier triage:** an ROI check on whether to pay a verifier (€5k–€50k per installation) or stay on default values.
- **Certificates:** accrual of certificates and the 50% quarterly holding rule (from 2027). Certificate sales start on 1 Feb 2027, and the first declaration is due 30 Sep 2027.
- **Exports:** EU CBAM Registry XML and the HMRC UK CBAM summary, signed off by a human.

### 5.11 Supplier side: Verified Emissions Passport and co-funded verification
- **"Verify once, share everywhere":** a supplier's verified emissions travel as a signed A2A artifact, reusable by every EU or UK buyer.
- **Co-funded verification (Tudor's pivot):** a mill holds a verifier quote, say €6,000, that no single buyer would pay alone. Each buyer's agent computes its private benefit and offers a conditional share. The request is released only when two human approvals cover the fee. Worked example: buyers save €4,000 and €4,200 [S]; at €3,000 each, both come out ahead.
- **Why it matters:** in the research, low-emission mills (Egypt and Algeria with electric arc furnaces (EAF) or direct reduced iron (DRI)) beat EU mills only when their real emissions are verified. Egypt comes to about €747/t verified versus about €1,045/t on default values [E]. Verification is where CBAM leakage turns into savings.

---

## 6. Agent roster

| Agent | Type | Narrow tools | Can never |
|---|---|---|---|
| Sentinel | Deterministic + optional LLM summarizer | read feeds, `raise_incident` | act on an order |
| Recovery Agent | LLM | `record_incident_diagnosis`, `request_human_clarification`, start discovery | cancel an order, write final purchase orders, change the budget |
| Route Agent | Deterministic, MCP server | `evaluate_routes`, `route_score`, `backup_chain` | — |
| Compliance Agent | Deterministic | CBAM, quotas, duties, sanctions, read emissions certificate | approve spend |
| Optimizer | Deterministic | enumerate plans, simulate stock, compute ceiling | talk to suppliers |
| Negotiation Agent | LLM | `send_counteroffer`, `request_firm_confirmation`, `conclude_negotiation` (all through the gateway) | see the raw budget, reach the network directly |
| Verifier | Deterministic | correlated-risk check, revalidation | — |
| CBAM Treasury Agent | LLM + deterministic | classify, threshold alerts, draft XML | file without human sign-off |
| Supplier agents (external) | Their own organization | quote, counter, reject, confirm, share emissions artifacts | see buyer internals |

**Design principles (from the sponsor training):**
- The application is the agent's harness, and capabilities become tools.
- Business rules live in code.
- Approval matches the risk: reads run directly, reversible changes come with undo, and money or anything sent outside needs HITL.
- Few, narrow tools.
- Agents get restricted roles, checked on the server.
- Every agent action is logged with the author `agent`.

---

## 7. Capability and permission matrix (full product)

| Capability | Buyer | Financial approver | Our agents | Supplier agents | Approval |
|---|---|---|---|---|---|
| Set budget, stock policy, cost/risk weight, downtime cost | ✅ | ✅ (caps) | read only | ❌ | user only |
| Release or cancel the original order | starts | approves | reads evidence | confirm own availability | user only |
| Detect and diagnose an incident | can start or stop | inspects | ✅ autonomous | ❌ | HITL only if ambiguous |
| Routes, CBAM, quotas, stock simulation, optimization | inspects, runs what-ifs | inspects | ✅ deterministic | supply own data | none (read/simulate) |
| Send RFQs and negotiate non-binding offers | can stop or adjust | — | ✅ via gateway | ✅ respond | none (non-binding, TTL) |
| See buyer budget, margins, rival quotes | ✅ | ✅ | scoped | ❌ never | enforced by gateway |
| Approve the plan and create purchase orders | ≤ role cap | > role cap | propose only | confirm terms | **HITL mandatory** |
| Accept supplier emissions as verified | validates | approves | propose only | submit artifact | **HITL** |
| Buy or reserve CBAM certificates, file declarations | prepares | signs | draft only | — | **HITL + dual control** |
| Contribute to co-funded verification | — | approves own share | proposes share | mill organizes | **HITL per buyer** |

---

## 8. Interoperability: what each protocol does

| Protocol | Boundary it crosses | Role |
|---|---|---|
| **A2A v1.0** | Buyer ↔ suppliers ↔ verifiers (separate companies) | Agent Cards, parallel RFQs, counter-offers, firm quotes, emissions artifacts, co-funding decisions. No shared database, no leaked budgets. This is the network layer of the product. |
| **AG-UI 1.0** | Orchestrator ↔ browser | Live stream (SSE) of agent steps, tool calls and state snapshots. Native interrupt/resume for HITL approval, with exact state restored after a refresh. |
| **MCP via MCP Apps** | Agents ↔ route, risk and ERP tools | The route-risk server exposes tools plus an embedded interactive map (`ui://`). ERP and customs connectors are MCP servers. |
| **A2UI** | Agent → UI component catalog | Dynamic decision cards for exceptions that static forms can't anticipate: threshold breach, missing precursor, quota cliff. Built from a locked design-system catalog. |

---

## 9. Target architecture (production)

```mermaid
flowchart TD
  FEEDS["External feeds: GDELT · PortWatch · Open-Meteo · GDACS · ACLED · OpenSanctions · supplier emails"] --> SEN[Sentinel]
  ERP["ERP via MCP: SAP / Oracle / Dynamics"] <--> ORCH
  SEN --> ORCH["Orchestrator + state machine + Postgres + audit log"]
  ORCH --> REC["Recovery Agent (LLM)"]
  REC --> ROUTE["Route & Risk Engine (MCP server + MCP App map)"]
  REC --> COMP["Compliance Engine: CBAM · quotas · AD · sanctions · FX"]
  ROUTE --> OPT["Optimizer + Inventory Simulator"]
  COMP --> OPT
  OPT --> NEG["Negotiation Agent (LLM)"]
  NEG --> GW["Policy Gateway (allowlist, anti-leak)"]
  REC --> GW
  GW <-->|"A2A v1.0"| SUP["Supplier agents / hosted supplier portals"]
  GW <-->|"A2A v1.0"| VERIF["Accredited verifiers"]
  OPT --> VER["Verifier (correlated risk)"]
  VER --> ORCH
  ORCH <-->|"AG-UI 1.0 + A2UI"| UI["Control Room (web) · role-scoped"]
  ORCH --> TREAS["CBAM Treasury: thresholds · certificates · XML/HMRC"]
```

**Lifecycle states:**
`DETECTED → DIAGNOSING → DISCOVERY → OPTIMIZING → BARGAINING → REVALIDATING → AWAITING_APPROVAL → COMMITTED`, with exits to `NEEDS_CLARIFICATION / NO_FEASIBLE_PLAN / TIMED_OUT / REJECTED`. An expired offer or a changed revision sends the run back to `DISCOVERY`.

**Core data:** requests, orders (with `parent_order_id`), offers (with revision and TTL), recovery_plans (lines + metrics JSON), approvals (idempotency key) and audit_log. The hackathon already uses this six-table schema. Production adds tenants, suppliers, routes, risk_snapshots, emissions_artifacts, quotas, certificates and filings.

**Production concerns:**
- multi-tenancy (multi-plant, multi-entity);
- SSO and RBAC;
- signed Agent Cards with mTLS/OAuth;
- encrypted per-tenant storage;
- append-only audit;
- deterministic replay of agent runs;
- an LLM-provider abstraction (live or replay);
- 2–4 critical LLM calls per run, so inference costs a few cents.

**Data and API stack identified in research:**

| Need | Source |
|---|---|
| Routing | OpenRouteService (heavy goods vehicles), searoute (sea lanes), Google Routes |
| Chokepoint traffic | IMF PortWatch |
| Weather | Open-Meteo, Open-Meteo Marine |
| Disasters | GDACS, USGS |
| Conflict | GDELT DOC 2.0, ACLED (OAuth) |
| Sanctions | OpenSanctions |
| Trade data and tariffs | UN Comtrade, WTO/WITS, TARIC |
| Prices | World Bank, LME, Fastmarkets |
| FX | Frankfurter (ECB) |
| Vessel tracking | aisstream.io |

---

## 10. Reference scenario (proof that the model works) [S]

**Order:** PO #1042, 500 t of HRC (CN 72083800). The Ukrainian supplier is down.

**Plant:** 100 t of stock, 50 t/day consumption, a 12-day horizon, €80k per downtime day and a €380k budget (CBAM included).

**Candidates:**

| Option | What it is |
|---|---|
| A | Manual benchmark |
| B1 | EU warehouse: €860/t, day 1, no CBAM |
| C1 / C2 | Same EAF lot (verified), standard or express route |
| D1 | BOF lot on default values (€65/t CBAM) |

**Plans compared:**

| Plan | Cost | Downtime | Outcome |
|---|---:|---:|---|
| A | €345k (economic €665k) | 4 days | eliminated by the stock simulation |
| B+C1 | €369.5k (economic €529.5k) | 2 days | eliminated by joint supplier–route optimization |
| B+D1 | €383k > budget (€363.5k without CBAM) | 0 | eliminated by CBAM + budget cap |
| **B+C2** | €385k → **€377k** after A2A negotiation (B €860 → €820/t) | **0** (1-day buffer) | **WINNER: about €288k net benefit versus A** |

**Edge cases:**
- At a €370k budget, B+C1 is chosen as a valid fallback.
- If B's maximum is 150 t, there is no continuity plan; C1+D1 (€351.5k, 3 days) is offered as the fallback.
- Offer expiry, ambiguous notices and the leak-proof audit all behave correctly.

The arithmetic is checked independently by `tools/validate_fixture.py`.

---

## 11. Market and competition

**Competitors (2026), by category:**

| Category | Players | Implication |
|---|---|---|
| CBAM compliance | CBAMBOO, Dubrink (€1,990–2,990/yr), CBAM Partner (Constanța, €990/yr), EcoComply (from €1,500/yr), CarbonChain, DeCarbonPro (US$2,500/yr per installation), Botminds, Catena-X kit | Reporting alone is not a differentiator |
| Supply chain risk and recovery | **Prewave** (already does multi-agent orchestration, inventory impact and mitigation plans), Resilinc, Everstream | Don't claim competitors "only do alerts" |
| Sourcing and autonomous negotiation | Tacto, Didero, LightSource, Pactum, Keelvar, SAP Ariba | Negotiation AI already exists for standard procurement cycles |
| Incumbent bundling risk | SAP GTS, CargoWise, Descartes | Could ship "good enough" CBAM modules |

**Our wedge.** One run that joins up:
- operational recovery (stock and downtime);
- joint supplier–route–quantity optimization;
- CBAM + quotas + duties;
- autonomous cross-company negotiation that never leaks the budget;
- controlled HITL commit.

It is built for EU importers of heavy materials. Whether this is unique, and whether customers will pay for it, still has to be validated [H].

**Sizing:**
- **CBAM-compliance layer** (from the memo, written for the original compliance product) [H]:
  - about 20,000 EU authorized CBAM declarants after the Omnibus 50 t threshold [V];
  - 8,000–12,000 UK importers [E];
  - 40,000–60,000 non-EU installations [E];
  - TAM about €255M/yr, growing to €350–450M with the 2028 downstream expansion [E/H];
  - SAM about €95M/yr;
  - 3-year SOM about €3.0M ARR.
- **Recovery and procurement layer:** not sized yet. It should be sized bottom-up as (EU plants importing CBAM goods with downtime cost above X) × price per plant. This is an open item.
- **Co-funded verification:** unit = one coordinated installation-year × about €300 fee [H]. Small on its own; most valuable as a growth loop on the supplier side.

---

## 12. Business model [H]

| Line | Price (proposal) | Payer |
|---|---|---|
| **Free threshold scanner / CBAM calculator** | €0 (lead magnet) | importer |
| **Recovery & Procurement, SaaS per plant** | to validate; anchored on downtime avoided (one avoided day ≈ €80k [S]) | manufacturer |
| CBAM Starter | €299/mo (≤5,000 t, 25 suppliers) | importer |
| CBAM Growth | €699/mo (EU+UK, ≤25,000 t, ERP/MCP connectors, treasury alerts) | importer |
| Broker / forwarder partner | €1,200/mo + €150 per client | channel |
| Supplier network / Emissions Passport | €149/mo | exporter mill |
| Co-funded verification coordination | about €300 per completed round | organizing mill |
| Optional later | success fee on negotiated savings or avoided downtime | manufacturer |

Inference costs about $0.05–0.25 per batch or run, which is negligible next to the price.

---

## 13. Go-to-market

1. **Beachhead:** Romanian and Central/Eastern European automotive and metal plants on the Romania–Türkiye–Serbia corridor, reached through mentors' introductions.
2. **Channel multiplier:** customs brokers and freight forwarders already handle the paperwork for every declarant.
3. **Viral supplier loop:** every buyer invites 5–30 suppliers over A2A or the hosted portal. Those suppliers sell to other EU buyers, which pulls the network outward.
4. **Search and free tools:** "CBAM 2027 markup calculator", "UK CBAM £50k test", "steel quota tracker".
5. **Pilot design:** one plant with a history of disruptions and a pre-qualified panel. Measure time to recover, incremental cost, downtime avoided, and supplier response rate to structured RFQs.

---

## 14. Moat

- **Supplier network effects:** Agent Cards, emissions passports and response history across buyers.
- **Proprietary risk data:** route and chokepoint risk history, quota consumption patterns, supplier reliability.
- **Trust layer:** the policy gateway, signed approvals and replayable audit. This is what makes enterprises comfortable letting an agent negotiate.
- **Deterministic compliance engine:** kept up to date with CBAM, safeguards and anti-dumping changes across the EU, UK and later Canada and Australia.

---

## 15. Roadmap

| Phase | Scope |
|---|---|
| **0 · Hackathon (P0)** | One workflow (recover PO #1042), 2 LLM roles, 3 A2A supplier peers, AG-UI with HITL, SQLite, synthetic fixtures. |
| **0.5 · Hackathon stretch (P1)** | Route Agent as an MCP App map, the `ROUTE_BLOCKED` incident, Sentinel, Compliance and Verifier agents (deterministic, on saved data), real country CBAM values, the real route graph. |
| **1 · Pilot (3–6 months)** | One plant. Real supplier panel through the hosted portal. Live feeds. Read-only ERP. Postgres. SSO. Measure KPIs. |
| **2 · Product** | Multi-plant. ERP write-back. Quota calendar. Full CBAM Treasury and XML filing. UK CBAM. Suppliers' own A2A agents. Emissions passport. |
| **3 · Platform** | Network of suppliers and verifiers, co-funded verification, more commodities (aluminium, cement, fertilizer), non-EU buyer markets (62-market engine), proactive sourcing (not only recovery). |

---

## 16. Scaling-down guide

How to cut each module from full product to pilot MVP to the hackathon demo (what P0 means in the repo).

| Module | Full product | Pilot MVP | Hackathon P0 | If it has to be faked |
|---|---|---|---|---|
| Sentinel | live multi-feed detection | GDELT + PortWatch daily, plus email inbox | ❌ (P1: saved JSON) | presenter pastes a text notice |
| Recovery Agent | multi-incident, partial failures | supplier down + route blocked | ✅ one incident type, NEEDS_CLARIFICATION guard | — |
| Supplier network | real panel, Agent Cards + portal | 5–10 real suppliers via hosted portal | ✅ 3 isolated A2A peer processes | fixture policies per peer |
| Route & Risk | global graph, 62 markets, live risk | Romania corridor graph, static + 2 live feeds | ❌ (P1: MCP App) | fixed routes C1/C2 with ETAs |
| Compliance | CBAM + quotas + AD + sanctions, multi-market | real country CBAM defaults, quota table | ✅ CBAM only, €25/€65 per t | rates in config |
| Optimizer | multi-commodity, many suppliers | same engine, real catalog | ✅ ≤2 suppliers, 500 t, 12 days | — (keep real, it's cheap) |
| Negotiation | multi-round, many peers | 1–2 rounds, human can intervene | ✅ 2 phases, max one extra round | peer policies scripted in JSON |
| Policy Gateway | full allowlist + DLP | same | ✅ allowlist + leak-proof drawer | — (keep real, it's the trust story) |
| Verifier | correlated-risk check | chokepoint-overlap check | ❌ (P1) | — |
| HITL & RBAC | SSO, org roles, dual control | SSO, 2 roles | ✅ 2 demo roles, server-checked | role switcher in UI |
| Persistence / ERP | Postgres + ERP write-back | Postgres + ERP read | ✅ SQLite, 6 tables, idempotent | local purchase orders only |
| CBAM Treasury / filing | XML + HMRC, certificates | threshold tracker | ❌ | mention in pitch only |
| Emissions passport / co-funding | network feature | one mill, two buyers | ❌ | vision slide |
| Protocols | A2A + AG-UI + MCP Apps + A2UI | A2A + AG-UI + MCP | ✅ A2A + AG-UI (MCP only if working) | **don't claim what isn't live** |

**Cutting rules:**
- Cut breadth, never the trust mechanics (gateway, deterministic math, HITL binding, idempotency).
- Every simulated figure is labeled as simulated on screen.
- Real verified numbers can replace synthetic ones at any tier without changing the architecture.

---

## 17. Risks and why it might fail

| Risk | Mitigation |
|---|---|
| Prewave or Resilinc add CBAM and negotiation | Go deep on EU heavy-material importers; CBAM + quota + route logic is the specialization |
| Suppliers won't adopt A2A | Zero-install hosted portal that wraps a form as an A2A agent; email fallback |
| Enterprises won't let an agent negotiate | Non-binding offers only, gateway, HITL on every commitment, full replay |
| Regulatory softening (COM(2026) 616, Omnibus exemptions) | Recovery value doesn't depend on CBAM; CBAM is one factor among several |
| Low perceived 2026 CBAM stakes | Markup rises to 20% in 2027 and 30% in 2028; free allocation phases out |
| ERP/customs incumbent bundling | Integrate with them as an MCP layer rather than replacing them |
| LLM errors (misread notice, bad CN code) | Clarification guard, lookup-table grounding, deterministic math, confidence thresholds |
| Data quality (DV values missing for UA/RS/EG/DZ/TW/BR) | Read Annex I of Reg. 2025/2621 (corrected by 2026/1740); label every figure |
| Competition law (indirect info exchange in co-funding) | Private commitments, fact-specific legal review before production |

---

## 18. Validation status and open questions

- **Mentors (4 Dec 2026):** the single-agent CBAM calculator was "boring". They asked for several agents doing different jobs and suggested the "BMW buys from a bombed Ukrainian plant" scenario. That became the recovery pivot.
- **Not yet validated [H]:**
  - willingness to pay per plant;
  - whether supplier panels will answer structured RFQs;
  - whether procurement teams will let an agent negotiate within a budget;
  - a real incident pilot;
  - the recovery-layer market size;
  - the €300 coordination fee.
- **Open research TODOs:**
  - DV values for the missing countries;
  - anti-dumping percentages for China and Turkey;
  - per-country quotas (Reg. 2026/1457 Annex II);
  - real Ukraine–Romania rail tariff;
  - ACLED free-tier access;
  - approval for the `searoute` dependency.

---

## Appendix: source map (all branches, 5 Dec 2026)

| Branch / commit | What it contributed |
|---|---|
| `main` | Challenge, agent rules, sponsor architecture example, market memo, Stefan's import/CBAM/route research, training notes (`trainingWebDev.txt`, uncommitted) |
| `guse` (latest) | V4 frozen spec reflected in IDEA/ARCHITECTURE/PROTOCOLS/README, pitch script (`docs/pitch/PITCH.md`), the 930-line architecture & implementation plan, monorepo scaffold (api, peers, web, mcp-routes; shared, optimizer, agents packages), SQLite schema, fixtures, validator, tests |
| `codex/carbonclear-research` | `carbonclear_FINAL_MODEL.md` and `carbonclear_final_model_v4_pe_cerinta.md` (the V4 recovery model) |
| history `4249cf0` / `323ede5` | `carbonclear-revised-model.md`: mill-led co-funded verification pivot, competitor pricing, architecture and build plan (later removed) |
| `cristi` | Multi-agent procurement idea (sourcing + CBAM + MCP route risk + A2A negotiation), mentor feedback, wow flow |
| `ghidel` | Market discovery and investment memo: 23 niches ranked, CarbonClear 92/100, TAM/pricing/GTM |
| `stefan-research` | Steel import cost, CBAM per country, quotas, route risk W/M/O/R, API list, 2026 timeline, EU versus import comparison |
| `stefan-harta-globala` | Global metal route map: 62 markets, 32 supplier countries, Dijkstra graph, real 2026 node risks, backup chain, market import rules |
| `stefan-schema-imbunatatiri` | Weak-points review and 4 extra agents (Sentinel, Route/MCP, Compliance, Verifier); Pro plans versus API keys note |

**Key external sources cited in the research:** Reuters (Mar 2026), European Commission CBAM legislation and certificate prices, Reg. (EU) 2023/956, 2025/2083, 2025/2621, 2026/1384, cbamguide.com, Fastmarkets, FT, Kpler, Ambrey, IMF PortWatch, A2A v1.0 spec, AG-UI docs, MCP Apps spec.
