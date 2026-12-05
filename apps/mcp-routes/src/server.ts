/**
 * CarbonClear route-risk MCP server (claude-2, #21, P1 conditional).
 *
 * Standalone, read-only MCP server on :4200 over Streamable HTTP (stateless: a fresh McpServer and
 * transport per request, so concurrent clients never share state). Exposes exactly one narrow tool,
 * `evaluate_routes`, and one MCP Apps view, `ui://carbonclear/route-map`, linked to the tool through
 * `_meta.ui.resourceUri`. Binds to 127.0.0.1 with DNS-rebinding protection by default.
 */
import { once } from 'node:events';
import type { Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import express, { type Request, type Response } from 'express';
import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { StreamableHTTPServerTransport } from '@modelcontextprotocol/sdk/server/streamableHttp.js';
import { z } from 'zod';
import { CORRIDORS, evaluateRoutes, ROUTE_SCENARIOS, SUPPORTED_CN_CODES, type RouteScenario } from './corridors.js';
import { MCP_APP_MIME_TYPE, renderRouteMapHtml, ROUTE_MAP_URI } from './route-map-html.js';

export const DEFAULT_MCP_ROUTES_PORT = 4200;
export const SERVER_INFO = { name: 'carbonclear-mcp-routes', version: '0.1.0' } as const;

const waypointSchema = z.object({ name: z.string(), x: z.number(), y: z.number() });

const evaluateRoutesInputShape = {
  cnCode: z
    .string()
    .regex(/^\d{8}$/, 'cnCode must be an 8-digit Combined Nomenclature code')
    .describe('8-digit CN code of the material, e.g. 72083800 (hot-rolled steel coil).'),
  scenario: z
    .enum(ROUTE_SCENARIOS)
    .optional()
    .describe('NOMINAL (all corridors open) or ROUTE_BLOCKED (C2 express corridor closed). Defaults to the server scenario.'),
  routeIds: z
    .array(z.string().regex(/^[A-Z][0-9]{1,2}$/))
    .max(20)
    .optional()
    .describe('Optional subset of route ids to assess (e.g. ["C1","C2"]). Defaults to every known corridor.'),
};

const evaluateRoutesOutputShape = {
  syntheticNotice: z.string(),
  cnCode: z.string(),
  supported: z.boolean(),
  scenario: z.enum(ROUTE_SCENARIOS),
  destination: waypointSchema,
  routes: z.array(
    z.object({
      routeId: z.string(),
      supplierId: z.enum(['B', 'C', 'D']),
      supplierLabel: z.string(),
      label: z.string(),
      mode: z.string(),
      nominalEtaDay: z.number().int(),
      status: z.enum(['OPEN', 'BLOCKED']),
      riskLevel: z.enum(['LOW', 'MEDIUM', 'HIGH']),
      reasonCode: z.enum(['CORRIDOR_BLOCKED']).nullable(),
      note: z.string(),
      waypoints: z.array(waypointSchema),
    }),
  ),
  openRouteIds: z.array(z.string()),
  blockedRouteIds: z.array(z.string()),
  unknownRouteIds: z.array(z.string()),
  reasonCode: z.enum(['UNSUPPORTED_CN_CODE']).nullable(),
  summary: z.string(),
};

export interface RouteRiskServerOptions {
  /** Scenario applied when a call does not pass one (demo toggle). Default NOMINAL. */
  defaultScenario?: RouteScenario;
}

/** Builds one MCP server instance with the evaluate_routes tool and the route-map MCP Apps view. */
export function createRouteRiskMcpServer(options: RouteRiskServerOptions = {}): McpServer {
  const defaultScenario = options.defaultScenario ?? 'NOMINAL';
  const server = new McpServer(SERVER_INFO);

  server.registerTool(
    'evaluate_routes',
    {
      title: 'Evaluate supply corridors',
      description:
        `Read-only logistics check of the pre-qualified supply corridors for a CN code ` +
        `(supported: ${SUPPORTED_CN_CODES.join(', ')}). Returns each route's status (OPEN/BLOCKED), risk level ` +
        `and nominal ETA day, so blocked corridors can be excluded before re-optimizing. ` +
        `Carries no prices, budgets or supplier offers.`,
      inputSchema: evaluateRoutesInputShape,
      outputSchema: evaluateRoutesOutputShape,
      annotations: { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: false },
      _meta: { ui: { resourceUri: ROUTE_MAP_URI }, 'ui/resourceUri': ROUTE_MAP_URI },
    },
    async (args) => {
      const evaluation = evaluateRoutes(args, defaultScenario);
      return {
        content: [{ type: 'text', text: JSON.stringify(evaluation) }],
        structuredContent: evaluation as unknown as Record<string, unknown>,
      };
    },
  );

  server.registerResource(
    'route-map',
    ROUTE_MAP_URI,
    {
      title: 'Route risk map',
      description: 'Interactive MCP Apps view of corridor status for CN 72083800, updated by evaluate_routes results.',
      mimeType: MCP_APP_MIME_TYPE,
    },
    async (uri) => ({
      contents: [
        {
          uri: uri.href,
          mimeType: MCP_APP_MIME_TYPE,
          text: renderRouteMapHtml(evaluateRoutes({ cnCode: SUPPORTED_CN_CODES[0] }, defaultScenario)),
        },
      ],
    }),
  );

  return server;
}

export interface StartRouteRiskServerOptions extends RouteRiskServerOptions {
  /** Listen port; 0 picks an ephemeral port (tests). Default 4200. */
  port?: number;
  /** Bind host. Default 127.0.0.1 (local demo only). */
  host?: string;
}

export interface RunningRouteRiskServer {
  readonly port: number;
  readonly baseUrl: string;
  /** Streamable HTTP MCP endpoint. */
  readonly mcpUrl: string;
  readonly server: Server;
  close(): Promise<void>;
}

export async function startRouteRiskServer(options: StartRouteRiskServerOptions = {}): Promise<RunningRouteRiskServer> {
  const host = options.host ?? '127.0.0.1';
  const app = express();
  app.disable('x-powered-by');
  app.use(express.json({ limit: '64kb' }));

  let allowedHosts: string[] = [];

  app.get('/health', (_req: Request, res: Response) => {
    res.json({
      ok: true,
      server: SERVER_INFO,
      defaultScenario: options.defaultScenario ?? 'NOMINAL',
      corridors: CORRIDORS.length,
      tools: ['evaluate_routes'],
      resources: [ROUTE_MAP_URI],
    });
  });

  app.post('/mcp', async (req: Request, res: Response) => {
    const mcp = createRouteRiskMcpServer(options);
    const transport = new StreamableHTTPServerTransport({
      sessionIdGenerator: undefined,
      enableJsonResponse: true,
      enableDnsRebindingProtection: true,
      allowedHosts,
    });
    res.on('close', () => {
      void transport.close();
      void mcp.close();
    });
    try {
      await mcp.connect(transport);
      await transport.handleRequest(req, res, req.body);
    } catch {
      if (!res.headersSent) {
        res.status(500).json({ jsonrpc: '2.0', error: { code: -32603, message: 'Internal server error' }, id: null });
      }
    }
  });

  // Stateless server: no SSE stream to resume and no session to delete.
  const methodNotAllowed = (_req: Request, res: Response) => {
    res.status(405).json({ jsonrpc: '2.0', error: { code: -32000, message: 'Method not allowed.' }, id: null });
  };
  app.get('/mcp', methodNotAllowed);
  app.delete('/mcp', methodNotAllowed);

  const server = app.listen(options.port ?? DEFAULT_MCP_ROUTES_PORT, host);
  await once(server, 'listening');
  const { port } = server.address() as AddressInfo;
  allowedHosts = [`127.0.0.1:${port}`, `localhost:${port}`];
  const baseUrl = `http://${host}:${port}`;

  return {
    port,
    baseUrl,
    mcpUrl: `${baseUrl}/mcp`,
    server,
    close: () =>
      new Promise<void>((resolve, reject) => {
        server.closeAllConnections();
        server.close((err) => (err ? reject(err) : resolve()));
      }),
  };
}
