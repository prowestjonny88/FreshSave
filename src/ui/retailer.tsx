import { tr } from "../locale.ts";
const mapKey = (import.meta as ImportMeta & { env: Record<string, string> }).env.VITE_GEOAPIFY_KEY;
import { Select } from "./select.tsx";
import { useState, type FormEvent } from "react";
import { Link, Navigate, useLocation, useNavigate, useParams, useSearchParams } from "react-router";
import { CAT_KIND, ELIGIBILITY, RESCUE_CATS } from "../data.js";
import {
  batchStock as countBatchStock,
  listingLedger,
  type Listing,
  type ListingInput,
} from "../domain/model.ts";
import { listingStatus } from "../domain/selectors.ts";
import { normalizeWhatsAppNumber } from "../domain/whatsapp.ts";
import {
  lastCollectionDay,
  pastCollectionDate,
  shiftDay,
  storeDay,
  storeTime,
  POLICY,
  type DateType,
} from "../domain/time.ts";
import {
  Badge,
  Button,
  Card,
  Categories,
  Check,
  Confirm,
  DateTypeFields,
  dateWord,
  Disclosure,
  Empty,
  Field,
  formatDate,
  formatDeadline,
  Heading,
  listingCutoff,
  Menu,
  Note,
  PageNavigation,
  Picture,
  ProductCell,
  rm,
  Tabs,
  UnitBar,
  useFormErrorFocus,
  units,
} from "./primitives.tsx";
import { useUI } from "./state.tsx";
import { PhotoPicker, ProductEntry, readPhoto, type FoodDraft } from "./tracking.tsx";

const activeStatuses = ["awaiting", "live", "reserved", "ended"];
const statusLabel: Record<string, string> = {
  awaiting: tr("Awaiting transfer"),
  live: tr("Live"),
  reserved: tr("Fully reserved"),
  ended: tr("Collection window ended"),
  completed: tr("Completed"),
  closed: tr("Closed"),
  removed: tr("Removed"),
};
const defaultInstructions = tr("Show your pickup code when you collect. Pay in person.");
const today = () => storeDay(Date.now());

function ListingAction({
  l,
  action,
  primary = false,
}: {
  l: Listing;
  action: "move" | "return" | "withdraw";
  primary?: boolean;
}) {
  const { dialog, run, data } = useUI();
  const expired = pastCollectionDate(l.expiry, l.expiryType, Date.now());
  const actionLabel =
    action === "move"
      ? tr("Confirm and publish")
      : action === "withdraw"
        ? tr("Withdraw listing")
        : expired
          ? tr("Remove from sale")
          : tr("Return to shelf");
  const command = action === "move" ? "moveListing" : "closeListing";
  const act = action === "move" ? "moved" : action === "withdraw" ? "lremove" : "lreturn";
  return (
    <Button
      className={primary ? "btn" : action === "withdraw" ? "menu-item d" : "ibtn go"}
      act={act}
      data-id={l.id}
      onClick={() =>
        dialog(
          <Confirm
            title={
              action === "move" ? tr("Have you set the food aside for pickup?") : actionLabel + "?"
            }
            action={
              action === "move"
                ? `Publish ${units(listingLedger(l, data.reservations).avail)}`
                : actionLabel
            }
            danger={action === "withdraw"}
            submit={() => run(command, { id: l.id, cancelOpen: action === "withdraw" })}
          >
            <p>
              {action === "move"
                ? tr("Publishing makes the food available for buyers to reserve.")
                : expired
                  ? tr("Remove expired units from sale and close this listing.")
                  : tr("Return the remaining units to normal stock and close this listing.")}
            </p>
            <p>
              <b>
                {units(listingLedger(l, data.reservations).avail)} · {l.name}
              </b>
            </p>
          </Confirm>,
        )
      }
    >
      {actionLabel}
    </Button>
  );
}

