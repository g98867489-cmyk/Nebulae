// ═══════════════════════════════════════════════════════════════
// NEBULA AI — Production Proxy (40 Users)
// Vercel Edge Function | api/gemini.js
// ═══════════════════════════════════════════════════════════════

export const config = { runtime: 'edge' };

// ── CONFIG — 40 users ke liye tuned ────────────────────────────
const CFG = {
  RATE_PER_MIN:       15,
  RATE_PER_HOUR:      80,
  RATE_PER_DAY:      200,
  GLOBAL_PER_MIN:    100,
  GLOBAL_PER_HOUR:   800,
  MAX_BODY_BYTES:  1_500_000,
  MAX_TOKENS:           8192,
  TIMEOUT_MS:          28000,
  MODELS: ['gemini-2.0-flash', 'gemini-2.5-flash', 'gemini-2.0-flash-lite'],
  ALLOWED_ORIGIN: '*',
};

// ── IN-MEMORY STORES ─────────────────────────────────────────────
const ipStore  = new Map();
const globalRL = { min: { n:0, t:0 }, hour: { n:0, t:0 } };

// ── CORS ─────────────────────────────────────────────────────────
function corsHeaders(origin) {
  const allowed = CFG.ALLOWED_ORIGIN === '*' ? '*'
    : (origin === CFG.ALLOWED_ORIGIN ? origin : '');
  return {
    'Access-Control-Allow-Origin':  allowed,
    'Access-Control-Allow-Methods': 'POST, OPTIONS',
    'Access-Control-Allow-Headers': 'Content-Type, X-Session-Id',
    'Access-Control-Max-Age':       '86400',
  };
}

function json(data, status = 200, extra = {}) {
  return new Response(JSON.stringify(data), {
    status,
    headers: { 'Content-Type': 'application/json', ...extra },
  });
}

// ── RATE LIMITER ─────────────────────────────────────────────────
function checkRateLimit(ip) {
  const now = Date.now();

  // Global per-minute
  if (now - globalRL.min.t > 60_000) { globalRL.min.n = 0; globalRL.min.t = now; }
  globalRL.min.n++;
  if (globalRL.min.n > CFG.GLOBAL_PER_MIN)
    return { ok:false, reason:'Server busy — 30 sec baad try karo.', retryAfter:30 };

  // Global per-hour
  if (now - globalRL.hour.t > 3_600_000) { globalRL.hour.n = 0; globalRL.hour.t = now; }
  globalRL.hour.n++;
  if (globalRL.hour.n > CFG.GLOBAL_PER_HOUR)
    return { ok:false, reason:'Server hourly limit — thodi der mein reset hoga.', retryAfter:300 };

  // Per-IP
  const e = ipStore.get(ip) || {
    min:  { n:0, t:now }, hour: { n:0, t:now }, day: { n:0, t:now }
  };

  if (now - e.min.t  > 60_000)      { e.min.n  = 0; e.min.t  = now; }
  if (now - e.hour.t > 3_600_000)   { e.hour.n = 0; e.hour.t = now; }
  if (now - e.day.t  > 86_400_000)  { e.day.n  = 0; e.day.t  = now; }

  e.min.n++; e.hour.n++; e.day.n++;
  ipStore.set(ip, e);

  if (e.min.n  > CFG.RATE_PER_MIN)  return { ok:false, reason:'Bahut fast! Ek minute ruko.',         retryAfter:20   };
  if (e.hour.n > CFG.RATE_PER_HOUR) return { ok:false, reason:'Hourly limit — 1 ghante baad aao.',   retryAfter:600  };
  if (e.day.n  > CFG.RATE_PER_DAY)  return { ok:false, reason:'Aaj ki limit khatam — kal aana!',     retryAfter:3600 };

  return { ok:true };
}

