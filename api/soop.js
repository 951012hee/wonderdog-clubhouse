// SOOP 다시보기·캐치 정보: ?ids=title_no,... → {items: {title_no: {title, thumb}}}. 하루 동안 캐시.
async function one(id){
  const ctl = new AbortController(), t = setTimeout(() => ctl.abort(), 6000);
  try {
    const r = await fetch('https://api.m.sooplive.co.kr/station/video/a/view', {method: 'POST', signal: ctl.signal,
      headers: {'content-type': 'application/x-www-form-urlencoded', 'user-agent': 'Mozilla/5.0 (compatible; WonderdogClubhouse/1.0)'},
      body: 'nTitleNo=' + encodeURIComponent(id) + '&nApiLevel=10&nPlaylistIdx=0'});
    if (!r.ok) return null; const j = await r.json(); const d = j && j.result === 1 && j.data; if (!d) return null;
    const th = String(d.thumb || '').replace(/^\/\//, 'https://').replace(/^http:\/\//, 'https://');
    return {title: d.full_title || d.title || '', thumb: /^https:\/\//.test(th) ? th : '', dur: Math.round((Number(d.total_file_duration) || 0) / 1000)};
  } catch { return null; } finally { clearTimeout(t); }
}
module.exports = async (req, res) => {
  const ids = String((req.query && req.query.ids) || '').split(',').map(s => s.trim()).filter(s => /^\d{3,12}$/.test(s)).slice(0, 30);
  const items = {};
  await Promise.all(ids.map(async id => { const v = await one(id); if (v) items[id] = v; }));
  res.setHeader('cache-control', 'public, s-maxage=86400, stale-while-revalidate=604800');
  res.setHeader('content-type', 'application/json; charset=utf-8');
  res.end(JSON.stringify({items}));
};
