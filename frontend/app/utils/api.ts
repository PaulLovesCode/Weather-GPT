import { WeatherData, ForecastResponse } from "../types/weather";

const API_BASE_URL =
  process.env.NEXT_PUBLIC_API_URL?.replace(/\/+$/, "") || "http://localhost:8000";

export async function fetchCurrentAndForecastByCity(
  city: string,
  signal?: AbortSignal
): Promise<{ weather: WeatherData; forecast: ForecastResponse }> {
  const encCity = encodeURIComponent(city.trim());

  const [weatherRes, forecastRes] = await Promise.all([
    fetch(`${API_BASE_URL}/api/weather?city=${encCity}`, { signal }),
    fetch(`${API_BASE_URL}/api/forecast?city=${encCity}`, { signal }),
  ]);

  if (!weatherRes.ok) {
    throw new Error(`Failed to fetch current weather (${weatherRes.status})`);
  }
  if (!forecastRes.ok) {
    throw new Error(`Failed to fetch forecast (${forecastRes.status})`);
  }

  const [weatherData, forecastData] = await Promise.all([
    weatherRes.json(),
    forecastRes.json(),
  ]);

  if (weatherData.error) {
    throw new Error(weatherData.error);
  }
  if (forecastData.error) {
    throw new Error(forecastData.error);
  }

  return { weather: weatherData, forecast: forecastData };
}

export async function fetchCurrentAndForecastByCoords(
  lat: number,
  lon: number,
  signal?: AbortSignal
): Promise<{ weather: WeatherData; forecast: ForecastResponse }> {
  const response = await fetch(
    `${API_BASE_URL}/api/current?lat=${lat}&lon=${lon}`,
    { signal }
  );

  const data = await response.json();

  if (!response.ok || data.error) {
    throw new Error(data.error || `Failed to fetch weather (${response.status})`);
  }

  return {
    weather: { location: data.location, weather: data.weather },
    forecast: {
      location: data.location,
      forecast: data.forecast || [],
      hourly: data.hourly || [],
    },
  };
}

export interface IpLocation {
  name: string;
  latitude: number;
  longitude: number;
  country?: string;
  admin1?: string;
  approximate?: boolean;
}

export async function fetchIpLocation(signal?: AbortSignal): Promise<IpLocation> {
  const response = await fetch(`${API_BASE_URL}/api/location/ip`, { signal });
  const data = await response.json().catch(() => null);

  if (
    !response.ok ||
    !data ||
    typeof data.latitude !== "number" ||
    typeof data.longitude !== "number"
  ) {
    throw new Error(`Failed to estimate location (${response.status})`);
  }

  return data as IpLocation;
}

export async function postChatMessage(
  message: string,
  previousLocation?: string | null,
  unit?: "metric" | "imperial",
  history?: string[]
): Promise<{ reply?: string; location?: { name: string } }> {
  const response = await fetch(`${API_BASE_URL}/api/chat`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      message: message.trim(),
      previous_location: previousLocation || null,
      unit: unit || "metric",
      history: history || [],
    }),
  });

  const data = await response.json();
  if (!response.ok) {
    throw new Error(data.detail || "Chat request failed.");
  }

  return data;
}

