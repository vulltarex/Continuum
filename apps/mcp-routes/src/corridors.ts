/**
 * Read-only corridor risk catalog for CN 72083800 (claude-2, #21).
 *
 * The route-risk server knows logistics only: corridor geometry, mode, nominal ETA and status.
 * It never sees prices, CBAM rates, budgets, downtime costs or rival offers, so nothing commercial
 * can leak through it. Route ids and ETAs mirror the public A2A route cards of peers B/C/D.
 * Pure and deterministic: same input -> same output, no clock, no randomness, no I/O.
 */

export const SUPPORTED_CN_CODES = ['72083800'] as const;

export const ROUTE_SCENARIOS = ['NOMINAL', 'ROUTE_BLOCKED'] as const;
export type RouteScenario = (typeof ROUTE_SCENARIOS)[number];

export type CorridorStatus = 'OPEN' | 'BLOCKED';
export type CorridorRisk = 'LOW' | 'MEDIUM' | 'HIGH';
export type CorridorReasonCode = 'CORRIDOR_BLOCKED';

export interface Waypoint {
  name: string;
  /** Schematic map coordinates (0–100), used only by the ui:// route map. */
  x: number;
  y: number;
}

export interface CorridorDefinition {
  routeId: string;
  supplierId: 'B' | 'C' | 'D';
  supplierLabel: string;
  label: string;
  mode: string;
  nominalEtaDay: number;
  baselineRisk: CorridorRisk;
  waypoints: Waypoint[];
}

export interface RouteAssessment {
  routeId: string;
  supplierId: 'B' | 'C' | 'D';
  supplierLabel: string;
  label: string;
  mode: string;
  nominalEtaDay: number;
  status: CorridorStatus;
  riskLevel: CorridorRisk;
  reasonCode: CorridorReasonCode | null;
  note: string;
  waypoints: Waypoint[];
}

export interface RouteEvaluation {
  syntheticNotice: string;
  cnCode: string;
  supported: boolean;
  scenario: RouteScenario;
  destination: Waypoint;
  routes: RouteAssessment[];
  openRouteIds: string[];
  blockedRouteIds: string[];
  unknownRouteIds: string[];
  reasonCode: 'UNSUPPORTED_CN_CODE' | null;
  summary: string;
}

export const SYNTHETIC_NOTICE =
  'SYNTHETIC DEMO DATA: illustrative corridors for the PoliHack v.20 CarbonClear demo, not real logistics intelligence.';

export const DESTINATION: Waypoint = { name: 'EU-RO-Pitesti (plant)', x: 30, y: 30 };

/** Corridor catalog. Route ids, labels and ETAs match the peers' public A2A route cards. */
export const CORRIDORS: readonly CorridorDefinition[] = [
  {
    routeId: 'B1',
    supplierId: 'B',
    supplierLabel: 'Danube EU Steel Hub (EU regional warehouse)',
    label: 'EU Regional Truck Dispatch',
    mode: 'Road (EU internal)',
    nominalEtaDay: 1,
    baselineRisk: 'LOW',
    waypoints: [{ name: 'Danube EU hub', x: 18, y: 22 }],
  },
  {
    routeId: 'C1',
    supplierId: 'C',
    supplierLabel: 'Anatolia EAF Mill',
    label: 'Standard Intermodal Sea + Rail',
    mode: 'Sea + rail',
    nominalEtaDay: 8,
    baselineRisk: 'MEDIUM',
    waypoints: [
      { name: 'Anatolia EAF mill', x: 82, y: 86 },
      { name: 'Aegean port', x: 60, y: 88 },
      { name: 'Constanta rail hub', x: 62, y: 44 },
    ],
  },
  {
    routeId: 'C2',
    supplierId: 'C',
    supplierLabel: 'Anatolia EAF Mill',
    label: 'Express Dedicated Corridor',
    mode: 'Dedicated express road corridor',
    nominalEtaDay: 5,
    baselineRisk: 'LOW',
    waypoints: [
      { name: 'Anatolia EAF mill', x: 82, y: 86 },
      { name: 'Bosphorus crossing', x: 72, y: 66 },
      { name: 'Ruse–Giurgiu bridge', x: 44, y: 46 },
    ],
  },
  {
    routeId: 'D1',
    supplierId: 'D',
    supplierLabel: 'Black Sea BOF Works',
    label: 'Express Sea + Truck Corridor',
    mode: 'Sea + road',
    nominalEtaDay: 5,
    baselineRisk: 'MEDIUM',
    waypoints: [
      { name: 'Black Sea BOF works', x: 94, y: 36 },
      { name: 'Constanta port', x: 70, y: 40 },
    ],
  },
];