function ListingTable({ listings }: { listings: Listing[] }) {
  const { data, dialog, run, notify } = useUI();
  if (!listings.length) return <Empty title={tr("No listings here.")} />;
  return (
    <div className="tblwrap">
      <table className="tbl work-table">
        <thead>
          <tr>
            <th>{tr("Product")}</th>
            <th>{tr("Units")}</th>
            <th>{tr("Status")}</th>
            <th>
              <span className="sr-only">{tr("Actions")}</span>
            </th>
          </tr>
        </thead>
        <tbody>
          {listings.map((l) => {
            const state = listingStatus(l, data.reservations),
              ledger = listingLedger(l, data.reservations),
              edit = activeStatuses.includes(state);
            return (
              <tr key={l.id}>
                <ProductCell
                  item={{ ...l, photo: l.photos[0] }}
                  to={"/item/" + l.id}
                  detail={
                    <>
                      {rm(l.price)} <s>{rm(l.orig)}</s>
                    </>
                  }
                />
                <td data-l={tr("Units")} className="ucell">
                  {state === "awaiting" ? (
                    `${units(ledger.avail)} ${tr("to set aside")}`
                  ) : (
                    <UnitBar ledger={ledger} />
                  )}
                </td>
                <td data-l={tr("Status")}>
                  <div className="datecell">
                    <Badge
                      tone={
                        state === "awaiting"
                          ? "y"
                          : state === "ended"
                            ? "o"
                            : state === "live"
                              ? "g"
                              : ""
                      }
                    >
                      {statusLabel[state]}
                    </Badge>
                    <span className="dl">
                      {dateWord(l.expiryType)} {formatDate(l.expiry)} · {tr("collect by")}{" "}
                      {formatDeadline(listingCutoff(l))}
                    </span>
                  </div>
                </td>
                <td data-l="" className="act-c">
                  <div className="acts-cell tight">
                    {state === "awaiting" ? (
                      <ListingAction l={l} action="move" />
                    ) : state === "ended" && !ledger.held ? (
                      <ListingAction l={l} action="return" />
                    ) : edit ? null : (
                      <Link className="ibtn" to={"/sell?from=" + l.id}>
                        {tr("Relist")}
                      </Link>
                    )}
                    <Menu>
                      {edit && <Link to={"/sell/" + l.id}>{tr("Edit listing")}</Link>}
                      <Link to="/reservations?view=seller">{tr("Reservations")}</Link>
                      {["closed", "completed"].includes(state) && (
                        <Button className="menu-item d" act="deletelisting" data-id={l.id} onClick={() =>
                          dialog(<Confirm title={tr("Delete this listing?")} action={tr("Delete")} danger submit={async () => {
                            const result = await run("deleteListing", { id: l.id });
                            if (result.ok) notify(tr("Listing deleted"));
                            return result;
                          }}>{tr("This permanently deletes the listing. Reservation records are kept.")}</Confirm>)
                        }>{tr("Delete")}</Button>
                      )}
                      {edit && state !== "ended" && <ListingAction l={l} action="withdraw" />}
                    </Menu>
                  </div>
                </td>
              </tr>
            );
          })}
        </tbody>
      </table>
    </div>
  );
}

export function Listings() {
  const { data } = useUI(),
    [params] = useSearchParams();
  const mine = data.listings.filter(
    (l) => l.seller === data.session?.store.id && l.status !== "removed",
  );
  const group = (l: Listing) => {
    const state = listingStatus(l, data.reservations);
    return ["live", "reserved"].includes(state)
      ? "live"
      : ["awaiting", "ended"].includes(state)
        ? state
        : "done";
  };
  const available = ["awaiting", "ended", "live", "done"];
  const requested = params.get("tab");
  const tab =
    requested && available.includes(requested)
      ? requested
      : available.find((value) => value !== "done" && mine.some((l) => group(l) === value)) ||
        "live";
  return (
    <>
      <Heading
        title={tr("My listings")}
        group={tr("Rescue")}
        action={
          <div className="flex flex-wrap gap-2">
            {data.session?.store.pickupReady && (
              <Link className="btn sec" to="/sell?pickup=1">
                {tr("Edit pickup location")}
              </Link>
            )}
            <Link className="btn" to="/sell">
              {tr("Sell food")}
            </Link>
          </div>
        }
      />
      <Tabs
        scrollActive
        items={[
          ["live", tr("Live")],
          ["awaiting", tr("Awaiting transfer")],
          ["ended", tr("Needs action")],
          ["done", tr("Completed & closed")],
        ].map(([key, label]) => ({
          label,
          count: mine.filter((l) => group(l) === key).length,
          active: key === tab,
          to: "/listings?tab=" + key,
        }))}
      />
      <ListingTable listings={mine.filter((l) => group(l) === tab)} />
      <PageNavigation />
    </>
  );
}

