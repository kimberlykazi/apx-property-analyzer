'use strict';

const express = require('express');
const path = require('path');
const Anthropic = require('@anthropic-ai/sdk');

const app = express();
const PORT = process.env.PORT || 3000;

// Parse JSON bodies up to 50 MB (base64 images can be large)
app.use(express.json({ limit: '50mb' }));
app.use(express.urlencoded({ extended: true, limit: '50mb' }));

// ─── Utility ────────────────────────────────────────────────────────────────

function makeClient(apiKey) {
  if (!apiKey || !apiKey.startsWith('sk-ant-')) {
    throw new Error('Invalid Anthropic API key format. Key must start with sk-ant-');
  }
  return new Anthropic({ apiKey });
}

function cleanJSON(raw) {
  // Strip markdown code fences if present
  return raw
    .replace(/^```(?:json)?\s*/i, '')
    .replace(/\s*```\s*$/, '')
    .trim();
}

// ─── Routes ─────────────────────────────────────────────────────────────────

/**
 * GET /
 * Serve the single-page frontend.
 */
app.get('/', (req, res) => {
  res.sendFile(path.join(__dirname, 'index.html'));
});

/**
 * POST /analyze-batch
 * Body: {
 *   apiKey: string,
 *   batchNumber: number,
 *   totalBatches: number,
 *   images: Array<{ name: string, mediaType: string, data: string }>
 * }
 * Returns: { batch_sort: [...], bid_line_items: [...] }
 */
app.post('/analyze-batch', async (req, res) => {
  const { apiKey, batchNumber, totalBatches, images } = req.body;

  // Validate inputs
  if (!apiKey) {
    return res.status(400).json({ error: 'API key is required.' });
  }
  if (!Array.isArray(images) || images.length === 0) {
    return res.status(400).json({ error: 'No images provided in this batch.' });
  }
  if (images.length > 20) {
    return res.status(400).json({ error: 'Maximum 20 images per batch.' });
  }

  let client;
  try {
    client = makeClient(apiKey);
  } catch (err) {
    return res.status(400).json({ error: err.message });
  }

  // Build image content blocks
  const imageBlocks = images.map((img) => ({
    type: 'image',
    source: {
      type: 'base64',
      media_type: img.mediaType || 'image/jpeg',
      data: img.data,
    },
  }));

  const n = images.length;
  const prompt = `You are analyzing property preservation job-site photos for a professional inspection report.
Analyze ALL ${n} photos provided (numbered 1 to ${n} in order) and return ONLY valid JSON — no explanation, no markdown, no extra text.

TASK 1 — SORT each photo:
- "before" = untouched condition, damage visible, no work started
- "during" = work in progress, materials or tools visible, partial completion
- "after" = work completed, area clean and finished

For each photo also tag the primary area from this list:
roof, exterior, interior, kitchen, bathroom, basement, lawn, debris, windows, foundation, garage, other

TASK 2 — BID ITEMS: identify every distinct repair or service visible across ALL photos in this batch.
For each bid item include:
- item: short professional name (e.g. "Roof Shingle Replacement")
- scope: one clear sentence describing the full scope of work
- area: the area of the property
- priority: exactly one of "urgent", "standard", or "cosmetic"
  * urgent = safety hazard or structural issue requiring immediate attention
  * standard = normal repair/replacement work
  * cosmetic = non-structural appearance improvements
- measurement_needed: the specific measurement the PM must obtain on-site to price this item
  Examples: "sq ft of roof surface", "linear ft of gutters", "sq ft of carpet", "each — count all units", "sq ft of drywall", "linear ft of baseboard"
  Be specific to the item type. Never say just "measurement needed".

Return EXACTLY this JSON structure (no other text):
{
  "batch_sort": [
    {
      "photo_number": 1,
      "category": "before",
      "area": "kitchen",
      "description": "damaged cabinets, missing doors, water stains on ceiling"
    }
  ],
  "bid_line_items": [
    {
      "item": "Cabinet Door Replacement",
      "scope": "Supply and install replacement cabinet doors throughout kitchen to match existing style",
      "area": "kitchen",
      "priority": "standard",
      "measurement_needed": "each — count all cabinet doors requiring replacement"
    }
  ]
}`;

  try {
    const message = await client.messages.create({
      model: 'claude-sonnet-4-6',
      max_tokens: 4096,
      messages: [
        {
          role: 'user',
          content: [
            ...imageBlocks,
            { type: 'text', text: prompt },
          ],
        },
      ],
    });

    const rawText = message.content?.[0]?.text || '';
    const cleaned = cleanJSON(rawText);

    let parsed;
    try {
      parsed = JSON.parse(cleaned);
    } catch (parseErr) {
      // Return partial error with raw text for debugging
      return res.status(422).json({
        error: `Batch ${batchNumber} — Claude returned non-JSON response. Parse error: ${parseErr.message}`,
        raw: rawText.slice(0, 500),
      });
    }

    return res.json({
      batch_sort: parsed.batch_sort || [],
      bid_line_items: parsed.bid_line_items || [],
      usage: message.usage,
    });
  } catch (err) {
    // Surface Anthropic API errors clearly
    const status = err.status || 500;
    const msg = err.message || 'Unknown error calling Claude API';

    if (status === 401) {
      return res.status(401).json({ error: 'Invalid API key. Check your Anthropic API key and try again.' });
    }
    if (status === 429) {
      return res.status(429).json({ error: 'Rate limit exceeded. Wait a moment before retrying.' });
    }
    if (status === 400 && msg.includes('image')) {
      return res.status(400).json({ error: `Image format error in batch ${batchNumber}: ${msg}` });
    }

    return res.status(status).json({ error: `Batch ${batchNumber} failed: ${msg}` });
  }
});

