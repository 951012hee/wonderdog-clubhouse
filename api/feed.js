// 원더독 클럽하우스 영상 피드
// - 유튜브/쇼츠: 멤버별 유튜브 채널 RSS(최신 15개)에서 가져오고, /shorts/{id} 가 200이면 쇼츠로 분류
// - 캐치: SOOP 방송국 캐치 목록에서 멤버별 가장 최신 1개
// 결과는 Vercel 캐시에 15분 보관한다.
const STATE_URL = 'https://wonderdog-crew.vercel.app/api/state';
const UA = 'Mozilla/5.0 (compatible; WonderdogClubhouse/1.0)';
// 속도: 데이터는 Redis에서 바로 읽고, 채널 ID와 쇼츠 여부(한 번 정해지면 안 바뀜)는 Redis에 기억해 둔다
const R_URL = process.env.KV_REST_API_URL || process.env.UPSTASH_REDIS_REST_URL || '';
const R_TOKEN = process.env.KV_REST_API_TOKEN || process.env.UPSTASH_REDIS_REST_TOKEN || '';
async function redis(cmds){
  if (!R_URL || !R_TOKEN) return null;
  try { const r = await fetch(R_URL + '/pipeline', {method: 'POST', headers: {authorization: 'Bearer ' + R_TOKEN, 'content-type': 'application/json'}, body: JSON.stringify(cmds)});
    if (!r.ok) return null; return (await r.json()).map(x => x.error ? null : x.result); } catch { return null; }
}
const CH = {}, SHORT = {}, NEW_CH = {}, NEW_SHORT = {};

