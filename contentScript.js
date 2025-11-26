// contentScript.js
// Extract emails and links from the currently loaded page (DOM-based),
// then send them to the background crawler as part of the initial state if desired.

(() => {
  // We keep this lightweight; the main crawling happens in background.js via fetch().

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

      if (absoluteUrl.match(/\.(zip|rar|7z|exe|dmg|pdf|docx?|xlsx?|pptx?|mp[34]|avi|mov|wmv|iso)(\?|#|$)/i)) {
        continue;
      }

      urls.add(absoluteUrl);
    }

    return Array.from(urls);
  }

  // Listen for a simple request from popup to get current page data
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


