// background.js - MV3 service worker

const MAX_PAGES = 1000; // Increased to allow more pages
const MAX_DURATION_MS = 10 * 60 * 1000; // 10 minutes - increased timeout

// Global state for the current crawl
let isCrawling = false;
let crawlStartTime = 0;
let visitedUrls = new Set();
let collectedEmails = new Set();
let collectedPhones = new Set();
let discoveredUrls = new Set(); // all unique URLs discovered during crawl
let pageDetails = new Map(); // Map<url, {emails: [], phones: [], links: [], parentUrl: string}>

/**
 * Basic email regex (reasonably strict but not perfect) using global + case-insensitive flags.
 * This should be safe for large pages and typical email formats.
 */
const EMAIL_REGEX =
    /[a-zA-Z0-9._%+-]+@[a-zA-Z0-9.-]+\.[a-zA-Z]{2,}/g;

/**
 * Phone number regex - matches various phone number formats
 * Supports: +1 (123) 456-7890, 123-456-7890, (123) 456-7890, 123.456.7890, 123 456 7890, +1234567890, etc.
 */
const PHONE_REGEX =
    /\b(?:\+?1[-.\s]?)?\(?\d{3}\)?[-.\s]?\d{3}[-.\s]?\d{4}(?:\s*(?:ext|extension|x)\s*\d{1,5})?\b/gi;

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
 * Extracts phone numbers from a string using PHONE_REGEX.
 */
function extractPhonesFromText(text) {
    const matches = text.match(PHONE_REGEX);
    if (!matches) return [];
    // Normalize and dedupe at the call site via a Set
    return matches.map((m) => m.trim());
}

/**
 * Broadcast crawl progress to any open popup.
 */
async function broadcastProgress({ url, newEmails, newPhones, linksFound, parentUrl }) {
    try {
        const pageDetailsArray = Array.from(pageDetails.entries()).map(([pageUrl, details]) => ({
            url: pageUrl,
            emails: details.emails,
            phones: details.phones,
            emailCount: details.emails.length,
            phoneCount: details.phones.length,
            linkCount: details.links.length,
            parentUrl: details.parentUrl,
            level: details.level || 1
        }));

        await chrome.runtime.sendMessage({
            type: 'CRAWL_PROGRESS',
            currentUrl: url,
            visitedCount: visitedUrls.size,
            totalDiscovered: discoveredUrls.size,
            newEmails: Array.from(newEmails || []),
            newPhones: Array.from(newPhones || []),
            totalEmails: collectedEmails.size,
            totalPhones: collectedPhones.size,
            linksFound: linksFound || 0,
            parentUrl: parentUrl || null,
            pageDetails: pageDetailsArray
        });
    } catch (_e) {
        // Ignore messaging errors (e.g. popup closed)
    }
}

/**
 * Check if two URLs are from the same domain
 */
function isSameDomain(url1, url2) {
    try {
        const domain1 = new URL(url1).hostname;
        const domain2 = new URL(url2).hostname;
        return domain1 === domain2;
    } catch {
        return false;
    }
}

/**
 * Extract http/https links directly from HTML text using regex.
 * This works in the service worker (no DOMParser/DOM available).
 * Filters out javascript:, mailto:, tel:, and # anchors, but otherwise
 * keeps all HTTP/HTTPS URLs (even if they look like downloads).
 * Only returns links from the same domain as baseUrl.
 */
