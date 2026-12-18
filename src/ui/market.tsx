import { tr } from "../locale.ts";
import { Select, SlidingLabel } from "./select.tsx";
import { useEffect, useLayoutEffect, useRef, useState, type FormEvent } from "react";
import { Link, useLocation, useNavigate, useParams, useSearchParams } from "react-router";
import { CATEGORIES, catLabel, LOCATIONS, RESCUE_CATS } from "../data.js";
import { listingLedger } from "../domain/model.ts";
import { areaOf, browse, distanceTo, listingStatus } from "../domain/selectors.ts";
import { daysUntil, sellerResponseDeadline } from "../domain/time.ts";
import {
  Avatar,
  Button,
  Card,
  Confirm,
  dateWord,
  Disclosure,
  Empty,
  formatDate,
  formatDeadline,
  formatTime,
  Heading,
  listingCutoff,
  Note,
  PageNavigation,
  Picture,
  rm,
} from "./primitives.tsx";
import { useUI } from "./state.tsx";
import type { ViewData } from "../services/contracts.ts";

export function MarketSearch() {
  const { data, mode, read, run, distance, setDistance, dialog, origin } = useUI();
  const [text, setText] = useState(""),
    [open, setOpen] = useState(false);
  const [matches, setMatches] = useState<ViewData>();
  const searchBox = useRef<HTMLDivElement>(null);
  const searchInput = useRef<HTMLInputElement>(null);
  const navigate = useNavigate(),
    location = useLocation();
  const query = new URLSearchParams(location.search).get("q") || "";
  function resetPage() {
    const next = new URLSearchParams(location.search);
    if (!next.has("offset")) return;
    next.delete("offset");
    navigate({ search: next.toString() }, { replace: true });
  }
  useEffect(() => setText(query), [query]);
  useEffect(() => {
    setOpen(false);
  }, [location.pathname, location.search]);
  useEffect(() => {
    if (!open) return;
    function dismissOutside(event: Event) {
      if (event.target instanceof Node && !searchBox.current?.contains(event.target)) {
        setOpen(false);
      }
    }
    document.addEventListener("pointerdown", dismissOutside, true);
    document.addEventListener("focusin", dismissOutside);
    return () => {
      document.removeEventListener("pointerdown", dismissOutside, true);
      document.removeEventListener("focusin", dismissOutside);
    };
  }, [open]);
  useEffect(() => {
    if (mode !== "supabase" || !open || !text.trim()) return;
    let active = true;
    const timer = setTimeout(() => {
      void read({ page: "market", search: text, distance, origin })
        .then((result) => {
          if (active) setMatches(result);
        })
        .catch(() => {
          if (active) setMatches(undefined);
        });
    }, 150);
    return () => {
      clearTimeout(timer);
      active = false;
    };
  }, [mode, open, text, distance, origin, read, data.area]);
  const suggestions = browse(
    mode === "supabase" && matches ? { ...matches, origin } : data,
    text,
    distance,
  );
  function search(value: string) {
    setText(value);
    setOpen(false);
    void run("recentSearch", { query: value });
    const next = new URLSearchParams(location.search);
    next.delete("offset");
    next.set("q", value);
    navigate("/market?" + next);
  }
  return (
    <div className="hdr-search">
      <div className="wrap hs-in">
        <div
          className="searchbox"
          id="searchbox"
          ref={searchBox}
          onKeyDown={(event) => {
            if (event.key !== "Escape" || !open) return;
            searchInput.current?.focus();
            setOpen(false);
          }}
        >
          <form
            id="sform"
            role="search"
            onSubmit={(event) => {
              event.preventDefault();
              search(text);
            }}
          >
            <input
              id="q"
              ref={searchInput}
              aria-label={tr("Search listings")}
              autoComplete="off"
              value={text}
              placeholder={tr("Search sealed food near you…")}
              onFocus={() => setOpen(true)}
              onClick={() => setOpen(true)}
              onChange={(event) => {
                setText(event.target.value);
                setOpen(true);
              }}
            />
            <button className="go" type="submit">
              {tr("Search")}
            </button>
            {location.pathname === "/market" && (
              <button
                type="button"
                className="filter-trigger"
                aria-label={tr("Filters")}
                aria-controls="filters"
                data-active={/[?&](min|max|expiry)=/.test(location.search)}
                onClick={(event) => {
                  event.currentTarget.focus();
                  setOpen(false);
                  (document.getElementById("filters") as HTMLDialogElement)?.showModal();
                }}
              >
                <svg className="ico" viewBox="0 0 24 24" aria-hidden="true">
                  <path d="M3 7h5m4 0h9M3 17h10m4 0h4" />
                  <circle cx="10" cy="7" r="2" />
                  <circle cx="15" cy="17" r="2" />
                </svg>
              </button>
            )}
          </form>
          <div className={"sdrop" + (open ? " open" : "")} id="sdrop">
            {text ? (
              <>
                <Button className="row" onClick={() => search(text)}>
                  <span className="search-query">
                    {tr("Search “")}
                    {text}”
                  </span>
                </Button>
                {suggestions.slice(0, 5).map((item) => (
                  <Link key={item.id} className="row" to={"/item/" + item.id}>
                    {item.name}
                    <small>{rm(item.price)}</small>
                  </Link>
                ))}
                {!suggestions.length && (
                  <p className="mute px-4 py-2">{tr("No matching listings nearby.")}</p>
                )}
              </>
            ) : (
              <>
                {!!data.recent.length && (
                  <h6>
                    {tr("Recent searches")}
                    <Button
                      className="link"
                      onClick={() => {
                        searchInput.current?.focus();
                        void run("clearSearch", undefined);
                      }}
                    >
                      {tr("Clear")}
                    </Button>
                  </h6>
                )}
                {data.recent.map((value) => (
                  <Button className="row" key={value} onClick={() => search(value)}>
                    {value}
                  </Button>
                ))}
                <h6>{tr("Browse by category")}</h6>
                {CATEGORIES.filter((category) => RESCUE_CATS.includes(category.id)).map(
                  (category) => (
                    <Link
                      className="row"
                      key={category.id}
                      to={(() => {
                        const next = new URLSearchParams(location.search);
                        next.delete("offset");
                        next.set("cat", category.id);
                        return { pathname: "/market", search: next.toString() };
                      })()}
                    >
                      {tr(category.label)}
                    </Link>
                  ),
                )}
              </>
            )}
          </div>
        </div>
        <div className="locgrp">
          <Button
            className="hbtn locbtn locbtn-mobile"
            act="loc"
            onClick={(event) => {
              event.currentTarget.focus();
              dialog(<AreaPicker resetPage={resetPage} />);
            }}
          >
            <span className="lt">
              <small>{tr("Your area")}</small>
              <SlidingLabel
                id="locName"
                text={origin ? tr("Current location") : areaOf(data).short}
              />
            </span>
          </Button>
          <Select
            className="sel distsel"
            id="hdr-dist"
            aria-label={tr("Approximate distance")}
            value={distance}
            onChange={(event) => {
              resetPage();
              setDistance(event.target.value === "all" ? "all" : Number(event.target.value));
            }}
          >
            {["all", 2, 5, 10].map((value) => (
              <option key={value} value={value}>
                {value === "all" ? tr("Show all") : `${tr("Within")} ~${value} km`}
              </option>
            ))}
          </Select>
        </div>
      </div>
    </div>
  );
}

