import puppeteer from 'puppeteer';
import { createObjectCsvWriter } from 'csv-writer';
import { readFileSync, writeFileSync, existsSync } from 'fs';
import { getBoundingBox, getPolygon, isPointInPolygon } from './parse_kmz.js';
import * as turf from '@turf/turf';

const OUTPUT_FILE = './gmaps_residential.csv';
const PROGRESS_FILE = './progress.json';
const GRID_SIZE_METERS = 500;
const SEARCH_TERM = 'Apartment building';
const MIN_DELAY = 2000;
const MAX_DELAY = 5000;

function sleep(ms) {
  return new Promise(resolve => setTimeout(resolve, ms));
}

function randomDelay() {
  return MIN_DELAY + Math.random() * (MAX_DELAY - MIN_DELAY);
}

// Extract address and neighborhood from a place's detail panel
async function extractPlaceDetails(page, placeIndex) {
  try {
    // Get all place links fresh (DOM may have changed)
    const placeLinks = await page.$$('a.hfpxzc');
    if (placeIndex >= placeLinks.length) {
      return { address: '', neighborhood: '' };
    }

    // Click on the place to open detail panel
    await placeLinks[placeIndex].click();
    await sleep(2000 + Math.random() * 1000);

    // Wait for detail panel to load - try multiple selectors
    const detailSelectors = [
      'button[data-item-id="address"]',
      '[data-item-id="address"]',
      '.rogA2c',
      '[data-item-id^="address"]'
    ];

    let detailLoaded = false;
    for (const selector of detailSelectors) {
      try {
        await page.waitForSelector(selector, { timeout: 5000 });
        detailLoaded = true;
        break;
      } catch {
        continue;
      }
    }

    // Extract address
    let address = '';
    let neighborhood = '';

    if (detailLoaded) {
      const details = await page.evaluate(() => {
        let addr = '';
        let hood = '';

        // Try multiple selectors for address
        const addressSelectors = [
          'button[data-item-id="address"] .fontBodyMedium',
          'button[data-item-id="address"]',
          '[data-item-id="address"] .Io6YTe',
          '.rogA2c .Io6YTe',
          '[data-item-id^="address"]'
        ];

        for (const selector of addressSelectors) {
          const el = document.querySelector(selector);
          if (el && el.textContent) {
            addr = el.textContent.trim();
            break;
          }
        }

        // Try to extract neighborhood from address or dedicated element
        const neighborhoodSelectors = [
          '[data-item-id="neighborhood"]',
          'button[data-item-id="neighborhood"]'
        ];

        for (const selector of neighborhoodSelectors) {
          const el = document.querySelector(selector);
          if (el && el.textContent) {
            hood = el.textContent.trim();
            break;
          }
        }

        // If no dedicated neighborhood, try to parse from address
        // Colombian addresses: "Street, Neighborhood, City, Department"
        // Example: "Cl. 23 Sur #27b-64, La Abadia, Envigado, Antioquia"
        if (!hood && addr) {
          const parts = addr.split(',').map(p => p.trim());
          if (parts.length >= 2) {
            // The neighborhood is typically the 2nd part (index 1)
            hood = parts[1] || '';
          }
        }

        return { address: addr, neighborhood: hood };
      });

      address = details.address;
      neighborhood = details.neighborhood;
    }

    // Go back to search results
    await page.keyboard.press('Escape');
    await sleep(1000 + Math.random() * 500);

    return { address, neighborhood };

  } catch (error) {
    console.log(`Error extracting details for place ${placeIndex}: ${error.message}`);
    // Try to recover by pressing Escape
    try {
      await page.keyboard.press('Escape');
      await sleep(500);
    } catch {}
    return { address: '', neighborhood: '' };
  }
}

