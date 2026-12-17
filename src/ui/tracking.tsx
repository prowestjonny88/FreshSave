import { Select } from "./select.tsx";
import { useEffect, useLayoutEffect, useRef, useState, type FormEvent } from "react";
import { Link, Navigate, useLocation, useNavigate, useSearchParams } from "react-router";
import { SCAN_SAMPLES } from "../data.js";
import type { Batch, CatalogueItem, FoodInput, InventoryItem, StockUse } from "../domain/model.ts";
import { inventoryCategories, type InventoryCounts } from "../domain/inventory.ts";
import { daysUntil, shiftDay, storeDay, type DateType } from "../domain/time.ts";
import { gtinOk } from "../domain/barcode.ts";
import {
  Badge,
  Button,
  Categories,
  Check,
  Confirm,
  DateBadge,
  DateTypeFields,
  Disclosure,
  Empty,
  Field,
  formatDate,
  Heading,
  Note,
  PageNavigation,
  Picture,
  ProductCell,
  Tabs,
  useFormErrorFocus,
} from "./primitives.tsx";
import { useUI } from "./state.tsx";
import { cameraAvailable, readExpiry, readPhotoBarcode, type PackCapture } from "../services/vision.ts";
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
  detection?: "success" | "uncertain" | "failed" | "barcode";
  suggested?: string;
  expiryMonth?: string;
  labelError?: string;
  scanSource?: "label";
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
  if (!file.type.startsWith("image/")) throw new Error("Choose an image file.");
  const url = URL.createObjectURL(file);
  try {
    const picture = new Image();
    picture.src = url;
    await picture.decode();
    const scale = Math.min(1, maxSize / Math.max(picture.width, picture.height));
    const canvas = document.createElement("canvas");
    canvas.width = Math.max(1, Math.round(picture.width * scale));
    canvas.height = Math.max(1, Math.round(picture.height * scale));
    canvas.getContext("2d")?.drawImage(picture, 0, 0, canvas.width, canvas.height);
    return canvas.toDataURL("image/jpeg", 0.78);
  } finally {
    URL.revokeObjectURL(url);
  }
}

