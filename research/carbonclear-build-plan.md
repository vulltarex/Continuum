# CarbonClear co-funded verification implementation plan

**Goal.** Deliver one repeatable, three-minute local demonstration in the team’s 48-hour planning window. Two separately authorized €3,000 commitments unlock one €6,000 commissioning request against the corrected quote.

**Architecture.** Four loopback A2A actors, three authenticated human workspaces, projected AG-UI state and a transactional mill ledger. Start with the [architecture and demo contract](./carbonclear-architecture.md). It fixes the actor boundaries, protocol versions, eight-digit product codes, money and approval rules. Proposed stack is Node 24, built-in SQLite, browser ES modules, and one team-approved PDF-capable model adapter.

## Common integration contract

Use the repository’s issue template to create one ticket and branch per owner. The titles below are drafts. No external package is needed for the proposed HTTP, SSE or storage layer. Choose the existing approved model account at H0 and abstain from storing credentials or loading repository secret files. Substitute real issue numbers in branch names and PRs. Each owner edits only the listed paths. Codex owns the default entry point and shared wire utilities. Test against the spec’s example data until the other lanes land. Keep runtime-state directories and private inputs out of commits. Use the existing approval process for any dependency.

| Owner | Proposed issue title | Exclusive zone |
|---|---|---|
| `codex` | Persist authorized shares and commission exactly once | `apps/coordinator/`, `apps/gateway/`, `packages/wire/`, `tools/demo.mjs`, `test/core/`, `test/protocol/` |
| `claude-2` | Resolve quote scope and evaluate invitations inside each buyer | `apps/agents/`, `test/agents/` |
| `claude-1` | Present a private approval workflow for the mill and each buyer | `apps/web/`, `test/web/` |
| `gemini` | Supply the evidence, demonstrate the flow and validate buyer demand | `demo/fixtures/`, `test/scenario/`, `docs/demo/`, `docs/IDEA.md`, `docs/DECISIONS.md` (append only for confirmed decisions) |

All money crossing a boundary is integer euro cents. Every spending authorization carries the immutable quote revision and an invitation scoped to one buyer. Only the coordinator writes final pool state. Frontend and agent code must use its service boundary. The gateway authenticates the user and forwards the run to the assigned actor; AG-UI projections for buyer A originate from A, those for B from B. Each agent has its own A2A endpoint and card.

## Ticket 1 · Codex · Funding ledger and protocol integration

**Why and dependencies.** Own the durable action the jury sees. Start immediately using the locked-quote and two-buyer examples from the spec. The agents team needs the transport interfaces early.

- [ ] Create `test/core/pool.test.mjs` first. Submit two tentative offers and only A’s human authorization. Assert zero commissioning requests. Approve B, replay B after a simulated lost response and reopen the database. Assert the same single request for 600000 cents. Run `node --test test/core/pool.test.mjs` and observe the failing case before implementing.
- [ ] In `apps/coordinator/pool.mjs` provide `lockQuote(input)`, `recordProposal(principal, command)`, `recordDecision(principal, command)` and `getPoolView(principal, poolId)`. Create the receipt, ledger and request tables in `apps/coordinator/schema.sql`. Serialize finalization in one write transaction. Derive recipient identity from the authenticated connection. Return the existing outcome for an identical retry and a conflict for a changed command under the same ID.
- [ ] In `packages/wire/a2a.mjs` provide `sendData(peer, payload, correlation)` and `serveAgent(card, handler)`. In `packages/wire/agui.mjs` provide `streamRun(response, eventStream)`. Publish one valid card per actor, authenticate service calls, and keep messages on their private A2A contexts. In `apps/gateway/server.mjs` map the human’s signed-in session to its agent’s `run(principal, input)`. Both AG-UI runs in an approval round must be genuine HTTP streams.
- [ ] Add `tools/demo.mjs` to launch all actors and the web gateway. Assign separate storage and service configuration to each buyer instance. A shutdown and restart with the same demo data directory must preserve the pool, its original deadline and pending outcome notifications. Ship an explicit fresh-scenario option that creates a new run directory.
- [ ] In `test/protocol/wire.test.mjs` assert card discovery, the 1.0 header, `SendMessage`, actor-scoped `GetTask`, AG-UI interrupt/resume, and denial of a buyer using another invitation or interrupt. Add ledger cases for expired or superseded quotes, an unapproved proposal, and simultaneous duplicate callbacks. Run `node --test test/core/pool.test.mjs test/protocol/wire.test.mjs`. Hand the launch command and a successful trace to the other three owners.

## Ticket 2 · Claude 2 · Mill, verifier and buyer agents

**Why and dependencies.** Make the agent’s decisions respond to documents and private data. Consume Ticket 1’s wire interface and Ticket 4’s fixtures. Start with a stub peer and a model-extraction fixture implementing the same contract.