function generateGridCells(bbox, polygon, gridSizeMeters) {
  const cells = [];

  // Calculate approximate degrees per meter at this latitude
  const latCenter = (bbox.north + bbox.south) / 2;
  const metersPerDegreeLat = 111320;
  const metersPerDegreeLon = 111320 * Math.cos(latCenter * Math.PI / 180);

  const latStep = gridSizeMeters / metersPerDegreeLat;
  const lonStep = gridSizeMeters / metersPerDegreeLon;

  for (let lat = bbox.south; lat < bbox.north; lat += latStep) {
    for (let lon = bbox.west; lon < bbox.east; lon += lonStep) {
      const cellCenter = {
        lat: lat + latStep / 2,
        lon: lon + lonStep / 2
      };

      // Check if cell center is inside the polygon
      if (isPointInPolygon(cellCenter.lat, cellCenter.lon, polygon)) {
        cells.push({
          id: `${lat.toFixed(6)}_${lon.toFixed(6)}`,
          center: cellCenter,
          bounds: {
            south: lat,
            north: lat + latStep,
            west: lon,
            east: lon + lonStep
          }
        });
      }
    }
  }

  return cells;
}

function loadProgress() {
  if (existsSync(PROGRESS_FILE)) {
    const data = readFileSync(PROGRESS_FILE, 'utf-8');
    return JSON.parse(data);
  }
  return { completedCells: [], results: [] };
}

function saveProgress(progress) {
  writeFileSync(PROGRESS_FILE, JSON.stringify(progress, null, 2));
}

async function searchGoogleMaps(page, lat, lon, searchTerm) {
  const results = [];

  // Navigate to Google Maps centered on the cell
  const url = `https://www.google.com/maps/search/${encodeURIComponent(searchTerm)}/@${lat},${lon},17z`;
  await page.goto(url, { waitUntil: 'networkidle2', timeout: 60000 });

  await sleep(randomDelay());

  // Wait for results to load - try multiple selectors
  const feedSelectors = [
    '[role="feed"]',
    'div[aria-label*="Results"]',
    '.m6QErb[aria-label]'
  ];

  let feedFound = false;
  for (const selector of feedSelectors) {
    try {
      await page.waitForSelector(selector, { timeout: 5000 });
      feedFound = true;
      break;
    } catch {
      continue;
    }
  }

  if (!feedFound) {
    console.log('No results panel found, might be no results');
    return results;
  }

  // Scroll to load more results
  let previousCount = 0;
  let sameCountTries = 0;
  const maxScrollAttempts = 10;

  for (let i = 0; i < maxScrollAttempts; i++) {
    // Scroll the results panel - try multiple methods
    await page.evaluate(() => {
      // Try different scroll containers
      const scrollContainers = [
        document.querySelector('[role="feed"]'),
        document.querySelector('.m6QErb[aria-label]'),
        document.querySelector('div[aria-label*="Results"]')
      ];
      for (const container of scrollContainers) {
        if (container) {
          container.scrollBy(0, 500);
          break;
        }
      }
    });

    await sleep(1000 + Math.random() * 1000);

    // Count current results
    const currentCount = await page.evaluate(() => {
      const items = document.querySelectorAll('a.hfpxzc');
      return items.length;
    });

    if (currentCount === previousCount) {
      sameCountTries++;
      if (sameCountTries >= 3) break;
    } else {
      sameCountTries = 0;
    }
    previousCount = currentCount;
  }

  // Extract basic results from search listing
  const basicResults = await page.evaluate(() => {
    const placeLinks = document.querySelectorAll('a.hfpxzc');
    const data = [];
    const seenNames = new Set();

    placeLinks.forEach(link => {
      const href = link.getAttribute('href') || '';
      const name = link.getAttribute('aria-label') || '';

      const latMatch = href.match(/!3d(-?\d+\.\d+)/);
      const lonMatch = href.match(/!4d(-?\d+\.\d+)/);
      const placeIdMatch = href.match(/0x[0-9a-f]+:0x[0-9a-f]+/i);
      const placeId = placeIdMatch ? placeIdMatch[0] : null;

      if (name && latMatch && lonMatch && !seenNames.has(name)) {
        seenNames.add(name);
        data.push({
          name: name,
          lat: parseFloat(latMatch[1]),
          lon: parseFloat(lonMatch[1]),
          placeId: placeId
        });
      }
    });

    return data;
  });

  // Now visit each place to get address and neighborhood
  console.log(`  Extracting details for ${basicResults.length} places...`);
  const enrichedResults = [];

  for (let i = 0; i < basicResults.length; i++) {
    const place = basicResults[i];
    console.log(`    [${i + 1}/${basicResults.length}] ${place.name}`);

    // Get address and neighborhood from detail panel
    const details = await extractPlaceDetails(page, i);

    enrichedResults.push({
      ...place,
      address: details.address,
      neighborhood: details.neighborhood
    });

    // Delay between detail page visits
    await sleep(randomDelay());
  }

  return enrichedResults;
}

