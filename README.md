# Email Extractor - 3-Level Web Crawler

## How It Works

This Chrome extension crawls websites in 3 levels and collects all emails:

### Level 1 (Main Page)

- Visits the starting URL
- Extracts all emails
- Finds all links on the page
- All links from the same domain are added to Level 2 queue

### Level 2 (First Level Links)

- Visits all links found in Level 1
- Extracts emails from each page
- Finds all NEW links on each page
- NEW links (not already discovered) are added to Level 3 queue

### Level 3 (Second Level Links)

- Visits all NEW links found in Level 2
- Extracts emails from each page
- Finds links (for display only, doesn't visit them)
- STOPS at this level

## Features

- ✅ Only visits links from the same domain (no external sites)
- ✅ Never visits the same URL twice
- ✅ Shows detailed information for each page
- ✅ Real-time progress updates
- ✅ Export emails to CSV
- ✅ Handles relative URLs (e.g., `/USA/California/...`)

## How to Use

1. Load the extension in Chrome (chrome://extensions → Developer mode → Load unpacked)
2. Navigate to any website (e.g., https://privatedelights.ch/)
3. Click the extension icon
4. Click "Start from this page"
5. Wait for crawling to complete
6. Export emails to CSV

## Limits

- Maximum 200 pages per crawl
- Maximum 2 minutes runtime
- Only crawls same domain

## How to Reload Extension

After code changes:

1. Go to chrome://extensions
2. Click the refresh icon on the "3-Level Email Extractor" card
3. Reload the page you want to crawl
4. Open the extension popup again

## Console Debugging

Open browser console (F12 → Console) to see:

- How many links found on each Level 2 page
- How many new links will be visited at Level 3
- Which Level 3 pages are being visited
- Any errors or issues
