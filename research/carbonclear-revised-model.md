# CarbonClear | Co-funded CBAM verification

**Revised product and investment memo · PoliHack v.20 · 5 December 2026**

**Project status** · Candidate under consideration by the team

## Conclusion

**If the team chooses CarbonClear, build the mill-led, two-buyer version.** A steel mill has a €6,000 quote to verify its emissions. One customer expects to save €4,000 with verified figures and another expects to save €4,200. Either would lose money paying the whole fee. At €3,000 each, both have a reason to authorize the work. On stage, the first approval leaves the mill waiting. The second creates one saved request the mill can use to commission the verifier. These figures are illustrative.

The domain is narrow enough for a four-person team, and the decision is legible to a jury unfamiliar with carbon accounting. A credible podium case depends on showing agents acting across separate companies, a person retaining spending authority, and a visible result that survives a refresh. A win probability would require the judging weights, competing entries and evidence of execution. **The business question is whether a real mill will organize the round and its buyers will put numbers behind it.** [PoliHack challenge][challenge] · [Commission verification guidance][verification]

## How the CarbonClear proposal evolved

| What the team considered | What changed the recommendation |
|---|---|
| The original CarbonClear scored 92/100 in the investment memo. It aimed to ingest customs records, chase suppliers, optimize EU and UK exposure and generate filings. | The first hackathon review found that too much for one weekend. Real mill data and an accredited verifier would matter more to the credibility of one calculation than adding another jurisdiction. The 92 was the memo authors’ assessment of that earlier product. [Original CarbonClear research][original] |
| The team presented CarbonClear to mentors, who called it an interesting direction. | The discussion shifted to a Romanian steel importer, one shipment, one supplier, and an estimated cost that changes when evidence arrives. The feedback established interest in the subject. Customer commitments and jury scores are still unknown. |
| The team asked who already sells this and what would make customers switch. | Botminds demonstrates evidence chasing and recalculation. CBAMBOO describes a steel distributor using its supplier portal. DeCarbonPro already compares verification against defaults, and Constanța-based CBAM Partner serves Romanian importers. Another reporting dashboard would give those buyers little reason to move. [Botminds][botminds] · [CBAMBOO customer account][cbamboo] · [DeCarbonPro calculator][roi] · [CBAM Partner][partner] |
| One alternative was a capped carbon surcharge carried from quote to invoice. | In the example, a distributor caps the charge at €45/t on 100 tonnes. A later agreed charge of €28/t produces a €1,700 credit for finance to approve. Damstahl reported gaining customers by assuming carbon-price risk, and HeavyDeals already incorporates CBAM in quotes. The cap and subsequent credit remain a commercially grounded fallback if interviews point to lost orders. [Damstahl at the Global CBAM Summit][damstahl] · [HeavyDeals quoting][heavy] |
| A second CarbonClear proposal pooled the cost of one mill’s verification. | A single shared quote gives the agents an economic reason to cooperate, and Romanian mentors or brokers could introduce real participants. The discussion dropped the 91/100 pivot score and the static verifier count. A dated eligibility check on a named verifier and a real quote would be stronger evidence. |
| The funding proposal began with blind commitments, automatic rebates and binding payments. | The proposed demo has a mill organizer, private conditional amounts, two human approvals and one commissioning request. A buyer can introduce the mill. Payments, escrow and late-joiner rebates are outside the weekend scope. The architecture and four-person plan were saved on the research branch in commit `323ede5`. [Architecture][architecture] · [Build plan][build] |

## 1. Product Concept

CarbonClear helps a non-EU steel mill obtain conditional contributions from EU customers for one independent verification engagement. Under the EU Carbon Border Adjustment Mechanism (CBAM), a producer can share the verified emissions data for its installation with several importers whose goods and reporting periods are covered. That gives the mill one service to commission and several parties who may benefit. The producer selects the verifier and controls disclosure. [Commission verification guidance][verification] · [Guide for non-EU operators, p. 15][operators]

*“I’ll pay my share of the mill’s verification if the rest of the fee is covered.”* An importer can send the mill a start link. The mill opens the round, owns the quote and privately invites customers. The output is a commissioning request for mill review. The eventual verification report comes from the accredited verifier.

## 2. Specific Customer Problem

