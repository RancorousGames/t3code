import type { ChatGPTActivityState } from "./chatGPTActivity";

export interface CapacityObservation {
  resident?: boolean | null | undefined;
  hibernated?: boolean | undefined;
  capacityActivity?: ChatGPTActivityState | undefined;
  capacityObservedAt?: number | undefined;
}

/** Missing observations are never equivalent to an observed empty working set. */
export function observedChatGPTWorkingIds(
  roster: readonly { id: string; intentionallyCold: boolean }[],
  activities: Readonly<Record<string, CapacityObservation>>,
  now: number,
): string[] | undefined {
  const working: string[] = [];
  for (const { id, intentionallyCold } of roster) {
    const observation = activities[id];
    if (!observation || observation.resident === undefined || observation.resident === null)
      return undefined;
    if (!observation.resident) {
      // A detached guest awaiting restoration is not proof of idle.
      if (!observation.hibernated && !intentionallyCold) return undefined;
      continue;
    }
    const observedAt = observation.capacityObservedAt ?? 0;
    if (
      !observedAt ||
      observedAt > now ||
      now - observedAt > 60_000 ||
      !["working", "idle", "invalid", "interrupted", "delivery-timeout"].includes(
        observation.capacityActivity ?? "",
      )
    )
      return undefined;
    if (observation.capacityActivity === "working") working.push(id);
  }
  return working;
}
