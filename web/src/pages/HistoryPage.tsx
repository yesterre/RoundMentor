import { AlertCircle, FileText, History, Loader2, Play, RotateCcw } from "lucide-react";
import type { HistoryFilter, InterviewSessionSummary, ReportExportState, ReportVerification } from "../types";

type HistoryPageProps = {
  items: InterviewSessionSummary[];
  filter: HistoryFilter;
  isLoading: boolean;
  error: string;
  checks: ReadonlyMap<string, ReportVerification>;
  getPrintState: (sessionId: string) => ReportExportState | undefined;
  onFilter: (filter: HistoryFilter) => void;
  onRefresh: () => void;
  onViewReport: (item: InterviewSessionSummary) => void;
  onRetryReport: (sessionId: string) => void;
  onResume: (item: InterviewSessionSummary) => void;
  onPrint: (sessionId: string) => void;
};

const filters: { value: HistoryFilter; label: string }[] = [
  { value: "all", label: "全部" },
  { value: "in-progress", label: "进行中" },
  { value: "completed", label: "已完成" },
];

const sessionStatusName: Record<InterviewSessionSummary["status"], string> = {
  pending: "待开始",
  analyzing: "分析中",
  interviewing: "面试中",
  evaluating: "评估中",
  completed: "已完成",
  failed: "失败",
};

function formatSessionTime(value?: string | null) {
  if (!value) return null;
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return null;
  return date.toLocaleString("zh-CN", {
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
  });
}

function isInProgress(status: InterviewSessionSummary["status"]) {
  return status === "analyzing" || status === "interviewing" || status === "evaluating";
}

export function HistoryPage(props: HistoryPageProps) {
  const filtered = {
    all: props.items,
    "in-progress": props.items.filter((item) => isInProgress(item.status)),
    completed: props.items.filter((item) => item.status === "completed"),
  };
  const visible = filtered[props.filter];

  return (
    <section className="history-layout" aria-labelledby="history-title">
      <header className="history-header">
        <h1 id="history-title">历史面试与报告管理</h1>
        <div className="history-filters" role="group" aria-label="筛选当前加载记录">
          {filters.map(({ value, label }) => (
            <button
              key={value}
              type="button"
              aria-pressed={props.filter === value}
              onClick={() => props.onFilter(value)}
            >
              {label} ({filtered[value].length})
            </button>
          ))}
        </div>
        <button className="secondary-button" type="button" disabled={props.isLoading} onClick={props.onRefresh}>
          {props.isLoading ? <Loader2 className="spin" size={16} aria-hidden="true" /> : <RotateCcw size={16} aria-hidden="true" />}
          {props.isLoading ? "刷新中…" : "刷新"}
        </button>
      </header>
      <p className="history-scope">当前已加载 {props.items.length} 条记录，筛选仅针对这些记录。</p>
      {props.error && (
        <div className="error-callout" role="alert">
          <AlertCircle size={16} aria-hidden="true" />
          <span>加载历史记录失败。{props.error}</span>
        </div>
      )}
      {props.isLoading && !props.items.length ? (
        <div className="empty-state" role="status"><Loader2 className="spin" size={18} aria-hidden="true" />正在加载历史记录…</div>
      ) : visible.length ? (
        <div className="history-list">
          {visible.map((item) => {
            const completed = item.status === "completed";
            const check = completed ? props.checks.get(item.session_id) : undefined;
            const data = check?.status === "available" ? check.report : undefined;
            const score = data?.overall_score;
            const grade = data?.grade && /^[ABCD]$/.test(data.grade) ? data.grade : null;
            const validScore = typeof score === "number" && Number.isFinite(score) && score >= 1 && score <= 10;
            const print = props.getPrintState(item.session_id);
            const updated = formatSessionTime(item.updated_at);
            const created = formatSessionTime(item.created_at);
            const time = updated ?? created;
            const canResume = item.status === "pending" || isInProgress(item.status);
            const showQuestion = item.status === "interviewing" && item.graph_started &&
              Number.isInteger(item.current_question_index) && item.current_question_index >= 0;

            return (
              <article className="history-item" key={item.session_id}>
                <div className="history-title-row">
                  <h2>{item.title || "未命名面试"}</h2>
                  <span className={`session-status status-${item.status}`}>{sessionStatusName[item.status]}</span>
                </div>
                {item.jd_preview && <p className="history-jd">{item.jd_preview}</p>}
                <div className="history-meta">
                  <span className={item.mode === "professional" ? "history-mode-professional" : undefined}>
                    {item.mode === "professional" ? "专业面试" : "练习模式"}
                  </span>
                  <span>每题最多追问 {item.max_follow_ups} 次</span>
                  <span>已评估回答 {item.assessment_count} 次</span>
                  {time && (
                    <span>
                      {updated ? "更新于 " : "创建于 "}
                      <time dateTime={(updated ? item.updated_at : item.created_at) ?? undefined}>{time}</time>
                    </span>
                  )}
                </div>

                <div className="history-card-footer">
                  {data && (validScore || grade) && (
                    <div className="history-score" aria-label="综合评分与等级">
                      {validScore && <strong>{score.toFixed(1)}</strong>}
                      {grade && <span className={`grade grade-${grade}`} aria-label={`等级 ${grade}`}>{grade}</span>}
                    </div>
                  )}
                  {showQuestion && <span className="history-current">当前第 {item.current_question_index + 1} 题</span>}
                  {completed && !data && (
                    <span className="history-report-status">
                      {check?.status === "missing" ? "已结束，暂无报告" :
                        check?.status === "error" ? "报告状态暂时无法确认" : "正在核验报告…"}
                    </span>
                  )}
                  <div className="history-actions">
                    {data && (
                      <>
                        <button
                          className="secondary-button"
                          type="button"
                          disabled={print?.status === "loading"}
                          onClick={() => props.onPrint(item.session_id)}
                        >
                          {print?.status === "loading" ? <Loader2 className="spin" size={16} aria-hidden="true" /> : <FileText size={16} aria-hidden="true" />}
                          {print?.status === "loading" ? "准备打印…" : "打印 PDF"}
                        </button>
                        <button className="primary-small" type="button" onClick={() => props.onViewReport(item)}>查看报告</button>
                      </>
                    )}
                    {check?.status === "error" && (
                      <button className="secondary-button" type="button" onClick={() => props.onRetryReport(item.session_id)}>重新核验</button>
                    )}
                    {canResume && (
                      <button className="primary-small" type="button" onClick={() => props.onResume(item)}>
                        <Play size={15} aria-hidden="true" />继续面试
                      </button>
                    )}
                  </div>
                </div>
                {check?.status === "error" && <p className="history-card-error">{check.message}</p>}
                {print && print.status !== "loading" && (
                  <p className={print.status === "error" ? "history-card-error" : "history-card-note"} role={print.status === "error" ? "alert" : "status"}>
                    {print.status === "error" ? "打印失败。" : ""}{print.message}
                  </p>
                )}
              </article>
            );
          })}
        </div>
      ) : !props.error || props.items.length > 0 ? (
        <div className="empty-state" role="status">
          <History size={18} aria-hidden="true" />
          {props.items.length ? "当前筛选下暂无记录。" : "暂无历史面试记录。"}
        </div>
      ) : null}
    </section>
  );
}
