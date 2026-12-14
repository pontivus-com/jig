import { describe, expect, it } from "vitest";
import type {
  Diagnostics,
  RepositorySynchronizationStatus,
  ServiceStatus,
} from "../../src/protocol/runtime";
import {
  isRemoteReconciliationActive,
  localGitStatusPresentation,
  planningDataHomePresentation,
  remoteGitStatusPresentation,
  repositoryStatusPresentation,
} from "../../ui/src/repository-status";

function synchronizationDiagnostic(
  phase: Diagnostics["synchronization"]["phase"],
  lineage: Diagnostics["synchronization"]["lineage"],
  reason: Diagnostics["synchronization"]["reason"] = null,
): Diagnostics {
  return {
    service_healthy: true,
    sqlite_available: true,
    sqlite_schema_version: 1,
    repository_path: "/tmp/jig",
    portable_format_version: 1,
    repository_adapter_healthy: true,
    synchronization: {
      phase,
      lineage,
      reason,
      retryable: null,
      attempt_count: 1,
      last_attempt_at: null,
      next_retry_at: null,
      local_head: null,
      remote_head: null,
      last_adopted_head: null,
      remote_name: "origin",
      remote_location: "https://github.com/example/planning.git",
      recovery_attempted: false,
      recovery_outcome: null,
      error_summary: null,
    },
  };
}

describe("remote reconciliation observation", () => {
  it("gates a proved remote adoption or divergence recovery", () => {
    expect(isRemoteReconciliationActive(synchronizationDiagnostic("adopt-remote", "remote-ahead"))).toBe(true);
    expect(isRemoteReconciliationActive(synchronizationDiagnostic("recover-divergence", "diverged"))).toBe(true);
    expect(isRemoteReconciliationActive(synchronizationDiagnostic("observe-remote", "remote-ahead"))).toBe(false);
  });

  it("releases after a classified outcome or local-only work", () => {
    expect(isRemoteReconciliationActive(synchronizationDiagnostic("idle", "equal"))).toBe(false);
    expect(isRemoteReconciliationActive(synchronizationDiagnostic("export-local", "local-ahead"))).toBe(false);
    expect(isRemoteReconciliationActive(synchronizationDiagnostic("recover-divergence", "diverged", "semantic-conflict"))).toBe(false);
  });
});

function status(
  repository_status: RepositorySynchronizationStatus,
): ServiceStatus {
  return {
    ready: true,
    repository_path: "/tmp/jig",
    repository_status,
  };
}

function configured(
  remoteState: "pending" | "retrying" | "synchronized" | "sync-issue",
  localGit: "pending" | "committed" | "issue" = "committed",
): ServiceStatus {
  return status({
    local_git: localGit,
    remote: {
      state: remoteState,
      remote_name: "origin",
      remote_location: "https://github.com/example/planning.git",
    },
  });
}

function localOnly(
  localGit: "pending" | "committed" | "issue" = "committed",
): ServiceStatus {
  return status({
    local_git: localGit,
    remote: {
      state: "not-configured",
      remote_name: null,
      remote_location: null,
    },
  });
}

describe("repository status presentation", () => {
  it("projects healthy repository continuity into user-level states", () => {
    expect(repositoryStatusPresentation(localOnly())).toMatchObject({
      key: "local-only",
      label: "Local only",
      icon: "success",
      iconColor: "success",
    });
    expect(
      repositoryStatusPresentation(configured("synchronized")),
    ).toMatchObject({
      key: "synchronized",
      label: "Up to date",
      icon: "success",
      iconColor: "success",
    });
  });

  it("keeps exact local and remote Git facts available for diagnostics", () => {
    expect(
      localGitStatusPresentation(configured("sync-issue")),
    ).toMatchObject({
      label: "Committed",
    });
    expect(
      remoteGitStatusPresentation(configured("sync-issue")),
    ).toMatchObject({
      label: "Sync issue",
      remoteName: "origin",
      remoteLocation: "https://github.com/example/planning.git",
    });
    expect(
      repositoryStatusPresentation(configured("sync-issue")),
    ).toMatchObject({
      key: "sync-issue",
      label: "Needs attention",
      message: "Saved locally · Sync needs attention.",
    });
  });

  it("projects local repository snapshot failure without Git vocabulary", () => {
    expect(
      repositoryStatusPresentation(configured("pending", "issue")),
    ).toMatchObject({
      key: "sync-issue",
      label: "Needs attention",
      iconColor: "error",
    });
    expect(
      localGitStatusPresentation(configured("pending", "issue")),
    ).toMatchObject({
      label: "Local Git issue",
    });
  });

  it("escalates remote sync failure above a pending local snapshot", () => {
    expect(
      repositoryStatusPresentation(configured("sync-issue", "pending")),
    ).toMatchObject({
      key: "sync-issue",
      label: "Needs attention",
      icon: "error",
      iconColor: "error",
    });
  });

  it("uses one Syncing state while retaining exact pending/retrying diagnostics", () => {
    expect(repositoryStatusPresentation(configured("pending"))).toMatchObject({
      key: "pending",
      label: "Syncing",
      icon: "info",
      iconColor: "secondary",
    });
    expect(repositoryStatusPresentation(configured("retrying"))).toMatchObject({
      key: "retrying",
      label: "Syncing",
      icon: "info",
      iconColor: "secondary",
    });
    expect(remoteGitStatusPresentation(configured("retrying"))).toMatchObject({
      label: "Retrying",
    });
    expect(repositoryStatusPresentation(null)).toMatchObject({
      key: "unknown",
      label: "Status",
      iconColor: "secondary",
    });
    expect(
      repositoryStatusPresentation(configured("pending"), {
        initialSync: true,
      }),
    ).toMatchObject({
      key: "pending",
      label: "Reconciling",
      icon: "info",
      iconColor: "secondary",
    });
    expect(
      repositoryStatusPresentation(null, { initialSync: true }),
    ).toMatchObject({
      key: "pending",
      label: "Reconciling",
      icon: "info",
      iconColor: "secondary",
    });
  });

  it("derives a human-readable planning-data home separately from diagnostics", () => {
    expect(planningDataHomePresentation(configured("synchronized")))
      .toStrictEqual({
        label: "example/planning",
        detail: "Repository used for cross-device continuity.",
      });
    expect(planningDataHomePresentation(localOnly())).toStrictEqual({
      label: "Local only",
      detail: "Planning data is stored in the selected local repository.",
    });
    expect(
      planningDataHomePresentation({
        ...configured("synchronized"),
        repository_status: {
          local_git: "committed",
          remote: {
            state: "synchronized",
            remote_name: "origin",
            remote_location: "/tmp/jig-playwright-remote.git",
          },
        },
      }),
    ).toStrictEqual({
      label: "Connected repository",
      detail: "A configured repository carries cross-device continuity.",
    });
    expect(remoteGitStatusPresentation(localOnly())).toMatchObject({
      label: "No remote configured",
      remoteName: null,
      remoteLocation: null,
    });
  });
});