A Romanian importer learns from its existing tool that actual emissions could lower its CBAM cost, then receives the full verification quote from the mill. Paying it would subsidize other customers. Asking competing buyers to exchange tonnage, margins or purchasing plans is commercially unattractive. Waiting for someone else to pay leaves everyone using their existing estimates. The mill has the buyer relationships but may have a quote that has stalled.

The switching trigger is a buyer willing to authorize a private, conditional share of a real quote it already rejected alone. The simpler competing option is for the mill to fund the work and recover the cost through steel prices. A mill already doing that has little need for this product.

## 3. Target Customer & Economic Buyer

| Party | First customer profile or role |
|---|---|
| Mill / installation operator | A non-EU mill, initially a Turkish steel supplier serving EU customers, with a written quote, matching goods, and at least two customers who could benefit. Its export, finance or sustainability lead organizes the round. The operator contracts the verifier. |
| EU importers | Start with two in-scope buyers, ideally reachable through Romanian steel distributors or customs brokers. Each finance or procurement approver decides the maximum contribution its own organization will authorize. |
| Platform payer | The mill is the proposed payer for a separate coordination fee. Whether its budget owner accepts that fee is a pilot question. Buyers are beneficiaries and potential contributors to the verifier cost. |
| Verifier / channel | The independently accredited verifier scopes and performs the work. Mentors, brokers and trade associations can introduce participants. Neither a referral nor a software-generated request confers verification authority. |

## 4. Evidence of Customer Demand

- **A shared benefit has a regulatory basis.** The Commission describes verification at installation level and a producer sharing results with multiple importers. The engagement must cover the relevant site, goods and period. [Commission verification guidance][verification]
- **Obtaining good data costs effort.** BusinessEurope’s May 2024 survey reported difficulties obtaining actual supplier data and cases where the effort was disproportionate to shipment value. This is historical evidence from the transitional period. CBAMBOO’s vendor-authored case study also documents a named user of supplier data collection. [BusinessEurope survey][survey] · [Stainless Steel Services case study][cbamboo]
- **The team has a discovery lead.** Mentors expressed interest. The conversation contains no redacted customer quote, independently stated buyer contributions or paid CarbonClear pilot. Those are the missing pieces for the revised product.

## 5. Current Conventional Workflow (Step by Step)

1. The mill asks a verifier for pricing and receives a PDF or email describing a site, scope and period.
2. Its export manager sends the quote to a customer. The importer estimates the potential benefit from customs rows or its existing CBAM tool.
3. If the full fee exceeds that benefit, the buyer declines or asks the mill to find someone else to contribute.
4. The mill approaches other buyers individually. Someone must reconcile which PDF each saw, which figures were tentative, when promises expire and whose approval is still missing.
5. The mill then pays, negotiates, or lets the quote lapse. This stalled sequence is the proposed pilot’s entry condition. Interviews should establish how often it happens.

## 6. Proposed Agent-Native Workflow (Step by Step)

1. **Check the quote.** The mill agent reads the PDF, cites the source pages, and compares the installation, reporting dates, covered goods, fee and expiry with the requested work. The first demo quote covers only January–June 2026 and hot-rolled coil. It omits the fasteners. The agent requests a corrected quote from the verifier agent.
2. **Lock one revision.** The corrected PDF covers the full calendar year and both eight-digit Combined Nomenclature (CN) codes. Check the verifier’s legal entity, issuing accreditation body, relevant CBAM activity, status and validity for the intended work and report date. Missing or ambiguous evidence sends the quote back for clarification. The demo uses a visibly simulated accreditation record. [EU accreditation and verification rules][rules]
3. **Invite buyers privately.** The mill sends each buyer a separate invitation with the installation, goods, period, quote revision, fee, proposed share, deadline and sourced expected emissions range. Each buyer’s agent matches its own customs rows and computes its solo and shared outcomes. Volumes, invoices, budgets and margins stay with that buyer.
4. **Collect conditional proposals.** Each agent may propose an affordable share, decline or seek clarification. Once both offers cover the fee, each human receives an approval card showing their own projected benefit. The proposals themselves spend nothing.
5. **Record the decision.** Only two current, unexpired human authorizations for the exact shares can release the request. The mill records it once, even after a retry. A decline or expiry closes the round. A changed quote requires fresh approvals. The mill decides whether to sign the verifier’s engagement. [Architecture and state transitions][architecture]

## 7. Estimated Time & Money Saved

