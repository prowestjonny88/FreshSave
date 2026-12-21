import { language, tr } from "../locale.ts";
import { Select } from "./select.tsx";
import { useRef, useState } from "react";
import { Link, useNavigate, useParams, useSearchParams } from "react-router";
import type { Reservation } from "../domain/model.ts";
import { POLICY, storeTime } from "../domain/time.ts";
import { pickupWhatsAppUrl } from "../domain/whatsapp.ts";
import {
  Avatar,
  Badge,
  Button,
  Check,
  Confirm,
  dateWord,
  Disclosure,
  Empty,
  Field,
  formatDate,
  formatDeadline,
  formatTime,
  Heading,
  Note,
  PageNavigation,
  Picture,
  ProductCell,
  rm,
  Tabs,
  units,
  useFormErrorFocus,
} from "./primitives.tsx";
import { useUI } from "./state.tsx";
import { FoodForm } from "./tracking.tsx";

const reasons: Record<string, string> = {
  "no-response": tr("Seller did not respond in time"),
  "not-collected": tr("Not collected before the deadline"),
  "food-expired": tr("The food date passed before collection"),
};
const time = (r: Reservation) =>
  r.status === "confirmed"
    ? r.collectBy
    : r.status === "pending"
      ? r.respondBy
      : r.status === "completed"
        ? r.collectedAt
        : r.decidedAt || r.createdAt;
const open = (r: Reservation) => r.status === "pending" || r.status === "confirmed";
const statusTones = {
  pending: "y",
  confirmed: "g",
  completed: "g",
  cancelled: "",
  declined: "",
  expired: "r",
} as const satisfies Record<Reservation["status"], string>;
const statusTone = (r: Reservation) =>
  r.status === "completed" && r.disputed ? "r" : statusTones[r.status];

const status = (r: Reservation) => {
  switch (r.status) {
    case "pending":
      return tr("Awaiting seller");
    case "confirmed":
      return tr("Ready for pickup");
    case "completed":
      return r.disputed
        ? tr("Handover disputed")
        : r.handover.method === "simulated"
          ? tr("Simulated handover recorded")
          : tr("Handover recorded");
    case "cancelled":
      return "Cancelled by " + (r.by || "user");
    case "declined":
      return tr("Declined by seller");
    case "expired":
      return tr("Expired");
  }
};

function PickupCode({ r }: { r: Extract<Reservation, { status: "confirmed" }> }) {
  return (
    <div className="codebar">
      <div>
        <div className="mute sm">{tr("Show this pickup code to the seller")}</div>
        <div className="code">{r.pin || "—"}</div>
      </div>
      <p className="mute sm">{tr("Collect by")} <b>{formatDeadline(r.collectBy)}</b>
      </p>
    </div>
  );
}

