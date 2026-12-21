// 유튜브 영상 제목 가져오기: /api/yt?ids=a,b → {items:{a:{title,author}}}
// 브라우저에서는 막히는 oEmbed를 서버에서 대신 부른다. 결과는 하루 캐시.
module.exports = async (req, res) => {
  const ids = String((req.query && req.query.ids) || new URL(req.url, 'http://x').searchParams.get('ids') || '')
    .split(',').map(s => s.trim()).filter(s => /^[\w-]{11}$/.test(s)).slice(0, 50);
  const items = {};
  await Promise.all(ids.map(async id => {
    try {
      const ctl = new AbortController(); const t = setTimeout(() => ctl.abort(), 5000);
      const r = await fetch('https://www.youtube.com/oembed?format=json&url=' + encodeURIComponent('https://www.youtube.com/watch?v=' + id), {signal: ctl.signal});
      clearTimeout(t);
      if (r.ok) { const d = await r.json(); items[id] = {title: d.title || '', author: d.author_name || ''}; }
    } catch (e) {}
  }));
  res.setHeader('cache-control', 'public, s-maxage=86400, stale-while-revalidate=604800');
  res.setHeader('content-type', 'application/json; charset=utf-8');
  res.end(JSON.stringify({items}));
};
