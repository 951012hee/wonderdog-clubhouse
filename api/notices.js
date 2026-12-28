// 멤버별 SOOP 방송국 공지: 방송국 메뉴에서 이름에 '공지'가 들어간 게시판을 찾아(방송공지·뱅온공지 우선)
// 가장 최근 글 1개를 가져온다. 애청자 공개 등 볼 수 없는 게시판은 건너뛴다. 결과는 Vercel 캐시에 3분(그사이엔 저장해 둔 결과를 바로 준다).
const STATE_URL = 'https://wonderdog-crew.vercel.app/api/state';
const UA = 'Mozilla/5.0 (compatible; WonderdogClubhouse/1.0)';
const R_URL = process.env.KV_REST_API_URL || process.env.UPSTASH_REDIS_REST_URL || '';
const R_TOKEN = process.env.KV_REST_API_TOKEN || process.env.UPSTASH_REDIS_REST_TOKEN || '';

async function get(url, ms = 6000) {
  const ctl = new AbortController(); const t = setTimeout(() => ctl.abort(), ms);
  try { return await fetch(url, { signal: ctl.signal, headers: { 'user-agent': UA, accept: 'application/json' } }); }
  finally { clearTimeout(t); }
}
async function state(host) {
  if (R_URL && R_TOKEN) {
    try { const r = await fetch(R_URL + '/get/wd:state', { headers: { authorization: 'Bearer ' + R_TOKEN } }); const j = await r.json(); if (j && j.result) return JSON.parse(j.result); } catch {}
  }
  try { const d = await (await get(host ? 'https://' + host + '/api/state' : STATE_URL)).json(); return d.state || d; } catch { return {}; }
}
const text = html => String(html || '')
  .replace(/<br\s*\/?>/gi, '\n').replace(/<\/(p|div|li|h\d)>/gi, '\n').replace(/<[^>]+>/g, '')
  .replace(/&nbsp;/g, ' ').replace(/&amp;/g, '&').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&#39;/g, "'")
  .split('\n').map(s => s.trim()).filter(Boolean).join(' ').slice(0, 220);
const rank = n => /방송\s*공지|뱅온|방송\s*일정|오늘의?\s*방송/.test(n) ? 0 : /공지/.test(n) ? 1 : 9;

async function latest(member, soop) {
  try {
    const st = await (await get('https://chapi.sooplive.co.kr/api/' + encodeURIComponent(soop) + '/station')).json();
    const boards = ((st.station || {}).menus || []).filter(m => m && m.bbs_no && rank(m.name || '') < 9)
      .sort((a, b) => rank(a.name) - rank(b.name)).slice(0, 3);
    const posts = await Promise.all(boards.map(async b => {
      try {
        const r = await get('https://chapi.sooplive.co.kr/api/' + encodeURIComponent(soop) + '/board/' + b.bbs_no + '?page=1&per_page=20&field=title,contents,user_nick,user_id&keyword=&type=all&order_by=reg_date');
        // 고정 공지(notice_data)는 첫 쪽 목록(data)에서 빠져 있어서 둘을 합쳐 가장 최근 글을 고른다
        if (!r.ok) return null; const d = await r.json();
        const p = [...(Array.isArray(d.data) ? d.data : []), ...(Array.isArray(d.notice_data) ? d.notice_data : [])].filter(x => x && x.title_no).sort((a, b) => String(b.reg_date || '').localeCompare(String(a.reg_date || '')))[0];
        if (!p) return null;
        return { member, board: String(b.name || '').trim(), title: p.title_name || '(제목 없음)', text: text(p.content && p.content.content),
          date: (p.reg_date || '').replace(' ', 'T') + '+09:00', url: 'https://www.sooplive.co.kr/station/' + encodeURIComponent(soop) + '/post/' + p.title_no, r: rank(b.name || '') };
      } catch { return null; }
    }));
    // 가장 최근 글. 같은 날이면 방송공지 게시판 우선
    return posts.filter(Boolean).sort((a, b) => String(b.date).localeCompare(String(a.date)) || a.r - b.r)[0] || null;
  } catch { return null; }
}

module.exports = async (req, res) => {
  const S = await state(req.headers && req.headers.host);
  const members = (Array.isArray(S.members) ? S.members : []).filter(m => m && m.soop);
  const list = (await Promise.all(members.map(m => latest(m.id, m.soop)))).filter(Boolean).map(({ r, ...x }) => x);
  res.setHeader('cache-control', 'public, s-maxage=180, stale-while-revalidate=86400');
  res.setHeader('content-type', 'application/json; charset=utf-8');
  res.end(JSON.stringify({ at: Date.now(), list }));
};
