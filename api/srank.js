// 원더독 쌓기 월간 랭킹 (Upstash Redis 정렬 집합). 이름마다 이번 달 최고 층수만 남긴다.
const R_URL = process.env.KV_REST_API_URL || process.env.UPSTASH_REDIS_REST_URL || '';
const R_TOKEN = process.env.KV_REST_API_TOKEN || process.env.UPSTASH_REDIS_REST_TOKEN || '';
async function redis(cmds){
  const r = await fetch(R_URL + '/pipeline', {method: 'POST', headers: {authorization: 'Bearer ' + R_TOKEN, 'content-type': 'application/json'}, body: JSON.stringify(cmds)});
  if (!r.ok) throw new Error('redis ' + r.status);
  return (await r.json()).map(x => { if (x.error) throw new Error(x.error); return x.result; });
}
const month = () => new Intl.DateTimeFormat('sv-SE', {timeZone: 'Asia/Seoul'}).format(new Date()).slice(0, 7);
const key = () => 'wd:rank:stack:' + month();
const top = async () => { const [a] = await redis([['ZRANGE', key(), 0, 9, 'REV', 'WITHSCORES']]); const L = []; for (let i = 0; i + 1 < (a || []).length; i += 2) L.push({name: a[i], score: Number(a[i + 1])}); return L; };
async function body(req){ if (req.body && typeof req.body === 'object') return req.body; if (typeof req.body === 'string') return JSON.parse(req.body); let s = ''; for await (const c of req) s += c; return JSON.parse(s || '{}'); }
function send(res, code, obj){ res.statusCode = code; res.setHeader('content-type', 'application/json; charset=utf-8'); res.setHeader('cache-control', 'no-store'); res.end(JSON.stringify(obj)); }

module.exports = async (req, res) => {
  if (!R_URL || !R_TOKEN) return send(res, 503, {error: 'no storage', list: []});
  try {
    if (req.method === 'POST') {
      const b = await body(req);
      const name = String(b.name || '').replace(/[\u0000-\u001f<>]/g, '').trim().slice(0, 12), score = Math.floor(Number(b.score));
      if (!name || !(score >= 1 && score <= 400)) return send(res, 400, {error: 'bad input'});
      await redis([['ZADD', key(), 'GT', score, name], ['EXPIRE', key(), 60 * 60 * 24 * 100]]);
    }
    send(res, 200, {month: month(), list: await top()});
  } catch (e) { send(res, 500, {error: 'failed', list: []}); }
};
