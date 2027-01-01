"use client";

import type { ReactNode } from "react";
import { motion } from "framer-motion";
import { CloudRain, Droplets, Umbrella, Wind } from "lucide-react";
import { ForecastDay, WeatherMetrics, WeatherUnit } from "../types/weather";
import {
  compassWord,
  convertPrecipitation,
  convertWindSpeed,
  describeHumidity,
  describeRainAmount,
  describeRainChance,
  getBeaufortScale,
} from "../utils/weather";

interface WeatherMetricsGridProps {
  weather: WeatherMetrics;
  unit: WeatherUnit;
  today?: ForecastDay;
}

function MetricCell({
  icon,
  label,
  value,
  unit,
  caption,
}: {
  icon: ReactNode;
  label: string;
  value: string | number;
  unit?: string;
  caption: string;
}) {
  return (
    <div className="flex min-h-[132px] flex-col gap-2 bg-ink p-5">
      <div className="flex items-center gap-2 text-sm text-mist">
        {icon}
        {label}
      </div>
      <div className="font-mono text-3xl font-medium tracking-[-0.02em] tabular-nums text-paper">
        {value}
        {unit && (
          <span className="ml-1 font-sans text-sm font-normal text-mist">
            {unit}
          </span>
        )}
      </div>
      <p className="mt-auto text-sm text-mist">{caption}</p>
    </div>
  );
}

export function WeatherMetricsGrid({
  weather,
  unit,
  today,
}: WeatherMetricsGridProps) {
  const windInfo = convertWindSpeed(weather.wind_speed, unit);
  const windSpeed = Math.round(windInfo.value);
  const beaufort = getBeaufortScale(weather.wind_speed);
  const windCaption =
    weather.wind_direction != null
      ? `${beaufort.label} from the ${compassWord(weather.wind_direction)}`
      : beaufort.label;

  const rainMm = today ? today.precipitation : weather.precipitation;
  const rain = convertPrecipitation(rainMm, unit);
  const rainLabel = today ? "Rain today" : "Rain now";
  const rainCaption = today
    ? describeRainAmount(today.precipitation)
    : weather.precipitation > 0
    ? "Falling right now"
    : "No rain right now";

  const chance = today ? today.rain_probability : null;

  return (
    <motion.section
      initial={{ opacity: 0, y: 8 }}
      animate={{ opacity: 1, y: 0 }}
      transition={{ duration: 0.4, delay: 0.08 }}
      aria-label="Current conditions"
      className="relative z-10 grid grid-cols-2 gap-px overflow-hidden rounded-xl border border-line bg-line lg:grid-cols-4"
    >
      <MetricCell
        icon={<CloudRain className="h-4 w-4 text-rain" aria-hidden="true" />}
        label={rainLabel}
        value={rain.value}
        unit={rain.label}
        caption={rainCaption}
      />
      <MetricCell
        icon={<Umbrella className="h-4 w-4 text-mist" aria-hidden="true" />}
        label="Chance of rain"
        value={chance !== null ? chance : "—"}
        unit={chance !== null ? "%" : undefined}
        caption={
          chance !== null ? describeRainChance(chance) : "Not available"
        }
      />
      <MetricCell
        icon={<Wind className="h-4 w-4 text-mist" aria-hidden="true" />}
        label="Wind"
        value={windSpeed}
        unit={windInfo.label}
        caption={windCaption}
      />
      <MetricCell
        icon={<Droplets className="h-4 w-4 text-rain" aria-hidden="true" />}
        label="Humidity"
        value={weather.humidity}
        unit="%"
        caption={describeHumidity(weather.humidity)}
      />
    </motion.section>
  );
}
