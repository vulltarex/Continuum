# DECISIONS

Jurnal append-only al deciziilor care afectează pe toată lumea (stack, idee,
structură, contracte). Un rând per decizie, cel mai nou jos. Nu rescrie rânduri
vechi: dacă o decizie se schimbă, adaugă una nouă care o înlocuiește.

Format: `- AAAA-LL-ZZ HH:MM · cine/agent · decizia · de ce · issue #`

- 2026-12-04 · echipa · Coordonarea se face prin GitHub Issues: un issue = un om = un branch = un PR · lucru în paralel fără conflicte · -
- 2026-12-04 · echipa · Aspectul aplicației contează mai mult decât optimizarea; demo-ul poate simula părți nevizibile · contează pentru juriu în demo · -
- 2026-12-04 · echipa · Gemini se ocupă de research, tichete/arhitectură și pitch; Claude Code și Codex implementează · usage separat la Gemini · -
- 2026-12-05 11:00 · echipa · Modelul final înghețat este CarbonClear V4 (`research/carbonclear_final_model_v4_pe_cerinta.md`): recuperare PO #1042, 2 roluri LLM, 3 supplier peers A2A, 6 tabele SQLite, buget €380k · scope realist, demonstrabil live sub 3 minute · -
- 2026-12-05 12:00 · gemini/guse · Stack înghețat V4: Node 24 + TypeScript workspaces, node:sqlite (built-in), @a2a-js/sdk@1.3.0, @ag-ui/core+@ag-ui/encoder+@ag-ui/client@1.0.5, Express, Zod, React 19 + Vite + Tailwind v4, Vitest + validator Python stdlib · protocoale reale A2A v1.0 + AG-UI 1.0 fără dependențe C++ native Windows/macOS · #1
- 2026-12-05 12:00 · gemini/guse · Structura monorepo cu 4 zone exclusive fără suprapunere (`packages/shared`, `packages/optimizer`, `packages/agents`, `apps/api`, `apps/peers`, `apps/web`, `fixtures/`, `test/`) + RBAC server-side (`Achizitor <= €200k`, `Aprobator financiar > €200k`) · lucru paralel fără conflicte și conformitate strictă cu AGENTS.md · #1
