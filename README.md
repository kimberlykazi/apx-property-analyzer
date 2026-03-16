# APX Property Analyzer

A standalone web application for property preservation companies. Upload job-site photos, get AI-powered analysis via Claude Vision, automatic before/during/after sorting, and a complete professional bid document with measurement placeholders — all from a single browser tab.

---

## Features

- **Upload** — accepts a ZIP file or individual JPG / PNG / HEIC photos (up to 300 images)
- **Photo analysis** — sends photos to Claude Vision in batches of 15; each batch returns:
  - Sort classification: `before`, `during`, or `after`
  - Area tag: roof, exterior, interior, kitchen, bathroom, basement, lawn, debris, windows, foundation, garage, or other
  - Bid line items with scope, priority (`urgent` / `standard` / `cosmetic`), and a specific `measurement_needed` field
- **Bid writing** — after all batches complete, compiles a full professional bid document with:
  - Property overview
  - Urgent items section
  - Scope of work grouped by area
  - Line-item table (Item | Description | Area | Priority | Measurement Needed | Qty | Unit Price | Total)
  - Printable measurement checklist for the PM to fill in on-site
  - Notes and recommendations
- **Photo sorting** — packages all photos into a downloadable ZIP: `BEFORE/`, `DURING/`, `AFTER/` — each photo renamed as `[number]_[area]_[original filename]`
- **Downloads** — three one-click downloads:
  - `bid-draft.txt`
  - `photo-sort-manifest.txt`
  - `sorted-photos.zip`
- **Live progress** — progress bar and timestamped log during processing
- **Secure** — API key is sent to the Node backend per-request and never stored

---

## Tech Stack

| Layer | Technology |
|-------|-----------|
| Backend | Node.js + Express |
| AI | Anthropic SDK (`@anthropic-ai/sdk`) — `claude-sonnet-4-6` |
| Frontend | Single HTML file served by Express |
| ZIP handling | JSZip (browser-side, via CDN) |
| Fonts | Google Fonts (DM Mono, Syne) |

All Claude API calls are made server-side through the Node backend. The browser never contacts the Anthropic API directly.

---

## Setup

### Prerequisites

- Node.js **18 or later** (`node --version` to check)
- An [Anthropic API key](https://console.anthropic.com/)

### Install & Run

```bash
# Clone or unzip the project, then:
cd apx-property-analyzer

# Install dependencies
npm install

# Start the server
npm start
```

The app will be available at **http://localhost:3000**

To use a different port:
```bash
PORT=8080 npm start
```

For development with auto-restart on file changes (Node 18+):
```bash
npm run dev
```

---

## Usage

1. Open **http://localhost:3000** in your browser
2. Enter your **Anthropic API key** (starts with `sk-ant-...`)
3. Enter a **Job ID** (e.g. `JOB-4421`) and **Property Address**
4. Drop a ZIP of photos or select individual images
5. Click **Analyze Photos + Write Bid**
6. Watch the progress bar and log — each batch of 15 photos is processed sequentially
7. When complete, review the bid draft and photo sort in the tabbed viewer
8. Download `bid-draft.txt`, `photo-sort-manifest.txt`, and `sorted-photos.zip`

---

## API Routes

| Method | Path | Description |
|--------|------|-------------|
| `GET` | `/` | Serves the frontend HTML |
| `POST` | `/analyze-batch` | Receives base64 images + API key → returns sort + bid items |
| `POST` | `/compile-bid` | Receives all bid items + job info + API key → returns full bid text |

### `POST /analyze-batch`

Request body:
```json
{
  "apiKey": "sk-ant-...",
  "batchNumber": 1,
  "totalBatches": 4,
  "images": [
    { "name": "photo01.jpg", "mediaType": "image/jpeg", "data": "<base64>" }
  ]
}
```

Response:
```json
{
  "batch_sort": [
    { "photo_number": 1, "category": "before", "area": "kitchen", "description": "damaged cabinets" }
  ],
  "bid_line_items": [
    { "item": "Cabinet Replacement", "scope": "...", "area": "kitchen", "priority": "standard", "measurement_needed": "each — count all cabinet doors" }
  ]
}
```

### `POST /compile-bid`

Request body:
```json
{
  "apiKey": "sk-ant-...",
  "jobId": "JOB-4421",
  "address": "123 Main St, Chicago IL",
  "totalPhotos": 45,
  "bidItems": [ ... ]
}
```

Response:
```json
{
  "bidText": "PROPERTY OVERVIEW\n..."
}
```

---

## Error Handling

- **401** — Invalid API key message shown in log
- **429** — Rate limit message shown in log; retry manually
- **Batch failures** — logged individually; remaining batches continue processing
- **Parse errors** — if Claude returns malformed JSON for a batch, the error is logged and that batch is skipped
- **Zero successful batches** — pipeline halts with a clear error message before attempting bid compilation

---

## Notes

- Maximum recommended: **300 photos** per job
- Batch size: **15 photos** per Claude API call (configurable in `server.js`)
- Model: `claude-sonnet-4-6` for both analysis and bid writing
- The bid compiler deduplicates items with the same name across batches before writing
- ZIP photo sorting is done entirely client-side using JSZip (no server disk I/O for photos)
