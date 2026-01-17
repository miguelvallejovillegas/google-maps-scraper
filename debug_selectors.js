import puppeteer from 'puppeteer';

const lat = 6.2;
const lon = -75.56;
const searchTerm = 'Apartment building';

async function debugSelectors() {
  console.log('Launching browser...');
  const browser = await puppeteer.launch({
    headless: false,
    args: ['--lang=es-CO', '--no-sandbox']
  });

  const page = await browser.newPage();
  await page.setViewport({ width: 1280, height: 800 });

  const url = `https://www.google.com/maps/search/${encodeURIComponent(searchTerm)}/@${lat},${lon},17z`;
  console.log('Navigating to:', url);
  await page.goto(url, { waitUntil: 'networkidle2', timeout: 60000 });

  // Wait a bit for results to load
  await new Promise(r => setTimeout(r, 5000));

  console.log('\n=== DEBUGGING PAGE STRUCTURE ===\n');

  // Check for various selectors
  const debugInfo = await page.evaluate(() => {
    const info = {};

    // Check role="feed"
    const feed = document.querySelector('[role="feed"]');
    info.hasFeed = !!feed;
    if (feed) {
      info.feedChildren = feed.children.length;
      info.feedHTML = feed.outerHTML.substring(0, 500);
    }

    // Check for links with /maps/place/
    const placeLinks = document.querySelectorAll('a[href*="/maps/place/"]');
    info.placeLinksCount = placeLinks.length;
    if (placeLinks.length > 0) {
      info.firstPlaceLink = {
        href: placeLinks[0].href,
        ariaLabel: placeLinks[0].getAttribute('aria-label'),
        className: placeLinks[0].className,
        innerHTML: placeLinks[0].innerHTML.substring(0, 300)
      };
    }

    // Check for any links at all
    const allLinks = document.querySelectorAll('a[href*="maps"]');
    info.allMapsLinksCount = allLinks.length;

    // Check for divs with aria-label containing "Results"
    const resultsDiv = document.querySelector('div[aria-label*="Results"]');
    info.hasResultsDiv = !!resultsDiv;

    // Check for the scrollable container class
    const scrollContainer = document.querySelector('.m6QErb');
    info.hasScrollContainer = !!scrollContainer;

    // Look for any element with text that looks like a place name
    const allDivs = document.querySelectorAll('div');
    const divsWithText = [];
    allDivs.forEach(div => {
      const text = div.textContent?.trim();
      if (text && text.length > 5 && text.length < 100 && !text.includes('\n')) {
        // Check if it looks like a place name (capitalized, no special chars)
        if (/^[A-Za-zÀ-ÿ0-9\s\-\.]+$/.test(text)) {
          divsWithText.push({
            text: text.substring(0, 50),
            className: div.className?.substring(0, 50)
          });
        }
      }
    });
    info.sampleDivsWithText = divsWithText.slice(0, 10);

    return info;
  });

  console.log('Debug info:', JSON.stringify(debugInfo, null, 2));

  // Keep browser open for manual inspection
  console.log('\n=== Browser will stay open for 60 seconds for manual inspection ===');
  console.log('Check the DevTools (F12) to inspect elements manually.\n');

  await new Promise(r => setTimeout(r, 60000));
  await browser.close();
}

debugSelectors().catch(console.error);
