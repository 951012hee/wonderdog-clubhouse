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
const {roleOf} = require('./_lib/auth');
// 관리자(매니저) 비밀번호로 바꿀 수 있는 곳: 일정(events·recurring), 멤버 정보(members, ch.yt), 플레이리스트(ch.mlp·ch.lp·ch.bgm·ch.bgmTitle),
// 방송국(컨텐츠 추천 ch.recs, 공지 ch.notices, 방송국 아이콘 ch.icons), 앨범(ch.album), 영상(ch.videos).
// 그 밖(엽서·날씨·시작일·사이트 설정 등)의 값이 하나라도 달라지면 서버가 저장을 거절한다 — 마스터만 가능.
const MGR_TOP = new Set(['events', 'recurring', 'members', 'rev', 'savedAt']);
const MGR_CH = new Set(['mlp', 'lp', 'bgm', 'bgmTitle', 'yt', 'recs', 'notices', 'icons', 'album', 'videos', 'nyHide']);
const canon = v => JSON.stringify(v, (k, x) => (x && typeof x === 'object' && !Array.isArray(x)) ? Object.keys(x).sort().reduce((o, kk) => { o[kk] = x[kk]; return o; }, {}) : x);
function managerOk(cur, next){
  const keys = o => Object.keys(o && typeof o === 'object' ? o : {});
  for (const k of new Set([...keys(cur), ...keys(next)])) { if (MGR_TOP.has(k) || k === 'site') continue; if (canon(cur[k]) !== canon(next[k])) return 'top:' + k; }
  const cs = cur.site || {}, ns = next.site || {};
  for (const k of new Set([...keys(cs), ...keys(ns)])) { if (k === 'ch') continue; if (canon(cs[k]) !== canon(ns[k])) return 'site:' + k; }
  const cc = cs.ch || {}, nc = ns.ch || {};
  for (const k of new Set([...keys(cc), ...keys(nc)])) { if (MGR_CH.has(k)) continue; if (canon(cc[k]) !== canon(nc[k])) return 'ch:' + k; }
  // 멤버를 새로 만들거나 지우는 것은 관리자만
  const ids = L => (Array.isArray(L) ? L : []).map(m => m && m.id).sort().join(',');
  if (ids(cur.members) !== ids(next.members)) return 'members:list';
  return '';
}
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
      const role = await roleOf(req);
      if (role === 'locked') return send(res, 429, {error: '비밀번호를 너무 많이 틀렸어요. 10분 뒤에 다시 해 주세요.'});
      if (role !== 'admin' && role !== 'manager') return send(res, 401, {error: 'unauthorized'});
      const body = await readBody(req);
      if (!body || typeof body.state !== 'object') return send(res, 400, {error: 'bad body'});
      const cur = await current();
      if (!cur) return send(res, 503, {error: '데이터를 아직 옮기지 못해서 저장할 수 없어요'});
      if ((body.rev || 0) !== (cur.rev || 0)) return send(res, 409, {error: 'conflict', state: cur});
      if (JSON.stringify(body.state).length > 900000) return send(res, 413, {error: 'too big'});
      if (role === 'manager') { const bad = managerOk(cur, body.state); if (bad) return send(res, 403, {error: '매니저는 일정·멤버 정보·플레이리스트만 바꿀 수 있어요.', where: bad}); }
      const next = {...body.state, rev: (cur.rev || 0) + 1, savedAt: Date.now()};
      const txt = JSON.stringify(next);
      await redis([['SET', KEY, txt], ['LPUSH', HIST, txt], ['LTRIM', HIST, 0, KEEP - 1]]);
      return send(res, 200, {state: next});
    }
    return send(res, 405, {error: 'method'});
  } catch (e) { console.error('state error', e); return send(res, 500, {error: String(e && e.message || e)}); }
};
