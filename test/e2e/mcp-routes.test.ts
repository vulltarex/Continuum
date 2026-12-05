/**
 * #21 (P1 conditional, claude-2): live verification of the route-risk MCP server.
 *
 * Real MCP over Streamable HTTP: the official SDK Client talks to apps/mcp-routes on an ephemeral
 * port. Covers tool discovery, the MCP Apps link (_meta.ui.resourceUri -> ui://carbonclear/route-map),
 * NOMINAL vs ROUTE_BLOCKED, the anti-leak boundary, and how a blocked C2 corridor feeds the real
 * deterministic optimizer (figures from fixtures/expected_results.json).
 */
import { request as httpRequest } from 'node:http';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js';
import { deterministicOptimizer } from '@carbonclear/optimizer';
import {
  DEFAULT_MCP_ROUTES_PORT,
  startRouteRiskServer,
  type RunningRouteRiskServer,
} from '../../apps/mcp-routes/src/server.js';
import { MCP_APP_MIME_TYPE, ROUTE_MAP_URI } from '../../apps/mcp-routes/src/route-map-html.js';
import type { RouteEvaluation } from '../../apps/mcp-routes/src/corridors.js';
import { BENCHMARK_A, buildOffers, EXPECTED, NOW_ISO, PEERS, REQUEST } from '../optimizer/fixture-offers.js';

async function connect(server: RunningRouteRiskServer): Promise<Client> {
  const client = new Client({ name: 'carbonclear-e2e', version: '0.1.0' });
  await client.connect(new StreamableHTTPClientTransport(new URL(server.mcpUrl)));
  return client;
}

async function evaluate(client: Client, args: Record<string, unknown>): Promise<RouteEvaluation> {
  const result = await client.callTool({ name: 'evaluate_routes', arguments: args });
  expect(result.isError).toBeFalsy();
  const structured = result.structuredContent as unknown as RouteEvaluation;
  // The text block mirrors the structured result for clients without structured output.
  const text = (result.content as Array<{ type: string; text: string }>)[0]!;
  expect(JSON.parse(text.text)).toEqual(structured);
  return structured;
}

/** Post-bargain offers (B at €820/t) restricted to the corridors the MCP server reports as open. */
function optimizeOnOpenRoutes(openRouteIds: string[]) {
  const offers = buildOffers({ bPriceCentsPerT: 82000 }).filter((o) => openRouteIds.includes(o.routeId));
  return deterministicOptimizer.evaluateAll(offers, REQUEST, BENCHMARK_A, NOW_ISO);
}

