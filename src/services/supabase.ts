import { createClient, FunctionsHttpError } from "@supabase/supabase-js";
import { LOCATIONS } from "../data.js";
import type { OcrDate } from "../domain/ocr-date.ts";
import { inventoryCategories } from "../domain/inventory.ts";
import type { CatalogueItem, InventoryItem, Session } from "../domain/model.ts";
import {
  emptyView,
  invalid,
  RequestError,
  success,
  type Commands,
  type Failure,
  type Result,
  type Services,
  type ViewData,
  type ViewQuery,
} from "./contracts.ts";
import { supabaseEndpoint } from "./supabase-config.ts";
import { disablePush, type PushSettings } from "./push.ts";

const codes: Record<string, Failure> = {
  FS001: "invalid",
  FS002: "forbidden",
  FS003: "stale",
  FS004: "stock",
  FS005: "expired",
  "42501": "forbidden",
  "23514": "invalid",
  "23505": "stale",
  "22P02": "invalid",
};
function translate(error: unknown): RequestError {
  if (error instanceof RequestError) return error;
  if (
    error &&
    typeof error === "object" &&
    "message" in error &&
    typeof error.message === "string"
  ) {
    const found = "code" in error && typeof error.code === "string" ? codes[error.code] : undefined;
    const status = "status" in error ? error.status : undefined;
    const code =
      found ||
      (status === 401 || status === 403
        ? "forbidden"
        : status === 400 || status === 422
          ? "invalid"
          : "connection");
    const field =
      "details" in error && typeof error.details === "string" && /^[A-Za-z]+$/.test(error.details)
        ? error.details
        : undefined;
    return new RequestError(
      code,
      code === "connection"
        ? "Could not reach FreshSave’s database. Check your connection and retry."
        : error.message,
      field,
    );
  }
  return new RequestError(
    "connection",
    "Could not reach FreshSave’s database. Check your connection and retry.",
  );
}

