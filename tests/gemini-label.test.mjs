import { test } from 'node:test'
import assert from 'node:assert/strict'
import { validateExtraction } from '../supabase/functions/extract-label-date/extraction.ts'
import { extractLabelDate } from '../supabase/functions/extract-label-date/handler.ts'

const read = (...pairs) => validateExtraction({
  unclear: false,
  readings: pairs.map(([label, printedDate]) => ({ label, printedDate })),
})

test('Gemini transcription uses exact pack dates and ignores manufacturing dates', () => {
  assert.deepEqual(read(['BEST BEFORE', '31 12 2027']), {
    detection: 'success', date: '2027-12-31', type: 'best-before', raw: 'BEST BEFORE 31 12 2027',
  })
  assert.equal(read(['MFG', '07 09 26'], ['EXP', '05 09 31']).date, '2031-09-05')
  assert.equal(read(['BB', '23DEC26']).date, '2026-12-23')
  assert.deepEqual(read(['GUNA SBL.', '23 DEC 26']), {
    detection: 'success', date: '2026-12-23', type: 'use-by', raw: 'GUNA SBL. 23 DEC 26',
  })
  assert.equal(read(['BAIK SBL', '23 DEC 26']).type, 'best-before')
  assert.equal(read(['', '23DEC26']).detection, 'uncertain')
  assert.equal(read(['MFG', '07 09 26']).detection, 'failed')
  assert.equal(read(['DATE OF MANUFACTURE', '07 09 26']).detection, 'failed')
})

test('Gemini transcription preserves month precision and withholds invalid or conflicting dates', () => {
  assert.deepEqual(read(['MFG', '03/25'], ['EXP', '03/27']), {
    detection: 'uncertain', date: '', month: '2027-03', type: null, raw: 'EXP 03/27',
  })
  for (const pairs of [
    [['EXP', '31/02/2027']],
    [['EXP', '12/11']],
    [['EXP', '24/12/26'], ['EXP', '23/12/26']],
    [['EXP', '24/12/26'], ['BEST BEFORE', '24/12/26']],
    [['EXP', '24/12/26'], ['', '2026-12-23']],
    [['EXP', '03/27'], ['EXP', '31/03/27']],
  ]) assert.equal(read(...pairs).date, '')
  assert.throws(() => validateExtraction({ readings: [{ label: 23 }], unclear: false }))
})

const pngHeader = Uint8Array.of(137, 80, 78, 71, 13, 10, 26, 10)
const env = (name) => ({ SUPABASE_URL: 'https://supabase.example', SUPABASE_SERVICE_ROLE_KEY: 'service', GEMINI_API_KEY: 'gemini' })[name]
const request = (photo = pngHeader, token = 'Bearer user') => new Request('https://supabase.example/functions/v1/extract-label-date', {
  method: 'POST', headers: { 'Content-Type': 'image/png', Authorization: token }, body: photo,
})

function simulate({ authStatus = 200, allowance = 'ok', modelStatus = 200 } = {}) {
  const calls = []
  const send = async (url, init) => {
    calls.push(url)
    if (url.endsWith('/auth/v1/user')) {
      assert.equal(init.headers.Authorization, 'Bearer user')
      return Response.json({ id: 'buyer-id' }, { status: authStatus })
    }
    if (url.endsWith('/freshsave_claim_label_scan')) {
      assert.deepEqual(JSON.parse(init.body), { buyer: 'buyer-id' })
      return Response.json(allowance)
    }
    assert.match(url, /\/gemini-3\.5-flash-lite:generateContent$/)
    assert.equal(init.headers['x-goog-api-key'], 'gemini')
    assert.equal(JSON.parse(init.body).contents[0].parts[1].inlineData.data, Buffer.from(pngHeader).toString('base64'))
    return Response.json({ candidates: [{ finishReason: 'STOP', content: { parts: [{
      text: JSON.stringify({ readings: [{ label: 'EXP', printedDate: '03/27' }], unclear: false }),
    }] } }] }, { status: modelStatus })
  }
  return { calls, send }
}

test('label endpoint requires a real buyer and quota before sending an image to Gemini', async () => {
  for (const [options, status, callCount] of [
    [{ authStatus: 401 }, 401, 1],
    [{ allowance: 'forbidden' }, 403, 2],
    [{ allowance: 'limited' }, 429, 2],
    [{ modelStatus: 429 }, 429, 3],
    [{ modelStatus: 400 }, 503, 3],
    [{}, 200, 3],
  ]) {
    const { calls, send } = simulate(options)
    const result = await extractLabelDate(request(), env, send)
    assert.equal(result.status, status)
    assert.equal(calls.length, callCount)
    if (status === 200) assert.equal((await result.json()).month, '2027-03')
  }
})

test('label endpoint handles a missing secret and rejects oversized or non-image bodies', async () => {
  const { calls, send } = simulate()
  assert.equal((await extractLabelDate(request(), (key) => key === 'GEMINI_API_KEY' ? undefined : env(key), send)).status, 503)
  assert.equal(calls.length, 0)
  assert.equal((await extractLabelDate(request(Uint8Array.of(7)), env, send)).status, 415)
  assert.equal((await extractLabelDate(request(new Uint8Array(2 * 1024 * 1024 + 1)), env, send)).status, 413)
  assert.equal(calls.length, 2)
})

test('label endpoint accepts the staging trial secret when the primary key is absent', async () => {
  const { send } = simulate()
  const trialEnv = (key) => key === 'GEMINI_API_KEY' ? undefined : key === 'TRIAL_KEY' ? 'gemini' : env(key)
  const result = await extractLabelDate(request(), trialEnv, send)
  assert.equal(result.status, 200)
  assert.equal((await result.json()).month, '2027-03')
})