export function draftFor(record: InventoryItem | Batch): FoodDraft {
  return { ...record, date: "purchased" in record ? record.purchased : record.recorded };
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
  const { data, mode, run, close, lockDialog, notify, readLabel } = useUI(),
    navigate = useNavigate();
  const location = useLocation();
  const [picture, setPicture] = useState(draft.photo);
  const [photoError, setPhotoError] = useState(draft.labelError || "");
  const [labelRead, setLabelRead] = useState(draft.scanSource === "label");
  const [readingFilename, setReadingFilename] = useState<string | null>(null);
  const photoRequest = useRef<AbortController | null>(null);
  useEffect(() => () => photoRequest.current?.abort(), []);
  const photoBusy = readingFilename !== null;
  const prefix = popup ? "man" : "res",
    retailer = data.session?.user.role === "retailer";
  const [values, setValues] = useState({
    name: draft.name || "",
    cat: draft.cat || "",
    qty: String(draft.qty || 1),
    expiry: draft.expiry || "",
    expiryType: draft.expiryType ?? ("" as DateType | ""),
    date: draft.date || today(),
    confirmed: false,
  });
  const [errors, setErrors] = useState<Record<string, string>>({}),
    [saving, setSaving] = useState(false);
  const formRef = useFormErrorFocus(Object.values(errors).find(Boolean));
  const [detection, setDetection] = useState(draft.detection),
    [suggested, setSuggested] = useState(draft.suggested);
  const [scannedMonth, setScannedMonth] = useState(draft.expiryMonth);
  const rereadLabel = !retailer && (draft.detection === "barcode" || draft.scanSource === "label");
  async function reviewPhoto(file: File) {
    const request = new AbortController();
    photoRequest.current?.abort();
    photoRequest.current = request;
    setPhotoError("");
    setReadingFilename(file.name);
    if (rereadLabel) {
      setLabelRead(true);
      setDetection(undefined);
      setSuggested("");
      setScannedMonth(undefined);
      setPicture(null);
      setValues((fields) => ({ ...fields, expiry: "", expiryType: "", confirmed: false }));
      setErrors((fields) => ({ ...fields, expiry: "", expiryType: "", ok: "" }));
    }
    try {
      const image = await readPhoto(file, rereadLabel ? 1600 : 640);
      if (request.signal.aborted) return;
      setPicture(image);
      if (!rereadLabel) return;
      const result = await (readLabel ? readLabel(image, request.signal) : readExpiry(image));
      if (request.signal.aborted) return;
      setDetection(result.detection);
      setSuggested(result.date);
      setScannedMonth(result.month);
      if (result.detection === "success") {
        setValues((fields) =>
          fields.expiry || fields.expiryType
            ? fields
            : { ...fields, expiry: result.date, expiryType: result.type ?? "", confirmed: false },
        );
      }
    } catch (error) {
      if (request.signal.aborted) return;
      setPhotoError(
        rereadLabel && readLabel && error instanceof Error
          ? error.message
          : rereadLabel
          ? "Could not read the date label. Try another photo or enter the date by hand."
          : "Could not open that image. Try another photo.",
      );
    } finally {
      if (photoRequest.current === request) {
        photoRequest.current = null;
        setReadingFilename(null);
      }
    }
  }
  const change = <K extends keyof typeof values>(key: K, value: (typeof values)[K]) => {
    setValues((fields) => ({
      ...fields,
      [key]: value,
      ...(["expiry", "expiryType"].includes(key) ? { confirmed: false } : {}),
    }));
    setErrors((fields) => ({ ...fields, [key]: "" }));
  };
  const title = draft.id ? "Edit item" : retailer ? "Record a batch by hand" : "Add food by hand";
  const input = (
    key: "name" | "qty" | "expiry" | "date",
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
        max={key === "date" ? today() : undefined}
        onChange={(event) => change(key, event.target.value)}
      />
    </Field>
  );
  async function submit(event: FormEvent) {
    event.preventDefault();
    if (saving || photoBusy) return;
    if (!values.expiryType || !values.expiry) {
      setErrors(
        values.name.trim().length < 2
          ? { name: "Enter the product name." }
          : !values.cat
            ? { cat: "Choose a category." }
            : !values.expiryType
              ? { expiryType: "Choose the date type printed on the pack." }
              : { expiry: scannedMonth ? "Enter the full date, including the day." : "Enter the date printed on the pack." },
      );
      return;
    }
    const unlock = popup ? lockDialog() : undefined;
    if (popup && !unlock) return;
    setSaving(true);
    const payload: FoodInput & { id?: string; source?: string; reservationId?: string } = {
      ...values,
      expiryType: values.expiryType,
      id: draft.id,
      source: draft.source,
      reservationId: draft.reservationId,
      qty: Number(values.qty),
      kind: draft.kind,
      photo: picture,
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
    notify(draft.id ? "Changes saved" : retailer ? "Batch recorded" : "Food saved");
    if (afterSave) afterSave(result.value);
    else if (!popup)
      navigate(retailer ? "/batch/" + result.value : "/inventory?new=" + result.value);
    else if (draft.reservationId) navigate("/inventory?item=" + result.value);
    else if (/^\/(scan|reservation)\b/.test(location.pathname))
      navigate(retailer ? "/batches" : "/inventory?new=" + result.value);
  }
  const form = (
    <form
      ref={formRef}
      className={popup ? "task-form" : "form task-form"}
      id={"f-" + prefix}
      noValidate
      onSubmit={submit}
    >
      {!popup && <h2>{retailer ? "Batch details" : "Food details"}</h2>}
      {input("name", "Product name")}
      <div className="cols">
        <Field id={prefix + "-cat"} label="Category" error={errors.cat}>
          <Select
            id={prefix + "-cat"}
            value={values.cat}
            onChange={(event) => change("cat", event.target.value)}
          >
            <Categories />
          </Select>
        </Field>
        {input("qty", retailer ? "Quantity received" : "Quantity", "number")}
      </div>
      <div className="confirm-date">
        <div className="cd-head">
          <b>Confirm the date on the pack</b>
        </div>
        <div className={retailer ? undefined : "cols"}>
          {retailer ? (
            <DateTypeFields
              prefix={prefix}
              value={values.expiryType}
              error={errors.expiryType}
              onChange={(value) => change("expiryType", value)}
            />
          ) : (
            <Field id={prefix + "-expiryType"} label="Date type" error={errors.expiryType}>
              <Select
                id={prefix + "-expiryType"}
                data-b={prefix + ".expiryType"}
                value={values.expiryType}
                onChange={(event) => change("expiryType", event.target.value as DateType | "")}
              >
                <option value="">Choose the wording on the pack</option>
                <option value="best-before">Best before</option>
                <option value="use-by">Use by</option>
              </Select>
            </Field>
          )}
          {input(
            "expiry",
            "Date on the pack",
            "date",
            suggested && !labelRead
              ? "Suggested: " + formatDate(suggested)
              : retailer
                ? "Enter the date printed on the package."
                : undefined,
          )}
        </div>
        {suggested && suggested !== values.expiry && (
          <Button act="usesuggest" className="link sm" onClick={() => change("expiry", suggested)}>
            Use this date
          </Button>
        )}
        <p
          className="note warn"
          id={prefix + "-past"}
          hidden={!values.expiry || daysUntil(values.expiry, Date.now()) >= 0}
        >
          <span>This date has already passed.</span>
        </p>
        <Check
          binding={prefix + ".ok"}
          disabled={rereadLabel && photoBusy}
          aria-invalid={!!errors.ok || undefined}
          aria-describedby={errors.ok ? prefix + "-confirmation-error" : undefined}
          checked={values.confirmed}
          onChange={(event) => change("confirmed", event.target.checked)}
        >
          I have checked this date and its type against the pack
        </Check>
        {errors.ok && (
          <p id={prefix + "-confirmation-error"} role="alert" className="hot">
            {errors.ok}
          </p>
        )}
      </div>
      <Disclosure
        title={"More details · " + (retailer ? "date recorded" : "purchase date")}
        className="flat"
        forceOpen={!!errors.date}
      >
        {input("date", retailer ? "Date recorded" : "Purchase date", "date")}
      </Disclosure>
      {errors.general && (
        <p role="alert" className="hot" tabIndex={-1} data-form-error>
          {errors.general}
        </p>
      )}
      <div className={popup ? "macts food-form-actions" : "wnav"}>
        {popup ? (
          <Button className="btn sec" act="mclose" disabled={saving} onClick={close}>
            Cancel
          </Button>
        ) : (
          <Link className="btn sec" to="/scan">
            Start over
          </Link>
        )}
        <Button type="submit" pending={saving} disabled={photoBusy}>
          {saving ? "Saving…" : draft.id ? "Save changes" : "Confirm & save"}
        </Button>
      </div>
    </form>
  );
  if (popup)
    return (
      <>
        <h3 id="m-title">{title}</h3>
        {draft.source === "rescue" && (
          <Note>Pre-filled from your pickup record. Check the date on the pack you received.</Note>
        )}
        {form}
      </>
    );
  const monthLabel = scannedMonth && new Intl.DateTimeFormat("en-MY", {
    month: "long",
    year: "numeric",
    timeZone: "UTC",
  }).format(new Date(scannedMonth + "-01T00:00:00Z"));
  const resultText = {
    success: labelRead ? "Date read from photo" : "Simulated reading: a date was found",
    uncertain: !labelRead
      ? "Simulated reading: the date is unclear"
      : suggested
        ? `Suggested date: ${formatDate(suggested)}`
        : monthLabel
          ? `${monthLabel} · day missing`
          : "Date unclear. Check the pack.",
    failed: labelRead
      ? "No complete date found. Enter it from the pack."
      : "Simulated reading: no date found",
    barcode: retailer ? "Product identified. Enter the date printed on this batch." : "Product identified by barcode",
  };
  const labelNeedsRetry =
    Boolean(photoError) || (labelRead && (detection === "failed" || detection === "uncertain"));
  return (
    <>
      <div className="crumbs">
        <Link to="/scan">{retailer ? "Add stock" : "Scan food"}</Link> › Confirm details
      </div>
      <Heading
        title="Confirm before saving"
        sub="Check every detail against the pack."
        group="Track"
      />
      <div className="result">
        <aside className="box scan-review" aria-label="Scan result">
          {detection && (
            <div
              className={
                "scan-message " +
                (detection === "failed" || detection === "uncertain" ? "scan-message-warn" : "")
              }
              role="status"
            >
              <strong>{detection && resultText[detection]}</strong>
              {labelRead && monthLabel && (
                <span>The scan found a month and year. Check the pack for a day. FreshSave needs a full date to save.</span>
              )}
              {labelRead && detection === "uncertain" && suggested && (
                <span>Check this date and choose the wording printed on the pack.</span>
              )}
            </div>
          )}
          {picture && (
            <div className="res-img">
              <Picture
                alt={rereadLabel ? "Photo of the printed date" : "Attached product photo"}
                src={picture}
              />
            </div>
          )}
          <div className="row-acts scan-actions">
            {labelRead && detection === "uncertain" && suggested && values.expiry !== suggested && (
              <Button
                className="btn sec"
                onClick={() => {
                  change("expiry", suggested);
                  document.getElementById(prefix + "-expiry")?.focus();
                }}
              >
                Use suggested date
              </Button>
            )}
            <PhotoPicker
              id={draft.detection === "barcode" ? "barcode-label" : "scan-file"}
              label={
                labelNeedsRetry
                  ? "Try another photo"
                  : picture
                    ? rereadLabel
                      ? "Replace date photo"
                      : "Replace photo"
                    : rereadLabel
                      ? "Read date from photo"
                      : "Attach a photo"
              }
              disabled={photoBusy || saving}
              busyLabel={rereadLabel ? "Reading date…" : "Opening photo…"}
              filename={readingFilename}
              onPick={([file]) => reviewPhoto(file)}
            />
            {rereadLabel && photoBusy && (
              <Button
                className="btn sec"
                onClick={() => {
                  photoRequest.current?.abort();
                  photoRequest.current = null;
                  setReadingFilename(null);
                  document.getElementById(prefix + "-expiry")?.focus();
                }}
              >
                Enter date by hand
              </Button>
            )}
            {rereadLabel && detection === "barcode" && mode === "demo" && (
              <Button
                className="btn sec"
                act="scanlabel"
                disabled={photoBusy}
                onClick={() => {
                  const date = shiftDay(today(), 5);
                  setSuggested(date);
                  change("expiry", date);
                  setDetection("success");
                }}
              >
                Use a sample date
              </Button>
            )}
          </div>
          {photoError && (
            <p className="formerr" role="alert">
              {photoError}
            </p>
          )}
        </aside>
        {form}
      </div>
    </>
  );
}

export function ScanResult() {
  const draft = useLocation().state as FoodDraft | undefined;
  return draft ? <FoodForm draft={draft} /> : <Navigate to="/scan" replace />;
}

export function Scan() {
  const { data, dialog, run, mode, readLabel: extractLabel } = useUI();
  const navigate = useNavigate();
  const retailer = data.session?.user.role === "retailer";
  const [camera, setCamera] = useState(false);
  const [readingFilename, setReadingFilename] = useState<string | null>(null);
  const reading = readingFilename !== null;
  const [error, setError] = useState("");
  const activeRead = useRef<AbortController | null>(null);
  useEffect(() => () => activeRead.current?.abort(), []);
  function abandonReading() {
    activeRead.current?.abort();
    activeRead.current = null;
    setReadingFilename(null);
    setError("");
  }
  function closeCamera() {
    setCamera(false);
    requestAnimationFrame(() => document.getElementById("date-camera-trigger")?.focus());
  }
  async function readLabel(image: PackCapture | File) {
    if (activeRead.current) return;
    const request = new AbortController();
    activeRead.current = request;
    const upload = image instanceof File;
    setReadingFilename(upload ? image.name : "");
    setCamera(false);
    if (!upload)
      requestAnimationFrame(() =>
        document.querySelector<HTMLButtonElement>(".label-scan .photo-picker")?.focus(),
      );
    setError("");
    try {
      const photo = upload ? await readPhoto(image, 1600) : image.photo;
      if (request.signal.aborted) return;
      const dateImage = upload ? photo : image.dateImage;
      const [reading, barcode] = await Promise.all([
        (extractLabel ? extractLabel(dateImage, request.signal) : readExpiry(dateImage, { guided: !upload }))
          .then((date) => ({ date, error: "" }), (cause: unknown) => ({
            date: undefined,
            error: extractLabel && cause instanceof Error ? cause.message : "Could not read the date. Try another photo or enter it by hand.",
          })),
        readPhotoBarcode(photo).catch(() => undefined),
      ]);
      if (request.signal.aborted) return;
      const lookup = barcode ? await run("findBarcode", { barcode }) : undefined;
      if (request.signal.aborted) return;
      const item = lookup?.ok ? lookup.value : undefined;
      const { date, error } = reading;
      if (!date && !barcode) {
        setError(error);
        return;
      }
      navigate("/scan/result", {
        state: {
          scanSource: "label",
          detection: date?.detection ?? "barcode",
          expiryType: date?.type ?? undefined,
          expiry: date?.detection === "success" ? date.date : "",
          suggested: date?.date,
          expiryMonth: date?.month,
          labelError: error,
          barcode,
          name: item?.name,
          cat: item?.cat,
          kind: item?.kind,
          photo,
        } satisfies FoodDraft,
      });
    } catch {
      if (!request.signal.aborted)
        setError("Could not read the date. Try another photo or enter it by hand.");
    } finally {
      if (activeRead.current === request) {
        activeRead.current = null;
        setReadingFilename(null);
      }
    }
  }
  function trySample(sample: (typeof SCAN_SAMPLES)[number]) {
    abandonReading();
    const suggested = sample.exp === null ? "" : shiftDay(today(), sample.exp);
    const draft: FoodDraft = {
      name: sample.name,
      cat: sample.cat,
      kind: sample.kind,
      qty: 1,
      detection: sample.result as FoodDraft["detection"],
      expiryType: sample.et as DateType,
      expiry: sample.result === "success" ? suggested : "",
      suggested,
    };
    navigate("/scan/result", { state: draft });
  }

  if (retailer)
    return (
      <>
        <Heading title="Add stock" group="Track" />
        <section className="box" aria-labelledby="stock-scan-title">
          <h2 id="stock-scan-title">Find a product by barcode</h2>
          <p>Scan or enter the barcode, then record the date printed on this batch.</p>
          <div className="row-acts scan-actions">
            <Link className="btn" to="/barcode">Scan or enter barcode</Link>
            <Button act="addmanual" className="btn sec" onClick={() => dialog(<FoodForm popup />)}>
              Enter by hand
            </Button>
          </div>
        </section>
      </>
    );
  const canUseCamera = cameraAvailable();
  const uploadDatePhoto = (
    <PhotoPicker
      id="label-photo"
      label={error ? "Try another photo" : "Upload date photo"}
      disabled={reading}
      busyLabel="Reading date…"
      filename={readingFilename}
      onPick={([file]) => readLabel(file)}
    />
  );
  const lookupBarcode = (
    <Link className="link inline-flex min-h-11 items-center" to="/barcode">
      Look up a barcode
    </Link>
  );
  return (
    <>
      <Heading title="Add food" group="Track" />
      <section className="box label-scan" aria-label="Ways to add food">
        {camera && <Camera kind="photo" onRead={readLabel} close={closeCamera} />}
        <div className="row-acts scan-actions mt-0">
          {!camera && (canUseCamera ? (
            <Button
              id="date-camera-trigger"
              disabled={reading}
              onClick={() => {
                abandonReading();
                setCamera(true);
              }}
            >
              Scan a pack
            </Button>
          ) : uploadDatePhoto)}
          <Button
            act="addmanual"
            className="btn sec"
            onClick={() => {
              abandonReading();
              setCamera(false);
              dialog(<FoodForm popup />);
            }}
          >
            Enter by hand
          </Button>
        </div>
        {error && <p className="formerr" role="alert">{error}</p>}
        {canUseCamera ? (
          <Disclosure
            title="Use a photo or barcode"
            className="flat scan-options w-fit max-w-full [&>summary]:min-h-11"
            forceOpen={reading || Boolean(error)}
          >
            <div className="row-acts scan-actions items-center">
              {uploadDatePhoto}
              {lookupBarcode}
            </div>
          </Disclosure>
        ) : lookupBarcode}
      </section>
      {mode === "demo" && (
        <section className="box sample-scan" aria-labelledby="sample-scan-title">
          <h2 id="sample-scan-title">Try a sample scan</h2>
          <p>Simulated scanning. Choose a sample, then check its date before saving.</p>
          <div className="row-acts">
            {SCAN_SAMPLES.map((sample) => (
              <Button
                className="btn sec"
                key={sample.id}
                act="scan-sample"
                data-id={sample.id}
                onClick={() => trySample(sample)}
              >
                {
                  { success: "Clear date", uncertain: "Blurry date", failed: "Missing date" }[
                    sample.result
                  ]
                }
              </Button>
            ))}
          </div>
        </section>
      )}
    </>
  );
}

export function Barcode() {
  const { run, data } = useUI(),
    navigate = useNavigate();
  const retailer = data.session?.user.role === "retailer";
  const [code, setCode] = useState(""),
    [outcome, setOutcome] = useState<CatalogueItem | null>(),
    [error, setError] = useState(""),
    [fieldError, setFieldError] = useState("");
  const barcodeField = useRef<HTMLInputElement>(null);
  const [camera, setCamera] = useState(false);
  const cameraActive = useRef(false);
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
      setFieldError("Enter 8, 12, 13 or 14 digits.");
      shouldFocusResult.current = false;
      barcodeField.current?.focus();
      return;
    }
    if (!gtinOk(barcode)) {
      setFieldError("That barcode’s check digit doesn’t match.");
      shouldFocusResult.current = false;
      barcodeField.current?.focus();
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
      detection: "barcode",
    };
    navigate("/scan/result", { state: draft });
  }
  return (
    <>
      <div className="crumbs">
        <Link to="/scan">{retailer ? "Add stock" : "Add food"}</Link> › Barcode lookup
      </div>
      <Heading
        title="Barcode lookup"
        sub="Scan or enter the barcode to find the product. You’ll check the date next."
        group="Track"
      />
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
              kind="barcode"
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
              Scan barcode with camera
            </Button>
          )}
          <Field id="bc-code" label="Barcode number" error={fieldError}>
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
                Look up
              </Button>
            </div>
          </Field>
          <div className="barcode-examples">
            <p className="mute sm">Try a sample barcode</p>
            <div className="pills">
              {[
                ["9556041610018", "Dutch Lady Milk"],
                ["9556001062048", "Milo"],
                ["9556570310120", "Gardenia Bread"],
                ["9551234567896", "Unregistered item"],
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
          <Disclosure title="About this catalogue" className="flat">
            <p>Sample products plus your registered items. The barcode check digit is validated.</p>
          </Disclosure>
        </form>
        <div
          className="barcode-result"
          ref={lookupResult}
          hidden={outcome === undefined && !error && !lookingUp}
        >
          {lookingUp && (
            <div className="box scan-message" role="status">
              Looking up barcode…
            </div>
          )}
          {outcome ? (
            <div className="box bc-res">
              <Badge tone="g">
                {outcome.src === "catalogue" ? "In sample catalogue" : "Registered product"}
              </Badge>
              <h3 tabIndex={-1}>{outcome.name}</h3>
              <div className="row-acts">
                <Button act="bcuse" onClick={() => use(outcome)}>
                  {retailer ? "Continue" : "Use this product"}
                </Button>
                <Button
                  act="bcwrong"
                  className="btn sec"
                  onClick={() => {
                    setOutcome(undefined);
                    barcodeField.current?.focus();
                    barcodeField.current?.select();
                  }}
                >
                  Edit barcode
                </Button>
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
              <Badge tone="y">Not in the catalogue</Badge>
              <h3>Add this product</h3>
              <Field label="Product name" id="bcnew-name">
                <input id="bcnew-name" name="name" disabled={savingProduct} />
              </Field>
              <Field label="Category" id="bcnew-cat">
                <Select name="cat" id="bcnew-cat" disabled={savingProduct}>
                  <Categories />
                </Select>
              </Field>
              <div className="row-acts">
                <Button type="submit" pending={savingProduct}>
                  {savingProduct ? "Saving…" : "Save product & continue"}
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
        discarding ? (singleUnit ? "Discard this item?" : "How many to discard?") : "How many used?"
      }
      action={discarding ? "Discard" : "Mark used"}
      pendingLabel={discarding ? "Discarding…" : "Saving…"}
      danger={discarding}
      submit={async () => {
        const result = await run("useFood", { id: item.id, type, qty });
        if (result.ok) onUsed(qty);
        return result;
      }}
    >
      <p>
        {item.name}
        {!singleUnit && ` · ${item.qty} left`}
      </p>
      {singleUnit ? (
        <p>This will mark it as discarded in your history.</p>
      ) : (
        <Field label={discarding ? "Units to discard" : "Units used"} id="use-n">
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
              All {item.qty}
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
        title="My food"
        sub={`Total: ${total} ${total === 1 ? "item" : "items"}`}
        action={
          <div className="flex flex-wrap gap-2">
            <Link className="btn sec" to="/sell">Sell food</Link>
            <Link className="btn" to="/scan">Add food</Link>
          </div>
        }
      />
      {selected && (
        <Link className="link" to="/inventory">
          View all food
        </Link>
      )}
      <div ref={fallback}>
        <Tabs
          items={(
            [
              ["active", "All"],
              ["d7", "Use soon"],
              ["expired", "Past date"],
              ["history", "Used & discarded"],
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
              aria-label="Search your food"
              placeholder="Search your food"
              value={query}
              onChange={(event) => setFilter("q", event.target.value)}
            />
          </div>
          <Disclosure title="Filter & sort" className="flat">
            <label>
              Category
              <Select
                className="sel"
                value={category}
                onChange={(event) => setFilter("cat", event.target.value)}
              >
                <option value="">All categories</option>
                {inventoryCategories.map(({ label, categories: [id] }) => (
                  <option key={id} value={id}>
                    {label}
                  </option>
                ))}
              </Select>
            </label>
            {tab !== "history" && (
              <label>
                Sort by
                <Select
                  className="sel"
                  value={sort}
                  onChange={(event) => setFilter("sort", event.target.value)}
                >
                  <option value="exp">Printed date (soonest first)</option>
                  <option value="name">Name A–Z</option>
                  <option value="qty">Quantity</option>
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
                <th>Product</th>
                {tab === "history" ? (
                  <th>Status</th>
                ) : (
                  <>
                    <th>Left</th>
                    <th>Date on pack</th>
                    <th>
                      <span className="sr-only">Actions</span>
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
                    className={
                      params.get("new") === item.id || selected === item.id ? "hl" : undefined
                    }
                    key={item.id}
                  >
                    <ProductCell item={item} />
                    {item.status === "active" ? (
                      <>
                        <td data-l="Left">
                          <b>{item.qty}</b>
                          {item.initial > item.qty && (
                            <span className="mute sm"> of {item.initial}</span>
                          )}
                        </td>
                        <td data-l="Date on pack">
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
                              Used
                            </Button>
                            <Button
                              className="ibtn icon"
                              act="invedit"
                              aria-label={`Edit ${item.name}`}
                              title="Edit"
                              onClick={() => dialog(<FoodForm popup draft={draftFor(item)} />)}
                            >
                              <svg className="ico sm" viewBox="0 0 24 24" aria-hidden="true">
                                <path d="m4 16 12-12a2.8 2.8 0 0 1 4 4L8 20l-5 1zM14 6l4 4" />
                              </svg>
                            </Button>
                            <Button
                              className={"ibtn icon d" + (pastUseBy ? " discard-priority" : "")}
                              act="invdone"
                              data-id={item.id}
                              data-s="discarded"
                              aria-label={`Discard ${item.name}`}
                              title="Discard"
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
                                  notify("Last change undone", undefined, "food:" + item.id);
                                } else notify(result.error.message);
                              }}
                            >
                              Undo last change
                            </Button>
                          )}
                        </td>
                      </>
                    ) : (
                      <td data-l="Status">
                        <Badge>{item.status === "consumed" ? "Used" : "Discarded"}</Badge>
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
          title={hasTrackedFood ? "Nothing here right now." : "Nothing tracked yet"}
          text={hasTrackedFood ? undefined : "Add food to track the dates on your packs."}
        />
      )}
      {!selected && <PageNavigation />}
      <p className="hintline">
        Reminders appear in FreshSave. <Link to="/profile">Change preferences</Link>
      </p>
    </>
  );
}
