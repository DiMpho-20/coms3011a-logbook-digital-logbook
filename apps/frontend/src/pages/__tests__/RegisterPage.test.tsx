import { describe, it, expect, vi } from "vitest";
import { render, screen, fireEvent } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";

import { RegisterPage } from "../../pages/RegisterPage";
import { api } from "../../api/client";

// Mock the api client so registration calls don't hit the network
vi.mock("../../api/client", () => {
  const postFn = vi.fn().mockRejectedValue({
    response: { data: { error: "Network mocked" } },
  });
  return { api: { post: postFn, defaults: { headers: { common: {} } } } };
});

/**
 * React 19 controlled-input helper — calls the native value setter
 * so React's onChange picks up the change in jsdom.
 */
function setNativeValue(element: HTMLElement, value: string) {
  const setter = Object.getOwnPropertyDescriptor(
    HTMLInputElement.prototype,
    "value",
  )!.set!;
  setter.call(element, value);
  element.dispatchEvent(new Event("input", { bubbles: true }));
}

function renderRegister(url = "/register") {
  window.history.pushState({}, "", url);
  return render(
    <MemoryRouter initialEntries={[url]}>
      <RegisterPage />
    </MemoryRouter>,
  );
}

describe("RegisterPage — form presence", () => {
  it("renders full name, email, and password fields", () => {
    renderRegister();
    expect(screen.getByPlaceholderText("John Doe")).toBeInTheDocument();
    expect(screen.getByPlaceholderText("name@example.com")).toBeInTheDocument();
    expect(screen.getByPlaceholderText("••••••••")).toBeInTheDocument();
  });

  it("renders a Create Account submit button", () => {
    renderRegister();
    expect(
      screen.getByRole("button", { name: /register/i }),
    ).toBeInTheDocument();
  });

  it("renders a link to sign in for existing users", () => {
    renderRegister();
    expect(screen.getByRole("link", { name: /sign in/i })).toBeInTheDocument();
  });
});

describe("RegisterPage — client-side validation", () => {
  it("shows an error when full name is too short", async () => {
    renderRegister();

    setNativeValue(screen.getByPlaceholderText("John Doe"), "A");
    setNativeValue(screen.getByPlaceholderText("name@example.com"), "a@b.com");
    setNativeValue(screen.getByPlaceholderText("••••••••"), "Strong1Pass");
    fireEvent.click(screen.getByRole("button", { name: /register/i }));

    expect(
      await screen.findByText(/at least 2 characters/i),
    ).toBeInTheDocument();
  });

  it("shows an error when password is too short", async () => {
    renderRegister();

    setNativeValue(screen.getByPlaceholderText("John Doe"), "Test User");
    setNativeValue(screen.getByPlaceholderText("name@example.com"), "a@b.com");
    // "Ab1" has uppercase + number but is only 3 chars — triggers the .min(8) error
    setNativeValue(screen.getByPlaceholderText("••••••••"), "Ab1");
    fireEvent.click(screen.getByRole("button", { name: /register/i }));

    expect(
      await screen.findByText(/at least 8 characters/i),
    ).toBeInTheDocument();
  });

  it("shows an error when email is invalid", async () => {
    renderRegister();

    setNativeValue(screen.getByPlaceholderText("John Doe"), "Test User");
    // Leave email empty — passes HTML5 type="email" but fails Zod .email()
    setNativeValue(screen.getByPlaceholderText("••••••••"), "Strong1Pass");
    fireEvent.click(screen.getByRole("button", { name: /register/i }));

    expect(
      await screen.findByText(/please enter a valid email/i),
    ).toBeInTheDocument();
  });

  it("shows an error when password lacks an uppercase letter", async () => {
    renderRegister();

    setNativeValue(screen.getByPlaceholderText("John Doe"), "Test User");
    setNativeValue(screen.getByPlaceholderText("name@example.com"), "a@b.com");
    setNativeValue(screen.getByPlaceholderText("••••••••"), "lowercase1");
    fireEvent.click(screen.getByRole("button", { name: /register/i }));

    expect(
      await screen.findByText(/uppercase/i),
    ).toBeInTheDocument();
  });
});

describe("RegisterPage — after a successful sign-up", () => {
  function fillAndSubmit() {
    setNativeValue(screen.getByPlaceholderText("John Doe"), "Test User");
    setNativeValue(screen.getByPlaceholderText("name@example.com"), "new@example.com");
    setNativeValue(screen.getByPlaceholderText("••••••••"), "Strong1Pass");
    fireEvent.click(screen.getByRole("button", { name: /register/i }));
  }

  it("shows a check-your-email screen, with a spam hint, when verification is required", async () => {
    vi.mocked(api.post).mockResolvedValueOnce({
      data: {
        message: "Account registered!",
        verificationRequired: true,
        user: { id: "u1", fullName: "Test User", email: "new@example.com" },
      },
    });
    renderRegister();
    fillAndSubmit();

    expect(await screen.findByRole("heading", { name: /check your email/i })).toBeInTheDocument();
    expect(screen.getByText("new@example.com")).toBeInTheDocument();
    expect(screen.getByText(/spam/i)).toBeInTheDocument();
    expect(screen.getByRole("link", { name: /go to sign in/i })).toHaveAttribute("href", "/login");
    // The form is gone, so it can't be submitted twice by accident.
    expect(screen.queryByPlaceholderText("John Doe")).not.toBeInTheDocument();
  });

  it("keeps the form and shows the message when no verification is needed", async () => {
    vi.mocked(api.post).mockResolvedValueOnce({
      data: {
        message: "User registered successfully. Email auto-verified (dev mode).",
        verificationRequired: false,
        user: { id: "u2", fullName: "Test User", email: "new@example.com" },
      },
    });
    renderRegister();
    fillAndSubmit();

    expect(await screen.findByText(/auto-verified/i)).toBeInTheDocument();
    expect(screen.queryByRole("heading", { name: /check your email/i })).not.toBeInTheDocument();
  });
});
