/**
 * CarbonClear Core Buyer Backend Entrypoint (:4000).
 * Boots SQLite (6 tables + PO #1042 seed), AG-UI 1.0 transport, REST routes & wires RecoveryWorkflowPort.
 * Owned by Claude 1 Pro (Full-Stack Engineer).
 */
const port = Number(process.env.API_PORT ?? 4000);
console.log(`[api] Scaffold ready for Claude 1 Pro implementation (target port ${port}).`);
