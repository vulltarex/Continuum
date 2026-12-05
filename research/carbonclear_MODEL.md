# CarbonClear — Copilot Multi-Agent de Achiziții Reziliente (CBAM + Risc + Negociere)

**Specificație unificată de produs, cercetare și arhitectură · PoliHack v.20 · 5 decembrie 2026**  
**Status:** Versiune consolidată (combină feedback-ul mentorilor din `IDEA.md` cu cercetarea legislativă, competitivă și tehnică din `carbonclear-revised-model.md`).

---

## 1. Ideea într-o frază

**CarbonClear** ajută managerul de achiziții al unei fabrici europene să cumpere materie primă din afara UE (oțel, aluminiu) la cel mai bun raport **cost total real / risc operațional**, printr-o echipă de agenți care caută furnizori, calculează determinist taxa CBAM (emisii implicite vs. verificate), evaluează riscul rutelor în timp real, negociază autonom cu agenții furnizorilor prin A2A și replanifică automat lanțul de aprovizionare atunci când apare o criză (ex. un furnizor lovit de conflict).

---

## 2. Problema & Ancorarea Legislativă (2026)

### De ce este problema critică acum
Din **1 ianuarie 2026**, mecanismul **EU CBAM** a intrat în perioada definitivă. O fabrică europeană care importă peste pragul de **50 tone/an** de oțel (ex. cod CN `72083800` – oțel laminat la cald, sau `73181588` – organe de asamblare) nu mai poate alege furnizorul doar după prețul pe tonă:
- **Costul ascuns al emisiilor:** Dacă furnizorul nu are emisii verificate independent, importatorul plătește pe baza **valorilor implicite (default)**, care au un markup penalizator de **+10% în 2026**, **+20% în 2027** și **+30% din 2028**.
- **Impact financiar real:** La prețurile oficiale ale certificatelor CBAM publicate de Comisia Europeană pentru Q1–Q3 2026 (**€75,36**, **€75,28**, respectiv **€82,32 / tona de CO₂**), diferența dintre un furnizor cu emisii verificate și unul pe valori implicite poate schimba complet clasamentul ofertelor (ex. €25/t produs vs. €65/t produs).
- **Riscul de întrerupere a lanțului (exemplul mentorilor):** Un furnizor ieftin devine extrem de scump dacă lanțul se rupe. Dacă un combinat din Ucraina este bombardat și exportul se oprește, fabrica cumpărătoare (ex. un producător auto precum BMW sau un furnizor Tier-1 din România) rămâne fără metal și pierde sume uriașe din oprirea producției.

### Cum se rezolvă convențional vs. CarbonClear
- **Convențional:** Analistul de achiziții cere oferte pe e-mail, le pune în Excel, estimează transportul și taxa CBAM manual (sau deloc), evaluează riscul geopolitic „din experiență” și negociază prin zeci de mesaje. Când apare o criză, tot procesul se reia de la zero, sub presiune maximă.
- **Cu CarbonClear:** Achizitorul introduce cererea (material, cod CN, cantitate, termen, buget) și setează **ponderea Cost vs. Risc**. Agenții caută furnizori, verifică eligibilitatea/emisiile CBAM, calculează riscul rutelor, negociază în paralel prin A2A strict sub buget și aduc omului o decizie gata de aprobat. La apariția unei perturbări, agenții reacționează automat și propun alternativa deja negociată.

---

## 3. Diferențiere Competitivă (De ce nu suntem „încă un dashboard CBAM”)

Cercetarea de piață (verificată la 5 decembrie 2026) arată că piața de **raportare și colectare date CBAM** este deja aglomerată:
- **CBAMBOO, Dubrink (€1.990–€2.990/an), EcoComply (de la €1.500/an), CBAM Partner Constanța (€990/an), CarbonChain, Botminds** acoperă deja raportarea, portalurile de furnizori și colectarea de dovezi post-factum.
- **DeCarbonPro** oferă calculatoare de ROI pentru verificare; **CBAMWorks** face booking de verificatori; **Catena-X** oferă schimb de date descentralizat.

