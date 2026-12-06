# Continuum — Pitch & Live Technical Demonstration Script

- **Tagline:** *Continuum — Recover Fast. Stay Compliant. Keep Control.*
- **Target viewport:** `1280×720` projector
- **Format:**
- **Part 1:** 5-Minute Business Pitch + 2-Minute Business Q&A
- **Part 2:** 3-Minute Live Technical Demonstration + 2-Minute Technical Q&A
- **Part 3:** Live Q&A Proof Switches & Commercial/Technical Q&A Preparation

> **Honesty & transparency rule:** All commercial prices, capacities, ETAs, CBAM rates (`€0` / `€25` / `€65` per tonne), downtime costs (`€80,000/day`), supplier histories, and regulatory replay events are explicitly labeled **synthetic demonstration scenarios**. Do not claim paying customers, pilots, legal certification, ERP write-back, or MCP integration in the primary workflow.

---

## Part 1 — 5-Minute Business Pitch (+ 2-Minute Business Q&A)

### Timed Structure (`0:00–5:00`)

| Section | Time | Core Narrative & Talking Points |
|---|---|---|
| **1. Hook & Problem** | `0:00–0:50` (50s) | *"Your steel supplier just shut down. Your factory has 48 hours of stock left. Every stopped day costs tens of thousands of euros — €80,000/day in our reference scenario [synthetic]. What happens next?"*<br>European Tier-1/Tier-2 manufacturers importing hot-rolled steel coil (`CN 72083800`) face two simultaneous 2026 shocks: severe supply volatility (Ukraine's nominal steel capacity dropped **−81%** vs. 2013, from 42.5 to 8 Mt/yr — Reuters, Mar 2026) and definitive **EU CBAM** (effective Jan 1, 2026) alongside EU steel provenance/sanctions rules. Conventional recovery via email, phone, and Excel takes days, skips CBAM/compliance under pressure, and risks costly production outages. |
| **2. The Agent-Native Shift** | `0:50–1:45` (55s) | **Continuum** is not a chatbot bolted onto a spreadsheet. It is an agent-native procurement and recovery control room handling both **disruption recovery (`RECOVERY`)** and **day-to-day initial procurement (`SOURCING`)** on one shared workflow engine.<br>Instead of manual chasing, bounded AI agents interpret unstructured notices, query pre-qualified backup suppliers in parallel over **A2A v1.0**, request missing lot-level compliance evidence, optimize 1- and 2-supplier combinations deterministically (stock + route + CBAM + budget), negotiate non-binding counteroffers behind an anti-leak **Policy Gateway**, and deliver up to **3 pre-confirmed executable alternatives** (`Recommended`, `Trusted alternative`, `Lowest purchase cost`) over **AG-UI 1.0** for server-verified human approval. |
| **3. Illustrative Scenario Impact (Synthetic)** | `1:45–2:45` (60s) | Walk through the synthetic `PO-1042` (`500 t`, `100 t` stock, `€380k` budget) numbers:<br>• **Manual benchmark A:** `€345k` purchase price, but **4 days of downtime** (`€320k`) → **`€665k` economic cost**.<br>• **B1+C1:** `€369.5k`, but slow route causes **2 days of downtime** (`€529.5k` economic).<br>• **B1+D1:** looks `€6k` cheaper *before* CBAM, but hits **`€383k > €380k`** once default-value CBAM is included — a live **CBAM rank flip**.<br>• **B1+C2 (Winner):** starts at `€385k` over budget; autonomous A2A negotiation lowers Peer B from `€860 → €820/t` (**`-€8,000`**), landing at **`€377,000`** with **0 days of downtime** and an illustrative **`+€288,000` net economic benefit vs. A** (all synthetic scenario figures).<br>Add compliance scenarios: missing lot evidence on a favorite supplier (`demo_recovery_compliance`) is fetched autonomously over A2A to unlock a **Trusted alternative**, while a cheaper lot with restricted `RU` steel input (`demo_restricted_origin`, `€354.5k`) is deterministically **`BLOCKED`** even if favorited. |
| **4. Differentiation & Defensibility** | `2:45–3:45` (60s) | We acknowledge 2026 incumbents honestly: **Dubrink/CBAMBOO** do CBAM reporting; **Prewave** already offers multi-agent risk monitoring and mitigation; **Pactum/Tacto** offer AI negotiation.<br>Continuum's wedge is joining **five steps in one auditable execution**: (1) operational stock/downtime simulation, (2) joint supplier–route–CBAM optimization in integer cents, (3) deterministic provenance screening with autonomous A2A evidence requests, (4) leak-proof cross-company negotiation (raw budget, downtime, and rival quotes never leave the buyer), and (5) multi-alternative HITL authorization with transactional idempotency. |
| **5. Target Market, Business Model & Honest Validation Status** | `3:45–5:00` (75s) | **Target customer [hypothesis]:** EU industrial manufacturers (Tier-1/Tier-2 automotive, metalworking) importing steel with high downtime costs and pre-qualified backup panels.<br>**Monetization hypothesis:** Per-plant SaaS subscription (anchored on avoided downtime rather than reporting alone) + zero-install supplier web/email adapter wrapping real suppliers over A2A to remove adoption friction.<br>**Retention beyond crises:** The same engine runs routine **New Procurement (`SOURCING`)** via a 3-step wizard and tracks supplier profiles/preferences between disruptions.<br>**Honest status:** No paying customers or pilots yet; next step is a single-plant pilot measuring time-to-plan and avoided outage cost, alongside migrating our `UNVERIFIED_DEV_STUB` compliance catalog to lawyer-reviewed primary-source rules.<br>Close: *"Continuum — Recover Fast. Stay Compliant. Keep Control."* |

### 2-Minute Business Q&A Focus (`5:00–7:00`)
- Be ready for: willingness to pay & pilot design, supplier A2A adoption (hosted portal/email adapter), Prewave/SAP Ariba competition, routine usage between crises (`SOURCING` workspace), and why synthetic figures are labeled transparently. (Full concise answers in [research/bible/QA_JURY.md](../../research/bible/QA_JURY.md).)

---

## Part 2 — 3-Minute Technical Demonstration (+ 2-Minute Technical Q&A)

### Live Choreography (`0:00–3:00`, `1280×720`)

| Segment | Time | Screen Action & Technical Narration |
|---|---|---|
| **1. Control Room & Autonomous Trigger** | `0:00–0:25` (25s) | Show **Continuum Control Room**: active `PO-1042` (`500 t CN 72083800`, `100 t` stock, `€380k` budget), live Peer B/C/D health dots, and `LIVE LLM` / `REPLAY MODE` + `SYNTHETIC DEMO DATA` badges. Click **`Trigger Autonomous Recovery`** immediately so live execution streams while narrating. |
| **2. Live AG-UI Stream & Bounded Agent Execution** | `0:25–1:00` (35s) | Point to the paced **Agent activity** panel (streaming over **AG-UI 1.0 SSE** from `POST /ag-ui/run`):<br>• `RecoveryAgent` parses the notice via Gemini function calling (or deterministic `REPLAY`), verifies release proof, and marks `PO-1042` `AT_RISK` (never cancels it).<br>• `PolicyGateway` dispatches parallel **A2A v1.0** (`@a2a-js/sdk`) RFQs to 3 independent deterministic peer processes (`:4101–:4103`).<br>• Deterministic integer-cent optimizer flags zero affordable continuity plans (`B1+C2 = €385k > €380k`).<br>• `NegotiationAgent` bargains conditionally through `PolicyGateway` (`C`/`D` return `FIRM_QUOTE`; `B` accepts `€820/t` on full `200 t` lot, saving **`-€8,000`**) and confirms the winning plan. |
| **3. Plan Table, CBAM Flip, Inventory & Ask Continuum** | `1:00–1:40` (40s) | Walk the **Evaluated Plans** table + **Inventory continuity** SVG chart:<br>• `A` (`4d` outage, `€665k`), `B1+C1` (`2d` outage, `€529.5k`), `B1+D1` (`€383k > €380k` — click **`Ex-CBAM Counterfactual`** to reveal the `€6,000` CBAM rank flip), **`B1+C2`** winner (`€377,000`, `0d` outage, `1d` buffer).<br>• Optionally flash **Ask Continuum** (strictly read-only, 0 tools, clickable citations) or the **Offer/Plan Detail Drawer**. |
| **4. Server-Enforced RBAC, HITL Commit & `F5` Persistence** | `1:40–2:20` (40s) | Switch acting role to **`Achizitor`** (`≤ €200k`) → click Approve → show server rejection (`ROLE_LIMIT_EXCEEDED`).<br>Switch to **`Aprobator financiar`** → click **`Approve & Create Local POs`** → AG-UI `resume` runs one atomic SQLite `BEGIN IMMEDIATE` transaction (verifying `idempotencyKey`, revision, `planHash`, 15-min TTL, 10-term live offer bindings, and cross-run quantity triggers) → **2 local POs created** (`CREATED_LOCAL`), `PO-1042` → `RECOVERY_AUTHORIZED_LOCAL`.<br>Press **`F5` refresh** to prove full SQLite state restoration without re-running or duplicating POs. |
| **5. Compliance / Multi-Alternative & New Procurement Preview** | `2:20–3:00` (40s) | Open **`Q&A controls`** (or switch scenario to **`Compliance & Trusted Demo`**) to highlight:<br>• Deterministic compliance screening across 5 provenance dimensions + autonomous `ComplianceAgent` A2A evidence retrieval unlocking **up to 3 executable alternatives** (`Recommended`, `Lowest purchase cost`, `Trusted alternative`), deterministic favorites re-ranking (`0` LLM / `0` A2A), and read-only **Check EUR-Lex RSS** (`0` auto-rules created) + **Simulated Regulatory Replay**.<br>• Briefly click the **`New Procurement`** tab to show the 3-step `SOURCING` wizard running on an isolated thread.<br>• State protocol boundary clearly: **A2A v1.0** + **AG-UI 1.0** are functionally integrated; `apps/mcp-routes` (`:4200`) is standalone and not wired into the core flow. |

### 2-Minute Technical Q&A Focus (`3:00–5:00`)
- Be ready to prove live with the Q&A controls below: anti-leak JSON payloads, `Budget €370k` fallback, `Peer B max 150 t` fallback, `Simulate Quote Expiry`, `Ambiguous Rumor` (`NEEDS_CLARIFICATION`), `demo_restricted_origin` (`BLOCKED` even when favorited), and honest boundaries (`UNVERIFIED_DEV_STUB` catalog, demo RBAC roles without auth, local SQLite POs only, 2-supplier optimizer cap).

---

## Part 3 — Live Q&A Proof Switches & Preparation

### Built-In Q&A Controls (`Q&A controls` popover + Incident presets)
1. **`Budget €370k`:** Re-run proves the optimizer does not crash or emit false `NO_FEASIBLE_PLAN` — cleanly selects **`B1+C1`** (`€369,500`, `2d` outage, `€529,500` economic, still `€135,500` better than `A`).
2. **`Peer B max 150 t`:** Proves 1–2 supplier & exact-tonnage enforcement — reports zero continuity plans and surfaces **`C1+D1_300_200`** (`€351,500`, `3d` outage) as fallback.
3. **`Simulate Quote Expiry`:** Writes a real past ISO-8601 timestamp into SQLite and traverses the exact same single-clock 15-minute TTL path as natural expiry.
4. **`Inspect A2A payloads & persisted activity` (`AuditDrawer`):** Shows exact outbound A2A JSON sent to Peers B/C/D with `LEAK CHECK PASSED` — zero budget (`€380k`), downtime (`€80k/day`), internal ceiling (`€835/t`), or rival quotes.
5. **`Ambiguous Rumor` preset:** `RecoveryAgent` halts in `NEEDS_CLARIFICATION` with **0 A2A calls** — never double-orders on an unverified rumor.
6. **`Restricted-Origin Demo` (`demo_restricted_origin`):** Peer D is cheapest (`€610/t`, `B1+D1 = €354,500`) and favorited, yet deterministically **`BLOCKED`** on `RU` melt-and-pour / steel input origin.
7. **`Replay Regulatory Update (Simulated)` & `Check EUR-Lex RSS`:** Demonstrates simulated mid-flight revision invalidation (`rev 1 → 2`, targeted A2A supplemental evidence) vs. live read-only EUR-Lex RSS monitoring (`0` executable rules auto-created).

### Quick Reference — What to State Accurately if Asked
- **Protocols:** Two functionally integrated protocols — **A2A v1.0** (`PolicyGateway` ↔ 3 isolated deterministic peers) and **AG-UI 1.0** (SSE streaming + `interrupt`/`resume`). Internal agents are coordinated by the central orchestrator, not A2A. `apps/mcp-routes` is standalone and not wired into `api`/`web`; A2UI is not implemented.
- **Compliance catalog:** Active `fixtures/compliance/rules_catalog.json` is currently `UNVERIFIED_DEV_STUB` (6 stub rules); verified primary-source research rules in `research/compliance/rules_catalog.verified.json` are not yet integrated into the runtime engine. `PASS` is never presented as legal certification.
- **RBAC & POs:** Role thresholds are enforced server-side (`apps/api/src/orchestrator/rbac.ts`), but roles are demo request fields without enterprise authentication; approved POs are local SQLite records (`CREATED_LOCAL`), not external ERP transmissions.
- **LLM vs. Code:** Gemini (`gemini-3.5-flash-lite` in `LIVE`, or explicit `REPLAY MODE`) handles unstructured text interpretation, evidence-request planning, negotiation strategy, and read-only Q&A; all arithmetic, CBAM, stock simulation, compliance verdicts, privacy filtering, and DB commits are deterministic code.