- [ ] Write `test/agents/quote.test.mjs`. Expect revision 1 to return both the incomplete period and missing fastener scope with a source page. Expect revision 2 to pass the fixture checks. An otherwise complete quote with a missing, expired, suspended or wrong-scope verifier record must stay blocked. Include the case that expires after the January site work but before report issuance. Check the formal evidence independently of model output.
- [ ] Implement `extractQuote(pdf, model)` and `checkQuote(extraction, requiredScope, evidence, asOf)` in `apps/agents/mill/quote.mjs`. Preserve the source hash, cited page/fragment and normalized value. In `apps/agents/mill/agent.mjs` request a revision from the verifier peer, re-check the returned artifact, then call `lockQuote`. The reference peer in `apps/agents/verifier/agent.mjs` returns the corrected fixture via real A2A. Allow a new uploaded PDF, with a different period or goods scope, to change the decision.
- [ ] Write `test/agents/roi.test.mjs`. Implement `evaluatePrivateCsv(csv, invitation, budgetCents)` in `apps/agents/buyer/roi.mjs`. Check the spec’s 400000/420000 gross cents, −200000/−180000 solo net and +100000/+120000 conditional net. Check an uncovered row and an unaffordable share. Follow the private CSV rule in the architecture contract.
- [ ] Implement `apps/agents/buyer/agent.mjs` once and launch it twice. It reads only its buyer’s files, decides whether to seek clarification, decline or propose, and persists the projection and pending human interrupt. Create one pending interrupt on the mill’s private `awaiting_approval` outcome. On authorized resume, persist and deliver a revision-bound receipt to the mill. On delivery failure, retry the same command. Measure the outgoing payloads against the allowed fields in the spec.
- [ ] Run `node --test test/agents/quote.test.mjs test/agents/roi.test.mjs` and demonstrate one real model-assisted PDF extraction with source highlights. Handoff includes the provider-backed and explicitly recorded rehearsal modes and one changed-input result.

## Ticket 3 · Claude 1 · Mill and buyer workspaces

**Why and dependencies.** Make the reason for the pool and each human decision readable at 1280 × 720. Consume Ticket 1’s wire format and the scenario labels from Ticket 4. Start with local fixture streams.

- [ ] Build `apps/web/index.html`, `apps/web/styles.css`, `apps/web/mill.mjs` and `apps/web/buyer.mjs`. The mill sees the two cited quote defects, the corrected source and its own pool status. Each buyer sees separate solo and shared estimates, its amount, its projected benefit, the expiry and an Approve/Decline control. Each screen identifies the signed-in actor. Name the simulated verifier source.
- [ ] In `apps/web/run.mjs` implement `startRun(input, onEvent)` and `answerApproval(interrupt, decision)`. Consume POST/SSE events. Bind buttons to the server-issued interrupt. While waiting for proposals, poll with a fresh read run every two seconds. Pause polling for the pending approval, disable duplicate clicks after a decision and recover from disconnection by requesting a fresh snapshot. Show “Projected if both approve” before closing and “Ready for mill review” only after the backend records the request.
- [ ] In `test/web/approval.test.mjs` exercise a tentative pool, a pending decision, a decline, refresh and a stale interrupt. Assert that the first approval cannot display a completed commission. Run `node --test test/web/approval.test.mjs`. Handoff includes the real browser flow on the gateway URL at 1280 × 720, using separate mill/A/B sessions.

## Ticket 4 · Gemini · Evidence, acceptance run and pitch

**Why and dependencies.** Give the three implementation lanes realistic common inputs on day one. Own the independent walkthrough, capability map and mentor-discovery material.

- [ ] Deliver `demo/fixtures/quote-v1.pdf`, `quote-v2.pdf`, `verifier-demo.json`, `buyer-a.csv` and `buyer-b.csv` in the same fixture directory, plus a short provenance/readme. Use a fictional mill and verifier. Use the planning, report and fixture clock dates in the architecture spec so reviewers can reproduce both the valid and expiring-record cases. Publish separate buyer fixtures to the respective runtimes. Supply an alternative partial-period or wrong-scope PDF for the changed-input run.
- [ ] Add the purpose, user/agent permission matrix, demonstrated action, two protocol roles and validation status to `docs/IDEA.md` on the assigned issue. Capture that mentors found CBAM interesting. Record specific pilot evidence when received. Append a decision to `docs/DECISIONS.md` only when the team adopts it.
- [ ] In `test/scenario/pool-flow.test.mjs`, launch the local services and exercise the full HTTP flow with a fresh data directory. Confirm a corrected quote, two independent offers, one approval plus reload (zero requests), second approval plus duplicate delivery (one request), a non-covered quote that fails closed, and a fresh scenario in which a buyer declines. Check that the A/B responses, HTML and logs omit the other buyer’s identity, invoices, volumes, margin and benefit.
- [ ] Run `node --test test/scenario/pool-flow.test.mjs`. Rehearse the live demo from `node tools/demo.mjs`, including opening the saved mill request after restart. Put the three-minute script, sections to skip when the clock is short and the mentor outreach draft in `docs/demo/`. Obtain one real quote and two privately stated conditional amounts as a separate commercial validation milestone.

## 48-hour handoffs

| Time | Deliverable with an observable result |
|---|---|
| H0–H4 | Confirm the four issue owners. Freeze payload names, receipt binding and redacted projection examples. Share the PDFs/CSVs and one current example of each protocol event. |
| H4–H12 | Connect mill ↔ verifier and mill ↔ one buyer over real A2A. Show the corrected PDF reference. The UI can render a version-bound AG-UI approval from a fixture stream. |
| H12–H24 | Replace fixture streams with the gateway. Both buyer sessions show the correct private solo and pooled estimates. The mill can persist one approval and recover it after restart. |
| H24–H36 | Finish the double-approval transaction, decline/expiry/revision paths, role isolation and commission download. Run the independent scenario suite. |
| H36–H44 | Freeze scope. Rehearse the three-browser projector demo and the changed-input PDF. Label all fixture evidence, then fix only issues that block the acceptance run. |
| H44–H48 | Deliver a repeatable three-minute run and mentor handoff. Keep the buyer-initiated intro link and late-joiner policy in Q&A if time is tight. |

**Release check.** The clean-checkout commands the implementation should support are `node --test` and `node tools/demo.mjs`. The automated suite can use a model fixture. The demonstration must identify the extraction mode, exchange real protocol messages and persist the commission. Keep the private signed-in sessions isolated even if the same presenter controls all three. Each PR uses the actual issue number, reports the exact checks run, and closes only its owner’s issue.
