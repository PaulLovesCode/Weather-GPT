"use client";

import { motion } from "framer-motion";
import { MapPin } from "lucide-react";
import { WeatherData, WeatherUnit } from "../types/weather";
import { convertTemp, describeCondition } from "../utils/weather";

interface CurrentWeatherCardProps {
  weather: WeatherData;
  unit: WeatherUnit;
  minTemp?: number;
  maxTemp?: number;
}

export function CurrentWeatherCard({
  weather,
  unit,
  minTemp,
  maxTemp,
}: CurrentWeatherCardProps) {
  const currentTemp = convertTemp(weather.weather.temperature, unit);
  const feelsLike = convertTemp(weather.weather.feels_like, unit);
  const displayMin = minTemp !== undefined ? convertTemp(minTemp, unit) : null;
  const displayMax = maxTemp !== undefined ? convertTemp(maxTemp, unit) : null;

  const formattedDate = new Date().toLocaleDateString("en-US", {
    weekday: "long",
    month: "short",
    day: "numeric",
  });

  const locationLine = [weather.location.name, weather.location.country]
    .filter(Boolean)
    .join(", ");

  return (
    <motion.section
      initial={{ opacity: 0, y: 10 }}
      animate={{ opacity: 1, y: 0 }}
      transition={{ duration: 0.45, ease: [0.16, 1, 0.3, 1] }}
      aria-label="Current weather"
      className="relative z-10"
    >
      <div className="flex flex-col gap-6 md:flex-row md:items-end md:justify-between md:gap-6">
        <div className="space-y-4">
          <div className="space-y-1">
            <div className="flex items-start gap-2">
              <MapPin
                className="mt-0.5 h-4 w-4 shrink-0 text-mist"
                aria-hidden="true"
              />
              <h1 className="text-balance text-base font-medium text-paper sm:text-lg">
                {locationLine}
              </h1>
            </div>
            <p
              suppressHydrationWarning
              className="pl-6 font-mono text-sm text-mist"
            >
              {formattedDate}
            </p>
          </div>

          <div className="flex flex-wrap items-end gap-x-5 gap-y-3">
            <div className="flex items-start">
              <span className="font-mono text-[clamp(4.5rem,11vw,8rem)] font-medium leading-[0.9] tracking-[-0.05em] tabular-nums text-paper">
                {currentTemp}°
              </span>
              <span className="mt-1.5 font-mono text-2xl font-medium text-mist sm:mt-2.5 sm:text-3xl">
                {unit}
              </span>
            </div>

            <div className="space-y-1 pb-1 sm:pb-2">
              <p className="text-xl font-medium text-paper sm:text-2xl">
                {describeCondition(weather.weather.condition)}
              </p>
              <p className="text-sm text-mist">
                Feels like{" "}
                <span className="font-mono text-paper">
                  {feelsLike}°{unit}
                </span>
              </p>
            </div>
          </div>
        </div>

        {displayMax !== null && displayMin !== null && (
          <dl className="flex items-center gap-5 md:pb-2">
            <div>
              <dt className="text-sm text-mist">High</dt>
              <dd className="mt-0.5 font-mono text-2xl tabular-nums text-paper">
                {displayMax}°{unit}
              </dd>
            </div>
            <div className="h-10 w-px bg-line" aria-hidden="true" />
            <div>
              <dt className="text-sm text-mist">Low</dt>
              <dd className="mt-0.5 font-mono text-2xl tabular-nums text-paper">
                {displayMin}°{unit}
              </dd>
            </div>
          </dl>
        )}
      </div>
    </motion.section>
  );
}
