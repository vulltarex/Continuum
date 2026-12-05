# IDEA — CarbonClear (V4)

Status: **ÎNGHEȚAT PENTRU IMPLEMENTARE (V4)**. Specificația completă: [research/carbonclear_final_model_v4_pe_cerinta.md](../research/carbonclear_final_model_v4_pe_cerinta.md).  
Secțiunile 2–5 răspund direct cerințelor obligatorii din [CHALLENGE.md](CHALLENGE.md).

## 1. Ideea într-o frază
**CarbonClear** ajută producătorii industriali europeni (Tier-1/Tier-2 automotive, metalurgie) să evite oprirea fabricii la perturbări de aprovizionare în limitele bugetului cu tot cu CBAM, prin agenți care diagnostichează incidentul, interoghează furnizorii pre-calificați prin **A2A**, optimizează comun furnizor–rută–CBAM–stoc și negociază autonom oferte pregătite pentru aprobare umană (**AG-UI HITL**), spre deosebire de procesul convențional lent prin telefon, e-mail și Excel.

## 2. Purpose
- **Problema:** În 2026, producătorii europeni dependenți de oțel importat (`CN 72083800`) sunt loviți simultan de:
  1. **Perturbări severe de capacitate:** capacitatea siderurgică nominală a Ucrainei a scăzut cu **−81%** față de 2013 (de la 42,5 la 8 Mt/an — Reuters, martie 2026). Când un furnizor pică, fabrica rămâne cu ~48h de stoc, iar oprirea liniei costă zeci de mii de euro pe zi (`€80.000/zi` în scenariul de referință).
  2. **CBAM definitiv (1 ianuarie 2026):** importurile fără emisii verificate suportă penalizări pe valori implicite (+10% markup pe emisii în 2026, prețuri certificate Q1–Q3 2026: `€75,36`–`€82,32/t CO₂`), astfel încât un furnizor aparent mai ieftin poate depăși bugetul la vamă.
- **Cum se rezolvă convențional:** Echipa de achiziții primește alerta pe e-mail/telefon, verifică manual stocul în ERP/Excel, sună furnizorii alternativi unul câte unul, estimează separat transportul și expunerea CBAM (sau le ignoră sub presiune) și negociază prin zeci de mesaje. Reacția durează zile, ducând la zile întregi de downtime sau depășiri de buget.
- **Cum se rezolvă cu aplicația noastră (Agent-Native):** Notificarea text intră direct în workflow-ul persistent al `PO #1042`. `Recovery Agent` interpretează impactul și verifică dovada de eliberare a cantității; declanșează în paralel RFQ-uri neangajante **A2A** către 3 furnizori pre-calificați; motorul determinist simulează stocul pe 12 zile și calculează costul landed + CBAM; `Negotiation Agent` negociază autonom contraoferte sub un **Policy Gateway** determinist (fără scurgerea bugetului); omul primește prin **AG-UI** un singur plan validat și explicat spre aprobare (HITL), reducând reacția de la zile la zeci de secunde.

## 3. Capability Mapping

