import { Activity, History, LogOut, Play, User } from "lucide-react";
import { API_BASE_URL } from "../api";
import logoUrl from "../assets/roundmentor-logo.svg?no-inline";
import type { UserPublic } from "../types";

export type View = "setup" | "history" | "interview" | "report";
export type ConnectionState = "idle" | "connecting" | "open" | "closed" | "error";

type AppHeaderProps = {
  currentUser: UserPublic | null;
  view: View;
  connection: ConnectionState;
  health: { status: string; model?: string } | null;
  navigationDisabled: boolean;
  onBrandClick: () => void;
  onOpenSetup: () => void;
  onOpenHistory: () => void;
  onLogout: () => void;
};

export function AppHeader({
  currentUser,
  view,
  connection,
  health,
  navigationDisabled,
  onBrandClick,
  onOpenSetup,
  onOpenHistory,
  onLogout,
}: AppHeaderProps) {
  return (
    <header className="topbar">
      <button
        className="brand"
        type="button"
        disabled={navigationDisabled}
        onClick={onBrandClick}
        title="回到开始页"
      >
        <img className="brand-mark" src={logoUrl} alt="" width={34} height={34} />
        <span>RoundMentor</span>
      </button>

      {currentUser && (
        <nav className="view-tabs" aria-label="工作台视图">
          <button
            className={view === "setup" ? "active" : ""}
            aria-current={view === "setup" ? "page" : undefined}
            type="button"
            disabled={navigationDisabled}
            onClick={onOpenSetup}
          >
            <Play size={15} aria-hidden="true" />
            开始面试
          </button>
          <button
            className={view === "history" ? "active" : ""}
            aria-current={view === "history" ? "page" : undefined}
            type="button"
            disabled={navigationDisabled}
            onClick={onOpenHistory}
          >
            <History size={15} aria-hidden="true" />
            历史报告
          </button>
        </nav>
      )}

      <div className="topbar-actions">
        <StatusPill connection={connection} />
        <span className="api-pill topbar-health" title={API_BASE_URL}>
          <Activity size={14} aria-hidden="true" />
          <span>{health?.status === "ok" ? health.model ?? "后端在线" : "检查后端"}</span>
        </span>
        {currentUser && (
          <>
            <span className="api-pill topbar-user" title={currentUser.display_name || currentUser.username}>
              <User size={14} aria-hidden="true" />
              <span>{currentUser.display_name || currentUser.username}</span>
            </span>
            <button className="icon-text-button" type="button" onClick={onLogout}>
              <LogOut size={14} aria-hidden="true" />
              退出
            </button>
          </>
        )}
      </div>
    </header>
  );
}

function StatusPill({ connection }: { connection: ConnectionState }) {
  const label: Record<ConnectionState, string> = {
    idle: "未连接",
    connecting: "连接中",
    open: "实时连接",
    closed: "已断开",
    error: "连接异常",
  };
  return (
    <span className={`status-pill ${connection}`}>
      <span aria-hidden="true" />
      {label[connection]}
    </span>
  );
}
