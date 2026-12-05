/**
 * MCP Apps view for ui://carbonclear/route-map (claude-2, #21).
 *
 * Self-contained HTML (no external scripts, fonts or images, so it runs inside a host's sandboxed
 * iframe under a strict CSP). It renders the evaluation embedded at read time, then speaks the
 * MCP Apps postMessage JSON-RPC protocol: `ui/initialize` -> `ui/notifications/initialized`, and
 * re-renders on every `ui/notifications/tool-result` carrying an `evaluate_routes` result.
 * UI-facing text is English only (team decision).
 */
import type { RouteEvaluation } from './corridors.js';

export const ROUTE_MAP_URI = 'ui://carbonclear/route-map';
/** MCP Apps resource MIME type (@modelcontextprotocol/ext-apps RESOURCE_MIME_TYPE). */
export const MCP_APP_MIME_TYPE = 'text/html;profile=mcp-app';
/** MCP Apps protocol version (@modelcontextprotocol/ext-apps LATEST_PROTOCOL_VERSION). */
export const MCP_APPS_PROTOCOL_VERSION = '2026-01-26';

/** JSON safe to inline inside <script>: no "</script>", no HTML comment openers, no U+2028/9. */
function inlineJson(value: unknown): string {
  return JSON.stringify(value)
    .replace(/</g, '\\u003c')
    .replace(/>/g, '\\u003e')
    .replace(/&/g, '\\u0026')
    .replace(/\u2028/g, '\\u2028')
    .replace(/\u2029/g, '\\u2029');
}

