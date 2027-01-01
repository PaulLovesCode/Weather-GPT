"use client";

import { useEffect, useState, useRef } from "react";
import { motion, AnimatePresence, MotionConfig } from "framer-motion";
import { AlertCircle, LocateFixed } from "lucide-react";
import { WeatherBackground } from "./components/WeatherBackground";
import { WeatherHeader } from "./components/WeatherHeader";
import { CurrentWeatherCard } from "./components/CurrentWeatherCard";
import { WeatherCompanion } from "./components/WeatherCompanion";
import { WeatherMetricsGrid } from "./components/WeatherMetricsGrid";
import { ForecastSection } from "./components/ForecastSection";
import { WeatherGPTDrawer } from "./components/WeatherGPTDrawer";
import dynamic from "next/dynamic";

const WeatherMapModal = dynamic(
  () => import("./components/WeatherMapModal").then((m) => m.WeatherMapModal),
  { ssr: false }
);
import { WeatherSkeleton } from "./components/WeatherSkeleton";
import {
  WeatherData,
  ForecastDay,
  HourlyPoint,
  ForecastResponse,
  ChatMessage,
  WeatherUnit,
} from "./types/weather";
import {
  fetchCurrentAndForecastByCity,
  fetchCurrentAndForecastByCoords,
  fetchIpLocation,
  postChatMessage,
} from "./utils/api";
import { getFriendlyWeatherError } from "./utils/weather";

const WEATHER_CACHE_KEY = "atmosphere_weather_cache";
const COORDS_CACHE_KEY = "atmosphere_coords_cache";
const CACHE_TTL = 15 * 60 * 1000;

interface CachedWeather {
  ts: number;
  data: { weather: WeatherData; forecast: ForecastResponse };
}

interface CachedCoords {
  lat: number;
  lon: number;
  ts: number;
}

type RetryTarget =
  | { type: "city"; city: string }
  | { type: "coords"; lat: number; lon: number }
  | null;

function readWeatherCache(): CachedWeather | null {
  try {
    const raw = localStorage.getItem(WEATHER_CACHE_KEY);
    if (!raw) return null;
    const cached = JSON.parse(raw) as CachedWeather;
    return Date.now() - cached.ts < CACHE_TTL ? cached : null;
  } catch {
    return null;
  }
}

function writeWeatherCache(data: {
  weather: WeatherData;
  forecast: ForecastResponse;
}) {
  try {
    localStorage.setItem(
      WEATHER_CACHE_KEY,
      JSON.stringify({ ts: Date.now(), data })
    );
  } catch {
    // Ignore cache write error
  }
}

function readCoordsCache(): CachedCoords | null {
  try {
    const raw = localStorage.getItem(COORDS_CACHE_KEY);
    if (!raw) return null;
    const cached = JSON.parse(raw) as CachedCoords;
    return Date.now() - cached.ts < CACHE_TTL ? cached : null;
  } catch {
    return null;
  }
}

function writeCoordsCache(lat: number, lon: number) {
  try {
    localStorage.setItem(
      COORDS_CACHE_KEY,
      JSON.stringify({ lat, lon, ts: Date.now() })
    );
  } catch {
    // Ignore cache write error
  }
}

