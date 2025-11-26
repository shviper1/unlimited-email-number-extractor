// content.js
// Simple wrapper that reuses the same logic as contentScript.js.
// This satisfies the manifest's expected filename while keeping logic in one place.

// If you prefer, you can delete contentScript.js and move the code here directly.
(() => {
  const EMAIL_REGEX =
    /[a-zA-Z0-9._%+-]+@[a-zA-Z0-9.-]+\.[a-zA-Z]{2,}/g;

  const PHONE_REGEX =
    /\b(?:\+?1[-.\s]?)?\(?\d{3}\)?[-.\s]?\d{3}[-.\s]?\d{4}(?:\s*(?:ext|extension|x)\s*\d{1,5})?\b/gi;

  function extractEmailsFromPage() {
    const html = document.documentElement?.innerHTML || '';
    const matches = html.match(EMAIL_REGEX) || [];
    const unique = Array.from(new Set(matches.map((m) => m.trim())));
    return unique;
  }

  function extractPhonesFromPage() {
    const html = document.documentElement?.innerHTML || '';
    const matches = html.match(PHONE_REGEX) || [];
    const unique = Array.from(new Set(matches.map((m) => m.trim())));
    return unique;
  }

  function extractLinksFromPage() {
    const anchors = Array.from(document.querySelectorAll('a[href]'));
    const urls = new Set();
    const baseUrl = location.href;
    const baseDomain = location.hostname;

    for (const a of anchors) {
      const href = (a.getAttribute('href') || '').trim();
      if (!href) continue;

      // Ignore only the schemes requested in the spec
      if (
        href.startsWith('javascript:') ||
        href.startsWith('mailto:') ||
        href.startsWith('tel:') ||
        href === '#'
      ) {
        continue;
      }

      // Clean up href - remove trailing # if present
      let cleanedHref = href;
      if (cleanedHref.endsWith('#')) {
        cleanedHref = cleanedHref.slice(0, -1);
      }

      if (!cleanedHref) continue;

      let absoluteUrl;
      try {
        // This will convert relative URLs like /USA/California/... to absolute URLs
        absoluteUrl = new URL(cleanedHref, baseUrl).toString();
      } catch {
        continue;
      }

      if (!absoluteUrl.startsWith('http://') && !absoluteUrl.startsWith('https://')) {
        continue;
      }

      // Remove fragment identifier from absolute URL
      try {
        const urlObj = new URL(absoluteUrl);
        urlObj.hash = '';
        absoluteUrl = urlObj.toString();

        // Only include links from the same domain
        if (urlObj.hostname === baseDomain) {
          urls.add(absoluteUrl);
        }
      } catch {
        // If URL parsing fails, skip
        continue;
      }
    }

    return Array.from(urls);
  }

  chrome.runtime.onMessage.addListener((message, sender, sendResponse) => {
    if (message?.type === 'GET_CURRENT_PAGE_DATA') {
      const emails = extractEmailsFromPage();
      const phones = extractPhonesFromPage();
      const links = extractLinksFromPage();
      sendResponse({
        emails,
        phones,
        links,
        url: location.href
      });
      return true;
    }
    return false;
  });
})();


