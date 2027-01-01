"use client";

import { useRef } from "react";
import {
  Loader2,
  LocateFixed,
  Map,
  MessageCircle,
  Search,
} from "lucide-react";
import { WeatherUnit } from "../types/weather";

interface WeatherHeaderProps {
  city: string;
  setCity: (city: string) => void;
  onSearch: (cityToSearch?: string) => void;
  onLocate: () => void;
  unit: WeatherUnit;
  onSetUnit: (unit: WeatherUnit) => void;
  onOpenChat: () => void;
  onOpenMap: () => void;
  loading: boolean;
  locationLoading: boolean;
}

const PRESET_CITIES = ["New York", "London", "Tokyo", "Paris", "Sydney", "Dubai"];

export function WeatherHeader({
  city,
  setCity,
  onSearch,
  onLocate,
  unit,
  onSetUnit,
  onOpenChat,
  onOpenMap,
  loading,
  locationLoading,
}: WeatherHeaderProps) {
  const inputRef = useRef<HTMLInputElement | null>(null);

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    if (loading) return;
    if (city.trim()) {
      onSearch(city);
    } else {
      inputRef.current?.focus();
    }
  };

  const handlePresetClick = (preset: string) => {
    setCity(preset);
    onSearch(preset);
  };

  return (
    <header className="relative z-20 mx-auto w-full max-w-5xl px-5 pb-2 pt-5">
      <div className="flex flex-wrap items-center gap-x-3 gap-y-3 md:flex-nowrap md:gap-x-4">
        {/* Brand */}
        <div
          translate="no"
          className="order-1 shrink-0 text-base font-semibold tracking-[-0.02em] text-paper md:text-[17px]"
        >
          Atmosphere<span className="text-beacon">AI</span>
        </div>

        {/* Units + Ask (right side on desktop; next to brand on mobile) */}
        <div className="order-2 ml-auto flex shrink-0 items-center gap-2 md:order-3 md:ml-0">
          <div
            role="group"
            aria-label="Temperature unit"
            className="flex h-12 items-center gap-0.5 rounded-lg border border-line bg-shell p-0.5"
          >
            <button
              type="button"
              onClick={() => onSetUnit("C")}
              aria-label="Celsius"
              aria-pressed={unit === "C"}
              className={`h-11 min-w-11 rounded-md px-2.5 font-mono text-sm transition-colors ${
                unit === "C"
                  ? "bg-paper font-medium text-ink"
                  : "text-mist hover:text-paper"
              }`}
            >
              °C
            </button>
            <button
              type="button"
              onClick={() => onSetUnit("F")}
              aria-label="Fahrenheit"
              aria-pressed={unit === "F"}
              className={`h-11 min-w-11 rounded-md px-2.5 font-mono text-sm transition-colors ${
                unit === "F"
                  ? "bg-paper font-medium text-ink"
                  : "text-mist hover:text-paper"
              }`}
            >
              °F
            </button>
          </div>

          <button
            type="button"
            onClick={onOpenChat}
            className="inline-flex h-12 items-center gap-2 rounded-lg bg-paper px-3.5 text-sm font-medium text-ink transition-colors hover:bg-white"
          >
            <MessageCircle className="h-4 w-4" aria-hidden="true" />
            <span className="sm:hidden">Ask AI</span>
            <span className="hidden sm:inline">Ask about weather</span>
          </button>
        </div>

        {/* Search */}
        <form
          onSubmit={handleSubmit}
          role="search"
          className="order-3 min-w-0 basis-full md:order-2 md:flex-1 md:basis-0"
        >
          <div className="flex h-12 items-center rounded-lg border border-line bg-shell pl-3 pr-0.5 transition-colors focus-within:border-beacon/70 focus-within:ring-2 focus-within:ring-beacon/15">
            <Search
              className="h-4 w-4 shrink-0 text-mist"
              aria-hidden="true"
            />
            <input
              ref={inputRef}
              type="search"
              name="city"
              autoComplete="off"
              spellCheck={false}
              aria-label="Search for a city"
              placeholder="Search city, e.g. Tokyo…"
              value={city}
              onChange={(e) => setCity(e.target.value)}
              className="h-full w-full min-w-0 bg-transparent px-2.5 text-base text-paper placeholder:text-mist focus:outline-none sm:text-sm"
            />
            <button
              type="submit"
              disabled={loading}
              className="inline-flex h-11 shrink-0 items-center justify-center gap-1.5 rounded-md bg-paper px-3 text-sm font-medium text-ink transition-colors hover:bg-white disabled:cursor-wait disabled:opacity-70"
            >
              {loading && (
                <Loader2
                  className="h-4 w-4 animate-spin"
                  aria-hidden="true"
                />
              )}
              <span>{loading ? "Searching…" : "Search"}</span>
            </button>
          </div>
        </form>
      </div>

      {/* Labeled actions + popular cities */}
      <div className="mt-3 flex flex-col gap-2.5 sm:flex-row sm:items-center sm:justify-between">
        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={onLocate}
            disabled={locationLoading}
            className="inline-flex h-11 items-center gap-2 rounded-lg border border-line bg-shell px-3.5 text-sm font-medium text-paper transition-colors hover:bg-white/5 disabled:opacity-60"
          >
            {locationLoading ? (
              <Loader2
                className="h-4 w-4 animate-spin text-mist"
                aria-hidden="true"
              />
            ) : (
              <LocateFixed
                className="h-4 w-4 text-mist"
                aria-hidden="true"
              />
            )}
            {locationLoading ? "Locating…" : "My location"}
          </button>

          <button
            type="button"
            onClick={onOpenMap}
            className="inline-flex h-11 items-center gap-2 rounded-lg border border-line bg-shell px-3.5 text-sm font-medium text-paper transition-colors hover:bg-white/5"
          >
            <Map className="h-4 w-4 text-mist" aria-hidden="true" />
            Map
          </button>
        </div>

        <nav
          aria-label="Popular cities"
          className="flex min-w-0 items-center gap-1 overflow-x-auto"
        >
          <span className="mr-1.5 shrink-0 text-sm text-mist">
            Popular cities
          </span>
          {PRESET_CITIES.map((cityName) => (
            <button
              key={cityName}
              type="button"
              onClick={() => handlePresetClick(cityName)}
              className="inline-flex h-11 shrink-0 items-center rounded-md px-3 text-sm text-mist transition-colors hover:bg-white/5 hover:text-paper"
            >
              {cityName}
            </button>
          ))}
        </nav>
      </div>
    </header>
  );
}