export default function Home() {
  const [city, setCity] = useState("");
  const [unit, setUnit] = useState<WeatherUnit>(() => {
    try {
      const stored = localStorage.getItem("atmosphere_unit");
      return stored === "C" || stored === "F" ? stored : "C";
    } catch {
      return "C";
    }
  });
  const [loading, setLoading] = useState(false);
  const [locationLoading, setLocationLoading] = useState(true);
  const [weather, setWeather] = useState<WeatherData | null>(null);
  const [forecast, setForecast] = useState<ForecastDay[]>([]);
  const [hourly, setHourly] = useState<HourlyPoint[]>([]);
  const [error, setError] = useState("");
  const [locationNotice, setLocationNotice] = useState("");
  const [retryTarget, setRetryTarget] = useState<RetryTarget>(null);
  const initialLocationRequested = useRef(false);

  const [chatMessages, setChatMessages] = useState<ChatMessage[]>([]);
  const [chatLoading, setChatLoading] = useState(false);
  const [isChatOpen, setIsChatOpen] = useState(false);
  const [isMapOpen, setIsMapOpen] = useState(false);
  const [previousLocation, setPreviousLocation] = useState<string | null>(null);

  const activeAbortController = useRef<AbortController | null>(null);

  // Restore cached weather instantly on mount (stale-while-revalidate)
  useEffect(() => {
    const cached = readWeatherCache();
    if (cached && cached.data.weather) {
      // Reading from localStorage and feeding the store on mount is the
      // sanctioned external-system sync; covered intentionally.
      // eslint-disable-next-line react-hooks/set-state-in-effect
      setWeather(cached.data.weather);
      setForecast(cached.data.forecast.forecast || []);
      setHourly(cached.data.forecast.hourly || []);
      if (cached.data.weather.location?.name) {
        setPreviousLocation(cached.data.weather.location.name);
      }
      setLoading(false);
    }

    if (!initialLocationRequested.current) {
      initialLocationRequested.current = true;
      getCurrentLocation();
    }
  }, []);

  const handleSetUnit = (newUnit: WeatherUnit) => {
    setUnit(newUnit);
    try {
      localStorage.setItem("atmosphere_unit", newUnit);
    } catch {
      // Ignore localStorage write error
    }
  };

  function getCurrentLocation() {
    setLocationNotice("");

    if (activeAbortController.current) {
      activeAbortController.current.abort();
    }
    const controller = new AbortController();
    activeAbortController.current = controller;

    const cachedCoords = readCoordsCache();

    const applyCoords = async (
      latitude: number,
      longitude: number,
      options: { approximate?: boolean; sourceName?: string } = {}
    ) => {
      try {
        const { weather: wData, forecast: fData } =
          await fetchCurrentAndForecastByCoords(
            latitude,
            longitude,
            controller.signal
          );
        if (controller.signal.aborted) return;

        writeCoordsCache(latitude, longitude);
        writeWeatherCache({ weather: wData, forecast: fData });

        setWeather(wData);
        setForecast(fData.forecast || []);
        setHourly(fData.hourly || []);

        if (options.approximate) {
          const place =
            wData.location?.name || options.sourceName || "your area";
          setLocationNotice(
            `Showing weather near ${place} based on your network location. Allow location access or search for a city for exact results.`
          );
        }

        if (wData.location?.name) {
          setPreviousLocation(wData.location.name);
        }
      } catch (err: unknown) {
        if (err instanceof Error && err.name === "AbortError") return;
        console.error("Coordinate fetch error:", err);
        setLocationNotice(
          options.approximate
            ? "Couldn't load weather for your approximate location. Please search for a city."
            : "Your location was found, but the weather service couldn't load it. Please try again."
        );
      } finally {
        if (!controller.signal.aborted) {
          setLoading(false);
          setLocationLoading(false);
        }
      }
    };

    const fallbackToIpLocation = async (geoNotice: string) => {
      setLoading(true);
      try {
        const ipLocation = await fetchIpLocation(controller.signal);
        if (controller.signal.aborted) return;
        await applyCoords(ipLocation.latitude, ipLocation.longitude, {
          approximate: true,
          sourceName: ipLocation.name,
        });
      } catch (err: unknown) {
        if (err instanceof Error && err.name === "AbortError") return;
        console.error("IP location fallback error:", err);
        if (cachedCoords) {
          setLocationNotice(
            "Couldn't determine your location. Showing your last known location — search for a city if that isn't right."
          );
          setLocationLoading(false);
          return;
        }
        setLocationNotice(
          `${geoNotice} Showing London — search for a city for your local weather.`
        );
        setLocationLoading(false);
        setLoading(false);
        searchWeather("London", true);
      }
    };

    setLocationLoading(true);
    if (cachedCoords) {
      setLoading(false);
      applyCoords(cachedCoords.lat, cachedCoords.lon);
    } else {
      setLoading(true);
    }

    const handleNoPreciseLocation = (notice: string) => {
      if (cachedCoords) {
        setLocationLoading(false);
        setLocationNotice(
          `${notice} Showing your last known location — search for a city if that isn't right.`
        );
        return;
      }
      fallbackToIpLocation(notice);
    };

    if (typeof window !== "undefined" && !window.isSecureContext) {
      handleNoPreciseLocation(
        "Your browser only shares exact location over HTTPS or localhost."
      );
      return;
    }

    if (!navigator.geolocation) {
      handleNoPreciseLocation(
        "This browser doesn't support exact location sharing."
      );
      return;
    }

    const requestPreciseLocation = () => {
      navigator.geolocation.getCurrentPosition(
        (position) => {
          if (controller.signal.aborted) return;
          const { latitude, longitude } = position.coords;
          writeCoordsCache(latitude, longitude);
          setLocationNotice("");
          applyCoords(latitude, longitude);
        },
        (geoError) => {
          console.error("Geolocation error:", geoError);
          if (geoError.code === 1) {
            handleNoPreciseLocation(
              "Location access is blocked. Allow location permission for this site in your browser."
            );
          } else if (geoError.code === 3) {
            handleNoPreciseLocation("Finding your location took too long.");
          } else {
            handleNoPreciseLocation(
              "Your browser couldn't determine your location."
            );
          }
        },
        {
          enableHighAccuracy: false,
          timeout: 10000,
          maximumAge: 300000,
        }
      );
    };

    if (navigator.permissions?.query) {
      navigator.permissions
        .query({ name: "geolocation" as PermissionName })
        .then((status) => {
          if (controller.signal.aborted) return;
          if (status.state === "denied") {
            handleNoPreciseLocation(
              "Location access is blocked. Allow location permission for this site in your browser."
            );
            return;
          }
          requestPreciseLocation();
        })
        .catch(() => {
          if (!controller.signal.aborted) requestPreciseLocation();
        });
    } else {
      requestPreciseLocation();
    }
  }

  async function loadWeatherByCoords(latitude: number, longitude: number) {
    setLocationNotice("");
    if (activeAbortController.current) {
      activeAbortController.current.abort();
    }
    const controller = new AbortController();
    activeAbortController.current = controller;

    setLoading(true);
    setError("");
    setRetryTarget(null);

    try {
      const { weather: wData, forecast: fData } =
        await fetchCurrentAndForecastByCoords(
          latitude,
          longitude,
          controller.signal
        );

      writeCoordsCache(latitude, longitude);
      writeWeatherCache({ weather: wData, forecast: fData });

      setWeather(wData);
      setForecast(fData.forecast || []);
      setHourly(fData.hourly || []);

      if (wData.location?.name) {
        setPreviousLocation(wData.location.name);
        setCity(wData.location.name);
      }
    } catch (err: unknown) {
      if (err instanceof Error && err.name === "AbortError") return;
      console.error("Map coordinate fetch error:", err);
      setError(getFriendlyWeatherError(err));
      setRetryTarget({ type: "coords", lat: latitude, lon: longitude });
    } finally {
      setLoading(false);
    }
  }

  async function searchWeather(
    targetCity?: string,
    preserveLocationNotice = false
  ) {
    const cityToSearch = (targetCity || city).trim();
    if (!cityToSearch) return;

    if (activeAbortController.current) {
      activeAbortController.current.abort();
    }
    const controller = new AbortController();
    activeAbortController.current = controller;

    setLoading(true);
    setError("");
    setRetryTarget(null);
    if (!preserveLocationNotice) {
      setLocationNotice("");
    }

    try {
      const { weather: wData, forecast: fData } =
        await fetchCurrentAndForecastByCity(cityToSearch, controller.signal);

      writeWeatherCache({ weather: wData, forecast: fData });

      setWeather(wData);
      setForecast(fData.forecast || []);
      setHourly(fData.hourly || []);

      if (wData.location?.name) {
        setPreviousLocation(wData.location.name);
      }
    } catch (err: unknown) {
      if (err instanceof Error && err.name === "AbortError") return;
      console.error("City search error:", err);
      setError(getFriendlyWeatherError(err));
      setRetryTarget({ type: "city", city: cityToSearch });
    } finally {
      setLoading(false);
    }
  }

  function handleRetry() {
    if (!retryTarget) {
      searchWeather(city || "London");
      return;
    }
    if (retryTarget.type === "city") {
      searchWeather(retryTarget.city);
    } else {
      loadWeatherByCoords(retryTarget.lat, retryTarget.lon);
    }
  }

  async function handleSendChatMessage(userMessage: string) {
    if (!userMessage.trim() || chatLoading) return;

    const userMsg: ChatMessage = {
      id: `msg-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
      role: "user",
      content: userMessage,
    };

    setChatLoading(true);
    setChatMessages((prev) => [...prev, userMsg]);

    try {
      const history = chatMessages.slice(-10).map((msg) => msg.content);
      const data = await postChatMessage(
        userMessage,
        previousLocation,
        unit === "F" ? "imperial" : "metric",
        history
      );

      if (data.reply) {
        const assistantMsg: ChatMessage = {
          id: `msg-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
          role: "assistant",
          content: data.reply,
        };
        setChatMessages((prev) => [...prev, assistantMsg]);
      }

      if (data.location?.name) {
        setPreviousLocation(data.location.name);
      }
    } catch (err) {
      console.error(err);
      const errorMsg: ChatMessage = {
        id: `msg-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
        role: "assistant",
        content:
          "Sorry, I couldn't reach the weather assistant. Please try again.",
      };
      setChatMessages((prev) => [...prev, errorMsg]);
    } finally {
      setChatLoading(false);
    }
  }

  return (
    <MotionConfig reducedMotion="user">
      <div className="relative min-h-screen font-sans text-paper">
        <a
          href="#main-content"
          className="sr-only focus:not-sr-only focus:fixed focus:left-4 focus:top-4 focus:z-50 focus:rounded-lg focus:bg-paper focus:px-4 focus:py-2 focus:text-sm focus:font-medium focus:text-ink"
        >
          Skip to main content
        </a>

        {/* Sky band background */}
        <WeatherBackground condition={weather?.weather.condition || "Clear"} />

        {/* Header */}
        <WeatherHeader
          city={city}
          setCity={setCity}
          onSearch={searchWeather}
          onLocate={getCurrentLocation}
          unit={unit}
          onSetUnit={handleSetUnit}
          onOpenChat={() => setIsChatOpen(true)}
          onOpenMap={() => setIsMapOpen(true)}
          loading={loading}
          locationLoading={locationLoading}
        />

        {/* Main */}
        <main
          id="main-content"
          aria-busy={loading}
          className="relative z-10 mx-auto w-full max-w-5xl scroll-mt-4 space-y-5 px-5 pb-16 pt-2"
        >
          {/* Error alert */}
          <AnimatePresence>
            {error && (
              <motion.div
                role="alert"
                initial={{ opacity: 0, y: -6 }}
                animate={{ opacity: 1, y: 0 }}
                exit={{ opacity: 0, y: -6 }}
                className="flex flex-col gap-3 rounded-lg border border-alert/40 bg-alert/10 px-4 py-3 text-sm text-paper sm:flex-row sm:items-center sm:justify-between"
              >
                <div className="flex items-start gap-2.5">
                  <AlertCircle
                    className="mt-0.5 h-4 w-4 shrink-0 text-alert"
                    aria-hidden="true"
                  />
                  <span>{error}</span>
                </div>
                <button
                  type="button"
                  onClick={handleRetry}
                  className="inline-flex h-11 w-full shrink-0 items-center justify-center rounded-lg bg-paper px-4 text-sm font-medium text-ink transition-colors hover:bg-white sm:w-auto"
                >
                  Try again
                </button>
              </motion.div>
            )}
          </AnimatePresence>

          {/* Location notice (geolocation failed or blocked) */}
          {locationNotice && !error && (
            <div
              role="status"
              aria-live="polite"
              className="flex flex-col gap-3 rounded-lg border border-line bg-shell px-4 py-3 text-sm text-paper sm:flex-row sm:items-center sm:justify-between"
            >
              <div className="flex items-start gap-2.5">
                <LocateFixed
                  className="mt-0.5 h-4 w-4 shrink-0 text-mist"
                  aria-hidden="true"
                />
                <span>{locationNotice}</span>
              </div>
              <button
                type="button"
                onClick={getCurrentLocation}
                className="inline-flex h-11 w-full shrink-0 items-center justify-center rounded-lg border border-line px-4 text-sm font-medium text-paper transition-colors hover:bg-white/5 sm:w-auto"
              >
                Try again
              </button>
            </div>
          )}

          {/* Refresh status */}
          <div
            role="status"
            aria-live="polite"
            className="flex min-h-4 items-center justify-end"
          >
            {loading && weather && (
              <span className="flex items-center gap-2 text-sm text-mist">
                <span
                  aria-hidden="true"
                  className="h-1.5 w-1.5 animate-pulse rounded-full bg-beacon"
                />
                Updating weather…
              </span>
            )}
          </div>

          {/* Loading skeleton */}
          {loading && !weather && <WeatherSkeleton />}

          {/* Weather content */}
          {weather && (
            <div className="space-y-8">
              <CurrentWeatherCard
                weather={weather}
                unit={unit}
                minTemp={forecast[0]?.temperature_min}
                maxTemp={forecast[0]?.temperature_max}
              />

              <WeatherMetricsGrid
                weather={weather.weather}
                unit={unit}
                today={forecast[0]}
              />

              {forecast.length > 0 && (
                <ForecastSection
                  forecast={forecast}
                  hourly={hourly}
                  unit={unit}
                />
              )}
            </div>
          )}
        </main>

        {/* Side-margin animated 2D canvas companion (sits in the right empty space) */}
        {weather && (
          <WeatherCompanion
            weather={weather.weather}
            today={forecast[0]}
            unit={unit}
          />
        )}

        {/* WeatherGPT Assistant Drawer */}
        <WeatherGPTDrawer
          isOpen={isChatOpen}
          onClose={() => setIsChatOpen(false)}
          messages={chatMessages}
          onSendMessage={handleSendChatMessage}
          loading={chatLoading}
          currentLocation={previousLocation}
        />

        {/* Interactive Weather Map */}
        <AnimatePresence>
          {isMapOpen && (
            <WeatherMapModal
              unit={unit}
              initialCoords={
                weather?.location?.latitude && weather?.location?.longitude
                  ? {
                      lat: weather.location.latitude,
                      lon: weather.location.longitude,
                    }
                  : undefined
              }
              onClose={() => setIsMapOpen(false)}
              onSelectLocation={loadWeatherByCoords}
            />
          )}
        </AnimatePresence>
      </div>
    </MotionConfig>
  );
}