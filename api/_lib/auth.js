// 로그인 공통: 관리자(ADMIN_PASSWORD) / 매니저(MANAGER_PASSWORD) 구분, 비밀번호 비교는 시간차 공격에 안전하게,
// 틀린 비밀번호가 반복되면(같은 IP에서 10분에 10번) 잠시 막는다.
const crypto = require('crypto');
const R_URL = process.env.KV_REST_API_URL || process.env.UPSTASH_REDIS_REST_URL || '';
const R_TOKEN = process.env.KV_REST_API_TOKEN || process.env.UPSTASH_REDIS_REST_TOKEN || '';
const ADMIN = process.env.ADMIN_PASSWORD || '';
const MANAGER = process.env.MANAGER_PASSWORD || '';
const LIMIT = 10, WINDOW = 600;

async function redis(cmds){
  if (!R_URL || !R_TOKEN) return null;
  try { const r = await fetch(R_URL + '/pipeline', {method: 'POST', headers: {authorization: 'Bearer ' + R_TOKEN, 'content-type': 'application/json'}, body: JSON.stringify(cmds)});
    if (!r.ok) return null; return (await r.json()).map(x => (x.error ? null : x.result)); } catch { return null; }
}
const same = (a, b) => { const x = crypto.createHash('sha256').update(String(a)).digest(), y = crypto.createHash('sha256').update(String(b)).digest(); return crypto.timingSafeEqual(x, y); };
const ipOf = req => String(req.headers['x-real-ip'] || (req.headers['x-forwarded-for'] || '').split(',')[0] || 'unknown').trim().slice(0, 64);
function passOf(req){ const h = req.headers['x-admin-pass']; if (!h) return ''; try { return decodeURIComponent(h); } catch { return ''; } }

// 결과: 'admin' | 'manager' | '' (틀림) | 'locked' (너무 많이 틀림)
async function roleOf(req){
  const pw = passOf(req); if (!pw) return '';
  const key = 'wd:rl:' + ipOf(req);
  const [n] = (await redis([['GET', key]])) || [];
  if (Number(n || 0) >= LIMIT) return 'locked';
  if (ADMIN && same(pw, ADMIN)) return 'admin';
  if (MANAGER && MANAGER !== ADMIN && same(pw, MANAGER)) return 'manager';
  await redis([['INCR', key], ['EXPIRE', key, WINDOW]]);
  return '';
}
module.exports = {roleOf, ADMIN_PASSWORD: ADMIN};
