import React, { useEffect, useRef, useState } from "react";
import { Eye, EyeOff } from "lucide-react";
import { loginSchema } from "@logbook/shared";
import { api } from "../api/client";
import { AuthLayout } from "../components/AuthLayout";
import { GlassCard } from "../components/GlassCard";
import { LoginStage3D } from "../components/LoginStage3D";
import { GoogleSignInButton, GOOGLE_NONCE_KEY } from "../components/GoogleSignInButton";

/** What to tell the student when "Continue with Google" comes back without a sign-in. */
const GOOGLE_ERRORS: Record<string, string> = {
  denied: "Google sign-in was cancelled.",
  expired: "That Google sign-in took too long. Please try again.",
  unverified: "Google has not verified that email address, so it can't be used to sign in.",
  conflict: "This email is already linked to a different Google account. Sign in with your password instead.",
  failed: "Google sign-in didn't work. Please try again, or use your email and password.",
};

export const LoginPage: React.FC = () => {
  const [formData, setFormData] = useState({ email: "", password: "" });
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [serverError, setServerError] = useState("");
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [showPassword, setShowPassword] = useState(false);

  // 2FA state
  const [requiresTwoFactor, setRequiresTwoFactor] = useState(false);
  const [twoFactorToken, setTwoFactorToken] = useState("");
  const [useRecoveryCode, setUseRecoveryCode] = useState(false);
  const [twoFactorCode, setTwoFactorCode] = useState("");

  // Scheduled-deletion state
  const [scheduledDeletionAt, setScheduledDeletionAt] = useState<string | null>(null);
  const [pendingToken, setPendingToken] = useState<string | null>(null);
  const [pendingUser, setPendingUser] = useState<{ fullName: string; email: string } | null>(null);

  // Query-string flags
  const [sessionExpired] = useState(() =>
    new URLSearchParams(window.location.search).has("expired")
  );
  const [deletionScheduledBanner] = useState(() => {
    const raw = new URLSearchParams(window.location.search).get("deletionScheduled");
    return raw ? decodeURIComponent(raw) : null;
  });

  /**
   * What to do with a /login-shaped answer, from the password form or from
   * "Continue with Google": ask for the 2FA code, offer to cancel a scheduled
   * deletion, or start the session.
   */
  const handleSignInResponse = (data: any) => {
    if (data.requiresTwoFactor) {
      setRequiresTwoFactor(true);
      setTwoFactorToken(data.twoFactorToken);
      return;
    }

    if (data.scheduledDeletionAt) {
      setPendingToken(data.token);
      setPendingUser(data.user);
      setScheduledDeletionAt(data.scheduledDeletionAt);
      return;
    }

    localStorage.setItem("token", data.token);
    if (data.user) {
      localStorage.setItem("logbook-name", data.user.fullName);
      localStorage.setItem("logbook-email", data.user.email);
    }
    window.location.href = "/dashboard";
  };

  // Returning from Google: the API sends the browser here with either a
  // hand-off token or an error in the URL fragment. The fragment is cleared at
  // once so the token never stays in the address bar or history.
  const googleHandled = useRef(false);
  useEffect(() => {
    if (googleHandled.current) return;
    const params = new URLSearchParams(window.location.hash.slice(1));
    const token = params.get("google");
    const error = params.get("googleError");
    if (!token && !error) return;
    googleHandled.current = true;
    window.history.replaceState(null, "", window.location.pathname + window.location.search);

    const nonce = sessionStorage.getItem(GOOGLE_NONCE_KEY);
    sessionStorage.removeItem(GOOGLE_NONCE_KEY);

    if (error || !token) {
      setServerError(GOOGLE_ERRORS[error ?? ""] ?? GOOGLE_ERRORS.failed);
      return;
    }
    if (!nonce) {
      setServerError("That Google sign-in was started in another tab or browser. Please try again here.");
      return;
    }

    setIsSubmitting(true);
    api
      .post("/auth/google/complete", { token, nonce })
      .then((response) => handleSignInResponse(response.data))
      .catch((err: any) => setServerError(err?.response?.data?.error ?? GOOGLE_ERRORS.failed))
      .finally(() => setIsSubmitting(false));
    // Runs once, on arrival.
  }, []);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setErrors({});
    setServerError("");

    const validation = loginSchema.safeParse(formData);
    if (!validation.success) {
      const fieldErrors: Record<string, string> = {};
      validation.error.issues.forEach((issue: { path: PropertyKey[]; message: string }) => {
        if (issue.path[0]) fieldErrors[issue.path[0].toString()] = issue.message;
      });
      setErrors(fieldErrors);
      return;
    }

    try {
      setIsSubmitting(true);
      const response = await api.post("/auth/login", formData);
      handleSignInResponse(response.data);
    } catch (err: any) {
      setServerError(err.response?.data?.error || "Invalid email or password.");
    } finally {
      setIsSubmitting(false);
    }
  };

  const handleTwoFactorSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setErrors({});
    setServerError("");

    const valid = useRecoveryCode
      ? /^[A-Z0-9]{5}-?[A-Z0-9]{5}$/.test(twoFactorCode.toUpperCase())
      : /^\d{6}$/.test(twoFactorCode);

    if (!valid) {
      setErrors({
        code: useRecoveryCode
          ? "Recovery codes look like XXXXX-XXXXX"
          : "Please enter a valid 6-digit code",
      });
      return;
    }

    if (!twoFactorToken) {
      setServerError("Your sign-in session has expired. Please sign in again.");
      return;
    }

    try {
      setIsSubmitting(true);
      const response = await api.post("/auth/login/2fa", {
        twoFactorToken,
        code: twoFactorCode,
      });

      if (response.data.usedRecoveryCode) {
        const left = response.data.recoveryCodesRemaining ?? 0;
        localStorage.setItem(
          "logbook-recovery-notice",
          left === 0
            ? "You just used your last recovery code. Generate a new set in Settings."
            : `Recovery code used. You have ${left} left.`
        );
      }

      handleSignInResponse(response.data);
    } catch (err: any) {
      setServerError(err.response?.data?.error || "Invalid authentication code.");
    } finally {
      setIsSubmitting(false);
    }
  };

  const cancelDeletion = async () => {
    if (!pendingToken || !pendingUser) return;
    try {
      setIsSubmitting(true);
      localStorage.setItem("token", pendingToken);
      await api.post("/auth/account/cancel-deletion");
      localStorage.setItem("logbook-name", pendingUser.fullName);
      localStorage.setItem("logbook-email", pendingUser.email);
      window.location.href = "/dashboard";
    } catch (err: any) {
      localStorage.removeItem("token");
      setServerError(err.response?.data?.error || "Failed to cancel deletion.");
      setScheduledDeletionAt(null);
      setPendingToken(null);
      setPendingUser(null);
    } finally {
      setIsSubmitting(false);
    }
  };

  const keepDeletion = () => {
    setScheduledDeletionAt(null);
    setPendingToken(null);
    setPendingUser(null);
  };

  return (
    <AuthLayout>
      <a
        href="/"
        style={{
          position: "absolute",
          top: "1.5rem",
          left: "1.5rem",
          display: "flex",
          alignItems: "center",
          gap: "0.4rem",
          color: "rgba(255, 255, 255, 0.6)",
          fontSize: "0.85rem",
          textDecoration: "none",
          transition: "color 0.2s",
          zIndex: 20,
        }}
        onMouseEnter={(e) => (e.currentTarget.style.color = "#f9a8d4")}
        onMouseLeave={(e) => (e.currentTarget.style.color = "rgba(255, 255, 255, 0.6)")}
      >
        <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
          <path d="M19 12H5" /><path d="m12 19-7-7 7-7" />
        </svg>
        Back to home
      </a>
      <LoginStage3D>
      <GlassCard>
        <div style={{ textAlign: "center", marginBottom: "2rem" }}>
          <div
            style={{
              width: "56px",
              height: "56px",
              margin: "0 auto 1rem auto",
              borderRadius: "50%",
              background: "linear-gradient(135deg, rgba(249, 168, 212, 0.2), rgba(219, 39, 119, 0.25))",
              border: "1px solid rgba(219, 39, 119, 0.4)",
              display: "flex",
              alignItems: "center",
              justifyContent: "center",
              boxShadow: "0 0 20px rgba(249, 168, 212, 0.25)",
            }}
          >
            <svg
              width="26"
              height="26"
              viewBox="0 0 24 24"
              fill="none"
              stroke="#f9a8d4"
              strokeWidth="2"
              strokeLinecap="round"
              strokeLinejoin="round"
            >
              <path d="M20 21v-2a4 4 0 0 0-4-4H8a4 4 0 0 0-4 4v2" />
              <circle cx="12" cy="7" r="4" />
            </svg>
          </div>
          <h2 style={{ fontSize: "1.75rem", fontWeight: 700, margin: 0, color: "#ffffff" }}>
            Welcome Back
          </h2>
          <p style={{ fontSize: "0.875rem", color: "rgba(255, 255, 255, 0.7)", marginTop: "0.35rem" }}>
            Sign in to access your dashboard
          </p>
        </div>

        {deletionScheduledBanner && (
          <div
            style={{
              display: "flex",
              alignItems: "flex-start",
              gap: "0.65rem",
              backgroundColor: "rgba(245, 158, 11, 0.12)",
              border: "1px solid rgba(245, 158, 11, 0.4)",
              color: "#fcd34d",
              padding: "0.85rem 1rem",
              borderRadius: "10px",
              fontSize: "0.85rem",
              lineHeight: 1.45,
              marginBottom: "1.25rem",
            }}
          >
            <svg
              width="18"
              height="18"
              viewBox="0 0 24 24"
              fill="none"
              stroke="#fcd34d"
              strokeWidth="2"
              strokeLinecap="round"
              strokeLinejoin="round"
              style={{ flexShrink: 0, marginTop: "1px" }}
            >
              <path d="M10.29 3.86 1.82 18a2 2 0 0 0 1.71 3h16.94a2 2 0 0 0 1.71-3L13.71 3.86a2 2 0 0 0-3.42 0z" />
              <line x1="12" y1="9" x2="12" y2="13" />
              <line x1="12" y1="17" x2="12.01" y2="17" />
            </svg>
            <span>
              Your account will be permanently deleted in 30 days, on{" "}
              <strong style={{ color: "#ffffff" }}>
                {new Date(deletionScheduledBanner).toLocaleDateString("en-GB", {
                  day: "numeric",
                  month: "long",
                  year: "numeric",
                })}
              </strong>
              . Log in before then to cancel.
            </span>
          </div>
        )}

        {sessionExpired && (
          <div
            style={{
              backgroundColor: "rgba(249, 168, 212, 0.12)",
              border: "1px solid rgba(249, 168, 212, 0.35)",
              color: "#f9a8d4",
              padding: "0.75rem 1rem",
              borderRadius: "10px",
              fontSize: "0.875rem",
              marginBottom: "1.25rem",
              textAlign: "center",
            }}
          >
            Your session has expired. Please sign in again.
          </div>
        )}

        {serverError && (
          <div
            style={{
              backgroundColor: "rgba(239, 68, 68, 0.15)",
              border: "1px solid rgba(239, 68, 68, 0.4)",
              color: "#fca5a5",
              padding: "0.75rem 1rem",
              borderRadius: "10px",
              fontSize: "0.875rem",
              marginBottom: "1.25rem",
              textAlign: "center",
            }}
          >
            {serverError}
          </div>
        )}

        {requiresTwoFactor ? (
          <form onSubmit={handleTwoFactorSubmit}>
            <div style={{ textAlign: "center", marginBottom: "1.5rem" }}>
              <div
                style={{
                  width: "48px",
                  height: "48px",
                  margin: "0 auto 0.75rem auto",
                  borderRadius: "50%",
                  background: "linear-gradient(135deg, rgba(249, 168, 212, 0.15), rgba(219, 39, 119, 0.2))",
                  border: "1px solid rgba(249, 168, 212, 0.3)",
                  display: "flex",
                  alignItems: "center",
                  justifyContent: "center",
                }}
              >
                <svg
                  width="22"
                  height="22"
                  viewBox="0 0 24 24"
                  fill="none"
                  stroke="#f9a8d4"
                  strokeWidth="2"
                  strokeLinecap="round"
                  strokeLinejoin="round"
                >
                  <rect x="3" y="11" width="18" height="11" rx="2" ry="2" />
                  <path d="M7 11V7a5 5 0 0 1 10 0v4" />
                </svg>
              </div>
              <p style={{ fontSize: "0.9rem", color: "rgba(255, 255, 255, 0.85)", margin: 0 }}>
                Enter the 6-digit code from your authenticator app
              </p>
            </div>

            <div style={{ marginBottom: "1.5rem" }}>
              <label
                style={{
                  display: "block",
                  marginBottom: "0.5rem",
                  fontSize: "0.85rem",
                  fontWeight: 500,
                  color: "rgba(255, 255, 255, 0.9)",
                }}
              >
                {useRecoveryCode ? "Recovery Code" : "Authentication Code"}
              </label>
              <input
                type="text"
                inputMode={useRecoveryCode ? "text" : "numeric"}
                maxLength={useRecoveryCode ? 11 : 6}
                placeholder={useRecoveryCode ? "XXXXX-XXXXX" : "000000"}
                value={twoFactorCode}
                onChange={(e) =>
                  setTwoFactorCode(
                    useRecoveryCode
                      ? e.target.value.toUpperCase().replace(/[^A-Z0-9-]/g, "")
                      : e.target.value.replace(/\D/g, "")
                  )
                }
                autoFocus
                style={{
                  width: "100%",
                  padding: "0.85rem 1rem",
                  boxSizing: "border-box",
                  borderRadius: "10px",
                  border: errors.code
                    ? "1px solid rgba(239, 68, 68, 0.6)"
                    : "1px solid rgba(255, 255, 255, 0.18)",
                  background: "rgba(60, 8, 36, 0.45)",
                  color: "#ffffff",
                  fontSize: "1.25rem",
                  letterSpacing: useRecoveryCode ? "0.15rem" : "0.5rem",
                  textAlign: "center",
                  outline: "none",
                  transition: "all 0.2s ease-in-out",
                }}
                onFocus={(e) => {
                  e.target.style.borderColor = "#f9a8d4";
                  e.target.style.boxShadow = "0 0 12px rgba(249, 168, 212, 0.3)";
                }}
                onBlur={(e) => {
                  e.target.style.borderColor = errors.code
                    ? "rgba(239, 68, 68, 0.6)"
                    : "rgba(255, 255, 255, 0.18)";
                  e.target.style.boxShadow = "none";
                }}
              />
              {errors.code && (
                <small
                  style={{
                    color: "#fca5a5",
                    fontSize: "0.78rem",
                    marginTop: "0.35rem",
                    display: "block",
                  }}
                >
                  {errors.code}
                </small>
              )}

              <button
                type="button"
                onClick={() => {
                  setUseRecoveryCode((v) => !v);
                  setTwoFactorCode("");
                  setErrors({});
                  setServerError("");
                }}
                style={{
                  marginTop: "0.6rem",
                  background: "none",
                  border: "none",
                  padding: 0,
                  color: "#7cc4ff",
                  fontSize: "0.8rem",
                  cursor: "pointer",
                  textDecoration: "underline",
                }}
              >
                {useRecoveryCode
                  ? "Use your authenticator app instead"
                  : "Lost your device? Use a recovery code"}
              </button>
            </div>

            <button
              type="submit"
              disabled={isSubmitting}
              style={{
                width: "100%",
                padding: "0.85rem",
                borderRadius: "10px",
                border: "none",
                background: "linear-gradient(135deg, #ec4899 0%, #be185d 100%)",
                color: "#ffffff",
                fontSize: "1rem",
                fontWeight: 600,
                cursor: isSubmitting ? "not-allowed" : "pointer",
                boxShadow: "0 4px 15px rgba(236, 72, 153, 0.4)",
                transition: "transform 0.15s ease, boxShadow 0.15s ease",
                opacity: isSubmitting ? 0.7 : 1,
              }}
              onMouseEnter={(e) => {
                if (!isSubmitting) {
                  e.currentTarget.style.transform = "translateY(-1px)";
                  e.currentTarget.style.boxShadow = "0 6px 20px rgba(190, 24, 93, 0.5)";
                }
              }}
              onMouseLeave={(e) => {
                e.currentTarget.style.transform = "translateY(0)";
                e.currentTarget.style.boxShadow = "0 4px 15px rgba(236, 72, 153, 0.4)";
              }}
            >
              {isSubmitting ? "Verifying..." : "Verify & Sign In"}
            </button>

            <button
              type="button"
              onClick={() => {
                setRequiresTwoFactor(false);
                setTwoFactorCode("");
                setTwoFactorToken("");
                setUseRecoveryCode(false);
                setServerError("");
                setErrors({});
              }}
              style={{
                width: "100%",
                padding: "0.75rem",
                marginTop: "0.75rem",
                borderRadius: "10px",
                border: "1px solid rgba(255, 255, 255, 0.15)",
                background: "transparent",
                color: "rgba(255, 255, 255, 0.7)",
                fontSize: "0.9rem",
                fontWeight: 500,
                cursor: "pointer",
                transition: "all 0.2s",
              }}
              onMouseEnter={(e) => {
                e.currentTarget.style.borderColor = "rgba(249, 168, 212, 0.4)";
                e.currentTarget.style.color = "#f9a8d4";
              }}
              onMouseLeave={(e) => {
                e.currentTarget.style.borderColor = "rgba(255, 255, 255, 0.15)";
                e.currentTarget.style.color = "rgba(255, 255, 255, 0.7)";
              }}
            >
              Use a different account
            </button>
          </form>
        ) : (
          <form onSubmit={handleSubmit}>
          <div style={{ marginBottom: "1.25rem" }}>
            <label
              style={{
                display: "block",
                marginBottom: "0.5rem",
                fontSize: "0.85rem",
                fontWeight: 500,
                color: "rgba(255, 255, 255, 0.9)",
              }}
            >
              Email Address
            </label>
            <div style={{ position: "relative" }}>
              <div
                style={{
                  position: "absolute",
                  left: "14px",
                  top: "50%",
                  transform: "translateY(-50%)",
                  display: "flex",
                  alignItems: "center",
                  pointerEvents: "none",
                }}
              >
                <svg
                  width="18"
                  height="18"
                  viewBox="0 0 24 24"
                  fill="none"
                  stroke={errors.email ? "#fca5a5" : "#f9a8d4"}
                  strokeWidth="2"
                  strokeLinecap="round"
                  strokeLinejoin="round"
                >
                  <rect x="2" y="4" width="20" height="16" rx="2" />
                  <path d="m22 7-8.97 5.7a1.94 1.94 0 0 1-2.06 0L2 7" />
                </svg>
              </div>

              <input
                type="email"
                placeholder="name@example.com"
                value={formData.email}
                onChange={(e) => setFormData({ ...formData, email: e.target.value })}
                style={{
                  width: "100%",
                  padding: "0.75rem 1rem 0.75rem 2.6rem",
                  boxSizing: "border-box",
                  borderRadius: "10px",
                  border: errors.email
                    ? "1px solid rgba(239, 68, 68, 0.6)"
                    : "1px solid rgba(255, 255, 255, 0.18)",
                  background: "rgba(60, 8, 36, 0.45)",
                  color: "#ffffff",
                  fontSize: "0.95rem",
                  outline: "none",
                  transition: "all 0.2s ease-in-out",
                }}
                onFocus={(e) => {
                  e.target.style.borderColor = "#f9a8d4";
                  e.target.style.boxShadow = "0 0 12px rgba(249, 168, 212, 0.3)";
                }}
                onBlur={(e) => {
                  e.target.style.borderColor = errors.email
                    ? "rgba(239, 68, 68, 0.6)"
                    : "rgba(255, 255, 255, 0.18)";
                  e.target.style.boxShadow = "none";
                }}
              />
            </div>
            {errors.email && (
              <small
                style={{
                  color: "#fca5a5",
                  fontSize: "0.78rem",
                  marginTop: "0.35rem",
                  display: "block",
                }}
              >
                {errors.email}
              </small>
            )}
          </div>

          <div style={{ marginBottom: "1.5rem" }}>
            <div
              style={{
                display: "flex",
                justifyContent: "space-between",
                alignItems: "center",
                marginBottom: "0.5rem",
              }}
            >
              <label
                style={{
                  fontSize: "0.85rem",
                  fontWeight: 500,
                  color: "rgba(255, 255, 255, 0.9)",
                }}
              >
                Password
              </label>
              <a
                href="/forgot-password"
                style={{
                  fontSize: "0.8rem",
                  color: "#a0a5ff",
                  textDecoration: "none",
                  transition: "color 0.2s",
                }}
                onMouseEnter={(e) => (e.currentTarget.style.color = "#f9a8d4")}
                onMouseLeave={(e) => (e.currentTarget.style.color = "#a0a5ff")}
              >
                Forgot password?
              </a>
            </div>

            <div style={{ position: "relative" }}>
              <div
                style={{
                  position: "absolute",
                  left: "14px",
                  top: "50%",
                  transform: "translateY(-50%)",
                  display: "flex",
                  alignItems: "center",
                  pointerEvents: "none",
                }}
              >
                <svg
                  width="18"
                  height="18"
                  viewBox="0 0 24 24"
                  fill="none"
                  stroke={errors.password ? "#fca5a5" : "#f9a8d4"}
                  strokeWidth="2"
                  strokeLinecap="round"
                  strokeLinejoin="round"
                >
                  <rect x="3" y="11" width="18" height="11" rx="2" ry="2" />
                  <path d="M7 11V7a5 5 0 0 1 10 0v4" />
                </svg>
              </div>

              <input
                type={showPassword ? "text" : "password"}
                placeholder="••••••••"
                value={formData.password}
                onChange={(e) => setFormData({ ...formData, password: e.target.value })}
                style={{
                  width: "100%",
                  padding: "0.75rem 2.6rem 0.75rem 2.6rem",
                  boxSizing: "border-box",
                  borderRadius: "10px",
                  border: errors.password
                    ? "1px solid rgba(239, 68, 68, 0.6)"
                    : "1px solid rgba(255, 255, 255, 0.18)",
                  background: "rgba(60, 8, 36, 0.45)",
                  color: "#ffffff",
                  fontSize: "0.95rem",
                  outline: "none",
                  transition: "all 0.2s ease-in-out",
                }}
                onFocus={(e) => {
                  e.target.style.borderColor = "#f9a8d4";
                  e.target.style.boxShadow = "0 0 12px rgba(249, 168, 212, 0.3)";
                }}
                onBlur={(e) => {
                  e.target.style.borderColor = errors.password
                    ? "rgba(239, 68, 68, 0.6)"
                    : "rgba(255, 255, 255, 0.18)";
                  e.target.style.boxShadow = "none";
                }}
              />
              <button
                type="button"
                onClick={() => setShowPassword((v) => !v)}
                aria-label={showPassword ? "Hide password" : "Show password"}
                style={{
                  position: "absolute",
                  right: "12px",
                  top: "50%",
                  transform: "translateY(-50%)",
                  background: "none",
                  border: "none",
                  padding: "4px",
                  cursor: "pointer",
                  color: "rgba(255, 255, 255, 0.6)",
                  display: "flex",
                  alignItems: "center",
                  justifyContent: "center",
                }}
                onMouseEnter={(e) => (e.currentTarget.style.color = "#f9a8d4")}
                onMouseLeave={(e) => (e.currentTarget.style.color = "rgba(255, 255, 255, 0.6)")}
              >
                {showPassword ? <EyeOff size={18} /> : <Eye size={18} />}
              </button>
            </div>
            {errors.password && (
              <small
                style={{
                  color: "#fca5a5",
                  fontSize: "0.78rem",
                  marginTop: "0.35rem",
                  display: "block",
                }}
              >
                {errors.password}
              </small>
            )}
          </div>

          <button
            type="submit"
            disabled={isSubmitting}
            style={{
              width: "100%",
              padding: "0.85rem",
              borderRadius: "10px",
              border: "none",
              background: "linear-gradient(135deg, #ec4899 0%, #be185d 100%)",
              color: "#ffffff",
              fontSize: "1rem",
              fontWeight: 600,
              cursor: isSubmitting ? "not-allowed" : "pointer",
              boxShadow: "0 4px 15px rgba(236, 72, 153, 0.4)",
              transition: "transform 0.15s ease, boxShadow 0.15s ease",
              opacity: isSubmitting ? 0.7 : 1,
            }}
            onMouseEnter={(e) => {
              if (!isSubmitting) {
                e.currentTarget.style.transform = "translateY(-1px)";
                e.currentTarget.style.boxShadow = "0 6px 20px rgba(190, 24, 93, 0.5)";
              }
            }}
            onMouseLeave={(e) => {
              e.currentTarget.style.transform = "translateY(0)";
              e.currentTarget.style.boxShadow = "0 4px 15px rgba(236, 72, 153, 0.4)";
            }}
          >
            {isSubmitting ? "Signing in..." : "Sign In"}
          </button>
          <GoogleSignInButton onError={setServerError} />
        </form>
        )}

        <p
          style={{
            textAlign: "center",
            marginTop: "1.75rem",
            marginBottom: 0,
            fontSize: "0.85rem",
            color: "rgba(255, 255, 255, 0.7)",
          }}
        >
          Don't have an account?{" "}
          <a
            href="/register"
            style={{
              color: "#f9a8d4",
              fontWeight: 600,
              textDecoration: "none",
            }}
            onMouseEnter={(e) => (e.currentTarget.style.textDecoration = "underline")}
            onMouseLeave={(e) => (e.currentTarget.style.textDecoration = "none")}
          >
            Sign Up
          </a>
        </p>
      </GlassCard>
      </LoginStage3D>

      {scheduledDeletionAt && (
        <div
          style={{
            position: "fixed",
            inset: 0,
            backgroundColor: "rgba(0, 0, 0, 0.7)",
            display: "flex",
            alignItems: "center",
            justifyContent: "center",
            zIndex: 100,
            padding: "1rem",
          }}
        >
          <div
            style={{
              maxWidth: "440px",
              width: "100%",
              background: "linear-gradient(180deg, #9d174d 0%, #0a1628 100%)",
              border: "1px solid rgba(255, 255, 255, 0.12)",
              borderRadius: "16px",
              padding: "1.75rem",
              color: "#ffffff",
              boxShadow: "0 20px 60px rgba(0, 0, 0, 0.5)",
            }}
          >
            <h3 style={{ margin: 0, fontSize: "1.15rem", fontWeight: 700 }}>
              Account scheduled for deletion
            </h3>
            <p
              style={{
                marginTop: "0.75rem",
                marginBottom: "1.5rem",
                fontSize: "0.9rem",
                color: "rgba(255, 255, 255, 0.75)",
                lineHeight: 1.5,
              }}
            >
              Your account is scheduled for permanent deletion on{" "}
              <strong style={{ color: "#ffffff" }}>
                {new Date(scheduledDeletionAt).toLocaleDateString("en-GB", {
                  day: "numeric",
                  month: "long",
                  year: "numeric",
                })}
              </strong>
              . Do you want to cancel the deletion?
            </p>

            <div style={{ display: "flex", gap: "0.75rem" }}>
              <button
                onClick={cancelDeletion}
                disabled={isSubmitting}
                style={{
                  flex: 1,
                  padding: "0.75rem",
                  borderRadius: "10px",
                  border: "none",
                  background: "linear-gradient(135deg, #ec4899 0%, #be185d 100%)",
                  color: "#ffffff",
                  fontSize: "0.9rem",
                  fontWeight: 600,
                  cursor: isSubmitting ? "not-allowed" : "pointer",
                  opacity: isSubmitting ? 0.7 : 1,
                }}
              >
                {isSubmitting ? "Cancelling..." : "Cancel deletion"}
              </button>
              <button
                onClick={keepDeletion}
                disabled={isSubmitting}
                style={{
                  flex: 1,
                  padding: "0.75rem",
                  borderRadius: "10px",
                  border: "1px solid rgba(255, 255, 255, 0.2)",
                  background: "transparent",
                  color: "rgba(255, 255, 255, 0.85)",
                  fontSize: "0.9rem",
                  fontWeight: 500,
                  cursor: isSubmitting ? "not-allowed" : "pointer",
                }}
              >
                Keep deletion
              </button>
            </div>
          </div>
        </div>
      )}
    </AuthLayout>
  );
};