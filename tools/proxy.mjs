// One port in front of two agent processes: /demo-agent/* -> the sandbox (:8789),
// everything else -> the real agent (:8787). The Cloudflare tunnel points here.
import http from "node:http";
const REAL = { port: 8787 }, DEMO = { port: 8789, prefix: "/demo-agent" };
const server = http.createServer((req, res) => {
  const isDemo = req.url?.startsWith(DEMO.prefix + "/") || req.url === DEMO.prefix;
  const target = isDemo ? DEMO : REAL;
  const path = isDemo ? req.url!.slice(DEMO.prefix.length) || "/" : req.url!;
  const proxy = http.request({ host: "127.0.0.1", port: target.port, path, method: req.method, headers: { ...req.headers, host: "127.0.0.1" } }, (up) => {
    res.writeHead(up.statusCode ?? 502, up.headers);
    up.pipe(res);
  });
  proxy.on("error", (e) => { res.writeHead(502, { "content-type": "application/json" }); res.end(JSON.stringify({ error: String(e.message) })); });
  req.pipe(proxy);
});
server.listen(8790, "127.0.0.1", () => console.log("proxy on 8790: / -> 8787, /demo-agent -> 8789"));
