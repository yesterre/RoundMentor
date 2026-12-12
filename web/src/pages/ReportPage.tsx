import { AlertCircle, ArrowLeft, Check, FileText, Loader2, Printer, RotateCcw } from "lucide-react";
import type { ReportContext, ReportExportFormat, ReportExportState, ReportHighlight } from "../types";

type ReportPageProps = {
  context: ReportContext;
  markdown?: ReportExportState;
  pdf?: ReportExportState;
  onBack: () => void;
  onRestart: () => void;
  onExport: (format: ReportExportFormat) => void;
};

function validScore(value: unknown): value is number {
  return typeof value === "number" && Number.isFinite(value) && value >= 1 && value <= 10;
}

function formatReportTime(value?: string | null) {
  if (!value) return null;
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return null;
  return date.toLocaleString("zh-CN", {
    year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit",
  });
}

function ReportList({ title, items, positive = false }: { title: string; items: ReportHighlight[]; positive?: boolean }) {
  if (!items.length) return null;
  return (
    <section className="report-section">
      <h2>{title}</h2>
      <ol className="highlight-list">
        {items.map((item, index) => (
          <li key={index}>
            <span className={positive ? "report-list-icon positive" : "report-list-icon"} aria-hidden="true">
              {positive ? <Check size={17} /> : index + 1}
            </span>
            <div>
              {item.point && <strong>{item.point}</strong>}
              {item.evidence && <p>{item.evidence}</p>}
            </div>
          </li>
        ))}
      </ol>
    </section>
  );
}

