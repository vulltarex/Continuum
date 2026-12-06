@AGENTS.md

## Ghid specific pentru sesiuni Gemini
Respectă toate regulile și garanțiile din [AGENTS.md](AGENTS.md). Suplimentar:
- **Contracte partajate și compatibilitate:** când modifici `packages/shared/**`, verifică impactul în toate cele 6 workspace-uri core (`npm run typecheck`) și păstrează compatibilitatea cu fixture-urile V4 înghețate (`npm run validate:fixtures`).
- **Granițe agentice și protocoale:**
  - Păstrează agenții LLM (`packages/agents/**`) mărgiți la tool-uri înguste validate Zod și `ContextualAssistant` strict read-only (zero tool-uri, context `< 4 KB`, degradare sigură la `DEGRADED_FALLBACK`).
  - Nu introduce apeluri directe HTTP/SQLite în agenți; orice comunicare externă către `apps/peers/**` trece exclusiv prin `apps/api/src/gateway/policy-gateway.ts` cu validare allowlist și anti-leak.
  - Păstrează modul `REPLAY` explicit și determinist ca fallback funcțional atunci când `LLM_MODE=replay` sau lipsește `GEMINI_API_KEY`.
- **Verificare API-uri SDK:** nu ghici semnăturile `@a2a-js/sdk`, `@ag-ui/*` sau `@google/genai` — verifică tipurile instalate din `node_modules` și testele existente (`test/a2a/**`, `test/agents/**`, `test/api/**`, `test/e2e/**`).
- **Disciplina de scope:** modifică doar fișierele necesare cerinței curente și rulează testele afectate înainte de commit.
