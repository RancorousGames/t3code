// @effect-diagnostics cryptoRandomUUID:off -- A new observation lease for each renderer mount.
import type { EnvironmentId } from "@t3tools/contracts";
import { useParams } from "@tanstack/react-router";
import { useEffect, useEffectEvent, useLayoutEffect, useState } from "react";
import { create } from "zustand";
import {
  readChatGPTBrowserSessions,
  useChatGPTBrowserSessions,
} from "../../chatGPTBrowserSessions";
import { getChatGPTSessionPersistedStore } from "../../chatGPTSessionPersistedStore";
import { useChatGPTDeliveryMountRequests } from "../../chatGPTDeliveryMountRequest";
import { isChatGPTStartupSessionDeferred } from "../../omniwork/chatGPTStartupLoadPolicy";
import { useWarmChatGPTSessionIds } from "../../omniwork/chatGPTWarmSessionPolicy";
import { usePrimaryEnvironmentId } from "../../state/environments";
import { useChatGPTBrowserSessionActivity } from "./ChatGPTBrowserSessionActivity";
import { observedChatGPTWorkingIds, type CapacityObservation } from "./chatGPTCapacityObservation";

type Activity = ReturnType<typeof useChatGPTBrowserSessionActivity>;
type Activities = Record<string, Activity>;
const empty: Activities = {};
const useActivities = create<Record<string, Activities>>(() => ({}));
// Probe freshness is deliberately separate from UI state so an unchanged
// 30-second heartbeat does not repaint every sidebar row.
const capacityObservations = new Map<string, Record<string, CapacityObservation>>();

export function useChatGPTActivities(environmentId: EnvironmentId | null): Activities {
  return useActivities((state) => (environmentId ? (state[environmentId] ?? empty) : empty));
}

function record(environmentId: EnvironmentId, id: string, activity: Activity | null) {
  let observations = capacityObservations.get(environmentId);
  if (!observations) capacityObservations.set(environmentId, (observations = {}));
  if (activity) observations[id] = activity;
  else delete observations[id];
  useActivities.setState((state) => {
    const old = state[environmentId]?.[id];
    if (!activity && !old) return state;
    if (
      activity &&
      old?.age === activity.age &&
      old.label === activity.label &&
      old.lastWorkingAt === activity.lastWorkingAt &&
      old.recoveryProblem === activity.recoveryProblem
    )
      return state;
    const next = { ...state[environmentId] };
    if (activity) next[id] = activity;
    else delete next[id];
    return { [environmentId]: next };
  });
}

function Monitor({
  environmentId,
  id,
  snoozed,
  selected,
}: {
  environmentId: EnvironmentId;
  id: string;
  snoozed: boolean;
  selected: boolean;
}) {
  const activity = useChatGPTBrowserSessionActivity(environmentId, id, snoozed, selected);
  const {
    age,
    label,
    lastWorkingAt,
    recoveryProblem,
    resident,
    hibernated,
    capacityActivity,
    capacityObservedAt,
  } = activity;
  useLayoutEffect(() => {
    record(environmentId, id, {
      age,
      label,
      lastWorkingAt,
      recoveryProblem,
      resident,
      hibernated,
      capacityActivity,
      capacityObservedAt,
    });
  }, [
    environmentId,
    id,
    age,
    label,
    lastWorkingAt,
    recoveryProblem,
    resident,
    hibernated,
    capacityActivity,
    capacityObservedAt,
  ]);
  useLayoutEffect(() => () => record(environmentId, id, null), [environmentId, id]);
  return null;
}

/**
 * Automation owns one full-roster activity observer, not the visible sidebar.
 * Settings, project filters and collapsed sidebars must not stop monitoring.
 * This owner never opens or reloads a guest.
 */
export function ChatGPTCapacityObserver() {
  const environmentId = usePrimaryEnvironmentId();
  return environmentId ? <Observer key={environmentId} environmentId={environmentId} /> : null;
}

function Observer({ environmentId }: { environmentId: EnvironmentId }) {
  const { sessions } = useChatGPTBrowserSessions(environmentId);
  const selected = useParams({ strict: false, select: (params) => params.browserSessionId });
  const warmed = useWarmChatGPTSessionIds(environmentId);
  const required = useChatGPTDeliveryMountRequests((state) => state.required);
  const [reporterId] = useState(() => crypto.randomUUID());
  const [clock, setClock] = useState(Date.now);
  const publish = useEffectEvent(() => {
    const api = window.desktopBridge?.caffyControl;
    if (!api) return;
    const now = Date.now();
    const roster = readChatGPTBrowserSessions(environmentId).map((session) => ({
      id: session.id,
      intentionallyCold:
        !required[`${environmentId}:${session.id}`] &&
        (session.hidden === true ||
          (typeof session.snoozedUntil === "number" && session.snoozedUntil > now) ||
          (session.id !== selected &&
            !warmed.includes(session.id) &&
            isChatGPTStartupSessionDeferred(environmentId, session.id))),
    }));
    const ids = getChatGPTSessionPersistedStore(environmentId).persist.hasHydrated()
      ? observedChatGPTWorkingIds(roster, capacityObservations.get(environmentId) ?? empty, now)
      : undefined;
    // Omission explicitly revokes this lease. [] is reserved for a known zero.
    void api({
      action: "working_snapshot",
      workingReporterId: reporterId,
      ...(ids === undefined ? {} : { workingSessionIds: ids }),
    }).catch(() => undefined);
    if (
      sessions.some(
        (session) =>
          typeof session.snoozedUntil === "number" &&
          session.snoozedUntil > clock &&
          session.snoozedUntil <= now,
      )
    )
      setClock(now);
  });
  useEffect(() => {
    const tick = () => publish();
    tick();
    const timer = window.setInterval(tick, 2_000);
    document.addEventListener("visibilitychange", tick);
    window.addEventListener("focus", tick);
    return () => {
      window.clearInterval(timer);
      document.removeEventListener("visibilitychange", tick);
      window.removeEventListener("focus", tick);
      void window.desktopBridge
        ?.caffyControl?.({
          action: "working_snapshot",
          workingReporterId: reporterId,
        })
        .catch(() => undefined);
    };
  }, [reporterId]);
  return sessions.map((session) => (
    <Monitor
      key={session.id}
      environmentId={environmentId}
      id={session.id}
      snoozed={typeof session.snoozedUntil === "number" && session.snoozedUntil > clock}
      selected={session.id === selected}
    />
  ));
}
