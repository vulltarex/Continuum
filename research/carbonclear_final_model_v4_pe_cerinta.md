# CarbonClear — FINAL MODEL: Autonomous Supply Chain Recovery & Carbon-Aware Procurement

**Specificație finală înghețată de produs, arhitectură, MVP și pitch · PoliHack v.20 · 5 decembrie 2026**

**Status:** **ÎNGHEȚAT PENTRU IMPLEMENTARE (V4 Final).** Nu se mai deschid iterații conceptuale; progresul se măsoară exclusiv prin funcționalități executabile.

**Pitch:** *CarbonClear keeps factories running — within budget, including the cost of carbon.*

> Acest document consolidează și înlocuiește toate versiunile anterioare (`IDEA.md`, `carbonclear-revised-model.md`, `carbonclear_MODEL_UPDATED.md`, `carbonclear_MODEL_V3.md` și amendamentul `carbonclear_MODEL_V4.md`). Toate cifrele comerciale, rutele, ETA-urile și dovezile de emisii din fixture-uri sunt sintetice și etichetate ca atare.

## 0. Concluzia executivă & Reguli ferme de implementare

CarbonClear este un sistem agentic de **recuperare autonomă a lanțului de aprovizionare** pentru producătorii industriali europeni expuși la perturbări și la costurile CBAM. Când o comandă de oțel este afectată, sistemul interpretează incidentul dintr-o notificare text, interoghează furnizorii de rezervă pre-calificați prin A2A, optimizează comun combinațiile furnizor–rută–cantitate–CBAM, negociază autonom pentru a încadra planul în buget și prezintă omului o decizie explicată, gata de aprobat.

**Scope P0 înghețat:**

