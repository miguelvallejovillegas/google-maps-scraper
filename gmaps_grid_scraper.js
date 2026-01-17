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

  // Extract results using correct selectors for current Google Maps
  const extractedResults = await page.evaluate(() => {
    // Find all place links (class hfpxzc is used for place result links)
    const placeLinks = document.querySelectorAll('a.hfpxzc');
    const data = [];
    const seenNames = new Set();

    placeLinks.forEach(link => {
      const href = link.getAttribute('href') || '';

      // Get name from aria-label
      const name = link.getAttribute('aria-label') || '';

      // Extract coordinates from href - format is !3d{lat}!4d{lon}
      const latMatch = href.match(/!3d(-?\d+\.\d+)/);
      const lonMatch = href.match(/!4d(-?\d+\.\d+)/);

      // Extract place ID from href (hex ID after 0x)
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

  return extractedResults;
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
                lat: result.lat,
                lon: result.lon,
                source: 'gmaps'
              });
              newResults++;
            } else if (!result.placeId) {
              // No placeId, add anyway (might be duplicate)
              progress.results.push({
                name: result.name,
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
