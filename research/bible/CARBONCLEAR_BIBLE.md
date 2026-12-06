# Continuum (fost CarbonClear): Biblia proiectului

**Pentru:** echipa de pitch și oricine răspunde la Q&A tehnic sau de business
**Bază:** implementarea curentă **Continuum** din codul sursă (pachete interne `@carbonclear/*`) + specificația istorică `research/carbonclear_final_model_v4_pe_cerinta.md` + verificarea juridică din `research/compliance/`
**Stil:** ghid complet de domeniu, produs, matematică și arhitectură, explicat clar și onest
**Actualizat:** sincronizat cu implementarea curentă din repository

> **Cum citești documentul.** Partea I te învață domeniul (oțel, achiziții, vamă, CBAM, sancțiuni). Partea II este produsul și modelul de business. Partea III desface fiecare cifră din demo. Partea IV explică arhitectura reală din cod. Partea V acoperă conformitatea, favoriții, alternativele și limitele catalogului activ. Partea VI spune clar ce e real, ce e simulat și ce NU avem voie să spunem. La final ai un **glosar A–Z**. Întrebările dure ale juriului, cu răspunsuri scurte, sunt în [QA_JURY.md](QA_JURY.md).
>
> Convenție: **[V]** = verificat dintr-o sursă primară sau oficială · **[S]** = sintetic, pentru demo · **[I]** = ipoteză comercială nevalidată încă.

---

## 0. Continuum în 60 de secunde

**O frază:** **Continuum** este o aplicație web agent-native care transformă o notificare de perturbare a unui furnizor de oțel (`RECOVERY`) — sau o cerere nouă de achiziție (`SOURCING`) — în până la 3 alternative executabile cu furnizori, rute, conformitate și costul carbonului CBAM incluse, negociate autonom prin A2A și gata de autorizare umană (HITL) înainte să se oprească fabrica.

**Sloganul:** *Continuum — Recover Fast. Stay Compliant. Keep Control.* *(Pachetele npm interne rămân `@carbonclear/*` pentru compatibilitate.)*

**Povestea din demo, simplificat:**
1. O fabrică din UE (ex. lângă Pitești) are o comandă de 500 de tone de oțel laminat la cald (`PO-1042`, `CN 72083800`) afectată de oprirea furnizorului.
2. Fabrica mai are oțel pentru **2 zile** (`100 t` în stoc, consum `50 t/zi`). Fiecare zi de oprire a liniei costă **€80.000** [S].
3. `RecoveryAgent` citește notificarea, verifică dovada de eliberare (la ambiguitate se oprește în `NEEDS_CLARIFICATION`) și marchează `PO-1042` ca `AT_RISK` (nu îl anulează). Orchestratorul trimite în paralel cereri de ofertă (**A2A v1.0** via `PolicyGateway`) către 3 procese deterministe de furnizori (`Peer B`, `Peer C`, `Peer D`).
4. Pe scenariile de conformitate (`demo_recovery_compliance`, `demo_restricted_origin`), motorul determinist verifică 5 dimensiuni de proveniență, iar `ComplianceAgent` solicită autonom prin A2A dovezile lipsă pe lot. Apoi optimizatorul determinist (cod clasic în cenți întregi, `1–2` furnizori) simulează stocul pe 12 zile și calculează costul landed + CBAM.
5. Când niciun plan fără oprire nu intră în bugetul de `€380.000`, `NegotiationAgent` negociază autonom contraoferte neangajante sub `PolicyGateway` (fără scurgerea bugetului), obținând de la Peer B `€820/t` (`−€8.000`).
6. Planul câștigător `B1+C2` (`€377.000`, **0 zile de oprire**) — sau până la 3 alternative pre-confirmate pe scenariile de conformitate — ajunge pe ecran prin **AG-UI 1.0**. Un om cu rolul potrivit aprobă (**HITL**), iar SQLite scrie atomic și idempotent cele 2 PO-uri locale (`CREATED_LOCAL`). Între timp, utilizatorul poate pune întrebări asistentului contextual strict read-only (**Ask Continuum**).

**Cele 3 cifre de ținut minte (scenariul sintetic `v4_frozen`):** **4 → 0 zile de oprire** · **€377.000 ≤ €380.000 buget** · **€288.000 beneficiu economic net estimat** față de varianta manuală [S].

**De ce e „agent-native” și nu un chatbot:** 3 agenți LLM mărginiți (`RecoveryAgent`, `ComplianceAgent`, `NegotiationAgent`) + un asistent contextual read-only (`ContextualAssistant`) lucrează cu tool-uri tipizate peste orchestratorul central: diagnostichează incidente, cer dovezi de conformitate și negociază contraoferte cross-company prin A2A, se opresc în `interrupt` AG-UI pentru autorizare umană și declanșează scrierea atomică de PO-uri locale în SQLite sub verificări server-side.

---

# PARTEA I: Domeniul explicat de la zero

## I.1 Ce vindem, fizic: oțelul laminat la cald (HRC)

**Oțelul** este fier cu puțin carbon (sub ~2%). Se produce pe două căi principale:

| Ruta | Cum funcționează | Emisii CO₂ (ordin de mărime) | De ce contează pentru noi |
|---|---|---|---|
| **BF-BOF** (*Blast Furnace – Basic Oxygen Furnace*, „furnal + convertizor”) | Minereu de fier + cocs (cărbune) se topesc în **furnal** și rezultă fontă, care se transformă în oțel în **convertizor** cu oxigen | Mari: aproximativ 2 t CO₂ per tonă de oțel | Peer D are un lot BOF. Fără date verificate, plătește CBAM după **valori implicite** (mai mari) |
| **EAF** (*Electric Arc Furnace*, „cuptor cu arc electric”) | Topește **fier vechi (scrap)** cu electricitate | Mult mai mici, mai ales cu energie verde | Peer C are un lot EAF cu dovezi de emisii verificate (simulate) |

> Capcană la Q&A: **nu** spunem „EAF = curat/verificat, BOF = murdar/neverificat”. Ce contează pentru CBAM este dacă **există dovezi verificate pentru lotul respectiv**. De aceea fixture-ul spune explicit că statusul dovezilor e per lot.

**De la oțel lichid la produs:**
1. Oțelul lichid se toarnă și se solidifică (asta e momentul **melt and pour**, „topire și turnare”) în **bramă** (*slab*), un bloc gros și lat.
2. Brama se reîncălzește și trece printr-un **laminor** (*rolling mill*), cilindri care o subțiază.
3. Dacă laminarea se face la cald (peste ~900°C), rezultă **oțel laminat la cald** (*hot-rolled*). Dacă se înfășoară, e o **bobină** (*coil*), de unde abrevierea **HRC** = *Hot-Rolled Coil*.
4. HRC-ul e materia primă pentru ștanțare (piese de caroserie, structuri), țevi, construcții metalice. Se poate prelucra mai departe (decapat, laminat la rece, zincat).

**Heat number („numărul șarjei”):** fiecare topitură de oțel are un număr unic. Așa se urmărește lotul înapoi până la cuptorul și țara unde a fost topit. Apare pe certificatul de calitate (MTC) și e esențial în regulile noi din 2026.

**EN 10025:** standardul european pentru oțeluri de construcții laminate la cald. „Calificarea tehnică” a unui furnizor înseamnă că materialul lui respectă specificația cerută (compoziție, rezistență). Asta e o cerință **comercială/tehnică**, nu juridică.

## I.2 Codul CN: „CNP-ul” unui produs la vamă

**CN = Combined Nomenclature** (Nomenclatura Combinată a UE): un cod de 8 cifre care spune vămii exact ce produs importi. Primele 6 cifre sunt mondiale (**HS** = *Harmonized System*, gestionat de Organizația Mondială a Vămilor), ultimele 2 sunt europene. Peste ele vine **TARIC** (10 cifre), baza de date a UE cu taxe, cote și măsuri pe fiecare cod.

**CN 7208 38 00, citit pe bucăți:**

| Cifre | Înseamnă |
|---|---|
| `72` | Capitolul 72: fontă, fier și oțel |
| `7208` | Produse laminate plate din fier sau oțel nealiat, lățime ≥ 600 mm, laminate la cald, neplacate și neacoperite |
| `7208 3x` | În rulouri (bobine), doar laminate la cald (fără alte prelucrări) |
| `7208 38 00` | Grosime **≥ 3 mm și < 4,75 mm** |

De ce contează codul: **toate** regulile (CBAM, cote, sancțiuni, melt-and-pour) se aplică pe coduri CN. Am verificat în textele oficiale că 7208 38 00 intră sub **toate cele 4 regimuri** (vezi I.6 și Partea V).

## I.3 Lanțul de aprovizionare (supply chain) și fabrica

- **Supply chain (lanț de aprovizionare):** drumul materialelor de la mină la produsul finit: minereu → oțelărie → distribuitor → fabrica de piese → fabrica de mașini.
- **OEM** (*Original Equipment Manufacturer*): producătorul final al mașinii (Dacia, BMW, VW).
- **Tier-1 / Tier-2:** furnizorii OEM-ului. **Tier-1** livrează direct OEM-ului (ex. un sistem complet de caroserie), **Tier-2** livrează Tier-1-ului (ex. piese ștanțate din HRC). **Clientul nostru țintă este Tier-1/Tier-2 și metalurgia.**
- **Stoc (inventory) și consum:** câte tone ai în depozit și câte consumi pe zi. Ziua 0 = 100 t, consum 50 t/zi, deci ajunge **2 zile**.
- **Buffer / stoc de siguranță:** rezerva care te protejează de întârzieri. „1 zi de buffer” înseamnă că în cel mai strâmt moment mai ai stoc pentru o zi.
- **Downtime (oprirea liniei):** zilele în care fabrica nu poate produce pentru că nu are material. Costă enorm: muncitori plătiți degeaba, penalități de la client (un Tier-1 care oprește linia unui OEM poate plăti penalități uriașe), livrări ratate. În demo e **€80.000/zi** [S], un cost ipotetic, dar realist ca ordin de mărime pentru o linie industrială.
- **Just-in-time / lean:** filozofia de a ține stocuri mici ca să nu blochezi bani. E eficientă când totul merge și fragilă când pică un furnizor. De aceea o fabrică poate rămâne cu „48 de ore de stoc”.
- **Lead time / ETA** (*Estimated Time of Arrival*): în câte zile ajunge marfa. În demo, „ETA ziua 5” înseamnă că marfa e disponibilă **la începutul** zilei 5.
- **Continuitate:** un plan e „de continuitate” dacă linia nu se oprește nicio zi.

## I.4 Achizițiile (procurement): vocabularul cumpărătorului

