/**
 * Daily AI + IT Digest Automation (Google Apps Script)
 *
 * Features:
 * - Fetches RSS/Atom feeds via UrlFetchApp
 * - Filters to last 24 hours
 * - Deduplicates across feeds
 * - Summarizes using Groq API
 * - Sends formatted Telegram digest (with chunking)
 * - Retries external API calls with exponential backoff
 * - Uses PropertiesService for secrets/config overrides
 * - Includes trigger setup helpers (9:05 AM IST)
 */

var CONFIG = {
  timezone: "Asia/Kolkata",
  triggerHourIST: 9,
  triggerMinuteIST: 5,

  // Telegram hard limit is 4096 chars. Keep a margin.
  telegramMaxMessageLength: 3900,

  // If too many articles are found, keep latest N before summarization.
  maxArticlesForSummary: 120,

  // Network reliability settings.
  retry: {
    maxAttempts: 4,
    baseDelayMs: 1000,
    maxDelayMs: 12000,
  },

  // Public RSS/Atom feeds. You can edit this list anytime.
  feeds: [
    "https://techcrunch.com/category/artificial-intelligence/feed/",
    "https://www.wired.com/feed/tag/ai/latest/rss",
    "https://www.infoq.com/feed/ai-ml-data-eng/",
    "https://www.zdnet.com/topic/artificial-intelligence/rss.xml",
    "https://hnrss.org/frontpage?q=AI",
    "https://news.ycombinator.com/rss",
    "https://openai.com/news/rss.xml",
    "https://deepmind.google/blog/rss.xml",
    "https://blog.google/technology/ai/rss/",
    "https://www.theregister.com/software/ai_ml/headlines.atom",
    "https://www.artificialintelligence-news.com/feed/",
  ],

  // Hiring signals extraction config.
  hiringSignals: {
    maxItems: 40,
    sinceHours: 72,
    timeBudgetMs: 25000,
    maxKeywordFeeds: 12,
    keywords: [
      "hiring AI",
      "AI jobs",
      "prompt engineer",
      "AI web developer",
      "Ai product developer",
      "machine learning hiring",
      "AI pivot",
      "layoffs due to AI",
      "generative AI team expansion",
    ],
    // Public RSS-only sources. Avoid login-protected sites.
    baseFeeds: [
      "https://techcrunch.com/category/artificial-intelligence/feed/",
      "https://www.wired.com/feed/tag/ai/latest/rss",
      "https://www.infoq.com/feed/ai-ml-data-eng/",
      "https://www.zdnet.com/topic/artificial-intelligence/rss.xml",
      "https://hnrss.org/frontpage?q=AI",
      "https://news.ycombinator.com/rss",
      "https://openai.com/news/rss.xml",
      "https://deepmind.google/blog/rss.xml",
      "https://blog.google/technology/ai/rss/",
      "https://www.theregister.com/software/ai_ml/headlines.atom",
      "https://www.artificialintelligence-news.com/feed/",
    ],
  },

  hiringIntelligence: {
    sinceHours: 96,
    maxItems: 60,
    timeBudgetMs: 25000,
    maxKeywordFeeds: 16,
    baseFeeds: [
      "https://techcrunch.com/category/artificial-intelligence/feed/",
      "https://www.wired.com/feed/tag/ai/latest/rss",
      "https://www.infoq.com/feed/ai-ml-data-eng/",
      "https://www.zdnet.com/topic/artificial-intelligence/rss.xml",
      "https://hnrss.org/frontpage?q=AI",
      "https://news.ycombinator.com/rss",
      "https://openai.com/news/rss.xml",
      "https://deepmind.google/blog/rss.xml",
      "https://blog.google/technology/ai/rss/",
      "https://www.theregister.com/software/ai_ml/headlines.atom",
      "https://www.artificialintelligence-news.com/feed/",
    ],
    trackedMentions: [
      {
        id: "hiring_ai_engineers",
        label: "Hiring AI engineers",
        keywords: [
          "hiring ai engineers",
          "hiring ai engineer",
          "ai engineer hiring",
          "ai engineering team",
        ],
        marketMeaning: "Execution demand for applied AI talent is rising.",
      },
      {
        id: "prompt_engineers",
        label: "Prompt engineers",
        keywords: [
          "prompt engineers",
          "prompt engineer",
          "prompt engineering role",
        ],
        marketMeaning:
          "Teams are productizing prompt workflows and need rapid iteration talent.",
      },
      {
        id: "ai_product_managers",
        label: "AI product managers",
        keywords: [
          "ai product managers",
          "ai product manager",
          "product manager ai",
        ],
        marketMeaning:
          "AI roadmap ownership is moving into core product organizations.",
      },
      {
        id: "ml_infra",
        label: "ML infra",
        keywords: [
          "ml infra",
          "machine learning infrastructure",
          "model serving platform",
          "mlops hiring",
        ],
        marketMeaning:
          "Infrastructure maturity is becoming a competitive moat.",
      },
      {
        id: "layoffs_replaced_by_ai",
        label: "Layoffs replaced by AI",
        keywords: [
          "layoffs replaced by ai",
          "jobs replaced by ai",
          "cut staff after ai automation",
          "workforce reduced due to ai",
        ],
        marketMeaning:
          "Automation pressure is shifting cost structures and role demand.",
      },
      {
        id: "company_pivoting_to_ai",
        label: "Company pivoting to AI",
        keywords: [
          "company pivoting to ai",
          "pivoting to ai",
          "strategic shift to ai",
          "ai-first strategy",
        ],
        marketMeaning:
          "Incumbents are reallocating resources toward AI-led growth bets.",
      },
    ],
  },

  soloBuilderDigest: {
    maxPriorityItems: 80,
    skipPatterns: [
      "politics",
      "election",
      "government policy",
      "senate",
      "parliament",
      "celebrity",
      "actor",
      "singer",
      "influencer",
    ],
    deprioritizePatterns: [
      "enterprise rollout",
      "fortune 500",
      "compliance suite",
      "board appointment",
      "analyst report",
      "quarterly guidance",
    ],
  },
};

/**
 * Main scheduled entrypoint.
 */
function runDailyDigest() {
  var runId = Utilities.getUuid();
  var start = new Date();
  logInfo(runId, "Run started at: " + start.toISOString());

  try {
    var secrets = getSecrets_();
    var now = new Date();
    var since = new Date(now.getTime() - 24 * 60 * 60 * 1000);

    logInfo(
      runId,
      "Collecting articles from feeds. Since: " + since.toISOString(),
    );
    var allArticles = collectArticlesFromFeeds_(CONFIG.feeds, since, runId);

    logInfo(runId, "Total filtered articles before cap: " + allArticles.length);
    var articles = allArticles.slice(0, CONFIG.maxArticlesForSummary);
    logInfo(runId, "Articles passed to summarizer: " + articles.length);

    var digest = buildDigestViaGroq_(articles, since, now, secrets, runId);
    var finalMessage = formatTelegramDigest_(digest, articles, since, now);

    var chunks = splitMessage_(finalMessage, CONFIG.telegramMaxMessageLength);
    logInfo(runId, "Telegram message chunks: " + chunks.length);

    for (var i = 0; i < chunks.length; i++) {
      sendTelegramMessage_(
        secrets.telegramBotToken,
        secrets.telegramChatId,
        chunks[i],
        runId,
        i + 1,
        chunks.length,
      );
    }

    logInfo(
      runId,
      "Run completed successfully. Duration(ms): " +
        (new Date().getTime() - start.getTime()),
    );
  } catch (err) {
    logError(runId, "Run failed: " + (err && err.stack ? err.stack : err));
    throw err;
  }
}

/**
 * One-time setup for a daily trigger at 9:05 AM IST.
 * Run this manually once.
 */
function setupDailyTrigger() {
  deleteExistingRunTriggers_();

  ScriptApp.newTrigger("main")
    .timeBased()
    .everyDays(1)
    .atHour(CONFIG.triggerHourIST)
    .nearMinute(CONFIG.triggerMinuteIST)
    .inTimezone(CONFIG.timezone)
    .create();

  Logger.log(
    "Created daily trigger for main near " +
      CONFIG.triggerHourIST +
      ":" +
      CONFIG.triggerMinuteIST +
      " " +
      CONFIG.timezone,
  );
}

/**
 * One-time setup for evening digest trigger at 7:00 PM IST.
 */
function setupEveningTrigger() {
  deleteTriggersByHandler_("runEveningDigest");

  ScriptApp.newTrigger("runEveningDigest")
    .timeBased()
    .everyDays(1)
    .atHour(19)
    .nearMinute(0)
    .inTimezone(CONFIG.timezone)
    .create();

  Logger.log(
    "Created evening trigger for runEveningDigest near 19:00 " +
      CONFIG.timezone,
  );
}

/**
 * One-shot helper to setup both morning and evening digest triggers.
 */
function setupAllDigestTriggers() {
  setupDailyTrigger();
  setupEveningTrigger();
}

/**
 * Optional helper to remove existing runDailyDigest triggers.
 */
function deleteExistingRunTriggers_() {
  deleteTriggersByHandler_("runDailyDigest");
  deleteTriggersByHandler_("main");
}

function deleteTriggersByHandler_(handlerName) {
  var triggers = ScriptApp.getProjectTriggers();
  for (var i = 0; i < triggers.length; i++) {
    if (triggers[i].getHandlerFunction() === handlerName) {
      ScriptApp.deleteTrigger(triggers[i]);
    }
  }
}

/**
 * Optional helper to quickly set script properties.
 * Run once after editing values.
 */
function setSecrets() {
  var props = PropertiesService.getScriptProperties();
  props.setProperties(
    {
      GROQ_API_KEY: "replace_with_groq_api_key",
      GROQ_MODEL: "llama-3.3-70b-versatile",
      TELEGRAM_BOT_TOKEN: "replace_with_telegram_bot_token",
      TELEGRAM_CHAT_ID: "replace_with_telegram_chat_id",
    },
    true,
  );
  Logger.log(
    "Script properties updated. Replace placeholder values first if not done.",
  );
}

/**
 * Optional helper for local/manual verification.
 */
function testRunNow() {
  runDailyDigest();
}

/**
 * Main orchestration flow:
 * 1. Fetch feeds
 * 2. Fetch hiring signals
 * 3. Merge data
 * 4. Remove duplicates
 * 5. Filter last 24h
 * 6. Summarize with Groq
 * 7. Send Telegram
 * 8. Log results
 *
 * On fatal failure, sends fallback Telegram error message.
 */
function main() {
  var runId = Utilities.getUuid();
  var startedAt = new Date();
  var result = {
    ok: false,
    runId: runId,
    startedAt: startedAt.toISOString(),
    finishedAt: "",
    metrics: {},
    telegram: null,
    fallbackTelegram: null,
    error: "",
  };

  try {
    logInfo(runId, "main: started at " + startedAt.toISOString());

    // 1) Fetch feeds
    var feedItems = fetchFeeds({ runId: runId, timeBudgetMs: 25000 });
    result.metrics.feedItems = feedItems.length;
    logInfo(runId, "main: fetched feed items = " + feedItems.length);

    // 2) Fetch hiring signals
    var hiringItems = fetchHiringSignals({ runId: runId });
    result.metrics.hiringItems = hiringItems.length;
    logInfo(runId, "main: fetched hiring signals = " + hiringItems.length);

    // 3) Merge data
    var merged = feedItems.concat(hiringItems);
    result.metrics.mergedItems = merged.length;
    logInfo(runId, "main: merged items = " + merged.length);

    // 4) Remove duplicates
    var deduped = dedupeArticles_(merged);
    result.metrics.dedupedItems = deduped.length;
    logInfo(runId, "main: deduped items = " + deduped.length);

    // 5) Filter last 24h
    var normalizedForFilter = normalizeItemsForDateFilter_(deduped);
    var since = new Date(new Date().getTime() - 24 * 60 * 60 * 1000);
    var filtered = filterArticlesLast24h_(normalizedForFilter, since);
    filtered.sort(function (a, b) {
      return b.publishedAt.getTime() - a.publishedAt.getTime();
    });
    result.metrics.filtered24hItems = filtered.length;
    logInfo(runId, "main: last 24h items = " + filtered.length);

    var ranked = rankNewsItems_(filtered);
    result.metrics.rankedItems = ranked.length;
    logInfo(runId, "main: ranked high-signal items = " + ranked.length);

    var maxForSummary = Number(CONFIG.maxArticlesForSummary || 120);
    var summaryInput = (ranked.length > 0 ? ranked : filtered).slice(
      0,
      maxForSummary,
    );

    var focused = prioritizeSoloBuilderItems_(summaryInput);
    if (focused.length > 0) {
      summaryInput = focused.slice(0, maxForSummary);
    }

    result.metrics.summaryInputItems = summaryInput.length;
    result.metrics.soloFocusedItems = focused.length;
    logInfo(runId, "main: summary input items = " + summaryInput.length);

    if (summaryInput.length === 0) {
      var noFeedMessage = buildNoFeedFallbackMessage_(new Date());
      var noFeedStatus = sendTelegram(noFeedMessage, { isMarkdownV2: true });
      result.telegram = noFeedStatus;
      result.ok = !!(noFeedStatus && noFeedStatus.ok);
      result.finishedAt = new Date().toISOString();
      result.metrics.durationMs = new Date().getTime() - startedAt.getTime();
      result.metrics.noFeedFallbackSent = true;
      logInfo(
        runId,
        "main: no-feed fallback sent. Status=" +
          JSON.stringify(noFeedStatus || {}),
      );
      return result;
    }

    // 6) Summarize with Groq
    var digest;
    var usedGroqFallback = false;
    try {
      digest = callGroq(summaryInput, { runId: runId });
    } catch (groqErr) {
      usedGroqFallback = true;
      logError(
        runId,
        "main: Groq summarization failed, sending top raw headlines. Error: " +
          groqErr,
      );
      digest = buildRawHeadlinesFallbackMessage_(
        summaryInput,
        groqErr,
        new Date(),
      );
    }

    result.metrics.usedRawHeadlinesFallback = usedGroqFallback;
    if (!cleanText_(digest || "")) {
      throw new Error("main: callGroq returned empty digest.");
    }

    // 7) Send Telegram
    var outgoingMessage = usedGroqFallback
      ? digest
      : buildPremiumTelegramDigest_(digest, new Date(), summaryInput.length);

    var sendStatus = sendTelegram(outgoingMessage, { isMarkdownV2: true });
    result.telegram = sendStatus;
    if (!sendStatus || !sendStatus.ok) {
      throw new Error(
        "main: sendTelegram failed. " +
          truncate_(JSON.stringify(sendStatus || {}), 500),
      );
    }

    // 8) Log results
    result.ok = true;
    result.finishedAt = new Date().toISOString();
    result.metrics.durationMs = new Date().getTime() - startedAt.getTime();
    logInfo(
      runId,
      "main: completed successfully. Metrics=" + JSON.stringify(result.metrics),
    );

    return result;
  } catch (err) {
    var errText = err && err.stack ? err.stack : String(err);
    result.error = errText;
    result.finishedAt = new Date().toISOString();
    result.metrics.durationMs = new Date().getTime() - startedAt.getTime();
    logError(runId, "main: fatal failure. " + errText);

    var fallbackMessage = [
      "Daily AI Digest: run failed",
      "Run ID: " + runId,
      "Time: " + formatDateInTz_(new Date(), CONFIG.timezone),
      "Error: " + truncate_(String(errText), 800),
      "Action: Check Apps Script execution logs and rerun main().",
    ].join("\n");

    try {
      result.fallbackTelegram = sendTelegram(fallbackMessage);
      logInfo(
        runId,
        "main: fallback Telegram send status=" +
          JSON.stringify(result.fallbackTelegram || {}),
      );
    } catch (fallbackErr) {
      logError(
        runId,
        "main: fallback Telegram send threw error: " + fallbackErr,
      );
    }

    return result;
  }
}

