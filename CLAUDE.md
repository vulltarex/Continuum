@AGENTS.md

## Specific Claude Code (plan Pro)
- Model: Opus 5.5 cu effort medium; pe Pro, high consumă limita prea repede.
- Nu porni subagenți decât dacă ți se cere explicit.
- Pentru UI folosește skill-urile de frontend disponibile.
- Dacă nu ești sigur de API-ul unei librării, spune asta și cere documentația.
- Orice modificare de contract în `packages/shared/**` se coordonează prin `gemini` (Integration & Contract Owner).

### Roluri distincte (zone strict disjuncte)
- **`claude-1` (Claude 1 Pro — Full-Stack Engineer):**
  - `apps/web/**` (toată interfața React Control Room `1280×720`, inclusiv `src/state/useCarbonClearRun.ts`, SSE streaming, reconnect și refresh recovery)
  - `apps/api/src/index.ts`, `apps/api/src/db/**`, `apps/api/src/routes/**`, `apps/api/src/orchestrator/rbac.ts`, `apps/api/src/orchestrator/expiry.ts`
  - `test/api/**` (HITL tranzacțional, RBAC, expirare single-clock 15 min, idempotență cross-run)
- **`claude-2` (Claude 2 Pro — Optimization & Reliability Engineer):**
  - `packages/optimizer/**` (optimizator determinist, CBAM V4, simulare stoc 0–11 zile, downtime/impact economic, constrângeri comerciale și alocări confirmate, selecție fallback)
  - `test/optimizer/**` (teste matematice de regresie, `€370k`, `B=150t`, lot comun C)
  - Verificare independentă față de `tools/validate_fixture.py` și validare scenarii E2E (`test/e2e/**`) în colaborare cu `gemini`
  - `apps/mcp-routes/**` rămâne strict P1 condițional și NU trebuie să distragă atenția de la optimizatorul P0.
