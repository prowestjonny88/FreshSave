import {tr} from "../locale.ts";
import { Select } from "./select.tsx";
import { useEffect, useState, type FormEvent } from "react";
import { Link, useLocation, useNavigate } from "react-router";
import { LOCATIONS, photo } from "../data.js";
import { Avatar, Button, Check, Field, Note } from "./primitives.tsx";
import { useUI } from "./state.tsx";

const submitLabels = {
  login: { ready: tr("Log in"), busy: tr("Logging in…") },
  register: { ready: tr("Create account"), busy: tr("Creating account…") },
  forgot: { ready: tr("Continue"), busy: tr("Sending…") },
};

export function Brand({ light = false, to = "/market" }: { light?: boolean; to?: string }) {
  return (
    <Link className={"logo" + (light ? " inv" : "")} to={to} aria-label={tr("FreshSave home")}>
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

function PasswordInput({ id, name, autoComplete, required, onChange }: {
  id: string;
  name: string;
  autoComplete: string;
  required?: boolean;
  onChange: () => void;
}) {
  const [visible, setVisible] = useState(false);
  return (
    <div className="password-field">
      <input id={id} name={name} type={visible ? "text" : "password"} autoComplete={autoComplete} required={required} onChange={onChange} autoCapitalize="none" spellCheck={false} />
      <Button className="password-toggle" aria-label={tr(visible ? "Hide password" : "Show password")} aria-controls={id} aria-pressed={visible} onClick={() => setVisible(value => !value)}>
        <svg className="ico" viewBox="0 0 24 24" aria-hidden="true">
          <path d="M2 12s3.5-7 10-7 10 7 10 7-3.5 7-10 7S2 12 2 12Z" />
          <circle cx="12" cy="12" r="3" />
          {visible && <path d="M3 3l18 18" />}
        </svg>
      </Button>
    </div>
  );
}

export function Auth({ page }: { page: "login" | "register" | "forgot" }) {
  const { run, mode, data } = useUI();
  const navigate = useNavigate(),
    location = useLocation();
  const [error, setError] = useState(""),
    [sent, setSent] = useState(false);
  const [emailError, setEmailError] = useState("");
  const [confirmationError, setConfirmationError] = useState("");
  const [busy, setBusy] = useState(false);
  const demoRecovery = page === "forgot" && mode === "demo";
  const next = location.state?.next;
  const returnTo = page === "login" && typeof next === "string" &&
    /^\/(?:notifications|inventory(?:\?item=[\w-]+)?|(?:batch|reservation)\/[\w-]+)$/.test(next)
    ? next : undefined;
  const linkStatus = page === "login" ? new URLSearchParams(location.search).get("link") : null;
  const linkError =
    linkStatus === "invalid"
      ? tr("This email link has expired or was opened in a different browser. Try logging in or request a new reset link.")
      : linkStatus === "profile"
        ? tr("Your email was confirmed. Log in to finish setting up your profile.")
        : "";
  useEffect(() => {
    if (!data.session || busy) return;
    const destination = returnTo ||
      (page === "register" ? "/dashboard" : "/market");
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
      navigate(returnTo || "/market", { replace: true });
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
      setEmailError(email ? tr("Enter a valid email address.") : tr("Enter your email address."));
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
      setError(tr("Please confirm to continue."));
      return;
    }
    const password = get("pw");
    const confirmation = get("confirm-pw");
    if (password !== confirmation) {
      setError("");
      setConfirmationError(confirmation ? tr("Passwords don’t match.") : tr("Enter the same password again."));
      event.currentTarget.querySelector<HTMLInputElement>("#a-confirm-pw")?.focus();
      return;
    }
    setBusy(true);
    setError("");
    const result = await run("register", {
      email,
      name: get("name"),
      password,
      loc: get("loc"),
    });
    if (result.ok) {
      if (result.value) navigate("/dashboard", { replace: true });
      else setSent(true);
    } else setError(result.error.message);
    setBusy(false);
  }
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
          <h2>{tr("Know what’s in your kitchen. Find sealed surplus food nearby.")}</h2>
          <ul>
            <li>
              <span>
                <b>{tr("Track")}</b> – {tr("expiry dates and in-app reminders for food you own")}
              </span>
            </li>
            <li>
              <span>
                <b>{tr("Rescue")}</b> – {tr("reserve sealed surplus and pay the seller at pickup")}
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
              <span>{tr("Sample sellers are fictional.")}{" "}
                <Link className="link" to="/about">{tr("About FreshSave")}</Link>
              </span>
            </div>
          )}
          <h1>
            {page === "login"
              ? tr("Log in")
              : page === "register"
                ? tr("Create your account")
                : tr("Reset password")}
          </h1>
          {page === "login" && mode === "demo" && (
            <div className="demo" id="demo-accounts">
              <h2>{tr("Try a demo account")}</h2>
              {[
                ["aisyah@freshsave.my", "Aisyah Rahman", tr("Continue as Aisyah")],
                ["pakdin@freshsave.my", "Kedai Runcit Pak Din", tr("Continue as Pak Din")],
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
              <p className="mute sm">{tr("Demo password: demo1234. Accounts exist only in this browser.")}</p>
            </div>
          )}
          {demoRecovery && (
            <Note danger>{tr("Demo only. No email is sent and passwords can’t be recovered.")}</Note>
          )}
          {demoRecovery ? null : sent ? (
            <div role="status">
              <Note>
                {page === "register"
                  ? tr("Check your email to confirm your account.")
                  : tr("If this account exists, check your email for reset instructions.")}
              </Note>
            </div>
          ) : (
            <form id={"f-" + page} noValidate onSubmit={submit}>
              {page === "register" && (
                <Field id="a-name" label={tr("Full name")}>
                  <input id="a-name" name="name" autoComplete="name" />
                </Field>
              )}
              <Field id="a-email" label={tr("Email")} error={emailError}>
                <input id="a-email" name="email" type="email" autoComplete="email" autoCapitalize="none" onChange={() => setEmailError("")} />
              </Field>
              {page !== "forgot" && (
                <Field id="a-pw" label={tr("Password")}>
                  <PasswordInput key={page} id="a-pw" name="pw" autoComplete={page === "register" ? "new-password" : "current-password"} onChange={() => setConfirmationError("")} />
                </Field>
              )}
              {page === "register" && (
                <Field id="a-confirm-pw" label={tr("Confirm password")} error={confirmationError}>
                  <PasswordInput id="a-confirm-pw" name="confirm-pw" autoComplete="new-password" required onChange={() => setConfirmationError("")} />
                </Field>
              )}
              {page === "login" && (
                <div className="auth-row">
                  <Check name="keep" defaultChecked>{tr("Keep me logged in")}</Check>
                  <Link className="link sm" to="/forgot">{tr("Forgot password?")}</Link>
                </div>
              )}
              {page === "register" && (
                <>
                  {mode === "demo" && (
                    <p className="hint">{tr("Use a throwaway password. Demo passwords are stored in plain text.")}</p>
                  )}
                  <Field
                    id="a-loc"
                    label={tr("Preferred location")}
                  >
                    <Select name="loc" id="a-loc">
                      {LOCATIONS.map((area) => (
                        <option key={area.id} value={area.id}>
                          {area.name}
                        </option>
                      ))}
                    </Select>
                  </Field>
                  {mode === "demo" && (
                    <Check id="a-consent" name="consent">{tr("I understand this is a local test environment and I’ll use test data.")}</Check>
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
                  {submitLabels[page][busy ? "busy" : "ready"]}
                </Button>
              </div>
            </form>
          )}
          <p className="auth-alt">
            {page === "login" ? (
              <>{tr("New to FreshSave?")}{" "}
                <Link className="link" to="/register">{tr("Create an account")}</Link>
              </>
            ) : (
              <Link className="link" to="/login">
                {demoRecovery ? tr("Back to demo accounts") : tr("Back to log in")}
              </Link>
            )}
          </p>
        </div>
      </section>
    </div>
  );
}