async function get(url, opt = {}, ms = 6000) {
  const ctl = new AbortController(); const t = setTimeout(() => ctl.abort(), ms);
  try { return await fetch(url, { ...opt, signal: ctl.signal, headers: { 'user-agent': UA, ...(opt.headers || {}) } }); }
  finally { clearTimeout(t); }
}
const https = u => (u || '').replace(/^\/\//, 'https://').replace(/^http:\/\//, 'https://');
const unxml = s => (s || '').replace(/&amp;/g, '&').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&#39;/g, "'");

async function channelId(spec) {
  spec = String(spec || '').trim();
  let m = spec.match(/(UC[\w-]{22})/); if (m) return m[1];
  if (!spec) return '';
  if (CH[spec]) return CH[spec];
  const url = /^https?:\/\//.test(spec) ? spec : 'https://www.youtube.com/' + (spec.startsWith('@') ? spec : '@' + spec);
  try {
    const html = await (await get(url, { headers: { 'accept-language': 'ko' } })).text();
    m = html.match(/<link rel="canonical" href="https:\/\/www\.youtube\.com\/channel\/(UC[\w-]{22})"/) || html.match(/"externalId":"(UC[\w-]{22})"/) || html.match(/"channelId":"(UC[\w-]{22})"/);
    if (m) { CH[spec] = NEW_CH[spec] = m[1]; }
    return m ? m[1] : '';
  } catch { return ''; }
}

async function youtube(member, spec) {
  const id = await channelId(spec); if (!id) return [];
  let xml = '';
  try { const r = await get('https://www.youtube.com/feeds/videos.xml?channel_id=' + id); if (!r.ok) return []; xml = await r.text(); } catch { return []; }
  const items = xml.split('<entry>').slice(1, 11).map(e => ({
    id: (e.match(/<yt:videoId>([^<]+)/) || [])[1],
    title: unxml((e.match(/<title>([^<]*)/) || [])[1]),
    date: (e.match(/<published>([^<]+)/) || [])[1] || '',
    member,
  })).filter(x => x.id);
  await Promise.all(items.map(async x => {
    if (x.id in SHORT) { x.short = SHORT[x.id]; return; }
    try { const r = await get('https://www.youtube.com/shorts/' + x.id, { method: 'HEAD', redirect: 'manual' }, 4000); x.short = r.status === 200; if (r.status === 200 || (r.status >= 300 && r.status < 400)) SHORT[x.id] = NEW_SHORT[x.id] = x.short; } catch { x.short = false; }
  }));
  return items.map(x => ({ type: x.short ? 'shorts' : 'youtube', title: x.title, url: (x.short ? 'https://www.youtube.com/shorts/' : 'https://www.youtube.com/watch?v=') + x.id, thumb: 'https://i.ytimg.com/vi/' + x.id + (x.short ? '/hqdefault.jpg' : '/mqdefault.jpg'), date: x.date, member, auto: 1 }));
}

async function catches(member, soop) {
  if (!soop) return [];
  try {
    const r = await get('https://chapi.sooplive.co.kr/api/' + encodeURIComponent(soop) + '/vods/catchstory?page=1&per_page=1');
    if (!r.ok) return [];
    const it = ((await r.json()).data || [])[0]; if (!it || !it.title_no) return [];
    return [{ type: 'catch', title: (it.title || it.title_name || (it.broad_date ? it.broad_date + ' 캐치' : '최신 캐치')), url: 'https://vod.sooplive.com/player/' + it.title_no + '/catch', thumb: https((it.ucc || {}).thumb), date: (it.reg_date || '').replace(' ', 'T') + '+09:00', member, auto: 1 }];
  } catch { return []; }
}

module.exports = async (req, res) => {
  let S = {};
  const pre = await redis([['GET', 'wd:state'], ['HGETALL', 'wd:feed:ch'], ['HGETALL', 'wd:feed:short2']]);
  const kv = a => { const o = {}; if (Array.isArray(a)) for (let i = 0; i + 1 < a.length; i += 2) o[a[i]] = a[i + 1]; return o; };
  if (pre) { try { if (pre[0]) S = JSON.parse(pre[0]); } catch {} Object.assign(CH, kv(pre[1])); for (const [k, v] of Object.entries(kv(pre[2]))) SHORT[k] = v === '1'; }
  if (!S.members) {
    const own = req.headers && req.headers.host ? 'https://' + req.headers.host + '/api/state' : STATE_URL;
    try { const d = await (await get(own)).json(); S = d.state || d; } catch {}
  }
  const members = Array.isArray(S.members) ? S.members : [];
  const site = S.site || {}, ch = site.ch || {}, yt = { ...(ch.yt || {}) };
  // 사이트 링크 중 "이름 유튜브" 형식은 그 멤버의 채널로 본다(관리자가 따로 넣은 값이 우선).
  for (const l of [...(Array.isArray(site.links) ? site.links : []), ...(Array.isArray(S.links) ? S.links : [])]) {
    const m = members.find(m => l && l.label && /youtu/.test(l.url || '') && l.label.replace(/\s/g, '').startsWith(m.name + '유튜브'));
    if (m && !yt[m.id]) yt[m.id] = l.url;
  }
  const jobs = [];
  for (const m of members) {
    for (const spec of String(yt[m.id] || '').split(/[\s,]+/).filter(Boolean)) jobs.push(youtube(m.id, spec));
    jobs.push(catches(m.id, m.soop));
  }
  const all = (await Promise.all(jobs)).flat().sort((a, b) => String(b.date).localeCompare(String(a.date)));
  const pick = t => all.filter(x => x.type === t).slice(0, 40);
  const save = [];
  const nc = Object.entries(NEW_CH).flat(); if (nc.length) save.push(['HSET', 'wd:feed:ch', ...nc]);
  const sh = Object.entries(NEW_SHORT).flatMap(([k, v]) => [k, v ? '1' : '0']); if (sh.length) save.push(['HSET', 'wd:feed:short2', ...sh]);
  if (save.length) await redis(save);
  // 30분마다 새로 모으되, 그사이와 그 뒤 하루 동안은 저장해 둔 결과를 바로 내준다(새로 모으기는 뒤에서)
  res.setHeader('cache-control', 'public, s-maxage=1800, stale-while-revalidate=86400');
  res.setHeader('content-type', 'application/json; charset=utf-8');
  res.end(JSON.stringify({ at: Date.now(), youtube: pick('youtube'), shorts: pick('shorts'), catch: pick('catch'), clip: [] }));
};
