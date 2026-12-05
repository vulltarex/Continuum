/**
 * Entry point: `npm --workspace @carbonclear/mcp-routes run dev`.
 * MCP_ROUTES_PORT (default 4200) and MCP_ROUTES_SCENARIO (NOMINAL | ROUTE_BLOCKED, default NOMINAL).
 */
import { ROUTE_SCENARIOS, type RouteScenario } from './corridors.js';
import { DEFAULT_MCP_ROUTES_PORT, startRouteRiskServer } from './server.js';

const rawPort = process.env.MCP_ROUTES_PORT?.trim();
const port = rawPort ? Number(rawPort) : DEFAULT_MCP_ROUTES_PORT;
if (!Number.isInteger(port) || port < 0 || port > 65535) {
  throw new Error(`INVALID_PORT: MCP_ROUTES_PORT must be an integer 0–65535 (got "${rawPort}")`);
}

const rawScenario = (process.env.MCP_ROUTES_SCENARIO ?? 'NOMINAL').trim().toUpperCase();
if (!(ROUTE_SCENARIOS as readonly string[]).includes(rawScenario)) {
  throw new Error(`INVALID_SCENARIO: MCP_ROUTES_SCENARIO must be one of ${ROUTE_SCENARIOS.join(', ')}`);
}

const running = await startRouteRiskServer({ port, defaultScenario: rawScenario as RouteScenario });
console.log(`[mcp-routes] CarbonClear route-risk MCP server on ${running.mcpUrl} (scenario: ${rawScenario})`);

const shutdown = () => {
  void running.close().then(() => process.exit(0));
};
process.on('SIGINT', shutdown);
process.on('SIGTERM', shutdown);