describe('#21 route-risk MCP server (MCP Apps, Streamable HTTP)', () => {
  let nominal: RunningRouteRiskServer;
  let blocked: RunningRouteRiskServer;
  let client: Client;

  beforeAll(async () => {
    [nominal, blocked] = await Promise.all([
      startRouteRiskServer({ port: 0 }),
      startRouteRiskServer({ port: 0, defaultScenario: 'ROUTE_BLOCKED' }),
    ]);
    client = await connect(nominal);
  });

  afterAll(async () => {
    await client?.close();
    await Promise.all([nominal?.close(), blocked?.close()]);
  });

  it('defaults to port 4200 and reports health', async () => {
    expect(DEFAULT_MCP_ROUTES_PORT).toBe(4200);
    const health = (await (await fetch(`${nominal.baseUrl}/health`)).json()) as Record<string, unknown>;
    expect(health).toMatchObject({ ok: true, tools: ['evaluate_routes'], resources: [ROUTE_MAP_URI] });
  });

  it('exposes exactly one narrow read-only tool linked to the ui:// route map', async () => {
    const { tools } = await client.listTools();
    expect(tools.map((t) => t.name)).toEqual(['evaluate_routes']);
    const tool = tools[0]!;
    expect(tool.annotations).toMatchObject({ readOnlyHint: true, destructiveHint: false, idempotentHint: true });
    expect(tool._meta).toMatchObject({ ui: { resourceUri: ROUTE_MAP_URI }, 'ui/resourceUri': ROUTE_MAP_URI });
    expect(tool.inputSchema.required).toEqual(['cnCode']);
    expect(tool.outputSchema).toBeDefined();
  });

  it('NOMINAL: all four corridors open, ids and ETAs match the peers’ public route cards', async () => {
    const evaluation = await evaluate(client, { cnCode: '72083800' });
    expect(evaluation).toMatchObject({ supported: true, scenario: 'NOMINAL', blockedRouteIds: [], reasonCode: null });
    expect(evaluation.openRouteIds).toEqual(['B1', 'C1', 'C2', 'D1']);
    expect(evaluation.syntheticNotice).toMatch(/SYNTHETIC/);

    const peerRoutes = PEERS.flatMap((p) => p.routes.filter((r) => r.open).map((r) => [r.routeId, r.label, r.etaDay]));
    expect(evaluation.routes.map((r) => [r.routeId, r.label, r.nominalEtaDay])).toEqual(peerRoutes);
  });

  it('ROUTE_BLOCKED: only the C2 express corridor is closed; C1/D1 remain as alternatives', async () => {
    const evaluation = await evaluate(client, { cnCode: '72083800', scenario: 'ROUTE_BLOCKED' });
    expect(evaluation.blockedRouteIds).toEqual(['C2']);
    expect(evaluation.openRouteIds).toEqual(['B1', 'C1', 'D1']);
    const c2 = evaluation.routes.find((r) => r.routeId === 'C2')!;
    expect(c2).toMatchObject({ status: 'BLOCKED', riskLevel: 'HIGH', reasonCode: 'CORRIDOR_BLOCKED' });
    expect(evaluation.summary).toContain('C2 blocked');
  });

  it('a server started in ROUTE_BLOCKED applies it by default; an explicit scenario still wins', async () => {
    const other = await connect(blocked);
    try {
      expect((await evaluate(other, { cnCode: '72083800' })).blockedRouteIds).toEqual(['C2']);
      expect((await evaluate(other, { cnCode: '72083800', scenario: 'NOMINAL' })).blockedRouteIds).toEqual([]);
    } finally {
      await other.close();
    }
  });

  it('blocked C2 feeds the deterministic optimizer: B1+C2 (€377k, 0d) falls back to B1+C1 (€369.5k, 2d)', async () => {
    const open = optimizeOnOpenRoutes((await evaluate(client, { cnCode: '72083800' })).openRouteIds);
    expect(open.recommendedPlan).toMatchObject({
      planKey: EXPECTED.postBargainB820.winnerPlanKey,
      landedCostCents: EXPECTED.postBargainB820.plans['B1+C2'].landedCostCents,
      downtimeDays: 0,
    });

    const rb = await evaluate(client, { cnCode: '72083800', scenario: 'ROUTE_BLOCKED' });
    const fallback = optimizeOnOpenRoutes(rb.openRouteIds);
    const exp = EXPECTED.postBargainB820.plans;
    expect(fallback.allPlans.some((p) => p.lines.some((l) => l.routeId === 'C2'))).toBe(false);
    expect(fallback.recommendedPlan).toMatchObject({
      planKey: 'B1+C1',
      landedCostCents: exp['B1+C1'].landedCostCents,
      downtimeDays: exp['B1+C1'].downtimeDays,
      economicCostCents: exp['B1+C1'].economicCostCents,
    });
    // The only continuity alternative (B1+D1) is over the €380k budget, as frozen in the fixture.
    expect(fallback.allPlans.find((p) => p.planKey === 'B1+D1')).toMatchObject({
      landedCostCents: exp['B1+D1'].landedCostCents,
      withinBudget: false,
      continuity: true,
    });
  });

  it('unsupported CN returns UNSUPPORTED_CN_CODE with zero corridors; malformed input is rejected', async () => {
    const alu = await evaluate(client, { cnCode: '76061220' });
    expect(alu).toMatchObject({ supported: false, reasonCode: 'UNSUPPORTED_CN_CODE', routes: [], openRouteIds: [] });

    const bad = await client.callTool({ name: 'evaluate_routes', arguments: { cnCode: 'steel' } });
    expect(bad.isError).toBe(true);
    const badScenario = await client.callTool({ name: 'evaluate_routes', arguments: { cnCode: '72083800', scenario: 'ALL_OPEN' } });
    expect(badScenario.isError).toBe(true);
  });

  it('route subsets are honoured and unknown route ids are reported, never invented', async () => {
    const subset = await evaluate(client, { cnCode: '72083800', scenario: 'ROUTE_BLOCKED', routeIds: ['C2', 'C1', 'Z9'] });
    expect(subset.routes.map((r) => r.routeId)).toEqual(['C1', 'C2']);
    expect(subset.unknownRouteIds).toEqual(['Z9']);
    expect(subset.blockedRouteIds).toEqual(['C2']);
  });

  it('anti-leak: results carry logistics only (no prices, CBAM, budget, downtime cost or offers)', async () => {
    for (const scenario of ['NOMINAL', 'ROUTE_BLOCKED']) {
      const wire = JSON.stringify(await evaluate(client, { cnCode: '72083800', scenario }));
      for (const forbidden of ['Cents', 'price', 'Price', 'budget', 'cbam', 'CBAM', 'downtimeCost', 'offer', '€']) {
        expect(wire).not.toContain(forbidden);
      }
    }
  });

  it('is deterministic: identical calls return identical results', async () => {
    const a = await evaluate(client, { cnCode: '72083800', scenario: 'ROUTE_BLOCKED' });
    const b = await evaluate(client, { cnCode: '72083800', scenario: 'ROUTE_BLOCKED' });
    expect(b).toEqual(a);
  });

  it('serves ui://carbonclear/route-map as a self-contained MCP Apps view', async () => {
    const { resources } = await client.listResources();
    expect(resources).toEqual([expect.objectContaining({ uri: ROUTE_MAP_URI, mimeType: MCP_APP_MIME_TYPE })]);

    const { contents } = await client.readResource({ uri: ROUTE_MAP_URI });
    expect(contents).toHaveLength(1);
    const view = contents[0] as { uri: string; mimeType: string; text: string };
    expect(view).toMatchObject({ uri: ROUTE_MAP_URI, mimeType: 'text/html;profile=mcp-app' });

    const html = view.text;
    expect(html.startsWith('<!DOCTYPE html>')).toBe(true);
    // MCP Apps bridge: handshake + live updates from evaluate_routes results.
    for (const method of ['ui/initialize', 'ui/notifications/initialized', 'ui/notifications/tool-result']) {
      expect(html).toContain(method);
    }
    // Embedded initial evaluation, safely inlined (no raw "</" inside the data).
    const data = html.slice(html.indexOf('var state = '), html.indexOf('var SVG_NS'));
    expect(data).toContain('"openRouteIds":["B1","C1","C2","D1"]');
    expect(data).not.toContain('</');
    // Runs under a strict iframe CSP: no external scripts, styles, fonts or images.
    expect(html).not.toMatch(/<(script|link|img|iframe)[^>]+(src|href)=/i);
    expect(html).not.toMatch(/https?:\/\/(?!www\.w3\.org\/2000\/svg)/);
    expect(html).toContain('SYNTHETIC DEMO DATA');
  });

  it('a ROUTE_BLOCKED server embeds the blocked state in the view it serves', async () => {
    const other = await connect(blocked);
    try {
      const { contents } = await other.readResource({ uri: ROUTE_MAP_URI });
      expect((contents[0] as { text: string }).text).toContain('"blockedRouteIds":["C2"]');
    } finally {
      await other.close();
    }
  });

  it('stateless transport: GET/DELETE /mcp are 405, and a foreign Host header is refused (DNS rebinding)', async () => {
    expect((await fetch(nominal.mcpUrl)).status).toBe(405);
    expect((await fetch(nominal.mcpUrl, { method: 'DELETE' })).status).toBe(405);

    const status = await new Promise<number>((resolve, reject) => {
      const req = httpRequest(
        nominal.mcpUrl,
        {
          method: 'POST',
          headers: {
            Host: 'attacker.example',
            'Content-Type': 'application/json',
            Accept: 'application/json, text/event-stream',
          },
        },
        (res) => {
          res.resume();
          resolve(res.statusCode ?? 0);
        },
      );
      req.on('error', reject);
      req.end(JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/list', params: {} }));
    });
    expect(status).toBe(403);
  });
});