function AreaPicker({ resetPage }: { resetPage: () => void }) {
  const { run, close, setOrigin, notify } = useUI();
  const locationRequest = useRef(0);
  const [locating, setLocating] = useState(false);
  useEffect(
    () => () => {
      locationRequest.current++;
    },
    [],
  );
  function useMyLocation() {
    const fallback = () => notify(tr("Couldn’t access your location. Choose your area manually."));
    if (!navigator.geolocation) {
      fallback();
      return;
    }
    const request = ++locationRequest.current;
    setLocating(true);
    navigator.geolocation.getCurrentPosition(
      async ({ coords }) => {
        if (request !== locationRequest.current) return;
        resetPage();
        setOrigin([coords.latitude, coords.longitude]);
        setLocating(false);
        close();
      },
      () => {
        if (request !== locationRequest.current) return;
        setLocating(false);
        fallback();
      },
      { timeout: 8000, maximumAge: 600000 },
    );
  }
  function cancelLocationRequest() {
    locationRequest.current++;
    setLocating(false);
  }
  return (
    <>
      <div className="flex items-center justify-between">
        <h3 id="m-title">{tr("Choose your area")}</h3>
        <Button
          className="hbtn"
          aria-label={tr("Close")}
          onClick={() => {
            cancelLocationRequest();
            close();
          }}
        >
          ×
        </Button>
      </div>
      <div className="grid gap-2 mt-4" style={{ gridTemplateColumns: "1fr" }}>
        {LOCATIONS.map((a) => (
          <Button
            key={a.id}
            className="btn sec"
            act="setloc"
            data-id={a.id}
            onClick={async () => {
              cancelLocationRequest();
              const result = await run("area", { id: a.id });
              if (!result.ok) return notify(result.error.message);
              resetPage();
              setOrigin();
              close();
            }}
          >
            {a.name}
          </Button>
        ))}
        <Button act="use-location" pending={locating} onClick={useMyLocation}>
          {tr("Use my location")}
        </Button>
      </div>
    </>
  );
}

