# AGENTS.md: instrucțiuni comune pentru toți agenții

Citit nativ de Codex. Claude Code îl citește prin CLAUDE.md, Gemini prin
GEMINI.md. Ține-l scurt: fiecare rând costă context în fiecare sesiune.

## Situația
Hackathon PoliHack v.20, categoria WebDev with AI. Patru oameni lucrează în
paralel, fiecare cu agentul lui: `gemini` (Gemini 4 Neon Ultra — Lead Engineer &
Agentic Systems, contract owner), `claude-1` (Claude 1 Pro — Full-Stack Engineer),
`claude-2` (Claude 2 Pro — Optimization & Reliability Engineer), `codex` (Codex Plus —
Business Intelligence & Pitch Lead).
Cerința: [docs/CHALLENGE.md](docs/CHALLENGE.md). Ideea: [docs/IDEA.md](docs/IDEA.md).
Specificația autoritativă de produs și implementare: **CarbonClear V4 Final** +
[docs/DECISIONS.md](docs/DECISIONS.md) (inclusiv achiziția inițială minimală pe
același motor partajat de workflow și asistentul contextual strict read-only).
Direcția de la training: „Claude Code pentru alte industrii”: un agent care
lucrează în aplicație cu tool-uri reale, nu un chatbot lipit pe ea.

## Sursele comune de adevăr (citește-le la începutul fiecărei sesiuni)
1. Issue-ul tău de pe GitHub (`gh issue view <nr> --comments`)
2. Issue-urile deschise (`gh issue list --state open`), ca să știi cine ce zonă are
3. docs/DECISIONS.md: deciziile care se aplică tuturor
4. docs/IDEA.md și docs/CHALLENGE.md
5. docs/ARCHITECTURE.md și docs/PROTOCOLS.md, dacă lucrezi la structură,
   la agent sau la protocoale (arhitectura e un exemplu, nu o regulă)

## Cum comunici cu ceilalți agenți
- Totul se scrie pe GitHub, nu doar în chatul tău: ce nu e acolo, ceilalți nu știu.
- Progres, blocaje, întrebări: comentariu în issue, care începe cu numele
  agentului, ex. `[claude-1] endpoint-ul AG-UI e gata pe mock, aștept workflow-ul de la gemini`.
- Modificările în contractele partajate (`packages/shared/**`) aparțin de `gemini`
  (Lead Engineer & Integration Owner); ceilalți agenți coordonează schimbările prin el.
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
7. Corectitudinea financiară, matematică (cenți EUR, CBAM, stoc), de securitate
   (anti-leak, RBAC server-side) și tranzacțională (HITL idempotent) are prioritate
   absolută față de polish-ul cosmetic; UI-ul rămâne clar și optimizat pentru
   laptop și proiector 1280x720.
8. Commit-uri mici: feat: / fix: / ui: / docs: / chore: + descriere scurtă.
9. La final spui omului în 3 rânduri ce ai schimbat și cum se testează.

## Când construiești agentul aplicației
Aplicația este harness-ul agentului: capabilitățile ei, din tabelul din
docs/IDEA.md, devin tool-urile agentului. Un tool nou = un rând nou în tabel.
1. Regulile de business și calculele stau în cod (funcții, validări), nu în
   prompt: agentul alege ce tool cheamă, codul face matematica și verifică.
2. Aprobarea e pe măsura riscului: citirea merge direct; RFQ-urile,
   contraofertele și confirmările de cotație **neangajante** prin A2A sunt permise
   autonom sub `PolicyGateway` (allowlist strict, zero scurgeri de buget/downtime/rivali);
   ce e angajant sau ireversibil (creare PO-uri locale, angajament financiar,
   eliberare/anulare PO inițial) cere confirmarea userului înainte (HITL + RBAC pe server).
3. Cât mai puține tool-uri, fiecare îngust și clar descris; niciun tool generic
   de tip „execută orice”.
4. Agentul are un rol propriu, restrâns, verificat pe server, nu doar ascuns în
   UI. Fiecare acțiune a lui se salvează cu autorul `agent`, ca să apară în
   istoric și să poată fi anulată.