**Avantajul CarbonClear:**
1. **Acționăm ÎNAINTE de comandă, nu la raportare:** Transformăm taxa CBAM dintr-o obligație contabilă într-un factor de decizie în timp real, combinat cu prețul, transportul și riscul de rută.
2. **Negociere multi-agent cross-company (A2A):** Agenții negociază efectiv cu agenții furnizorilor fără a expune bugetul sau marjele interne ale cumpărătorului.
3. **Reziliență autonomă la crize:** Sistemul nu doar raportează problema, ci redeschide sourcing-ul, recalculează CBAM-ul și negociază un furnizor de rezervă în câteva zeci de secunde.
4. **Extensie de produs (Viziune / Fazare):** Pentru furnizorii ieftini care nu au încă emisii verificate (și sunt penalizați de markup-ul CBAM), platforma poate integra ulterior mecanismul de **co-finanțare a verificării CBAM** (unde mai mulți cumpărători împart costul unui verificator acreditat, ex. €6.000 împărțit la 2 cumpărători).

---

## 4. Arhitectura Multi-Agent & Capability Mapping

Pentru a răspunde cerinței mentorilor (sistem cu mai mulți agenți specializați) și rigorii tehnice din cercetare (calcule deterministe, confidențialitate, persistență), sistemul este compus din **6 componente/agenți**:

| Agent / Componentă | Rol și responsabilități | Protocol / Unelte |
|---|---|---|
| **1. Agent Coordonator** | Primește cererea omului, orchestrează pașii, gestionează starea în SQLite, declanșează replanificarea la perturbări și cere aprobări HITL. | **AG-UI 1.0** spre interfață |
| **2. Agent de Sourcing** | Interoghează catalogul de furnizori (ex. Ucraina, Turcia, India, Egipt), apelează unealta CBAM și serverul de risc, apoi clasează ofertele dinamic după ponderea Cost/Risc aleasă de firmă. | Catalog furnizori, Unealta CBAM, MCP Risc |
| **3. Unealta CBAM & Eligibilitate** *(deterministă)* | Calculează exact taxa CBAM (în cenți/întregi, fără LLM): compară emisii verificate vs. valori implicite cu markup-ul anului (10% în 2026) și verifică validitatea acreditării verificatorului. | Cod determinist (fără LLM) |
| **4. Server MCP de Risc al Rutelor** | Evaluează fiecare rută (vreme, condiții de drum, tip transport, zone de conflict) într-un scor determinist de risc și randează harta/tabelul rutelor direct în UI. | **MCP + MCP Apps** (`ui://`) |
| **5. Agent de Negociere** | Trimite cereri de ofertă și contraoferte în paralel către primii 2 furnizori clasați. Respectă strict plafonul de buget (verificat în cod, nu doar în prompt). | **A2A 1.0** (`SendMessage` / `GetTask`) |
| **6. Agenți Furnizori** *(organizații externe simulate)* | Instanțe independente (ex. combinat Ucraina, combinat Turcia). Răspund cu preț, stoc, termen și status emisii; acceptă, refuză sau fac contraofertă după propria politică internă. | **A2A 1.0** (Agent Cards separate) |

---

## 5. Matricea de Permisiuni, Confidențialitate & HITL

Respectă principiile de **Privacy-by-Design** și ghidurile Comisiei Europene privind concurența (datele sensibile nu circulă între companii):

| Capabilitate | Achizitor (om) | Aprobator financiar (om) | Agenții CarbonClear | Agent Furnizor (extern) | Limite / Reguli HITL |
|---|:---:|:---:|:---:|:---:|---|
| Definește cererea (cod CN, tone, termen, buget) | Da | Citește | Nu | Nu | — |
| Setează raportul Cost vs. Risc | Da | Da | Nu (doar aplică) | Nu | Ponderea aparține exclusiv firmei |
| Caută și clasează furnizori | Poate inspecta | Citește | Da (Sourcing) | Nu | — |
| Calculează taxa CBAM & riscul rutelor | Citește | Citește | Da (Determinist) | Nu | Aceleași date $\rightarrow$ același rezultat |
| Negociază preț/termen prin A2A | Poate opri | — | Da (sub buget) | Răspunde | Bugetul maxim e verificat determinist în cod |
| Vede bugetul intern și marjele cumpărătorului | Da | Da | Da | **NU** | Prin A2A pleacă doar oferta, niciodată bugetul |
| Aprobă comanda finală (creare PO în DB) | Da (sub plafon) | Da (peste plafon) | **NU** (doar propune) | Confirmă | **HITL obligatoriu**, idempotent |
| Schimbă furnizorul după o perturbare | Aprobă | Aprobă (peste plafon) | Replanifică & propune | — | **HITL obligatoriu** |

