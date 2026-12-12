import { useEffect, useLayoutEffect, useRef, useState } from "react";
import type { FormEvent } from "react";
import {
  ApiError,
  checkHealth,
  exportInterviewReport,
  getInterviewReport,
  getInterviewSession,
  getMe,
  listInterviewSessions,
  login,
  register,
  startInterview,
  websocketUrl,
} from "./api";
import { AppHeader } from "./components/AppHeader";
import type { ConnectionState, View } from "./components/AppHeader";
import { AuthPage } from "./pages/AuthPage";
import { HistoryPage } from "./pages/HistoryPage";
import { InterviewPage } from "./pages/InterviewPage";
import { ReportPage } from "./pages/ReportPage";
import { SetupPage } from "./pages/SetupPage";
import type {
  AnswerSubmission,
  AuthMode,
  ChatItem,
  CurrentTurn,
  HistoryFilter,
  InterviewFinish,
  InterviewMode,
  InterviewReport,
  InterviewSessionSnapshot,
  InterviewSessionSummary,
  InterviewSync,
  InterviewTurnMessage,
  ReportContext,
  ReportExportFormat,
  ReportExportState,
  ReportVerification,
  ResumeUploadOutcome,
  ServerMessage,
  SessionChatMessage,
  UserPublic,
} from "./types";

const sampleJd = `岗位：AI 应用开发工程师

岗位职责：
1. 参与 AI Agent、RAG、智能问答和工作流编排等大模型应用的设计与开发；
2. 使用 Python / FastAPI 构建后端服务，支持流式对话、文件上传、异步任务和 WebSocket 实时交互；
3. 负责向量检索、Prompt Engineering、结构化输出、模型调用稳定性和效果评估；
4. 与产品和前端协作，将原型能力落地为可演示、可部署的 AI 应用。

岗位要求：
- 熟悉 Python、FastAPI、LangChain/LangGraph 或同类 Agent 框架；
- 理解 RAG 的切分、召回、重排、评估和工程化优化；
- 熟悉 REST API、WebSocket、数据库和基础部署流程；
- 有 AI 应用项目经验，能解释架构设计、异常处理和效果评估方法。`;

const uid = () => `${Date.now()}-${Math.random().toString(16).slice(2)}`;
const AUTH_TOKEN_KEY = "ai-mock-auth-token";
const RECONNECT_DELAYS_MS = [1000, 2000, 4000] as const;
const REPORT_DELAYS_MS = [1000, 2000, 4000] as const;
const QUERY_TIMEOUT_MS = 8000;
const CONNECT_TIMEOUT_MS = 12000;
const REPORT_VERIFICATION_LIMIT = 3;

type Account = { token: string };

type HistoryScope = {
  account: Account;
  userId: string;
  revision: number;
  loading: boolean;
  rows: Map<string, InterviewSessionSummary>;
  checks: Map<string, ReportVerification>;
  queue: Set<string>;
};

type ReportCheck = { scope: HistoryScope; sessionId: string };
type ExportSource = "history" | "report";
type ReportExport = { sessionId: string; controller: AbortController; popup: Window | null };

function exportKey(source: ExportSource, sessionId: string, format: ReportExportFormat) {
  return `${source}:${sessionId}:${format}`;
}

type LiveInterview = {
  id: string;
  userId: string;
  mode: InterviewMode;
  jd: string;
  title?: string;
  resumeName?: string;
  maxFollowUps: number;
  messages: ChatItem[];
  history: SessionChatMessage[];
  turn: CurrentTurn | null;
  draft: string;
  draftPosition: number | null;
  submission: AnswerSubmission | null;
  connection: ConnectionState;
  sync: InterviewSync;
  status: string;
  error: string;
  finish: InterviewFinish;
  stopSent: boolean;
  endObserved: boolean;
};

type InterviewSocket = {
  ws: WebSocket;
  frame: InterviewTurnMessage | null;
  sentAnswerId?: string;
  lastSequence: number;
};

type EvaluationWait = {
  attempts: number;
  timer?: number;
  request?: AbortController;
};

type LiveContext = {
  account: Account;
  interview: LiveInterview;
  socket: InterviewSocket | null;
  connectTimer?: number;
  reconnectTimer?: number;
  reconnectAttempts: number;
  snapshotRequest: number;
  evaluationWait?: EvaluationWait;
  reportTimer?: number;
  reportAttempts: number;
  checkingReport: boolean;
};

function validateResumeFile(file: File | null): string {
  if (!file) return "";
  if (!/^.+\.(pdf|png|jpe?g)$/i.test(file.name)) return "简历格式须为 PDF、PNG、JPG 或 JPEG。";
  if (file.size === 0) return "简历文件为空，请重新选择。";
  return "";
}

function createLiveInterview(
  input: Pick<LiveInterview, "id" | "userId" | "mode" | "jd" | "maxFollowUps" | "resumeName" | "title">,
  opening?: ChatItem,
): LiveInterview {
  return {
    ...input,
    messages: opening ? [opening] : [],
    history: [],
    turn: null,
    draft: "",
    draftPosition: null,
    submission: null,
    connection: "idle",
    sync: "syncing",
    status: "正在准备实时面试。",
    error: "",
    finish: "active",
    stopSent: false,
    endObserved: false,
  };
}

function pendingAnswer(submission: AnswerSubmission | null): AnswerSubmission | null {
  return submission && submission.phase !== "confirmed" && submission.phase !== "failed"
    ? submission
    : null;
}

function canSubmitAnswer(interview: LiveInterview): boolean {
  return (
    interview.connection === "open" &&
    interview.sync === "ready" &&
    interview.finish === "active" &&
    interview.turn !== null &&
    !pendingAnswer(interview.submission) &&
    (!interview.draft.trim() || interview.draftPosition === interview.turn.position)
  );
}

function extendsHistory(previous: SessionChatMessage[], current: SessionChatMessage[]): boolean {
  return previous.every((item, index) =>
    item.role === current[index]?.role && item.content === current[index]?.content,
  );
}

function isInterviewReport(value: unknown): value is InterviewReport {
  if (!value || typeof value !== "object" || Array.isArray(value)) return false;
  if ("overall_score" in value && typeof value.overall_score === "number" &&
    Number.isFinite(value.overall_score) && value.overall_score >= 1 && value.overall_score <= 10) return true;
  if ("grade" in value && typeof value.grade === "string" && /^[ABCD]$/.test(value.grade)) return true;
  return Object.entries(value).some(([key, field]) => {
    if (key === "overall_assessment" || key === "hiring_recommendation") {
      return typeof field === "string" && Boolean(field.trim());
    }
    return ["skill_scores", "round_scores", "strengths", "improvements", "missed_knowledge", "study_suggestions"].includes(key) &&
      Array.isArray(field) && field.length > 0;
  });
}

function canResumeSession(status: InterviewSessionSummary["status"]): boolean {
  return status === "pending" || status === "analyzing" || status === "interviewing" || status === "evaluating";
}

function definitelyRejected(message: string): boolean {
  return (
    message === "Answer cannot be empty" ||
    message === "No interview question is ready yet. Please wait." ||
    message === "The current question was just sent. Please answer after it is displayed." ||
    /^Too many answers\. Please retry after \d+ seconds\.$/.test(message)
  );
}

