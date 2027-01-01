"use client";

import { useEffect, useRef, useState } from "react";
import L from "leaflet";
import "leaflet/dist/leaflet.css";
import { motion } from "framer-motion";
import { X, Layers } from "lucide-react";
import { fetchCurrentAndForecastByCoords } from "../utils/api";
import { WeatherUnit, WeatherData } from "../types/weather";
import {
  compassWord,
  convertTemp,
  convertWindSpeed,
  describeCondition,
} from "../utils/weather";

interface WeatherMapModalProps {
  unit: WeatherUnit;
  initialCoords?: { lat: number; lon: number };
  onClose: () => void;
  onSelectLocation: (lat: number, lon: number) => void;
}

type BaseMapKey = "streets" | "satellite";
type OverlayKey = "temperature" | "wind" | "rain";

interface GridPoint {
  lat: number;
  lon: number;
  temp: number;
  windSpeed: number;
  windDir: number;
}

const OSM_ATTRIBUTION =
  '&copy; <a href="https://www.openstreetmap.org/copyright" target="_blank" rel="noreferrer">OpenStreetMap</a> contributors';
const ESRI_ATTRIBUTION =
  'Tiles &copy; <a href="https://www.esri.com" target="_blank" rel="noreferrer">Esri</a> &mdash; Source: Esri, Maxar, Earthstar Geographics';
const RAINVIEWER_ATTRIBUTION =
  'Rain radar <a href="https://www.rainviewer.com" target="_blank" rel="noreferrer">RainViewer</a>';

function gridStepForZoom(zoom: number): number {
  if (zoom <= 3) return 10;
  if (zoom === 4) return 6;
  if (zoom === 5) return 4;
  if (zoom === 6) return 2;
  if (zoom === 7) return 1.25;
  if (zoom === 8) return 0.7;
  if (zoom === 9) return 0.4;
  return 0.2;
}

function escapeHtml(value: string): string {
  return value.replace(/[&<>"']/g, (char) => {
    const map: Record<string, string> = {
      "&": "&amp;",
      "<": "&lt;",
      ">": "&gt;",
      '"': "&quot;",
      "'": "&#39;",
    };
    return map[char];
  });
}

function formatTemp(celsius: number, unit: WeatherUnit): string {
  return `${convertTemp(celsius, unit)}°${unit}`;
}

function formatWind(kmh: number, unit: WeatherUnit): string {
  const wind = convertWindSpeed(kmh, unit);
  return `${Math.round(wind.value)} ${wind.label}`;
}

function tempColor(temp: number): string {
  if (temp <= -20) return "#38006d";
  if (temp <= -10) return "#2b4aed";
  if (temp <= 0) return "#00b8ff";
  if (temp <= 10) return "#00d47a";
  if (temp <= 20) return "#ffdd33";
  if (temp <= 30) return "#ff9a1f";
  if (temp <= 40) return "#ff4d2e";
  return "#a10d00";
}

function windSpeedColor(kmh: number): string {
  if (kmh < 10) return "#65a30d";
  if (kmh < 25) return "#38bdf8";
  if (kmh < 40) return "#2563eb";
  if (kmh < 60) return "#d946ef";
  if (kmh < 85) return "#f59e0b";
  return "#ef4444";
}

function buildWindHtml(dirDeg: number, color: string): string {
  const rot = dirDeg > 180 ? dirDeg - 360 : dirDeg;
  return `
    <span style="display:inline-block;transform:rotate(${rot}deg);color:${color};font-size:15px;line-height:1;text-shadow:0 0 2px rgba(0,0,0,0.8)">
      ↑
    </span>
  `;
}

function buildWeatherPopupHtml(weather: WeatherData, unit: WeatherUnit): string {
  const loc = weather.location;
  const c = weather.weather;
  const place = [loc.name, loc.admin1, loc.country].filter(Boolean).join(", ");
  return `
    <div class="wm-popup">
      <p class="wm-popup__place">${escapeHtml(place || "Selected location")}</p>
      <p class="wm-popup__temp">
        <strong>${formatTemp(c.temperature, unit)}</strong>
        <span class="wm-popup__cond">${escapeHtml(describeCondition(c.condition) || "Current conditions")}</span>
      </p>
      <dl class="wm-popup__rows">
        <div><dt>Feels like</dt><dd>${formatTemp(c.feels_like, unit)}</dd></div>
        <div><dt>Humidity</dt><dd>${c.humidity ?? "—"}%</dd></div>
        <div><dt>Wind</dt><dd>${formatWind(c.wind_speed ?? 0, unit)}${
          c.wind_direction != null
            ? ` from the ${compassWord(c.wind_direction)}`
            : ""
        }</dd></div>
      </dl>
      <button class="wm-popup__action" type="button">Show this location</button>
    </div>
  `;
}

