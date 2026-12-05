# IDEA: CarbonClear

Status: **aleasă, în rafinare** (2026-12-04). Secțiunile 2–5 răspund direct
cerințelor obligatorii din [CHALLENGE.md](CHALLENGE.md). Research-ul de piață
din care a pornit: [research/market-discovery-investment-memo.md](../research/market-discovery-investment-memo.md)
(oportunitatea #1).

## 1. Ideea într-o frază
„CarbonClear îl ajută pe managerul de achiziții al unei fabrici europene să
cumpere materie primă din afara UE la cel mai bun raport cost/risc, prin agenți
care caută furnizori, calculează costul real (preț + transport + taxa CBAM),
evaluează riscul rutelor și negociază singuri oferta, spre deosebire de
e-mailuri, Excel și apeluri la furnizori făcute manual.”

## 2. Purpose
- **Problema:** o fabrică din UE care importă oțel, aluminiu sau alte bunuri
  acoperite de CBAM nu mai poate alege furnizorul doar după preț. Din
  1 ianuarie 2026 plătește și taxa CBAM, care depinde de emisiile furnizorului
  (valorile implicite au un markup de 10% în 2026, 20% în 2027, 30% din 2028).
  Iar un furnizor ieftin poate deveni foarte scump când lanțul se rupe: dacă o
  fabrică din Ucraina e bombardată și exportul se oprește, cumpărătorul (ex. o
  fabrică BMW) rămâne fără metal și pierde bani din producția oprită.
- **Cum se rezolvă convențional:** analistul de achiziții cere oferte pe
  e-mail, le pune în Excel, calculează separat transportul și taxa CBAM (dacă
  o calculează), evaluează riscul „din experiență” și negociază prin schimburi
  lungi de mesaje. Când apare o criză, totul se reia de la zero, sub presiune.
- **Cum se rezolvă cu CarbonClear:** omul spune ce îi trebuie (material,
  cantitate, termen, buget) și cât de mult contează costul față de risc.
  Agenții caută și compară ofertele, calculează costul total și riscul fiecărei
  rute, negociază cu agenții furnizorilor în limita bugetului și îi aduc omului
  o decizie gata de aprobat. Când apare o perturbare, agenții refac singuri
  planul și propun o alternativă.

## 3. Capability Mapping

### Agenții
| Agent | Ce face | Unelte / protocol |
|-------|---------|-------------------|
| **Coordonator** | Primește cererea omului, împarte munca între agenți, adună rezultatele, cere aprobări | AG-UI spre interfață |
| **Agent de sourcing** | Caută furnizori pentru materialul cerut și îi clasează după cost total, fiabilitate și risc, cu ponderea aleasă de firmă | catalog de furnizori, unealta CBAM, serverul MCP de risc |
| **Unealta CBAM** (deterministă) | Calculează taxa CBAM per furnizor: valori implicite vs. emisii reale, cu markup-ul anului | calcul determinist, fără LLM |
| **Server MCP de risc al rutelor** | Evaluează fiecare rută (vreme, condiții de drum, modalitate de transport, zone de conflict) și dă un factor de risc determinist; afișează rutele într-o vizualizare MCP App | MCP + MCP Apps, API-uri externe |
| **Agent de negociere** | Trimite oferte compatibile cu bugetul, primește contraoferte și negociază cu agenții furnizorilor | A2A |
| **Agenți furnizori** (simulați, organizații externe) | Răspund la cereri cu preț, stoc, termen; acceptă, refuză sau fac contraofertă după propria politică | A2A |

### Cine ce poate face
| Capabilitate | Achizitor (om) | Aprobator financiar (om) | Agenții noștri | Agent furnizor | Limite / HITL |
|--------------|:--------------:|:------------------------:|:--------------:|:--------------:|---------------|
| Definește cererea (material, cantitate, termen, buget) | da | citește | nu | nu | — |
| Alege raportul cost/risc | da | da | nu | nu | ponderea e a firmei, agenții doar o aplică |
| Caută și clasează furnizori | da (manual) | citește | da (sourcing) | nu | — |
| Calculează taxa CBAM și riscul rutelor | citește | citește | da (unelte deterministe) | nu | aceleași date → același rezultat |
| Trimite oferte și negociază | poate opri / ajusta | — | da (negociere), doar sub buget | răspunde | agentul nu poate depăși bugetul (verificat în cod) |
| Vede datele interne ale cumpărătorului (buget, marje) | da | da | da | **nu** | prin A2A pleacă doar oferta, nu bugetul |
| Acceptă oferta finală și creează comanda | da, sub plafon | da, peste plafon | **nu**, doar propune | confirmă | **HITL obligatoriu** |
| Schimbă furnizorul după o perturbare | aprobă | aprobă peste plafon | propune alternativa | — | **HITL obligatoriu** |

Roluri: **Achizitor** (operează aplicația, aprobă comenzi până la un plafon),
**Aprobator financiar** (aprobă comenzile peste plafon), agenții de mai sus.
Furnizorii sunt organizații separate: comunică doar prin A2A și nu văd nimic
intern.

## 4. Agent Execution
Acțiuni reale, vizibile în demo, nu doar text:
- agentul de negociere poartă o negociere în mai multe runde cu agenții
  furnizorilor, prin mesaje A2A reale;
- după aprobarea omului, se creează și se salvează comanda de achiziție (CRUD);
- la o perturbare, agenții marchează comanda ca „la risc”, redeschid sourcing-ul
  și negocierea și propun o comandă nouă spre aprobare (workflow complet + HITL).

## 5. Interoperability
| Protocol | Rolul în aplicație |
|----------|--------------------|
| **A2A** | Negocierea dintre agentul nostru și agenții furnizorilor. E natural aici: sunt firme diferite, care nu își dau acces la sisteme și nu își arată bugetul sau marjele. |
| **MCP (via MCP Apps)** | Serverul de risc al rutelor expune uneltele de evaluare (vreme, drum, transport, conflict) și o vizualizare `ui://` cu rutele și scorul lor, afișată în aplicație. |
| **AG-UI** | Legătura dintre coordonator și interfață: progresul agenților în timp real și cererile de aprobare (HITL). Al treilea protocol, ca rezervă dacă unul din primele două nu e gata. |

## 6. Validare
- **Mentori (2026-12-04):** ideea inițială (un agent care calculează taxa CBAM
  și dă un rezultat) e ok, dar e un singur agent care face un singur lucru,
  deci plictisitoare. Au sugerat mai mulți agenți care fac mai multe lucruri.
  Exemplul primit: fabrica BMW care cumpăra metal dintr-o fabrică din Ucraina,
  bombardată, cu exportul oprit.
- **Ce s-a schimbat:** taxa CBAM a devenit un factor în decizia de achiziție,
  nu tot produsul. Am adăugat sourcing, negociere și riscul rutelor.
- **De validat:** dacă ideea rafinată le place mentorilor; dacă managerii de
  achiziții ar lăsa un agent să negocieze în limita unui buget.

## 7. Momentul wow din demo
Comanda e aprobată, apoi apare o perturbare: fabrica furnizorului din Ucraina e
lovită și ruta se închide. Pe ecran, riscul rutei sare în roșu, comanda e
marcată „la risc”, iar agenții pornesc singuri: găsesc un furnizor alternativ,
recalculează costul cu tot cu taxa CBAM, negociază prin A2A și îi aduc omului o
singură decizie de aprobat. Totul în câteva zeci de secunde.

## 8. Wow flow-ul (maximum 5 pași, ~90 de secunde)
1. Achizitorul unei fabrici fictive de piese auto din România cere 500 t de oțel
   laminat la cald, cu termen și buget, și alege raportul cost/risc.
2. Agentul de sourcing aduce 4–5 furnizori clasați: preț, transport, taxa CBAM,
   riscul rutei (în vizualizarea MCP App). Mutând raportul cost/risc, clasamentul
   se schimbă pe loc.
3. Agentul de negociere negociază în paralel cu primii doi furnizori prin A2A;
   rundele se văd în timp real. Achizitorul aprobă cea mai bună ofertă și se
   creează comanda.
4. Perturbare: fabrica furnizorului e lovită. Agenții refac planul și propun
   furnizorul alternativ, deja negociat.
5. Achizitorul aprobă schimbarea. Comanda nouă e salvată, cu istoricul deciziei.

## 9. Real sau simulat
| Pas | Real | Simulat / din cache |
|-----|------|---------------------|
| Taxa CBAM | calcul determinist, cu valori și markup-uri din regulament | emisiile furnizorilor (fictive, marcate ca atare) |
| Riscul rutelor | serverul MCP și formula de risc; API-urile de vreme/drum unde e posibil | răspunsurile API salvate pentru demo; zonele de conflict dintr-un tabel static |
| Negocierea | mesajele A2A între servicii separate | politicile agenților furnizori (prețuri minime, stoc) |
| Furnizorii | — | catalog fictiv, cu nume și cifre credibile |
| Perturbarea | reacția agenților | evenimentul e declanșat de prezentator |
| Comanda | salvată în aplicație | fără plată și fără contract legal |

## NU facem
- login, conturi, setări, admin (rolurile se aleg din demo, nu prin autentificare)
- declarația CBAM oficială (XML), plăți, contracte legale
- research de piață pe web în timp real: catalogul de furnizori e pregătit

## Viziunea (doar pentru pitch)
Un „copilot de achiziții” pentru importatorii europeni de bunuri acoperite de
CBAM (~20.000 de firme în UE, plus Marea Britanie din 2027): cost real, risc
real, negociere automată și reacție rapidă la crize în lanțul de aprovizionare.

## Întrebări deschise pentru echipă
- Păstrăm numele CarbonClear, acum că taxa CBAM e doar un factor?
- Ce API-uri folosim pentru vreme și rute? Trebuie verificate: gratuite, fără
  cheie sau cu cheie ușor de obținut, cu răspunsuri pe care le putem salva.
- Folosim A2UI peste AG-UI pentru cardurile de decizie, sau rămânem la AG-UI simplu?
- Documentele de arhitectură de pe branch-ul `codex/carbonclear-research`
  descriu varianta anterioară (co-finanțarea verificării). Le refacem pe ideea
  nouă înainte de a scrie issue-urile.
