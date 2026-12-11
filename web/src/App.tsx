import {
  AlertCircle,
  ArrowLeft,
  Bot,
  CheckCircle2,
  CircleStop,
  FileText,
  History,
  Loader2,
  Play,
  RotateCcw,
  Send,
  User,
} from "lucide-react";
import { useEffect, useMemo, useRef, useState } from "react";
import type { FormEvent, RefObject } from "react";
import {
  ApiError,
  checkHealth,
  exportInterviewReport,
  getInterviewReport,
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
import { SetupPage } from "./pages/SetupPage";
import type {
  AuthMode,
  ChatItem,
  CurrentTurn,
  InterviewMode,
  InterviewReport,
  InterviewSessionSummary,
  ResumeParseResult,
  ResumeUploadOutcome,
  ServerMessage,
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

function validateResumeFile(file: File | null): string {
  if (!file) return "";
  if (!/^.+\.(pdf|png|jpe?g)$/i.test(file.name)) return "简历格式须为 PDF、PNG、JPG 或 JPEG。";
  if (file.size === 0) return "简历文件为空，请重新选择。";
  return "";
}

function streamFollowUpMeta(questionIndex: number, followUpNumber: number) {
  return `Follow-up for question ${questionIndex} #${followUpNumber}`;
}

function streamMessageMeta(payload: Extract<ServerMessage, { type: "stream_chunk" }>) {
  return payload.kind === "follow_up"
    ? streamFollowUpMeta(payload.question_index, payload.follow_up_number ?? 1)
    : `Question ${payload.question_index}/${payload.total_questions} · ${difficultyName(
        payload.difficulty,
      )}`;
}

function normalizeMessageContent(content: string) {
  return content.trim().replace(/\s+/g, " ");
}

function appendInterviewerMessage(items: ChatItem[], nextItem: ChatItem) {
  const previous = items[items.length - 1];
  if (previous?.role !== "interviewer") return [...items, nextItem];

  const previousContent = normalizeMessageContent(previous.content);
  const currentContent = normalizeMessageContent(nextItem.content);
  const sameContent = previousContent === currentContent;
  const completesStream =
    previous.streaming && currentContent.length > 0 && currentContent.startsWith(previousContent);
  if (!sameContent && !completesStream) return [...items, nextItem];

  return [...items.slice(0, -1), { ...nextItem, id: previous.id }];
}

const modeName = (mode: InterviewMode) =>
  mode === "professional" ? "专业面试模式" : "练习模式";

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
    resumed: "已恢复到当前面试进度。",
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
  const [mode, setMode] = useState<InterviewMode>("professional");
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
  const [resume, setResume] = useState<ResumeParseResult | null>(null);
  const [sessionId, setSessionId] = useState("");
  const [historyItems, setHistoryItems] = useState<InterviewSessionSummary[]>([]);
  const [isHistoryLoading, setIsHistoryLoading] = useState(false);
  const [historyError, setHistoryError] = useState("");
  const [messages, setMessages] = useState<ChatItem[]>([]);
  const [currentTurn, setCurrentTurn] = useState<CurrentTurn | null>(null);
  const [answer, setAnswer] = useState("");
  const [status, setStatus] = useState("填写 JD，可选上传简历后开始模拟面试。");
  const [stage, setStage] = useState("ready");
  const [error, setError] = useState("");
  const [setupError, setSetupError] = useState("");
  const [isStarting, setIsStarting] = useState(false);
  const [isAwaitingAnswer, setIsAwaitingAnswer] = useState(false);
  const [connection, setConnection] = useState<ConnectionState>("idle");
  const [report, setReport] = useState<InterviewReport | null>(null);
  const [health, setHealth] = useState<{ status: string; model?: string; debug?: boolean } | null>(
    null,
  );

  const socketRef = useRef<WebSocket | null>(null);
  const accountRef = useRef({ token: authToken });
  const authSubmitRef = useRef<{ token: string } | null>(null);
  const startPendingRef = useRef(false);
  const navigationRef = useRef(0);
  const historyRequestRef = useRef(0);
  const reconnectTimerRef = useRef<number | null>(null);
  const reconnectAttemptsRef = useRef(0);
  const reconnectEnabledRef = useRef(false);
  const transcriptRef = useRef<HTMLDivElement | null>(null);
  const lastEventSequenceRef = useRef(0);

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
    transcriptRef.current?.scrollTo({
      top: transcriptRef.current.scrollHeight,
      behavior: "smooth",
    });
  }, [messages, status]);

  useEffect(() => {
    return () => closeSocket();
  }, []);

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

  async function loadHistory() {
    const account = accountRef.current;
    if (!authToken || account.token !== authToken) return;
    const requestId = ++historyRequestRef.current;
    setIsHistoryLoading(true);
    setHistoryError("");
    try {
      const items = await listInterviewSessions(authToken);
      if (accountRef.current === account && historyRequestRef.current === requestId) {
        setHistoryItems(items);
      }
    } catch (err) {
      if (accountRef.current === account && historyRequestRef.current === requestId) {
        setHistoryError(err instanceof Error ? err.message : "加载历史记录失败。");
      }
    } finally {
      if (accountRef.current === account && historyRequestRef.current === requestId) {
        setIsHistoryLoading(false);
      }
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
    navigationRef.current += 1;
    setView(nextView);
  }

  function clearReconnectTimer() {
    if (reconnectTimerRef.current !== null) {
      window.clearTimeout(reconnectTimerRef.current);
      reconnectTimerRef.current = null;
    }
  }

  function disableAutoReconnect() {
    reconnectEnabledRef.current = false;
    reconnectAttemptsRef.current = 0;
    clearReconnectTimer();
  }

  function closeSocket() {
    disableAutoReconnect();
    const socket = socketRef.current;
    socketRef.current = null;
    if (socket && socket.readyState < WebSocket.CLOSING) {
      socket.close(1000, "client navigation");
    }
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
    setMode("professional");
    setMaxFollowUps(2);
    setResumeFile(null);
    setResumeOutcome(null);
    setSetupError("");
    setIsStarting(false);
    setHistoryItems([]);
    setHistoryError("");
    setIsHistoryLoading(false);
    resetAll();
  }

  function handleResumeFile(file: File | null) {
    if (startPendingRef.current) return;
    setResumeFile(file);
    setResumeOutcome(null);
    setSetupError("");
  }

  async function handleStart() {
    const account = accountRef.current;
    if (!canStart || startPendingRef.current || account.token !== authToken) return;
    const navigation = navigationRef.current;
    startPendingRef.current = true;
    setIsStarting(true);
    setResumeOutcome(null);
    setSetupError("");
    setError("");
    setStatus(resumeFile ? "正在上传并解析简历，请稍候。" : "正在创建面试会话。");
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
      setSessionId(response.session_id);
      lastEventSequenceRef.current = 0;
      setMode(response.mode);
      setResume(response.resume ?? null);
      setCurrentTurn(null);
      setAnswer("");
      setIsAwaitingAnswer(false);
      setReport(null);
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
      setMessages([opening]);
      navigateTo("interview");
      connectSocket(response.session_id);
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

  function scheduleReconnect(id: string) {
    if (
      !reconnectEnabledRef.current ||
      reconnectTimerRef.current !== null ||
      reconnectAttemptsRef.current >= RECONNECT_DELAYS_MS.length
    ) {
      if (
        reconnectEnabledRef.current &&
        reconnectAttemptsRef.current >= RECONNECT_DELAYS_MS.length
      ) {
        setConnection("error");
        setStatus("自动重连失败，请点击“重连”继续当前面试。");
      }
      return;
    }

    const attempt = reconnectAttemptsRef.current;
    const delay = RECONNECT_DELAYS_MS[attempt];
    reconnectAttemptsRef.current += 1;

    setConnection("connecting");
    setStatus(`连接中断，将在 ${delay / 1000}s 后自动重连（第 ${attempt + 1} 次）。`);

    reconnectTimerRef.current = window.setTimeout(() => {
      reconnectTimerRef.current = null;
      connectSocket(id, { resetAttempts: false });
    }, delay);
  }

  function connectSocket(
    id = sessionId,
    options: { resetAttempts?: boolean } = { resetAttempts: true },
  ) {
    const account = accountRef.current;
    if (!id || !authToken || account.token !== authToken) return;

    if (options.resetAttempts) {
      reconnectAttemptsRef.current = 0;
    }

    reconnectEnabledRef.current = true;
    clearReconnectTimer();

    const previousSocket = socketRef.current;
    if (previousSocket && previousSocket.readyState < WebSocket.CLOSING) {
      previousSocket.close(1000, "reconnecting");
    }
    setConnection("connecting");
    setStatus("正在连接实时面试通道。");
    const ws = new WebSocket(websocketUrl(id, authToken));
    socketRef.current = ws;

    ws.onopen = () => {
      if (socketRef.current !== ws || accountRef.current !== account) return;
      reconnectAttemptsRef.current = 0;
      setError("");
      setConnection("open");
      setStatus("连接成功，面试官正在准备第一轮问题。");
    };

    ws.onmessage = (event) => {
      if (socketRef.current !== ws || accountRef.current !== account) return;
      const payload = JSON.parse(event.data) as ServerMessage;
      handleServerMessage(payload);
    };

    ws.onerror = () => {
      if (socketRef.current !== ws || accountRef.current !== account) return;
      setConnection("error");
      setError("WebSocket 连接异常，请稍后重连或检查后端服务。");
    };

    ws.onclose = () => {
      if (socketRef.current !== ws || accountRef.current !== account) return;

      socketRef.current = null;
      setConnection((prev) => (prev === "error" ? "error" : "closed"));
      scheduleReconnect(id);
    };
  }

  async function openHistoryView() {
    closeSocket();
    navigateTo("history");
    await loadHistory();
  }

  async function openHistoricalReport(item: InterviewSessionSummary) {
    const account = accountRef.current;
    if (!authToken || account.token !== authToken) return;
    const navigation = ++navigationRef.current;
    setError("");
    try {
      const data = await getInterviewReport(authToken, item.session_id);
      if (accountRef.current !== account || navigationRef.current !== navigation) return;
      closeSocket();
      setSessionId(item.session_id);
      setMode(item.mode);
      setMessages([]);
      setReport(data);
      setConnection("idle");
      navigateTo("report");
    } catch (err) {
      if (accountRef.current === account && navigationRef.current === navigation) {
        setHistoryError(err instanceof Error ? err.message : "加载报告失败。");
      }
    }
  }

  async function downloadReport(sessionId: string, format: "markdown" | "pdf") {
    const account = accountRef.current;
    if (!authToken || account.token !== authToken) return;
    setError("");
    setHistoryError("");
    try {
      const blob = await exportInterviewReport(authToken, sessionId, format);
      if (accountRef.current !== account) return;
      if (format === "pdf") {
        openPrintableReport(blob, sessionId, () => accountRef.current === account);
        return;
      }
      downloadBlob(blob, `interview-report-${sessionId.slice(0, 8)}.md`);
    } catch (err) {
      if (accountRef.current !== account) return;
      const message = err instanceof Error ? err.message : "导出报告失败。";
      setError(message);
      setHistoryError(message);
    }
  }

  function resumeHistoricalInterview(item: InterviewSessionSummary) {
    closeSocket();
    setSessionId(item.session_id);
    lastEventSequenceRef.current = 0;
    setMode(item.mode);
    setResume(null);
    setMessages([
      {
        id: uid(),
        role: "system",
        content: "正在恢复历史面试，会从后端 checkpoint 读取当前进度。",
      },
    ]);
    setCurrentTurn(null);
    setAnswer("");
    setReport(null);
    setError("");
    setStatus("正在恢复历史面试。");
    setStage("resuming");
    navigateTo("interview");
    connectSocket(item.session_id);
  }

  function handleServerMessage(payload: ServerMessage) {
    const sequence = "sequence" in payload ? payload.sequence : null;
    if (sequence != null) {
      if (sequence <= lastEventSequenceRef.current) {
        return;
      }
      lastEventSequenceRef.current = sequence;
    }

    if (payload.type === "status") {
      setStage(payload.stage);
      setStatus(statusText(payload.stage, payload.message));
      return;
    }

    if (payload.type === "stream_chunk") {
      const streamMeta = streamMessageMeta(payload);

      if (payload.event === "start") {
        setIsAwaitingAnswer(false);
        setStage("generating_question");
        setCurrentTurn({
          questionIndex: payload.question_index,
          totalQuestions: payload.total_questions,
          skillTags: payload.skill_tags,
          difficulty: payload.difficulty,
          followUpNumber: payload.follow_up_number ?? undefined,
        });
        setStatus(
          payload.kind === "follow_up"
            ? "正在生成追问，请稍候。"
            : "正在生成面试问题，请稍候。",
        );
        setMessages((items) => {
          const existing = items.some((item) => item.id === payload.stream_id);
          if (existing) {
            return items.map((item) =>
              item.id === payload.stream_id
                ? { ...item, streaming: true, meta: streamMeta }
                : item,
            );
          }
          return [
            ...items,
            {
              id: payload.stream_id,
              role: "interviewer",
              content: "",
              streaming: true,
              meta: streamMeta,
            },
          ];
        });
        return;
      }

      if (payload.event === "delta") {
        setMessages((items) => {
          const existing = items.some((item) => item.id === payload.stream_id);
          if (existing) {
            return items.map((item) =>
              item.id === payload.stream_id
                ? { ...item, content: item.content + payload.chunk }
                : item,
            );
          }
          return [
            ...items,
            {
              id: payload.stream_id,
              role: "interviewer",
              content: payload.chunk,
              streaming: true,
              meta: streamMeta,
            },
          ];
        });
        return;
      }

      setIsAwaitingAnswer(true);
      setStage("awaiting_answer");
      setStatus(
        payload.kind === "follow_up"
          ? "追问已生成，请继续作答。"
          : "问题已生成，请作答。",
      );
      setMessages((items) => {
        const existing = items.some((item) => item.id === payload.stream_id);
        if (existing) {
          return items.map((item) =>
            item.id === payload.stream_id
              ? {
                  ...item,
                  content: payload.content || item.content,
                  streaming: false,
                  meta: streamMeta,
                }
              : item,
          );
        }
        return [
          ...items,
          {
            id: payload.stream_id,
            role: "interviewer",
            content: payload.content,
            streaming: false,
            meta: streamMeta,
          },
        ];
      });
      return;
    }

    if (payload.type === "question") {
      setIsAwaitingAnswer(true);
      setStage("awaiting_answer");
      setCurrentTurn({
        questionIndex: payload.question_index,
        totalQuestions: payload.total_questions,
        skillTags: payload.skill_tags,
        difficulty: payload.difficulty,
      });
      setStatus("请作答当前问题。");
      setMessages((items) =>
        appendInterviewerMessage(items, {
          id: uid(),
          role: "interviewer",
          content: payload.content,
          streaming: false,
          meta: `第 ${payload.question_index}/${payload.total_questions} 题 · ${difficultyName(
            payload.difficulty,
          )}`,
        }),
      );
      return;
    }

    if (payload.type === "follow_up") {
      setIsAwaitingAnswer(true);
      setStage("awaiting_answer");
      setCurrentTurn({
        questionIndex: payload.question_index,
        followUpNumber: payload.follow_up_number,
      });
      setStatus("面试官正在追问，请继续补充回答。");
      const streamMeta = streamFollowUpMeta(payload.question_index, payload.follow_up_number);
      const meta = `第 ${payload.question_index} 题追问 · 第 ${payload.follow_up_number} 次`;
      const nextItem: ChatItem = {
        id: uid(),
        role: "interviewer",
        content: payload.content,
        streaming: false,
        meta,
      };
      setMessages((items) => {
        for (let index = items.length - 1; index >= 0; index -= 1) {
          const item = items[index];
          if (item.role === "candidate") break;
          if (item.role !== "interviewer" || (item.meta !== streamMeta && item.meta !== meta)) {
            continue;
          }

          const updatedItems = [...items];
          updatedItems[index] = {
            ...nextItem,
            id: item.id,
            content: nextItem.content || item.content,
          };
          return updatedItems;
        }
        return [...items, nextItem];
      });
      return;
    }

    if (payload.type === "interview_end") {
      setIsAwaitingAnswer(false);
      setStatus("面试已结束，正在整理评估报告。");
      setStage("evaluating");
      return;
    }

    if (payload.type === "report") {
      disableAutoReconnect();
      setReport(payload.data);
      setStatus("报告已生成。");
      setStage("completed");
      navigateTo("report");
      void loadHistory();
      return;
    }

    if (payload.type === "error") {
      setError(payload.message);
      setStatus("处理过程中出现错误，请查看提示后重试。");
    }
  }

  function submitAnswer(event: FormEvent) {
    event.preventDefault();
    const content = answer.trim();
    if (!content || !socketRef.current || socketRef.current.readyState !== WebSocket.OPEN) return;
    socketRef.current.send(
      JSON.stringify({
        type: "answer",
        content,
        answer_id: uid(),
      }),
    );
    setMessages((items) => [...items, { id: uid(), role: "candidate", content }]);
    setAnswer("");
    setIsAwaitingAnswer(false);
    setStatus("已提交回答，正在评估。");
    setStage("processing");
  }

  function stopInterview() {
    if (socketRef.current?.readyState === WebSocket.OPEN) {
      socketRef.current.send(JSON.stringify({ type: "stop" }));
      setStatus("正在提前结束面试并生成阶段性报告。");
      setIsAwaitingAnswer(false);
    }
  }

  function resetAll() {
    closeSocket();
    navigateTo("setup");
    lastEventSequenceRef.current = 0;
    setSessionId("");
    setMessages([]);
    setCurrentTurn(null);
    setAnswer("");
    setIsAwaitingAnswer(false);
    setStatus("填写 JD，可选上传简历后开始模拟面试。");
    setStage("ready");
    setError("");
    setReport(null);
    setResume(null);
    setConnection("idle");
  }

  const progress = useMemo(() => {
    if (!currentTurn?.questionIndex || !currentTurn.totalQuestions) return 0;
    return Math.round((currentTurn.questionIndex / currentTurn.totalQuestions) * 100);
  }, [currentTurn]);

  return (
    <main className="app-shell">
      <AppHeader
        currentUser={currentUser}
        view={view}
        connection={connection}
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

      {currentUser && view === "interview" && (
        <InterviewPage
          mode={mode}
          sessionId={sessionId}
          resume={resume}
          status={status}
          stage={stage}
          error={error}
          messages={messages}
          currentTurn={currentTurn}
          progress={progress}
          answer={answer}
          setAnswer={setAnswer}
          isAwaitingAnswer={isAwaitingAnswer}
          connection={connection}
          transcriptRef={transcriptRef}
          onSubmitAnswer={submitAnswer}
          onStop={stopInterview}
          onReconnect={() => connectSocket(sessionId, { resetAttempts: true })}
          onBack={resetAll}
        />
      )}

      {currentUser && view === "history" && (
        <HistoryPage
          items={historyItems}
          isLoading={isHistoryLoading}
          error={historyError}
          onRefresh={loadHistory}
          onViewReport={openHistoricalReport}
          onResume={resumeHistoricalInterview}
          onExport={downloadReport}
        />
      )}

      {currentUser && view === "report" && report && (
        <ReportPage
          report={report}
          mode={mode}
          sessionId={sessionId}
          messages={messages}
          onRestart={resetAll}
          onBackToInterview={() => navigateTo("interview")}
          onExport={downloadReport}
        />
      )}
    </main>
  );
}

function HistoryPage(props: {
  items: InterviewSessionSummary[];
  isLoading: boolean;
  error: string;
  onRefresh: () => void;
  onViewReport: (item: InterviewSessionSummary) => void;
  onResume: (item: InterviewSessionSummary) => void;
  onExport: (sessionId: string, format: "markdown" | "pdf") => void;
}) {
  return (
    <section className="history-layout">
      <div className="history-header">
        <div>
          <span className="eyebrow">面试记录</span>
          <h1>历史面试与报告管理</h1>
          <p>查看当前账号下的面试进度、报告结果，或继续未完成的模拟面试。</p>
        </div>
        <button className="secondary-button" onClick={props.onRefresh} type="button">
          {props.isLoading ? <Loader2 className="spin" size={16} /> : <RotateCcw size={16} />}
          刷新
        </button>
      </div>

      {props.error && (
        <div className="error-callout">
          <AlertCircle size={16} />
          {props.error}
        </div>
      )}

      {props.isLoading && !props.items.length ? (
        <div className="empty-state">
          <Loader2 className="spin" size={18} />
          正在加载历史记录
        </div>
      ) : null}

      {!props.isLoading && !props.items.length ? (
        <div className="empty-state">
          <History size={18} />
          还没有历史面试，先创建一场新的模拟面试。
        </div>
      ) : null}

      {props.items.length ? (
        <div className="history-list">
          {props.items.map((item) => (
            <article className="history-item" key={item.session_id}>
              <div className="history-main">
                <div className="history-title-row">
                  <h2>{item.title || "未命名面试"}</h2>
                  <span className={`session-status status-${item.status}`}>
                    {sessionStatusName(item.status)}
                  </span>
                </div>
                <p>{item.jd_preview}</p>
                <div className="history-meta">
                  <span>{modeName(item.mode)}</span>
                  <span>{item.assessment_count} 次回答</span>
                  {item.question_count ? <span>{item.question_count} 道题</span> : null}
                  <span>{formatSessionTime(item.updated_at || item.created_at)}</span>
                </div>
              </div>

              <div className="history-score">
                {item.overall_score ? (
                  <>
                    <strong>{item.overall_score.toFixed(1)}</strong>
                    <span>{item.grade ?? "报告"}</span>
                  </>
                ) : (
                  <>
                    <strong>{item.current_question_index || "-"}</strong>
                    <span>当前题</span>
                  </>
                )}
              </div>

              <div className="history-actions">
                {item.has_report ? (
                  <>
                    <button className="primary-small" onClick={() => props.onViewReport(item)} type="button">
                      <FileText size={16} />
                      查看报告
                    </button>
                    <button
                      className="secondary-button"
                      onClick={() => props.onExport(item.session_id, "pdf")}
                      type="button"
                    >
                      <FileText size={16} />
                      打印 PDF
                    </button>
                  </>
                ) : null}
                {item.status !== "completed" && item.status !== "failed" ? (
                  <button className="secondary-button" onClick={() => props.onResume(item)} type="button">
                    <Play size={16} />
                    继续面试
                  </button>
                ) : null}
              </div>
            </article>
          ))}
        </div>
      ) : null}
    </section>
  );
}

function sessionStatusName(status: InterviewSessionSummary["status"]) {
  const map: Record<InterviewSessionSummary["status"], string> = {
    pending: "待开始",
    analyzing: "分析中",
    interviewing: "面试中",
    evaluating: "评估中",
    completed: "已完成",
    failed: "失败",
  };
  return map[status] ?? status;
}

function formatSessionTime(value?: string | null) {
  if (!value) return "时间未知";
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return value;
  return date.toLocaleString("zh-CN", {
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
  });
}

function downloadBlob(blob: Blob, filename: string) {
  const url = URL.createObjectURL(blob);
  const link = document.createElement("a");
  link.href = url;
  link.download = filename;
  link.click();
  URL.revokeObjectURL(url);
}

function openPrintableReport(blob: Blob, sessionId: string, canPrint: () => boolean) {
  const url = URL.createObjectURL(blob);
  const win = window.open(url, `interview-report-${sessionId.slice(0, 8)}`);
  if (!win) {
    downloadBlob(blob, `interview-report-${sessionId.slice(0, 8)}.html`);
    return;
  }
  win.addEventListener("load", () => {
    if (!canPrint()) return;
    win.focus();
    win.print();
  });
}

function InterviewPage(props: {
  mode: InterviewMode;
  sessionId: string;
  resume: ResumeParseResult | null;
  status: string;
  stage: string;
  error: string;
  messages: ChatItem[];
  currentTurn: CurrentTurn | null;
  progress: number;
  answer: string;
  setAnswer: (value: string) => void;
  isAwaitingAnswer: boolean;
  connection: ConnectionState;
  transcriptRef: RefObject<HTMLDivElement | null>;
  onSubmitAnswer: (event: FormEvent) => void;
  onStop: () => void;
  onReconnect: () => void;
  onBack: () => void;
}) {
  return (
    <section className="workspace">
      <aside className="sidebar">
        <button className="ghost-button" onClick={props.onBack}>
          <ArrowLeft size={16} />
          返回设置
        </button>

        <div className="side-section">
          <span className="side-label">会话</span>
          <code>{props.sessionId.slice(0, 8) || "待创建"}</code>
        </div>

        <div className="side-section">
          <span className="side-label">模式</span>
          <strong>{modeName(props.mode)}</strong>
        </div>

        <div className="progress-box">
          <div className="progress-head">
            <span>面试进度</span>
            <strong>{props.progress}%</strong>
          </div>
          <div className="progress-track">
            <div style={{ width: `${props.progress}%` }} />
          </div>
          {props.currentTurn?.questionIndex && (
            <p>
              当前第 {props.currentTurn.questionIndex}
              {props.currentTurn.totalQuestions ? ` / ${props.currentTurn.totalQuestions}` : ""} 题
            </p>
          )}
        </div>

        <div className="side-section">
          <span className="side-label">当前状态</span>
          <p>{props.status}</p>
          <small>{props.stage}</small>
        </div>

        {props.currentTurn?.skillTags?.length ? (
          <div className="side-section">
            <span className="side-label">考察技能</span>
            <div className="tag-list">
              {props.currentTurn.skillTags.map((tag) => (
                <span key={tag}>{tag}</span>
              ))}
            </div>
          </div>
        ) : null}

        {props.resume && (
          <div className="resume-mini">
            <FileText size={16} />
            <span>简历已解析，将用于项目深挖和岗位匹配提问。</span>
          </div>
        )}
      </aside>

      <div className="interview-panel">
        <div className="interview-header">
          <div>
            <h2>实时面试</h2>
            <p>
              请像真实面试一样作答。系统会根据你的回答判断是否追问、进入下一题或生成报告。
            </p>
          </div>
          <div className="interview-actions">
            {props.connection !== "open" && (
              <button className="secondary-button" onClick={props.onReconnect}>
                <RotateCcw size={16} />
                重连
              </button>
            )}
            <button className="danger-button" onClick={props.onStop}>
              <CircleStop size={16} />
              结束面试
            </button>
          </div>
        </div>

        {props.error && (
          <div className="error-callout">
            <AlertCircle size={16} />
            {props.error}
          </div>
        )}

        <div className="transcript" ref={props.transcriptRef}>
          {props.messages.map((message) => (
            <article className={`message ${message.role}`} key={message.id}>
              <div className="avatar">
                {message.role === "candidate" ? <User size={16} /> : <Bot size={16} />}
              </div>
              <div className="bubble">
                {message.meta && <span className="message-meta">{message.meta}</span>}
                <p>{message.content}</p>
              </div>
            </article>
          ))}
          {!props.isAwaitingAnswer && props.connection === "open" && (
            <div className="thinking-line">
              <Loader2 className="spin" size={16} />
              {props.status}
            </div>
          )}
        </div>

        <form className="composer" onSubmit={props.onSubmitAnswer}>
          <textarea
            value={props.answer}
            onChange={(event) => props.setAnswer(event.target.value)}
            placeholder={props.isAwaitingAnswer ? "输入你的回答..." : "等待面试官提问..."}
            rows={3}
            disabled={!props.isAwaitingAnswer || props.connection !== "open"}
          />
          <button
            className="send-button"
            disabled={!props.answer.trim() || !props.isAwaitingAnswer || props.connection !== "open"}
            type="submit"
            title="发送回答"
          >
            <Send size={18} />
          </button>
        </form>
      </div>
    </section>
  );
}

function ReportPage(props: {
  report: InterviewReport;
  mode: InterviewMode;
  sessionId: string;
  messages: ChatItem[];
  onRestart: () => void;
  onBackToInterview: () => void;
  onExport: (sessionId: string, format: "markdown" | "pdf") => void;
}) {
  const skillScores = props.report.skill_scores ?? [];
  const grade = props.report.grade ?? "?";
  const overall = props.report.overall_score ?? 0;

  return (
    <section className="report-layout">
      <div className="report-hero">
        <button className="ghost-button" onClick={props.onBackToInterview}>
          <ArrowLeft size={16} />
          返回面试记录
        </button>
        <div className="grade-lockup">
          <span className={`grade grade-${grade}`}>{grade}</span>
          <div>
            <span className="eyebrow">面试报告</span>
            <h1>{overall.toFixed(1)} / 10</h1>
            <p>{props.report.overall_assessment}</p>
          </div>
        </div>
        <div className="report-actions">
          <button
            className="secondary-button"
            onClick={() => props.onExport(props.sessionId, "markdown")}
          >
            <FileText size={16} />
            导出 Markdown
          </button>
          <button className="secondary-button" onClick={() => props.onExport(props.sessionId, "pdf")}>
            <FileText size={16} />
            打印 / 保存 PDF
          </button>
          <button className="primary-small" onClick={props.onRestart}>
            <RotateCcw size={16} />
            重新开始
          </button>
        </div>
      </div>

      <div className="report-grid">
        {props.report.hiring_recommendation && (
          <section className="report-section span-2">
            <h2>面试结论</h2>
            <p className="recommendation">{props.report.hiring_recommendation}</p>
          </section>
        )}

        {props.report.round_scores?.length ? (
          <section className="report-section">
            <h2>轮次表现</h2>
            <div className="round-list">
              {props.report.round_scores.map((round) => (
                <div className="round-item" key={round.round_name}>
                  <div>
                    <strong>{round.round_name}</strong>
                    <p>{round.summary}</p>
                  </div>
                  <span>{round.score.toFixed(1)}</span>
                </div>
              ))}
            </div>
          </section>
        ) : null}

        <section className="report-section">
          <h2>技能评分</h2>
          <div className="skill-list">
            {skillScores.map((skill) => (
              <div className="skill-item" key={skill.skill_name}>
                <div className="skill-head">
                  <strong>{skill.skill_name}</strong>
                  <span>{skill.score}/10</span>
                </div>
                <div className="score-track">
                  <div style={{ width: `${Math.max(8, skill.score * 10)}%` }} />
                </div>
                <p>{skill.evidence}</p>
              </div>
            ))}
          </div>
        </section>

        <ReportList title="优势表现" items={props.report.strengths ?? []} positive />
        <ReportList title="改进建议" items={props.report.improvements ?? []} />

        {props.report.missed_knowledge?.length ? (
          <section className="report-section span-2">
            <h2>遗漏知识点</h2>
            <div className="missed-list">
              {props.report.missed_knowledge.map((item) => (
                <details key={item.question}>
                  <summary>
                    <span>{item.question}</span>
                    <strong>{item.score}/10</strong>
                  </summary>
                  <ul>
                    {item.missed_points.map((point) => (
                      <li key={point}>{point}</li>
                    ))}
                  </ul>
                  <p>{item.reference_answer}</p>
                </details>
              ))}
            </div>
          </section>
        ) : null}

        {props.report.study_suggestions?.length ? (
          <section className="report-section span-2">
            <h2>学习建议</h2>
            <div className="suggestion-list">
              {props.report.study_suggestions.map((item) => (
                <span key={item}>
                  <CheckCircle2 size={16} />
                  {item}
                </span>
              ))}
            </div>
          </section>
        ) : null}
      </div>
    </section>
  );
}

function ReportList(props: {
  title: string;
  items: { point: string; evidence: string }[];
  positive?: boolean;
}) {
  return (
    <section className="report-section">
      <h2>{props.title}</h2>
      <div className="highlight-list">
        {props.items.map((item) => (
          <article className={props.positive ? "positive" : ""} key={`${item.point}-${item.evidence}`}>
            <strong>{item.point}</strong>
            <p>{item.evidence}</p>
          </article>
        ))}
      </div>
    </section>
  );
}
