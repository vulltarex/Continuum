# Research CarbonClear: oțel importat în România, costuri, CBAM și riscul rutelor

Data: 2026-12-05 · autor: Stefan (cu Claude Code) · pentru ideea din `docs/IDEA.md` (branch `cristi`)

> **Cum citești cifrele.** Fiecare cifră are o etichetă:
> - **[V]** = verificată într-o sursă din 2026 (link la final);
> - **[E]** = estimare de-a noastră, făcută din surse vechi sau parțiale; e bună pentru catalogul din demo, dar nu e o cotație reală;
> - **[?]** = n-am găsit-o, trebuie verificată (de obicei în Anexa I a Reg. 2025/2621 sau în TARIC).
>
> Destinația de referință: fabrica fictivă de piese auto din **Pitești/Mioveni (Argeș)**, comandă de **500 t de oțel laminat la cald (HRC, CN 7208)**.

---

## 0. Pe scurt: 7 lucruri importante pentru echipă

1. **Scenariul din demo s-a întâmplat deja.** În septembrie 2026, loviturile Rusiei au oprit cele trei combinate care făceau ~90% din oțelul Ucrainei: Zaporizhstal, Kametstal (Kamianske) și ArcelorMittal Kryvyi Rih. Un director Metinvest a spus „Ucraina nu mai are industrie siderurgică”. E un argument foarte bun pentru pitch. [V]
2. **Marea Neagră e acum cea mai periculoasă rută comercială din lume** (FT, oct. 2026): peste 570 de nave lovite din ianuarie. Joint War Committee (comitetul de risc de război al asigurătorilor de la Lloyd's) a extins în septembrie 2026 zona de risc de război la aproape toată marea. **Excepție: o fâșie de 12 mile marine de-a lungul coastelor României, Bulgariei, Turciei și Georgiei.** [V]
3. **Din 13 noiembrie, cinci din șase nave atacate lângă România și Bulgaria fuseseră înainte în porturi ucrainene** (Ambrey). Riscul ține deci și de istoricul navei, nu doar de rută. [V]
4. **Din 1 iulie 2026 vechea salvgardare a UE a fost înlocuită de Reg. (UE) 2026/1384:** cotele sunt cu ~47% mai mici, taxa peste cotă e de **50%**, iar documentul „melt and pour” (unde a fost topit oțelul) e obligatoriu din 1 octombrie 2026. **Taxa de 50% se aplică și țărilor cu acord de liber schimb.** [V]
5. **Taxa CBAM pe HRC variază de la ~€80/t (Japonia, Coreea) la ~€278/t (India) și ~€635/t (Indonezia)** la prețul certificatelor din T3 2026, de €82,32/t CO₂. Formula e în secțiunea 2 și a fost verificată pe două surse. [V/E]
6. **Prețul de referință pentru HRC în UE e de ~€805/t ex-works în Europa de Nord** (Fastmarkets, 3 dec. 2026). Importul turcesc DDP (livrat și vămuit) în sudul Europei e €780–810/t. [V]
7. **Dunărea are cote foarte scăzute.** Transportul pe barjă Reni/Izmail → Constanța a crescut de la ~$20/t (iulie) la **~$92/t** (noiembrie), iar barjele merg la 25–50% din capacitate. [V]

---

## 1. API-uri pentru serverul MCP de risc al rutelor (întrebarea 1)

Recomandarea pentru hackathon e marcată cu ⭐. Toate pot fi apelate o dată, iar răspunsul salvat ca fișier JSON pentru demo (așa cum e scris în secțiunea 9 din IDEA.md).

### 1.1 Vreme pe uscat și pe mare
| API | Cheie? | Ce ne dă | Limite / atenție |
|---|---|---|---|
| ⭐ **Open-Meteo Forecast** `api.open-meteo.com/v1/forecast` | **nu** | vânt, rafale, precipitații, ninsoare, vizibilitate, pe coordonate | 10.000 de apeluri/zi, doar pentru uz necomercial [V] |
| ⭐ **Open-Meteo Marine** `marine-api.open-meteo.com/v1/marine` | **nu** | înălțimea, direcția și perioada valurilor (vânt, hulă, combinat) | dacă vin valori nule, setează explicit parametrul `models` [V] |
| MET Norway (`api.met.no`) | nu (cere User-Agent) | prognoză globală | header User-Agent obligatoriu [V] |
| ⭐ **GDACS** `gdacs.org/gdacsapi/api/events/geteventlist/SEARCH` | **nu** | alerte ONU/UE: cutremure, cicloane, inundații, incendii (GeoJSON) | pentru riscul de catastrofă naturală pe rută [V] |
| NASA EONET | nu | furtuni, incendii, vulcani | documentația oficială n-am verificat-o [?] |

### 1.2 Conflict și război
| API | Cheie? | Ce ne dă | Limite / atenție |
|---|---|---|---|
| ⭐ **GDELT DOC 2.0** `api.gdeltproject.org/api/v2/doc/doc` | **nu** | știri din toată lumea filtrate după cuvinte cheie sau țară, cu ton; actualizat la 15 min | e un API de știri, nu de evenimente codificate; gratuit, inclusiv pentru uz comercial [V] |
| **ACLED** `acleddata.com/api/acled/read` | cont gratuit + **OAuth** | evenimente de conflict cu coordonate (atacuri, bombardamente) | din sept. 2025 nu mai merge cu cheie simplă, doar OAuth; accesul la API poate depinde de nivelul contului [V] |
| GDELT Cloud | cheie `gdelt_sk_…` | endpoint de conflict-events | serviciu separat de GDELT Project; planul gratuit e neclar [?] |
| **Tabel static de zone** (făcut de noi) | — | zonele JWC listate, coridorul ucrainean, Bab el-Mandeb | ⭐ recomandat: e determinist și îl controlăm în demo |

### 1.3 Rute rutiere, maritime și feroviare
| API / librărie | Cheie? | Ce ne dă | Limite / atenție |
|---|---|---|---|
| ⭐ **OpenRouteService** | cheie gratuită | rutare pentru camioane grele (`driving-hgv`) | 2.000 de rute/zi, 40/min [V] |
| GraphHopper | cheie gratuită | profil de camion | 500 de credite/zi, uz necomercial [V] |
| OSRM (`router.project-osrm.org`) | nu | rutare auto | serverul public are doar profil de mașină, nu de camion [V] |
| ⭐ **searoute** (Eurostat, Python; `searoute-ts` pentru TypeScript) | nu (e librărie) | linia maritimă port→port și distanța în mile marine, cu opțiuni de a ocoli Suezul etc. | doar pentru vizualizare, nu pentru navigație [V]. **Ar fi o dependență nouă, deci trebuie întrebat omul** |
| aisstream.io | cheie gratuită | poziții AIS ale navelor în timp real (WebSocket) | în BETA, întârziere de 1–3 min, fără garanții [V] |

### 1.4 Bani, reglementări, sancțiuni
| API | Cheie? | Ce ne dă |
|---|---|---|
| ⭐ **Frankfurter** `api.frankfurter.dev/v2/...` | **nu** | cursuri valutare BCE (USD→EUR pentru cotațiile FOB/CFR) [V] |
| OpenSanctions | cheie (gratuită doar pentru academic, ONG, jurnalism) | verifică dacă un furnizor e sancționat [V] |
| TARIC (UE) | — | taxe antidumping și de salvgardare; n-am găsit un API public curat, deci un tabel static e suficient [?] |
| Prețul CBAM | — | publicat trimestrial de Comisie: €75,36 (T1), €75,28 (T2), **€82,32 (T3 2026)**; prețul pentru T4 se publică pe 4 ian. 2027 [V]. Îl punem ca valoare fixă în config |

**Recomandare de arhitectură:** serverul MCP de risc expune unelte de tipul `weather_risk(route)`, `conflict_risk(route)`, `ops_risk(route)` și `route_score(route)`. Primele două apelează Open-Meteo și GDELT (sau citesc răspunsul salvat). Restul vin din tabelele statice de mai jos, deci rezultatul e determinist.

---

## 2. Taxa CBAM pe țări (întrebarea 2)

### 2.1 Formula (verificată pe două surse)
```
CBAM €/t = (DV × (1 + markup) − Benchmark × CBAM_factor) × Preț_certificat
         = (DV × 1,10 − 1,370 × 0,975) × 82,32        (HRC, 2026)
         = (DV × 1,10 − 1,336) × 82,32
```
- **DV** = valoarea implicită (default) de emisii pe țară, în t CO₂e pe tonă de oțel;
- **markup** = 10% în 2026, 20% în 2027, 30% din 2028 [V];
- **benchmark** = 1,370 t CO₂e/t pentru ruta furnal + convertizor (BF-BOF) [V];
- **factorul CBAM** 2026 = 97,5%, adică partea din alocarea gratuită care se scade.

Verificare: pentru Coreea, (2,118×1,1 − 1,336)×82,32 = **€81,8**, exact cifra din cbamguide. Pentru Japonia ies **€80,2**, tot ca în sursă. ✔
Dacă furnizorul are **emisii reale verificate** (de exemplu un cuptor electric EAF cu ~0,5 t CO₂e/t), taxa scade spre zero.

### 2.2 Tabel CBAM pentru HRC (CN 7208), cu preț T3 2026 de €82,32
| Țară | DV (t CO₂e/t) | CBAM €/t | La 500 t | Sursa |
|---|---|---|---|---|
| Japonia | 2,100 | **€80** | €40.100 | [V] |
| Coreea de Sud | 2,118 | **€82** | €40.900 | [V] |
| Vietnam | 2,350 | **€103** | €51.400 | [V] |
| Turcia | 2,428 | **€110** | €55.000 | [V] |
| Turcia (țagle, CN 7207) | 2,310 | €99 | — | [V] |
| China | 3,187 | **€179** | €89.300 | [V] |
| „Alte țări” (valoarea de rezervă) | 4,049 | **€257** | €128.300 | [V] |
| India | 4,280 | **€278** | €138.800 | [V] |
| Indonezia | 8,230 | **€635** | €317.600 | [V] |
| Ucraina, Serbia, Egipt, Algeria, Taiwan, Brazilia | — | ? | — | [?] lipsesc din surse; trebuie citite rândurile CN 7208 din Anexa I a Reg. 2025/2621 (corectat de 2026/1740) |

**Observații:**
- Egiptul și Algeria produc oțel în cuptoare electrice (EAF) din fier redus direct cu gaz (DRI), deci au **emisii reale mici**. Dacă furnizorul trimite date verificate, iese mult mai ieftin decât la valoarea implicită. Egiptul nu are o piață de carbon recunoscută, deci plătește CBAM integral. [V]
- În 2027 markup-ul urcă la 20%, iar CBAM pe HRC indian ajunge la ~€314/t [E]. E bine de arătat în UI, cu un selector de an.

### 2.3 Ce alte taxe se mai adaugă (pentru „costul real”)
| Țară | Antidumping pe HRC | Salvgardare (din 1.07.2026) |
|---|---|---|
| Egipt | **11,7%** [V] | cotă pe țară, 50% peste cotă |
| Japonia | **6,9%–30%** (Tokyo Steel 6,9%, Nippon Steel 30%) [V] | idem |
| Vietnam | **12,1%** (Hoa Phat Dung Quat e exceptat) [V] | idem |
| India | **0%**: ancheta s-a închis fără taxe [V] | idem (cota Indiei pentru UE era aproape epuizată în dec.) [V] |
| China | taxă din 2017 (Reg. 2017/649) [V]; procentul exact [?] | idem |
| Turcia | taxă din 2021 [V]; procentul exact [?] | idem |
| Ucraina | — | Metinvest spune că UE a redus cotele pentru Ucraina cu peste 50% [V] |

---

## 3. Prețuri pentru materialele feroase (piața, dec. 2026)

| Produs | Preț | Bază de livrare | Sursa |
|---|---|---|---|
| **HRC** (laminat la cald, CN 7208), producție UE | **€805/t** | ex-works N. Europa / Italia, 3 dec. | [V] |
| HRC turcesc | **€630/t FOB**; €640–660 CFR Italia cu antidumping inclus; **€780–810 DDP** sudul Europei | | [V] |
| HRC indian | **$730–760/t CFR** UE | fără tranzacții; cota e aproape plină | [V] |
| CRC (laminat la rece, 7209) | ~€880–920/t | HRC + €80–110 | [E] |
| HDG (tablă zincată, 7210) | ~€900–950/t | HRC + €100–140 | [E] |
| Tablă groasă (7208 >10 mm) | ~€820–880/t | | [E] |
| Țagle (7207) | ~$480–520/t FOB Marea Neagră / Asia | | [E] |
| Armătură B500 (7214) | ~€600–660/t | Europa de Sud-Est | [E] |
| Sârmă trasă / wire rod (7213) | ~€620–680/t | | [E] |
| Fontă brută (7201) | ~$380–420/t CFR | | [E] |
| DRI/HBI (7203) | ~$320–370/t | | [E] |
| **Fier vechi HMS 1&2 80:20** (7204) | **$392–403/t CFR Turcia**; indicele LME/Platts $401,15 (1–2 dec.) | | [V] |
| Minereu sinterizat / peleți (2601) | DV Ucraina 0,132 t CO₂e/t (pentru CBAM) | | [V] |

Ce mișcă prețul acum: închiderea zonei calde la un producător integrat din Italia, o oprire la o oțelărie din Izmir (Turcia) și cotele de import epuizate. Analiștii se așteaptă la ~€800/t în decembrie, cu creștere în ianuarie. [V]

---

## 4. Țară → regiune → rută → cost → risc (întrebările 2 și 3)

### 4.1 Cum calculăm riscul (propunere de formulă deterministă pentru serverul MCP)
```
Risc_rută (0–100) = 100 × [1 − (1−W)(1−M)(1−O)(1−R)]
```
| Factor | Ce înseamnă | Cine îl impune / de unde vine | Sursa de date |
|---|---|---|---|
| **W** război/conflict | lovituri cu rachete, drone, nave de suprafață fără echipaj (USV) sau mine pe rută; fabrica bombardată | Rusia (lovituri asupra porturilor, navelor și fabricilor din Ucraina); Ucraina (lovituri pe navele „flotei fantomă”); houthii (Marea Roșie) | GDELT + tabel static de zone JWC |
| **M** meteo | vânt de peste Beaufort 7–8, valuri mari, ceață sau zăpadă la Bosfor, cote scăzute pe Dunăre | natura; închiderile le decid **Autoritatea Navală Română (ANR)** la Constanța și **autoritățile turcești** la strâmtori | Open-Meteo, Open-Meteo Marine, GDACS |
| **O** operațional | cozi la vamă și la graniță, schimbarea ecartamentului, lipsa vagoanelor, congestie în port | vamele bulgare (Kapıkule), Ukrzaliznytsia (cote de vagoane), capacitatea porturilor | tabel static |
| **R** reglementare | cotă epuizată (50% în plus), CBAM mare, antidumping, sancțiuni | **UE** (Reg. 2026/1384, CBAM, antidumping); comitetul **JWC al Lloyd's** (prima de asigurare) | tabel static |

Exemplu: rută Danube Izmail→Constanța cu W=0,6, M=0,4, O=0,3, R=0,2 → risc = 100×[1−0,4×0,6×0,7×0,8] = **87** (roșu).
Utilizatorul alege raportul cost/risc, iar scorul final = α × cost_normalizat + (1−α) × risc.

Costul total (CIF→Pitești) pe tonă = preț FOB + transport + asigurare (inclusiv prima de război) + taxă vamală/antidumping + CBAM + manipulare în port + transport intern + costul financiar al zilelor de tranzit.

### 4.2 Costuri comune în România [E]
- Manipulare în portul Constanța: ~€8–12/t
- Constanța → Pitești: tren ~€15–20/t, camion ~€20–28/t (~330 km)
- Taxă de drum pentru camioane în România (din 1.10.2026): 0,48 lei/km pe autostrăzi și drumuri expres, 0,24 lei/km pe drumuri naționale, pentru camioane de peste 12 t Euro VI [V]
- Camion complet: ~24 t de oțel per camion

---

### 🇺🇦 UCRAINA
**Situația:** cele trei combinate principale s-au oprit după loviturile din aug.–sept. 2026. Kametstal e oprit după un atac cu rachetă balistică în noaptea de 11 septembrie. ArcelorMittal Kryvyi Rih spune că nu poate reporni. Rusia susține că a lovit Zaporizhstal la mijlocul lui octombrie. [V] **Recomandare: în demo, Ucraina e furnizorul „ieftin, dar fragil”, cel care cade.**

| Regiune / producător | Rută spre Pitești | Transport €/t | Tranzit | Risc | De ce / cine impune riscul |
|---|---|---|---|---|---|
| **Zaporizhzhia** (Zaporizhstal, Metinvest) | tren → Vadul-Siret (schimbarea ecartamentului 1520→1435 mm) → Suceava → Pitești | €55–75 [E] (din care transbordare €42–55 [V, sursă slabă]) | 7–14 zile | **95 🔴** | combinat **oprit** (lovituri rusești, aug.–oct. 2026); orașul e aproape de linia frontului; 1.098 de vagoane la coadă la Vadul-Siret (23 oct.) [V] |
| **Dnipro / Kamianske** (Kametstal) | tren → Vadul-Siret sau Halmeu | €55–75 [E] | 7–12 zile | **90 🔴** | oprit după atacul balistic din 11 sept.; exporta armătură B500C în România [V] |
| **Kryvyi Rih** (ArcelorMittal) | tren → Halmeu (boghiuri schimbabile, UZ Cargo Poland, din mai 2026) [V] | €50–70 [E] | 6–10 zile | **90 🔴** | lovit cu rachete pe 16 aug.; nu poate reporni [V] |
| Orice regiune → **Pivdennyi/Odesa pe mare** → Constanța | coridorul maritim ucrainean | $25–40 + primă de război [E] | 3–6 zile + așteptare | **98 🔴** | două nave cu cereale lovite lângă Odesa pe 25–26 noiembrie; armatorii nu mai trimit nave în Pivdennyi, Odesa și Chornomorsk [V] |
| Orice regiune → **Izmail/Reni pe Dunăre** → Galați/Constanța | barjă | **$92/t** (nov.) în loc de $20 normal [V] | 5–15 zile | **85 🔴** | cote record de scăzute (Ruse: −72 cm sub recordul din 2003); barje la 25–50% din capacitate; risc de război la Sulina [V] |
| Vestul Ucrainei (depozite, relaminare) | camion → Siret / Porubne | €40–60 [E] | 2–4 zile | **55 🟠** | lovituri asupra rețelei electrice; cozi la vamă; risc mai mic decât în est [E] |

**Ruta cu riscul cel mai mic din Ucraina:** camion sau tren din vest → Halmeu/Siret. Pe mare, NU prin Odesa sau Dunăre.

---

### 🇹🇷 TURCIA (primul furnizor al UE, 15,7% din importuri în S1 2026 [V])
| Regiune / producător | Rută spre Pitești | Transport €/t | Tranzit | Risc | De ce / cine impune riscul |
|---|---|---|---|---|---|
| **Ereğli / Zonguldak** (coasta Mării Negre; Erdemir) | navă Ereğli → Constanța, **fără strâmtori** → tren spre Pitești | $15–25 + €25 în România [E] | 2–3 zile pe mare | **35 🟡** | Marea Neagră e zonă JWC (prima de război), dar ruta poate merge prin **fâșia exceptată de 12 mile** de-a lungul coastelor Turciei, Bulgariei și României [V]; furtunile de iarnă închid Constanța la vânt de Beaufort 7–8 [V] |
| **Marmara / Gebze / Izmit** (Çolakoğlu ș.a.) | navă prin **Bosfor** → Constanța | **~$26,5/t** (lot de 3.000 t, data neclară) [V] | 2–4 zile + strâmtoare | **40 🟡** | Bosforul se închide la ceață sau zăpadă (în dec. 2025 traficul a fost suspendat; tancurile au așteptat până la ~12 zile) [V] |
| Marmara / Istanbul | **camion** Kapıkule → Bulgaria → Ruse-Giurgiu → Pitești | €2.500–3.500/camion ≈ **€105–145/t** [V] | 3–7 zile | **45 🟠** | coadă de 25 km și 15–20 h la Kapıkule (ian. 2026), uneori 24–72 h; limită de permise de transport Turcia–UE; acestea le impun vamele bulgare și sistemul de permise al UE [V] |
| **Izmir / Aliağa** (Habaș; o oțelărie a avut o oprire recentă [V]) | navă prin Dardanele + Bosfor → Constanța | $25–35 [E] | 3–5 zile | **45 🟠** | ambele strâmtori; oprire la o oțelărie din regiune [V] |
| **Iskenderun / Hatay** (İsdemir, Tosyalı) | navă prin Mediterana estică → Dardanele → Bosfor → Constanța | $28–40 [E] | 5–7 zile | **45 🟠** | zonă cu risc seismic (GDACS); strâmtori; aproape de Siria/Mediterana de Est [E] |

**Taxe pentru Turcia:** CBAM ~€110/t pe HRC; antidumping din 2021 [?]; cotă de salvgardare. **Ruta cu riscul cel mai mic: Ereğli → Constanța pe fâșia de coastă de 12 mile.**

---

### 🇷🇸 SERBIA (în afara UE: CBAM și cotă se aplică)
| Regiune / producător | Rută | Transport €/t | Tranzit | Risc | De ce |
|---|---|---|---|---|---|
| **Smederevo** (HBIS: 2,2 Mt/an HRC și CRC [V]) | camion → Moravița/Stamora → Timișoara → Pitești (~650 km) | €25–45 [E] | 1–2 zile | **20 🟢** | fără război; risc de reglementare: exporturile spre UE s-au înjumătățit sub măsurile UE, iar furnalul nr. 1 a fost oprit și repornit (date neclare) [V] |
| Smederevo | tren → Timișoara | €18–30 [E] | 2–4 zile | **18 🟢** | ecartament normal, fără transbordare [E] |
| Smederevo | barjă pe Dunăre → Turnu Severin / Giurgiu | €10–20 normal, mult mai mult la ape mici [E] | 3–6 zile | **40 🟡** | cote scăzute pe Dunăre (barje sârbești la 30–40% din capacitate, iulie) [V] |

CBAM pentru Serbia: [?] (ruta furnal+convertizor, deci probabil ~2,0–2,5 t CO₂e/t). **Cel mai sigur furnizor apropiat. E candidatul bun pentru „alternativa” din demo.**

### 🇧🇦 BOSNIA (ArcelorMittal Zenica) / 🇲🇰 MACEDONIA DE NORD
Camion sau tren prin Serbia, ~€40–60/t, 2–3 zile, **risc 25 🟢**. Starea producției în 2026 n-am verificat-o [?].

### 🇲🇩 MOLDOVA (Rîbnița, Transnistria)
**Risc 85 🔴:** regiune separatistă, risc politic și de sancțiuni, aproape de frontul din Ucraina. Nu o recomandăm [E].

---

### 🇪🇬 EGIPT (Ezz Steel: Alexandria, Sadat City, Suez)
| Rută | Transport | Tranzit | Risc | De ce |
|---|---|---|---|---|
| Alexandria → Dardanele → Bosfor → Constanța | $30–45/t [E] | 5–8 zile | **35 🟡** | strâmtorile iarna; antidumping 11,7% [V]; producție electrică cu fier redus din gaz (emisii mici, dacă furnizorul trimite date reale) [V] |
| Port Suez / Ain Sokhna → Canalul Suez → Mediterana | +taxa de tranzit Suez [?] | 6–9 zile | **45 🟠** | aproape de Marea Roșie (houthii) [V] |

### 🇩🇿 ALGERIA (Tosyalı, Oran/Bethioua)
Oran → Mediterana → strâmtori → Constanța: $35–50/t [E], 7–9 zile, **risc 30 🟡**. CBAM: producție electrică cu fier redus, emisii mici; Sandbag spune că oțelul lung algerian e totuși „necompetitiv” la valorile implicite [V].

---

### 🇮🇳 INDIA (al 5-lea furnizor al UE, 7,7% din importuri [V])
| Regiune / producător | Rută | Transport | Tranzit | Risc | De ce / cine |
|---|---|---|---|---|---|
| **Gujarat / Hazira** (AM/NS India) | Marea Arabiei → **Bab el-Mandeb → Suez** → strâmtori → Constanța | $40–60/t [E] | 22–28 zile | **60 🟠** | **houthii**: traficul a revenit doar parțial (1.550 de tranzite prin Suez în nov., +33,6% față de anul trecut; Maersk și Hapag readuc servicii pe Suez), dar amenințările continuă [V] |
| Gujarat | **ocolul prin Capul Bunei Speranțe** → Gibraltar → Mediterana → strâmtori | $55–80/t [E] | 38–45 zile | **35 🟡** | fără houthii, dar +15–20 zile, deci mai mult capital blocat [E] |
| **Karnataka / Goa / Dolvi** (JSW) | idem, prin Suez | $40–60 [E] | 22–28 zile | **60 🟠** | idem |
| **Odisha / Paradip** (Tata Kalinganagar; coasta de est) | Sri Lanka → Suez | $45–65 [E] | 25–30 zile | **62 🟠** | idem + cicloane în Golful Bengal (GDACS) |

Taxe India: **CBAM ~€278/t** (cel mai mare dintre furnizorii mari, fără Indonezia); antidumping 0%; cota de salvgardare aproape epuizată, deci riscul taxei de 50% e mare. [V]

### 🇨🇳 CHINA (12,3% din importuri; +40% în S1 [V])
| Regiune | Rută | Transport | Tranzit | Risc | De ce |
|---|---|---|---|---|---|
| **Hebei / Tangshan** (port Jingtang) | Strâmtoarea Malacca → Suez → Constanța | $45–70 [E] | 32–40 zile | **60 🟠** | houthii; antidumping din 2017 [V]; CBAM €179/t |
| **Jiangsu** (Shagang, Zhangjiagang) | idem | $45–70 [E] | 30–38 zile | **60 🟠** | idem |
| oricare | ocolul prin Cap | $60–90 [E] | 45–55 zile | **40 🟡** | timp lung |

### 🇰🇷 COREEA DE SUD (12% din importuri [V]) / 🇯🇵 JAPONIA
POSCO (Pohang, Gwangyang), Hyundai Steel (Dangjin) / Nippon Steel, JFE: transport $50–75/t [E], 35–45 zile, **risc 55 🟠** (Suez/houthii). **CBAM mic (~€80/t)**, dar Japonia are antidumping de 6,9–30%. Sunt furnizorii „verzi, dar departe”.

### 🇻🇳 VIETNAM (Formosa Ha Tinh, Hoa Phat Dung Quat)
$45–65 [E], 30–38 zile, **risc 55 🟠**; CBAM €103/t; antidumping 12,1% (Hoa Phat e exceptat) [V].

### 🇮🇩 INDONEZIA (Morowali, Krakatau)
**CBAM €635/t**: cel mai scump la valori implicite, deci practic necompetitiv fără date reale de emisii [V].

### 🇧🇷 BRAZILIA (Gerdau, Usiminas, CSN)
Atlantic → Gibraltar → Mediterana → strâmtori: $45–65 [E], 25–30 zile, **risc 25 🟢** (fără zone de război). CBAM [?].

### 🇷🇺 RUSIA / 🇧🇾 BELARUS
**Exclus:** sancțiunile UE interzic importul de oțel.

---

## 5. Rutele cu riscul minim (răspuns direct)

| Dacă vrei… | Alege | De ce |
|---|---|---|
| **cel mai mic risc** | Serbia (Smederevo) → tren sau camion → Timișoara | fără mare, fără război, 1–4 zile |
| **cost mic + risc acceptabil** | Turcia (Ereğli) → navă pe fâșia de coastă de 12 mile → Constanța → tren | fără strâmtori; în afara zonei JWC dacă nava rămâne lângă coastă; CBAM €110 |
| **CBAM minim** | Coreea sau Japonia, prin Suez sau ocol prin Cap | CBAM ~€80, dar 35–45 de zile și risc Suez |
| **ce să eviți acum** | Odesa/Pivdennyi pe mare, Dunărea din Ucraina, India fără verificarea cotei | atacuri active, cote scăzute pe Dunăre, risc de taxă de 50% |

### Exemplu complet, 500 t HRC livrate la Pitești [E, bazat pe cifrele V de mai sus]
| Furnizor | Preț | Transport + port + intern | Asigurare/primă de război | Antidumping | CBAM | **Total €/t** | Risc |
|---|---|---|---|---|---|---|---|
| Turcia, Ereğli (FOB €630) | 630 | 20 + 10 + 18 | 4 | ? (presupus 0–5%) | 110 | **~€792–825** | 35 🟡 |
| Serbia, Smederevo (franco fabrică ~€700 [E]) | 700 | 25 (tren) | 1 | — | ~95 [E] | **~€821** | 18 🟢 |
| Ucraina, Kryvyi Rih (~€600 [E]) | 600 | 60 | 10 | — | ? (~100 [E]) | **~€770, dar livrare improbabilă** | 90 🔴 |
| India, Hazira ($745 CFR ≈ €640 [E]) | 640 | 10 + 18 (de la Constanța) | 6 | 0 | 278 | **~€952** (+50% dacă e peste cotă) | 60 🟠 |
| Coreea, POSCO (~€640 CFR [E]) | 640 | 28 | 5 | — | 82 | **~€755** | 55 🟠 |

Concluzia pentru demo: **Ucraina pare cea mai ieftină pe hârtie, dar e roșie la risc. Turcia (Ereğli) e alegerea echilibrată, Serbia e alternativa sigură, India e scumpă din cauza CBAM.** Coreea arată bine la cost, dar are 40 de zile de tranzit și riscul Suez.

---

## 6. Ce s-a întâmplat recent (cronologie pentru pitch)
- **7–8 ian. 2026:** atacuri asupra rețelei electrice din Ucraina; combinatele merg pe generare proprie [V]
- **1 iul. 2026:** intră în vigoare Reg. 2026/1384 (taxă de 50% peste cotă, cote −47%) [V]
- **iulie 2026:** importurile de oțel finit în UE scad cu 44% față de anul trecut [V]
- **16 aug. 2026:** rachete asupra ArcelorMittal Kryvyi Rih [V]
- **11 sept. 2026:** lovitură balistică, Kametstal se oprește; ~90% din oțelul Ucrainei e oprit [V]
- **sept. 2026:** JWC extinde zona de risc de război la aproape toată Marea Neagră [V]
- **1 oct. 2026:** „melt and pour” devine obligatoriu; taxă de drum per km pentru camioane în România [V]
- **5 oct. 2026:** prețul CBAM pentru T3 e €82,32/t [V]
- **oct. 2026:** peste 20.000 de vagoane la coadă la granița de vest a Ucrainei [V]
- **13 nov. →:** nave atacate lângă România și Bulgaria (5 din 6 fuseseră în porturi ucrainene) [V]
- **25–26 nov. 2026:** două nave cu cereale lovite lângă Odesa [V]
- **nov. 2026:** traficul pe Suez revine parțial (1.550 de tranzite) [V]
- **3 dec. 2026:** HRC în UE la €805/t [V]

## 7. Videoclipuri și explicații scurte
N-am găsit link-uri directe de YouTube verificate. Ce există:
- DIW Berlin, „Was ist der CO2-Grenzausgleich (CBAM)?” (video, 16 iun. 2026)
- WEF, „What is the Carbon Border Adjustment Mechanism” (video)
- SSAB, webinar „CBAM costs for steel explained”
- Kyiv Post, video „ArcelorMittal Kryvyi Rih plant rattled by strikes”
- Fastmarkets, video despre industria oțelului din Ucraina

## 8. Ce mai trebuie verificat (TODO)
1. Valorile DV pentru CN 7208 la Ucraina, Serbia, Egipt, Algeria, Taiwan, Brazilia, din Anexa I a Reg. 2025/2621 (corectat de 2026/1740).
2. Procentele de antidumping pentru China și Turcia, plus cotele pe țări din Reg. 2026/1457, Anexa II.
3. Tariful real pe tren Ucraina–România și taxa de tranzit prin Suez.
4. Dacă ACLED ne dă acces la API pe cont gratuit; altfel rămânem la GDELT plus tabelul static.
5. `searoute` ar fi o dependență nouă, deci trebuie întrebat omul (regula 4 din AGENTS.md).

---

## Surse
**CBAM**
- https://cbamguide.com/sectors/steel/ · https://cbamguide.com/compliance/default-values/ · https://cbamguide.com/sectors/steel/bf-bof/
- https://greensutra.in/services/cbam-steel/ · https://www.zerocarbon.org.in/blog/cbam-default-values-cost-indian-exporters
- https://eurometal.net/provisional-cbam-calculation-values-pass-committee-vote/ · https://cbam.complystandards.com/cbam/default-values/2601.html
- http://data.europa.eu/eli/reg_impl/2025/2621/oj · https://eur-lex.europa.eu/eli/reg_impl/2026/1740/oj
- https://cbamguide.com/carbon/price/ · https://climeaction.com/knowledge-centre/cbam-certificate-price-hits-e82-32-what-us-owned-eu-sites-now-owe/ · https://www.metalnomist.com/2026/06/cbam-certificate-price-set-at-7536t-for.html
- https://sandbag.be/2026/02/20/eu-cbam-algeria-iron-exports/page/5/ · https://www.fastmarkets.com/insights/turkiye-is-well-placed-for-cbam-despite-a-potential-e1-7bn-bill/

**Reglementări comerciale UE**
- https://www.crowell.com/en/insights/client-alerts/eu-steel-overcapacity-regulation-new-permanent-measure-in-force-from-1-july-2026
- https://www.twobirds.com/en/insights/2026/eu-tariffs-on-steel-what-the-new-safeguard-regulation-means-for-importers-and-exporters
- https://gmk.center/en/news/the-eu-imposes-definitive-anti-dumping-duties-on-hot-rolled-steel-from-three-countries/ · https://eur-lex.europa.eu/eli/reg_impl/2025/1919/oj/eng

**Prețuri**
- https://eurometal.net/european-domestic-import-hot-rolled-coil-markets-largely-quiet-prices-stable/ · https://kalkine.co.uk/news/general-news/why-european-hot-rolled-coil-climbed-to-790t-import-quotas-are-exhausted-and-buyers-are-restocking-for-q1
- https://news.metal.com/newscontent/104148954-smm-steel-european-hrc-bottoming-buyer-inventories-boost-procurement-expectations-high-cost-support-mill-price-hikes
- https://www.lme.com/metals/ferrous/lme-steel-scrap-cfr-turkey-platts · https://kalkine.co.uk/news/general-news/why-turkeys-scrap-import-price-is-stuck-at-401t-mills-are-buying-cheaper-asian-billet-instead

**Comerțul UE cu oțel**
- https://www.steelorbis.com/steel-news/latest-news/eurofer-eu-steel-imports-fall-five-percent-in-h1-2026-trade-deficit-narrows-1481518.htm
- https://www.issb.co.uk/data-news/eu27-finished-steel-imports-from-non-eu-countries-fall-4418-in-july · https://cbam.news/china-and-indonesia-gain-share-in-eu-steel-imports-as-quotas-tighten/

**Ucraina**
- https://english.nv.ua/business/russian-attacks-halt-ukraine-steel-output-as-eu-quota-cut-threatens-recovery-metinvest-ceo-50647982.html
- https://www.pravda.com.ua/eng/news/2026/09/21/8054425/ · https://meduza.io/en/news/2026/09/21/russian-strikes-knock-out-three-of-ukraine-s-largest-steel-plants
- https://kyivindependent.com/ukraines-steel-industry-is-nearing-collapse-and-calling-for-help-from-abroad/ · https://easternherald.com/2026/10/17/russia-zaporizhstal-steelworks-strike-metinvest/
- https://www.aljazeera.com/news/2026/9/12/russia-strikes-cargo-vessels-steel-plants-across-ukraine · https://www.steelradar.com/en/steel-production-in-ukraine-continues-despite-power-outages/
- https://www.railfreight.com/railfreight/2026/10/28/ukraine-to-return-rail-quotas-as-20000-wagons-get-stuck-on-way-to-eu-borders/ · https://gmk.center/en/news/ukraine-cut-rail-exports-of-steel-to-poland-by-27-y-y-in-10-months/
- https://railmarket.com/news/freight-rail/56145-uz-cargo-poland-launches-romania-ukraine-steel-service · https://www.steelorbis.com/steel-news/latest-news/ukraines-kametstal-begins-b500c-rebar-exports-to-romania-1440098.htm
- https://www.hellenicshippingnews.com/russia-attacks-grain-ships-near-odesa-clouding-ukraine-corridor-recovery/ · https://www.marineinsight.com/russia-strikes-grain-ships-near-odesa-gladiator-virtuous-striker-attack-odesa-gr/

**Marea Neagră, Dunărea, strâmtorile**
- https://beinsure.com/black-sea-war-risk-expansion-raises-shipping-insurance-costs/ · https://en.usm.media/insurance-risk-for-shipping-has-expanded-to-the-entire-black-sea-area/
- https://meduza.io/en/feature/2026/10/26/russia-s-war-against-ukraine-has-turned-the-black-sea-into-the-world-s-most-dangerous-shipping-route · https://gcaptain.com/war-comes-to-natos-black-sea-coast-and-shipping-starts-saying-no/
- https://ukragroconsult.com/en/news/ships-with-previous-calls-at-ukrainian-ports-could-face-attacks-in-the-black-sea-ambrey/ · https://moderndiplomacy.eu/2026/10/08/black-sea-shipping-attacks-nato-waters-insurance/
- https://www.skuld.com/topics/port/port-news/europe/maritime-security-in-the-northern-black-sea-operational-realities-and-emerging-risks/ · https://www.maritime.dot.gov/msci/2026-005-black-sea-and-sea-azov-military-combat-operations
- https://www.indrastra.com/2026/11/the-danube-cannot-carry-ukraines.html · https://logos-pres.md/en/news/freight-rates-on-the-danube-have-risen/
- https://www.bairdmaritime.com/shipping/tankers/delays-for-tankers-passing-turkish-straits-spike-up-to-12-days · https://www.steelorbis.com/steel-news/latest-news/storm-shuts-romanian-black-sea-ports-disrupting-cargo-operations-and-ukraine-bound-shipments-1488219.htm
- https://ismreport.com/freight-chartering/12159-handysize-and-supramax-ultramax-freight-assessments-week-29 · https://fearnpulse.com/

**Marea Roșie / Suez**
- https://wisevoter.com/world/2026/12/04/shipping-lines-return-suez-canal-november-2026 · https://www.lloydslistintelligence.com/resources/blog/red-sea-brief-6-august-2026

**Transport rutier**
- https://seagatelogistics.org/news/the-balkan-transit-route-how-cargo-moves-from-turkiye-to-the-eu-through-bulgaria-and-serbia/ · https://seagatelogistics.org/news/the-road-permit-bottleneck-that-quietly-caps-turkey-eu-trucking/
- https://www.trans-road.com/en/freight-rates/europe-benchmark-2026 · https://routecalc.eu/truck-toll-calculator/ · https://www.sayginlarnakliyat.com/en/romania-transportation/

**Serbia și Balcani**
- https://gmk.center/en/posts/steel-consumption-in-the-central-balkans-a-phase-of-expansion/ · https://biznis.rs/vesti/srbija/izvoz-celika-iz-srbije-u-eu-prepolovljen-nakon-pandemije-a-izgledan-i-novi-pad/ · https://gmk.center/en/posts/steel-consumption-in-romania-a-test-of-strength/amp/

**API-uri**
- https://open-meteo.com/en/docs/marine-weather-api · https://dev.to/0012303/open-meteo-has-a-free-weather-api-no-key-no-signup-real-forecast-data-2nna
- https://www.gdacs.org/gdacsapi/api/events/geteventlist/SEARCH · https://www.gdeltproject.org/data.html · https://apidocs.acleddata.com · https://acleddata.com/api-documentation/getting-started
- https://openrouteservice.org/restrictions/ · https://docs.graphhopper.com/openapi/section/plans-and-rate-limits · https://www.geofabrik.de/en/data/routing.html
- https://github.com/eurostat/searoute · https://pypi.org/project/searoute · https://aisstream.io/documentation · https://frankfurter.dev/ · https://www.opensanctions.org/articles/2022-10-04-saas-api

**Video**
- https://www.diw.de/de/diw_01.c.1010503.de/glossar_neuhoff_cbam_2026.html · https://jp.weforum.org/videos/eu-what-is-carbon-border-adjustment-mechanism-cbam/
- https://www.ssab.com/en/support/support-and-tools/webinar-center/2025/12/cbam-costs-for-steel-explained-with-the-latest-updates · https://archive.kyivpost.com/multimedia/video/arcelormittal-kryvyi-rih-plant-rattled-by-strikes
- https://www.fastmarkets.com/insights/video-political-unrest-and-the-steel-industry-in-ukraine
