# `apps/mcp-routes`: route-risk MCP server (P1 conditional, owned by `claude-2`)

Standalone, **read-only** MCP server for CarbonClear (#21). It answers one logistics question:
which supply corridors for a CN code are open right now. It knows corridor geometry, mode, nominal
ETA and status only. It never sees prices, CBAM rates, budgets, downtime costs or supplier offers,
so nothing commercial can leak through it. All data is synthetic demo data.

## Run

```bash
npm --workspace @carbonclear/mcp-routes run dev                               # http://127.0.0.1:4200/mcp
MCP_ROUTES_SCENARIO=ROUTE_BLOCKED npm --workspace @carbonclear/mcp-routes run dev
```

| Env | Default | Meaning |
|---|---|---|
| `MCP_ROUTES_PORT` | `4200` | Listen port (`0` = ephemeral). Binds to `127.0.0.1` only. |
| `MCP_ROUTES_SCENARIO` | `NOMINAL` | Scenario used when a call does not pass one: `NOMINAL` or `ROUTE_BLOCKED`. |

Transport: MCP Streamable HTTP, stateless (`POST /mcp`; `GET`/`DELETE` return 405), with DNS-rebinding
protection (only `127.0.0.1:<port>` / `localhost:<port>` Host headers). `GET /health` reports status.

## Capabilities

| Kind | Name | Notes |
|---|---|---|
| Tool | `evaluate_routes` | Input `{ cnCode, scenario?, routeIds? }`. Returns per-route `status` (`OPEN`/`BLOCKED`), `riskLevel`, `nominalEtaDay`, plus `openRouteIds` / `blockedRouteIds`. Annotated `readOnlyHint`, `idempotentHint`. Unsupported CN → `supported: false`, `UNSUPPORTED_CN_CODE`, zero corridors. |
| MCP Apps view | `ui://carbonclear/route-map` | `text/html;profile=mcp-app`, linked from the tool via `_meta.ui.resourceUri` (and legacy `ui/resourceUri`). Self-contained HTML/SVG (no external assets). Does the `ui/initialize` handshake and re-renders on `ui/notifications/tool-result`. |

**`ROUTE_BLOCKED`** closes only the C2 express corridor. Feeding the open routes into the
deterministic optimizer moves the post-bargain winner from B1+C2 (€377,000, 0 days downtime) to
B1+C1 (€369,500, 2 days), because the only continuity alternative, B1+D1 (€383,000), is over the
€380,000 budget. This is verified in `test/e2e/mcp-routes.test.ts` against `fixtures/expected_results.json`.

## Status and honesty rule

The server is live and verified by `npx vitest run test/e2e/mcp-routes.test.ts`. It is **not wired**
into `apps/api` or `apps/web`: that needs post-freeze coordination with `gemini` and `claude-1`.
Until it is, the UI and the pitch must not claim MCP Apps as part of the core demo (#22, #24).