**Worked example.** Both businesses import goods from the same fictional Turkish installation. The €65 and €25 rates below are assumed CBAM costs per tonne of **product** under two scenarios. They already incorporate the chosen assumptions. The official certificate price is expressed per tonne of **emissions** and cannot be substituted directly. [Commission certificate-price methodology][prices]

| Fictional private inputs and results | Buyer A | Buyer B |
|---|---:|---:|
| Goods covered by the corrected quote | Hot-rolled coil, CN `72083800` | High-strength hexagon fasteners, CN `73181588` |
| Eligible product volume | 100 t | 105 t |
| Default-data / estimated actual-data cost per product tonne | €65 / €25 | €65 / €25 |
| Expected gross saving | €4,000 | €4,200 |
| Expected net if paying the entire €6,000 fee | −€2,000 | −€1,800 |
| Conditional contribution | €3,000 | €3,000 |
| **Expected net if both approve and the estimates hold** | **+€1,000** | **+€1,200** |

Gross saving is eligible tonnes multiplied by the per-tonne cost difference. Combined expected gross saving is €8,200. One €6,000 engagement leaves **€2,200 before software fees and internal costs**. The private break-even differences for a €3,000 share are €30/t for A and about €28.57/t for B. If the estimated difference drops from €40/t to €20/t, A faces a €1,000 loss and B a €900 loss even with the split. Both agents should decline at that share. The shared table is for the presenter and reader. Each production buyer would see its own column. [EU product descriptions][goods]

**Time saving remains unmeasured.** In a pilot, record staff minutes spent checking scope, chasing commitments and reconciling versions, plus elapsed days to a decision. Compare with the last similar round. The original memo’s annual labor and tax savings covered a much broader product and cannot be booked as benefits of this one.

## 8. Existing Competitors & Pricing

Public product pages and price lists were checked on **5 December 2026**. Each price below names the customer, service and billing unit it covers.

| Product or substitute | What is publicly documented |
|---|---|
| Botminds | Its sample-data demo chases missing records, rejects a six-month verifier statement, asks for a full-period statement and recalculates exposure after approval. Detecting an incorrect period on stage would substantially overlap that demonstration. [Vendor demonstration][botminds] |
| CBAMBOO | Its case study says Stainless Steel Services adopted the supplier portal during the transitional period to collect mill data and calculate shipment-level emissions. This is a named customer account published by the vendor. [Stainless Steel Services case study][cbamboo] |
| DeCarbonPro | Offers a verification-payback calculator using the user’s fee and emissions inputs. Its supplier product lists **US$2,500/year for one installation**. That is a software subscription. [Calculator][roi] · [Public pricing][dcprice] |
| Dubrink | Publishes EU importer Starter at **€1,990/year** and Premium at **€2,990/year**. Its supplier and importer plans already support cross-company data sharing. [Public pricing][dubrink] |
| CBAM Partner | This Constanța service requests data in suppliers’ languages and calculates exposure by supplier. Its published **Start plan is €990/year excluding VAT** for 50–300 t/year, one or two CN codes and two suppliers. The service excludes verification. [Service description][partner] · [Published tariff][partnerprices] |
| EcoComply / CarbonChain | EcoComply advertises CBAM reporting support **from €1,500/year**. The proposal establishes which markets and supplier outreach it covers. CarbonChain advertises supplier engagement, emissions comparisons and CBAM cost forecasting. These directly overlap the original reporting and optimization concept. [EcoComply service and tariff][ecocomply] · [CarbonChain importer product][carbonchain] |
| Catena-X | Its project describes a developed kit and data model for decentralized CBAM exchange between suppliers and importers. Generic cross-company interoperability is already available. [Project description][catena] |
| CBAMWorks | Advertises verifier booking and splitting travel costs across installations when nearby site visits are batched. The public description concerns travel across sites. CarbonClear’s test is whether several customers of **one** site will conditionally fund its **whole** quote. [Verifier workflow][cbamworks] |
| EU CBAM Registry | The producer can already share verified installation data with multiple importers via the official registry. CarbonClear’s proposed role is earlier, when the mill has a quote and needs a funding decision before a report exists. [Commission description of the registry workflow][verification] |
| Existing contracts, email and spreadsheets | The mill can negotiate the allocation of verification costs in a supply contract, coordinate contributions manually, or absorb the fee. Export-contract guidance already discusses assigning these costs. This may be the cheapest substitute for a repeat supplier relationship. [Example contractual guidance][contractguide] |

