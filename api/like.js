// 앨범 사진 하트: GET → {counts: {사진id: 수}}, POST {id, n} → 그 사진 하트 n개 더하기(누를 때마다 +1, 몇 번씩 모아서 보냄)
// 있는 사진에만, 한 곳에서 1분에 120개까지.
const R_URL = process.env.KV_REST_API_URL || process.env.UPSTASH_REDIS_REST_URL || '';
const R_TOKEN = process.env.KV_REST_API_TOKEN || process.env.UPSTASH_REDIS_REST_TOKEN || '';
async function redis(cmds){
  const r = await fetch(R_URL + '/pipeline', {method: 'POST', headers: {authorization: 'Bearer ' + R_TOKEN, 'content-type': 'application/json'}, body: JSON.stringify(cmds)});
  if (!r.ok) throw new Error('redis ' + r.status);
  return (await r.json()).map(x => (x.error ? null : x.result));
}
const ipOf = req => String(req.headers['x-real-ip'] || (req.headers['x-forwarded-for'] || '').split(',')[0] || 'unknown').trim().slice(0, 64);
async function body(req){ if (req.body && typeof req.body === 'object') return req.body; if (typeof req.body === 'string') return JSON.parse(req.body || '{}'); let s = ''; for await (const c of req) { s += c; if (s.length > 2000) throw new Error('big'); } return JSON.parse(s || '{}'); }
function send(res, code, obj){ res.statusCode = code; res.setHeader('content-type', 'application/json; charset=utf-8'); res.setHeader('cache-control', 'no-store'); res.end(JSON.stringify(obj)); }
module.exports = async (req, res) => {
  if (!R_URL || !R_TOKEN) return send(res, 503, {counts: {}});
  try {
    if (req.method === 'GET') { const [a] = await redis([['HGETALL', 'wd:likes']]); const counts = {}; for (let i = 0; i + 1 < (a || []).length; i += 2) counts[a[i]] = Number(a[i + 1]) || 0; return send(res, 200, {counts}); }
    if (req.method !== 'POST') return send(res, 405, {error: 'method'});
    const b = await body(req), id = String(b.id || ''), n = Math.floor(Number(b.n));
    if (!/^[\w-]{1,60}$/.test(id) || !(n >= 1 && n <= 30)) return send(res, 400, {error: 'bad'});
    const ip = ipOf(req), rk = 'wd:rl:like:' + ip;
    const [used, raw] = await redis([['GET', rk], ['GET', 'wd:state']]);
    if (Number(used || 0) + n > 120) return send(res, 429, {error: '잠시 쉬었다가 눌러 주세요'});
    let ok = false; try { const st = JSON.parse(raw || '{}'); ok = ((st.site && st.site.ch && st.site.ch.album) || []).some(a => a && a.id === id); } catch {}
    if (!ok) return send(res, 404, {error: 'no photo'});
    const [count] = await redis([['HINCRBY', 'wd:likes', id, n], ['INCRBY', rk, n], ['EXPIRE', rk, 60]]);
    return send(res, 200, {id, count: Number(count) || 0});
  } catch (e) { return send(res, 500, {error: 'failed'}); }
};
