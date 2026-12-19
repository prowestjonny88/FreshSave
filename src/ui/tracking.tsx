import { tr } from "../locale.ts";
import { RESCUE_CATS } from "../data.js";
import { lastCollectionDay, storeTime } from "../domain/time.ts";
import { Select } from "./select.tsx";
import { useLayoutEffect, useRef, useState, type FormEvent } from "react";
import { Link, Navigate, useLocation, useNavigate, useSearchParams } from "react-router";
import type { CatalogueItem, FoodInput, InventoryItem, StockUse } from "../domain/model.ts";
import { inventoryCategories, type InventoryCounts } from "../domain/inventory.ts";
import { daysUntil, storeDay, type DateType } from "../domain/time.ts";
import { gtinOk } from "../domain/barcode.ts";
import {
  Badge,
  Button,
  Categories,
  Confirm,
  DateBadge,
  Disclosure,
  Empty,
  Field,
  Heading,
  Note,
  PageNavigation,
  ProductCell,
  Tabs,
  useFormErrorFocus,
} from "./primitives.tsx";
import { useUI } from "./state.tsx";
import { cameraAvailable } from "../services/vision.ts";
import { Camera } from "./camera.tsx";

export interface FoodDraft {
  id?: string;
  name?: string;
  cat?: string;
  qty?: number;
  expiry?: string;
  expiryType?: DateType;
  date?: string;
  photo?: string | null;
  kind?: string;
  barcode?: string;
  source?: string;
  reservationId?: string;
}
const today = () => storeDay(Date.now());

export function PhotoPicker({
  id,
  label,
  disabled,
  busyLabel,
  filename,
  onPick,
  multiple,
  invalid,
  describedBy,
}: {
  id: string;
  label: string;
  disabled: boolean;
  busyLabel: string;
  filename: string | null;
  onPick: (files: File[]) => void;
  multiple?: boolean;
  invalid?: boolean;
  describedBy?: string;
}) {
  const input = useRef<HTMLInputElement>(null);
  const busy = filename !== null;
  return (
    <div className="photo-control">
      <Button
        className="btn sec photo-picker"
        aria-disabled={disabled || undefined}
        aria-busy={busy || undefined}
        aria-invalid={invalid || undefined}
        aria-describedby={describedBy}
        onClick={() => {
          if (!disabled) input.current?.click();
        }}
      >
        {busy ? (
          <span className="button-spinner" aria-hidden="true" />
        ) : (
          <svg className="ico" viewBox="0 0 24 24" aria-hidden="true">
            <path d="M12 16V4m-5 5 5-5 5 5M5 15v4a1 1 0 0 0 1 1h12a1 1 0 0 0 1-1v-4" />
          </svg>
        )}
        {busy ? busyLabel : label}
      </Button>
      <input
        ref={input}
        id={id}
        type="file"
        accept="image/*"
        multiple={multiple}
        aria-label={label}
        hidden
        disabled={disabled}
        onChange={(event) => {
          const files = Array.from(event.currentTarget.files || []);
          event.currentTarget.value = "";
          if (files.length && !disabled) onPick(files);
        }}
      />
      <small className="photo-filename" role="status">
        {busy && <span className="sr-only">{busyLabel} </span>}
        {filename}
      </small>
    </div>
  );
}

export async function readPhoto(file: File, maxSize = 640): Promise<string> {
  if (/heic|heif/i.test(file.type) || /\.hei[cf]$/i.test(file.name)) {
    const { heicTo } = await import("heic-to/csp");
    const blob = await heicTo({ blob: file, type: "image/jpeg", quality: 0.9 });
    file = new File([blob], "photo.jpg", { type: "image/jpeg" });
  }
  const url = URL.createObjectURL(file);
  try {
    const picture = new Image();
    picture.src = url;
    await picture.decode();
    const scale = Math.min(1, maxSize / Math.max(picture.width, picture.height));
    const canvas = document.createElement("canvas");
    canvas.width = Math.max(1, Math.round(picture.width * scale));
    canvas.height = Math.max(1, Math.round(picture.height * scale));
    const ctx = canvas.getContext("2d");
    if (!ctx) throw new Error(tr("Image too large"));
    ctx.drawImage(picture, 0, 0, canvas.width, canvas.height);
    return canvas.toDataURL("image/jpeg", 0.78);
  } finally {
    URL.revokeObjectURL(url);
  }
}

