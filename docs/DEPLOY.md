# Deploying the demo

Two pieces, and only one of them is a normal web app:

| Piece | What it needs | Where it can run |
|---|---|---|
| **Console** (`apps/console`) | Static files + a proxy for `/lcd` (chain REST) and `/agent` (agent API) | Anything static: Vercel, Netlify, GitHub Pages + a proxy |
| **Agent** (`apps/agent`) | A long-lived Node process, a writable `data/` directory, and its keys | Render, Fly, Railway, a VPS, or a tunnel to the operator's machine |

A serverless function is a poor fit for the agent: the replay store is a file, and a payment waits for the chain to commit (tens of seconds). Putting the treasury keys in a stateless function would also break the replay guarantee on every cold start.

## The setup used for this submission

Console on **Vercel** (free Hobby plan); agent on an Ubuntu 24.04 VPS under **pm2**, reachable through a Cloudflare tunnel (no inbound ports opened, no root needed):

```bash
# on the VPS, as the deploy user (Node 20 in ~/.local/node20)
git clone https://github.com/kaelah971/writ.git ~/writ
cd ~/writ && npm install --include=dev
# copy apps/agent/.env and apps/agent/data/card.json over scp (mode 600), then:
export PATH=$HOME/.local/node20/bin:$PATH
pm2 start npm --name writ-agent -- run start -w apps/agent
pm2 start ~/.local/bin/cloudflared --name writ-tunnel --     tunnel --url http://127.0.0.1:8787 --no-autoupdate
pm2 save

# keep the scoped EVM window alive (it lapses after ~5 h and receipts stop)
crontab -l | { cat; echo '*/20 * * * * cd ~/writ && PATH=$HOME/.local/node20/bin:$PATH npx tsx apps/agent/src/cli/keeper.ts >> ~/keeper.log 2>&1'; } | crontab -
crontab -l | { cat; echo '@reboot sleep 25 && pm2 resurrect'; } | crontab -
```

In this deployment the agent answers on **`https://sealed-agent.paywiththence.cv`** and the console on **`https://heywrit.vercel.app`**, through a named Cloudflare tunnel:

```bash
cloudflared tunnel login                                    # once, choose the zone in the browser
cloudflared tunnel create sealed-agent                      # writes <uuid>.json
cloudflared tunnel route dns sealed-agent sealed-agent.paywiththence.cv
# ~/.cloudflared/config.yml
#   tunnel: <uuid>
#   credentials-file: /home/<user>/.cloudflared/<uuid>.json
#   ingress:
#     - service: http://127.0.0.1:8787
pm2 start cloudflared --name writ-tunnel -- tunnel --config ~/.cloudflared/config.yml run
```

A named tunnel keeps its hostname across restarts and reboots, and needs no inbound port or root access.

Console to Vercel:

```bash
cd apps/console && npm run build
vercel deploy dist --prod        # the project's rewrites live in apps/console/vercel.json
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

Replace `<your-tunnel>` with the URL `cloudflared` prints. The live demo URL is `https://heywrit.vercel.app` **while the agent and its tunnel are running**; if the operator's machine is off, the page loads and the status bar reports the agent unreachable.

## Making it permanent

For a deployment that survives reboots and judges' clicks:

1. **Agent on Render** (free web service): build `npm install && npm run build -w apps/agent`, start `npm run start -w apps/agent`, set the `apps/agent/.env` values as environment variables, and mount a disk for `apps/agent/data` if you want the replay store to persist. Free services sleep after ~15 minutes idle; the first request wakes them in ~30 s.
2. Point the console's `/agent` rewrite at that service and redeploy.

## The EVM receipt window

The treasury's EVM authorisation window is bounded in **blocks**, not time (max 17,280 ≈ 5 h on testnet). Receipts stop when it lapses; payments do not. Re-open it deliberately before a demo or a recording:

```bash
npx tsx apps/agent/src/cli/renew-window.ts   # close + reopen with 17,280 blocks / 60 txs / 8 QOR
```

## Alerts

Set `ALERT_WEBHOOK_URL` (and optionally `ALERT_WEBHOOK_SECRET`) in `apps/agent/.env` to receive a signed POST when a message is blocked, the channel is quarantined, a payment executes, or a receipt fails:

```
POST <url>
content-type: application/json
x-sealed-signature: sha256=<hmac of the raw body>
```

The call is fire-and-forget with a 5 s timeout: an unreachable receiver can never delay a payment.

Never put mainnet keys in any of these. The agent's `.env` is git-ignored for exactly this reason.