---

## 6. Protocoale de Interoperabilitate

Aplicația depășește cerința minimă de 2 protocoale, integrând 3 protocoale cu roluri funcționale clare:

1. **A2A 1.0 (Agent-to-Agent):**
   - **Ce trece granița:** Mesaje reale JSON-RPC (`SendMessage`, `GetTask`) între Agentul de Negociere al cumpărătorului și instanțele separate ale Agenților Furnizori (fiecare cu propriul `Agent Card`).
   - **De ce A2A:** Sunt companii diferite care nu își oferă acces la bazele de date interne și nu își dezvăluie bugetul sau prețul minim de vânzare.
2. **MCP + MCP Apps:**
   - **Ce trece granița:** Serverul MCP de risc al rutelor expune uneltele de evaluare (vreme, transport, zone de conflict) și o interfață vizuală `ui://` încorporată direct în aplicație, care afișează rutele și scorul lor de risc.
3. **AG-UI 1.0:**
   - **Ce trece granița:** Flux SSE (Server-Sent Events) între Coordonator și interfața web. Transmite progresul agenților în timp real, pune execuția pe pauză pentru aprobarea umană (HITL interrupt) și o reia cu decizia utilizatorului (resume), supraviețuind la refresh-ul paginii.

---

## 7. Acțiuni Executabile & Rigoare Tehnică

Nu afișăm doar text generat de LLM; sistemul execută acțiuni reale, verificabile:
- **Negociere A2A multi-rundă** între servicii separate, vizibilă în timp real.
- **Operații CRUD persistente (SQLite):** Crearea comenzii de achiziție (PO) cu ID stabil, marcarea comenzii ca `AT_RISK` la perturbare și crearea comenzii de înlocuire cu istoric de audit complet.
- **Idempotență și persistență:** Un refresh de pagină sau o retrimitere a aprobării nu dublează comanda și nu pierde starea negocierii.
- **Calcule financiare deterministe:** Sumele, taxa CBAM și verificarea încadrării în buget sunt calculate în cod determinist (cenți/întregi), eliminând halucinațiile LLM.

---

## 8. Scenariul Live Demo („Wow Flow” — 2–3 minute)

1. **Cererea (0:00–0:25):** Achizitorul unei fabrici de piese auto din România cere **500 t de oțel laminat la cald (`CN 72083800`)**, cu termen de livrare, buget maxim și slider-ul Cost vs. Risc setat inițial spre cost.
2. **Sourcing + CBAM + Risc MCP App (0:25–0:55):** Agentul de sourcing aduce 4 furnizori (ex. Ucraina, Turcia, India, Egipt), arătând defalcarea completă: preț/tonă + transport + **taxa CBAM** (evidențiind diferența dintre emisii verificate vs. implicite cu markup +10%) + **scorul de risc al rutei** în vizualizarea MCP App (`ui://`). Mutarea slider-ului Cost/Risc schimbă clasamentul pe loc.
3. **Negociere A2A & Aprobare HITL (0:55–1:30):** Agentul de negociere poartă runde în paralel prin A2A cu primii 2 furnizori. Oferta optimă (combinatul din Ucraina, preț bun + emisii verificate) intră în cardul de aprobare AG-UI. Achizitorul aprobă; comanda este salvată în SQLite (se face refresh pentru a dovedi persistența).
4. **Momentul „Wow” — Perturbarea (1:30–2:15):** Prezentatorul declanșează evenimentul de criză: *fabrica furnizorului din Ucraina este lovită, ruta se închide*. Pe ecran, riscul rutei sare în roșu, comanda devine `AT_RISK`, iar agenții pornesc automat: redeschid sourcing-ul, recalculează CBAM-ul pentru alternativa din Turcia, negociază noul preț prin A2A și pregătesc o singură decizie pentru om.
5. **Aprobarea Schimbării (2:15–2:45):** Achizitorul aprobă furnizorul alternativ. Noua comandă este salvată cu istoricul complet al deciziei (audit trail).