export async function createSupabaseServices(url: string, key: string): Promise<Services> {
  const target = supabaseEndpoint(url, key);
  let keep = !sessionStorage.getItem("freshsave-shared-tab");
  const sessionStorageAdapter = {
    getItem: (name: string) => sessionStorage.getItem(name) ?? localStorage.getItem(name),
    setItem: (name: string, value: string) => {
      const write = keep ? localStorage : sessionStorage;
      const other = keep ? sessionStorage : localStorage;
      write.setItem(name, value);
      other.removeItem(name);
    },
    removeItem: (name: string) => {
      sessionStorage.removeItem(name);
      localStorage.removeItem(name);
    },
  };
  const client = createClient(target.href, key, {
    auth: {
      flowType: "pkce",
      detectSessionInUrl: false,
      storage: sessionStorageAdapter,
      storageKey: "freshsave-shared-auth",
    },
  });
  const listeners = new Set<() => void>();
  const changed = () => listeners.forEach((listener) => listener());
  let recovery = false;
  client.auth.onAuthStateChange((event) => {
    if (event === "PASSWORD_RECOVERY") recovery = true;
    if (event === "SIGNED_OUT") recovery = false;
    if (event === "SIGNED_OUT" || event === "TOKEN_REFRESHED") queueMicrotask(changed);
  });
  let area: string | null = null;
  let recent: string[] = [];
  const pathByUrl = new Map<string, string>();
  const signedByPath = new Map<string, { url: string; expires: number }>();
  const bucket = client.storage.from("food-photos");
  const readLabel: Services["readLabel"] = import.meta.env.VITE_GEMINI_LABEL_SCAN === "true"
    ? async (image, signal) => {
        const input = /^data:(image\/(?:png|jpeg));base64,(.+)$/.exec(image);
        if (!input) throw new Error("Choose a JPEG or PNG photo, or enter the date by hand.");
        const photo = new Blob([Uint8Array.from(atob(input[2]), (char) => char.charCodeAt(0))], { type: input[1] });
        if (photo.size > 2 * 1024 * 1024)
          throw new Error("That photo is too large. Try a closer photo or enter the date by hand.");
        const { data, error } = await client.functions.invoke<OcrDate>("extract-label-date", {
          body: photo,
          headers: { "Content-Type": photo.type },
          signal,
          timeout: 32_000,
        });
        if (error instanceof FunctionsHttpError && error.context.status === 429)
          throw new Error("Photo scanning has reached its usage limit. Enter the date by hand or try again later.");
        if (error || !data)
          throw new Error("Photo scanning is temporarily unavailable. Try again or enter the date by hand.");
        return data;
      }
    : undefined;
  const push: PushSettings = {
    async enabled(endpoint) {
      const { data, error } = await client.rpc("freshsave_push_enabled", { address: endpoint });
      if (error) throw translate(error);
      return data === true;
    },
    async save(subscription) {
      const { error } = await client.rpc("freshsave_enable_push", { subscription });
      if (error) throw translate(error);
    },
    async remove(endpoint) {
      const { error } = await client.rpc("freshsave_disable_push", { address: endpoint });
      if (error) throw translate(error);
    },
  };

  async function rpc(action: string, input: unknown, endpoint = "freshsave_command") {
    const { data, error } = await client.rpc(endpoint, { action, input: input ?? {} });
    if (error) throw error;
    if (data && typeof data === "object" && "error" in data)
      throw new RequestError(data.error as Failure, String(data.message));
    return data;
  }

  async function view(query: ViewQuery): Promise<ViewData> {
    const auth = await client.auth.getSession();
    if (auth.error) throw auth.error;
    if (!auth.data.session) return emptyView();
    const inventoryOptions =
      query.page === "inventory"
        ? {
            item: query.params?.get("item"),
            inventoryStatus: query.params?.get("st") || "active",
            inventoryCategories: inventoryCategories.find(
              (group) => group.categories[0] === query.params?.get("cat"),
            )?.categories,
          }
        : {};
    const { data, error } = await client.rpc("freshsave_view", {
      page: query.page,
      options: {
        id: query.id,
        from: query.params?.get("from"),
        search: query.search,
        cat: query.params?.get("cat"),
        distance: query.page === "seller" ? "all" : query.distance,
        min: query.params?.get("min"),
        max: query.params?.get("max"),
        expiry: query.params?.get("expiry"),
        sort: query.params?.get("sort"),
        offset: Math.min(100_000, Math.max(0, Math.trunc(query.offset || 0))),
        area,
        ...inventoryOptions,
      },
    });
    if (error) throw error;
    const view = { ...emptyView(), ...(data as Partial<ViewData>), recent };
    if (
      query.page === "reservation" &&
      view.reservations.some(
        (r) => r.id === query.id && r.status === "completed" && r.buyerId === view.session?.user.id,
      )
    ) {
      const { data: saved, error: lookupError } = await client
        .from("inventory")
        .select("id, status:details->>status")
        .eq("details->>reservationId", query.id!)
        .maybeSingle();
      if (lookupError) throw lookupError;
      if (saved) view.collectedFood = saved as Pick<InventoryItem, "id" | "status">;
    }
    const selected = query.page === "inventory" ? query.params?.get("item") : null;
    if (
      !view.inventoryCounts &&
      selected &&
      /^[0-9a-f-]{36}$/i.test(selected) &&
      !view.inventory.some((item) => item.id === selected)
    ) {
      const { data: item, error: lookupError } = await client
        .from("inventory")
        .select("id, owner, quantity, expiry, date_type, purchased, added_at, details")
        .eq("id", selected)
        .maybeSingle();
      if (lookupError) throw lookupError;
      if (item)
        view.inventory.push({
          ...item.details,
          id: item.id,
          owner: item.owner,
          qty: item.quantity,
          expiry: item.expiry,
          expiryType: item.date_type,
          purchased: item.purchased,
          addedAt: Date.parse(item.added_at),
        } as InventoryItem);
    }
    return view;
  }

  async function loadedSession(): Promise<Session> {
    const existing = (await view({ page: "login" })).session;
    if (existing) return existing;
    const { data, error } = await client.auth.getUser();
    if (error) throw error;
    const details = data.user?.user_metadata.freshsave_profile;
    if (
      data.user?.email_confirmed_at &&
      typeof details?.name === "string" &&
      typeof details?.loc === "string"
    ) {
      try {
        await rpc("setupProfile", { name: details.name, loc: details.loc, role: "individual" });
      } catch (error) {
        if (!(error && typeof error === "object" && "code" in error && error.code === "23505"))
          throw error;
      }
      const created = (await view({ page: "login" })).session;
      if (created) return created;
    }
    throw new RequestError(
      "invalid",
      "This account has no FreshSave profile. Contact the person who set up your access.",
    );
  }

  async function signedPhoto(path?: string | null): Promise<string | undefined> {
    if (!path) return undefined;
    const cached = signedByPath.get(path);
    if (cached && cached.expires > Date.now()) return cached.url;
    const { data } = await bucket.createSignedUrl(path, 900);
    if (!data) return undefined;
    pathByUrl.set(data.signedUrl, path);
    signedByPath.set(path, { url: data.signedUrl, expires: Date.now() + 840_000 });
    return data.signedUrl;
  }
  async function uploadPhoto(value: string, uploaded: string[]) {
    const existing = pathByUrl.get(value);
    if (existing) return existing;
    if (!value.startsWith("data:image/jpeg;")) invalid("Choose a local product photo.");
    const { data, error } = await client.auth.getUser();
    if (error || !data.user)
      throw error || new RequestError("forbidden", "Sign in to upload photos.");
    const path = data.user.id + "/" + crypto.randomUUID() + ".jpg";
    const blob = await (await fetch(value)).blob();
    const upload = await bucket.upload(path, blob, { contentType: "image/jpeg" });
    if (upload.error) throw upload.error;
    uploaded.push(path);
    return path;
  }

  async function command<K extends keyof Commands>(name: K, input: Commands[K]["input"]) {
    const uploaded: string[] = [];
    try {
      switch (name) {
        case "login": {
          const fields = input as Commands["login"]["input"];
          keep = fields.keep;
          if (keep) sessionStorage.removeItem("freshsave-shared-tab");
          else sessionStorage.setItem("freshsave-shared-tab", "1");
          const { error } = await client.auth.signInWithPassword({
            email: fields.email.trim().toLowerCase(),
            password: fields.password,
          });
          if (error) throw error;
          area = null;
          return await loadedSession();
        }
        case "logout": {
          await disablePush(push).catch(() => undefined);
          const { error } = await client.auth.signOut({ scope: "local" });
          if (error) throw error;
          sessionStorage.removeItem("freshsave-shared-tab");
          area = null;
          recent = [];
          return undefined;
        }
        case "register": {
          const fields = input as Commands["register"]["input"];
          if (
            fields.name.trim().length < 2 ||
            fields.password.length < 8 ||
            !LOCATIONS.some((location) => location.id === fields.loc)
          )
            invalid("Enter a name, an area and a password with at least 8 characters.");
          const store = fields.store.trim(), address = fields.address.trim();
          if (fields.role === "retailer" && (store.length < 2 || store.length > 100 || address.length < 8 || address.length > 300))
            invalid("Enter the store name and full pickup address.");
          keep = true;
          sessionStorage.removeItem("freshsave-shared-tab");
          const { data, error } = await client.auth.signUp({
            email: fields.email.trim().toLowerCase(),
            password: fields.password,
            options: {
              emailRedirectTo: location.origin + location.pathname,
              data: {
                freshsave_profile: { name: fields.name.trim(), loc: fields.loc },
                ...(fields.role === "retailer" && { freshsave_retailer_application: { store, address } }),
              },
            },
          });
          if (error) throw error;
          return data.session ? await loadedSession() : null;
        }
        case "changePassword": {
          const fields = input as Commands["changePassword"]["input"];
          if (fields.password.length < 8) invalid("Use at least 8 characters.");
          if (!recovery) {
            const current = await loadedSession();
            const check = await client.auth.signInWithPassword({
              email: current.user.email,
              password: fields.current,
            });
            if (check.error) throw check.error;
          }
          const { error } = await client.auth.updateUser({ password: fields.password });
          if (error) throw error;
          recovery = false;
          return undefined;
        }
        case "resetPassword": {
          const { email } = input as Commands["resetPassword"]["input"];
          const { error } = await client.auth.resetPasswordForEmail(email, {
            redirectTo: location.origin + location.pathname,
          });
          if (error) throw error;
          return undefined;
        }
        case "profile": {
          const fields = input as Commands["profile"]["input"];
          const current = await loadedSession();
          await rpc(name, {
            name: fields.name,
            loc: fields.loc,
            store: fields.store,
            address: fields.address,
          });
          if (fields.email.trim().toLowerCase() !== current.user.email) {
            const { error } = await client.auth.updateUser({
              email: fields.email.trim().toLowerCase(),
            });
            if (error) throw error;
          }
          area = null;
          return undefined;
        }
        case "area": {
          const { id } = input as Commands["area"]["input"];
          if (!LOCATIONS.some((location) => location.id === id)) invalid("Choose an area.");
          area = id;
          return undefined;
        }
        case "recentSearch": {
          const { query } = input as Commands["recentSearch"]["input"];
          if (query.trim())
            recent = [
              query,
              ...recent.filter((entry) => entry.toLowerCase() !== query.toLowerCase()),
            ].slice(0, 6);
          return undefined;
        }
        case "clearSearch":
          recent = [];
          return undefined;
        case "clearReadNotifications": {
          const { error } = await client.rpc("freshsave_clear_read_notifications");
          if (error) throw error;
          return undefined;
        }
        case "findBarcode": {
          const { barcode } = input as Commands["findBarcode"]["input"];
          const { data, error } = await client
            .from("catalogue")
            .select("barcode,name,category,kind,owner")
            .eq("barcode", barcode)
            .limit(2);
          if (error) throw error;
          const record = data.find((row) => row.owner) || data[0];
          const item: CatalogueItem | null = record
            ? {
                barcode: record.barcode,
                name: record.name,
                cat: record.category,
                kind: record.kind,
                src: record.owner ? "user" : "catalogue",
              }
            : null;
          return item;
        }
        case "saveFood": {
          const food = input as Commands["saveFood"]["input"];
          const photo = food.photo ? await uploadPhoto(food.photo, uploaded) : undefined;
          if (food.reservationId) {
            const { data, error } = await client.rpc("freshsave_save_collected_food", {
              input: { ...food, photo },
            });
            if (error) throw error;
            return data;
          }
          return await rpc(name, { ...food, photo });
        }
        case "offerBatch": {
          const listing = input as Commands["offerBatch"]["input"];
          const photos: string[] = [];
          for (const src of listing.photos) photos.push(await uploadPhoto(src, uploaded));
          return await rpc(name, { ...listing, photos }, "freshsave_seller_command");
        }
        case "sellerPickup":
        case "moveListing":
        case "closeListing":
          return await rpc(name, input, "freshsave_seller_command");
        case "resetDemo":
        case "openThread":
        case "sendMessage":
          throw new RequestError("forbidden", "This action is available in standalone demo mode.");
        default:
          return await rpc(name, input);
      }
    } catch (error) {
      if (uploaded.length) await bucket.remove(uploaded).catch(() => undefined);
      throw error;
    }
  }

  const params = new URLSearchParams(location.search);
  const code = params.get("code");
  if (code || params.has("error_code")) {
    let path = "#/login?link=invalid";
    if (code) {
      const result = await client.auth.exchangeCodeForSession(code);
      if (!result.error) {
        path = recovery ? "#/recover" : "#/dashboard";
        if (!recovery) {
          try {
            await loadedSession();
          } catch {
            await client.auth.signOut({ scope: "local" });
            path = "#/login?link=profile";
          }
        }
      }
    }
    history.replaceState(null, "", location.pathname + path);
  }

  return {
    mode: "supabase",
    push,
    readLabel,
    async read(query) {
      try {
        const data = await view(query);
        const [listings, inventory, batches] = await Promise.all([
          Promise.all(
            data.listings.map(async (item) => ({
              ...item,
              photos: (await Promise.all(item.photos.map(signedPhoto))).filter(
                (value): value is string => !!value,
              ),
            })),
          ),
          Promise.all(
            data.inventory.map(async (item) => ({ ...item, photo: await signedPhoto(item.photo) })),
          ),
          Promise.all(
            data.batches.map(async (item) => ({ ...item, photo: await signedPhoto(item.photo) })),
          ),
        ]);
        return { ...data, listings, inventory, batches };
      } catch (error) {
        throw translate(error);
      }
    },
    async run<K extends keyof Commands>(
      name: K,
      input: Commands[K]["input"],
    ): Promise<Result<Commands[K]["output"]>> {
      try {
        const value = (await command(name, input)) as Commands[K]["output"];
        if (name !== "findBarcode" && name !== "resetPassword") changed();
        return success(value);
      } catch (error) {
        const failure = translate(error);
        if (failure.code === "expired" || failure.code === "stock" || failure.code === "stale")
          changed();
        return { ok: false, error: failure };
      }
    },
    subscribe(listener) {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
  };
}
