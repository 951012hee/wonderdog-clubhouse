// 사진·음악 파일 올리기: 관리자·매니저 확인 후 옛 서버(파일 저장소)로 넘긴다. 옛 서버 비밀번호는 서버 안에서만 쓴다.
const {roleOf, ADMIN_PASSWORD} = require('./_lib/auth');
const OLD = 'https://wonderdog-crew.vercel.app/api/upload';
const MAX = 4.5 * 1024 * 1024;
const OK_TYPES = /^(image\/(png|jpe?g|webp|gif)|audio\/(mpeg|mp3|mp4|aac|ogg|wav|x-m4a|webm))$/;
function send(res, code, obj){ res.statusCode = code; res.setHeader('content-type', 'application/json; charset=utf-8'); res.setHeader('cache-control', 'no-store'); res.end(JSON.stringify(obj)); }
async function raw(req){ if (Buffer.isBuffer(req.body)) return req.body; const chunks = []; let n = 0; for await (const c of req) { n += c.length; if (n > MAX) throw Object.assign(new Error('too big'), {code: 413}); chunks.push(c); } return Buffer.concat(chunks); }
module.exports = async (req, res) => {
  if (req.method !== 'POST') return send(res, 405, {error: 'method'});
  const role = await roleOf(req);
  if (role === 'locked') return send(res, 429, {error: 'locked'});
  if (role !== 'admin' && role !== 'manager') return send(res, 401, {error: 'unauthorized'});
  const type = String(req.headers['x-file-type'] || '').toLowerCase();
  if (!OK_TYPES.test(type)) return send(res, 415, {error: '이 파일 형식은 올릴 수 없어요'});
  try {
    const body = await raw(req); if (!body.length || body.length > MAX) return send(res, 413, {error: '파일이 너무 커요'});
    const r = await fetch(OLD, {method: 'POST', headers: {'x-admin-pass': encodeURIComponent(ADMIN_PASSWORD), 'x-file-type': type, 'content-type': 'application/octet-stream'}, body});
    const txt = await r.text(); res.statusCode = r.status; res.setHeader('content-type', 'application/json; charset=utf-8'); res.setHeader('cache-control', 'no-store'); res.end(txt);
  } catch (e) { send(res, e.code === 413 ? 413 : 500, {error: e.code === 413 ? '파일이 너무 커요' : 'upload failed'}); }
};
module.exports.config = {api: {bodyParser: false}};