function Handover({ r }: { r: Reservation }) {
  const { close, lockDialog, run, notify, mode } = useUI();
  const codeField = useRef<HTMLInputElement>(null);
  const [code, setCode] = useState(""),
    [item, setItem] = useState(false),
    [paid, setPaid] = useState(false),
    [error, setError] = useState<{ field: "checks" | "code"; message: string }>();
  const [busy, setBusy] = useState(false);
  const formRef = useFormErrorFocus(error);
  const checkError = error?.field === "checks" ? error.message : undefined;
  return (
    <>
      <h3 id="m-title">{tr("Complete handover")}</h3>
      <form
        ref={formRef}
        id="f-handover"
        className="task-form"
        noValidate
        onSubmit={async (event) => {
          event.preventDefault();
          if (busy) return;
          if (!item || !paid) {
            setError({ field: "checks", message: tr("Tick both boxes to confirm the handover.") });
            return;
          }
          const unlock = lockDialog();
          if (!unlock) return;
          setBusy(true);
          let currentDialog = true;
          const result = await run("completeHandover", { id: r.id, code, item, paid }).finally(
            () => {
              currentDialog = unlock();
              setBusy(false);
            },
          );
          if (!currentDialog) return;
          if (result.ok) {
            close();
            notify(tr("Handover recorded"));
          } else if (result.error.code === "expired") {
            close();
            notify(result.error.message);
          } else {
            setError({ field: "code", message: result.error.message });
            setCode("");
            codeField.current?.focus();
          }
        }}
      >
        <p>{tr("Ask")} {r.buyerName} {tr("for the 4-digit pickup code shown in their reservation.")}</p>
        {mode === "demo" && r.sample && r.pin && (
          <Note danger>{tr("Sample buyer’s pickup code:")} <b>{r.pin}</b>
          </Note>
        )}
        <Field
          id="ho-code"
          label={tr("Buyer’s pickup code")}
          error={error?.field === "code" ? error.message : undefined}
        >
          <input
            id="ho-code"
            ref={codeField}
            inputMode="numeric"
            value={code}
            maxLength={4}
            autoComplete="off"
            onChange={(event) => setCode(event.target.value)}
          />
        </Field>
        <fieldset className="handover-checks">
          <legend>{tr("Handover checks")}</legend>
          <Check
            id="ho-item"
            checked={item}
            aria-invalid={(!!checkError && !item) || undefined}
            aria-describedby={checkError && !item ? "ho-checks-error" : undefined}
            onChange={(event) => setItem(event.target.checked)}
          >{tr("I handed over")} {r.qty} × {r.terms.name}{tr(", sealed, with the printed date unchanged")}
          </Check>
          <Check
            id="ho-pay"
            checked={paid}
            aria-invalid={(!!checkError && !paid) || undefined}
            aria-describedby={checkError && !paid ? "ho-checks-error" : undefined}
            onChange={(event) => setPaid(event.target.checked)}
          >{tr("I received")} {rm(r.terms.price * r.qty)} {tr("in person")}
          </Check>
          {checkError && (
            <p id="ho-checks-error" className="formerr" role="alert">
              {checkError}
            </p>
          )}
        </fieldset>
        <p className="mute sm">{tr("A matching pickup code records a handover in FreshSave.")}</p>
        <div className="macts">
          <Button className="btn sec" disabled={busy} onClick={close}>{tr("Cancel")}</Button>
          <Button type="submit" className="btn sage" pending={busy}>
            {busy ? tr("Recording…") : tr("Record handover")}
          </Button>
        </div>
      </form>
    </>
  );
}

function Cancellation({ r, seller }: { r: Reservation; seller: boolean }) {
  const { run } = useUI(),
    [reason, setReason] = useState(tr("Stock is no longer available"));
  return (
    <Confirm
      title={seller ? tr("Cancel this confirmed pickup?") : tr("Cancel this reservation?")}
      action={tr("Cancel reservation")}
      danger
      submit={() => run("cancelReservation", { id: r.id, reason: seller ? reason : undefined })}
    >
      <p>{units(r.qty)} {tr("will be released back to the listing.")}</p>
      {seller && (
        <Field label={tr("Reason (shown to the buyer)")} id="cx-reason">
          <Select id="cx-reason" value={reason} onChange={(event) => setReason(event.target.value)}>
            <option>{tr("Stock is no longer available")}</option>
            <option>{tr("Item found damaged")}</option>
            <option>{tr("Other")}</option>
          </Select>
        </Field>
      )}
    </Confirm>
  );
}

