# AGENTS.md: PoliHack v.20 (WebDev with AI)

Citit de Codex și Jules; Gemini CLI prin .gemini/settings.json; Claude Code
prin CLAUDE.md. Ține-l scurt:
fiecare rând costă context în fiecare sesiune.

## Ce construim
O aplicație web DOAR pentru demo. Ideea și wow flow-ul: docs/IDEA.md.
Scriptul exact al demo-ului: docs/DEMO.md.
Regula de aur: dacă nu apare pe ecran în demo, nu se construiește.
NU construim: login, conturi, setări, admin, profil, i18n, teste e2e, optimizări.

## Stack
- Next.js (App Router, src/) + TypeScript strict, pnpm
- Tailwind + shadcn/ui (src/components/ui, generate cu CLI, nu editate manual)
- framer-motion pentru animații, lucide-react pentru iconițe
- ai + @ai-sdk/google (Gemini) pentru AI, mereu prin src/lib/demo/cache.ts
- Date: JSON în src/data. Fără bază de date, fără auth.
- Deploy: Vercel (preview la fiecare PR)

## Comenzi
- pnpm dev        server local pe :3000
- pnpm lint       obligatoriu înainte de commit
- pnpm typecheck  obligatoriu înainte de commit
- pnpm build      înainte de merge dacă ai atins config sau dependențe

## Structură și proprietate
- src/app/(demo)/        paginile din demo                  FE1, FE2
- src/components/        componente proprii                 FE1, FE2
- src/app/api/           route handlers                     BE1, BE2
- src/lib/server/        AI, integrări, logică de server    BE2
- src/lib/types.ts       contractul partajat                doar BE1, anunțat
- src/lib/api.ts         client tipat (mock sau real)       BE1
- src/lib/demo/          mod demo, cache AI                 BE2
- src/data/              date seed, mock-uri, ai-cache.json BE2
- docs/                  idee, contract, task-uri, demo, pitch
- prompts/               prompturi refolosibile

## Reguli pentru agenți
1. Un task mic odată. Dacă atinge peste 5 fișiere sau 300 de linii, propune
   întâi un plan și așteaptă aprobarea.
2. Lucrezi doar pe branch-ul curent. Fără push, fără merge, fără force,
   fără schimbare de branch.
3. Nu adăuga dependențe fără să întrebi. Folosește ce e instalat.
4. Nu modifica fișierele altui rol și nici src/lib/types.ts. Dacă îți trebuie
   un câmp nou, spune exact ce și de ce.
5. Rulează pnpm lint și pnpm typecheck înainte de commit. Repară erorile,
   nu le dezactiva.
6. Commit-uri mici: feat: / fix: / ui: / data: / chore: + descriere scurtă.
7. Nu citi și nu modifica .env*, pnpm-lock.yaml, node_modules, .next.
8. Date realiste (nume, cifre, texte credibile), niciodată lorem ipsum sau "test".
9. Orice apel AI sau extern trece prin withCache din src/lib/demo/cache.ts.
10. UI: shadcn + Tailwind, o singură culoare de accent (--accent din
    globals.css), animații subtile. Optimizat pentru laptop și proiector
    1280x720, nu pentru mobil.
11. La final scrie în 3 rânduri ce ai schimbat și cum se testează.
