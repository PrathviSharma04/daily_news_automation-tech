# Daily AI + IT Digest Automation (Google Apps Script)

A production-oriented Google Apps Script automation that collects AI/IT news from public RSS/Atom feeds, ranks and deduplicates high-signal stories, summarizes them with Groq, and delivers a founder-focused digest to Telegram.

This project is optimized for solo builders and startup operators who need fast, practical market intelligence instead of noisy news dumps.

---

## Table of Contents

1. Overview
2. End-to-End Workflow
3. Features
4. Requirements
5. Setup Guide (Start to End)
6. Configuration
7. Secrets and Credentials
8. Scheduling and Triggers
9. How Summarization Works
10. Telegram Delivery Behavior
11. Reliability and Fallback Strategy
12. Observability and Logs
13. Operating Runbook
14. Customization Guide
15. Security and Production Practices
16. Known Limits
17. Troubleshooting
18. Function Map
19. Quick Start Checklist

---

## 1) Overview

This automation runs on Google Apps Script and executes two digest flows:

- Morning Digest (primary): around 9:05 AM IST
- Evening Digest (secondary): around 7:00 PM IST

The morning digest focuses on:

- Major launches
- Commercial changes
- Product opportunities
- Hiring signals
- Noise filtering
- One actionable move today

The evening digest focuses on:

- Biggest update since morning
- Sudden launches
- Opportunities discovered today
- One thing to watch tomorrow

---

## 2) End-to-End Workflow

### Morning Flow (main)

1. Fetch general feeds
2. Fetch hiring-signal feeds
3. Merge and dedupe
4. Filter to last 24 hours
5. Rank for solo-builder relevance
6. Summarize with Groq (with model and payload fallback)
7. Parse/normalize digest sections
8. Send to Telegram (MarkdownV2 first, plain-text fallback if needed)
9. Log all metrics and outcomes

### Evening Flow (runEveningDigest)

1. Fetch and dedupe feeds
2. Filter since morning anchor (09:05 IST)
3. Rank and focus results
4. Summarize with evening prompt
5. Format and send Telegram digest

---

## 3) Features

- Multi-source RSS/Atom ingestion via UrlFetchApp
- XML parsing with RSS/Atom fallback handling
- Time-window filtering (24h morning, since-morning evening)
- Intelligent deduplication across URLs and title similarity
- Story ranking for founder/operator signal quality
- Hiring signal extraction and intelligence summaries
- Groq model fallback chain for reliability and quality
- Payload-size safeguards to prevent context overflows
- Telegram chunking with retry logic
- MarkdownV2 send path with automatic plain-text fallback on parse errors
- Section-level parser hardening for malformed model output
- Structured run logs with run IDs and metrics

---

## 4) Requirements

- Google account with Apps Script access
- Groq API key
- Telegram bot token and target chat ID
- Internet access from Apps Script runtime

Optional but recommended:

- Dedicated Google account/project for production automation
- A private Telegram channel for controlled delivery

---

## 5) Setup Guide (Start to End)

## Step 1: Create the Apps Script project

1. Open Google Apps Script.
2. Create a new script project.
3. Replace default code with the content of Code.gs.

## Step 2: Add script properties

Open Project Settings -> Script Properties and add:

- GROQ_API_KEY
- GROQ_MODEL (optional, default exists)
- TELEGRAM_BOT_TOKEN
- TELEGRAM_CHAT_ID

You can also run setSecrets() once and then replace placeholders in Script Properties.

## Step 3: Authorize permissions

Run main() once manually and grant requested permissions:

- External HTTP requests
- Script triggers
- Script properties access

## Step 4: Validate with a manual run

Run:

- main() for morning flow
- runEveningDigest() for evening flow

Check logs and Telegram output.

## Step 5: Create production triggers

Run once:

- setupAllDigestTriggers()

This creates:

- Daily morning trigger near 09:05 IST for main
- Daily evening trigger near 19:00 IST for runEveningDigest

## Step 6: Verify trigger health

- Confirm triggers exist in Apps Script Triggers UI
- Confirm at least one successful run in Execution history

---

## 6) Configuration

The script uses a top-level CONFIG object.

### Core settings

- timezone: Asia/Kolkata
- triggerHourIST: 9
- triggerMinuteIST: 5
- telegramMaxMessageLength: 3900
- maxArticlesForSummary: 120

### Retry settings

- maxAttempts: 4
- baseDelayMs: 1000
- maxDelayMs: 12000

### Feed settings

- CONFIG.feeds: primary public RSS/Atom sources
- CONFIG.hiringSignals: keyword-driven feed expansion and hiring extraction
- CONFIG.hiringIntelligence: tracked mention patterns and market meaning summaries
- CONFIG.soloBuilderDigest: skip/deprioritize patterns for noise control

---

## 7) Secrets and Credentials

Required script properties:

- GROQ_API_KEY: Groq API key
- TELEGRAM_BOT_TOKEN: Bot token from BotFather
- TELEGRAM_CHAT_ID: destination chat/channel ID

Optional:

- GROQ_MODEL: preferred model identifier; fallback models are built into logic

Never hardcode real tokens in code. Keep secrets in Script Properties only.

---

## 8) Scheduling and Triggers

### Trigger helpers

- setupDailyTrigger(): morning trigger
- setupEveningTrigger(): evening trigger
- setupAllDigestTriggers(): both triggers
- deleteExistingRunTriggers\_(): cleanup helper

### Time behavior

- Morning trigger targets local IST near 09:05
- Evening trigger targets local IST near 19:00
- Apps Script trigger execution can be near-minute, not exact-to-second

---

## 9) How Summarization Works

### Morning summarizer

Function: callGroq(rawItems, options)