const difficultyName = (difficulty?: string) => {
  const map: Record<string, string> = {
    easy: "基础",
    medium: "中等",
    hard: "进阶",
  };
  return difficulty ? (map[difficulty] ?? difficulty) : "";
};

const statusText = (stage: string, fallback: string) => {
  const map: Record<string, string> = {
    analyzing_jd: "正在分析 JD、简历和历史记忆，准备个性化问题。",
    analyzing_resume: "正在分析简历中的项目、技能和经历。",
    resume_analyzed: "简历分析完成。",
    preparing_profile: "正在并行分析 JD 和简历。",
    profile_ready: "JD 和简历分析完成，开始准备个性化题目。",
    jd_analyzed: "JD 分析完成。",
    retrieving_questions: "正在从题库检索相关参考问题。",
    retrieval_complete: "题库检索完成。",
    planning_questions: "正在规划个性化面试问题。",
    questions_planned: "个性化问题规划完成。",
    questions_ready: "问题已准备好，面试即将开始。",
    resumed: "正在读取已保存的面试进度。",
    waiting: "正在等待下一轮问题。",
    processing: "正在处理面试流程，请稍候。",
    evaluating: "正在结束面试并生成评估报告。",
    pong: "连接正常。",
  };
  return map[stage] ?? fallback;
};

