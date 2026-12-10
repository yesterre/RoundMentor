import { AlertCircle, FileText, Loader2, Minus, Play, Plus, Upload } from "lucide-react";
import { useRef } from "react";
import type { InterviewMode, ResumeUploadOutcome } from "../types";

type SetupPageProps = {
  jdText: string;
  isSampleJd: boolean;
  setJdText: (value: string) => void;
  mode: InterviewMode;
  setMode: (value: InterviewMode) => void;
  maxFollowUps: number;
  setMaxFollowUps: (value: number) => void;
  resumeFile: File | null;
  resumeFileError: string;
  resumeOutcome: ResumeUploadOutcome | null;
  onResumeFileChange: (file: File | null) => void;
  isStarting: boolean;
  canStart: boolean;
  error: string;
  onStart: () => void;
};

const fileSizeFormat = new Intl.NumberFormat("zh-CN", { maximumFractionDigits: 1 });

function formatFileSize(bytes: number): string {
  if (bytes >= 1024 ** 2) return `${fileSizeFormat.format(bytes / 1024 ** 2)} MB`;
  if (bytes >= 1024) return `${fileSizeFormat.format(bytes / 1024)} KB`;
  return `${bytes} B`;
}

export function SetupPage(props: SetupPageProps) {
  const fileInput = useRef<HTMLInputElement>(null);
  const isUploading = props.isStarting && Boolean(props.resumeFile);
  const resumeResult = props.resumeOutcome?.status === "parsed" ? props.resumeOutcome.result : null;
  const resumeError =
    props.resumeFileError || (props.resumeOutcome?.status === "failed" ? props.resumeOutcome.error : "");
  const metadata = resumeResult?.metadata;

  return (
    <section className="setup-layout" aria-labelledby="setup-title">
      <header className="setup-copy">
        <h1 id="setup-title">准备好开始下一场面试了吗？</h1>
        <p>填写目标岗位和面试配置，围绕实际职责练习技术表达与问题分析。</p>
      </header>

      <form
        className="setup-panel"
        aria-labelledby="setup-form-title"
        aria-busy={props.isStarting}
        onSubmit={(event) => {
          event.preventDefault();
          props.onStart();
        }}
      >
        <h2 id="setup-form-title">创建面试会话</h2>

        <div className="setup-grid">
          <div className="field setup-jd">
            <label htmlFor="setup-jd">目标岗位 JD</label>
            <textarea
              id="setup-jd"
              value={props.jdText}
              onChange={(event) => props.setJdText(event.target.value)}
              disabled={props.isStarting}
              aria-describedby="setup-jd-hint"
              placeholder="粘贴目标岗位描述，包含职责、技能要求和经验要求。"
              required
            />
            <small id="setup-jd-hint">
              {props.isSampleJd ? "已填入可编辑示例。请替换为你的目标岗位描述。" : "去掉首尾空格后至少 10 个字符。"}
            </small>
          </div>

          <div className="setup-options">
            <div>
              <span className="setup-label" id="setup-mode">面试模式</span>
              <div className="mode-switch" role="group" aria-labelledby="setup-mode">
                <button
                  className={props.mode === "professional" ? "active" : ""}
                  aria-pressed={props.mode === "professional"}
                  disabled={props.isStarting}
                  onClick={() => props.setMode("professional")}
                  type="button"
                >
                  专业面试
                </button>
                <button
                  className={props.mode === "practice" ? "active" : ""}
                  aria-pressed={props.mode === "practice"}
                  disabled={props.isStarting}
                  onClick={() => props.setMode("practice")}
                  type="button"
                >
                  练习模式
                </button>
              </div>
            </div>

            <div className="setup-stepper" role="group" aria-labelledby="setup-follow-ups">
              <span id="setup-follow-ups">每题最多追问</span>
              <div className="setup-stepper-controls">
                <button
                  className="icon-text-button"
                  aria-label="减少追问次数"
                  disabled={props.isStarting || props.maxFollowUps <= 0}
                  onClick={() => props.setMaxFollowUps(props.maxFollowUps - 1)}
                  type="button"
                >
                  <Minus size={16} aria-hidden="true" />
                </button>
                <output aria-label="每题最多追问">{props.maxFollowUps}</output>
                <button
                  className="icon-text-button"
                  aria-label="增加追问次数"
                  disabled={props.isStarting || props.maxFollowUps >= 5}
                  onClick={() => props.setMaxFollowUps(props.maxFollowUps + 1)}
                  type="button"
                >
                  <Plus size={16} aria-hidden="true" />
                </button>
              </div>
            </div>

            <div>
              <span className="setup-label" id="setup-resume">候选人简历（可选）</span>
              <div className="resume-card" role="group" aria-labelledby="setup-resume">
                <input
                  ref={fileInput}
                  type="file"
                  accept=".pdf,.png,.jpg,.jpeg"
                  disabled={props.isStarting}
                  onChange={(event) => {
                    const file = event.currentTarget.files?.[0];
                    if (file) props.onResumeFileChange(file);
                    event.currentTarget.value = "";
                  }}
                  hidden
                />
                <div className="resume-file">
                  <span className="resume-icon">
                    {props.resumeFile ? <FileText size={20} aria-hidden="true" /> : <Upload size={20} aria-hidden="true" />}
                  </span>
                  <div>
                    <strong>{props.resumeFile ? props.resumeFile.name : "尚未选择文件"}</strong>
                    <small>{props.resumeFile ? formatFileSize(props.resumeFile.size) : "PDF、PNG、JPG 或 JPEG"}</small>
                  </div>
                </div>
                <div className="resume-actions">
                  <button
                    className="icon-text-button"
                    onClick={() => fileInput.current?.click()}
                    disabled={props.isStarting}
                    type="button"
                  >
                    {props.resumeFile ? "更换简历" : "选择简历"}
                  </button>
                  {props.resumeFile && (
                    <button
                      className="icon-text-button"
                      onClick={() => props.onResumeFileChange(null)}
                      disabled={props.isStarting}
                      type="button"
                    >
                      移除
                    </button>
                  )}
                </div>
              </div>

              {props.resumeFile && !resumeError && (
                <p className="resume-status" role="status">
                  {isUploading ? "正在上传并解析简历…" : resumeResult ? "简历已解析" : "已选择，将在开始面试时上传并解析。"}
                </p>
              )}
              {resumeError && (
                <div className="error-callout setup-error" role="alert">
                  <AlertCircle size={16} aria-hidden="true" />
                  <span>
                    <strong>{props.resumeFileError ? "无法使用所选简历" : "上传或解析简历失败"}</strong>
                    <br />{resumeError}
                  </span>
                </div>
              )}
              {resumeResult && (
                <div className="resume-details">
                  {metadata && (
                    <dl>
                      {metadata.file_name && metadata.file_name !== props.resumeFile?.name && (
                        <><dt>解析文件名</dt><dd>{metadata.file_name}</dd></>
                      )}
                      {metadata.file_type && <><dt>格式</dt><dd>{metadata.file_type}</dd></>}
                      {metadata.parser && <><dt>解析方式</dt><dd>{metadata.parser}</dd></>}
                      {metadata.page_count != null && <><dt>页数</dt><dd>{metadata.page_count}</dd></>}
                      <dt>提取字符数</dt><dd>{metadata.raw_char_count}</dd>
                      <dt>清洗后字符数</dt><dd>{metadata.normalized_char_count}</dd>
                    </dl>
                  )}
                  {resumeResult.warnings?.length > 0 && (
                    <>
                      <strong>解析提示</strong>
                      <ul>{resumeResult.warnings.map((warning, index) => <li key={index}>{warning}</li>)}</ul>
                    </>
                  )}
                </div>
              )}
              {props.mode === "practice" && (
                <p className="setup-hint">练习模式以岗位描述为主要依据，简历可选。</p>
              )}
            </div>

            {props.error && (
              <div className="error-callout setup-error" role="alert">
                <AlertCircle size={16} aria-hidden="true" />
                <span>{props.error}</span>
              </div>
            )}
            <button className="primary-action" disabled={!props.canStart} type="submit">
              {props.isStarting ? <Loader2 className="spin" size={18} aria-hidden="true" /> : <Play size={18} aria-hidden="true" />}
              {isUploading ? "正在上传并解析简历" : props.isStarting ? "正在创建面试会话" : "开始模拟面试"}
            </button>
          </div>
        </div>
      </form>
    </section>
  );
}