export function Market() {
  const { data, distance, setDistance } = useUI();
  const [params, setParams] = useSearchParams();
  const filterDrawer = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    const mobile = window.matchMedia("(max-width: 1024px)");
    const closeOnDesktop = () => {
      if (!mobile.matches) filterDrawer.current?.close();
    };
    mobile.addEventListener("change", closeOnDesktop);
    return () => mobile.removeEventListener("change", closeOnDesktop);
  }, []);
  const min = params.get("min") || "",
    max = params.get("max") || "",
    expiry = params.get("expiry") || "all";
  const category = params.get("cat"),
    search = params.get("q") || "",
    sort = params.get("sort") || "near";
  const nearby = browse(data, search, distance);
  const today = Date.now(),
    results = nearby.filter(
      (l) =>
        (!category || l.cat === category) &&
        (!min || l.price >= +min) &&
        (!max || l.price <= +max) &&
        (expiry === "all" || daysUntil(l.expiry, today) <= +expiry),
    );
  if (sort === "collect") results.sort((a, b) => listingCutoff(a) - listingCutoff(b));
  if (sort === "low") results.sort((a, b) => a.price - b.price);
  if (sort === "disc") results.sort((a, b) => 1 - b.price / b.orig - (1 - a.price / a.orig));
  if (sort === "new") results.sort((a, b) => b.postedAt - a.postedAt);
  if (sort === "exp") results.sort((a, b) => a.expiry.localeCompare(b.expiry));
  const cards = (items: typeof results) => (
    <div className="grid">
      {items.map((l) => (
        <Card
          key={l.id}
          listing={l}
          seller={data.stores[l.seller]}
          distance={distanceTo(data, l.seller)}
        />
      ))}
    </div>
  );
  const noResults = <Empty title={tr("No listings match right now.")} />;
  function update(name: string, value: string) {
    const next = new URLSearchParams(params);
    if (name !== "offset") next.delete("offset");
    if (value) next.set(name, value);
    else next.delete(name);
    setParams(next);
  }
  function reset() {
    const next = new URLSearchParams(params);
    for (const key of ["min", "max", "expiry", "sort", "offset"]) next.delete(key);
    setDistance("all");
    setParams(next);
  }
  return (
    <div className="wrap">
      <section className="browse">
        <dialog
          ref={filterDrawer}
          className="filters"
          id="filters"
          aria-label={tr("Filters")}

          onClick={(event) => {
            if (event.target !== event.currentTarget) return;
            const bounds = event.currentTarget.getBoundingClientRect();
            if (event.clientX >= bounds.right) event.currentTarget.close();
          }}
        >
          <div className="fgrp fhead">
            <b>{tr("Filters")}</b>
            <Button className="link sm" act="freset" onClick={reset}>
              {tr("Reset filters")}
            </Button>
            <Button className="link sm" onClick={() => filterDrawer.current?.close()}>
              {tr("Close")}
            </Button>
          </div>
          <div className="fgrp filter-fields">
            <label className="filter-date">
              {tr("Date on pack")}{" "}
              <Select
                data-f="expiry"
                value={expiry}
                onChange={(event) => update("expiry", event.target.value)}
              >
                <option value="all">{tr("Any date")}</option>
                <option value="3">{tr("Within 3 days")}</option>
                <option value="7">{tr("Within 7 days")}</option>
              </Select>
            </label>
            <div className="pricefields">
              <label>
                <span>{tr("Min (RM)")}</span>
                <input
                  type="number"
                  min={0}
                  data-f="min"
                  value={min}
                  onChange={(event) => update("min", event.target.value)}
                />
              </label>
              <label>
                <span>{tr("Max (RM)")}</span>
                <input
                  type="number"
                  min={0}
                  data-f="max"
                  value={max}
                  onChange={(event) => update("max", event.target.value)}
                />
              </label>
            </div>
            <div className="pills">
              {[
                ["", "5", tr("Up to RM5")],
                ["5", "10", "RM5–RM10"],
                ["10", "20", "RM10–RM20"],
                ["20", "", "RM20+"],
              ].map(([low, high, label]) => (
                <Button
                  className={"pill" + (low === min && high === max ? " on" : "")}
                  key={label}
                  aria-pressed={low === min && high === max}
                  onClick={() => {
                    const next = new URLSearchParams(params);
                    next.delete("offset");
                    if (low && (min !== low || max !== high)) next.set("min", low);
                    else next.delete("min");
                    if (high && (min !== low || max !== high)) next.set("max", high);
                    else next.delete("max");
                    setParams(next);
                  }}
                >
                  {label}
                </Button>
              ))}
            </div>
          </div>
          <div className="fgrp filter-actions">
            <Button className="btn block" onClick={() => filterDrawer.current?.close()}>
              {tr("Show")} {results.length} {tr(results.length === 1 ? "result" : "results")}
            </Button>
          </div>
        </dialog>
        <div id="results">
          <h1 className="sr-only">{tr("Find food")}</h1>
          {results.length ? cards(results) : noResults}
          <PageNavigation />
        </div>
      </section>
    </div>
  );
}