export function draftFor(record: InventoryItem): FoodDraft {
  return { ...record, date: record.purchased };
}

export function FoodForm({
  draft = {},
  popup = false,
  afterSave,
}: {
  draft?: FoodDraft;
  popup?: boolean;
  afterSave?: (id: string) => void;
}) {
  const { run, close, lockDialog, notify } = useUI();
  const navigate = useNavigate();
  const location = useLocation();
  const prefix = popup ? "man" : "res";
  const [values, setValues] = useState({
    name: draft.name || "",
    cat: draft.cat || "",
    qty: String(draft.qty || 1),
    expiry: draft.expiry || "",
    expiryType: draft.expiryType ?? ("" as DateType | ""),
    date: draft.date || today(),
  });
  const [errors, setErrors] = useState<Record<string, string>>({}),
    [saving, setSaving] = useState(false);
  const formRef = useFormErrorFocus(Object.values(errors).find(Boolean));
  const change = <K extends keyof typeof values>(key: K, value: (typeof values)[K]) => {
    setValues((fields) => ({
      ...fields,
      [key]: value,
    }));
    setErrors((fields) => ({ ...fields, [key]: "" }));
  };
  const title = draft.id ? tr("Edit item") : tr("Add food");
  const input = (
    key: "name" | "qty" | "expiry",
    label: string,
    type = "text",
    hint?: string,
  ) => (
    <Field id={prefix + "-" + key} label={label} error={errors[key]} hint={hint}>
      <input
        id={prefix + "-" + key}
        type={type}
        value={values[key]}
        min={key === "qty" ? 1 : undefined}
        onChange={(event) => change(key, event.target.value)}
      />
    </Field>
  );
  async function submit(event: FormEvent) {
    event.preventDefault();
    if (saving) return;
    if (!values.expiryType || !values.expiry) {
      setErrors(
        values.name.trim().length < 2
          ? { name: tr("Enter the product name.") }
          : !values.cat
            ? { cat: tr("Choose a category.") }
            : !values.expiryType
              ? { expiryType: tr("Choose the date type printed on the pack.") }
              : { expiry: tr("Enter the date printed on the pack.") },
      );
      return;
    }
    const unlock = popup ? lockDialog() : undefined;
    if (popup && !unlock) return;
    setSaving(true);
    const payload: FoodInput & { id?: string; source?: string; reservationId?: string } = {
      ...values,
      confirmed: true,
      expiryType: values.expiryType,
      id: draft.id,
      expectedQty: draft.id ? draft.qty : undefined,
      source: draft.source,
      reservationId: draft.reservationId,
      qty: Number(values.qty),
      kind: draft.kind,
      photo: draft.photo,
      barcode: draft.barcode,
    };
    let currentDialog = true;
    const result = await run("saveFood", payload).finally(() => {
      if (unlock) currentDialog = unlock();
      setSaving(false);
    });
    if (!currentDialog) return;
    if (!result.ok) {
      setErrors({ [result.error.field || "general"]: result.error.message });
      return;
    }
    if (popup) close();
    notify(draft.id ? tr("Changes saved") : tr("Food saved"));
    if (afterSave) afterSave(result.value);
    else if (!popup) navigate("/inventory?new=" + result.value);
    else if (draft.reservationId) navigate("/inventory?item=" + result.value);
    else if (/^\/(scan|reservation)\b/.test(location.pathname))
      navigate("/inventory?new=" + result.value);
  }
  const form = (
    <form
      ref={formRef}
      className={popup ? "task-form" : "form task-form"}
      id={"f-" + prefix}
      noValidate
      onSubmit={submit}
    >
      {input("name", tr("Product name"))}
      <div className="cols">
        <Field id={prefix + "-cat"} label={tr("Category")} error={errors.cat}>
          <Select
            id={prefix + "-cat"}
            value={values.cat}
            onChange={(event) => change("cat", event.target.value)}
          >
            <Categories />
          </Select>
        </Field>
        {input("qty", tr("Quantity"), "number")}
      </div>
      <div className="confirm-date">
        <div className="cd-head">
          <b>{tr("Confirm the date on the pack")}</b>
        </div>
        <div className="cols">
          <Field id={prefix + "-expiryType"} label={tr("Date type")} error={errors.expiryType}>
            <Select
              id={prefix + "-expiryType"}
              data-b={prefix + ".expiryType"}
              value={values.expiryType}
              onChange={(event) => change("expiryType", event.target.value as DateType | "")}
            >
              <option value="">{tr("Choose date type")}</option>
              <option value="best-before">{tr("Best before")}</option>
              <option value="use-by">{tr("Use by")}</option>
            </Select>
          </Field>
          {input("expiry", tr("Date on the pack"), "date")}
        </div>
        <p
          className="note warn"
          id={prefix + "-past"}
          hidden={!values.expiry || daysUntil(values.expiry, Date.now()) >= 0}
        >
          <span>{tr("This date has already passed.")}</span>
        </p>
      </div>
      {errors.general && (
        <p role="alert" className="hot" tabIndex={-1} data-form-error>
          {errors.general}
        </p>
      )}
      <div className={popup ? "macts food-form-actions" : "wnav"}>
        {popup ? (
          <Button className="btn sec" act="mclose" disabled={saving} onClick={close}>
            {tr("Cancel")}
          </Button>
        ) : (
          <Link className="btn sec" to="/scan">
            {tr("Start over")}
          </Link>
        )}
        <Button type="submit" pending={saving}>
          {saving ? tr("Saving…") : draft.id ? tr("Save changes") : tr("Confirm & save")}
        </Button>
      </div>
    </form>
  );
  if (popup)
    return (
      <>
        <h3 id="m-title">{title}</h3>
        {draft.source === "rescue" && (
          <Note>
            {tr("Pre-filled from your pickup record. Check the date on the pack you received.")}
          </Note>
        )}
        {form}
      </>
    );
  return (
    <>
      <Heading title={title} />
      {form}
    </>
  );
}

