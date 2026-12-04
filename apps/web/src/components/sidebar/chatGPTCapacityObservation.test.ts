import { describe, expect, it } from "vite-plus/test";
import { observedChatGPTWorkingIds } from "./chatGPTCapacityObservation";

describe("full roster capacity observation", () => {
  const now = 100_000;
  const roster = [
    { id: "visible", intentionallyCold: false },
    { id: "filtered", intentionallyCold: false },
    { id: "cold", intentionallyCold: true },
  ];
  const observations = {
    visible: { resident: true, capacityActivity: "idle" as const, capacityObservedAt: now },
    filtered: { resident: true, capacityActivity: "working" as const, capacityObservedAt: now },
    cold: { resident: false },
  };
  it("counts a working guest even when its sidebar row is filtered", () => {
    expect(observedChatGPTWorkingIds(roster, observations, now)).toEqual(["filtered"]);
  });
  it("does not publish an initial synthetic zero or count an absent restoration as idle", () => {
    expect(observedChatGPTWorkingIds(roster, {}, now)).toBeUndefined();
    expect(
      observedChatGPTWorkingIds(roster, { ...observations, filtered: { resident: false } }, now),
    ).toBeUndefined();
  });
  it("rejects stale and unknown resident probes and permits verified zero", () => {
    expect(
      observedChatGPTWorkingIds(
        roster,
        {
          ...observations,
          filtered: { ...observations.filtered, capacityObservedAt: now - 60_001 },
        },
        now,
      ),
    ).toBeUndefined();
    expect(
      observedChatGPTWorkingIds(
        roster,
        { ...observations, filtered: { ...observations.filtered, capacityActivity: "unknown" } },
        now,
      ),
    ).toBeUndefined();
    expect(
      observedChatGPTWorkingIds(
        roster,
        { ...observations, filtered: { ...observations.filtered, capacityActivity: "idle" } },
        now,
      ),
    ).toEqual([]);
  });
});
