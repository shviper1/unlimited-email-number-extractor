// popup.js

const startBtn = document.getElementById('startBtn');
const statusEl = document.getElementById('status');
const emailListEl = document.getElementById('emailList');
const urlListEl = document.getElementById('urlList');
const emailCountEl = document.getElementById('emailCount');
const urlCountEl = document.getElementById('urlCount');
const visitedCountLabel = document.getElementById('visitedCountLabel');
const totalLinkLabel = document.getElementById('totalLinkLabel');
const progressBarFill = document.getElementById('progressBarFill');
const exportCsvBtn = document.getElementById('exportCsvBtn');

// Crawl options
const maxPagesEl = document.getElementById('maxPages');
const maxTimeEl = document.getElementById('maxTime');
const crawlStrategyEl = document.getElementById('crawlStrategy');
const skipImagesEl = document.getElementById('skipImages');
const skipCssEl = document.getElementById('skipCss');
const skipJsEl = document.getElementById('skipJs');
const skipExternalEl = document.getElementById('skipExternal');

// Local live state for progressive updates
const liveEmails = new Set();
const liveVisitedUrls = new Set();
const livePageDetails = new Map(); // Map<url, {emailCount, linkCount, parentUrl, level}>

function setStatus(text) {
  statusEl.textContent = text;
}

function setLoading(loading) {
  startBtn.disabled = loading;
  startBtn.textContent = loading ? 'Crawling…' : 'Start from this page';
}

function updateProgress(visitedCount, totalDiscovered) {
  visitedCountLabel.textContent = String(visitedCount);
  totalLinkLabel.textContent = String(totalDiscovered);

  let percent = 0;
  if (totalDiscovered > 0) {
    percent = Math.min(100, Math.round((visitedCount / totalDiscovered) * 100));
  }
  progressBarFill.style.width = `${percent}%`;
}

function renderList(container, items) {
  if (!container) {
    return;
  }
  container.innerHTML = '';
  if (!items || items.length === 0) {
    const empty = document.createElement('div');
    empty.className = 'list-item';
    empty.textContent = '— none —';
    container.appendChild(empty);
    return;
  }
  for (const item of items) {
    const div = document.createElement('div');
    div.className = 'list-item';
    div.textContent = item;
    container.appendChild(div);
  }
}

function renderPageDetails(container, pageDetailsMap) {
  if (!container) {
    return;
  }
  container.innerHTML = '';
  if (!pageDetailsMap || pageDetailsMap.size === 0) {
    const empty = document.createElement('div');
    empty.className = 'list-item';
    empty.textContent = '— none —';
    container.appendChild(empty);
    return;
  }

  const sortedPages = Array.from(pageDetailsMap.entries())
    .sort((a, b) => {
      // Sort by parentUrl (null first = level 1), then by URL
      if (a[1].parentUrl === null && b[1].parentUrl !== null) return -1;
      if (a[1].parentUrl !== null && b[1].parentUrl === null) return 1;
      return a[0].localeCompare(b[0]);
    });

  for (const [url, details] of sortedPages) {
    const div = document.createElement('div');
    div.style.padding = '4px 0';
    div.style.borderBottom = '1px solid rgba(148, 163, 184, 0.1)';

    const urlDiv = document.createElement('div');
    urlDiv.style.fontSize = '10px';
    urlDiv.style.fontWeight = '500';
    urlDiv.style.whiteSpace = 'nowrap';
    urlDiv.style.overflow = 'hidden';
    urlDiv.style.textOverflow = 'ellipsis';

    // Set color based on level
    const level = details.level || (details.parentUrl === null ? 1 : 2);
    if (level === 1) {
      urlDiv.style.color = '#22c55e'; // Green for L1
    } else if (level === 2) {
      urlDiv.style.color = '#60a5fa'; // Blue for L2
    } else {
      urlDiv.style.color = '#f59e0b'; // Orange for L3
    }

    urlDiv.textContent = `[L${level}] ${url}`;

    const statsDiv = document.createElement('div');
    statsDiv.style.fontSize = '9px';
    statsDiv.style.color = '#9ca3af';
    statsDiv.style.marginTop = '2px';
    statsDiv.textContent = `📧 ${details.emailCount} emails • 🔗 ${details.linkCount} links`;

    // Show parent if exists
    if (details.parentUrl) {
      statsDiv.textContent += ` • from: ${details.parentUrl.substring(0, 40)}...`;
    }

    div.appendChild(urlDiv);
    div.appendChild(statsDiv);
    container.appendChild(div);
  }
}

async function getCurrentTab() {
  const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
  return tab;
}

async function getCurrentPageData(tabId) {
  try {
    const response = await chrome.tabs.sendMessage(tabId, {
      type: 'GET_CURRENT_PAGE_DATA'
    });
    return response || {};
  } catch {
    // Content script may not be injected on special pages; ignore.
    return {};
  }
}

