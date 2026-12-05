# PROTOCOLS

Cele patru protocoale din cerință, din training-ul de sâmbătă. Folosim cel puțin
2, integrate funcțional (vezi [CHALLENGE.md](CHALLENGE.md)). Rolul ales în
**CarbonClear V4** este descris mai jos și în [IDEA.md](IDEA.md), secțiunea 5.

Dacă nu ești sigur de API-ul unui SDK, nu ghici: citește sursa de la protocol
sau `.d.ts`-urile instalate în `node_modules`.

## Pe scurt
| Protocol | Ce leagă | Prioritate CarbonClear V4 | Pe scurt |
|---|---|---|---|
| **AG-UI 1.0** | agent / orchestrator ↔ frontend | **P0 (obligatoriu)** | Stream SSE tipizat: pași, tool calls, `STATE_SNAPSHOT`, `interrupt` / `resume` HITL |
| **A2A v1.0** | buyer agent ↔ 3 supplier peers | **P0 (obligatoriu)** | Agenți separați (procese distincte) descoperiți prin `AgentCard` și interogați prin `SendMessage` |
| **MCP Apps** | aplicație/agent ↔ serviciu rute + UI | **P1 (condițional)** | Tool MCP cu resursă interactivă `ui://`; integrat doar dacă P0 este 100% stabil |
| **A2UI** | agent → UI | Neutilizat în V4 | Nu este necesar alături de AG-UI + Control Room determinist |

Unde stă fiecare în aplicația noastră: [ARCHITECTURE.md](ARCHITECTURE.md) și [ARCHITECTURE_AND_IMPLEMENTATION_PLAN.md](ARCHITECTURE_AND_IMPLEMENTATION_PLAN.md).

---

## 1. AG-UI 1.0 (Agent-User Interaction) — P0
- **SDK-uri oficiale (npm):** `@ag-ui/core@1.0.5`, `@ag-ui/encoder@1.0.5`, `@ag-ui/client@1.0.5`.
- **Endpoint CarbonClear:** `POST /ag-ui/run` pe `apps/api` (`:4000`), răspuns `text/event-stream` codificat strict cu `EventEncoder`.
- **Fluxul de evenimente:**
  1. `RUN_STARTED` → `STEP_STARTED/FINISHED` (`DIAGNOSING`, `DISCOVERY`, `OPTIMIZING`, `BARGAINING`, `REVALIDATING`)
  2. `TOOL_CALL_START` / `TOOL_CALL_ARGS` / `TOOL_CALL_RESULT` / `TOOL_CALL_END`
  3. `STATE_SNAPSHOT` (întregul `CarbonClearUiState`: PO #1042, tabel unic `A`/`B+C1`/`B+D1`/`B+C2`/`C+D`, timeline 12 zile, audit redactat)
  4. `RUN_FINISHED` cu `outcome: { type: "interrupt", interrupts: [...] }` pentru aprobare HITL sau clarificare (`NEEDS_CLARIFICATION`)
  5. **Resume:** clientul (`apps/web/src/state/useCarbonClearRun.ts`) trimite un nou `RunAgentInput` pe același `threadId` cu `resume: [{ interruptId, status: "resolved", payload: { decision, idempotencyKey, actorRole, expectedRevision, expectedPlanHash } }]`.
- **Spike obligatoriu H0.5–H4 (`claude-1` — Full-Stack Engineer):** verifică `.d.ts` din `@ag-ui/core` și demonstrează `interrupt → refresh (F5) → resume` înainte de integrarea completă.
- Sursa: https://docs.ag-ui.com/introduction

## 2. A2A v1.0 (Agent2Agent) — P0
- **SDK oficial (npm):** `@a2a-js/sdk@1.3.0` (`@a2a-js/sdk`, `@a2a-js/sdk/client`, `@a2a-js/sdk/server`, `@a2a-js/sdk/server/express`).
- **Granița reală în CarbonClear:** `apps/api/src/gateway/policy-gateway.ts` (`ClientFactory.createFromUrl`) ↔ 3 procese separate `apps/peers` (`peer-b :4101`, `peer-c :4102`, `peer-d :4103`), fiecare cu:
  - `GET /.well-known/agent-card.json` (`agentCardHandler`)
  - `POST /a2a/jsonrpc` (`jsonRpcHandler` + `DefaultRequestHandler` + `InMemoryTaskStore` + `SupplierAgentExecutor`)
- **Tipuri de mesaje aplicative (`packages/shared/src/a2a-contracts.ts`):** `rfq.discovery`, `quote.indicative`, `quote.counteroffer`, `quote.confirm`, `quote.response`.
- **Regulă critică de confidențialitate:** `PolicyGateway` construiește payload-urile outbound strict din câmpuri tipizate allowlist (eliminând textul arbitrar `justification` din mesajele A2A și reprezentând condițiile comerciale structurat), păstrează raționamentul intern exclusiv în auditul intern și garantează fără fals-pozitive numerice că bugetul brut, plafoanele interne, costurile de downtime și ofertele concurente nu ies niciodată în A2A.
- **Spike obligatoriu H0.5–H4 (`gemini` — Lead Engineer & Agentic Systems):** verifică tipul `Part` din `node_modules/@a2a-js/sdk/dist/index.d.ts` și demonstrează discovery + `SendMessage` real către `peer-b`.
- Sursa: https://a2a-protocol.org/v1.0.0/specification/

## 3. MCP via MCP Apps — P1 condițional
- **Rol opțional:** server separat `apps/mcp-routes` (`:4200`) care expune tool-ul `evaluate_routes` și o resursă `ui://carbonclear/route-map`.
- **Regulă de onestitate:** dacă nu este integrat real și testat înainte de code freeze, nu se revendică și nu apare pe slide-uri.
- Sursa: https://apps.extensions.modelcontextprotocol.io/api/documents/Overview.html

## 4. A2UI (referință, neutilizat în V4)
- Agentul descrie componente UI într-un JSON restrâns la un catalog permis de aplicație. Nu îl includem în P0 pentru a concentra efortul pe A2A v1.0 + AG-UI 1.0 solide.
- Sursa: https://a2ui.org/introduction/what-is-a2ui/
