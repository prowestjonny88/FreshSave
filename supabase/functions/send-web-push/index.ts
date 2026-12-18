import { createClient } from "npm:@supabase/supabase-js@2.119.2";
import webPush from "npm:web-push@3.6.7";

interface Delivery {
  lang?: string;
  id: string;
  lease: string;
  endpoint: string;
  p256dh: string;
  auth_secret: string;
  notification_id: string;
  category: string;
  title: string;
  href: string;
}

const pushHosts = /^(?:fcm\.googleapis\.com|updates\.push\.services\.mozilla\.com|(?:[a-z0-9-]+\.)+(?:push\.apple\.com|notify\.windows\.com))$/;
const reservationTitles = new Set([
  "New reservation request",
  "Ready for pickup",
  "Reservation expired",
  "Reservation declined",
  "Reservation cancelled",
  "Handover recorded",
]);

function notification(job: Delivery) {
  const reservation = job.category === "resv";
  const title = reservation
    ? reservationTitles.has(job.title) ? job.title : "Reservation update"
    : job.category === "stock" ? "Stock reminder" : "Food date reminder";
  return JSON.stringify({
    title: job.lang==="ms" ? ({
      "New reservation request":"Permintaan tempahan baharu","Ready for pickup":"Sedia diambil",
      "Reservation expired":"Tempahan tamat","Reservation declined":"Tempahan ditolak",
      "Reservation cancelled":"Tempahan dibatalkan","Handover recorded":"Serahan direkod",
      "Stock reminder":"Peringatan stok","Food date reminder":"Peringatan tarikh makanan"
    } as Record<string,string>)[title] ?? "Kemas kini tempahan" : title,
    body: job.lang==="ms" ? (reservation?"Buka FreshSave untuk melihat tempahan.":"Buka FreshSave untuk menyemak peringatan.") : reservation ? "Open FreshSave to see your reservation." : "Open FreshSave to check your reminders.",
    href: job.href,
    tag: job.notification_id,
  });
}

async function deliver(job: Delivery, vapidDetails: { subject: string; publicKey: string; privateKey: string }) {
  try {
    const target = new URL(job.endpoint);
    if (target.protocol !== "https:" || target.port || target.username || target.password ||
      target.hash || !pushHosts.test(target.hostname)) return "failed";
    const request = webPush.generateRequestDetails(
      { endpoint: target.href, keys: { p256dh: job.p256dh, auth: job.auth_secret } },
      notification(job),
      { vapidDetails, TTL: 900 },
    );
    const response = await fetch(request.endpoint, {
      method: request.method,
      headers: request.headers,
      body: request.body ? new Uint8Array(request.body) : undefined,
      redirect: "error",
      signal: AbortSignal.timeout(8000),
    });
    await response.body?.cancel();
    if (response.ok) return "sent";
    if (response.status === 404 || response.status === 410) return "gone";
    return response.status === 429 || response.status >= 500 ? "retry" : "failed";
  } catch {
    return "retry";
  }
}

Deno.serve(async (request) => {
  if (request.method !== "POST") return new Response(null, { status: 405 });
  const secret = Deno.env.get("PUSH_DISPATCH_SECRET");
  if (!secret || request.headers.get("authorization") !== `Bearer ${secret}`) {
    return new Response(null, { status: 401 });
  }
  const subject = Deno.env.get("PUSH_VAPID_SUBJECT");
  const publicKey = Deno.env.get("PUSH_VAPID_PUBLIC_KEY");
  const privateKey = Deno.env.get("PUSH_VAPID_PRIVATE_KEY");
  const project = Deno.env.get("SUPABASE_URL");
  const serviceKey = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY");
  if (!subject || !publicKey || !privateKey || !project || !serviceKey) {
    return new Response("Missing Web Push configuration", { status: 503 });
  }
  try {
    webPush.setVapidDetails(subject, publicKey, privateKey);
  } catch {
    return new Response("Invalid Web Push configuration", { status: 503 });
  }
  const db = createClient(project, serviceKey, {
    auth: { autoRefreshToken: false, persistSession: false },
  });
  const { data, error } = await db.rpc("freshsave_claim_push");
  if (error) return new Response("Could not claim deliveries", { status: 503 });
  const jobs: Delivery[] = data || [];
  let recorded = 0;
  for (let offset = 0; offset < jobs.length; offset += 10) {
    await Promise.all(jobs.slice(offset, offset + 10).map(async (job) => {
      const outcome = await deliver(job, { subject, publicKey, privateKey });
      const result = await db.rpc("freshsave_finish_push", {
        delivery: job.id,
        claim: job.lease,
        outcome,
      });
      if (!result.error) recorded++;
    }));
  }
  return Response.json({ claimed: jobs.length, recorded }, { status: recorded === jobs.length ? 200 : 503 });
});