type Draft = Omit<ListingInput, "orig" | "price" | "qty" | "expiryType"> & {
  orig: string;
  price: string;
  qty: string;
  expiryType: DateType | "";
  countedExtra: boolean;
  setAside: boolean;
};
const pickupDay = (expiry: string, type: DateType) => {
  if (!expiry) return "";
  const soon = shiftDay(today(), 2),
    max = lastCollectionDay(expiry, type);
  return max < soon ? max : soon;
};

export function ListingPage() {
  const { data } = useUI();
  const { id } = useParams();
  const [params] = useSearchParams();
  const entry = useLocation().state as FoodDraft | undefined;
  if (params.get("entry") === "inventory" && !entry?.id) return <Navigate replace to="/inventory" />;
  if (
    !data.session?.store.pickupReady ||
    params.has("pickup")
  ) {
    return <SellerPickup editing={params.has("pickup")} />;
  }
  const mine = data.listings.filter((listing) => listing.seller === data.session?.store.id);
  const existing = mine.find(
    (listing) =>
      listing.id === id && activeStatuses.includes(listingStatus(listing, data.reservations)),
  );
  const from = mine.find((listing) => listing.id === params.get("from"));
  if (id && !existing) {
    return (
      <Empty title={tr("Listing unavailable")}>
        <Link className="btn" to="/listings">
          {tr("My listings")}
        </Link>
      </Empty>
    );
  }
  if (!existing && !from && !params.has("entry")) {
    return <Navigate replace to="/barcode?for=sell" />;
  }
  return (
    <ListingEditor
      key={id || from?.id || params.get("entry")}
      existing={existing}
      from={from}
      entry={entry}
    />
  );
}

function SellerPickup({ editing }: { editing: boolean }) {
  const { data, run } = useUI();
  const navigate = useNavigate();
  const store = data.session!.store;
  const [address, setAddress] = useState(store.pickupReady ? store.area : "");
  const [whatsapp, setWhatsApp] = useState(data.pickupWhatsApp ? "+" + data.pickupWhatsApp : "");
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");
  const [numberError, setNumberError] = useState("");
  const whatsappNumber = normalizeWhatsAppNumber(whatsapp);
  return (
    <>
      <Heading title={tr("Pickup location")} />
      <form
        className="box task-form"
        id="seller-pickup"
        onSubmit={async (event) => {
          event.preventDefault();
          if (saving) return;
          const fields = new FormData(event.currentTarget);
          const name = String(fields.get("name") || "").trim();
          const pickupAddress = address.trim();
          if (whatsapp.trim() && whatsappNumber === null) {
            setNumberError(tr("Enter a valid WhatsApp number."));
            event.currentTarget.querySelector<HTMLInputElement>("#seller-whatsapp")?.focus();
            return;
          }
          if (name.length < 2 || pickupAddress.length < 8) return setError(tr("Enter a seller name and a public pickup address."));
          setSaving(true);
          setError("");
          let pin = pickupAddress === store.area ? store.pin : undefined;
          try {
            if (!pin && mapKey) {
              const args = new URLSearchParams({ text: pickupAddress, filter: "countrycode:my", format: "json", limit: "1", apiKey: mapKey });
              const response = await fetch("https://api.geoapify.com/v1/geocode/search?" + args, { signal: AbortSignal.timeout(8000) });
              if (!response.ok) throw new Error("Location unavailable");
              const location = (await response.json()).results?.[0];
              if (!location || !Number.isFinite(location.lat) || !Number.isFinite(location.lon) ||
                  (location.rank?.confidence ?? 0) < 0.5 ||
                  ["city", "state", "country", "county", "postcode"].includes(location.result_type)) {
                setError(tr("We couldn’t find this address. Add the street, city and postcode."));
                return;
              }
              pin = [location.lat, location.lon];
            }
            const result = await run("sellerPickup", { name, address: pickupAddress, pin, whatsappNumber });
            if (!result.ok) {
              if (result.error.field === "whatsappNumber") setNumberError(result.error.message);
              else setError(result.error.message);
            }
            else if (editing) navigate("/listings", { replace: true });
          } catch {
            setError(tr("Couldn’t find the pickup location. Try again."));
          } finally {
            setSaving(false);
          }
        }}
      >
        <Field id="seller-name" label={tr("Seller name")}>
          <input
            id="seller-name"
            name="name"
            required
            minLength={2}
            maxLength={100}
            defaultValue={store.pickupReady ? store.name : ""}
          />
        </Field>
        <Field id="seller-address" label={tr("Public pickup address")}>
          <textarea
            id="seller-address"
            name="address"
            required
            minLength={8}
            maxLength={300}
            autoComplete="street-address"
            rows={2}
            value={address}
            onChange={(e) => setAddress(e.target.value)}
          />
        </Field>
        <Field
          id="seller-whatsapp"
          label={tr("WhatsApp number (optional)")}
          hint={tr("Shared only with buyers whose pickups are confirmed.")}
          error={numberError}
        >
          <input
            id="seller-whatsapp"
            type="tel"
            name="whatsappNumber"
            autoComplete="tel"
            maxLength={32}
            value={whatsapp}
            onChange={(event) => {
              setWhatsApp(event.target.value);
              setNumberError("");
            }}
          />
        </Field>
        {whatsappNumber && (
          <a
            className="link pickup-whatsapp-test"
            href={`https://wa.me/${whatsappNumber}`}
            target="_blank"
            rel="noopener noreferrer"
          >
            {tr("Test WhatsApp link")}
          </a>
        )}
        {error && (
          <p className="formerr" role="alert">
            {error}
          </p>
        )}
        <div className="form-actions">
          <Link className="btn sec" to="/listings">
            {tr("Cancel")}
          </Link>
          <Button pending={saving} type="submit">
            {editing ? tr("Save pickup location") : tr("Continue to listing")}
          </Button>
        </div>
      </form>
    </>
  );
}

