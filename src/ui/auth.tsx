import { Select } from "./select.tsx";
import { useEffect, useState, type FormEvent } from "react";
import { Link, useLocation, useNavigate } from "react-router";
import { LOCATIONS, photo } from "../data.js";
import type { Role } from "../domain/model.ts";
import { Avatar, Button, Check, Field, Note } from "./primitives.tsx";
import { useUI } from "./state.tsx";

const submitLabels = {
  login: { ready: "Log in", busy: "Logging in…" },
  register: { ready: "Create account", busy: "Creating account…" },
  forgot: { ready: "Continue", busy: "Sending…" },
};

export function Brand({ light = false, to = "/market" }: { light?: boolean; to?: string }) {
  return (
    <Link className={"logo" + (light ? " inv" : "")} to={to} aria-label="FreshSave home">
      <i>
        <svg className="ico" viewBox="0 0 24 24" aria-hidden="true">
          <path d="M4 19c0-8 5-13 16-15-1 11-6 16-13 16H4zM5 19l10-10" />
        </svg>
      </i>
      <span>
        Fresh<b>Save</b>
      </span>
    </Link>
  );
}

export function Auth({ page }: { page: "login" | "register" | "forgot" }) {
  const { run, mode, data } = useUI();
  const navigate = useNavigate(),
    location = useLocation();
  const [role, setRole] = useState<Role>("individual"),
    [error, setError] = useState(""),
    [sent, setSent] = useState(false);
  const [emailError, setEmailError] = useState("");
  const [confirmationError, setConfirmationError] = useState("");
  const [busy, setBusy] = useState(false);
  const demoRecovery = page === "forgot" && mode === "demo";
  const retailerApplication = page === "register" && mode === "supabase" && role === "retailer";
  const next = location.state?.next;
  const returnTo = page === "login" && typeof next === "string" &&
    /^\/(?:notifications|inventory(?:\?item=[\w-]+)?|(?:batch|reservation)\/[\w-]+)$/.test(next)
    ? next : undefined;
  const linkStatus = page === "login" ? new URLSearchParams(location.search).get("link") : null;
  const linkError =
    linkStatus === "invalid"
      ? "This email link has expired or was opened in a different browser. Try logging in or request a new reset link."
      : linkStatus === "profile"
        ? "Your email was confirmed. Log in to finish setting up your profile."
        : "";
  useEffect(() => {
    if (!data.session || busy) return;
    const destination = returnTo ||
      (page === "register" || data.session.user.role === "retailer" ? "/dashboard" : "/market");
    navigate(destination, { replace: true });
  }, [data.session?.user.id, busy, navigate, page, returnTo]);
  useEffect(() => {
    setError("");
    setEmailError("");
    setConfirmationError("");
    setSent(false);
  }, [location.pathname]);

  async function signIn(email: string, password: string, keep: boolean) {
    setBusy(true);
    setError("");
    const result = await run("login", { email, password, keep });
    if (result.ok)
      navigate(returnTo || (result.value.user.role === "retailer" ? "/dashboard" : "/market"), { replace: true });
    else setError(result.error.message);
    setBusy(false);
  }
  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const fields = new FormData(event.currentTarget),
      get = (name: string) => String(fields.get(name) || "");
    const email = get("email").trim();
    if (!/^\S+@\S+\.\S+$/.test(email)) {
      setError("");
      setEmailError(email ? "Enter a valid email address." : "Enter your email address.");
      event.currentTarget.querySelector<HTMLInputElement>("#a-email")?.focus();
      return;
    }
    if (page === "login") {
      await signIn(email, get("pw"), fields.has("keep"));
      return;
    }
    if (page === "forgot") {
      setBusy(true);
      setError("");
      const result = await run("resetPassword", { email });
      if (result.ok) setSent(true);
      else setError(result.error.message);
      setBusy(false);
      return;
    }
    if (mode === "demo" && !fields.has("consent")) {
      setError("Please confirm to continue.");
      return;
    }
    const password = get("pw");
    const confirmation = get("confirm-pw");
    if (password !== confirmation) {
      setError("");
      setConfirmationError(confirmation ? "Passwords don’t match." : "Enter the same password again.");
      event.currentTarget.querySelector<HTMLInputElement>("#a-confirm-pw")?.focus();
      return;
    }
    setBusy(true);
    setError("");
    const result = await run("register", {
      email,
      name: get("name"),
      password,
      role,
      loc: get("loc"),
      store: get("store"),
      address: get("address"),
    });
    if (result.ok) {
      if (result.value) navigate("/dashboard", { replace: true });
      else setSent(true);
    } else setError(result.error.message);
    setBusy(false);
  }
  const field = (name: string, label: string, type = "text") => (
    <Field id={"a-" + name} label={label}>
      <input id={"a-" + name} name={name} type={type} />
    </Field>
  );
  return (
    <div className="auth">
      <aside className="auth-brand">
        <div
          className="auth-brand-photo"
          aria-hidden="true"
          style={{ backgroundImage: `url('${photo("aisle", 0, 900)}')` }}
        />
        <Brand light to="/login" />
        <div>
          <h2>Know what’s in your kitchen. Find sealed surplus food nearby.</h2>
          <ul>
            <li>
              <span>
                <b>Track</b> – expiry dates and in-app reminders for food you own
              </span>
            </li>
            <li>
              <span>
                <b>Rescue</b> – reserve sealed surplus and pay the retailer at pickup
              </span>
            </li>
          </ul>
        </div>
        <small>FreshSave · Kuala Lumpur &amp; Selangor</small>
      </aside>
      <section className="auth-main">
        <div className="auth-card">
          {mode === "demo" && (
            <div className="protonote">
              <span>
                Sample sellers are fictional.{" "}
                <Link className="link" to="/about">
                  About FreshSave
                </Link>
              </span>
            </div>
          )}
          <h1>
            {page === "login"
              ? "Log in"
              : page === "register"
                ? retailerApplication ? "Apply as a retailer" : "Create your account"
                : "Reset password"}
          </h1>
          {page === "login" && mode === "demo" && (
            <div className="demo" id="demo-accounts">
              <h2>Try a demo account</h2>
              {[
                ["aisyah@freshsave.my", "Aisyah Rahman", "Continue as demo buyer"],
                ["pakdin@freshsave.my", "Kedai Runcit Pak Din", "Continue as demo retailer"],
              ].map(([email, name, label]) => (
                <Button
                  className="demo-acc"
                  key={email}
                  act="demo"
                  data-e={email}
                  disabled={busy}
                  onClick={() => {
                    void signIn(email, "demo1234", true);
                  }}
                >
                  <Avatar name={name} />
                  <span>
                    <b>{label}</b>
                    <small>{name}</small>
                  </span>
                </Button>
              ))}
              <p className="mute sm">
                Demo password: demo1234. Accounts exist only in this browser.
              </p>
            </div>
          )}
          {demoRecovery && (
            <Note danger>Demo only. No email is sent and passwords can’t be recovered.</Note>
          )}
          {demoRecovery ? null : sent ? (
            <div role="status">
              <Note>
                {page === "register"
                  ? role === "retailer"
                    ? "Check your email to confirm your account and submit your retailer application. Open the link in this browser."
                    : "Check your email to confirm your account. Open the link in this browser."
                  : "If this account exists, check your email for reset instructions."}
              </Note>
            </div>
          ) : (
            <form id={"f-" + page} noValidate onSubmit={submit}>
              {page === "register" && (
                <>
                  <div className="roles" role="radiogroup" aria-label="Account role">
                    {(["individual", "retailer"] as const).map((value) => (
                      <Button
                        key={value}
                        act="role"
                        data-r={value}
                        className={"role" + (value === role ? " on" : "")}
                        role="radio"
                        aria-checked={value === role}
                        onClick={() => setRole(value)}
                      >
                        <b>{value === "individual" ? "Personal" : "Retailer"}</b>
                        <small>
                          {value === "individual"
                            ? "Buy and sell food. Track food at home."
                            : "Apply for shop and stock management tools."}
                        </small>
                      </Button>
                    ))}
                  </div>
                  {field("name", role === "retailer" ? "Contact person name" : "Full name")}
                  {role === "retailer" && field("store", "Store name")}
                </>
              )}
              <Field id="a-email" label="Email" error={emailError}>
                <input id="a-email" name="email" type="email" autoComplete="email" autoCapitalize="none" onChange={() => setEmailError("")} />
              </Field>
              {page !== "forgot" && (
                <Field id="a-pw" label="Password">
                  <input id="a-pw" name="pw" type="password" autoComplete={page === "register" ? "new-password" : "current-password"} onChange={() => setConfirmationError("")} />
                </Field>
              )}
              {page === "register" && (
                <Field id="a-confirm-pw" label="Confirm password" error={confirmationError}>
                  <input id="a-confirm-pw" name="confirm-pw" type="password" autoComplete="new-password" required onChange={() => setConfirmationError("")} />
                </Field>
              )}
              {page === "login" && (
                <div className="auth-row">
                  <Check name="keep" defaultChecked>
                    Keep me logged in
                  </Check>
                  <Link className="link sm" to="/forgot">
                    Forgot password?
                  </Link>
                </div>
              )}
              {page === "register" && (
                <>
                  {mode === "demo" && (
                    <p className="hint">
                      Use a throwaway password. Demo passwords are stored in plain text.
                    </p>
                  )}
                  <Field
                    id="a-loc"
                    label={role === "retailer" ? "Store neighbourhood" : "Preferred location"}
                  >
                    <Select name="loc" id="a-loc">
                      {LOCATIONS.map((area) => (
                        <option key={area.id} value={area.id}>
                          {area.name}
                        </option>
                      ))}
                    </Select>
                  </Field>
                  {role === "retailer" && (
                    <>
                      {field("address", "Registered store / pickup address")}
                      {mode === "demo" ? (
                        <Note danger>Anyone can register as a retailer here. Sellers are unverified in this prototype.</Note>
                      ) : (
                        <Note>FreshSave reviews your store application before enabling retailer tools.</Note>
                      )}
                    </>
                  )}
                  {mode === "demo" && (
                    <Check id="a-consent" name="consent">
                      I understand this is a local test environment and I’ll use test data.
                    </Check>
                  )}
                </>
              )}
              {(error || linkError) && (
                <div id="loginerr" className="formerr" role="alert">
                  {error || linkError}
                </div>
              )}
              <div className="form-actions">
                <Button pending={busy} type="submit" className="btn block">
                  {retailerApplication
                    ? busy ? "Submitting…" : "Create account & apply"
                    : submitLabels[page][busy ? "busy" : "ready"]}
                </Button>
              </div>
            </form>
          )}
          <p className="auth-alt">
            {page === "login" ? (
              <>
                New to FreshSave?{" "}
                <Link className="link" to="/register">
                  Create an account
                </Link>
              </>
            ) : (
              <Link className="link" to="/login">
                {demoRecovery ? "Back to demo accounts" : "Back to log in"}
              </Link>
            )}
          </p>
        </div>
      </section>
    </div>
  );
}
