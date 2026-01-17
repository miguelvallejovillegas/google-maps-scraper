# Google Maps Scraper - El Poblado

Scraper híbrido para obtener unidades residenciales (edificios de apartamentos) en El Poblado, Medellín, Colombia.

## Estrategia

El proyecto utiliza una estrategia de dos fuentes para maximizar cobertura:

1. **OpenStreetMap (OSM)**: Datos gratuitos y rápidos via Overpass API
2. **Google Maps**: Grid search automatizado con Puppeteer para cubrir lo que OSM no tiene

Los resultados se deduplicam por proximidad geográfica (< 20 metros = mismo edificio).

## Resultados

| Fuente | Edificios |
|--------|-----------|
| OSM | 292 |
| Google Maps | 529 |
| Duplicados eliminados | 49 |
| **Total final** | **772** |

## Requisitos

- Node.js 18+
- npm

## Instalación

```bash
npm install
```

## Uso

### 1. Scraper de OSM
```bash
npm run osm
```
Consulta la API de Overpass para obtener edificios residenciales. Genera `osm_residential.csv`.

### 2. Scraper de Google Maps
```bash
npm run gmaps
```
Abre un navegador Chrome y busca "Apartment building" en una cuadrícula de 500x500m sobre El Poblado. Genera `gmaps_residential.csv`.

**Características:**
- Guarda progreso en `progress.json` (puede resumir si se interrumpe)
- Delays aleatorios (2-5s) para evitar bloqueos
- 74 celdas de búsqueda

### 3. Merge y deduplicación
```bash
npm run merge
```
Combina ambos CSVs y elimina duplicados por proximidad. Genera `merged_residential.csv`.

## Archivos de salida

| Archivo | Descripción |
|---------|-------------|
| `osm_residential.csv` | Resultados de OpenStreetMap |
| `gmaps_residential.csv` | Resultados de Google Maps |
| `merged_residential.csv` | Datos combinados y deduplicados |
| `progress.json` | Progreso del scraper de Google Maps |

## Formato CSV

```csv
name,lat,lon,source
Edificio Example,6.2012924,-75.5579475,osm
Torre Residencial,6.1985432,-75.5623891,gmaps
```

## Estructura del proyecto

```
├── package.json              # Dependencias
├── El Poblado.kmz           # Polígono del área (input)
├── parse_kmz.js             # Parser de KMZ/KML
├── fetch_osm_buildings.js   # Scraper de OSM
├── gmaps_grid_scraper.js    # Scraper de Google Maps
├── merge_data.js            # Script de merge
└── debug_selectors.js       # Utilidad de debug
```

## Dependencias principales

- `puppeteer` - Automatización de Chrome
- `axios` - HTTP requests para OSM
- `@turf/turf` - Operaciones geoespaciales
- `@tmcw/togeojson` - Conversión KML a GeoJSON
- `csv-writer` / `csv-parser` - Manejo de CSV

## Notas

- El scraper de Google Maps usa `headless: false` para debugging. Cambiar a `true` para ejecución sin UI.
- Los selectores de Google Maps pueden cambiar. Si deja de funcionar, usar `debug_selectors.js` para inspeccionar la estructura actual.
- El área de búsqueda se define por el archivo `El Poblado.kmz`.

## Licencia

MIT
