// 원더독 클럽하우스 데이터 저장소 (Upstash Redis)
// - 저장 1번 = Redis 명령 3개(SET + 기록 LPUSH + LTRIM). 읽기 1번 = GET 1개.
// - Redis가 아직 비어 있으면 옛 서버(Blob)에서 한 번 가져와 옮긴다. 옛 서버도 못 읽으면 rev 0을 돌려줘서
//   화면이 저장을 막게 한다(빈 데이터로 진짜 데이터를 덮어쓰지 않도록).
const OLD = 'https://wonderdog-crew.vercel.app/api/state';
const KEY = 'wd:state', HIST = 'wd:hist', KEEP = 30;
const R_URL = process.env.KV_REST_API_URL || process.env.UPSTASH_REDIS_REST_URL || '';
const R_TOKEN = process.env.KV_REST_API_TOKEN || process.env.UPSTASH_REDIS_REST_TOKEN || '';
const PASS = process.env.ADMIN_PASSWORD || '';

async function redis(cmds){
  const r = await fetch(R_URL + '/pipeline', {method: 'POST', headers: {authorization: 'Bearer ' + R_TOKEN, 'content-type': 'application/json'}, body: JSON.stringify(cmds)});
  if (!r.ok) throw new Error('redis ' + r.status);
  const out = await r.json();
  return out.map(x => { if (x.error) throw new Error(x.error); return x.result; });
}
const isAdmin = req => { const h = req.headers['x-admin-pass']; if (!h || !PASS) return false; try { return decodeURIComponent(h) === PASS; } catch (e) { return false; } };
async function readBody(req){ if (req.body && typeof req.body === 'object') return req.body; if (typeof req.body === 'string') return JSON.parse(req.body); let s = ''; for await (const c of req) s += c; return JSON.parse(s || '{}'); }
function send(res, code, obj){ res.statusCode = code; res.setHeader('content-type', 'application/json; charset=utf-8'); res.setHeader('cache-control', 'no-store'); res.end(JSON.stringify(obj)); }

// 한 번만: 예전 기본 플레이리스트 곡들을 황원태 LP로 옮겨 담는다(이미 했으면 건너뜀)
async function migrate(st){
  try {
    const ch = st && st.site && st.site.ch; if (!ch) return st;
    // 한 번만: 원더독 LP(기본 플레이리스트) 비우기 — 곡들은 황원태 LP에 옮겨 둠
    if (ch.mlpMoved && !ch.lpCleared) { ch.lp = {...(ch.lp || {}), list: [], url: '', title: '', id: ''}; ch.bgm = ''; ch.bgmTitle = ''; ch.lpCleared = 1; st.rev = (st.rev || 0) + 1;
      await redis([['SET', KEY, JSON.stringify(st)], ['LPUSH', HIST, JSON.stringify(st)], ['LTRIM', HIST, 0, KEEP - 1]]); return st; }
    if (ch.mlpMoved) return st;
    const list = Array.isArray(ch.lp && ch.lp.list) ? ch.lp.list.filter(t => t && /^https:\/\//.test(t.url || '')) : [];
    ch.mlp = ch.mlp && typeof ch.mlp === 'object' ? ch.mlp : {};
    if (list.length && !(Array.isArray(ch.mlp.hwangwontae) && ch.mlp.hwangwontae.length)) ch.mlp.hwangwontae = list.map(t => ({title: t.title || '', url: t.url}));
    ch.mlpMoved = 1; st.rev = (st.rev || 0) + 1;
    await redis([['SET', KEY, JSON.stringify(st)], ['LPUSH', HIST, JSON.stringify(st)], ['LTRIM', HIST, 0, KEEP - 1]]);
  } catch (e) {}
  return st;
}
async function current(){
  const [raw] = await redis([['GET', KEY]]);
  if (raw) return migrate(JSON.parse(raw));
  // 처음 한 번: 옛 서버에서 정확한 데이터를 가져와 옮긴다
  try {
    const r = await fetch(OLD + '?exact=1&t=' + Date.now(), {headers: {'x-admin-pass': encodeURIComponent(PASS)}, cache: 'no-store'});
    if (r.ok) { const s = await r.json(); if (s && s.rev > 0) { await redis([['SET', KEY, JSON.stringify(s)], ['LPUSH', HIST, JSON.stringify(s)], ['LTRIM', HIST, 0, KEEP - 1]]); return s; } }
  } catch (e) {}
  return null;
}

module.exports = async (req, res) => {
  try {
    if (!R_URL || !R_TOKEN) { // 저장소 연결 전: 옛 서버를 그대로 쓴다
      const r = await fetch(OLD + (req.url.includes('?') ? req.url.slice(req.url.indexOf('?')) : ''), {method: req.method, headers: {'x-admin-pass': req.headers['x-admin-pass'] || '', 'content-type': 'application/json'}, body: req.method === 'PUT' ? JSON.stringify(await readBody(req)) : undefined});
      res.statusCode = r.status; res.setHeader('content-type', 'application/json; charset=utf-8'); res.setHeader('cache-control', 'no-store'); return res.end(await r.text());
    }
    if (req.method === 'GET') {
      const s = await current();
      if (s) return send(res, 200, s);
      // 아직 옮기지 못함: 옛 서버가 주는 값(차단 중이면 rev 0 기본값)을 그대로 보여 준다
      const r = await fetch(OLD + '?t=' + Date.now(), {cache: 'no-store'});
      return send(res, 200, r.ok ? await r.json() : {rev: 0});
    }
    if (req.method === 'PUT') {
      if (!isAdmin(req)) return send(res, 401, {error: 'unauthorized'});
      const body = await readBody(req);
      if (!body || typeof body.state !== 'object') return send(res, 400, {error: 'bad body'});
      const cur = await current();
      if (!cur) return send(res, 503, {error: '데이터를 아직 옮기지 못해서 저장할 수 없어요'});
      if ((body.rev || 0) !== (cur.rev || 0)) return send(res, 409, {error: 'conflict', state: cur});
      const next = {...body.state, rev: (cur.rev || 0) + 1, savedAt: Date.now()};
      const txt = JSON.stringify(next);
      await redis([['SET', KEY, txt], ['LPUSH', HIST, txt], ['LTRIM', HIST, 0, KEEP - 1]]);
      return send(res, 200, {state: next});
    }
    return send(res, 405, {error: 'method'});
  } catch (e) { console.error('state error', e); return send(res, 500, {error: String(e && e.message || e)}); }
};
