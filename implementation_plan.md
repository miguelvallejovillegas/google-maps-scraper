# Plan de Scraping de Unidades Residenciales en El Poblado

## Objetivo
Obtener un listado detallado (CSV) de todas las unidades residenciales ("Apartment building") en El Poblado, Medellín, optimizando costos y uso de tokens.

## Estrategia: "Hybrid Bootstrap"
Para minimizar el "token intensity" y maximizar la cobertura, usaremos una estrategia de dos pasos:

1.  **Bootstrap con OpenStreetMap (OSM)**: Es gratuito, no requiere tokens de LLM para ejecución continua y es extremadamente rápido. El Poblado tiene buena cobertura en OSM. Data: Lat/Lon, Nombre, Tipo.
2.  **Grid Search Automatizado en Google Maps**: Para cubrir lo que OSM no tenga. Usaremos un script de Puppeteer que divide el área en una cuadrícula y busca "Apartment building" en cada celda, deduplicando por ID.

## User Review Required
> [!NOTE]
> La ejecución del scraper de Google Maps (Paso 2) requiere un entorno con navegador (Puppeteer). Como agente, puedo generar y ejecutar este script en mi entorno.

## Proposed Changes

### Herramientas de Scraping
#### [NEW] [fetch_osm_buildings.js](file:///C:/Users/migue/OneDrive/Desktop/Google%20Maps%20Scraper/fetch_osm_buildings.js)
Script en Node.js para consultar la API de Overpass Turbo.
- **Input**: Bounding box aproximado de El Poblado.
- **Query**: `building=apartments`, `landuse=residential`, `name` contains "Edificio", "Torre", "Condominio".
- **Output**: `osm_residential.csv`.

#### [NEW] [gmaps_grid_scraper.js](file:///C:/Users/migue/OneDrive/Desktop/Google%20Maps%20Scraper/gmaps_grid_scraper.js)
Script de Puppeteer optimizado.
- **Grid Logic**: Divide el área en celdas de 500x500 metros.
- **Search**: "Apartment building" en el centro de cada celda.
- **Scroll**: Auto-scroll para capturar hasta 120 resultados por celda.
- **Human-like behavior**: Delays aleatorios para evitar bloqueos agresivos.
- **Output**: `gmaps_residential.csv`.

#### [NEW] [merge_data.js](file:///C:/Users/migue/OneDrive/Desktop/Google%20Maps%20Scraper/merge_data.js)
Unifica ambos CSVs basandose en proximidad geográfica (e.g., misma ubicación < 20 metros) para eliminar duplicados.

## Verification Plan

### Automated Tests
- Ejecutar `fetch_osm_buildings.js` y verificar que el CSV resultante tenga > 50 entradas (prueba de humo).
- Ejecutar `gmaps_grid_scraper.js` en una sola celda (test mode) para verificar selectores CSS.

### Manual Verification
- Abrir `merged_residential.csv`.
- Verificar aleatoriamente 5 coordenadas en Google Maps para confirmar que son edificios residenciales.