/**
 * POST /compile-bid
 * Body: {
 *   apiKey: string,
 *   jobId: string,
 *   address: string,
 *   totalPhotos: number,
 *   bidItems: Array<{ item, scope, area, priority, measurement_needed }>
 * }
 * Returns: { bidText: string }
 */
app.post('/compile-bid', async (req, res) => {
  const { apiKey, jobId, address, totalPhotos, bidItems } = req.body;

  if (!apiKey) {
    return res.status(400).json({ error: 'API key is required.' });
  }
  if (!jobId || !address) {
    return res.status(400).json({ error: 'Job ID and property address are required.' });
  }
  if (!Array.isArray(bidItems) || bidItems.length === 0) {
    return res.status(400).json({ error: 'No bid items provided. Run photo analysis first.' });
  }

  let client;
  try {
    client = makeClient(apiKey);
  } catch (err) {
    return res.status(400).json({ error: err.message });
  }

  // Deduplicate bid items by item name (case-insensitive) before writing
  const seen = new Set();
  const dedupedItems = bidItems.filter((item) => {
    const key = (item.item || '').toLowerCase().trim();
    if (seen.has(key)) return false;
    seen.add(key);
    return true;
  });

  const generatedDate = new Date().toLocaleDateString('en-US', {
    year: 'numeric', month: 'long', day: 'numeric',
  });

  const prompt = `You are a senior property preservation bid writer with 15 years of experience writing HUD, bank, and servicer bids.
Write a complete, professional bid document using the data provided below.

═══════════════════════════════════════════════
JOB ID:           ${jobId}
PROPERTY:         ${address}
DATE GENERATED:   ${generatedDate}
PHOTOS ANALYZED:  ${totalPhotos}
TOTAL WORK ITEMS: ${dedupedItems.length}
═══════════════════════════════════════════════

WORK ITEMS DATA:
${JSON.stringify(dedupedItems, null, 2)}

Write the complete bid document with ALL of the following sections exactly as specified:

════════════════════════════════════════════════════════════
SECTION 1 — PROPERTY OVERVIEW
════════════════════════════════════════════════════════════
Write 3–4 sentences summarizing the overall condition of the property based on the work items.
Mention the general state of repair, primary problem areas, and urgency level.

════════════════════════════════════════════════════════════
SECTION 2 — URGENT ITEMS
════════════════════════════════════════════════════════════
List ONLY items with priority "urgent". If none, write "No urgent items identified."
Format each as:
  ⚠ [ITEM NAME] — [brief reason it is urgent]

════════════════════════════════════════════════════════════
SECTION 3 — SCOPE OF WORK
════════════════════════════════════════════════════════════
List ALL work items grouped by area. Use professional property preservation language.
For each area, write a header and then list the items with their full scope descriptions.
Format:
  [AREA NAME]
  • [Item Name]: [scope description]

════════════════════════════════════════════════════════════
SECTION 4 — LINE ITEM TABLE
════════════════════════════════════════════════════════════
Create a line-item table for ALL work items. Use this exact pipe-delimited format:

| # | Item | Description | Area | Priority | Measurement Needed | Qty | Unit Price | Total |
|---|------|-------------|------|----------|--------------------|-----|------------|-------|
| 1 | Cabinet Door Replacement | Replace all missing/damaged cabinet doors | Kitchen | Standard | each — count all doors | [   ] | TBD | TBD |

Rules:
- Use the measurement_needed value from the data exactly
- Qty column: always put [   ] as a blank for the PM to fill in
- Unit Price column: always TBD
- Total column: always TBD
- Number each row sequentially starting at 1

════════════════════════════════════════════════════════════
SECTION 5 — MEASUREMENT CHECKLIST
════════════════════════════════════════════════════════════
Create a printable field checklist the PM uses on-site to collect measurements before finalizing pricing.
Group by area. Include a [ ] checkbox, the area, what to measure, and the unit.
Format:
  [AREA NAME]
  [ ] Measure: _________________ (sq ft of carpet)
  [ ] Count:   _________________ (cabinet doors requiring replacement)

════════════════════════════════════════════════════════════
SECTION 6 — NOTES & RECOMMENDATIONS
════════════════════════════════════════════════════════════
Write 3–5 professional notes covering:
- Recommended work sequencing
- Potential access issues or safety considerations
- Items that may require subcontractor coordination
- Any observations about scope dependencies (e.g. "complete demo before flooring")

End the document with:
────────────────────────────────────────────────────────────
Prepared by: APX Property Analyzer  |  Job ${jobId}  |  ${generatedDate}
────────────────────────────────────────────────────────────`;

  try {
    const message = await client.messages.create({
      model: 'claude-sonnet-4-6',
      max_tokens: 8192,
      messages: [{ role: 'user', content: prompt }],
    });

    const bidText = message.content?.[0]?.text || 'Error: Empty response from Claude.';
    return res.json({ bidText, usage: message.usage });
  } catch (err) {
    const status = err.status || 500;
    const msg = err.message || 'Unknown error calling Claude API';

    if (status === 401) {
      return res.status(401).json({ error: 'Invalid API key. Check your Anthropic API key.' });
    }
    if (status === 429) {
      return res.status(429).json({ error: 'Rate limit exceeded. Wait a moment before retrying.' });
    }

    return res.status(status).json({ error: `Bid compilation failed: ${msg}` });
  }
});

// ─── 404 catch-all ──────────────────────────────────────────────────────────

app.use((req, res) => {
  res.status(404).json({ error: 'Route not found.' });
});

// ─── Global error handler ───────────────────────────────────────────────────

app.use((err, req, res, _next) => {
  console.error('[ERROR]', err);
  res.status(500).json({ error: 'Internal server error: ' + err.message });
});

// ─── Start ───────────────────────────────────────────────────────────────────

app.listen(PORT, () => {
  console.log(`APX Property Analyzer running at http://localhost:${PORT}`);
});