function ReservationActions({
  r,
  seller,
  detail = false,
}: {
  r: Reservation;
  seller: boolean;
  detail?: boolean;
}) {
  const { dialog, run, data, mode } = useUI(),
    navigate = useNavigate();
  const terms = r.terms;
  const link = "/reservation/" + r.id;
  if (!detail && (!seller || !open(r))) {
    return (
      <Link className={"btn sm" + (r.status === "confirmed" ? "" : " sec")} to={link}>
        {r.status === "confirmed"
          ? tr("Show pickup code")
          : r.status === "completed"
            ? tr("View record")
            : tr("View")}
      </Link>
    );
  }
  return (
    <>
      {seller && r.status === "pending" && (
        <>
          <Button
            className="btn sm sec"
            act="rdecline"
            data-id={r.id}
            onClick={() =>
              dialog(
                <Confirm
                  title={tr("Decline this request?")}
                  action={tr("Decline")}
                  danger
                  submit={() => run("declineReservation", { id: r.id })}
                >
                  <p>{units(r.qty)} {tr("return to the listing.")}</p>
                </Confirm>,
              )
            }
          >{tr("Decline")}</Button>
          <Button
            className="btn sm sage"
            act="raccept"
            data-id={r.id}
            onClick={() =>
              dialog(
                <Confirm
                  title={tr("Accept this request?")}
                  action={tr("Accept")}
                  pendingLabel={tr("Accepting…")}
                  submit={() => run("acceptReservation", { id: r.id })}
                >
                  <p>
                    {r.buyerName} {tr("will collect")} {r.qty} × {terms.name} {tr("and pay")}{" "}
                    {rm(r.qty * terms.price)} {tr("in person.")}
                  </p>
                  <ul className="plainlist">
                    <li>{tr("Set aside")} {units(r.qty)} {tr("for")} {r.buyerName}.
                    </li>
                    <li>{tr("At pickup, ask the buyer for their 4-digit pickup code.")}</li>
                  </ul>
                </Confirm>,
              )
            }
          >{tr("Accept")}</Button>
        </>
      )}
      {seller && r.status === "confirmed" && (
        <>
          {detail && (
            <Button
              className="btn sec"
              act="rcancelseller"
              data-id={r.id}
              onClick={() => dialog(<Cancellation r={r} seller />)}
            >{tr("Cancel pickup")}</Button>
          )}
          <Button
            className={detail ? "btn" : "btn sm"}
            act="rhandover"
            data-id={r.id}
            onClick={() => dialog(<Handover r={r} />)}
          >{tr("Complete handover")}</Button>
        </>
      )}
      {!seller && detail && (
        <>
          {mode === "demo" && (
            <Button
              className="btn sec"
              act="chat"
              onClick={(event) => {
                event.currentTarget.focus();
                void run("openThread", { sellerId: terms.sellerId, listingId: r.listingId });
                navigate("?chat=" + terms.sellerId);
              }}
            >{tr("Try demo chat")}</Button>
          )}
          {open(r) && (
            <Button
              className="btn danger"
              act="rcancel"
              data-id={r.id}
              onClick={() => dialog(<Cancellation r={r} seller={false} />)}
            >{tr("Cancel reservation")}</Button>
          )}
          {r.status === "confirmed" && mode === "demo" && data.stores[terms.sellerId]?.sample && (
            <Button
              className="btn sec"
              act="rsimulate"
              data-id={r.id}
              onClick={() =>
                dialog(
                  <Confirm
                    title={tr("Simulate the seller’s handover?")}
                    action={tr("Simulate handover")}
                    submit={() =>
                      run("completeHandover", {
                        id: r.id,
                        code: "",
                        item: true,
                        paid: true,
                        simulated: true,
                      })
                    }
                  >
                    <p>{tr("This sample seller has no account. Simulated handovers are excluded from activity totals.")}</p>
                  </Confirm>,
                )
              }
            >{tr("Simulate seller handover")}</Button>
          )}
          {r.status === "completed" && !r.disputed && (
            <>
              {r.handover.method === "code" && (
                <Button
                  className="btn danger"
                  act="rreport"
                  data-id={r.id}
                  onClick={() =>
                    dialog(
                      <Confirm
                        title={tr("Report a problem with this handover?")}
                        action={tr("Report problem")}
                        danger
                        submit={() => run("disputeReservation", { id: r.id })}
                      >
                        <p>{tr("The handover will be marked as disputed and excluded from activity totals.")}</p>
                      </Confirm>,
                    )
                  }
                >{tr("Report a problem")}</Button>
              )}
            </>
          )}
          {!open(r) && (
            <Link className="btn sec" to="/market">{tr("Find more food")}</Link>
          )}
        </>
      )}
    </>
  );
}

