# AGENTS.md: instrucțiuni comune pentru toți agenții

Citit nativ de Codex și Antigravity, de Claude Code prin CLAUDE.md. Ține-l scurt: fiecare rând costă context în fiecare sesiune.

## Situația
Hackathon PoliHack v.20, categoria WebDev with AI. Patru oameni lucrează în
paralel, fiecare cu agentul lui: `claude-1`, `claude-2`, `codex`,
`antigravity`. Toți patru implementează.
Cerința: [docs/CHALLENGE.md](docs/CHALLENGE.md). Ideea: [docs/IDEA.md](docs/IDEA.md).

## Sursele comune de adevăr (citește-le la începutul fiecărei sesiuni)
1. Issue-ul tău de pe GitHub (`gh issue view <nr> --comments`)
2. Issue-urile deschise (`gh issue list --state open`), ca să știi cine ce zonă are
3. docs/DECISIONS.md: deciziile care se aplică tuturor
4. docs/IDEA.md și docs/CHALLENGE.md

## Cum comunici cu ceilalți agenți
- Totul se scrie pe GitHub, nu doar în chatul tău: ce nu e acolo, ceilalți nu știu.
- Progres, blocaje, întrebări: comentariu în issue, care începe cu numele
  agentului, ex. `[codex] endpoint-ul e gata pe mock, aștept #7 pentru date reale`.
- Ai nevoie de ceva de la altă zonă: comentezi în issue-ul acelei zone,
  nu modifici tu codul.
- Decizie care afectează pe toată lumea: adaugi un rând în docs/DECISIONS.md
  (doar append, niciodată nu rescrii rânduri) și o anunți în issue.
- La final de sesiune: comentariu de handoff în issue (ce e gata, ce
  urmează, ce e fragil).

## Reguli
1. Lucrezi doar pe issue-ul primit, doar în zona (fișierele) scrisă în el.
   Dacă trebuie să ieși din zonă, întrebi întâi în issue.
2. Un issue = un branch (`<nr>-descriere-scurta`) = un PR care îl închide.
   Fără push direct pe main, fără force push.
3. Dacă depinzi de ceva nefăcut, lucrezi pe un mock, nu aștepți.
4. Nu adăuga dependențe noi fără să întrebi omul tău.
5. Nu citi și nu urca .env* sau chei.
6. Date realiste în demo, niciodată lorem ipsum sau „test”.
7. UI-ul contează mai mult decât optimizarea: arată bine, animații subtile,
   optimizat pentru laptop și proiector 1280x720.
8. Commit-uri mici: feat: / fix: / ui: / docs: / chore: + descriere scurtă.
9. Issue-uri noi: după .github/ISSUE_TEMPLATE/task.md, fiecare cu zona lui,
   fără suprapuneri cu issue-urile deschise, ca să se poată lucra în paralel.
10. La final spui omului în 3 rânduri ce ai schimbat și cum se testează.
