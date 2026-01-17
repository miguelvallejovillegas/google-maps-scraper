import { readFileSync } from 'fs';
import JSZip from 'jszip';
import { kml } from '@tmcw/togeojson';
import { DOMParser } from '@xmldom/xmldom';
import * as turf from '@turf/turf';

const KMZ_PATH = './El Poblado.kmz';

export async function parseKMZ(kmzPath = KMZ_PATH) {
  const kmzBuffer = readFileSync(kmzPath);
  const zip = await JSZip.loadAsync(kmzBuffer);

  // Find the KML file inside the KMZ
  const kmlFileName = Object.keys(zip.files).find(name => name.endsWith('.kml'));
  if (!kmlFileName) {
    throw new Error('No KML file found inside KMZ');
  }

  const kmlContent = await zip.files[kmlFileName].async('string');
  const kmlDom = new DOMParser().parseFromString(kmlContent);
  const geojson = kml(kmlDom);

  return geojson;
}

export async function getPolygon(kmzPath = KMZ_PATH) {
  const geojson = await parseKMZ(kmzPath);

  // Find the first polygon or multipolygon feature
  let polygonFeature = geojson.features.find(f =>
    f.geometry.type === 'Polygon' || f.geometry.type === 'MultiPolygon'
  );

  // If no polygon, try to convert a LineString to a Polygon
  if (!polygonFeature) {
    const lineFeature = geojson.features.find(f => f.geometry.type === 'LineString');
    if (lineFeature) {
      const coords = lineFeature.geometry.coordinates;
      // Ensure the polygon is closed (first point equals last point)
      const closedCoords = coords[0][0] === coords[coords.length - 1][0] &&
                          coords[0][1] === coords[coords.length - 1][1]
        ? coords
        : [...coords, coords[0]];

      polygonFeature = {
        type: 'Feature',
        properties: lineFeature.properties,
        geometry: {
          type: 'Polygon',
          coordinates: [closedCoords]
        }
      };
    }
  }

  if (!polygonFeature) {
    throw new Error('No polygon or LineString found in KMZ file');
  }

  return polygonFeature;
}

export async function getBoundingBox(kmzPath = KMZ_PATH) {
  const polygon = await getPolygon(kmzPath);
  const bbox = turf.bbox(polygon);
  // bbox returns [minLon, minLat, maxLon, maxLat]
  return {
    south: bbox[1],
    west: bbox[0],
    north: bbox[3],
    east: bbox[2]
  };
}

export function isPointInPolygon(lat, lon, polygon) {
  const point = turf.point([lon, lat]);
  return turf.booleanPointInPolygon(point, polygon);
}

// Test if run directly
if (import.meta.url === `file://${process.argv[1]}`) {
  try {
    const polygon = await getPolygon();
    const bbox = await getBoundingBox();
    console.log('Polygon loaded successfully!');
    console.log('Bounding box:', bbox);
    console.log('Polygon type:', polygon.geometry.type);
    console.log('Number of coordinates:', polygon.geometry.coordinates[0].length);
  } catch (error) {
    console.error('Error:', error.message);
  }
}
