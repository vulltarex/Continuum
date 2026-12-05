import type { DemoRole, MoneyCents } from '@carbonclear/shared';

/**
 * Server-side RBAC enforcement (AGENTS.md Harness Rule #4).
 * Achizitor may approve up to €200,000; plans above €200,000 require Aprobator financiar.
 * Owned by Claude 1 Pro (Full-Stack Engineer).
 */
export const ACHIZITOR_APPROVAL_LIMIT_CENTS: MoneyCents = 20_000_000;

export function requiredRoleForAmount(landedCostCents: MoneyCents): DemoRole {
  return landedCostCents > ACHIZITOR_APPROVAL_LIMIT_CENTS
    ? 'Aprobator financiar'
    : 'Achizitor';
}

export function assertRoleCanApprove(actorRole: DemoRole, landedCostCents: MoneyCents): void {
  if (landedCostCents > ACHIZITOR_APPROVAL_LIMIT_CENTS && actorRole !== 'Aprobator financiar') {
    throw new Error(
      `ROLE_LIMIT_EXCEEDED: ${actorRole} cannot approve €${(landedCostCents / 100).toLocaleString('en-US')} (requires Aprobator financiar)`,
    );
  }
}
