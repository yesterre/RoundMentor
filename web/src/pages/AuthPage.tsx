import { AlertCircle, Bot, Loader2 } from "lucide-react";
import type { FormEvent } from "react";
import logoUrl from "../assets/roundmentor-logo.svg?no-inline";
import type { AuthMode } from "../types";

type AuthPageProps = {
  mode: AuthMode;
  setMode: (value: AuthMode) => void;
  username: string;
  setUsername: (value: string) => void;
  password: string;
  setPassword: (value: string) => void;
  displayName: string;
  setDisplayName: (value: string) => void;
  isSubmitting: boolean;
  isChecking: boolean;
  hasStoredSession: boolean;
  recoveryError: string;
  error: string;
  onRetry: () => void;
  onUseAnotherAccount: () => void;
  onSubmit: (event: FormEvent<HTMLFormElement>) => void;
};

export function AuthPage(props: AuthPageProps) {
  const isRegister = props.mode === "register";
  const busy = props.isSubmitting || props.isChecking;

  return (
    <section className="auth-layout" aria-labelledby="auth-headline">
      <div className="auth-copy">
        <h1 id="auth-headline">
          把 JD 与简历，变成一场<br />
          <span>可追问的技术面试</span>
        </h1>
        <p>围绕目标岗位练习技术面试，根据回答深入追问，结束后查看多维能力评估。</p>

        <div className="auth-preview">
          <div className="auth-preview-heading">
            <strong><Bot size={19} aria-hidden="true" /> AI 面试官</strong>
            <span className="auth-preview-badge">产品示意</span>
          </div>
          <p>面对高并发下的重复提交，你会怎样设计事务边界和幂等机制？</p>
        </div>

        <div className="auth-preview auth-preview-score">
          <div className="auth-preview-heading">
            <strong>综合评分示意</strong>
            <span>8.6 / 10</span>
          </div>
          <div className="auth-preview-bars" aria-hidden="true">
            <span /><span /><span />
          </div>
        </div>
      </div>

      <form className="auth-panel" onSubmit={props.onSubmit} aria-labelledby="auth-title" aria-busy={busy}>
        <div className="auth-panel-heading">
          <span className="auth-panel-mark">
            <img src={logoUrl} width={36} height={36} alt="" />
          </span>
          <h2 id="auth-title">
            {props.hasStoredSession ? "恢复登录状态" : isRegister ? "创建 RoundMentor 账号" : "欢迎使用 RoundMentor"}
          </h2>
          {!props.hasStoredSession && (
            <p>{isRegister ? "注册后会自动进入面试工作台。" : "登录后继续你的技术面试训练。"}</p>
          )}
        </div>

        {props.hasStoredSession ? (
          <div className="auth-recovery">
            {props.recoveryError && (
              <div className="error-callout" role="alert">
                <AlertCircle size={16} aria-hidden="true" />
                <span>{props.recoveryError}</span>
              </div>
            )}
            <button className="primary-action" disabled={props.isChecking} onClick={props.onRetry} type="button">
              {props.isChecking && <Loader2 className="spin" size={18} aria-hidden="true" />}
              {props.isChecking ? "正在检查登录状态" : "重试验证"}
            </button>
            <button className="secondary-button" onClick={props.onUseAnotherAccount} type="button">
              使用其他账号
            </button>
          </div>
        ) : (
          <>
            <div className="mode-switch" role="group" aria-label="认证模式">
              <button
                className={!isRegister ? "active" : ""}
                aria-pressed={!isRegister}
                disabled={busy}
                onClick={() => props.setMode("login")}
                type="button"
              >
                登录
              </button>
              <button
                className={isRegister ? "active" : ""}
                aria-pressed={isRegister}
                disabled={busy}
                onClick={() => props.setMode("register")}
                type="button"
              >
                注册
              </button>
            </div>

            <label className="field">
              <span>用户名</span>
              <input
                autoComplete="username"
                minLength={isRegister ? 3 : 1}
                maxLength={64}
                required
                disabled={busy}
                value={props.username}
                onChange={(event) => props.setUsername(event.target.value)}
                placeholder="输入用户名"
              />
            </label>

            {isRegister && (
              <label className="field">
                <span>显示名称</span>
                <input
                  autoComplete="name"
                  maxLength={64}
                  disabled={busy}
                  value={props.displayName}
                  onChange={(event) => props.setDisplayName(event.target.value)}
                  placeholder="选填"
                />
              </label>
            )}

            <label className="field">
              <span>密码</span>
              <input
                autoComplete={isRegister ? "new-password" : "current-password"}
                minLength={isRegister ? 6 : 1}
                maxLength={128}
                required
                disabled={busy}
                type="password"
                value={props.password}
                onChange={(event) => props.setPassword(event.target.value)}
                placeholder={isRegister ? "至少 6 位" : "输入密码"}
              />
            </label>

            {props.error && (
              <div className="error-callout" role="alert">
                <AlertCircle size={16} aria-hidden="true" />
                <span>{props.error}</span>
              </div>
            )}

            <button className="primary-action" disabled={busy} type="submit">
              {busy && <Loader2 className="spin" size={18} aria-hidden="true" />}
              {props.isSubmitting
                ? isRegister ? "正在注册" : "正在登录"
                : isRegister ? "注册并进入" : "登录并进入"}
            </button>
          </>
        )}
      </form>
    </section>
  );
}
