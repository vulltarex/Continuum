# AGENTS.md — Ghid comun de dezvoltare pentru Continuum

Citit nativ de Codex; `CLAUDE.md` și `GEMINI.md` îl includ direct. Ține-l concis: fiecare rând intră în contextul fiecărei sesiuni.

## 1. Contextul proiectului
**Continuum** (pachete interne `@carbonclear/*`) este o aplicație web agent-native de recuperare autonomă a lanțului de aprovizionare și achiziție inițială (`RECOVERY` și `SOURCING` pe același motor partajat) pentru oțel laminat la cald (`CN 72083800`).
- **Adevărul autoritativ este codul sursă curent.** Documentația de referință: [README.md](README.md), [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md), [docs/PROTOCOLS.md](docs/PROTOCOLS.md), [docs/IDEA.md](docs/IDEA.md).
- Documentele istorice (`docs/CHALLENGE.md`, `docs/DECISIONS.md`, `research/carbonclear_final_model_v4_pe_cerinta.md`, `research/compliance/**`) și fixture-urile V4 înghețate (`fixtures/buyer_fixture.json`, `fixtures/peers/*.json`, `fixtures/expected_results.json`) se păstrează intacte.
- Nu redenumi pachetele `@carbonclear/*`, simbolurile de cod sau căile interne doar pentru aliniere vizuală la brandul Continuum.

## 2. Arhitectură și granițe de cod
- `packages/shared/**` — contracte TypeScript, scheme Zod A2A/AG-UI/compliance, validare 10-term, hash SHA-256 și interfețe de porturi hexagonale. Orice modificare aici trebuie să păstreze compatibilitatea înapoi și să treacă typecheck-ul tuturor workspace-urilor.
- `packages/optimizer/**` — calcule deterministe în cenți întregi EUR (`MoneyCents`), lookup CBAM, simulare stoc pe 12 zile, enumerare 1–2 furnizori (`MAX_SUPPLIERS_PER_PLAN = 2`), clasificare alternative (`<= 3` neconflictuale), motor determinist de conformitate și verificator read-only EUR-Lex RSS.
- `packages/agents/**` — 3 agenți LLM mărginiți (`RecoveryAgent`, `ComplianceAgent`, `NegotiationAgent` cu function calling Gemini `LIVE` / `REPLAY`) + `ContextualAssistant` strict read-only (0 tool-uri, `readOnly: true`).
- `apps/api/**` — Express `:4000`, endpoint AG-UI 1.0 SSE (`POST /ag-ui/run`), 14 rute REST, orchestrator central (`state-machine.ts`, `recovery-workflow.ts`), `PolicyGateway` (`@a2a-js/sdk`), SQLite (`node:sqlite`, 6 tabele + 2 trigger-e) și tranzacția HITL.
- `apps/peers/**` — 3 procese A2A v1.0 deterministe independente (fără LLM): Peer B (`:4101`), Peer C (`:4102`), Peer D (`:4103`).
- `apps/web/**` — Control Room React 19 + Vite `:5173` (Recovery + wizard 3 pași New Procurement, timeline ritmat, tabele/grafice, Audit/Detail drawers, Ask Continuum).
- `apps/mcp-routes/**` — server MCP + MCP Apps standalone read-only (`:4200`), neconectat în fluxul principal `api`/`web`.

## 3. Reguli inginerești nenegociabile
1. **Calcule deterministe în cenți întregi:** toată aritmetica financiară, CBAM, simularea de stoc și clasamentul planurilor stau exclusiv în cod (`packages/optimizer`), în cenți întregi EUR (`MoneyCents`), niciodată în float sau în promptul LLM.
2. **Capabilități înguste ale agenților:** niciun tool generic de tip „execută orice”. Agenții LLM nu ating SQLite și nu fac apeluri HTTP directe; comunicarea A2A trece strict prin `PolicyGateway`, iar scrierile în DB strict prin `apps/api/src/db/repository.ts`.
3. **Confidențialitate și anti-leak (`PolicyGateway`):** payload-urile outbound A2A se construiesc exclusiv din câmpuri allowlist validate Zod, elimină raționamentul liber (`internalRationale`) și blochează scurgerile de buget, cost downtime, plafon intern sau oferte rivale (`POLICY_LEAK_BLOCKED`). Textul primit de la furnizori este tratat ca date neîncrezătoare (`<untrusted_supplier_quote>`).
4. **Conformitate deterministă și onestitate:** eligibilitatea legală (`PASS` / `BLOCKED` / `EVIDENCE_REQUESTED` / `REVIEW_REQUIRED`) este decisă exclusiv în cod, niciodată de LLM. Favoriții nu pot ocoli niciodată un blocaj de conformitate. Catalogul activ (`fixtures/compliance/rules_catalog.json`) este momentan `UNVERIFIED_DEV_STUB` — nu prezenta `PASS` drept certificare legală. EUR-Lex RSS rămâne strict read-only (`autoRulesCreated: 0`).
5. **Autorizare umană exclusivă (HITL) și RBAC pe server:** nicio comandă de achiziție locală nu se creează fără aprobare umană explicită (`AG-UI resume`), iar `PO-1042` nu se anulează niciodată autonom. Pragurile de rol (`Achizitor ≤ €200.000`, `Aprobator financiar > €200.000`) se verifică obligatoriu pe server.
6. **Integritate tranzacțională și idempotență:** aprobarea HITL rulează într-o singură tranzacție SQLite `BEGIN IMMEDIATE` care revalidează `idempotency_key` + `operation_fingerprint`, `revision`, `plan_hash`, `complianceSnapshotHash`, TTL real de 15 minute pe un singur ceas, toate cele 10 legături comerciale ale ofertelor confirmate și plafoanele de cantitate cross-run (dublate de trigger-ele SQLite).
7. **Fixture-uri V4 înghețate și date realiste:** nu modifica fixture-urile V4 de referință fără motiv explicit și păstrează paritatea cu `tools/validate_fixture.py`. Nu folosi lorem ipsum; etichetează clar datele sintetice și simulările.
8. **Securitate operațională & Git:** nu citi și nu urca `.env*` sau chei API; nu adăuga dependențe noi fără aprobare explicită; lucrează pe branch dedicat (`<tip>/<descriere-scurta>`) fără push direct pe `main` și fără force push; commit-uri mici (`feat:` / `fix:` / `ui:` / `docs:` / `chore:`).

## 4. Verificare înainte de PR
Rulează verificările relevante zonei modificate:
- `npm run typecheck` (și `npm --workspace @carbonclear/mcp-routes run typecheck` dacă modifici `apps/mcp-routes`)
- `npm --workspace @carbonclear/web run build` (dacă modifici frontend-ul sau `packages/shared`)
- `npm test` (sau suitele țintite din `test/**`)
- `npm run validate:fixtures` și `node tools/validate_compliance_catalog.mjs` (dacă atingi fixture-uri sau optimizatorul/conformitatea)
La final, rezumă concis în 3 rânduri ce s-a schimbat și cum se verifică.
