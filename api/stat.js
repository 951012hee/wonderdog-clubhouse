// 사이트 통계 (Upstash Redis). 2027-01-01 00:00(한국 시간)부터만 기록한다.
// POST {t:'visit'|'game'|'letter', d:기기번호, g:게임, m:멤버}  → 숫자만 센다(개인정보 저장 안 함)
// GET (관리자) ?y=2027 → 연간 요약
const R_URL = process.env.KV_REST_API_URL || process.env.UPSTASH_REDIS_REST_URL || '';
const R_TOKEN = process.env.KV_REST_API_TOKEN || process.env.UPSTASH_REDIS_REST_TOKEN || '';
const PASS = process.env.ADMIN_PASSWORD || '';
const START = '2027-01-01';
const GAMES = ['apple', 'suika', 'stack'];
async function redis(cmds){
  const r = await fetch(R_URL + '/pipeline', {method: 'POST', headers: {authorization: 'Bearer ' + R_TOKEN, 'content-type': 'application/json'}, body: JSON.stringify(cmds)});
  if (!r.ok) throw new Error('redis ' + r.status);
  return (await r.json()).map(x => (x.error ? null : x.result));
}
const kst = () => new Intl.DateTimeFormat('sv-SE', {timeZone: 'Asia/Seoul'}).format(new Date());
async function body(req){ if (req.body && typeof req.body === 'object') return req.body; if (typeof req.body === 'string') return JSON.parse(req.body || '{}'); let s = ''; for await (const c of req) s += c; return JSON.parse(s || '{}'); }
function send(res, code, obj){ res.statusCode = code; res.setHeader('content-type', 'application/json; charset=utf-8'); res.setHeader('cache-control', 'no-store'); res.end(JSON.stringify(obj)); }
const isAdmin = req => { const h = req.headers['x-admin-pass']; if (!h || !PASS) return false; try { return decodeURIComponent(h) === PASS; } catch { return false; } };

module.exports = async (req, res) => {
  if (!R_URL || !R_TOKEN) return send(res, 503, {error: 'no storage'});
  try {
    if (req.method === 'POST') {
      const day = kst(); if (day < START) return send(res, 200, {ok: true, waiting: START});
      const b = await body(req), y = day.slice(0, 4), mo = day.slice(0, 7);
      const d = String(b.d || '').replace(/[^\w-]/g, '').slice(0, 40); if (d.length < 8) return send(res, 400, {error: 'bad device'});
      let cmds = [];
      if (b.t === 'visit') cmds = [['PFADD', 'wd:st:v:' + day, d], ['PFADD', 'wd:st:v:' + mo, d], ['PFADD', 'wd:st:v:' + y, d], ['INCR', 'wd:st:vc:' + y], ['INCR', 'wd:st:vc:' + mo]];
      else if (b.t === 'game' && GAMES.includes(b.g)) cmds = [['INCR', 'wd:st:g:' + b.g + ':' + y], ['INCR', 'wd:st:g:' + b.g + ':' + mo], ['PFADD', 'wd:st:gp:' + y, d]];
      else if (b.t === 'letter' && /^[\w-]{1,40}$/.test(b.m || '')) cmds = [['PFADD', 'wd:st:l:' + b.m + ':' + y, d], ['PFADD', 'wd:st:l:' + y, d], ['INCR', 'wd:st:lc:' + b.m + ':' + y]];
      else return send(res, 400, {error: 'bad type'});
      await redis(cmds); return send(res, 200, {ok: true});
    }
    if (!isAdmin(req)) return send(res, 401, {error: 'admin only'});
    const y = /^\d{4}$/.test((req.query && req.query.y) || '') ? req.query.y : kst().slice(0, 4);
    const months = [...Array(12)].map((_, i) => y + '-' + String(i + 1).padStart(2, '0'));
    const cmds = [['PFCOUNT', 'wd:st:v:' + y], ['GET', 'wd:st:vc:' + y], ['PFCOUNT', 'wd:st:l:' + y], ['PFCOUNT', 'wd:st:gp:' + y],
      ...GAMES.map(g => ['GET', 'wd:st:g:' + g + ':' + y]), ...months.map(m => ['PFCOUNT', 'wd:st:v:' + m]), ['PFCOUNT', 'wd:st:v:' + kst()]];
    const r = await redis(cmds); let i = 0;
    const out = {year: y, start: START, visitors: r[i++] || 0, visits: Number(r[i++] || 0), letterWriters: r[i++] || 0, gamePlayers: r[i++] || 0, games: {}, monthly: {}, today: 0};
    GAMES.forEach(g => { out.games[g] = Number(r[i++] || 0); }); months.forEach(m => { out.monthly[m] = r[i++] || 0; }); out.today = r[i++] || 0;
    send(res, 200, out);
  } catch (e) { send(res, 500, {error: 'failed'}); }
};
