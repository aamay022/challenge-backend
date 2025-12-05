// Lightweight resilient client for event.com/addEvent
const WINDOW = 30_000; // ms
const THRESHOLD = 3;
const INIT_BACKOFF = 10_000;
const MAX_BACKOFF = 60_000;

let failures = [];
let state = 'CLOSED'; // CLOSED | OPEN | HALF_OPEN
let openUntil = 0;
let backoff = INIT_BACKOFF;
let probeInFlight = false;

const now = () => Date.now();
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

function prune() {
  const cutoff = now() - WINDOW;
  while (failures.length && failures[0] < cutoff) failures.shift();
}

function recordFail() {
  failures.push(now());
  prune();
  if (failures.length >= THRESHOLD && state !== 'OPEN') {
    state = 'OPEN';
    openUntil = now() + backoff;
    backoff = Math.min(backoff * 2, MAX_BACKOFF);
  }
}

function recordOk() {
  failures = [];
  state = 'CLOSED';
  backoff = INIT_BACKOFF;
  probeInFlight = false;
}

function jitter(attempt, base = 200, cap = 8000) {
  const exp = Math.min(base * (2 ** attempt), cap);
  return Math.random() * exp;
}

async function addEvent(body) {
  if (state === 'OPEN' && now() < openUntil) {
    const retryAfter = Math.max(1, Math.ceil((openUntil - now()) / 1000));
    const e = new Error('CIRCUIT_OPEN');
    e.code = 'CIRCUIT_OPEN';
    e.retryAfter = retryAfter;
    throw e;
  }

  if (state === 'OPEN' && now() >= openUntil) {
    state = 'HALF_OPEN';
    probeInFlight = false;
  }

  if (state === 'HALF_OPEN' && probeInFlight) {
    const e = new Error('CIRCUIT_OPEN');
    e.code = 'CIRCUIT_OPEN';
    e.retryAfter = 1;
    throw e;
  }

  const maxRetries = 3;
  let attempt = 0;

  while (true) {
    if (state === 'HALF_OPEN') probeInFlight = true;

    try {
      const payload = JSON.stringify({ id: Date.now(), ...body });
      const res = await fetch('http://event.com/addEvent', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: payload,
      });

      if (!res.ok) {
        const text = await res.text().catch(() => '');
        const err = new Error(text || res.statusText || 'upstream error');
        err.code = 'UPSTREAM_ERROR';
        err.status = res.status;
        throw err;
      }

      const data = await res.json().catch(() => null);
      recordOk();
      return data;
    } catch (err) {
      recordFail();

      if (state === 'HALF_OPEN') {
        state = 'OPEN';
        openUntil = now() + backoff;
        backoff = Math.min(backoff * 2, MAX_BACKOFF);
        probeInFlight = false;
        const e = new Error('CIRCUIT_REOPENED');
        e.code = 'CIRCUIT_REOPENED';
        e.retryAfter = Math.max(1, Math.ceil((openUntil - now()) / 1000));
        throw e;
      }

      if (state === 'OPEN') {
        const retryAfter = Math.max(1, Math.ceil((openUntil - now()) / 1000));
        const e = new Error('CIRCUIT_OPEN');
        e.code = 'CIRCUIT_OPEN';
        e.retryAfter = retryAfter;
        throw e;
      }

      if (attempt >= maxRetries) throw err;

      const d = jitter(attempt);
      await sleep(d);
      attempt += 1;
    }
  }
}

export default { addEvent };
