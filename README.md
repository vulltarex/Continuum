# CarbonClear — Autonomous Supply Chain Recovery & Carbon-Aware Procurement

> **Keep factories running — within budget, including the cost of carbon.**

Aplicație web agent-native dezvoltată pentru **PoliHack v.20: WebDev with AI** ([docs/CHALLENGE.md](docs/CHALLENGE.md)).

### Documente sursă de adevăr
- **Specificația înghețată (V4):** [research/carbonclear_final_model_v4_pe_cerinta.md](research/carbonclear_final_model_v4_pe_cerinta.md)
- **Idee, Purpose & Capability Mapping:** [docs/IDEA.md](docs/IDEA.md)
- **Arhitectura sistemului:** [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md)
- **Plan de arhitectură & orchestrare paralelă:** [docs/ARCHITECTURE_AND_IMPLEMENTATION_PLAN.md](docs/ARCHITECTURE_AND_IMPLEMENTATION_PLAN.md)
- **Protocoale (A2A v1.0 & AG-UI 1.0):** [docs/PROTOCOLS.md](docs/PROTOCOLS.md)
- **Decizii echipă (append-only):** [docs/DECISIONS.md](docs/DECISIONS.md)
- **Pitch & Live Demo (180s):** [docs/pitch/PITCH.md](docs/pitch/PITCH.md)

---

## 1. Purpose

### Problema
O fabrică europeană care importă oțel laminat la cald (`CN 72083800`) este lovită simultan de două presiuni în 2026:
1. **Perturbări industriale severe:** capacitatea siderurgică nominală a Ucrainei a scăzut cu **−81%** față de 2013 (42,5 → 8 Mt/an, Reuters, martie 2026). Când un furnizor pică, fabrica are adesea sub 48 de ore de stoc, iar fiecare zi de downtime costă zeci de mii de euro (`€80.000/zi` în scenariul de referință).
2. **Costul real al carbonului (CBAM):** din 1 ianuarie 2026, regimul definitiv CBAM penalizează importurile fără emisii verificate, putând face ca un furnizor cu preț de bază mai mic să depășească bugetul total la vamă.

### Cum se rezolvă convențional
Managerul de achiziții primește alerta pe e-mail/telefon, verifică stocul în ERP/Excel, sună manual furnizorii de rezervă, estimează separat transportul și taxa CBAM și negociază prin zeci de mesaje sub presiunea opririi liniei. Procesul durează zile, ducând la opriri de producție sau decizii suboptimale.

### Cum se rezolvă cu CarbonClear (Agent-Native)
La primirea unei notificări text pe comanda activă (`PO #1042`, `500 t`), sistemul evaluează impactul asupra stocului, declanșează în paralel cereri de ofertă neangajante prin **A2A v1.0** către 3 furnizori independenți (`Peer B`, `Peer C`, `Peer D`), rulează **screening determinist de conformitate CN 72083800** (cu solicitare autonomă de dovezi lipsă prin `ComplianceAgent` peste A2A — păstrând eligibilitatea legală 100% deterministă în cod), optimizează combinațiile **furnizor–rută–cantitate–CBAM–stoc**, negociază autonom contraoferte sub un **Policy Gateway** anti-leak, pre-confirmă până la 3 alternative executabile (`Recommended`, `Trusted Alternative`, `Lowest Purchase Cost`) și transmite prin **AG-UI 1.0** setul de decizie spre selecție și aprobare umană (HITL), declanșând tranzacțional crearea PO-urilor locale ale candidatului selectat în SQLite.

---

## 2. Capability Mapping (Roluri, Permisiuni și HITL)