- **Procurement / achiziții:** departamentul care cumpără materiale. **Direct materials** = ce intră în produs (oțel), **indirect** = pixuri, IT, servicii.
- **Achizitor (buyer / procurement manager):** omul care gestionează comenzile și furnizorii. E **utilizatorul** nostru.
- **Aprobator financiar:** persoana cu autoritate să angajeze sume mari (director financiar sau comercial). La noi, orice plan peste **€200.000** cere acest rol.
- **PO** (*Purchase Order*, comandă de achiziție): documentul prin care cumperi oficial. **PO #1042** = comanda inițială de 500 t din Ucraina. Când e „confirmat”, ambele părți s-au angajat.
- **Eliberarea PO-ului (release):** dovada că furnizorul vechi renunță la (sau nu mai poate livra) cantitatea, ca să nu ajungi să plătești de două ori. **Agentul nu anulează niciodată singur un PO**: anularea are consecințe juridice (contract, penalități).
- **RFQ** (*Request for Quotation*): cererea de ofertă. „Am nevoie de 300 t de CN 72083800, livrare la Pitești până în ziua 8. Ce prețuri și termene ai?”
- **Quote / ofertă:** răspunsul furnizorului. Poate fi:
  - **indicativă** (orientativă, negociabilă),
  - **fermă** (*firm quote*: „ăsta e prețul, nu negociez”). C și D dau oferte ferme,
  - **spot** (preț pentru o livrare imediată, pe piața de azi), opus prețului de **contract** (stabilit pe termen lung). B oferă preț spot.
- **Neangajant (non-binding):** o ofertă sau o cerere care nu te obligă juridic. Agentul nostru are voie să trimită singur doar mesaje neangajante. Ce angajează bani cere un om.
- **TTL** (*Time To Live*) / valabilitatea ofertei: o ofertă expiră. La noi, **15 minute**. După expirare, planul trebuie revalidat.
- **Contraofertă (counteroffer):** „Ne dai €800/t în loc de €860/t?”. Furnizorul poate accepta, refuza sau propune altceva.
- **Lot:** o cantitate concretă dintr-o producție. **Lot comun:** C1 și C2 sunt **aceeași marfă (300 t)** pe două rute diferite. Nu poți lua 300 t pe C1 *și* 300 t pe C2.
- **Rută:** cum ajunge marfa (camion, tren, navă). C1 = mare + tren, standard, ziua 8. C2 = coridor expres, ziua 5, mai scump.
- **Preț livrat (delivered price):** prețul care include transportul până la tine. În fixture, `deliveredPriceCentsPerT` include deja transportul.
- **Incoterms:** regulile internaționale care spun cine plătește transportul și asigurarea și unde se transferă riscul. **FOB** (*Free On Board*) = vânzătorul te duce până pe navă în portul lui. **CFR** (*Cost and Freight*) = vânzătorul plătește și transportul până în portul tău. **DAP** (*Delivered At Place*) = vânzătorul livrează la adresa ta, fără vama de import. Noi lucrăm direct cu **preț livrat**, ca să simplificăm.
- **Landed cost:** costul total al mărfii ajunse la poarta fabricii: preț + transport + taxe (la noi: **+ CBAM estimat**).
- **Cost economic total:** landed cost **+ costul opririi** (zile de downtime × €80.000). Este cifra care arată adevărata pierdere.
- **Buget comercial autorizat (€380.000):** cât are voie achizitorul să cheltuiască pe recuperare, **inclusiv CBAM**, **fără** pierderea de producție.
- **Furnizor pre-calificat:** un furnizor deja verificat tehnic și comercial (audit, mostre, contract-cadru). În realitate nu poți cumpăra oțel de la oricine în 2 zile: îl iei de la cei pe care i-ai calificat dinainte. **Furnizorii B, C, D sunt deja pre-calificați.**
- **Furnizor de rezervă (backup / dual sourcing):** furnizorul pe care îl ai pregătit pentru când pică cel principal.
- **Depozit regional / stockist / service center:** distribuitor care ține oțel în stoc în UE. E mai scump, dar livrează în 1 zi. Acesta este **B**.
- **Negociere / bargaining:** discuția de preț. **Plafonul intern** (cât am putea plăti maxim) **nu se spune niciodată furnizorului**, altfel pierzi toată puterea de negociere.

## I.5 Vama și comerțul exterior

