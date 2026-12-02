# Deploying the demo

Two pieces, and only one of them is a normal web app:

| Piece | What it needs | Where it can run |
|---|---|---|
| **Console** (`apps/console`) | Static files + a proxy for `/lcd` (chain REST) and `/agent` (agent API) | Anything static: Vercel, Netlify, GitHub Pages + a proxy |
| **Agent** (`apps/agent`) | A long-lived Node process, a writable `data/` directory, and its keys | Render, Fly, Railway, a VPS, or a tunnel to the operator's machine |

A serverless function is a poor fit for the agent: the replay store is a file, and a payment waits for the chain to commit (tens of seconds). Putting the treasury keys in a stateless function would also break the replay guarantee on every cold start.

## The setup used for this submission

Console on **Vercel** (free Hobby plan), agent on the operator's machine behind a **Cloudflare quick tunnel**:

```bash
# 1. agent, locally
npm run dev:agent                     # :8787

# 2. public URL for the agent (no account needed; the URL lives while the process runs)
cloudflared tunnel --url http://127.0.0.1:8787 --no-autoupdate

# 3. console -> Vercel, with two rewrites (see vercel.json below)
cd apps/console && npm run build
vercel deploy dist --prod
```

`apps/console/vercel.json` (rewrites run server-side, so the browser stays same-origin and the chain's missing CORS headers do not matter):

```json
{
  "rewrites": [
    { "source": "/lcd/:path*", "destination": "https://api-testnet.qore.host/:path*" },
    { "source": "/agent/:path*", "destination": "https://<your-tunnel>.trycloudflare.com/:path*" }
  ]
}
```

Replace `<your-tunnel>` with the URL `cloudflared` prints. The live demo URL is `https://sealed-orders.vercel.app` **while the agent and its tunnel are running**; if the operator's machine is off, the page loads and the status bar reports the agent unreachable.

## Making it permanent

For a deployment that survives reboots and judges' clicks:

1. **Agent on Render** (free web service): build `npm install && npm run build -w apps/agent`, start `npm run start -w apps/agent`, set the `apps/agent/.env` values as environment variables, and mount a disk for `apps/agent/data` if you want the replay store to persist. Free services sleep after ~15 minutes idle; the first request wakes them in ~30 s.
2. Point the console's `/agent` rewrite at that service and redeploy.

Never put mainnet keys in any of these. The agent's `.env` is git-ignored for exactly this reason.
