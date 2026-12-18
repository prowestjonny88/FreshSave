import { tr, language } from "../locale.ts";
import {
  cloneElement,
  isValidElement,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  type AriaAttributes,
  type ButtonHTMLAttributes,
  type ReactNode,
} from "react";
import { Link, useSearchParams } from "react-router";
import { CATEGORIES, photo, RESCUE_CATS, catLabel } from "../data.js";
import type { Listing, Notification, Store, UnitLedger } from "../domain/model.ts";
import type { DateType } from "../domain/time.ts";
import {
  bookingDeadline,
  DAY,
  STORE_ZONE,
  daysUntil,
  formatDeadline,
  storeTime,
} from "../domain/time.ts";
import type { Result } from "../services/contracts.ts";
import unavailableImage from "../image-unavailable.svg";
import { useUI } from "./state.tsx";
import { Select } from "./select.tsx";

export const rm = (value: number) => "RM" + value.toFixed(2);
export const dateWord = (type: DateType) => (type === "use-by" ? tr("Use by") : tr("Best before"));
export const formatDate = (value: string) =>
  value
    ? new Date(value + "T00:00:00Z").toLocaleDateString(language === "ms" ? "ms-MY" : "en-MY", {
        day: "numeric",
        month: "short",
        year: "numeric",
        timeZone: "UTC",
      })
    : "–";
export const formatTime = (value: string) =>
  new Date(storeTime("2000-01-01", value)).toLocaleTimeString(
    language === "ms" ? "ms-MY" : "en-MY",
    {
      hour: "numeric",
      minute: "2-digit",
      timeZone: STORE_ZONE,
    },
  );
export { formatDeadline } from "../domain/time.ts";
export const listingCutoff = (l: Listing) => storeTime(l.pickupUntil, l.pickTo);
export const units = (n: number) => `${n} unit${language === "ms" || n === 1 ? "" : "s"}`;
export function notificationCopy({ type, text, sub }: Notification) {
  if (type !== "expiry") return { title: tr(text), detail: tr(sub) };
  const matched = text.match(/^(.+) expires (?:today|tomorrow|in \d+ days)$/);
  if (!matched) return { title: tr(text), detail: tr(sub) };
  const packedDate = sub.match(/^Date on pack · (\d{4}-\d{2}-\d{2})$/);
  return {
    title: matched[1],
    detail: packedDate
      ? tr("Date on pack") + ": " + formatDate(packedDate[1])
      : tr(sub.replace(/^\d+-day in-app reminder(?: \([^)]*\))? · /, "")),
  };
}
export const initials = (name: string) =>
  name
    .trim()
    .split(/\s+/)
    .slice(0, 2)
    .map((word) => word[0])
    .join("")
    .toUpperCase();

