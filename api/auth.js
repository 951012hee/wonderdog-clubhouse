// 로그인 확인: 맞으면 {ok, role: 'admin' | 'manager'}
const {roleOf} = require('./_lib/auth');
module.exports = async (req, res) => {
  res.setHeader('content-type', 'application/json; charset=utf-8'); res.setHeader('cache-control', 'no-store');
  if (req.method !== 'POST') { res.statusCode = 405; return res.end('{"error":"method"}'); }
  const role = await roleOf(req);
  if (role === 'locked') { res.statusCode = 429; return res.end(JSON.stringify({error: '비밀번호를 너무 많이 틀렸어요. 10분 뒤에 다시 해 주세요.'})); }
  if (!role) { res.statusCode = 401; return res.end(JSON.stringify({error: 'unauthorized'})); }
  res.end(JSON.stringify({ok: true, role}));
};
