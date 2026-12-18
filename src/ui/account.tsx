import {tr,language,selectLanguage,type Language} from "../locale.ts";
import { Select } from "./select.tsx";
import { useEffect, useRef, useState } from "react";
import { Link, useNavigate, useSearchParams } from "react-router";
import { CATEGORIES, ELIGIBILITY, LOCATIONS, photo } from "../data.js";
import { type Preferences } from "../domain/model.ts";
import { handoverMetrics } from "../domain/activity.ts";
import { needsToday } from "../domain/selectors.ts";
import { DAY, daysUntil, STORE_ZONE } from "../domain/time.ts";
import {
  Badge,
  Button,
  Confirm,
  DateBadge,
  Disclosure,
  Empty,
  Field,
  formatDeadline,
  Heading,
  Note,
  notificationCopy,
  PageNavigation,
  Picture,
  units,
} from "./primitives.tsx";
import { useUI } from "./state.tsx";
import { PushAlerts } from "./push-alerts.tsx";
import {
  alertsEnabled,
  deviceAlertChange,
  deviceAlertStatus,
  setDeviceAlerts,
  showDeviceReminders,
} from "../services/reminders.ts";

function DeviceAlerts() {
  const { data, mode } = useUI();
  const account = `${mode}.${data.session?.user.id}`;
  const [status, setStatus] = useState(() => deviceAlertStatus(account));
  const [busy, setBusy] = useState(false);
  const [permissionMessage, setPermissionMessage] = useState("");
  useEffect(() => {
    const refresh = () => setStatus(deviceAlertStatus(account));
    window.addEventListener(deviceAlertChange, refresh);
    window.addEventListener("focus", refresh);
    document.addEventListener("visibilitychange", refresh);
    return () => {
      window.removeEventListener(deviceAlertChange, refresh);
      window.removeEventListener("focus", refresh);
      document.removeEventListener("visibilitychange", refresh);
    };
  }, [account]);
  const states = {
    off: [tr("Off"), tr("Turn on browser alerts for date and stock reminders.")],
    on: [tr("On"), tr("Browser alerts are on while FreshSave is open.")],
    blocked: [
      tr("Blocked"),
      tr("Allow notifications in your browser’s site settings to turn on device alerts."),
    ],
    unsupported: [tr("Unavailable"), tr("This browser doesn’t support device alerts.")],
    "delivery-unavailable": [
      tr("Cannot deliver"),
      tr("This browser allowed notifications but couldn’t show an alert. You can turn off device alerts and try again."),
    ],
  } as const;
  const [statusLabel, description] = states[status];
  return (
    <div className="device-alerts">
      <label className="toggle">
        <span>
          <b>{tr("Device alerts")}</b>
        </span>
        <input
          type="checkbox"
          role="switch"
          aria-describedby="device-alert-status"
          data-pref="device"
          checked={status === "on" || status === "delivery-unavailable"}
          disabled={busy || status === "blocked" || status === "unsupported"}
          onChange={async (event) => {
            const checked = event.target.checked;
            setPermissionMessage("");
            setBusy(true);
            const saved = await setDeviceAlerts(account, checked);
            if (saved && checked && alertsEnabled(account))
              showDeviceReminders(account, data.notifs);
            const next = deviceAlertStatus(account);
            setStatus(next);
            setBusy(false);
            if (!saved && next !== "blocked")
              setPermissionMessage(
                tr("The setting didn’t change. Try again or check your browser permissions."),
              );
          }}
        />
        <i />
      </label>
      <div className="device-alert-status" id="device-alert-status" role="status">
        <b
          className={
            status === "blocked" || status === "delivery-unavailable"
              ? "device-alert-attention"
              : undefined
          }
        >
          {busy ? tr("Checking permission…") : statusLabel}
        </b>
        <span>{permissionMessage || description}</span>
        {(status === "blocked" ||
          status === "unsupported" ||
          status === "delivery-unavailable") && <span>{tr("In-app reminders are still available.")}</span>}
      </div>
    </div>
  );
}

