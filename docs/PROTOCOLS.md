# PROTOCOLS — Integrarea protocoalelor în Continuum

Continuum îndeplinește cerința de interoperabilitate din [CHALLENGE.md](CHALLENGE.md) prin integrarea funcțională end-to-end a **două protocoale** (**A2A v1.0** și **AG-UI 1.0**), alături de rute REST JSON pentru operațiuni non-streaming și un server **MCP / MCP Apps** implementat standalone (neintegrat în fluxul principal).

## Rezumat

| Protocol | Graniță reală | Status în implementarea curentă | SDK & Transport |
|---|---|---|---|
| **A2A v1.0** | `apps/api` (`PolicyGateway`) ↔ 3 procese `apps/peers` (`:4101–:4103`) | **Integrat funcțional (flux principal)** | `@a2a-js/sdk@1.3.0` · HTTP AgentCard + JSON-RPC (`SendMessage`) |
| **AG-UI 1.0** | `apps/api` (`POST /ag-ui/run`) ↔ `apps/web` (`HttpAgent`) | **Integrat funcțional (flux principal)** | `@ag-ui/core@1.0.5`, `@ag-ui/encoder@1.0.5`, `@ag-ui/client@1.0.5` · SSE (`text/event-stream`) |
| **MCP via MCP Apps** | Client MCP ↔ `apps/mcp-routes` (`:4200`) | **Standalone (NEINTEGRAT în `api`/`web`)** | `@modelcontextprotocol/sdk@1.32.2` · Streamable HTTP (`POST /mcp`) + `ui://` |
| **A2UI** | — | **Neimplementat** | — |

*(Notă: agenții interni `RecoveryAgent`, `ComplianceAgent` și `NegotiationAgent` sunt coordonați de orchestratorul central prin porturi TypeScript, **nu** prin A2A.)*

---

## 1. A2A v1.0 (Agent2Agent) — Integrat funcțional

### Topologie, descoperire și transport
- **Client (Buyer):** `apps/api/src/gateway/policy-gateway.ts` folosește `ClientFactory.createFromUrl(peerUrl)` din `@a2a-js/sdk/client` cu caching per URL (promisiunile respinse sunt evacuate din cache pentru a permite apeluri ulterioare).
- **Servere (3 procese deterministe independente, fără LLM):** `apps/peers/src/server.ts` (`peer-b :4101`, `peer-c :4102`, `peer-d :4103`, legate pe `127.0.0.1`), construite cu `DefaultRequestHandler`, `InMemoryTaskStore`, `agentCardHandler` (`cache: { maxAge: 0 }`) și `jsonRpcHandler` (`UserBuilder.noAuthentication`).
- **Endpoint-uri per peer:**
  - `GET /.well-known/agent-card.json` — publică `AgentCard` (v1.0, binding `JSONRPC`, `capabilities: { streaming: false, pushNotifications: false, extendedAgentCard: false }`, skill `quote-<b|c|d>`).
  - `POST /a2a/jsonrpc` — primește `SendMessage` cu payload JSON structurat în `part.content.$case === 'data'` (fallback JSON în `text`), validat strict cu `OutboundA2aPayloadSchema.parse`.
  - `GET /health`, `POST /dev/override`, `POST /dev/reset` — endpoint-uri auxiliare locale pentru health check și scenarii demo.

### Contracte de mesaje (`packages/shared/src/a2a-contracts.ts`)

