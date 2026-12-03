Construiește boilerplate-ul pentru un hackathon în acest repo. E doar un
schelet, fără funcționalitate de produs: tema o aflăm mâine.

Repo-ul conține deja AGENTS.md, CLAUDE.md, .claude/, .codex/, .gemini/, .github/,
.env.example, docs/, prompts/ și câteva fișiere din src/. NU le suprascrie:
generează Next.js în jurul lor (de ex. create-next-app într-un folder
temporar, apoi mută aici doar fișierele care lipsesc).

Stack: Next.js (ultima versiune stabilă, App Router, src/, TypeScript strict,
ESLint), Tailwind, shadcn/ui (init + button, card, input, textarea, badge,
dialog, tabs, sonner, skeleton, progress), framer-motion, lucide-react,
ai, @ai-sdk/google, @ai-sdk/react. Manager de pachete: pnpm.
Fără autentificare, fără bază de date, fără i18n, fără teste.

Creează:
1. Scripturi în package.json: dev, build, lint, typecheck (tsc --noEmit).
2. src/app/(demo)/page.tsx: o pagină de start curată, goală, cu layout.
3. src/app/api/health/route.ts care întoarce { ok: true }.
4. src/app/api/ai/echo/route.ts: primește { prompt }, apelează ask() din
   src/lib/server/ai.ts și întoarce rezultatul.
5. src/app/playground/page.tsx: un textarea și un buton care apelează
   /api/ai/echo și afișează textul și sursa (live sau cache). Cu el verificăm
   diseară cheia și deploy-ul.
6. src/lib/api.ts: client fetch tipat care întoarce mock-uri din
   src/data/mocks când NEXT_PUBLIC_USE_MOCKS=true.
7. globals.css: paletă neutră, o variabilă --accent ușor de schimbat, fontul
   Inter prin next/font.
8. Dacă lipsește vreunul dintre fișierele de mai jos (AGENTS.md, CLAUDE.md,
   .claude/settings.json, .codex/config.toml, .gemini/settings.json, .env.example,
   .github/pull_request_template.md, docs/*, prompts/*, src/lib/types.ts,
   src/lib/server/ai.ts, src/lib/demo/cache.ts, src/data/ai-cache.json),
   creează-l cu conținutul exact. Creează și src/data/mocks/.gitkeep.
9. .gitignore care include .env*.local, .next, node_modules.

La final, pnpm lint, pnpm typecheck și pnpm build trebuie să treacă.
Fă un commit „chore: hackathon boilerplate” și spune-mi pașii pentru
conectarea la Vercel.