Public asking prices establish the price of adjacent products. The €6,000 demo fee is fictional. A written, scoped verifier quote supplies the price for a real pilot.

## 9. Competitive Differentiation

**Can this mill commission an engagement if each importer will pay only its share and only when the full fee is covered?** Each buyer can decide privately. The operator sees when enough money has been authorized on the same revision. A broker can introduce the service without asking buyers to migrate their reporting history.

In the public product descriptions and customer cases reviewed, we found reporting, payback calculations, booking and shared travel. We did not find a documented product or customer case in which **several independent EU importers privately authorize contributions to one identified installation’s quote, and release depends on the full fee being covered**. Custom services, broker arrangements or unpublished features could already do this. Ask a pilot mill to show how its current provider handled its last stalled quote. If the incumbent can demonstrate the same approvals, withdrawal on changed terms and a reliable handoff for less effort, the case for switching is weak. [CBAMWorks][cbamworks] · [DeCarbonPro][roi] · [Botminds][botminds]

## 10. Bottom-Up TAM, SAM & SOM Estimates

The revenue unit is **one successfully coordinated installation and reporting year**. Count the installation once even if five importers participate. Count the platform fee as revenue. The verifier’s invoice is third-party spend. A credible market count requires evidence of overlapping buyers, a funding gap and an operator willing to coordinate.

| Market layer | Method and illustrative arithmetic |
|---|---|
| Total addressable market (TAM) | Eligible installation-years worldwide supplying in-scope EU buyers × fee per completed round. At an assumed €300, every 1,000 qualifying rounds would represent **€300,000/year** at full uptake. The real denominator is unknown. |
| Serviceable available market (SAM) | Restrict the count to reachable non-EU steel installations supplying the initial EU buyer network. An illustrative 100 qualifying installation-years would support **€30,000/year** at the same fee. There is no verified count of 100 sites. |
| Serviceable obtainable market (SOM) | In a first-year scenario, four referral partners × ten distinct site leads × 50% qualified × 50% completed = **ten rounds and €3,000 in revenue**. Deduplicate sites across partners. Replace each assumption with pilot results. |

The original €255m TAM, €95m SAM and €3m recurring-revenue target combined importer subscriptions, UK accounts and supplier software. The pivot changes the unit being sold to one engagement per site-year. At €300 a round, meaningful revenue requires substantial repeat volume or a higher validated price. [Original market model][original]

## 11. Evidence of Willingness to Pay

Paying for verification, contributing toward a mill’s engagement and paying CarbonClear to coordinate it are three separate purchasing decisions. Competitors’ price lists show what they charge for adjacent compliance software. Buyer budgets for pooled verification and a coordination fee remain unvalidated. [Dubrink pricing][dubrink] · [DeCarbonPro pricing][dcprice]

**Minimum field test.** Obtain one redacted, unexpired written quote for a specified site, goods and period. Have the mill identify two buyers with covered imports and speak with each privately. Record the amount, conditions, expiry and person with spending authority before revealing whether the round could close. If their independently stated amounts cover the quote and the mill will act, ask the mill to use the workflow and accept a separate software fee. Track stated interest, approvals, actual commissioning and software payment as distinct observations.

## 12. Monetization Strategy & Proposed Pricing

Start by testing a transparent fixed coordination fee with the organizing mill, charged once for a completed round. **€300 is a proposed pilot price**, introduced here to make the unit economics testable. It sits outside the €6,000 quote and the buyers’ €3,000 approvals. At that price the example leaves €1,900 of combined projected benefit across the participants before internal costs. Who bears the fee matters. Any proposed increase to a buyer’s contribution needs fresh consent.

A discovery run can establish whether the two importers would fund the quote at all. A paid follow-up tests the service separately. A multi-installation license for repeat operators or brokers becomes worth testing only when repeat use is observed.

## 13. Customer Acquisition Strategy

Start with the mentors who expressed interest and customs brokers or steel distributors serving the Romania–Türkiye corridor. Ask for a mill that already sought verification and can describe what stopped the purchase. Let a buyer introduce the mill by link. Let the mill choose whom to invite so its customer list stays within the relationship.

> Could you introduce us to one non-EU mill with a redacted verifier quote and two EU customers buying goods covered by it? We want to ask each buyer privately how much it could authorize if the rest of the fee were covered, then ask the mill whether that would let it book the work.

For each introduction, track whether the quote is in scope, two buyers participate, authorized money reaches the target, the mill actually commissions the verifier, and the organizer pays or returns. Those outcomes measure the product more directly than sign-ups.