export function App() {
  const [view, setView] = useState<View>("setup");
  const [jdText, setJdText] = useState(sampleJd);
  const [setupMode, setSetupMode] = useState<InterviewMode>("professional");
  const [maxFollowUps, setMaxFollowUps] = useState(2);
  const [authToken, setAuthToken] = useState(() => localStorage.getItem(AUTH_TOKEN_KEY) ?? "");
  const [currentUser, setCurrentUser] = useState<UserPublic | null>(null);
  const [authMode, setAuthMode] = useState<AuthMode>("login");
  const [authUsername, setAuthUsername] = useState("");
  const [authPassword, setAuthPassword] = useState("");
  const [displayName, setDisplayName] = useState("");
  const [authError, setAuthError] = useState("");
  const [authRecoveryError, setAuthRecoveryError] = useState("");
  const [authRetry, setAuthRetry] = useState(0);
  const [isAuthenticating, setIsAuthenticating] = useState(false);
  const [isCheckingAuth, setIsCheckingAuth] = useState(true);
  const [resumeFile, setResumeFile] = useState<File | null>(null);
  const [resumeOutcome, setResumeOutcome] = useState<ResumeUploadOutcome | null>(null);
  const [historyItems, setHistoryItems] = useState<InterviewSessionSummary[]>([]);
  const [historyFilter, setHistoryFilter] = useState<HistoryFilter>("all");
  const [isHistoryLoading, setIsHistoryLoading] = useState(false);
  const [historyError, setHistoryError] = useState("");
  const [live, setLive] = useState<LiveInterview | null>(null);
  const [setupError, setSetupError] = useState("");
  const [isStarting, setIsStarting] = useState(false);
  const [reportContext, setReportContext] = useState<ReportContext | null>(null);
  const [reportChecks, setReportChecks] = useState(new Map<string, ReportVerification>());
  const [exportStates, setExportStates] = useState<Record<string, ReportExportState | undefined>>({});
  const [health, setHealth] = useState<{ status: string; model?: string; debug?: boolean } | null>(
    null,
  );

  const accountRef = useRef<Account>({ token: authToken });
  const authSubmitRef = useRef<Account | null>(null);
  const startPendingRef = useRef(false);
  const navigationRef = useRef(0);
  const viewRef = useRef<View>("setup");
  const historyScrollRef = useRef(0);
  const historyScopeRef = useRef<HistoryScope | null>(null);
  const runningChecksRef = useRef(new Set<ReportCheck>());
  const activeExportsRef = useRef(new Map<string, ReportExport>());
  const liveSessionsRef = useRef(new Map<string, LiveInterview>());
  const liveContextRef = useRef<LiveContext | null>(null);

  useEffect(() => {
    checkHealth().then(setHealth).catch(() => setHealth(null));
  }, []);

  useEffect(() => {
    let active = true;
    const account = accountRef.current;
    if (!authToken) {
      setIsCheckingAuth(false);
      return;
    }
    if (account.token !== authToken) return;

    setIsCheckingAuth(true);
    setAuthRecoveryError("");
    getMe(authToken)
      .then((user) => {
        if (active && accountRef.current === account) {
          setCurrentUser(user);
        }
      })
      .catch((err: unknown) => {
        if (!active || accountRef.current !== account) return;
        if (err instanceof ApiError && err.status === 401) {
          handleLogout();
          setAuthError(err.message);
        } else {
          const detail = err instanceof Error ? err.message : "请稍后重试。";
          setAuthRecoveryError(`暂时无法验证登录状态。${detail}`);
        }
      })
      .finally(() => {
        if (active && accountRef.current === account) {
          setIsCheckingAuth(false);
        }
      });

    return () => {
      active = false;
    };
  }, [authToken, authRetry]);

  useEffect(() => {
    return () => closeSocket(false);
  }, []);

  useLayoutEffect(() => {
    if (view === "history") window.scrollTo({ top: historyScrollRef.current, behavior: "instant" });
    if (view === "report") window.scrollTo({ top: 0, behavior: "instant" });
  }, [view, reportContext?.sessionId]);

  const resumeFileError = validateResumeFile(resumeFile);
  const canStart = Boolean(
    currentUser &&
      authToken &&
      jdText.trim().length >= 10 &&
      (setupMode === "professional" || setupMode === "practice") &&
      Number.isInteger(maxFollowUps) &&
      maxFollowUps >= 0 &&
      maxFollowUps <= 5 &&
      !resumeFileError &&
      !isStarting,
  );


  function getHistoryScope(account: Account, userId: string): HistoryScope {
    const existing = historyScopeRef.current;
    if (existing?.account === account && existing.userId === userId) return existing;
    const scope: HistoryScope = {
      account,
      userId,
      revision: 0,
      loading: false,
      rows: new Map(),
      checks: new Map(),
      queue: new Set(),
    };
    historyScopeRef.current = scope;
    return scope;
  }

  function isCurrentHistory(scope: HistoryScope): boolean {
    return historyScopeRef.current === scope && accountRef.current === scope.account;
  }

  function publishReportChecks(scope: HistoryScope) {
    if (isCurrentHistory(scope)) setReportChecks(new Map(scope.checks));
  }

  async function loadHistory() {
    const account = accountRef.current;
    if (!currentUser || !authToken || account.token !== authToken) return;
    const scope = getHistoryScope(account, currentUser.id);
    if (scope.loading) return;
    scope.loading = true;
    setIsHistoryLoading(true);
    setHistoryError("");
    try {
      const items = await listInterviewSessions(authToken, AbortSignal.timeout(QUERY_TIMEOUT_MS));
      if (!isCurrentHistory(scope)) return;
      const previousRows = scope.rows;
      scope.revision += 1;
      scope.rows = new Map(items.map((item) => [item.session_id, item]));
      scope.queue.clear();
      for (const [id, check] of scope.checks) {
        const item = scope.rows.get(id);
        const previous = previousRows.get(id);
        const changedCompletion = Boolean(
          previous?.status === "completed" && item?.status === "completed" &&
          previous.completed_at && item.completed_at && previous.completed_at !== item.completed_at,
        );
        if (changedCompletion || (item && item.status !== "completed") ||
          check.status === "checking" || (!item && check.status !== "available")) {
          scope.checks.delete(id);
        }
      }
      for (const item of items) {
        const check = scope.checks.get(item.session_id);
        if (item.status === "completed" && (!check || check.status === "unknown")) {
          scope.queue.add(item.session_id);
        }
      }
      setHistoryItems(items);
      publishReportChecks(scope);
      pumpReportChecks(scope);
    } catch (err) {
      if (isCurrentHistory(scope)) {
        setHistoryError(err instanceof Error ? err.message : "加载历史记录失败。");
      }
    } finally {
      scope.loading = false;
      if (isCurrentHistory(scope)) setIsHistoryLoading(false);
    }
  }

  function pumpReportChecks(scope: HistoryScope) {
    if (!isCurrentHistory(scope) || viewRef.current !== "history") return;
    const running = runningChecksRef.current;
    for (const sessionId of scope.queue) {
      if (running.size >= REPORT_VERIFICATION_LIMIT) break;
      if (Array.from(running).some((job) => job.scope === scope && job.sessionId === sessionId)) continue;
      scope.queue.delete(sessionId);
      const job: ReportCheck = { scope, sessionId };
      running.add(job);
      scope.checks.set(sessionId, { status: "checking" });
      publishReportChecks(scope);
      void verifyHistoryReport(job, scope.revision);
    }
  }

  function retryHistoryReport(sessionId: string) {
    const scope = historyScopeRef.current;
    if (!scope || !isCurrentHistory(scope) || scope.rows.get(sessionId)?.status !== "completed") return;
    if (scope.checks.get(sessionId)?.status !== "error") return;
    scope.checks.set(sessionId, { status: "unknown" });
    scope.queue.add(sessionId);
    publishReportChecks(scope);
    pumpReportChecks(scope);
  }

  async function verifyHistoryReport(job: ReportCheck, revision: number) {
    const { scope, sessionId } = job;
    const current = () => isCurrentHistory(scope) && scope.revision === revision &&
      scope.rows.get(sessionId)?.status === "completed" && scope.checks.get(sessionId)?.status === "checking";
    try {
      const data = await getInterviewReport(scope.account.token, sessionId, AbortSignal.timeout(QUERY_TIMEOUT_MS));
      if (!isInterviewReport(data)) throw new Error("服务返回的评估报告不完整。");
      if (current()) scope.checks.set(sessionId, { status: "available", report: data });
    } catch (err) {
      if (!current()) return;
      const missing = err instanceof ApiError && err.status === 404 && err.message === "Report not found";
      const unfinished = err instanceof ApiError && err.status === 400 && err.message === "Interview not yet completed";
      if (missing || unfinished) {
        try {
          const snapshot = await getInterviewSession(scope.account.token, sessionId, AbortSignal.timeout(QUERY_TIMEOUT_MS));
          if (!current()) return;
          if (snapshot.session_id !== sessionId || snapshot.user_id !== scope.userId) {
            throw new Error("无法核实会话归属。");
          }
          if (snapshot.status !== "completed") {
            scope.checks.set(sessionId, { status: "error", message: "会话状态已变化，正在刷新历史记录。" });
            setHistoryItems((items) => items.map((item) => item.session_id === sessionId
              ? { ...item, status: snapshot.status }
              : item));
            void loadHistory();
            return;
          }
          if (missing) {
            scope.checks.set(sessionId, { status: "missing" });
            return;
          }
        } catch (snapshotError) {
          err = snapshotError;
        }
      }
      if (current()) {
        scope.checks.set(sessionId, {
          status: "error",
          message: err instanceof Error ? err.message : "无法核验评估报告。",
        });
      }
    } finally {
      runningChecksRef.current.delete(job);
      publishReportChecks(scope);
      const currentScope = historyScopeRef.current;
      if (currentScope) pumpReportChecks(currentScope);
    }
  }

  async function handleAuthSubmit(event: FormEvent) {
    event.preventDefault();
    if (authSubmitRef.current || accountRef.current.token || isCheckingAuth) return;
    const account = accountRef.current;
    authSubmitRef.current = account;
    setAuthError("");
    setIsAuthenticating(true);
    try {
      const response =
        authMode === "login"
          ? await login({ username: authUsername.trim(), password: authPassword })
          : await register({
              username: authUsername.trim(),
              password: authPassword,
              displayName: displayName.trim(),
            });
      if (accountRef.current !== account) return;
      localStorage.setItem(AUTH_TOKEN_KEY, response.access_token);
      accountRef.current = { token: response.access_token };
      setAuthToken(response.access_token);
      setCurrentUser(response.user);
      setAuthPassword("");
      setDisplayName("");
      setAuthRecoveryError("");
      navigateTo("setup");
    } catch (err) {
      if (accountRef.current === account) {
        setAuthError(err instanceof Error ? err.message : "认证失败，请稍后重试。");
      }
    } finally {
      if (authSubmitRef.current === account) {
        authSubmitRef.current = null;
        setIsAuthenticating(false);
      }
    }
  }

  function navigateTo(nextView: View) {
    if (viewRef.current !== nextView) {
      if (viewRef.current === "history") historyScrollRef.current = window.scrollY;
      cancelReportExports();
    }
    viewRef.current = nextView;
    navigationRef.current += 1;
    setView(nextView);
  }

  function handleLogout() {
    accountRef.current = { token: "" };
    authSubmitRef.current = null;
    startPendingRef.current = false;
    localStorage.removeItem(AUTH_TOKEN_KEY);
    setAuthToken("");
    setCurrentUser(null);
    setAuthMode("login");
    setAuthUsername("");
    setAuthPassword("");
    setDisplayName("");
    setAuthError("");
    setAuthRecoveryError("");
    setIsCheckingAuth(false);
    setIsAuthenticating(false);
    setJdText(sampleJd);
    setSetupMode("professional");
    setMaxFollowUps(2);
    setResumeFile(null);
    setResumeOutcome(null);
    setSetupError("");
    setIsStarting(false);
    setHistoryItems([]);
    setHistoryFilter("all");
    historyScopeRef.current = null;
    setReportChecks(new Map());
    setHistoryError("");
    setIsHistoryLoading(false);
    liveSessionsRef.current.clear();
    resetAll();
    historyScrollRef.current = 0;
    setExportStates({});
  }

  function handleResumeFile(file: File | null) {
    if (startPendingRef.current) return;
    setResumeFile(file);
    setResumeOutcome(null);
    setSetupError("");
  }

  async function handleStart() {
    const account = accountRef.current;
    if (!currentUser || !canStart || startPendingRef.current || account.token !== authToken) return;
    const navigation = navigationRef.current;
    startPendingRef.current = true;
    setIsStarting(true);
    setResumeOutcome(null);
    setSetupError("");
    try {
      const response = await startInterview({
        jdText: jdText.trim(),
        maxFollowUps,
        mode: setupMode,
        token: authToken,
        resumeFile,
      });
      if (accountRef.current !== account || navigationRef.current !== navigation) return;
      if (typeof response.session_id !== "string" || !response.session_id.trim()) {
        throw new Error("服务未返回有效的面试会话编号，请重试。");
      }
      if (resumeFile && response.resume) {
        setResumeOutcome({ status: "parsed", result: response.resume });
      }
      setReportContext(null);
      const opening: ChatItem = {
        id: uid(),
        role: "system",
        content:
          response.mode === "professional"
            ? "专业面试会话已创建，正在准备第一题。"
            : "练习面试会话已创建，正在准备第一题。",
      };
      const warnings = response.resume?.warnings;
      if (warnings?.length) {
        opening.content += `\n简历解析提示：\n${warnings.join("\n")}`;
      }
      activateInterview(
        createLiveInterview({
          id: response.session_id,
          userId: currentUser.id,
          mode: response.mode,
          jd: jdText.trim(),
          maxFollowUps,
          resumeName: response.resume?.metadata?.file_name || resumeFile?.name,
        }, opening),
      );
      void loadHistory();
    } catch (err) {
      if (accountRef.current !== account || navigationRef.current !== navigation) return;
      const message = err instanceof Error ? err.message : "创建面试失败，请重试。";
      if (resumeFile) {
        setResumeOutcome({ status: "failed", error: message });
      } else {
        setSetupError(message);
      }
    } finally {
      if (accountRef.current === account) {
        startPendingRef.current = false;
        setIsStarting(false);
      }
    }
  }


  function isActive(context: LiveContext): boolean {
    return liveContextRef.current === context && accountRef.current === context.account;
  }

  function publishInterview(context: LiveContext) {
    if (isActive(context)) setLive({ ...context.interview });
  }

  function markAnswerUncertain(interview: LiveInterview) {
    const pending = pendingAnswer(interview.submission);
    if (pending) interview.submission = { ...pending, phase: "uncertain" };
  }

  function markInterviewFailed(context: LiveContext) {
    const { interview } = context;
    interview.finish = "failed";
    interview.sync = "blocked";
    interview.status = "面试处理失败。";
    interview.error = "当前会话无法继续作答或生成评估报告。";
    markAnswerUncertain(interview);

    window.clearTimeout(context.connectTimer);
    window.clearTimeout(context.reconnectTimer);
    window.clearTimeout(context.reportTimer);
    context.connectTimer = undefined;
    context.reconnectTimer = undefined;
    context.reportTimer = undefined;
    const ws = context.socket?.ws;
    context.socket = null;
    interview.connection = "closed";
    if (ws && ws.readyState < WebSocket.CLOSING) ws.close(1000, "interview failed");
  }

  function closeSocket(clearView = true) {
    const context = liveContextRef.current;
    liveContextRef.current = null;
    if (context) {
      window.clearTimeout(context.connectTimer);
      window.clearTimeout(context.reconnectTimer);
      window.clearTimeout(context.reportTimer);
      window.clearTimeout(context.evaluationWait?.timer);
      context.evaluationWait?.request?.abort();
      markAnswerUncertain(context.interview);
      context.interview.connection = "closed";
      context.interview.sync = "syncing";
      const ws = context.socket?.ws;
      if (ws && ws.readyState < WebSocket.CLOSING) ws.close(1000, "client navigation");
    }
    if (clearView) setLive(null);
  }

  function activateInterview(interview: LiveInterview, verifyEvaluation = false) {
    const account = accountRef.current;
    if (!authToken || account.token !== authToken || currentUser?.id !== interview.userId) return;
    closeSocket();
    const context: LiveContext = {
      account,
      interview,
      socket: null,
      reconnectAttempts: 0,
      snapshotRequest: 0,
      reportAttempts: 0,
      checkingReport: false,
    };
    liveSessionsRef.current.set(interview.id, interview);
    liveContextRef.current = context;
    navigateTo("interview");
    if (verifyEvaluation && interview.finish === "active") {
      context.evaluationWait = { attempts: 0 };
      interview.connection = "idle";
      interview.sync = "syncing";
      void waitForEvaluation(context);
      return;
    }
    publishInterview(context);
    if (interview.finish === "active") connectSocket(context);
    else if (interview.finish !== "ready" && interview.finish !== "no-report") void checkReport(context);
  }

  async function waitForEvaluation(context: LiveContext, manual = false) {
    const wait = context.evaluationWait;
    if (!wait || !isActive(context) || wait.request) return;
    if (manual) {
      window.clearTimeout(wait.timer);
      wait.timer = undefined;
      wait.attempts = 0;
    }

    const request = new AbortController();
    wait.request = request;
    wait.attempts += 1;
    const { interview } = context;
    interview.status = "正在核对会话处理进度。";
    interview.error = "";
    publishInterview(context);
    try {
      const signal = AbortSignal.any([request.signal, AbortSignal.timeout(QUERY_TIMEOUT_MS)]);
      const snapshot = await readOwnedSession(context, signal);
      if (!isActive(context) || context.evaluationWait !== wait) return;
      updateConfiguration(interview, snapshot);
      if (snapshot.status === "evaluating") {
        const delay = REPORT_DELAYS_MS[wait.attempts - 1];
        if (delay === undefined) {
          interview.sync = "blocked";
          interview.status = "会话仍在处理中，可稍后点击「核对会话」重试。";
        } else {
          interview.status = "会话仍在处理中，正在等待状态更新。";
          wait.timer = window.setTimeout(() => {
            wait.timer = undefined;
            void waitForEvaluation(context);
          }, delay);
        }
        publishInterview(context);
        return;
      }

      context.evaluationWait = undefined;
      if (snapshot.status === "failed") {
        markInterviewFailed(context);
        publishInterview(context);
      } else if (snapshot.status === "completed") {
        interview.endObserved = true;
        interview.finish = "waiting";
        interview.status = "面试已结束，正在查询评估报告。";
        publishInterview(context);
        void checkReport(context, snapshot);
      } else {
        connectSocket(context);
      }
    } catch (err) {
      if (!isActive(context) || context.evaluationWait !== wait) return;
      interview.sync = "blocked";
      interview.status = "暂时无法核对会话，可稍后重试。";
      interview.error = err instanceof Error ? err.message : "无法核对会话。";
      publishInterview(context);
    } finally {
      wait.request = undefined;
    }
  }

  function scheduleReconnect(context: LiveContext) {
    if (!isActive(context) || context.interview.finish !== "active" || context.reconnectTimer !== undefined) return;
    const delay = RECONNECT_DELAYS_MS[context.reconnectAttempts];
    if (delay === undefined) {
      if (context.interview.connection !== "open") context.interview.connection = "error";
      context.interview.status = "自动重连次数已用完，可手动重连或核对会话。";
      publishInterview(context);
      return;
    }
    context.reconnectAttempts += 1;
    context.reconnectTimer = window.setTimeout(() => {
      context.reconnectTimer = undefined;
      connectSocket(context);
    }, delay);
  }

  function connectSocket(context: LiveContext) {
    if (!isActive(context) || context.interview.finish !== "active" || context.evaluationWait) return;
    const interview = context.interview;
    const priorSocket = context.socket?.ws;
    context.socket = null;
    context.snapshotRequest += 1;
    window.clearTimeout(context.connectTimer);
    window.clearTimeout(context.reconnectTimer);
    context.reconnectTimer = undefined;
    if (priorSocket && priorSocket.readyState < WebSocket.CLOSING) {
      markAnswerUncertain(interview);
      priorSocket.close(1000, "reconnecting");
    }

    interview.connection = "connecting";
    interview.sync = "syncing";
    interview.status = "正在连接实时面试。";
    interview.error = "";
    publishInterview(context);

    let ws: WebSocket;
    try {
      ws = new WebSocket(websocketUrl(interview.id, context.account.token));
    } catch {
      interview.connection = "error";
      interview.error = "无法打开实时连接，请重连或核对会话。";
      void verifySession(context);
      scheduleReconnect(context);
      publishInterview(context);
      return;
    }

    const socket: InterviewSocket = { ws, frame: null, lastSequence: 0 };
    context.socket = socket;
    const isCurrent = () => isActive(context) && context.socket === socket;
    context.connectTimer = window.setTimeout(() => {
      if (isCurrent() && ws.readyState === WebSocket.CONNECTING) ws.close();
    }, CONNECT_TIMEOUT_MS);

    ws.onopen = () => {
      if (!isCurrent()) return;
      window.clearTimeout(context.connectTimer);
      interview.connection = "open";
      interview.status = "正在同步会话。";
      publishInterview(context);
      void verifySession(context);
    };
    ws.onmessage = (event) => {
      if (!isCurrent()) return;
      let payload: ServerMessage;
      try {
        payload = JSON.parse(event.data) as ServerMessage;
      } catch {
        interview.error = "实时连接返回了无法读取的消息。";
        publishInterview(context);
        return;
      }
      handleServerMessage(context, socket, payload);
    };
    ws.onerror = () => {
      if (!isCurrent()) return;
      markAnswerUncertain(interview);
      interview.connection = "error";
      interview.sync = "blocked";
      interview.error = "实时连接异常。";
      publishInterview(context);
    };
    ws.onclose = (event) => {
      if (!isCurrent()) return;
      window.clearTimeout(context.connectTimer);
      markAnswerUncertain(interview);
      interview.connection = "closed";
      interview.sync = "syncing";
      interview.status = "连接中断，正在核对会话。";
      publishInterview(context);
      if (interview.finish !== "active") {
        void checkReport(context);
      } else {
        void verifySession(context);
        if (![4401, 4403, 4004].includes(event.code)) scheduleReconnect(context);
      }
    };
  }

  async function readOwnedSession(
    context: LiveContext,
    signal = AbortSignal.timeout(QUERY_TIMEOUT_MS),
  ): Promise<InterviewSessionSnapshot> {
    const { account, interview } = context;
    const snapshot = await getInterviewSession(account.token, interview.id, signal);
    if (snapshot.session_id !== interview.id || snapshot.user_id !== interview.userId) {
      throw new ApiError("会话归属无法核实。", 403);
    }
    if (
      !Array.isArray(snapshot.conversation_history) ||
      !Number.isInteger(snapshot.current_question_index) ||
      !Number.isInteger(snapshot.follow_up_count)
    ) {
      throw new Error("服务返回的会话位置不完整。");
    }
    return snapshot;
  }

  function updateConfiguration(interview: LiveInterview, snapshot: InterviewSessionSnapshot) {
    interview.jd = snapshot.jd_text;
    interview.maxFollowUps = snapshot.max_follow_ups;
  }

  function mergeTranscript(interview: LiveInterview, history: SessionChatMessage[], turn?: CurrentTurn) {
    const messagesById = new Map(interview.messages.map((message) => [message.id, message]));
    const opening = interview.messages.filter((message) => !message.id.startsWith("conversation-"));
    const messages = history.map((message, position): ChatItem => {
      const id = "conversation-" + position;
      const current = turn?.position === position ? turn : undefined;
      const meta = current
        ? [
            "第 " + current.questionIndex + " 题",
            current.followUpNumber ? "追问 " + current.followUpNumber : "",
            difficultyName(current.difficulty),
          ].filter(Boolean).join(" · ")
        : messagesById.get(id)?.meta;
      return { ...message, id, meta };
    });
    interview.history = history;
    interview.messages = [...opening, ...messages];
  }

  function confirmFromHistory(interview: LiveInterview, snapshot: InterviewSessionSnapshot) {
    const pending = pendingAnswer(interview.submission);
    if (!pending || pending.userId !== interview.userId || pending.sessionId !== interview.id) return;

    // The session history is append-only. Require the candidate entry immediately
    // after the previously verified prompt and evidence that the graph has advanced.
    const history = snapshot.conversation_history;
    const reply = history[pending.turn.position + 1];
    const advanced =
      snapshot.status === "completed" ||
      (snapshot.status === "interviewing" &&
        history.length > pending.turn.position + 2 &&
        history[history.length - 1]?.role === "interviewer");
    if (advanced && reply?.role === "candidate" && reply.content === pending.originalText.trim()) {
      interview.submission = { ...pending, phase: "confirmed" };
    }
  }

  async function verifySession(context: LiveContext) {
    if (!isActive(context) || context.interview.finish !== "active") return;
    const requestId = ++context.snapshotRequest;
    const socket = context.socket;
    const interview = context.interview;
    try {
      const snapshot = await readOwnedSession(context);
      if (!isActive(context) || context.snapshotRequest !== requestId || interview.finish !== "active") return;
      updateConfiguration(interview, snapshot);
      if (snapshot.status === "completed") {
        interview.endObserved = true;
        interview.finish = "waiting";
        interview.status = "面试已结束，正在查询评估报告。";
        publishInterview(context);
        void checkReport(context, snapshot);
        return;
      }
      if (snapshot.status === "failed") {
        markInterviewFailed(context);
        publishInterview(context);
        return;
      }

      const history = snapshot.conversation_history;
      if (!extendsHistory(interview.history, history)) {
        markAnswerUncertain(interview);
        interview.sync = "blocked";
        interview.error = "会话记录与此前核实的位置不一致，请重新核对。";
        publishInterview(context);
        return;
      }

      const pending = pendingAnswer(interview.submission);
      confirmFromHistory(interview, snapshot);
      const position = history.length - 1;
      const last = history[position];
      const frame = socket?.frame;
      const frameMatches =
        snapshot.status === "interviewing" &&
        frame &&
        last?.role === "interviewer" &&
        frame.question_index === snapshot.current_question_index + 1 &&
        (frame.type === "follow_up" ? frame.follow_up_number : 0) === snapshot.follow_up_count &&
        frame.content === last.content;
      const socketOpen = socket?.ws.readyState === WebSocket.OPEN;
      if (!frameMatches || !socketOpen) {
        if (pending && !pendingAnswer(interview.submission)) mergeTranscript(interview, history);
        interview.sync = frame ? "blocked" : "syncing";
        if (frame && snapshot.status === "interviewing" && socketOpen) {
          interview.error = "会话位置与实时题目未对齐，正在等待重新同步。";
          scheduleReconnect(context);
        }
        publishInterview(context);
        return;
      }

      if (pendingAnswer(interview.submission)) {
        markAnswerUncertain(interview);
        interview.sync = "blocked";
        interview.status = "答案仍待确认，可再次核对会话。";
        publishInterview(context);
        return;
      }

      const previous = interview.turn;
      const sameQuestion =
        frame.type === "follow_up" &&
        previous?.questionIndex === frame.question_index &&
        (position === previous.position ||
          (position === previous.position + 2 && frame.follow_up_number === previous.followUpNumber + 1));
      const turn: CurrentTurn = {
        position,
        questionIndex: frame.question_index,
        followUpNumber: frame.type === "follow_up" ? frame.follow_up_number : 0,
        totalQuestions: frame.type === "question" ? frame.total_questions : sameQuestion ? previous.totalQuestions : undefined,
        skillTags: frame.type === "question" ? frame.skill_tags : sameQuestion ? previous.skillTags : undefined,
        difficulty: frame.type === "question" ? frame.difficulty : sameQuestion ? previous.difficulty : undefined,
      };
      interview.turn = turn;
      mergeTranscript(interview, history, turn);
      interview.sync = "ready";
      interview.status = turn.followUpNumber ? "请作答当前追问。" : "请作答当前问题。";
      if (interview.submission?.phase !== "failed" || interview.submission.turn.position !== turn.position) {
        interview.error = "";
      }
      context.reconnectAttempts = 0;
      window.clearTimeout(context.reconnectTimer);
      context.reconnectTimer = undefined;
      publishInterview(context);
    } catch (err) {
      if (!isActive(context) || context.snapshotRequest !== requestId || interview.finish !== "active") return;
      markAnswerUncertain(interview);
      interview.sync = "blocked";
      interview.status = "尚未同步会话。";
      interview.error = err instanceof Error ? err.message : "无法核对会话。";
      publishInterview(context);
    }
  }

  function scheduleReportCheck(context: LiveContext) {
    if (!isActive(context) || context.reportTimer !== undefined || context.reportAttempts > REPORT_DELAYS_MS.length) return;
    const delay = REPORT_DELAYS_MS[Math.max(0, context.reportAttempts - 1)];
    context.reportTimer = window.setTimeout(() => {
      context.reportTimer = undefined;
      void checkReport(context);
    }, delay);
  }

  function showReport(context: LiveContext, data: InterviewReport) {
    if (!isActive(context)) return;
    const { interview } = context;
    interview.finish = "ready";
    interview.status = "评估报告已生成。";
    interview.error = "";
    const scope = getHistoryScope(context.account, interview.userId);
    scope.checks.set(interview.id, { status: "available", report: data });
    scope.queue.delete(interview.id);
    publishReportChecks(scope);
    const summary = scope.rows.get(interview.id);
    const jobTitle = interview.jd.match(/^\s*(?:目标)?岗位[：:]\s*(.+)$/m)?.[1].trim();
    setReportContext({
      userId: interview.userId,
      sessionId: interview.id,
      mode: interview.mode,
      source: "live",
      title: summary?.title || interview.title || jobTitle,
      completedAt: summary?.completed_at,
      report: data,
    });
    closeSocket();
    navigateTo("report");
    void loadHistory();
  }

  async function checkReport(context: LiveContext, knownSnapshot?: InterviewSessionSnapshot) {
    const interview = context.interview;
    if (!isActive(context) || context.checkingReport) return;
    if (interview.finish === "ready" || interview.finish === "no-report" || interview.finish === "failed") return;
    if (context.reportAttempts > REPORT_DELAYS_MS.length) return;
    context.checkingReport = true;
    context.reportAttempts += 1;
    window.clearTimeout(context.reportTimer);
    window.clearTimeout(context.reconnectTimer);
    context.reportTimer = undefined;
    context.reconnectTimer = undefined;
    let retry = true;
    try {
      const snapshot = knownSnapshot ?? await readOwnedSession(context);
      if (!isActive(context)) return;
      updateConfiguration(interview, snapshot);
      if (snapshot.status === "failed") {
        retry = false;
        markInterviewFailed(context);
        return;
      }
      if (snapshot.status !== "completed") {
        interview.finish = interview.endObserved ? "waiting" : "ending";
        interview.status = interview.endObserved ? "评估报告仍在等待确认。" : "面试结束尚未确认。";
        interview.error = "";
        return;
      }

      interview.endObserved = true;
      if (extendsHistory(interview.history, snapshot.conversation_history)) {
        confirmFromHistory(interview, snapshot);
        if (snapshot.conversation_history.length) mergeTranscript(interview, snapshot.conversation_history);
      }
      interview.finish = "waiting";
      interview.status = "正在查询评估报告。";
      interview.error = "";
      publishInterview(context);

      try {
        const data = await getInterviewReport(context.account.token, interview.id, AbortSignal.timeout(QUERY_TIMEOUT_MS));
        if (!isActive(context)) return;
        if (!isInterviewReport(data)) throw new Error("服务返回的评估报告不完整。");
        showReport(context, data);
      } catch (err) {
        if (!isActive(context)) return;
        if (err instanceof ApiError && err.status === 404 && err.message === "Report not found") {
          interview.finish = "no-report";
          interview.status = "面试已结束，暂无评估报告";
          const ws = context.socket?.ws;
          context.socket = null;
          if (ws && ws.readyState < WebSocket.CLOSING) ws.close(1000, "interview completed");
          interview.connection = "closed";
          retry = false;
          void loadHistory();
          return;
        }
        throw err;
      }
    } catch (err) {
      if (!isActive(context)) return;
      const network = err instanceof ApiError && err.status === null;
      interview.finish = network ? "network-error" : "query-failed";
      interview.status = network ? "网络异常，暂时无法查询报告。" : "查询评估报告失败。";
      interview.error = err instanceof Error ? err.message : "请稍后重新查询。";
      retry = !(err instanceof ApiError && (err.status === 401 || err.status === 403));
    } finally {
      context.checkingReport = false;
      if (isActive(context)) {
        publishInterview(context);
        if (retry) scheduleReportCheck(context);
      }
    }
  }

  function checkCurrentInterview() {
    const context = liveContextRef.current;
    if (!context || !isActive(context)) return;
    if (context.evaluationWait) {
      void waitForEvaluation(context, true);
    } else if (context.interview.finish === "active") {
      void verifySession(context);
    } else if (!context.checkingReport) {
      context.reportAttempts = 0;
      void checkReport(context);
    }
  }

  async function openHistoryView() {
    closeSocket();
    setReportContext(null);
    navigateTo("history");
    await loadHistory();
    const scope = historyScopeRef.current;
    if (scope) pumpReportChecks(scope);
  }

  function openHistoricalReport(item: InterviewSessionSummary) {
    const scope = historyScopeRef.current;
    if (!scope || !isCurrentHistory(scope) || currentUser?.id !== scope.userId || viewRef.current !== "history") return;
    const session = scope.rows.get(item.session_id);
    const check = scope.checks.get(item.session_id);
    if (session?.status !== "completed" || check?.status !== "available") return;
    closeSocket();
    setReportContext({
      userId: scope.userId,
      sessionId: session.session_id,
      mode: session.mode,
      source: "history",
      title: session.title,
      completedAt: session.completed_at,
      report: check.report,
    });
    navigateTo("report");
  }


  function cancelReportExports() {
    const jobs = activeExportsRef.current;
    if (!jobs.size) return;
    const keys = [...jobs.keys()];
    for (const job of jobs.values()) {
      job.controller.abort();
      if (job.popup && !job.popup.closed) job.popup.close();
    }
    jobs.clear();
    setExportStates((previous) => {
      const next = { ...previous };
      for (const key of keys) delete next[key];
      return next;
    });
  }

  async function downloadReport(sessionId: string, format: ReportExportFormat, source: ExportSource) {
    const account = accountRef.current;
    if (!currentUser || !authToken || account.token !== authToken || viewRef.current !== source) return;
    if (source === "history") {
      const scope = historyScopeRef.current;
      if (!scope || !isCurrentHistory(scope) || scope.rows.get(sessionId)?.status !== "completed" ||
        scope.checks.get(sessionId)?.status !== "available") return;
    } else if (reportContext?.sessionId !== sessionId || reportContext.userId !== currentUser.id) return;

    const jobs = activeExportsRef.current;
    if (Array.from(jobs.values()).some((job) => job.sessionId === sessionId)) return;
    const key = exportKey(source, sessionId, format);
    const job: ReportExport = { sessionId, controller: new AbortController(), popup: null };
    jobs.set(key, job);
    if (format === "pdf") {
      try {
        job.popup = window.open("about:blank", "_blank");
        if (job.popup) job.popup.opener = null;
      } catch {
        job.popup = null;
      }
    }
    const current = () => accountRef.current === account && viewRef.current === source &&
      jobs.get(key) === job;
    setExportStates((previous) => ({ ...previous, [key]: { status: "loading" } }));
    let succeeded = false;
    try {
      const blob = await exportInterviewReport(authToken, sessionId, format, job.controller.signal);
      if (!current()) return;
      let message = "已下载 Markdown 报告。";
      const filename = "interview-report-" + sessionId.slice(0, 8);
      if (format === "pdf") {
        const printed = await openPrintableReport(blob, filename, job.popup, job.controller.signal);
        message = printed ? "已打开浏览器打印。" : "已下载可打印的 HTML 报告。";
      } else {
        downloadBlob(blob, filename + ".md");
      }
      if (!current()) return;
      succeeded = true;
      setExportStates((previous) => ({ ...previous, [key]: { status: "success", message } }));
    } catch (err) {
      if (!current()) return;
      const message = err instanceof Error ? err.message : "导出报告失败。";
      setExportStates((previous) => ({ ...previous, [key]: { status: "error", message } }));
    } finally {
      if (!succeeded && job.popup && !job.popup.closed) job.popup.close();
      if (jobs.get(key) === job) jobs.delete(key);
    }
  }

  function resumeHistoricalInterview(item: InterviewSessionSummary) {
    if (!currentUser || viewRef.current !== "history" || !canResumeSession(item.status)) return;
    const previous = liveSessionsRef.current.get(item.session_id);
    const interview = previous ?? createLiveInterview({
      id: item.session_id,
      userId: currentUser.id,
      mode: item.mode,
      jd: "",
      title: item.title,
      maxFollowUps: item.max_follow_ups,
    });
    activateInterview(interview, item.status === "evaluating");
  }

  function handleServerMessage(context: LiveContext, socket: InterviewSocket, payload: ServerMessage) {
    const interview = context.interview;
    if (payload.type === "status") {
      if (typeof payload.sequence === "number") {
        if (payload.sequence <= socket.lastSequence) return;
        socket.lastSequence = payload.sequence;
      }
      if (payload.stage === "pong") return;
      const pending = pendingAnswer(interview.submission);
      if (payload.stage === "processing" && pending?.phase === "sending" && socket.sentAnswerId === pending.answerId) {
        interview.submission = { ...pending, phase: "processing" };
      }
      if (interview.finish === "active" && (interview.sync !== "ready" || pending)) {
        interview.status = statusText(payload.stage, payload.message);
      }
      publishInterview(context);
      return;
    }

    if (payload.type === "question" || payload.type === "follow_up") {
      socket.frame = payload;
      if (interview.finish === "active") {
        interview.sync = "syncing";
        interview.status = "正在核对当前题目。";
        publishInterview(context);
        void verifySession(context);
      }
      return;
    }

    if (payload.type === "interview_end") {
      if (interview.endObserved) return;
      interview.endObserved = true;
      interview.finish = "waiting";
      interview.status = "面试已结束，正在等待评估报告。";
      interview.error = "";
      publishInterview(context);
      void checkReport(context);
      return;
    }

    if (payload.type === "report") {
      if (isInterviewReport(payload.data)) {
        showReport(context, payload.data);
      } else {
        interview.endObserved = true;
        interview.finish = "waiting";
        interview.status = "正在核对评估报告。";
        publishInterview(context);
        void checkReport(context);
      }
      return;
    }

    if (payload.type === "error") {
      const pending = pendingAnswer(interview.submission);
      interview.error = payload.message;
      if (pending && socket.sentAnswerId === pending.answerId && definitelyRejected(payload.message)) {
        restoreRejectedAnswer(interview, pending);
      } else if (pending) {
        markAnswerUncertain(interview);
        interview.sync = "blocked";
        void verifySession(context);
      }
      if (interview.finish !== "active") void checkReport(context);
      publishInterview(context);
    }
  }

  function restoreRejectedAnswer(interview: LiveInterview, pending: AnswerSubmission) {
    interview.submission = { ...pending, phase: "failed" };
    interview.draft = pending.originalText;
    interview.draftPosition = pending.turn.position;
    interview.status = "回答未发送或已被明确拒绝，原文已恢复。";
  }

  function updateAnswerDraft(value: string) {
    const context = liveContextRef.current;
    if (!context || !isActive(context) || pendingAnswer(context.interview.submission)) return;
    const interview = context.interview;
    interview.draft = value;
    interview.draftPosition = interview.turn?.position ?? null;
    publishInterview(context);
  }

  function submitAnswer(event: FormEvent) {
    event.preventDefault();
    const context = liveContextRef.current;
    if (!context || !isActive(context)) return;
    const { interview, socket } = context;
    const content = interview.draft.trim();
    if (!canSubmitAnswer(interview) || !interview.turn || !content || !socket) return;
    if (socket.ws.readyState !== WebSocket.OPEN) return;

    const pending: AnswerSubmission = {
      phase: "sending",
      userId: interview.userId,
      sessionId: interview.id,
      turn: interview.turn,
      answerId: uid(),
      originalText: interview.draft,
    };
    interview.submission = pending;
    interview.draft = "";
    interview.draftPosition = null;
    interview.status = "正在发送回答，等待服务端处理。";
    interview.error = "";
    socket.sentAnswerId = pending.answerId;
    try {
      socket.ws.send(JSON.stringify({ type: "answer", content, answer_id: pending.answerId }));
    } catch (err) {
      if (err instanceof DOMException && err.name === "InvalidStateError") {
        restoreRejectedAnswer(interview, pending);
      } else {
        markAnswerUncertain(interview);
        interview.sync = "blocked";
        interview.error = "无法确认回答是否发送，请核对会话。";
      }
    }
    publishInterview(context);
  }

  function stopInterview() {
    const context = liveContextRef.current;
    if (!context || !isActive(context)) return;
    const { interview, socket } = context;
    if (interview.finish !== "active" || interview.stopSent || interview.sync !== "ready") return;
    if (socket?.ws.readyState !== WebSocket.OPEN) return;
    interview.stopSent = true;
    interview.finish = "submitting";
    interview.status = "正在发送结束请求。";
    interview.error = "";
    publishInterview(context);
    try {
      socket.ws.send(JSON.stringify({ type: "stop" }));
      interview.finish = "ending";
      interview.status = "正在结束面试。";
    } catch (err) {
      if (err instanceof DOMException && err.name === "InvalidStateError") {
        interview.stopSent = false;
        interview.finish = "active";
        interview.error = "结束请求未发送，请在连接恢复后重试。";
      } else {
        interview.finish = "ending";
        interview.status = "结束请求结果待确认。";
      }
    }
    publishInterview(context);
    if (interview.stopSent) scheduleReportCheck(context);
  }

  function resetAll() {
    closeSocket();
    navigateTo("setup");
    setReportContext(null);
  }

  return (
    <main className={view === "interview" ? "app-shell live-shell" : "app-shell"}>
      <AppHeader
        currentUser={currentUser}
        view={view}
        connection={live?.connection ?? "idle"}
        health={health}
        navigationDisabled={isStarting}
        onBrandClick={resetAll}
        onOpenSetup={resetAll}
        onOpenHistory={openHistoryView}
        onLogout={handleLogout}
      />

      {!currentUser && (
        <AuthPage
          mode={authMode}
          setMode={(nextMode) => {
            if (nextMode === authMode) return;
            setAuthMode(nextMode);
            setAuthPassword("");
            setAuthError("");
          }}
          username={authUsername}
          setUsername={setAuthUsername}
          password={authPassword}
          setPassword={setAuthPassword}
          displayName={displayName}
          setDisplayName={setDisplayName}
          isSubmitting={isAuthenticating}
          isChecking={isCheckingAuth}
          hasStoredSession={Boolean(authToken)}
          recoveryError={authRecoveryError}
          error={authError}
          onRetry={() => setAuthRetry((retry) => retry + 1)}
          onUseAnotherAccount={handleLogout}
          onSubmit={handleAuthSubmit}
        />
      )}

      {currentUser && view === "setup" && (
        <SetupPage
          jdText={jdText}
          isSampleJd={jdText === sampleJd}
          setJdText={setJdText}
          mode={setupMode}
          setMode={setSetupMode}
          maxFollowUps={maxFollowUps}
          setMaxFollowUps={setMaxFollowUps}
          resumeFile={resumeFile}
          resumeFileError={resumeFileError}
          resumeOutcome={resumeOutcome}
          onResumeFileChange={handleResumeFile}
          isStarting={isStarting}
          canStart={canStart}
          error={setupError}
          onStart={handleStart}
        />
      )}

      {currentUser && view === "interview" && live && (
        <InterviewPage
          key={live.id}
          mode={live.mode}
          jd={live.jd}
          title={live.title}
          resumeName={live.resumeName}
          maxFollowUps={live.maxFollowUps}
          status={live.status}
          error={live.error}
          messages={live.messages}
          currentTurn={live.turn}
          draft={live.draft}
          draftPosition={live.draftPosition}
          submission={live.submission}
          connection={live.connection}
          sync={live.sync}
          finish={live.finish}
          canSubmit={canSubmitAnswer(live)}
          canStop={live.connection === "open" && live.sync === "ready" && live.finish === "active"}
          onChangeDraft={updateAnswerDraft}
          onSubmitAnswer={submitAnswer}
          onStop={stopInterview}
          onReconnect={() => {
            const context = liveContextRef.current;
            if (context) connectSocket(context);
          }}
          onCheck={checkCurrentInterview}
          onHistory={openHistoryView}
          onBack={resetAll}
        />
      )}

      {currentUser && view === "history" && (
        <HistoryPage
          items={historyItems}
          filter={historyFilter}
          isLoading={isHistoryLoading}
          error={historyError}
          checks={reportChecks}
          getPrintState={(id) => exportStates[exportKey("history", id, "pdf")]}
          onFilter={setHistoryFilter}
          onRefresh={loadHistory}
          onViewReport={openHistoricalReport}
          onRetryReport={retryHistoryReport}
          onResume={resumeHistoricalInterview}
          onPrint={(id) => downloadReport(id, "pdf", "history")}
        />
      )}

      {currentUser && view === "report" && reportContext?.userId === currentUser.id && (
        <ReportPage
          context={{
            ...reportContext,
            title: reportContext.title || historyScopeRef.current?.rows.get(reportContext.sessionId)?.title,
            completedAt: reportContext.completedAt ?? historyScopeRef.current?.rows.get(reportContext.sessionId)?.completed_at,
          }}
          markdown={exportStates[exportKey("report", reportContext.sessionId, "markdown")]}
          pdf={exportStates[exportKey("report", reportContext.sessionId, "pdf")]}
          onRestart={resetAll}
          onBack={openHistoryView}
          onExport={(format) => downloadReport(reportContext.sessionId, format, "report")}
        />
      )}
    </main>
  );
}

