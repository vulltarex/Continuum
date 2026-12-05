# Verificare juridică din surse primare: CN 7208 38 00 (#44 §8)

**Echipa de research · verificat pe 2026-12-05 · surse: EUR-Lex (Jurnalul Oficial și text consolidat)**

Fișiere livrate (gata de mutat în `fixtures/compliance/` după ce se face merge la #44):
- [`rules_catalog.verified.json`](rules_catalog.verified.json): 8 reguli `VERIFIED_PRIMARY_SOURCE`
- [`supplier_profiles.synthetic.json`](supplier_profiles.synthetic.json): istoric sintetic pentru B, C, D

> Disclaimer: verificat pentru demo. Regulile sunt simplificate în verificări deterministe pentru CN 72083800 și nu certifică conformitatea vreunei tranzacții reale.

## 1. Rezumat verificare

| Act | Există? | Ce am confirmat textual | Aplicabil de la |
|---|---|---|---|
| **Reg. (UE) 2023/956** (CBAM), JO L 130, 16.5.2023 | ✅ | Anexa I: Capitolul 72 „Iron and steel” (fără feroaliajele listate și fără 7204), deci **7208 38 00 intră în CBAM**. Art. 4: import doar prin *authorised CBAM declarant*. Art. 8(1): emisiile reale se verifică de un verificator acreditat. Anexa III pct. 1 exceptează IS, LI, NO, CH (plus Büsingen, Heligoland, Livigno, Ceuta, Melilla) | Perioada definitivă: 1.1.2026 (Art. 36(2)(b)) |
| **Reg. (UE) 2025/2083** (CBAM Omnibus), adoptat 8.10.2025, JO L 17.10.2025 | ✅ | Art. 2a nou: scutire *de minimis* sub **50 t masă netă/importator/an calendaristic** (Anexa VII pct. 1). Peste prag se aplică toate obligațiile pentru **toate** importurile din anul respectiv (Art. 2a(2)). Declarația CBAM se depune până la 30 septembrie a anului următor | În vigoare din a 3-a zi de la publicare (20.10.2025) |
| **Reg. Consiliului (UE) nr. 833/2014, Art. 3g** (text consolidat 24.07.2026) | ✅ | **Anexa XVII listează 7208**. (1)(a)–(c): interzis importul de produse care au originea în RU sau sunt exportate din RU. (1)(d): interzis importul de produse procesate într-o țară terță care încorporează oțel rusesc din Anexa XVII. La import, importatorul **trebuie să dovedească originea input-urilor**, cu excepția importurilor din țările partenere din Anexa XXXVI (CH, NO, UK, LI) | (a): 16.3.2022 (Reg. 2022/428) · (d): 30.9.2023 · input 7207 11: 1.4.2024 · input **7207 12 10** și 7224 90: **1.10.2028** |
| **Reg. (UE) 2026/1384** (Steel Regulation), adoptat 17.6.2026, JO L 24.6.2026 | ✅ | Anexa I: **7208 38 00 este în categoria 1A** „Non Alloy and Other Alloy Hot Rolled Sheets and Strips”. Cotă anuală 1A: **5.198.754 t**. Peste cotă se plătește o **taxă de 50 % ad valorem** (Art. 2(3)). Exceptate de la cote: IS, LI, NO (Art. 2(5)). Art. 4(1): la import se declară țara de **melt and pour**, cu dovezi verificabile (de exemplu MTC) | 1.7.2026; Art. 4(1) de la **1.10.2026** (Art. 14(b)) |
| **Reg. de punere în aplicare (UE) 2026/1963**, adoptat 28.8.2026, JO L 31.8.2026 | ✅ | Art. 1(1): **Mill Test Certificate cu țara de melt-and-pour și heat number**. Art. 1(2): 8 tipuri de documente complementare. Art. 1(3): documentele alternative sunt acceptate singure **doar între 1.10.2026 și 30.9.2027**. Art. 2(3): fără dovadă, **importul este respins** | 1.10.2026 |

Linkuri ELI: [2023/956](http://data.europa.eu/eli/reg/2023/956/oj) · [2025/2083](http://data.europa.eu/eli/reg/2025/2083/oj) · [833/2014 consolidat](https://eur-lex.europa.eu/legal-content/EN/TXT/HTML/?uri=CELEX:02014R0833-20260724) · [2026/1384](http://data.europa.eu/eli/reg/2026/1384/oj) · [2026/1963](http://data.europa.eu/eli/reg_impl/2026/1963/oj)

## 2. ⚠️ Constatări care schimbă logica din engine (pentru #44, #45, #48)

1. **Input din bramă rusească ≠ BLOCKED în decembrie 2026.** HRC (7208) se laminează de obicei din bramă (CN 7207 12 10), iar pentru brama rusească interdicția din Art. 3g(1)(d) se aplică abia de la **1.10.2028**. Dacă `demo_restricted_origin` spune doar „melt-and-pour RU”, rezultatul BLOCKED este juridic greșit.
   **Fix pentru fixture-ul Peer D din `demo_restricted_origin`:** `steelInputOriginCountry: "RU"` cu un input care nu intră sub derogare, de exemplu **HRC rusesc (7208) reprocesat sau re-expediat dintr-o țară terță**. Așa BLOCKED rămâne corect pe ambele temeiuri (3g(1)(a) și (d)). Regula din catalog are `inputCnDeferrals`, iar pentru input 7207 12 10 înainte de 2028 dă `REVIEW_REQUIRED`.
2. **Melt-and-pour este o cerință de transparență, nu un criteriu de origine.** Art. 4 din 2026/1384 nu blochează o țară anume. Blochează doar **lipsa dovezii**, prin respingerea importului (2026/1963 Art. 2(3)). Comisia evaluează abia până la 30.6.2028 dacă melt-and-pour devine baza pentru accesul la cote (Art. 12(5)).
   **Implicație:** dacă D nu are MTC, starea corectă este `EVIDENCE_REQUESTED`, iar dacă refuză să-l dea devine `BLOCKED`. Nu e BLOCKED doar pe baza țării.
3. **Și C are nevoie de dovezi la nivel de lot.** Peer C (non-UE, non-partener) intră sub 3g(1)(d), deci trebuie dovada originii input-urilor, și sub 2026/1963, deci trebuie MTC cu heat number. În `demo_recovery_compliance`, discovery-ul lui C trebuie să includă deja `MILL_TEST_CERT_EN10204` (cu `meltAndPourCountry` + `heatNumber`) și `ORIGIN_DECLARATION`. Altfel engine-ul îl marchează corect și pe C ca `EVIDENCE_REQUESTED` și se strică `B1+C2`.
4. **Peer B (UE, în liberă circulație)** nu declanșează CBAM, cota 2026/1384 sau declarația de melt-and-pour pentru cumpărător, pentru că importatorul de înregistrare le-a acoperit deja. Starea corectă este `PASS` / N/A.
5. **CBAM nu blochează niciodată.** Lipsa atestării instalației are doar efect de **cost**, prin valorile implicite (`DEFAULT_UNVERIFIED`). Obligația de declarant autorizat ține de cumpărător: la 200–300 t pragul de 50 t e mereu depășit.
6. **Cota 2026/1384 este expunere de cost, nu blocaj.** Dacă se epuizează cota din categoria 1A, se aplică 50 % ad valorem. Regula dă `REVIEW_REQUIRED` informativ. Optimizatorul **nu** include taxa de 50 % în costuri; dacă o adăugăm, schimbă toate cifrele de referință (€370k / €377k), deci recomand **să nu o modelăm** în V4.
7. **EN 10204 nu este cerut legal.** 2026/1963 spune explicit că MTC nu este un document armonizat; EN 10204 3.1 este doar practică din industrie. Enum-ul `MILL_TEST_CERT_EN10204` poate rămâne, dar validatorul trebuie să ceară câmpurile `meltAndPourCountry` + `heatNumber`, nu tipul EN 10204.
8. **`MELT_AND_POUR_CERT` nu există ca document juridic separat.** Informația vine din MTC sau din alternativele din Art. 1(2)/(3). Recomand să-l tratăm ca alias al „declarației de melt-and-pour din MTC/alternativă”.

## 3. Maparea dimensiunilor de proveniență → reguli

| Dimensiune (`OfferOriginMetadata`) | Regula care o folosește |
|---|---|
| `customsOriginCountry` | 833/2014 Art. 3g(1)(a) · domeniul CBAM (Anexa III) · cotele 2026/1384 (Art. 2(5)) |
| `shipmentOriginCountry` | 833/2014 Art. 3g(1)(a)(ii) „exported from Russia” · scutirea de dovezi pentru partenerii din Anexa XXXVI |
| `steelInputOriginCountry` | 833/2014 Art. 3g(1)(d) + derogările pe CN-ul input-ului |
| `meltAndPourCountry` | 2026/1384 Art. 4 + 2026/1963 (doar declarare + dovadă) |
| `supplierRegistrationCountry` | **niciuna** în dreptul UE pentru importul de bunuri. Nu o folosim drept criteriu de blocare. Sancțiunile pe persoane (Anexa I din Reg. 269/2014) nu sunt în scope |

## 4. Evidence types → temei legal

| `EvidenceType` | Temei | Ce trebuie să conțină |
|---|---|---|
| `MILL_TEST_CERT_EN10204` | 2026/1963 Art. 1(1); 2026/1384 Art. 4(1) | țara de melt-and-pour + heat number, legate de lot |
| `MELT_AND_POUR_CERT` | 2026/1963 Art. 1(2)/(3) (alternative) | aceleași 2 câmpuri. Acceptat singur doar până la 30.9.2027 și declanșează controale documentare |
| `ORIGIN_DECLARATION` | 833/2014 Art. 3g(1)(d) al. 2 | originea input-urilor de oțel folosite în țara terță |
| `CBAM_INSTALLATION_ATTESTATION` | 2023/956 Art. 8, Anexa VI / Art. 10(7) | emisii reale verificate de un verificator acreditat. Dacă lipsește, se aplică valorile implicite (cost) |
| `TECHNICAL_QUALIFICATION` | contractual (EN 10025), nu legal | poate fi reutilizat din istoricul furnizorului |

## 5. Replay regulatoriu simulat (`regulatory_replay_updates.json`)

Propunere: un eveniment care **reia o etapă reală din viitor**, marcat clar `simulated: true`:

- **Sfârșitul ferestrei de tranziție din 2026/1963 (1.10.2027, Art. 1(3) + Art. 3):** după această dată, documentele alternative nu mai sunt acceptate singure, MTC devine obligatoriu.
- În demo, „derulăm” momentul: o ofertă care se baza doar pe o declarație a furnizorului trece din `REVIEW_REQUIRED` în `EVIDENCE_REQUESTED`. Agentul trimite automat `compliance.evidence_request` prin A2A pentru MTC, iar ofertele neafectate sunt reutilizate.
- Etichetă în UI: „SIMULATED REGULATORY REPLAY: time-shifted to 1 Oct 2027”, cu link real la 2026/1963. Nu se prezintă niciodată drept lege nou publicată.

## 6. Narațiune demo (pentru #24, codex)

**`demo_recovery_compliance`** (~40 s din cele 180):
> „Agentul a găsit trei furnizori. D e furnizorul nostru de încredere, dar pentru lotul ăsta lipsește Mill Test Certificate-ul cu țara de melt-and-pour și heat number, cerut din 1 octombrie 2026 de Regulamentul 2026/1384 și de 2026/1963. Fără el, vama respinge importul. Agentul nu ghicește: trimite singur cererea de dovezi prin A2A, validează documentul pe lot și pe revizie, abia apoi pune B1+D1 pe masă ca *Trusted Alternative* la €378.500. Decizia și semnătura rămân la om.”

**`demo_restricted_origin`** (~30 s):
> „Aici D e cel mai ieftin, €354.500, și e chiar favoritul nostru. Dar oțelul din lotul ăsta e rusesc. Articolul 3g(1)(d) din 833/2014 interzice din 2023 oțelul procesat în țări terțe din input rusesc din Anexa XVII, iar 7208 e pe listă. Oferta e exclusă determinist, cu articolul și linkul EUR-Lex afișate, oricât de bun ar fi istoricul furnizorului.”

**De spus:** „sancțiunile blochează, CBAM costă, melt-and-pour cere dovada pe lot”, „regulile sunt în cod, cu articolul și sursa, nu în prompt”, „istoricul economisește recalificarea, nu înlocuiește dovada pe lot”.
**De evitat:** „melt-and-pour în țara X înseamnă interzis” (fals); „blacklist World Bank/ONU care interzice comerțul” (nu e drept UE pentru firme private); „CBAM blochează importul”; „verificăm conformitatea legală” (spunem „verificări deterministe pe baza actelor citate”); orice cifră de cost CBAM prezentată ca reală (cele din `cbam.ts` sunt sintetice).

## 7. Ce rămâne deschis / neverificat

- **Distribuția pe țări a cotelor 2026/1384** (act de punere în aplicare separat, Art. 5): necitit. Nu afectează catalogul, pentru că regula de cotă dă doar flag informativ.
- **Data primei vânzări de certificate CBAM (1.2.2027)** și pragul de deținere de 50 %: le avem doar din rezumatul 2025/2083, nu verbatim. Nu sunt folosite în catalog.
- **FAQ-ul Comisiei despre Art. 3g** (dacă MTC e dovada recomandată pentru input-uri): PDF-ul n-a putut fi citit. Catalogul nu se bazează pe el.
- **Schema JSON finală din #44** nu e încă pe `main`. Când apare, mapăm cheile (conținutul juridic nu se schimbă) și rulăm `node tools/validate_compliance_catalog.mjs --strict-verified` (#51) înainte de freeze-ul de la 11:30.
