@AGENTS.md

## Ghid specific pentru sesiuni Claude
Respectă toate regulile și garanțiile din [AGENTS.md](AGENTS.md). Suplimentar:
- **Verificare API-uri și contracte:** nu presupune semnăturile `@ag-ui/*`, `@a2a-js/sdk`, `@modelcontextprotocol/sdk` sau `node:sqlite`; verifică tipurile din `node_modules` și contractele din `packages/shared/src/**`.
- **Integritate backend & UI:**
  - Orice modificare în `apps/api/src/db/**` sau `apps/api/src/routes/**` trebuie să păstreze tranzacția atomică HITL (`BEGIN IMMEDIATE`), idempotența pe `idempotency_key + operation_fingerprint`, verificarea RBAC pe server, TTL-ul unic de 15 minute și cele 2 trigger-e anti-supra-alocare.
  - Orice modificare în `apps/web/**` trebuie să păstreze hidratarea fidelă la `F5` (`GET /api/state`), izolarea thread-urilor `RECOVERY` vs. `SOURCING` și etichetarea explicită a datelor sintetice / `REPLAY MODE` / simulărilor.
- **Integritate deterministă:** modificările în `packages/optimizer/**` trebuie să păstreze aritmetica în cenți întregi, paritatea cu `tools/validate_fixture.py`, limita `MAX_SUPPLIERS_PER_PLAN = 2` (dacă nu e extinsă explicit cu teste) și separația strictă dintre calculul determinist și raționamentul LLM.
- **Server MCP standalone:** `apps/mcp-routes/**` rămâne read-only și decuplat de fluxul principal până la o integrare explicit planificată; verifică-l cu `npm --workspace @carbonclear/mcp-routes run typecheck` și `npx vitest run test/e2e/mcp-routes.test.ts`.