export function ReportPage({ context, markdown, pdf, onBack, onRestart, onExport }: ReportPageProps) {
  const { report, mode, title, completedAt } = context;
  const busy = markdown?.status === "loading" || pdf?.status === "loading";
  const completed = formatReportTime(completedAt);
  const score = report.overall_score;
  const grade = report.grade && /^[ABCD]$/.test(report.grade) ? report.grade : null;
  const skills = Array.isArray(report.skill_scores) ? report.skill_scores.filter((item) => item?.skill_name) : [];
  const strengths = Array.isArray(report.strengths) ? report.strengths.filter((item) => item?.point || item?.evidence) : [];
  const improvements = Array.isArray(report.improvements) ? report.improvements.filter((item) => item?.point || item?.evidence) : [];
  const missed = mode === "practice" && Array.isArray(report.missed_knowledge)
    ? report.missed_knowledge.filter((item) => item?.question) : [];
  const suggestions = mode === "practice" && Array.isArray(report.study_suggestions)
    ? report.study_suggestions.filter((item) => typeof item === "string" && item.trim()) : [];
  const practice = mode === "practice" && (Array.isArray(report.missed_knowledge) ||
    Array.isArray(report.study_suggestions) || typeof report.total_questions === "number" ||
    (!strengths.length && !improvements.length));
  const rounds = mode === "professional" && Array.isArray(report.round_scores)
    ? report.round_scores.filter((item) => item?.round_name) : [];
  const professionalMetrics = mode === "professional" ? [
    { label: "技术深度", score: report.technical_depth_score },
    { label: "技术广度", score: report.technical_breadth_score },
  ].filter((item) => validScore(item.score)) : [];
  const hasSideColumn = Boolean(
    practice ? missed.length || suggestions.length : strengths.length || improvements.length,
  );

  return (
    <section className="report-layout" aria-labelledby="report-title" data-report-source={context.source}>
      <header className="report-toolbar">
        <div className="report-heading">
          <button className="ghost-button" onClick={onBack} type="button">
            <ArrowLeft size={16} aria-hidden="true" />返回历史记录
          </button>
          <div>
            <h1 id="report-title">面试评估报告</h1>
            {(title || completed) && (
              <div className="report-metadata">
                {title && <span>{title}</span>}
                {completed && <span>完成于 <time dateTime={completedAt ?? undefined}>{completed}</time></span>}
              </div>
            )}
          </div>
        </div>
        <div className="report-actions">
          <button className="secondary-button" disabled={busy} onClick={() => onExport("markdown")} type="button">
            {markdown?.status === "loading" ? <Loader2 size={16} className="spin" aria-hidden="true" /> : <FileText size={16} aria-hidden="true" />}
            {markdown?.status === "loading" ? "导出 Markdown 中…" : "导出 Markdown"}
          </button>
          <button className="secondary-button" disabled={busy} onClick={() => onExport("pdf")} type="button">
            {pdf?.status === "loading" ? <Loader2 size={16} className="spin" aria-hidden="true" /> : <Printer size={16} aria-hidden="true" />}
            {pdf?.status === "loading" ? "准备打印…" : "打印 / 保存 PDF"}
          </button>
          <button className="primary-small" onClick={onRestart} type="button">
            <RotateCcw size={15} aria-hidden="true" />重新开始
          </button>
        </div>
      </header>

      {[{ format: "Markdown", state: markdown }, { format: "PDF 打印", state: pdf }].map(({ format, state }) =>
        state && state.status !== "loading" && (
          <div
            key={format}
            className={state.status === "error" ? "error-callout report-export-note" : "report-export-note"}
            role={state.status === "error" ? "alert" : "status"}
          >
            {state.status === "error" && <AlertCircle size={16} aria-hidden="true" />}
            <span>{state.status === "error" ? format + "失败。" : ""}{state.message}</span>
          </div>
        ),
      )}

      <section className={report.overall_assessment ? "report-hero" : "report-hero report-hero-no-summary"} aria-label="综合评定">
        <div className="report-result">
          <h2>综合评定</h2>
          {grade || validScore(score) ? (
            <div className="grade-lockup">
              {grade && <span className={`grade grade-${grade}`} aria-label={`等级 ${grade}`}>{grade}</span>}
              {validScore(score) && <h1>{score.toFixed(1)} <span>/ 10</span></h1>}
            </div>
          ) : <p className="report-missing-score">暂无综合评分</p>}
          <div className="report-badges">
            <span>{mode === "professional" ? "专业面试" : "练习模式"}</span>
            {practice && Number.isInteger(report.total_questions) && (report.total_questions ?? -1) >= 0 && (
              <span>已评估回答 {report.total_questions} 次 · 含追问</span>
            )}
          </div>
        </div>
        {report.overall_assessment && <p className="report-summary">{report.overall_assessment}</p>}
      </section>

      {(skills.length > 0 || hasSideColumn) && (
        <div className={skills.length && hasSideColumn ? "report-grid" : "report-grid report-grid-single"}>
          {skills.length > 0 && (
            <section className="report-section">
              <h2>技能评分</h2>
              <div className="skill-list">
                {skills.map((skill, index) => (
                  <article className="skill-item" key={index}>
                    <div className="skill-head">
                      <strong>{skill.skill_name}</strong>
                      {validScore(skill.score) && <span>{skill.score} / 10</span>}
                    </div>
                    {validScore(skill.score) && (
                      <div
                        className="score-track"
                        role="meter"
                        aria-label={skill.skill_name}
                        aria-valuemin={0}
                        aria-valuemax={10}
                        aria-valuenow={skill.score}
                      >
                        <div style={{ width: `${skill.score * 10}%` }} />
                      </div>
                    )}
                    {skill.evidence && <p>{skill.evidence}</p>}
                  </article>
                ))}
              </div>
            </section>
          )}
          {hasSideColumn && (
            <div className="report-side">
              {practice ? (
                <>
                  {missed.length > 0 && (
                    <section className="report-section">
                      <h2>遗漏知识点</h2>
                      <div className="missed-list">
                        {missed.map((item, index) => (
                          <details key={index}>
                            <summary>
                              <span>{item.question}</span>
                              {validScore(item.score) && <strong>{item.score} / 10</strong>}
                            </summary>
                            {Array.isArray(item.missed_points) && item.missed_points.length > 0 && (
                              <ul>{item.missed_points.map((point, pointIndex) => <li key={pointIndex}>{point}</li>)}</ul>
                            )}
                            {item.reference_answer && <p><strong>参考答案</strong><br />{item.reference_answer}</p>}
                          </details>
                        ))}
                      </div>
                    </section>
                  )}
                  {suggestions.length > 0 && (
                    <section className="report-section">
                      <h2>学习建议</h2>
                      <ol className="highlight-list">
                        {suggestions.map((item, index) => (
                          <li key={index}><span className="report-list-icon" aria-hidden="true">{index + 1}</span><p>{item}</p></li>
                        ))}
                      </ol>
                    </section>
                  )}
                </>
              ) : (
                <>
                  <ReportList title="优势表现" items={strengths} positive />
                  <ReportList title="改进建议" items={improvements} />
                </>
              )}
            </div>
          )}
        </div>
      )}

      {(rounds.length > 0 || professionalMetrics.length > 0) && (
        <section className="report-section">
          <h2>轮次与专业评分</h2>
          {professionalMetrics.length > 0 && (
            <dl className="report-dimensions">
              {professionalMetrics.map((item) => <div key={item.label}><dt>{item.label}</dt><dd>{item.score} / 10</dd></div>)}
            </dl>
          )}
          {rounds.length > 0 && (
            <div className="round-list">
              {rounds.map((round, index) => (
                <article className="round-item" key={index}>
                  <div>
                    <strong>{round.round_name}</strong>
                    {round.summary && <p>{round.summary}</p>}
                  </div>
                  {(validScore(round.score) || (round.grade && /^[ABCD]$/.test(round.grade))) && (
                    <div className="round-score">
                      {validScore(round.score) && <span>{round.score.toFixed(1)} / 10</span>}
                      {round.grade && /^[ABCD]$/.test(round.grade) && <span className={`grade grade-${round.grade}`}>{round.grade}</span>}
                    </div>
                  )}
                </article>
              ))}
            </div>
          )}
        </section>
      )}

      {mode === "professional" && report.hiring_recommendation && (
        <section className="report-section">
          <h2>录用建议</h2>
          <p className="recommendation">{report.hiring_recommendation}</p>
        </section>
      )}
    </section>
  );
}