export function Item() {
  const { id } = useParams(),
    { data, mode, dialog, run } = useUI(),
    navigate = useNavigate();
  const [qty, setQty] = useState(1),
    [gallery, setGallery] = useState(0);
  useEffect(() => {
    setQty(1);
    setGallery(0);
  }, [id]);
  const listing = data.listings.find((item) => item.id === id);
  if (!listing || listing.status === "removed")
    return (
      <Empty title={tr("Listing not available")}>
        <Link className="btn" to="/market">
          {tr("Back to marketplace")}
        </Link>
      </Empty>
    );
  const seller = data.stores[listing.seller],
    own = listing.seller === data.session?.user.sellerId;
  const ledger = listingLedger(listing, data.reservations);
  const live = listingStatus(listing, data.reservations) === "live";
  const respondBy = sellerResponseDeadline(
    {
      from: listing.pickFrom,
      to: listing.pickTo,
      until: listing.pickupUntil,
    },
    Date.now(),
  );
  const tooLate = respondBy === null;
  const imgs = listing.photos;
  const related = browse(data, "", "all").filter((item) => item.id !== listing.id);
  const moreFromSeller = related.filter((item) => item.seller === listing.seller).slice(0, 4);
  const similar = related
    .filter((item) => item.cat === listing.cat && item.seller !== listing.seller)
    .slice(0, 4);
  const sections = [
    [seller ? tr("More from") + " " + seller.name : tr("More from this seller"), moreFromSeller],
    [tr("Similar nearby"), similar],
  ] as const;
  const myRequests = data.reservations.filter(
    (record) =>
      record.listingId === listing.id &&
      record.buyerId === data.session?.user.id &&
      ["pending", "confirmed"].includes(record.status),
  );
  const count = Math.min(qty, Math.max(1, ledger.avail));
  function changeQuantity(delta: -1 | 1, control: HTMLButtonElement) {
    const next = count + delta;
    const disablesControl = delta === -1 ? next === 1 : next === ledger.avail;
    if (disablesControl && document.activeElement === control) {
      const opposite = control.parentElement?.querySelector<HTMLButtonElement>(
        `[data-d="${-delta}"]`,
      );
      requestAnimationFrame(() => {
        if (document.activeElement === document.body || document.activeElement === control)
          opposite?.focus();
      });
    }
    setQty(next);
  }
  const chat = () => {
    void run("openThread", { sellerId: listing.seller, listingId: listing.id });
    navigate("?chat=" + listing.seller);
  };
  function reserve() {
    if (!listing || respondBy === null) return;
    const requestId = crypto.randomUUID();
    dialog(
      <Confirm
        title={tr("Request this reservation?")}
        action={tr("Request reservation")}
        pendingLabel={tr("Requesting…")}
        submit={async () => {
          const result = await run("reserveListing", {
            id: listing.id,
            qty: count,
            requestId,
            pickupAddress: seller?.area,
            pickupPin: seller?.pin ?? null,
          });
          if (result.ok) navigate("/reservation/" + result.value);
          return result;
        }}
      >
        <dl className="deflist tight">
          <dt>{tr("Total")}</dt>
          <dd>{rm(listing.price * count)} · {tr("pay at pickup")}</dd>
          <dt>{tr("Quantity")}</dt>
          <dd>{count}</dd>
          <dt>{tr("Listing cutoff")}</dt>
          <dd>{formatDeadline(listingCutoff(listing))}</dd>
          <dt>{tr("Seller responds by")}</dt>
          <dd>{formatDeadline(respondBy)}</dd>
        </dl>
        <p>
          {tr(
            "Your request holds the selected units. Response time counts during pickup hours. If accepted, you’ll get a 4-digit pickup code and your own pickup deadline, which may be earlier than the listing cutoff. The agreed price and pickup details are locked for this reservation.",
          )}
        </p>
        <div className="pickup-safety">
          <div>
            <svg className="ico sm" viewBox="0 0 24 24" aria-hidden="true">
              <path d="M12 3 2.5 20h19L12 3Z M12 9v4 M12 16v.1" />
            </svg>
            <h3>{tr("Food safety · Seller-declared, unverified")}</h3>
          </div>
          <p>{tr("At pickup, check the seal, printed date, and allergen label.")}</p>
        </div>
      </Confirm>,
    );
  }
  return (
    <>
      <div className="crumbs">
        <Link to="/market">{tr("Find food")}</Link> › {tr(catLabel(listing.cat))}
      </div>
      <article className="detail product-detail">
        <header className="product-heading">
          <h1 className="d-title">{listing.name}</h1>
          <div className="d-price">
            <b>{rm(listing.price)}</b> <s>{rm(listing.orig)}</s>
          </div>
        </header>
        <div className="product-gallery">
          {imgs.length === 0 ? (
            <div className="no-seller-photo">{tr("No seller photo")}</div>
          ) : (
            <div
              role="group"
              aria-label={tr("Product photos")}
              onKeyDown={(event) => {
                if (event.key === "ArrowLeft" || event.key === "ArrowRight") {
                  event.preventDefault();
                  setGallery(
                    (value) =>
                      (value + imgs.length + (event.key === "ArrowRight" ? 1 : -1)) % imgs.length,
                  );
                }
              }}
            >
              <div className="gal-main">
                <Picture src={imgs[gallery % imgs.length]} alt={listing.name} />
                {imgs.length > 1 && (
                  <>
                    <Button
                      className="gal-nav l"
                      aria-label={tr("Previous image")}
                      onClick={() => setGallery((gallery + imgs.length - 1) % imgs.length)}
                    >
                      ‹
                    </Button>
                    <Button
                      className="gal-nav r"
                      aria-label={tr("Next image")}
                      onClick={() => setGallery((gallery + 1) % imgs.length)}
                    >
                      ›
                    </Button>
                  </>
                )}
                {imgs.length > 1 && (
                  <span className="gal-count">
                    {(gallery % imgs.length) + 1} / {imgs.length}
                  </span>
                )}
              </div>
              {imgs.length > 1 && (
                <div className="thumbs">
                  {imgs.map((src, index) => (
                    <Button
                      className={index === gallery ? "on" : ""}
                      aria-label={"Image " + (index + 1)}
                      aria-pressed={index === gallery}
                      key={index}
                      onClick={() => setGallery(index)}
                    >
                      <Picture src={src} />
                    </Button>
                  ))}
                </div>
              )}
            </div>
          )}
        </div>
        <section className="box product-description">
          <h2>{tr("Description")}</h2>
          <p>{listing.desc}</p>
        </section>
        <section className="box pickup-panel" aria-labelledby="pickup-heading">
          <h2 id="pickup-heading">{tr("Reserve for pickup")}</h2>
          <dl className="deflist tight pickup-facts">
            <dt>{dateWord(listing.expiryType)}</dt>
            <dd>
              <b>{formatDate(listing.expiry)}</b>
            </dd>
            <dt>{tr("Quantity")}</dt>
            <dd>
              {ledger.avail} {tr("available")}
            </dd>
            <dt>{tr("Listing cutoff")}</dt>
            <dd>
              <b>{formatDeadline(listingCutoff(listing))}</b>
              <br />
              {formatTime(listing.pickFrom)}–{formatTime(listing.pickTo)} {tr("daily")}
            </dd>
            {seller && (
              <>
                <dt className="pickup-wide">{tr("Pickup")}</dt>
                <dd className="pickup-wide">
                  {seller.pin ? (
                    <a
                      className="link"
                      href={
                        "https://www.google.com/maps/search/?api=1&query=" + seller.pin.join(",")
                      }
                      target="_blank"
                      rel="noreferrer"
                    >
                      {seller.area}
                    </a>
                  ) : (
                    seller.area
                  )}
                </dd>
              </>
            )}
            <dt className="pickup-wide">{tr("Instructions")}</dt>
            <dd className="pickup-wide">{listing.instr}</dd>
          </dl>
          {myRequests.map((record) => (
            <Note key={record.id}>
              {tr("You reserved")} {record.qty} ·{" "}
              <Link className="link" to={"/reservation/" + record.id}>
                {tr("View reservation")}
              </Link>
            </Note>
          ))}
          {own ? (
            <div className="flex justify-end mt-4">
              <Link className="btn sec" to={"/sell/" + listing.id}>
                {tr("Manage")}
              </Link>
            </div>
          ) : !live ? (
            <Note danger>{tr("This listing is unavailable.")}</Note>
          ) : (
            <>
              <div className="resv-row">
                <div>
                  <b>{tr("Reserve")}</b>
                </div>
                <div className="qty">
                  <Button
                    act="qty"
                    data-d="-1"
                    className="hbtn"
                    aria-label={tr("Decrease quantity")}
                    disabled={count <= 1}
                    onClick={(event) => changeQuantity(-1, event.currentTarget)}
                  >
                    −
                  </Button>
                  <b id="qtyv" aria-live="polite">
                    {count}
                  </b>
                  <Button
                    act="qty"
                    data-d="1"
                    className="hbtn"
                    aria-label={tr("Increase quantity")}
                    disabled={count >= ledger.avail}
                    onClick={(event) => changeQuantity(1, event.currentTarget)}
                  >
                    +
                  </Button>
                </div>
              </div>
              <div className="total">
                <span>{tr("Total · pay in person")}</span>
                <b>{rm(listing.price * count)}</b>
              </div>
              {tooLate && (
                <Note danger>{tr("Booking has closed. Existing pickups can still go ahead.")}</Note>
              )}
              <Button act="reserve" className="btn block sage" disabled={tooLate} onClick={reserve}>
                {tr("Reserve")}
              </Button>
            </>
          )}
        </section>
        <div className="product-support">
          {seller && (
            <div className="box">
              <h2>{tr("Seller")}</h2>
              <div className="seller">
                <Avatar name={seller.name} />
                <div>
                  <b>{seller.name}</b>
                </div>
              </div>
              <div className="row-acts">
                <Link className="btn sec" to={"/seller/" + seller.id}>
                  {tr("Seller profile")}
                </Link>
                {mode === "demo" && !own && (
                  <Button
                    className="btn sec"
                    act="chat"
                    onClick={(event) => {
                      event.currentTarget.focus();
                      chat();
                    }}
                  >
                    {tr("Try demo chat")}
                  </Button>
                )}
              </div>
            </div>
          )}
        </div>
      </article>
      {sections.map(
        ([title, items]) =>
          !!items.length && (
            <section className="sect" key={title}>
              <h2>{title}</h2>
              <div className="grid">
                {items.map((match) => (
                  <Card
                    key={match.id}
                    listing={match}
                    seller={data.stores[match.seller]}
                    distance={distanceTo(data, match.seller)}
                  />
                ))}
              </div>
            </section>
          ),
      )}
    </>
  );
}