function ListingEditor({
  existing,
  from,
  entry,
}: {
  existing?: Listing;
  from?: Listing;
  entry?: FoodDraft;
}) {
  const { data, run, notify } = useUI();
  const navigate = useNavigate();
  const store = data.session!.store;
  const prefix = "wz";
  const previous = existing || from;
  const linked = entry?.id || existing?.linked;
  const [publishId] = useState(() => crypto.randomUUID());
  const [step, setStep] = useState(0),
    [error, setError] = useState<{ message: string; field?: string }>();
  const formRef = useFormErrorFocus(error);
  const [busy, setBusy] = useState(false);
  const [photoFilename, setPhotoFilename] = useState<string | null>(null);
  const photoRequired = !existing || existing.photos.length > 0;
  const [draft, setDraft] = useState<Draft>(() => ({
    name: existing?.name || from?.name || entry?.name || "",
    cat:
      existing?.cat ||
      from?.cat ||
      (entry?.cat && RESCUE_CATS.includes(entry.cat) ? entry.cat : ""),
    desc: existing?.desc || from?.desc || "",
    pack: previous?.pack || "",
    c1: !!existing,
    c2: !!existing,
    c3: !!existing,
    orig: previous ? String(previous.orig) : "",
    price: previous ? String(previous.price) : "",
    qty: existing ? String(existing.total) : "1",
    expiry: existing?.expiry || entry?.expiry || "",
    expiryType: existing?.expiryType || entry?.expiryType || "",
    pickupUntil:
      existing?.pickupUntil ||
      (entry?.expiry && entry.expiryType ? pickupDay(entry.expiry, entry.expiryType) : ""),
    pickFrom: previous?.pickFrom || "10:00",
    pickTo: previous?.pickTo || "21:00",
    instr: previous?.instr || store.defaultInstr || defaultInstructions,
    photos: [...(existing?.photos || from?.photos || [])],
    countedExtra: false,
    setAside: false,
  }));
  const { expiry, expiryType: type } = draft;
  const maxDay = expiry && type ? lastCollectionDay(expiry, type) : "";
  const ledger = existing ? listingLedger(existing, data.reservations) : undefined;
  const locked = !!ledger?.held;
  const origin = data.batches.find((item) => item.id === existing?.batchId);
  const cap = origin
    ? countBatchStock(origin, data.listings, data.reservations, existing?.id).listable +
      (ledger ? ledger.handed + ledger.withdrawn : 0)
    : Infinity;
  const minimum = ledger ? ledger.held + ledger.handed + ledger.withdrawn : 1;
  const packaging = draft.cat === "bakery" ? "bakery" : "sealed";
  const errorField = error?.field;
  const checkboxErrorId = prefix + "-validation-error";
  const errorSummary = error && (
    <p className="formerr" id={checkboxErrorId} role="alert" tabIndex={-1} data-form-error>
      {error.message}
    </p>
  );
  const showErrorSummary =
    error &&
    (!errorField ||
      ![
        "name",
        "cat",
        "desc",
        "pack",
        "orig",
        "price",
        "qty",
        "expiry",
        "expiryType",
        "pickupUntil",
        "pickFrom",
        "pickTo",
        "instr",
        "c1",
        "c2",
        "c3",
        "extra",
        "photos",
        "setAside",
      ].includes(errorField));
  const todayValue = today();
  const set = <K extends keyof Draft>(key: K, value: Draft[K]) => {
    setDraft((current) => ({ ...current, [key]: value }));
    setError(undefined);
  };
  async function addPhotos(files: File[]) {
    setPhotoFilename(files.length === 1 ? files[0].name : "");
    setError(undefined);
    try {
      const photos: string[] = [];
      let failed = false;
      for (const file of files.slice(0, 4 - draft.photos.length)) {
        try {
          photos.push(await readPhoto(file, 1280));
        } catch {
          failed = true;
        }
      }
      setDraft((current) => ({ ...current, photos: [...current.photos, ...photos].slice(0, 4) }));
      if (failed)
        setError({ field: "photos", message: tr("Some photos couldn’t open. Try a JPEG or PNG.") });
    } finally {
      setPhotoFilename(null);
    }
  }
  function updateDate(date: string, dateType: DateType | "") {
    setDraft((current) => ({
      ...current,
      expiry: date,
      expiryType: dateType,
      c3: false,
      pickupUntil: !dateType
        ? ""
        : !date || !current.pickupUntil || current.pickupUntil > lastCollectionDay(date, dateType)
          ? pickupDay(date, dateType)
          : current.pickupUntil,
    }));
    setError(undefined);
  }
  function validate(part: number) {
    const fail = (message: string, field?: string) => {
      setError({ message: tr(message), field });
      return false;
    };
    if (part === 0) {
      if (draft.name.trim().length < 3)
        return fail(tr("Enter a product name (at least 3 characters)."), "name");
      if (!RESCUE_CATS.includes(draft.cat)) return fail(tr("Choose a category."), "cat");
      if (draft.desc.trim().length < 3)
        return fail(tr("Add a short description (at least 3 characters)."), "desc");
      if (!draft.c1 || !draft.c2)
        return fail(tr("Seller declarations needed."), !draft.c1 ? "c1" : "c2");
    }
    if (part === 1) {
      if (!(+draft.orig > 0)) return fail(tr("Enter the original price."), "orig");
      if (!(+draft.price > 0) || +draft.price >= +draft.orig)
        return fail(tr("Rescue price must be lower than the original price."), "price");
      const quantity = +draft.qty;
      if (!Number.isSafeInteger(quantity) || quantity < 1)
        return fail(tr("Enter a whole number of at least 1."), "qty");
      if (quantity < minimum)
        return fail(`At least ${minimum} units are already accounted for.`, "qty");
      if (entry?.qty && quantity > entry.qty)
        return fail("Only " + entry.qty + " left in My food.", "qty");
      if (quantity > cap)
        return fail(`At most ${cap} units can be offered from this batch.`, "qty");
      if (existing && quantity > existing.total && !draft.countedExtra)
        return fail(tr("Confirm that you counted the extra units."), "extra");
    }
    if (part === 2) {
      if (!type) return fail(tr("Choose the date type printed on the pack."), "expiryType");
      if (!expiry || expiry < todayValue)
        return fail(
          tr("Choose today or a future date – food past its printed date can't be listed."),
          "expiry",
        );
      if (!draft.pickupUntil || draft.pickupUntil < todayValue || draft.pickupUntil > maxDay)
        return fail(
          type === "use-by"
            ? tr("Use-by food must be collected at least a day before its date.")
            : tr("Select a collection date on or before the date on the pack."),
          "pickupUntil",
        );
      if (!draft.pickFrom || !draft.pickTo || draft.pickTo <= draft.pickFrom)
        return fail(tr("Closing time must be after opening time."), "pickTo");
      if (storeTime(draft.pickupUntil, draft.pickTo) < Date.now() + POLICY.leadMin * 60_000)
        return fail(tr("Collection must end at least 30 minutes from now."), "pickTo");
      if (!draft.instr.trim()) return fail(tr("Add pickup instructions for buyers."), "instr");
      const name = draft.name;
      if (
        data.listings.some(
          (l) =>
            l.id !== existing?.id &&
            l.seller === store.id &&
            l.name.toLowerCase() === name.trim().toLowerCase() &&
            l.expiry === expiry &&
            activeStatuses.includes(listingStatus(l, data.reservations)),
        )
      )
        return fail(
          tr("You already have a live listing of this product with this date."),
          "expiry",
        );
    }
    if ((part === 0 || part === 3) && photoRequired && !draft.photos.length)
      return fail(tr("Add at least one product photo."), "photos");
    return true;
  }
  async function publish() {
    if (!type) {
      setStep(2);
      setError({ message: tr("Choose the date type printed on the pack."), field: "expiryType" });
      return;
    }
    const result = await run("offerBatch", {
      ...draft,
      pack: packaging,
      publishNow: true,
      sourceId: entry?.id,
      barcode: entry?.barcode ?? existing?.barcode ?? from?.barcode,
      publishId,
      id: existing?.id,
      qty: Number(draft.qty),
      orig: Number(draft.orig),
      price: Number(draft.price),
      expiryType: type,
    });
    if (result.ok) {
      if (existing) notify(tr("Listing updated – reservations keep their agreed terms"));
      navigate(existing ? "/listings" : "/listings?tab=live");
    } else {
      if (result.error.field === "photos") setStep(0);
      setError(result.error);
    }
    return result;
  }
  async function submit(event: FormEvent) {
    event.preventDefault();
    if (busy || photoFilename !== null || !validate(step)) return;
    if (step < 3) {
      setStep(step + 1);
      setError(undefined);
      window.scrollTo(0, 0);
      return;
    }
    setBusy(true);
    try {
      await publish();
    } finally {
      setBusy(false);
    }
  }
  const input = (
    key: "name" | "orig" | "price" | "qty" | "pickFrom" | "pickTo" | "pickupUntil",
    label: string,
    inputType = "text",
    hint?: string,
  ) => {
    const id = prefix + "-" + key;
    return (
      <Field
        id={id}
        label={label}
        hint={hint}
        error={errorField === key ? error?.message : undefined}
      >
        <input
          id={id}
          type={inputType}
          value={draft[key]}
          onChange={(event) => set(key, event.target.value)}
          disabled={key === "name" && (locked || !!linked)}
          max={key === "pickupUntil" ? maxDay : undefined}
          min={key === "pickupUntil" ? todayValue : undefined}
        />
      </Field>
    );
  };
  const photoId = prefix + "-photos";
  const photoError = errorField === "photos" ? error?.message : undefined;
  const listingPhotos = (
    <Field
      id={photoId}
      label={photoRequired ? tr("Product photos (required)") : tr("Product photos")}
      hint={tr("Add up to four photos of the actual product.")}
      error={photoError}
    >
      <div className="upl">
        {draft.photos.map((src, i) => (
          <div className="slot" key={i}>
            <Picture src={src} alt={`${tr("Product photo")} ${i + 1}`} />
            <Button
              className="x"
              aria-label={`${tr("Remove photo")} ${i + 1}`}
              onClick={() =>
                set(
                  "photos",
                  draft.photos.filter((_, index) => index !== i),
                )
              }
            >
              ×
            </Button>
          </div>
        ))}
        {draft.photos.length < 4 && (
          <PhotoPicker
            id={photoId}
            label={tr("Add product photos")}
            busyLabel={tr("Opening photos…")}
            filename={photoFilename}
            disabled={photoFilename !== null}
            multiple
            invalid={!!photoError}
            describedBy={photoId + "-hint" + (photoError ? " " + photoId + "-error" : "")}
            onPick={addPhotos}
          />
        )}
      </div>
    </Field>
  );
  const pricing = (
    <>
      <div className="cols">
        {input("orig", tr("Original price (RM)"), "number")}
        {input("price", tr("Rescue price (RM)"), "number")}
      </div>
      <div className="calc">
        <b>{tr("Discount")}</b>
        <b>
          {+draft.orig > +draft.price && +draft.price > 0
            ? `-${Math.round((1 - +draft.price / +draft.orig) * 100)}%`
            : "–"}
        </b>
      </div>
    </>
  );
  const declarations = (
    <>
      <p className="hint">
        {tr(
          "Rescue accepts sealed, labelled packaged food stored at room temperature. Chilled, frozen, raw, unlabelled, cooked leftovers, baby formula, supplements and damaged packs aren’t eligible.",
        )}
      </p>
      <fieldset className="decl">
        <legend>{tr("Seller declarations")}</legend>
        <Check
          binding={prefix + ".c1"}
          aria-invalid={errorField === "c1" || undefined}
          aria-describedby={errorField === "c1" ? checkboxErrorId : undefined}
          checked={draft.c1}
          onChange={(event) => set("c1", event.target.checked)}
        >
          {tr("The packaging is sealed, unopened and undamaged")}
        </Check>
        <Check
          binding={prefix + ".c2"}
          aria-invalid={errorField === "c2" || undefined}
          aria-describedby={errorField === "c2" ? checkboxErrorId : undefined}
          checked={draft.c2}
          onChange={(event) => set("c2", event.target.checked)}
        >
          {tr("It needs no refrigeration and has been stored as the label says")}
        </Check>
      </fieldset>
      {["c1", "c2"].includes(errorField || "") && errorSummary}
      {!draft.c1 || !draft.c2 ? (
        <p className="hint">{tr("Seller declarations needed.")}</p>
      ) : (
        <p className="hint">{tr("Seller declarations are not verified by FreshSave.")}</p>
      )}
    </>
  );
  const collection = (
    <>
      <div className="cols">
        {input("pickFrom", tr("Open from"), "time")}
        {input("pickTo", tr("Collect until"), "time")}
      </div>
      <p className="hint">
        <strong>{tr("Pickup location")}</strong> · {store.name}, {store.area}
      </p>
      <Field
        id={prefix + "-instr"}
        label={tr("Pickup instructions")}
        error={errorField === "instr" ? error?.message : undefined}
      >
        <textarea
          id={prefix + "-instr"}
          value={draft.instr}
          onChange={(event) => set("instr", event.target.value)}
        />
      </Field>
    </>
  );
  const dateField = input(
    "pickupUntil",
    tr("Last collection day"),
    "date",
    type === "use-by"
      ? tr("Use-by food must be collected at least a day before the date.")
      : tr("On or before the date on the pack."),
  );
  const preview: Listing = {
    ...draft,
    id: "preview",
    seller: store.id,
    kind: existing?.kind || CAT_KIND[draft.cat as keyof typeof CAT_KIND] || "rice",
    name: draft.name || "Product name",
    orig: +draft.orig,
    price: +draft.price,
    total: +draft.qty,
    expiry: expiry || todayValue,
    expiryType: type || "best-before",
    withdrawn: 0,
    moved: false,
    status: "pending",
    postedAt: Date.now(),
  };
  return (
    <>
      <div className="crumbs">
        <Link to="/listings">{tr("My listings")}</Link> ›{" "}
        {existing ? tr("Edit listing") : tr("Create listing")}
      </div>
      <h1 className="sr-only">{existing ? tr("Edit listing") : tr("Create listing")}</h1>
      <div className="wiz">
        <ol className="wsteps" aria-label={tr("Listing steps")}>
          {[tr("Product"), tr("Price and units"), tr("Date and collection"), tr("Review")].map(
            (label, i) => (
              <li
                key={label}
                aria-current={i === step ? "step" : undefined}
                className={i === step ? "cur" : i < step ? "done" : ""}
              >
                <b aria-hidden="true">{i + 1}</b>
                <span>{label}</span>
              </li>
            ),
          )}
        </ol>
        <form
          ref={formRef}
          className="form task-form"
          id={"f-" + prefix}
          onSubmit={submit}
          noValidate
        >
          {step === 0 ? (
            <>
              <h2>{tr("Product information")}</h2>
              {locked && (
                <Note danger>
                  {tr("Buyers currently hold units, so the product details and date are locked.")}
                </Note>
              )}
              {listingPhotos}
              {input("name", tr("Product name"))}
              <Field
                id="wz-cat"
                label={tr("Category")}
                error={errorField === "cat" ? error?.message : undefined}
              >
                <Select
                  id="wz-cat"
                  value={draft.cat}
                  disabled={locked || !!linked}
                  onChange={(event) => set("cat", event.target.value)}
                >
                  <Categories rescue />
                </Select>
              </Field>
              <Field
                id="wz-desc"
                label={tr("Description")}
                error={errorField === "desc" ? error?.message : undefined}
              >
                <textarea
                  id="wz-desc"
                  value={draft.desc}
                  onChange={(event) => set("desc", event.target.value)}
                />
              </Field>
              <h3>{tr("Food rules")}</h3>
              {declarations}
            </>
          ) : step === 1 ? (
            <>
              <h2>{tr("Price and units")}</h2>
              {locked && <Note>{tr("Open reservations keep their agreed price.")}</Note>}
              {pricing}
              {input(
                "qty",
                existing ? tr("Total units on this listing") : tr("Units to offer"),
                "number",
                existing
                  ? Number.isFinite(cap)
                    ? `Minimum ${minimum}, ${tr("maximum")} ${cap}.`
                    : `Minimum ${minimum}.`
                  : tr("Count the units you can set aside."),
              )}
              {existing && +draft.qty > existing.total && (
                <>
                  <Check
                    binding="wz.extra"
                    aria-invalid={errorField === "extra" || undefined}
                    aria-describedby={errorField === "extra" ? checkboxErrorId : undefined}
                    checked={draft.countedExtra}
                    onChange={(event) => set("countedExtra", event.target.checked)}
                  >
                    {tr("I counted and set aside the extra units")}
                  </Check>
                  {errorField === "extra" && errorSummary}
                </>
              )}
            </>
          ) : step === 2 ? (
            <>
              <h2>{tr("Printed date")}</h2>
              <DateTypeFields
                prefix={prefix}
                value={type}
                error={errorField === "expiryType" ? error?.message : undefined}
                disabled={locked || !!linked}
                onChange={(value) => updateDate(expiry, value)}
              />
              <Field
                id="wz-expiry"
                label={tr("Date on the pack")}
                error={errorField === "expiry" ? error?.message : undefined}
              >
                <input
                  id="wz-expiry"
                  type="date"
                  min={todayValue}
                  value={expiry}
                  disabled={locked || !!linked}
                  onChange={(event) => updateDate(event.target.value, type)}
                />
              </Field>
              <h3>{tr("Collection")}</h3>
              {dateField}
              <Disclosure
                title={tr("Hours, location and instructions")}
                forceOpen={!!error && ["pickTo", "instr"].includes(error.field || "")}
              >
                {collection}
              </Disclosure>
            </>
          ) : (
            <>
              <h2>{tr("Review listing")}</h2>
              <div className="prevgrid">
                <Card listing={preview} seller={store} preview />
                <div className="revlist">
                  <p>
                    {units(+draft.qty)} · {rm(+draft.price)} {tr("each")}
                  </p>
                  <p>
                    {type && dateWord(type)} {formatDate(expiry)}
                  </p>
                  <p>{draft.instr}</p>
                </div>
              </div>
            </>
          )}
          {showErrorSummary && errorSummary}
          <div className="wnav">
            {step ? (
              <Button
                act="wzback"
                className="btn sec"
                onClick={() => {
                  setStep(step - 1);
                  setError(undefined);
                }}
              >
                {tr("Back")}
              </Button>
            ) : (
              <Link className="btn sec" to="/listings">
                {tr("Cancel")}
              </Link>
            )}
            <Button type="submit" pending={busy} disabled={photoFilename !== null}>
              {busy
                ? tr("Saving listing…")
                : step < 3
                  ? tr("Continue")
                  : existing
                    ? tr("Save changes")
                    : tr("Publish listing")}
            </Button>
          </div>
        </form>
        <aside className="side-prev" aria-labelledby="listing-preview-heading">
          <h4 id="listing-preview-heading">{tr("Listing preview")}</h4>
          <Card listing={preview} seller={store} preview />
        </aside>
      </div>
    </>
  );
}