/**
 * Evening digest run at 7 PM IST.
 * Includes only:
 * - biggest update since morning
 * - sudden launches
 * - opportunities discovered today
 * - one thing to watch tomorrow
 */
function runEveningDigest() {
  var runId = Utilities.getUuid();
  var startedAt = new Date();

  var result = {
    ok: false,
    runId: runId,
    startedAt: startedAt.toISOString(),
    finishedAt: "",
    metrics: {},
    telegram: null,
    error: "",
  };

  try {
    logInfo(runId, "runEveningDigest: started at " + startedAt.toISOString());

    var feedItems = fetchFeeds({ runId: runId, timeBudgetMs: 25000 });
    var hiringItems = fetchHiringSignals({ runId: runId });
    var merged = dedupeArticles_(feedItems.concat(hiringItems));

    var morningAnchor = getTodayMorningAnchorIst_();
    var filtered = filterArticlesSince_(merged, morningAnchor);
    var ranked = rankNewsItems_(filtered);
    var focused = prioritizeSoloBuilderItems_(
      ranked.length ? ranked : filtered,
    );

    var maxItems = Number(CONFIG.soloBuilderDigest.maxPriorityItems || 80);
    var input = focused.slice(0, maxItems);

    result.metrics.totalFetched = merged.length;
    result.metrics.sinceMorning = filtered.length;
    result.metrics.focused = input.length;

    var message;
    if (input.length === 0) {
      message = buildEveningNoUpdateMessage_(new Date(), morningAnchor);
      logInfo(
        runId,
        "runEveningDigest: no items since morning, using graceful fallback message.",
      );
    } else {
      var eveningDigest = callGroqEvening_(input, { runId: runId });
      message = buildPremiumEveningDigest_(
        eveningDigest,
        new Date(),
        input.length,
        morningAnchor,
      );
    }

    var sendStatus = sendTelegram(message, { isMarkdownV2: true });
    result.telegram = sendStatus;
    if (!sendStatus || !sendStatus.ok) {
      throw new Error("runEveningDigest: Telegram delivery failed.");
    }

    result.ok = true;
    result.finishedAt = new Date().toISOString();
    result.metrics.durationMs = new Date().getTime() - startedAt.getTime();
    logInfo(
      runId,
      "runEveningDigest: completed. Metrics=" + JSON.stringify(result.metrics),
    );
    return result;
  } catch (err) {
    var errText = err && err.stack ? err.stack : String(err);
    result.error = errText;
    result.finishedAt = new Date().toISOString();
    result.metrics.durationMs = new Date().getTime() - startedAt.getTime();
    logError(runId, "runEveningDigest failed: " + errText);

    var fallback = [
      "*Evening Intelligence Alert*",
      "*Time:* " +
        mdv2EscapeText_(formatDateInTz_(new Date(), CONFIG.timezone)),
      "",
      "\\- Evening digest run failed\\.",
      "\\- Reason: " + mdv2EscapeText_(truncate_(String(errText), 220)),
      "\\- Will retry on next schedule\\.",
    ].join("\n");

    try {
      result.telegram = sendTelegram(fallback, { isMarkdownV2: true });
    } catch (inner) {
      logError(runId, "runEveningDigest fallback send failed: " + inner);
    }

    return result;
  }
}

function getTodayMorningAnchorIst_() {
  var dayKey = Utilities.formatDate(new Date(), CONFIG.timezone, "yyyy-MM-dd");
  var morning = new Date(dayKey + "T09:05:00+05:30");
  if (new Date().getTime() < morning.getTime()) {
    return new Date(morning.getTime() - 24 * 60 * 60 * 1000);
  }
  return morning;
}

function filterArticlesSince_(items, sinceDate) {
  var out = [];
  for (var i = 0; i < (items || []).length; i++) {
    var p = parseDateSafe_(items[i].publishedAt);
    if (!p) continue;
    if (p.getTime() >= sinceDate.getTime()) {
      out.push(items[i]);
    }
  }
  return out;
}

function buildNoFeedFallbackMessage_(nowDate) {
  var dateLabel = Utilities.formatDate(
    nowDate || new Date(),
    CONFIG.timezone,
    "dd MMM yyyy HH:mm z",
  );

  return [
    "*AI Product Founder Digest*",
    "*Date:* " + mdv2EscapeText_(dateLabel),
    "",
    "*No fresh feed items available right now*",
    "\\- Could not find reliable updates from configured public feeds in the last 24 hours\\.",
    "\\- Feed sources may be temporarily unavailable or delayed\\.",
    "\\- Automation will retry in the next scheduled run\\.",
  ].join("\n");
}

function buildRawHeadlinesFallbackMessage_(items, groqError, nowDate) {
  var dateLabel = Utilities.formatDate(
    nowDate || new Date(),
    CONFIG.timezone,
    "dd MMM yyyy",
  );

  var lines = [];
  lines.push("*AI Product Founder Digest \\(Raw Headlines Fallback\\)*");
  lines.push("*Date:* " + mdv2EscapeText_(dateLabel));
  lines.push("");
  lines.push("*Groq summarizer unavailable \\- sending top headlines*\n");

  var top = (items || []).slice(0, 12);
  if (top.length === 0) {
    lines.push("\\- No headlines available\\.");
  }

  for (var i = 0; i < top.length; i++) {
    var src = top[i].source ? " (" + top[i].source + ")" : "";
    lines.push(
      i +
        1 +
        "\\. " +
        mdv2EscapeText_(truncate_(top[i].title || "Untitled", 120)) +
        mdv2EscapeText_(src),
    );
  }

  lines.push("");
  lines.push(
    "_Reason:_ " + mdv2EscapeText_(truncate_(String(groqError || ""), 180)),
  );
  return lines.join("\n");
}

function normalizeItemsForDateFilter_(items) {
  var out = [];
  for (var i = 0; i < (items || []).length; i++) {
    var item = items[i] || {};
    var published = parseDateSafe_(item.publishedAt);
    if (!published) continue;

    out.push({
      title: cleanText_(item.title || "Untitled"),
      link: normalizeUrl_(item.link || ""),
      source: cleanText_(item.source || item.feedUrl || "Unknown"),
      publishedAt: published,
      summary: cleanText_(item.summary || item.description || ""),
    });
  }
  return out;
}

/**
 * Fetch and parse multiple RSS/Atom feeds from config.
 *
 * Returns items in normalized shape:
 * { title, link, source, publishedAt, summary }
 *
 * Options:
 * - feeds: string[] (defaults to CONFIG.feeds)
 * - timeBudgetMs: total execution budget for this function
 * - runId: optional log correlation id
 */
function fetchFeeds(options) {
  var opts = options || {};
  var runId = opts.runId || Utilities.getUuid();
  var startMs = new Date().getTime();
  var timeBudgetMs = Number(opts.timeBudgetMs || 25000);
  var feedUrls =
    Object.prototype.toString.call(opts.feeds) === "[object Array]" &&
    opts.feeds.length
      ? opts.feeds
      : CONFIG.feeds;

  var urls = [];
  for (var i = 0; i < feedUrls.length; i++) {
    var u = cleanText_(feedUrls[i] || "");
    if (u) urls.push(u);
  }

  if (urls.length === 0) {
    logInfo(runId, "fetchFeeds: No feed URLs configured.");
    return [];
  }

  var requests = [];
  for (var j = 0; j < urls.length; j++) {
    requests.push({
      url: urls[j],
      method: "get",
      muteHttpExceptions: true,
      followRedirects: true,
      validateHttpsCertificates: true,
      headers: {
        "User-Agent": "Mozilla/5.0 (AppsScript Digest Bot)",
      },
    });
  }

  var allItems = [];
  try {
    // fetchAll is typically much faster than sequential fetch calls.
    var responses = UrlFetchApp.fetchAll(requests);
    for (var k = 0; k < responses.length; k++) {
      if (new Date().getTime() - startMs > timeBudgetMs) {
        logError(
          runId,
          "fetchFeeds time budget reached. Returning partial results.",
        );
        break;
      }

      var url = urls[k];
      try {
        var res = responses[k];
        var status = res.getResponseCode();
        if (status < 200 || status >= 300) {
          logError(
            runId,
            "fetchFeeds bad status " +
              status +
              " for URL: " +
              url +
              ". Retrying once.",
          );
          res = retryFeedRequestOnce_(url, runId);
          if (!res) continue;
        }

        var xmlText = res.getContentText();
        var parsed = parseFeed_(xmlText, url, runId);
        for (var p = 0; p < parsed.length; p++) {
          var normalized = normalizeFeedItem_(parsed[p]);
          if (normalized) allItems.push(normalized);
        }
      } catch (errOne) {
        logError(
          runId,
          "fetchFeeds failed for URL: " + url + " Error: " + errOne,
        );
      }
    }
  } catch (errBatch) {
    logError(
      runId,
      "fetchFeeds batch fetch failed. Falling back to sequential fetch. Error: " +
        errBatch,
    );

    // Fallback path still continues on individual failures.
    for (var q = 0; q < urls.length; q++) {
      if (new Date().getTime() - startMs > timeBudgetMs) {
        logError(
          runId,
          "fetchFeeds time budget reached in fallback. Returning partial results.",
        );
        break;
      }

      var singleUrl = urls[q];
      try {
        var singleResponse = fetchFeedResponse_(singleUrl);

        var singleStatus = singleResponse.getResponseCode();
        if (singleStatus < 200 || singleStatus >= 300) {
          logError(
            runId,
            "fetchFeeds fallback bad status " +
              singleStatus +
              " for URL: " +
              singleUrl +
              ". Retrying once.",
          );
          singleResponse = retryFeedRequestOnce_(singleUrl, runId);
          if (!singleResponse) continue;
        }

        var singleParsed = parseFeed_(
          singleResponse.getContentText(),
          singleUrl,
          runId,
        );
        for (var r = 0; r < singleParsed.length; r++) {
          var normalizedSingle = normalizeFeedItem_(singleParsed[r]);
          if (normalizedSingle) allItems.push(normalizedSingle);
        }
      } catch (errSingle) {
        logError(
          runId,
          "fetchFeeds fallback failed for URL: " +
            singleUrl +
            " Error: " +
            errSingle,
        );
      }
    }
  }

  var deduped = dedupeArticles_(allItems);
  deduped.sort(function (a, b) {
    var ad = parseDateSafe_(a.publishedAt);
    var bd = parseDateSafe_(b.publishedAt);
    return (bd ? bd.getTime() : 0) - (ad ? ad.getTime() : 0);
  });

  logInfo(
    runId,
    "fetchFeeds completed. URLs: " +
      urls.length +
      ", Items: " +
      allItems.length +
      ", Deduped: " +
      deduped.length +
      ", Duration(ms): " +
      (new Date().getTime() - startMs),
  );

  return deduped;
}

function normalizeFeedItem_(item) {
  if (!item) return null;

  var published = parseDateSafe_(item.publishedAt);
  if (!published) return null;

  return {
    title: cleanText_(item.title || "Untitled"),
    link: normalizeUrl_(item.link || ""),
    source: cleanText_(item.source || item.feedUrl || "Unknown"),
    // ISO string ensures a normalized date format.
    publishedAt: published.toISOString(),
    summary: cleanText_(stripHtml_(item.summary || "")),
  };
}

function fetchFeedResponse_(url) {
  return UrlFetchApp.fetch(url, {
    method: "get",
    muteHttpExceptions: true,
    followRedirects: true,
    validateHttpsCertificates: true,
    headers: {
      "User-Agent": "Mozilla/5.0 (AppsScript Digest Bot)",
    },
  });
}

function retryFeedRequestOnce_(url, runId) {
  try {
    Utilities.sleep(900);
    var retried = fetchFeedResponse_(url);
    var retryStatus = retried.getResponseCode();

    if (retryStatus < 200 || retryStatus >= 300) {
      logError(
        runId,
        "Feed retry failed. Status: " + retryStatus + " URL: " + url,
      );
      return null;
    }

    logInfo(runId, "Feed retry succeeded. URL: " + url);
    return retried;
  } catch (err) {
    logError(
      runId,
      "Feed retry threw error for URL: " + url + " Error: " + err,
    );
    return null;
  }
}

/**
 * Gather hiring-related AI signals from public RSS sources.
 *
 * Returns concise structured items:
 * {
 *   title,
 *   link,
 *   source,
 *   publishedAt,
 *   summary,
 *   matchedKeywords,
 *   signalType,
 *   score
 * }
 */