export function Dashboard() {
  const { data, run } = useUI(),
    session = data.session!;
  const { user } = session;
  const actions = needsToday(data);
  const track = data.inventory
    .filter((item) => item.status === "active" && daysUntil(item.expiry, Date.now()) >= 0 && daysUntil(item.expiry, Date.now()) <= 7)
    .sort((a, b) => a.expiry.localeCompare(b.expiry))
    .slice(0, 5);
  const steps = [
    [tr("Add food"), "/scan", data.inventory.length > 0],
    [tr("Choose your area"), "/market", !!data.area],
    [tr("Browse food nearby"), "/market", data.reservations.length > 0],
  ] as const;
  const taskLabels: Record<string, string> = {
    "/reservations?view=seller&tab=pending": tr("Review requests"),
    "/reservations?view=seller&tab=confirmed": tr("View pickups"),
    "/listings?tab=ended": tr("Review ended listings"),
    "/listings?tab=awaiting": tr("Confirm and publish"),
    "/inventory?st=expired": tr("Review past dates"),
    "/inventory?st=d3": tr("See food to use soon"),
    "/reservations?tab=pending": tr("View pending requests"),
  };
  const queue = (items: typeof actions) => (
    <ul className="acts">
      {items.map((item) => (
        <li className={item.tone} key={item.title}>
          <span className="ai" aria-hidden="true" />
          <div>
            <b>{tr(item.title)}</b>
            <small>{tr(item.detail)}</small>
          </div>
          <Link className="link today-task" to={item.to}>
            {item.to.startsWith("/reservation/")
              ? tr("View pickup")
              : taskLabels[item.to] || tr("View details")}
          </Link>
        </li>
      ))}
    </ul>
  );
  const onboarding = user.onboard && (
    <section className="panel onboard">
      <div className="panel-h">
        <h3>{tr("Welcome to FreshSave")}</h3>
        <Button
          className="link sm"
          act="onboardoff"
          onClick={() => run("hideOnboarding", undefined)}
        >{tr("Hide")}</Button>
      </div>
      <p className="mute">{tr("Track expiry dates and rescue sealed surplus.")} {steps.filter(([, , done]) => done).length}/3 {tr("steps done.")}
      </p>
      <ol className="ob">
        {steps.map(([label, to, done]) => (
          <li className={done ? "done" : ""} key={label}>
            <span className="obn">{done ? "✓" : ""}</span>
            <b>{label}</b>
            {!done && (
              <Link className="btn sm sec" to={to}>{tr("Open")}</Link>
            )}
          </li>
        ))}
      </ol>
    </section>
  );
  return (
    <>
      <div className="dash-hello slim">
        <div>
          <h1>{tr("Hello,")} {user.name.split(" ")[0]}</h1>
          <p className="mute">
            {new Date().toLocaleDateString(language==="ms"?"ms-MY":"en-MY", {
              timeZone: STORE_ZONE,
              weekday: "long",
              day: "numeric",
              month: "long",
            })}
          </p>
        </div>
        <Link className="btn sec" to="/sell">{tr("Sell food")}</Link>
      </div>
      {!actions.length && onboarding}
      <section className="panel today-queue">
        <div className="panel-h">
          <h3>{tr("Needs you today")}</h3>
        </div>
        {actions.length ? (
          <>
            {queue(actions.slice(0, 3))}
            {actions.length > 3 && (
              <details className="acts-more">
                <summary>{tr("Show")} {actions.length - 3} {tr("more")}</summary>
                {queue(actions.slice(3))}
              </details>
            )}
          </>
        ) : (
          <div className="allclear">
            <div>
              <b>{tr("You’re all caught up.")}</b>
            </div>
          </div>
        )}
      </section>
      {!!actions.length && onboarding}
      {!!track.length && (
        <section className="panel today-secondary">
          <div className="panel-h">
            <h3>{tr("Use soon")}</h3>
            <Link className="link sm" to="/inventory?st=d7">{tr("View all")}</Link>
          </div>
          <ul className="plist">
            {track.map((item) => (
              <li key={item.id}>
                <Link to={"/inventory?item=" + item.id}>
                  <Picture src={item.photo || photo(item.kind, 0, 200)} />
                  <span>
                    <b>{item.name}</b>
                    <small>{units(item.qty)}</small>
                  </span>
                  <DateBadge expiry={item.expiry} type={item.expiryType} />
                </Link>
              </li>
            ))}
          </ul>
        </section>
      )}
    </>
  );
}