export function Seller() {
  const { data, mode, run } = useUI(),
    { id } = useParams(),
    navigate = useNavigate();
  const store = data.stores[id || ""];
  if (!store)
    return (
      <Empty title={tr("Seller not found")}>
        <Link className="btn" to="/market">
          {tr("Back to marketplace")}
        </Link>
      </Empty>
    );
  const listings = browse(data, "", "all").filter((listing) => listing.seller === id);
  return (
    <>
      <Heading
        title={store.name}
        sub={store.area}
        action={
          mode === "demo" && (
            <Button
              className="btn sec"
              onClick={(event) => {
                event.currentTarget.focus();
                void run("openThread", { sellerId: store.id });
                navigate("?chat=" + store.id);
              }}
            >
              {tr("Try demo chat")}
            </Button>
          )
        }
      />
      <div className="box sellerhead">
        <div className="seller">
          <Avatar large name={store.name} />
          <div>
            <b>{store.name}</b>
            <br />
            {tr(store.hours)}
            <p className="mute">
              {store.sample ? tr("Fictional sample seller") : tr("Unverified retailer")}
              {Number.isFinite(distanceTo(data, store.id)) && (
                <> · ≈{distanceTo(data, store.id).toFixed(1)} {tr("km away")}</>
              )}
            </p>
          </div>
        </div>
      </div>
      <section className="sect">
        <h2>{tr("Available listings")}</h2>
        {listings.length ? (
          <div className="grid">
            {listings.map((listing) => (
              <Card key={listing.id} listing={listing} seller={store} />
            ))}
          </div>
        ) : (
          <Empty title={tr("No live listings right now")} />
        )}
      </section>
    </>
  );
}