export function ScanResult() {
  const draft = useLocation().state as FoodDraft | undefined;
  if (!draft) return <Navigate to="/scan" replace />;
  const { name, cat, kind, barcode } = draft;
  return <FoodForm draft={{ name, cat, kind, barcode }} />;
}

export function ProductEntry({
  listing = false,
  manual,
}: {
  listing?: boolean;
  manual?: () => void;
}) {
  const barcode = listing ? "/barcode?for=sell&camera=1" : "/barcode?camera=1";
  return (
    <div
      className="box"
      aria-label={listing ? tr("Add a product to your listing") : tr("Add food to My food")}
    >
      <div className="row-acts scan-actions mt-0">
        <Link className="btn" to={barcode}>
          {tr("Scan barcode")}
        </Link>
        {manual ? (
          <Button act="addmanual" className="btn sec" onClick={manual}>
            {tr("Enter by hand")}
          </Button>
        ) : (
          <Link className="btn sec" to="/sell?entry=manual">
            {tr("Enter by hand")}
          </Link>
        )}
      </div>
    </div>
  );
}

export function Scan() {
  const { dialog } = useUI();
  return (
    <>
      <Heading title={tr("Add food")} group={tr("Track")} />
      <ProductEntry manual={() => dialog(<FoodForm popup />)} />
    </>
  );
}

