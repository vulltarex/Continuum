# CarbonClear co-funded verification

**Architecture and demo contract · PoliHack v.20 · 4 December 2026**

A mill has a verifier’s quote that none of its EU buyers will fund alone. CarbonClear lets each buyer privately evaluate the same quote and authorize a conditional share. Once the approved shares cover the fee, the mill receives one commissioning request it can act on.

## Purpose and scope

Today a mill or broker can do this by emailing the quote, checking which orders it covers, and collecting conditional promises in a spreadsheet. An old attachment or an assumed contribution can change the decision for everyone. The demo ties every decision to the same installation, reporting period and revision. A buyer may send the mill a start link as an onboarding option. The mill chooses to organize, selects the invitees and contracts the independent verifier. The demonstration ends with a persisted request **ready for mill review**. Payments, legal contracting, the future verification report and late-joiner rebates belong after the hackathon.

All companies, PDF quotes, accreditation records, customs rows and savings in the demo are fictional. Mark them as such in the interface. The Commission confirms installation-level verification and sharing with multiple importers. Each importer must still have goods and a reporting period covered by that installation’s report. A quote is for future work. [Commission verification guidance](https://taxation-customs.ec.europa.eu/carbon-border-adjustment-mechanism/cbam-verification_en)

## Demo data and decisions

Use one fictional Turkish installation and two separate Romanian buyer organizations. Store and compare eight-digit CN codes as strings. Use `72083800` for the specified hot-rolled steel coil and `73181588` for the specified high-strength non-stainless hexagon bolts or screws. The installation in this scenario supplies both finished goods. Use the same calendar year and installation for both quotes and both buyers. [EU product descriptions](https://eur-lex.europa.eu/legal-content/EN/TXT/HTML/?uri=OJ:L_202502620)

| Input | First quote | Corrected quote |
|---|---|---|
| Installation, fee | Same installation, EUR 6,000 | Same installation, EUR 6,000 |
| Reporting period | 1 January–30 June 2026 | 1 January–31 December 2026 |
| Goods explicitly covered | `72083800` | `72083800`, `73181588` |
| Verifier | Fictional organization and evidence record | Same fictional organization, record covers the intended work |

The corrected fixture schedules the verification work for 18–22 January 2027 and the target report for 29 January 2027. Its simulated accreditation is valid from 1 September 2026 through 31 August 2027 for the relevant activities. An alternative record expiring 25 January 2027 blocks commissioning even though it covers the site work. An unspecified work or report date puts the quote back into clarification.

Both PDFs have readable paragraphs, page numbers and a fee. The mill agent must extract the dates, goods, fee, currency, expiry, installation and verifier identity with page references. Compare the extracted claims with the mill’s requested scope. If a family of goods is described ambiguously, request clarification. Preserve both revisions. Check the verifier separately against a dated **simulated** record with the legal entity, issuing national accreditation body, accreditation ID, applicable CBAM activity scope, effective/expiry dates, suspension status, registry status and evidence reference. Evaluate validity for the intended work and report issuance. Missing evidence, wrong scope or an expired record blocks the quote. ISO 14065 text alone cannot establish CBAM accreditation. The commissioning screen labels the demo check as simulated and leaves live eligibility for confirmation before engagement. [EU accreditation rules](https://eur-lex.europa.eu/legal-content/EN/TXT/?uri=CELEX:32025R2551) · [Commission verifier guidance](https://taxation-customs.ec.europa.eu/document/download/030fe146-38e5-46b8-82b5-5f72da089a7b_en)

Each buyer’s private CSV contains `installation_id,year,cn8,tonnes,default_estimate_cents_per_t,actual_estimate_cents_per_t`. For this fixture use whole tonnes and EUR cents. Reject malformed or negative amounts. Sum only rows matching the installation, reporting year and covered CN8s. Show skipped-row counts only to their owner. A buyer with zero eligible rows declines. The illustrative rates below are already expressed as CBAM cost estimates per tonne of **product**. A live certificate price per tonne of emissions cannot substitute for them.

| Private result | Buyer A | Buyer B |
|---|---:|---:|
| Eligible fixture volume and good | 100 t of coil | 105 t of fasteners |
| Default-data / actual-data cost scenario | €65 / €25 per t | €65 / €25 per t |
| Gross estimated saving | €4,000 | €4,200 |
| Net if bearing the whole €6,000 fee | −€2,000 | −€1,800 |
| Proposed contribution | €3,000 | €3,000 |
| Net **if both authorize** | **+€1,000** | **+€1,200** |

Compute gross as the sum of tonnes multiplied by the per-tonne cost difference. Deduct the full fee for solo net and only the buyer’s own share for pooled net. Keep calculations deterministic and use integer euro cents for commitments. A buyer agent can decline, request clarification or propose a share within its private budget. A negative solo outcome leaves the option to join a pool open. Each human can still decline a positive projection. The fixture asks both buyers for 300000 cents each. A buyer proposes that amount only if its private budget permits it and its conditional net is positive; otherwise it can ask for a different allocation or decline. For this two-buyer MVP, a changed allocation opens a new pool ID with fresh invitations and approvals even if the PDF is unchanged.

## Runtime and trust boundaries

**Proposed stack.** Node 24, browser JavaScript modules and CSS, SQLite and an adapter to a team-approved PDF-capable language model. Node 24.14 and its built-in SQLite driver are available in the checkout environment. The mill agent uses model-assisted extraction and tool selection on the uploaded file. The buyer agents use private read and calculation tools to evaluate an invitation against their own goal and limits. The demo roles are mill operator, buyer A approver and buyer B approver. Buyers reach the gateway in separate sessions, never through an unrestricted role selector. Code enforces money, permissions, deadlines and approval requirements. Seeded model responses are appropriate for automated tests. Label a rehearsal replay in the UI when used.

Run four A2A endpoints on loopback with distinct service identities: mill/coordinator, buyer A, buyer B and a reference verifier. One buyer implementation runs twice with separate storage, credentials and input directories. The verifier is a live protocol peer that can return a prepared corrected PDF. It represents the external counterparty for the demonstration. A same-origin browser gateway authenticates the mill operator and each buyer approver and routes AG-UI runs to their own agent. Use distinct signed-in demo browser profiles and keep service credentials server-side. The mill owns the pool database and its roster. Each buyer owns its customs rows, model inputs, budget, estimates, approvals and pending deliveries.

| Capability | Human | Agent / service | Visibility or limit |
|---|---|---|---|
| Suggest a new pool | Buyer or mill | Buyer may prepare a private initiation link | The mill accepts ownership, uploads its quote and selects recipients |
| Check quote and request correction | Mill operator can review evidence | Mill agent checks fields and requests a revision from the verifier peer | Invitees only get the locked scope and a reference |
| Estimate and propose | Each buyer can inspect or decline its own proposal | Its agent reads its own CSV and applies its budget | Mill receives the proposed amount, never the underlying tonnage, invoices or ROI |
| Authorize or decline | Only that buyer’s authenticated approver | Buyer agent can transmit an authorized receipt | Bound to one buyer, quote revision, amount and expiry |
| Create commissioning request | Mill operator can inspect or download it | Coordinator creates it once funding conditions hold | Actual verifier engagement stays with the mill |

The mill sees its invited customers and their commitments. Rival buyers see only their own decision and the pool outcome. Publish role-filtered state before it reaches any browser, model prompt or diagnostic view. With exactly two contributors and a disclosed, exactly met target, a buyer may infer the other amount. Describe the promises as private commitments. Access controls support confidentiality; a legal assessment of production arrangements is separate. [European Commission horizontal cooperation guidelines](https://eur-lex.europa.eu/legal-content/EN/TXT/PDF/?uri=CELEX%3A52023XC0721%2801%29#page=86)

## A2A contract across organizations

Use A2A 1.0 JSON-RPC over HTTP. Resolve each configured peer’s `/.well-known/agent-card.json`. Select a `supportedInterfaces` entry advertising `protocolBinding: "JSONRPC"` and `protocolVersion: "1.0"`. Send `A2A-Version: 1.0` to that interface and authenticate as the calling service. Agent Cards describe capabilities. Per-peer credentials and role checks authorize each request. Use `SendMessage` and `GetTask`; preserve protocol task and context IDs for follow-ups. Assign a separate private context to each invitation. [A2A specification](https://a2a-protocol.org/latest/specification/)

The names below are **application payload types** inside `message.parts[].data`, carried as `application/json`. The JSON-RPC method remains `SendMessage`. A returned quote file may be an artifact with a PDF part. Each command has a stable application `commandId` for retries, as well as a protocol `messageId`. Identify the peer from its authenticated connection and authorize it for the specific invitation, task and pool revision.

| Payload | Sender → receiver | Data the receiver needs |
|---|---|---|
| `quote.revise` / `quote.revision` | Mill → verifier / verifier → mill | Existing quote reference and hash, installation, required goods and period, cited gaps. Reply with revised PDF and revision reference |
| `pool.invite` | Mill → one buyer | Opaque invitation and pool IDs, revision/hash, installation, covered CN8s, period, EUR target, deadline, initial requested share and expected specific embedded emissions range (low/high in tCO₂e per tonne of product, with source). Buyer fixtures already express expected cost in EUR/t |
| `share.propose` | Buyer → mill | Invitation ID, quote revision, amount in euro cents, expiry. Proposals can open the approval round |
| `share.authorized` / `share.declined` | Buyer → mill | Invitation, revision, approved amount if applicable, and buyer-scoped authorization receipt. The buyer service authenticates its own human approver |
| `pool.outcome` | Mill → each invitee separately | That invitation and revision, its own share, status and a scoped reference. Keep other buyers, balances and decline reasons private |

When proposed shares first cover the fee, the mill sends `pool.outcome` with `status: "awaiting_approval"` on each invitation’s private context. Its buyer creates or reuses one pending interrupt and publishes a fresh projection to its own workspace. On decline, expiry, or successful funding, the mill sends the corresponding terminal outcome through those same private contexts. Persist pending notifications with the pool transition and retry unsent ones after restart. A terminal or superseded round cannot accept a delayed authorization.

For a new exchange, send JSON-RPC 2.0 with a request ID, method `SendMessage`, and `params.message` containing a fresh `messageId`, `role: "ROLE_USER"` and the structured part below. Return `result.task` with its task ID, context ID and status. Follow an in-progress task with `GetTask`; a scope-correction response publishes the revised PDF as a task artifact. Keep the protocol task state separate from the durable pool state.

Example structured part for a tentative offer. The example uses a fixture clock starting 4 December 2026 at 10:00 UTC with a quote and funding deadline of 6 December at 10:00 UTC. Store the fixture start and advance it with elapsed time, including downtime. Restarting a pool retains the original deadline. Tests can advance the same clock to exercise expiry.

```json
{"mediaType":"application/json","data":{"type":"share.propose","commandId":"offer-A-r2","inviteId":"inv-A","poolId":"steel-2026","quoteRevision":2,"amountCents":300000,"currency":"EUR","expiresAt":"2026-12-06T10:00:00Z"}}
```

## AG-UI approval and the durable action

Expose application route `POST /api/agent/run` using AG-UI 1.0 per authenticated workspace. Accept a `RunAgentInput`; stream AG-UI events over SSE. Before the pool is covered, the run sends `RUN_STARTED`, a private `STATE_SNAPSHOT` showing “Waiting for proposals” and an ordinary `RUN_FINISHED`. The waiting screen starts a fresh read run on the same thread every two seconds. Once the buyer receives the mill’s `awaiting_approval` outcome, the next run sends `RUN_STARTED`, the current projection and `RUN_FINISHED` with `outcome.type = "interrupt"` and its authorization interrupt. Repeated reads reuse the same pending interrupt. Pause the polling while the approver acts. The projected benefit can be shown at this point, labeled **if both approve**. The approval response starts another run using the same `threadId`, a fresh `runId` and `resume: [{interruptId, status: "resolved", payload: {approved: true}}]` (or boolean false to decline). Bind the interrupt on the server to the authenticated buyer, invitation, exact amount, quote hash/revision and deadline. Execute only after the server validates the decision. Reconnect by starting a run that returns a fresh authorized snapshot and any still-pending approval. Neither a thread ID nor a browser-posted balance identifies the approver. [AG-UI event model](https://docs.ag-ui.com/concepts/events) · [AG-UI 1.0 schema](https://github.com/ag-ui-protocol/ag-ui/blob/main/docs/spec/1.0/schema.mdx)

| Pool state | Transition |
|---|---|
| Checking quote → needs revision → open | Only a scope-complete, eligible-in-fixture, unexpired revision can open invitations |
| Open → awaiting approval | Both **proposals** total the quoted fee. Record each as proposed; collect separate human decisions |
| Awaiting approval → ready for mill review | Both current-revision receipts authorize the exact agreed shares, the sum equals the fee and the quote, pool and both commitments are still in time |
| Open / awaiting approval → lapsed | Decline or expiry closes this two-buyer round. A changed fee, scope or PDF creates a new revision and requires new invitations and approvals |

Persist pending buyer receipts before network delivery and retry them with the same command ID. The mill deduplicates by authenticated sender and command ID. A changed payload under the same ID conflicts. In a single SQLite write transaction, recheck active revision, expiry, scope and both authorized amounts, insert exactly one commissioning request and persist the outcome. Use unique keys on `(poolId, quoteRevision, inviteId)` for a commitment and `(poolId, quoteRevision)` for a commission. A replay after restart returns the original request. Keep the final request immutable. The mill download contains the installation, goods, reporting period, verifier reference, quote hash, fee/currency, funding status and audit reference. The buyers retain their own receipts. The recorded commitments are conditional demo spending authorizations. A human mill operator downloads a request for the accredited verifier; legal execution, purchase and payment would be separate events.

## Three-minute presentation

1. Show the real PDF input, highlight the two cited gaps, and let the mill agent request a correction through A2A. Display the simulated eligibility source.
2. In separate buyer sessions, show each agent reaching a negative solo decision. Each proposes €3,000. Each approver sees its own conditional gain.
3. Approve A and reload. The mill is still waiting. Approve B. The mill can now open a single saved commissioning request. Refresh again to demonstrate persistence.
4. If asked about fallbacks, replay with B declining. The quote remains uncommissioned. The buyer-triggered invitation and the case for late-joiner rebates are pitch discussion points.

Mentor outreach draft: “We’re testing whether buyers would jointly fund a mill’s CBAM verification when each would decline to pay alone. Could you introduce us to one non-EU mill with a redacted written verifier quote for a specified site, goods and period, and two in-scope EU buyers of goods covered by it? We’d like each buyer to name privately the amount it would conditionally approve.” Record introductions, quoted prices and stated commitments separately from the mentors’ earlier feedback that the CBAM domain was interesting.

Implementation ownership and time boxes are in the [four-developer build plan](./carbonclear-build-plan.md).
