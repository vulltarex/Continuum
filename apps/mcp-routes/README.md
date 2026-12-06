# `apps/mcp-routes` — Standalone Route-Risk MCP & MCP Apps Server

Standalone, **read-only** Model Context Protocol (MCP) server for **Continuum** (workspace package `@carbonclear/mcp-routes`). It answers a single logistics question: which synthetic supply corridors for a CN code are currently open or blocked. It stores corridor geometry, transport mode, nominal ETA, risk level, and status only — it never receives prices, CBAM rates, budgets, downtime costs, or supplier offers. All corridor data is synthetic demonstration data.

## Integration Status

`apps/mcp-routes` is a **standalone service** that is **not connected** to `apps/api`, `apps/web`, `apps/peers`, or `tools/dev-runner.mjs`. It is verified independently via `test/e2e/mcp-routes.test.ts` and is **not** counted as an integrated protocol in the primary Continuum workflow (which functionally integrates **A2A v1.0** and **AG-UI 1.0**).

## Running Standalone

```bash
# Default NOMINAL scenario on http://127.0.0.1:4200/mcp
npm --workspace @carbonclear/mcp-routes run dev

# ROUTE_BLOCKED scenario (PowerShell)
$env:MCP_ROUTES_SCENARIO='ROUTE_BLOCKED'; npm --workspace @carbonclear/mcp-routes run dev

# ROUTE_BLOCKED scenario (bash/zsh)
MCP_ROUTES_SCENARIO=ROUTE_BLOCKED npm --workspace @carbonclear/mcp-routes run dev
```

| Environment Variable | Default | Meaning |
|---|---|---|
| `MCP_ROUTES_PORT` | `4200` | Listen port (`0` selects an ephemeral port). Always binds to `127.0.0.1` only. |
| `MCP_ROUTES_SCENARIO` | `NOMINAL` | Default scenario when not specified in a tool call: `NOMINAL` or `ROUTE_BLOCKED`. |

## Transport & Endpoints

- **SDK:** `@modelcontextprotocol/sdk@1.32.2` (`carbonclear-mcp-routes` v`0.1.0`).
- **Transport:** Stateless MCP Streamable HTTP (`POST /mcp` with `enableJsonResponse: true` and DNS-rebinding protection allowing only `127.0.0.1:<port>` and `localhost:<port>` `Host` headers). `GET /mcp` and `DELETE /mcp` return `405 Method not allowed`.
- **Health check:** `GET /health` returns server status, active scenario, and supported CN codes.

## Exposed Capabilities

| Kind | Identifier | Description |
|---|---|---|
| **Tool** | `evaluate_routes` | Read-only, idempotent tool (`readOnlyHint: true`, `destructiveHint: false`, `idempotentHint: true`, `openWorldHint: false`). Input: `{ cnCode (8 digits), scenario?: 'NOMINAL' \| 'ROUTE_BLOCKED', routeIds?: string[] }`. Supports `CN 72083800` across 4 synthetic corridors (`B1`, `C1`, `C2`, `D1`) to `EU-RO-Pitesti (plant)`. Unsupported CN codes return `supported: false` and `UNSUPPORTED_CN_CODE`. |
| **MCP Apps Resource** | `ui://carbonclear/route-map` | `text/html;profile=mcp-app` (MCP Apps protocol `2026-01-26`), linked from `evaluate_routes` via `_meta.ui.resourceUri` (and legacy `'ui/resourceUri'`). Self-contained HTML/SVG with zero external assets; completes `ui/initialize` → `ui/notifications/initialized` over `postMessage` JSON-RPC and re-renders on `ui/notifications/tool-result`. |

## Scenarios

- **`NOMINAL`:** All 4 corridors (`B1` Road Day 1, `C1` Sea+rail Day 8, `C2` Dedicated express road Day 5, `D1` Sea+road Day 5) are `OPEN`.
- **`ROUTE_BLOCKED`:** Marks corridor `C2` as `BLOCKED` (`HIGH` risk, `CORRIDOR_BLOCKED`) while keeping `B1`, `C1`, and `D1` open. In `test/e2e/mcp-routes.test.ts`, filtering the deterministic optimizer's offers by the returned `openRouteIds` shifts the post-bargain winner from `B1+C2` (`€377,000`, `0` outage days) to `B1+C1` (`€369,500`, `2` outage days) because `B1+D1` (`€383,000`) exceeds the `€380,000` budget.

## Testing & Type-Checking

Note that root `npm run typecheck` checks the 6 core packages/apps and does not include `apps/mcp-routes`; run its typecheck and E2E suite directly:

```bash
npm --workspace @carbonclear/mcp-routes run typecheck
npx vitest run test/e2e/mcp-routes.test.ts
```