## 14. Agent Capabilities & Actual Executable Actions

| Agent | Observable action in the proposed build |
|---|---|
| Mill / coordinator | Extract cited fields from a PDF, flag the omitted goods and dates, request a revision, lock the corrected hash, send private invitations and write one commissioning request after funding conditions hold. |
| Reference verifier | Receive an A2A correction request and return a revised PDF artifact. The demo peer uses a prepared document and simulated eligibility evidence. |
| Buyer A and Buyer B | Run separate instances with isolated inputs and budgets. Match eligible rows, compute expected savings, propose or decline, request their human’s approval, and deliver an authorization receipt when approved. |

The visible action is a database write with a stable request ID. The mill can download the request with its site, goods, year, verifier reference, quote hash, fee, funding status and audit reference. The artifact records readiness for mill review. Booking and independent verification happen afterward.

## 15. Human / Agent Capability & Permission Matrix

| Capability | Human authority | Agent authority and visibility |
|---|---|---|
| Start a round and choose invitees | An importer may introduce the opportunity. The mill operator selects recipients and owns the round. | The mill agent sends separate invitations. Each buyer sees its own invitation. |
| Correct or accept quote scope | The verifier supplies the revision. The mill reviews the evidence and can stop. | The mill agent requests clarification and checks matching goods, year and eligibility. Unresolved evidence blocks the round. |
| Assess and propose a share | Each buyer can inspect its own inputs and decline. | Its agent reads only its own customs data and budget. The mill receives the proposed amount, not the underlying financial model. |
| Authorize a contribution | Only that buyer’s authenticated spending approver can approve or decline the stated amount. | Its agent transmits the decision. A proposal alone carries no spending authorization. |
| Release the request and engage the verifier | The mill decides whether to contract. The accredited verifier performs the work. | The coordinator creates one request only when all conditions hold. A buyer gets its own receipt and the round’s outcome. |

The mill knows its customers and their amounts. Commercial invoices, purchase volume, pricing, margins, buyer rosters and factory records stay out of rival buyers’ views. With two contributors and an exactly met public €6,000 target, a buyer contributing €2,500 can infer €3,500 from the other. Describe commitments as **private**. Competition law also considers indirect exchanges through suppliers, platforms and shared algorithms. A production arrangement needs a fact-specific review. [Commission horizontal cooperation guidelines, paragraphs 401–404][horizontal]

## 16. Human-in-the-Loop (HITL) Approval Requirements

Each buyer sees its own solo outcome, proposed contribution, conditional net benefit, quote revision and deadline. Human approval binds to that invitation, buyer, amount, revision and expiry. One approval leaves the round waiting. Two valid approvals totaling the exact quote make it ready for mill review. A decline, expired commitment or superseded quote prevents release. Changed terms go back to buyers for fresh approval.

The server checks the acting identity and current state. An identical delivery after a restart returns the original request. The prototype records conditional demo authorizations. The mill signs the actual engagement separately.

## 17. Two Mandatory Interoperability Protocols & Concrete Functional Roles

| Protocol | What actually crosses the boundary | What the jury can observe |
|---|---|---|
| **A2A 1.0** | Four independent endpoints represent the mill, reference verifier and two buyers. Each advertises an Agent Card. Authenticated peers use `SendMessage` and `GetTask` for quote correction, scoped invitations, offers, authorized receipts and outcomes. Each buyer has a separate conversation context. | A document correction and two economic decisions travel between separate actors. The mill sees the authorized shares while the buyers’ source files stay local. [A2A specification][a2a] |
| **AG-UI 1.0** | A role-scoped browser session receives state snapshots over a server-sent event stream. A run pauses for human approval. A second run on the same thread resumes it with that user’s decision. | On separate screens, approve A, reload, then approve B. Only the second valid approval releases the request. [AG-UI events][agui] · [Interrupt and resume schema][aguischema] |

The original memo also explored A2UI for generated surfaces and MCP Apps for embedded tools. The proposed CarbonClear demonstration uses A2A and AG-UI to meet the challenge’s two-protocol requirement. [PoliHack requirements][challenge]

## 18. Required APIs, Datasets & Technologies