export function Notifications() {
  const { data, run, notify, mode } = useUI(),
    navigate = useNavigate();
  const [params, setParams] = useSearchParams();
  const [tab, setTab] = useState("all");
  const [updating, setUpdating] = useState(false);
  const tabs = useRef<HTMLDivElement>(null);
  const all = data.notifs;
  const unreadOnPage = all.filter((n) => n.unread).length;
  const { read, unread } = data.notificationCounts ?? {
    read: all.length - unreadOnPage,
    unread: unreadOnPage,
  };
  const urgent = needsToday(data).filter(
    (action) => action.tone === "hot" && /^\/reservations?(?:[?/]|$)/.test(action.to),
  );
  const filtered = all.filter(
    (n) =>
      tab === "all" ||
      (tab === "unread" && n.unread) ||
      (tab === "expiry" && ["expired", "expiry"].includes(n.type)) ||
      (tab === "stock" && n.type === "stock") ||
      (tab === "resv" && ["resv", "collect"].includes(n.type)),
  );
  async function updateNotices(clear: boolean, trigger: HTMLButtonElement) {
    setUpdating(true);
    const result = await (clear
      ? run("clearReadNotifications", undefined)
      : run("readNotification", {}));
    setUpdating(false);
    if (!result.ok) {
      notify(result.error.message);
      return;
    }
    if (document.activeElement === trigger || document.activeElement === document.body) {
      tabs.current?.querySelector<HTMLElement>(".tab.on")?.focus({ preventScroll: true });
    }
    if (clear) {
      if (params.has("offset")) {
        const first = new URLSearchParams(params);
        first.delete("offset");
        setParams(first, { replace: true });
      }
      notify(tr("Read notifications cleared"));
    }
  }
  return (
    <>
      <Heading
        title={tr("Notifications")}
        sub={unread + " " + tr("unread")}
        action={
          (read > 0 || unread > 0) && (
            <>
              {unread > 0 && (
                <Button
                  className="btn sec"
                  act="readall"
                  disabled={updating}
                  onClick={(event) => updateNotices(false, event.currentTarget)}
                >{tr("Mark all as read")}</Button>
              )}
              {read > 0 && (
                <Button
                  className="btn sec"
                  act="clearread"
                  disabled={updating}
                  onClick={(event) => updateNotices(true, event.currentTarget)}
                >{tr("Clear read notifications")}</Button>
              )}
            </>
          )
        }
      />
      {!!urgent.length && (
        <section className="box" aria-labelledby="notification-actions">
          <h2 id="notification-actions">{tr("Needs action")}</h2>
          <ul className="acts">
            {urgent.map((action) => (
              <li key={action.to}>
                <Link className="link" to={action.to}>
                  {tr(action.title)}
                </Link>
                <small>{tr(action.detail)}</small>
              </li>
            ))}
          </ul>
        </section>
      )}
      <p className="hintline">
        <span>{tr("Date reminders appear here when they’re due.")}{" "}
          {mode === "demo" ? (
            <>{tr("Supported browsers can also show device alerts while FreshSave is open.")}</>
          ) : (
            <>{tr("Manage push alerts in")} <Link to="/profile">{tr("Profile & settings")}</Link>.</>
          )}
        </span>
      </p>
      <div className="tabs" ref={tabs}>
        {[
          ["all", tr("All")],
          ["unread", tr("Unread")],
          ["expiry", tr("Date reminders")],
          ["stock", tr("Stock counts")],
          ["resv", tr("Reservations & handovers")],
        ]
          .filter(([id]) => id !== "stock")
          .map(([id, label]) => (
            <Button
              key={id}
              className={"tab" + (tab === id ? " on" : "")}
              aria-pressed={tab === id}
              act="ntab"
              data-t={id}
              onClick={() => setTab(id)}
            >
              {label}
            </Button>
          ))}
      </div>
      {filtered.length ? (
        <ul className="nlist">
          {filtered.map((n) => {
            const { title, detail } = notificationCopy(n);
            return (
              <li key={n.id} className={n.unread ? "unread" : ""}>
                <Button
                  className="pi"
                  act="notif"
                  data-id={n.id}
                  onClick={async () => {
                    if ((await run("readNotification", { id: n.id })).ok)
                      navigate(n.href.replace(/^#/, ""));
                  }}
                >
                  <span className="nt">
                    <b>{title}</b>
                    <small>{detail}</small>
                  </span>
                  <span className="nwhen">
                    <small>{formatDeadline(n.at)}</small>
                  </span>
                </Button>
              </li>
            );
          })}
        </ul>
      ) : (
        <Empty title={tr("Nothing in this view.")} />
      )}
      <PageNavigation />
    </>
  );
}

export function Activity() {
  const { data } = useUI();
  const { valid: eligible, simulated, disputed } = handoverMetrics(data.reservations);
  const sum = (type: "consumed" | "discarded") =>
    data.inventory
      .flatMap((item) => item.log)
      .filter((entry) => entry.type === type)
      .reduce((total, entry) => total + entry.n, 0);
  const tracked = data.inventory;
  const active = tracked.filter((item) => item.status === "active");
  const categories = CATEGORIES.map((category) => ({
    ...category,
    count: tracked.filter((item) => item.cat === category.id).length,
  }))
    .filter((category) => category.count > 0)
    .sort((a, b) => b.count - a.count);
  const now = Date.now();
  const weeks = Array.from({ length: 8 }, (_, index) => {
    const end = now - (7 - index) * 7 * DAY;
    const count = eligible.filter(
      (r) => r.collectedAt > end - 7 * DAY && r.collectedAt <= end,
    ).length;
    const label = new Date(end).toLocaleDateString(language==="ms"?"ms-MY":"en-MY", {
      day: "numeric",
      month: "short",
      timeZone: STORE_ZONE,
    });
    return { end, count, label };
  });
  const most = Math.max(1, ...weeks.map((week) => week.count));
  const values = [
    [tr("Items tracked"), tracked.length],
    [tr("Units marked used"), sum("consumed")],
    [tr("Units discarded"), sum("discarded")],
    [tr("Pickups recorded"), eligible.length],
  ];
  const distribution = [
    [tr("Past date"), -Infinity, -1],
    [tr("Today – tomorrow"), 0, 1],
    [tr("2 – 3 days"), 2, 3],
    [tr("4 – 7 days"), 4, 7],
    [tr("8+ days"), 8, Infinity],
  ] as const;
  return (
    <>
      <Heading
        title={tr("My activity")}
        sub={tr("Counts of records kept in FreshSave. This is not an estimate of food waste avoided.")}
      />
      <div className="stats five">
        {values.map(([title, value]) => (
          <div className="stat" key={title}>
            <small>{title}</small>
            <b>{value}</b>
          </div>
        ))}
      </div>
      <div className="dash-grid">
        <section className="panel">
          <div className="panel-h">
            <h3>{tr("Food by date")}</h3>
          </div>
          <ul className="hbars">
            {distribution.map(([label, min, max]) => {
              const count = active.filter((item) => {
                const days = daysUntil(item.expiry, now);
                return days >= min && days <= max;
              }).length;
              return (
                <li key={label}>
                  <span>{label}</span>
                  <div>
                    <i
                      className="g"
                      style={{ width: (100 * count) / Math.max(active.length, 1) + "%" }}
                    />
                  </div>
                  <b>{count}</b>
                </li>
              );
            })}
          </ul>
        </section>
        <section className="panel">
          <div className="panel-h">
            <h3>{tr("Categories")}</h3>
          </div>
          {categories.length ? (
            <ul className="hbars">
              {categories.map((category) => (
                <li key={category.id}>
                  <span>{tr(category.label)}</span>
                  <div>
                    <i
                      className="g2"
                      style={{ width: (100 * category.count) / categories[0].count + "%" }}
                    />
                  </div>
                  <b>{category.count}</b>
                </li>
              ))}
            </ul>
          ) : (
            <div className="pempty">{tr("No tracked records yet.")}</div>
          )}
        </section>
        <section className="panel wide">
          <div className="panel-h">
            <h3>{tr("Code-checked handovers per week")}</h3>
            <small className="mute">{tr("Last 8 weeks")}</small>
          </div>
          {eligible.length ? (
            <div className="cols-chart">
              {weeks.map((week) => (
                <div
                  className="cc"
                  key={week.end}
                  aria-label={`${week.label}: ${week.count} ${tr("handovers")}`}
                >
                  <span className="cv">{week.count || ""}</span>
                  <i style={{ height: (100 * week.count) / most + "%" }} />
                  <small>{week.label}</small>
                </div>
              ))}
            </div>
          ) : (
            <div className="pempty">{tr("No code-checked handovers recorded yet.")}</div>
          )}
        </section>
      </div>
      <p className="hintline">{tr("Sample records, simulated handovers and disputed records are excluded.")} <b>{tr("Not measured:")}</b>{" "}
        {tr("waste avoided, CO₂, money saved or outcomes FreshSave cannot observe.")}
      </p>
      <Disclosure title={tr("How handovers are counted")} className="flat">
        <p>
          {language === "ms"
            ? `${simulated} serahan simulasi dan ${disputed} rekod yang dipertikaikan dikecualikan.`
            : `${simulated} simulated handover${simulated === 1 ? "" : "s"} and ${disputed} disputed record${disputed === 1 ? "" : "s"} excluded.`}
        </p>
      </Disclosure>
    </>
  );
}

const preferenceLabels: [Exclude<keyof Preferences,"language">, string][] = [
  ["d7", "7-day date reminder"],
  ["d3", "3-day date reminder"],
  ["d1", "1-day date reminder"],
  ["expired", tr("Past-date alert")],
  ["stock", tr("Shelf-count prompts")],
  ["resv", tr("Reservations & handovers")],
];

export function ProfilePage() {
  const { data, run, notify, dialog, mode, push } = useUI(),
    navigate = useNavigate(),
    session = data.session!;
  const { user } = session;
  const [error, setError] = useState(""),
    [passError, setPassError] = useState("");
  const [busy, setBusy] = useState(false);
  const field = (id: string, name: string, label: string, value = "", type = "text") => (
    <Field id={id} label={label}>
      <input id={id} name={name} type={type} defaultValue={value} />
    </Field>
  );
  return (
    <>
      <Heading title={tr("Profile & settings")} />
      <div className="settings">
        <form
          className="form settings-profile"
          id="f-pf"
          key={user.id}
          onSubmit={async (event) => {
            event.preventDefault();
            const values = new FormData(event.currentTarget),
              get = (key: string) => String(values.get(key) || "");
            setBusy(true);
            const result = await run("profile", {
              name: get("name"),
              email: get("email"),
              loc: get("loc"),
              store: get("store"),
              address: get("address"),
            });
            setBusy(false);
            if (result.ok) {
              setError("");
              notify(tr("Profile saved"));
            } else setError(result.error.message);
          }}
        >
          <h2>{tr("Profile")}</h2>
          <Field id="language" label={tr("Language")}>
            <Select id="language" value={language} onChange={async e=>{
              const next=e.target.value as Language;
              const result=await run("preferences",{language:next});
              if(result.ok)selectLanguage(next);else notify(result.error.message)
            }}><option value="en">English</option><option value="ms">Bahasa Melayu</option></Select>
          </Field>
          <div className="cols">
            {field("pf-name", "name", tr("Full name"), user.name)}
            {field("pf-email", "email", tr("Email"), user.email, "email")}
          </div>
          <Field id="pf-loc" label={tr("Preferred area")}>
            <Select defaultValue={user.loc} id="pf-loc" name="loc">
              {LOCATIONS.map((area) => (
                <option key={area.id} value={area.id}>
                  {area.name}
                </option>
              ))}
            </Select>
          </Field>
          {error && (
            <p role="alert" className="hot">
              {error}
            </p>
          )}
          <div className="wnav">
            <span />
            <Button type="submit" pending={busy}>{tr("Save changes")}</Button>
          </div>
        </form>
        <section className="form settings-notifications">
          <h2>{tr("Notifications")}</h2>
          {mode === "demo" ? (
            <>
              <p className="mute sm">{tr("No push, SMS or email is sent. Device alerts require browser permission.")}</p>
              <DeviceAlerts key={user.id} />
            </>
          ) : push ? (
            <PushAlerts key={user.id} settings={push} />
          ) : null}
          {preferenceLabels
            .filter(([key]) => key !== "stock")
            .map(([key, text]) => (
              <label className="toggle" key={key}>
                <span>
                  <b>{tr(text)}</b>
                </span>
                <input
                  type="checkbox"
                  data-pref={key}
                  checked={user.prefs[key]}
                  onChange={async (event) => {
                    const result = await run("preferences", { [key]: event.target.checked });
                    if (!result.ok) notify(result.error.message);
                  }}
                />
                <i />
              </label>
            ))}
        </section>
        <section className="form settings-account">
          <h2>{tr("Account")}</h2>
          {mode === "demo" && (
            <Note danger>{tr("Your demo password is stored as plain text in this browser. Use a test password only.")}</Note>
          )}
          <Disclosure title={tr("Change password")} forceOpen={!!passError} className="flat">
            <form
              id="f-pw"
              onSubmit={async (event) => {
                event.preventDefault();
                const form = event.currentTarget,
                  values = new FormData(form);
                const result = await run("changePassword", {
                  current: String(values.get("cur") || ""),
                  password: String(values.get("npw") || ""),
                });
                if (result.ok) {
                  setPassError("");
                  form.reset();
                  notify(tr("Password changed"));
                } else setPassError(result.error.message);
              }}
            >
              {field("pf-cur", "cur", tr("Current password"), "", "password")}
              {field("pf-npw", "npw", tr("New password"), "", "password")}
              {passError && (
                <p className="formerr" role="alert">
                  {passError}
                </p>
              )}
              <div className="form-actions">
                <Button className="btn sec" type="submit">{tr("Change password")}</Button>
              </div>
            </form>
          </Disclosure>
          <div className="wnav">
            <span />
            <Button
              className="btn danger"
              act="logout"
              onClick={async () => {
                if ((await run("logout", undefined)).ok) navigate("/login");
              }}
            >{tr("Log out")}</Button>
          </div>
          <p className="mute sm">
            <Link className="link" to="/about">{tr("Help & food rules")}</Link>
            {mode === "demo" && (
              <>
                {" "}
                ·{" "}
                <Button
                  className="link"
                  act="resetdemo"
                  onClick={() =>
                    dialog(
                      <Confirm
                        title={tr("Reset demo data?")}
                        action={tr("Reset")}
                        danger
                        submit={async () => {
                          const result = await run("resetDemo", undefined);
                          if (result.ok) navigate("/login");
                          return result;
                        }}
                      >{tr("This restores the original sample records in this browser and logs you out.")}</Confirm>,
                    )
                  }
                >{tr("Reset demo data")}</Button>
              </>
            )}
          </p>
        </section>
      </div>
    </>
  );
}

export function Recover() {
  const { run } = useUI(),
    navigate = useNavigate(),
    [error, setError] = useState("");
  const [saving, setSaving] = useState(false);
  return (
    <div className="wrap py-8">
      <Heading title={tr("Choose a new password")} />
      <form
        className="form max-w-lg"
        onSubmit={async (event) => {
          event.preventDefault();
          if (saving) return;
          const password = String(new FormData(event.currentTarget).get("password") || "");
          setSaving(true);
          setError("");
          const result = await run("changePassword", { current: "", password }).finally(() => setSaving(false));
          if (result.ok) navigate("/dashboard", { replace: true });
          else setError(result.error.message);
        }}
      >
        <Field id="reset-password" label={tr("New password")}>
          <input id="reset-password" name="password" type="password" autoComplete="new-password" />
        </Field>
        {error && (
          <p role="alert" className="formerr">
            {error}
          </p>
        )}
        <div className="form-actions">
          <Button type="submit" pending={saving}>{saving ? tr("Saving…") : tr("Save password")}</Button>
        </div>
      </form>
    </div>
  );
}

export function About() {
  const { mode } = useUI();
  return (
    <div className="about">
      <Heading
        title={tr("About FreshSave")}
        sub={tr("Track expiry dates and reserve sealed surplus for pickup.")}
      />
      <section className="box">
        <h2>{tr("What is real, local or simulated")}</h2>
        <table className="tbl plain">
          <thead>
            <tr>
              <th>{tr("Area")}</th>
              <th>{tr("Status")}</th>
              <th>{tr("Detail")}</th>
            </tr>
          </thead>
          <tbody>
            {[
              [
                tr("Accounts"),
                mode === "demo" ? tr("Local only") : tr("Shared accounts"),
                mode === "demo"
                  ? tr("Demo accounts and records are stored in this browser.")
                  : tr("Local test accounts share a database and can complete a reservation from separate browsers."),
              ],
              [
                tr("Barcode lookup"),
                tr("Catalogue"),
                tr("A sample catalogue plus products registered through FreshSave."),
              ],
              [tr("Distances"), tr("Approximate"), tr("Estimated between sample neighbourhoods.")],
              [
                tr("Reminders"),
                tr("In-app + device"),
                mode === "demo"
                  ? tr("Optional browser alerts work while FreshSave is open.")
                  : tr("Opt in to push alerts on a supported device."),
              ],
              [
                tr("Pickup"),
                tr("Code-checked"),
                tr("Pay the seller in person at pickup. The seller records handover using your pickup code."),
              ],
              [
                tr("Activity"),
                tr("Recorded counts"),
                tr("Synthetic, simulated and disputed handovers are excluded."),
              ],
            ].map(([feature, label, text]) => (
              <tr key={feature}>
                <th scope="row">{feature}</th>
                <td>
                  <Badge>{label}</Badge>
                </td>
                <td>{text}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </section>
      <section className="box">
        <h2>{tr("Pilot food rules")}</h2>
        <p>{tr("Only sealed, packaged food stored at room temperature can be offered on Rescue.")}</p>
        <p>{tr("Sellers declare their own food information. FreshSave does not inspect, test or certify food.")}</p>
        <div className="two">
          <div>
            <h3>{tr("Accepted")}</h3>
            <ul className="tips">
              {ELIGIBILITY.filter((item) => item.ok).map((item) => (
                <li key={item.id}>{tr(item.label)}</li>
              ))}
            </ul>
          </div>
          <div>
            <h3>{tr("Not accepted")}</h3>
            <ul className="tips">
              {ELIGIBILITY.filter((item) => !item.ok).map((item) => (
                <li key={item.id}>{tr(item.label)}</li>
              ))}
            </ul>
          </div>
        </div>
      </section>
      <section className="box">
        <h2>{tr("How a reservation works")}</h2>
        <ol className="plainlist">
          <li>{tr("Request the units. The agreed details are recorded.")}</li>
          <li>{tr("The seller has up to two hours during pickup hours to respond.")}</li>
          <li>{tr("Collect during shop hours within the agreed deadline.")}</li>
          <li>{tr("Show your pickup code and pay the seller in person.")}</li>
        </ol>
      </section>
    </div>
  );
}