function fetchHiringSignals(options) {
  var opts = options || {};
  var runId = opts.runId || Utilities.getUuid();
  var cfg = CONFIG.hiringSignals || {};

  var keywords =
    Object.prototype.toString.call(opts.keywords) === "[object Array]" &&
    opts.keywords.length
      ? opts.keywords
      : cfg.keywords || [];

  var baseFeeds =
    Object.prototype.toString.call(opts.baseFeeds) === "[object Array]" &&
    opts.baseFeeds.length
      ? opts.baseFeeds
      : cfg.baseFeeds || CONFIG.feeds || [];

  var maxItems = Number(opts.maxItems || cfg.maxItems || 40);
  var sinceHours = Number(opts.sinceHours || cfg.sinceHours || 72);
  var timeBudgetMs = Number(opts.timeBudgetMs || cfg.timeBudgetMs || 25000);
  var maxKeywordFeeds = Number(
    opts.maxKeywordFeeds || cfg.maxKeywordFeeds || 12,
  );

  var feeds = buildHiringSignalFeeds_(baseFeeds, keywords, maxKeywordFeeds);
  logInfo(
    runId,
    "fetchHiringSignals: feeds=" +
      feeds.length +
      ", keywords=" +
      keywords.length,
  );

  var items = fetchFeeds({
    feeds: feeds,
    timeBudgetMs: timeBudgetMs,
    runId: runId,
  });

  var sinceDate = new Date(new Date().getTime() - sinceHours * 60 * 60 * 1000);
  var signals = [];

  for (var i = 0; i < items.length; i++) {
    var item = items[i];
    var published = parseDateSafe_(item.publishedAt);
    if (!published || published.getTime() < sinceDate.getTime()) {
      continue;
    }

    var text = (item.title || "") + " " + (item.summary || "");
    var matched = extractMatchedKeywords_(text, keywords);
    if (matched.length === 0) {
      continue;
    }

    var signalType = classifyHiringSignal_(text);
    var score = matched.length + (signalType !== "hiring" ? 1 : 0);

    signals.push({
      title: item.title,
      link: item.link,
      source: item.source,
      publishedAt: published.toISOString(),
      summary: truncate_(item.summary, 220),
      matchedKeywords: matched,
      signalType: signalType,
      score: score,
    });
  }

  signals.sort(function (a, b) {
    if (b.score !== a.score) return b.score - a.score;
    return (
      new Date(b.publishedAt).getTime() - new Date(a.publishedAt).getTime()
    );
  });

  var finalSignals = signals.slice(0, Math.max(1, maxItems));
  logInfo(
    runId,
    "fetchHiringSignals completed. Candidates=" +
      items.length +
      ", matched=" +
      signals.length +
      ", returned=" +
      finalSignals.length,
  );

  return finalSignals;
}

/**
 * Hiring intelligence module.
 * Tracks targeted talent and workforce-shift mentions, then summarizes them as market signals.
 *
 * Returns:
 * {
 *   generatedAt,
 *   windowHours,
 *   totalAnalyzed,
 *   matchedItems,
 *   items: [...],
 *   marketSignals: [...]
 * }
 */
function fetchHiringIntelligence(options) {
  var opts = options || {};
  var runId = opts.runId || Utilities.getUuid();
  var cfg = CONFIG.hiringIntelligence || {};

  var trackedMentions =
    Object.prototype.toString.call(opts.trackedMentions) === "[object Array]" &&
    opts.trackedMentions.length
      ? opts.trackedMentions
      : cfg.trackedMentions || [];

  var baseFeeds =
    Object.prototype.toString.call(opts.baseFeeds) === "[object Array]" &&
    opts.baseFeeds.length
      ? opts.baseFeeds
      : cfg.baseFeeds ||
        (CONFIG.hiringSignals || {}).baseFeeds ||
        CONFIG.feeds ||
        [];

  var sinceHours = Number(opts.sinceHours || cfg.sinceHours || 96);
  var maxItems = Number(opts.maxItems || cfg.maxItems || 60);
  var timeBudgetMs = Number(opts.timeBudgetMs || cfg.timeBudgetMs || 25000);
  var maxKeywordFeeds = Number(
    opts.maxKeywordFeeds || cfg.maxKeywordFeeds || 16,
  );

  var keywordUniverse = flattenTrackedMentionKeywords_(trackedMentions);
  var feeds = buildHiringSignalFeeds_(
    baseFeeds,
    keywordUniverse,
    maxKeywordFeeds,
  );

  logInfo(
    runId,
    "fetchHiringIntelligence: feeds=" +
      feeds.length +
      ", trackedMentions=" +
      trackedMentions.length,
  );

  var rawItems = fetchFeeds({
    feeds: feeds,
    timeBudgetMs: timeBudgetMs,
    runId: runId,
  });

  var sinceDate = new Date(new Date().getTime() - sinceHours * 60 * 60 * 1000);
  var matched = [];

  for (var i = 0; i < rawItems.length; i++) {
    var item = rawItems[i];
    var published = parseDateSafe_(item.publishedAt);
    if (!published || published.getTime() < sinceDate.getTime()) continue;

    var text = cleanText_((item.title || "") + " " + (item.summary || ""));
    var hits = detectHiringIntelligenceHits_(text, trackedMentions);
    if (hits.length === 0) continue;

    matched.push({
      title: item.title,
      link: item.link,
      source: item.source,
      publishedAt: published.toISOString(),
      summary: truncate_(item.summary, 220),
      signals: hits,
      confidence: scoreHiringIntelligenceHit_(hits, text),
      marketSignal: summarizeSingleMarketSignal_(hits),
    });
  }

  matched.sort(function (a, b) {
    if (b.confidence !== a.confidence) return b.confidence - a.confidence;
    return (
      new Date(b.publishedAt).getTime() - new Date(a.publishedAt).getTime()
    );
  });

  var finalItems = matched.slice(0, Math.max(1, maxItems));
  var marketSignals = summarizeHiringMarketSignals_(
    finalItems,
    trackedMentions,
  );

  logInfo(
    runId,
    "fetchHiringIntelligence completed. Analyzed=" +
      rawItems.length +
      ", matched=" +
      matched.length +
      ", returned=" +
      finalItems.length,
  );

  return {
    generatedAt: new Date().toISOString(),
    windowHours: sinceHours,
    totalAnalyzed: rawItems.length,
    matchedItems: finalItems.length,
    items: finalItems,
    marketSignals: marketSignals,
  };
}

function flattenTrackedMentionKeywords_(trackedMentions) {
  var out = [];
  var seen = {};

  for (var i = 0; i < trackedMentions.length; i++) {
    var keywords = trackedMentions[i].keywords || [];
    for (var j = 0; j < keywords.length; j++) {
      var kw = cleanText_(keywords[j] || "");
      if (!kw || seen[kw]) continue;
      seen[kw] = true;
      out.push(kw);
    }
  }

  return out;
}

function detectHiringIntelligenceHits_(text, trackedMentions) {
  var out = [];

  for (var i = 0; i < trackedMentions.length; i++) {
    var mention = trackedMentions[i];
    var matchedKeywords = extractMatchedKeywords_(text, mention.keywords || []);
    if (matchedKeywords.length === 0) continue;

    out.push({
      id: mention.id,
      label: mention.label,
      matchedKeywords: matchedKeywords,
      marketMeaning: mention.marketMeaning,
    });
  }

  return out;
}

function scoreHiringIntelligenceHit_(hits, text) {
  var t = (text || "").toLowerCase();
  var score = 45 + hits.length * 12;

  if (/openai|google|anthropic|meta|microsoft|apple|nvidia/.test(t)) {
    score += 8;
  }
  if (/hiring|job opening|recruit|team expansion|layoff|pivot/.test(t)) {
    score += 6;
  }

  return Math.min(95, score);
}

function summarizeSingleMarketSignal_(hits) {
  if (!hits || hits.length === 0) return "No market signal.";

  var labels = [];
  for (var i = 0; i < hits.length; i++) {
    labels.push(hits[i].label);
  }

  return "Signal detected: " + labels.join(", ") + ".";
}

function summarizeHiringMarketSignals_(items, trackedMentions) {
  var counts = {};
  var examples = {};

  for (var i = 0; i < trackedMentions.length; i++) {
    counts[trackedMentions[i].id] = 0;
    examples[trackedMentions[i].id] = "";
  }

  for (var j = 0; j < items.length; j++) {
    var row = items[j];
    var signals = row.signals || [];
    for (var s = 0; s < signals.length; s++) {
      var id = signals[s].id;
      counts[id] = (counts[id] || 0) + 1;
      if (!examples[id]) examples[id] = row.title || "";
    }
  }

  var summary = [];
  for (var k = 0; k < trackedMentions.length; k++) {
    var mention = trackedMentions[k];
    var c = counts[mention.id] || 0;
    if (c === 0) continue;

    var line =
      mention.label +
      ": " +
      c +
      " mention" +
      (c > 1 ? "s" : "") +
      ". " +
      mention.marketMeaning;

    if (examples[mention.id]) {
      line += " Example: " + truncate_(examples[mention.id], 90);
    }
    summary.push(line);
  }

  if (summary.length === 0) {
    summary.push(
      "No strong hiring intelligence signal detected in the selected time window.",
    );
  }

  return summary;
}

function buildHiringSignalFeeds_(baseFeeds, keywords, maxKeywordFeeds) {
  var out = [];
  var seen = {};

  for (var i = 0; i < baseFeeds.length; i++) {
    var feed = cleanText_(baseFeeds[i] || "");
    if (!feed || seen[feed]) continue;
    seen[feed] = true;
    out.push(feed);
  }

  var limit = Math.max(0, maxKeywordFeeds);
  for (var j = 0; j < keywords.length && j < limit; j++) {
    var q = cleanText_(keywords[j] || "");
    if (!q) continue;
    var googleNewsRss =
      "https://news.google.com/rss/search?q=" +
      encodeURIComponent(q) +
      "&hl=en-IN&gl=IN&ceid=IN:en";

    if (!seen[googleNewsRss]) {
      seen[googleNewsRss] = true;
      out.push(googleNewsRss);
    }
  }

  return out;
}

function extractMatchedKeywords_(text, keywords) {
  var matched = [];
  var hay = cleanText_(String(text || "")).toLowerCase();

  for (var i = 0; i < keywords.length; i++) {
    var kw = cleanText_(String(keywords[i] || ""));
    if (!kw) continue;

    var kwLower = kw.toLowerCase();
    if (hay.indexOf(kwLower) !== -1) {
      matched.push(kw);
      continue;
    }

    // Loose token match handles slight wording shifts in headlines.
    var tokens = kwLower.split(/\s+/);
    var hit = 0;
    for (var t = 0; t < tokens.length; t++) {
      if (tokens[t] && hay.indexOf(tokens[t]) !== -1) hit++;
    }

    if (tokens.length > 0 && hit >= Math.max(2, tokens.length - 1)) {
      matched.push(kw);
    }
  }

  return matched;
}

function classifyHiringSignal_(text) {
  var t = cleanText_(String(text || "")).toLowerCase();

  if (
    /layoff|laid off|job cut|workforce reduction|downsizing|redundanc/.test(t)
  ) {
    return "layoff";
  }

  if (/pivot|restructur|strategy shift|realign/.test(t)) {
    return "pivot";
  }

  if (
    /hiring|hiring spree|job opening|recruit|team expansion|expanding team/.test(
      t,
    )
  ) {
    return "hiring";
  }

  return "other";
}

function collectArticlesFromFeeds_(feedUrls, sinceDate, runId) {
  var collected = [];

  for (var i = 0; i < feedUrls.length; i++) {
    var url = feedUrls[i];
    try {
      logInfo(runId, "Fetching feed: " + url);
      var response = fetchWithRetry_(
        url,
        {
          method: "get",
          muteHttpExceptions: true,
          headers: {
            "User-Agent": "Mozilla/5.0 (AppsScript Digest Bot)",
          },
        },
        CONFIG.retry,
        runId,
      );

      var status = response.getResponseCode();
      if (status < 200 || status >= 300) {
        logError(
          runId,
          "Feed fetch failed. Status: " + status + " URL: " + url,
        );
        continue;
      }

      var xmlText = response.getContentText();
      var parsed = parseFeed_(xmlText, url, runId);
      var filtered = filterArticlesLast24h_(parsed, sinceDate);

      logInfo(
        runId,
        "Feed parsed count: " +
          parsed.length +
          ", filtered count: " +
          filtered.length +
          " URL: " +
          url,
      );
      collected = collected.concat(filtered);
    } catch (err) {
      logError(
        runId,
        "Feed processing failed for URL: " + url + " Error: " + err,
      );
    }
  }

  var deduped = dedupeArticles_(collected);
  deduped.sort(function (a, b) {
    return b.publishedAt.getTime() - a.publishedAt.getTime();
  });

  logInfo(
    runId,
    "Collected total: " +
      collected.length +
      ", deduped total: " +
      deduped.length,
  );
  return deduped;
}

function parseFeed_(xmlText, feedUrl, runId) {
  var doc;
  try {
    doc = XmlService.parse(xmlText);
  } catch (err) {
    throw new Error("Invalid XML in feed " + feedUrl + ": " + err);
  }

  var root = doc.getRootElement();
  var name = root.getName().toLowerCase();

  if (name === "rss") {
    return parseRss_(root, feedUrl);
  }

  if (name === "feed") {
    return parseAtom_(root, feedUrl);
  }

  // Fallback: try to detect RSS/Atom-like structure.
  var channel = getChildByLocalName_(root, "channel");
  if (channel) {
    return parseRss_(root, feedUrl);
  }

  var entries = getChildrenByLocalName_(root, "entry");
  if (entries.length > 0) {
    return parseAtom_(root, feedUrl);
  }

  logError(runId, "Unknown feed format at URL: " + feedUrl + " Root: " + name);
  return [];
}

function parseRss_(rssRoot, feedUrl) {
  var channel = getChildByLocalName_(rssRoot, "channel");
  if (!channel) return [];

  var items = getChildrenByLocalName_(channel, "item");
  var source = getChildTextByLocalName_(channel, "title") || feedUrl;
  var out = [];

  for (var i = 0; i < items.length; i++) {
    var item = items[i];

    var title = getChildTextByLocalName_(item, "title") || "Untitled";
    var link = getChildTextByLocalName_(item, "link") || "";
    var pubDate =
      getChildTextByLocalName_(item, "pubDate") ||
      getChildTextByLocalName_(item, "published") ||
      getChildTextByLocalName_(item, "updated");

    var desc =
      getChildTextByLocalName_(item, "description") ||
      getChildTextByLocalName_(item, "content") ||
      getChildTextByLocalName_(item, "summary") ||
      "";

    var publishedAt = parseDateSafe_(pubDate);
    if (!publishedAt) continue;

    out.push({
      title: cleanText_(title),
      link: normalizeUrl_(link),
      source: cleanText_(source),
      publishedAt: publishedAt,
      summary: cleanText_(stripHtml_(desc)),
      feedUrl: feedUrl,
    });
  }

  return out;
}

function parseAtom_(feedRoot, feedUrl) {
  var entries = getChildrenByLocalName_(feedRoot, "entry");
  var source = getChildTextByLocalName_(feedRoot, "title") || feedUrl;
  var out = [];

  for (var i = 0; i < entries.length; i++) {
    var entry = entries[i];

    var title = getChildTextByLocalName_(entry, "title") || "Untitled";
    var link = extractAtomLink_(entry);
    var pubDate =
      getChildTextByLocalName_(entry, "published") ||
      getChildTextByLocalName_(entry, "updated");

    var desc =
      getChildTextByLocalName_(entry, "summary") ||
      getChildTextByLocalName_(entry, "content") ||
      "";

    var publishedAt = parseDateSafe_(pubDate);
    if (!publishedAt) continue;

    out.push({
      title: cleanText_(title),
      link: normalizeUrl_(link),
      source: cleanText_(source),
      publishedAt: publishedAt,
      summary: cleanText_(stripHtml_(desc)),
      feedUrl: feedUrl,
    });
  }

  return out;
}