export function ReservationList() {
  const { data } = useUI(),
    [params] = useSearchParams(),
    user = data.session?.user;
  const hasListings = data.session?.store.pickupReady === true;
  const seller = hasListings && params.get("view") === "seller";
  const side = seller ? "seller" : "buyer";
  const rows = data.reservations.filter((r) =>
    seller ? r.terms.sellerId === user?.sellerId : r.buyerId === user?.id,
  );
  const tabs = [
    ["pending", seller ? tr("Needs response") : tr("Awaiting seller")],
    ["confirmed", tr("Ready for pickup")],
    ["completed", tr("Handed over")],
    ["closed", tr("Closed")],
  ];
  const inTab = (r: Reservation, key: string) =>
    key === "closed" ? !open(r) && r.status !== "completed" : r.status === key;
  const requested = params.get("tab");
  const tab =
    requested && tabs.some(([key]) => key === requested)
      ? requested
      : ["confirmed", "pending", "completed", "closed"].find((key) =>
          rows.some((r) => inTab(r, key)),
        ) || "pending";
  const next = !seller
    ? rows.filter((r) => r.status === "confirmed").sort((a, b) => a.collectBy - b.collectBy)[0]
    : undefined;
  const displayed = rows
    .filter((r) => inTab(r, tab) && r.id !== next?.id)
    .sort((a, b) => (open(a) && open(b) ? time(a) - time(b) : time(b) - time(a)));
  return (
    <>
      <Heading

        title={seller ? tr("Customer orders") : hasListings ? tr("My own orders") : tr("My reservations")}
        sub={
          seller
            ? tr("Manage pickup reservations for your listings.")
            : hasListings
              ? tr("View food you reserved from other sellers.")
              : tr("Reserved food to collect. Pay the seller in person.")
        }
      />
      {hasListings && (
        <div className="seg">
          <Link className={seller ? "on" : ""} to="/reservations?view=seller&tab=pending">{tr("Customer orders")}</Link>
          <Link className={seller ? "" : "on"} to="/reservations?view=buyer">{tr("My orders")}</Link>
        </div>
      )}
      {next && (
        <section className="nextpick">
          <div className="np-h">
            <div>
              <span className="kicker k-rescue">{tr("Next pickup")}</span>
              <h2>{next.terms.name}</h2>
            </div>
          </div>
          <p>
            {next.terms.sellerName}, {next.terms.sellerArea}
          </p>
          <PickupCode r={next} />
          <Link className="btn sm" to={"/reservation/" + next.id}>{tr("Pickup details")}</Link>
        </section>
      )}
      <Tabs
        scrollActive
        items={tabs.map(([key, label]) => ({
          label,
          active: tab === key,
          to: `/reservations?view=${side}&tab=${key}`,
          count: rows.filter((r) => inTab(r, key)).length,
        }))}
      />
      {displayed.length ? (
        <div className="tblwrap">
          <table className="tbl work-table">
            <thead>
              <tr>
                <th>{tr("Product (agreed terms)")}</th>
                <th>{seller ? tr("Buyer") : tr("Seller")}</th>
                <th>{tr("Quantity")}</th>
                <th>{tr("When")}</th>
                <th>
                  <span className="sr-only">{tr("Actions")}</span>
                </th>
              </tr>
            </thead>
            <tbody>
              {displayed.map((r) => (
                <tr key={r.id}>
                  <ProductCell
                    item={{
                      ...r.terms,
                      photo: data.listings.find((item) => item.id === r.listingId)?.photos[0],
                    }}
                    useCategoryPhoto={false}
                    to={"/reservation/" + r.id}
                    detail={
                      <>{tr("Ref")} {r.ref}
                        {r.sample && (
                          <>
                            {" "}
                            · <span className="tagtype sample">{tr("Sample record")}</span>
                          </>
                        )}
                      </>
                    }
                  />
                  <td data-l={seller ? tr("Buyer") : tr("Seller")}>
                    {seller ? r.buyerName : r.terms.sellerName}
                  </td>
                  <td data-l={tr("Quantity")}>
                    <div>
                      {units(r.qty)}
                      <div className="mute sm">{rm(r.qty * r.terms.price)} {tr("total")}</div>
                    </div>
                  </td>
                  <td data-l={tr("When")} className="work-deadline">
                    <div className="tcell">
                      {r.status === "pending" ? (
                        <b>{tr("Respond by")} {formatDeadline(r.respondBy)}</b>
                      ) : r.status === "confirmed" ? (
                        <b>{tr("Pickup deadline:")} {formatDeadline(r.collectBy)}</b>
                      ) : (
                        <>
                          <Badge tone={statusTone(r)}>{status(r)}</Badge>
                          {r.status === "expired" && <span>{reasons[r.reason || ""]}</span>}
                        </>
                      )}
                    </div>
                  </td>
                  <td className="act-c" data-l="">
                    <div className="acts-cell">
                      <ReservationActions seller={seller} r={r} />
                    </div>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      ) : next && tab === "confirmed" ? null : (
        <Empty
          title={rows.length ? tr("Nothing in this view.") : tr("No reservations yet")}
          text={
            !seller && !rows.length
              ? tr("Find sealed pantry and bakery items near you, then reserve for pickup.")
              : undefined
          }
        >
          {!rows.length && (
            <Link className="btn mt-4" to={seller ? "/listings" : "/market"}>
              {seller ? tr("My listings") : tr("Find food")}
            </Link>
          )}
        </Empty>
      )}
      <PageNavigation />
    </>
  );
}

export function ReservationDetail() {
  const { data, dialog } = useUI(),
    { id } = useParams(),
    user = data.session?.user;
  const r = data.reservations.find((record) => record.id === id);
  if (!r)
    return (
      <Empty title={tr("Reservation not found")}>
        <Link className="btn" to="/reservations">{tr("Reservations")}</Link>
      </Empty>
    );
  const seller = r.terms.sellerId === user?.sellerId,
    t = r.terms;
  const contact = r.status === "confirmed" && r.buyerId === user?.id &&
    r.collectBy >= Date.now() && data.pickupWhatsApp
    ? pickupWhatsAppUrl(data.pickupWhatsApp, r.ref, language)
    : null;
  const listing = data.listings.find((record) => record.id === r.listingId),
    store = data.stores[t.sellerId];
  const changed =
    (listing &&
      (listing.price !== t.price ||
        listing.expiry !== t.expiry ||
        listing.instr !== t.instr ||
        listing.pickupUntil !== t.window.until ||
        listing.pickFrom !== t.window.from ||
        listing.pickTo !== t.window.to)) ||
    (store && (store.name !== t.sellerName || store.area !== t.sellerArea));
  const heading = r.status === "pending" ? tr("Waiting for the seller") : status(r);
  const tone = statusTone(r);
  const bannerStyle = { g: "", y: " wait", r: " bad", "": " closed" }[tone];
  const description =
    r.status === "pending"
      ? (seller ? tr("Respond by") : tr("Seller must respond by")) + " " + formatDeadline(r.respondBy)
      : r.status === "confirmed"
        ? seller
          ? tr("Collect by") + " " + formatDeadline(r.collectBy)
          : tr("Pay in person at pickup.")
        : r.status === "completed"
          ? r.disputed
            ? tr("The buyer reported a problem.")
            : r.handover.method === "simulated"
              ? tr("This sample handover is excluded from activity totals.")
              : tr("Recorded after checking the pickup code. This is a record, not independent proof that food changed hands.")
          : r.reason
            ? reasons[r.reason] || r.reason
            : tr("The units were released back to the listing.");
  const pickupDetails = (
    <>
      <div className="seller">
        <Avatar name={t.sellerName} />
        <b>{t.sellerName}</b>
      </div>
      <dl className="deflist tight">
        <dt>{tr("Address")}</dt>
        <dd>{t.sellerPin?<a className="link" href={"https://www.google.com/maps/search/?api=1&query="+t.sellerPin.join(",")} target="_blank" rel="noreferrer">{t.sellerArea}</a>:t.sellerArea}</dd>
        <dt>{tr("Shop hours")}</dt>
        <dd>
          {formatTime(t.window.from)}–{formatTime(t.window.to)} {tr("daily")}
        </dd>
        <dt>{tr("Instructions")}</dt>
        <dd>{t.instr}</dd>
        <dt>{tr("Payment")}</dt>
        <dd>{tr("Pay the seller in person at pickup.")}</dd>
      </dl>
    </>
  );
  return (
    <div className="confirm">
      <div className="crumbs">
        <Link to={seller ? "/reservations?view=seller" : "/reservations?view=buyer"}>
          {seller
            ? tr("Customer orders")
            : tr("My reservations")}
        </Link>{" "}
        › {r.ref} {r.sample && <span className="tagtype sample">{tr("Sample record")}</span>}
      </div>
      <div className={"okbar" + bannerStyle}>
        <span className="c" aria-hidden="true">
          {tone === "y" ? "…" : tone === "g" ? "✓" : "–"}
        </span>
        <div>
          <h1>{heading}</h1>
          <div className="mute">{description}</div>
        </div>
      </div>
      {!seller && user && r.status === "completed" && !r.disputed && (
        <div className="row-acts collected-actions">
          {data.collectedFood ? (
            <Link className="btn" to={"/inventory?item=" + data.collectedFood.id}>{tr("View in My food")}</Link>
          ) : (
            <Button
              act="addfrom"
              data-id={r.id}
              onClick={() =>
                dialog(
                  <FoodForm
                    popup
                    draft={{ ...t, qty: r.qty, source: "rescue", reservationId: r.id }}
                  />,
                )
              }
            >{tr("Add to My food")}</Button>
          )}
        </div>
      )}
      {!seller && r.status === "confirmed" && (
        <div className="box codebox">
          <PickupCode r={r} />
        </div>
      )}
      {!seller && r.status === "pending" && (
        <div className="box mute">{tr("Your pickup code and deadline appear here once the seller accepts. Check Reservations or in-app notifications for an update. If the seller doesn’t respond in time, the request expires.")}</div>
      )}
      <div className="two">
        <div className="box">
          <h3>{tr("Agreed terms")}</h3>
          <div className="srow">
            <Picture src={listing?.photos[0]} />
            <div>
              <b>{t.name}</b>
              <div className="mute sm">
                {dateWord(t.expiryType)} {formatDate(t.expiry)}
              </div>
            </div>
          </div>
          <dl className="deflist tight">
            <dt>{tr("Quantity")}</dt>
            <dd>
              {r.qty} × {rm(t.price)}
            </dd>
            <dt>{tr("Total")}</dt>
            <dd>
              <b>{rm(r.qty * t.price)}</b> · {tr("pay in person")}
            </dd>
            <dt>{tr("Status")}</dt>
            <dd>
              <Badge tone={tone}>{status(r)}</Badge>
            </dd>
            <dt>{tr("Listing cutoff at booking")}</dt>
            <dd>{formatDeadline(storeTime(t.window.until, t.window.to))}</dd>
            {seller && (
              <>
                <dt>{tr("Buyer")}</dt>
                <dd>{r.buyerName}</dd>
              </>
            )}
          </dl>
          {changed && (
            <Note danger>{tr("The seller has since edited the listing or pickup details. This reservation keeps the agreed terms above.")}</Note>
          )}
        </div>
        {open(r) && (
          <div className="box">
            <h3>{tr("Pickup")}</h3>
            {pickupDetails}
            {contact && (
              <a className="btn sec pickup-whatsapp" href={contact} target="_blank" rel="noopener noreferrer">
                <svg className="ico" viewBox="0 0 24 24" aria-hidden="true">
                  <path d="M20.5 11.6a8.5 8.5 0 0 1-12.6 7.5l-4.4 1.2 1.2-4.4a8.5 8.5 0 1 1 15.8-4.3Z" />
                  <path d="M8.2 8c.8 3.7 3 5.8 6.5 6.6l1-1.5-2.1-1.1-.9 1a7.1 7.1 0 0 1-2.9-2.9l1-.9-1.1-2.1Z" />
                </svg>
                <span>{tr("Message seller on WhatsApp")}</span>
              </a>
            )}
          </div>
        )}
      </div>
      {!seller && r.status === "confirmed" && (
        <div className="box safety">
          <h3>{tr("At pickup, check the food yourself")}</h3>
          <ul className="tips">
            <li>{tr("Check the seal and the printed date against this record.")}</li>
            <li>{tr("Check the label for allergens and decline anything that looks different.")}</li>
          </ul>
        </div>
      )}
      <div className="reservation-record">
        {!open(r) && <Disclosure title={tr("Booked pickup details")}>{pickupDetails}</Disclosure>}
        <Disclosure title={tr("Reservation history")}>
          <ul className="alist">
            {r.events.map((event, index) => (
              <li key={index}>
                <span>
                  {event.type}
                  {event.by && " by " + event.by}
                </span>
                <small>{formatDeadline(event.at)}</small>
              </li>
            ))}
          </ul>
        </Disclosure>
      </div>
      <div className="row-acts end reservation-actions">
        <ReservationActions seller={seller} r={r} detail />
      </div>
    </div>
  );
}
