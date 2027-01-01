"use client";

import { useRef, useState } from "react";
import { motion, AnimatePresence } from "framer-motion";
import { CloudRain, ChevronDown } from "lucide-react";
import { ForecastDay, HourlyPoint, WeatherUnit } from "../types/weather";
import {
  convertPrecipitation,
  convertTemp,
  convertWindSpeed,
  describeCondition,
  formatHourLabel,
  getWeatherIconComponent,
} from "../utils/weather";

interface ForecastSectionProps {
  forecast: ForecastDay[];
  hourly?: HourlyPoint[];
  unit: WeatherUnit;
}

type TabKey = "daily" | "hourly";

const TABS: { key: TabKey; label: string }[] = [
  { key: "daily", label: "7-day forecast" },
  { key: "hourly", label: "Hour by hour" },
];

export function ForecastSection({
  forecast,
  hourly = [],
  unit,
}: ForecastSectionProps) {
  const [activeTab, setActiveTab] = useState<TabKey>("daily");
  const [selectedDayIndex, setSelectedDayIndex] = useState<number | null>(null);
  const tabRefs = useRef<Array<HTMLButtonElement | null>>([]);

  const temps = forecast.flatMap((day) => [
    day.temperature_min,
    day.temperature_max,
  ]);
  const dataMin = temps.length ? Math.min(...temps) : 0;
  const dataMax = temps.length ? Math.max(...temps) : 0;
  const pad = Math.max(1, (dataMax - dataMin) * 0.08);
  const scaleMin = dataMin - pad;
  const scaleMax = dataMax + pad;
  const range = Math.max(1, scaleMax - scaleMin);

  const handleTabKeyDown = (
    e: React.KeyboardEvent<HTMLButtonElement>,
    index: number
  ) => {
    if (e.key !== "ArrowRight" && e.key !== "ArrowLeft") return;
    e.preventDefault();
    const direction = e.key === "ArrowRight" ? 1 : -1;
    const nextIndex = (index + direction + TABS.length) % TABS.length;
    setActiveTab(TABS[nextIndex].key);
    tabRefs.current[nextIndex]?.focus();
  };

  return (
    <section aria-label="Forecast" className="relative z-10 space-y-4">
      <div
        role="tablist"
        aria-label="Forecast view"
        className="flex gap-6 border-b border-line"
      >
        {TABS.map((tab, index) => {
          const isActive = activeTab === tab.key;
          return (
            <button
              key={tab.key}
              ref={(el) => {
                tabRefs.current[index] = el;
              }}
              type="button"
              role="tab"
              id={`forecast-tab-${tab.key}`}
              aria-selected={isActive}
              aria-controls={`forecast-panel-${tab.key}`}
              tabIndex={isActive ? 0 : -1}
              onClick={() => setActiveTab(tab.key)}
              onKeyDown={(e) => handleTabKeyDown(e, index)}
              className={`relative inline-flex min-h-11 items-center pb-2 pt-1 text-sm font-medium transition-colors sm:text-base ${
                isActive ? "text-paper" : "text-mist hover:text-paper"
              }`}
            >
              {tab.label}
              {isActive && (
                <span
                  aria-hidden="true"
                  className="absolute inset-x-0 -bottom-px h-0.5 bg-beacon"
                />
              )}
            </button>
          );
        })}
      </div>

      <AnimatePresence mode="wait" initial={false}>
        {activeTab === "daily" ? (
          <motion.div
            key="daily"
            role="tabpanel"
            id="forecast-panel-daily"
            aria-labelledby="forecast-tab-daily"
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            transition={{ duration: 0.18 }}
            className="overflow-hidden rounded-xl border border-line bg-shell/50"
          >
            {forecast.map((day, idx) => {
              const dayDate = new Date(day.date);
              const dayName =
                idx === 0
                  ? "Today"
                  : idx === 1
                  ? "Tomorrow"
                  : dayDate.toLocaleDateString("en-US", { weekday: "short" });
              const dateFormatted = dayDate.toLocaleDateString("en-US", {
                month: "short",
                day: "numeric",
              });

              const isSelected = selectedDayIndex === idx;
              const detailsId = `forecast-details-${idx}`;
              const minTempConverted = convertTemp(day.temperature_min, unit);
              const maxTempConverted = convertTemp(day.temperature_max, unit);
              const windMax = convertWindSpeed(day.wind_speed_max, unit);
              const rainfall = convertPrecipitation(day.precipitation, unit);
              const condition = describeCondition(day.condition);

              const leftPercent = Math.max(
                0,
                Math.min(
                  100,
                  ((day.temperature_min - scaleMin) / range) * 100
                )
              );
              const widthPercent = Math.max(
                2,
                Math.min(
                  100 - leftPercent,
                  ((day.temperature_max - day.temperature_min) / range) * 100
                )
              );

              return (
                <div
                  key={day.date}
                  className="border-b border-line last:border-b-0"
                >
                  <button
                    type="button"
                    aria-expanded={isSelected}
                    aria-controls={isSelected ? detailsId : undefined}
                    onClick={() =>
                      setSelectedDayIndex(isSelected ? null : idx)
                    }
                    className="flex w-full items-start gap-3 px-4 py-4 text-left transition-colors hover:bg-white/[0.025]"
                  >
                    <div className="min-w-0 flex-1 space-y-1.5">
                      <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
                        <span className="text-sm font-medium text-paper sm:text-base">
                          {dayName}
                        </span>
                        <span className="font-mono text-xs text-mist sm:text-sm">
                          {dateFormatted}
                        </span>
                        <span
                          aria-hidden="true"
                          className="hidden text-line sm:inline"
                        >
                          ·
                        </span>
                        <span className="inline-flex items-center gap-1.5 text-sm text-mist">
                          {getWeatherIconComponent(
                            day.condition,
                            "h-4 w-4 shrink-0 text-mist"
                          )}
                          {condition}
                        </span>
                      </div>

                      <div className="flex flex-wrap items-center gap-x-4 gap-y-1.5 text-sm text-mist">
                        <span className="inline-flex items-baseline gap-1.5">
                          Low
                          <span className="font-mono tabular-nums text-paper">
                            {minTempConverted}°{unit}
                          </span>
                        </span>

                        <span
                          aria-hidden="true"
                          className="relative hidden h-1.5 w-28 shrink-0 overflow-hidden rounded-full bg-line md:block"
                        >
                          <span
                            className="absolute h-full rounded-full bg-gradient-to-r from-rain to-beacon"
                            style={{
                              left: `${leftPercent}%`,
                              width: `${widthPercent}%`,
                            }}
                          />
                        </span>

                        <span className="inline-flex items-baseline gap-1.5">
                          High
                          <span className="font-mono tabular-nums text-paper">
                            {maxTempConverted}°{unit}
                          </span>
                        </span>

                        <span className="inline-flex items-center gap-1.5">
                          <CloudRain
                            className="h-3.5 w-3.5 shrink-0 text-rain"
                            aria-hidden="true"
                          />
                          Rain {day.rain_probability}%
                        </span>
                      </div>
                    </div>

                    <div className="flex shrink-0 flex-col items-center gap-0.5 pt-0.5 text-xs text-mist">
                      <ChevronDown
                        className={`h-4 w-4 transition-transform ${
                          isSelected ? "rotate-180" : ""
                        }`}
                        aria-hidden="true"
                      />
                      <span>{isSelected ? "Hide" : "Details"}</span>
                    </div>
                  </button>

                  {isSelected && (
                    <div
                      id={detailsId}
                      className="border-t border-line/70 px-4 pb-4 pt-3"
                    >
                      <dl className="grid grid-cols-2 gap-4 sm:max-w-md sm:grid-cols-3">
                        <div>
                          <dt className="text-sm text-mist">Chance of rain</dt>
                          <dd className="mt-0.5 font-mono text-sm tabular-nums text-paper">
                            {day.rain_probability}%
                          </dd>
                        </div>
                        <div>
                          <dt className="text-sm text-mist">Rainfall</dt>
                          <dd className="mt-0.5 font-mono text-sm tabular-nums text-paper">
                            {rainfall.value} {rainfall.label}
                          </dd>
                        </div>
                        <div>
                          <dt className="text-sm text-mist">Max wind</dt>
                          <dd className="mt-0.5 font-mono text-sm tabular-nums text-paper">
                            {Math.round(windMax.value)} {windMax.label}
                          </dd>
                        </div>
                      </dl>
                    </div>
                  )}
                </div>
              );
            })}
          </motion.div>
        ) : (
          <motion.div
            key="hourly"
            role="tabpanel"
            id="forecast-panel-hourly"
            aria-labelledby="forecast-tab-hourly"
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            transition={{ duration: 0.18 }}
            className="overflow-hidden rounded-xl border border-line bg-shell/50"
          >
            {hourly.length > 0 ? (
              <>
                <div className="flex divide-x divide-line overflow-x-auto">
                  {hourly.map((item, index) => (
                    <div
                      key={(item.raw_time || item.time) + index}
                      className="flex min-w-[112px] shrink-0 flex-col items-center gap-1.5 px-3 py-4 text-center"
                    >
                      <span className="font-mono text-sm text-mist">
                        {formatHourLabel(item.time)}
                      </span>
                      {getWeatherIconComponent(
                        item.condition,
                        "h-5 w-5 text-mist"
                      )}
                      <span className="text-xs text-mist">
                        {describeCondition(item.condition)}
                      </span>
                      <span className="font-mono text-lg tabular-nums text-paper">
                        {convertTemp(item.temperature, unit)}°{unit}
                      </span>
                      <span className="inline-flex items-center gap-1.5 font-mono text-xs tabular-nums text-mist">
                        <CloudRain
                          className="h-3.5 w-3.5 shrink-0 text-rain"
                          aria-hidden="true"
                        />
                        Rain {item.rain_probability}%
                      </span>
                    </div>
                  ))}
                </div>
                <p className="border-t border-line/70 px-4 py-2 text-xs text-mist sm:hidden">
                  Swipe sideways to see more hours.
                </p>
              </>
            ) : (
              <div className="px-4 py-10 text-center text-sm text-mist">
                No hour-by-hour forecast is available for this location.
              </div>
            )}
          </motion.div>
        )}
      </AnimatePresence>
    </section>
  );
}
