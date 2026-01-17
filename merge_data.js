import { createReadStream, existsSync } from 'fs';
import { createObjectCsvWriter } from 'csv-writer';
import csvParser from 'csv-parser';
import * as turf from '@turf/turf';

const OSM_FILE = './osm_residential.csv';
const GMAPS_FILE = './gmaps_residential.csv';
const OUTPUT_FILE = './merged_residential.csv';
const DUPLICATE_THRESHOLD_METERS = 20;

async function readCSV(filePath) {
  return new Promise((resolve, reject) => {
    const results = [];
    if (!existsSync(filePath)) {
      console.log(`File not found: ${filePath}`);
      resolve([]);
      return;
    }

    createReadStream(filePath)
      .pipe(csvParser())
      .on('data', (data) => results.push(data))
      .on('end', () => resolve(results))
      .on('error', reject);
  });
}

function calculateDistance(lat1, lon1, lat2, lon2) {
  const point1 = turf.point([lon1, lat1]);
  const point2 = turf.point([lon2, lat2]);
  return turf.distance(point1, point2, { units: 'meters' });
}

function isDuplicate(building, existingBuildings, thresholdMeters) {
  const lat = parseFloat(building.lat);
  const lon = parseFloat(building.lon);

  for (const existing of existingBuildings) {
    const distance = calculateDistance(
      lat, lon,
      parseFloat(existing.lat), parseFloat(existing.lon)
    );
    if (distance < thresholdMeters) {
      return true;
    }
  }
  return false;
}

async function mergeData() {
  console.log('Reading OSM data...');
  const osmData = await readCSV(OSM_FILE);
  console.log(`Read ${osmData.length} records from OSM`);

  console.log('Reading Google Maps data...');
  const gmapsData = await readCSV(GMAPS_FILE);
  console.log(`Read ${gmapsData.length} records from Google Maps`);

  // Start with OSM data as base (it's more reliable)
  const mergedData = [...osmData];
  let addedFromGmaps = 0;
  let duplicatesSkipped = 0;

  console.log('Merging and deduplicating...');

  // Add Google Maps results that are not duplicates
  for (const gmapsBuilding of gmapsData) {
    if (!isDuplicate(gmapsBuilding, mergedData, DUPLICATE_THRESHOLD_METERS)) {
      mergedData.push(gmapsBuilding);
      addedFromGmaps++;
    } else {
      duplicatesSkipped++;
    }
  }

  console.log(`\nMerge summary:`);
  console.log(`- OSM buildings: ${osmData.length}`);
  console.log(`- Google Maps buildings: ${gmapsData.length}`);
  console.log(`- Added from Google Maps (unique): ${addedFromGmaps}`);
  console.log(`- Duplicates skipped: ${duplicatesSkipped}`);
  console.log(`- Total merged: ${mergedData.length}`);

  // Write merged CSV
  const csvWriter = createObjectCsvWriter({
    path: OUTPUT_FILE,
    header: [
      { id: 'name', title: 'name' },
      { id: 'lat', title: 'lat' },
      { id: 'lon', title: 'lon' },
      { id: 'source', title: 'source' }
    ]
  });

  await csvWriter.writeRecords(mergedData);
  console.log(`\nWrote ${mergedData.length} buildings to ${OUTPUT_FILE}`);

  return mergedData;
}

// Run if executed directly
mergeData().catch(console.error);
