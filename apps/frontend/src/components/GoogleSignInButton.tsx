import React, { useState } from "react";
import { api } from "../api/client";

/** sessionStorage key for the nonce that ties a Google sign-in to this browser. */
export const GOOGLE_NONCE_KEY = "logbook-google-nonce";

function newNonce(): string {
  const bytes = new Uint8Array(24);
  crypto.getRandomValues(bytes);
  return Array.from(bytes, (b) => b.toString(16).padStart(2, "0")).join("");
}

/** Google's "G" mark, drawn inline so the button needs no external image. */
const GoogleMark = () => (
  <svg width="18" height="18" viewBox="0 0 48 48" aria-hidden="true">
    <path fill="#FFC107" d="M43.6 20.5H42V20H24v8h11.3C33.7 32.7 29.2 36 24 36c-6.6 0-12-5.4-12-12s5.4-12 12-12c3.1 0 5.8 1.2 7.9 3.1l5.7-5.7C34 6.1 29.3 4 24 4 12.9 4 4 12.9 4 24s8.9 20 20 20 20-8.9 20-20c0-1.3-.1-2.4-.4-3.5z" />
    <path fill="#FF3D00" d="M6.3 14.7l6.6 4.8C14.7 15.1 19 12 24 12c3.1 0 5.8 1.2 7.9 3.1l5.7-5.7C34 6.1 29.3 4 24 4 16.3 4 9.7 8.3 6.3 14.7z" />
    <path fill="#4CAF50" d="M24 44c5.2 0 9.9-2 13.4-5.2l-6.2-5.2C29.2 35.1 26.7 36 24 36c-5.2 0-9.6-3.3-11.3-7.9l-6.5 5C9.5 39.6 16.2 44 24 44z" />
    <path fill="#1976D2" d="M43.6 20.5H42V20H24v8h11.3c-.8 2.2-2.2 4.2-4.1 5.6l6.2 5.2C37 39.2 44 34 44 24c0-1.3-.1-2.4-.4-3.5z" />
  </svg>
);

interface Props {
  label?: string;
  onError: (message: string) => void;
}

/**
 * "Continue with Google". Asks the API for Google's sign-in address and sends
 * the browser there; Google then returns to the API, which sends the browser
 * back to /login to finish (see LoginPage).
 */
export const GoogleSignInButton: React.FC<Props> = ({ label = "Continue with Google", onError }) => {
  const [busy, setBusy] = useState(false);

  const start = async () => {
    setBusy(true);
    const nonce = newNonce();
    sessionStorage.setItem(GOOGLE_NONCE_KEY, nonce);
    try {
      const res = await api.get("/auth/google/url", { params: { nonce } });
      window.location.href = res.data.url;
    } catch (err: any) {
      sessionStorage.removeItem(GOOGLE_NONCE_KEY);
      onError(err?.response?.data?.error ?? "Could not reach Google sign-in. Please try again.");
      setBusy(false);
    }
  };

  return (
    <>
      <div
        role="separator"
        style={{
          display: "flex",
          alignItems: "center",
          gap: "0.75rem",
          margin: "1.25rem 0",
          color: "rgba(255, 255, 255, 0.6)",
          fontSize: "0.8rem",
        }}
      >
        <span style={{ flex: 1, height: 1, background: "rgba(255, 255, 255, 0.2)" }} />
        or
        <span style={{ flex: 1, height: 1, background: "rgba(255, 255, 255, 0.2)" }} />
      </div>
      <button
        type="button"
        onClick={start}
        disabled={busy}
        style={{
          width: "100%",
          padding: "0.8rem",
          borderRadius: "10px",
          border: "1px solid #dadce0",
          background: "#ffffff",
          color: "#1f1f1f",
          fontSize: "0.95rem",
          fontWeight: 600,
          display: "flex",
          alignItems: "center",
          justifyContent: "center",
          gap: "0.6rem",
          cursor: busy ? "not-allowed" : "pointer",
          opacity: busy ? 0.7 : 1,
        }}
      >
        <GoogleMark />
        {busy ? "Opening Google..." : label}
      </button>
    </>
  );
};
