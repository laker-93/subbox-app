// SPIKE (subbox-workspace#119): a minimal tus 1.0 server that discards what it receives, at a capped total rate,
// standing in for filebrowser behind a home uplink for the load spike (load-run.mjs).
//   node tus-sink.mjs <port> <mbit/s>
import http from 'http';
const [port = '1080', mbit = '40'] = process.argv.slice(2);
const rate = (Number(mbit) * 1e6) / 8; // bytes/s, shared by every upload
let nextFree = 0;
const uploads = new Map(); let n = 0;
const H = { 'Tus-Resumable': '1.0.0', 'Access-Control-Expose-Headers': 'Upload-Offset, Location' };
http.createServer((req, res) => {
  const id = req.url.split('/')[2];
  if (req.method === 'POST') {
    const k = String(++n); uploads.set(k, { len: Number(req.headers['upload-length']), off: 0 });
    req.resume();
    return req.on('end', () => { res.writeHead(201, { ...H, Location: `/files/${k}` }); res.end(); });
  }
  const u = uploads.get(id);
  if (!u) { res.writeHead(404, H); return res.end(); }
  if (req.method === 'HEAD') { res.writeHead(200, { ...H, 'Upload-Offset': u.off, 'Upload-Length': u.len, 'Cache-Control': 'no-store' }); return res.end(); }
  if (req.method === 'PATCH') {
    if (Number(req.headers['upload-offset']) !== u.off) { req.resume(); res.writeHead(409, H); return res.end(); }
    req.on('data', (b) => {
      u.off += b.length;
      const now = Date.now() / 1000; nextFree = Math.max(now, nextFree) + b.length / rate;
      const wait = nextFree - now;
      if (wait > 0.02) { req.pause(); setTimeout(() => req.resume(), wait * 1000); }
    });
    return req.on('end', () => { res.writeHead(204, { ...H, 'Upload-Offset': u.off }); res.end(); if (u.off >= u.len) uploads.delete(id); });
  }
  res.writeHead(405, H); res.end();
}).listen(Number(port), '127.0.0.1', () => console.error(`tus sink on :${port} at ${mbit} Mbit/s`));