// ── VALIDATE BODY ─────────────────────────────────────────────────
function validateBody(body) {
  if (!CFG.MODELS.includes(body.model))          return 'Invalid model.';
  if (!body.contents || !body.contents.length)   return 'Contents missing.';
  if (body.contents.length > 50)                 return 'Too many messages.';

  // Cap tokens silently
  if (body.generationConfig?.maxOutputTokens > CFG.MAX_TOKENS)
    body.generationConfig.maxOutputTokens = CFG.MAX_TOKENS;

  // Check parts
  for (const msg of body.contents) {
    if (!Array.isArray(msg.parts))  return 'Invalid message format.';
    if (msg.parts.length > 10)      return 'Too many parts in one message.';
  }
  return null;
}

// ── MAIN HANDLER ─────────────────────────────────────────────────
export default async function handler(req) {
  const origin = req.headers.get('origin') || '';
  const cors   = corsHeaders(origin);

  // Preflight
  if (req.method === 'OPTIONS') return new Response(null, { status:204, headers:cors });
  if (req.method !== 'POST')    return json({ error:'Method not allowed.' }, 405, cors);

  // IP
  const ip = req.headers.get('x-forwarded-for')?.split(',')[0]?.trim()
           || req.headers.get('cf-connecting-ip')
           || 'unknown';

  // Rate limit
  const rl = checkRateLimit(ip);
  if (!rl.ok) return json({ error: rl.reason }, 429, { ...cors, 'Retry-After': String(rl.retryAfter) });

  // Body size
  const cl = parseInt(req.headers.get('content-length') || '0');
  if (cl > CFG.MAX_BODY_BYTES) return json({ error:'Request too large. Max 1.5MB.' }, 413, cors);

  // Parse
  let body;
  try { body = await req.json(); }
  catch { return json({ error:'Invalid JSON.' }, 400, cors); }

  const { stream = false, ...geminiPayload } = body;

  // Validate
  const err = validateBody(geminiPayload);
  if (err) return json({ error: err }, 400, cors);

  // API Key — sirf server pe
  const GEMINI_KEY = process.env.GEMINI_API_KEY;
  if (!GEMINI_KEY) return json({ error:'Server misconfigured.' }, 500, cors);

  // Build endpoint
  const model    = geminiPayload.model;
  const endpoint = stream
    ? `https://generativelanguage.googleapis.com/v1beta/models/${model}:streamGenerateContent?alt=sse&key=${GEMINI_KEY}`
    : `https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent?key=${GEMINI_KEY}`;

  const { model: _m, ...finalPayload } = geminiPayload;

  // Timeout
  const controller = new AbortController();
  const tid = setTimeout(() => controller.abort(), CFG.TIMEOUT_MS);

  try {
    const res = await fetch(endpoint, {
      method:  'POST',
      headers: { 'Content-Type': 'application/json' },
      body:    JSON.stringify(finalPayload),
      signal:  controller.signal,
    });
    clearTimeout(tid);

    // Stream passthrough
    if (stream) {
      return new Response(res.body, {
        status: res.status,
        headers: {
          ...cors,
          'Content-Type':      'text/event-stream',
          'Cache-Control':     'no-cache, no-transform',
          'X-Accel-Buffering': 'no',
        },
      });
    }

    // Non-stream
    const data = await res.json();
    if (!res.ok) {
      const msg = data?.error?.message || '';
      if (res.status === 429 || msg.includes('quota') || msg.includes('RESOURCE_EXHAUSTED'))
        return json({ error:'AI limit — thodi der baad try karo.' }, 429, cors);
      if (res.status === 400)
        return json({ error:'Invalid request.' }, 400, cors);
      return json({ error:'AI service error.' }, 502, cors);
    }

    return new Response(JSON.stringify(data), {
      status:  200,
      headers: { ...cors, 'Content-Type':'application/json' },
    });

  } catch (e) {
    clearTimeout(tid);
    if (e.name === 'AbortError')
      return json({ error:'Timeout — internet slow hai, dobara try karo.' }, 504, cors);
    return json({ error:'Server error.' }, 502, cors);
  }
}