**Outbound (Buyer `PolicyGateway` → Supplier Peer — toate obiecte Zod `.strict()`):**
1. **`rfq.discovery`** (`RfqDiscoveryPayloadSchema`): `commandId`, `rfqId`, `cnCode` (8 cifre), `materialSpec`, `qtyT`, `deliveryWindow: { maxEtaDay (1..60) }`, `destinationRegion`, `nonBinding: true`.
2. **`quote.counteroffer`** (`QuoteCounterofferPayloadSchema`): `commandId`, `rfqId`, `offerId`, `offerRevision`, `routeId`, `requestedQtyT`, `proposedDeliveredPriceCentsPerT`, `proposedConditions` (`StructuredCommercialConditionsSchema`: `commitFullLotT?`, `dispatchAfterHumanApproval?: true`, `preferredEtaDay?`, `validityMinutes?`), `nonBinding: true`. *(Omite deliberat orice justificare text liber.)*
3. **`quote.confirm`** (`QuoteConfirmPayloadSchema`): `commandId`, `rfqId`, `offerId`, `offerRevision`, `routeId`, `qtyT`, `expectedPriceCentsPerT`, `proposedConditions?`, `dispatchAfterHumanApproval: true`.
4. **`compliance.evidence_request`** (`ComplianceEvidenceRequestPayloadSchema`): `commandId`, `rfqId`, `offerId`, `offerRevision`, `lotId`, `cnCode`, `requestedEvidenceTypes` (`1..5` tipuri din `EvidenceTypeSchema`), `nonBinding: true`.

**Inbound (Supplier Peer → Buyer `PolicyGateway`):**
1. **`quote.indicative`** (`QuoteIndicativePayloadSchema`): `commandId`, `rfqId`, `supplierId`, `supplierName?`, `lotId`, `lotMaxT`, `options[]` (min 1 rută cu `offerId`, `offerRevision`, `routeId`, `etaDay`, preț, CBAM, condiții, proveniență, dovezi inițiale), `commercialTermsText`, `expiresAt`.
2. **`quote.no_offer`** (`QuoteNoOfferPayloadSchema`): `commandId`, `rfqId`, `supplierId`, `supplierName?`, `reasonCode` (`UNSUPPORTED_CN_CODE` | `INSUFFICIENT_CAPACITY` | `NO_OPEN_ROUTES`), `reasonText?`, `supportedCnCodes`.
3. **`quote.response`** (`QuoteResponsePayloadSchema`): `commandId`, `rfqId`, `offerId`, `offerRevision`, `supplierId`, `routeId`, `decision` (`CONFIRMED` | `COUNTER` | `REJECTED` | `FIRM_QUOTE`), `qtyT`, `etaDay`, `deliveredPriceCentsPerT`, `estimatedCbamCentsPerT`, `conditions`, `commercialTermsText`, `expiresAt`.
4. **`compliance.evidence_response`** (`ComplianceEvidenceResponsePayloadSchema`): `commandId`, `rfqId`, `supplierId`, `offerId`, `offerRevision`, `lotId`, `decision` (`PROVIDED` | `PARTIAL` | `UNAVAILABLE` | `REFUSED`), `evidenceBundle[]` (max 10 documente), `issuedAt`, `expiresAt?`, `note?`.

### Policy Gateway, restricții anti-leak, timeout-uri și gestionarea erorilor
- **Rezoluție server-side din `TrustedOfferRegistry`:** pentru `quote.counteroffer`, `quote.confirm` și `compliance.evidence_request`, gateway-ul rezolvă `supplierId`, `rfqId`, `offerRevision`, `routeId`, `lotId` și URL-ul peer-ului exclusiv din registrul propriu; un `offerId` necunoscut aruncă `POLICY_LEAK_BLOCKED: UNREGISTERED_OFFER_ID`.
- **Allowlist strict & anti-leak (`assertNoOutboundPolicyLeak`):** builder-ele elimină `internalRationale` (păstrat doar în `RedactedA2aAuditEntry` intern) și orice câmp necunoscut, apoi scanează strict valorile de tip `string` împotriva a 5 regex-uri (`budget`, `downtime`, `internal_ceiling`, `competitor_reference`, valori sensibile de buget/downtime) — fără fals-pozitive pe prețuri numerice legitime.
- **Validare inbound:** răspunsurile sunt validate Zod și verificate pe identitate (`PEER_IDENTITY_MISMATCH`, `PEER_RFQ_MISMATCH`, `PEER_RESPONSE_MISMATCH`, `PEER_EVIDENCE_MISMATCH`); textul comercial al furnizorului este izolat în `<untrusted_supplier_quote>` înainte de a ajunge la LLM.
- **Timeout-uri și eșecuri:** `DEFAULT_A2A_TIMEOUT_MS = 8_000` ms transmis prin `AbortSignal.timeout` la `client.sendMessage(...)` (**0 retry-uri automate**; notă: `clientFactory.createFromUrl` nu atașează separat un `AbortSignal`). În Faza 1, `discoverAll` folosește `Promise.allSettled` (peer-ii indisponibili intră în `discovery.errors`, iar ofertele peer-ilor sănătoși continuă). Apelurile single-peer (`sendCounteroffer`, `confirmOffer`, `requestComplianceEvidence`) aruncă eroare la timeout/rețea: `ComplianceAgent` izolează per ofertă cu `try/catch`, în timp ce `NegotiationAgent` lasă eroarea să urce în orchestrator.

