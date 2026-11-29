import { squashAtomCommandFailure } from "@t3tools/client-runtime/state/runtime";
import * as Schema from "effect/Schema";
import * as DateTime from "effect/DateTime";
import {
  MessageId,
  ThreadId,
  T3_AGENT_PROVIDER_VERSION,
  type AgentProviderV1Session,
  type AgentProviderV1DesktopWork,
  resolveProjectProviderInstanceEnabled,
} from "@t3tools/contracts";
import type { DesktopAppActivationRequest, DesktopAppActivationResponse } from "@t3tools/contracts";
import { useEffect, useEffectEvent, useRef } from "react";
import { useNavigate } from "@tanstack/react-router";
import { flushSync } from "react-dom";

import { handleDesktopAppActivationRequest } from "../../desktopAppActivation";
import { sendInitialChatGPTPrompt } from "../../chatGPTBrowserAutomation";
import {
  chatGPTSessionProfileId,
  PRIMARY_CHATGPT_PROFILE_ID,
  SECONDARY_CHATGPT_PROFILE_ID,
} from "../../chatGPTAccountProfiles";
import {
  enqueueExternalBootstrapRequest,
  readExternalBootstrapRequests,
  resolveExternalBootstrapRequest,
  retryExternalBootstrapRequest,
} from "../../chatGPTExternalBootstrapDiscovery";
import { resolveWarmChatGPTConversationUrl } from "../../omniwork/chatGPTWarmConversationUrl";
import { rebootChatGPTDesktop } from "../../chatGPTSameBrowserRebootDesktop";
import {
  recordChatGPTSpawnCreated,
  readChatGPTSpawnReceipts,
  startChatGPTSpawnDelivery,
  chatGPTSpawnDeliveryStatus,
  confirmChatGPTSpawnFromVisibleTurn,
} from "../../chatGPTSpawnReceipts";
import {
  chatGPTBrowserLastUrlKey,
  chatGPTBrowserLastWorkingKey,
  chatGPTBrowserRemovalAuditKey,
  chatGPTBrowserThreadRef,
  findExistingChatGPTConversation,
  updateChatGPTReturnMarker,
  wakeChatGPTBrowserSession,
} from "../../chatGPTBrowserSessions";
import {
  setLocalStorageItem,
  getLocalStorageItem,
  removeLocalStorageItem,
} from "../../hooks/useLocalStorage";
import {
  beginPreviewSessionClose,
  cancelPreviewSessionClose,
  clearThreadPreviewState,
  readThreadPreviewState,
} from "../../previewStateStore";
import { previewEnvironment } from "../../state/preview";
import {
  inspectBrowserSession,
  isLoadedChatGPTBrowserGuest,
  isResidentChatGPTBrowserGuest,
  runChatGPTSessionControl,
} from "../../chatGPTSessionControl";
import { executeAgentProviderBrowserWork } from "../../agentProviderBrowser";
import {
  beginSidebarReboot,
  pendingSidebarReboot,
  reconcileSidebarReboot,
} from "../../chatGPTSidebarReboot";
import { restoreChatGPTSessionUrl } from "../../chatGPTSessionUrlRestore";
import { recordChatGPTSessionRefreshedAt } from "../../chatGPTSessionTimestamps";
import { publicChatGPTSessionId, publicChatGPTParentId } from "../../chatGPTBootstrapIdentity";
import { chatGPTWebviewAutomation } from "../../chatGPTWebviewAutomation";
import { previewRuntimeTabId } from "../../browser/previewRuntimeTabId";
import {
  isChatGPTGuestHibernated,
  hibernateChatGPTGuest,
} from "../../browser/chatGPTGuestHibernation";
import { hasUncertainChatGPTSend } from "../../chatGPTSessionControl";
import {
  useChatGPTWarmSessions,
  toggleKeepLoadedChatGPTSession,
} from "../../omniwork/chatGPTWarmSessionPolicy";
import {
  readChatGPTProviderActivity,
  readChatGPTProviderActivityDetail,
} from "../../chatGPTProviderActivity";
import { executeProviderBrowserCreate } from "../../agentProviderBrowserCreate";
import {
  resolveExistingChatGPTSessionAddress,
  resolveExplicitChatGPTConversationAddress,
} from "../../chatGPTConversationRouting";
import {
  releaseChatGPTDeliveryMount,
  requestChatGPTDeliveryMount,
} from "../../chatGPTDeliveryMountRequest";
import { getChatGPTSessionPersistedStore } from "../../chatGPTSessionPersistedStore";
import { chatGPTConversationIdFromUrl } from "../../chatGPTConversationIdentity";
import { AgentAttentionToast } from "./AgentAttentionToast";
import {
  acknowledgeNativeThreadAttention,
  nativeThreadTitle,
  parseNativeAttentionKey,
  resolveNativeAttentionKey,
  skipNextNativeVisitAcknowledgement,
} from "../../nativeThreadAttention";
import { resolveSnoozePresets } from "../Sidebar.snooze";
import {
  requestAgentAttention,
  readAgentAttention,
  loadAgentAttention,
  changeAttention,
  cancelManualAgentAttention,
} from "../../chatGPTAgentAttention";
import {
  acknowledgeChatGPTSessionAttention,
  rearmPersistentSessionAttention,
} from "../../chatGPTPersistentAttention";
import { queueAgentAttentionDismissal } from "../../chatGPTAttentionHandoff";
import {
  readRemotePrepfileJobs,
  stageRemotePrepfileImageChunk,
  startRemotePrepfile,
  type RemotePrepfileRequest,
} from "../../prepfileRemote";
import { stackedThreadToast, toastManager } from "../ui/toast";
import { chatGPTCloseStatus } from "../../chatGPTCloseStatus";
import { useOmniworkPreferences } from "../../omniwork/chatGPTUnloadPolicy";
import {
  readVerifiedT3CaffyOverview,
  T3_CAFFY_UPDATED_EVENT,
} from "../../hooks/useT3CaffyOverview";
import {
  readChatGPTIdleTransition,
  subscribeChatGPTIdleTransitions,
} from "../../chatGPTIdleTransitions";
import { handleOpenRigHumanInboxActivation } from "./openRigHumanInboxActivation";
import { resolveChatGPTSpawnParent } from "../../chatGPTSessionLineage";
import {
  applyConfirmedChatGPTSessionMetadata,
  matchRegisteredProject,
} from "../../chatGPTSessionGrouping";
import { toInternalChatGPTIds, toPublicChatGPTIds } from "../../chatGPTBootstrapIdentity";
import {
  readChatGPTBrowserSessions,
  useChatGPTBrowserSessions,
} from "../../chatGPTBrowserSessions";
import { useNewThreadHandler } from "../../hooks/useHandleNewThread";
import {
  findProjectByPath,
  inferProjectTitleFromPath,
} from "@t3tools/client-runtime/state/projects";
import { normalizeProjectPathForComparison } from "@t3tools/shared/path";
import { newProjectId, randomUUID } from "../../lib/utils";
import { useOrchestrationCommand } from "../../state/use-orchestration-command";
import { threadEnvironment } from "../../state/threads";
import { useAtomQueryRunner } from "../../state/use-atom-query-runner";
import { orchestrationEnvironment } from "../../state/orchestration";
import {
  readProjects,
  readThreadShells,
  waitForProject,
  waitForThreadShell,
} from "../../state/entities";
import { useEnvironmentProviders, usePrimaryEnvironment } from "../../state/environments";
import { projectEnvironment } from "../../state/projects";
import { agentProviderCall } from "../../state/agentProvider";
import { useEnvironmentShellHasSnapshot } from "../../state/shell";
import { useAtomCommand } from "../../state/use-atom-command";

import { reportProjectFailure } from "../../hooks/useProjectGroupUpdate";

