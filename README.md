# Studmuffin — Bulk Journey Builder

Standalone tool for creating Engage 360 automation journeys (Studd Muffyn pattern). **Not linked to e360-app or e360-trax** — no changes in those repos.

## Quick start

```bash
cd Studmuffin
npm start
# or: node server.js
```

No npm dependencies — Node 18+ only.

Open **http://localhost:3847**

Set Engage base URL (optional):

```bash
ENGAGE_BASE_URL=https://engage-360.shiprocket.in npm start
```

## Usage

1. Paste org **cookies** from DevTools (full `Cookie` string: `AUTHID`, `PLAY_SESSION`, etc.).
2. Titles auto-load from **`public/samples/Studd-Muffyn-Automation.xlsx`** (your Studd Muffyn Automation sheet), or upload another `.xlsx` with columns: Event, Contains, Payment Method Filter.
3. Click **Load templates** → pick WhatsApp template per section.
4. Adjust **delay** / rule prefix per section (flow: Start → Delay → WhatsApp).
5. **Create journeys** — one `POST /rest/v1/eventserver/rule` per selected product title.

## Architecture

- `public/` — HTML/CSS/JS UI (no framework).
- `server.js` — static UI + **`POST /api/engage-proxy`** (forwards Org cookies as `Cookie` on Engage requests).
- Browser calls **directly**: Template Search on `sr-engage-apiv2`.
- Rule create / Engage templates: UI → `localhost/api/engage-proxy` → Engage with `Cookie: <textarea value>`.

In Network tab you will see `POST http://localhost:3847/api/engage-proxy`; the server adds the real `Cookie` header to Engage (browsers cannot set `Cookie` on cross-origin `fetch`).

## Trigger payload (per title)

- **Graph:** `initial` → `delay` → `action` (WhatsApp) — same `graphData` shape as Engage flow editor (`actual-curl-graph.json`)
- **Wait:** Start `0h`; delay + WhatsApp same delay (default **20 min**)
- **Meta:** `version: v2`, `audienceType` (global UI: Known User → `identified`, All User → `all`), top-level `criteria`, `timer: 0 DAYS` (matches actual curl)
- `EventName` = `buy` | `shopify_order_status_out_for_delivery` | `shopify_order_status_delivered`
- `EventValue` keys: `$.items[*].title` (Contains), `$.financial_status` (Equals: `paid` | `pending` — UI: Prepaid / COD)
- **graphData:** cloned from `public/actual-curl-graph.json` (Engage editor export); UUIDs remapped per journey
- WhatsApp: `action.templateUUID` only (no full template list in body)

## UAT — verify event names

Confirm internal event names in your org match the dropdown values before bulk runs.

## Template API

**Default (recommended):** Template Search — same as Engage flow editor:

```http
POST https://sr-engage-apiv2.shiprocket.in/external/v1/marketing/template/search
x-secret-token: e07e8b6719c3f232cb3a
{"org_token":"<your-org-token>","created_for_entity":"AUTOMATION","status":"ACTIVE"}
```

In the UI: set **org_token** (e.g. from `wigzoConfig.orgToken` / org settings), click **Load templates**. Dropdown uses each template’s `uuid` as `templateUUID` in the journey payload.

**Local testing default:** `lVa4oktVSlCdmcV-jEKBVA` (pre-filled in the UI).

**Alternate:** `GET /whatsapp/templates` using pasted Engage session cookies (switch Template API dropdown).
