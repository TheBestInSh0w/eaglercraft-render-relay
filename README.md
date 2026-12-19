# Eaglercraft 26.2 Render relay bridge

This project serves the modified Eaglercraft HTML and provides a fixed upstream WebSocket bridge:

- Browser client: `https://YOUR-SERVICE.onrender.com/`
- Browser game transport: `wss://YOUR-SERVICE.onrender.com/relay`
- Upstream: `wss://eaglercraft.cc`
- Health check: `https://YOUR-SERVICE.onrender.com/healthz`

## Important protocol note

A browser's native WebSocket API cannot connect using an `https://` URL. It requires `wss://` on a secure page. Render terminates HTTPS and supports WebSocket upgrades; the client therefore uses the matching `wss://` endpoint on the same Render host. The upstream WSS address is kept server-side.

## Deploy to Render

1. Put `server.js`, `package.json`, `render.yaml`, and `26.2.html` in the root of a Git repository.
2. Push the repository to GitHub.
3. In Render, choose **New + → Blueprint** and select that repository. Alternatively create a Node Web Service with build command `npm install` and start command `npm start`.
4. Keep `UPSTREAM_WSS_URL` set to `wss://eaglercraft.cc`.
5. Once deployed, open the Render service URL. The modified client automatically derives its WSS relay URL from the HTTPS origin serving it.
6. Check `https://YOUR-SERVICE.onrender.com/healthz` for the health response.

## Notes

- The bridge only forwards to the configured upstream; it is not an arbitrary URL proxy.
- The service serves the client HTML at `/` and `/26.2.html`.
- Render's free instances may spin down when idle. The first connection after inactivity can take longer, and deployments/restarts interrupt active game sessions.
- If `eaglercraft.cc` expects a specific Origin or WebSocket subprotocol, the upstream handshake may need adjustment based on the server's response/logs.