export function DesktopAppActivationCoordinator() {
  const navigate = useNavigate();
  const primaryEnvironment = usePrimaryEnvironment();
  const providersByEnvironment = useEnvironmentProviders();
  const availableProviders = primaryEnvironment
    ? (providersByEnvironment.get(primaryEnvironment.environmentId) ?? [])
    : [];
  const {
    createSession,
    removeSession,
    setSessionCompletion,
    setSessionArchived,
    setSessionHidden,
    setSessionSnooze,
    renameSession,
    setSessionProject,
    setSessionParent,
    setSessionBinding,
    setSessionWorker,
    setSessionVerification,
    setSessionBorderColor,
    finalizeRollover,
    suggestBootstrapTitle,
    registerBootstrapMarker,
  } = useChatGPTBrowserSessions(primaryEnvironment?.environmentId ?? null);
  const closeChatGPTPreview = useAtomCommand(previewEnvironment.close, { reportFailure: false });
  const publishAgentProvider = useAtomCommand(agentProviderCall, {
    reportFailure: false,
    reportDefect: false,
  });
  const createProject = useAtomCommand(projectEnvironment.create, { reportFailure: false });
  const updateProject = useOrchestrationCommand(projectEnvironment.update, {
    label: "project unarchive",
  });
  const openThread = useNewThreadHandler();
  const createNativeThread = useOrchestrationCommand(threadEnvironment.create, {
    reportFailure: false,
  });
  const startNativeTurn = useOrchestrationCommand(threadEnvironment.startTurn, {
    reportFailure: false,
  });
  const getNativeProjection = useAtomQueryRunner(orchestrationEnvironment.v2.threadProjection, {
    reportFailure: false,
    refresh: true,
  });
  const queueRef = useRef(Promise.resolve());
  const deliveryLanesRef = useRef(new Map<string, Promise<void>>());
  const closeCleanupRef = useRef(
    new Map<string, { sessionId: string; run: () => Promise<void> }>(),
  );
  const closingSessionsRef = useRef(new Set<string>());
  const activation = window.desktopBridge?.appActivation;
  const shellHasSnapshot = useEnvironmentShellHasSnapshot(
    primaryEnvironment?.environmentId ?? null,
  );
  const idleEnvironmentId = primaryEnvironment?.environmentId;
  const externalBootstrapBusyRef = useRef(false);
  const discoverExternalBootstrap = useEffectEvent(async () => {
    const environmentId = primaryEnvironment?.environmentId;
    if (
      !environmentId ||
      externalBootstrapBusyRef.current ||
      !getChatGPTSessionPersistedStore(environmentId).persist.hasHydrated()
    )
      return;
    const pending = readExternalBootstrapRequests(environmentId).find(
      (item) => !item.failed && item.nextAttemptAt <= Date.now(),
    );
    if (!pending) return;
    externalBootstrapBusyRef.current = true;
    try {
      const current = readChatGPTBrowserSessions(environmentId);
      if (
        current.some(
          (session) =>
            session.id.toLowerCase() === pending.id ||
            session.bootstrapIdentity?.publicId?.toLowerCase() === pending.id,
        )
      ) {
        resolveExternalBootstrapRequest(environmentId, pending.id);
        return;
      }
      const search = window.desktopBridge?.searchChatGPTHistory;
      if (!search) throw new Error("Native ChatGPT history search is unavailable.");
      const matches: Array<{ url: string; conversationId: string; profileId: string }> = [];
      const profileErrors: string[] = [];
      for (const profileId of [PRIMARY_CHATGPT_PROFILE_ID, SECONDARY_CHATGPT_PROFILE_ID]) {
        try {
          const hits = await search({
            environmentId,
            profileId,
            query: pending.id,
            mode: "bootstrap",
            ...(pending.conversationUrl ? { conversationUrl: pending.conversationUrl } : {}),
          });
          for (const hit of hits) {
            if (chatGPTConversationIdFromUrl(hit.url) === hit.conversationId)
              matches.push({ ...hit, profileId });
          }
        } catch (cause) {
          // The other account may still contain the chat. Retain each failure
          // so a missing marker is distinguishable from a broken search UI.
          profileErrors.push(
            `${profileId}: ${cause instanceof Error ? cause.message : String(cause)}`,
          );
        }
      }
      if (matches.length !== 1)
        throw new Error(
          matches.length
            ? "Bootstrap ID matched multiple ChatGPT accounts."
            : `No verified Bootstrap marker on either profile${profileErrors.length ? ` (${profileErrors.join("; ")})` : " (not yet in recent/history)"}.`,
        );
      const hit = matches[0]!;
      const latest = readChatGPTBrowserSessions(environmentId);
      const existing =
        latest.find(
          (session) =>
            session.bootstrapIdentity?.conversationId === hit.conversationId &&
            chatGPTSessionProfileId(session) === hit.profileId,
        ) ??
        findExistingChatGPTConversation(
          latest.filter((session) => chatGPTSessionProfileId(session) === hit.profileId),
          hit.url,
          (sessionId) => {
            const saved = getLocalStorageItem(
              chatGPTBrowserLastUrlKey(environmentId, sessionId),
              Schema.String,
            );
            return saved;
          },
        );
      if (existing) {
        // Never reassign a browser seat already claimed by another Bootstrap ID.
        if (
          existing.bootstrapIdentity?.publicId &&
          existing.bootstrapIdentity.publicId !== pending.id
        )
          throw new Error("The matching conversation already belongs to another T3 identity.");
        registerBootstrapMarker(existing.id, {
          conversationId: hit.conversationId,
          markerId: pending.id,
          ...(pending.title ? { proposedTitle: pending.title } : {}),
        });
      } else {
        // Import the existing cloud chat without focusing, navigating a live tab or sending.
        const id = createSession(pending.title ?? "ChatGPT from phone", {
          initialConversationUrl: hit.url,
          profileId: hit.profileId,
        });
        registerBootstrapMarker(id, {
          conversationId: hit.conversationId,
          markerId: pending.id,
          ...(pending.title ? { proposedTitle: pending.title } : {}),
        });
      }
      resolveExternalBootstrapRequest(environmentId, pending.id);
    } catch (cause) {
      const message = cause instanceof Error ? cause.message : String(cause);
      const updated = retryExternalBootstrapRequest(environmentId, pending.id, message);
      console.warn(
        "[ChatGPT external Bootstrap] Discovery:",
        pending.id,
        updated?.failed ? "failed" : "retrying",
        message,
      );
      if (updated?.failed) {
        toastManager.add(
          stackedThreadToast({
            type: "error",
            title: "Could not import phone ChatGPT chat",
            description: `Bootstrap ${pending.id.slice(0, 8)}: ${updated.lastError}. No chat was attached. Check bootstrap_status for details.`,
          }),
        );
      }
    } finally {
      externalBootstrapBusyRef.current = false;
    }
  });
  useEffect(() => {
    if (!idleEnvironmentId) return;
    const timer = window.setInterval(() => {
      void discoverExternalBootstrap();
    }, 5_000);
    void discoverExternalBootstrap();
    return () => window.clearInterval(timer);
  }, [idleEnvironmentId]);

  useEffect(() => {
    // Desktop-main outbox can be populated while a guest is unloaded. Mounting
    // must be proactively requested; otherwise awaitingGuest stays true forever
    // and a one-off Caffy wake remains queued without even one send attempt.
    const read = window.desktopBridge?.readChatGPTDeliveryDiagnostics;
    if (!read || !idleEnvironmentId) return;
    let stopped = false;
    let polling = false;
    const held = new Set<string>();
    const poll = async () => {
      if (polling) return;
      polling = true;
      try {
        const snapshot = await read();
        if (stopped) return;
        const sessions = readChatGPTBrowserSessions(idleEnvironmentId);
        const desired = new Set<string>();
        for (const item of snapshot.messages) {
          if (
            (item.status !== "queued" && item.status !== "uncertain") ||
            item.reason !== "guest_unmounted"
          )
            continue;
          // The durable outbox may retain the original browser UUID even
          // after Bootstrap promotes the session to a public T3_ID. Resolve
          // the former through an exact verified idle event or, when none is
          // retained after restart, a *unique* Bootstrap conversation binding.
          // Never pick an arbitrary duplicate conversation/session.
          const direct = sessions.filter(
            (s) =>
              s.id === item.sessionId ||
              s.bootstrapIdentity?.publicId === item.sessionId ||
              (s.bootstrapIdentity?.conversationId === item.conversationId &&
                readChatGPTIdleTransition(idleEnvironmentId, s.id)?.eventId.startsWith(
                  `${item.sessionId}:${item.conversationId}:`,
                )),
          );
          const candidates = direct.length
            ? direct
            : sessions.filter((s) => s.bootstrapIdentity?.conversationId === item.conversationId);
          const session = candidates.length === 1 ? candidates[0] : null;
          if (
            !session ||
            session.hidden ||
            session.bootstrapIdentity?.conversationId !== item.conversationId
          )
            continue;
          desired.add(session.id);
          if (!held.has(session.id)) {
            requestChatGPTDeliveryMount(idleEnvironmentId, session.id);
            held.add(session.id);
          }
          // Report a mounted recipient even if the normal warm scheduler is
          // disabled. An idle partial/user-only turn is safe to *release* to
          // the guarded sender; mount alone is not permission to click Send.
          const report = window.desktopBridge?.appActivation?.reportChatGPTRecipientMounted;
          if (report) {
            const observed = await inspectBrowserSession(
              idleEnvironmentId,
              session,
              "end",
              1,
              false,
            );
            if (
              !stopped &&
              observed.activity === "idle" &&
              ["done_or_idle", "waiting_for_input", "pending_or_stalled"].includes(
                observed.status,
              ) &&
              chatGPTConversationIdFromUrl(observed.observedGuestUrl) === item.conversationId
            )
              await report({ sessionId: item.sessionId, conversationId: item.conversationId });
          }
        }
        for (const id of held)
          if (!desired.has(id)) {
            releaseChatGPTDeliveryMount(idleEnvironmentId, id);
            held.delete(id);
          }
      } catch {
        /* Renderer disconnect cannot consume the queued delivery. */
      } finally {
        polling = false;
      }
    };
    void poll();
    const timer = window.setInterval(() => void poll(), 10_000);
    return () => {
      stopped = true;
      window.clearInterval(timer);
      for (const id of held) releaseChatGPTDeliveryMount(idleEnvironmentId, id);
    };
  }, [idleEnvironmentId]);
  useEffect(() => {
    const forward = window.desktopBridge?.appActivation?.reportChatGPTIdleTransition;
    if (!forward || !idleEnvironmentId) return;
    const report = (event: Parameters<typeof forward>[0]) => {
      if (event.environmentId !== idleEnvironmentId) return;
      void forward(event).catch(() => undefined);
    };
    // Recover the latest verified edge after renderer/main restart. This is a
    // one-time local journal pass, not a poll of ChatGPT guests.
    for (const session of readChatGPTBrowserSessions(idleEnvironmentId)) {
      const event = readChatGPTIdleTransition(idleEnvironmentId, session.id);
      if (event && event.bindingRevision === (session.binding?.boundAt ?? null)) report(event);
    }
    return subscribeChatGPTIdleTransitions(report);
  }, [idleEnvironmentId]);
  const ready =
    activation !== undefined &&
    primaryEnvironment?.connection.phase === "connected" &&
    primaryEnvironment.serverConfig !== null &&
    shellHasSnapshot;

  const processRequest = useEffectEvent(
    async (request: DesktopAppActivationRequest): Promise<DesktopAppActivationResponse> => {
      if (request.type === "t3.threads") {
        const environmentId = primaryEnvironment?.environmentId;
        if (
          !environmentId ||
          primaryEnvironment?.connection.phase !== "connected" ||
          (request.environmentId && request.environmentId !== environmentId)
        ) {
          return {
            version: 1,
            requestId: request.requestId,
            ok: false,
            code: "environment-unavailable",
            message: "Requested native environment is not connected.",
          };
        }
        if (request.action === "focus") {
          return {
            version: 1,
            requestId: request.requestId,
            ok: false,
            code: "invalid-request",
            message:
              "Programmatic session focus is disabled. Select a session manually or use Ctrl+S.",
          };
        }
        if (request.action === "providers") {
          const data = {
            environmentId,
            providers: availableProviders.map((provider) => ({
              providerInstanceId: provider.instanceId,
              driver: provider.driver,
              enabled: provider.enabled,
              installed: provider.installed,
              status: provider.status,
              available: provider.availability !== "unavailable",
              usageWindows: provider.usageLimits?.windows,
              models: provider.models.map((model) => ({
                slug: model.slug,
                isDefault: model.isDefault === true,
              })),
            })),
          };
          return { version: 1, requestId: request.requestId, ok: true, data };
        }
        if (request.action === "create") {
          const fail = (
            code: "invalid-request" | "thread-open-failed" | "project-create-failed",
            message: string,
          ) => ({
            version: 1 as const,
            requestId: request.requestId,
            ok: false as const,
            code,
            message,
          });
          // No composer/draft/router access. The runtime and instance must match a ready provider.
          const expectedDriver = {
            codex: "codex",
            claude: "claudeAgent",
            opencode: "opencode",
          }[request.runtime];
          const provider = availableProviders.find(
            (candidate) => candidate.instanceId === request.providerInstanceId,
          );
          if (
            !provider ||
            provider.driver !== expectedDriver ||
            !provider.enabled ||
            !provider.installed ||
            provider.status !== "ready" ||
            provider.availability === "unavailable" ||
            request.modelSelection.instanceId !== request.providerInstanceId ||
            !provider.models.some((model) => model.slug === request.modelSelection.model)
          ) {
            return fail(
              "invalid-request",
              "Requested native provider instance/model is not ready, enabled, or an exact runtime match.",
            );
          }
          if (
            !/^[a-zA-Z]:\\/.test(request.workspaceRoot) &&
            !/^\\\\[^\\]+\\[^\\]+/.test(request.workspaceRoot) &&
            !request.workspaceRoot.startsWith("/")
          ) {
            return fail("invalid-request", "workspaceRoot must be an absolute path.");
          }
          if ((request.firstMessage === undefined) !== (request.initialMessageId === undefined)) {
            return fail(
              "invalid-request",
              "firstMessage and initialMessageId must be supplied together.",
            );
          }
          const normalizedRoot = normalizeProjectPathForComparison(request.workspaceRoot);
          const projects = readProjects().filter(
            (project) => project.environmentId === environmentId,
          );
          const matching = findProjectByPath(projects, request.workspaceRoot);
          if (request.projectId && matching?.id !== request.projectId) {
            return fail(
              "invalid-request",
              "Explicit projectId does not match exact workspaceRoot.",
            );
          }
          if (readThreadShells().some((thread) => thread.id === request.clientRequestId)) {
            return fail(
              "invalid-request",
              "Native thread operation ID already exists; reconcile by thread ID, do not retry.",
            );
          }
          let projectId = matching?.id;
          if (!projectId) {
            try {
              projectId = newProjectId();
              const created = await createProject({
                environmentId,
                input: {
                  projectId,
                  title: inferProjectTitleFromPath(request.workspaceRoot),
                  workspaceRoot: request.workspaceRoot,
                  createWorkspaceRootIfMissing: false,
                  defaultModelSelection: null,
                },
              });
              if (created._tag === "Failure") {
                const cause = squashAtomCommandFailure(created);
                throw cause instanceof Error ? cause : new Error("Project creation rejected.");
              }
              await waitForProject({ environmentId, projectId });
            } catch (error) {
              return fail(
                "project-create-failed",
                error instanceof Error ? error.message : "Project creation not confirmed.",
              );
            }
          }
          const confirmedProject = readProjects().find(
            (project) => project.environmentId === environmentId && project.id === projectId,
          );
          if (
            !confirmedProject ||
            normalizeProjectPathForComparison(confirmedProject.workspaceRoot) !== normalizedRoot
          ) {
            return fail(
              "project-create-failed",
              "Project was not persisted at the exact requested workspaceRoot.",
            );
          }
          if (
            !primaryEnvironment.serverConfig ||
            !resolveProjectProviderInstanceEnabled(
              primaryEnvironment.serverConfig.settings,
              projectId,
              request.providerInstanceId,
            )
          ) {
            return fail(
              "invalid-request",
              "Native provider instance is disabled for the exact requested project.",
            );
          }
          const threadId = ThreadId.make(request.clientRequestId);
          const createdAt = new Date().toISOString();
          try {
            const created = await createNativeThread({
              environmentId,
              input: {
                threadId,
                projectId,
                title: request.title,
                modelSelection: request.modelSelection,
                runtimeMode: request.runtimeMode,
                interactionMode: "default",
                branch: null,
                worktreePath: null,
                createdAt,
              },
            });
            if (created._tag === "Failure") {
              const cause = squashAtomCommandFailure(created);
              return fail(
                "thread-open-failed",
                cause instanceof Error ? cause.message : "Native thread creation rejected.",
              );
            }
            await waitForThreadShell({ environmentId, threadId });
          } catch (error) {
            return fail(
              "thread-open-failed",
              error instanceof Error ? error.message : "Native thread persistence indeterminate.",
            );
          }
          const thread = readThreadShells().find(
            (candidate) =>
              candidate.environmentId === environmentId &&
              candidate.id === threadId &&
              candidate.deletedAt === null,
          );
          if (
            !thread ||
            thread.projectId !== projectId ||
            thread.providerInstanceId !== request.providerInstanceId ||
            thread.modelSelection.instanceId !== request.modelSelection.instanceId ||
            thread.modelSelection.model !== request.modelSelection.model ||
            thread.runtimeMode !== request.runtimeMode
          ) {
            return fail(
              "thread-open-failed",
              "Native thread shell did not confirm exact persisted project/provider/model.",
            );
          }
          let messageId: string | undefined;
          if (request.firstMessage !== undefined && request.initialMessageId !== undefined) {
            try {
              const result = await startNativeTurn({
                environmentId,
                input: {
                  threadId,
                  message: {
                    messageId: MessageId.make(request.initialMessageId),
                    role: "user",
                    text: request.firstMessage,
                    attachments: [],
                  },
                  modelSelection: request.modelSelection,
                  runtimeMode: thread.runtimeMode,
                  interactionMode: thread.interactionMode,
                  dispatchMode: "queue",
                },
              });
              if (result._tag === "Failure") {
                const cause = squashAtomCommandFailure(result);
                return fail(
                  "thread-open-failed",
                  (cause instanceof Error ? cause.message : "Initial message rejected.") +
                    " Thread persisted; do not retry initial message.",
                );
              }
              const acknowledged = await getNativeProjection({
                environmentId,
                input: { threadId },
              });
              if (
                acknowledged._tag === "Failure" ||
                !acknowledged.value.messages.some(
                  (message) => message.id === request.initialMessageId && message.role === "user",
                )
              ) {
                return fail(
                  "thread-open-failed",
                  "Initial message commit not confirmed in native thread projection; reconcile by message ID, do not retry.",
                );
              }
              messageId = request.initialMessageId;
            } catch (error) {
              return fail(
                "thread-open-failed",
                (error instanceof Error
                  ? error.message
                  : "Initial message acceptance indeterminate.") +
                  " Thread persisted; do not retry initial message.",
              );
            }
          }
          return {
            version: 1,
            requestId: request.requestId,
            ok: true,
            data: {
              action: "create",
              environmentId,
              projectId,
              threadId,
              workspaceRoot: confirmedProject.workspaceRoot,
              runtime: request.runtime,
              providerInstanceId: thread.providerInstanceId,
              modelSelection: thread.modelSelection,
              created: true,
              ...(messageId ? { messageId, messageSent: true } : { messageSent: false }),
            },
          };
        }
        const threads = readThreadShells().filter(
          (thread) => thread.environmentId === environmentId && thread.deletedAt === null,
        );
        if (request.action !== "list") {
          if (!request.threadId || !threads.some((thread) => thread.id === request.threadId)) {
            return {
              version: 1,
              requestId: request.requestId,
              ok: false,
              code: "invalid-request",
              message: "Unknown native thread ID.",
            };
          }
          const thread = threads.find((entry) => entry.id === request.threadId)!;
          if (request.action === "read") {
            const projectionResult = await getNativeProjection({
              environmentId,
              input: { threadId: thread.id },
            });
            if (projectionResult._tag === "Failure") {
              const cause = squashAtomCommandFailure(projectionResult);
              return {
                version: 1,
                requestId: request.requestId,
                ok: false,
                code: "internal-error",
                message: cause instanceof Error ? cause.message : "Could not read native thread.",
              };
            }
            const count = Math.max(1, Math.min(20, request.count ?? 5));
            const messages = projectionResult.value.visibleTurnItems
              .slice(-count)
              .map(({ position, item }) => ({
                position,
                item,
              }));
            const runAfterOrdinal = request.runAfterOrdinal ?? 0;
            const nativeRuns = (projectionResult.value.runs ?? [])
              .filter((run) => run.ordinal > runAfterOrdinal)
              .toSorted((left, right) => left.ordinal - right.ordinal);
            const recentRuns = nativeRuns.slice(0, 50).map((run) => ({
              ordinal: run.ordinal,
              runId: run.id,
              status: run.status,
              requestedAt: DateTime.formatIso(run.requestedAt),
              startedAt: run.startedAt ? DateTime.formatIso(run.startedAt) : null,
              completedAt: run.completedAt ? DateTime.formatIso(run.completedAt) : null,
            }));
            const latestRun = projectionResult.value.runs.reduce<
              (typeof projectionResult.value.runs)[number] | null
            >(
              (latest, run) => (latest === null || run.ordinal > latest.ordinal ? run : latest),
              null,
            );
            const data = {
              environmentId,
              threadId: thread.id,
              thread: { threadId: thread.id, environmentId },
              status: thread.runtime?.status ?? "idle",
              latestRun:
                latestRun === null
                  ? null
                  : {
                      ordinal: latestRun.ordinal,
                      runId: latestRun.id,
                      status: latestRun.status,
                    },
              messageSeen:
                request.clientRequestId === undefined
                  ? false
                  : projectionResult.value.messages.some(
                      (message) =>
                        message.id === request.clientRequestId && message.role === "user",
                    ),
              recentRuns,
              nextRunCursor: recentRuns.at(-1)?.ordinal ?? runAfterOrdinal,
              hasMoreRuns: nativeRuns.length > recentRuns.length,
              messages,
            };
            if (JSON.stringify(data).length > 1_900_000) {
              return {
                version: 1,
                requestId: request.requestId,
                ok: false,
                code: "invalid-request",
                message: "Native thread read exceeds local response limit.",
              };
            }
            return { version: 1, requestId: request.requestId, ok: true, data };
          }
          if (!request.message?.trim() || !request.clientRequestId?.trim()) {
            return {
              version: 1,
              requestId: request.requestId,
              ok: false,
              code: "invalid-request",
              message: "Native send requires message and clientRequestId.",
            };
          }
          const messageId = MessageId.make(request.clientRequestId);
          const sendResult = await startNativeTurn({
            environmentId,
            input: {
              threadId: thread.id,
              message: { messageId, role: "user", text: request.message, attachments: [] },
              runtimeMode: thread.runtimeMode,
              interactionMode: thread.interactionMode,
              dispatchMode: "queue",
            },
          });
          if (sendResult._tag === "Failure") {
            const cause = squashAtomCommandFailure(sendResult);
            return {
              version: 1,
              requestId: request.requestId,
              ok: false,
              code: "internal-error",
              message: cause instanceof Error ? cause.message : "Native thread send rejected.",
            };
          }
          return {
            version: 1,
            requestId: request.requestId,
            ok: true,
            data: {
              environmentId,
              threadId: thread.id,
              messageId,
              messageSent: true,
            },
          };
        }
        const projects = new Map(
          readProjects()
            .filter((project) => project.environmentId === environmentId)
            .map((project) => [project.id, project]),
        );
        const entries = threads.map((thread) => ({
          id: thread.id,
          title: thread.title,
          projectId: thread.projectId,
          project: projects.get(thread.projectId)?.title ?? null,
          workspaceRoot: projects.get(thread.projectId)?.workspaceRoot ?? null,
          providerInstanceId: thread.providerInstanceId,
          runtime:
            availableProviders.find((provider) => provider.instanceId === thread.providerInstanceId)
              ?.driver ?? null,
          modelSelection: thread.modelSelection,
          status: thread.runtime?.status ?? "idle",
          provider: thread.providerInstanceId,
          parentThreadId: null,
        }));
        if (JSON.stringify(entries).length > 1_900_000) {
          return {
            version: 1,
            requestId: request.requestId,
            ok: false,
            code: "invalid-request",
            message: "Thread list exceeds local pipe response limit.",
          };
        }
        return {
          version: 1,
          requestId: request.requestId,
          ok: true,
          data: { environmentId, threads: entries },
        };
      }
      if (request.type === "openrig.human_inbox") {
        return handleOpenRigHumanInboxActivation(request);
      }
      if (request.type === "chatgpt.sessions") {
        if (request.action === "preferences")
          return {
            version: 1,
            requestId: request.requestId,
            ok: true,
            data: {
              action: "preferences",
              liveTaskStartKind: useOmniworkPreferences.getState().liveTaskStartKind,
            },
          };
        // These actions are owned by the durable desktop-main queue, not the renderer.
        if (
          request.action === "enqueue" ||
          request.action === "delivery_status" ||
          request.action === "delivery_list" ||
          request.action === "cancel_delivery" ||
          request.action === "idle_status" ||
          request.action === "idle_wait"
        ) {
          return {
            version: 1,
            requestId: request.requestId,
            ok: false,
            code: "invalid-request",
            message: "Delivery queue action reached renderer instead of desktop main.",
          };
        }
        const environmentId = primaryEnvironment?.environmentId;
        if (!environmentId)
          return {
            version: 1,
            requestId: request.requestId,
            ok: false,
            code: "environment-unavailable",
            message: "Connect an environment first.",
          };
        let deliveryMountSessionId: string | undefined;
        try {
          const readCloseStatus = (id: string) => {
            let audit: unknown = null;
            try {
              const raw = window.localStorage.getItem(chatGPTBrowserRemovalAuditKey(environmentId));
              if (raw) audit = JSON.parse(raw) as unknown;
            } catch {
              // Absent/corrupt audit is never proof of a completed close.
            }
            const status = chatGPTCloseStatus(id, readChatGPTBrowserSessions(environmentId), audit);
            if (status.status === "open" && closingSessionsRef.current.has(id))
              return { ...status, status: "closing" as const };
            return status;
          };
          if (
            request.action === "close_status" ||
            (request.action === "change_state" && request.state === "closed")
          ) {
            const id = request.sessionId;
            if (!id || !/^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i.test(id))
              throw new Error("Close status requires an exact T3 browser session UUID.");
            const status = readCloseStatus(id);
            if (request.action === "close_status")
              return { version: 1, requestId: request.requestId, ok: true, data: status };
            if (status.status === "closed" || status.status === "closing")
              return {
                version: 1,
                requestId: request.requestId,
                ok: true,
                data: {
                  action: "change_state",
                  state: "closed",
                  sessionId: id,
                  alreadyInState: true,
                  closed: status.status === "closed",
                  closeAccepted: true,
                  status: status.status,
                  scope: "local-t3-session",
                  persisted: status.persisted,
                  acknowledged: true,
                },
              };
          }
          const sessionSnapshot = readChatGPTBrowserSessions(environmentId);
          if (request.action === "task_agent_status" || request.action === "task_agent_action") {
            // TaskBoard's create-time Prepfile uses no carrier ChatGPT guest.
            // The renderer already owns the durable preparation and handoff journal.
            if (
              request.action === "task_agent_action" &&
              !request.sessionId &&
              request.taskCommand === "prepfile_create"
            ) {
              const board = request.taskBoardPath?.trim();
              const taskId = request.taskId?.trim();
              const raw = request.taskOptionsJson ?? "";
              if (
                !board ||
                !/^(?:[a-z]:\\|\\\\)/i.test(board) ||
                !/^[A-Za-z][A-Za-z0-9]*-[0-9]{4,}$/.test(taskId ?? "") ||
                raw.length > 30_000
              )
                throw new Error("New prepfile requires an exact existing TaskBoard task.");
              const parsed: unknown = JSON.parse(raw);
              if (!parsed || typeof parsed !== "object" || Array.isArray(parsed))
                throw new Error("Prepfile options must be an object.");
              const data = parsed as Record<string, unknown>;
              const reference = data.taskRef as { board?: string; id?: string } | undefined;
              const sameBoard = (a: string, b: string) =>
                a.replaceAll("/", "\\").replace(/\\+$/g, "").toLowerCase() ===
                b.replaceAll("/", "\\").replace(/\\+$/g, "").toLowerCase();
              if (
                typeof data.id !== "string" ||
                !/^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i.test(data.id) ||
                typeof data.request !== "string" ||
                !data.request.trim() ||
                data.request.length > 30_000 ||
                !["light", "medium", "heavy"].includes(String(data.depth)) ||
                !["chatgpt", "luna", "haiku"].includes(String(data.generator)) ||
                !reference ||
                reference.id !== taskId ||
                !reference.board ||
                !sameBoard(reference.board, board) ||
                data.autoHandoff !== true ||
                typeof data.projectName !== "string" ||
                !data.projectName.trim() ||
                !data.implementationModel
              )
                throw new Error("New prepfile scope or model handoff is invalid.");
              const job = startRemotePrepfile({
                id: data.id,
                request: data.request,
                depth: data.depth as RemotePrepfileRequest["depth"],
                generator: data.generator as RemotePrepfileRequest["generator"],
                projectId: null,
                projectName: data.projectName,
                autoHandoff: true,
                createTaskboardTask: false,
                taskRef: { board, id: taskId! },
                ...(data.generatorModel
                  ? {
                      generatorModel: data.generatorModel as NonNullable<
                        RemotePrepfileRequest["generatorModel"]
                      >,
                    }
                  : {}),
                implementationModel: data.implementationModel as NonNullable<
                  RemotePrepfileRequest["implementationModel"]
                >,
              });
              return {
                version: 1,
                requestId: request.requestId,
                ok: true,
                data: { state: job.state, jobId: job.id, taskRef: job.taskRef },
              };
            }
            const browserSession = sessionSnapshot.find((row) => row.id === request.sessionId);
            const taskBoard = request.taskBoardPath?.trim();
            const taskId = request.taskId?.trim();
            if (
              !browserSession ||
              !taskBoard ||
              !taskId ||
              !/^[A-Za-z][A-Za-z0-9]*-[0-9]{4,}$/.test(taskId)
            )
              throw new Error("Exact linked task/session unavailable; no guest was created.");
            const linked = browserSession.binding?.taskRef;
            const sameBoard = (a: string, b: string) =>
              a.replaceAll("/", "\\").toLowerCase().replace(/\\+$/g, "") ===
              b.replaceAll("/", "\\").toLowerCase().replace(/\\+$/g, "");
            if (linked && (linked.id !== taskId || !sameBoard(linked.board, taskBoard)))
              throw new Error("That session is bound to another TaskBoard task.");
            const sid = browserSession.id;
            const publicId = publicChatGPTSessionId(browserSession);
            const ownAttention = (row: { sessionId: string }) =>
              row.sessionId === sid || row.sessionId === publicId;
            if (request.action === "task_agent_status") {
              const control = window.desktopBridge?.caffyControl as
                | ((value: { action: string; sessionId: string }) => Promise<unknown>)
                | undefined;
              return {
                version: 1,
                requestId: request.requestId,
                ok: true,
                data: {
                  sessionId: sid,
                  title: browserSession.title,
                  activity: readChatGPTProviderActivity(environmentId, sid),
                  caffy: control
                    ? await control({ action: "status", sessionId: sid }).catch(() => null)
                    : null,
                  attentions: loadAgentAttention().filter(ownAttention),
                  prepfileJobs: readRemotePrepfileJobs().filter(
                    (job) => job.taskRef?.id === taskId && sameBoard(job.taskRef.board, taskBoard),
                  ),
                },
              };
            }
            const command = request.taskCommand;
            const raw = request.taskOptionsJson ?? "{}";
            if (raw.length > 30_000) throw new Error("Task control options exceed limit.");
            const options: unknown = JSON.parse(raw);
            if (!options || typeof options !== "object" || Array.isArray(options))
              throw new Error("Task control options must be an object.");
            const o = options as Record<string, unknown>;
            if (command === "prepfile_create") {
              const requestText = o.request;
              const depth = o.depth;
              const generator = o.generator;
              const operationId = o.id;
              if (
                typeof operationId !== "string" ||
                !/^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i.test(operationId) ||
                typeof requestText !== "string" ||
                !requestText.trim() ||
                requestText.length > 30_000 ||
                !["light", "medium", "heavy"].includes(String(depth)) ||
                !["chatgpt", "luna", "haiku"].includes(String(generator))
              )
                throw new Error("Prepfile ID, request, depth or generator invalid.");
              const job = startRemotePrepfile({
                id: operationId,
                request: requestText,
                depth: depth as RemotePrepfileRequest["depth"],
                generator: generator as RemotePrepfileRequest["generator"],
                projectId: null,
                autoHandoff: false,
                createTaskboardTask: false,
                taskRef: { board: taskBoard, id: taskId },
              });
              return {
                version: 1,
                requestId: request.requestId,
                ok: true,
                data: { state: job.state, jobId: job.id, taskRef: job.taskRef },
              };
            }
            if (
              !["attention_open", "attention_snooze", "attention_dismiss"].includes(command ?? "")
            )
              throw new Error("Unsupported T3 agent control; nothing sent.");
            const attentionId = o.requestId;
            if (typeof attentionId !== "string") throw new Error("Attention request ID required.");
            const attention = readAgentAttention(attentionId);
            if (!attention || !ownAttention(attention))
              throw new Error("Attention request is not linked to this exact session.");
            if (command === "attention_open") {
              if (
                attention.status === "dismissed" ||
                attention.status === "waiting" ||
                (attention.status === "snoozed" && attention.nextAt > Date.now())
              )
                throw new Error("Attention request is not yet actionable.");
              if (attention.status !== "opened") changeAttention(attention.id, "opened");
              rearmPersistentSessionAttention(
                environmentId,
                browserSession,
                readChatGPTProviderActivity(environmentId, browserSession.id),
              );
            } else if (command === "attention_snooze") {
              const nextAt = Number.isSafeInteger(o.until)
                ? Number(o.until)
                : Number.isSafeInteger(o.minutes)
                  ? Date.now() + Number(o.minutes) * 60_000
                  : 0;
              if (
                nextAt <= Date.now() ||
                nextAt > Date.now() + 30 * 86_400_000 ||
                attention.status === "dismissed" ||
                attention.status === "opened"
              )
                throw new Error("Attention snooze time is invalid or request already resolved.");
              changeAttention(attention.id, "snoozed", nextAt);
            } else if (attention.status !== "dismissed") {
              if (!(await queueAgentAttentionDismissal(environmentId, attention)))
                throw new Error(
                  "Could not queue durable agent notification; request remains active.",
                );
              changeAttention(attention.id, "dismissed");
              if (attention.source === "manual")
                rearmPersistentSessionAttention(
                  environmentId,
                  browserSession,
                  readChatGPTProviderActivity(environmentId, browserSession.id),
                );
            }
            return {
              version: 1,
              requestId: request.requestId,
              ok: true,
              data: { state: "Delivered", applied: command, requestId: attention.id },
            };
          }
          let resolvedSessionId = request.sessionId;
          let exactConversationId = request.expectedConversationId;
          if (
            request.action === "open" ||
            request.action === "read" ||
            request.action === "send" ||
            request.action === "reconcile_send" ||
            request.action === "experimental_evaluate" ||
            request.action === "experimental_native_image_select"
          ) {
            if (!getChatGPTSessionPersistedStore(environmentId).persist.hasHydrated())
              throw new Error("ChatGPT session registry is not hydrated; no message sent.");
          }
          if (request.action === "focus") {
            return {
              version: 1,
              requestId: request.requestId,
              ok: false,
              code: "invalid-request",
              message:
                "Programmatic session focus is disabled. Select a session manually or use Ctrl+S.",
            };
          }
          if (request.action === "bootstrap_status") {
            const id = request.sessionId?.toLowerCase();
            if (!id) throw new Error("Bootstrap status requires a session UUID.");
            const owner = sessionSnapshot.find(
              (session) =>
                session.id.toLowerCase() === id ||
                session.bootstrapIdentity?.publicId?.toLowerCase() === id,
            );
            const pending = readExternalBootstrapRequests(environmentId).find(
              (entry) => entry.id === id,
            );
            return {
              version: 1,
              requestId: request.requestId,
              ok: true,
              data: {
                action: "bootstrap_status",
                sessionId: id,
                status: owner
                  ? "attached"
                  : pending?.failed
                    ? "failed"
                    : pending
                      ? "pending"
                      : "not_found",
                ...(owner
                  ? {
                      conversationId: owner.bootstrapIdentity?.conversationId ?? null,
                      registered: owner.bootstrapIdentity?.state === "registered",
                    }
                  : {}),
                ...(pending
                  ? {
                      attempts: pending.attempts,
                      nextAttemptAt: pending.nextAttemptAt,
                      lastError: pending.lastError ?? null,
                      conversationUrl: pending.conversationUrl ?? null,
                    }
                  : {}),
              },
            };
          }
          if (request.action === "bootstrap_discover") {
            const id = request.sessionId?.toLowerCase();
            if (!id) throw new Error("External Bootstrap requires a session UUID.");
            const owner = sessionSnapshot.find(
              (session) =>
                session.id.toLowerCase() === id ||
                session.bootstrapIdentity?.publicId?.toLowerCase() === id,
            );
            const alreadyPresent = !!owner;
            if (
              owner &&
              request.conversationUrl &&
              owner.bootstrapIdentity?.conversationId &&
              request.conversationUrl !==
                `https://chatgpt.com/c/${owner.bootstrapIdentity.conversationId}`
            )
              throw new Error("This Bootstrap ID is registered to a different conversation.");
            if (!alreadyPresent)
              enqueueExternalBootstrapRequest(
                environmentId,
                id,
                request.proposedTitle,
                request.conversationUrl,
              );
            return {
              version: 1,
              requestId: request.requestId,
              ok: true,
              data: {
                action: "bootstrap_discover",
                sessionId: id,
                queued: !alreadyPresent,
                alreadyPresent,
                registered: owner?.bootstrapIdentity?.state === "registered",
              },
            };
          }
          if (request.action === "bootstrap_title") {
            const id = request.sessionId;
            const title = request.proposedTitle;
            if (!id || !title)
              throw new Error("Bootstrap title requires exact session ID and title.");
            // Cosmetic metadata only; no guest access, send, spawn, or identity mutation.
            // An agent-provided ID has no authority to retitle a manual or user-renamed tab.
            const target = sessionSnapshot.find((session) => session.id === id);
            const normalized = title.trim().replace(/\s+/gu, " ");
            const accepted =
              !!target?.spawnRequestId &&
              target.bootstrapIdentity?.publicId === id &&
              target.titleSource !== "user" &&
              (target.titleSource !== "bootstrap" || target.title === normalized) &&
              normalized.length >= 3 &&
              normalized.length <= 80 &&
              !/[\[\]\x00-\x1f\x7f]/u.test(normalized);
            if (accepted) suggestBootstrapTitle(id, normalized);
            return {
              version: 1,
              requestId: request.requestId,
              ok: true,
              data: { action: "bootstrap_title", sessionId: id, applied: accepted },
            };
          }
          if (request.action === "request_attention") {
            const attentionId = request.attentionId;
            // Native T3 threads may request one-off attention too (no marker armed).
            const nativeKey = request.sessionId
              ? resolveNativeAttentionKey(request.sessionId)
              : undefined;
            const id = nativeKey ?? request.sessionId;
            if (
              !id ||
              !attentionId ||
              !request.message ||
              (!nativeKey &&
                !sessionSnapshot.some((s) => s.id === id || s.bootstrapIdentity?.publicId === id))
            )
              throw new Error(
                "Attention requires an existing exact T3 session, request ID and message.",
              );
            const existing = readAgentAttention(attentionId);
            const entry = requestAgentAttention(
              attentionId,
              id,
              request.message,
              "agent",
              request.spokenMessage,
            );
            if (!existing && environmentId) {
              const owner = sessionSnapshot.find(
                (session) => session.id === id || session.bootstrapIdentity?.publicId === id,
              );
              if (owner) {
                const activity = readChatGPTProviderActivity(environmentId, owner.id);
                updateChatGPTReturnMarker(environmentId, owner.id, () =>
                  activity === "working" ? "working" : "armed",
                );
              }
            }
            return {
              version: 1,
              requestId: request.requestId,
              ok: true,
              data: { action: "request_attention", attentionId: entry.id, status: entry.status },
            };
          }
          if (request.action === "attention_status") {
            if (!request.attentionId) throw new Error("Attention request ID required.");
            const entry = readAgentAttention(request.attentionId);
            return {
              version: 1,
              requestId: request.requestId,
              ok: true,
              data: { action: "attention_status", found: !!entry, ...(entry ?? {}) },
            };
          }
          if (request.action === "open") {
            if (!request.sessionId) throw new Error("Explicit conversation ID required.");
            const address = resolveExplicitChatGPTConversationAddress(
              request.sessionId,
              sessionSnapshot,
              (id) => {
                const preview = readThreadPreviewState(chatGPTBrowserThreadRef(environmentId, id));
                const current = preview.snapshot?.navStatus;
                const saved = getLocalStorageItem(
                  chatGPTBrowserLastUrlKey(environmentId, id),
                  Schema.String,
                );
                return current?._tag === "Success" && chatGPTConversationIdFromUrl(current.url)
                  ? current.url
                  : saved;
              },
            );
            if (address.create) {
              flushSync(() => {
                resolvedSessionId = createSession(
                  `Conversation ${address.conversationId.slice(0, 8)}`,
                  { initialConversationUrl: `https://chatgpt.com/c/${address.conversationId}` },
                );
              });
            } else {
              resolvedSessionId = address.sessionId;
            }
            return {
              version: 1,
              requestId: request.requestId,
              ok: true,
              data: {
                action: "open",
                sessionId: resolvedSessionId,
                conversationId: address.conversationId,
                created: address.create,
              },
            };
          }
          if (
            request.action === "read" ||
            request.action === "send" ||
            request.action === "reconcile_send" ||
            request.action === "experimental_evaluate" ||
            request.action === "experimental_native_image_select"
          ) {
            // Fresh backend-spawned ChatGPT guests do not have a conversation
            // UUID until the first turn. The renderer checks persisted origin,
            // exact guest ownership and homepage before permitting experiments.
            if (!request.sessionId) throw new Error("Existing T3 browser session ID required.");
            const address = resolveExistingChatGPTSessionAddress(
              request.sessionId,
              sessionSnapshot,
              request.expectedConversationId,
            );
            // Direct T3 session sends often omit expectedConversationId. For an
            // existing unloaded session, recover its exact persisted conversation
            // reference before requesting a targeted mount. Sending still waits
            // for an independently observed matching guest URL below.
            const savedConversation = chatGPTConversationIdFromUrl(
              getLocalStorageItem(
                chatGPTBrowserLastUrlKey(environmentId, address.sessionId),
                Schema.String,
              ),
            );
            exactConversationId =
              address.conversationId ??
              (request.action === "send" ||
              request.action === "reconcile_send" ||
              (request.action === "read" && request.wakeForSend === true)
                ? (savedConversation ?? undefined)
                : undefined);
            // Saved URLs are hints, never permission to create or retarget a
            // message. The loaded guest's identity is verified before delivery.
            resolvedSessionId = address.sessionId;
            // The direct T3 CLI first performs a guarded READ before SEND.
            // That read must wake its exact unloaded recipient as well; otherwise
            // the CLI rejects before the queued/durable send can begin.
            const deliveryNeedsGuest =
              request.action === "send" ||
              request.action === "reconcile_send" ||
              (request.action === "read" &&
                (!!exactConversationId || request.wakeForSend === true));
            if (deliveryNeedsGuest && resolvedSessionId) {
              if (!exactConversationId)
                throw new Error(
                  "Cannot wake and send: target has no exact saved ChatGPT conversation. No message sent.",
                );
              // Targeted wake, including sessions deferred by startup policy.
              // A rejected attempt stays queued in the desktop delivery journal.
              requestChatGPTDeliveryMount(environmentId, resolvedSessionId);
              deliveryMountSessionId = resolvedSessionId;
            }
            if (deliveryNeedsGuest && resolvedSessionId && exactConversationId) {
              // Confirm the physical guest URL; the send service checks composer
              // availability and repeats the exact-recipient guard before typing.
              const deadline = Date.now() + 55_000;
              let ready = false;
              while (Date.now() < deadline) {
                const entry = readChatGPTBrowserSessions(environmentId).find(
                  (candidate) => candidate.id === resolvedSessionId,
                );
                if (!entry) {
                  if (!getChatGPTSessionPersistedStore(environmentId).persist.hasHydrated())
                    throw new Error("ChatGPT session registry is not hydrated; no message sent.");
                  throw new Error(
                    "T3 browser session is missing; original recipient retained, no message sent.",
                  );
                }
                const status = await inspectBrowserSession(
                  environmentId,
                  entry.hidden ? { ...entry, hidden: false } : entry,
                  "end",
                  1,
                  true,
                );
                if (status.recoveryProblem)
                  throw new Error("ChatGPT page is unavailable before typing; no message sent.");
                const observed = chatGPTConversationIdFromUrl(status.observedGuestUrl);
                if (observed === exactConversationId) {
                  ready = true;
                  break;
                }
                const saved = chatGPTConversationIdFromUrl(
                  getLocalStorageItem(
                    chatGPTBrowserLastUrlKey(environmentId, resolvedSessionId),
                    Schema.String,
                  ),
                );
                if (observed && saved === observed && observed !== exactConversationId) {
                  // A reboot replaced the conversation in this slot. The desktop
                  // outbox parses this guard-mismatch text to retarget the message.
                  console.info(`[t3-delivery] ${request.requestId} original conversation replaced`);
                  throw new Error(
                    `ChatGPT conversation guard mismatch: expected ${exactConversationId}, observed ${observed}; no message sent.`,
                  );
                }
                await new Promise<void>((resolve) => setTimeout(resolve, 500));
              }
              if (!ready)
                throw new Error(
                  "ChatGPT conversation not yet mounted with verified messages; original session retained, no message sent.",
                );
            }
            if (
              request.action === "send" &&
              request.sendExpiresAt &&
              Date.now() >= request.sendExpiresAt
            )
              throw new Error(
                "Queued delivery expired during renderer preflight; no message sent.",
              );
          }
          if (request.action === "rollover_finalize") {
            const priorId = request.sessionId;
            const successorId = request.successorSessionId;
            const priorConversationId = request.priorConversationId;
            const successorConversationId = request.successorConversationId;
            if (
              !priorId ||
              !successorId ||
              !priorConversationId ||
              !successorConversationId ||
              priorId === successorId
            )
              throw new Error(
                "Exact distinct predecessor/successor browser and conversation IDs required.",
              );
            const original = sessionSnapshot.find((s) => s.id === priorId);
            const successor = sessionSnapshot.find((s) => s.id === successorId);
            if (!original || !successor || successor.hidden)
              throw new Error("Rollover session missing or successor hidden.");
            const oldUrl = `https://chatgpt.com/c/${priorConversationId}`;
            const alreadyArchived =
              original.hidden &&
              !!original.archive &&
              !original.archive.restoredAt &&
              original.archive.conversationUrl === oldUrl;
            const degraded = request.recoveryMode === true;
            if (degraded && (request.managerDecision !== true || !request.reason?.trim()))
              throw new Error("Error-state rollover requires a manager decision and audit reason.");
            // A failed ChatGPT guest should not veto a deliberate manager handover.
            // Preserve it without loading, sending, or claiming its draft is empty.
            if (degraded && !alreadyArchived) {
              const cachedOldUrl = getLocalStorageItem(
                chatGPTBrowserLastUrlKey(environmentId, priorId),
                Schema.String,
              );
              if (chatGPTConversationIdFromUrl(cachedOldUrl) !== priorConversationId)
                throw new Error("Unreachable predecessor lacks its exact saved conversation URL.");
              const oldState = await inspectBrowserSession(environmentId, original);
              if (oldState.activity === "working" || oldState.status === "working")
                throw new Error("Cannot recover while predecessor is generating.");
            }
            if (!alreadyArchived && !degraded) {
              // A successful OpenRig primary CAS does not prove a draft can be
              // discarded. Require an exact read and a private empty-draft backup.
              const checked = (await runChatGPTSessionControl({
                environmentId,
                sessions: sessionSnapshot,
                action: "read",
                sessionId: priorId,
                expectedConversationId: priorConversationId,
                count: 1,
              })) as { conversationGuardValidated?: boolean; verifiedConversationId?: string };
              if (
                !checked.conversationGuardValidated ||
                checked.verifiedConversationId !== priorConversationId
              )
                throw new Error("Predecessor conversation guard not verified.");
              const observed = await inspectBrowserSession(environmentId, original);
              if (
                observed.status !== "done_or_idle" ||
                observed.activity !== "idle" ||
                observed.lastRole !== "assistant" ||
                chatGPTConversationIdFromUrl(observed.observedGuestUrl) !== priorConversationId
              )
                throw new Error("Predecessor is not a verified idle completed assistant turn.");
              const draft = (await runChatGPTSessionControl({
                environmentId,
                sessions: sessionSnapshot,
                action: "snapshot",
                sessionId: priorId,
              })) as { status?: string; uncertainSendPresent?: boolean };
              if (draft.status !== "backed_up_empty" || draft.uncertainSendPresent === true)
                throw new Error(
                  "Predecessor draft/UNKNOWN send was not proved empty and backed up.",
                );
            }
            // Successor is independently bound to the canonical /c/<uuid>,
            // not merely a convenient title or current selected T3 tab.
            const checkedSuccessor = (await runChatGPTSessionControl({
              environmentId,
              sessions: sessionSnapshot,
              action: "read",
              sessionId: successorId,
              expectedConversationId: successorConversationId,
              count: 1,
            })) as { conversationGuardValidated?: boolean; verifiedConversationId?: string };
            if (
              !checkedSuccessor.conversationGuardValidated ||
              checkedSuccessor.verifiedConversationId !== successorConversationId
            )
              throw new Error("Successor conversation guard not verified.");
            if (
              JSON.stringify(readChatGPTBrowserSessions(environmentId)) !==
              JSON.stringify(sessionSnapshot)
            )
              throw new Error("T3 hierarchy changed during rollover preflight; no mutation.");
            const plan = {
              priorId,
              successorId,
              priorConversationId,
              successorConversationId,
              priorConversationUrl: oldUrl,
              archivedAt: alreadyArchived ? original.archive!.archivedAt : new Date().toISOString(),
            };
            // One local-storage update changes all direct children, successor's
            // parent/project and the predecessor archive. Grandchildren retain
            // their parents. A repeated call cannot create a new manager.
            flushSync(() => finalizeRollover(plan));
            const saved = readChatGPTBrowserSessions(environmentId);
            const savedOld = saved.find((s) => s.id === priorId);
            const savedNew = saved.find((s) => s.id === successorId);
            if (
              !savedOld?.hidden ||
              savedOld.archive?.conversationUrl !== oldUrl ||
              savedNew?.parentSessionId !== (original.parentSessionId ?? null) ||
              savedNew.project !== (original.project ?? successor.project) ||
              saved.some((s) => s.parentSessionId === priorId)
            )
              throw new Error("Rollover hierarchy persistence is unconfirmed.");
            // Use the existing archive release semantics, not permanent close.
            const threadRef = chatGPTBrowserThreadRef(environmentId, priorId);
            const previews = degraded
              ? []
              : Object.values(readThreadPreviewState(threadRef).sessions);
            for (const preview of previews) {
              beginPreviewSessionClose(threadRef, preview.tabId);
              let result;
              try {
                result = await closeChatGPTPreview({
                  environmentId,
                  input: { threadId: threadRef.threadId, tabId: preview.tabId },
                });
              } catch (error) {
                cancelPreviewSessionClose(threadRef, preview, preview.tabId);
                throw error;
              }
              if (result._tag === "Failure") {
                cancelPreviewSessionClose(threadRef, preview, preview.tabId);
                throw new Error("Archived predecessor preview could not be released.");
              }
            }
            if (!degraded) clearThreadPreviewState(threadRef);
            return {
              version: 1,
              requestId: request.requestId,
              ok: true,
              data: {
                action: "rollover_finalize",
                persisted: true,
                acknowledged: true,
                priorSessionId: priorId,
                successorSessionId: successorId,
                inheritedParentSessionId: savedNew.parentSessionId ?? null,
                inheritedProject: savedNew.project ?? null,
                transferredChildren: sessionSnapshot.filter(
                  (s) => s.parentSessionId === priorId && s.id !== successorId,
                ).length,
                predecessorArchived: true,
                guestReleased: !degraded,
                draftSafety: degraded ? "unverified_guest_retained" : "backed_up_empty",
              },
            };
          }
          console.info(`[t3-delivery-trace] ${request.requestId} ${request.action} control-start`);
          const data = await runChatGPTSessionControl({
            environmentId,
            sessions: readChatGPTBrowserSessions(environmentId),
            action: request.action,
            which: request.which,
            includeHidden: request.includeHidden,
            state: request.state,
            sessionId: resolvedSessionId,
            marker: request.marker,
            expression: request.expression,
            allowComposerDraft: request.allowComposerDraft,
            postSubmitImageRequestId: request.postSubmitImageRequestId,
            nativeImageRequestId: request.nativeImageRequestId,
            nativeImageFileName: request.nativeImageFileName,
            from: request.from,
            count: request.count,
            maxMessageChars: request.maxMessageChars,
            message: request.message,
            previousDeliveredMessage: request.previousDeliveredMessage,
            sendExpiresAt: request.sendExpiresAt,
            allowPossibleDuplicate: request.allowPossibleDuplicate,
            senderSessionId: request.senderSessionId,
            expectedConversationId: request.expectedConversationId,
            force: request.force,
          });
          console.info(`[t3-delivery-trace] ${request.requestId} ${request.action} control-end`);
          if (request.action === "change_state") {
            const confirmation = data as {
              action: "change_state";
              state: "hidden" | "unhidden" | "closed";
              sessionId: string;
              alreadyInState: boolean;
              conversationUrl?: string;
            };
            const current = readChatGPTBrowserSessions(environmentId).find(
              (session) => session.id === confirmation.sessionId,
            );
            const originally = sessionSnapshot.find(
              (session) => session.id === confirmation.sessionId,
            );
            if (
              !current ||
              !originally ||
              current.hidden !== originally.hidden ||
              JSON.stringify(current.archive) !== JSON.stringify(originally.archive)
            )
              throw new Error("Target session changed during state inspection; retry.");
            if (!confirmation.alreadyInState) {
              if (confirmation.state === "closed") {
                // The closing guest may host the caller. Acknowledge an accepted
                // close before unmounting it, then expose durable close_status.
                const id = confirmation.sessionId;
                closingSessionsRef.current.add(id);
                closeCleanupRef.current.set(request.requestId, {
                  sessionId: id,
                  run: async () => {
                    try {
                      const threadRef = chatGPTBrowserThreadRef(environmentId, id);
                      const snapshots = Object.values(readThreadPreviewState(threadRef).sessions);
                      for (const snapshot of snapshots) {
                        beginPreviewSessionClose(threadRef, snapshot.tabId);
                        let result;
                        try {
                          result = await closeChatGPTPreview({
                            environmentId,
                            input: { threadId: threadRef.threadId, tabId: snapshot.tabId },
                          });
                        } catch (error) {
                          cancelPreviewSessionClose(threadRef, snapshot, snapshot.tabId);
                          throw error;
                        }
                        if (result._tag === "Failure") {
                          cancelPreviewSessionClose(threadRef, snapshot, snapshot.tabId);
                          const cause = squashAtomCommandFailure(result);
                          throw cause instanceof Error
                            ? cause
                            : new Error("Unable to close exact ChatGPT preview.");
                        }
                      }
                      clearThreadPreviewState(threadRef);
                      flushSync(() => removeSession(id, "desktop-IPC-request"));
                      removeLocalStorageItem(chatGPTBrowserLastUrlKey(environmentId, id));
                      removeLocalStorageItem(chatGPTBrowserLastWorkingKey(environmentId, id));
                      if (readCloseStatus(id).status !== "closed")
                        throw new Error("Close was not confirmed by persisted removal audit.");
                    } finally {
                      closingSessionsRef.current.delete(id);
                    }
                  },
                });
                return {
                  version: 1,
                  requestId: request.requestId,
                  ok: true,
                  data: {
                    action: "change_state",
                    state: "closed",
                    sessionId: id,
                    alreadyInState: false,
                    closeAccepted: true,
                    closed: false,
                    status: "closing",
                    persisted: false,
                    acknowledged: true,
                  },
                };
              } else {
                if (confirmation.conversationUrl) {
                  setLocalStorageItem(
                    chatGPTBrowserLastUrlKey(environmentId, confirmation.sessionId),
                    confirmation.conversationUrl,
                    Schema.String,
                  );
                }
                flushSync(() =>
                  setSessionHidden(confirmation.sessionId, confirmation.state === "hidden"),
                );
              }
            }
            const saved = readChatGPTBrowserSessions(environmentId).find(
              (session) => session.id === confirmation.sessionId,
            );
            if (
              confirmation.state === "closed"
                ? saved !== undefined
                : !saved || (saved.hidden === true) !== (confirmation.state === "hidden")
            )
              throw new Error("Session state change was not durably persisted.");
            return {
              version: 1,
              requestId: request.requestId,
              ok: true,
              data: {
                action: "change_state",
                state: confirmation.state,
                sessionId: confirmation.sessionId,
                alreadyInState: confirmation.alreadyInState,
                persisted: true,
                acknowledged: true,
                ...(confirmation.state === "closed"
                  ? { closed: true, scope: "local-t3-session" }
                  : {}),
              },
            };
          }
          if (request.action === "archive" || request.action === "restore") {
            const confirmation = data as {
              sessionId: string;
              archive: {
                archivedAt: string;
                conversationUrl: string;
                basis: "completion" | "manager_decision";
                reason?: string;
                restoredAt?: string;
              };
              alreadyArchived?: boolean;
              alreadyRestored?: boolean;
            };
            const current = readChatGPTBrowserSessions(environmentId).find(
              (session) => session.id === confirmation.sessionId,
            );
            if (!current) throw new Error("Session vanished before persistence.");
            const lastUrlKey = chatGPTBrowserLastUrlKey(environmentId, confirmation.sessionId);
            if (request.action === "restore") {
              // Restore the exact archived conversation, never a new ChatGPT tab.
              setLocalStorageItem(lastUrlKey, confirmation.archive.conversationUrl, Schema.String);
              if (current.hidden) setSessionHidden(confirmation.sessionId, false);
              const saved = readChatGPTBrowserSessions(environmentId).find(
                (session) => session.id === confirmation.sessionId,
              );
              if (
                saved?.hidden ||
                saved?.id !== confirmation.sessionId ||
                saved?.archive?.conversationUrl !== confirmation.archive.conversationUrl ||
                getLocalStorageItem(lastUrlKey, Schema.String) !==
                  confirmation.archive.conversationUrl
              )
                throw new Error("Session restoration was not durably persisted.");
              return {
                version: 1,
                requestId: request.requestId,
                ok: true,
                data: {
                  action: "restore",
                  sessionId: confirmation.sessionId,
                  conversationUrl: confirmation.archive.conversationUrl,
                  restored: true,
                  alreadyRestored: confirmation.alreadyRestored === true,
                  persisted: true,
                  acknowledged: true,
                  reattachment: "on-render",
                },
              };
            }
            if (!confirmation.alreadyArchived) {
              // A worker can be spawned or resumed while inspections await the
              // renderer. Refuse a stale decision rather than archive its parent.
              const signature = (items: typeof sessionSnapshot) =>
                JSON.stringify(
                  items.map((entry) => ({
                    id: entry.id,
                    parentSessionId: entry.parentSessionId,
                    hidden: entry.hidden,
                    archive: entry.archive,
                    completion: entry.completion,
                  })),
                );
              if (
                signature(sessionSnapshot) !== signature(readChatGPTBrowserSessions(environmentId))
              )
                throw new Error(
                  "Session or descendant state changed during archive inspection; retry.",
                );
            }
            // Persist the archive first so unmounting the runtime prevents any
            // reopen race while its guests are being closed. Retry closes on an
            // idempotent archive call, even after an interrupted earlier attempt.
            setLocalStorageItem(lastUrlKey, confirmation.archive.conversationUrl, Schema.String);
            // Unmount the runtime before releasing the preview. Otherwise its
            // open-on-idle effect could race with our close and leak a new guest.
            if (!confirmation.alreadyArchived)
              flushSync(() => setSessionArchived(confirmation.sessionId, confirmation.archive));
            const saved = readChatGPTBrowserSessions(environmentId).find(
              (session) => session.id === confirmation.sessionId,
            );
            if (
              !saved?.hidden ||
              saved?.archive?.restoredAt ||
              saved?.archive?.conversationUrl !== confirmation.archive.conversationUrl ||
              getLocalStorageItem(lastUrlKey, Schema.String) !==
                confirmation.archive.conversationUrl
            )
              throw new Error("Session archive was not durably persisted.");
            const threadRef = chatGPTBrowserThreadRef(environmentId, confirmation.sessionId);
            const snapshots = Object.values(readThreadPreviewState(threadRef).sessions);
            for (const snapshot of snapshots) {
              beginPreviewSessionClose(threadRef, snapshot.tabId);
              let result;
              try {
                result = await closeChatGPTPreview({
                  environmentId,
                  input: { threadId: threadRef.threadId, tabId: snapshot.tabId },
                });
              } catch (error) {
                cancelPreviewSessionClose(threadRef, snapshot, snapshot.tabId);
                throw error;
              }
              if (result._tag === "Failure") {
                cancelPreviewSessionClose(threadRef, snapshot, snapshot.tabId);
                const cause = squashAtomCommandFailure(result);
                throw cause instanceof Error
                  ? cause
                  : new Error("Could not release archived webview.");
              }
            }
            clearThreadPreviewState(threadRef);
            return {
              version: 1,
              requestId: request.requestId,
              ok: true,
              data: {
                action: "archive",
                sessionId: confirmation.sessionId,
                conversationUrl: confirmation.archive.conversationUrl,
                archive: saved.archive,
                archived: true,
                alreadyArchived: confirmation.alreadyArchived === true,
                guestReleased: true,
                persisted: true,
                acknowledged: true,
              },
            };
          }
          if (request.action === "complete") {
            const confirmation = data as {
              sessionId: string;
              completion: { declaredAt: string; observedTurns: number; observedUrl: string };
            };
            setSessionCompletion(confirmation.sessionId, confirmation.completion);
            const saved = readChatGPTBrowserSessions(environmentId).find(
              (session) => session.id === confirmation.sessionId,
            )?.completion;
            if (saved?.declaredAt !== confirmation.completion.declaredAt) {
              throw new Error("Completion declaration was not persisted.");
            }
          } else if (request.action === "send") {
            const confirmation = data as { sessionId: string; messageSent: boolean };
            if (confirmation.messageSent) {
              setSessionCompletion(confirmation.sessionId, undefined);
              // A verified composer submission, not a guest mount, wakes a snoozed session.
              wakeChatGPTBrowserSession(environmentId, confirmation.sessionId, "message");
            }
          }
          if (request.action === "list") {
            const list = data as { sessions: Array<{ id: string }> };
            const known = new Map(
              readChatGPTSpawnReceipts(environmentId).map((receipt) => [
                receipt.sessionId,
                receipt,
              ]),
            );
            return {
              version: 1,
              requestId: request.requestId,
              ok: true,
              data: {
                ...list,
                sessions: list.sessions.map((entry) => ({
                  ...entry,
                  bootstrapIdentity:
                    sessionSnapshot.find((session) => session.id === entry.id)?.bootstrapIdentity ??
                    null,
                  ...(known.has(entry.id)
                    ? {
                        spawnRequestId: known.get(entry.id)!.requestId,
                        ...chatGPTSpawnDeliveryStatus(environmentId, known.get(entry.id)!),
                      }
                    : {}),
                })),
              },
            };
          }
          if (request.action === "read" && data && typeof data === "object" && "session" in data) {
            const read = data as {
              session: {
                id: string;
                observedGuestUrl?: string | null;
                url?: string | null;
                messages?: Array<{ role: string; text: string }>;
              };
            };
            confirmChatGPTSpawnFromVisibleTurn(
              environmentId,
              read.session.id,
              read.session.observedGuestUrl ?? read.session.url,
              (read.session.messages ?? [])
                .filter((message) => message.role === "user")
                .map((message) => message.text),
            );
            return {
              version: 1,
              requestId: request.requestId,
              ok: true,
              data: {
                ...read,
                session: {
                  ...read.session,
                  bootstrapIdentity:
                    readChatGPTBrowserSessions(environmentId).find(
                      (session) => session.id === read.session.id,
                    )?.bootstrapIdentity ?? null,
                },
              },
            };
          }
          return { version: 1, requestId: request.requestId, ok: true, data };
        } catch (error) {
          return {
            version: 1,
            requestId: request.requestId,
            ok: false,
            code: "internal-error",
            message: error instanceof Error ? error.message : String(error),
          };
        } finally {
          if (deliveryMountSessionId)
            releaseChatGPTDeliveryMount(environmentId, deliveryMountSessionId);
        }
      }
      if (request.type === "chatgpt.reboot" || request.type === "chatgpt.refresh") {
        const environmentId = primaryEnvironment?.environmentId;
        try {
          if (!environmentId) throw new Error("Connect the Agent Reboot environment first.");
          // Hidden or startup-unloaded sessions must be materialized in their
          // existing browser slot; their previous ChatGPT state is irrelevant.
          const predecessor = readChatGPTBrowserSessions(environmentId).find(
            (item) => item.id === request.sessionId,
          );
          if (predecessor?.hidden) flushSync(() => setSessionHidden(request.sessionId, false));
          requestChatGPTDeliveryMount(environmentId, request.sessionId);
          let receipt: Awaited<ReturnType<typeof rebootChatGPTDesktop>>;
          try {
            receipt = await rebootChatGPTDesktop({
              environmentId,
              operationId: request.requestId,
              sessionId: request.sessionId,
              priorConversationId: request.priorConversationId,
              prompt: request.prompt,
              contextMode:
                request.contextMode ?? (request.phase === "begin" ? "handoff" : undefined),
              phase: request.phase,
            });
          } finally {
            releaseChatGPTDeliveryMount(environmentId, request.sessionId);
          }
          return {
            version: 1,
            requestId: request.requestId,
            ok: true,
            data: {
              ...(request.priorConversationId === undefined
                ? {
                    action: "reboot",
                    sessionId: receipt.sessionId,
                    rebootGeneration: receipt.generation,
                    status: receipt.status,
                  }
                : {
                    action: request.type === "chatgpt.refresh" ? "refresh" : "reboot",
                    ...receipt,
                  }),
              retrySafe: false,
            },
          };
        } catch (error) {
          return {
            version: 1,
            requestId: request.requestId,
            ok: false,
            code: "chatgpt-send-failed",
            message: error instanceof Error ? error.message : String(error),
          };
        }
      }
      if (request.type === "chatgpt.spawn") {
        const environmentId = primaryEnvironment?.environmentId;
        if (!environmentId) {
          return {
            version: 1,
            requestId: request.requestId,
            ok: false,
            code: "environment-unavailable",
            message: "Connect an environment before opening ChatGPT sessions.",
          };
        }
        // A generic OMCP/CLI request carries no verifiable caller identity.
        // Explicit T3 IDs alone establish ancestry. In particular, the
        // selected tab or most recent working session is NOT the caller.
        const sessions = readChatGPTBrowserSessions(environmentId);
        const previousSpawn = readChatGPTSpawnReceipts(environmentId).find(
          (receipt) => receipt.requestId === request.requestId,
        );
        const previousSession = sessions.find(
          (session) =>
            session.spawnRequestId === request.requestId || session.id === previousSpawn?.sessionId,
        );
        if (previousSpawn || previousSession) {
          // A request with this exact task-bound identity may recover a first
          // prompt ONLY when the prior attempt conclusively never submitted it.
          // Unknown outcomes and attempted submissions are never replayed.
          const safeTaskRecovery =
            request.taskRef &&
            previousSpawn &&
            previousSession &&
            previousSession.spawnRequestId === request.requestId &&
            previousSession.binding?.taskRef?.board === request.taskRef.board &&
            previousSession.binding.taskRef.id === request.taskRef.id &&
            previousSpawn.initialDelivery?.delivery === "not_sent" &&
            previousSpawn.initialDelivery.sendAttempted === false;
          if (safeTaskRecovery) {
            const pending = startChatGPTSpawnDelivery(
              environmentId,
              request.requestId,
              previousSpawn.sessionId,
              () =>
                sendInitialChatGPTPrompt({
                  environmentId,
                  sessionId: previousSpawn.sessionId,
                  requestId: request.requestId,
                  prompt: request.prompt,
                }),
              { retryDefinitelyNotSent: true },
            );
            const lane = `${environmentId}:${previousSpawn.sessionId}`;
            deliveryLanesRef.current.set(lane, pending);
            void pending.finally(() => {
              if (deliveryLanesRef.current.get(lane) === pending)
                deliveryLanesRef.current.delete(lane);
            });
          }
          return {
            version: 1,
            requestId: request.requestId,
            ok: true,
            data: {
              action: "spawn",
              created: true,
              sessionId: previousSpawn?.sessionId ?? previousSession!.id,
              parentSessionId: previousSession?.parentSessionId ?? null,
              parentLinkStatus: resolveChatGPTSpawnParent(
                sessions,
                previousSession?.parentSessionId ?? undefined,
              ).status,
              ...(previousSpawn
                ? chatGPTSpawnDeliveryStatus(environmentId, previousSpawn)
                : { promptDelivery: "unknown", messageSent: false, sendAttempted: null }),
            },
          };
        }
        let parentLink;
        try {
          parentLink = resolveChatGPTSpawnParent(
            sessions,
            request.parentSessionId,
            request.requireParent === true,
          );
        } catch (error) {
          return {
            version: 1,
            requestId: request.requestId,
            ok: false,
            code: "invalid-request",
            message: error instanceof Error ? error.message : String(error),
          };
        }
        const { parentSessionId, verifiedParent } = parentLink;
        const registered = readProjects().filter(
          (project) => project.environmentId === environmentId,
        );
        const registeredNames = registered.map((project) => ({
          id: project.id,
          title: project.title,
          workspaceRoot: project.workspaceRoot,
        }));
        const resolvedParent = verifiedParent
          ? applyConfirmedChatGPTSessionMetadata(sessions).find(
              (session) => session.id === verifiedParent.id,
            )
          : null;
        const projectHint =
          request.project ??
          resolvedParent?.project ??
          (resolvedParent
            ? matchRegisteredProject(resolvedParent.title, registeredNames)?.title
            : undefined) ??
          matchRegisteredProject(
            `${request.title} ${request.prompt.slice(0, 2000)}`,
            registeredNames,
          )?.title;
        if ((request.seatId || request.taskRef) && !request.role) {
          return {
            version: 1,
            requestId: request.requestId,
            ok: false,
            code: "invalid-request",
            message: "Explicit role is required when binding a spawn to a seat or task.",
          };
        }
        const binding = request.role
          ? {
              seatId: request.seatId ?? null,
              role: request.role,
              // Unverified lineage must not create a trusted seat/task parent.
              parentSessionId: verifiedParent?.id ?? null,
              taskRef: request.taskRef ?? null,
              boundAt: new Date().toISOString(),
              // This describes the local spawn request path, not authenticated identity.
              boundBy: "omcp_spawn" as const,
            }
          : undefined;
        const metadata = {
          spawnRequestId: request.requestId,
          ...(request.autoClose === true ? { autoClose: true } : {}),
          ...(parentSessionId ? { parentSessionId } : {}),
          ...(projectHint ? { project: projectHint } : {}),
          ...(binding ? { binding } : {}),
        };
        // The reservation is persisted on this newly owned UUID before any
        // automation is allowed to touch its guest's composer.
        const sessionId = createSession(request.title, metadata);
        try {
          // Correlate the durable T3 UUID before beginning the guest prompt. If
          // the renderer detaches, a read-only sessions.list can recover it by
          // this original requestId without starting another session.
          recordChatGPTSpawnCreated(environmentId, request.requestId, sessionId);
          // ChatGPTBrowserSidebarEntry mounts a runtime for every visible
          // session, even when a different T3 route is selected. Let that
          // runtime start the new preview without navigating away from the
          // user's current editor or conversation.
          const pending = startChatGPTSpawnDelivery(
            environmentId,
            request.requestId,
            sessionId,
            () =>
              sendInitialChatGPTPrompt({
                environmentId,
                sessionId,
                requestId: request.requestId,
                prompt: request.prompt,
              }),
          );
          // Follow-up messages use this same recipient lane and cannot overtake
          // the initial prompt. Creation itself returns the durable ID immediately.
          const lane = `${environmentId}:${sessionId}`;
          deliveryLanesRef.current.set(lane, pending);
          void pending.then(() => {
            if (deliveryLanesRef.current.get(lane) === pending)
              deliveryLanesRef.current.delete(lane);
          });
          return {
            version: 1,
            requestId: request.requestId,
            ok: true,
            data: {
              action: "spawn",
              created: true,
              sessionId,
              parentSessionId: parentSessionId ?? null,
              parentLinkStatus: parentLink.status,
              messageSent: false,
              promptDelivery: "pending",
              sendAttempted: null,
            },
          };
        } catch (error) {
          // A session was created; errors after that point must never erase its
          // addressability or suggest another spawn as a safe retry.
          return {
            version: 1,
            requestId: request.requestId,
            ok: true,
            data: {
              action: "spawn",
              created: true,
              sessionId,
              parentSessionId: parentSessionId ?? null,
              parentLinkStatus: parentLink.status,
              messageSent: false,
              promptDelivery: "unknown",
              sendAttempted: null,
              reason: error instanceof Error ? error.message : String(error),
            },
          };
        }
      }
      return handleDesktopAppActivationRequest(request, {
        getTarget: () => {
          if (
            primaryEnvironment?.connection.phase !== "connected" ||
            primaryEnvironment.serverConfig === null
          ) {
            return null;
          }
          return {
            environmentId: primaryEnvironment.environmentId,
            platform: primaryEnvironment.serverConfig.environment.platform.os,
          };
        },
        findProject: (environmentId, workspaceRoot) =>
          findProjectByPath(
            readProjects().filter((project) => project.environmentId === environmentId),
            workspaceRoot,
          ) ?? null,
        createProject: async (environmentId, workspaceRoot) => {
          const projectId = newProjectId();
          const result = await createProject({
            environmentId,
            input: {
              projectId,
              title: inferProjectTitleFromPath(workspaceRoot),
              workspaceRoot,
              createWorkspaceRootIfMissing: false,
              defaultModelSelection: null,
            },
          });
          if (result._tag === "Failure") {
            const error = squashAtomCommandFailure(result);
            throw error instanceof Error ? error : new Error("T3 Code could not add the project.");
          }
          return projectId;
        },
        waitForProject: async (projectRef) => {
          await waitForProject(projectRef);
        },
        openThread: (projectRef) => {
          const project = readProjects().find(
            (candidate) =>
              candidate.environmentId === projectRef.environmentId &&
              candidate.id === projectRef.projectId,
          );
          // Opening an archived project's folder again brings the project back.
          if (project?.archivedAt != null) {
            void updateProject({
              environmentId: projectRef.environmentId,
              input: { projectId: projectRef.projectId, archived: false },
            }).then((result) => reportProjectFailure("Failed to unarchive project", result));
          }
          return openThread(projectRef);
        },
      });
    },
  );

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- subscribes to desktop activation requests over the bridge and marks the renderer ready
  useEffect(() => {
    if (!ready || primaryEnvironment === null || activation === undefined) return;
    const environmentId = primaryEnvironment.environmentId;
    let stopped = false;
    // The browser session inventory is desktop-local. Announce only identities
    // and currently known metadata; never wake/inspect guests or imply send
    // availability from a persisted browser tab alone.
    const publish = async () => {
      const observedAt = new Date().toISOString();
      const catalog = readChatGPTBrowserSessions(environmentId);
      // One verified desktop scheduler snapshot for the entire catalog (no per-row IPC).
      const caffyEntries = readVerifiedT3CaffyOverview()?.entries ?? [];
      const observedMs = Date.now();
      const activeCaffy = caffyEntries.filter(
        (item) => item.expiresAt === null || item.expiresAt > observedMs || !!item.pendingMessageId,
      );
      const nativePrefix = `t3:${environmentId}:`;
      const nativeCaffy = activeCaffy
        .filter((item) => item.sessionId.startsWith(nativePrefix))
        .map((item) => ({
          sessionId: item.sessionId,
          mode: item.mode,
          paused: item.paused,
          onceOnly: item.onceOnly,
          intervalMinutes: item.intervalMinutes,
          ...(item.beginAt != null ? { beginAt: item.beginAt } : {}),
        }));
      const sessions: AgentProviderV1Session[] = [];
      for (let offset = 0; offset < catalog.length; offset += 6) {
        sessions.push(
          ...(await Promise.all(
            catalog
              .slice(offset, offset + 6)
              .map(async (entry): Promise<AgentProviderV1Session> => {
                const preview = readThreadPreviewState(
                  chatGPTBrowserThreadRef(environmentId, entry.id),
                );
                const nav = preview.snapshot?.navStatus;
                const conversationId =
                  !entry.hidden && nav?._tag === "Success"
                    ? chatGPTConversationIdFromUrl(nav.url)
                    : null;
                // A real guest can report a verified load failure while its
                // navigation overlay is still Loading (no conversation URL yet).
                // Preserve that red/orange evidence on phones, but do not offer
                // remote sends until the conversation is actually bound.
                const guestResident = isResidentChatGPTBrowserGuest(environmentId, entry);
                const loaded =
                  !!conversationId && isLoadedChatGPTBrowserGuest(environmentId, entry);
                const liveConversationId = conversationId;
                const detail = guestResident
                  ? readChatGPTProviderActivityDetail(environmentId, entry.id)
                  : { activity: "unknown" as const, since: null, problem: null };
                const activity = detail.activity;
                const sinceIso =
                  detail.since === null ? null : new Date(detail.since).toISOString();
                const caffy = caffyEntries.find(
                  (item) =>
                    (item.sessionId === entry.id ||
                      item.browserSessionId === entry.id ||
                      item.publicSessionId === entry.id) &&
                    (item.expiresAt === null ||
                      item.expiresAt > observedMs ||
                      !!item.pendingMessageId),
                );
                return {
                  ref: { provider: "t3", id: entry.id },
                  kind: "t3/chatgpt",
                  source: {
                    environmentId,
                    browserSessionId: entry.id,
                    conversationId: liveConversationId,
                  },
                  title: entry.title,
                  ...(entry.project ? { workspace: entry.project } : {}),
                  conversation: liveConversationId,
                  visibility: {
                    hidden: entry.hidden === true,
                    ...(entry.hiddenAt != null ? { hiddenAt: entry.hiddenAt } : {}),
                    ...(entry.snoozedUntil != null ? { snoozedUntil: entry.snoozedUntil } : {}),
                    ...(entry.snoozedAt != null ? { snoozedAt: entry.snoozedAt } : {}),
                    ...(entry.createdAt != null ? { createdAt: entry.createdAt } : {}),
                    ...(entry.borderColor ? { borderColor: entry.borderColor } : {}),
                    conversationFull: !!entry.conversationFullId,
                    verificationPending: !!entry.verificationPending,
                    ...(entry.returnMarker ? { returnMarker: entry.returnMarker } : {}),
                    ...(caffy
                      ? {
                          caffyMode: caffy.mode,
                          caffyPaused: caffy.paused,
                          caffyOnceOnly: caffy.onceOnly,
                          caffyIntervalMinutes: caffy.intervalMinutes,
                          ...(caffy.beginAt != null ? { caffyBeginAt: caffy.beginAt } : {}),
                        }
                      : {}),
                  },
                  // Feed the phone's Last active sort from T3's persisted user activity,
                  // not the 30-second catalog publication timestamp.
                  ...(entry.lastDirectInteractionAt != null
                    ? { lastActivityAt: new Date(entry.lastDirectInteractionAt).toISOString() }
                    : {}),
                  ...(entry.parentSessionId
                    ? { parent: { provider: "t3", id: entry.parentSessionId } }
                    : {}),
                  state: {
                    reachability: entry.hidden ? "Unreachable" : loaded ? "Reachable" : "Unknown",
                    activity:
                      activity === "working"
                        ? "Working"
                        : activity === "idle"
                          ? "Idle"
                          : activity === "invalid"
                            ? detail.problem === "temporary-limit"
                              ? "UsageLimited"
                              : "Errored"
                            : activity === "interrupted" || activity === "delivery-timeout"
                              ? "Errored"
                              : "Unknown",
                    confidence: activity === "unknown" ? "Unknown" : "Confirmed",
                    elsewhere: null,
                    observedAt,
                    turnStartedAt: activity === "working" ? sinceIso : null,
                    activityAt: sinceIso,
                    // The desktop guest probe is authoritative. Do not turn missing
                    // composer controls or quoted chat text into an error on Android.
                    activityText: entry.conversationFullId
                      ? "Maximum conversation length reached — reboot to continue"
                      : detail.problem === "temporary-limit"
                        ? "A temporary limit is preventing this chat from loading. Try again later."
                        : detail.problem === "browser-unresponsive"
                          ? "ChatGPT browser is blank or unresponsive"
                          : detail.problem === "page-failed"
                            ? "ChatGPT page failed to load"
                            : activity === "interrupted"
                              ? "Connection interrupted — waiting for the complete answer"
                              : activity === "delivery-timeout"
                                ? "Message delivery timed out — please try again"
                                : null,
                  },
                  // A WaitForSlot message is merely queued; a hibernated or blank
                  // guest must not be awakened until the global capacity gate admits.
                  capabilities: loaded
                    ? ["ReadHistory", "Submit", "RemoteControl"]
                    : ["Submit", "RemoteControl"],
                  deliveryModes: loaded
                    ? ["WhenIdle", "WaitForSlot", "Steer"]
                    : ["WhenIdle", "WaitForSlot"],
                };
              }),
          )),
        );
      }
      const response = await publishAgentProvider({
        environmentId,
        input: {
          apiVersion: T3_AGENT_PROVIDER_VERSION,
          requestId: randomUUID(),
          method: "desktop.sessions.publish",
          params: { environmentId, sessions, nativeCaffy },
        },
      });
      if (response._tag === "Failure" && !stopped) {
        // The server may be older during staged desktop/server upgrades.
        // No retry loop or background guest activity is justified here.
      }
    };
    void publish();
    // A provider can create a blank session and immediately queue its first
    // instruction. Publish the new UUID promptly, not after a 30s catalog tick.
    let refreshId: number | null = null;
    const unsubscribe = getChatGPTSessionPersistedStore(environmentId).subscribe(
      (state, previous) => {
        // Publish visibility and snooze edits immediately, not only additions/removals.
        const signature = (items: readonly (typeof state.sessions)[number][]) =>
          JSON.stringify(
            items.map(
              ({ id, hidden, hiddenAt, snoozedUntil, snoozedAt, lastDirectInteractionAt }) => [
                id,
                hidden,
                hiddenAt,
                snoozedUntil,
                snoozedAt,
                lastDirectInteractionAt,
              ],
            ),
          );
        if (signature(state.sessions) === signature(previous.sessions)) return;
        if (refreshId !== null) window.clearTimeout(refreshId);
        refreshId = window.setTimeout(() => {
          refreshId = null;
          if (!stopped) void publish();
        }, 200);
      },
    );
    const onPhoneWake = () => {
      if (!stopped) void publish();
    };
    window.addEventListener("t3:agent-provider-refresh", onPhoneWake);
    const interval = window.setInterval(() => void publish(), 30_000);
    return () => {
      stopped = true;
      unsubscribe();
      if (refreshId !== null) window.clearTimeout(refreshId);
      window.removeEventListener("t3:agent-provider-refresh", onPhoneWake);
      window.clearInterval(interval);
    };
  }, [activation, ready, primaryEnvironment?.environmentId, publishAgentProvider]);

  useEffect(() => {
    if (!ready || primaryEnvironment === null || activation === undefined) return;
    const environmentId = primaryEnvironment.environmentId;
    let stopped = false;
    // The server issues a single-shot work item to exactly one authenticated
    // desktop publisher. Polling does not inspect or wake a guest on its own.
    const loop = async () => {
      while (!stopped) {
        try {
          const pulled = await publishAgentProvider({
            environmentId,
            input: {
              apiVersion: T3_AGENT_PROVIDER_VERSION,
              requestId: randomUUID(),
              method: "desktop.sessions.next",
              params: { environmentId },
            },
          });
          if (stopped) return;
          const response =
            pulled._tag === "Success" && pulled.value.ok
              ? (pulled.value.data as { work?: AgentProviderV1DesktopWork | null })
              : null;
          const work = response?.work;
          if (work && work.environmentId === environmentId) {
            // A phone control targets the exact published browser slot, not the
            // desktop's selected tab. The desktop remains the owner of UI state.
            const executePhoneControl = async () => {
              try {
                const id = work.browserSessionId;
                const sessions = readChatGPTBrowserSessions(environmentId);
                const entry = sessions.find((s) => s.id === id);
                // Closing an already-removed session is a successful no-op.
                if (id && !entry && work.command === "close")
                  return { ok: true as const, data: { applied: "close" } };
                if (!id || !entry || !work.command)
                  throw new Error("Exact T3 browser session unavailable.");
                const options = (work.options ?? {}) as Record<string, unknown>;
                const str = (name: string) =>
                  typeof options[name] === "string" ? (options[name] as string) : null;
                const bool = (name: string) =>
                  typeof options[name] === "boolean" ? (options[name] as boolean) : null;
                const number = (name: string) =>
                  typeof options[name] === "number" && Number.isFinite(options[name])
                    ? (options[name] as number)
                    : null;
                // Main-process Caffy schema is ahead of the generated preload declaration
                // in incremental builds; the protocol still validates all fields at IPC.
                const caffy = window.desktopBridge?.caffyControl as
                  | ((input: {
                      action: string;
                      sessionId?: string;
                      [key: string]: unknown;
                    }) => Promise<unknown>)
                  | undefined;
                const command = work.command;
                const stopPhoneGeneration = async () => {
                  const expression = `(() => {
                    const stop = document.querySelector('button[data-testid="stop-button"],button[data-testid="composer-stop-button"],button[aria-label="Stop"],button[aria-label="Stop generating"],button[aria-label="Stop streaming"]');
                    if (!(stop instanceof HTMLButtonElement) || stop.disabled || !stop.getClientRects().length) return false;
                    stop.click(); return true;
                  })()`;
                  let stopped = false;
                  const ref = chatGPTBrowserThreadRef(environmentId, id);
                  const preview = readThreadPreviewState(ref);
                  const tabId = preview.activeTabId;
                  const runtimeId =
                    tabId && preview.serverEpoch
                      ? previewRuntimeTabId(ref, preview.serverEpoch, tabId)
                      : null;
                  if (runtimeId && !isChatGPTGuestHibernated(runtimeId))
                    stopped =
                      (await chatGPTWebviewAutomation.evaluate(runtimeId, { expression })) === true;
                  if (!stopped)
                    throw new Error("No active Stop generation button on this session.");
                };
                if (command === "status") {
                  const url =
                    getLocalStorageItem(
                      chatGPTBrowserLastUrlKey(environmentId, id),
                      Schema.String,
                    ) ??
                    entry.archive?.conversationUrl ??
                    null;
                  const caffyState = caffy
                    ? await caffy({ action: "status", sessionId: id }).catch(() => null)
                    : null;
                  const caffyOverview = caffy
                    ? await caffy({ action: "list" }).catch(() => null)
                    : null;
                  const scheduledSpawns =
                    caffyOverview &&
                    typeof caffyOverview === "object" &&
                    "scheduledSpawns" in caffyOverview &&
                    Array.isArray(caffyOverview.scheduledSpawns)
                      ? caffyOverview.scheduledSpawns
                      : [];
                  return {
                    ok: true as const,
                    data: {
                      id: publicChatGPTSessionId(entry),
                      browserId: id,
                      title: entry.title,
                      conversationId:
                        chatGPTConversationIdFromUrl(url) ??
                        entry.bootstrapIdentity?.conversationId ??
                        null,
                      url,
                      parentId: publicChatGPTParentId(sessions, entry),
                      project: entry.project ?? null,
                      role: entry.binding?.role ?? (entry.markedAsWorkerAt ? "worker" : "personal"),
                      binding: entry.binding ?? null,
                      verificationPending: !!entry.verificationPending,
                      borderColor: entry.borderColor ?? null,
                      returnMarker: entry.returnMarker ?? null,
                      keepLoaded: useChatGPTWarmSessions.getState().keepLoadedIds.has(id),
                      caffy: caffyState,
                      attentions: loadAgentAttention(),
                      attentionSnoozePresets: resolveSnoozePresets(
                        new Date(),
                        "24-hour",
                        environmentId,
                      ),
                      pendingReboot: pendingSidebarReboot(environmentId, id),
                      prepfileJobs: readRemotePrepfileJobs(),
                      scheduledSpawns,
                      otherSessions: sessions
                        .filter((s) => s.id !== id)
                        .map((s) => ({
                          id: publicChatGPTSessionId(s),
                          title: s.title,
                        })),
                      projects: [
                        ...new Set(sessions.map((s) => s.project).filter((p): p is string => !!p)),
                      ],
                    },
                  };
                }
                if (command === "prepfile_image_chunk") {
                  const id = str("id");
                  const index = number("index");
                  const part = number("part");
                  const total = number("total");
                  const mime = str("mime");
                  const chunk = str("chunk");
                  if (!id || index === null || part === null || total === null || !mime || !chunk)
                    throw new Error("Missing prepfile image chunk fields.");
                  const receipt = stageRemotePrepfileImageChunk({
                    id,
                    index,
                    part,
                    total,
                    mime,
                    chunk,
                  });
                  return { ok: true as const, data: receipt };
                } else if (command === "prepfile_create") {
                  const id = str("id");
                  const request = str("request");
                  const depth = str("depth");
                  const generator = str("generator");
                  const projectId = str("projectId");
                  const generatorModel =
                    options.generatorModel as RemotePrepfileRequest["generatorModel"];
                  const implementationModel =
                    options.implementationModel as RemotePrepfileRequest["implementationModel"];
                  const images = options.images as RemotePrepfileRequest["images"];
                  const imageRefs = options.imageRefs as RemotePrepfileRequest["imageRefs"];
                  const taskRef = options.taskRef as RemotePrepfileRequest["taskRef"];
                  if (
                    taskRef &&
                    (!taskRef.board ||
                      taskRef.board.length > 500 ||
                      !/^[A-Za-z][A-Za-z0-9]*-[0-9]{4,}$/.test(taskRef.id) ||
                      (entry.binding?.taskRef &&
                        (entry.binding.taskRef.id !== taskRef.id ||
                          entry.binding.taskRef.board.replaceAll("/", "\\").toLowerCase() !==
                            taskRef.board.replaceAll("/", "\\").toLowerCase())))
                  )
                    throw new Error("Prepfile TaskBoard reference does not match the session.");
                  if (!id || !request || !depth || !generator)
                    throw new Error("Prepfile request, ID, depth, and generator are required.");
                  if (
                    projectId !== null &&
                    (projectId.length > 256 || !/^[a-zA-Z0-9_-]+$/.test(projectId))
                  )
                    throw new Error("Invalid T3 project identifier.");
                  const job = startRemotePrepfile({
                    id,
                    request,
                    depth: depth as RemotePrepfileRequest["depth"],
                    generator: generator as RemotePrepfileRequest["generator"],
                    projectId,
                    autoHandoff: bool("autoHandoff") === true,
                    createTaskboardTask: taskRef ? false : bool("createTaskboardTask") === true,
                    ...(taskRef ? { taskRef } : {}),
                    ...(generatorModel ? { generatorModel } : {}),
                    ...(implementationModel ? { implementationModel } : {}),
                    ...(images ? { images } : {}),
                    ...(imageRefs ? { imageRefs } : {}),
                  });
                  return { ok: true as const, data: { jobId: job.id, state: job.state } };
                } else if (command.startsWith("attention_")) {
                  const attentionId = str("requestId");
                  const attention = attentionId ? readAgentAttention(attentionId) : null;
                  if (
                    !attention ||
                    !sessions.some(
                      (candidate) =>
                        candidate.id === attention.sessionId ||
                        publicChatGPTSessionId(candidate) === attention.sessionId,
                    ) ||
                    (attention.sessionId !== id &&
                      attention.sessionId !== publicChatGPTSessionId(entry))
                  )
                    throw new Error("Attention request is not linked to this T3 session.");
                  if (command === "attention_open") {
                    if (
                      attention.status === "dismissed" ||
                      attention.status === "waiting" ||
                      (attention.status === "snoozed" && attention.nextAt > Date.now())
                    )
                      throw new Error("Attention request is not yet actionable.");
                    if (attention.status !== "opened") changeAttention(attention.id, "opened");
                    // Opening on the phone acknowledges the current alert, not the Ctrl+D toggle.
                    rearmPersistentSessionAttention(
                      environmentId,
                      entry,
                      readChatGPTProviderActivity(environmentId, entry.id),
                    );
                    setSessionHidden(id, false);
                    setSessionSnooze([id], null);
                  } else if (command === "attention_snooze") {
                    const minutes = number("minutes");
                    const until = number("until");
                    const nextAt = until ?? (minutes === null ? 0 : Date.now() + minutes * 60_000);
                    if (
                      (until === null &&
                        (minutes === null ||
                          !Number.isInteger(minutes) ||
                          minutes < 1 ||
                          minutes > 10080)) ||
                      !Number.isSafeInteger(nextAt) ||
                      nextAt <= Date.now() ||
                      nextAt > Date.now() + 30 * 86_400_000
                    )
                      throw new Error("Attention snooze time invalid or already passed.");
                    if (attention.status === "dismissed" || attention.status === "opened")
                      throw new Error("Attention request already resolved.");
                    changeAttention(attention.id, "snoozed", nextAt);
                  } else if (command === "attention_dismiss") {
                    if (attention.status !== "dismissed") {
                      if (!(await queueAgentAttentionDismissal(environmentId, attention)))
                        throw new Error(
                          "Could not durably queue the agent follow-up; request remains actionable.",
                        );
                      changeAttention(attention.id, "dismissed");
                    }
                  } else throw new Error("Unknown attention action.");
                } else if (command === "return_marker") {
                  // Same state machine as Ctrl+D: working waits for this reply, idle
                  // waits for a future reply, and only the idle transition shows yellow.
                  const current = readChatGPTBrowserSessions(environmentId).find(
                    (s) => s.id === id,
                  );
                  if (!current) throw new Error("Return marker: T3 session not found.");
                  const ids = [id, publicChatGPTSessionId(current)];
                  if (current.returnMarker) {
                    updateChatGPTReturnMarker(environmentId, id, () => undefined);
                    cancelManualAgentAttention(ids);
                  } else {
                    const activity = readChatGPTProviderActivity(environmentId, id);
                    updateChatGPTReturnMarker(environmentId, id, () =>
                      activity === "working" ? "working" : "armed",
                    );
                    setSessionSnooze([id], null);
                    requestAgentAttention(
                      randomUUID(),
                      publicChatGPTSessionId(current),
                      "Return to " + current.title + " - its response is ready.",
                      "manual",
                    );
                  }
                } else if (command === "verification") {
                  const value = bool("value");
                  if (value === null) throw new Error("Verification flag required.");
                  setSessionVerification(id, value);
                } else if (command === "worker") {
                  const value = bool("value");
                  if (value === null || entry.binding?.role === "manager")
                    throw new Error("Worker toggle unavailable for this session.");
                  setSessionWorker(id, value);
                  if (entry.binding)
                    setSessionBinding(id, {
                      ...entry.binding,
                      role: value ? "worker" : "personal",
                      boundAt: new Date().toISOString(),
                      boundBy: "user",
                    });
                } else if (command === "binding_clear") {
                  setSessionBinding(id, null);
                } else if (command === "binding_update") {
                  const role = str("role") ?? entry.binding?.role ?? "personal";
                  if (!["worker", "personal"].includes(role) && entry.binding?.role !== "manager")
                    throw new Error("Binding role must be worker or personal.");
                  const seatId = str("seatId")?.trim() || entry.binding?.seatId || null;
                  const board = str("taskBoard")?.trim();
                  const taskId = str("taskId")?.trim();
                  if (
                    (seatId && seatId.length > 160) ||
                    (board && board.length > 200) ||
                    (taskId && taskId.length > 120)
                  )
                    throw new Error("Binding value too long.");
                  if (!!board !== !!taskId)
                    throw new Error("TaskBoard board and task ID are both required.");
                  setSessionBinding(id, {
                    seatId,
                    role:
                      entry.binding?.role === "manager"
                        ? "manager"
                        : (role as "worker" | "personal"),
                    parentSessionId: entry.parentSessionId ?? null,
                    taskRef: board && taskId ? { board, id: taskId } : null,
                    boundAt: new Date().toISOString(),
                    boundBy: "user",
                  });
                } else if (command === "project") {
                  const project = str("value");
                  if (project !== null && project.length > 140)
                    throw new Error("Project name too long.");
                  setSessionProject(id, project?.trim() || null);
                } else if (command === "parent") {
                  const parent = str("value");
                  const target = parent
                    ? sessions.find((s) => publicChatGPTSessionId(s) === parent || s.id === parent)
                    : undefined;
                  if (parent && !target) throw new Error("Parent T3 session unavailable.");
                  if (target) {
                    let ancestor = target;
                    const seen = new Set<string>();
                    while (ancestor.parentSessionId && !seen.has(ancestor.id)) {
                      if (ancestor.parentSessionId === id)
                        throw new Error("Cannot create a parent cycle.");
                      seen.add(ancestor.id);
                      ancestor =
                        sessions.find((s) => s.id === ancestor.parentSessionId) ?? ancestor;
                      if (ancestor.id === id) throw new Error("Cannot create a parent cycle.");
                    }
                  }
                  setSessionParent(id, target?.id ?? null);
                } else if (command === "highlight") {
                  const color = str("value");
                  if (
                    color !== null &&
                    !["red", "orange", "yellow", "green", "blue", "purple", "pink"].includes(color)
                  )
                    throw new Error("Unknown highlight color.");
                  setSessionBorderColor(id, color);
                } else if (command === "rename") {
                  const title = str("value")?.trim();
                  if (!title || title.length > 180) throw new Error("Invalid title.");
                  renameSession(id, title);
                } else if (command === "restore_url") {
                  const result = await restoreChatGPTSessionUrl(environmentId, entry, false);
                  return { ok: true as const, data: { url: result.url, source: result.source } };
                } else if (command === "reboot") {
                  const requested = str("contextMode") ?? "handoff";
                  const prompt = str("prompt")?.trim();
                  if (requested !== "handoff" && requested !== "fresh")
                    throw new Error("Reboot context mode must be handoff or fresh.");
                  if (prompt && prompt.length > 8_000)
                    throw new Error("Phone custom handover is limited to 8000 characters.");
                  const receipt = await beginSidebarReboot({
                    environmentId,
                    sessionId: id,
                    contextMode: requested,
                    ...(prompt ? { prompt } : {}),
                  });
                  return {
                    ok: true as const,
                    data: { status: receipt.status, requestId: receipt.operationId },
                  };
                } else if (command === "reboot_reconcile") {
                  const receipt = await reconcileSidebarReboot(environmentId, id);
                  return {
                    ok: true as const,
                    data: { status: receipt.status, requestId: receipt.operationId },
                  };
                } else if (command === "keep_loaded") {
                  const desired = bool("value");
                  if (desired === null) throw new Error("Keep loaded setting required.");
                  if (useChatGPTWarmSessions.getState().keepLoadedIds.has(id) !== desired)
                    toggleKeepLoadedChatGPTSession(id);
                } else if (command === "reload") {
                  // Explicit phone Reload is the browser's Refresh button, not automated recovery.
                  const ref = chatGPTBrowserThreadRef(environmentId, id);
                  const preview = readThreadPreviewState(ref);
                  const runtimeId =
                    preview.activeTabId && preview.serverEpoch
                      ? previewRuntimeTabId(ref, preview.serverEpoch, preview.activeTabId)
                      : null;
                  if (runtimeId && isResidentChatGPTBrowserGuest(environmentId, entry)) {
                    const bridge = window.desktopBridge?.preview;
                    if (!bridge) throw new Error("Desktop browser controls unavailable.");
                    await bridge.refresh(runtimeId);
                    recordChatGPTSessionRefreshedAt(environmentId, id);
                  } else {
                    // Mounting an unloaded browser already loads its saved conversation.
                    requestChatGPTDeliveryMount(environmentId, id);
                    for (const ms of [500, 2_000, 5_000, 10_000, 20_000, 40_000, 75_000])
                      window.setTimeout(
                        () => window.dispatchEvent(new Event("t3:agent-provider-refresh")),
                        ms,
                      );
                    window.setTimeout(
                      () => releaseChatGPTDeliveryMount(environmentId, id),
                      180_000,
                    );
                  }
                } else if (command === "stop") {
                  await stopPhoneGeneration();
                } else if (command === "unload") {
                  if (hasUncertainChatGPTSend(environmentId, id))
                    throw new Error("Resolve the session's uncertain send before unloading.");
                  const snapshot = (await runChatGPTSessionControl({
                    environmentId,
                    sessions,
                    action: "snapshot",
                    sessionId: id,
                  })) as { status?: string };
                  if (snapshot?.status !== "backed_up_empty")
                    throw new Error(
                      "Unload requires an empty composer and verified draft snapshot.",
                    );
                  const ref = chatGPTBrowserThreadRef(environmentId, id);
                  const preview = readThreadPreviewState(ref);
                  const runtimeId =
                    preview.activeTabId && preview.serverEpoch
                      ? previewRuntimeTabId(ref, preview.serverEpoch, preview.activeTabId)
                      : null;
                  if (!runtimeId) throw new Error("No loaded preview for this session.");
                  hibernateChatGPTGuest(runtimeId, true);
                } else if (command === "close") {
                  // Phone close mirrors the sidebar close: tear down webview previews
                  // best-effort, then always remove the session. ChatGPT
                  // keeps the conversation server-side, so nothing local is at stake.
                  if (!closingSessionsRef.current.has(id)) {
                    closingSessionsRef.current.add(id);
                    try {
                      const ref = chatGPTBrowserThreadRef(environmentId, id);
                      await Promise.allSettled(
                        Object.values(readThreadPreviewState(ref).sessions).map(async (preview) => {
                          beginPreviewSessionClose(ref, preview.tabId);
                          await closeChatGPTPreview({
                            environmentId,
                            input: { threadId: ref.threadId, tabId: preview.tabId },
                          });
                        }),
                      );
                      clearThreadPreviewState(ref);
                      flushSync(() => removeSession(id, "desktop-IPC-request"));
                      removeLocalStorageItem(chatGPTBrowserLastUrlKey(environmentId, id));
                      removeLocalStorageItem(chatGPTBrowserLastWorkingKey(environmentId, id));
                    } finally {
                      closingSessionsRef.current.delete(id);
                    }
                  }
                } else if (command.startsWith("caffy_")) {
                  if (!caffy) throw new Error("T3 Caffy controls unavailable.");
                  if (command === "caffy_set") {
                    const mode = str("mode");
                    if (!mode || !["idle", "queued", "periodic", "startup"].includes(mode))
                      throw new Error(
                        "Unknown Caffy mode (idle = keep running, periodic = interval, startup).",
                      );
                    await caffy({
                      action: "set",
                      sessionId: id,
                      mode: (mode === "queued" ? "idle" : mode) as "idle" | "periodic" | "startup",
                      ...(bool("respectSlots") === null && mode !== "queued"
                        ? {}
                        : { respectSlots: mode === "queued" ? true : bool("respectSlots")! }),
                      ...(number("durationMinutes") === null
                        ? {}
                        : { durationMinutes: number("durationMinutes")! }),
                      ...(number("intervalMinutes") === null
                        ? {}
                        : { intervalMinutes: number("intervalMinutes")! }),
                      ...(bool("onceOnly") === null ? {} : { onceOnly: bool("onceOnly")! }),
                      ...(str("repeatPrompt") === null
                        ? {}
                        : { repeatPrompt: str("repeatPrompt")!.slice(0, 29_800) }),
                      ...(number("beginAt") === null ? {} : { beginAt: number("beginAt")! }),
                      ...(bool("wakeNow") === null ? {} : { wakeNow: bool("wakeNow")! }),
                      startup: bool("startup") ?? mode === "startup",
                      keepAwake: true,
                    });
                  } else if (command === "caffy_configure") {
                    if (str("repeatPrompt")?.length && str("repeatPrompt")!.length > 29_800)
                      throw new Error("Repeated prompt exceeds 29800 characters.");
                    if (bool("respectSlots") === null && str("repeatPrompt") === null)
                      throw new Error("Provide a scheduler option to configure.");
                    await caffy({
                      action: "configure",
                      sessionId: id,
                      ...(bool("respectSlots") === null
                        ? {}
                        : { respectSlots: bool("respectSlots")! }),
                      ...(str("repeatPrompt") === null
                        ? {}
                        : { repeatPrompt: str("repeatPrompt")! }),
                    });
                  } else if (command === "caffy_stop") {
                    await caffy({ action: "stop", sessionId: id, stopInitiator: "user" });
                  } else if (command === "caffy_pause" || command === "caffy_resume") {
                    await caffy({
                      action: command === "caffy_pause" ? "pause" : "resume",
                      sessionId: id,
                    });
                  } else if (command === "caffy_startup") {
                    const enabled = bool("value");
                    if (enabled === null) throw new Error("Startup setting required.");
                    await caffy({ action: "startup", sessionId: id, startup: enabled });
                  } else if (command === "caffy_schedule_spawn") {
                    const jobId = str("jobId");
                    const title = str("title")?.trim();
                    const prompt = str("prompt")?.trim();
                    const onIdle = bool("onIdle") === true;
                    const beginAt = number("beginAt");
                    if (
                      !jobId ||
                      !/^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i.test(jobId) ||
                      !title ||
                      title.length > 120 ||
                      !prompt ||
                      prompt.length > 8_000 ||
                      (onIdle
                        ? beginAt !== null
                        : !Number.isSafeInteger(beginAt) ||
                          beginAt! <= Date.now() ||
                          beginAt! > Date.now() + 90 * 86_400_000)
                    )
                      throw new Error(
                        "Provide a stable job UUID, task title, prompt, and valid deadline or Begin on idle.",
                      );
                    await caffy({
                      action: "schedule_spawn",
                      jobId,
                      title,
                      prompt,
                      onIdle,
                      beginAt: onIdle ? null : beginAt,
                    });
                  } else if (command === "caffy_cancel_spawn") {
                    const jobId = str("jobId");
                    if (!jobId || !/^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i.test(jobId))
                      throw new Error("Valid scheduled job UUID required.");
                    await caffy({ action: "cancel_spawn", jobId });
                  } else if (command === "caffy_cancel_begin") {
                    await caffy({ action: "cancel_begin", sessionId: id });
                  } else if (command === "caffy_begin") {
                    const beginAt = number("beginAt");
                    const prompt = str("prompt")?.trim();
                    const onIdle = bool("onIdle") === true;
                    if (prompt && prompt.length > 8_000)
                      throw new Error("Scheduled prompt must not exceed 8000 characters.");
                    if (onIdle) {
                      if (!prompt) throw new Error("Begin on idle requires a prompt.");
                      await caffy({
                        action: "set",
                        sessionId: id,
                        mode: "idle",
                        onceOnly: true,
                        respectSlots: bool("respectSlots") === true,
                        startup: false,
                        keepAwake: false,
                        beginAt: null,
                        prompt,
                      });
                    } else {
                      if (
                        beginAt !== null &&
                        (beginAt <= Date.now() || beginAt > Date.now() + 90 * 86_400_000)
                      )
                        throw new Error("Begin time must be within 90 days.");
                      // Match T3's "Pause work and resume in" semantics:
                      // suppress the Caffy idle wake before stopping a live reply.
                      const working =
                        beginAt !== null &&
                        readChatGPTProviderActivity(environmentId, id) === "working";
                      const currentMonitor = working
                        ? await caffy({ action: "status", sessionId: id }).catch(() => null)
                        : null;
                      const shouldSuspend =
                        working &&
                        currentMonitor &&
                        typeof currentMonitor === "object" &&
                        "paused" in currentMonitor &&
                        currentMonitor.paused !== true;
                      if (shouldSuspend) await caffy({ action: "pause", sessionId: id });
                      try {
                        if (working) await stopPhoneGeneration();
                        await caffy({
                          action: "begin_in",
                          sessionId: id,
                          beginAt,
                          ...(prompt ? { prompt } : {}),
                        });
                      } finally {
                        if (shouldSuspend) await caffy({ action: "resume", sessionId: id });
                      }
                    }
                  } else if (command === "caffy_reboot") {
                    const minutes = number("value");
                    const runs = number("runs");
                    if (
                      minutes !== null &&
                      (!Number.isInteger(minutes) || minutes < 1 || minutes > 525_600)
                    )
                      throw new Error("Auto-reboot interval must be 1–525600 minutes.");
                    if (runs !== null && (!Number.isInteger(runs) || runs < 1 || runs > 10_000))
                      throw new Error("Auto-reboot run count must be 1–10000.");
                    if (minutes !== null && runs !== null)
                      throw new Error("Choose either time-based or run-based reboot.");
                    await caffy({
                      action: "auto_reboot",
                      sessionId: id,
                      rebootMinutes: minutes,
                      rebootEveryRuns: runs,
                    });
                  } else if (command === "caffy_wake") {
                    await caffy({ action: "wake", sessionId: id });
                  } else throw new Error("Unknown Caffy action.");
                } else throw new Error("Unsupported T3 session command.");
                window.dispatchEvent(new Event("t3:agent-provider-refresh"));
                return { ok: true as const, data: { applied: command } };
              } catch (cause) {
                return {
                  ok: false as const,
                  code: "Unavailable" as const,
                  message: cause instanceof Error ? cause.message : "T3 control failed.",
                };
              }
            };
            // Phone Caffy for a native T3 thread: same scheduler and owner id
            // (t3:<env>:<thread>) as the sidebar's native thread context menu.
            const executeNativeCaffy = async () => {
              try {
                const threadId = work.nativeThreadId;
                const caffy = window.desktopBridge?.caffyControl as
                  | ((input: { action: string; [key: string]: unknown }) => Promise<unknown>)
                  | undefined;
                if (!threadId || !work.command) throw new Error("Native thread unavailable.");
                if (!caffy) throw new Error("T3 Caffy controls unavailable.");
                const owner = `t3:${environmentId}:${threadId}`;
                const options = (work.options ?? {}) as Record<string, unknown>;
                const bool = (name: string) =>
                  typeof options[name] === "boolean" ? (options[name] as boolean) : null;
                const number = (name: string) =>
                  typeof options[name] === "number" && Number.isFinite(options[name])
                    ? (options[name] as number)
                    : null;
                const command = work.command;
                if (command === "status") {
                  return {
                    ok: true as const,
                    data: {
                      caffy: await caffy({ action: "status", sessionId: owner }).catch(() => null),
                      attentionSnoozePresets: resolveSnoozePresets(
                        new Date(),
                        "24-hour",
                        environmentId,
                      ),
                    },
                  };
                }
                if (command === "caffy_set") {
                  const mode = options.mode;
                  if (mode !== "idle" && mode !== "periodic" && mode !== "startup")
                    throw new Error("Unknown Caffy mode.");
                  await caffy({
                    action: "set",
                    targetKind: "t3",
                    environmentId,
                    sessionId: threadId,
                    mode,
                    ...(number("durationMinutes") === null
                      ? {}
                      : { durationMinutes: number("durationMinutes")! }),
                    ...(number("intervalMinutes") === null
                      ? {}
                      : { intervalMinutes: number("intervalMinutes")! }),
                    onceOnly: bool("onceOnly") ?? false,
                    respectSlots: bool("respectSlots") ?? false,
                    startup: bool("startup") ?? mode === "startup",
                    beginAt: number("beginAt"),
                    repeatPrompt:
                      typeof options.repeatPrompt === "string"
                        ? options.repeatPrompt.slice(0, 29_800)
                        : "",
                    keepAwake: mode === "idle" && !(bool("onceOnly") ?? false),
                    wakeNow: bool("wakeNow") ?? false,
                  });
                } else if (command === "caffy_retire") {
                  await caffy({ action: "retire", sessionId: owner, lifecycleReason: "closed" });
                } else if (command === "caffy_stop") {
                  await caffy({ action: "stop", sessionId: owner, stopInitiator: "user" });
                } else if (command === "caffy_pause" || command === "caffy_resume") {
                  await caffy({
                    action: command === "caffy_pause" ? "pause" : "resume",
                    sessionId: owner,
                  });
                } else if (command === "caffy_startup") {
                  const enabled = bool("value");
                  if (enabled === null) throw new Error("Startup setting required.");
                  await caffy({ action: "startup", sessionId: owner, startup: enabled });
                } else if (command === "caffy_wake") {
                  await caffy({ action: "wake", sessionId: owner });
                } else throw new Error("Unsupported native thread Caffy action.");
                window.dispatchEvent(new Event(T3_CAFFY_UPDATED_EVENT));
                return { ok: true as const, data: { applied: command } };
              } catch (cause) {
                return {
                  ok: false as const,
                  code: "Unavailable" as const,
                  message: cause instanceof Error ? cause.message : "T3 Caffy control failed.",
                };
              }
            };
            const result =
              work.action === "native_caffy"
                ? await executeNativeCaffy()
                : work.action === "control"
                  ? await executePhoneControl()
                  : work.action === "create"
                    ? await executeProviderBrowserCreate(environmentId, work, createSession)
                    : work.action === "load"
                      ? await (async () => {
                          const id = work.browserSessionId;
                          const entry = readChatGPTBrowserSessions(environmentId).find(
                            (candidate) => candidate.id === id,
                          );
                          if (!id || !entry)
                            return {
                              ok: false as const,
                              code: "Unavailable" as const,
                              message: "The selected browser session no longer exists on this PC.",
                            };
                          // Android can request an unloaded session by its stable T3
                          // identity. Mount the exact guest in the background; do not
                          // switch tabs, reload a resident page, or send any message.
                          requestChatGPTDeliveryMount(environmentId, id);
                          try {
                            for (const ms of [500, 2_000, 5_000, 10_000, 20_000, 40_000, 75_000])
                              window.setTimeout(
                                () => window.dispatchEvent(new Event("t3:agent-provider-refresh")),
                                ms,
                              );
                            window.setTimeout(
                              () => releaseChatGPTDeliveryMount(environmentId, id),
                              180_000,
                            );
                            return { ok: true as const, data: { state: "Loading" } };
                          } catch (cause) {
                            releaseChatGPTDeliveryMount(environmentId, id);
                            return {
                              ok: false as const,
                              code: "Unavailable" as const,
                              message:
                                cause instanceof Error
                                  ? cause.message
                                  : "PC could not mount browser session.",
                            };
                          }
                        })()
                      : work.action === "visibility"
                        ? await (async () => {
                            const id = work.browserSessionId;
                            const entry = readChatGPTBrowserSessions(environmentId).find(
                              (candidate) => candidate.id === id,
                            );
                            if (!id || !work.visibility || !entry) {
                              return {
                                ok: false as const,
                                code: "InvalidInput" as const,
                                message: "Session or visibility patch unavailable",
                              };
                            }
                            if (work.visibility.hidden !== undefined)
                              setSessionHidden(id, work.visibility.hidden);
                            if (work.visibility.snoozedUntil !== undefined)
                              setSessionSnooze([id], work.visibility.snoozedUntil);
                            // The phone's explicit Unhide means its user opened this guest.
                            // Wake only that session, without switching the desktop tab.
                            if (work.visibility.hidden === false) {
                              requestChatGPTDeliveryMount(environmentId, id);
                              try {
                              } catch (cause) {
                                releaseChatGPTDeliveryMount(environmentId, id);
                                return {
                                  ok: false as const,
                                  code: "Unavailable" as const,
                                  message:
                                    cause instanceof Error
                                      ? cause.message
                                      : "Failed to wake browser",
                                };
                              }
                              for (const delay of [500, 2_000, 5_000, 10_000])
                                window.setTimeout(
                                  () =>
                                    window.dispatchEvent(new Event("t3:agent-provider-refresh")),
                                  delay,
                                );
                              window.setTimeout(
                                () => releaseChatGPTDeliveryMount(environmentId, id),
                                90_000,
                              );
                            }
                            return { ok: true as const, data: { applied: true } };
                          })()
                        : await executeAgentProviderBrowserWork(environmentId, work);
            // Never re-execute a work item following failed acknowledgement.
            await publishAgentProvider({
              environmentId,
              input: {
                apiVersion: T3_AGENT_PROVIDER_VERSION,
                requestId: randomUUID(),
                method: "desktop.sessions.result",
                params: { environmentId, jobId: work.jobId, result },
              },
            });
            continue;
          }
        } catch {
          // A disconnected desktop must not attempt a guest action.
        }
        if (!stopped) await new Promise<void>((resolve) => window.setTimeout(resolve, 1500));
      }
    };
    void loop();
    return () => {
      stopped = true;
    };
  }, [activation, ready, primaryEnvironment?.environmentId, publishAgentProvider]);

  useEffect(() => {
    if (!ready || activation === undefined) return;

    let subscribed = true;
    const unsubscribe = activation.onRequest((incoming) => {
      // Agents address sessions by public (Bootstrap) ID; everything below
      // works on internal IDs. Responses are mapped back before completing.
      const routedEnvironmentId = primaryEnvironment?.environmentId;
      const routed = routedEnvironmentId !== undefined && incoming.type.startsWith("chatgpt.");
      const request = routed
        ? toInternalChatGPTIds(incoming, readChatGPTBrowserSessions(routedEnvironmentId))
        : incoming;
      const trace = (stage: string) => {
        if (request.type === "chatgpt.sessions")
          console.info(`[t3-delivery-trace] ${request.requestId} ${request.action} ${stage}`);
      };
      trace("received-v1");
      const run = async () => {
        trace("started");
        const processed = await processRequest(request);
        const response = routed
          ? toPublicChatGPTIds(processed, readChatGPTBrowserSessions(routedEnvironmentId))
          : processed;
        let acknowledged = false;
        try {
          trace("complete-called");
          await activation.complete(response);
          acknowledged = true;
          trace("complete-returned");
        } finally {
          const cleanup = closeCleanupRef.current.get(request.requestId);
          if (cleanup) {
            closeCleanupRef.current.delete(request.requestId);
            if (acknowledged) {
              // Defer guest destruction until the IPC receipt reaches main.
              window.setTimeout(() => {
                void cleanup
                  .run()
                  .catch((error) =>
                    console.warn("[ChatGPT close] Post-ack cleanup failed.", error),
                  );
              }, 25);
            } else closingSessionsRef.current.delete(cleanup.sessionId);
          }
        }
      };
      // Read-only inspection must not wait behind a slow close or guest send.
      if (
        (request.type === "t3.threads" && request.action === "list") ||
        (request.type === "chatgpt.sessions" &&
          (request.action === "list" ||
            request.action === "close_status" ||
            request.action === "bootstrap_title" ||
            request.action === "bootstrap_discover" ||
            request.action === "bootstrap_status" ||
            request.action === "request_attention" ||
            request.action === "attention_status"))
      ) {
        void run().catch(() => undefined);
        return;
      }
      const lanes = deliveryLanesRef.current;
      const environmentId = primaryEnvironment?.environmentId;
      // Existing-recipient operations serialize per browser. A cold/slow guest
      // must not consume every other recipient's finite delivery deadline.
      // Creation and global mutations remain barriers across all active lanes.
      const sessions = environmentId ? readChatGPTBrowserSessions(environmentId) : [];
      const recipient =
        request.type === "chatgpt.sessions" &&
        [
          "read",
          "send",
          "reconcile_send",
          "experimental_evaluate",
          "experimental_native_image_select",
        ].includes(request.action) &&
        request.sessionId
          ? (sessions.find((session) => session.id === request.sessionId) ??
            sessions.find(
              (session) =>
                chatGPTConversationIdFromUrl(
                  getLocalStorageItem(
                    chatGPTBrowserLastUrlKey(environmentId!, session.id),
                    Schema.String,
                  ),
                ) === request.sessionId,
            ))
          : undefined;
      const recipientId =
        request.type === "chatgpt.sessions" &&
        [
          "read",
          "send",
          "reconcile_send",
          "experimental_evaluate",
          "experimental_native_image_select",
        ].includes(request.action)
          ? request.sessionId
          : undefined;
      if (recipientId) {
        const key = `${environmentId}:${recipient?.id ?? recipientId}`;
        const pending = Promise.all([queueRef.current, lanes.get(key)])
          .then(run)
          .catch(() => undefined);
        lanes.set(key, pending);
        void pending.then(() => {
          if (lanes.get(key) === pending) lanes.delete(key);
        });
      } else {
        queueRef.current = Promise.all([
          queueRef.current,
          ...(request.type === "chatgpt.spawn" ? [] : lanes.values()),
        ])
          .then(run)
          .catch(() => undefined);
      }
    });
    // Skip readiness if React runs cleanup before this subscription can receive requests.
    queueMicrotask(() => {
      if (subscribed) void activation.setReady(true).catch(() => undefined);
    });
    return () => {
      subscribed = false;
      void activation.setReady(false).catch(() => undefined);
      unsubscribe();
    };
  }, [activation, ready, primaryEnvironment?.environmentId]);

  return (
    <AgentAttentionToast
      environmentId={primaryEnvironment?.environmentId}
      onDismiss={(attention) => {
        const environmentId = primaryEnvironment?.environmentId;
        return environmentId
          ? queueAgentAttentionDismissal(environmentId, attention)
          : Promise.resolve(false);
      }}
      sessionTitle={(sessionId) => {
        const native = nativeThreadTitle(sessionId);
        if (native) return native;
        const environmentId = primaryEnvironment?.environmentId;
        return environmentId
          ? readChatGPTBrowserSessions(environmentId).find(
              (session) =>
                session.id === sessionId || session.bootstrapIdentity?.publicId === sessionId,
            )?.title
          : undefined;
      }}
      openSession={(attention) => {
        const nativeRef = parseNativeAttentionKey(attention.sessionId);
        if (nativeRef) {
          if (!acknowledgeNativeThreadAttention(attention.sessionId, attention.id)) return false;
          skipNextNativeVisitAcknowledgement(attention.sessionId);
          void navigate({ to: "/$environmentId/$threadId", params: nativeRef });
          return true;
        }
        const environmentId = primaryEnvironment?.environmentId;
        if (!environmentId) return false;
        const entry = readChatGPTBrowserSessions(environmentId).find(
          (session) =>
            session.id === attention.sessionId ||
            session.bootstrapIdentity?.publicId === attention.sessionId,
        );
        if (
          !entry ||
          !acknowledgeChatGPTSessionAttention(
            environmentId,
            entry,
            readChatGPTProviderActivity(environmentId, entry.id),
            attention.id,
          )
        )
          return false;
        setSessionHidden(entry.id, false);
        setSessionSnooze([entry.id], null);
        void navigate({ to: "/browser/$browserSessionId", params: { browserSessionId: entry.id } });
        return true;
      }}
    />
  );
}
