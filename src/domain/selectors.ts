import { daysUntil, formatDeadline, sellerResponseDeadline } from "./time.ts";
import { listingStatus } from "./model.ts";
import type { ViewData } from "../services/contracts.ts";
import { LOCATIONS, SEED_SELLERS } from "../data.js";

export { listingStatus };

export function areaOf(data: ViewData) {
  return (
    LOCATIONS.find((area) => area.id === (data.area || data.session?.user.loc)) || LOCATIONS[0]
  );
}

export function distanceTo(data: ViewData, seller: string) {
  const area = areaOf(data),
    store = data.stores[seller];
  // Older demo saves predate sample pickup pins. Never estimate a real seller's position.
  const pin = store?.pin ?? (store?.sample ? (SEED_SELLERS as Record<string, {pin?:number[]}>)[seller]?.pin : undefined);
  if(pin){
    const [a,b]=data.origin??area.ll,[c,d]=pin,r=Math.PI/180;
    return 12742*Math.asin(Math.min(1,Math.sqrt(Math.sin((a-c)*r/2)**2+Math.cos(a*r)*Math.cos(c*r)*Math.sin((b-d)*r/2)**2)));
  }
  return Infinity;
}

export function browse(data: ViewData, search: string, distance: number | "all", now = Date.now()) {
  return data.listings
    .filter((item) => {
      if (
        listingStatus(item, data.reservations, now) !== "live" ||
        sellerResponseDeadline(
          { from: item.pickFrom, to: item.pickTo, until: item.pickupUntil },
          now,
        ) === null ||
        (distance !== "all" && distanceTo(data, item.seller) > distance)
      )
        return false;
      const text = [item.name, item.cat, data.stores[item.seller]?.name, item.desc]
        .join(" ")
        .toLowerCase();
      return search
        .trim()
        .toLowerCase()
        .split(/\s+/)
        .every((word) => text.includes(word));
    })
    .sort((a, b) => distanceTo(data, a.seller) - distanceTo(data, b.seller));
}

export function needsToday(data: ViewData) {
  const user = data.session?.user;
  if (!user) return [];
  const sales = data.reservations.filter((r) => r.terms.sellerId === user.sellerId);
  const purchases = data.reservations.filter((r) => r.buyerId === user.id);
  const pendingSales = sales.filter((r) => r.status === "pending")
    .sort((a, b) => a.respondBy - b.respondBy);
  const readySales = sales.filter((r) => r.status === "confirmed")
    .sort((a, b) => a.collectBy - b.collectBy);
  const actions: { title: string; detail: string; to: string; tone: string }[] = [];
  const add = (title: string, detail: string, to: string, tone = "warn") =>
    actions.push({ title, detail, to, tone });
  if (pendingSales.length)
    add(
      `${pendingSales.length} request${pendingSales.length === 1 ? "" : "s"} to accept or decline`,
      "Respond by " + formatDeadline(pendingSales[0].respondBy),
      "/reservations?view=seller&tab=pending",
      "hot",
    );
  if (readySales.length)
    add(
      `${readySales.length} pickup waiting for handover`,
      "Pickup deadline: " + formatDeadline(readySales[0].collectBy),
      "/reservations?view=seller&tab=confirmed",
      "hot",
    );
  if (data.session?.store.pickupReady) {
    const listings = data.listings.filter((l) => l.seller === user.sellerId);
    const ended = listings.filter((l) => listingStatus(l, data.reservations) === "ended");
    const waiting = listings.filter((l) => listingStatus(l, data.reservations) === "awaiting");
    if (ended.length)
      add(
        `${ended.length} listing ended with units left`,
        "Review remaining units and close the listing",
        "/listings?tab=ended",
      );
    if (waiting.length)
      add(
        `${waiting.length} listing not visible yet`,
        "Confirm the food is set aside for pickup",
        "/listings?tab=awaiting",
      );
  }
  {
    const next = purchases.filter((r) => r.status === "confirmed").sort((a, b) => a.collectBy - b.collectBy)[0];
    const pending = purchases.filter((r) => r.status === "pending");
    if (next && next.status === "confirmed")
      add("Collect " + next.terms.name, "Pickup deadline: " + formatDeadline(next.collectBy), "/reservation/" + next.id, "hot");
    const past = data.inventory.filter(
      (i) => i.status === "active" && daysUntil(i.expiry, Date.now()) < 0,
    );
    const soon = data.inventory.filter(
      (i) =>
        i.status === "active" &&
        daysUntil(i.expiry, Date.now()) >= 0 &&
        daysUntil(i.expiry, Date.now()) <= 3,
    );
    if (past.length)
      add(
        `${past.length} item${past.length === 1 ? "" : "s"} past the printed date`,
        "Review My food",
        "/inventory?st=expired",
        "hot",
      );
    if (soon.length)
      add(`${soon.length} items to use within 3 days`, soon[0].name, "/inventory?st=d3");
    if (pending.length)
      add(
        `${pending.length} request waiting for a seller`,
        "Sellers respond during pickup hours",
        "/reservations?tab=pending",
      );
  }
  return actions;
}