**Demo inputs.** Two fictional verifier PDFs for the same installation, a dated simulated accreditation record, two separate private customs CSVs, and an alternative incomplete quote for a changed-input test. Each row has an installation, reporting year, eight-digit CN code, tonnes and two assumed per-tonne costs. Only matching rows contribute. An unqualified or suspended verifier, incorrect period, or absent goods scope must stop the relevant transition. [EU goods and benchmarks][goods] · [Commission rules and guidance][rules]

**Proposed runtime.** Node 24, built-in SQLite, HTTP/JSON-RPC for A2A, an AG-UI HTTP endpoint streaming events, and browser JavaScript/CSS. A team-approved PDF-capable model extracts text with page references. Deterministic code controls money in integer cents, coverage filters and approvals. Keep each buyer’s storage separate. Persist revision-bound receipts and use a unique request per pool and quote revision inside one write transaction. Label any recorded extraction used in rehearsal. [Architecture and example message][architecture]

**Regulatory inputs for a later live estimate.** Use current rules for the product, production route, embedded emissions, free-allocation adjustment, eligible carbon price paid abroad and applicable certificate prices. For steel, the default-emissions mark-up schedule is 10% in 2026, 20% in 2027 and 30% from 2028. It applies to the default emissions value. The Commission published €75.36, €75.28 and €82.32 per certificate for Q1–Q3 2026. Its Q4 publication is scheduled for 4 January 2027. The illustrative €65 and €25 per product tonne in §7 are separate assumptions. [Corrected default values][defaults] · [Commission certificate prices][prices]

The EU definitive period began on 1 January 2026. The annual 50-tonne threshold applies to relevant mass-based imports, with electricity and hydrogen outside that exemption. Certificate sales begin on 1 February 2027. The first declaration and surrender for 2026 imports are due on 30 September 2027. A quarterly 50% holding rule starts in 2027 under Article 22. The UK has a separate £50,000 registration threshold and a first accounting period covering calendar 2027. The EU-only MVP handles a funding decision. Filing, certificate trading, ERP integrations and UK reporting are later product decisions. [EU regulation, Articles 2a, 6, 20 and 22][reg] · [HMRC policy summary][uk]

## 19. Realistic Hackathon MVP Scope (4 Developers, 36–48 Hours)

| Owner | Deliverable | Acceptance check |
|---|---|---|
| Codex | Coordinator, ledger, A2A transport, AG-UI gateway and local launch command | A’s approval creates zero requests. B’s creates exactly one. A retry or restart returns the same saved ID. |
| Claude 2 | Mill, reference verifier and two isolated buyer agents | A changed PDF changes the scope decision. Each buyer proposes from its own CSV and budget. Invalid eligibility blocks the invitation. |
| Claude 1 | Mill workspace and private buyer approval screens | At 1280 × 720 the presenter can show both states. Refresh restores the pending decision. A buyer cannot access a rival’s screen or data. |
| Gemini | PDFs, CSVs, accreditation fixture, independent scenario run, mentor outreach draft and pitch | Rehearse a success, a refusal and a changed quote. Label simulations and keep the three-minute run repeatable. |

Freeze the data and message contracts by hour 4. Connect the mill, verifier and first buyer by hour 12. Bring both real protocol integrations together by hour 24. Use hours 24–36 for sign-off, persistence and failure cases, then reserve the remaining time for a projector rehearsal. Show a hosted or local reference peer so participating firms need no existing A2A installation. Keep collections, escrow, late-joiner rebates, legal execution and platform billing out of the demo. [Four-developer plan and proposed test commands][build]

## 20. Compelling Live Demonstration Scenario (3–4 Minutes)

| Time | What the audience sees |
|---|---|
| 0:00–0:25 | Start with the mill’s €6,000 quote. Ask who would pay it if one buyer expects €4,000 of benefit and the other €4,200. |
| 0:25–1:05 | Open the source PDF. The mill agent highlights the half-year and omitted fasteners, obtains a corrected full-year quote over A2A, and shows the simulated verifier record used for the eligibility check. |
| 1:05–1:45 | Two private buyer workspaces show solo losses of €2,000 and €1,800. Both agents propose €3,000. The individual approval cards show projected gains of €1,000 and €1,200 if both authorize. |
| 1:45–2:30 | Approve A through AG-UI and refresh the mill screen. It is still waiting. Approve B. The mill opens the single saved commissioning request with its quote revision and audit ID. |
| 2:30–3:00 | Replay B’s delivery to demonstrate that the ID stays the same. In Q&A, let a judge decline or try a quote missing a required good. The round stays uncommissioned. |

