import { describe, it, expect, vi, beforeEach } from "vitest";
import { render, screen, fireEvent, waitFor } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";

vi.mock("../../api/client", () => ({ api: { post: vi.fn(), get: vi.fn() } }));

import { api } from "../../api/client";
import { LoginPage } from "../LoginPage";
import { GOOGLE_NONCE_KEY } from "../../components/GoogleSignInButton";

function renderLogin(url = "/login") {
  window.history.pushState({}, "", url);
  return render(
    <MemoryRouter initialEntries={["/login"]}>
      <LoginPage />
    </MemoryRouter>
  );
}

const user = { fullName: "Dineo", email: "student@example.com" };

beforeEach(() => {
  vi.clearAllMocks();
  localStorage.clear();
  sessionStorage.clear();
});

describe("Continue with Google", () => {
  it("asks the API for Google's address with a nonce it keeps for the return trip", async () => {
    vi.mocked(api.get).mockReturnValueOnce(new Promise(() => {}) as never);
    renderLogin();

    fireEvent.click(screen.getByRole("button", { name: /Continue with Google/ }));

    const nonce = sessionStorage.getItem(GOOGLE_NONCE_KEY);
    expect(nonce).toMatch(/^[0-9a-f]{48}$/);
    expect(api.get).toHaveBeenCalledWith("/auth/google/url", { params: { nonce } });
  });

  it("explains when the server has no Google sign-in set up", async () => {
    vi.mocked(api.get).mockRejectedValueOnce({ response: { data: { error: "Google sign-in has not been set up" } } });
    renderLogin();

    fireEvent.click(screen.getByRole("button", { name: /Continue with Google/ }));

    expect(await screen.findByText("Google sign-in has not been set up")).toBeInTheDocument();
    expect(sessionStorage.getItem(GOOGLE_NONCE_KEY)).toBeNull();
  });

  it("finishes the sign-in on return and clears the token from the address bar", async () => {
    sessionStorage.setItem(GOOGLE_NONCE_KEY, "browser-nonce-1234567890");
    vi.mocked(api.post).mockResolvedValueOnce({ data: { token: "jwt-google", user } } as never);

    renderLogin("/login#google=handoff-token");

    await waitFor(() => expect(localStorage.getItem("token")).toBe("jwt-google"));
    expect(api.post).toHaveBeenCalledWith("/auth/google/complete", {
      token: "handoff-token",
      nonce: "browser-nonce-1234567890",
    });
    expect(localStorage.getItem("logbook-name")).toBe("Dineo");
    expect(window.location.hash).toBe("");
    expect(sessionStorage.getItem(GOOGLE_NONCE_KEY)).toBeNull();
  });

  it("asks for the 2FA code when the account has 2FA on", async () => {
    sessionStorage.setItem(GOOGLE_NONCE_KEY, "browser-nonce-1234567890");
    vi.mocked(api.post).mockResolvedValueOnce({ data: { requiresTwoFactor: true, twoFactorToken: "pending" } } as never);

    renderLogin("/login#google=handoff-token");

    expect(await screen.findByPlaceholderText("000000")).toBeInTheDocument();
    expect(localStorage.getItem("token")).toBeNull();
  });

  it("refuses to finish a sign-in started in another browser", async () => {
    renderLogin("/login#google=handoff-token");

    expect(await screen.findByText(/started in another tab or browser/)).toBeInTheDocument();
    expect(api.post).not.toHaveBeenCalled();
  });

  it.each([
    ["denied", /cancelled/],
    ["conflict", /different Google account/],
    ["something-else", /didn't work/],
  ])("shows a plain message for googleError=%s", async (code, message) => {
    renderLogin(`/login#googleError=${code}`);
    expect(await screen.findByText(message)).toBeInTheDocument();
  });
});