function extractLinksFromHtml(html, baseUrl, skipTypes = {}) {
    const urls = [];
    // Multiple regex patterns to catch different href formats
    const patterns = [
        /<a[^>]+href\s*=\s*"([^"]+)"/gi,
        /<a[^>]+href\s*=\s*'([^']+)'/gi,
        /<a[^>]+href\s*=\s*([^\s>]+)/gi
    ];

    const foundHrefs = new Set();

    for (const pattern of patterns) {
        let match;
        pattern.lastIndex = 0; // Reset regex state
        while ((match = pattern.exec(html)) !== null) {
            const raw = match[1] || '';
            const trimmed = raw.trim();
            if (!trimmed || foundHrefs.has(trimmed)) continue;
            foundHrefs.add(trimmed);

            // Ignore unwanted schemes and fragments
            if (
                trimmed.startsWith('javascript:') ||
                trimmed.startsWith('mailto:') ||
                trimmed.startsWith('tel:') ||
                trimmed === '#'
            ) {
                continue;
            }

            // Skip based on file extensions if configured
            if (skipTypes.images && /\.(jpg|jpeg|png|gif|bmp|webp|svg|ico)$/i.test(trimmed)) {
                continue;
            }
            if (skipTypes.css && /\.(css)$/i.test(trimmed)) {
                continue;
            }
            if (skipTypes.js && /\.(js)$/i.test(trimmed)) {
                continue;
            }

            // Remove fragment identifier from the end if it's just #
            let cleanedUrl = trimmed;
            if (cleanedUrl.endsWith('#')) {
                cleanedUrl = cleanedUrl.slice(0, -1);
            }

            if (!cleanedUrl) continue;

            // Resolve relative URLs against base (handles /path, ./path, ../path, etc.)
            let absoluteUrl;
            try {
                absoluteUrl = new URL(cleanedUrl, baseUrl).toString();
            } catch {
                continue;
            }

            // Only accept http/https
            if (!absoluteUrl.startsWith('http://') && !absoluteUrl.startsWith('https://')) {
                continue;
            }

            // Remove fragment from absolute URL
            const urlObj = new URL(absoluteUrl);
            urlObj.hash = '';
            absoluteUrl = urlObj.toString();

            // Only include links from the same domain
            if (isSameDomain(absoluteUrl, baseUrl)) {
                urls.push(absoluteUrl);
            }
        }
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
            signal: controller.signal,
            headers: {
                'User-Agent': 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/91.0.4472.114 Safari/537.36'
            }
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

const MAX_DEPTH = Infinity; // Use Infinity to keep traversing same-domain links until MAX_PAGES or MAX_DURATION stops us

/**
 * Core crawl loop using BFS up to MAX_DEPTH levels deep within the same domain.
 */
async function crawl(startUrl, initialLinks = [], options = {}) {
    const {
        maxPages = 1000,
        maxTimeMinutes = 10,
        crawlStrategy = 'breadth-first',
        skipTypes = {},
        skipPatterns = []
    } = options;
    isCrawling = true;
    crawlStartTime = Date.now();
    visitedUrls = new Set();
    collectedEmails = new Set();
    discoveredUrls = new Set();
    pageDetails = new Map();

    const queue = [];
    const maxDurationMs = maxTimeMinutes * 60 * 1000;

    // Function to check if URL should be skipped based on patterns
    const shouldSkipUrl = (url) => {
        if (!skipPatterns.length) return false;

        for (const pattern of skipPatterns) {
            if (!pattern) continue;

            // Support wildcards: * matches any characters
            const regexPattern = pattern
                .replace(/\*/g, '.*')  // Convert * to .*
                .replace(/\?/g, '.')   // Convert ? to .
                .replace(/\//g, '\\/'); // Escape forward slashes

            try {
                const regex = new RegExp(regexPattern, 'i'); // Case insensitive
                if (regex.test(url)) {
                    return true;
                }
            } catch (e) {
                // Invalid regex, skip this pattern
                console.log(`Invalid skip pattern: ${pattern}`);
            }
        }
        return false;
    };

    // Use stack for depth-first, queue for breadth-first
    const useStack = crawlStrategy === 'depth-first';
    const container = useStack ? [] : queue; // stack operations: push/pop vs queue: push/shift

    const normalizeSameDomain = (targetUrl, baseUrl = startUrl) => {
        if (typeof targetUrl !== 'string') return null;
        try {
            const normalized = new URL(targetUrl, baseUrl).toString();
            if (!/^https?:\/\//i.test(normalized)) return null;
            if (!isSameDomain(normalized, startUrl)) return null;
            return normalized;
        } catch {
            return null;
        }
    };

    const enqueue = (normalizedUrl, depth, parentUrl) => {
        if (!normalizedUrl) return false;
        if (depth > MAX_DEPTH) return false;
        if (shouldSkipUrl(normalizedUrl)) {
            console.log(`Skipping URL due to pattern match: ${normalizedUrl}`);
            return false;
        }
        container.push({ url: normalizedUrl, depth, parentUrl });
        return true;
    };

    const dequeue = () => {
        return useStack ? container.pop() : container.shift();
    };

    const startNormalized = normalizeSameDomain(startUrl, startUrl);
    if (!startNormalized) {
        throw new Error('Start URL must be a valid http/https URL within the allowed domain.');
    }
    if (shouldSkipUrl(startNormalized)) {
        throw new Error('Start URL matches a skip pattern and cannot be crawled.');
    }
    discoveredUrls.add(startNormalized);
    enqueue(startNormalized, 0, null);

    // Seed queue with DOM links captured from the active tab
    for (const link of initialLinks) {
        const normalized = normalizeSameDomain(link, startNormalized);
        if (!normalized) continue;
        if (shouldSkipUrl(normalized)) {
            console.log(`Skipping initial link due to pattern match: ${normalized}`);
            continue;
        }
        if (!discoveredUrls.has(normalized)) {
            discoveredUrls.add(normalized);
            enqueue(normalized, 1, startNormalized);
        }
    }

    console.log(`Starting crawl with container size: ${container.length}`);

    while (container.length > 0 && isCrawling) {
        const now = Date.now();
        if (now - crawlStartTime > maxDurationMs) {
            break; // runtime limit
        }
        if (visitedUrls.size >= maxPages) {
            break; // page limit
        }

        const node = dequeue();
        if (!node) continue;
        const { url, depth, parentUrl } = node;
        if (visitedUrls.has(url)) {
            continue;
        }

        visitedUrls.add(url); const result = await fetchPage(url);
        if (!result) continue;

        const { text } = result;

        const emails = extractEmailsFromText(text);
        const perPageEmailSet = new Set();
        for (const email of emails) {
            collectedEmails.add(email);
            perPageEmailSet.add(email);
        }

        const phones = extractPhonesFromText(text);
        const perPagePhoneSet = new Set();
        for (const phone of phones) {
            collectedPhones.add(phone);
            perPagePhoneSet.add(phone);
        }

        let childLinks = [];
        const childLinkSet = new Set();

        const extractedLinks = extractLinksFromHtml(text, url, skipTypes);

        for (const link of extractedLinks) {
            const normalizedLink = normalizeSameDomain(link, url);
            if (!normalizedLink) continue;
            childLinkSet.add(normalizedLink);
            const wasNew = !discoveredUrls.has(normalizedLink);
            if (wasNew) {
                discoveredUrls.add(normalizedLink);
                if (depth < MAX_DEPTH) {
                    enqueue(normalizedLink, depth + 1, url);
                }
            }
        }
        childLinks = Array.from(childLinkSet);

        pageDetails.set(url, {
            emails: Array.from(perPageEmailSet),
            phones: Array.from(perPagePhoneSet),
            links: childLinks,
            parentUrl,
            parentUrl,
            level: depth + 1
        });

        await broadcastProgress({
            url,
            newEmails: perPageEmailSet,
            newPhones: perPagePhoneSet,
            linksFound: childLinks.length,
            parentUrl
        });
    }

    isCrawling = false;

    return {
        emails: Array.from(collectedEmails).sort(),
        phones: Array.from(collectedPhones).sort(),
        visited: Array.from(visitedUrls).sort(),
        pageDetails: Array.from(pageDetails.entries()).map(([url, details]) => ({
            url,
            emails: details.emails,
            phones: details.phones,
            emailCount: details.emails.length,
            phoneCount: details.phones.length,
            linkCount: details.links.length,
            parentUrl: details.parentUrl,
            level: details.level || 1
        }))
    };
}

chrome.runtime.onMessage.addListener((message, sender, sendResponse) => {
    if (message?.type === 'START_CRAWL') {
        if (isCrawling) {
            sendResponse({ status: 'busy' });
            return true;
        }

        const {
            startUrl,
            initialLinks,
            maxPages = 1000,
            maxTimeMinutes = 10,
            crawlStrategy = 'breadth-first',
            skipTypes = {},
            skipPatterns = []
        } = message;
        if (!startUrl || !/^https?:\/\//i.test(startUrl)) {
            sendResponse({ status: 'error', error: 'Invalid start URL' });
            return true;
        }

        (async () => {
            try {
                const result = await crawl(startUrl, initialLinks || [], {
                    maxPages,
                    maxTimeMinutes,
                    crawlStrategy,
                    skipTypes,
                    skipPatterns
                });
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

