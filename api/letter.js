// 2027 신년 편지 (나에게 보내는 편지)
// - 쓰기·고치기: 한국 시간 2026-12-31 ~ 2027-01-01. 아이디+비밀번호로 들어와 쓰고, 그날 안에는 다시 들어와 고칠 수 있다.
// - 읽기: 한국 시간 2027-12-31부터, 쓴 사람이 아이디+비밀번호로.
// - 비밀번호는 확인용 해시(scrypt)와, 분실 대비 암호화본(AES-256-GCM)을 저장. 암호화본은 마스터만 풀어 볼 수 있다.
// - 편지 내용도 암호화해서 저장. 열쇠는 서버 안에서만 만들어 쓴다(밖으로 나가지 않음).
const crypto = require('crypto');
const {roleOf} = require('./_lib/auth');
const R_URL = process.env.KV_REST_API_URL || process.env.UPSTASH_REDIS_REST_URL || '';
const R_TOKEN = process.env.KV_REST_API_TOKEN || process.env.UPSTASH_REDIS_REST_TOKEN || '';
const WRITE_FROM = '2026-12-31', WRITE_TO = '2027-01-01', READ_FROM = '2027-12-31';
const P = 'wd:ny27:';
const KEY = crypto.createHash('sha256').update('wonderdog-newyear-letter-v1|' + R_TOKEN).digest();

async function redis(cmds){
  const r = await fetch(R_URL + '/pipeline', {method: 'POST', headers: {authorization: 'Bearer ' + R_TOKEN, 'content-type': 'application/json'}, body: JSON.stringify(cmds)});
  if (!r.ok) throw new Error('redis ' + r.status);
  return (await r.json()).map(x => (x.error ? null : x.result));
}
const kst = () => new Intl.DateTimeFormat('sv-SE', {timeZone: 'Asia/Seoul'}).format(new Date());
const enc = s => { const iv = crypto.randomBytes(12), c = crypto.createCipheriv('aes-256-gcm', KEY, iv); const ct = Buffer.concat([c.update(String(s), 'utf8'), c.final()]); return [iv, c.getAuthTag(), ct].map(b => b.toString('base64')).join('.'); };
const dec = v => { try { const [iv, tag, ct] = String(v).split('.').map(x => Buffer.from(x, 'base64')); const d = crypto.createDecipheriv('aes-256-gcm', KEY, iv); d.setAuthTag(tag); return Buffer.concat([d.update(ct), d.final()]).toString('utf8'); } catch { return ''; } };
const hashPw = (pw, salt) => crypto.scryptSync(String(pw), salt, 32).toString('base64');
const same = (a, b) => { const x = Buffer.from(String(a)), y = Buffer.from(String(b)); return x.length === y.length && crypto.timingSafeEqual(x, y); };
const ipOf = req => String(req.headers['x-real-ip'] || (req.headers['x-forwarded-for'] || '').split(',')[0] || 'unknown').trim().slice(0, 64);
const keyOf = id => String(id).normalize('NFC').trim().toLowerCase();
async function body(req){ if (req.body && typeof req.body === 'object') return req.body; if (typeof req.body === 'string') return JSON.parse(req.body || '{}'); let s = ''; for await (const c of req) { s += c; if (s.length > 40000) throw new Error('big'); } return JSON.parse(s || '{}'); }
function send(res, code, obj){ res.statusCode = code; res.setHeader('content-type', 'application/json; charset=utf-8'); res.setHeader('cache-control', 'no-store'); res.end(JSON.stringify(obj)); }

async function failed(ip, k){ await redis([['INCR', 'wd:rl:ny:' + ip], ['EXPIRE', 'wd:rl:ny:' + ip, 600], ['INCR', 'wd:rl:nyid:' + k], ['EXPIRE', 'wd:rl:nyid:' + k, 600]]); }