Behavior:

- Normalizes and dedupes items
- Uses quality-first model chain (GPT-OSS and Llama fallback candidates)
- Uses payload byte estimation and prompt trimming
- Handles quota/context/model errors with retries and fallback model shifts
- Enforces required section structure with ensureDigestSections()
- Rebuilds canonical sections when model headings drift

### Evening summarizer

Function: callGroqEvening\_(rawItems, options)

Behavior:

- Summarizes from morning anchor window
- Uses smaller candidate sizes and payload safety limits
- Enforces 4 required evening sections

---

## 10) Telegram Delivery Behavior

Function: sendTelegram(message, options)

Delivery policy:

- If isMarkdownV2 is true: send MarkdownV2
- If Telegram returns parse-entity error: auto-fallback to plain text
- Message chunking keeps each chunk under configured length
- Each chunk has retry-once behavior
- Logs include per-chunk success/failure details

This design balances formatting quality and high delivery reliability.

---

## 11) Reliability and Fallback Strategy

### Feed ingestion

- Batch fetch with fallback to sequential behavior
- Time-budget-aware partial-return strategy
- Per-feed retry for temporary failures

### Summarization

- Multi-model fallback chain
- Prompt-size and payload-byte reductions
- Structured local fallback digest for hard failures

### Telegram

- MarkdownV2 primary path
- Parse-failure fallback to plain text
- Chunk retries

### Section parser hardening

- Ignores table-separator artifacts
- Normalizes malformed bullets
- Filters unusable or placeholder-only lines

---

## 12) Observability and Logs

Each run emits structured logs with a run ID.

Key telemetry examples:

- feedItems, hiringItems, mergedItems, dedupedItems
- filtered24hItems, rankedItems, summaryInputItems
- usedRawHeadlinesFallback
- total duration
- chunk-level Telegram send status

Important: "time budget reached" in feed stage is not always fatal; partial results may still produce a valid digest.

---

## 13) Operating Runbook

### Daily operations

1. Monitor execution history for failures.
2. Confirm digest arrives in Telegram.
3. Review key metrics in logs.

### Weekly operations

1. Audit feed health (response code/latency).
2. Remove dead sources and add reliable ones.
3. Tune solo-builder skip/deprioritize keywords.

### Monthly operations

1. Review ranking logic and false positives.
2. Re-evaluate Groq model preference and costs.
3. Validate token/payload limits against model changes.

---

## 14) Customization Guide

### Change digest style

Update:

- buildFounderDigestPrompt\_()
- buildPremiumTelegramDigest\_()
- renderPremiumSection\_()

### Change ranking priorities

Update:

- rankNewsItems\_()
- prioritizeSoloBuilderItems\_()
- isSoloBuilderNoise\_()

### Change hiring intelligence behavior

Update CONFIG blocks:

- hiringSignals.keywords
- hiringIntelligence.trackedMentions
- hiringSignals.baseFeeds and hiringIntelligence.baseFeeds

### Change schedules

Update:

- CONFIG.triggerHourIST
- CONFIG.triggerMinuteIST
- setupEveningTrigger() hour/minute

Then recreate triggers.

---

## 15) Security and Production Practices

- Store secrets only in Script Properties
- Avoid sharing logs containing sensitive values
- Keep bot permissions minimal
- Use a dedicated Telegram channel/group for automation output
- Maintain least-privilege access to Apps Script project

---

## 16) Known Limits

- Apps Script execution-time limits can impact very large feed sets
- RSS feed quality/availability varies by source
- Model output format can drift; parser mitigates but cannot guarantee perfect structure in every edge case
- Telegram Markdown parsing can fail on malformed escaped content; fallback handles delivery continuity

---

## 17) Troubleshooting

### Issue: Missing sections or truncated bullets

Possible causes:

- Model emitted table-like markdown rows
- Output parse drift

Actions:

1. Check parser logs and output section counts.
2. Reduce max input items for summarization.
3. Keep strict no-table prompt rules.

### Issue: Markdown parse failed in Telegram

Expected behavior:

- Script falls back to plain text automatically

Actions:

1. Confirm message was still delivered.
2. If frequent, tighten bullet normalization rules.

### Issue: Feed time budget reached

Expected behavior:

- Partial results are returned and run can still succeed

Actions:

1. Reduce feed count
2. Lower keyword expansion feed count
3. Increase quality of sources and remove slow feeds

### Issue: Empty or weak digest

Actions:

1. Inspect rankedItems and summaryInputItems in logs
2. Tune ranking thresholds and relevance patterns
3. Expand reliable source coverage

---

## 18) Function Map

Primary entry points:

- main(): morning orchestration
- runEveningDigest(): evening orchestration
- setupAllDigestTriggers(): production trigger setup

Core modules:

- fetchFeeds(), parseFeed*(), dedupeArticles*()
- fetchHiringSignals(), fetchHiringIntelligence()
- callGroq(), callGroqEvening\_()
- parseDigestSections(), ensureDigestSections()
- buildPremiumTelegramDigest*(), buildPremiumEveningDigest*()
- sendTelegram(), fetchWithRetry\_()

Utility modules:

- Date/text/url normalization and logging helpers

---

## 19) Quick Start Checklist

- Code copied to Apps Script project
- Script properties configured
- Authorization completed
- Manual run of main() succeeded
- Telegram delivery confirmed
- setupAllDigestTriggers() executed
- Trigger executions observed in history

---

## Final Notes

This automation is designed for operational reliability over perfect formatting. The current implementation already includes model fallback, payload guards, parser hardening, and Telegram fallback delivery, making it robust for daily production use.

If you keep feed quality high and tune ranking monthly, this pipeline can remain stable and decision-useful for long-term founder workflows.