export function Button({
  act,
  pending = false,
  className = "btn",
  children,
  onPointerDown,
  onPointerUp,
  onPointerCancel,
  onPointerLeave,
  ...props
}: ButtonHTMLAttributes<HTMLButtonElement> & { act?: string; pending?: boolean }) {
  return (
    <button
      className={className + (pending ? " is-pending" : "")}
      type="button"
      data-act={act}
      {...props}
      disabled={pending || props.disabled}
      aria-busy={pending || props["aria-busy"]}
      onPointerDown={(event) => {
        onPointerDown?.(event);
        if (
          !event.defaultPrevented &&
          event.isPrimary &&
          event.button === 0 &&
          !event.currentTarget.disabled
        )
          event.currentTarget.dataset.pressed = "true";
      }}
      onPointerUp={(event) => {
        delete event.currentTarget.dataset.pressed;
        onPointerUp?.(event);
      }}
      onPointerCancel={(event) => {
        delete event.currentTarget.dataset.pressed;
        onPointerCancel?.(event);
      }}
      onPointerLeave={(event) => {
        delete event.currentTarget.dataset.pressed;
        onPointerLeave?.(event);
      }}
    >
      {pending && <span className="button-spinner" aria-hidden="true" />}
      {children}
    </button>
  );
}
export function Heading({
  title,
  sub,
  action,
  group,
}: {
  title: string;
  sub?: string;
  action?: ReactNode;
  group?: string;
}) {
  return (
    <div className="pagehead flex flex-wrap items-end justify-between gap-3">
      <div>
        {group && <span className={"kicker k-" + group.toLowerCase()}>{group}</span>}
        <h1>{title}</h1>
        {sub && <p className="mute">{sub}</p>}
      </div>
      {action && <div className="ph-acts">{action}</div>}
    </div>
  );
}
export function Empty({
  title,
  text,
  children,
}: {
  title: string;
  text?: string;
  children?: ReactNode;
}) {
  return (
    <div className="empty">
      <h2>{title}</h2>
      {text && <p>{text}</p>}
      {children && <div className="acts">{children}</div>}
    </div>
  );
}
export function PageNavigation() {
  const { data } = useUI(),
    [params, setParams] = useSearchParams();
  const offset = Math.max(0, Number(params.get("offset")) || 0);
  if (!data.pageSize || (!offset && !data.more)) return null;
  const step = data.pageSize;
  function change(page: number) {
    const next = new URLSearchParams(params);
    if (page) next.set("offset", String(page));
    else next.delete("offset");
    setParams(next);
  }
  return (
    <div className="row-acts" aria-label={tr("Result pages")}>
      {offset > 0 && (
        <Button className="btn sec" onClick={() => change(Math.max(0, offset - step))}>
          {tr("Previous page")}
        </Button>
      )}
      {data.more && (
        <Button className="btn sec" onClick={() => change(offset + step)}>
          {tr("Next page")}
        </Button>
      )}
    </div>
  );
}
export function Note({ children, danger = false }: { children: ReactNode; danger?: boolean }) {
  return (
    <p className={"note" + (danger ? " warn" : "")}>
      <span>{children}</span>
    </p>
  );
}
export function Disclosure({
  title,
  children,
  className = "",
  forceOpen,
}: {
  title: ReactNode;
  children: ReactNode;
  className?: string;
  forceOpen?: boolean;
}) {
  const ref = useRef<HTMLDetailsElement>(null);
  useEffect(() => {
    if (forceOpen && ref.current) ref.current.open = true;
  }, [forceOpen]);
  return (
    <details className={"disc " + className} ref={ref}>
      <summary>{title}</summary>
      <div className="disc-b">{children}</div>
    </details>
  );
}
export function Menu({ children }: { children: ReactNode }) {
  const ref = useRef<HTMLDetailsElement>(null);
  useEffect(() => {
    function close() {
      if (ref.current) ref.current.open = false;
    }
    function outside(event: MouseEvent) {
      if (event.target instanceof Node && !ref.current?.contains(event.target)) close();
    }
    function escape(event: KeyboardEvent) {
      const menu = ref.current;
      if (event.key !== "Escape" || event.defaultPrevented || !menu?.open) return;
      const inside = menu.contains(document.activeElement);
      close();
      if (inside) menu.querySelector("summary")?.focus();
    }
    document.addEventListener("click", outside);
    document.addEventListener("keydown", escape);
    window.addEventListener("scroll", close, { passive: true });
    return () => {
      document.removeEventListener("click", outside);
      document.removeEventListener("keydown", escape);
      window.removeEventListener("scroll", close);
    };
  }, []);
  return (
    <details
      className="more"
      ref={ref}
      onToggle={(event) => {
        const element = event.currentTarget;
        if (!element.open) return;
        const anchor = element.querySelector("summary")?.getBoundingClientRect(),
          menu = element.querySelector<HTMLElement>(".more-m");
        if (!anchor || !menu) return;
        const { offsetWidth: w, offsetHeight: h } = menu;
        menu.style.left = Math.max(8, Math.min(window.innerWidth - w - 8, anchor.right - w)) + "px";
        menu.style.top =
          Math.max(
            8,
            anchor.bottom + h + 8 > window.innerHeight ? anchor.top - h - 6 : anchor.bottom + 6,
          ) + "px";
      }}
    >
      <summary className="ibtn icon" aria-label={tr("More actions")}>
        ⋯
      </summary>
      <div
        className="more-m"
        onClick={() => {
          const menu = ref.current;
          if (!menu) return;
          if (menu.contains(document.activeElement)) menu.querySelector("summary")?.focus();
          menu.open = false;
        }}
      >
        {children}
      </div>
    </details>
  );
}
export function Tabs({
  items,
  scrollActive = false,
}: {
  scrollActive?: boolean;
  items: {
    label: string;
    active: boolean;
    count?: number;
    to?: string;
    click?: () => void;
    id?: string;
  }[];
}) {
  const strip = useRef<HTMLDivElement>(null);
  const activeLabel = items.find((item) => item.active)?.label;
  useLayoutEffect(() => {
    const row = strip.current;
    const active = row?.querySelector(".tab.on");
    if (!scrollActive || !row || !active || row.scrollWidth <= row.clientWidth) return;
    const { left, right } = active.getBoundingClientRect();
    const rowLeft = row.getBoundingClientRect().left;
    const rowRight = rowLeft + row.clientWidth;
    if (left < rowLeft) row.scrollLeft += left - rowLeft;
    else if (right > rowRight) row.scrollLeft += right - rowRight;
  }, [activeLabel, scrollActive]);
  return (
    <div className="tabs" ref={strip}>
      {items.map((item) => {
        const cls = "tab" + (item.active ? " on" : "");
        const text = (
          <>
            {item.label}
            {item.count !== undefined && <i>{item.count}</i>}
          </>
        );
        return item.to ? (
          <Link
            to={item.to}
            key={item.label}
            className={cls}
            aria-current={item.active ? "page" : undefined}
          >
            {text}
          </Link>
        ) : (
          <Button
            key={item.label}
            className={cls}
            onClick={item.click}
            aria-pressed={item.active}
            data-t={item.id}
            act={item.id ? "bttab" : undefined}
          >
            {text}
          </Button>
        );
      })}
    </div>
  );
}
export function Field({
  id,
  label,
  error,
  children,
  hint,
}: {
  id: string;
  label: ReactNode;
  error?: string;
  children: ReactNode;
  hint?: string;
}) {
  const control =
    isValidElement<AriaAttributes & { id?: string }>(children) &&
    children.props.id === id &&
    (children.type === "input" || children.type === Select || children.type === "textarea");
  const hintId = id + "-hint",
    errorId = id + "-error";
  const content = control
    ? cloneElement(children, {
        "aria-invalid": error ? true : children.props["aria-invalid"],
        "aria-describedby":
          [children.props["aria-describedby"], hint && hintId, error && errorId]
            .filter(Boolean)
            .join(" ") || undefined,
      })
    : children;
  return (
    <div className={"fld" + (error ? " err" : "")} data-fk={id.split("-").slice(1).join("-")}>
      <label className="l" htmlFor={id}>
        {label}
      </label>
      {content}
      {hint && (
        <div id={hintId} className="hint">
          {hint}
        </div>
      )}
      {error && (
        <div id={errorId} className="e" role="alert">
          {error}
        </div>
      )}
    </div>
  );
}
export function useFormErrorFocus(error: string | object | undefined) {
  const form = useRef<HTMLFormElement>(null);
  useEffect(() => {
    if (!error) return;
    const frame = requestAnimationFrame(() => {
      const invalid = Array.from(
        form.current?.querySelectorAll<HTMLElement>('[aria-invalid="true"]:not([disabled])') || [],
      ).find((element) => element.offsetParent);
      const target = invalid || form.current?.querySelector<HTMLElement>("[data-form-error]");
      target?.focus({ preventScroll: true });
      target?.scrollIntoView({ block: "center", behavior: "instant" });
    });
    return () => cancelAnimationFrame(frame);
  }, [error]);
  return form;
}
export function Categories({
  rescue = false,
  placeholder = tr("Select a category"),
}: {
  rescue?: boolean;
  placeholder?: string;
}) {
  return (
    <>
      <option value="">{placeholder}</option>
      {CATEGORIES.filter((c) => c.id !== "all" && (!rescue || RESCUE_CATS.includes(c.id))).map(
        (c) => (
          <option value={c.id} key={c.id}>
            {tr(c.label)}
          </option>
        ),
      )}
    </>
  );
}
export function DateTypeFields({
  prefix,
  value,
  onChange,
  disabled,
  error,
}: {
  prefix: string;
  value: DateType | "";
  onChange: (value: DateType) => void;
  disabled?: boolean;
  error?: string;
}) {
  return (
    <div className="seg-radio" role="radiogroup" aria-label={tr("Date type on the pack")}>
      {(["best-before", "use-by"] as const).map((type) => (
        <label className={value === type ? "on" : ""} key={type}>
          <input
            name={prefix + "-et"}
            type="radio"
            data-b={prefix + ".expiryType"}
            value={type}
            checked={value === type}
            disabled={disabled}
            aria-invalid={error ? true : undefined}
            aria-describedby={error ? prefix + "-date-type-error" : undefined}
            onChange={() => onChange(type)}
          />
          <b>{dateWord(type)}</b>
          <small>{type === "use-by" ? tr("A safety date") : tr("A quality date")}</small>
        </label>
      ))}
      {error && (
        <p id={prefix + "-date-type-error"} className="hot date-type-error" role="alert">
          {error}
        </p>
      )}
    </div>
  );
}
export function Check({
  binding,
  children,
  ...attrs
}: React.InputHTMLAttributes<HTMLInputElement> & { binding?: string; children: ReactNode }) {
  return (
    <label className="chk">
      <input type="checkbox" data-b={binding} {...attrs} />
      {children}
    </label>
  );
}
export function Confirm({
  title,
  children,
  action,
  pendingLabel = tr("Working…"),
  submit,
  danger,
}: {
  title: string;
  children: ReactNode;
  action: string;
  pendingLabel?: string;
  submit: () => Promise<Result<unknown> | undefined>;
  danger?: boolean;
}) {
  const { close, lockDialog } = useUI();
  const [busy, setBusy] = useState(false),
    [error, setError] = useState("");
  const status = useRef<HTMLSpanElement>(null);
  const alert = useRef<HTMLParagraphElement>(null);
  useLayoutEffect(() => {
    if (busy) status.current?.focus();
    else if (error) alert.current?.focus();
  }, [busy, error]);
  return (
    <>
      <h3 id="m-title">{title}</h3>
      <div className="mbody">{children}</div>
      {error && (
        <p role="alert" className="hot" tabIndex={-1} ref={alert}>
          {error}
        </p>
      )}
      <div className="macts">
        <span className="sr-only" role="status" tabIndex={-1} ref={status}>
          {busy ? pendingLabel : ""}
        </span>
        <Button className="btn sec" act="mclose" disabled={busy} onClick={close}>
          {tr("Cancel")}
        </Button>
        <Button
          act="mok"
          className={"btn " + (danger ? "danger" : "sage")}
          pending={busy}
          onClick={async () => {
            const unlock = lockDialog();
            if (!unlock) return;
            setError("");
            setBusy(true);
            try {
              const result = await submit();
              if (result && !result.ok) setError(result.error.message);
              else if (unlock()) close();
            } catch {
              setError(tr("Could not complete the action. Try again."));
            } finally {
              unlock();
              setBusy(false);
            }
          }}
        >
          {busy ? pendingLabel : action}
        </Button>
      </div>
    </>
  );
}
export function Badge({ children, tone = "" }: { children: ReactNode; tone?: string }) {
  return <span className={"sp " + tone}>{children}</span>;
}
export function Picture({
  src,
  alt = "",
  onError,
  ...props
}: React.ImgHTMLAttributes<HTMLImageElement>) {
  const image = useRef<HTMLImageElement>(null);
  const [failedSrc, setFailedSrc] = useState<string>();
  const unavailable = !src || failedSrc === src;
  useEffect(() => {
    if (!unavailable && image.current?.complete && image.current.naturalWidth === 0)
      setFailedSrc(src);
  }, [src, unavailable]);
  return (
    <img
      {...props}
      ref={image}
      alt={unavailable && alt ? `${alt} · ${tr("image unavailable")}` : alt}
      src={unavailable ? unavailableImage : src}
      srcSet={unavailable ? undefined : props.srcSet}
      data-image-unavailable={unavailable || undefined}
      onError={(event) => {
        if (!unavailable) setFailedSrc(src);
        onError?.(event);
      }}
    />
  );
}
export function Avatar({ name, large }: { name: string; large?: boolean }) {
  return <span className={"avatar " + (large ? "lg" : "md")}>{initials(name)}</span>;
}
export function ProductCell({
  item,
  to,
  detail,
  useCategoryPhoto = true,
}: {
  item: { name: string; kind: string; cat?: string; photo?: string | null };
  to?: string;
  detail?: ReactNode;
  useCategoryPhoto?: boolean;
}) {
  return (
    <td className="pc">
      <div className="pcell">
        <Picture src={item.photo || (useCategoryPhoto ? photo(item.kind, 0, 200) : undefined)} />
        <div>
          {to ? (
            <Link to={to}>
              <b>{item.name}</b>
            </Link>
          ) : (
            <b>{item.name}</b>
          )}
          <span className="mute sm">{detail || (item.cat && tr(catLabel(item.cat)))}</span>
        </div>
      </div>
    </td>
  );
}
export function UnitBar({ ledger }: { ledger: UnitLedger }) {
  const { avail, held, handed, withdrawn, total } = ledger;
  return (
    <div className="units">
      <div
        className="ubar"
        role="img"
        aria-label={`${avail} ${tr("available")}, ${held} ${tr("held")}, ${handed} ${tr("handed over")}, ${withdrawn} ${tr("withdrawn")} ${tr("of")} ${total} ${tr("listed")}`}
      >
        {[
          [avail, "a"],
          [held, "h"],
          [handed, "d"],
          [withdrawn, "w"],
        ].map(
          ([qty, cls]) =>
            Number(qty) > 0 && <i className={String(cls)} style={{ flex: qty }} key={cls} />,
        )}
      </div>
      <span className="ulg">
        <b>{avail}</b> {tr("available")} · <b>{held}</b> {tr("held")} · <b>{handed}</b> {tr("handed over")}
        {withdrawn > 0 && <> · {withdrawn} {tr("withdrawn")}</>} <span className="mute">{tr("of")} {total}</span>
      </span>
    </div>
  );
}
export function Card({
  listing,
  seller,
  distance,
  preview = false,
}: {
  listing: Listing;
  seller?: Store;
  distance?: number;
  preview?: boolean;
}) {
  const { name, photos, price, orig, expiry, expiryType } = listing;
  const cutoff = listing.pickupUntil && listing.pickTo ? listingCutoff(listing) : undefined;
  const now = Date.now();
  const reserveBy = bookingDeadline({
    from: listing.pickFrom,
    to: listing.pickTo,
    until: listing.pickupUntil,
  });
  const bookingClosesSoon = !preview && reserveBy >= now && reserveBy - now <= DAY;
  const discount = orig > price && price > 0 ? Math.round((1 - price / orig) * 100) : 0;
  const contents = (
    <>
      <div className="im">
        {photos[0] ? (
          <Picture src={photos[0]} alt={name} loading="lazy" />
        ) : (
          <span className="no-seller-photo">{tr("No seller photo")}</span>
        )}
        {bookingClosesSoon && (
          <span className="card-booking-soon">
            <svg className="ico sm" viewBox="0 0 24 24" aria-hidden="true">
              <circle cx="12" cy="12" r="9" />
              <path d="M12 7v5l3 2" />
            </svg>
            <span>{tr("Booking closes within 24 hours")}</span>
          </span>
        )}
      </div>
      <div className="bd">
        <div className="nm">{name}</div>
        <div className="price">
          <b>{rm(price)}</b>
          {orig > 0 && <s>{rm(orig)}</s>}
          {discount > 0 && <span className="card-savings">−{discount}%</span>}
        </div>
        <div className="meta">{seller?.name}</div>
        <div className="meta">
          {distance !== undefined && Number.isFinite(distance) && <>≈{distance.toFixed(1)} km · </>}
          {listing.units?.avail ?? listing.total} {tr("left")}
        </div>
        {preview && (
          <div className="card-dates">
            <div className="card-printed-date">
              <span className={"dtype" + (expiryType === "use-by" ? " use" : "")}>
                {dateWord(expiryType)}
              </span>{" "}
              <time dateTime={expiry}>{formatDate(expiry)}</time>
            </div>
            {cutoff !== undefined && (
              <div className="card-pickup">
                <b>{tr("Listing cutoff")}</b> {formatDeadline(cutoff)}
              </div>
            )}
          </div>
        )}
      </div>
    </>
  );
  return preview ? (
    <div className="card">{contents}</div>
  ) : (
    <Link className="card" to={"/item/" + listing.id}>
      {contents}
    </Link>
  );
}
export function DateBadge({ expiry, type }: { expiry: string; type: DateType }) {
  const days = daysUntil(expiry, Date.now());
  const pastUseBy = days < 0 && type === "use-by";
  return (
    <div className="datecell printed-date-cell">
      <span className="dl">
        {dateWord(type)} {formatDate(expiry)}
      </span>
      <Badge
        tone={
          pastUseBy
            ? "r solid"
            : days < 0
              ? "o"
              : days <= 1
                ? "r"
                : days <= 3
                  ? "o"
                  : days <= 7
                    ? "y"
                    : "g"
        }
      >
        {days < 0
          ? pastUseBy
            ? tr("Past use-by date")
            : tr("Past best-before date")
          : days === 0
            ? tr("Expires today")
            : days === 1
              ? tr("Expires tomorrow")
              : days + " " + tr("days left")}
      </Badge>
    </div>
  );
}