| Capabilitate | Cine o poate exercita | Achizitor (User) | Aprobator financiar (User) | Recovery Agent (LLM) | Negotiation Agent (LLM) | Supplier Peers B/C/D (A2A) | Limite & permisiuni |
|---|---|---|---|---|---|---|---|
| Definire buget maxim (`€380k`), stoc, consum și politică | **Doar User** | Editare (în limitele rolului) | Editare / aprobare plafon | Doar citire | Fără acces la plafonul brut | Fără acces | Agenții nu pot modifica pragurile financiare |
| Confirmare eliberare / anulare PO inițial (`#1042`) | **Doar User** | Inițiază / încarcă dovada | Aprobă | Citește dovada | Fără acces | Confirmă doar disponibilitatea proprie | Agentul nu anulează niciodată un PO autonom |
| Interpretare incident & declanșare recuperare | **Amândoi (User + Agent)** | Injectează alertă / poate opri rularea | Inspectează | Diagnostichează autonom alerta text | Fără acces direct | Fără acces | Alertă ambiguă → `NEEDS_CLARIFICATION` |
| Evaluare rute, calcul CBAM, simulare stoc & optimizare | **Amândoi (User + Agent)** | Inspectează / testează scenarii | Inspectează | Invocă tool-urile deterministe | Primește shortlist-ul intern | Furnizează propriile oferte & rute | Calcule 100% deterministe (cenți întregi); datele private rămân interne |
| Trimitere RFQ & negociere oferte neangajante (A2A) | **Amândoi (Agent execută, User controlează)** | Poate opri sau ajusta constrângerile | — | Declanșează Discovery paralel | Negociază contraoferte sub Policy Gateway | Răspund / contra-ofertează / refuză | Gateway strict: bugetul (`€380k`), downtime-ul (`€80k/zi`) și ofertele rivale nu ies în A2A |
| Aprobare plan final & autorizare achiziție | **Doar User (HITL)** | Aprobă `≤ €200k` | Aprobă `> €200k` | Doar propune | Fără acces | Confirmă termenii proprii | Legată strict de `plan_id + revision + plan_hash + TTL 15 min` |
| Creare / actualizare PO-uri locale & audit în SQLite (CRUD) | **Agent / Backend (condiționat de User)** | Declanșează prin aprobare | Declanșează prin aprobare | Marchează `AT_RISK` | Persistă oferte | Fără acces | Scriere tranzacțională și idempotentă **exclusiv** după aprobarea HITL |

---

## 3. Agent Execution, Arhitectură & Interoperabilitate

```mermaid
flowchart TD
  E["Notificare text incident (PO #1042)"] --> O["Orchestrator + SQLite (6 tabele)"]
  O --> R["Recovery Agent (LLM · 2 tool-uri)"]
  R --> OPT["CBAM + Inventory + Plan Optimizer (determinist)"]
  R --> G["Policy Gateway (Allowlist + Anti-Leak)"]
  G <-->|"A2A v1.0 · Faza 1: Discovery paralel"| P["3 Procese Supplier Peers (B / C / D)"]
  G --> OPT
  OPT --> N["Negotiation Agent (LLM · 3 tool-uri)"]
  N --> G
  G <-->|"A2A v1.0 · Faza 2: Targeted Bargaining"| P
  G --> V["Reoptimizare & Validare (oferte confirmate)"]
  V --> O
  O <-->|"AG-UI 1.0 SSE · Interrupt / Resume HITL"| U["Control Room UI (1280×720)"]
```

- **A2A v1.0 (`@a2a-js/sdk`):** graniță reală cross-organization între cumpărător (`apps/api` via `PolicyGateway`) și 3 servicii independente de furnizori (`apps/peers`: `:4101`, `:4102`, `:4103`), fiecare cu `/.well-known/agent-card.json` și `/a2a/jsonrpc` (`SendMessage`).
- **AG-UI 1.0 (`@ag-ui/core`, `@ag-ui/encoder`, `@ag-ui/client`):** streaming live SSE (`POST /ag-ui/run`) pentru progresul agenților + *interrupt/resume* nativ pentru aprobarea HITL și restaurarea stării la refresh.
- **MCP via MCP Apps (P1 condițional):** `apps/mcp-routes` (`:4200`) — integrat și revendicat doar după ce P0 trece 100% criteriile de acceptanță.

---

## 4. Structura proiectului & Workflow paralel (4 roluri fără suprapunere)