---

## 2. AG-UI 1.0 (Agent-User Interaction) — Integrat funcțional

### Endpoint, SDK și transport
- **Server (`apps/api/src/routes/agui.ts`):** `POST /ag-ui/run` (`@ag-ui/core@1.0.5`, `@ag-ui/encoder@1.0.5`). Validează corpul cu `RunAgentInputSchema` și `ForwardedPropsSchema` (`workflowMode?`, `requestId?`, `actorRole?`, `actorId?`, `rawNotice?`, `favoriteSupplierIds?`, `trustedOnly?`, `scenarioId?`); la eroare de validare răspunde `400` înainte de deschiderea stream-ului.
- **Transport SSE blocat:** `EventEncoder({ accept: 'text/event-stream' })` cu `Cache-Control: no-cache, no-transform` și `X-Accel-Buffering: no`.
- **Client (`apps/web/src/state/useCarbonClearRun.ts`):** `HttpAgent({ url: '/ag-ui/run', threadId, headers: { Accept: 'text/event-stream' } })` din `@ag-ui/client@1.0.5`.

### Evenimente transmise pe stream
1. `RUN_STARTED`
2. `STEP_STARTED` / `STEP_FINISHED` (tranziții ale state machine-ului)
3. `TOOL_CALL_START` / `TOOL_CALL_ARGS` / `TOOL_CALL_END` / `TOOL_CALL_RESULT` (inclusiv `hitl_commit_local_purchase_orders` la resume)
4. `CUSTOM`:
   - `carbonclear.timeline` — intrări `AgentTimelineItem` persistate mai întâi în `audit_log` (`AGENT_TIMELINE`), apoi redate ritmat în `AgentTimelineFeed`
   - `carbonclear.hitl_replay` — emis când o cheie de idempotență deja procesată este re-trimisă
5. `STATE_SNAPSHOT` — întregul `CarbonClearUiState` (`packages/shared/src/agui-contracts.ts`), incluzând `decisionSet`, `selectedCandidateId`, `complianceByOfferId`, `supplierProfiles`, `preferences`, `regulatoryAlerts`, `catalogMeta`, `timeline`, `a2aTranscript`, `pendingInterrupt`
6. `RUN_FINISHED` (`outcome: { type: 'success' }` sau `outcome: { type: 'interrupt', interrupts: [{ id, reason, message, expiresAt?, metadata: { carbonclear: PendingInterruptDto } }] }`) sau `RUN_ERROR` (`code`, `message`).

### Interrupt, Resume, Izolare Thread și Restaurare la Refresh (`F5`)
- **Clarificare (`reason: 'needs_clarification'`):** resume cu `ClarificationResumePayload`:
  `{ clarificationText, confirmedReleasedQtyT, releaseReference }` → re-intră în `RECOVERY` cu dovada umană.
