// content.js
// Simple wrapper that reuses the same logic as contentScript.js.
// This satisfies the manifest's expected filename while keeping logic in one place.

// If you prefer, you can delete contentScript.js and move the code here directly.
(() => {
  const EMAIL_REGEX =
    /[a-zA-Z0-9._%+-]+@[a-zA-Z0-9.-]+\.[a-zA-Z]{2,}/g;

  function extractEmailsFromPage() {
    const html = document.documentElement?.innerHTML || '';
    const matches = html.match(EMAIL_REGEX) || [];
    const unique = Array.from(new Set(matches.map((m) => m.trim())));
    return unique;
  }

  function extractLinksFromPage() {
    const anchors = Array.from(document.querySelectorAll('a[href]'));
    const urls = new Set();
    const baseUrl = location.href;

    for (const a of anchors) {
      const href = (a.getAttribute('href') || '').trim();
      if (!href) continue;

      // Ignore only the schemes requested in the spec
      if (
        href.startsWith('javascript:') ||
        href.startsWith('mailto:') ||
        href.startsWith('tel:') ||
        href.startsWith('#')
      ) {
        continue;
      }

      let absoluteUrl;
      try {
        absoluteUrl = new URL(href, baseUrl).toString();
      } catch {
        continue;
      }

      if (!absoluteUrl.startsWith('http://') && !absoluteUrl.startsWith('https://')) {
        continue;
      }

      urls.add(absoluteUrl);
    }

    return Array.from(urls);
  }

  chrome.runtime.onMessage.addListener((message, sender, sendResponse) => {
    if (message?.type === 'GET_CURRENT_PAGE_DATA') {
      const emails = extractEmailsFromPage();
      const links = extractLinksFromPage();
      sendResponse({
        emails,
        links,
        url: location.href
      });
      return true;
    }
    return false;
  });
})();


