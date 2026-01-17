import axios from 'axios';
import { createObjectCsvWriter } from 'csv-writer';
import { getBoundingBox, getPolygon, isPointInPolygon } from './parse_kmz.js';

const OVERPASS_ENDPOINTS = [
  'https://overpass-api.de/api/interpreter',
  'https://overpass.kumi.systems/api/interpreter',
  'https://z.overpass-api.de/api/interpreter'
];
const OUTPUT_FILE = './osm_residential.csv';
const MAX_RETRIES = 3;
const RETRY_DELAY = 5000;

async function buildOverpassQuery(bbox) {
  // Query for apartments, residential buildings, and named buildings
  const query = `
[out:json][timeout:120];
(
  // Buildings tagged as apartments
  way["building"="apartments"](${bbox.south},${bbox.west},${bbox.north},${bbox.east});
  node["building"="apartments"](${bbox.south},${bbox.west},${bbox.north},${bbox.east});

  // Buildings tagged as residential
  way["building"="residential"](${bbox.south},${bbox.west},${bbox.north},${bbox.east});
  node["building"="residential"](${bbox.south},${bbox.west},${bbox.north},${bbox.east});

  // Named buildings with residential keywords
  way["building"]["name"~"Edificio|Torre|Condominio|Apartamentos|Residencias",i](${bbox.south},${bbox.west},${bbox.north},${bbox.east});
  node["building"]["name"~"Edificio|Torre|Condominio|Apartamentos|Residencias",i](${bbox.south},${bbox.west},${bbox.north},${bbox.east});
);
out center;
`;
  return query;
}

function getCenter(element) {
  if (element.center) {
    return { lat: element.center.lat, lon: element.center.lon };
  }
  if (element.lat && element.lon) {
    return { lat: element.lat, lon: element.lon };
  }
  return null;
}

async function sleep(ms) {
  return new Promise(resolve => setTimeout(resolve, ms));
}

async function queryOverpassWithRetry(query) {
  for (let attempt = 0; attempt < MAX_RETRIES; attempt++) {
    for (const endpoint of OVERPASS_ENDPOINTS) {
      try {
        console.log(`Trying ${endpoint} (attempt ${attempt + 1}/${MAX_RETRIES})...`);
        const response = await axios.post(endpoint, query, {
          headers: { 'Content-Type': 'text/plain' },
          timeout: 180000 // 3 minutes timeout
        });
        // Validate response has expected structure
        if (response.data && Array.isArray(response.data.elements)) {
          return response.data;
        } else {
          console.log(`Invalid response format from ${endpoint}`);
          continue;
        }
      } catch (error) {
        console.log(`Error with ${endpoint}: ${error.message}`);
        if (error.response?.status === 504 || error.response?.status === 429) {
          console.log('Server busy, trying next endpoint...');
        }
        continue;
      }
    }
    if (attempt < MAX_RETRIES - 1) {
      console.log(`All endpoints failed. Waiting ${RETRY_DELAY / 1000}s before retry...`);
      await sleep(RETRY_DELAY);
    }
  }
  throw new Error('All Overpass API endpoints failed after maximum retries');
}

async function fetchOSMBuildings() {
  console.log('Loading polygon from KMZ...');
  const polygon = await getPolygon();
  const bbox = await getBoundingBox();
  console.log('Bounding box:', bbox);

  console.log('Querying Overpass API...');
  const query = await buildOverpassQuery(bbox);

  const data = await queryOverpassWithRetry(query);
  const elements = data.elements;
  console.log(`Found ${elements.length} elements from OSM`);

  // Filter and transform results
  const buildings = [];
  const seenIds = new Set();

  for (const element of elements) {
    const center = getCenter(element);
    if (!center) continue;

    // Check if inside polygon
    if (!isPointInPolygon(center.lat, center.lon, polygon)) {
      continue;
    }

    // Deduplicate by OSM ID
    const id = `${element.type}/${element.id}`;
    if (seenIds.has(id)) continue;
    seenIds.add(id);

    const name = element.tags?.name ||
                 element.tags?.['addr:housename'] ||
                 `Unnamed ${element.tags?.building || 'building'}`;

    buildings.push({
      name: name,
      lat: center.lat,
      lon: center.lon,
      source: 'osm'
    });
  }

  console.log(`Filtered to ${buildings.length} buildings inside polygon`);

  // Write to CSV
  const csvWriter = createObjectCsvWriter({
    path: OUTPUT_FILE,
    header: [
      { id: 'name', title: 'name' },
      { id: 'lat', title: 'lat' },
      { id: 'lon', title: 'lon' },
      { id: 'source', title: 'source' }
    ]
  });

  await csvWriter.writeRecords(buildings);
  console.log(`Wrote ${buildings.length} buildings to ${OUTPUT_FILE}`);

  return buildings;
}

// Run if executed directly
fetchOSMBuildings().catch(console.error);
