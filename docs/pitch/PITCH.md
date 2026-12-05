# CarbonClear — Pitch & 180-Second Live Demo Script

**Pitch:** *CarbonClear keeps factories running — within budget, including the cost of carbon.*  
**Owner:** Codex Plus (`codex`) — Business Intelligence & Pitch Lead  
**Target viewport:** `1280×720` projector · **Hard cap:** `180 seconds` (3 minutes)

---

## 6-Slide Timed Choreography

| Slide | Time | Spoken Script & Screen Action |
|---|---|---|
| **Slide 1 — Hook** | `0:00–0:15` (15s) | *"Your steel supplier just shut down. Your factory has 48 hours before production stops. What happens next?"* Show CarbonClear Control Room: active `PO #1042` (`500 t CN 72083800`), `100 t` stock (`2 days`), `€380k` commercial budget cap. |
| **Slide 2 — Why Now** | `0:15–0:35` (20s) | Two 2026 shocks hit European manufacturers at once: Ukraine's nominal steel capacity dropped **−81%** vs 2013 (`42.5 → 8 Mt/yr`, Reuters Mar 2026) AND definitive **EU CBAM** took effect Jan 1, 2026. Manual Excel/phone recovery takes days. **Action:** click **`Trigger Autonomous Recovery`** right here so live LLM + A2A discovery runs during Slide 3 (zero dead air). |
| **Slide 3 — From Alert to Action** | *(voiceover over live stream)* `0:35–0:55` | Narrate over live **AG-UI** stream: `RecoveryAgent` parses the notice and verifies `PO #1042` release proof → parallel **A2A v1.0** RFQs hit 3 isolated supplier servers (`Peer B`, `Peer C`, `Peer D`) → optimizer flags `NO_CONTINUITY_PLAN_WITHIN_BUDGET` (`B+C2 = €385k > €380k`) → `NegotiationAgent` bargains autonomously under `PolicyGateway` (`B` drops `€860 → €820/t`, saving **`-€8,000`**). |
| **Slide 4 — LIVE DEMO (Table + Timeline + HITL)** | `0:55–2:35` (100s) | Walk the single Unified Plan Table:<br>• **A** (manual benchmark): eliminated by **4 days downtime** (`€665,000` economic).<br>• **B+C1**: eliminated by **slow route / 2 days downtime** (`€529,500`).<br>• **B+D1**: eliminated by **CBAM + €380k cap** (`€383,000 > €380k`); flash **`Ex-CBAM Counterfactual`** toggle showing D looked `€6,000` cheaper without CBAM before flipping.<br>• **B+C2**: **WINNER** — **`€377,000`**, **0 days downtime**, 1-day buffer, **`+€288,000` net estimated benefit vs A**.<br>Show **RBAC** (`Achizitor` blocked `> €200k`) → switch to `Aprobator financiar` → click **Approve & Authorize Local POs** → show 2 created local PO IDs + `PO #1042` preserved → hit **`F5` refresh** to prove SQLite persistence & idempotency. |
| **Slide 5 — Business Impact** | `2:35–2:50` (15s) | Illustrative scenario impact: **`4 → 0` downtime days**, commercial budget respected, **`€288,000` net estimated economic benefit** (already includes `-€8,000` A2A negotiation savings). Clearly labeled synthetic demo data. |
| **Slide 6 — Business Model & Protocol Close** | `2:50–3:00` (10s) | Target customer: EU industrial manufacturers dependent on imported steel. Model: SaaS per plant + supplier adapter (`A2A-native` or lightweight portal). Protocols live today: **A2A v1.0** (cross-company privacy boundary) + **AG-UI 1.0** (streaming + HITL interrupt/resume). *(Mention MCP Apps ONLY if implemented & verified before code freeze.)* Closing line: *"CarbonClear keeps factories running — within budget, including the cost of carbon."* |

---

## Q&A Live Proof Switches (`Q&A Controls ▾`)

1. **Budget Cut to `€370,000`:** Re-run proves system does **not** crash or falsely emit `NO_FEASIBLE_PLAN` — automatically selects **`B+C1`** (`€369,500`, 2 days downtime, `€529,500` economic — still `€135,500` better than `A`).
2. **`B max = 150 t`:** Proves optimizer enforces `≤ 2` suppliers & `500 t` exact — cleanly reports zero continuity plans and surfaces `C1+D1` (`€351,500`, 3 days downtime) as fallback.
3. **`Simulate Quote Expiry`:** Single 15-min TTL path invalidates pending approval and forces fresh re-discovery.
4. **`Audit / Leak Proof Drawer`:** Shows exact outbound A2A JSON sent to Peers B/C/D — zero occurrences of `€380,000` budget, `€80,000/day` downtime, `€835/t` internal ceiling, or rival quotes.
5. **Ambiguous Notice Preset:** Shows `RecoveryAgent` entering `NEEDS_CLARIFICATION` with zero A2A calls — never double-orders on a rumor.
