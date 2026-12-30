// 임시 점검용(확인 후 바로 지움): 저장소에 작은 글 하나를 올렸다가 지운다. 입력을 받지 않는다.
module.exports = async (req, res) => {
  res.setHeader('content-type', 'application/json'); res.setHeader('cache-control', 'no-store');
  try { const {put, del} = await import('@vercel/blob'); const t = process.env.BLOB_READ_WRITE_TOKEN; if (!t) return res.end('{"ok":false,"why":"no token"}');
    const b = await put('_check/ping.txt', 'ok', {access: 'public', addRandomSuffix: true, token: t}); const host = new URL(b.url).host; await del(b.url, {token: t}); res.end(JSON.stringify({ok: true, host})); }
  catch (e) { res.end(JSON.stringify({ok: false, why: String(e && e.message).slice(0, 200)})); }
};