function extractAtomLink_(entry) {
  var links = getChildrenByLocalName_(entry, "link");
  if (!links || links.length === 0) {
    return "";
  }

  for (var i = 0; i < links.length; i++) {
    var rel = links[i].getAttribute("rel");
    var relValue = rel ? rel.getValue() : "";
    if (!relValue || relValue === "alternate") {
      var href = links[i].getAttribute("href");
      if (href) return href.getValue();
      var text = links[i].getText();
      if (text) return text;
    }
  }

  var fallbackHref = links[0].getAttribute("href");
  if (fallbackHref) return fallbackHref.getValue();
  return links[0].getText() || "";
}

function filterArticlesLast24h_(articles, sinceDate) {
  var out = [];
  for (var i = 0; i < articles.length; i++) {
    var a = articles[i];
    if (!a || !a.publishedAt) continue;
    if (a.publishedAt.getTime() >= sinceDate.getTime()) {
      out.push(a);
    }
  }
  return out;
}

function dedupeArticles_(articles) {
  if (Object.prototype.toString.call(articles) !== "[object Array]") {
    return [];
  }

  var clustersByBucket = {};
  var urlClusterIndex = {};

  for (var i = 0; i < articles.length; i++) {
    var candidate = normalizeForDedupe_(articles[i]);
    if (!candidate) continue;

    var urlKey = buildCanonicalUrlKey_(candidate.link);
    var titleFp = buildTitleFingerprint_(candidate.title);
    var titleTokens = titleFp ? titleFp.split(" ") : [];
    var bucketKey = buildTitleBucketKey_(titleTokens);

    var cluster = null;
    if (urlKey && urlClusterIndex[urlKey]) {
      cluster = urlClusterIndex[urlKey];
    } else {
      var bucket = clustersByBucket[bucketKey] || [];
      for (var b = 0; b < bucket.length; b++) {
        if (areLikelySameStory_(candidate, titleTokens, bucket[b])) {
          cluster = bucket[b];
          break;
        }
      }
    }

    if (!cluster) {
      cluster = {
        best: candidate,
        tokens: titleTokens,
        canonicalUrl: urlKey,
        mentions: 1,
      };
      if (!clustersByBucket[bucketKey]) clustersByBucket[bucketKey] = [];
      clustersByBucket[bucketKey].push(cluster);
      if (urlKey) urlClusterIndex[urlKey] = cluster;
      continue;
    }

    cluster.mentions++;
    if (urlKey && !cluster.canonicalUrl) {
      cluster.canonicalUrl = urlKey;
      urlClusterIndex[urlKey] = cluster;
    }

    if (isHigherQualityStory_(candidate, cluster.best)) {
      cluster.best = candidate;
      cluster.tokens = titleTokens;
    }
  }

  var out = [];
  var bucketNames = Object.keys(clustersByBucket);
  for (var j = 0; j < bucketNames.length; j++) {
    var clusters = clustersByBucket[bucketNames[j]];
    for (var k = 0; k < clusters.length; k++) {
      var best = clusters[k].best;
      best.duplicateCount = clusters[k].mentions;
      out.push(best);
    }
  }

  out.sort(function (a, b) {
    var ad = parseDateSafe_(a.publishedAt);
    var bd = parseDateSafe_(b.publishedAt);
    return (bd ? bd.getTime() : 0) - (ad ? ad.getTime() : 0);
  });

  return out;
}

function buildDedupeKey_(article) {
  var a = normalizeForDedupe_(article);
  if (!a) return "";
  var url = buildCanonicalUrlKey_(a.link);
  var title = buildTitleFingerprint_(a.title);
  if (url) return "u:" + url;
  if (title) return "t:" + title;
  return "";
}

function normalizeForDedupe_(item) {
  if (!item) return null;

  var title = cleanText_(item.title || "");
  var link = normalizeUrl_(item.link || "");
  var source = cleanText_(item.source || item.feedUrl || "Unknown");
  var summary = cleanText_(stripHtml_(item.summary || item.description || ""));
  var published = parseDateSafe_(item.publishedAt) || new Date(0);

  if (!title && !link) return null;

  return {
    title: title || "Untitled",
    link: link,
    source: source,
    publishedAt: published,
    summary: summary,
  };
}

