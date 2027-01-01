import { ForecastDay, WeatherMetrics, WeatherUnit } from "../types/weather";
import { convertTemp } from "./weather";

export type CompanionScene =
  | "rain"
  | "storm"
  | "snowstorm"
  | "freezing"
  | "winter"
  | "fog"
  | "windy"
  | "cool"
  | "warm"
  | "summer";

export interface CompanionAdvice {
  scene: CompanionScene;
  sceneLabel: string;
  headline: string;
  message: string;
  tags: string[];
  hasUmbrella: boolean;
  isCold: boolean;
  isHot: boolean;
  isWindy: boolean;
  isNightClear?: boolean;
  /** Aria description of the animated pixel cat for assistive tech. */
  ariaLabel: string;
}

export function resolveWeatherCompanion(
  weather: WeatherMetrics,
  today: ForecastDay | undefined,
  unit: WeatherUnit
): CompanionAdvice {
  const tempC = weather.temperature;
  const feelsC = weather.feels_like;
  const windKmh = weather.wind_speed;
  const rainProb = today?.rain_probability ?? 0;
  const precipMm = Math.max(weather.precipitation ?? 0, today?.precipitation ?? 0);
  const cond = weather.condition.toLowerCase();

  const isThunder = cond.includes("storm") || cond.includes("thunder");
  const isSnow =
    cond.includes("snow") ||
    cond.includes("ice") ||
    cond.includes("sleet") ||
    cond.includes("flurry") ||
    cond.includes("blizzard");
  const isRain =
    cond.includes("rain") || cond.includes("drizzle") || cond.includes("shower");
  const isFog =
    cond.includes("fog") || cond.includes("mist") || cond.includes("haze");
  const isClear = cond.includes("clear") || cond.includes("sunny");
  const isWindy = windKmh >= 35;

  const formattedTemp = `${convertTemp(tempC, unit)}°${unit}`;

  // 1. Below / around 1°C with snow, rain, storm, or high precip risk → snowstorm umbrella warning
  if (tempC <= 1 && (isSnow || isThunder || isRain || rainProb >= 40)) {
    return {
      scene: "snowstorm",
      sceneLabel: "Snow & freezing",
      headline: "Carry an umbrella for snowstorm conditions",
      message: `It’s ${formattedTemp} outside. Carry an umbrella for falling snow or sleet, bundle up in a warm jacket, scarf, and gloves, and watch for icy paths.`,
      tags: ["Carry umbrella", "Warm jacket", "Gloves & scarf"],
      hasUmbrella: true,
      isCold: true,
      isHot: false,
      isWindy,
      ariaLabel:
        "Animated pixel cat wearing a winter parka, beanie, and scarf while holding an umbrella in falling snow",
    };
  }

  // 2. Active snow even slightly above 1°C
  if (isSnow) {
    return {
      scene: "snowstorm",
      sceneLabel: "Snowy",
      headline: "Bring an umbrella for the snow",
      message:
        "Snow is in the forecast. Take an umbrella, wear a warm waterproof jacket, and lace up boots with good grip.",
      tags: ["Carry umbrella", "Warm jacket", "Warm boots"],
      hasUmbrella: true,
      isCold: true,
      isHot: false,
      isWindy,
      ariaLabel:
        "Animated pixel cat wearing a winter parka and scarf while opening an umbrella in the snow",
    };
  }

  // 3. Thunderstorm
  if (isThunder) {
    return {
      scene: "storm",
      sceneLabel: "Thunderstorm",
      headline: "Sturdy umbrella & rain jacket weather",
      message:
        "Thunderstorms are passing through. Keep a strong umbrella or hooded raincoat ready, and head indoors during lightning.",
      tags: ["Sturdy umbrella", "Rain jacket", "Stay indoors"],
      hasUmbrella: true,
      isCold: tempC <= 10,
      isHot: false,
      isWindy: true,
      ariaLabel:
        "Animated pixel cat in a hooded rain slicker holding an umbrella tilted against storm rain",
    };
  }

  // 4. Rain, drizzle, or very likely rain today
  if (isRain || rainProb >= 65) {
    const isHeavy = cond.includes("heavy") || cond.includes("violent") || precipMm >= 8;
    const isLight = cond.includes("light") || cond.includes("slight") || cond.includes("drizzle");
    return {
      scene: "rain",
      sceneLabel: isHeavy ? "Heavy rain" : isLight ? "Light rain" : "Rainy",
      headline: isHeavy
        ? "Heavy rain — definitely bring an umbrella"
        : isLight
        ? "Keep an umbrella handy"
        : "Open up — it’s umbrella weather",
      message: isHeavy
        ? `Expect steady rain today. Carry a solid umbrella, wear a waterproof coat, and allow a little extra travel time.`
        : isRain
        ? `Rain is falling now. Grab an umbrella and a light waterproof layer before stepping out.`
        : `Rain is very likely today (${rainProb}% chance). Toss a compact umbrella in your bag.`,
      tags: [
        "Carry umbrella",
        tempC <= 12 ? "Warm raincoat" : "Rain jacket",
        "Dry shoes",
      ],
      hasUmbrella: true,
      isCold: tempC <= 10,
      isHot: false,
      isWindy,
      ariaLabel:
        "Animated pixel cat in a yellow raincoat opening an umbrella as gentle rain falls",
    };
  }

  // 5. Freezing / ≤ 1°C dry — winter jacket + heads-up about umbrella for possible snow
  if (tempC <= 1) {
    return {
      scene: "freezing",
      sceneLabel: "Freezing cold",
      headline: "Dress warm — it’s near or below freezing",
      message: `At ${formattedTemp}, wear a thick winter jacket, beanie, and scarf. Keep a compact umbrella by the door in case a snow shower develops.`,
      tags: ["Winter jacket", "Beanie & scarf", "Umbrella standby"],
      hasUmbrella: false,
      isCold: true,
      isHot: false,
      isWindy,
      ariaLabel:
        "Animated pixel cat wearing a thick winter jacket, beanie, and scarf with tiny visible puffs of cold breath",
    };
  }

  // 6. Fog / Mist / Haze
  if (isFog) {
    return {
      scene: "fog",
      sceneLabel: "Foggy",
      headline: "Low visibility — layer up & take it slow",
      message:
        tempC <= 12
          ? `It’s cool and misty at ${formattedTemp}. Wear a warm jacket and stay visible on roads and crossings.`
          : `Mist is hanging low at ${formattedTemp}. Dress in light layers and take extra care if you’re walking or driving.`,
      tags: [tempC <= 12 ? "Warm jacket" : "Light layers", "High visibility"],
      hasUmbrella: false,
      isCold: tempC <= 10,
      isHot: false,
      isWindy,
      ariaLabel:
        "Animated pixel cat in a scarf holding a small glowing lantern in drifting fog",
    };
  }

  // 7. Winter / Chilly (1°C – 10°C)
  if (tempC <= 10) {
    const umbrellaHint = rainProb >= 35;
    return {
      scene: "winter",
      sceneLabel: "Chilly",
      headline: "Grab a warm jacket before heading out",
      message: `It’s a brisk ${formattedTemp}. A winter jacket and scarf will keep you cozy${
        umbrellaHint
          ? `, and there’s a ${rainProb}% chance of rain or sleet so an umbrella helps.`
          : "."
      }`,
      tags: umbrellaHint
        ? ["Warm jacket", "Scarf", "Compact umbrella"]
        : ["Warm jacket", "Scarf", "Closed shoes"],
      hasUmbrella: false,
      isCold: true,
      isHot: false,
      isWindy,
      ariaLabel:
        "Animated pixel cat wearing a cozy winter jacket and warm scarf with its tail gently swaying",
    };
  }

  // 8. Windy (when mild/warm and not already handled)
  if (isWindy) {
    return {
      scene: "windy",
      sceneLabel: "Windy",
      headline: "Gusty wind — wear a windbreaker",
      message:
        "Strong gusts are blowing through. A wind-resistant jacket works much better than a loose umbrella today.",
      tags: ["Windbreaker", "Hold onto hats"],
      hasUmbrella: false,
      isCold: false,
      isHot: false,
      isWindy: true,
      ariaLabel:
        "Animated pixel cat wearing a windbreaker with its scarf fluttering in the breeze",
    };
  }

  // 9. Summer / Hot (>= 25°C or feels like >= 27°C)
  if (tempC >= 25 || feelsC >= 27) {
    const isVeryHot = tempC >= 31 || feelsC >= 33;
    return {
      scene: "summer",
      sceneLabel: isVeryHot ? "Very hot" : "Sunny & warm",
      headline: isVeryHot
        ? "Light clothes, sun hat & stay hydrated"
        : "Break out the sun hat & sunglasses",
      message: isVeryHot
        ? `It’s ${formattedTemp} out. Wear light, breathable clothes, a wide-brimmed hat, and sunglasses — and carry water with you.`
        : `Warm summer weather at ${formattedTemp}. Go for light clothes, sunglasses, and a hat if you’ll be out in the sun.`,
      tags: isVeryHot
        ? ["Light clothes", "Sun hat & shades", "Drink water"]
        : ["Light clothes", "Sun hat", "Sunglasses"],
      hasUmbrella: false,
      isCold: false,
      isHot: true,
      isWindy: false,
      ariaLabel:
        "Animated pixel cat wearing a straw sun hat, dark sunglasses, and a light summer shirt with a chilled drink",
    };
  }

  // 10. Warm & Pleasant (18°C – 24°C)
  if (tempC >= 18) {
    return {
      scene: "warm",
      sceneLabel: isClear ? "Pleasant & sunny" : "Mild & warm",
      headline: isClear
        ? "Light layers & sunglasses weather"
        : "Comfortable T-shirt weather",
      message: isClear
        ? `A pleasant ${formattedTemp}. Light clothes are plenty, and sunglasses will come in handy outside.`
        : `Mild and easy at ${formattedTemp}. Light, comfortable clothing is all you need${
            rainProb >= 35 ? ` — maybe pack a small umbrella (${rainProb}% rain chance).` : "."
          }`,
      tags: isClear
        ? ["Light clothes", "Sunglasses"]
        : rainProb >= 35
        ? ["Light layers", "Compact umbrella"]
        : ["Light layers"],
      hasUmbrella: false,
      isCold: false,
      isHot: false,
      isWindy: false,
      ariaLabel:
        "Animated pixel cat wearing a light breathable shirt in pleasant weather with sunglasses on sunny days",
    };
  }

  // 11. Cool / Crisp (10°C – 17°C)
  const carryCompactUmbrella = rainProb >= 35;
  return {
    scene: "cool",
    sceneLabel: "Cool",
    headline: "Light jacket or sweater weather",
    message: `Crisp at ${formattedTemp}. A hoodie, cardigan, or light jacket keeps things comfortable${
      carryCompactUmbrella
        ? `, with a ${rainProb}% chance of rain later.`
        : "."
    }`,
    tags: carryCompactUmbrella
      ? ["Light jacket", "Long sleeves", "Compact umbrella"]
      : ["Light jacket", "Long sleeves"],
    hasUmbrella: false,
    isCold: false,
    isHot: false,
    isWindy: false,
    ariaLabel:
      "Animated pixel cat wearing a light cardigan jacket in cool, crisp air",
  };
}
