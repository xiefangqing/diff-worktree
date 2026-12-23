import type { BranchStatus } from "./../types";
import { FolderOpen, PanelLeftClose, RefreshCw, Trash2 } from "lucide-react";

import { formatDisplayPath } from "../utils/displayPath";

interface BranchPaneProps {
  localBranches: BranchStatus[];
  homeDir?: string;
  loading: boolean;
  repoRoot?: string;
  selectedBranch?: string;
  onClose?: () => void;
  onOpenRepo?: () => void;
  onSelectBranch: (branchName: string) => void;
  onUpdateLocalBranch: (branchName: string) => void;
  onDeleteLocalBranch: (branchName: string) => void;
}

function sortBranchesByDate(branches: BranchStatus[]): BranchStatus[] {
  return [...branches].sort((a, b) => {
    if (a.lastCommitAuthorDate > b.lastCommitAuthorDate) return -1;
    if (a.lastCommitAuthorDate < b.lastCommitAuthorDate) return 1;
    return 0;
  });
}

function renderSyncStatus(branch: BranchStatus) {
  switch (branch.syncStatus) {
    case "upToDate":
      return "up to date";
    case "ahead":
      return `ahead ${branch.ahead}`;
    case "behind":
      return `behind ${branch.behind}`;
    case "diverged":
      return `ahead ${branch.ahead} / behind ${branch.behind}`;
    case "noUpstream":
      return "no upstream";
  }
}

function shouldShowLocalUpdateAction(branch: BranchStatus) {
  if (branch.syncStatus === "upToDate" || branch.syncStatus === "noUpstream") {
    return false;
  }

  return Boolean(branch.canUpdate || branch.disabledReason);
}

function LocalBranchItem({
  branch,
  selected,
  displayName,
  onSelect,
  onUpdate,
  onDelete,
}: {
  branch: BranchStatus;
  selected: boolean;
  displayName: string;
  onSelect: () => void;
  onUpdate: () => void;
  onDelete: () => void;
}) {
  return (
    <div className={`branch-row${selected ? " branch-row-selected" : ""}`}>
      <button
        className={`branch-item${selected ? " branch-item-selected" : ""}`}
        onClick={onSelect}
        title={branch.name}
        type="button"
      >
        <div className="branch-item-title">
          <span className="branch-item-name">{displayName}</span>
          {branch.isCurrent ? <span className="pill pill-current">current</span> : null}
        </div>
        <div className="branch-item-meta">{renderSyncStatus(branch)}</div>
      </button>
      <div className="branch-item-actions">
        {shouldShowLocalUpdateAction(branch) ? (
          <button
            aria-label={`Update ${branch.name}`}
            className="ghost-button ghost-button-icon ghost-button-plain branch-action-button"
            disabled={!branch.canUpdate}
            onClick={onUpdate}
            title={branch.canUpdate ? "Update branch" : branch.disabledReason}
            type="button"
          >
            <RefreshCw aria-hidden="true" size={14} strokeWidth={1.8} />
          </button>
        ) : null}
        <button
          aria-label={`Delete ${branch.name}`}
          className="ghost-button ghost-button-icon ghost-button-plain branch-action-button"
          disabled={!branch.canDelete}
          onClick={onDelete}
          title={branch.canDelete ? "Delete branch" : branch.disabledReason ?? "Branch cannot be deleted."}
          type="button"
        >
          <Trash2 aria-hidden="true" size={14} strokeWidth={1.8} />
        </button>
      </div>
    </div>
  );
}

export function BranchPane({
  localBranches,
  homeDir,
  loading,
  repoRoot,
  selectedBranch,
  onClose,
  onOpenRepo,
  onSelectBranch,
  onUpdateLocalBranch,
  onDeleteLocalBranch,
}: BranchPaneProps) {
  const sortedBranches = sortBranchesByDate(localBranches);

  return (
    <section className="pane">
      <header className="pane-header">
        <span>Target</span>
        {onClose || onOpenRepo ? (
          <div className="pane-actions">
            {onOpenRepo ? (
              <button
                aria-label="Switch Git repository"
                className="ghost-button ghost-button-icon ghost-button-plain"
                onClick={onOpenRepo}
                title="Switch Git repository (Ctrl+O)"
                type="button"
              >
                <FolderOpen aria-hidden="true" size={14} strokeWidth={1.8} />
              </button>
            ) : null}
            {onClose ? (
              <button
                aria-label="Hide target branches"
                className="ghost-button ghost-button-icon ghost-button-plain"
                onClick={onClose}
                title="Hide target branches"
                type="button"
              >
                <PanelLeftClose aria-hidden="true" size={14} strokeWidth={1.8} />
              </button>
            ) : null}
          </div>
        ) : null}
      </header>
      <div className="pane-body branch-pane-body">
        <div className="branch-pane-scroll">
          <div className="repo-root">{repoRoot ? formatDisplayPath(repoRoot, homeDir) : "Loading repository..."}</div>
          {loading ? <div className="empty-state">Loading branches...</div> : null}
          <section className="branch-section">
            <div className="branch-list">
              {/* 分支名里的 / 不建树：按前缀折叠会让 codex/xxx 这类分支多出一级，一律整行平铺 */}
              {sortedBranches.map((branch) => (
                <LocalBranchItem
                  key={branch.name}
                  branch={branch}
                  displayName={branch.name}
                  selected={selectedBranch === branch.name}
                  onDelete={() => onDeleteLocalBranch(branch.name)}
                  onSelect={() => onSelectBranch(branch.name)}
                  onUpdate={() => onUpdateLocalBranch(branch.name)}
                />
              ))}
            </div>
          </section>
        </div>
      </div>
    </section>
  );
}