function downloadBlob(blob: Blob, filename: string) {
  const url = URL.createObjectURL(blob);
  const link = document.createElement("a");
  link.href = url;
  link.download = filename;
  link.click();
  URL.revokeObjectURL(url);
}


async function openPrintableReport(
  blob: Blob,
  filename: string,
  popup: Window | null,
  signal: AbortSignal,
): Promise<boolean> {
  if (!blob.size || (blob.type && !/^text\/html(?:;|$)/i.test(blob.type))) {
    throw new Error("服务没有返回可打印的 HTML 报告。");
  }
  const fallback = () => {
    if (popup && !popup.closed) popup.close();
    downloadBlob(blob, filename + ".html");
    return false;
  };
  if (!popup || popup.closed) return fallback();

  const url = URL.createObjectURL(blob);
  try {
    const frame = popup.document.createElement("iframe");
    frame.title = "可打印面试评估报告";
    frame.sandbox.add("allow-same-origin", "allow-modals");
    frame.style.cssText = "display:block;width:100%;height:100vh;border:0";
    const loaded = new Promise<boolean>((resolve) => {
      const timer = window.setTimeout(() => complete(false), QUERY_TIMEOUT_MS);
      function abort() { complete(false); }
      function complete(ready: boolean) {
        window.clearTimeout(timer);
        signal.removeEventListener("abort", abort);
        frame.onload = null;
        frame.onerror = null;
        resolve(ready);
      }
      frame.onload = () => complete(true);
      frame.onerror = () => complete(false);
      signal.addEventListener("abort", abort, { once: true });
    });
    popup.document.title = "面试评估报告";
    popup.document.body.style.margin = "0";
    frame.src = url;
    popup.document.body.replaceChildren(frame);
    const ready = await loaded;
    if (signal.aborted) throw new DOMException("导出已取消。", "AbortError");
    const printDocument = frame.contentDocument;
    const printWindow = frame.contentWindow;
    if (!ready || popup.closed || !printWindow || !printDocument?.body?.textContent?.trim()) {
      return fallback();
    }

    const printStyles = printDocument.createElement("style");
    printStyles.textContent = `
      @page { margin: 14mm 15mm; }
      @media print {
        body { max-width: none; margin: 0; padding: 0; }
        h1, h2, h3, p, li { overflow-wrap: anywhere; }
        h1, h2, h3 { break-after: avoid; break-inside: avoid; }
        h3 { margin-block: 16px 6px; }
        h3 + ul, h2:last-of-type + ul:last-child { break-inside: avoid; }
        h3 + ul > li { margin-block: 4px; }
        p, li { orphans: 2; widows: 2; }
      }
    `;
    printDocument.head.append(printStyles);
    popup.focus();
    printWindow.focus();
    printWindow.print();
    return true;
  } catch (err) {
    if (signal.aborted) throw err;
    return fallback();
  } finally {
    URL.revokeObjectURL(url);
  }
}