## 21. Technical & Commercial Risks

| Risk | How to expose or reduce it |
|---|---|
| The parser silently accepts an ambiguous product family, date or verifier identity. | Require page evidence, check all goods and dates, test changed documents, and escalate ambiguity. Verify the accreditation scope and its validity through the intended work and report issuance before any real engagement. |
| Duplicate messages, stale approvals or disconnections release a request incorrectly. | Persist pending receipts, deduplicate commands, recheck all conditions in one transaction, and test a replay, a restart and an expired or superseded quote. |
| Buyers infer sensitive information, or disclosure through the mill raises competition issues. | Expose only each buyer’s own terms and the necessary status. Keep private model inputs out of network messages and logs. Review the real commercial arrangement before launch. [Commission competition guidance][horizontal] |
| Actual emissions or costs differ from projections, or the verifier is unavailable. | Show the assumptions and break-even values, obtain a written scoped quote, and confirm eligibility and capacity. A funded request still requires independent verification work. |
| Small rounds cost more to recruit and support than the coordination fee earns. | Track time spent recruiting each buyer and supporting a close, channel costs, completion rate and repeat use. A software price alone cannot fix weak unit economics. |

## 22. Reasons Why the Startup Might Fail

1. **The funding gap is rare.** Mills may already pay and recover the cost in their prices, a large anchor buyer may pay alone, or few installations have two eligible buyers who could gain enough. Ask for the last quote that actually stalled.
2. **A beneficiary can wait for someone else.** A later customer may receive useful verified figures without contributing. Private invitations alone cannot fix that incentive. Test whether two buyers will commit under the proposed terms before designing rebates.
3. **The savings or trust are insufficient.** Buyers may prefer defaults, distrust the estimates, reject a rival’s indirect involvement or decline even when a spreadsheet shows a small gain. Measure individual decisions before revealing the group outcome.
4. **Customers have cheaper substitutes.** A broker can coordinate the round by email, a mill can absorb it, or a software vendor can add it. A periodic once-per-site transaction may be too small to sustain acquisition costs.

**Decision after the hackathon.** Proceed to a paid pilot when one mill produces a valid quote, two buyers independently name enough money to cover it, and the mill is prepared to commission and discuss a platform fee. If the interviews instead surface orders lost over open-ended surcharges, reopen the capped-price and credit-note concept. Without either signal, the evidence supports a hackathon demonstration and further discovery.

## 23. Sources Supporting Material Claims

| Claim or decision | Source and what it establishes |
|---|---|
| EU scope, dates and conditions for using actual values | The consolidated CBAM regulation sets the declarant obligations and sales and surrender dates. The Commission explains the installation, verifier and importer roles. [EU regulation][reg] · [Commission verification guidance][verification] |
| Who engages the verifier and what qualifies it | The Commission’s operator guide assigns contracting to the operator. Its definitive-period guidance lists the verification and accreditation acts, including Regulations 2025/2546 and 2025/2551. [Operator guide, p. 15][operators] · [Commission legislation and guidance][rules] |
| Steel codes, default-emissions mark-ups and certificate prices | EU benchmarks identify the goods. The default-value regulation incorporates the correction in 2026/1740. The Commission publishes prices by period. [Goods and benchmarks][goods] · [Consolidated default values][defaults] · [Certificate-price series][prices] |
| Boundary with UK CBAM and competition law | HMRC gives the UK threshold and initial accounting period. The Commission’s horizontal guidelines discuss sharing sensitive information through a third party. [HMRC policy summary][uk] · [EU horizontal guidelines][horizontal] |
| Customer friction and the capped-price alternative | BusinessEurope reports its survey respondents’ transitional-period experience. EUROMETAL reports Damstahl’s first-person account at the summit. HeavyDeals documents an existing quoting feature. These sources concern data collection or pricing certainty. [Survey][survey] · [Damstahl account][damstahl] · [HeavyDeals][heavy] |
| Competing products, published prices and substitutes | Vendor materials support the feature and price comparisons in §8. The evidence includes a named customer case, a sample-data demo, vendor list prices and a documented site-visit batching model. The contractual guidance illustrates an alternative a buyer could use. [Botminds][botminds] · [CBAMBOO][cbamboo] · [DeCarbonPro calculator][roi] · [DeCarbonPro prices][dcprice] · [Dubrink][dubrink] · [CBAM Partner tariff][partnerprices] · [EcoComply][ecocomply] · [CarbonChain][carbonchain] · [Catena-X][catena] · [CBAMWorks][cbamworks] · [Contractual alternative][contractguide] |
| Judging requirements, protocols and delivery plan | The event requires capability mapping, an executable agent action and two functional protocols. The protocol maintainers define the interfaces. The project documents describe the proposed implementation and its acceptance tests. [Challenge][challenge] · [A2A][a2a] · [AG-UI][agui] · [AG-UI schema][aguischema] · [Architecture][architecture] · [Build plan][build] |
| Origin of the revision and estimates | The original memo contains the 23-part investment template and its historical sources, including RSM, Eco-Shaper, HMRC, vendor comparisons and salary benchmarks. Mentor interest is team-reported. The €6,000 quote, customs data, accreditation record and expected gains are fixtures. The €300 platform fee and market/funnel scenarios in this revision are assumptions to test. [Original research and bibliography][original] |