function buildCanonicalUrlKey_(url) {
  var cleaned = normalizeUrl_(url || "");
  if (!cleaned) return "";

  var withoutProto = cleaned
    .replace(/^https?:\/\//i, "")
    .replace(/^www\./i, "")
    .replace(/#.*$/, "")
    .replace(/\?.*$/, "")
    .replace(/\/$/, "")
    .toLowerCase();

  return withoutProto;
}

function buildTitleFingerprint_(title) {
  var stop = {
    a: 1,
    an: 1,
    and: 1,
    are: 1,
    as: 1,
    at: 1,
    by: 1,
    for: 1,
    from: 1,
    in: 1,
    into: 1,
    is: 1,
    it: 1,
    of: 1,
    on: 1,
    or: 1,
    that: 1,
    the: 1,
    to: 1,
    with: 1,
    this: 1,
    these: 1,
    those: 1,
    over: 1,
    under: 1,
    after: 1,
    before: 1,
  };

  var clean = cleanText_(String(title || "").toLowerCase())
    .replace(/[^a-z0-9\s]/g, " ")
    .replace(/\s+/g, " ")
    .trim();

  if (!clean) return "";

  var parts = clean.split(" ");
  var tokens = [];
  for (var i = 0; i < parts.length; i++) {
    if (!parts[i] || stop[parts[i]]) continue;
    tokens.push(parts[i]);
  }

  return tokens.join(" ");
}

function buildTitleBucketKey_(tokens) {
  if (!tokens || tokens.length === 0) return "empty";
  if (tokens.length === 1) return tokens[0];
  return tokens[0] + "|" + tokens[1];
}

function areLikelySameStory_(candidate, candidateTokens, cluster) {
  if (!cluster || !cluster.best) return false;

  var other = cluster.best;
  var sameDomain =
    extractHost_(candidate.link) &&
    extractHost_(candidate.link) === extractHost_(other.link);

  var jaccard = tokenJaccard_(candidateTokens, cluster.tokens || []);
  if (sameDomain && jaccard >= 0.5) return true;
  if (jaccard >= 0.72) return true;

  // Handle cases like "X launches Y" vs "Y launched by X".
  var one = buildTitleFingerprint_(candidate.title);
  var two = buildTitleFingerprint_(other.title);
  if (one && two && (one.indexOf(two) !== -1 || two.indexOf(one) !== -1)) {
    return true;
  }

  return false;
}

function tokenJaccard_(a, b) {
  if (!a || !b || a.length === 0 || b.length === 0) return 0;

  var am = {};
  for (var i = 0; i < a.length; i++) am[a[i]] = 1;

  var bm = {};
  for (var j = 0; j < b.length; j++) bm[b[j]] = 1;

  var intersection = 0;
  var union = 0;

  var keysA = Object.keys(am);
  for (var x = 0; x < keysA.length; x++) {
    union++;
    if (bm[keysA[x]]) intersection++;
  }

  var keysB = Object.keys(bm);
  for (var y = 0; y < keysB.length; y++) {
    if (!am[keysB[y]]) union++;
  }

  return union === 0 ? 0 : intersection / union;
}

function isHigherQualityStory_(a, b) {
  var scoreA =
    sourceQualityScore_(a) +
    (a.summary ? Math.min(a.summary.length, 280) / 40 : 0);
  var scoreB =
    sourceQualityScore_(b) +
    (b.summary ? Math.min(b.summary.length, 280) / 40 : 0);

  if (scoreA !== scoreB) return scoreA > scoreB;

  var ad = parseDateSafe_(a.publishedAt);
  var bd = parseDateSafe_(b.publishedAt);
  return (ad ? ad.getTime() : 0) > (bd ? bd.getTime() : 0);
}

function sourceQualityScore_(item) {
  var host = extractHost_(item.link);
  var source = (item.source || "").toLowerCase();

  var tier1 = {
    "openai.com": 120,
    "google.com": 120,
    "blog.google": 120,
    "anthropic.com": 120,
    "meta.com": 120,
    "microsoft.com": 120,
    "apple.com": 120,
    "nvidia.com": 120,
    "techcrunch.com": 90,
    "venturebeat.com": 88,
    "theverge.com": 82,
    "wired.com": 80,
    "reuters.com": 95,
    "bloomberg.com": 95,
    "ft.com": 92,
    "wsj.com": 92,
    "infoq.com": 78,
  };

  var score = 50;
  var keys = Object.keys(tier1);
  for (var i = 0; i < keys.length; i++) {
    if (host.indexOf(keys[i]) !== -1) {
      score = Math.max(score, tier1[keys[i]]);
    }
  }

  if (/official|press|blog/.test(source)) score += 6;
  if (/hacker news|hnrss/.test(source)) score -= 8;
  return score;
}

function extractHost_(url) {
  var v = String(url || "")
    .toLowerCase()
    .replace(/^https?:\/\//, "")
    .replace(/^www\./, "");
  var slash = v.indexOf("/");
  return slash === -1 ? v : v.substring(0, slash);
}

function rankNewsItems_(items) {
  if (Object.prototype.toString.call(items) !== "[object Array]") return [];

  var priorityCompanies = [
    "openai",
    "google",
    "anthropic",
    "meta",
    "microsoft",
    "apple",
    "nvidia",
  ];

  var ranked = [];
  var now = new Date();

  for (var i = 0; i < items.length; i++) {
    var item = normalizeForDedupe_(items[i]);
    if (!item) continue;

    var text = (
      item.title +
      " " +
      item.summary +
      " " +
      item.source +
      " " +
      item.link
    ).toLowerCase();

    var score = 0;
    var reasons = [];

    var companyHits = countKeywordHits_(text, priorityCompanies);
    if (companyHits > 0) {
      score += 28 + Math.min(3, companyHits) * 6;
      reasons.push("priority-company");
    }

    if (
      /\b(launch|launched|unveil|released|new model|gpt\-|claude|gemini|llama|sonnet|opus|reasoning model)\b/.test(
        text,
      )
    ) {
      score += 24;
      reasons.push("new-model-launch");
    }

    if (
      /\b(api pricing|price cut|priced down|lower price|cheaper api|token price|reduced pricing|cut pricing)\b/.test(
        text,
      )
    ) {
      score += 20;
      reasons.push("api-price-cut");
    }

    if (
      /\b(hiring spree|ai hiring|hiring wave|team expansion|recruiting|ai jobs|prompt engineer)\b/.test(
        text,
      )
    ) {
      score += 16;
      reasons.push("ai-hiring-wave");
    }

    var fundingMillions = extractFundingMillions_(text);
    if (fundingMillions >= 10) {
      score += 18 + Math.min(12, Math.floor(fundingMillions / 25));
      reasons.push("funding-10m-plus");
    }

    if (
      /\b(open source|github|developer tool|sdk|cli|plugin|agent framework|viral)\b/.test(
        text,
      )
    ) {
      score += 12;
      reasons.push("viral-dev-tool");
    }

    if (
      /\b(roundup|opinion|editorial|newsletter|podcast|recap|rumor|sponsored|ad)\b/.test(
        text,
      )
    ) {
      score -= 25;
      reasons.push("low-value");
    }

    if (isSoloBuilderNoise_(text)) {
      score -= 60;
      reasons.push("noise-filtered");
    }

    if (
      /\b(enterprise|fortune 500|board|compliance|regulatory|governance)\b/.test(
        text,
      )
    ) {
      score -= 16;
      reasons.push("enterprise-boring");
    }

    if (
      /\b(api price cut|cheaper api|lower price|token price|sdk|open source|github|template|boilerplate)\b/.test(
        text,
      )
    ) {
      score += 14;
      reasons.push("ship-fast-tooling");
    }

    if (
      /\b(saas opportunity|vertical saas|micro-saas|workflow automation|self-serve)\b/.test(
        text,
      )
    ) {
      score += 10;
      reasons.push("saas-opportunity");
    }

    var ageHours = Math.max(
      0,
      (now.getTime() - item.publishedAt.getTime()) / (1000 * 60 * 60),
    );
    score += Math.max(0, 8 - ageHours / 4);

    if (item.duplicateCount && item.duplicateCount > 1) {
      score += Math.min(4, item.duplicateCount - 1);
    }

    item.rankScore = Number(score.toFixed(2));
    item.rankReasons = reasons;

    // Ignore repetitive low-value stories with weak signal.
    if (
      item.rankScore < 8 ||
      (reasons.length === 1 && reasons[0] === "low-value")
    ) {
      continue;
    }

    ranked.push(item);
  }

  ranked.sort(function (a, b) {
    if (b.rankScore !== a.rankScore) return b.rankScore - a.rankScore;
    return b.publishedAt.getTime() - a.publishedAt.getTime();
  });

  return ranked;
}

function countKeywordHits_(text, words) {
  var hits = 0;
  for (var i = 0; i < words.length; i++) {
    var w = words[i];
    if (text.indexOf(w) !== -1) hits++;
  }
  return hits;
}

function extractFundingMillions_(text) {
  var v = String(text || "").toLowerCase();

  var mPattern = /\$\s*(\d+(?:\.\d+)?)\s*m\b|\b(\d+(?:\.\d+)?)\s*million\b/;
  var bPattern = /\$\s*(\d+(?:\.\d+)?)\s*b\b|\b(\d+(?:\.\d+)?)\s*billion\b/;

  var mMatch = v.match(mPattern);
  if (mMatch) {
    var mValue = parseFloat(mMatch[1] || mMatch[2] || "0");
    return isNaN(mValue) ? 0 : mValue;
  }

  var bMatch = v.match(bPattern);
  if (bMatch) {
    var bValue = parseFloat(bMatch[1] || bMatch[2] || "0");
    return isNaN(bValue) ? 0 : bValue * 1000;
  }

  return 0;
}

function prioritizeSoloBuilderItems_(items) {
  var out = [];
  var maxItems = Number(CONFIG.soloBuilderDigest.maxPriorityItems || 80);

  for (var i = 0; i < (items || []).length; i++) {
    var row = normalizeForDedupe_(items[i]);
    if (!row) continue;

    var text = (
      row.title +
      " " +
      row.summary +
      " " +
      row.source +
      " " +
      row.link
    ).toLowerCase();

    if (isSoloBuilderNoise_(text)) continue;

    var score = Number(items[i].rankScore || 0);
    var reasons = [];

    if (
      /\b(api|sdk|cli|tool|plugin|template|boilerplate|open source|github)\b/.test(
        text,
      )
    ) {
      score += 22;
      reasons.push("immediate-tools");
    }

    if (
      /\b(price cut|cheaper api|lower api pricing|token price|reduced pricing)\b/.test(
        text,
      )
    ) {
      score += 26;
      reasons.push("api-cheaper");
    }

    if (
      /\b(saas|micro-saas|workflow automation|vertical ai|agentic workflow|self-serve)\b/.test(
        text,
      )
    ) {
      score += 18;
      reasons.push("trending-saas-opportunity");
    }

    if (/\b(enterprise|board|analyst|governance|regulation)\b/.test(text)) {
      score -= 18;
      reasons.push("enterprise-deprioritized");
    }

    if (score < 6) continue;

    row.soloPriorityScore = Number(score.toFixed(2));
    row.soloPriorityReasons = reasons;
    out.push(row);
  }

  out.sort(function (a, b) {
    if (b.soloPriorityScore !== a.soloPriorityScore) {
      return b.soloPriorityScore - a.soloPriorityScore;
    }
    var ad = parseDateSafe_(a.publishedAt);
    var bd = parseDateSafe_(b.publishedAt);
    return (bd ? bd.getTime() : 0) - (ad ? ad.getTime() : 0);
  });

  return out.slice(0, maxItems);
}

function isSoloBuilderNoise_(text) {
  var t = String(text || "").toLowerCase();
  var skip = (CONFIG.soloBuilderDigest || {}).skipPatterns || [];

  for (var i = 0; i < skip.length; i++) {
    if (t.indexOf(String(skip[i]).toLowerCase()) !== -1) return true;
  }

  // Hard filters for politics and celebrity noise.
  if (
    /\b(election|minister|president|senate|parliament|geopolitical|war|campaign)\b/.test(
      t,
    )
  ) {
    return true;
  }
  if (
    /\b(celebrity|actor|actress|singer|influencer|gossip|red carpet|paparazzi)\b/.test(
      t,
    )
  ) {
    return true;
  }

  return false;
}

function callGroqEvening_(rawItems, options) {
  var opts = options || {};
  var runId = opts.runId || Utilities.getUuid();
  var items = normalizeRawItemsForGroq_(rawItems);

  if (items.length === 0) {
    throw new Error("callGroqEvening_: no items to summarize.");
  }

  var groq = getGroqConfig_();
  var oneRetryCfg = {
    maxAttempts: 2,
    baseDelayMs: 1200,
    maxDelayMs: 2500,
  };

  function estimatePayloadBytes_(text) {
    return Utilities.newBlob(String(text || "")).getBytes().length;
  }

  var modelCandidatesRaw = [
    groq.groqModel,
    "llama-3.3-70b-versatile",
    "llama-3.1-8b-instant",
  ];
  var modelCandidates = [];
  var seenModels = {};
  for (var m0 = 0; m0 < modelCandidatesRaw.length; m0++) {
    var mc = cleanText_(String(modelCandidatesRaw[m0] || ""));
    if (!mc || seenModels[mc]) continue;
    seenModels[mc] = true;
    modelCandidates.push(mc);
  }

  var candidateSizes = [30, 22, 16, 12, 8, 6, 4];
  var maxPromptChars = Number(opts.maxPromptChars || 30000);
  var maxPayloadBytes = Number(opts.maxPayloadBytes || 85000);
  var lastFailure = "";

  for (var m = 0; m < modelCandidates.length; m++) {
    var model = modelCandidates[m];
    var fallbackModel = false;

    for (var i = 0; i < candidateSizes.length; i++) {
      var subset = items.slice(0, Math.min(candidateSizes[i], items.length));
      var prompt = buildEveningDigestPrompt_(subset);

      while (prompt.length > maxPromptChars && subset.length > 4) {
        subset = subset.slice(0, subset.length - 2);
        prompt = buildEveningDigestPrompt_(subset);
      }

      var payload = {
        model: model,
        temperature: 0.2,
        max_tokens: /8b/i.test(model) ? 700 : 900,
        messages: [
          {
            role: "system",
            content:
              "You are a sharp evening market intelligence writer for solo AI product builders.",
          },
          {
            role: "user",
            content: prompt,
          },
        ],
      };

      var payloadText = JSON.stringify(payload);
      while (
        estimatePayloadBytes_(payloadText) > maxPayloadBytes &&
        subset.length > 4
      ) {
        subset = subset.slice(0, subset.length - 1);
        prompt = buildEveningDigestPrompt_(subset);
        payload.messages[1].content = prompt;
        payloadText = JSON.stringify(payload);
      }

      if (estimatePayloadBytes_(payloadText) > maxPayloadBytes) {
        lastFailure =
          "precheck payload too large, model=" +
          model +
          ", items=" +
          subset.length;
        if (i < candidateSizes.length - 1) {
          continue;
        }
        if (m < modelCandidates.length - 1) {
          fallbackModel = true;
          break;
        }
        return ensureEveningSections_(
          [
            "1. Biggest update since morning",
            "- No reliable summarization output due strict payload safety limit.",
            "",
            "2. Sudden launches",
            "- Use next run; payload was auto-trimmed to prevent 413.",
            "",
            "3. Opportunities discovered today",
            "- Keep shipping from existing high-signal backlog.",
            "",
            "4. One thing to watch tomorrow",
            "- Monitor model/API limits and rerun with narrower input.",
          ].join("\n"),
        );
      }

      logInfo(
        runId,
        "callGroqEvening_: trying model=" +
          model +
          " with " +
          subset.length +
          " items.",
      );

      var response = fetchWithRetry_(
        "https://api.groq.com/openai/v1/chat/completions",
        {
          method: "post",
          contentType: "application/json",
          muteHttpExceptions: true,
          headers: {
            Authorization: "Bearer " + groq.groqApiKey,
          },
          payload: payloadText,
        },
        oneRetryCfg,
        runId,
      );

      var status = response.getResponseCode();
      var content = response.getContentText();

      if (status >= 200 && status < 300) {
        var parsed = JSON.parse(content);
        var output = cleanTextWithNewLines_(
          ((((parsed || {}).choices || [])[0] || {}).message || {}).content ||
            "",
        );
        if (!output) throw new Error("callGroqEvening_: empty model output.");
        return ensureEveningSections_(output);
      }

      var lowerBody = String(content || "").toLowerCase();
      var isTooLarge =
        status === 413 ||
        lowerBody.indexOf("context") !== -1 ||
        lowerBody.indexOf("too large") !== -1 ||
        lowerBody.indexOf("token") !== -1;
      var isQuotaLike =
        status === 429 ||
        lowerBody.indexOf("quota") !== -1 ||
        lowerBody.indexOf("rate limit") !== -1 ||
        lowerBody.indexOf("insufficient") !== -1 ||
        lowerBody.indexOf("credit") !== -1 ||
        lowerBody.indexOf("capacity") !== -1 ||
        lowerBody.indexOf("exceeded") !== -1;
      var isModelUnsupported =
        (status === 400 || status === 404) &&
        lowerBody.indexOf("model") !== -1 &&
        (lowerBody.indexOf("not found") !== -1 ||
          lowerBody.indexOf("unsupported") !== -1 ||
          lowerBody.indexOf("does not exist") !== -1 ||
          lowerBody.indexOf("invalid") !== -1);

      lastFailure =
        "Status=" +
        status +
        ", model=" +
        model +
        ", items=" +
        subset.length +
        ", body=" +
        truncate_(content, 500);

      if (isTooLarge && i < candidateSizes.length - 1) {
        logError(
          runId,
          "callGroqEvening_: payload too large; reducing input and retrying. " +
            lastFailure,
        );
        continue;
      }

      if (
        (isTooLarge || isQuotaLike || isModelUnsupported || status >= 500) &&
        m < modelCandidates.length - 1
      ) {
        fallbackModel = true;
        break;
      }

      throw new Error(
        "callGroqEvening_: API failed after retry. " + lastFailure,
      );
    }

    if (fallbackModel) continue;
  }

  throw new Error(
    "callGroqEvening_: failed after all payload-safe fallback attempts. " +
      lastFailure,
  );
}

function buildEveningDigestPrompt_(items) {
  var lines = [];
  for (var i = 0; i < items.length; i++) {
    lines.push(
      [
        "[" + (i + 1) + "]",
        "Title: " + safeOneLine_(items[i].title),
        "Source: " + safeOneLine_(items[i].source),
        "Published: " + formatDateInTz_(items[i].publishedAt, CONFIG.timezone),
        "Summary: " + safeOneLine_(truncate_(items[i].summary, 220)),
      ].join(" | "),
    );
  }

  return [
    "Write an evening intelligence update for a solo AI product developer.",
    "Tone: sharp, modern, founder-focused, minimal.",
    "Length: under 4 minutes.",
    "Exclude enterprise boring news, politics, and celebrity noise.",
    "",
    "Use exactly these sections:",
    "1. Biggest update since morning",
    "2. Sudden launches",
    "3. Opportunities discovered today",
    "4. One thing to watch tomorrow",
    "",
    "Write short bullets with practical shipping value.",
    "",
    "Items:",
    lines.join("\n"),
  ].join("\n");
}

function ensureEveningSections_(text) {
  var normalized = cleanTextWithNewLines_(text || "");
  var required = [
    "1. Biggest update since morning",
    "2. Sudden launches",
    "3. Opportunities discovered today",
    "4. One thing to watch tomorrow",
  ];

  var lower = normalized.toLowerCase();
  for (var i = 0; i < required.length; i++) {
    if (lower.indexOf(required[i].toLowerCase()) === -1) {
      return [
        required[0] + "\n- No clear change detected.",
        required[1] + "\n- No sudden launch with clear builder impact.",
        required[2] + "\n- No new opportunity with immediate build path.",
        required[3] + "\n- Watch API pricing moves from major model providers.",
      ].join("\n\n");
    }
  }

  return normalized;
}

/**
 * Generate a 4-minute founder-focused digest from raw news items using Groq.
 *
 * Input: Array of items (title/link/source/publishedAt/summary)
 * Output: Readable text digest with 7 required sections.
 */
function callGroq(rawItems, options) {
  var opts = options || {};
  var runId = opts.runId || Utilities.getUuid();
  var items = normalizeRawItemsForGroq_(rawItems);

  if (items.length === 0) {
    throw new Error("callGroq: no input items for summarization.");
  }

  var groq = getGroqConfig_();

  // Quality-first model chain with reliability fallback.
  // GPT-OSS 120B is attempted first if available on the account/region.
  var modelCandidatesRaw = [
    "openai/gpt-oss-120b",
    "gpt-oss-120b",
    groq.groqModel,
    "llama-3.3-70b-versatile",
    "llama-3.1-70b-versatile",
    "llama-3.1-8b-instant",
  ];

  var modelCandidates = [];
  var seenModels = {};
  for (var m0 = 0; m0 < modelCandidatesRaw.length; m0++) {
    var mc = cleanText_(String(modelCandidatesRaw[m0] || ""));
    if (!mc) continue;
    if (seenModels[mc]) continue;
    seenModels[mc] = true;
    modelCandidates.push(mc);
  }

  var oneRetryCfg = {
    maxAttempts: 2,
    baseDelayMs: 1200,
    maxDelayMs: 2500,
  };

  function estimatePayloadBytes_(text) {
    return Utilities.newBlob(String(text || "")).getBytes().length;
  }

  // Step down prompt size to fit context/quota safely.
  var candidateSizes = [48, 36, 28, 20, 14, 10, 8, 6, 5, 4];
  var maxPromptChars = Number(opts.maxPromptChars || 52000);
  var maxPayloadBytes = Number(opts.maxPayloadBytes || 110000);
  var lastFailure = "";

  for (var m = 0; m < modelCandidates.length; m++) {
    var selectedModel = modelCandidates[m];
    var fallbackToNextModel = false;

    for (var i = 0; i < candidateSizes.length; i++) {
      var subset = items.slice(0, Math.min(candidateSizes[i], items.length));
      var prompt = buildFounderDigestPrompt_(subset);

      // Pre-trim prompt size before API call for quota/context safety.
      while (prompt.length > maxPromptChars && subset.length > 8) {
        subset = subset.slice(0, subset.length - 4);
        prompt = buildFounderDigestPrompt_(subset);
      }

      var outputMaxTokens = /8b/i.test(selectedModel) ? 750 : 950;
      var payload = {
        model: selectedModel,
        temperature: 0.2,
        max_tokens: outputMaxTokens,
        messages: [
          {
            role: "system",
            content:
              "You are an operator-level AI market analyst for founders. Be sharp, practical, and concise. No fluff.",
          },
          {
            role: "user",
            content: prompt,
          },
        ],
      };

      var payloadText = JSON.stringify(payload);
      while (
        estimatePayloadBytes_(payloadText) > maxPayloadBytes &&
        subset.length > 4
      ) {
        subset = subset.slice(0, subset.length - 1);
        prompt = buildFounderDigestPrompt_(subset);
        payload.messages[1].content = prompt;
        payloadText = JSON.stringify(payload);
      }

      if (estimatePayloadBytes_(payloadText) > maxPayloadBytes) {
        lastFailure =
          "precheck payload too large, model=" +
          selectedModel +
          ", items=" +
          subset.length;
        if (i < candidateSizes.length - 1) {
          continue;
        }
        if (m < modelCandidates.length - 1) {
          fallbackToNextModel = true;
          break;
        }
        return buildFallbackFounderDigest_(
          items.slice(0, Math.min(20, items.length)),
          "Groq payload guard fallback used due strict context/quota limits.",
        );
      }

      logInfo(
        runId,
        "callGroq: trying model=" +
          selectedModel +
          " with " +
          subset.length +
          " items (size step " +
          (i + 1) +
          "/" +
          candidateSizes.length +
          ", model step " +
          (m + 1) +
          "/" +
          modelCandidates.length +
          ").",
      );

      var response = fetchWithRetry_(
        "https://api.groq.com/openai/v1/chat/completions",
        {
          method: "post",
          contentType: "application/json",
          muteHttpExceptions: true,
          headers: {
            Authorization: "Bearer " + groq.groqApiKey,
          },
          payload: payloadText,
        },
        oneRetryCfg,
        runId,
      );

      var status = response.getResponseCode();
      var content = response.getContentText();

      if (status >= 200 && status < 300) {
        var parsed;
        try {
          parsed = JSON.parse(content);
        } catch (errParse) {
          throw new Error(
            "callGroq: invalid API response JSON. Body: " +
              truncate_(content, 800),
          );
        }

        var digestText =
          (((parsed || {}).choices || [])[0] || {}).message || {};
        var text = cleanTextWithNewLines_(digestText.content || "");
        if (!text) {
          throw new Error("callGroq: empty digest content.");
        }

        return ensureDigestSections_(text);
      }

      var lowerBody = String(content || "").toLowerCase();
      var isTooLarge =
        status === 413 ||
        lowerBody.indexOf("context") !== -1 ||
        lowerBody.indexOf("too large") !== -1 ||
        lowerBody.indexOf("token") !== -1;
      var isQuotaLike =
        status === 429 ||
        lowerBody.indexOf("quota") !== -1 ||
        lowerBody.indexOf("rate limit") !== -1 ||
        lowerBody.indexOf("insufficient") !== -1 ||
        lowerBody.indexOf("credit") !== -1 ||
        lowerBody.indexOf("capacity") !== -1 ||
        lowerBody.indexOf("exceeded") !== -1;
      var isModelUnsupported =
        (status === 400 || status === 404) &&
        lowerBody.indexOf("model") !== -1 &&
        (lowerBody.indexOf("not found") !== -1 ||
          lowerBody.indexOf("unsupported") !== -1 ||
          lowerBody.indexOf("does not exist") !== -1 ||
          lowerBody.indexOf("invalid") !== -1);

      lastFailure =
        "Status=" +
        status +
        ", model=" +
        selectedModel +
        ", items=" +
        subset.length +
        ", body=" +
        truncate_(content, 500);

      if (isTooLarge && i < candidateSizes.length - 1) {
        logError(
          runId,
          "callGroq: payload too large; reducing prompt size and retrying. " +
            lastFailure,
        );
        continue;
      }

      if (isTooLarge && i === candidateSizes.length - 1) {
        return buildFallbackFounderDigest_(
          items.slice(0, Math.min(20, items.length)),
          "Groq returned 413/context overflow; local fallback used.",
        );
      }

      if (
        (isQuotaLike || isModelUnsupported || status >= 500) &&
        m < modelCandidates.length - 1
      ) {
        logError(
          runId,
          "callGroq: switching to fallback model for reliability. " +
            lastFailure,
        );
        fallbackToNextModel = true;
        break;
      }

      throw new Error(
        "callGroq: API failed after retry policy. " + lastFailure,
      );
    }

    if (fallbackToNextModel) {
      continue;
    }
  }

  throw new Error(
    "callGroq: failed after all model and size fallback attempts. " +
      lastFailure,
  );
}

function getGroqConfig_() {
  var props = PropertiesService.getScriptProperties();
  var groqApiKey = cleanText_(props.getProperty("GROQ_API_KEY") || "");
  var groqModel =
    cleanText_(props.getProperty("GROQ_MODEL") || "") ||
    "llama-3.3-70b-versatile";

  if (!groqApiKey) {
    throw new Error(
      "Missing Script Property GROQ_API_KEY. Set it in Project Settings > Script Properties.",
    );
  }

  return {
    groqApiKey: groqApiKey,
    groqModel: groqModel,
  };
}

function normalizeRawItemsForGroq_(rawItems) {
  if (Object.prototype.toString.call(rawItems) !== "[object Array]") {
    return [];
  }

  var out = [];
  for (var i = 0; i < rawItems.length; i++) {
    var item = rawItems[i] || {};
    var published = parseDateSafe_(item.publishedAt);

    out.push({
      title: cleanText_(item.title || "Untitled"),
      link: normalizeUrl_(item.link || ""),
      source: cleanText_(item.source || item.feedUrl || "Unknown"),
      publishedAt: published ? published : new Date(0),
      summary: cleanText_(stripHtml_(item.summary || item.description || "")),
    });
  }

  var deduped = dedupeArticles_(out);
  deduped.sort(function (a, b) {
    return b.publishedAt.getTime() - a.publishedAt.getTime();
  });

  // Keep prompt compact and cost-efficient.
  return deduped.slice(0, 100);
}

function buildFounderDigestPrompt_(items) {
  var lines = [];
  for (var i = 0; i < items.length; i++) {
    lines.push(
      [
        "[" + (i + 1) + "]",
        "Title: " + safeOneLine_(items[i].title),
        "Source: " + safeOneLine_(items[i].source),
        "Published: " + formatDateInTz_(items[i].publishedAt, CONFIG.timezone),
        "URL: " + safeOneLine_(items[i].link),
        "Summary: " + safeOneLine_(truncate_(items[i].summary, 260)),
      ].join(" | "),
    );
  }

  return [
    "Prepare a premium morning intelligence report for a solo AI product developer.",
    "Tone: sharp, modern, founder-focused, minimal.",
    "Length: readable in ~4 minutes (about 450-650 words).",
    "Use only the provided items. Do not invent facts.",
    "Prioritize what helps shipping fast: immediate-use tools, cheaper APIs, and trending SaaS opportunities.",
    "Exclude enterprise-boring updates, politics, and celebrity noise.",
    "Avoid repeated points and low-signal noise. Prioritize signal over coverage.",
    "",
    "Required format (exact section headers):",
    "1. Major launches",
    "2. What changed commercially",
    "3. Opportunities to build products",
    "4. Hiring signals",
    "5. Ignore noise",
    "6. One actionable move today",
    "",
    "Writing rules:",
    "- Use concise bullets, 1-2 lines each.",
    "- Do not use markdown tables or pipe-separated rows.",
    "- Do not output rows using the | character.",
    "- Do not use bold/italic markdown markers in content.",
    "- Mention company/product names and practical implications.",
    "- Prefer practical implementation details over market hype.",
    "- Section 2 should explain pricing/distribution/GTM shifts.",
    "- Section 3 should list build opportunities with who will pay.",
    "- Section 6 must be exactly one concrete move for today.",
    "",
    "News items:",
    lines.join("\n"),
  ].join("\n");
}

function ensureDigestSections_(text) {
  var normalized = String(text || "")
    .replace(/\r/g, "")
    .trim();
  var required = [
    "1. Major launches",
    "2. What changed commercially",
    "3. Opportunities to build products",
    "4. Hiring signals",
    "5. Ignore noise",
    "6. One actionable move today",
  ];

  var missing = [];
  var lower = normalized.toLowerCase();
  for (var i = 0; i < required.length; i++) {
    if (lower.indexOf(required[i].toLowerCase()) === -1) {
      missing.push(required[i]);
    }
  }

  if (missing.length === 0) {
    return normalized;
  }

  // If headers drift but content exists, rebuild canonical sections instead of
  // returning a full placeholder skeleton.
  var parsed = parseDigestSections_(normalized);

  function asBullets_(items, maxItems, fallbackText) {
    var out = [];
    var list =
      Object.prototype.toString.call(items) === "[object Array]" ? items : [];
    var cap = Math.max(1, Number(maxItems || 1));

    for (var x = 0; x < list.length && x < cap; x++) {
      var v = cleanText_(String(list[x] || ""));
      if (!v) continue;
      out.push("- " + v);
    }

    if (out.length === 0) {
      out.push("- " + fallbackText);
    }

    return out.join("\n");
  }

  var extractedCount =
    parsed.majorLaunches.length +
    parsed.commercialChanges.length +
    parsed.buildOpportunities.length +
    parsed.hiringSignals.length +
    parsed.ignoreNoise.length +
    parsed.actionableMove.length;

  if (extractedCount > 0) {
    var actionItems = parsed.actionableMove.slice(0);
    if (actionItems.length === 0) {
      if (parsed.buildOpportunities.length > 0) {
        actionItems.push(parsed.buildOpportunities[0]);
      } else if (parsed.commercialChanges.length > 0) {
        actionItems.push(parsed.commercialChanges[0]);
      } else if (parsed.majorLaunches.length > 0) {
        actionItems.push(parsed.majorLaunches[0]);
      }
    }

    return [
      "1. Major launches",
      asBullets_(
        parsed.majorLaunches,
        3,
        "No high-confidence update available",
      ),
      "",
      "2. What changed commercially",
      asBullets_(
        parsed.commercialChanges,
        3,
        "No high-confidence update available",
      ),
      "",
      "3. Opportunities to build products",
      asBullets_(
        parsed.buildOpportunities,
        4,
        "No high-confidence update available",
      ),
      "",
      "4. Hiring signals",
      asBullets_(
        parsed.hiringSignals,
        3,
        "No high-confidence update available",
      ),
      "",
      "5. Ignore noise",
      asBullets_(parsed.ignoreNoise, 3, "No high-confidence update available"),
      "",
      "6. One actionable move today",
      asBullets_(actionItems, 1, "No high-confidence update available"),
    ].join("\n");
  }

  var fallbackHeader = "Daily Digest for AI Founder\n\n";
  var skeleton = [];
  for (var j = 0; j < required.length; j++) {
    skeleton.push(required[j] + "\n- No high-confidence update available");
  }

  return (
    fallbackHeader +
    skeleton.join("\n\n") +
    "\n\nRaw model output:\n" +
    normalized
  );
}

function buildFallbackFounderDigest_(items, reason) {
  var sections = {
    launches: [],
    tools: [],
    hiring: [],
    layoffs: [],
    funding: [],
    opportunities: [],
    noise: [],
  };

  for (var i = 0; i < items.length; i++) {
    var item = items[i];
    var text = (item.title + " " + item.summary).toLowerCase();
    var bullet =
      "- " +
      item.title +
      " (" +
      item.source +
      ")" +
      (item.link ? " - " + item.link : "");

    if (/launch|released|debut|announc/.test(text)) {
      pushIfRoom_(sections.launches, bullet, 5);
    } else if (/api|sdk|tool|model|agent|platform/.test(text)) {
      pushIfRoom_(sections.tools, bullet, 5);
    } else if (
      /hiring|jobs|recruit|team expansion|prompt engineer/.test(text)
    ) {
      pushIfRoom_(sections.hiring, bullet, 5);
    } else if (/layoff|job cut|downsizing|pivot|restructur/.test(text)) {
      pushIfRoom_(sections.layoffs, bullet, 5);
    } else if (/funding|raised|series [a-z]|valuation|invest/.test(text)) {
      pushIfRoom_(sections.funding, bullet, 5);
    } else if (
      /builder|developer|open source|workflow|integration/.test(text)
    ) {
      pushIfRoom_(sections.opportunities, bullet, 5);
    } else {
      pushIfRoom_(sections.noise, bullet, 5);
    }
  }

  if (sections.opportunities.length === 0) {
    sections.opportunities.push(
      "- No direct opportunity stood out. Track repeated mentions of unmet workflows and pricing pressure.",
    );
  }

  var prefix =
    "Daily Digest for AI Product Founder\n" +
    "Note: " +
    (reason || "Temporary summarizer issue") +
    ". Generated from local fallback logic.\n\n";

  return (
    prefix +
    "1. Major launches\n" +
    sectionOrDefault_(sections.launches) +
    "\n\n2. Tools/APIs\n" +
    sectionOrDefault_(sections.tools) +
    "\n\n3. Hiring signals\n" +
    sectionOrDefault_(sections.hiring) +
    "\n\n4. Layoffs/pivots\n" +
    sectionOrDefault_(sections.layoffs) +
    "\n\n5. Funding\n" +
    sectionOrDefault_(sections.funding) +
    "\n\n6. Opportunities\n" +
    sectionOrDefault_(sections.opportunities) +
    "\n\n7. Ignore noise\n" +
    sectionOrDefault_(sections.noise)
  );
}

function pushIfRoom_(arr, value, max) {
  if (arr.length < max) arr.push(value);
}

function sectionOrDefault_(arr) {
  if (!arr || arr.length === 0) return "- No high-confidence update";
  return arr.join("\n");
}

function cleanTextWithNewLines_(value) {
  return String(value || "")
    .replace(/\r/g, "")
    .replace(/[ \t]+/g, " ")
    .replace(/\n{3,}/g, "\n\n")
    .trim();
}

function buildPremiumTelegramDigest_(rawDigest, nowDate, analyzedCount) {
  var sections = parseDigestSections_(rawDigest);
  var dateLabel = Utilities.formatDate(
    nowDate || new Date(),
    CONFIG.timezone,
    "dd MMM yyyy",
  );

  var lines = [];
  lines.push("*Morning Intelligence // Solo AI Builder*");
  lines.push(
    "*Date:* " +
      mdv2EscapeText_(dateLabel) +
      "  \\|  *Read time:* < 4 min  \\|  *Items:* " +
      mdv2EscapeText_(String(analyzedCount || 0)),
  );
  lines.push("_Minimal signal only\. Built for fast shipping\._");
  lines.push("");

  lines.push(
    renderPremiumSection_("1. Major launches", sections.majorLaunches, 2),
  );
  lines.push("");
  lines.push(
    renderPremiumSection_(
      "2. What changed commercially",
      sections.commercialChanges,
      2,
    ),
  );
  lines.push("");
  lines.push(
    renderPremiumSection_(
      "3. Opportunities to build products",
      sections.buildOpportunities,
      3,
    ),
  );
  lines.push("");
  lines.push(
    renderPremiumSection_("4. Hiring signals", sections.hiringSignals, 2),
  );
  lines.push("");
  lines.push(renderPremiumSection_("5. Ignore noise", sections.ignoreNoise, 2));
  lines.push("");
  lines.push(
    renderPremiumSection_(
      "6. One actionable move today",
      sections.actionableMove,
      1,
    ),
  );

  return lines.join("\n");
}

function buildPremiumEveningDigest_(
  rawDigest,
  nowDate,
  analyzedCount,
  sinceMorning,
) {
  var sections = parseEveningDigestSections_(rawDigest);
  var dateLabel = Utilities.formatDate(
    nowDate || new Date(),
    CONFIG.timezone,
    "dd MMM yyyy",
  );
  var sinceLabel = Utilities.formatDate(
    sinceMorning || getTodayMorningAnchorIst_(),
    CONFIG.timezone,
    "HH:mm z",
  );

  var lines = [];
  lines.push("*Evening Flash Intelligence*");
  lines.push(
    "*Date:* " +
      mdv2EscapeText_(dateLabel) +
      "  \\|  *Window:* since " +
      mdv2EscapeText_(sinceLabel) +
      "  \\|  *Items:* " +
      mdv2EscapeText_(String(analyzedCount || 0)),
  );
  lines.push("_Founder lens\. Only market-moving updates\._");
  lines.push("");
  lines.push(
    renderPremiumSection_(
      "1. Biggest update since morning",
      sections.biggestUpdate,
      1,
    ),
  );
  lines.push("");
  lines.push(
    renderPremiumSection_("2. Sudden launches", sections.suddenLaunches, 2),
  );
  lines.push("");
  lines.push(
    renderPremiumSection_(
      "3. Opportunities discovered today",
      sections.opportunitiesToday,
      3,
    ),
  );
  lines.push("");
  lines.push(
    renderPremiumSection_(
      "4. One thing to watch tomorrow",
      sections.watchTomorrow,
      1,
    ),
  );

  return lines.join("\n");
}

function parseEveningDigestSections_(rawDigest) {
  var text = cleanTextWithNewLines_(rawDigest || "");
  var lines = text.split("\n");

  var sections = {
    biggestUpdate: [],
    suddenLaunches: [],
    opportunitiesToday: [],
    watchTomorrow: [],
  };

  var current = "";
  for (var i = 0; i < lines.length; i++) {
    var raw = cleanText_(lines[i] || "");
    if (!raw) continue;

    var lower = raw.toLowerCase();
    if (/^1[\.)]?\s*biggest update since morning/.test(lower)) {
      current = "biggestUpdate";
      continue;
    }
    if (/^2[\.)]?\s*sudden launches/.test(lower)) {
      current = "suddenLaunches";
      continue;
    }
    if (/^3[\.)]?\s*opportunities discovered today/.test(lower)) {
      current = "opportunitiesToday";
      continue;
    }
    if (/^4[\.)]?\s*one thing to watch tomorrow/.test(lower)) {
      current = "watchTomorrow";
      continue;
    }

    if (!current) continue;
    var bullet = raw.replace(/^[-*•]\s*/, "").replace(/^\d+[\.)]\s*/, "");
    if (!bullet) continue;
    sections[current].push(truncate_(bullet, 150));
  }

  return sections;
}