async function runGmapsScraper() {
  console.log('Loading polygon from KMZ...');
  const polygon = await getPolygon();
  const bbox = await getBoundingBox();
  console.log('Bounding box:', bbox);

  // Generate grid cells
  const cells = generateGridCells(bbox, polygon, GRID_SIZE_METERS);
  console.log(`Generated ${cells.length} grid cells inside the polygon`);

  // Load progress
  let progress = loadProgress();
  const completedSet = new Set(progress.completedCells);
  const remainingCells = cells.filter(c => !completedSet.has(c.id));
  console.log(`Progress: ${progress.completedCells.length}/${cells.length} cells completed`);
  console.log(`Remaining: ${remainingCells.length} cells to process`);

  if (remainingCells.length === 0) {
    console.log('All cells already processed! Writing final results...');
    await writeResults(progress.results);
    return;
  }

  // Launch browser
  console.log('Launching browser...');
  const browser = await puppeteer.launch({
    headless: false, // Use visible browser for debugging
    args: ['--lang=es-CO', '--no-sandbox', '--disable-setuid-sandbox']
  });

  const page = await browser.newPage();
  await page.setViewport({ width: 1280, height: 800 });
  await page.setExtraHTTPHeaders({
    'Accept-Language': 'es-CO,es;q=0.9'
  });

  const seenPlaceIds = new Set(progress.results.map(r => r.placeId).filter(Boolean));

  try {
    for (let i = 0; i < remainingCells.length; i++) {
      const cell = remainingCells[i];
      console.log(`\nProcessing cell ${i + 1}/${remainingCells.length}: ${cell.id}`);
      console.log(`Center: ${cell.center.lat}, ${cell.center.lon}`);

      try {
        const results = await searchGoogleMaps(
          page,
          cell.center.lat,
          cell.center.lon,
          SEARCH_TERM
        );

        // Filter results inside polygon and deduplicate
        let newResults = 0;
        for (const result of results) {
          if (isPointInPolygon(result.lat, result.lon, polygon)) {
            if (result.placeId && !seenPlaceIds.has(result.placeId)) {
              seenPlaceIds.add(result.placeId);
              progress.results.push({
                name: result.name,
                address: result.address || '',
                neighborhood: result.neighborhood || '',
                lat: result.lat,
                lon: result.lon,
                source: 'gmaps'
              });
              newResults++;
            } else if (!result.placeId) {
              // No placeId, add anyway (might be duplicate)
              progress.results.push({
                name: result.name,
                address: result.address || '',
                neighborhood: result.neighborhood || '',
                lat: result.lat,
                lon: result.lon,
                source: 'gmaps'
              });
              newResults++;
            }
          }
        }

        console.log(`Found ${results.length} results, ${newResults} new unique results`);

        // Mark cell as completed
        progress.completedCells.push(cell.id);
        saveProgress(progress);

        // Random delay between cells
        await sleep(randomDelay());

      } catch (error) {
        console.error(`Error processing cell ${cell.id}:`, error.message);
        // Continue to next cell
      }
    }
  } finally {
    await browser.close();
  }

  // Write final results
  await writeResults(progress.results);
}

async function writeResults(results) {
  const csvWriter = createObjectCsvWriter({
    path: OUTPUT_FILE,
    header: [
      { id: 'name', title: 'name' },
      { id: 'address', title: 'address' },
      { id: 'neighborhood', title: 'neighborhood' },
      { id: 'lat', title: 'lat' },
      { id: 'lon', title: 'lon' },
      { id: 'source', title: 'source' }
    ]
  });

  await csvWriter.writeRecords(results);
  console.log(`\nWrote ${results.length} results to ${OUTPUT_FILE}`);
}

// Run if executed directly
runGmapsScraper().catch(console.error);
