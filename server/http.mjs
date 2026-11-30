// Small HTTP helpers shared by the routes

// Throw `new HttpError(400, 'ข้อความ')` from a route; the error handler turns it into JSON
export class HttpError extends Error {
  constructor(status, message, details) {
    super(message);
    this.status = status;
    this.details = details;
  }
}

// Express 5 forwards rejected promises to the error handler, so routes can be plain async functions
export function errorHandler(err, req, res, next) {
  if (res.headersSent) return next(err);
  if (err instanceof HttpError) {
    return res.status(err.status).json({ error: err.message, ...(err.details ? { details: err.details } : {}) });
  }
  if (err.type === 'entity.parse.failed') return res.status(400).json({ error: 'ข้อมูลที่ส่งมาไม่ถูกต้อง' });
  if (err.type === 'entity.too.large') return res.status(413).json({ error: 'ข้อมูลมีขนาดใหญ่เกินไป' });
  // Postgres check / foreign key violations mean the client sent something invalid
  if (err.code === '23514' || err.code === '23503' || err.code === '22P02') {
    return res.status(400).json({ error: 'ข้อมูลไม่ถูกต้อง' });
  }
  console.error(err);
  res.status(500).json({ error: 'เกิดข้อผิดพลาดในระบบ กรุณาลองใหม่อีกครั้ง' });
}

// CSRF guard: requests that change data must come from our own pages
export function sameOrigin(allowed) {
  return (req, res, next) => {
    if (['GET', 'HEAD', 'OPTIONS'].includes(req.method)) return next();
    const origin = req.get('origin');
    if (origin && origin !== allowed) return res.status(403).json({ error: 'คำขอนี้ไม่ได้มาจากเว็บไซต์ของเรา' });
    next();
  };
}

// A cookie another site on the same domain left without URL encoding (50%off) is skipped: decodeURIComponent would throw
// and every request would fail
export function parseCookies(header = '') {
  const out = {};
  for (const part of header.split(';')) {
    const i = part.indexOf('=');
    if (i <= 0) continue;
    try { out[part.slice(0, i).trim()] = decodeURIComponent(part.slice(i + 1).trim()); } catch { /* not ours: skipped */ }
  }
  return out;
}

// A list offset from the query string: a whole number from 0 (Infinity or 1e21 would break the SQL)
export const offsetOf = (v, max = 1_000_000) => {
  const n = Math.trunc(Number(v));
  return Number.isFinite(n) && n > 0 ? Math.min(n, max) : 0;
};

// A numeric record id from the URL, or 0 (no row has it) when PostgreSQL's integer cannot hold it
export const intId = (v) => {
  const n = Number(v);
  return Number.isSafeInteger(n) && n > 0 && n <= 2147483647 ? n : 0;
};

// Trimmed string or null; throws if longer than max
export function str(v, max, label) {
  if (v == null) return null;
  if (typeof v !== 'string') throw new HttpError(400, `${label} ไม่ถูกต้อง`);
  const s = v.trim();
  if (s.length > max) throw new HttpError(400, `${label} ยาวเกิน ${max} ตัวอักษร`);
  return s || null;
}