```text
├── fixtures/           # Fixture-uri sintetice V4 (înghețate) + fixtures/compliance/** + scenarii izolate [Neon]
├── tools/              # validate_fixture.py + validate_compliance_catalog.mjs + dev-runner.mjs
├── packages/
│   ├── shared/         # Contracte înghețate (types, validation, a2a-contracts, agui-contracts, compliance-contracts, ports) [Neon — Contract Owner]
│   ├── optimizer/      # Motor determinist CBAM, compliance engine, clasificare alternative, stoc 0–11 zile, enumerare planuri
│   └── agents/         # 3 roluri LLM mărginite (RecoveryAgent, ComplianceAgent, NegotiationAgent) + ContextualAssistant (read-only) + LlmClient live/replay
├── apps/
│   ├── api/            # Express :4000, SQLite 6 tabele, AG-UI 1.0, RBAC, expiry [Claude 1] · PolicyGateway & RecoveryWorkflow [Neon]
│   ├── peers/          # 3 procese A2A v1.0 independente (B :4101, C :4102, D :4103) [Neon]
│   ├── web/            # Control Room React+Vite :5173 (1280×720) + AG-UI client & refresh recovery [Claude 1]
│   └── mcp-routes/     # P1 condițional: MCP Apps route visualizer (doar după P0 freeze) [Claude 2]
├── docs/pitch/         # Pitch 6 slide-uri, script 180s, demo narration, Q&A & validare business [Codex]
└── test/               # Suite automate: a2a/agents [Neon], api [Claude 1], optimizer [Claude 2], e2e [Claude 2 + Neon]
```

### Echipa și agenții (Realocare operațională V4 — înlocuiește alocarea inițială din documentul V4 înghețat)
| Agent | Plan | Rol & Bandă principală |
|---|---|---|
| `gemini` | Gemini 4 Neon Ultra | **Lead Engineer & Agentic Systems (Contract Owner):** `RecoveryAgent`, `NegotiationAgent`, `LlmClient` live/replay, A2A v1.0 (`@a2a-js/sdk`), 3 Supplier Peers (`B/C/D`), `PolicyGateway`, negociere în 2 faze, orchestrare workflow recuperare, integrare cross-component & `packages/shared` |
| `claude-1` | Claude 1 Pro | **Full-Stack Engineer:** UI complet Control Room React `1280×720` (`apps/web`), client & server AG-UI 1.0 SSE + reconnect/refresh, Express HTTP API, SQLite 6 tabele & persistență, HITL tranzacțional idempotent, RBAC & expirare oferte |
| `claude-2` | Claude 2 Pro | **Optimization & Reliability Engineer:** optimizator determinist (`packages/optimizer`), CBAM V4, simulare stoc zilnic, downtime/impact economic, alocări confirmate & fallback-uri, teste matematice de regresie, verificare independentă `validate_fixture.py`, validare E2E cu `gemini` *(P1 condițional: `apps/mcp-routes`)* |
| `codex` | Codex Plus | **Business Intelligence & Pitch Lead:** research de piață & competiție, poziționare bazată pe dovezi, segmentare clienți, model de business & monetizare, pitch 6 slide-uri, script 180s & narațiune demo, pregătire Q&A juriu, verificare surse & review de valoare business *(fără ownership pe calea critică de cod)* |

---

## 5. Quickstart & Verificare

```bash
# 1. Validare matematică independentă a fixture-urilor V4 + validare catalog compliance
python tools/validate_fixture.py
node tools/validate_compliance_catalog.mjs

# 2. Instalare reproductibilă a dependențelor monorepo (Node >= 24.14, folosește package-lock.json)
npm ci

# 3. Opțional: copiază .env.example în .env (încărcat automat de tools/dev-runner.mjs)
# 4. Pornire stack local (3 peers B/C/D + api :4000 + web :5173)
npm run dev

# 5. Verificare tipuri TypeScript, build web & teste automate (inclusiv suita E2E de 19 puncte)
npm run typecheck
npm --workspace @carbonclear/web run build
npm test
```

> **Notă transparență demo:** Toate cifrele comerciale, rutele, ETA-urile, ratele CBAM (`€25/t` verificat simulat, `€65/t` implicit), istoricul furnizorilor și replay-ul regulatoriu (`simulated: true`) sunt date sintetice/locale etichetate explicit ca atare în interfață. Evaluarea de conformitate rulează determinist pe catalogul local (fără API-uri legale externe live), iar un rezultat `PASS` indică trecerea verificărilor implementate pe baza dovezilor disponibile și nu certifică conformitatea legală completă.
