# `apps/mcp-routes` (P1 Conditional — Owned by Claude 2 Pro)

**Status:** Gated behind **100% P0 acceptance freeze (H24+)**. Must not distract from the P0 deterministic optimizer and verification work.

Do not build or modify this folder during H0–H24 while P0 (`A2A v1.0` + `AG-UI 1.0` + `SQLite` + `Optimizer` + `1280×720 UI`) is in progress.

When P0 is 100% green:
- Expose MCP tool `evaluate_routes` and interactive UI resource `ui://carbonclear/route-map` on port `4200`.
- Support the P1 `ROUTE_BLOCKED` scenario (blocking `C2` corridor so `RecoveryAgent` evaluates alternate routes before switching plants).
- **Honesty rule:** Do NOT mention or display an MCP badge on Slide 6 unless this server is genuinely live-wired and verified before code freeze.