export function Barcode() {
  const { run, mode } = useUI();
  const navigate = useNavigate();
  const [params] = useSearchParams();
  const listing = params.get("for") === "sell";
  const source = useLocation().state as FoodDraft | undefined;
  const linked = listing && params.get("entry") === "inventory" && !!source?.id;
  const continueLinked = (barcode?: string) =>
    navigate("/sell?entry=inventory", { state: { ...source, barcode } });
  const [code, setCode] = useState(""),
    [outcome, setOutcome] = useState<CatalogueItem | null>(),
    [error, setError] = useState(""),
    [fieldError, setFieldError] = useState("");
  const barcodeField = useRef<HTMLInputElement>(null);
  const [camera, setCamera] = useState(() => params.get("camera") === "1" && cameraAvailable());
  const cameraActive = useRef(camera);
  const [lookingUp, setLookingUp] = useState(false);
  const [savingProduct, setSavingProduct] = useState(false);
  const latestLookup = useRef(0);
  const lookupResult = useRef<HTMLDivElement>(null);
  const shouldFocusResult = useRef(false);
  useLayoutEffect(() => {
    if (lookingUp || !shouldFocusResult.current) return;
    shouldFocusResult.current = false;
    (
      lookupResult.current?.querySelector<HTMLElement>("#bcnew-name") ??
      lookupResult.current?.querySelector<HTMLElement>("h3, [role=alert]") ??
      barcodeField.current
    )?.focus();
  }, [lookingUp, outcome, error]);
  function stopCamera() {
    cameraActive.current = false;
    setCamera(false);
  }
  async function lookup(input: string, fromCamera = false) {
    if (savingProduct || (fromCamera && !cameraActive.current)) return;
    stopCamera();
    shouldFocusResult.current = fromCamera;
    const request = ++latestLookup.current;
    const barcode = input.replace(/\D/g, "");
    setCode(barcode);
    setOutcome(undefined);
    setError("");
    setFieldError("");
    setLookingUp(false);
    if (![8, 12, 13, 14].includes(barcode.length)) {
      setFieldError(tr("Enter 8, 12, 13 or 14 digits."));
      shouldFocusResult.current = false;
      barcodeField.current?.focus();
      return;
    }
    if (!gtinOk(barcode)) {
      setFieldError(tr("That barcode’s check digit doesn’t match."));
      shouldFocusResult.current = false;
      barcodeField.current?.focus();
      return;
    }
    if (linked) {
      continueLinked(barcode);
      return;
    }
    setLookingUp(true);
    const result = await run("findBarcode", { barcode });
    if (request !== latestLookup.current) return;
    setLookingUp(false);
    if (result.ok) setOutcome(result.value);
    else setError(result.error.message);
  }
  function use(item: CatalogueItem) {
    const draft: FoodDraft = {
      name: item.name,
      cat: item.cat,
      kind: item.kind,
      barcode: code,
    };
    navigate(listing ? "/sell?entry=barcode" : "/scan/result", { state: draft });
  }
  if (listing && params.get("entry") === "inventory" && !linked)
    return <Navigate replace to="/inventory" />;
  return (
    <>
      <div className="crumbs">
        <Link to={linked ? "/inventory" : listing ? "/sell" : "/scan"}>{linked ? tr("My food") : listing ? tr("Sell food") : tr("Add food")}</Link> ›
        {tr("Barcode lookup")}
      </div>
      <Heading title={tr(linked ? "Add barcode" : "Barcode lookup")} sub={linked ? source?.name : undefined} />
      <div
        className={
          "bc barcode-workspace" +
          (outcome !== undefined || error || lookingUp ? " has-result" : "")
        }
      >
        <form
          id="f-bc"
          className="box"
          onSubmit={(event) => {
            event.preventDefault();
            void lookup(code);
          }}
        >
          {camera && (
            <Camera
              close={() => {
                stopCamera();
                requestAnimationFrame(() =>
                  document.getElementById("barcode-camera-trigger")?.focus(),
                );
              }}
              onRead={(value) => void lookup(value, true)}
            />
          )}
          {!camera && cameraAvailable() && (
            <Button
              id="barcode-camera-trigger"
              className="btn sec camera-launch"
              disabled={savingProduct}
              onClick={() => {
                cameraActive.current = true;
                setCamera(true);
              }}
            >
              {tr("Scan barcode with camera")}
            </Button>
          )}
          <Field id="bc-code" label={tr("Barcode number")} error={fieldError}>
            <div className="barcode-entry">
              <input
                id="bc-code"
                ref={barcodeField}
                aria-invalid={!!fieldError || undefined}
                aria-describedby={fieldError ? "bc-code-error" : undefined}
                inputMode="numeric"
                maxLength={14}
                value={code}
                disabled={savingProduct}
                onChange={(event) => {
                  latestLookup.current += 1;
                  shouldFocusResult.current = false;
                  setCode(event.target.value);
                  setOutcome(undefined);
                  setError("");
                  setFieldError("");
                  setLookingUp(false);
                }}
              />
              <Button type="submit" pending={lookingUp} disabled={savingProduct}>
                {tr(linked ? "Continue" : "Look up")}
              </Button>
            </div>
          </Field>
          {linked ? (
            <Button className="btn sec mt-3" onClick={() => continueLinked()}>
              {tr("Continue without barcode")}
            </Button>
          ) : listing ? (
            <Link className="btn sec mt-3" to="/sell?entry=manual">
              {tr("Continue without barcode")}
            </Link>
          ) : (
            <Button
              className="btn sec mt-3"
              onClick={() => navigate("/scan/result", { state: {} })}
            >
              {tr("Continue without barcode")}
            </Button>
          )}
          {mode === "demo" && (
            <div className="barcode-examples">
              <p className="mute sm">{tr("Try a sample barcode")}</p>
              <div className="pills">
                {[
                  ["9556041610018", "Dutch Lady Milk"],
                  ["9556001062048", "Milo"],
                  ["9556570310120", "Gardenia Bread"],
                  ["9551234567896", tr("Unregistered item")],
                ].map(([value, label]) => (
                  <Button
                    className="pill"
                    act="bcsample"
                    data-c={value}
                    key={value}
                    disabled={savingProduct}
                    onClick={() => lookup(value)}
                  >
                    {label}
                  </Button>
                ))}
              </div>
            </div>
          )}
        </form>
        <div
          className="barcode-result"
          ref={lookupResult}
          hidden={outcome === undefined && !error && !lookingUp}
        >
          {lookingUp && (
            <div className="box scan-message" role="status">
              {tr("Looking up barcode…")}
            </div>
          )}
          {outcome ? (
            <div className="box bc-res">
              <Badge tone="g">
                {outcome.src === "catalogue" ? tr("In sample catalogue") : tr("Registered product")}
              </Badge>
              <h3 tabIndex={-1}>{outcome.name}</h3>
              <div className="row-acts">
                {listing && !RESCUE_CATS.includes(outcome.cat) ? (
                  <p role="alert">{tr("This category can’t be sold.")}</p>
                ) : (
                  <Button act="bcuse" onClick={() => use(outcome)}>
                    {tr("Use this product")}
                  </Button>
                )}
              </div>
            </div>
          ) : outcome === null ? (
            <form
              className="box bc-res"
              id="f-bcnew"
              onSubmit={async (event) => {
                event.preventDefault();
                if (savingProduct) return;
                const form = new FormData(event.currentTarget);
                setSavingProduct(true);
                setError("");
                const result = await run("saveBarcode", {
                  barcode: code,
                  name: String(form.get("name") || ""),
                  cat: String(form.get("cat") || ""),
                });
                setSavingProduct(false);
                if (result.ok) use(result.value);
                else setError(result.error.message);
              }}
            >
              <Badge tone="y">{tr("Not in the catalogue")}</Badge>
              <h3>{tr("Add this product")}</h3>
              <Field label={tr("Product name")} id="bcnew-name">
                <input id="bcnew-name" name="name" disabled={savingProduct} />
              </Field>
              <Field label={tr("Category")} id="bcnew-cat">
                <Select name="cat" id="bcnew-cat" disabled={savingProduct}>
                  <Categories rescue={listing} />
                </Select>
              </Field>
              <div className="row-acts">
                <Button type="submit" pending={savingProduct}>
                  {savingProduct ? tr("Saving…") : tr("Save product & continue")}
                </Button>
              </div>
            </form>
          ) : null}
          {error && (
            <p role="alert" className="formerr" tabIndex={-1}>
              {error}
            </p>
          )}
        </div>
      </div>
    </>
  );
}