module.exports = async (req, res) => {
  if (!R_URL || !R_TOKEN) return send(res, 503, {error: '저장소 연결이 없어요'});
  try {
    const role = req.headers['x-admin-pass'] ? await roleOf(req) : '';
    const master = role === 'admin';
    // 마스터: 목록(아이디·비밀번호 확인) / 삭제
    if (req.method === 'GET' || req.method === 'DELETE') {
      if (!master) return send(res, 401, {error: '마스터만 볼 수 있어요'});
      if (req.method === 'DELETE') { const k = keyOf((req.query && req.query.id) || ''); if (!k) return send(res, 400, {error: 'id'}); await redis([['DEL', P + 'l:' + k], ['SREM', P + 'ids', k]]); return send(res, 200, {ok: true}); }
      const [ids] = await redis([['SMEMBERS', P + 'ids']]);
      const keys = (ids || []).slice(0, 2000); if (!keys.length) return send(res, 200, {list: []});
      const vals = await redis(keys.map(k => ['GET', P + 'l:' + k]));
      const list = vals.map(v => { try { const o = JSON.parse(v); const text = dec(o.textEnc) || ''; return {id: o.id, pw: dec(o.pwEnc), created: o.created, updated: o.updated, len: text.length, text}; } catch { return null; } }).filter(Boolean).sort((a, b) => String(a.created).localeCompare(String(b.created)));
      return send(res, 200, {list});
    }
    if (req.method !== 'POST') return send(res, 405, {error: 'method'});
    const b = await body(req), day = kst(), ip = ipOf(req);
    const id = String(b.id || '').normalize('NFC').trim(), pw = String(b.pw || ''), k = keyOf(id);
    if (!/^[\p{L}\p{N}_.\-]{2,20}$/u.test(id)) return send(res, 400, {error: '아이디는 2~20자(한글·영문·숫자·_ . -)로 정해 주세요.'});
    if (pw.length < 4 || pw.length > 40) return send(res, 400, {error: '비밀번호는 4~40자로 정해 주세요.'});
    const action = b.action;
    const canWrite = (day >= WRITE_FROM && day <= WRITE_TO) || master, canRead = day >= READ_FROM || master;
    if ((action === 'login' || action === 'save') && !canWrite) return send(res, 403, {error: '편지는 2026년 12월 31일부터 2027년 1월 1일까지만 쓸 수 있어요.'});
    if (action === 'read' && !canRead) return send(res, 403, {error: '편지는 2027년 12월 31일에 열려요.'});
    if (!['login', 'save', 'read'].includes(action)) return send(res, 400, {error: 'action'});
    const [ipFail, idFail, raw] = await redis([['GET', 'wd:rl:ny:' + ip], ['GET', 'wd:rl:nyid:' + k], ['GET', P + 'l:' + k]]);
    if (Number(ipFail || 0) >= 20 || Number(idFail || 0) >= 10) return send(res, 429, {error: '비밀번호를 너무 많이 틀렸어요. 10분 뒤에 다시 해 주세요.'});
    let rec = null; try { rec = raw ? JSON.parse(raw) : null; } catch { rec = null; }
    if (rec && !same(hashPw(pw, rec.salt), rec.hash)) { await failed(ip, k); return send(res, 401, {error: action === 'read' ? '아이디나 비밀번호가 맞지 않아요.' : '이미 쓰고 있는 아이디예요. 비밀번호가 맞지 않아요.'}); }
    if (action === 'read') { if (!rec) { await failed(ip, k); return send(res, 401, {error: '아이디나 비밀번호가 맞지 않아요.'}); } return send(res, 200, {ok: true, id: rec.id, text: dec(rec.textEnc), created: rec.created, updated: rec.updated}); }
    if (action === 'login') return send(res, 200, rec ? {ok: true, exists: true, id: rec.id, text: dec(rec.textEnc), updated: rec.updated} : {ok: true, exists: false});
    // save
    const text = String(b.text || '').replace(/\r\n/g, '\n').slice(0, 3000);
    if (!text.trim()) return send(res, 400, {error: '편지 내용을 적어 주세요.'});
    const now = new Date().toISOString();
    if (!rec) {
      const nk = P + 'new:' + ip + ':' + day; const [n] = await redis([['INCR', nk], ['EXPIRE', nk, 172800]]);
      if (Number(n) > 5 && !master) return send(res, 429, {error: '한 곳에서 너무 많은 편지를 만들었어요. 내일 다시 해 주세요.'});
      const salt = crypto.randomBytes(16).toString('base64');
      rec = {id, salt, hash: hashPw(pw, salt), pwEnc: enc(pw), created: now};
    }
    rec.textEnc = enc(text); rec.updated = now;
    await redis([['SET', P + 'l:' + k, JSON.stringify(rec)], ['SADD', P + 'ids', k]]);
    return send(res, 200, {ok: true, updated: now});
  } catch (e) { return send(res, 500, {error: '잠시 후 다시 해 주세요.'}); }
};