/** Corridors closed by each scenario. ROUTE_BLOCKED closes only the C2 express corridor. */
const BLOCKED_BY_SCENARIO: Record<RouteScenario, ReadonlySet<string>> = {
  NOMINAL: new Set(),
  ROUTE_BLOCKED: new Set(['C2']),
};

export interface EvaluateRoutesInput {
  cnCode: string;
  scenario?: RouteScenario;
  routeIds?: string[];
}

export function evaluateRoutes(input: EvaluateRoutesInput, defaultScenario: RouteScenario = 'NOMINAL'): RouteEvaluation {
  const scenario = input.scenario ?? defaultScenario;
  const base = { syntheticNotice: SYNTHETIC_NOTICE, cnCode: input.cnCode, scenario, destination: DESTINATION };

  if (!(SUPPORTED_CN_CODES as readonly string[]).includes(input.cnCode)) {
    return {
      ...base,
      supported: false,
      routes: [],
      openRouteIds: [],
      blockedRouteIds: [],
      unknownRouteIds: [],
      reasonCode: 'UNSUPPORTED_CN_CODE',
      summary: `CN ${input.cnCode} has no pre-qualified corridors in this environment (supported: ${SUPPORTED_CN_CODES.join(', ')}).`,
    };
  }

  const requested = input.routeIds ? [...new Set(input.routeIds)] : CORRIDORS.map((c) => c.routeId);
  const known = new Map(CORRIDORS.map((c) => [c.routeId, c] as const));
  const unknownRouteIds = requested.filter((id) => !known.has(id));
  const blocked = BLOCKED_BY_SCENARIO[scenario];

  const routes: RouteAssessment[] = CORRIDORS.filter((c) => requested.includes(c.routeId)).map((c) => {
    const isBlocked = blocked.has(c.routeId);
    return {
      routeId: c.routeId,
      supplierId: c.supplierId,
      supplierLabel: c.supplierLabel,
      label: c.label,
      mode: c.mode,
      nominalEtaDay: c.nominalEtaDay,
      status: isBlocked ? 'BLOCKED' : 'OPEN',
      riskLevel: isBlocked ? 'HIGH' : c.baselineRisk,
      reasonCode: isBlocked ? 'CORRIDOR_BLOCKED' : null,
      note: isBlocked
        ? `${c.label} is closed in the ${scenario} scenario; evaluate the remaining open corridors before switching plants.`
        : `${c.label} open; nominal arrival on day ${c.nominalEtaDay}.`,
      waypoints: c.waypoints,
    };
  });

  const openRouteIds = routes.filter((r) => r.status === 'OPEN').map((r) => r.routeId);
  const blockedRouteIds = routes.filter((r) => r.status === 'BLOCKED').map((r) => r.routeId);
  const summary =
    blockedRouteIds.length === 0
      ? `All ${routes.length} evaluated corridors are open.`
      : `${blockedRouteIds.join(', ')} blocked; ${openRouteIds.length} open alternative corridor(s): ${openRouteIds.join(', ')}.`;

  return {
    ...base,
    supported: true,
    routes,
    openRouteIds,
    blockedRouteIds,
    unknownRouteIds,
    reasonCode: null,
    summary: unknownRouteIds.length > 0 ? `${summary} Unknown route ids ignored: ${unknownRouteIds.join(', ')}.` : summary,
  };
}