- **Aprobare / respingere HITL (`reason: 'hitl_plan_approval'`):** resume cu `HitlResumePayload` (`packages/shared/src/agui-contracts.ts`):
  - Obligatorii: `decision` (`'APPROVED' | 'REJECTED'`), `idempotencyKey`, `actorId`, `actorRole`, `expectedRevision`, `expectedPlanHash`.
  - Opționale (trimise de UI în modul decision-set): `decisionSetId`, `selectedCandidateId`, `expectedComplianceSnapshotHash`, `reason`.
  - Dacă `entry.status === 'cancelled'`, interrupt-ul rămâne pending și se re-emite `STATE_SNAPSHOT` + `RUN_FINISHED(interrupt)`.
  - Dacă interrupt-ul nu mai e pending, serverul verifică `approvals` după `idempotency_key` pentru replay idempotent (altfel `RUN_ERROR: INTERRUPT_NOT_PENDING`).
- **Persistență & izolare thread:** frontend-ul păstrează `threadId` în URL (`?thread=`) și `sessionStorage` (`carbonclear.threadId`), păstrând thread-uri separate pentru `RECOVERY` și `SOURCING`. La `F5`, `GET /api/state?threadId=...` hidratează exact starea și `pendingInterrupt` din SQLite fără re-redarea animațiilor de timeline.

---

## 3. Rute REST JSON (în afara AG-UI)

Operațiunile non-streaming din `apps/api/src/routes/api.ts` (14 rute) folosesc JSON REST standard:
- **Stare & sănătate:** `GET /api/health`, `GET /api/state?threadId=...`, `GET /api/catalog`, `GET /api/suppliers?threadId=...`.
- **Cereri & decizii:** `POST /api/requests` (creează cereri `SOURCING` și thread izolat; `RECOVERY` returnează baseline-ul read-only), `POST /api/runs/:threadId/select-candidate`, `POST /api/preferences` (re-ordonare deterministă fără LLM/A2A), `POST /api/runs/:threadId/confirm-candidate` (confirmare on-demand A2A pentru un favorit indicativ, protejată contra concurenței cu `409 CONFIRMATION_IN_FLIGHT`).
- **Conformitate & asistent read-only:** `POST /api/compliance/check-eurlex-updates` (verificare manuală read-only EUR-Lex RSS, `autoRulesCreated: 0`), `POST /api/assistant/ask` (`ContextualAssistant`, forțat `readOnly: true`).
- **Controale demo / QA:** `POST /api/dev/scenario`, `POST /api/dev/expire-offers`, `POST /api/dev/reset`, `POST /api/dev/regulatory-replay` (`simulated: true`).

---

## 4. MCP via MCP Apps (Standalone — Neintegrat)

- **Implementare:** `apps/mcp-routes` (`@modelcontextprotocol/sdk@1.32.2`, port implicit `4200` pe `127.0.0.1`, transport Streamable HTTP stateless `POST /mcp`, protecție DNS-rebinding pe `Host`, `GET`/`DELETE /mcp` → `405`, `GET /health`).
- **Capabilități:** 1 tool read-only idempotent (`evaluate_routes` pentru `CN 72083800`, scenarii `NOMINAL` și `ROUTE_BLOCKED`) legat la 1 resursă MCP Apps (`ui://carbonclear/route-map`, `text/html;profile=mcp-app`, handshake `ui/initialize` + `ui/notifications/tool-result`).
- **Status explicit:** **nu este conectat** la `apps/api`, `apps/web` sau `tools/dev-runner.mjs` și este verificat izolat prin `test/e2e/mcp-routes.test.ts`. Nu este contabilizat ca al treilea protocol integrat în fluxul principal.

---

## 5. A2UI (Neimplementat)

A2UI nu este implementat în Continuum; interfața Control Room utilizează componente React deterministe alimentate prin `AG-UI 1.0` și REST.