| Capabilitate | Cine o exercită | Achizitor (User) | Aprobator financiar (User) | Recovery Agent (LLM) | Negotiation Agent (LLM) | Supplier Peers B/C/D (A2A) | Drepturi / limite | Necesită aprobare (HITL)? |
|---|---|---|---|---|---|---|---|---|
| Definire buget maxim (`€380k`), stoc, consum și politică | **Doar User** | Editare (în limitele rolului) | Editare / aprobare plafon | Doar citire | Fără acces la plafonul brut | Fără acces | Agenții nu pot modifica pragurile financiare | Nu (acțiune exclusiv umană) |
| Confirmare eliberare / anulare PO inițial (`#1042`) | **Doar User** | Inițiază / încarcă dovada | Aprobă | Citește dovada | Fără acces | Confirmă doar disponibilitatea proprie | Agentul nu anulează niciodată un PO autonom | Da (dacă lipsesc dovezile → `NEEDS_CLARIFICATION`) |
| Interpretare incident & declanșare recuperare | **Amândoi (User + Agent)** | Injectează alertă / poate opri rularea | Inspectează | Diagnostichează autonom alerta text (`record_incident_diagnosis`) | Fără acces direct | Fără acces | Alertă ambiguă / zvon → `NEEDS_CLARIFICATION` | Doar la ambiguitate |
| Evaluare rute, calcul CBAM, simulare stoc & optimizare | **Amândoi (User + Agent)** | Inspectează / poate testa contrafactual ex-CBAM | Inspectează | Invocă tool-urile deterministe | Primește shortlist-ul intern | Furnizează propriile oferte & rute | Calcule 100% deterministe (cenți); datele private rămân interne | Nu (read-only / simulare) |
| Trimitere RFQ & negociere oferte neangajante (A2A) | **Amândoi (Agent execută, User controlează)** | Poate opri sau ajusta constrângerile | — | Declanșează Discovery paralel | Trimite contraoferte & confirmări prin `PolicyGateway` | Răspund / contra-ofertează / refuză | Gateway anti-leak: bugetul (`€380k`), downtime-ul (`€80k/zi`) și ofertele rivale nu ies în A2A | Nu (oferte neangajante cu TTL 15 min) |
| Aprobare plan final & autorizare achiziție | **Doar User (HITL)** | Aprobă `≤ €200k` | Aprobă `> €200k` (obligatoriu pt `€377k`) | Doar propune | Fără acces | Confirmă termenii proprii | Verificată pe server (`403` la depășire prag rol), legată de `plan_id + revision + plan_hash + expiry` | **DA — HITL obligatoriu** |
| Creare / actualizare PO-uri locale & audit în SQLite (CRUD) | **Agent / Backend (condiționat de User)** | Declanșează prin aprobare | Declanșează prin aprobare | Marchează PO #1042 `AT_RISK` | Persistă oferte | Fără acces | Scriere tranzacțională și idempotentă **exclusiv** după aprobarea HITL; PO #1042 nu se anulează | **DA — HITL obligatoriu pentru PO-uri noi** |

**Roluri:**
- **Achizitor (User):** manager de achiziții / supply chain; declanșează sau oprește recuperarea, configurează constrângeri, aprobă până la `€200.000`.
- **Aprobator financiar (User):** autoritate comercială pentru planuri `> €200.000` (de ex. planul câștigător `B+C2` de `€377.000`).
- **Recovery Agent (LLM):** 2 tool-uri înguste (`record_incident_diagnosis`, `request_human_clarification`); fără acces direct la rețea sau scrieri finale în DB.
- **Negotiation Agent (LLM):** 3 tool-uri înguste (`send_counteroffer`, `request_firm_confirmation`, `conclude_negotiation`); lucrează exclusiv prin `PolicyGateway`, fără acces la bugetul brut.
- **Supplier Peers B, C, D (A2A):** 3 procese externe independente cu politici comerciale private (B depozit UE flexibil la lot întreg 200 t; C furnizor non-UE EAF verificat cu 2 rute C1/C2 pe lot comun de 300 t; D furnizor non-UE BOF valori implicite).

