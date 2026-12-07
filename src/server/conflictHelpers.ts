export interface ConflictCheckInput {
  expectedUpdatedAtMs?: unknown;
  latestUpdatedAtMs?: unknown;
  clientTabId?: string;
  lastClientTabId?: string;
  lastMutationAtMs?: number;
  enforceConflictCheck?: boolean;
  forceOverwrite?: boolean;
}

export function evaluateVersionConflict(
  input: ConflictCheckInput
): { conflict: boolean; latestUpdatedAtMs: number } {
  const expected = Number(input.expectedUpdatedAtMs) || 0;
  const latest = Number(input.latestUpdatedAtMs) || 0;
  if (!input.enforceConflictCheck || input.forceOverwrite) {
    return { conflict: false, latestUpdatedAtMs: latest };
  }
  if (expected <= 0 || latest <= 0) {
    return { conflict: false, latestUpdatedAtMs: latest };
  }
  if (latest <= expected + 1500) {
    return { conflict: false, latestUpdatedAtMs: latest };
  }

  const cleanTab = String(input.clientTabId || '').trim();
  const cleanLastTab = String(input.lastClientTabId || '').trim();
  const lastAt = Number(input.lastMutationAtMs) || 0;
  if (cleanTab && cleanLastTab && cleanTab === cleanLastTab && Math.abs(lastAt - latest) < 15_000) {
    return { conflict: false, latestUpdatedAtMs: latest };
  }

  return { conflict: true, latestUpdatedAtMs: latest };
}
