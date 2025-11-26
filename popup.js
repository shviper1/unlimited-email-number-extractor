// popup.js

const startBtn = document.getElementById('startBtn');
const statusEl = document.getElementById('status');
const emailListEl = document.getElementById('emailList');
const phoneListEl = document.getElementById('phoneList');
const urlListEl = document.getElementById('urlList');
const emailCountEl = document.getElementById('emailCount');
const phoneCountEl = document.getElementById('phoneCount');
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
const skipPatternsEl = document.getElementById('skipPatterns');

// Local live state for progressive updates
const liveEmails = new Set();
const livePhones = new Set();
const liveEmailSources = new Map(); // email -> Set of source URLs
const livePhoneSources = new Map(); // phone -> Set of source URLs
const liveVisitedUrls = new Set();
const livePageDetails = new Map(); // Map<url, {emails: [], phones: [], linkCount, parentUrl, level}>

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
    statsDiv.textContent = `📧 ${details.emailCount || 0} emails • 📞 ${details.phoneCount || 0} phones • 🔗 ${details.linkCount || 0} links`;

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
  livePhones.clear();
  liveVisitedUrls.clear();
  livePageDetails.clear();
  renderList(emailListEl, []);
  renderList(phoneListEl, []);
  renderPageDetails(urlListEl, new Map());
  emailCountEl.textContent = '0';
  phoneCountEl.textContent = '0';
  urlCountEl.textContent = '0';
  updateProgress(0, 0);

  const tab = await getCurrentTab();
  if (!tab || !tab.url || !tab.id) {
    setStatus('Cannot determine current tab URL.');
    setLoading(false);
    return;
  }

  // Optional: get initial emails and phones from the current DOM before the crawler starts.
  const currentPageData = await getCurrentPageData(tab.id);
  const initialEmails = currentPageData.emails || [];
  const initialPhones = currentPageData.phones || [];
  const initialLinks = currentPageData.links || [];

  for (const e of initialEmails) {
    liveEmails.add(e);
    if (!liveEmailSources.has(e)) liveEmailSources.set(e, new Set());
    liveEmailSources.get(e).add(tab.url);
  }
  for (const p of initialPhones) {
    livePhones.add(p);
    if (!livePhoneSources.has(p)) livePhoneSources.set(p, new Set());
    livePhoneSources.get(p).add(tab.url);
  }

  // Add initial page to livePageDetails
  livePageDetails.set(tab.url, {
    emails: initialEmails,
    phones: initialPhones,
    emailCount: initialEmails.length,
    phoneCount: initialPhones.length,
    linkCount: initialLinks.length,
    parentUrl: null,
    level: 1
  });

  liveVisitedUrls.add(tab.url);
  renderPageDetails(urlListEl, livePageDetails);
  renderList(emailListEl, Array.from(liveEmails).sort());
  renderList(phoneListEl, Array.from(livePhones).sort());
  emailCountEl.textContent = String(liveEmails.size);
  phoneCountEl.textContent = String(livePhones.size);

  // Get crawl options
  const maxPages = maxPagesEl.value;
  const maxTime = maxTimeEl.value;
  const crawlStrategy = crawlStrategyEl.value;
  const skipImages = skipImagesEl.checked;
  const skipCss = skipCssEl.checked;
  const skipJs = skipJsEl.checked;
  const skipExternal = skipExternalEl.checked;
  const skipPatterns = skipPatternsEl.value.split('\n').map(p => p.trim()).filter(p => p);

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
      },
      skipPatterns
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
        const phonesSet = new Set([...(response.phones || []), ...initialPhones]);
        const emails = Array.from(emailsSet).sort();
        const phones = Array.from(phonesSet).sort();
        const visited = response.visited || [];
        const pageDetailsArray = response.pageDetails || [];

        // Update page details map
        for (const pd of pageDetailsArray) {
          livePageDetails.set(pd.url, {
            emails: pd.emails || [],
            phones: pd.phones || [],
            linkCount: pd.linkCount,
            parentUrl: pd.parentUrl,
            level: pd.level || 1
          });
        }

        emailCountEl.textContent = String(emails.length);
        phoneCountEl.textContent = String(phones.length);
        urlCountEl.textContent = String(visited.length);

        renderList(emailListEl, emails);
        renderList(phoneListEl, phones);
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
    const { currentUrl, visitedCount, totalDiscovered, newEmails, newPhones, totalEmails, totalPhones, linksFound, parentUrl, pageDetails } = message; if (currentUrl) {
      liveVisitedUrls.add(currentUrl);
      urlCountEl.textContent = String(liveVisitedUrls.size);

      // Update page details
      if (pageDetails && Array.isArray(pageDetails)) {
        for (const pd of pageDetails) {
          livePageDetails.set(pd.url, {
            emails: pd.emails || [],
            phones: pd.phones || [],
            emailCount: pd.emailCount || 0,
            phoneCount: pd.phoneCount || 0,
            linkCount: pd.linkCount || 0,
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

    if (Array.isArray(newPhones)) {
      let changed = false;
      for (const phone of newPhones) {
        if (!livePhones.has(phone)) {
          livePhones.add(phone);
          changed = true;
        }
      }
      if (changed) {
        phoneCountEl.textContent = String(livePhones.size);
        renderList(phoneListEl, Array.from(livePhones).sort());
      }
    } else if (typeof totalPhones === 'number') {
      phoneCountEl.textContent = String(totalPhones);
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

// Export collected data to CSV
if (exportCsvBtn) {
  exportCsvBtn.addEventListener('click', () => {
    if (liveEmails.size === 0 && livePhones.size === 0) {
      alert('No data collected yet.');
      return;
    }

    const rows = ['Email,Phone,Source URL'];

    // Create rows for each page with its data
    for (const [url, details] of livePageDetails) {
      const emails = details.emails || [];
      const phones = details.phones || [];

      // If page has both emails and phones, create combined rows
      if (emails.length > 0 && phones.length > 0) {
        const maxLen = Math.max(emails.length, phones.length);
        for (let i = 0; i < maxLen; i++) {
          const email = emails[i] || '';
          const phone = phones[i] || '';
          rows.push(`"${email}","${phone}","${url}"`);
        }
      }
      // If page has only emails
      else if (emails.length > 0) {
        for (const email of emails) {
          rows.push(`"${email}","","${url}"`);
        }
      }
      // If page has only phones
      else if (phones.length > 0) {
        for (const phone of phones) {
          rows.push(`,"${phone}","${url}"`);
        }
      }
    }

    const csv = rows.join('\n');
    const blob = new Blob([csv], { type: 'text/csv;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = 'contact_data.csv';
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    URL.revokeObjectURL(url);
  });
}


