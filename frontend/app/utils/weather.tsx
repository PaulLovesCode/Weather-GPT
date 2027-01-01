import React from "react";
import {
  Sun,
  CloudRain,
  CloudLightning,
  Snowflake,
  CloudFog,
  Cloud,
  CloudSun,
} from "lucide-react";
import { WeatherUnit } from "../types/weather";

export function convertTemp(celsius: number, unit: WeatherUnit): number {
  if (unit === "F") {
    return Math.round((celsius * 9) / 5 + 32);
  }
  return Math.round(celsius);
}

export function convertWindSpeed(
  kmh: number,
  unit: WeatherUnit
): { value: number; label: string } {
  if (unit === "F") {
    // Convert km/h to mph: 1 km/h = 0.621371 mph
    return {
      value: Math.round(kmh * 0.621371 * 10) / 10,
      label: "mph",
    };
  }
  return {
    value: Math.round(kmh * 10) / 10,
    label: "km/h",
  };
}

export function getBeaufortScale(windSpeedKmh: number): {
  label: string;
  description: string;
} {
  if (windSpeedKmh < 1) return { label: "Calm", description: "Smoke rises vertically" };
  if (windSpeedKmh <= 5) return { label: "Light air", description: "Smoke drift indicates direction" };
  if (windSpeedKmh <= 11) return { label: "Light breeze", description: "Wind felt on exposed skin" };
  if (windSpeedKmh <= 19) return { label: "Gentle breeze", description: "Leaves and twigs in motion" };
  if (windSpeedKmh <= 28) return { label: "Moderate breeze", description: "Small branches move, dust raised" };
  if (windSpeedKmh <= 38) return { label: "Fresh breeze", description: "Small trees begin to sway" };
  if (windSpeedKmh <= 49) return { label: "Strong breeze", description: "Large branches in motion" };
  if (windSpeedKmh <= 61) return { label: "High wind", description: "Whole trees in motion" };
  if (windSpeedKmh <= 74) return { label: "Gale", description: "Twigs break off trees" };
  return { label: "Severe gale / storm", description: "Structural damage possible" };
}

export function getWeatherIconComponent(
  condition: string,
  className = "w-6 h-6 text-mist"
) {
  const value = condition.toLowerCase();

  if (value.includes("rain") || value.includes("shower") || value.includes("drizzle")) {
    return <CloudRain className={className} aria-hidden="true" />;
  }
  if (value.includes("storm") || value.includes("thunder")) {
    return <CloudLightning className={className} aria-hidden="true" />;
  }
  if (value.includes("snow") || value.includes("ice") || value.includes("flurry")) {
    return <Snowflake className={className} aria-hidden="true" />;
  }
  if (value.includes("fog") || value.includes("mist") || value.includes("haze")) {
    return <CloudFog className={className} aria-hidden="true" />;
  }
  if (value.includes("clear") || value.includes("sunny")) {
    return <Sun className={className} aria-hidden="true" />;
  }
  if (value.includes("cloud") || value.includes("overcast")) {
    return <Cloud className={className} aria-hidden="true" />;
  }
  return <CloudSun className={className} aria-hidden="true" />;
}

export function compassPoint(degrees: number): string {
  const points = [
    "N",
    "NNE",
    "NE",
    "ENE",
    "E",
    "ESE",
    "SE",
    "SSE",
    "S",
    "SSW",
    "SW",
    "WSW",
    "W",
    "WNW",
    "NW",
    "NNW",
  ];
  const index = Math.round(degrees / 22.5) % 16;
  return points[(index + 16) % 16];
}

export function compassWord(degrees: number): string {
  const words = [
    "north",
    "northeast",
    "east",
    "southeast",
    "south",
    "southwest",
    "west",
    "northwest",
  ];
  const normalized = ((degrees % 360) + 360) % 360;
  return words[Math.round(normalized / 45) % 8];
}

const CONDITION_LABELS: Record<string, string> = {
  "slight rain": "Light rain",
  "slight rain showers": "Light rain showers",
  "slight snow": "Light snow",
  "dense drizzle": "Heavy drizzle",
  "depositing rime fog": "Icy fog",
  "violent rain showers": "Heavy rain showers",
  "mainly clear": "Mostly clear",
  "thunderstorm with slight hail": "Thunderstorm with light hail",
};

/** Turns technical API condition strings into everyday wording. */
export function describeCondition(condition: string): string {
  const trimmed = condition.trim();
  return CONDITION_LABELS[trimmed.toLowerCase()] ?? trimmed;
}

export function convertPrecipitation(
  mm: number,
  unit: WeatherUnit
): { value: string; label: string } {
  if (unit === "F") {
    const inches = mm / 25.4;
    const rounded = inches < 0.01 ? 0 : Math.round(inches * 100) / 100;
    return { value: String(rounded), label: "in" };
  }
  const rounded = Math.round(mm * 10) / 10;
  return { value: String(rounded), label: "mm" };
}

export function describeRainAmount(mm: number): string {
  if (mm <= 0) return "No rain expected";
  if (mm < 2) return "Light rain expected";
  if (mm < 10) return "Moderate rain expected";
  return "Heavy rain expected";
}

export function describeRainChance(probability: number): string {
  if (probability >= 70) return "Very likely";
  if (probability >= 40) return "Possible";
  if (probability > 0) return "Unlikely";
  return "None expected";
}

export function describeHumidity(humidity: number): string {
  if (humidity >= 80) return "Very humid";
  if (humidity >= 60) return "Humid";
  if (humidity >= 30) return "Comfortable";
  return "Dry";
}

/** Converts a 24-hour "14:00" label into a friendly "2 PM". */
export function formatHourLabel(time: string): string {
  const match = time.match(/^(\d{1,2}):(\d{2})$/);
  if (!match) return time;
  const hour = Number(match[1]);
  if (Number.isNaN(hour)) return time;
  const suffix = hour >= 12 ? "PM" : "AM";
  const displayHour = hour % 12 === 0 ? 12 : hour % 12;
  return `${displayHour} ${suffix}`;
}

/** Maps technical errors to plain language for the on-screen alert. */
export function getFriendlyWeatherError(error: unknown): string {
  const raw = error instanceof Error ? error.message.toLowerCase() : "";
  if (raw.includes("location not found") || raw.includes("(404)")) {
    return "We couldn't find that city. Check the spelling and try again.";
  }
  if (raw.includes("latitude") || raw.includes("longitude")) {
    return "We couldn't read that location. Try searching for a city instead.";
  }
  if (raw.includes("failed to fetch") || raw.includes("network")) {
    return "We couldn't reach the weather service. Check your connection and try again.";
  }
  return "We couldn't load the weather right now. Please try again.";
}