* Un singur workflow principal: **recuperarea unei comenzi existente (PO #1042)** pre-populate în SQLite. Nu se construiește fluxul de achiziție inițială.
* **2 roluri LLM** (`Recovery Agent` și `Negotiation Agent`), restul fiind cod determinist.
* **3 supplier peers A2A separați** (`peer_B`, `peer_C`, `peer_D`), cu date și politici izolate.
* **6 tabele SQLite** și **2 protocoale obligatorii P0** (`A2A` + `AG-UI`). `MCP via MCP Apps` rămâne P1 condițional.

**Trei reguli obligatorii înainte de scrierea codului:**

1. **Fără hardcoding în negociere:** Agentul nu favorizează predefinit furnizorul B; analizează flexibilitatea comercială din Faza 1 și poate trimite contraoferte mai multor furnizori (C2 și D1 pot răspunde cu refuz / *firm quote*).
2. **Un singur mecanism de expirare:** TTL real de **15 minute** pe oferte, plus un buton de test `Simulate Quote Expiry` pentru Q&A (fără „ceas dublu” demo vs. live).
3. **Interoperabilitate verificată întâi:** Spike real A2A și AG-UI înainte de dezvoltarea componentelor dependente de ele.

## 1. Purpose — problema, utilizatorul și valoarea

### Ideea într-o frază

CarbonClear transformă o notificare de perturbare a lanțului de aprovizionare într-un plan de recuperare multi-sursă, rerutat, conform cu expunerea CBAM și negociat autonom prin A2A — gata de aprobat de om înainte să se oprească fabrica.

### Problema și contextul 2026

Două presiuni lovesc simultan producătorii europeni de componente metalice și auto:

1. **Perturbări industriale severe:** În martie 2026, Reuters relata reducerea capacității siderurgice nominale a Ucrainei cu **−81%** față de 2013 (de la 42,5 la 8 milioane de tone anual). Când un furnizor pică, o fabrică europeană rămâne cu câteva zile de stoc, iar costul opririi liniei depășește rapid economia de achiziție.
2. **Costul real al carbonului (CBAM):** De la 1 ianuarie 2026, regimul definitiv CBAM penalizează importurile fără emisii verificate, putând face ca un furnizor cu preț de bază mai mic să depășească bugetul total la vamă.

### Rezolvare convențională vs. Agent-Native (CarbonClear)

* **Cum se rezolvă convențional:** Echipa de achiziții primește alerta pe e-mail/telefon, verifică manual stocul în ERP/Excel, sună și trimite e-mailuri individuale către furnizori alternativi, estimează separat transportul și taxa CBAM (sau le ignoră sub presiune) și renegociază prin zeci de mesaje, în timp ce stocul fabricii se epuizează.
* **Cum se rezolvă cu CarbonClear (Agent-Native):** Alerta intră direct în workflow-ul persistent; agenții interpretează impactul asupra stocului, interoghează în paralel panelul de furnizori pre-calificați prin A2A, optimizează comun combinațiile furnizor–rută–CBAM, negociază autonom încadrarea în buget și prezintă omului un singur plan validat spre aprobare (HITL), reducând reacția de la zile la zeci de secunde.

### Clientul inițial

* **Segment:** producători industriali europeni (Tier-1 / Tier-2 automotive, metalurgie) dependenți de materii prime importate, cu furnizori de rezervă pre-calificați și cost ridicat al opririi producției.
* **Utilizator:** manager de achiziții / supply chain (`Achizitor`).
* **Aprobator:** responsabil financiar sau persoană cu autoritate comercială (`Aprobator financiar`).
* **Cumpărător economic propus:** director de operațiuni sau procurement (de validat comercial).

## 2. Ancorarea CBAM (2026) — rigoare fără pretenții legale false

CBAM a intrat în perioada definitivă la **1 ianuarie 2026**, cu pragul anual de 50 t pentru importurile bazate pe masă (electricitatea și hidrogenul sunt excluse din excepție). Pentru valorile implicite relevante oțelului, markup-ul este de 10% în 2026, 20% în 2027 și 30% din 2028 — aplicat **valorii implicite a emisiilor**, nu direct taxei finale. Prețurile certificatelor publicate pentru Q1–Q3 2026 sunt €75,36; €75,28 și €82,32 / t CO₂ (per tonă de emisii, nu per tonă de produs).

### Scope-ul CBAM în P0

* Un singur cod CN: `72083800` (oțel laminat la cald), specificație tehnică fixă, anul 2026.
* **Calificarea tehnică $\neq$ dovezi CBAM:** Un furnizor pre-calificat poate avea loturi disponibile cu status diferit al dovezilor de emisii. În fixture, **C** oferă un lot asociat unei linii EAF cu dovezi simulate de instalație/perioadă/proces (€25/t produs estimat), iar **D** oferă un lot asociat unei linii BOF fără dovezi verificate utilizabile (€65/t produs estimat). Nu echivalăm automat EAF cu verificat sau BOF cu neverificat.
* **B (depozit regional UE):** marfa este deja pusă în liberă circulație în UE, deci generează **€0 obligație CBAM suplimentară** pentru cumpărător (nu înseamnă oțel fără emisii în amonte).
* Calcul determinist în cenți pe baza ratelor configurate explicit ca ipoteze; rezultatul este denumit **obligație CBAM estimată**, nu declarație oficială sau calcul juridic garantat.

## 3. Diferențiere competitivă și poziționare (2026)

Piața trebuie analizată onest pe trei categorii, evitând afirmații depășite despre competitori:

| Categorie | Exemple relevante (2026) | Realitate de piață & implicație |
|---|---|---|
| **CBAM / carbon compliance** | CBAMBOO, Dubrink, CarbonChain, EcoComply, CBAM Partner, DeCarbonPro | Raportarea și comparațiile CBAM nu sunt diferențiatori suficienți singuri. |
| **SCRM & Supply Chain Recovery** | **Prewave**, Resilinc, Everstream Analytics | **Atenție:** în 2026, Prewave promovează deja orchestrare multi-agent, analiză de stocuri, cuantificarea impactului perturbărilor și planuri de mitigare. Nu afirmați că competitorii fac „doar alerte”. |
| **Direct Materials & Autonomous Negotiation** | Tacto, Didero, LightSource, Pactum, Keelvar, SAP Ariba | Sourcing-ul AI și negocierea autonomă există deja pentru enterprise și cicluri standard de procurement. |

**Diferențiatorul de demonstrat:** un workflow specializat pentru producătorii industriali europeni care conectează într-o singură execuție **recuperarea operațională (stoc/downtime)**, **optimizarea comună furnizor–rută**, **expunerea CBAM**, **negocierea comercială autonomă A2A** și **aprobarea controlată HITL**. Unicitatea absolută și disponibilitatea de plată rămân ipoteze de validat post-hackathon.

## 4. Modelul decizional și scenariul economic V4 (înghețat)

### 4.1 Intrări și constrângeri obligatorii (hard constraints)

* **PO #1042 (preexistent):** 500 t oțel laminat la cald (`CN 72083800`), furnizor inițial Ucraina indisponibil integral; dovezi separate de eliberare autorizată pentru cele 500 t (agentul NU anulează automat PO-ul vechi).
* **Producție:** stoc inițial ziua 0 = **100 t**; consum constant = **50 t/zi**; orizont = zilele **0–11** (12 zile); cost ipotetic de oprire = **€80.000/zi**; **buget comercial autorizat = €380.000** (include CBAM estimat, nu include pierderea de producție).
* **Reguli tari:** material și furnizor pre-calificați; rută deschisă și capacitate suficientă (C1 și C2 împart același lot de 300 t, nu se dublează); exact 500 t înlocuite în multipli de 50 t; max. 2 furnizori, 1 rută/furnizor; livrare finală până în ziua 8; oferte neexpirate și confirmate.

**Principiu critic de modelare:** *Nu orice plan care provoacă downtime este nefezabil.* Sistemul urmărește separat trei flag-uri: `withinBudget`, `continuity` și `confirmed`. Dacă nu există un plan cu 0 zile de oprire în buget (de ex. la buget €370.000), alternativele comerciale accesibile cu oprire temporară (de ex. B+C1 la €369.500, 2 zile oprire) rămân propuneri de fallback valide, nu sunt aruncate ca `NO_FEASIBLE_PLAN`.

### 4.2 Candidați și aritmetică verificată (`validate_fixture.py`)

Monedă EUR, stocare în cenți întregi. `deliveredPriceCentsPerT` include deja transportul.

| Candidat | Max tone | ETA (început zi) | Preț livrat €/t (înainte de negociere) | CBAM estimat €/t |
|---|---:|---:|---:|---:|
| **A** — referință manuală (non-UE, non-A2A) | 500 | Ziua 6 | €665 | €25 |
| **B1** — depozit regional UE | 200 | Ziua 1 | **€860** *(negociat → €820)* | €0 |
| **C1** — furnizor non-UE, lot EAF verificat, rută standard | 300 | Ziua 8 | €660 | €25 |
| **C2** — același lot C, rută expres | 300 | Ziua 5 | €685 | €25 |
| **D1** — furnizor non-UE, lot BOF valori implicite | 300 | Ziua 5 | €665 | €65 |

| Plan evaluat | Înainte de negociere | După negociere (B = €820/t) | Zile oprire | Cost economic total (cu downtime) | Rol în demonstrație |
|---|---:|---:|---:|---:|---|
| **A** — referință manuală | €345.000 | €345.000 | 4 (zilele 2–5) | €665.000 | Eliminat de **simularea de stoc / downtime** |
| **B + C1** — ruta lentă | €377.500 | €369.500 | 2 (zilele 6–7) | €529.500 | Eliminat de **optimizarea comună furnizor–rută** |
| **B + D1** — emisii implicite | €391.000 | €383.000 | 0 | €383.000 *(> €380k)* | Eliminat de **CBAM + plafon buget** *(fără CBAM: €363.500)* |
| **B + C2** — ruta expres | €385.000 *(> €380k)* | **€377.000** | **0** *(1 zi buffer)* | **€377.000** | **CÂȘTIGĂTOR** — deblocat doar prin **negociere A2A** |

* **Efectul negocierii A2A:** reducere de **€8.000** (de la €385.000 → €377.000; orice preț negociat pentru B $\le$ €835/t deblochează planul, calculat intern, niciodată trimis furnizorului).
* **Beneficiu economic net estimat față de A:** **€288.000** (€665.000 − €377.000; economia de €8.000 este deja inclusă, nu se adună de două ori).
* **Cazuri limită Q&A:** la buget €370.000, B+C1 (€369.500, 2 zile downtime) devine cel mai bun fallback fezabil (€135.500 mai bun decât A); la B max 150 t, nu există plan de continuitate în 2 furnizori.

## 5. Arhitectura Agent-Native — 2 roluri LLM, restul determinist

| Componentă | Responsabilitate | Implementare |
|---|---|---|
| **Orchestrator** | State machine, SQLite, dedupe evenimente, AG-UI interrupt/resume, revalidare | Cod determinist (backend principal) |
| **Recovery Agent** | Interpretează notificarea text nestructurată, verifică dovezile de eliberare PO, cere clarificări, declanșează Discovery A2A | **Agent LLM** cu tool calling |
| **Negotiation Agent** | Analizează flexibilitatea comercială, trimite contraoferte A2A (către unul sau mai mulți furnizori), interpretează condiții text | **Agent LLM** cu tool calling |
| **Sourcing & Route Tools** | Filtrează catalogul pre-calificat, furnizează rutele candidate (ex. C1/C2) și disponibilitatea | Unelte deterministe *(MCP via MCP Apps în P1)* |
| **CBAM & Plan Optimizer** | Calculează costul landed + CBAM, simulează stocul zilnic (zilele 0–11), enumeră combinațiile | Funcție deterministă (cenți întregi) |
| **Policy Gateway** | Construiește payload-urile outbound din câmpuri permise; blochează scurgerea bugetului, marjelor și downtime-ului | Cod determinist (fără acces LLM direct la rețea) |
| **Supplier Peers B, C, D** | Organizații externe simulate cu stoc, rute și praguri comerciale private | **3 procese A2A separate** (`peer_B/C/D.json`) |

```mermaid
flowchart TD
  E[Notificare text incident] --> O[Orchestrator + SQLite]
  O --> R[Recovery Agent LLM]
  R --> S[Sourcing & Route Tools]
  R --> G[Policy Gateway]
  G <-->|A2A Faza 1: Discovery paralel| P_ALL[Supplier Peers B / C / D]
  S --> OPT[CBAM + Plan Optimizer]
  G --> OPT
  OPT --> N[Negotiation Agent LLM]
  N --> G
  G <-->|A2A Faza 2: Targeted Bargaining| P_ALL
  G --> V[Reoptimizare & Validare]
  V --> O
  O <-->|AG-UI: SSE + HITL Interrupt/Resume| U[Browser UI]
  S -. P1 Conditional: MCP Apps .-> U
```

## 6. Recovery workflow — diagnostic și tratarea incertitudinii

1. **Incident (P0):** Notificare text nestructurată privind oprirea liniei de laminare aferente PO #1042 + confirmarea eliberării celor 500 t. Recovery Agent extrage entitatea, cantitatea afectată și certitudinea.
2. **Guardrail (P0):** Dacă notificarea este ambiguă sau lipsește confirmarea eliberării cantității din PO-ul vechi, agentul trece în `NEEDS_CLARIFICATION` și cere intervenție umană; nu comandă dublu pe baza unui zvon.
3. **Extensii P1:** `ROUTE_BLOCKED` (păstrează furnizorul și caută altă rută înainte de a schimba fabrica) și `PARTIAL_SUPPLY_FAILURE` (recalculează doar diferența rămasă).

## 7. Negociere A2A în două faze (fără hardcoding)

**Faza 1 — Availability & Quote Discovery (paralel):**
Recovery Agent declanșează automat RFQ-uri neangajante către B, C și D. Payload-ul public conține materialul, cantitatea, destinația, fereastra de livrare și `rfq_id`. Fiecare peer răspunde cu stoc, rute, preț livrat orientativ, dovezi CBAM per lot și condiții comerciale (ex. B indică tarif spot de €860/t cu flexibilitate la preluarea întregului lot; C și D pot indica tarife ferme).

**Optimizare preliminară:**
Optimizatorul enumeră toate combinațiile valide (inclusiv C+D). Identifică faptul că există planuri accesibile cu downtime (B+C1), dar `NO_CONTINUITY_PLAN_WITHIN_BUDGET` (B+C2 = €385.000 > €380.000). Planurile de continuitate peste buget sunt păstrate ca ținte de negociere, nu ca planuri aprobabile.

**Faza 2 — Targeted Bargaining & Term Confirmation:**
Negotiation Agent primește candidații și plafonul intern calculat, analizează flexibilitatea comercială și trimite contraoferte structurate (poate negocia cu mai mulți furnizori; C2/D1 pot returna `FIRM_QUOTE / REJECT`). B evaluează propria politică privată și poate accepta condiționat (ex. €820/t pentru 200 t întregi, expediere imediată **după** aprobare), contraoferi sau refuza. Maximum o rundă suplimentară în P0.

**Reoptimizare, latență și expirare:**

* Optimizatorul rulează din nou exclusiv pe ofertele **confirmate**.
* Țintă de design: **2–4 apeluri LLM critice** per run, pentru a menține timpul de execuție compatibil cu demo-ul live.
* **Un singur mecanism de expirare:** TTL real de **15 minute** de la emiterea ofertei + buton `Simulate Quote Expiry` pentru testarea în Q&A.

## 8. Capability Mapping, Drepturi pe Roluri și HITL

Tabelul de mai jos răspunde direct cerinței obligatorii de **Capability Mapping**, delimitând capabilitățile exercitate de **Doar User** vs. **Amândoi (User + Agent)** și drepturile exacte ale fiecărui rol de utilizator și agent:

| Capabilitate | Cine o poate exercita | Achizitor (User) | Aprobator financiar (User) | Recovery Agent | Negotiation Agent | Supplier Peers (B/C/D) | Permisiuni & limite |
|---|---|---|---|---|---|---|---|
| Definire buget maxim (€380k), stoc, consum și politică de criză | **Doar User** | Editare (în limitele rolului) | Editare / aprobare plafon | Doar citire | Nu vede bugetul raw | Fără acces | Agenții nu pot modifica pragurile financiare |
| Confirmare eliberare / anulare PO inițial (#1042) | **Doar User** | Inițiază / încarcă dovada | Aprobă | Citește dovada | Fără acces | Confirmă doar disponibilitatea proprie | Agentul nu anulează niciodată un PO autonom |
| Interpretare incident & declanșare recuperare | **Amândoi (User + Agent)** | Poate injecta alertă / opri rularea | Inspectează | Diagnostichează autonom alerta text | Fără acces direct | Fără acces | Incident ambiguu → agentul cere clarificare (`NEEDS_CLARIFICATION`) |
| Evaluare rute, calcul CBAM, simulare stoc & comparație planuri | **Amândoi (User + Agent)** | Inspectează / poate testa scenarii | Inspectează | Invocă tool-urile deterministe | Primește shortlist-ul intern | Furnizează propriile oferte & rute | Calcule 100% deterministe; datele private rămân interne |
| Trimitere RFQ & negociere oferte neangajante (A2A) | **Amândoi (Agent execută, User controlează)** | Poate opri sau ajusta constrângerile | — | Declanșează Discovery | Negociază contraoferte sub Policy Gateway | Răspund / contra-ofertează / refuză | Doar payload-uri validate; bugetul și costul de oprire nu ies în A2A |
| Aprobare plan final de recuperare & autorizare achiziție | **Doar User (HITL)** | Aprobă sub plafonul de rol | Aprobă peste plafonul de rol | Doar propune | Fără acces | Confirmă termenii ofertei proprii | Legată strict de `plan_id + revision + expiry` |
| Creare / actualizare PO-uri locale & audit în SQLite (CRUD) | **Agent / Backend (condiționat de User)** | Declanșează prin aprobare | Declanșează prin aprobare | Actualizează status `AT_RISK` | Salvează oferte | Fără acces | Scriere PO tranzacțională și idempotentă **exclusiv** după aprobarea HITL |

* Aprobarea HITL este legată strict de `plan_id`, `revision/hash`, oferte, cantități, rol și expirare. Orice modificare a unei oferte invalidează aprobarea.
* Mesajele primite de la furnizori sunt tratate ca date neîncrezătoare, nu instrucțiuni care pot modifica politica agentului.

## 9. Interoperability — protocoale și rolul lor în aplicație

Aplicația integrează funcțional **2 protocoale obligatorii P0** (`A2A` + `AG-UI`), cu `MCP via MCP Apps` ca extensie P1 condițională:

| Protocol | Prioritate | Frontieră traversată | Rolul funcțional în aplicație (de ce este necesar) |
|---|---|---|---|
| **A2A** | **P0** | Agentul cumpărătorului ↔ 3 procese supplier independente (`peer_B`, `peer_C`, `peer_D`) | Comunicarea are loc între organizații diferite care nu își partajează baza de date și nu își expun bugetele sau marjele interne. A2A oferă frontieră reală de protocol, `Agent Cards` separate și schimb structurat (`SendMessage`) pentru Discovery, contraoferte, refuzuri și confirmări de termeni. |
| **AG-UI** | **P0** | Orchestrator ↔ Interfața web (Browser) | Recuperarea durează zeci de secunde și implică o decizie financiară obligatorie. AG-UI transmite progresul agenților în timp real (stream live) și permite *interrupt/resume* nativ pentru aprobarea umană (HITL), cu restaurarea exactă a stării și reviziei la refresh. |
| **MCP via MCP Apps** | **P1 condițional** | Aplicație/agenți ↔ Serviciu de rute/risc | Expune uneltele de evaluare a rutelor și o resursă UI încorporată (`ui://`) pentru vizualizarea rutelor. **Regulă:** dacă nu este integrat real până la înghețarea codului, nu se revendică și nu apare ca badge pe Slide 6. |

## 10. Execuție, persistență (6 tabele SQLite) și contracte

### Stări principale

```text
PO inițial:
CONFIRMED → AT_RISK → RECOVERY_AUTHORIZED_LOCAL / STILL_AT_RISK

Recovery workflow:
DETECTED → DIAGNOSING → DISCOVERY → OPTIMIZING → BARGAINING
  → REVALIDATING → AWAITING_APPROVAL → COMMITTED_LOCAL
  ↘ NEEDS_CLARIFICATION / NO_FEASIBLE_PLAN / TIMED_OUT / REJECTED
AWAITING_APPROVAL → DISCOVERY (ofertă expirată sau revizie schimbată)
```

### Schemă minimă SQLite (6 tabele)

1. `requests` — specificație material, stoc, consum, buget, cost oprire.
2. `orders` — PO #1042 pre-populat + PO-uri locale de înlocuire (`parent_order_id`, `recovery_plan_id`, `line_id` unic).
3. `offers` — furnizor, rută, cantitate, preț, CBAM estimat, revizie, `expires_at` (TTL 15 min), status.
4. `recovery_plans` — incident, `raw_notice`, stare, revizie, `plan_lines` JSON, `metrics` JSON.
5. `approvals` — `plan_id`, `revision`, actor, decizie, `idempotency_key`.
6. `audit_log` — evenimente, mesaje redactate, timestamps, rezultate.

Tranzacția SQLite la aprobare revalidează revizia, bugetul, expirarea și cantitatea eliberată, apoi creează cele două PO-uri locale cu chei de idempotență. Refresh-ul și retry-ul returnează aceleași ID-uri fără dublare.

## 11. Structura Pitch-ului final & Live Demo (6 slide-uri, 180 secunde)

Majoritatea timpului este rezervată demonstrației live. Pentru a evita timpii morți cât timp rulează apelurile LLM, incidentul se declanșează imediat după Slide 2, iar conținutul din Slide 3 se explică peste rularea live de Discovery/Negociere.

| Slide | Timp | Conținut și livrare |
|---|---|---|
| **Slide 1 — Hook** | 15s | *„Your steel supplier just shut down. Your factory has 48 hours before production stops. What happens next?”* — CarbonClear: Keep factories running. |
| **Slide 2 — Why now** | 20s | Două presiuni simultane: **−81%** capacitate siderurgică nominală a Ucrainei vs. 2013 (Reuters, mart. 2026: 42,5 → 8 Mt/an) + **CBAM definitiv** din 1 ian. 2026. Contrast scurt: manual vs. agent-native. |
| **Slide 3 — From alert to action** | *(peste demo)* | CarbonClear transformă notificarea într-un plan negociat, verificat și gata de aprobat. Se explică în timp ce rulează live Discovery & Negocierea A2A. |
| **Slide 4 — LIVE DEMO** | 110s | PO #1042 activ (2 zile stoc, buget €380k) → incident text → Discovery paralel → tabel unic (A pică pe downtime, C1 pe rută, D pe CBAM+buget) → negociere A2A de −€8.000 → plan B+C2 (€377k, 0 zile oprire) → aprobare HITL + PO-uri locale + refresh. |
| **Slide 5 — Business impact** | 15s | Scenariu ilustrativ: **4 → 0 zile** oprire producție, buget respectat, **€288k** beneficiu economic net estimat. |
| **Slide 6 — Business & closing** | 20s | Clienți țintă: producători industriali europeni dependenți de importuri. Model: SaaS per fabrică + integrare furnizori existenți. Rolul protocoalelor (`A2A` cross-company + `AG-UI` HITL; `MCP` doar dacă e implementat real). Slogan final. |

**Pregătit pentru Q&A:** tăiere buget la €370.000 (fallback automat pe B+C1 cu 2 zile downtime), reducere stoc B la 150 t, buton `Simulate Quote Expiry`, dovada absenței bugetului în payload-urile A2A.

## 12. Real vs. simulat — limitele hackathonului

| Real de implementat (P0) | Simulat / preconfigurat explicit |
|---|---|
| Interpretare LLM a notificării și strategie de negociere | Incident, dovezi de eliberare PO, catalog pre-calificat |
| Comunicație A2A reală între buyer și 3 peers independenți | Politici comerciale, stocuri, ETA și dovezi CBAM ale peers |
| Optimizator determinist, simulare stoc, costuri în cenți | Rate CBAM (€25/€65 per t produs) și cost downtime (€80k/zi) |
| AG-UI interrupt/resume, revalidare, persistență SQLite | Roluri locale demo, fără contracte legale sau plăți reale |

**Exclus din P0:** flux complet de achiziție inițială, scraping web, ERP, monitorizare live a conflictelor, declarație CBAM XML, autentificare enterprise, escrow/plăți, cofinanțarea verificării CBAM, multi-fabrică.

## 13. Plan de execuție — 4 dezvoltatori (orientat pe cod executabil)

| Rol | Prima prioritate (orele 0–4) | Livrabil P0 (Definition of Done) |
|---|---|---|
| **Dev 1** | Spike AG-UI (`interrupt` → `refresh` → `resume`) + SQLite cu PO #1042 | Orchestrator, state machine, persistență, idempotență, audit trail |
| **Dev 2** | Spike A2A real (buyer ↔ `peer_B`) + `peer_C/D` cu *firm quote* | 2 roluri LLM, Policy Gateway, A2A 2-phase, negociere ne-hardcodată |
| **Dev 3** | Portare `validate_fixture.py` ca optimizator determinist + integrare UI/AG-UI | Optimizator + CBAM + rute C1/C2 + UI conectat la stream-ul live |
| **Dev 4** | Layout UI static (tabel unic, timeline, card HITL) + schelet pitch 6 slide-uri | Interfață lizibilă `1280×720`, teste E2E, validare comercială, repetiții pitch |

**Jaloane:**

* **H0–H4:** Spike A2A + AG-UI funcțional; vertical slice cu un singur peer.
* **H4–H12:** Flux complet PO #1042 → incident → Discovery B/C/D → optimizator → negociere → aprobare → 2 PO-uri locale.
* **H12–H24:** Edge-cases (buget €370k, B=150 t, expirare, refuz, refresh/retry), polish UI.
* **H24+:** Repetiții cronometrate (< 3 min), verificare badge-uri pitch, P1 (MCP Apps / rută blocată) doar dacă P0 este 100% stabil.

## 14. Acceptance Criteria — checklist P0 înainte de jurizare

- [ ] A2A și AG-UI rulează conform SDK-urilor reale, nu endpoint-uri ad-hoc.
- [ ] Notificarea text pe PO #1042 declanșează automat Discovery A2A fără click manual suplimentar; textul ambiguu duce în `NEEDS_CLARIFICATION`.
- [ ] Negocierea nu este hardcodată pe B; C2/D1 pot fi interogați și pot returna refuz/*firm quote*.
- [ ] Fixture-ul de referință produce exact: A (€665k, 4 zile), B+C1 (€369,5k, 2 zile), B+D1 (€383k, respins de CBAM+buget), B+C2 (€385k → €377k după negociere, 0 zile, €288k beneficiu net estimat).
- [ ] Buget €370k selectează fallback-ul B+C1 (nu crash și nu etichetat fals ca nefezabil); B=150 t raportează corect lipsa planului de continuitate.
- [ ] Bugetul maxim (€380k), costul de oprire și ofertele rivale nu apar în niciun payload outbound A2A.
- [ ] Expirarea (TTL 15 min sau `Simulate Quote Expiry`) și modificarea unei oferte invalidează aprobarea.
- [ ] Aprobarea HITL scrie exact două PO-uri locale; retry și refresh păstrează aceleași ID-uri; PO #1042 nu este anulat automat.
- [ ] Demo-ul complet este repetat sub 3 minute pe `1280×720`, cu toate datele simulate etichetate clar.

## 15. Validare post-hackathon & viziune comercială

* **Model propus:** SaaS per fabrică pentru producători europeni dependenți de materii prime importate, cu strat ușor peste ERP și adaptor *A2A-native + portal/e-mail* pentru furnizorii care nu rulează încă propriii agenți.
* **De validat în teren:** pilot cu o fabrică cu istoric de întreruperi și panel de furnizori pre-calificați; măsurarea timpului de recuperare, a costului incremental și a disponibilității furnizorilor de a răspunde structurat.
* **Extensie ulterioară:** cofinanțarea verificării CBAM pentru furnizorii strategici care pierd comenzi din cauza valorilor implicite.

## 16. Proveniență și kit de implementare

### Kitul tehnic V4 (`carbonclear_V4_implementation_kit.zip`)

* `buyer_fixture.json`, `peer_B.json`, `peer_C.json`, `peer_D.json` (izolate per proces).
* `a2a_application_examples.json`, `a2a_sendmessage_example.json`.
* `expected_results.json`, `validate_fixture.py` (validator aritmetic independent, fără dependențe externe).

### Surse de referință

* [Reuters (martie 2026) — capacitatea siderurgică a Ucrainei](https://www.reuters.com/)
* [Comisia Europeană — EU CBAM legislație și prețuri certificate](https://taxation-customs.ec.europa.eu/carbon-border-adjustment-mechanism/cbam-legislation-and-guidance_en)
* [A2A Protocol Specification (v1.0)](https://a2a-protocol.org/v1.0.0/specification/)
* [AG-UI Protocol Events](https://docs.ag-ui.com/concepts/events)
* [Model Context Protocol (MCP)](https://modelcontextprotocol.io/)