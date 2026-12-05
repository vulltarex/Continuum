import type { DemoRole, MoneyCents } from '@carbonclear/shared';

/**
 * Server-side RBAC enforcement (AGENTS.md Harness Rule #4).
 * Achizitor may approve up to the request's `achizitor_approval_limit_cents` (default €200,000);
 * plans above it require Aprobator financiar.
 * Owned by Claude 1 Pro (Full-Stack Engineer).
 */
export const ACHIZITOR_APPROVAL_LIMIT_CENTS: MoneyCents = 20_000_000;

function assertValidLimit(limitCents: MoneyCents): void {
  if (!Number.isInteger(limitCents) || limitCents < 0) {
    throw new Error(`INVALID_APPROVAL_LIMIT: achizitor approval limit must be a non-negative integer (got ${String(limitCents)})`);
  }
}

export function requiredRoleForAmount(
  landedCostCents: MoneyCents,
  achizitorLimitCents: MoneyCents = ACHIZITOR_APPROVAL_LIMIT_CENTS,
): DemoRole {
  assertValidLimit(achizitorLimitCents);
  return landedCostCents > achizitorLimitCents ? 'Aprobator financiar' : 'Achizitor';
}

export function assertRoleCanApprove(
  actorRole: DemoRole,
  landedCostCents: MoneyCents,
  achizitorLimitCents: MoneyCents = ACHIZITOR_APPROVAL_LIMIT_CENTS,
): void {
  if (actorRole !== 'Achizitor' && actorRole !== 'Aprobator financiar') {
    throw new Error(`ROLE_UNKNOWN: "${String(actorRole)}" is not an approval role`);
  }
  if (requiredRoleForAmount(landedCostCents, achizitorLimitCents) === 'Aprobator financiar' && actorRole !== 'Aprobator financiar') {
    throw new Error(
      `ROLE_LIMIT_EXCEEDED: ${actorRole} cannot approve €${(landedCostCents / 100).toLocaleString('en-US')} (limit €${(achizitorLimitCents / 100).toLocaleString('en-US')}; requires Aprobator financiar)`,
    );
  }
}
