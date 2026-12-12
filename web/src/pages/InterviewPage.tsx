import { AlertCircle, ArrowDown, ArrowLeft, Bot, CircleStop, Send, User } from "lucide-react";
import { useEffect, useLayoutEffect, useRef, useState } from "react";
import type { FormEvent, KeyboardEvent } from "react";
import type { ConnectionState } from "../components/AppHeader";
import type { AnswerSubmission, ChatItem, CurrentTurn, InterviewFinish, InterviewMode, InterviewSync } from "../types";

type InterviewPageProps = {
  mode: InterviewMode;
  jd: string;
  title?: string;
  resumeName?: string;
  maxFollowUps: number;
  status: string;
  error: string;
  messages: ChatItem[];
  currentTurn: CurrentTurn | null;
  draft: string;
  draftPosition: number | null;
  submission: AnswerSubmission | null;
  connection: ConnectionState;
  sync: InterviewSync;
  finish: InterviewFinish;
  canSubmit: boolean;
  canStop: boolean;
  onChangeDraft: (value: string) => void;
  onSubmitAnswer: (event: FormEvent<HTMLFormElement>) => void;
  onStop: () => void;
  onReconnect: () => void;
  onCheck: () => void;
  onHistory: () => void;
  onBack: () => void;
};

const connectionLabels: Record<ConnectionState, string> = {
  idle: "未连接",
  connecting: "正在连接",
  open: "已连接",
  closed: "连接中断",
  error: "连接异常",
};

const answerLabels: Record<AnswerSubmission["phase"], string> = {
  sending: "正在发送回答",
  processing: "正在处理回答",
  confirmed: "上一条回答已在会话中确认",
  uncertain: "答案待确认",
  failed: "回答未提交，原文已恢复",
};

const wideScreen = "(min-width: 901px)";
const transcriptThreshold = 64;

