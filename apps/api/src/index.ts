/**
 * CarbonClear Core Buyer Backend Entrypoint (:4000).
 * Boots SQLite (6 tables + PO #1042 seed), AG-UI 1.0 transport, REST routes & PolicyGateway.
 * Owned by Dev 1 (Issue #2).
 */
const port = Number(process.env.API_PORT ?? 4000);
console.log(`[api] Scaffold ready for Issue #2 implementation (target port ${port}).`);
