import {
  AlertDialog,
  Button,
  Icon,
  IconButton,
  LayerProvider,
} from "@astryxdesign/core";
import { Theme } from "@astryxdesign/core/theme";
import {
  useCallback,
  useEffect,
  useRef,
  useState,
} from "react";
import type { Task, TaskCommand } from "../../src/core/task";
import type * as recoveryTypes from "../../src/core/synchronization-recovery";
import {
  clampPlannerHorizonStart,
  movePlannerHorizon,
  plannerHorizonDates,
} from "../../src/core/planning";
import type {
  CanonicalState,
  CommandResult,
  Diagnostics,
  ServiceStatus,
} from "../../src/protocol/runtime";
import {
  draftFor,
  type TaskDraft,
} from "./task-editor";
import { HistoryView } from "./history";
import { isStaleRevision } from "./http";
import {
  readCanonicalTasks,
  readCanonicalTasksAfterActivationRollover,
  readDiagnostics,
  readStatus,
  readSynchronizationConflict,
  reconcileRuntimeReminders,
  requiresInitialSynchronizationGate,
  supportsPlannerPullToSync,
  resolveSynchronizationConflict,
  rollForwardRuntimeLocalDay,
  submitTaskCommand,
  triggerSync,
} from "./runtime";
import type {
  PlannerPresenterProps,
  WeekTransitionDirection,
} from "./presentation/shared/planner-date-section";
import {
  ReminderMonitor,
  useReminderClock,
} from "./reminder";
import {
  isRemoteReconciliationActive,
  repositoryStatusPresentation,
} from "./repository-status";
import { SettingsView } from "./settings";
import {
  readAppearanceMode,
  readThemePreset,
  themeFor,
  writeAppearanceMode,
  writeThemePreset,
  type AppearanceMode,
  type ThemePreset,
} from "./appearance";
import {
  formatPlannerHorizonRange,
  millisecondsUntilNextLocalDay,
  todayCivilDate,
} from "./dates";
import {
  type TaskWorkspacePresentation,
  type TaskWorkspaceState,
} from "./task-workspace";
import { useLayoutMode, type LayoutMode } from "./use-layout-mode";
import { DesktopConfiguredApplication } from "./presentation/desktop/configured-application";
import { NarrowConfiguredApplication } from "./presentation/narrow/configured-application";
import { TaskDragProvider } from "./drag";
import { ApplicationShell } from "./presentation/shared/application-shell";
import { SetupView } from "./setup";
import { JigLogo } from "./jig-logo";
import { JigIcon } from "./jig-icons";
import {
  AttentionFeedbackContent,
  SuccessFeedbackContent,
} from "./presentation/shared/feedback-content";
import type { SyncConflictWorkspaceProps } from "./presentation/shared/sync-conflict-content";
import {
  createSyncConflictDraft,
  reduceSyncConflictDraft,
  syncConflictResolution,
  type SyncConflictDraftAction,
  type SyncConflictDraftState,
} from "./sync-conflict-state";
import {
  installNativeActiveListener,
  installNativeBackButtonListener,
} from "./native/app-lifecycle";
import { NativeSystemBars } from "./native/system-bars";
import type { Destination } from "./destinations";
import {
  initialDestinationNavigation,
  navigateDestination as navigateDestinationState,
  previousDestination,
} from "./navigation";
import {
  readGitHubCapabilityStatus,
  readGitHubReconnectState,
  readSetupStatus,
  reconnectGitHub as reconnectGitHubIntent,
  resumeGitHubReconnect,
  resumeGitHubSetup,
  type GitHubReconnectSnapshot,
  type SetupStatus,
} from "./setup-http";
interface PlannerState {
  readonly displayedHorizonStart: string;
}

function initialPlannerState(): PlannerState {
  const today = todayCivilDate();
  return {
    displayedHorizonStart: today,
  };
}

function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

function OnboardingHeader({
  layoutMode,
}: Readonly<{ layoutMode: LayoutMode }>): React.ReactElement {
  return (
    <header
      className={[
        "jig-app-header",
        "jig-app-header-onboarding",
        `jig-app-header-onboarding-${layoutMode}`,
      ].join(" ")}
    >
      <span className="jig-header-brand">
        <span className="jig-brand-logo-wrap" aria-hidden="true">
          <JigLogo />
        </span>
      </span>
    </header>
  );
}

function workspaceTaskId(state: TaskWorkspaceState): string | null {
  return state.mode === "task" ? state.taskId : null;
}

interface ConfiguredAppProps {
  readonly layoutMode: LayoutMode;
  readonly themePreset: ThemePreset;
  readonly appearanceMode: AppearanceMode;
  readonly onThemePresetChange: (value: ThemePreset) => void;
  readonly onAppearanceModeChange: (value: AppearanceMode) => void;
  readonly nativeActiveHandlerRef: React.MutableRefObject<
    () => Promise<void>
  >;
  readonly nativeBackHandlerRef: React.MutableRefObject<() => boolean>;
}

