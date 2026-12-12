export type InterviewMode = "practice" | "professional";

export interface UserPublic {
  id: string;
  username: string;
  display_name: string;
  role: string;
  created_at?: string | null;
  last_login_at?: string | null;
}

export interface AuthTokenResponse {
  access_token: string;
  token_type: "bearer";
  user: UserPublic;
}

export interface StartInterviewResponse {
  session_id: string;
  message: string;
  websocket_url: string;
  mode: InterviewMode;
  resume?: ResumeParseResult;
}

export interface InterviewSessionSummary {
  session_id: string;
  title: string;
  mode: InterviewMode;
  status: "pending" | "analyzing" | "interviewing" | "evaluating" | "completed" | "failed";
  graph_started: boolean;
  has_report: boolean;
  question_count: number;
  assessment_count: number;
  current_question_index: number;
  max_follow_ups: number;
  jd_preview: string;
  overall_score?: number | null;
  grade?: "A" | "B" | "C" | "D" | null;
  error_message?: string | null;
  created_at?: string | null;
  updated_at?: string | null;
  completed_at?: string | null;
}

export type HistoryFilter = "all" | "in-progress" | "completed";

export interface SessionChatMessage {
  role: "interviewer" | "candidate" | "system";
  content: string;
}

export interface InterviewSessionSnapshot {
  session_id: string;
  user_id: string;
  jd_text: string;
  status: InterviewSessionSummary["status"];
  current_question_index: number;
  follow_up_count: number;
  max_follow_ups: number;
  conversation_history: SessionChatMessage[];
}

export interface ResumeParseMetadata {
  file_name: string;
  file_type: string;
  parser: string;
  page_count: number | null;
  raw_char_count: number;
  normalized_char_count: number;
}

export interface ResumeParseResult {
  raw_text: string;
  normalized_text: string;
  links: { url: string; type: string; source_text: string | null }[];
  metadata: ResumeParseMetadata;
  warnings: string[];
}

export type ResumeUploadOutcome =
  | { status: "parsed"; result: ResumeParseResult }
  | { status: "failed"; error: string };

export type AuthMode = "login" | "register";

export interface SkillScore {
  skill_name: string;
  score: number;
  evidence: string;
}

export interface ReportHighlight {
  point: string;
  evidence: string;
}

export interface RoundScore {
  round_name: string;
  score: number;
  grade: "A" | "B" | "C" | "D";
  summary: string;
}

export interface MissedKnowledge {
  question: string;
  score: number;
  missed_points: string[];
  reference_answer: string;
}

export interface InterviewReport {
  skill_scores?: SkillScore[];
  overall_score?: number;
  grade?: "A" | "B" | "C" | "D";
  strengths?: ReportHighlight[];
  improvements?: ReportHighlight[];
  overall_assessment?: string;
  round_scores?: RoundScore[];
  technical_depth_score?: number;
  technical_breadth_score?: number;
  hiring_recommendation?: string;
  total_questions?: number;
  missed_knowledge?: MissedKnowledge[];
  study_suggestions?: string[];
}

export type ReportVerification =
  | { status: "unknown" | "checking" | "missing" }
  | { status: "available"; report: InterviewReport }
  | { status: "error"; message: string };

export interface ReportContext {
  userId: string;
  sessionId: string;
  mode: InterviewMode;
  source: "history" | "live";
  title?: string;
  completedAt?: string | null;
  report: InterviewReport;
}

export type ReportExportFormat = "markdown" | "pdf";

export type ReportExportState =
  | { status: "loading" }
  | { status: "success" | "error"; message: string };

export type ServerMessage =
  | {
      type: "status";
      stage: string;
      message: string;
      sequence?: number | null;
    }
  | {
      type: "question";
      question_index: number;
      total_questions: number;
      content: string;
      skill_tags: string[];
      difficulty: string;
    }
  | {
      type: "follow_up";
      question_index: number;
      follow_up_number: number;
      content: string;
    }
  | {
      type: "interview_end";
      message: string;
    }
  | {
      type: "report";
      data: InterviewReport;
    }
  | {
      type: "error";
      message: string;
    }
  | {
      type: "stream_chunk";
      event: "start" | "delta" | "end";
      stream_id: string;
      kind: "question" | "follow_up";
      chunk: string;
      content: string;
      done: boolean;
      question_index: number;
      total_questions: number;
      follow_up_number?: number | null;
      skill_tags: string[];
      difficulty: string;
      sequence?: number | null;
    };

export type InterviewTurnMessage = Extract<ServerMessage, { type: "question" | "follow_up" }>;

export interface ChatItem extends SessionChatMessage {
  id: string;
  meta?: string;
}

export interface CurrentTurn {
  position: number;
  questionIndex: number;
  followUpNumber: number;
  totalQuestions?: number;
  skillTags?: string[];
  difficulty?: string;
}

export interface AnswerSubmission {
  phase: "sending" | "processing" | "confirmed" | "uncertain" | "failed";
  userId: string;
  sessionId: string;
  turn: CurrentTurn;
  answerId: string;
  originalText: string;
}

export type InterviewSync = "syncing" | "ready" | "blocked";

export type InterviewFinish =
  | "active"
  | "submitting"
  | "ending"
  | "waiting"
  | "ready"
  | "no-report"
  | "failed"
  | "query-failed"
  | "network-error";