function buildEveningNoUpdateMessage_(nowDate, sinceMorning) {
  var dateLabel = Utilities.formatDate(
    nowDate || new Date(),
    CONFIG.timezone,
    "dd MMM yyyy",
  );
  var sinceLabel = Utilities.formatDate(
    sinceMorning || getTodayMorningAnchorIst_(),
    CONFIG.timezone,
    "HH:mm z",
  );

  return [
    "*Evening Flash Intelligence*",
    "*Date:* " +
      mdv2EscapeText_(dateLabel) +
      "  \\|  *Window:* since " +
      mdv2EscapeText_(sinceLabel),
    "",
    "\\- No major market-moving update since morning\\.",
    "\\- No sudden launch with immediate shipping value\\.",
    "\\- Keep focus: ship one user-facing improvement tonight\\.",
  ].join("\n");
}

function parseDigestSections_(rawDigest) {
  var text = cleanTextWithNewLines_(rawDigest || "");
  var lines = text.split("\n");

  var sections = {
    majorLaunches: [],
    commercialChanges: [],
    buildOpportunities: [],
    hiringSignals: [],
    ignoreNoise: [],
    actionableMove: [],
  };

  var currentKey = "";
  for (var i = 0; i < lines.length; i++) {
    var raw = cleanText_(lines[i] || "");
    if (!raw) continue;

    var lower = raw.toLowerCase();
    var heading = lower
      .replace(/^\s*[#*_`~>\-\s]+/, "")
      .replace(/[\s#*_`~]+$/, "")
      .replace(/^\d+[\.)]\s*/, "")
      .trim();

    if (
      /^major launches?\b/.test(heading) ||
      /^major updates?\b/.test(heading)
    ) {
      currentKey = "majorLaunches";
      continue;
    }
    if (
      /^(what changed commercially|commercial|commercial changes|tools|ai tools|tools\/apis|tools\/api)\b/.test(
        heading,
      )
    ) {
      currentKey = "commercialChanges";
      continue;
    }
    if (
      /^(opportunities to build products|opportunities discovered today|opportunities|build opportunities)\b/.test(
        heading,
      )
    ) {
      currentKey = "buildOpportunities";
      continue;
    }
    if (/^hiring signals?\b/.test(heading) || /^hiring\b/.test(heading)) {
      currentKey = "hiringSignals";
      continue;
    }
    if (/^ignore noise\b/.test(heading) || /^noise\b/.test(heading)) {
      currentKey = "ignoreNoise";
      continue;
    }
    if (
      /^one actionable move today\b/.test(heading) ||
      /^actionable move\b/.test(heading) ||
      /^today.?s actionable move\b/.test(heading)
    ) {
      currentKey = "actionableMove";
      continue;
    }

    if (!currentKey) continue;

    var bullet = raw.replace(/^[-*•]\s*/, "").replace(/^\d+[\.)]\s*/, "");
    if (!bullet) continue;

    // Ignore markdown table separator rows and normalize table cells to one line.
    if (/^\|[-:\s|]+\|?$/.test(bullet)) continue;
    if (bullet.indexOf("|") !== -1) {
      var row = bullet.replace(/^\|/, "").replace(/\|$/, "");
      var parts = row.split("|");
      var cells = [];
      for (var c = 0; c < parts.length; c++) {
        var cell = cleanText_(parts[c] || "");
        if (cell) cells.push(cell);
      }

      // Single-cell table fragments are usually broken/truncated rows.
      if (cells.length <= 1) continue;

      if (cells.length >= 2) {
        var joinedCells = cells.join(" ");
        if (/who will pay|build idea|quick\-?win|why now/i.test(joinedCells)) {
          continue;
        }
        bullet = cells.join(" - ");
      }
    }

    bullet = normalizeDigestBulletText_(bullet);
    if (!isUsableDigestBullet_(bullet)) continue;

    if (/^no significant updates?$/i.test(bullet)) continue;
    if (/^no high\-?confidence update available$/i.test(bullet)) continue;
    if (/^no clear change detected$/i.test(bullet)) continue;
    if (/^no reliable summarization output/i.test(bullet)) continue;
    sections[currentKey].push(truncate_(bullet, 140));
  }

  return sections;
}

function normalizeDigestBulletText_(text) {
  return String(text || "")
    .replace(/\\([_\*\[\]\(\)~`>#+\-=|{}\.!\\])/g, "$1")
    .replace(/\*\*([^*\n]+)\*\*/g, "$1")
    .replace(/\*([^*\n]+)\*/g, "$1")
    .replace(/_([^_\n]+)_/g, "$1")
    .replace(/`([^`\n]+)`/g, "$1")
    .replace(/\\+/g, "")
    .replace(/\s+/g, " ")
    .replace(/^[-:|\s]+/, "")
    .replace(/[-:|\s]+$/, "")
    .trim();
}

function isUsableDigestBullet_(text) {
  var t = cleanText_(String(text || ""));
  if (!t) return false;
  if (t.length < 14) return false;
  if (/^[-:|]+$/.test(t)) return false;
  if (/who will pay|build idea|quick\-?win|why now/i.test(t)) return false;
  if (/^no significant updates?$/i.test(t)) return false;
  if (/^no high\-?confidence update available$/i.test(t)) return false;
  if (/^no clear change detected$/i.test(t)) return false;
  if (/^no reliable summarization output/i.test(t)) return false;
  return true;
}

function renderPremiumSection_(title, items, maxItems) {
  var cap = Number(maxItems || 3);
  var list =
    Object.prototype.toString.call(items) === "[object Array]" ? items : [];
  var out = [];

  out.push("*" + mdv2EscapeText_(title) + "*");

  if (list.length === 0) {
    out.push("\\- " + mdv2EscapeText_("No high-confidence update"));
    return out.join("\n");
  }

  for (var i = 0; i < list.length && i < cap; i++) {
    out.push("\\- " + mdv2EscapeText_(cleanText_(String(list[i]))));
  }

  return out.join("\n");
}

function buildWhatMattersToday_(sections) {
  var picks = [];
  if (sections.majorLaunches.length > 0) {
    picks.push("Track launch impact: " + sections.majorLaunches[0]);
  }
  if (sections.toolsApis.length > 0) {
    picks.push("Ship faster with: " + sections.toolsApis[0]);
  }
  if (sections.opportunities.length > 0) {
    picks.push("Builder move: " + sections.opportunities[0]);
  }
  if (sections.hiringSignals.length > 0) {
    picks.push("Talent signal: " + sections.hiringSignals[0]);
  }

  if (picks.length === 0) {
    picks.push(
      "No strong directional signal today. Focus on product velocity and customer discovery.",
    );
  }

  var concise = [];
  for (var i = 0; i < picks.length && i < 4; i++) {
    concise.push(truncate_(cleanText_(picks[i]), 150));
  }
  return concise;
}

function mdv2EscapeText_(text) {
  return String(text || "").replace(/([_\*\[\]\(\)~`>#+\-=|{}\.!\\])/g, "\\$1");
}

function buildDigestViaGroq_(articles, sinceDate, nowDate, secrets, runId) {
  if (!articles || articles.length === 0) {
    return {
      majorLaunches: [],
      aiToolsModelsApis: [],
      hiringSignals: [],
      layoffsPivots: [],
      startupFunding: [],
      opportunitiesForBuilders: [],
      ignoredNoise: [
        "No significant AI/IT updates found in the last 24 hours.",
      ],
    };
  }

  var sourceLines = [];
  for (var i = 0; i < articles.length; i++) {
    var a = articles[i];
    var line = [
      "[" + (i + 1) + "]",
      "Title: " + safeOneLine_(a.title),
      "Source: " + safeOneLine_(a.source),
      "Published: " + formatDateInTz_(a.publishedAt, CONFIG.timezone),
      "URL: " + safeOneLine_(a.link),
      "Summary: " + safeOneLine_(truncate_(a.summary, 400)),
    ].join(" | ");
    sourceLines.push(line);
  }

  var prompt = [
    "You are an industry analyst preparing an actionable daily digest.",
    "Use only the provided article list from the last 24 hours. Do not invent facts.",
    "Reject low-signal noise: generic opinion pieces, repeated coverage, and low-impact announcements.",
    "",
    "Return STRICT JSON only (no markdown, no commentary) with exactly these keys:",
    "{",
    '  "majorLaunches": ["..."],',
    '  "aiToolsModelsApis": ["..."],',
    '  "hiringSignals": ["..."],',
    '  "layoffsPivots": ["..."],',
    '  "startupFunding": ["..."],',
    '  "opportunitiesForBuilders": ["..."],',
    '  "ignoredNoise": ["..."]',
    "}",
    "",
    "Output rules:",
    "- Keep each bullet concise and specific.",
    "- Mention company/product names and concrete impact.",
    "- If a section has no relevant updates, return an empty array.",
    "- Prefer high-confidence items only.",
    "- Ensure no duplicates across sections.",
    "",
    "Time Window:",
    "- Since: " + sinceDate.toISOString(),
    "- Until: " + nowDate.toISOString(),
    "",
    "Articles:",
    sourceLines.join("\n"),
  ].join("\n");

  var body = {
    model: secrets.groqModel,
    temperature: 0.2,
    max_tokens: 1600,
    response_format: { type: "json_object" },
    messages: [
      {
        role: "system",
        content: "You produce strict JSON outputs only.",
      },
      {
        role: "user",
        content: prompt,
      },
    ],
  };

  var response = fetchWithRetry_(
    "https://api.groq.com/openai/v1/chat/completions",
    {
      method: "post",
      contentType: "application/json",
      muteHttpExceptions: true,
      headers: {
        Authorization: "Bearer " + secrets.groqApiKey,
      },
      payload: JSON.stringify(body),
    },
    CONFIG.retry,
    runId,
  );

  var status = response.getResponseCode();
  var content = response.getContentText();

  if (status < 200 || status >= 300) {
    throw new Error(
      "Groq API failed. Status: " +
        status +
        " Body: " +
        truncate_(content, 800),
    );
  }

  var parsed;
  try {
    parsed = JSON.parse(content);
  } catch (err) {
    throw new Error(
      "Failed to parse Groq API response JSON. Body: " +
        truncate_(content, 800),
    );
  }

  var modelText = (((parsed || {}).choices || [])[0] || {}).message || {};
  var modelOutput = modelText.content || "{}";

  var digest;
  try {
    digest = JSON.parse(modelOutput);
  } catch (err2) {
    throw new Error(
      "Groq model output is not valid JSON. Output: " +
        truncate_(modelOutput, 800),
    );
  }

  return normalizeDigestShape_(digest);
}

function normalizeDigestShape_(digest) {
  function arr(v) {
    return Object.prototype.toString.call(v) === "[object Array]" ? v : [];
  }

  return {
    majorLaunches: arr(digest.majorLaunches),
    aiToolsModelsApis: arr(digest.aiToolsModelsApis),
    hiringSignals: arr(digest.hiringSignals),
    layoffsPivots: arr(digest.layoffsPivots),
    startupFunding: arr(digest.startupFunding),
    opportunitiesForBuilders: arr(digest.opportunitiesForBuilders),
    ignoredNoise: arr(digest.ignoredNoise),
  };
}

function formatTelegramDigest_(digest, articles, sinceDate, nowDate) {
  var header = [
    "AI + IT Daily Digest",
    "Window: " +
      formatDateInTz_(sinceDate, CONFIG.timezone) +
      " to " +
      formatDateInTz_(nowDate, CONFIG.timezone),
    "Articles analyzed: " + articles.length,
    "",
  ].join("\n");

  var body = [
    sectionToText_("1) Major launches", digest.majorLaunches),
    sectionToText_("2) AI tools/models/APIs", digest.aiToolsModelsApis),
    sectionToText_("3) Hiring signals", digest.hiringSignals),
    sectionToText_("4) Layoffs / pivots", digest.layoffsPivots),
    sectionToText_("5) Startup funding", digest.startupFunding),
    sectionToText_(
      "6) Opportunities for AI builders",
      digest.opportunitiesForBuilders,
    ),
    sectionToText_("7) Ignore noise", digest.ignoredNoise),
  ].join("\n\n");

  return header + body;
}

function sectionToText_(title, items) {
  var lines = [title];
  if (!items || items.length === 0) {
    lines.push("- No significant updates");
    return lines.join("\n");
  }

  var limit = Math.min(items.length, 12);
  for (var i = 0; i < limit; i++) {
    lines.push("- " + cleanText_(String(items[i])));
  }

  if (items.length > limit) {
    lines.push("- +" + (items.length - limit) + " more");
  }

  return lines.join("\n");
}

function splitMessage_(message, maxLen) {
  if (!message || message.length <= maxLen) {
    return [message || ""];
  }

  var chunks = [];
  var lines = message.split("\n");
  var current = "";

  for (var i = 0; i < lines.length; i++) {
    var line = lines[i];
    var candidate = current ? current + "\n" + line : line;

    if (candidate.length <= maxLen) {
      current = candidate;
      continue;
    }

    if (current) {
      chunks.push(current);
      current = "";
    }

    while (line.length > maxLen) {
      chunks.push(line.substring(0, maxLen));
      line = line.substring(maxLen);
    }

    current = line;
  }

  if (current) chunks.push(current);

  if (chunks.length > 1) {
    for (var j = 0; j < chunks.length; j++) {
      var prefix = "[Part " + (j + 1) + "/" + chunks.length + "]\n";
      chunks[j] = prefix + chunks[j];
    }
  }

  return chunks;
}

/**
 * Send message to Telegram Bot API with Markdown-safe formatting.
 *
 * Requirements covered:
 * - Markdown-safe escaping (MarkdownV2)
 * - Split long messages into chunks
 * - Retry once on failure (per chunk)
 * - Return status logs
 */
function sendTelegram(message, options) {
  var runId = Utilities.getUuid();
  var logs = [];
  var opts = options || {};

  function pushLog(level, text) {
    var line = "[" + level + "][" + runId + "] " + text;
    logs.push(line);
    Logger.log(line);
  }

  function sendPlainChunkWithRetryOnce_(endpoint, chatId, chunk, index, total) {
    var attempts = 0;
    var lastStatus = 0;
    var lastError = "";

    for (var attempt = 1; attempt <= 2; attempt++) {
      attempts = attempt;
      try {
        var payload = {
          chat_id: chatId,
          text: chunk,
          disable_web_page_preview: true,
        };

        var response = UrlFetchApp.fetch(endpoint, {
          method: "post",
          contentType: "application/json",
          muteHttpExceptions: true,
          payload: JSON.stringify(payload),
        });

        lastStatus = response.getResponseCode();
        var body = response.getContentText();
        if (lastStatus >= 200 && lastStatus < 300) {
          return {
            ok: true,
            index: index,
            total: total,
            attempts: attempts,
            status: lastStatus,
          };
        }

        lastError = "HTTP " + lastStatus + " " + truncate_(body, 300);
        if (attempt < 2) {
          Utilities.sleep(1200);
        }
      } catch (err) {
        lastError = String(err);
        if (attempt < 2) {
          Utilities.sleep(1200);
        }
      }
    }

    return {
      ok: false,
      index: index,
      total: total,
      attempts: attempts,
      status: lastStatus,
      error: lastError || "Unknown send error",
    };
  }

  try {
    var props = PropertiesService.getScriptProperties();
    var botToken = cleanText_(props.getProperty("TELEGRAM_BOT_TOKEN") || "");
    var chatId = cleanText_(props.getProperty("TELEGRAM_CHAT_ID") || "");

    if (!botToken || !chatId) {
      throw new Error(
        "Missing TELEGRAM_BOT_TOKEN or TELEGRAM_CHAT_ID in Script Properties.",
      );
    }

    var raw = String(message || "");
    if (!raw) {
      pushLog("INFO", "Empty message received. Nothing to send.");
      return {
        ok: true,
        runId: runId,
        totalChunks: 0,
        sentChunks: 0,
        failedChunks: 0,
        logs: logs,
        chunkResults: [],
      };
    }

    // Use MarkdownV2 when requested by callers; fallback to plain text if needed.
    var useMarkdownV2 = !!opts.isMarkdownV2;
    var outgoingText = raw;
    var maxLen = Number(CONFIG.telegramMaxMessageLength || 3900);
    var chunks = splitTelegramChunks_(outgoingText, maxLen);
    var endpoint = "https://api.telegram.org/bot" + botToken + "/sendMessage";

    pushLog(
      "INFO",
      "Prepared " + chunks.length + " Telegram chunk(s) for send.",
    );

    var chunkResults = [];
    var sent = 0;
    var failed = 0;

    for (var i = 0; i < chunks.length; i++) {
      var sendResult;
      if (useMarkdownV2) {
        sendResult = sendTelegramChunkWithRetryOnce_(
          endpoint,
          chatId,
          chunks[i],
          i + 1,
          chunks.length,
        );

        var errText = String(sendResult.error || "").toLowerCase();
        var markdownParseError =
          !sendResult.ok &&
          sendResult.status === 400 &&
          (errText.indexOf("parse entities") !== -1 ||
            errText.indexOf("can't parse") !== -1 ||
            errText.indexOf("entity") !== -1);

        if (markdownParseError) {
          pushLog(
            "ERROR",
            "Chunk " +
              (i + 1) +
              "/" +
              chunks.length +
              " markdown parse failed. Falling back to plain text.",
          );

          sendResult = sendPlainChunkWithRetryOnce_(
            endpoint,
            chatId,
            telegramMarkdownV2ToPlainText_(chunks[i]),
            i + 1,
            chunks.length,
          );
          sendResult.fallbackPlain = true;
        }
      } else {
        sendResult = sendPlainChunkWithRetryOnce_(
          endpoint,
          chatId,
          chunks[i],
          i + 1,
          chunks.length,
        );
      }

      chunkResults.push(sendResult);
      if (sendResult.ok) {
        sent++;
        var fallbackNote = sendResult.fallbackPlain
          ? " (fallback plain-text mode)"
          : "";
        pushLog(
          "INFO",
          "Chunk " +
            (i + 1) +
            "/" +
            chunks.length +
            " sent in " +
            sendResult.attempts +
            " attempt(s)." +
            fallbackNote,
        );
      } else {
        failed++;
        pushLog(
          "ERROR",
          "Chunk " +
            (i + 1) +
            "/" +
            chunks.length +
            " failed after retry. " +
            "Status: " +
            sendResult.status +
            " Error: " +
            sendResult.error,
        );
      }
    }

    return {
      ok: failed === 0,
      runId: runId,
      totalChunks: chunks.length,
      sentChunks: sent,
      failedChunks: failed,
      logs: logs,
      chunkResults: chunkResults,
    };
  } catch (err) {
    pushLog(
      "ERROR",
      "sendTelegram failed: " + (err && err.stack ? err.stack : err),
    );
    return {
      ok: false,
      runId: runId,
      totalChunks: 0,
      sentChunks: 0,
      failedChunks: 0,
      logs: logs,
      chunkResults: [],
      error: String(err),
    };
  }
}

function telegramMarkdownV2ToPlainText_(text) {
  var plain = String(text || "")
    .replace(/\\([_\*\[\]\(\)~`>#+\-=|{}\.!\\])/g, "$1")
    .replace(/\*\*([^*\n]+)\*\*/g, "$1")
    .replace(/\*([^*\n]+)\*/g, "$1")
    .replace(/_([^_\n]+)_/g, "$1")
    .replace(/`([^`\n]+)`/g, "$1")
    .replace(/\[([^\]]+)\]\(([^)]+)\)/g, "$1")
    .replace(/\n{3,}/g, "\n\n");

  var lines = plain.split("\n");
  var out = [];
  for (var i = 0; i < lines.length; i++) {
    var line = cleanText_(lines[i] || "");
    if (!line) {
      out.push("");
      continue;
    }

    // Drop markdown-table separators from fallback plain text.
    if (/^\|[-:\s|]+\|?$/.test(line)) continue;

    // Normalize bullet table rows when possible.
    if (/^\-\s*\|/.test(line)) {
      var row = line
        .replace(/^\-\s*/, "")
        .replace(/^\|/, "")
        .replace(/\|$/, "");
      var parts = row.split("|");
      var cells = [];
      for (var p = 0; p < parts.length; p++) {
        var cell = normalizeDigestBulletText_(parts[p] || "");
        if (cell) cells.push(cell);
      }

      if (cells.length <= 1) continue;
      line = "- " + cells.join(" - ");
    }

    out.push(line);
  }

  return out
    .join("\n")
    .replace(/\n{3,}/g, "\n\n")
    .trim();
}

function sendTelegramChunkWithRetryOnce_(
  endpoint,
  chatId,
  chunk,
  index,
  total,
) {
  var attempts = 0;
  var lastStatus = 0;
  var lastError = "";

  for (var attempt = 1; attempt <= 2; attempt++) {
    attempts = attempt;
    try {
      var payload = {
        chat_id: chatId,
        text: chunk,
        parse_mode: "MarkdownV2",
        disable_web_page_preview: true,
      };

      var response = UrlFetchApp.fetch(endpoint, {
        method: "post",
        contentType: "application/json",
        muteHttpExceptions: true,
        payload: JSON.stringify(payload),
      });

      lastStatus = response.getResponseCode();
      var body = response.getContentText();
      if (lastStatus >= 200 && lastStatus < 300) {
        return {
          ok: true,
          index: index,
          total: total,
          attempts: attempts,
          status: lastStatus,
        };
      }

      lastError = "HTTP " + lastStatus + " " + truncate_(body, 300);
      if (attempt < 2) {
        Utilities.sleep(1200);
      }
    } catch (err) {
      lastError = String(err);
      if (attempt < 2) {
        Utilities.sleep(1200);
      }
    }
  }

  return {
    ok: false,
    index: index,
    total: total,
    attempts: attempts,
    status: lastStatus,
    error: lastError || "Unknown send error",
  };
}

function splitTelegramChunks_(message, maxLen) {
  if (!message || message.length <= maxLen) {
    return [message || ""];
  }

  var chunks = [];
  var lines = message.split("\n");
  var current = "";

  for (var i = 0; i < lines.length; i++) {
    var line = lines[i];
    var candidate = current ? current + "\n" + line : line;

    if (candidate.length <= maxLen) {
      current = candidate;
      continue;
    }

    if (current) {
      chunks.push(current);
      current = "";
    }

    while (line.length > maxLen) {
      chunks.push(line.substring(0, maxLen));
      line = line.substring(maxLen);
    }

    current = line;
  }

  if (current) chunks.push(current);

  if (chunks.length > 1) {
    for (var j = 0; j < chunks.length; j++) {
      var prefix = "Part " + (j + 1) + " of " + chunks.length + "\n";
      // Reserve prefix room to stay under maxLen.
      var allowed = Math.max(1, maxLen - prefix.length);
      var bodyText =
        chunks[j].length > allowed
          ? chunks[j].substring(0, allowed)
          : chunks[j];
      chunks[j] = prefix + bodyText;
    }
  }

  return chunks;
}

function escapeTelegramMarkdownV2_(text) {
  return String(text || "").replace(/([_\*\[\]\(\)~`>#+\-=|{}\.!\\])/g, "\\$1");
}

function sendTelegramMessage_(
  botToken,
  chatId,
  text,
  runId,
  partNum,
  partTotal,
) {
  var endpoint = "https://api.telegram.org/bot" + botToken + "/sendMessage";
  var payload = {
    chat_id: chatId,
    text: text,
    disable_web_page_preview: true,
  };

  var response = fetchWithRetry_(
    endpoint,
    {
      method: "post",
      contentType: "application/json",
      muteHttpExceptions: true,
      payload: JSON.stringify(payload),
    },
    CONFIG.retry,
    runId,
  );

  var status = response.getResponseCode();
  var body = response.getContentText();

  if (status < 200 || status >= 300) {
    throw new Error(
      "Telegram send failed for part " +
        partNum +
        "/" +
        partTotal +
        ". Status: " +
        status +
        " Body: " +
        truncate_(body, 800),
    );
  }

  logInfo(
    runId,
    "Telegram sent part " + partNum + "/" + partTotal + " successfully.",
  );
}

function fetchWithRetry_(url, options, retryCfg, runId) {
  var lastError;

  for (var attempt = 1; attempt <= retryCfg.maxAttempts; attempt++) {
    try {
      var response = UrlFetchApp.fetch(url, options);
      var code = response.getResponseCode();

      // Retry on transient 5xx or rate limits.
      if (code === 429 || (code >= 500 && code <= 599)) {
        throw new Error("Transient HTTP error " + code);
      }

      return response;
    } catch (err) {
      lastError = err;
      var delay = Math.min(
        retryCfg.baseDelayMs * Math.pow(2, attempt - 1),
        retryCfg.maxDelayMs,
      );
      logError(
        runId,
        "Fetch attempt " +
          attempt +
          " failed for URL: " +
          url +
          " Error: " +
          err +
          " Retrying in " +
          delay +
          "ms",
      );
      if (attempt < retryCfg.maxAttempts) {
        Utilities.sleep(delay);
      }
    }
  }

  throw new Error(
    "All retry attempts failed for URL: " + url + " Last error: " + lastError,
  );
}

function getSecrets_() {
  var props = PropertiesService.getScriptProperties();

  var groqApiKey = props.getProperty("GROQ_API_KEY");
  var groqModel = props.getProperty("GROQ_MODEL") || "llama-3.3-70b-versatile";
  var telegramBotToken = props.getProperty("TELEGRAM_BOT_TOKEN");
  var telegramChatId = props.getProperty("TELEGRAM_CHAT_ID");

  var missing = [];
  if (!groqApiKey) missing.push("GROQ_API_KEY");
  if (!telegramBotToken) missing.push("TELEGRAM_BOT_TOKEN");
  if (!telegramChatId) missing.push("TELEGRAM_CHAT_ID");

  if (missing.length) {
    throw new Error(
      "Missing Script Properties: " +
        missing.join(", ") +
        ". Set them in Project Settings > Script Properties.",
    );
  }

  return {
    groqApiKey: groqApiKey,
    groqModel: groqModel,
    telegramBotToken: telegramBotToken,
    telegramChatId: telegramChatId,
  };
}

function parseDateSafe_(value) {
  if (!value) return null;
  var d = new Date(value);
  if (!isNaN(d.getTime())) return d;
  return null;
}

function getChildByLocalName_(element, localName) {
  var children = element.getChildren();
  for (var i = 0; i < children.length; i++) {
    if (children[i].getName().toLowerCase() === localName.toLowerCase()) {
      return children[i];
    }
  }
  return null;
}

function getChildrenByLocalName_(element, localName) {
  var children = element.getChildren();
  var out = [];
  for (var i = 0; i < children.length; i++) {
    if (children[i].getName().toLowerCase() === localName.toLowerCase()) {
      out.push(children[i]);
    }
  }
  return out;
}

function getChildTextByLocalName_(element, localName) {
  var child = getChildByLocalName_(element, localName);
  return child ? child.getText() : "";
}

function stripHtml_(value) {
  if (!value) return "";
  return value
    .replace(/<script[\s\S]*?<\/script>/gi, " ")
    .replace(/<style[\s\S]*?<\/style>/gi, " ")
    .replace(/<[^>]+>/g, " ")
    .replace(/&nbsp;/gi, " ")
    .replace(/&amp;/gi, "&")
    .replace(/&lt;/gi, "<")
    .replace(/&gt;/gi, ">")
    .replace(/&quot;/gi, '"')
    .replace(/&#39;/gi, "'");
}

function cleanText_(value) {
  return (value || "").replace(/\s+/g, " ").trim();
}

function safeOneLine_(value) {
  return cleanText_(String(value || "")).replace(/\|/g, "/");
}

function normalizeUrl_(url) {
  var out = cleanText_(url || "");
  // Drop common tracking parameters for stronger dedupe.
  out = out.replace(/([?&])(utm_[^=&]+|ref|source|fbclid|gclid)=[^&]*/gi, "$1");
  out = out.replace(/[?&]$/, "");
  return out;
}

function truncate_(text, maxLen) {
  var t = String(text || "");
  if (t.length <= maxLen) return t;
  return t.substring(0, maxLen - 3) + "...";
}

function formatDateInTz_(date, tz) {
  return Utilities.formatDate(date, tz, "yyyy-MM-dd HH:mm:ss z");
}

function logInfo(runId, message) {
  Logger.log("[INFO][" + runId + "] " + message);
}

function logError(runId, message) {
  Logger.log("[ERROR][" + runId + "] " + message);
}