function UseFood({
  item,
  type,
  onUsed,
}: {
  item: InventoryItem;
  type: StockUse;
  onUsed: (qty: number) => void;
}) {
  const { run } = useUI(),
    [qty, setQty] = useState(1);
  const discarding = type === "discarded";
  const singleUnit = item.qty === 1;
  return (
    <Confirm
      title={
        discarding
          ? singleUnit
            ? tr("Discard this item?")
            : tr("How many to discard?")
          : tr("How many used?")
      }
      action={discarding ? tr("Discard") : tr("Mark used")}
      pendingLabel={discarding ? tr("Discarding…") : tr("Saving…")}
      danger={discarding}
      submit={async () => {
        const result = await run("useFood", { id: item.id, type, qty });
        if (result.ok) onUsed(qty);
        return result;
      }}
    >
      <p>
        {item.name}
        {!singleUnit && ` · ${item.qty} ${tr("left")}`}
      </p>
      {singleUnit ? (
        <p>{tr("This will mark it as discarded in your history.")}</p>
      ) : (
        <Field label={discarding ? tr("Units to discard") : tr("Units used")} id="use-n">
          <div className="food-use-quantity flex items-center gap-3">
            <input
              id="use-n"
              className="w-24 min-w-0"
              type="number"
              min={1}
              max={item.qty}
              value={qty}
              onChange={(event) => setQty(Number(event.target.value))}
            />
            <Button
              act="useall"
              className="btn sec min-h-11 shrink-0"
              onClick={() => setQty(item.qty)}
            >
              {tr("All")} {item.qty}
            </Button>
          </div>
        </Field>
      )}
    </Confirm>
  );
}