function ConfiguredApp({
  layoutMode,
  themePreset,
  appearanceMode,
  onThemePresetChange,
  onAppearanceModeChange,
  nativeActiveHandlerRef,
  nativeBackHandlerRef,
}: ConfiguredAppProps): React.ReactElement {
  const [, setReminderDeliveryRevision] = useState(0);
  const onReminderNotified = useCallback(() => {
    setReminderDeliveryRevision((revision) => revision + 1);
  }, []);
  const reminderNow = useReminderClock();
  const [destinationNavigation, setDestinationNavigation] = useState(
    initialDestinationNavigation,
  );
  const [destinationTransition, setDestinationTransition] =
    useState<Destination | null>(null);
  const [plannerState, setPlannerState] =
    useState<PlannerState>(initialPlannerState);
  const [todayScrollRequest, setTodayScrollRequest] = useState<number | null>(null);
  const todayScrollSequenceRef = useRef(0);
  const [initialTodayFocusPending, setInitialTodayFocusPending] =
    useState(() => layoutMode === "narrow");
  const [weekTransitionDirection, setWeekTransitionDirection] =
    useState<WeekTransitionDirection | null>(null);
  const [observedToday, setObservedToday] = useState(todayCivilDate);
  const [canonical, setCanonical] = useState<CanonicalState | null>(null);
  const [status, setStatus] = useState<ServiceStatus | null>(null);
  const [diagnostics, setDiagnostics] = useState<Diagnostics | null>(null);
  const [
    synchronizationConflict,
    setSynchronizationConflict,
  ] = useState<recoveryTypes.JigDataConflictCase | null>(null);
  const [syncConflictDraft, setSyncConflictDraft] =
    useState<SyncConflictDraftState | null>(null);
  const [syncConflictError, setSyncConflictError] =
    useState<string | null>(null);
  const [githubReconnectAvailable, setGitHubReconnectAvailable] =
    useState(false);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [operationError, setOperationError] = useState<string | null>(null);
  const [operationConfirmation, setOperationConfirmation] = useState<
    string | null
  >(null);
  const [syncSettled, setSyncSettled] = useState(false);
  const inFlightSyncRef = useRef<Promise<void> | null>(null);
  const observedRemoteSyncRef = useRef(false);
  const [dismissedSyncAttention, setDismissedSyncAttention] = useState<
    string | null
  >(null);
  const [isOperating, setIsOperating] = useState(false);
  const [githubReconnect, setGitHubReconnect] =
    useState<GitHubReconnectSnapshot | null>(null);
  const [showSettingsDiagnostics, setShowSettingsDiagnostics] =
    useState(false);
  const [workspace, setWorkspace] = useState<TaskWorkspaceState>({
    mode: "closed",
  });
  const [deleteTaskId, setDeleteTaskId] = useState<string | null>(null);

  const initialSynchronizationGate = requiresInitialSynchronizationGate();
  const tasks = canonical?.tasks ?? [];
  const planningReady =
    syncSettled &&
    loadError === null &&
    !(
      synchronizationConflict !== null &&
      status?.repository_status.remote.state === "sync-issue"
    );
  useEffect(() => {
    if (!syncSettled) {
      setWorkspace({ mode: "closed" });
      setDeleteTaskId(null);
    }
  }, [syncSettled]);
  const selectedTaskId = workspaceTaskId(workspace);
  const selectedTask =
    selectedTaskId === null
      ? null
      : tasks.find((task) => task.id === selectedTaskId) ?? null;
  const selectedRecurrenceSeries =
    selectedTask?.recurrence_series_id === null ||
    selectedTask?.recurrence_series_id === undefined
      ? null
      : canonical?.recurrences.find(
          (series) =>
            series.id === selectedTask.recurrence_series_id,
        ) ?? null;
  const deleteTask =
    deleteTaskId === null
      ? null
      : tasks.find((task) => task.id === deleteTaskId) ?? null;
  const displayedDates = plannerHorizonDates(
    plannerState.displayedHorizonStart,
  );

  const refreshCanonical = useCallback(async (): Promise<void> => {
    const next = await readCanonicalTasks();
    setCanonical(next);
  }, []);

  const refreshOperationalState = useCallback(
    async (): Promise<Readonly<{
      conflict: recoveryTypes.JigDataConflictCase | null;
      diagnostics: Diagnostics;
    }>> => {
      const [
        nextStatus,
        nextDiagnostics,
        githubCapabilities,
        nextConflict,
      ] = await Promise.all([
        readStatus(),
        readDiagnostics(),
        readGitHubCapabilityStatus(),
        readSynchronizationConflict(),
      ]);
      setStatus(nextStatus);
      setDiagnostics(nextDiagnostics);
      setSynchronizationConflict(nextConflict);
      setGitHubReconnectAvailable(
        githubCapabilities.reconnect_available,
      );
      return { conflict: nextConflict, diagnostics: nextDiagnostics };
    },
    [],
  );

  const updateRepositoryStatus = useCallback(
    (repositoryStatus: ServiceStatus["repository_status"]): void => {
      setStatus((current) =>
        current === null
          ? current
          : {
              ...current,
              repository_status: repositoryStatus,
            },
      );
    },
    [],
  );

  const reconcileNow = useCallback((): Promise<void> => {
    if (inFlightSyncRef.current !== null) return inFlightSyncRef.current;
    const operation = (async (): Promise<void> => {
      setSyncSettled(false);
      setLoadError(null);
      try {
        updateRepositoryStatus(await triggerSync());
        await Promise.all([refreshCanonical(), refreshOperationalState()]);
      } catch (error) {
        setLoadError(errorMessage(error));
        throw error;
      } finally {
        observedRemoteSyncRef.current = false;
        setWorkspace({ mode: "closed" });
        setSyncSettled(true);
      }
    })().finally(() => {
      inFlightSyncRef.current = null;
    });
    inFlightSyncRef.current = operation;
    return operation;
  }, [refreshCanonical, refreshOperationalState, updateRepositoryStatus]);


  const applyObservedLocalDay = useCallback(
    (nextToday: string): void => {
      if (nextToday === observedToday) {
        return;
      }
      setWeekTransitionDirection(null);
      setPlannerState((current) => {
        const nextStart =
          current.displayedHorizonStart === observedToday
            ? nextToday
            : clampPlannerHorizonStart(
                current.displayedHorizonStart,
                nextToday,
              );
        return nextStart === current.displayedHorizonStart
          ? current
          : { displayedHorizonStart: nextStart };
      });
      setObservedToday(nextToday);
    },
    [observedToday],
  );

  const load = useCallback(async (): Promise<void> => {
    setLoadError(null);
    setSyncSettled(false);
    try {
      await refreshCanonical();
      if (initialSynchronizationGate) {
        await reconcileNow();
      } else {
        const observed = await refreshOperationalState();
        observedRemoteSyncRef.current =
          isRemoteReconciliationActive(observed.diagnostics);
        setSyncSettled(!observedRemoteSyncRef.current);
      }
    } catch (error) {
      setLoadError(errorMessage(error));
      setSyncSettled(true);
    }
  }, [initialSynchronizationGate, reconcileNow, refreshCanonical, refreshOperationalState]);

  useEffect(() => {
    void load();
  }, [load]);

  useEffect(() => {
    const interval = window.setInterval(() => {
      void readStatus()
        .then(setStatus)
        .catch(() => undefined);
    }, 15_000);
    return () => window.clearInterval(interval);
  }, []);
  useEffect(() => {
    let disposed = false;
    let reading = false;
    const poll = async (): Promise<void> => {
      if (reading || inFlightSyncRef.current !== null) return;
      reading = true;
      try {
        const nextDiagnostics = await readDiagnostics();
        if (disposed) return;
        setDiagnostics(nextDiagnostics);
        if (isRemoteReconciliationActive(nextDiagnostics)) {
          observedRemoteSyncRef.current = true;
          setSyncSettled(false);
        } else if (observedRemoteSyncRef.current) {
          await Promise.all([
            refreshCanonical(),
            refreshOperationalState(),
          ]);
          if (disposed) return;
          observedRemoteSyncRef.current = false;
          setWorkspace({ mode: "closed" });
          setSyncSettled(true);
        }
      } catch (error) {
        if (!disposed && observedRemoteSyncRef.current) {
          setLoadError(errorMessage(error));
        }
      } finally {
        reading = false;
      }
    };
    const interval = window.setInterval(() => { void poll(); }, 3_000);
    return () => {
      disposed = true;
      window.clearInterval(interval);
    };
  }, [refreshCanonical, refreshOperationalState]);
  useEffect(() => {
    const onOnline = (): void => {
      void reconcileNow().catch(() => undefined);
    };
    window.addEventListener("online", onOnline);
    return () => {
      window.removeEventListener("online", onOnline);
    };
  }, [reconcileNow]);


  const activateConfiguredRuntime = useCallback(
    async (): Promise<void> => {
      const nextToday = todayCivilDate();
      if (nextToday !== observedToday) {
        await rollForwardRuntimeLocalDay();
        applyObservedLocalDay(nextToday);
      }

      await resumeGitHubReconnect();

      const preSyncCanonical =
        await readCanonicalTasksAfterActivationRollover();

      await reconcileRuntimeReminders(
        preSyncCanonical.tasks,
        new Date(),
      );

      await reconcileNow();
    },
    [applyObservedLocalDay, observedToday, reconcileNow],
  );

  const handleNativeActive = useCallback(async (): Promise<void> => {
    setSyncSettled(false);
    setLoadError(null);
    setWorkspace({ mode: "closed" });
    setDeleteTaskId(null);
    try {
      await activateConfiguredRuntime();
    } catch (error) {
      try {
        await refreshCanonical();
        setSyncSettled(true);
      } catch {
        // Keep edits gated when the local snapshot cannot be refreshed.
      }
      setLoadError(
        `Jig could not refresh after Android resumed: ${errorMessage(error)}.`,
      );
    }
  }, [activateConfiguredRuntime, refreshCanonical]);

  useEffect(() => {
    nativeActiveHandlerRef.current = handleNativeActive;
    return () => {
      if (nativeActiveHandlerRef.current === handleNativeActive) {
        nativeActiveHandlerRef.current = async () => undefined;
      }
    };
  }, [handleNativeActive, nativeActiveHandlerRef]);

  useEffect(() => {
    let cancelled = false;
    let boundaryTimer: number | null = null;

    const checkLocalDay = async (): Promise<boolean> => {
      const nextToday = todayCivilDate();
      if (nextToday === observedToday) {
        return false;
      }

      applyObservedLocalDay(nextToday);

      try {
        await refreshCanonical();
      } catch (error) {
        if (!cancelled) {
          setOperationError(
            `Jig could not refresh after the local day changed: ${errorMessage(error)}. Reload the application.`,
          );
        }
      }
      return true;
    };

    const scheduleBoundary = (): void => {
      boundaryTimer = window.setTimeout(() => {
        void checkLocalDay().then((changed) => {
          if (!cancelled && !changed) {
            scheduleBoundary();
          }
        });
      }, millisecondsUntilNextLocalDay() + 50);
    };

    const onFocus = (): void => {
      void checkLocalDay();
    };
    const onVisibility = (): void => {
      if (document.visibilityState === "visible") {
        void checkLocalDay();
      }
    };

    scheduleBoundary();
    window.addEventListener("focus", onFocus);
    document.addEventListener("visibilitychange", onVisibility);

    return () => {
      cancelled = true;
      if (boundaryTimer !== null) {
        window.clearTimeout(boundaryTimer);
      }
      window.removeEventListener("focus", onFocus);
      document.removeEventListener("visibilitychange", onVisibility);
    };
  }, [applyObservedLocalDay, observedToday, refreshCanonical]);

  const runCommand = useCallback(
    async (command: TaskCommand): Promise<CommandResult | null> => {
      if (canonical === null || !planningReady || isOperating) {
        return null;
      }

      setOperationError(null);
      setOperationConfirmation(null);
      setIsOperating(true);
      try {
        const result = await submitTaskCommand(command, canonical.revision);
        try {
          await refreshCanonical();
        } catch (refreshError) {
          setOperationError(
            `Saved locally, but Jig could not refresh the view: ${errorMessage(refreshError)}. Reload the application.`,
          );
        }
        void readStatus().then(setStatus).catch(() => undefined);
        return result;
      } catch (error) {
        if (isStaleRevision(error)) {
          try {
            await refreshCanonical();
          } catch {
            // Keep the original concurrency failure visible.
          }
          setOperationError(
            "This view was out of date. Jig reloaded canonical Tasks; review your change and submit it again.",
          );
          return null;
        }

        setOperationError(errorMessage(error));
        return null;
      } finally {
        setIsOperating(false);
      }
    },
    [canonical, planningReady, isOperating, refreshCanonical],
  );

  const toggleComplete = useCallback(
    async (task: Task): Promise<boolean> => {
      const completing = task.completed_at === null;
      const changed =
        (await runCommand(
          completing
            ? { type: "complete", task_id: task.id }
            : { type: "reopen", task_id: task.id },
        )) !== null;
      if (changed) {
        setOperationConfirmation(completing ? "Task completed" : "Task reopened");
        setWorkspace((current) =>
          workspaceTaskId(current) === task.id
            ? { mode: "closed" }
            : current,
        );
      }
      return changed;
    },
    [runCommand],
  );

  const moveTaskExact = useCallback(
    async (
      taskId: string,
      destinationDate: string,
      destinationIndex: number,
    ): Promise<boolean> =>
      (await runCommand({
        type: "move",
        task_id: taskId,
        destination_date: destinationDate,
        destination_index: destinationIndex,
      })) !== null,
    [runCommand],
  );

  const setPriority = useCallback(
    async (task: Task, priority: Task["priority"]): Promise<boolean> =>
      (await runCommand({
        type: "edit",
        task_id: task.id,
        changes: { priority },
      })) !== null,
    [runCommand],
  );

  const selectTask = useCallback((task: Task): void => {
    setOperationError(null);
    const recurrenceSeries =
      task.recurrence_series_id === null
        ? null
        : canonical?.recurrences.find(
            (series) => series.id === task.recurrence_series_id,
          ) ?? null;
    setWorkspace({
      mode: "task",
      taskId: task.id,
      draft: draftFor(task, task.scheduled_date, recurrenceSeries),
    });
  }, [canonical?.recurrences]);

  const openCreate = useCallback((date: string): void => {
    if (!planningReady) return;
    setOperationError(null);
    setWorkspace({
      mode: "create",
      originatingDate: date,
      draft: draftFor(null, date),
    });
  }, [planningReady]);

  const requestDelete = useCallback((task: Task): void => {
    if (planningReady) setDeleteTaskId(task.id);
  }, [planningReady]);

  const saveWorkspace = useCallback(
    async (command: TaskCommand): Promise<boolean> => {
      const workspaceMode = workspace.mode;
      const result = await runCommand(command);
      if (result === null || !("task" in result)) {
        return false;
      }
      setWorkspace({ mode: "closed" });
      setOperationConfirmation(
        workspaceMode === "create" ? "Task added" : "Task saved",
      );
      return true;
    },
    [runCommand, workspace.mode],
  );

  const closeWorkspace = useCallback((): void => {
    setWorkspace({ mode: "closed" });
  }, []);

  const dismissOperationConfirmation = useCallback((): void => {
    setOperationConfirmation(null);
  }, []);

  const changeWorkspaceDraft = useCallback((draft: TaskDraft): void => {
    if (!planningReady) return;
    setWorkspace((current) =>
      current.mode === "task" || current.mode === "create"
        ? { ...current, draft }
        : current,
    );
  }, [planningReady]);

  const navigateDestination = useCallback((next: Destination): void => {
    if (destinationNavigation.current !== next) {
      setDestinationTransition(next);
    }
    setDestinationNavigation((current) =>
      navigateDestinationState(current, next),
    );
    setWorkspace({ mode: "closed" });
  }, [destinationNavigation]);

  const handleBack = useCallback((): boolean => {
    if (syncConflictDraft !== null) {
      if (!isOperating) {
        setSyncConflictDraft(null);
        setSyncConflictError(null);
      }
      return true;
    }

    if (deleteTaskId !== null) {
      if (!isOperating) {
        setDeleteTaskId(null);
      }
      return true;
    }

    if (workspace.mode !== "closed") {
      closeWorkspace();
      return true;
    }

    const previous = previousDestination(destinationNavigation);
    if (previous === null) {
      return false;
    }

    setDestinationTransition(previous.current);
    setDestinationNavigation(previous);
    return true;
  }, [
    closeWorkspace,
    deleteTaskId,
    destinationNavigation,
    isOperating,
    syncConflictDraft,
    workspace.mode,
  ]);

  useEffect(() => {
    nativeBackHandlerRef.current = handleBack;
    return () => {
      if (nativeBackHandlerRef.current === handleBack) {
        nativeBackHandlerRef.current = () => false;
      }
    };
  }, [handleBack, nativeBackHandlerRef]);

  const destination = destinationNavigation.current;

  const syncNow = useCallback(async (): Promise<void> => {
    if (isOperating) {
      return;
    }
    setIsOperating(true);
    setOperationError(null);
    try {
      await reconcileNow();
    } catch (error) {
      setOperationError(errorMessage(error));
    } finally {
      setIsOperating(false);
    }
  }, [isOperating, reconcileNow]);

  const openSynchronizationConflict = useCallback(
    async (): Promise<void> => {
      if (isOperating) return;
      setIsOperating(true);
      setOperationError(null);
      setSyncConflictError(null);
      try {
        const current = await readSynchronizationConflict();
        setSynchronizationConflict(current);
        if (current === null) {
          setOperationError(
            "No current semantic synchronization conflict is available.",
          );
          return;
        }
        setWorkspace({ mode: "closed" });
        setSyncConflictDraft(createSyncConflictDraft(current));
      } catch (error) {
        setOperationError(errorMessage(error));
      } finally {
        setIsOperating(false);
      }
    },
    [isOperating],
  );

  const cancelSynchronizationConflict = useCallback((): void => {
    if (isOperating) return;
    setSyncConflictDraft(null);
    setSyncConflictError(null);
  }, [isOperating]);

  const updateSynchronizationConflictDraft = useCallback(
    (action: SyncConflictDraftAction): void => {
      setSyncConflictDraft((current) =>
        current === null
          ? current
          : reduceSyncConflictDraft(current, action),
      );
    },
    [],
  );

  const copySynchronizationConflictDetails = useCallback(
    (value: string): void => {
      void navigator.clipboard.writeText(value).catch((error) => {
        setSyncConflictError(
          "Jig could not copy the technical details: " +
            errorMessage(error),
        );
      });
    },
    [],
  );

  const useSynchronizationConflictResolution = useCallback(
    async (): Promise<void> => {
      if (syncConflictDraft === null || isOperating) return;
      const resolution = syncConflictResolution(syncConflictDraft);
      if (resolution === null) {
        setSyncConflictError(
          "Complete every conflict choice and required Task-order review before continuing.",
        );
        return;
      }

      setIsOperating(true);
      setSyncConflictError(null);
      setOperationError(null);
      try {
        const repositoryStatus =
          await resolveSynchronizationConflict(resolution);
        updateRepositoryStatus(repositoryStatus);
        await refreshCanonical();
        const { conflict: nextConflict } = await refreshOperationalState();
        if (nextConflict === null) {
          setSyncConflictDraft(null);
          setSynchronizationConflict(null);
          setOperationConfirmation("Sync conflict resolved");
          return;
        }

        setSyncConflictDraft(createSyncConflictDraft(nextConflict));
        setSyncConflictError(
          "Synchronization changed while you were resolving it. Review the refreshed conflict before confirming.",
        );
      } catch (error) {
        setSyncConflictError(errorMessage(error));
        await refreshOperationalState().catch(() => null);
      } finally {
        setIsOperating(false);
      }
    },
    [
      isOperating,
      refreshCanonical,
      refreshOperationalState,
      syncConflictDraft,
      updateRepositoryStatus,
    ],
  );

  const reconnectGitHub = useCallback(async (): Promise<void> => {
    if (isOperating) {
      return;
    }
    setIsOperating(true);
    setOperationError(null);
    try {
      const snapshot = await reconnectGitHubIntent();
      setGitHubReconnect(snapshot);
      if (snapshot.error !== null) {
        setOperationError(snapshot.error);
      }
    } catch (error) {
      setGitHubReconnect(null);
      setOperationError(errorMessage(error));
    } finally {
      setIsOperating(false);
    }
  }, [isOperating]);

  useEffect(() => {
    if (githubReconnect === null) {
      return;
    }

    let disposed = false;
    const observe = async (): Promise<void> => {
      try {
        const snapshot = await readGitHubReconnectState();
        if (disposed) {
          return;
        }
        if (snapshot.state === "initial") {
          setGitHubReconnect(null);
          await refreshOperationalState();
          return;
        }
        setGitHubReconnect(snapshot);
        if (snapshot.state === "attention" && snapshot.error !== null) {
          setOperationError(snapshot.error);
        }
      } catch {
        // The next observation or ordinary status refresh will retry.
      }
    };

    void observe();
    const interval = window.setInterval(() => {
      void observe();
    }, 1_000);

    return () => {
      disposed = true;
      window.clearInterval(interval);
    };
  }, [githubReconnect !== null, refreshOperationalState]);

  const requestPreviousWeek = useCallback((): void => {
    setWeekTransitionDirection(null);
    const today = todayCivilDate();
    setPlannerState((current) => ({
      displayedHorizonStart: movePlannerHorizon(
        current.displayedHorizonStart,
        today,
        -7,
      ),
    }));
  }, []);

  const requestNextWeek = useCallback((): void => {
    setWeekTransitionDirection(null);
    const today = todayCivilDate();
    setPlannerState((current) => ({
      displayedHorizonStart: movePlannerHorizon(
        current.displayedHorizonStart,
        today,
        7,
      ),
    }));
  }, []);

  const goToToday = useCallback((): void => {
    const today = todayCivilDate();
    const horizonChanged =
      plannerState.displayedHorizonStart !== today;

    setWeekTransitionDirection(
      layoutMode === "desktop" && horizonChanged ? "today" : null,
    );
    if (horizonChanged) {
      setPlannerState({
        displayedHorizonStart: today,
      });
    }
    if (layoutMode === "narrow") {
      todayScrollSequenceRef.current += 1;
      setTodayScrollRequest(todayScrollSequenceRef.current);
    }
  }, [layoutMode, plannerState.displayedHorizonStart]);
  const clearInitialTodayFocus = useCallback((): void => {
    setInitialTodayFocusPending(false);
  }, []);

  const clearTodayScrollRequest = useCallback((): void => {
    setTodayScrollRequest(null);
  }, []);

  const repositoryStatus = repositoryStatusPresentation(status, {
    initialSync: !syncSettled && loadError === null,
  });

  useEffect(() => {
    if (repositoryStatus.key !== "sync-issue") {
      setDismissedSyncAttention(null);
    }
  }, [repositoryStatus.key]);

  const statusClassName =
    `jig-status-control jig-status-${repositoryStatus.key}`;
  const statusIcon = !syncSettled && loadError === null ? (
    <span className="jig-status-loader" aria-hidden="true">
      <JigIcon name="refresh" color="inherit" size="md" />
    </span>
  ) : (
    <Icon
      icon={repositoryStatus.icon}
      color={repositoryStatus.iconColor}
    />
  );
  const statusControl = (
    <Button
      label={repositoryStatus.label}
      variant="ghost"
      size="sm"
      icon={statusIcon}
      onClick={() => navigateDestination("settings")}
      className={statusClassName}
    />
  );
  const compactStatusControl = (
    <IconButton
      label={repositoryStatus.label}
      variant="ghost"
      size="sm"
      icon={statusIcon}
      onClick={() => navigateDestination("settings")}
      className={`jig-status-indicator jig-status-${repositoryStatus.key}`}
    />
  );

  const durableBanner =
    operationError !== null && workspace.mode === "closed" ? (
    <AttentionFeedbackContent
      status="error"
      title="Jig could not complete the operation"
      message={operationError}
      container="section"
      onDismiss={() => setOperationError(null)}
    />
  ) : loadError !== null && canonical !== null ? (
    <AttentionFeedbackContent
      status="error"
      title="Jig could not refresh planning data"
      message={loadError}
      container="section"
      action={
        <Button
          label="Retry"
          variant="secondary"
          size="sm"
          onClick={() => { void handleNativeActive(); }}
        />
      }
    />
  ) : repositoryStatus.key === "sync-issue" &&
    destination !== "settings" &&
    dismissedSyncAttention !== repositoryStatus.message ? (
    <AttentionFeedbackContent
      status="warning"
      title="Sync needs attention"
      message={repositoryStatus.message}
      container="section"
      onDismiss={() => setDismissedSyncAttention(repositoryStatus.message)}
      action={
        <Button
          label="Open Settings"
          variant="secondary"
          size="sm"
          onClick={() => navigateDestination("settings")}
        />
      }
    />
  ) : null;

  const operationConfirmationView =
    operationConfirmation === null ? null : (
      <SuccessFeedbackContent
        message={operationConfirmation}
        onDismiss={dismissOperationConfirmation}
      />
    );

  const workspacePresentation: TaskWorkspacePresentation | null =
    workspace.mode === "closed"
      ? null
      : workspace.mode === "create"
        ? !planningReady ? null : {
            mode: "create",
            originatingDate: workspace.originatingDate,
            draft: workspace.draft,
          }
        : selectedTask === null
          ? null
          : {
              mode: "task",
              task: selectedTask,
              draft: workspace.draft,
            };

  const dismissWorkspaceFromContent = useCallback(
    (event: React.PointerEvent<HTMLDivElement>): void => {
      if (workspace.mode === "closed") {
        return;
      }
      const target = event.target;
      if (
        target instanceof Element &&
        target.closest(".jig-task-card, .jig-history-task-row, .jig-task-menu")
      ) {
        return;
      }
      closeWorkspace();
    },
    [closeWorkspace, workspace.mode],
  );

  const planner: PlannerPresenterProps | null =
    canonical === null
      ? null
      : {
          isReadOnly: !planningReady,
          focusCurrentDayOnMount: initialTodayFocusPending,
          onInitialTodayFocusHandled: clearInitialTodayFocus,
          todayScrollRequest,
          onTodayScrollHandled: clearTodayScrollRequest,
          weekTransitionDirection,
          tasks,
          recurrences: canonical.recurrences,
          now: reminderNow,
          displayedDates,
          selectedTask,
          onSelectTask: selectTask,
          onAdd: openCreate,
          onEdit: selectTask,
          onToggleComplete: toggleComplete,
          onSetPriority: setPriority,
          onDelete: requestDelete,
          onMove: moveTaskExact,
        };

  const content =
    canonical === null ? (
      <div
        className="jig-loading"
        role="status"
        aria-label={loadError === null ? "Loading local planning data" : undefined}
      >
        {loadError !== null ? (
          <>
            <AttentionFeedbackContent
              status="error"
              title="Jig could not load local planning data"
              message={loadError}
                            />
            <Button
              label="Retry"
              variant="primary"
              onClick={() => {
                void load();
              }}
            />
          </>
        ) : null}
      </div>
    ) : destination === "history" ? (
      <HistoryView
        isReadOnly={!planningReady}
        tasks={tasks}
        onSelect={selectTask}
        onEdit={selectTask}
        onReopen={toggleComplete}
        onSetPriority={setPriority}
        onDelete={requestDelete}
      />
    ) : (
      <SettingsView
        themePreset={themePreset}
        appearanceMode={appearanceMode}
        status={status}
        diagnostics={diagnostics}
        isOperating={isOperating}
        githubReconnectAvailable={githubReconnectAvailable}
        githubReconnect={githubReconnect}
        synchronizationConflictAvailable={
          synchronizationConflict !== null
        }
        onThemePresetChange={onThemePresetChange}
        onAppearanceModeChange={onAppearanceModeChange}
        onSync={syncNow}
        onReconnectGitHub={reconnectGitHub}
        onResolveSynchronizationConflict={
          openSynchronizationConflict
        }
        showDiagnostics={showSettingsDiagnostics}
        onShowDiagnosticsChange={setShowSettingsDiagnostics}
      />
    );


  const syncConflictWorkspace: SyncConflictWorkspaceProps | null =
    syncConflictDraft === null
      ? null
      : {
          isOpen: true,
          state: syncConflictDraft,
          error: syncConflictError,
          isResolving: isOperating,
          onAction: updateSynchronizationConflictDraft,
          onCopyTechnicalDetails:
            copySynchronizationConflictDetails,
          onCancel: cancelSynchronizationConflict,
          onResolve: useSynchronizationConflictResolution,
        };

  const configuredPresentation =
    layoutMode === "desktop" ? (
      <DesktopConfiguredApplication
        isReconciling={!syncSettled && loadError === null}
        isReadOnly={!planningReady}
        destination={destination}
        weekLabel={formatPlannerHorizonRange(
          plannerState.displayedHorizonStart,
        )}
        canGoPrevious={
          plannerState.displayedHorizonStart > todayCivilDate()
        }
        statusControl={statusControl}
        compactStatusControl={compactStatusControl}
        onHome={() => navigateDestination("planner")}
        onPreviousWeek={requestPreviousWeek}
        onToday={goToToday}
        onNextWeek={requestNextWeek}
        onAdd={() => openCreate(todayCivilDate())}
        isTaskEditingReady={planningReady}
        onNavigate={navigateDestination}
        content={content}
        planner={planner}
        durableFeedback={durableBanner}
        transientFeedback={operationConfirmationView}
        workspace={workspacePresentation}
        syncConflictWorkspace={syncConflictWorkspace}
        destinationTransition={destinationTransition}
        onContentPointerDown={dismissWorkspaceFromContent}
        externalError={operationError}
        isSaving={isOperating}
        recurrenceSeries={selectedRecurrenceSeries}
        onDraftChange={changeWorkspaceDraft}
        onSave={saveWorkspace}
        onDelete={requestDelete}
        onToggleComplete={toggleComplete}
        onClose={closeWorkspace}
      />
    ) : (
      <NarrowConfiguredApplication
        isReconciling={!syncSettled && loadError === null}
        isReadOnly={!planningReady}
        pullToSyncEnabled={supportsPlannerPullToSync()}
        onPullToSync={() => { void syncNow(); }}
        destination={destination}
        weekLabel={formatPlannerHorizonRange(
          plannerState.displayedHorizonStart,
        )}
        canGoPrevious={
          plannerState.displayedHorizonStart > todayCivilDate()
        }
        statusControl={statusControl}
        compactStatusControl={compactStatusControl}
        onHome={() => navigateDestination("planner")}
        onPreviousWeek={requestPreviousWeek}
        onToday={goToToday}
        onNextWeek={requestNextWeek}
        onAdd={() => openCreate(todayCivilDate())}
        isTaskEditingReady={planningReady}
        onNavigate={navigateDestination}
        content={content}
        planner={planner}
        durableFeedback={durableBanner}
        transientFeedback={operationConfirmationView}
        workspace={workspacePresentation}
        syncConflictWorkspace={syncConflictWorkspace}
        destinationTransition={destinationTransition}
        onContentPointerDown={dismissWorkspaceFromContent}
        externalError={operationError}
        isSaving={isOperating}
        recurrenceSeries={selectedRecurrenceSeries}
        onDraftChange={changeWorkspaceDraft}
        onSave={saveWorkspace}
        onDelete={requestDelete}
        onToggleComplete={toggleComplete}
        onClose={closeWorkspace}
      />
    );

  return (
    <>
      <TaskDragProvider
        enabled={planningReady}
        tasks={tasks}
        recurrences={canonical?.recurrences ?? []}
        now={reminderNow}
        onMove={moveTaskExact}
      >
        {configuredPresentation}
      </TaskDragProvider>
        <AlertDialog
          isOpen={deleteTask !== null}
          onOpenChange={(open) => {
            if (!open && !isOperating) {
              setDeleteTaskId(null);
            }
          }}
          title="Delete task?"
          description={
            deleteTask === null
              ? "This permanently removes the Task."
              : `Delete “${deleteTask.title}”? This cannot be undone in Jig.`
          }
          actionLabel="Delete task"
          cancelLabel="Cancel"
          actionVariant="destructive"
          isActionLoading={isOperating}
          onAction={async () => {
            if (deleteTask === null) {
              return;
            }
            const deleted = await runCommand({
              type: "delete",
              task_id: deleteTask.id,
            });
            if (deleted !== null) {
              const deletedId = deleteTask.id;
              setDeleteTaskId(null);
              setWorkspace((current) =>
                workspaceTaskId(current) === deletedId
                  ? { mode: "closed" }
                  : current,
              );
            }
          }}
        />

        <ReminderMonitor
          tasks={tasks}
          now={reminderNow}
          onReminderNotified={onReminderNotified}
        />
    </>
  );
}