export function renderRouteMapHtml(initial: RouteEvaluation): string {
  return `<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>CarbonClear route risk map</title>
<style>
  :root { color-scheme: light dark; --bg:#0f172a; --panel:#111c33; --text:#e2e8f0; --muted:#94a3b8;
          --open:#14b8a6; --blocked:#ef4444; --medium:#f59e0b; --dest:#38bdf8; }
  * { box-sizing: border-box; }
  body { margin:0; font:14px/1.4 system-ui, -apple-system, "Segoe UI", sans-serif; background:var(--bg); color:var(--text); }
  main { padding:16px; max-width:960px; margin:0 auto; }
  h1 { font-size:16px; margin:0 0 4px; }
  .sub { color:var(--muted); font-size:12px; margin-bottom:12px; }
  .badge { display:inline-block; padding:2px 8px; border-radius:999px; font-size:11px; font-weight:600; letter-spacing:.02em; }
  .badge.OPEN { background:rgba(20,184,166,.15); color:var(--open); }
  .badge.BLOCKED { background:rgba(239,68,68,.15); color:var(--blocked); }
  .grid { display:grid; grid-template-columns: 1.3fr 1fr; gap:12px; }
  .panel { background:var(--panel); border-radius:10px; padding:12px; }
  svg { width:100%; height:auto; display:block; }
  table { width:100%; border-collapse:collapse; font-size:12px; }
  th, td { text-align:left; padding:6px 4px; border-bottom:1px solid rgba(148,163,184,.15); vertical-align:top; }
  th { color:var(--muted); font-weight:500; }
  .summary { margin-top:10px; font-size:12px; }
  .notice { margin-top:12px; color:var(--muted); font-size:11px; }
  @media (max-width: 720px) { .grid { grid-template-columns: 1fr; } }
</style>
</head>
<body>
<main>
  <h1>Route risk map: CN <span id="cn"></span></h1>
  <div class="sub">Scenario <span id="scenario" class="badge"></span> · read-only corridor assessment, no commercial data</div>
  <div class="grid">
    <div class="panel"><svg id="map" viewBox="0 0 100 100" role="img" aria-label="Schematic corridor map"></svg></div>
    <div class="panel">
      <table>
        <thead><tr><th>Route</th><th>Corridor</th><th>ETA</th><th>Status</th></tr></thead>
        <tbody id="rows"></tbody>
      </table>
      <div class="summary" id="summary"></div>
    </div>
  </div>
  <div class="notice" id="notice"></div>
</main>
<script>
(function () {
  "use strict";
  var state = ${inlineJson(initial)};
  var SVG_NS = "http://www.w3.org/2000/svg";

  function el(name, attrs, text) {
    var node = document.createElementNS(SVG_NS, name);
    for (var k in attrs) node.setAttribute(k, String(attrs[k]));
    if (text !== undefined) node.textContent = text;
    return node;
  }

  function colorFor(route) {
    if (route.status === "BLOCKED") return "var(--blocked)";
    return route.riskLevel === "MEDIUM" ? "var(--medium)" : "var(--open)";
  }

  function render(data) {
    state = data;
    document.getElementById("cn").textContent = data.cnCode;
    var sc = document.getElementById("scenario");
    sc.textContent = data.scenario;
    sc.className = "badge " + (data.blockedRouteIds && data.blockedRouteIds.length ? "BLOCKED" : "OPEN");
    document.getElementById("summary").textContent = data.summary;
    document.getElementById("notice").textContent = data.syntheticNotice;

    var svg = document.getElementById("map");
    while (svg.firstChild) svg.removeChild(svg.firstChild);
    var dest = data.destination;
    (data.routes || []).forEach(function (r) {
      var pts = r.waypoints.concat([dest]).map(function (p) { return p.x + "," + p.y; }).join(" ");
      svg.appendChild(el("polyline", {
        points: pts, fill: "none", stroke: colorFor(r), "stroke-width": r.status === "BLOCKED" ? 1.2 : 1.6,
        "stroke-dasharray": r.status === "BLOCKED" ? "2 1.5" : "none", "stroke-linecap": "round", opacity: 0.9
      }));
      var origin = r.waypoints[0];
      svg.appendChild(el("circle", { cx: origin.x, cy: origin.y, r: 1.8, fill: colorFor(r) }));
      svg.appendChild(el("text", { x: origin.x, y: origin.y - 3, "font-size": 3.2, fill: "currentColor", "text-anchor": "middle" }, r.routeId));
      if (r.status === "BLOCKED" && r.waypoints.length > 1) {
        var mid = r.waypoints[Math.floor(r.waypoints.length / 2)];
        svg.appendChild(el("text", { x: mid.x, y: mid.y + 1.2, "font-size": 4.5, fill: "var(--blocked)", "text-anchor": "middle" }, "\\u2715"));
      }
    });
    svg.appendChild(el("rect", { x: dest.x - 2.2, y: dest.y - 2.2, width: 4.4, height: 4.4, fill: "var(--dest)", rx: 0.8 }));
    svg.appendChild(el("text", { x: dest.x, y: dest.y + 6, "font-size": 3.2, fill: "currentColor", "text-anchor": "middle" }, dest.name));

    var rows = document.getElementById("rows");
    while (rows.firstChild) rows.removeChild(rows.firstChild);
    (data.routes || []).forEach(function (r) {
      var tr = document.createElement("tr");
      [r.routeId, r.label + " (" + r.mode + ")", "Day " + r.nominalEtaDay].forEach(function (t) {
        var td = document.createElement("td"); td.textContent = t; tr.appendChild(td);
      });
      var td = document.createElement("td");
      var b = document.createElement("span"); b.className = "badge " + r.status; b.textContent = r.status;
      td.appendChild(b); tr.appendChild(td); rows.appendChild(tr);
    });
  }

  // --- MCP Apps bridge (postMessage JSON-RPC with the host) ---
  var host = window.parent && window.parent !== window ? window.parent : null;
  var nextId = 1;
  var initId = null;
  function post(msg) { if (host) host.postMessage(Object.assign({ jsonrpc: "2.0" }, msg), "*"); }

  window.addEventListener("message", function (event) {
    if (host && event.source !== host) return;
    var msg = event.data;
    if (!msg || msg.jsonrpc !== "2.0") return;
    if (msg.id !== undefined && msg.id === initId && msg.result) {
      post({ method: "ui/notifications/initialized", params: {} });
      return;
    }
    if (msg.method === "ui/notifications/tool-result") {
      var structured = msg.params && msg.params.structuredContent;
      if (structured && Array.isArray(structured.routes)) render(structured);
    }
  });

  render(state);
  if (host) {
    initId = nextId++;
    post({
      id: initId,
      method: "ui/initialize",
      params: {
        appInfo: { name: "carbonclear-route-map", version: "0.1.0" },
        appCapabilities: {},
        protocolVersion: "${MCP_APPS_PROTOCOL_VERSION}"
      }
    });
  }
})();
</script>
</body>
</html>
`;
}