export function InterviewPage(props: InterviewPageProps) {
  const transcript = useRef<HTMLDivElement>(null);
  const composer = useRef<HTMLFormElement>(null);
  const stickToBottom = useRef(true);
  const composing = useRef(false);
  const [showJump, setShowJump] = useState(false);
  const [wide, setWide] = useState(() => window.matchMedia(wideScreen).matches);
  const [showInfo, setShowInfo] = useState(false);
  const turn = props.currentTurn;
  const currentTitle = props.title || props.jd.split(/\r?\n/).find((line) => line.trim())
    ?.trim().replace(/^(?:目标)?岗位[：:]\s*/, "");
  const jdCharacters = Array.from(props.jd);
  const longJd = jdCharacters.length > 160;
  const jdPreview = longJd ? jdCharacters.slice(0, 160).join("") + "…" : props.jd;
  const total = turn?.totalQuestions;
  const progress = turn && total && total >= turn.questionIndex
    ? Math.round(turn.questionIndex / total * 100)
    : null;
  const pending = props.submission && (
    props.submission.phase === "sending" ||
    props.submission.phase === "processing" ||
    props.submission.phase === "uncertain"
  ) ? props.submission : null;
  const draftMoved = Boolean(props.draft.trim() && turn && props.draftPosition !== turn.position);
  const finishing = props.finish !== "active";
  const failed = props.finish === "failed";
  const ended = props.finish === "ready" || props.finish === "no-report" || failed;
  const canCheck = !ended && (finishing || props.sync !== "ready" || Boolean(pending));
  const canReconnect = !finishing &&
    (props.connection === "closed" || props.connection === "error" ||
      (props.connection === "open" && props.sync !== "ready"));
  const connectionLabel = failed
    ? "面试失败"
    : props.connection === "open" && !finishing && props.sync !== "ready"
      ? props.sync === "syncing" ? "正在同步会话" : "会话尚未同步"
      : connectionLabels[props.connection];

  useEffect(() => {
    const media = window.matchMedia(wideScreen);
    const onChange = () => setWide(media.matches);
    media.addEventListener("change", onChange);
    return () => media.removeEventListener("change", onChange);
  }, []);

  useLayoutEffect(() => {
    if (stickToBottom.current && transcript.current) {
      transcript.current.scrollTop = transcript.current.scrollHeight;
    }
  }, [props.messages]);

  useEffect(() => {
    const viewport = window.visualViewport;
    const form = composer.current;
    const shell = form?.closest<HTMLElement>(".live-shell");
    if (wide || !viewport || !form || !shell) return;

    let frame = 0;
    function updateViewport() {
      if (!viewport || !form || !shell) return;
      const overlap = window.innerHeight - viewport.height;
      const keyboardVisible = viewport.scale === 1 && overlap >= 80;
      shell.toggleAttribute("data-keyboard-visible", keyboardVisible);
      if (!keyboardVisible) {
        shell.style.removeProperty("--live-visible-height");
        shell.style.removeProperty("--live-keyboard-overlap");
      } else {
        shell.style.setProperty("--live-visible-height", `${Math.floor(viewport.height)}px`);
        shell.style.setProperty("--live-keyboard-overlap", `${Math.round(overlap)}px`);
        if (form.contains(document.activeElement)) {
          const belowViewport = form.getBoundingClientRect().bottom - viewport.offsetTop - viewport.height + 8;
          if (belowViewport > 0) window.scrollBy({ top: belowViewport, behavior: "instant" });
        }
      }
      if (stickToBottom.current && transcript.current) {
        transcript.current.scrollTop = transcript.current.scrollHeight;
      }
    }
    function scheduleViewportUpdate() {
      window.cancelAnimationFrame(frame);
      frame = window.requestAnimationFrame(updateViewport);
    }
    const observer = new ResizeObserver(scheduleViewportUpdate);
    observer.observe(form);
    viewport.addEventListener("resize", scheduleViewportUpdate);
    form.addEventListener("focusin", scheduleViewportUpdate);
    scheduleViewportUpdate();
    return () => {
      window.cancelAnimationFrame(frame);
      observer.disconnect();
      viewport.removeEventListener("resize", scheduleViewportUpdate);
      form.removeEventListener("focusin", scheduleViewportUpdate);
      shell.removeAttribute("data-keyboard-visible");
      shell.style.removeProperty("--live-visible-height");
      shell.style.removeProperty("--live-keyboard-overlap");
    };
  }, [wide, finishing]);

  function trackScroll() {
    const panel = transcript.current;
    if (!panel) return;
    const nearBottom = panel.scrollHeight - panel.clientHeight - panel.scrollTop <= transcriptThreshold;
    stickToBottom.current = nearBottom;
    setShowJump(!nearBottom);
  }

  function jumpToBottom() {
    const panel = transcript.current;
    if (!panel) return;
    panel.scrollTop = panel.scrollHeight;
    stickToBottom.current = true;
    setShowJump(false);
  }

  function handleShortcut(event: KeyboardEvent<HTMLTextAreaElement>) {
    if (
      event.key === "Enter" && (event.ctrlKey || event.metaKey) &&
      !event.nativeEvent.isComposing && !composing.current
    ) {
      event.preventDefault();
      if (props.canSubmit && props.draft.trim()) event.currentTarget.form?.requestSubmit();
    }
  }

  return (
    <section className="workspace" aria-labelledby="live-title">
      <aside className="sidebar" aria-label="面试信息">
        <button className="ghost-button" onClick={props.onBack} type="button">
          <ArrowLeft size={16} aria-hidden="true" />
          返回首页
        </button>

        <details className="interview-info" open={wide || showInfo} onToggle={(event) => {
          if (!wide) setShowInfo(event.currentTarget.open);
        }}>
          <summary>面试信息</summary>
          <div className="interview-side-cards">
            <div className="interview-side-card">
              <span className="interview-mode">
                {props.mode === "professional" ? "专业面试模式" : "练习模式"}
              </span>
              {turn ? (
                <>
                  <div className="progress-head">
                    <strong>{progress === null ? "第 " + turn.questionIndex + " 题" : progress + "%"}</strong>
                    {(total || turn.followUpNumber > 0) && (
                      <span>
                        {total ? "本轮第 " + turn.questionIndex + " / " + total + " 题" : ""}
                        {total && turn.followUpNumber > 0 ? " · " : ""}
                        {turn.followUpNumber > 0 ? "追问 " + turn.followUpNumber : ""}
                      </span>
                    )}
                  </div>
                  {progress !== null && (
                    <div className="progress-track" role="progressbar" aria-label="本轮题目位置" aria-valuenow={progress}>
                      <div style={{ width: progress + "%" }} />
                    </div>
                  )}
                </>
              ) : <p>等待同步当前题目</p>}
            </div>

            <div className="interview-side-card interview-facts">
              <p><span>状态</span><strong>{props.status}</strong></p>
              <p><span>追问上限</span><strong>{props.maxFollowUps} 次 / 题</strong></p>
            </div>

            {Boolean(turn?.skillTags?.length) && (
              <div className="interview-side-card">
                <h3>当前题目技能</h3>
                <div className="tag-list">
                  {turn?.skillTags?.map((tag, index) => <span key={index}>{tag}</span>)}
                </div>
              </div>
            )}

            <div className="interview-side-card interview-config">
              <h3>面试配置</h3>
              {currentTitle && <p>目标岗位 <strong>{currentTitle}</strong></p>}
              {props.jd && (
                <>
                  <p className="interview-jd-preview">{jdPreview}</p>
                  {longJd && (
                    <details className="interview-jd">
                      <summary>查看完整 JD</summary>
                      <p>{props.jd}</p>
                    </details>
                  )}
                </>
              )}
              {props.resumeName && <p>简历 <strong>{props.resumeName}</strong></p>}
            </div>
          </div>
        </details>

        <button className="danger-button" disabled={!props.canStop} onClick={props.onStop} type="button">
          <CircleStop size={16} aria-hidden="true" />
          结束面试
        </button>
      </aside>

      <div className="interview-panel">
        <div className="interview-header">
          <div>
            <h1 id="live-title">实时面试</h1>
            {currentTitle && <p>{currentTitle}</p>}
          </div>
          <span className={"status-pill " + (props.sync === "ready" || props.connection !== "open" ? props.connection : "connecting")}>
            <span aria-hidden="true" />{connectionLabel}
          </span>
        </div>

        <div className="transcript" ref={transcript} onScroll={trackScroll} role="log" aria-label="面试对话" tabIndex={0}>
          {props.messages.map((message) => (
            <article className={"message " + message.role} key={message.id}>
              <div className="avatar" aria-hidden="true">
                {message.role === "candidate" ? <User size={16} /> : <Bot size={16} />}
              </div>
              <div className="message-content">
                <span className="message-meta">
                  <strong>{message.role === "candidate" ? "候选人" : message.role === "system" ? "系统" : "AI 面试官"}</strong>
                  {message.meta && <span>{message.meta}</span>}
                </span>
                <div className="bubble"><p>{message.content}</p></div>
              </div>
            </article>
          ))}
        </div>

        <div className="interview-footer">
          {showJump && (
            <button className="icon-text-button interview-jump" type="button" onClick={jumpToBottom}>
              <ArrowDown size={15} aria-hidden="true" />
              回到底部
            </button>
          )}
          <div className="interview-feedback">
            <p role="status">{props.status}</p>
            {props.error && (
              <div className="error-callout" role="alert">
                <AlertCircle size={16} aria-hidden="true" />
                <span>{props.error}</span>
              </div>
            )}
            {pending ? (
              <details className="interview-pending">
                <summary>{answerLabels[pending.phase]} · 查看原始回答</summary>
                <p>{pending.originalText}</p>
              </details>
            ) : props.submission && props.finish === "active" && (
              <small>{answerLabels[props.submission.phase]}</small>
            )}
            {failed && props.draft.trim() && (
              <details className="interview-pending">
                <summary>查看未提交草稿</summary>
                <p>{props.draft}</p>
              </details>
            )}
            {canCheck || canReconnect || ended ? (
              <div className="interview-actions">
                {canCheck && (
                  <button className="icon-text-button" onClick={props.onCheck} type="button">
                    {finishing ? "重新查询报告" : "核对会话"}
                  </button>
                )}
                {canReconnect && <button className="icon-text-button" onClick={props.onReconnect} type="button">重连</button>}
                {ended && (
                  <>
                    <button className="icon-text-button" onClick={props.onHistory} type="button">
                      {failed ? "返回历史记录" : "返回历史报告"}
                    </button>
                    <button className="icon-text-button" onClick={props.onBack} type="button">创建新面试</button>
                  </>
                )}
              </div>
            ) : null}
          </div>

          {!finishing && (
            <form className="composer" ref={composer} onSubmit={props.onSubmitAnswer}>
              {draftMoved && <p className="interview-draft-notice">已保留上一题草稿。请编辑或清空后再回答当前题目。</p>}
              <textarea
                aria-label="面试回答"
                value={props.draft}
                onChange={(event) => props.onChangeDraft(event.target.value)}
                onCompositionStart={() => { composing.current = true; }}
                onCompositionEnd={() => { composing.current = false; }}
                onKeyDown={handleShortcut}
                placeholder={turn ? "输入你的回答…" : "等待同步面试题目…"}
                readOnly={!turn || Boolean(pending)}
              />
              <div className="composer-controls">
                <span>{Array.from(props.draft).length} 字</span>
                <span className="composer-shortcut">Ctrl/Cmd + Enter</span>
                <button className="send-button" disabled={!props.canSubmit || !props.draft.trim()} type="submit">
                  <Send size={16} aria-hidden="true" />
                  发送回答
                </button>
              </div>
            </form>
          )}
        </div>
      </div>
    </section>
  );
}