- **Import:** intrarea unei mărfi din afara UE pe **teritoriul vamal al UE**. Cine face importul este **importatorul** (sau un **reprezentant vamal**/**broker vamal** în numele lui).
- **Punere în liberă circulație:** momentul în care marfa a trecut prin vamă, s-au plătit taxele și poate circula liber în UE ca orice marfă europeană. Marfa lui **B este deja în liberă circulație**: altcineva a importat-o și a plătit tot, iar noi o cumpărăm ca pe o marfă din UE.
- **Originea mărfii:** țara unde marfa a fost „obținută sau transformată substanțial”. Atenție: **originea ≠ țara din care pleacă vaporul ≠ țara unde e înregistrată firma**. De aceea în upgrade urmărim **5 dimensiuni de proveniență** (vezi V.2).
- **Taxă vamală / tarif:** procent din valoare plătit la import.
- **Contingent tarifar / cotă (TRQ, *Tariff Rate Quota*):** o cantitate care intră cu taxă mică sau zero. **Peste cotă** plătești o taxă mare. Din 2026, pentru oțel, peste cotă se plătesc **50%** (vezi I.6).
- **Antidumping:** taxă suplimentară pe importurile vândute sub prețul normal (subvenționate sau „aruncate” pe piață).
- **Safeguard (măsură de salvgardare):** protecție temporară a industriei UE la creșteri bruște de importuri. Safeguard-ul UE pe oțel a expirat pe 30 iunie 2026 și a fost înlocuit de **Regulamentul (UE) 2026/1384** [V].
- **Sancțiuni (măsuri restrictive):** interdicții politice. Pentru noi contează Regulamentul **833/2014**, care interzice oțelul rusesc [V].
- **EUR-Lex:** site-ul oficial cu toată legislația UE. **JO / OJ** = *Jurnalul Oficial al UE*, unde se publică legile. Un regulament se citează „(UE) an/număr”, ex. 2023/956.
- **Regulament vs. directivă:** **regulamentul** se aplică direct în toate statele. **Directiva** trebuie transpusă în legi naționale. CBAM e regulament.
- **Regulament de punere în aplicare (implementing regulation):** act al Comisiei care detaliază un regulament de bază (ex. 2026/1963 detaliază ce dovezi cere 2026/1384).

## I.6 CBAM: taxa de carbon la graniță, explicată complet

### De ce există CBAM
- **EU ETS** (*Emissions Trading System*, sistemul european de comercializare a certificatelor de emisii): fabricile poluante din UE trebuie să cumpere **certificate (EUA)** pentru fiecare tonă de CO₂ emisă. Prețul e de ordinul **€70–90/t CO₂** în 2026.
- Asta face oțelul european mai scump decât cel din țări fără preț pe carbon. Riscul e **carbon leakage** („scurgerea de carbon”): producția fuge din UE în țări cu reguli mai slabe, emisiile globale nu scad, iar UE pierde industria.
- **CBAM** (*Carbon Border Adjustment Mechanism*, mecanismul de ajustare a carbonului la frontieră) **egalizează** costul: importatorul plătește la graniță pentru CO₂-ul „încorporat” în marfă, ca și cum ar fi fost produsă în UE.

### Pe ce se aplică
- Pe mărfuri din **6 sectoare**: fier și oțel, aluminiu, ciment, îngrășăminte, hidrogen, electricitate (Anexa I din Reg. (UE) 2023/956) [V].
- **Capitolul 72 (fier și oțel) e inclus aproape integral**, deci **CN 7208 38 00 intră în CBAM** [V].
- **Nu** se aplică mărfurilor originare din Islanda, Liechtenstein, Norvegia, Elveția (care au propriul ETS legat de cel UE) [V, Anexa III].
- **Nu** se aplică mărfurilor deja produse sau puse în liberă circulație în UE (cazul lui B: importatorul de dinainte a avut obligația, nu noi).

### Calendar [V]
- **1 oct. 2023 – 31 dec. 2025: perioada de tranziție**, doar raportare, fără plată.
- **1 ian. 2026: perioada definitivă.** Importul se face doar prin **declarant CBAM autorizat** (Art. 4).
- **Pragul de minimis: 50 t/an** (introdus de Reg. (UE) 2025/2083, „CBAM Omnibus”): un importator care aduce cumulat **sub 50 t masă netă pe an** de mărfuri CBAM e scutit. **Peste 50 t, obligațiile se aplică pentru toate importurile din acel an**, de la prima tonă (Art. 2a(2)) [V]. Comanda noastră de 200–300 t depășește mereu pragul.
- **Declarația CBAM anuală:** până la **30 septembrie** a anului următor (prima, în 2027, pentru importurile din 2026) [V].
- **Certificatele CBAM** se vând de la 1 februarie 2027, după un rezumat al lui 2025/2083 pe care nu l-am citit integral. Le cumpără declarantul și le predă pentru emisiile declarate.

### Formula, simplificat
```
Cost CBAM ≈ (emisii încorporate per tonă de produs − ajustarea pentru alocarea gratuită din UE
             − prețul carbonului plătit deja în țara de origine) × tone × prețul certificatului
```
- **Emisii încorporate (embedded emissions):** CO₂ emis la producerea mărfii, inclusiv în precursori (ex. fonta din care s-a făcut oțelul). Se măsoară în **t CO₂ / t produs** (atenție: tonă de CO₂ per tonă de oțel).
- **Emisii reale (actual):** calculate din datele instalației furnizorului și **verificate de un verificator acreditat** (Art. 8) [V]. Fără verificare nu poți folosi date reale.
- **Valori implicite (default values):** dacă nu ai date verificate, folosești valorile publicate de Comisie pe țară și produs (Reg. de punere în aplicare 2025/2621), plus un **markup** (adaos de penalizare) de **10% în 2026, 20% în 2027, 30% din 2028**, aplicat valorii implicite a emisiilor, nu taxei finale.
- **Prețul certificatului CBAM:** urmează prețul EUA. Publicat pentru T1–T3 2026: **€75,36; €75,28; €82,32 / t CO₂** (sursa din V4).
- **Ajustarea pentru alocarea gratuită (factorul CBAM):** producătorii din UE încă primesc gratuit o parte din certificate, deci importatorul plătește doar diferența, ca să fie echitabil. Factorul CBAM, adică partea din alocarea gratuită care se mai păstrează: **97,5% în 2026, 95% în 2027, 90% în 2028, 77,5% în 2029, 51,5% în 2030, 39% în 2031, 26,5% în 2032, 14% în 2033, 0 din 2034** [V, Directiva 2023/959, considerentul 46].
  **Ce înseamnă:** în 2026, CBAM „mușcă” încă puțin, apoi crește brusc spre 2030–2034. Argument de pitch: **problema crește în fiecare an**, iar cine își organizează acum furnizorii pe date verificate câștigă.

### Ce e CBAM în demo
- Calculăm o **obligație CBAM estimată** în €/t produs: **B = €0** (deja în UE), **C = €25/t** (lot EAF cu dovezi verificate, simulate), **D = €65/t** (lot BOF pe valori implicite) [S]. Valorile sunt **ipoteze explicite**, nu declarații oficiale.
- **CBAM nu interzice nimic.** E un **cost** (plus obligația de declarant). Poate face ca furnizorul aparent cel mai ieftin (D) să iasă **peste buget**. Ăsta e momentul „flip” din demo.

## I.7 Sancțiuni și proveniență: regulile din 2026 pe care le-am verificat

| Regulă | Ce spune, pe scurt | De când | Efect în CarbonClear |
|---|---|---|---|
| **833/2014, Art. 3g(1)(a)–(c)** | Interzis importul de oțel din **Anexa XVII** (include **7208**) care are originea în Rusia sau e exportat din Rusia | 16.3.2022 | **BLOCKED** (exclus din planuri) |
| **833/2014, Art. 3g(1)(d)** | Interzis oțelul **prelucrat într-o țară terță din input rusesc** din Anexa XVII. Importatorul trebuie să **dovedească originea input-urilor** (exceptat: import din CH, NO, UK, LI) | 30.9.2023. **Excepție:** pentru input-ul **bramă 7207 12 10**, abia de la **1.10.2028** | BLOCKED, dar atent la excepția pentru bramă (vezi V.4) |
| **(UE) 2026/1384** („Steel Regulation”) | Cote anuale de import + **50% taxă peste cotă**. 7208 38 00 e în **categoria 1A** (cotă 5.198.754 t/an). Obligă declararea **țării de melt and pour** | 1.7.2026; melt-and-pour de la **1.10.2026** | Expunere de cost (cotă). **EVIDENCE_REQUESTED** dacă lipsește dovada de melt-and-pour |
| **(UE) 2026/1963** | Dovada de melt-and-pour = **Mill Test Certificate cu țara de melt-and-pour + heat number**. Alte documente sunt acceptate singure doar până la 30.9.2027. **Fără dovadă, importul e respins** | 1.10.2026 | Agentul cere MTC-ul prin A2A |

- **Melt and pour:** țara unde oțelul a fost **topit prima dată și turnat** în prima formă solidă. Poți lamina în Turcia o bramă topită în Rusia: originea vamală poate fi Turcia, dar melt-and-pour e Rusia.
- **MTC** (*Mill Test Certificate*, certificat de calitate de la oțelărie): documentul care însoțește lotul, cu compoziția chimică, proprietățile mecanice, **heat number** și, acum, țara de melt-and-pour. **EN 10204 3.1** e formatul standard din industrie, dar **legea nu îl cere explicit** (2026/1963 spune că MTC-ul nu e armonizat).
- **Important pentru pitch:** melt-and-pour este (deocamdată) o regulă de **transparență**. Nu blochează o țară anume, blochează **lipsa dovezii**. Comisia evaluează abia până în 2028 dacă accesul la cote va depinde de melt-and-pour.

---

# PARTEA II: Produsul, în 23 de secțiuni (formatul memo-ului inițial)

## 1. Product Concept (conceptul)
**Continuum** (dezvoltat inițial sub codul *CarbonClear*) este o aplicație web agent-native de **recuperare autonomă a lanțului de aprovizionare (`RECOVERY`) și achiziție inițială (`SOURCING`)** pentru producătorii industriali europeni dependenți de oțel importat (`CN 72083800`). Când o comandă e afectată sau se lansează o cerere nouă de aprovizionare, sistemul:
1. **interpretează** incidentul dintr-o notificare text liber (`RecoveryAgent` în `RECOVERY`) sau preia cerințele configurate în wizard-ul de 3 pași (`SOURCING`),
2. **interoghează** în paralel 3 peer-i de furnizori izolați, prin protocolul **A2A v1.0** (`PolicyGateway`),
3. **verifică determinist conformitatea** pe 5 dimensiuni de proveniență (pe scenariile de conformitate) și trimite autonom cereri A2A de dovezi lipsă (`ComplianceAgent`),
4. **optimizează determinist** combinațiile cu 1–2 furnizori (rută–cantitate–stoc 12 zile–CBAM) în cenți întregi,
5. **negociază autonom** neangajant (`NegotiationAgent` sub `PolicyGateway` anti-leak) când niciun plan de continuitate nu intră în buget,
6. **prezintă omului** prin **AG-UI 1.0** până la 3 alternative pre-confirmate (`Recommended`, `Fastest recovery`, `Lowest purchase cost`, `Trusted alternative`), asistate de **Ask Continuum** (strict read-only), și
7. după aprobarea umană (HITL), **scrie atomic și idempotent** comenzile locale (`CREATED_LOCAL`) în SQLite, cu jurnal de audit.

**Evoluția ideii (bine de știut la Q&A):** research-ul inițial (4 dec.) a ales nișa „conformitate CBAM pentru importatori” (scor 92/100 din 23 de nișe). Am pivotat pentru că raportarea CBAM singură e comoditizată (Dubrink, CBAMBOO etc.), mutând valoarea pe **decizia de aprovizionare și recuperare în criză**, unde CBAM este criteriu de decizie alături de stoc, rută și negociere. Ulterior, aplicația a evoluat în **Continuum**, adăugând fluxul `SOURCING` (wizard în 3 pași), motorul determinist de conformitate cu `ComplianceAgent`, profilurile de furnizori/favoriți, alternativele multiple pre-confirmate, asistentul contextual read-only, verificarea manuală EUR-Lex RSS și replay-ul regulatoriu simulat.

## 2. Specific Customer Problem (problema)
În 2026, două presiuni lovesc simultan:
1. **Perturbări de aprovizionare:** capacitatea siderurgică nominală a Ucrainei a scăzut cu **−81%** față de 2013 (42,5 → 8 Mt/an, Reuters, martie 2026). Războiul, logistica la Marea Neagră și oprirea liniilor fac furnizorii imprevizibili. Mentorul a confirmat că lipsa producției e un eveniment neașteptat și frecvent. Fabricile țin stocuri mici (just-in-time), deci rămân cu **zile**, nu săptămâni.
2. **Costul și regulile la import:** CBAM definitiv (1.1.2026), cote de oțel cu **50% peste cotă** (1.7.2026), dovada de melt-and-pour (1.10.2026) și sancțiunile pe oțelul rusesc. **Furnizorul cel mai ieftin pe hârtie poate fi cel mai scump sau chiar interzis** la vamă.

**Durerea concretă:** sub presiunea timpului, achizitorul alege greșit. Fie aleg rapid și scump/neconform, fie ieftin și lent, ceea ce aduce zile de oprire a liniei, fiecare de zeci de mii de euro.

## 3. Target Customer & Economic Buyer (clientul)
- **Segment:** producători industriali europeni (**Tier-1/Tier-2 automotive, metalurgie, fabrici de componente**) dependenți de oțel importat, cu furnizori de rezervă pre-calificați și cost mare al opririi.
- **Utilizator:** managerul de achiziții / supply chain (**Achizitor**).
- **Aprobator:** director financiar sau persoana cu autoritate comercială (**Aprobator financiar**).
- **Cumpărător economic** (cine semnează contractul SaaS): **director de operațiuni sau de procurement** [I, de validat].
- **Exemplu ilustrativ:** o fabrică de piese ștanțate lângă Pitești (ecosistemul Dacia/Renault) care cumpără HRC.

## 4. Evidence of Customer Demand (dovezi de cerere)
- **[V] Șoc de ofertă:** −81% capacitate nominală în Ucraina (Reuters, mart. 2026).
- **[V] Șoc de reglementare:** CBAM definitiv din 1.1.2026. Cote cu 50% peste cotă din 1.7.2026 (în research-ul lui Stefan apare că cota Turciei pentru T4 s-a epuizat pe 1 oct.). Melt-and-pour din 1.10.2026. Sancțiuni extinse la input-uri.
- **[V] Piața există:** Prewave (SCRM) vinde deja orchestrare multi-agent pentru perturbări. Pactum și Tacto vând negociere AI. Asta arată că există bani pe aceste probleme.
- **Feedback de la mentorul de business (notițele noastre):** comenzile cumulative nu sunt permise în UE, furnizorii lucrează ca la o „bursă” (licitație), gradul de conformitate e critic, vrea un agent care urmărește regulamentele UE și le arată la comandă („latest changes, art. X, link”), favoriți și furnizori cu care ai mai lucrat, ca să nu reiei verificarea de la zero. **Upgrade-ul Continuum le implementează direct.**
- **[I] Lipsește încă:** un interviu sau un pilot cu un client real. Recunoaștem asta deschis.

## 5. Current Conventional Workflow (cum se face azi, pas cu pas)
1. Alerta vine pe e-mail sau telefon („nu mai putem livra PO-ul X”).
2. Achizitorul verifică manual stocul în ERP (sistemul de gestiune: SAP, Oracle) sau în Excel și estimează câte zile mai are.
3. Sună sau scrie e-mailuri **unul câte unul** furnizorilor de rezervă și așteaptă răspunsuri (ore sau zile, fusuri orare, limbi diferite).
4. Pune ofertele într-un Excel. Estimează separat transportul. **CBAM, cotele și dovezile de origine sunt ignorate sau estimate grosier** sub presiune.
5. Negociază prin zeci de e-mailuri. Ofertele expiră între timp.
6. Cere aprobare (e-mail sau semnătură), apoi creează comenzile manual în ERP.
7. **Rezultat:** reacția durează zile. Fabrica pierde zile de producție sau depășește bugetul, iar riscul de a cumpăra ceva neconform (oțel cu input rusesc, fără MTC) e real.

## 6. Proposed Agent-Native Workflow (cum se face cu Continuum)
1. **Ingestie (`RECOVERY` sau `SOURCING`):** notificarea text intră în workflow-ul `PO-1042`, sau utilizatorul configurează o cerere nouă în wizard-ul de 3 pași (`New Procurement`) pe un thread izolat.
2. **Diagnostic (`RecoveryAgent`, doar în `RECOVERY`):** extrage furnizorul, cantitatea afectată și certitudinea, și verifică dovada de eliberare. **Dacă textul e ambiguu sau lipsește dovada, se oprește** în `NEEDS_CLARIFICATION` (0 apeluri A2A). Nu anulează niciodată `PO-1042`, doar îl marchează `AT_RISK`.
3. **Discovery A2A paralel:** orchestratorul trimite prin `PolicyGateway` RFQ-uri neangajante (`rfq.discovery`) către 3 peer-i determiniști (`B`, `C`, `D`, fiecare cu propriul proces și Agent Card).
4. **Conformitate & dovezi (`ComplianceEngine` + `ComplianceAgent`):** pe scenariile `demo_recovery_compliance` și `demo_restricted_origin` (pe baseline-ul `v4_frozen`, poarta de conformitate rămâne oprită pentru compatibilitate V4), codul determinist verifică 6 domenii / 5 dimensiuni de proveniență; dacă lipsesc dovezi pe lot pe oferte non-blocate, `ComplianceAgent` cere autonom dovezile prin A2A (`compliance.evidence_request`), iar codul determinist le validează.
5. **Optimizare deterministă:** enumeră combinațiile valide cu **1–2 furnizori** (`MAX_SUPPLIERS_PER_PLAN = 2`), simulează stocul pe 12 zile, calculează landed cost + CBAM (cenți întregi) și marchează `withinBudget`, `continuity`, `confirmed`.
6. **Negociere condiționată (`NegotiationAgent`):** rulează doar când nu există încă un plan de continuitate în buget și există oferte flexibile. Trimite contraoferte structurate (`quote.counteroffer`) prin `PolicyGateway` (0 acces la bugetul brut/downtime/rivali). Peer B acceptă condiționat `€820/t` pe lotul integral de `200 t`; Peers C/D răspund `FIRM_QUOTE`.
7. **Revalidare multi-candidat:** pre-confirmă prin A2A (`quote.confirm`) până la **3 alternative neconflictuale** (1 pe `v4_frozen`) etichetate transparent (`Recommended`, `Fastest recovery`, `Lowest purchase cost`, `Trusted alternative`), fără a suprascrie reviziile confirmate ale ofertelor partajate.
8. **HITL prin AG-UI & operațiuni REST:** fluxul intră în `interrupt`. Utilizatorul poate întreba **Ask Continuum** (read-only), re-ordona determinist cu favoriți (`POST /api/preferences`, 0 LLM/A2A), selecta candidatul (`select-candidate`), confirma on-demand un favorit indicativ (`confirm-candidate`) sau aproba/respinge prin `AG-UI resume`. Serverul verifică pragul RBAC (`Achizitor ≤ €200k`, `Aprobator financiar > €200k`), TTL-ul de 15 min, revizia, `planHash`, `complianceSnapshotHash`, cele 10 legături ale ofertelor și idempotența, apoi scrie atomic PO-urile locale (`CREATED_LOCAL`) în SQLite.

## 7. Estimated Time & Money Saved (cât economisești)
- **În scenariul demo [S]:** varianta manuală A costă economic **€665.000** (preț ieftin, dar 4 zile de oprire). CarbonClear găsește B+C2 la **€377.000** cu 0 zile, deci **€288.000 beneficiu economic net estimat**. Negocierea A2A contribuie cu €8.000, deja inclus (nu se adună de două ori).
- **Timp de reacție [I]:** de la **zile** la **zeci de secunde** pentru planul propus (rularea live durează sub un minut). Decizia finală rămâne la om.
- **Onest:** cifrele sunt ilustrative. Valoarea reală depinde de costul opririi la fiecare client. Argumentul general: **o singură zi de oprire evitată plătește abonamentul pe ani**.

## 8. Existing Competitors & Pricing (concurența)
| Categorie | Exemple (2026) | Ce fac | Implicație pentru noi |
|---|---|---|---|
| **CBAM / carbon compliance** | Dubrink, CBAMBOO, CarbonChain, EcoComply, CBAM Partner, DeCarbonPro, ClimEase/CORA | Raportare și calcul CBAM, colectare date de la furnizori. Dubrink are tier gratuit și €1.990–€2.990/an (din memo) | Raportarea CBAM singură **nu** e diferențiator |
| **SCRM** (*Supply Chain Risk Management*) și recovery | **Prewave**, Resilinc, Everstream Analytics | Monitorizare riscuri, alerte, **Prewave promovează deja orchestrare multi-agent, analiză de stoc, impact și planuri de mitigare** | **Nu spunem că ei fac „doar alerte”**. Ei au datele de risc, noi executăm recuperarea comercială end-to-end |
| **Direct materials / negociere autonomă** | Tacto, Didero, LightSource, **Pactum**, Keelvar, SAP Ariba | Sourcing AI, negociere automată (Pactum negociază cu mii de furnizori pentru Walmart etc.), licitații | Negocierea AI există. Noi o legăm de stoc, CBAM, conformitate și HITL într-o singură execuție de criză |
| **ERP** | SAP, Oracle | Gestionează PO-urile și stocul | Nu concurăm: ne punem **peste** ERP |

## 9. Competitive Differentiation (de ce noi)
1. **O singură execuție leagă 5 lucruri** care azi sunt în 5 tool-uri sau în capul unui om: **recuperare operațională (stoc/downtime)**, **optimizare comună furnizor–rută**, **expunere CBAM**, **negociere autonomă A2A**, **aprobare HITL**. Plus, în Continuum, **conformitate juridică cu articolul și sursa**.
2. **Cost economic, nu doar preț:** comparăm planurile după cost total, cu oprirea liniei. Cel mai ieftin plan (A, €345k) e de fapt cel mai scump (€665k).
3. **Cross-company real (A2A):** furnizorii sunt organizații separate. Nu le vedem baza de date, ei nu ne văd bugetul. Policy Gateway garantează asta în cod.
4. **Regulile sunt în cod, cu sursa juridică afișată**, nu în prompt. AI-ul alege ce unealtă cheamă, iar codul face matematica și verifică legea.
5. **Onest:** unicitatea absolută și disponibilitatea de plată sunt **ipoteze de validat**.

## 10. Bottom-Up TAM, SAM & SOM [I, toate ipoteze, cu calculul la vedere]
- **TAM** (*Total Addressable Market*, toată piața posibilă): uzine din UE care transformă oțel sau aluminiu importat și au cost mare de oprire. Ipoteză: **~5.000 de uzine** × **€36.000/an** (abonament mediu per uzină) ≈ **€180M/an**. Context: research-ul inițial estima ~20.000 de declaranți CBAM autorizați în UE după pragul de 50 t.
- **SAM** (*Serviceable Available Market*, ce putem servi realist): mid-market automotive și metalurgie în țările cu industrie dependentă de import (DE, IT, PL, CZ, SK, RO, ES, FR): ~**1.500 de uzine** × €36k ≈ **€54M/an**.
- **SOM** (*Serviceable Obtainable Market*, ce putem câștiga în 3 ani): **60–100 de uzine** ≈ **€2,2–3,6M ARR** (*Annual Recurring Revenue*, venit anual recurent).
- **Spunem clar** că sunt estimări de ordin de mărime, construite de jos în sus, și că primul pas post-hackathon este validarea lor.

## 11. Evidence of Willingness to Pay (dovezi că plătesc)
- Firmele plătesc deja pentru: tool-uri CBAM (€2–3k/an pentru cele de bază), SCRM enterprise (zeci de mii pe an), negociere AI, consultanță vamală și verificatori CBAM (€5k–€50k per instalație, din memo).
- **Argumentul ROI:** dacă **o zi** de oprire costă ~€80k, un abonament de €30–60k/an se plătește la **prima** criză evitată.
- [I] Încă n-avem un client care să fi spus „da, plătesc”.

## 12. Monetization Strategy & Pricing (cum facem bani) [I]
- **SaaS per fabrică (per plant):** ex. €2.000–€5.000/lună, în funcție de volum și numărul de furnizori conectați.
- **Adaptor pentru furnizori gratuit:** portal web sau e-mail pentru furnizorii care nu au încă agent A2A. Gratuitatea crește rețeaua (*network effect*: fiecare furnizor conectat face produsul mai valoros pentru toți cumpărătorii).
- **Extensii:** integrare ERP (taxă de setup), modul de conformitate, și mai târziu **cofinanțarea verificării CBAM** pentru furnizorii strategici care pierd comenzi din cauza valorilor implicite.

## 13. Customer Acquisition Strategy (cum găsim clienți) [I]
1. **Pilot cu o fabrică** cu istoric de întreruperi (ex. un Tier-2 din clusterul auto Argeș–Mioveni) și cu un panel de furnizori deja pre-calificați.
2. **Parteneriate cu integratori ERP și brokeri vamali:** au deja relația cu fabricile și durerea CBAM.
3. **Buclă prin furnizori:** fiecare cumpărător conectează 5–30 de furnizori, iar aceiași furnizori vând și altor cumpărători din UE.

## 14. Agent Capabilities & Actual Executable Actions (ce face concret agentul)
| Agent | Tip | Unelte (tools), înguste | Acțiuni reale & limite |
|---|---|---|---|
| **Recovery Agent** | LLM (`LIVE`/`REPLAY`) | `record_incident_diagnosis`, `request_human_clarification` (1 apel/rulare) | Diagnostichează notificarea text (0 acces A2A); backend-ul pune `PO-1042` în `AT_RISK` sau oprește în `NEEDS_CLARIFICATION`. Nu anulează niciodată un PO. |
| **Compliance Agent** | LLM (`LIVE`/`REPLAY`) | `request_supplier_evidence`, `conclude_compliance_screening` (≤2 runde / ≤2 apeluri) | Cere autonom prin `PolicyGateway` (`compliance.evidence_request`) dovezi lipsă pe lot (MTC, declarații origine). **Zero autoritate de verdict (`PASS`/`BLOCKED`)** — decide codul determinist. |
| **Negotiation Agent** | LLM (`LIVE`/`REPLAY`) | `send_counteroffer`, `request_firm_confirmation`, `conclude_negotiation` (≤2 runde / ≤3 apeluri) | Trimite contraoferte și confirmări neangajante A2A exclusiv prin `PolicyGateway`, fără acces la bugetul brut sau costul downtime. |
| **Contextual Assistant** („Ask Continuum”) | LLM (`LIVE`/`REPLAY`/`DEGRADED_FALLBACK`) | **0 tool-uri** (`generateText`, `readOnly: true`) | Explică decizii, oferte, conformitate și audit din context redactat `< 4 KB` cu citări clickabile; refuză mutații și fapte indisponibile. |
| Orchestrator, Optimizer, Compliance Engine, Policy Gateway, SQLite Repository | **Cod determinist** | — | Coordonare internă (non-A2A), calcule în cenți, simulare stoc, enumerare 1–2 furnizori, verdicte de conformitate, anti-leak, RBAC și tranzacții atomice HITL. |

**Regula de aur:** **niciun tool generic** de tip „execută orice”. Agenții LLM nu ating direct SQLite și nu fac apeluri HTTP directe; comunicarea A2A are loc exclusiv între `PolicyGateway` și cei 3 peer-i externi determiniști (`apps/peers`, 0 LLM).

## 15. Human / Agent Capability & Permission Matrix (cerința „Capability Mapping”)
Matricea completă pe toți actorii (inclusiv `Compliance Agent` și `Contextual Assistant`) este în [README.md](../../README.md#2-capability-mapping). Pe scurt:
- **Exclusiv uman:** configurarea bugetului/constrângerilor, dovada de eliberare a `PO-1042`, preferințele de furnizori (favoriți/`trustedOnly`), selecția candidatului, respingerea și autorizarea angajamentelor financiare (RBAC verificat pe server: `Achizitor ≤ €200k`, `Aprobator financiar > €200k`).
- **Agent autonom (mărginit și validat în cod):** diagnosticul notificării (`RecoveryAgent`), solicitarea dovezilor lipsă prin A2A (`ComplianceAgent`), negocierea/confirmarea neangajantă prin A2A (`NegotiationAgent`).
- **Asistent strict read-only:** `ContextualAssistant` (0 tool-uri, `readOnly: true`, 0 acces SQLite/A2A).
- **Cod determinist (condiționat de om pentru scrieri finale):** calcule în cenți, optimizare, verdicte de conformitate, filtrare anti-leak și scrierea atomică idempotentă a PO-urilor locale (`CREATED_LOCAL`).

## 16. HITL Approval Requirements (unde trebuie omul)
- **Obligatoriu:** aprobarea planului final și autorizarea achiziției (PO-uri noi). Eliberarea sau anularea PO-ului inițial.
- **La ambiguitate:** notificare neclară sau dovadă lipsă înseamnă `NEEDS_CLARIFICATION`.
- **Aprobarea e legată de exact acel plan:** `plan_id`, `revision`, `plan_hash`, ofertele, cantitățile, rolul și expirarea. **Orice schimbare a unei oferte invalidează aprobarea.**
- **Principiul (din AGENTS.md):** aprobarea e pe măsura riscului. Citirea merge direct. RFQ-urile și contraofertele neangajante sunt autonome sub Policy Gateway. **Tot ce e angajant sau ireversibil cere om + rol verificat pe server.**

## 17. Two Mandatory Interoperability Protocols (protocoalele)
1. **A2A v1.0** (*Agent2Agent*, `@a2a-js/sdk@1.3.0`): leagă `PolicyGateway` din `apps/api` de **3 procese deterministe de furnizori independente** (`:4101–:4103`, fără LLM). Fiecare are `GET /.well-known/agent-card.json` și `POST /a2a/jsonrpc` (`SendMessage`: `rfq.discovery`, `quote.counteroffer`, `quote.confirm`, `compliance.evidence_request`), cu timeout `8 s` și 0 retry-uri automate. **Agenții interni nu comunică între ei prin A2A** — sunt coordonați de orchestratorul central.
2. **AG-UI 1.0** (*Agent–User Interaction*, `@ag-ui/core`, `@ag-ui/encoder`, `@ag-ui/client` `1.0.5`): leagă orchestratorul de browser printr-un **stream SSE** (`POST /ag-ui/run`). Transmite pașii agenților (inclusiv timeline-ul ritmat `carbonclear.timeline`), apeluri de tool-uri și `STATE_SNAPSHOT`, **oprește** fluxul pentru clarificare/aprobare (`RUN_FINISHED` cu `outcome: interrupt`) și îl **reia** cu `resume[]`. Starea se restaurează exact la `F5` prin `GET /api/state`. Restul acțiunilor non-streaming (preferințe, selecție candidat, confirmare favorit, catalog, Ask Continuum, EUR-Lex RSS, controale dev) folosesc **14 rute REST JSON** (`apps/api/src/routes/api.ts`).
3. **MCP via MCP Apps** (`@modelcontextprotocol/sdk@1.32.2`): server standalone read-only (`apps/mcp-routes`, `:4200`, `evaluate_routes` + `ui://carbonclear/route-map`), testat izolat (`test/e2e/mcp-routes.test.ts`), **neintegrat în `apps/api`, `apps/web` sau `tools/dev-runner.mjs` — deci NU îl revendicăm ca al treilea protocol integrat.** **A2UI** nu este implementat.

## 18. Required APIs, Datasets & Technologies (stack)
- **Node.js `>= 24.14` + TypeScript `5.8`**, monorepo npm workspaces.
- **SQLite** (`node:sqlite` built-in, WAL), **6 tabele** (+ 13 coloane aditive + **2 trigger-e** anti-supra-alocare).
- **A2A:** `@a2a-js/sdk@1.3.0`. **AG-UI:** `@ag-ui/*@1.0.5`. **MCP (standalone):** `@modelcontextprotocol/sdk@1.32.2`.
- **Express + Zod**. **React 19 + Vite 7 + Tailwind v4** (`1280×720`).
- **LLM & moduri de rulare:** `LLM_MODE=live` (`@google/genai`, implicit `gemini-3.5-flash-lite`, timeout `15 s`; degradează explicit la `REPLAY` dacă lipsește `GEMINI_API_KEY`), `LLM_MODE=replay` (implicit, replay heuristic determinist etichetat `REPLAY MODE` peste orchestratorul și peer-ii reali), `WORKFLOW_MODE=mock` (nivel API `mock-ports.ts`, fără peer-i/Gemini).
- **Teste & validare:** **28 de suite Vitest** (`npm test`), validator Python independent pentru aritmetica V4 (`npm run validate:fixtures`) și validator de catalog de conformitate (`node tools/validate_compliance_catalog.mjs`).
- **EUR-Lex RSS & Replay:** `POST /api/compliance/check-eurlex-updates` face fetch live manual (strict read-only, `autoRulesCreated: 0`, fallback `FALLBACK_LOCAL_CATALOG`), distinct de `POST /api/dev/regulatory-replay` (`simulated: true`).

## 19. Realistic Hackathon Implementation Scope (ce este construit vs. limite actuale)
- **Implementat în aplicația curentă Continuum:**
  - Ambele fluxuri pe același motor: **PO #1042 Recovery (`RECOVERY`)** și **New Procurement (`SOURCING`, wizard în 3 pași)** pe thread-uri izolate.
  - Orchestrator + state machine (12 stări), 3 agenți LLM mărginiți (`RecoveryAgent`, `ComplianceAgent`, `NegotiationAgent`) + asistent contextual read-only (**Ask Continuum**), `PolicyGateway` anti-leak, 3 peer-i A2A determiniști izolați.
  - Optimizator determinist (cenți întregi, `1–2` furnizori, lot comun, CBAM lookup, simulare stoc 12 zile), motor determinist de conformitate (6 domenii / 5 dimensiuni proveniență), până la 3 alternative pre-confirmate pe scenariile de conformitate, profiluri sintetice & favoriți (`POST /api/preferences`, 0 LLM/A2A), confirmare on-demand a alternativelor favorite (`confirm-candidate`), verificare manuală EUR-Lex RSS (read-only), replay regulatoriu simulat (`simulated: true`), AG-UI SSE + timeline ritmat în UI, SQLite 6 tabele + tranzacție HITL atomică/idempotentă + RBAC pe server + TTL 15 min.
- **Limite curente ale implementării (de spus onest):**
  - Catalogul de conformitate încărcat la runtime (`fixtures/compliance/rules_catalog.json`, `2026.12.05-dev-stub.1`) este încă **`UNVERIFIED_DEV_STUB`** (0 reguli verificate / 6 stub); `research/compliance/rules_catalog.verified.json` nu este încă integrat în motorul activ.
  - Pe scenariul implicit `v4_frozen`, poarta de conformitate rămâne oprită (păstrând baseline-ul V4 cu 1 candidat); conformitatea și selecția din până la 3 alternative se activează pe `demo_recovery_compliance` și `demo_restricted_origin`.
  - Optimizatorul suportă doar `CN 72083800` și `MAX_SUPPLIERS_PER_PLAN = 2`; rolurile RBAC sunt roluri demonstrative fără autentificare; PO-urile sunt strict locale în SQLite (`CREATED_LOCAL`, fără ERP real/plăți); `confirm-candidate` și `regulatory-replay` folosesc o hartă `threads` în memorie (nu supraviețuiesc restartului API, spre deosebire de `GET /api/state` și HITL); `apps/mcp-routes` este standalone neintegrat.

## 20. Live Demonstration Scenario (vezi `docs/pitch/PITCH.md`)
Prezentarea este structurată în **5 min business pitch (+ 2 min Q&A)** și **3 min demo tehnic live (+ 2 min Q&A)** în [docs/pitch/PITCH.md](../../docs/pitch/PITCH.md), acoperind:
- Fluxul `v4_frozen` (`PO-1042`, A `4d` `€665k`, `B1+C1` `2d`, `B1+D1` flip CBAM `€6k`, negociere A2A `B €860→€820/t`, câștigător `B1+C2` `€377k` / `0d`, RBAC `Achizitor` blocat → `Aprobator financiar` aprobă → 2 PO-uri locale + `F5`).
- Scenariile Continuum (`demo_recovery_compliance` cu preluare A2A de dovezi și 3 alternative, `demo_restricted_origin` cu blocaj determinist `RU`, **New Procurement** wizard 3 pași, **Ask Continuum**, **Check EUR-Lex RSS** și **Replay Regulatory Update (Simulated)**).
- **Butoane Q&A:** `Budget €370k` (fallback `B1+C1`), `Peer B max 150 t` (fallback `C1+D1_300_200`), `Simulate Quote Expiry`, `AuditDrawer` (JSON outbound anti-leak), preset `Ambiguous Rumor` (`NEEDS_CLARIFICATION`, 0 apeluri A2A).

## 21. Technical & Commercial Risks (riscuri)
- **Tehnic:** LLM-ul poate interpreta greșit o notificare. Mitigare: tool-uri înguste, validare Zod, iar la incertitudine `NEEDS_CLARIFICATION`. Matematica și legea nu sunt niciodată în LLM. Latența LLM la demo e acoperită de REPLAY MODE etichetat.
- **Comercial:** furnizorii nu au agenți A2A. Mitigare: adaptor portal/e-mail care „împachetează” răspunsurile lor ca A2A. Integrarea cu ERP-ul clientului e lentă (cicluri enterprise).
- **Juridic:** regulile se schimbă des (2026 a avut 3 regulamente noi pe oțel). Mitigare: catalog de reguli versionat, cu sursă și dată, și „Check for updates” care **nu transformă automat** text juridic în reguli executabile.

## 22. Reasons Why the Startup Might Fail (de ce am putea eșua)
1. **Integrarea e mai grea decât produsul:** fără date curate din ERP (stoc, PO-uri, furnizori calificați), agentul n-are pe ce lucra.
2. **Adopția A2A la furnizori e lentă.** Dacă rămâne totul pe e-mail, pierdem viteza.
3. **Incumbenții (Prewave, SAP Ariba, Pactum) adaugă „good enough”** recuperare cu CBAM în produsele lor deja vândute.
4. **Frecvența crizelor:** dacă un client are o criză pe an, produsul trebuie să ofere valoare și între crize (de aici extensia SOURCING, adică achiziția inițială pe același motor, plus monitorizarea conformității).

## 23. Sources (surse)
- **Legislație [V, citită pe EUR-Lex pe 5 dec. 2026]:** Reg. (UE) 2023/956 (CBAM), Reg. (UE) 2025/2083 (CBAM Omnibus), Reg. Consiliului (UE) 833/2014 Art. 3g + Anexele XVII și XXXVI (text consolidat 24.07.2026), Reg. (UE) 2022/428, Reg. (UE) 2026/1384, Reg. de punere în aplicare (UE) 2026/1963, Directiva (UE) 2023/959, considerentul 46 (factorul CBAM). Detalii și articole: [research/compliance/LEGAL_VERIFICATION_CN72083800.md](../compliance/LEGAL_VERIFICATION_CN72083800.md).
- **Piață:** Reuters, martie 2026 (capacitatea Ucrainei); prețurile certificatelor CBAM T1–T3 2026 (Comisia Europeană, preluate din V4); research-ul lui Stefan (`research/stefan/`) pentru prețuri, cote și antidumping pe țări; memo-ul inițial (`research/market-discovery-investment-memo.md`) pentru concurenți și prețurile lor.
- **Protocoale:** specificația A2A v1.0, documentația AG-UI, Model Context Protocol.

---

# PARTEA III: Matematica din demo, desfăcută

## III.1 Datele de intrare [S]
- Necesar: **500 t** de CN 72083800 (înlocuiesc PO #1042), în multipli de **50 t**, maximum **2 furnizori**, 1 rută per furnizor, livrare finală până în **ziua 8**.
- Stoc ziua 0: **100 t**. Consum: **50 t/zi**. Orizont: zilele 0–11. Oprire: **€80.000/zi**. Buget: **€380.000** (cu CBAM, fără downtime).
- Banii se calculează în **cenți întregi**, nu în numere cu virgulă. `0.1 + 0.2 ≠ 0.3` în virgulă mobilă, iar la bani nu ne permitem erori de rotunjire.

| Candidat | Max t | ETA (început de zi) | Preț livrat €/t | CBAM €/t |
|---|---:|---:|---:|---:|
| **A**: referință manuală (non-UE, fără A2A) | 500 | 6 | 665 | 25 |
| **B1**: depozit UE | 200 | 1 | 860, negociat la **820** | 0 |
| **C1**: non-UE, EAF verificat, rută standard | 300 (lot comun cu C2) | 8 | 660 | 25 |
| **C2**: același lot, rută expres | 300 (lot comun cu C1) | 5 | 685 | 25 |
| **D1**: non-UE, BOF, valori implicite | 300 | 5 | 665 | 65 |

## III.2 Simularea stocului (regula: livrarea vine dimineața, apoi se consumă 50 t)
**B+C2** (200 t în ziua 1, 300 t în ziua 5):
| Zi | 0 | 1 | 2 | 3 | 4 | 5 | 6 |
|---|---|---|---|---|---|---|---|
| Stoc la final de zi | 50 | 50+200−50 = **200** | 150 | 100 | **50** ← 1 zi buffer | 50+300−50 = **300** | 250 |
Nicio zi fără material, deci **0 zile de oprire**.

**A** (500 t în ziua 6): ziua 0 se termină cu 50, ziua 1 cu 0, iar zilele **2, 3, 4, 5** n-au material, deci **4 zile de oprire**.
**B+C1** (200 t ziua 1, 300 t ziua 8): stocul ajunge la 0 la finalul zilei 5, iar zilele **6, 7** sunt oprite, deci **2 zile**.

## III.3 Costurile (verificate de `validate_fixture.py` și `expected_results.json`)
| Plan | Calcul (după negociere, B = €820) | Landed | Oprire | Cost economic | De ce pică / câștigă |
|---|---|---:|---:|---:|---|
| **A** | 500 × (665 + 25) | €345.000 | 4 × €80k = €320k | **€665.000** | Cel mai ieftin pe hârtie, cel mai scump în realitate. **Pică pe stoc/downtime** |
| **B+C1** | 200×820 + 300×(660+25) = 164.000 + 205.500 | €369.500 | 2 × €80k | €529.500 | În buget, dar oprește linia. **Pică pe rută** (devine fallback dacă bugetul e €370k) |
| **B+D1** | 164.000 + 300×(665+65) = 164.000 + 219.000 | **€383.000** | 0 | €383.000 | Fără oprire, dar **peste buget din cauza CBAM**. Fără CBAM: 164.000 + 199.500 = €363.500 |
| **B+C2** | 164.000 + 300×(685+25) = 164.000 + 213.000 | **€377.000** | 0 | **€377.000** | **CÂȘTIGĂTOR**: fără oprire, în buget, doar datorită negocierii |

**Înainte de negociere (B = €860):** B+C2 = 172.000 + 213.000 = **€385.000 > €380.000**, deci **niciun plan de continuitate în buget** (`NO_CONTINUITY_PLAN_WITHIN_BUDGET`). Asta justifică negocierea.

**Plafonul intern €835/t:** pentru ca B+C2 ≤ €380.000, trebuie 200 × P_B + 213.000 ≤ 380.000, adică P_B ≤ **€835/t**. Calculul e intern și **nu se trimite niciodată** furnizorului. B acceptă €820 (minimul lui privat), cu condiția să luăm tot lotul de 200 t, și expediază doar după aprobarea noastră.

**Flip-ul CBAM (€6.000):** fără CBAM, D (€363,5k) ar bate C2 (€369,5k) cu €6.000. Cu CBAM, D (€383k) pierde în fața C2 (€377k) cu €6.000 și iese din buget. **Asta arată de ce CBAM trebuie inclus în decizie, nu calculat după.**

**Beneficiul net:** €665.000 − €377.000 = **€288.000** (economia de €8k e deja inclusă).

**Cazuri limită pentru Q&A:**
- **Buget €370k:** niciun plan fără oprire. Cel mai bun e **B+C1** (€369.500, 2 zile, €529.500 economic), tot cu **€135.500** mai bun decât A. Sistemul **nu crapă** și nu spune fals „nimic fezabil”: trei flag-uri separate.
- **B max 150 t:** cu 2 furnizori nu mai există plan de continuitate. Apare fallback-ul **C1+D1** (€351.500, 3 zile oprire).

## III.4 Scenariile Continuum (cu conformitate) [S]
- **`demo_recovery_compliance`:** D are o ofertă nouă (€690/t + €25 CBAM, ziua 5), deci B1+D1 = **€378.500**, 0 zile. Dar lipsește MTC-ul cu melt-and-pour pentru lot → `EVIDENCE_REQUESTED`. Compliance Agent cere dovezile prin A2A, ele sunt validate, iar B1+D1 devine **„Trusted Alternative”** (D e furnizor favorit, cu istoric bun). Pe ecran apar 3 alternative: **Recommended** B1+C2 (€377k, 0 zile), **Lowest Purchase Cost** B1+C1 (€369,5k, 2 zile), **Trusted Alternative** B1+D1 (€378,5k, 0 zile). Omul o alege pe cea aprobată.
- **`demo_restricted_origin`:** D e **cel mai ieftin** (€610 + €25, deci B1+D1 = €354.500) și e chiar favorit. Dar oțelul din lot are **input rusesc**, deci intră sub Art. 3g și e **BLOCKED**, exclus determinist, cu articolul și linkul EUR-Lex afișate. Istoricul bun **nu** salvează un lot ilegal.

---

# PARTEA IV: Arhitectura, pe înțelesul unui student la info

## IV.1 Procesele (5 + 1)
| Proces | Port | Ce face |
|---|---|---|
| `web` | 5173 | UI-ul React („Control Room”, 1280×720) |
| `api` | 4000 | Backend-ul cumpărătorului: orchestrator, SQLite, agenți, optimizator, Policy Gateway, server AG-UI |
| `peer-b` / `peer-c` / `peer-d` | 4101–4103 | 3 furnizori, **procese separate**, fiecare citește **doar** fișierul lui JSON (stoc, prețuri, politică privată) |
| `mcp-routes` (P1) | 4200 | Server MCP de rute și risc, standalone, neintegrat |

## IV.2 De ce 3 agenți LLM mărginiți (+ asistent read-only) și restul cod
- LLM-ul face ce știe bine: înțelege notificări scrise liber (`RecoveryAgent`), decide ce dovezi lipsă să ceară (`ComplianceAgent`), alege strategia de contraofertă (`NegotiationAgent`) și răspunde read-only cu citări (`ContextualAssistant`).
- Matematica (`packages/optimizer`, `1–2` furnizori în cenți întregi), regulile de conformitate (`ComplianceEngine`), anti-leak-ul (`PolicyGateway`), peer-ii (`apps/peers`, **zero LLM-uri**), RBAC-ul și tranzacțiile SQLite sunt **100% cod determinist**.
- Moduri: `LLM_MODE=live` (Gemini, implicit `gemini-3.5-flash-lite`, timeout `15 s`), `LLM_MODE=replay` (replay heuristic determinist peste backend/peers reali), `WORKFLOW_MODE=mock` (porturi mock la nivelul API).

## IV.3 Policy Gateway (gardianul)
- Toate mesajele către furnizori trec prin el (timeout `8 s`, 0 retry-uri automate; Faza 1 folosește `Promise.allSettled` ca peer-ii sănătoși să continue dacă unul pică). Construiește payload-ul **doar din câmpuri permise** (*allowlist*, schemă Zod `.strict()`), rezolvând identitatea ofertelor din `TrustedOfferRegistry`.
- Elimină textul liber (`internalRationale`), păstrându-l doar în auditul intern, și blochează string-urile care scurg buget, downtime, plafon intern sau oferte rivale (`POLICY_LEAK_BLOCKED`).
- Mesajele primite de la furnizori sunt **date neîncrezătoare**, izolate în `<untrusted_supplier_quote>`, iar documentele de conformitate primite trec prin filtre anti-placeholder și anti-prompt-injection înainte de validarea deterministă.

## IV.4 State machine (mașina de stări)
```
PO-1042:   CONFIRMED → AT_RISK → RECOVERY_AUTHORIZED_LOCAL / STILL_AT_RISK
RECOVERY:  DETECTED → DIAGNOSING → DISCOVERY → OPTIMIZING → [BARGAINING]
           → REVALIDATING → AWAITING_APPROVAL → COMMITTED_LOCAL
SOURCING:  DETECTED → DISCOVERY → OPTIMIZING → [BARGAINING] → REVALIDATING → AWAITING_APPROVAL → COMMITTED_LOCAL
Exits:     NEEDS_CLARIFICATION (doar RECOVERY) / NO_FEASIBLE_PLAN / REJECTED
AWAITING_APPROVAL → REVALIDATING (confirm-candidate / regulatory-replay) sau DISCOVERY
```
*(Notă: `TIMED_OUT` este definit în `state-machine.ts` și `schema.sql`, dar `recovery-workflow.ts` nu tranziționează spre el — dacă niciun peer nu returnează oferte după timeout-urile de 8 s, se intră în `NO_FEASIBLE_PLAN`.)*

## IV.5 SQLite: cele 6 tabele + 2 trigger-e
`requests` (parametrii cererii + preferințe) · `orders` (`PO-1042` + PO-urile locale) · `offers` (oferte cu revizie, `step_t`, metadate și `expires_at`) · `recovery_plans` (starea, `workflow_mode`, revizia, `plan_hash`, `decision_set_json`, `selected_candidate_id`, `compliance_json`) · `approvals` (decizie, `selected_candidate_id`, `idempotency_key` unic + `operation_fingerprint`) · `audit_log` (jurnal append-only, cu `actor_type`: `user | agent | system | peer`).
Două trigger-e SQLite (`trg_orders_prevent_cross_run_over_allocation` și `trg_orders_prevent_sourcing_over_allocation`) blochează supra-alocarea cross-run la nivel de DB. *(Notă: `GET /api/state` și aprobarea/respingerea HITL supraviețuiesc restartului API, dar `confirm-candidate` și `regulatory-replay` folosesc o hartă `threads` în memorie.)*

## IV.6 Conceptele de „integritate” pe care juriul le poate testa
- **Tranzacție atomică** (`BEGIN IMMEDIATE`): ori se fac toate scrierile (2 PO-uri + status + aprobare + audit), ori niciuna.
- **Idempotență:** dacă apeși de două ori „Aprobă” sau dai refresh în mijlocul cererii, rezultatul e **același** (aceleași 2 ID-uri), nu 4 comenzi. Se face cu o **cheie de idempotență** + **amprenta operației**.
- **Revizie + plan_hash (SHA-256):** aprobarea se leagă de amprenta exactă a planului. Dacă s-a schimbat ceva (o ofertă, o cantitate), hash-ul diferă și aprobarea e respinsă.
- **TTL 15 min, un singur ceas:** expirarea reală și butonul `Simulate Quote Expiry` trec prin **exact aceeași** cale de validare (nu există „ceas de demo” separat).
- **RBAC** (*Role-Based Access Control*): pragul de €200k e verificat **pe server** (răspuns `403 ROLE_LIMIT_EXCEEDED`), nu doar ascuns în UI.
- **Anti-supra-alocare:** un trigger SQLite împiedică să comanzi mai mult decât cantitatea eliberată, chiar și din rulări diferite.

## IV.7 Protocoalele, pe scurt
- **A2A:** „HTTP pentru agenți din firme diferite”. Fiecare agent publică un **Agent Card** (ce știe să facă, unde îl găsești). Comunicarea e **JSON-RPC** (`SendMessage`), cu **Tasks** (sarcini cu stare) și mesaje structurate.
- **AG-UI:** „cum vorbește un agent cu interfața”. Evenimente tipizate pe SSE (început de rulare, pas, apel de tool, snapshot de stare, sfârșit cu *interrupt*). Browserul **reia** rularea cu decizia omului.
- **MCP** (*Model Context Protocol*): „USB-ul pentru unelte”. Un agent poate folosi unelte și date expuse de un server MCP. **MCP Apps** adaugă interfețe interactive (`ui://`) randate în iframe.
- **A2UI:** protocol în care LLM-ul generează declarativ componente de UI. **Nu îl folosim.**

---

# PARTEA V: Upgrade-ul Continuum (conformitate, favoriți, alternative)

## V.1 De ce
Mentorul de business ne-a spus: „gradul de conformitate” e criteriu de cumpărare, furnizorii cu care ai mai lucrat nu trebuie reverificați de la zero, iar la comandă vrei să vezi ce s-a schimbat în lege, cu articol și link. Continuum adaugă exact aceste lucruri **fără** să strice fluxul V4.

## V.2 Cele 5 dimensiuni de proveniență (nu o „listă de țări interzise”)
| Dimensiune | Înseamnă | Ce regulă o folosește |
|---|---|---|
| `supplierRegistrationCountry` | Unde e înregistrată firma furnizoare | **Niciuna** pentru importul de bunuri (sancțiunile pe persoane sunt alt regulament) |
| `shipmentOriginCountry` | De unde pleacă transportul | 833/2014 Art. 3g(1)(a) („exportat din Rusia”) |
| `customsOriginCountry` | Originea vamală | CBAM, cote, Art. 3g(1)(a) |
| `steelInputOriginCountry` | Originea oțelului folosit ca input | Art. 3g(1)(d) |
| `meltAndPourCountry` | Unde a fost topit și turnat | 2026/1384 Art. 4 + 2026/1963 (doar declarare + dovadă) |

## V.3 Stările de conformitate
`PASS` (ok) · `REVIEW_REQUIRED` (trebuie să se uite un om, ex. expunere la cotă) · `EVIDENCE_REQUESTED` (lipsește o dovadă, care s-a cerut prin A2A) · `BLOCKED` (interzis, exclus din planuri) · `UNRESOLVED` (nu s-a putut decide) · `STALE` (datele sau regulile s-au schimbat, trebuie reverificat).

**Tipuri de dovezi:** `MILL_TEST_CERT_EN10204` (MTC cu melt-and-pour + heat number) · `MELT_AND_POUR_CERT` · `ORIGIN_DECLARATION` (originea input-urilor) · `CBAM_INSTALLATION_ATTESTATION` (emisii verificate) · `TECHNICAL_QUALIFICATION` (EN 10025, reutilizabilă din istoric).

## V.4 Ce am descoperit la verificarea juridică vs. catalogul activ din cod
1. **Brama rusească vs. HRC rusesc (în cercetarea juridică):** HRC se face din bramă (`CN 7207 12 10`), iar pentru brama rusească procesată în țări terțe interdicția din Art. 3g(1)(d) începe abia la **1.10.2028**. În cercetarea noastră (`research/compliance/`), scenariul blocat se bazează pe input de HRC rusesc (`7208`), deja interzis.
2. **Melt-and-pour = poartă de dovadă, nu interdicție pe țară.** Lipsa dovezii → `EVIDENCE_REQUESTED`. Refuzul/eșecul → neeligibil pentru aprobare.
3. **CBAM și cota sunt cost/expunere, nu interdicție automată.**
4. **Atenție critică de onestitate tehnică (starea codului curent):** catalogul încărcat efectiv la runtime de `packages/optimizer/src/compliance/catalog-loader.ts` este `fixtures/compliance/rules_catalog.json` (`2026.12.05-dev-stub.1`), care are **toate cele 6 reguli marcate `UNVERIFIED_DEV_STUB`** (0 reguli `VERIFIED_PRIMARY_SOURCE`). Fișierul rezultat din cercetare `research/compliance/rules_catalog.verified.json` are o schemă diferită și **nu este încă încărcat în motorul activ** — de aceea UI-ul afișează explicit badge-ul `Dev Stub Catalog` și nu revendicăm certificare juridică.

## V.5 Alternative și favoriți
- Pe scenariile de conformitate (`demo_recovery_compliance`, `demo_restricted_origin`), sistemul pre-confirmă **până la 3** alternative executabile neconflictuale (1 pe `v4_frozen`), cu etichete transparente: **Recommended**, **Fastest recovery**, **Lowest purchase cost**, **Trusted alternative**. Nu fabrică 3 planuri dacă există mai puține.
- **Favoriții** și opțiunea `Prefer trusted suppliers only` (`POST /api/preferences`, 0 LLM / 0 A2A) re-ordonează **doar** între planuri eligibile și nu pot ocoli niciodată un blocaj de conformitate. Dacă un plan favorit rămâne indicativ (`indicativeFavorites`), utilizatorul îl poate confirma explicit prin `POST /api/runs/:threadId/confirm-candidate`.
- **Profilul furnizorului** (`fixtures/compliance/supplier_profiles.json`, `syntheticHistory: true`): istoric sintetic ce satisface calificarea tehnică statică, dar **nu înlocuiește dovada pe lot** (MTC/origine).

## V.6 Verificare EUR-Lex RSS (live, read-only) vs. Replay regulatoriu simulat
- **Check EUR-Lex RSS (`POST /api/compliance/check-eurlex-updates`):** apel HTTP live la cerere pe fluxul OJ-L EUR-Lex, strict **read-only (`autoRulesCreated: 0`)**, care nu modifică `rules_catalog.json` și nu creează reguli executabile automate (cu fallback curat la `FALLBACK_LOCAL_CATALOG` dacă rețeaua e indisponibilă).
- **Replay Regulatory Update (Simulated) (`POST /api/dev/regulatory-replay`):** aplică o actualizare explicit simulată (`simulated: true`) din `fixtures/compliance/regulatory_replay_updates.json` în mijlocul aprobării. Revizia crește (`1 → 2`), aprobarea veche devine invalidă, `ComplianceAgent` cere dovezile suplimentare prin A2A doar pentru ofertele afectate și se publică un set nou de decizii. Pe ecran apare mereu eticheta **`SIMULATED REGULATORY REPLAY`**.

---

# PARTEA VI: Real vs. simulat. Ce spunem și ce NU spunem

| Real (implementat) | Simulat / limită curentă (etichetată onest) |
|---|---|
| Interpretare LLM (`RecoveryAgent`), solicitare dovezi (`ComplianceAgent`), strategie negociere (`NegotiationAgent`) și Q&A read-only (`ContextualAssistant`) în `LIVE` sau `REPLAY` | Incidentul, dovada de eliberare a `PO-1042`, catalogul de furnizori și istoricul (`syntheticHistory: true`) |
| A2A v1.0 real (`@a2a-js/sdk`) între `PolicyGateway` și 3 procese deterministe independente (0 LLM în peers) | Prețurile, stocurile, ETA-urile și politicile private ale peer-ilor (fișiere JSON sintetice) |
| Optimizator determinist (1–2 furnizori, `CN 72083800`, cenți întregi, simulare stoc 12 zile) & motor conformitate 6 domenii / 5 dimensiuni | Ratele CBAM (`€0`/`€25`/`€65` per t), costul opririi (`€80k/zi`), catalogul activ `rules_catalog.json` este încă `UNVERIFIED_DEV_STUB` (regulile verificate din `research/compliance/` nu sunt încă integrate în motor) |
| AG-UI 1.0 SSE (`interrupt`/`resume`), 14 rute REST, SQLite 6 tabele + 2 trigger-e, tranzacție HITL idempotentă, verificări RBAC server-side, verificare live read-only EUR-Lex RSS (`autoRulesCreated: 0`) | Rolurile RBAC sunt demonstrative (fără autentificare/SSO), PO-urile sunt strict locale în SQLite (`CREATED_LOCAL`, fără ERP/plăți), replay-ul regulatoriu este `simulated: true`, `apps/mcp-routes` este standalone neintegrat |

**DA, spunem:**
- „Sancțiunile pe origine blochează determinist, CBAM este un cost, iar dovezile lipsă pe lot declanșează `ComplianceAgent` prin A2A.”
- „Regulile și calculele sunt în cod, nu în prompt; catalogul activ din demo este momentan un dev-stub determinist (`UNVERIFIED_DEV_STUB`), separat de cercetarea primară documentată în `research/compliance/`.”
- „Agentul negociază doar neangajant prin `PolicyGateway`. Tot ce angajează bani cere un om cu rolul potrivit verificat pe server, iar sistemul scrie doar PO-uri locale în SQLite.”
- „Cifrele din demo sunt sintetice și etichetate; protocoalele A2A v1.0 și AG-UI 1.0 și mecanismele tranzacționale sunt reale.”

**NU spunem:**
- „Garantăm conformitatea legală” sau „Motorul live rulează deja reguli verificate juridic” → spunem onest că motorul aplică verificări deterministe pe un catalog `UNVERIFIED_DEV_STUB` și nu certifică conformitatea legală.
- „Melt-and-pour în țara X = interzis” (fals).
- „CBAM blochează importul” (fals: e cost și obligație de declarant).
- „EUR-Lex RSS actualizează automat regulile” (fals: este strict read-only, `autoRulesCreated: 0`).
- „Blacklist World Bank/ONU care interzice comerțul” (nu e drept UE pentru firme private).
- „Concurenții fac doar alerte” (Prewave face mult mai mult).
- „Avem clienți / piloți / BMW e client” (BMW apare doar ca **scenariu ilustrativ** în fixture).
- „MCP este integrat în aplicația principală” (este standalone, neconectat la `api`/`web`).
- Cifrele CBAM din demo prezentate ca reale.

---

# GLOSAR A–Z

- **A2A (Agent2Agent):** protocol standard prin care agenți din organizații diferite comunică structurat (Agent Card, JSON-RPC, Tasks), fără să-și expună datele interne.
- **A2UI:** protocol de UI generat declarativ de LLM. Nu îl folosim.
- **Achizitor:** utilizatorul nostru, managerul de achiziții. Poate aproba până la €200k.
- **AG-UI:** protocol de streaming între agent și interfață (SSE), cu interrupt/resume pentru aprobări.
- **Agent Card:** „cartea de vizită” JSON a unui agent A2A (`/.well-known/agent-card.json`).
- **Agent-native:** aplicație construită de la început în jurul agenților care execută acțiuni, nu un chatbot lipit pe o aplicație clasică.
- **Alocare gratuită (free allocation):** certificate ETS primite gratuit de industria UE. Se elimină treptat până în 2034, iar în paralel CBAM crește.
- **Anexa XVII (833/2014):** lista produselor din oțel interzise din Rusia. Include 7208.
- **Anexa XXXVI (833/2014):** țările partenere scutite de dovada originii input-urilor: CH, NO, UK, LI.
- **Antidumping:** taxă pe importuri vândute sub prețul normal.
- **Aprobator financiar:** rol cu autoritate pentru planuri > €200k.
- **ARR:** venit anual recurent din abonamente.
- **Audit log:** jurnal append-only cu tot ce s-a întâmplat și cine a făcut.
- **BF-BOF:** furnal + convertizor, ruta clasică de oțel, cu emisii mari.
- **Bobină (coil):** oțel laminat înfășurat. HRC = Hot-Rolled Coil.
- **Bramă (slab):** semifabricat gros din care se laminează tabla. CN 7207 12 10.
- **Broker vamal / reprezentant vamal:** firmă care face formalitățile vamale pentru importator.
- **Buffer:** stoc de siguranță.
- **Buget comercial autorizat:** €380k, include CBAM, nu include pierderea din oprire.
- **CBAM:** taxa UE pe carbonul încorporat în importuri (oțel, aluminiu, ciment, îngrășăminte, hidrogen, electricitate).
- **CBAM factor:** procentul de alocare gratuită care se mai păstrează: 97,5% (2026) → 0 (2034).
- **Cenți întregi:** stocarea banilor ca întregi, ca să evităm erorile de rotunjire.
- **Certificat CBAM:** instrumentul cumpărat de declarant pentru fiecare t CO₂. Prețul urmează EUA.
- **CN code:** codul de produs de 8 cifre din Nomenclatura Combinată a UE.
- **Continuitate:** plan fără nicio zi de oprire.
- **Contraofertă:** propunere de preț sau condiții diferite față de oferta primită.
- **Cost economic total:** landed cost + zilele de oprire × costul pe zi.
- **Cotă / contingent tarifar (TRQ):** cantitate cu taxă redusă. Peste ea, din 2026, se plătesc 50% pentru oțel.
- **Declarant CBAM autorizat:** singurul care poate importa mărfuri CBAM peste pragul de 50 t/an.
- **De minimis (50 t):** pragul anual sub care un importator e scutit de CBAM.
- **Delivered price:** preț cu transportul inclus.
- **Downtime:** oprirea liniei de producție din lipsă de material.
- **EAF:** cuptor cu arc electric care topește fier vechi, cu emisii mai mici.
- **Emisii încorporate:** CO₂ emis la producerea mărfii (t CO₂/t produs).
- **EN 10025:** standard european pentru oțel de construcții laminat la cald.
- **EN 10204 3.1:** formatul uzual de certificat de inspecție (MTC). Nu e cerut explicit de lege.
- **ERP:** sistemul de gestiune al firmei (SAP, Oracle): stocuri, comenzi, facturi.
- **ETA:** ziua estimată a sosirii.
- **EU ETS / EUA:** piața europeană de certificate de emisii / certificatul (1 t CO₂).
- **EUR-Lex / JO:** portalul legislației UE / Jurnalul Oficial.
- **Evidence (dovadă):** document care atestă proveniența sau emisiile unui lot.
- **Favorit:** furnizor preferat al cumpărătorului. Schimbă doar ordinea între planuri eligibile.
- **Firm quote:** ofertă fermă, nenegociabilă.
- **Fixture:** fișier cu date de test (sintetice) pe care rulează sistemul.
- **Flag-uri (withinBudget / continuity / confirmed):** cele 3 criterii evaluate separat pentru fiecare plan.
- **Heat number:** numărul unic al șarjei de oțel. Leagă lotul de cuptor și țară.
- **HITL (Human-in-the-Loop):** omul aprobă înainte de acțiunile angajante.
- **HRC:** Hot-Rolled Coil, oțel laminat la cald în bobine.
- **HS code:** primele 6 cifre ale codului vamal, mondiale.
- **Idempotență:** aceeași cerere repetată produce același rezultat, fără dubluri.
- **Incoterms (FOB, CFR, DAP):** reguli despre cine plătește transportul și unde trece riscul.
- **Interrupt / resume:** oprirea fluxului agentului pentru o decizie umană și reluarea lui.
- **JSON-RPC:** format de apel de procedură la distanță în JSON, folosit de A2A.
- **Just-in-time:** stocuri minime, eficiente dar fragile.
- **Landed cost:** cost total la poarta fabricii (preț + transport + taxe/CBAM).
- **Lot / lot comun:** cantitate concretă. C1 și C2 împart același lot de 300 t.
- **Markup (default values):** adaos de 10/20/30% (2026/27/28) pe valorile implicite de emisii.
- **MCP / MCP Apps:** protocol pentru unelte și date expuse agenților / extensie cu UI interactiv `ui://`.
- **Melt and pour:** țara unde oțelul a fost topit și turnat prima dată.
- **MTC (Mill Test Certificate):** certificatul de calitate al lotului. Din 2026 conține țara de melt-and-pour + heat number.
- **Negociere neangajantă:** discuții de preț care nu obligă juridic.
- **OEM:** producătorul final (ex. constructorul auto).
- **Origine vamală:** țara de „transformare substanțială” a mărfii.
- **Plafon intern (€835/t):** prețul maxim pentru B care încă deblochează planul. Nu se trimite niciodată.
- **Policy Gateway:** codul care filtrează tot ce iese spre furnizori (allowlist, anti-leak).
- **PO (Purchase Order):** comanda de achiziție. PO #1042 = comanda inițială.
- **Pre-calificat:** furnizor deja verificat tehnic și comercial.
- **Procurement:** achiziții.
- **Prompt injection:** text malițios care încearcă să schimbe comportamentul unui LLM. La noi, mesajele furnizorilor sunt date neîncrezătoare.
- **RBAC:** controlul accesului pe roluri, verificat pe server.
- **REPLAY MODE:** mod de rulare cu răspunsuri LLM înregistrate, etichetat în UI, folosit pentru teste și avarii.
- **RFQ:** cerere de ofertă.
- **Safeguard:** măsură temporară de protecție comercială. Cea pe oțel a fost înlocuită de 2026/1384.
- **Sancțiuni (833/2014):** interdicții UE față de Rusia, inclusiv pe oțel.
- **SCRM:** Supply Chain Risk Management (Prewave, Resilinc, Everstream).
- **SOURCING:** modul de achiziție inițială pe același motor (cumperi fără criză).
- **Spot:** preț pentru livrare imediată pe piața curentă.
- **SSE:** Server-Sent Events, stream de la server la browser.
- **State machine:** mașina de stări a workflow-ului, cu tranziții explicite.
- **Stockist / depozit regional:** distribuitor cu stoc în UE (B).
- **TAM / SAM / SOM:** piața totală / servibilă / obtenabilă.
- **TARIC:** baza de date tarifară a UE (coduri de 10 cifre).
- **Tier-1 / Tier-2:** furnizori direcți ai OEM-ului / furnizorii acestora.
- **Trusted Alternative:** eticheta planului care folosește furnizori de încredere sau favoriți.
- **TTL:** durata de valabilitate a unei oferte (15 min).
- **Valori implicite (default values):** emisii standard publicate de Comisie, folosite când lipsesc datele verificate. Sunt mai mari.
- **Verificator acreditat:** organism independent care verifică emisiile reale ale unei instalații (Art. 8 CBAM).
- **Zod:** librărie TypeScript de validare a schemelor de date.