export function Inventory() {
  const { data, run, dialog, notify } = useUI(),
    [params, setParams] = useSearchParams();
  const query = params.get("q") || "",
    category = params.get("cat") || "",
    sort = params.get("sort") || "exp";
  const table = useRef<HTMLTableElement>(null);
  const fallback = useRef<HTMLDivElement>(null);
  const [focusRequest, setFocusRequest] = useState<{
    id: string;
    candidates: string[];
    previousStatus?: InventoryItem["status"];
    query: string;
  }>();
  const now = Date.now();
  const selected = params.get("item"),
    selectedFood = data.inventory.find((item) => item.id === selected),
    key = selectedFood
      ? selectedFood.status === "active"
        ? "active"
        : "history"
      : params.get("st") || "active",
    soon = ["d1", "d3", "d7"].includes(key);
  const tab = soon ? "d7" : ["history", "expired"].includes(key) ? key : "active";
  const categories = inventoryCategories.find(
    (group) => group.categories[0] === category,
  )?.categories;
  const matches = (item: InventoryItem, filter: string) => {
    if (filter === "history") return item.status !== "active";
    if (filter === "active") return item.status === "active";
    const days = daysUntil(item.expiry, now);
    return (
      item.status === "active" &&
      (filter === "expired" ? days < 0 : days >= 0 && days <= Number(filter.slice(1)))
    );
  };
  const countFor = (filter: keyof InventoryCounts) =>
    data.inventoryCounts?.[filter] ?? data.inventory.filter((item) => matches(item, filter)).length;
  const total = data.inventoryTotal ?? countFor("active");
  const hasTrackedFood = total > 0 || countFor("history") > 0;
  const rows = data.inventory.filter((item) =>
    selected
      ? item.id === selected
      : matches(item, soon ? key : tab) &&
        (key !== "fresh" || daysUntil(item.expiry, now) > 7) &&
        item.name.toLowerCase().includes(query.toLowerCase()) &&
        (!categories || categories.includes(item.cat)),
  );
  if (!data.inventoryCounts)
    rows.sort((a, b) =>
      tab === "history"
        ? (b.closedAt || 0) - (a.closedAt || 0)
        : sort === "name"
          ? a.name.localeCompare(b.name)
          : sort === "qty"
            ? b.qty - a.qty
            : a.expiry.localeCompare(b.expiry),
    );

  function filterParams(name: string, value: string) {
    const next = new URLSearchParams(params);
    next.delete("offset");
    next.delete("item");
    next.delete("new");
    if (value) next.set(name, value);
    else next.delete(name);
    return next;
  }

  function setFilter(name: string, value: string) {
    setParams(filterParams(name, value), { replace: name === "q" });
  }
  useLayoutEffect(() => {
    if (!focusRequest) return;
    const current = data.inventory.find((record) => record.id === focusRequest.id);
    if (
      focusRequest.query === params.toString() &&
      (focusRequest.previousStatus
        ? current?.status === focusRequest.previousStatus
        : current?.status !== "active")
    )
      return;
    const rendered = Array.from(
      table.current?.querySelectorAll<HTMLTableRowElement>("tr[data-food-id]") ?? [],
    );
    const target = focusRequest.candidates
      .map((id) => rendered.find((row) => row.dataset.foodId === id))
      .find(Boolean);
    (
      target?.querySelector<HTMLElement>(".acts-cell > button") ??
      fallback.current?.querySelector<HTMLElement>(".tab.on")
    )?.focus();
    setFocusRequest(undefined);
  }, [data.inventory, focusRequest, params]);

  function focusAfterRemoval(item: InventoryItem) {
    const index = rows.findIndex((row) => row.id === item.id);
    setFocusRequest({
      id: item.id,
      candidates: [
        item.id,
        ...rows.slice(index + 1).map((row) => row.id),
        ...rows
          .slice(0, index)
          .reverse()
          .map((row) => row.id),
      ],
      previousStatus: item.status,
      query: params.toString(),
    });
  }
  function reportUse(item: InventoryItem, type: StockUse, qty: number) {
    if (qty === item.qty) focusAfterRemoval(item);
    const noticeKey = "food:" + item.id;
    if (type === "discarded") {
      notify(item.name + " marked discarded", undefined, noticeKey);
      return;
    }
    notify(
      item.name + " marked used",
      async () => {
        const result = await run("undoFood", { id: item.id });
        if (result.ok)
          setFocusRequest({ id: item.id, candidates: [item.id], query: params.toString() });
        else notify(result.error.message);
      },
      noticeKey,
    );
  }
  async function useFood(item: InventoryItem, type: StockUse) {
    if (item.qty > 1 || type === "discarded") {
      dialog(<UseFood item={item} type={type} onUsed={(qty) => reportUse(item, type, qty)} />);
      return;
    }
    const result = await run("useFood", { id: item.id, type, qty: 1 });
    if (result.ok) reportUse(item, type, 1);
    else notify(result.error.message);
  }
  return (
    <>
      <Heading
        title={tr("My food")}
        sub={tr(`Total: ${total} ${total === 1 ? "item" : "items"}`)}
        action={
          <div className="flex flex-wrap gap-2 justify-end w-full">
            <Link className="btn sec" to="/sell">
              {tr("Sell food")}
            </Link>
            <Link className="btn" to="/scan">
              {tr("Add food")}
            </Link>
          </div>
        }
      />
      {selected && (
        <Link className="link" to="/inventory">
          {tr("View all food")}
        </Link>
      )}
      <div ref={fallback}>
        <Tabs
          scrollActive
          items={(
            [
              ["active", tr("All")],
              ["d7", tr("Use soon")],
              ["expired", tr("Past date")],
              ["history", tr("Used & discarded")],
            ] as const
          ).map(([id, label]) => ({
            label,
            active: tab === id,
            count: countFor(id),
            to: "/inventory?" + filterParams("st", id),
          }))}
        />
      </div>
      {!selected && (hasTrackedFood || query || category) && (
        <div className="tbar">
          <div className="tsearch">
            <input
              type="search"
              id="inv-q"
              aria-label={tr("Search your food")}
              placeholder={tr("Search your food")}
              value={query}
              onChange={(event) => setFilter("q", event.target.value)}
            />
          </div>
          <Disclosure title={tr("Filter & sort")} className="flat">
            <label>
              {tr("Category")}
              <Select
                className="sel"
                value={category}
                onChange={(event) => setFilter("cat", event.target.value)}
              >
                <option value="">{tr("All categories")}</option>
                {inventoryCategories.map(({ label, categories: [id] }) => (
                  <option key={id} value={id}>
                    {label}
                  </option>
                ))}
              </Select>
            </label>
            {tab !== "history" && (
              <label>
                {tr("Sort by")}
                <Select
                  className="sel"
                  value={sort}
                  onChange={(event) => setFilter("sort", event.target.value)}
                >
                  <option value="exp">{tr("Printed date (soonest first)")}</option>
                  <option value="name">{tr("Name A–Z")}</option>
                  <option value="qty">{tr("Quantity")}</option>
                </Select>
              </label>
            )}
          </Disclosure>
        </div>
      )}
      {rows.length ? (
        <div className="tblwrap">
          <table className="tbl inv" ref={table}>
            <thead>
              <tr>
                <th>{tr("Product")}</th>
                {tab === "history" ? (
                  <th>{tr("Status")}</th>
                ) : (
                  <>
                    <th>{tr("Left")}</th>
                    <th>{tr("Date on pack")}</th>
                    <th>
                      <span className="sr-only">{tr("Actions")}</span>
                    </th>
                  </>
                )}
              </tr>
            </thead>
            <tbody>
              {rows.map((item) => {
                const pastUseBy = item.expiryType === "use-by" && daysUntil(item.expiry, now) < 0;
                return (
                  <tr
                    data-food-id={item.id}
                    onClick={(event) => {
                      if (
                        item.status === "active" &&
                        !(event.target as Element).closest("a,button,input")
                      )
                        dialog(<FoodForm popup draft={draftFor(item)} />);
                    }}
                    onKeyDown={(event) => {
                      if (
                        event.target === event.currentTarget &&
                        ["Enter", " "].includes(event.key) &&
                        item.status === "active"
                      ) {
                        event.preventDefault();
                        dialog(<FoodForm popup draft={draftFor(item)} />);
                      }
                    }}
                    tabIndex={item.status === "active" ? 0 : undefined}
                    aria-label={item.status === "active" ? tr("Edit") + " " + item.name : undefined}
                    className={
                      params.get("new") === item.id || selected === item.id ? "hl" : undefined
                    }
                    key={item.id}
                  >
                    <ProductCell item={item} />
                    {item.status === "active" ? (
                      <>
                        <td data-l={tr("Left")}>
                          <b>{item.qty}</b>
                          {item.initial > item.qty && (
                            <span className="mute sm"> {tr("of")} {item.initial}</span>
                          )}
                        </td>
                        <td data-l={tr("Date on pack")}>
                          <DateBadge expiry={item.expiry} type={item.expiryType} />
                        </td>
                        <td data-l="" className="act-c">
                          <div className="acts-cell tight">
                            <Button
                              className={pastUseBy ? "ibtn" : "ibtn go"}
                              act="invdone"
                              data-id={item.id}
                              data-s="consumed"
                              onClick={() => useFood(item, "consumed")}
                            >
                              {tr("Used")}
                            </Button>
                            {RESCUE_CATS.includes(item.cat) &&
                              item.qty > 0 &&
                              storeTime(lastCollectionDay(item.expiry, item.expiryType), "23:59") >=
                                now + 1800000 && (
                                <Link
                                  className="ibtn sell-stock"
                                  to={item.barcode ? "/sell?entry=inventory" : "/barcode?for=sell&entry=inventory"}
                                  state={draftFor(item)}
                                >
                                  {tr("Sell")}
                                </Link>
                              )}
                            <Button
                              className={"ibtn icon d" + (pastUseBy ? " discard-priority" : "")}
                              act="invdone"
                              data-id={item.id}
                              data-s="discarded"
                              aria-label={`${tr("Discard")} ${item.name}`}
                              title={tr("Discard")}
                              onClick={() => useFood(item, "discarded")}
                            >
                              <svg className="ico sm" viewBox="0 0 24 24" aria-hidden="true">
                                <path d="M3 6h18M9 6V3h6v3m4 0-1 14H6L5 6m5 4v6m4-6v6" />
                              </svg>
                            </Button>
                          </div>
                          {item.log.at(-1)?.type === "consumed" && (
                            <Button
                              className="link sm inv-undo"
                              act="invundo"
                              onClick={async (event) => {
                                const primary =
                                  event.currentTarget.parentElement?.querySelector("button");
                                const result = await run("undoFood", { id: item.id });
                                if (result.ok) {
                                  primary?.focus();
                                  notify(tr("Last change undone"), undefined, "food:" + item.id);
                                } else notify(result.error.message);
                              }}
                            >
                              {tr("Undo last change")}
                            </Button>
                          )}
                        </td>
                      </>
                    ) : (
                      <td data-l={tr("Status")}>
                        <div className="history-status">
                          <Badge>{item.status === "consumed" ? tr("Used") : tr("Discarded")}</Badge>
                          <Button className="link delete-history" act="deletefood" data-id={item.id} onClick={() =>
                            dialog(<Confirm title={tr("Delete this food record?")} action={tr("Delete")} danger submit={async () => {
                              const result = await run("deleteFood", { id: item.id });
                              if (result.ok) {
                                focusAfterRemoval(item);
                                if (selected) setParams({st: "history"});
                                notify(tr("Food record deleted"), undefined, "food:" + item.id);
                              }
                              return result;
                            }}>{tr("This permanently deletes the item from My food.")}</Confirm>)
                          }>{tr("Delete")}</Button>
                        </div>
                      </td>
                    )}
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      ) : (
        <Empty
          title={hasTrackedFood ? tr("Nothing here right now.") : tr("Nothing tracked yet")}
          text={hasTrackedFood ? undefined : tr("Add food to track the dates on your packs.")}
        />
      )}
      {!selected && <PageNavigation />}
      <p className="hintline">
        {tr("Reminders appear in FreshSave.")} <Link to="/profile">{tr("Change preferences")}</Link>
      </p>
    </>
  );
}
