import { model, prompt, responseSchema, validateExtraction } from "./extraction.ts";

const MAX_BYTES = 2 * 1024 * 1024;
const cors = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, apikey, content-type, x-client-info",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
};

function json(payload: unknown, status = 200) {
  return Response.json(payload, { status, headers: { ...cors, "Cache-Control": "no-store" } });
}

async function photoBytes(body: ReadableStream<Uint8Array>) {
  const reader = body.getReader();
  const chunks: Uint8Array[] = [];
  let bytes = 0;
  try {
    for (;;) {
      const { value, done } = await reader.read();
      if (done) break;
      bytes += value.length;
      if (bytes > MAX_BYTES) {
        await reader.cancel();
        return null;
      }
      chunks.push(value);
    }
  } finally {
    reader.releaseLock();
  }
  const result = new Uint8Array(bytes);
  let offset = 0;
  for (const chunk of chunks) {
    result.set(chunk, offset);
    offset += chunk.length;
  }
  return result;
}

type Env = (key: string) => string | undefined;

export async function extractLabelDate(request: Request, env: Env, send = fetch) {
  if (request.method === "OPTIONS") return new Response(null, { status: 204, headers: cors });
  if (request.method !== "POST") return json({ error: "method" }, 405);
  const authorization = request.headers.get("Authorization");
  if (!authorization?.startsWith("Bearer ")) return json({ error: "unauthorized" }, 401);
  const mimeType = request.headers.get("Content-Type");
  if ((mimeType !== "image/jpeg" && mimeType !== "image/png") || !request.body)
    return json({ error: "image_type" }, 415);
  if (Number(request.headers.get("Content-Length")) > MAX_BYTES) return json({ error: "image_size" }, 413);

  const project = env("SUPABASE_URL");
  const serviceKey = env("SUPABASE_SERVICE_ROLE_KEY");
  const geminiKey = env("GEMINI_API_KEY")?.trim() || env("TRIAL_KEY")?.trim();
  if (!project || !serviceKey || !geminiKey) return json({ error: "unavailable" }, 503);
  try {
    const user = await send(`${project}/auth/v1/user`, {
      headers: { apikey: serviceKey, Authorization: authorization },
      signal: AbortSignal.timeout(5_000),
    });
    if (user.status === 401 || user.status === 403) return json({ error: "unauthorized" }, 401);
    if (!user.ok) return json({ error: "unavailable" }, 503);
    const { id } = await user.json();
    if (!id) return json({ error: "unauthorized" }, 401);

    const bytes = await photoBytes(request.body);
    if (!bytes) return json({ error: "image_size" }, 413);
    const header = mimeType === "image/png" ? [137, 80, 78, 71, 13, 10, 26, 10] : [255, 216, 255];
    if (!header.every((byte, index) => byte === bytes[index])) return json({ error: "image_type" }, 415);

    const quota = await send(`${project}/rest/v1/rpc/freshsave_claim_label_scan`, {
      method: "POST",
      headers: {
        apikey: serviceKey,
        Authorization: `Bearer ${serviceKey}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({ buyer: id }),
      signal: AbortSignal.timeout(5_000),
    });
    if (!quota.ok) return json({ error: "unavailable" }, 503);
    const allowance = await quota.json();
    if (allowance === "forbidden") return json({ error: "forbidden" }, 403);
    if (allowance === "limited") return json({ error: "limited" }, 429);
    if (allowance !== "ok") return json({ error: "unavailable" }, 503);

    let binary = "";
    for (let i = 0; i < bytes.length; i += 8_192)
      binary += String.fromCharCode(...bytes.subarray(i, i + 8_192));
    const result = await send(`https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent`, {
      method: "POST",
      headers: { "x-goog-api-key": geminiKey, "Content-Type": "application/json" },
      body: JSON.stringify({
        contents: [{ parts: [{ text: prompt }, { inlineData: { mimeType, data: btoa(binary) } }] }],
        generationConfig: {
          responseMimeType: "application/json",
          responseJsonSchema: responseSchema,
          thinkingConfig: { thinkingLevel: "MINIMAL" },
          maxOutputTokens: 512,
        },
      }),
      signal: AbortSignal.timeout(18_000),
    });
    if (result.status === 429) return json({ error: "limited" }, 429);
    if (!result.ok) return json({ error: "unavailable" }, 503);
    const modelResult = await result.json();
    const candidate = modelResult.candidates?.[0];
    if (candidate?.finishReason !== "STOP") return json({ error: "unavailable" }, 503);
    const transcription = candidate.content?.parts?.find((part: { text?: string; thought?: boolean }) => !part.thought && part.text)?.text;
    if (typeof transcription !== "string") return json({ error: "unavailable" }, 503);
    return json(validateExtraction(JSON.parse(transcription)));
  } catch {
    return json({ error: "unavailable" }, 503);
  }
}
