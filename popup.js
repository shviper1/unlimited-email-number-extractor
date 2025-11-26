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

// Local live state for progressive updates
const liveEmails = new Set();
const liveVisitedUrls = new Set();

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
  renderList(emailListEl, []);
  renderList(urlListEl, []);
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

  setStatus('Crawling up to 200 pages or 2 minutes…');

  chrome.runtime.sendMessage(
    {
      type: 'START_CRAWL',
      startUrl: tab.url,
      initialLinks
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

        emailCountEl.textContent = String(emails.length);
        urlCountEl.textContent = String(visited.length);

        renderList(emailListEl, emails);
        renderList(urlListEl, visited);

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
    const { currentUrl, visitedCount, totalDiscovered, newEmails, totalEmails } = message;

    if (currentUrl) {
      liveVisitedUrls.add(currentUrl);
      urlCountEl.textContent = String(liveVisitedUrls.size);
      renderList(urlListEl, Array.from(liveVisitedUrls));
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