async function startCrawl() {
  setLoading(true);
  setStatus('Preparing…');

  // Reset live state and UI
  liveEmails.clear();
  liveVisitedUrls.clear();
  livePageDetails.clear();
  renderList(emailListEl, []);
  renderPageDetails(urlListEl, new Map());
  emailCountEl.textContent = '0';
  urlCountEl.textContent = '0';
  updateProgress(0, 0);

  const tab = await getCurrentTab();
  if (!tab || !tab.url || !tab.id) {
    setStatus('Cannot determine current tab URL.');
    setLoading(false);
    return;
  }

  // Optional: get initial emails from the current DOM before the crawler starts.
  const currentPageData = await getCurrentPageData(tab.id);
  const initialEmails = currentPageData.emails || [];
  const initialLinks = currentPageData.links || [];
  for (const e of initialEmails) {
    liveEmails.add(e);
  }
  renderList(emailListEl, Array.from(liveEmails).sort());
  emailCountEl.textContent = String(liveEmails.size);

  // Get crawl options
  const maxPages = maxPagesEl.value;
  const maxTime = maxTimeEl.value;
  const crawlStrategy = crawlStrategyEl.value;
  const skipImages = skipImagesEl.checked;
  const skipCss = skipCssEl.checked;
  const skipJs = skipJsEl.checked;
  const skipExternal = skipExternalEl.checked;

  setStatus(`Crawling up to ${maxPages} pages or ${maxTime} minutes…`);

  chrome.runtime.sendMessage(
    {
      type: 'START_CRAWL',
      startUrl: tab.url,
      initialLinks,
      maxPages: parseInt(maxPages),
      maxTimeMinutes: parseInt(maxTime),
      crawlStrategy,
      skipTypes: {
        images: skipImages,
        css: skipCss,
        js: skipJs,
        external: skipExternal
      }
    },
    (response) => {
      if (!response) {
        setStatus('No response from background.');
        setLoading(false);
        return;
      }

      if (response.status === 'busy') {
        setStatus('Crawler is already running.');
        setLoading(false);
        return;
      }

      if (response.status === 'error') {
        setStatus(`Error: ${response.error}`);
        setLoading(false);
        return;
      }

      if (response.status === 'done') {
        const emailsSet = new Set([...(response.emails || []), ...initialEmails]);
        const emails = Array.from(emailsSet).sort();
        const visited = response.visited || [];
        const pageDetailsArray = response.pageDetails || [];

        // Update page details map
        for (const pd of pageDetailsArray) {
          livePageDetails.set(pd.url, {
            emailCount: pd.emailCount,
            linkCount: pd.linkCount,
            parentUrl: pd.parentUrl,
            level: pd.level || 1
          });
        }

        emailCountEl.textContent = String(emails.length);
        urlCountEl.textContent = String(visited.length);

        renderList(emailListEl, emails);
        renderPageDetails(urlListEl, livePageDetails);

        updateProgress(visited.length, visited.length);

        setStatus('Completed.');
        setLoading(false);
        return;
      }

      setStatus('Unexpected response.');
      setLoading(false);
    }
  );
}

// Listen for live crawl progress from background
chrome.runtime.onMessage.addListener((message) => {
  if (message?.type === 'CRAWL_PROGRESS') {
    const { currentUrl, visitedCount, totalDiscovered, newEmails, totalEmails, linksFound, parentUrl, pageDetails } = message;

    if (currentUrl) {
      liveVisitedUrls.add(currentUrl);
      urlCountEl.textContent = String(liveVisitedUrls.size);

      // Update page details
      if (pageDetails && Array.isArray(pageDetails)) {
        for (const pd of pageDetails) {
          livePageDetails.set(pd.url, {
            emailCount: pd.emailCount,
            linkCount: pd.linkCount,
            parentUrl: pd.parentUrl,
            level: pd.level || 1
          });
        }
      }

      renderPageDetails(urlListEl, livePageDetails);

      // Update status to show current page being crawled
      const urlShort = currentUrl.length > 50 ? currentUrl.substring(0, 50) + '...' : currentUrl;
      setStatus(`Crawling: ${urlShort}`);
    }

    if (Array.isArray(newEmails)) {
      let changed = false;
      for (const email of newEmails) {
        if (!liveEmails.has(email)) {
          liveEmails.add(email);
          changed = true;
        }
      }
      if (changed) {
        emailCountEl.textContent = String(liveEmails.size);
        renderList(emailListEl, Array.from(liveEmails).sort());
      }
    } else if (typeof totalEmails === 'number') {
      emailCountEl.textContent = String(totalEmails);
    }

    updateProgress(visitedCount, totalDiscovered);
  }
});

startBtn.addEventListener('click', () => {
  startCrawl().catch((err) => {
    console.error(err);
    setStatus('Unexpected error, see console.');
    setLoading(false);
  });
});

// Export collected emails to CSV
if (exportCsvBtn) {
  exportCsvBtn.addEventListener('click', () => {
    if (liveEmails.size === 0) {
      alert('No emails collected yet.');
      return;
    }
    const rows = ['email', ...Array.from(liveEmails)];
    const csv = rows.join('\n');
    const blob = new Blob([csv], { type: 'text/csv;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = 'emails.csv';
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    URL.revokeObjectURL(url);
  });
}