export function WeatherMapModal({
  unit,
  initialCoords,
  onClose,
  onSelectLocation,
}: WeatherMapModalProps) {
  const mapRef = useRef<HTMLDivElement | null>(null);
  const modalRef = useRef<HTMLDivElement | null>(null);
  const closeButtonRef = useRef<HTMLButtonElement | null>(null);
  const leafletMapRef = useRef<L.Map | null>(null);
  const baseLayerRef = useRef<L.TileLayer | null>(null);
  const satelliteLayerRef = useRef<L.TileLayer | null>(null);
  const rainLayerRef = useRef<L.TileLayer | null>(null);
  const tempGroupRef = useRef<L.LayerGroup | null>(null);
  const windGroupRef = useRef<L.LayerGroup | null>(null);
  const clickMarkerRef = useRef<L.Marker | null>(null);

  const stateRef = useRef({ overlay: "temperature" as OverlayKey });
  const [overlay, setOverlayState] = useState<OverlayKey>("temperature");
  const [baseMap, setBaseMapState] = useState<BaseMapKey>("streets");
  const propsRef = useRef({ unit, initialCoords, onClose, onSelectLocation });
  const onCloseRef = useRef(onClose);

  useEffect(() => {
    propsRef.current = { unit, initialCoords, onClose, onSelectLocation };
    onCloseRef.current = onClose;
  });

  const fetchGridRef = useRef<((overlay?: OverlayKey) => void) | null>(null);
  const debounceRef = useRef<number | null>(null);

  // Dialog behavior: scroll lock, focus trap, Escape to close
  useEffect(() => {
    const previousActive = document.activeElement as HTMLElement | null;
    document.body.style.overflow = "hidden";
    const focusTimer = window.setTimeout(
      () => closeButtonRef.current?.focus(),
      50
    );

    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        e.preventDefault();
        onCloseRef.current();
        return;
      }

      if (e.key !== "Tab") return;
      const container = modalRef.current;
      if (!container) return;

      const focusable = Array.from(
        container.querySelectorAll<HTMLElement>(
          'a[href], button:not([disabled]), input:not([disabled]), [tabindex]:not([tabindex="-1"])'
        )
      ).filter((el) => el.offsetParent !== null);

      if (focusable.length === 0) {
        e.preventDefault();
        return;
      }

      const first = focusable[0];
      const last = focusable[focusable.length - 1];
      const active = document.activeElement;

      if (e.shiftKey) {
        if (active === first || !container.contains(active)) {
          e.preventDefault();
          last.focus();
        }
      } else if (active === last || !container.contains(active)) {
        e.preventDefault();
        first.focus();
      }
    };

    window.addEventListener("keydown", handleKeyDown);

    return () => {
      window.clearTimeout(focusTimer);
      window.removeEventListener("keydown", handleKeyDown);
      document.body.style.overflow = "";
      previousActive?.focus?.();
    };
  }, []);

  // Initialize the Leaflet map once
  useEffect(() => {
    const container = mapRef.current;
    if (!container) return;

    const coords = propsRef.current.initialCoords;
    const map = L.map(container, {
      center: coords ? [coords.lat, coords.lon] : [20.5937, 78.9629],
      zoom: coords ? 8 : 5,
      zoomControl: true,
      attributionControl: true,
    });
    leafletMapRef.current = map;

    const streetLayer = L.tileLayer(
      "https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png",
      { maxZoom: 19, attribution: OSM_ATTRIBUTION }
    ).addTo(map);

    const rainLayer = L.tileLayer("", {
      opacity: 0.65,
      attribution: RAINVIEWER_ATTRIBUTION,
      maxZoom: 16,
    });

    const tempGroup = L.layerGroup().addTo(map);
    const windGroup = L.layerGroup();
    tempGroupRef.current = tempGroup;
    windGroupRef.current = windGroup;
    baseLayerRef.current = streetLayer;
    const satelliteLayer = L.tileLayer(
      "https://server.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer/tile/{z}/{y}/{x}",
      { maxZoom: 19, attribution: ESRI_ATTRIBUTION }
    );
    satelliteLayerRef.current = satelliteLayer;
    rainLayerRef.current = rainLayer;

    const clearOverlays = () => {
      tempGroupRef.current?.clearLayers();
      windGroupRef.current?.clearLayers();
    };

    const renderGrid = (points: GridPoint[]) => {
      clearOverlays();
      const activeOverlay = stateRef.current.overlay;
      const activeUnit = propsRef.current.unit;

      if (activeOverlay === "rain") return;

      points.forEach((p) => {
        if (activeOverlay === "temperature") {
          const marker = L.circleMarker([p.lat, p.lon], {
            radius: 5,
            color: tempColor(p.temp),
            weight: 0,
            fillColor: tempColor(p.temp),
            fillOpacity: 0.55,
          }).bindTooltip(
            `<b>${formatTemp(p.temp, activeUnit)}</b>`
          );
          tempGroup.addLayer(marker);
        } else if (activeOverlay === "wind") {
          const color = windSpeedColor(p.windSpeed);
          const icon = L.divIcon({
            className: "wm-wind-icon",
            html: buildWindHtml(p.windDir, color),
            iconSize: [16, 16],
            iconAnchor: [8, 8],
          });
          const marker = L.marker([p.lat, p.lon], {
            interactive: false,
            icon,
          }).bindTooltip(
            `<b>${formatWind(p.windSpeed, activeUnit)}</b> from the ${compassWord(p.windDir)}`
          );
          windGroup.addLayer(marker);
        }
      });
    };

    const fetchGrid = async () => {
      const activeOverlay = stateRef.current.overlay;
      if (activeOverlay === "rain") {
        clearOverlays();
        return;
      }

      const bounds = map.getBounds();
      const step = gridStepForZoom(map.getZoom());
      const lats: number[] = [];
      const lons: number[] = [];

      const lerp = (a: number, b: number, t: number) => a + (b - a) * t;
      const latIdx = Math.max(
        4,
        Math.min(
          28,
          Math.round(bounds.getNorth() / step) -
            Math.round(bounds.getSouth() / step)
        )
      );
      const lonIdx = Math.max(
        4,
        Math.min(
          40,
          Math.round(bounds.getEast() / step) -
            Math.round(bounds.getWest() / step)
        )
      );
      const maxPoints = 480;

      for (let i = 0; i <= latIdx; i++) {
        for (let j = 0; j <= lonIdx; j++) {
          lats.push(lerp(bounds.getSouth(), bounds.getNorth(), i / latIdx));
          lons.push(lerp(bounds.getWest(), bounds.getEast(), j / lonIdx));
          if (lats.length >= maxPoints) break;
        }
        if (lats.length >= maxPoints) break;
      }

      if (lats.length === 0) return;

      try {
        const url =
          `https://api.open-meteo.com/v1/forecast?latitude=${lats.join(",")}&longitude=${lons.join(",")}` +
          `&current=temperature_2m,wind_speed_10m,wind_direction_10m&forecast_days=1&timezone=auto`;
        const res = await fetch(url);
        if (!res.ok) throw new Error("Open-Meteo grid request failed");
        const data = await res.json();

        const temps: number[] = data.current?.temperature_2m || [];
        const winds: number[] = data.current?.wind_speed_10m || [];
        const dirs: number[] = data.current?.wind_direction_10m || [];

        const points: GridPoint[] = lats.map((lat, idx) => ({
          lat,
          lon: lons[idx],
          temp: temps[idx] ?? 0,
          windSpeed: winds[idx] ?? 0,
          windDir: dirs[idx] ?? 0,
        }));

        renderGrid(points);
      } catch (err) {
        console.error("Open-Meteo grid fetch error:", err);
      }
    };
    fetchGridRef.current = fetchGrid;
    fetchGrid();

    const handleMoveEnd = () => {
      if (debounceRef.current) window.clearTimeout(debounceRef.current);
      debounceRef.current = window.setTimeout(() => {
        fetchGrid();
      }, 450);
    };
    map.on("moveend", handleMoveEnd);
    map.on("zoomend", handleMoveEnd);

    // Click on the map -> weather popup for that spot
    map.on("click", async (e: L.LeafletMouseEvent) => {
      const { lat, lng } = e.latlng;
      if (clickMarkerRef.current) {
        map.removeLayer(clickMarkerRef.current);
        clickMarkerRef.current = null;
      }
      const icon = L.divIcon({
        className: "wm-pin-icon",
        html: '<span style="display:flex;width:34px;height:34px;align-items:center;justify-content:center;background:#F2B24C;color:#0B1013;border-radius:50%;border:2px solid #0B1013;box-shadow:0 2px 10px rgba(0,0,0,0.45)"><svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2"><path d="M12 21s-7-5.3-7-11a7 7 0 0 1 14 0c0 5.7-7 11-7 11z"/><circle cx="12" cy="10" r="2.6"/></svg></span>',
        iconSize: [34, 34],
        iconAnchor: [17, 34],
      });
      const marker = L.marker([lat, lng], { icon });
      marker.addTo(map);
      clickMarkerRef.current = marker;

      const popup = L.popup({ maxWidth: 300, closeButton: true, autoClose: false })
        .setLatLng([lat, lng])
        .setContent(
          '<div class="wm-popup"><p class="wm-popup__loading">Loading weather…</p></div>'
        )
        .addTo(map);

      try {
        const { weather } = await fetchCurrentAndForecastByCoords(lat, lng);
        const content = buildWeatherPopupHtml(weather, propsRef.current.unit);
        popup.setLatLng([lat, lng]).setContent(content);
        popup.update();

        window.setTimeout(() => {
          const action = popup
            .getElement()
            ?.querySelector<HTMLButtonElement>(".wm-popup__action");
          if (!action) return;
          action.addEventListener("click", () => {
            propsRef.current.onClose();
            propsRef.current.onSelectLocation(lat, lng);
          });
        }, 0);
      } catch (err) {
        console.error("Weather popup fetch error:", err);
        popup.setContent(
          '<div class="wm-popup"><p class="wm-popup__error">We couldn&#39;t load the weather for this spot. Try again.</p></div>'
        );
        popup.update();
      }
    });

    // Radar layer population (RainViewer free API — no key)
    const loadRadar = async () => {
      try {
        const res = await fetch(
          "https://api.rainviewer.com/public/weather-maps.json",
          { cache: "no-store" }
        );
        if (!res.ok) throw new Error("RainViewer request failed");
        const data = await res.json();
        const frames = [
          ...(data?.radar?.past || []),
          ...(data?.radar?.nowcast || []),
        ];
        if (frames.length > 0) {
          const latest = frames[frames.length - 1];
          rainLayer.setUrl(
            `https://tilecache.rainviewer.com${latest.path}/256/{z}/{x}/{y}/0/1_1.png`
          );
        }
      } catch (err) {
        console.error("RainViewer radar load error:", err);
      }
    };
    loadRadar();

    return () => {
      if (debounceRef.current) window.clearTimeout(debounceRef.current);
      map.remove();
      leafletMapRef.current = null;
    };
  }, []);

  // Toggle overlays / base maps (React state drives button highlight + labels)
  const setOverlay = (nextOverlay: OverlayKey) => {
    stateRef.current.overlay = nextOverlay;
    setOverlayState(nextOverlay);
    const map = leafletMapRef.current;
    if (!map) return;

    const tempGroup = tempGroupRef.current!;
    const windGroup = windGroupRef.current!;

    if (nextOverlay === "rain") {
      map.removeLayer(tempGroup);
      map.removeLayer(windGroup);
      if (rainLayerRef.current && !map.hasLayer(rainLayerRef.current)) {
        rainLayerRef.current.addTo(map);
      }
    } else {
      if (rainLayerRef.current && map.hasLayer(rainLayerRef.current)) {
        map.removeLayer(rainLayerRef.current);
      }
      if (!map.hasLayer(tempGroup)) tempGroup.addTo(map);
      if (!map.hasLayer(windGroup)) windGroup.addTo(map);
    }
    fetchGridRef.current?.();
  };

  const setBaseMap = (base: BaseMapKey) => {
    setBaseMapState(base);
    const map = leafletMapRef.current;
    if (!map) return;
    const street = baseLayerRef.current;
    const satellite = satelliteLayerRef.current;
    if (!street || !satellite) return;

    if (base === "satellite") {
      if (map.hasLayer(street)) map.removeLayer(street);
      if (!map.hasLayer(satellite)) satellite.addTo(map);
    } else {
      if (map.hasLayer(satellite)) map.removeLayer(satellite);
      if (!map.hasLayer(street)) street.addTo(map);
    }
  };

  const baseMapButtons: { key: BaseMapKey; label: string }[] = [
    { key: "streets", label: "Streets" },
    { key: "satellite", label: "Satellite" },
  ];

  const overlayButtons: { key: OverlayKey; label: string }[] = [
    { key: "temperature", label: "Temperature" },
    { key: "wind", label: "Wind" },
    { key: "rain", label: "Rain radar" },
  ];

  const segmentClass = (isActive: boolean) =>
    `h-11 shrink-0 whitespace-nowrap rounded-md px-3.5 text-sm font-medium transition-colors ${
      isActive ? "bg-paper text-ink" : "text-mist hover:text-paper"
    }`;

  return (
    <motion.div
      ref={modalRef}
      role="dialog"
      aria-modal="true"
      aria-labelledby="weather-map-title"
      initial={{ opacity: 0 }}
      animate={{ opacity: 1 }}
      exit={{ opacity: 0 }}
      transition={{ duration: 0.2 }}
      className="fixed inset-0 z-[60] flex flex-col overscroll-contain bg-ink"
    >
      <div className="relative z-10 flex items-center justify-between gap-3 border-b border-line bg-shell px-4 py-3 sm:px-5">
        <div className="flex min-w-0 items-center gap-3">
          <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-lg border border-line text-mist">
            <Layers className="h-4 w-4" aria-hidden="true" />
          </div>
          <div className="min-w-0">
            <h2
              id="weather-map-title"
              className="text-base font-semibold text-paper"
            >
              Weather map
            </h2>
            <p className="text-sm text-mist">
              Tap anywhere on the map to see the weather there.
            </p>
          </div>
        </div>

        <button
          ref={closeButtonRef}
          type="button"
          onClick={onClose}
          aria-label="Close weather map"
          className="flex h-11 w-11 shrink-0 items-center justify-center rounded-lg border border-line text-mist transition-colors hover:bg-white/5 hover:text-paper"
        >
          <X className="h-5 w-5" aria-hidden="true" />
        </button>
      </div>

      {/* Layer controls */}
      <div className="relative z-10 flex flex-col gap-2 overflow-x-auto border-b border-line bg-shell px-4 py-3 sm:flex-row sm:flex-wrap sm:items-center sm:gap-x-5 sm:px-5">
        <div className="flex shrink-0 items-center gap-2">
          <span
            id="map-style-label"
            className="w-12 shrink-0 text-sm text-mist"
          >
            Map
          </span>
          <div
            role="group"
            aria-labelledby="map-style-label"
            className="flex shrink-0 items-center gap-0.5 rounded-lg border border-line bg-ink p-0.5"
          >
            {baseMapButtons.map((base) => (
              <button
                key={base.key}
                type="button"
                onClick={() => setBaseMap(base.key)}
                aria-pressed={baseMap === base.key}
                className={segmentClass(baseMap === base.key)}
              >
                {base.label}
              </button>
            ))}
          </div>
        </div>

        <div className="flex shrink-0 items-center gap-2">
          <span
            id="weather-layer-label"
            className="w-12 shrink-0 text-sm text-mist"
          >
            Show
          </span>
          <div
            role="group"
            aria-labelledby="weather-layer-label"
            className="flex shrink-0 items-center gap-0.5 rounded-lg border border-line bg-ink p-0.5"
          >
            {overlayButtons.map((o) => (
              <button
                key={o.key}
                type="button"
                onClick={() => setOverlay(o.key)}
                aria-pressed={overlay === o.key}
                className={segmentClass(overlay === o.key)}
              >
                {o.label}
              </button>
            ))}
          </div>
        </div>
      </div>

      {/* Leaflet map */}
      <div className="relative min-h-0 flex-1">
        <div ref={mapRef} className="absolute inset-0 h-full w-full" />

        {overlay !== "rain" && (
          <div className="pointer-events-none absolute right-3 top-3 z-[500] rounded-md border border-line bg-ink/90 px-3 py-2 text-xs text-mist backdrop-blur-sm">
            {overlay === "temperature" ? (
              <div className="flex items-center gap-2">
                <span>Cold</span>
                <span
                  aria-hidden="true"
                  className="wm-legend-temp h-1.5 w-24 rounded-full"
                />
                <span>Hot</span>
              </div>
            ) : (
              <div className="space-y-1">
                <div className="flex items-center gap-2">
                  <span>Calm</span>
                  <span
                    aria-hidden="true"
                    className="wm-legend-wind h-1.5 w-24 rounded-full"
                  />
                  <span>Strong</span>
                </div>
                <p className="text-center">Arrows show wind</p>
              </div>
            )}
          </div>
        )}
      </div>
    </motion.div>
  );
}