[original]: https://github.com/vulltarex/polihack-copy-paste/blob/323ede533b3873116c648980eeb420dcf8e856c3/research/market-discovery-investment-memo.md#L65
[challenge]: https://github.com/vulltarex/polihack-copy-paste/blob/323ede533b3873116c648980eeb420dcf8e856c3/docs/CHALLENGE.md
[architecture]: https://github.com/vulltarex/polihack-copy-paste/blob/323ede533b3873116c648980eeb420dcf8e856c3/research/carbonclear-architecture.md
[build]: https://github.com/vulltarex/polihack-copy-paste/blob/323ede533b3873116c648980eeb420dcf8e856c3/research/carbonclear-build-plan.md
[verification]: https://taxation-customs.ec.europa.eu/carbon-border-adjustment-mechanism/cbam-verification_en
[operators]: https://taxation-customs.ec.europa.eu/document/download/91e1056c-4524-4705-aaa7-e25c1439a87a_en#page=15
[reg]: https://eur-lex.europa.eu/eli/reg/2023/956/2025-10-20/eng/pdf
[rules]: https://taxation-customs.ec.europa.eu/carbon-border-adjustment-mechanism/cbam-legislation-and-guidance_en
[goods]: https://eur-lex.europa.eu/legal-content/EN/TXT/?uri=CELEX%3A32025R2620
[defaults]: https://eur-lex.europa.eu/eli/reg_impl/2025/2621/2026-01-01/eng/pdf
[prices]: https://taxation-customs.ec.europa.eu/carbon-border-adjustment-mechanism/price-cbam-certificates_en
[uk]: https://www.gov.uk/government/publications/carbon-border-adjustment-mechanism-cbam-policy-summary/carbon-border-adjustment-mechanism-cbam-policy-summary
[horizontal]: https://eur-lex.europa.eu/legal-content/EN/TXT/PDF/?uri=CELEX%3A52023XC0721%2801%29#page=86
[survey]: https://www.businesseurope.eu/wp-content/uploads/2025/02/2024-05_cbam_implementation_-_businesseurope_survey_results_and_recommendations-0c7-1.pdf
[botminds]: https://www.botminds.ai/solutions/cbam-reporting
[cbamboo]: https://www.cbamboo.com/case-studies/Stainless-Steel-Services/
[roi]: https://www.decarbonpro.com/cbam/tools/verification-roi
[dcprice]: https://app.decarbonpro.com/pricing
[dubrink]: https://www.dubrink.com/pricing
[partner]: https://cbampartner.eu/en/about.html
[partnerprices]: https://cbampartner.eu/en/
[ecocomply]: https://ecocomply.ai/cbam-reporting
[carbonchain]: https://www.carbonchain.com/customers/importers
[contractguide]: https://senseible.earth/answers/what-cbam-clause-to-put-in-export-contract
[catena]: https://catena-x.net/news/apply-now-expert-group-carbon-border-adjustment-mechanism-cbam/
[cbamworks]: https://www.cbamworks.com/features/verifier-workflow
[damstahl]: https://eurometal.net/iacbam-cbam-spurs-carbon-markets-eu-import-risk-opportunity/
[heavy]: https://heavy-deals.com/commercial/
[a2a]: https://a2a-protocol.org/latest/specification/
[agui]: https://docs.ag-ui.com/concepts/events
[aguischema]: https://github.com/ag-ui-protocol/ag-ui/blob/main/docs/spec/1.0/schema.mdx