---

## 9. Real vs. Simulat & Ce NU facem în Hackathon

| Componentă | Real (implementat) | Simulat / Pregătit pentru demo |
|---|---|---|
| **Calcul CBAM** | Formulă deterministă cu markup-uri (10%/20%/30%) și prețuri oficiale Q1–Q3 2026 | Datele de emisii ale furnizorilor (marcate clar ca date demo) |
| **Risc rute (MCP)** | Server MCP real + vizualizare `ui://` + formulă deterministă de risc | Răspunsuri meteo/rută din cache (fallback sigur) + tabel static zone de conflict |
| **Negociere (A2A)** | Servicii separate comunicând prin A2A 1.0 | Politicile interne ale furnizorilor (preț minim, stoc, strategie contraofertă) |
| **Perturbare & PO** | Reacția autonomă a agenților + salvare CRUD în SQLite | Declanșarea crizei (buton prezentator); fără plăți reale sau contracte legale |

**Strict în afara scope-ului (NU facem):** autentificare/login (rolurile se schimbă din UI pentru demo), generare declarație oficială CBAM XML, plăți/escrow, scraping web live pentru catalogul de furnizori.

---

## 10. Plan de Execuție (4 Dezvoltatori, 36–48 ore)

| Rol / Owner | Livrabile principale | Criteriu de acceptare (Done) |
|---|---|---|
| **Dev 1 (Backend / Orchestrare)** | Coordonator, baza de date SQLite (PO + audit), gateway AG-UI (SSE + interrupt/resume), infrastructură A2A. | Aprobarea creează exact 1 comandă; refresh-ul păstrează starea; perturbarea declanșează replanificarea automată. |
| **Dev 2 (Agenți Sourcing & Negociere)** | Agent Sourcing, Unealta CBAM deterministă, Agent Negociere (A2A client), 2–3 Agenți Furnizori (A2A servers). | Bugetul nu pleacă niciodată în mesajele A2A; negocierea converge în 2–3 runde; schimbarea datelor schimbă clasamentul. |
| **Dev 3 (MCP Risc & Frontend)** | Server MCP Risc Rute + vizualizare MCP App (`ui://`), UI Achizitor (slider Cost/Risc, feed negociere A2A, carduri HITL, buton perturbare). | Rezoluție 1280×720 curată pentru proiector; slider-ul actualizează clasamentul instant; UI-ul MCP App randează rutele. |
| **Dev 4 (Date, Scenarii & Pitch)** | Catalog furnizori credibil (coduri CN reale, emisii verificate vs. implicite), fixture-uri de risc/criză, testare E2E, pitch deck. | Demo repetabil sub 3 minute; toate datele simulate sunt etichetate clar; pregătite cazuri de Q&A (ex. refuz ofertă). |

**Jaloane:** Ora 4 – înghețare contracte JSON/A2A/AG-UI; Ora 12 – flux cap-coadă fără criză; Ora 24 – toate cele 3 protocoale integrate + scenariul de perturbare; Ora 36 – persistență, edge-cases și repetiție pe proiector.

---

## 11. Validare, Riscuri & Viziune Post-Hackathon

- **Validare necesară după hackathon:**
  1. Interviuri cu manageri de achiziții din industria auto/metalurgică din România: *ar lăsa un agent să negocieze automat în limita unui buget pre-aprobat?*
  2. Testarea în teren cu un importator real (coridorul România–Turcia): compararea timpului de reacție și a costului total (inclusiv CBAM) pe o comandă reală.
- **Riscuri principale:** Furnizorii reali nu au încă agenți A2A (soluție: oferim un portal/agent „reference peer” găzduit de noi pentru furnizori); datele de emisii reale pot diferi de estimări (soluție: afișăm clar presupunerile și pragul de rentabilitate).
- **Viziune de business:** Piața de ~20.000 de importatori europeni afectați de CBAM (plus Marea Britanie din 2027). Monetizare prin abonament SaaS pentru fabricile importatoare (copilot de achiziții reziliente) + modul opțional de co-finanțare a verificării CBAM pentru furnizorii strategici.