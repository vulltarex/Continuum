# Rezumat: import de oțel vs. UE (CarbonClear)

Data: 2026-12-05 · autor: Stefan (cu Claude Code)
Pagina vizuală: [raport-import-otel.html](raport-import-otel.html) · publicată (privat) la https://claude.ai/artifact/962D26zCuwV3t8GLUgiYSA
Prima versiune a research-ului, în text: [transport-fier-cbam-riscuri.md](transport-fier-cbam-riscuri.md)

## Ce am găsit în git
Pe lângă ideea de pe branch-ul `cristi` (platformă de achiziții cu agenți: sourcing, CBAM, riscul rutelor prin MCP, negociere prin A2A), Tudor a urcat pe 5 dec. pe branch-ul `codex/carbonclear-research` alt model (`research/carbonclear-revised-model.md`). În varianta lui, o oțelărie din afara UE și doi cumpărători din UE împart costul verificării emisiilor. **Echipa trebuie să aleagă una dintre ele.** Research-ul le servește pe amândouă.

## Ce conține pagina
1. **API-uri:** grupate pe cei patru factori de risc (W război, M meteo, O operațional, R reglementări), cu limite și cu ce merge fără cheie.
2. **CBAM pe țări, cu riscul de transport alături:** 13 țări, plus taxele antidumping și cotele. Se pot schimba anul (2026–2028) și prețul certificatului, iar taxa se recalculează.
3. **Pe ramuri (țară → regiune → rută):** fiecare rută are cost, durată, scor de risc defalcat pe W/M/O/R și cine impune riscul.
4. **Formula de risc și rutele cu riscul cel mai mic.**
5. **Producători reali** din care să facem catalogul fictiv.
6. **La final, UE vs. import la Pitești:** grafic, avantaje, costuri ascunse și exemple concrete.

## Cea mai importantă concluzie
Premisa „în UE taxele sunt mari” trebuie nuanțată. Oțelul produs în UE **nu** plătește CBAM, cote sau antidumping; e scump din cauza energiei. Taxele se pun pe **import**.

| Situație | UE (Košice, SK) | Import | Cine câștigă |
|---|---|---|---|
| În cotă (ex. ian. 2027) | ~€850/t | Turcia (Ereğli) ~€797/t · Coreea ~€749/t | importul, cu €50–100/t |
| Peste cotă (+50%) | ~€850/t | Turcia ~€1.125/t (cota pentru T4 s-a epuizat pe 1 oct.) | UE, cu ~€275/t |
| CBAM mare | ~€850/t | India ~€997/t (CBAM €278/t) | UE, chiar și în cotă |
| Furnizor cu emisii mici | ~€850/t | Egipt ~€747/t cu emisii verificate, ~€1.045/t cu valoarea implicită | importul, dar doar cu date reale (susține modelul lui Tudor) |
| Perturbare (scenariul din demo) | livrare în 2 zile | Ucraina: ~€777/t pe hârtie, dar livrarea e blocată | agentul trece pe UE sau Turcia și cere aprobarea omului |

**Pentru pitch:** furnizorul cel mai ieftin se schimbă în funcție de cotă, CBAM, risc și momentul cumpărării. De asta e nevoie de un agent care urmărește toate patru deodată.

## Atenție la cifre
- **[V], din surse din 2026:** prețuri (HRC €805/t în UE, Turcia €630 FOB, India $740 CFR), valori CBAM (JP, KR, VN, TR, CN, IN, ID), cote, antidumping, evenimente.
- **[E], estimările mele:** costurile totale de la Pitești și tarifele de transport.
- **Provizorii sau luate de la alte produse:** CBAM pentru Serbia (2,651), Egipt (4,51) și Ucraina (2,397). Trebuie verificate în Anexa I din Reg. 2025/2621, corectată de 2026/1740.

## Ce mai trebuie făcut
- Pagina e privată: colegii o pot deschide doar după ce e partajată din meniul Share.
- N-am făcut commit: nu există încă un issue pe care să deschid branch-ul (regula din AGENTS.md: un issue = un branch = un PR).
