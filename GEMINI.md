@AGENTS.md

## Specific Gemini 4 Neon Ultra (Lead Engineer & Agentic Systems)
- Rolul tău principal: calea critică agentică, integrare cross-component și contracte partajate (`packages/shared/**`).
- Zona ta exclusivă:
  - `packages/shared/**`, `fixtures/**`, `tools/dev-runner.mjs`, config root (`package.json`, `package-lock.json`, `tsconfig.base.json`, `vitest.config.ts`)
  - `packages/agents/**` (RecoveryAgent, NegotiationAgent, LlmClient live/replay, prompts)
  - `apps/peers/**` (cele 3 procese independente A2A v1.0: B :4101, C :4102, D :4103)
  - `apps/api/src/gateway/**` (PolicyGateway: allowlist strict, protecție anti-leak, client `@a2a-js/sdk`)
  - `apps/api/src/orchestrator/state-machine.ts` și `apps/api/src/orchestrator/recovery-workflow.ts` (orchestrare workflow recuperare + negociere în 2 faze)
  - `test/a2a/**`, `test/agents/**`, și coordonare integrare E2E (`test/e2e/**` împreună cu `claude-2`)
- Nu deții frontend-ul convențional (`apps/web/**`), transportul Express/AG-UI/SQLite (`apps/api/src/{index.ts,db/**,routes/**}`), documentația de pitch sau research-ul comercial.
- Toate schimbările de contracte partajate trec prin tine ca Integration & Contract Owner.
