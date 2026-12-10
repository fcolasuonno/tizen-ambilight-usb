# Ambilight Toggle — Samsung Tizen TV App

A standalone Tizen Web App (`.wgt`) for Samsung Smart Hub / Apps that lets you enable or disable Ambilight directly with the TV remote.

## How it works

Sandboxed Tizen apps cannot write `/tmp/amb-control` directly, so this app talks over `127.0.0.1` to the **Ambilight Vetro Shard** (`vetro-plugin/ambilight`), using:

- `GET /plugins/ambilight/api/state` — check if `AmbilightUsb.dll` is running
- `GET /plugins/ambilight/api/config` — read `outputEnabled`
- `POST /plugins/ambilight/api/output` — toggle live output (`enable=0/1` + persist in `config.json`)
- `POST /plugins/ambilight/api/start` / `stop` — start or stop the background service

On first launch it auto-probes common localhost ports (`8888`, `8080`, `3000`, `8000`, `80`, `9000`) and saves the working URL in `localStorage`. You can also set a custom URL/port or enable **Auto-toggle on app launch** in **Settings**.

## Remote controls

- **OK / Enter**: Toggle Ambilight ON/OFF (or activate focused button)
- **Arrow keys**: Navigate buttons
- **Back / Return**: Close Settings or exit the app

## Build

```bash
python3 tools/build-tv-app.py
```

This writes an **unsigned** package to `dist/AmbilightToggle.wgt`.

## Sign & install on your TV

Retail Samsung TVs require `.wgt` packages to be signed with a Samsung/Tizen certificate profile (for example via Tizen Studio or Apps2Samsung).

Using Tizen Studio CLI:

```bash
tizen package -t wgt -s <your-certificate-profile> -- tv-app
tizen install -n AmbilightToggle.wgt -t <tv-device-id> -- tv-app
```

> **Note:** Make sure the updated `vetro-plugin/ambilight/index.js` (with CORS headers) is deployed on the TV so the TV app can call `/plugins/ambilight/api/*` from the widget origin.