export function Inbox({ sellerId, close }: { sellerId: string; close: () => void }) {
  const { data, run } = useUI();
  const [params, setParams] = useSearchParams();
  const panel = useRef<HTMLDialogElement>(null);
  useLayoutEffect(() => {
    const element = panel.current;
    if (!element) return;
    const previous = document.activeElement;
    element.showModal();
    return () => {
      element.close();
      if (previous instanceof HTMLElement && previous.isConnected) previous.focus();
    };
  }, []);
  useLayoutEffect(() => {
    panel.current?.querySelector<HTMLButtonElement>("[data-act=closechat]")?.focus();
  }, [sellerId]);
  const threads = Object.values(data.threads || {}),
    thread = threads.find((t) => t.sellerId === sellerId);
  async function send(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = event.currentTarget,
      text = String(new FormData(form).get("message") || "");
    if ((await run("sendMessage", { sellerId, text })).ok) form.reset();
  }
  return (
    <dialog
      ref={panel}
      className="drawer"
      aria-label={tr("Demo messages")}
      onCancel={(event) => {
        event.preventDefault();
        close();
      }}
      onKeyDown={(event) => {
        if (event.key !== "Tab") return;
        const controls = event.currentTarget.querySelectorAll<HTMLElement>(
          "button:not([disabled]), input:not([disabled])",
        );
        const edge = event.shiftKey ? controls[0] : controls[controls.length - 1];
        if (document.activeElement !== edge) return;
        event.preventDefault();
        (event.shiftKey ? controls[controls.length - 1] : controls[0])?.focus();
      }}
      onClick={(event) => {
        if (
          event.target === event.currentTarget &&
          event.clientX < event.currentTarget.getBoundingClientRect().left
        )
          close();
      }}
    >
      <div className="dh">
        <div className="t">
          <b>{data.stores[sellerId]?.name || "Demo messages"}</b>
          {data.stores[sellerId] && <small>{tr("Demo chat")}</small>}
        </div>
        <Button act="closechat" className="hbtn" aria-label={tr("Close messages")} onClick={close}>
          ×
        </Button>
      </div>
      {thread ? (
        <>
          <div className="msgs" id="msgs">
            {thread.msgs.map((msg, i) => (
              <div className={"msg " + msg.from} key={i}>
                {msg.text}
              </div>
            ))}
          </div>
          <div className="quick">
            {[
              tr("Is this still available?"),
              tr("What time can I collect?"),
              "I’m on my way to collect.",
            ].map((text) => (
              <Button
                key={text}
                className="pill"
                onClick={() => run("sendMessage", { sellerId, text })}
              >
                {text}
              </Button>
            ))}
          </div>
          <form className="cform" onSubmit={send}>
            <input
              id="cmsg"
              name="message"
              aria-label={tr("Message")}
              placeholder={tr("Write a message…")}
            />
            <button type="submit" className="btn">
              {tr("Send")}
            </button>
          </form>
        </>
      ) : (
        <div>
          {threads.length ? (
            threads.map((t) => (
              <Button
                className="thread"
                key={t.sellerId}
                onClick={() => {
                  const next = new URLSearchParams(params);
                  next.set("chat", t.sellerId);
                  setParams(next);
                }}
              >
                {data.stores[t.sellerId]?.name}
              </Button>
            ))
          ) : (
            <p className="mute p-6">{tr("No conversations yet.")}</p>
          )}
        </div>
      )}
    </dialog>
  );
}
