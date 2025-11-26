// background.js - MV3 service worker

const MAX_PAGES = 200;
const MAX_DURATION_MS = 2 * 60 * 1000; // 2 minutes

// Global state for the current crawl
let isCrawling = false;
let crawlStartTime = 0;
let visitedUrls = new Set();
let collectedEmails = new Set();
let discoveredUrls = new Set(); // all unique URLs discovered during crawl

/**
 * Basic email regex (reasonably strict but not perfect) using global + case-insensitive flags.
 * This should be safe for large pages and typical email formats.
 */
const EMAIL_REGEX =
    /[a-zA-Z0-9._%+-]+@[a-zA-Z0-9.-]+\.[a-zA-Z]{2,}/g;

/**
 * Extracts emails from a string using EMAIL_REGEX.
 */
function extractEmailsFromText(text) {
    const matches = text.match(EMAIL_REGEX);
    if (!matches) return [];
    // Normalize and dedupe at the call site via a Set
    return matches.map((m) => m.trim());
}

/**
 * Broadcast crawl progress to any open popup.
 */
function broadcastProgress({ url, newEmails }) {
    try {
        chrome.runtime.sendMessage({
            type: 'CRAWL_PROGRESS',
            currentUrl: url,
            visitedCount: visitedUrls.size,
            totalDiscovered: discoveredUrls.size,
            newEmails: Array.from(newEmails || []),
            totalEmails: collectedEmails.size
        });
    } catch (_e) {
        // Ignore messaging errors (e.g. popup closed)
    }
}

/**
 * Extract http/https links directly from HTML text using regex.
 * This works in the service worker (no DOMParser/DOM available).
 * Filters out javascript:, mailto:, tel:, and # anchors, but otherwise
 * keeps all HTTP/HTTPS URLs (even if they look like downloads).
 */
function extractLinksFromHtml(html, baseUrl) {
    const urls = [];
    const hrefRegex = /<a\b[^>]*href\s*=\s*("([^"]+)"|'([^']+)'|([^'">\s]+))/gi;
    let match;

    while ((match = hrefRegex.exec(html)) !== null) {
        const raw = match[2] || match[3] || match[4] || '';
        const trimmed = raw.trim();
        if (!trimmed) continue;

        // Ignore unwanted schemes and fragments
        if (
            trimmed.startsWith('javascript:') ||
            trimmed.startsWith('mailto:') ||
            trimmed.startsWith('tel:') ||
            trimmed.startsWith('#')
        ) {
            continue;
        }

        // Resolve relative URLs against base
        let absoluteUrl;
        try {
            absoluteUrl = new URL(trimmed, baseUrl).toString();
        } catch {
            continue;
        }

        // Only accept http/https
        if (!absoluteUrl.startsWith('http://') && !absoluteUrl.startsWith('https://')) {
            continue;
        }

        urls.push(absoluteUrl);
    }

    return urls;
}

/**
 * Fetch and parse a single page.
 */
async function fetchPage(url) {
    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), 15000); // 15s per page safety
    try {
        const res = await fetch(url, {
            redirect: 'follow',
            signal: controller.signal
        });
        if (!res.ok || !res.headers.get('content-type')?.includes('text/html')) {
            return null;
        }
        const text = await res.text();
        // We only return raw HTML text; link parsing is done via regex.
        return { text };
    } catch (e) {
        // Ignore network / CORS errors
        return null;
    } finally {
        clearTimeout(timeout);
    }
}

/**
 * Core crawl loop: BFS using a queue to avoid deep recursion.
 */
async function crawl(startUrl, initialLinks = []) {
    isCrawling = true;
    crawlStartTime = Date.now();
    visitedUrls = new Set();
    collectedEmails = new Set();
    discoveredUrls = new Set();

    const queue = [startUrl];
    discoveredUrls.add(startUrl);

    // Seed queue with links discovered from the live DOM on the start page
    // (these may include JS-rendered <a> tags that don't exist in raw HTML).
    for (const link of initialLinks) {
        if (typeof link === 'string' && link.startsWith('http') && !discoveredUrls.has(link)) {
            discoveredUrls.add(link);
            queue.push(link);
        }
    }

    while (queue.length > 0 && isCrawling) {
        const now = Date.now();
        if (now - crawlStartTime > MAX_DURATION_MS) {
            break; // runtime limit
        }
        if (visitedUrls.size >= MAX_PAGES) {
            break; // page limit
        }

        const url = queue.shift();
        if (!url || visitedUrls.has(url)) continue;

        visitedUrls.add(url);

        const result = await fetchPage(url);
        if (!result) continue;

        const { text } = result;

        // Extract emails from raw HTML text
        const emails = extractEmailsFromText(text);
        const perPageEmailSet = new Set();
        for (const email of emails) {
            collectedEmails.add(email);
            perPageEmailSet.add(email);
        }

        // Extract new links from raw HTML (fully recursive crawl)
        const links = extractLinksFromHtml(text, url);
        for (const link of links) {
            if (!visitedUrls.has(link) && !discoveredUrls.has(link)) {
                discoveredUrls.add(link);
                queue.push(link);
            }
        }

        // Notify popup about progress for this page
        broadcastProgress({ url, newEmails: perPageEmailSet });
    }

    isCrawling = false;

    return {
        emails: Array.from(collectedEmails).sort(),
        visited: Array.from(visitedUrls).sort()
    };
}

chrome.runtime.onMessage.addListener((message, sender, sendResponse) => {
    if (message?.type === 'START_CRAWL') {
        if (isCrawling) {
            sendResponse({ status: 'busy' });
            return true;
        }

        const { startUrl, initialLinks } = message;
        if (!startUrl || !/^https?:\/\//i.test(startUrl)) {
            sendResponse({ status: 'error', error: 'Invalid start URL' });
            return true;
        }

        (async () => {
            try {
                const result = await crawl(startUrl, initialLinks || []);
                sendResponse({ status: 'done', ...result });
            } catch (e) {
                sendResponse({ status: 'error', error: String(e) });
            }
        })();

        // Indicate we will respond asynchronously
        return true;
    }

    return false;
});


