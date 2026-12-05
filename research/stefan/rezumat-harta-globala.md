# Harta globală a rutelor de metal: rezumat

Pagina completă: [harta-globala-rute.html](harta-globala-rute.html). Se descarcă și se deschide în browser; e interactivă, cu schema, motorul de rute, toate tabelele și sursele.
Date colectate pe 5 decembrie 2026. Fișierul legat de modelul final al echipei: `research/carbonclear_FINAL_MODEL.md` (branch `codex/carbonclear-research`).

## Ce face
O firmă din orice țară (62 de piețe: UE, restul Europei, America de Nord și de Sud, Asia, Orientul Mijlociu, Africa) cere un metal, o cantitate și o calitate. Motorul:
1. ia furnizori din 32 de țări și peste 50 de regiuni, cu sancțiuni aplicate în funcție de cumpărător (de exemplu Rusia e exclusă pentru UE, SUA, UK, CA, AU, JP);
2. calculează drumul cel mai ieftin într-un graf de porturi, strâmtori și granițe (Dijkstra pe mile marine și km);
3. **cost total = material + transport + taxele pieței + CBAM**, plus **timpul** în zile;
4. **risc %** = probabilitatea ca marfa să nu ajungă la timp, din date reale 2026;
5. listă de la cost mic la mare (sau după cost sigur, risc, timp) și **lanț de backup-uri**: fiecare evită toate punctele variantelor de deasupra, ca pe Waze.

Metale: HRC, CRC, tablă zincată, tablă groasă, armătură, sârmă, țagle, fontă, DRI/HBI, fier vechi, aluminiu (lingou, tablă/profile).

## Riscul: date reale și calculul
| Nod | Calcul | Risc |
|---|---|---|
| Hormuz | 1 − 3/85 tranzite pe zi (IMF PortWatch, 29 nov.) | 96,5% blocaj · 7,5% război (prima de 7,5–10%) |
| Bab el-Mandeb / Marea Roșie | 1 − 1.550/2.013 tranzite Suez pe lună · prima de 0,5% | 23% blocaj · 0,5% război |
| Marea Neagră, larg | 62 de incidente verificate (Kpler, iul.–oct.) / ~6.700 de voiaje | 0,9% |
| Coasta RO/BG | prima de 0,4–1% · minimum 6 zile de închidere pe an la Constanța | 0,7% război · 1,6% meteo |
| Strâmtorile turcești | ~480 h închise / 8.760 h | 5,5% |
| Malacca | 23 de incidente / ~76.900 de tranzite | 0,03% |
| Odesa / Pivdennyi | prima de 15–20%; exporturi aproape oprite | 15% război · ~90% blocaj |
| Dunărea de Jos | barje încărcate la 25–50% | 60% |
| Combinatele din estul Ucrainei | 90% din producție oprită | 90% furnizor oprit |
| Golf, „Zero Hormuz” (EGA) | vânzări −32% în S1 2026 | 32% |

Risc rută = 1 − Π(1 − p). Cost pe tonă care ajunge sigur = cost ÷ (1 − risc).
- **Fără date (0%, marcat):** strâmtoarea Taiwan, Capul Bunei Speranțe, Baltica pentru nave.
- **Estimate (marcate E):** Kapıkule 10%, granițele feroviare ale Ucrainei 50%, Panama 5%.

## Regulile de import pe piețe
- **UE:** CBAM, cote −47% cu 50% taxă peste cotă, antidumping.
- **SUA:** 50% pe oțel și aluminiu (UK 25%).
- **UK:** cote −51% cu 50% peste cotă; CBAM din 2027.
- **Canada:** 50% peste cotă.
- **Mexic:** ~35% pentru țări fără acord de liber schimb.
- **India:** 11,5% pe oțelul plat.
- **Brazilia:** 10–16% în cotă, 25% peste.
- **Restul piețelor:** ~5%, estimat.

## Exemplu: Portugalia, 5.000 t HRC (175 de combinații)
| Furnizor | Cost | Timp | Risc |
|---|---|---|---|
| Coreea | €748/t | 43 de zile | 23% (Marea Roșie) |
| Brazilia | €777/t | 18 zile | 0% risc măsurat |
| Turcia | €815/t | 13 zile | 5,5% (Bosfor) |

Backup-urile Coreei trec prin Panama, apoi prin Capul Bunei Speranțe.

## API-uri pentru aplicație
- Google Maps Routes (ultima porțiune până la fabrică, cu trafic și taxe; cere card de facturare) sau OpenRouteService
- searoute pentru rutele maritime
- IMF PortWatch pentru traficul prin strâmtori
- Open-Meteo și Open-Meteo Marine pentru vreme
- GDACS și USGS pentru dezastre naturale
- GDELT și ACLED pentru conflicte
- OpenSanctions pentru sancțiuni
- UN Comtrade pentru studiul pieței
- WTO/WITS și TARIC pentru taxe vamale
- World Bank, LME și Fastmarkets pentru prețuri
- Frankfurter pentru curs valutar

## Ce e estimat
Prețurile pe produs în afară de HRC (diferențe medii față de HRC), distanțele maritime (±10%), viteza navei (12 noduri), taxele piețelor fără regim special, prețurile regionale din Rusia și nivelurile de calitate.