export function App(): React.ReactElement {
  const layoutMode = useLayoutMode();
  const [setupStatus, setSetupStatus] = useState<SetupStatus | null>(null);
  const [setupError, setSetupError] = useState<string | null>(null);
  const [
    setupProviderContinuationRevision,
    setSetupProviderContinuationRevision,
  ] = useState(0);
  const [themePreset, setThemePreset] =
    useState<ThemePreset>(readThemePreset);
  const [appearanceMode, setAppearanceMode] =
    useState<AppearanceMode>(readAppearanceMode);

  const nativeActiveHandlerRef = useRef<() => Promise<void>>(
    async () => undefined,
  );
  const nativeBackHandlerRef = useRef<() => boolean>(() => false);

  const refreshSetup = useCallback(async (): Promise<void> => {
    setSetupError(null);
    try {
      setSetupStatus(await readSetupStatus());
    } catch (error) {
      setSetupError(errorMessage(error));
    }
  }, []);

  useEffect(() => {
    void refreshSetup();
  }, [refreshSetup]);


  const handleBootstrapNativeActive = useCallback(
    async (): Promise<void> => {
      try {
        await resumeGitHubSetup();
        await refreshSetup();
        setSetupProviderContinuationRevision(
          (revision) => revision + 1,
        );
      } catch (error) {
        setSetupError(errorMessage(error));
      }
    },
    [refreshSetup],
  );

  useEffect(() => {
    if (setupStatus?.mode === "configured") {
      return;
    }
    nativeActiveHandlerRef.current = handleBootstrapNativeActive;
    nativeBackHandlerRef.current = () => false;
  }, [handleBootstrapNativeActive, setupStatus?.mode]);

  useEffect(() => {
    let disposed = false;
    let removeActive: (() => Promise<void>) | null = null;
    let removeBack: (() => Promise<void>) | null = null;

    void Promise.all([
      installNativeActiveListener(() => {
        void nativeActiveHandlerRef.current();
      }),
      installNativeBackButtonListener(
        () => nativeBackHandlerRef.current(),
      ),
    ]).then(([nextRemoveActive, nextRemoveBack]) => {
      if (disposed) {
        void nextRemoveActive();
        void nextRemoveBack();
        return;
      }
      removeActive = nextRemoveActive;
      removeBack = nextRemoveBack;
    });

    return () => {
      disposed = true;
      if (removeActive !== null) {
        void removeActive();
      }
      if (removeBack !== null) {
        void removeBack();
      }
    };
  }, []);

  const changeThemePreset = (value: ThemePreset): void => {
    setThemePreset(value);
    writeThemePreset(value);
  };
  const changeAppearanceMode = (value: AppearanceMode): void => {
    setAppearanceMode(value);
    writeAppearanceMode(value);
  };

  const bootstrapBody =
    setupStatus?.mode === "bootstrap" ? (
      <SetupView
        status={setupStatus}
        layoutMode={layoutMode}
        providerContinuationRevision={setupProviderContinuationRevision}
      />
    ) : (
      <div className="jig-loading">
        {setupError === null ? (
          <p>Opening Jig…</p>
        ) : (
          <>
            <AttentionFeedbackContent
              status="error"
              title="Jig could not open"
              message={setupError}
                    />
            <Button
              label="Retry"
              variant="primary"
              onClick={() => {
                void refreshSetup();
              }}
            />
          </>
        )}
      </div>
    );

  return (
    <Theme theme={themeFor(themePreset)} mode={appearanceMode}>
      <NativeSystemBars />
      <LayerProvider>
        {setupStatus?.mode === "configured" ? (
          <ConfiguredApp
            layoutMode={layoutMode}
            themePreset={themePreset}
            appearanceMode={appearanceMode}
            onThemePresetChange={changeThemePreset}
            onAppearanceModeChange={changeAppearanceMode}
            nativeActiveHandlerRef={nativeActiveHandlerRef}
            nativeBackHandlerRef={nativeBackHandlerRef}
          />
        ) : (
          <ApplicationShell topNav={<OnboardingHeader layoutMode={layoutMode} />}>
            <div className="jig-content-frame jig-content-frame-onboarding">
              <div className="jig-content">{bootstrapBody}</div>
            </div>
          </ApplicationShell>
        )}
      </LayerProvider>
    </Theme>
  );
}