## 4. Agent Execution
Workflow-ul complet, real și verificabil demonstrat live pe comanda pre-populată `PO #1042` (`500 t`, `CN 72083800`):
1. **Diagnostic & Discovery autonom:** Alerta text determină `Recovery Agent` să actualizeze `PO #1042` la `AT_RISK` și să trimită paralel 3 RFQ-uri **A2A v1.0** către `peer-b`, `peer-c`, `peer-d` (fără click suplimentar). Pe o notificare ambiguă, agentul se oprește în `NEEDS_CLARIFICATION`.
2. **Optimizare deterministă & Negociere A2A în 2 faze:** Motorul determinist evaluează toate combinațiile (`A`, `B+C1`, `B+D1`, `B+C2`, `C+D`) și constată că niciun plan cu 0 zile downtime nu intră inițial în buget (`B+C2 = €385.000 > €380.000`). `Negotiation Agent` analizează flexibilitatea comercială și negociază autonom prin A2A (C2/D1 pot răspunde `FIRM_QUOTE`; B acceptă condiționat `€820/t` pentru întregul lot de `200 t`), reducând planul `B+C2` cu **`€8.000`** (`€385.000 → €377.000`).
3. **HITL Interrupt/Resume & CRUD tranzacțional idempotent:** Prin **AG-UI 1.0**, orchestratorul intră în *interrupt* de aprobare. Aprobarea de către `Aprobator financiar` rulează o singură tranzacție SQLite `BEGIN IMMEDIATE` care revalidează revizia, `plan_hash`, bugetul și TTL-ul de 15 minute, creează atomic **exact 2 PO-uri locale** (`200 t` B1 + `300 t` C2), trece `PO #1042` în `RECOVERY_AUTHORIZED_LOCAL` și salvează jurnalul de audit (persistent la refresh, idempotent la retry).

## 5. Interoperability

| Protocol | Prioritate | Rolul în aplicație |
|---|---|---|
| **A2A v1.0** (`@a2a-js/sdk`) | **P0 (obligatoriu)** | Leagă agentul cumpărătorului (`PolicyGateway`) de 3 procese externe independente (`peer-b`, `peer-c`, `peer-d`), fiecare cu propriul `AgentCard` (`/.well-known/agent-card.json`) și endpoint JSON-RPC `SendMessage`. Permite descoperire, contraoferte, refuzuri (`FIRM_QUOTE`) și confirmări cross-company fără partajarea bazei de date sau a bugetului intern. |
| **AG-UI 1.0** (`@ag-ui/core`, `@ag-ui/encoder`, `@ag-ui/client`) | **P0 (obligatoriu)** | Leagă orchestratorul de interfața browser printr-un stream SSE tipizat (`POST /ag-ui/run`): transmite în timp real pașii agenților, tool calls și `STATE_SNAPSHOT`, oprește execuția cu `RUN_FINISHED (outcome: interrupt)` pentru decizia HITL și reia workflow-ul cu `resume[]`, restaurând exact starea și revizia la refresh. |
| **MCP via MCP Apps** | **P1 (condițional)** | Extensie opțională (`apps/mcp-routes`) pentru evaluarea rutelor și randarea unui panou interactiv `ui://`. Se integrează și se revendică în pitch **doar** dacă P0 este 100% stabil înainte de code freeze. |

## 6. Validare
- **Validat în research (2026):** date reale de piață și reglementare (Reuters martie 2026 `−81%` capacitate siderurgică Ucraina; regim definitiv EU CBAM 1 ian. 2026, prețuri certificate Q1–Q3 2026; poziționare onestă față de competitori 2026 precum Prewave, Tacto, Pactum, CBAMBOO).
- **De validat comercial post-hackathon (nu revendicăm nevalidat):** disponibilitatea reală de plată (SaaS per fabrică), acceptarea A2A/portal de către panelurile de furnizori și test pilot pe un incident real al unui producător industrial. Toate cifrele comerciale din demo sunt etichetate explicit ca fixture-uri sintetice.

## 7. Momentul wow din demo
Pe un singur ecran `1280×720`, în sub 3 minute: o alertă text declanșează live Discovery A2A paralel → tabelul unic arată cum **A** pică pe `4 zile downtime` (`€665k`), **B+C1** pe rută lentă (`2 zile`), **B+D1** pică pe **CBAM + plafon buget** (`€383k > €380k`, cu comutatorul ex-CBAM arătând inversarea de `€6.000`!), iar negocierea autonomă A2A taie **`€8.000`** din **B+C2** (`€385k → €377k`), livrând **0 zile downtime** și **`+€288.000` beneficiu economic net estimat** → aprobare HITL cu verificare de rol (`Aprobator financiar`), 2 PO-uri locale create atomic și păstrate identice după `F5` refresh.
