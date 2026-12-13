export interface PhoneListing {
  model: string | null;
  storage: string | null;
  battery: number | null;
  price: number | null;
  contact: string | null;
  rawText: string;
}

function cleanText(text: string): string {
  return text
    .replace(/&nbsp;/gi, " ")
    .replace(/&amp;/gi, "&")
    .replace(/&#\d+;/g, " ")
    .replace(/[\u200B-\u200D\uFEFF]/g, "")
    .replace(/\s+/g, " ")
    .trim();
}

function normalizeModelName(raw: string): string {
  const cleaned = raw.trim().replace(/\s+/g, " ");

  const iphoneMatch = cleaned.match(
    /^iphone\s*(\d{1,2})\s*(pro\s*max|pro|max|plus|mini|e)?$/i,
  );
  if (iphoneMatch) {
    const num = iphoneMatch[1];
    const suffixRaw = (iphoneMatch[2] ?? "").toLowerCase().replace(/\s+/g, "");
    const suffixMap: Record<string, string> = {
      promax: "Pro Max",
      pro: "Pro",
      max: "Max",
      plus: "Plus",
      mini: "Mini",
      e: "e",
    };
    const suffix = suffixMap[suffixRaw] ? ` ${suffixMap[suffixRaw]}` : "";
    return `iPhone ${num}${suffix}`;
  }

  const samsungMatch = cleaned.match(
    /^(?:samsung\s*)?(?:galaxy\s*)?(s|a|z|m|note)\s*(\d{1,3})\s*(ultra|plus|fe|5g)?$/i,
  );
  if (samsungMatch && samsungMatch[1] && samsungMatch[2]) {
    const series = samsungMatch[1].toUpperCase();
    const num = samsungMatch[2];
    const suffixRaw = (samsungMatch[3] ?? "").toLowerCase();
    const suffixMap: Record<string, string> = {
      ultra: "Ultra",
      plus: "Plus",
      fe: "FE",
      "5g": "5G",
    };
    const suffix = suffixMap[suffixRaw] ? ` ${suffixMap[suffixRaw]}` : "";
    return `Samsung ${series}${num}${suffix}`;
  }

  return cleaned
    .split(" ")
    .map((word) => {
      if (/^(poco|pro|max|plus|ultra|fe|5g|se|xr|xs)$/i.test(word)) {
        return word.toUpperCase() === "POCO"
          ? "POCO"
          : word.charAt(0).toUpperCase() + word.slice(1).toLowerCase();
      }
      return word.charAt(0).toUpperCase() + word.slice(1).toLowerCase();
    })
    .join(" ");
}

function findModel(text: string): string | null {
  const patterns = [
    /\biphone\s*\d{1,2}\s*(?:pro\s*max|pro|max|plus|mini|e)?\b/i,
    /\b(?:samsung\s*)?(?:galaxy\s*)?(?:s|a|z|m|note)\s*\d{1,3}\s*(?:ultra|plus|fe|5g)?\b/i,
    /\b(?:redmi\s+(?:note\s*)?|redmi\s*note\s*)\d{1,2}[a-z]?\s*(?:pro\s*plus|pro\s*\+|pro|max|plus|s|c)?\b/i,
    /\b(?:xiaomi|poco|oppo|vivo|realme|honor|google\s*pixel|oneplus|huawei)\s+[a-z0-9][a-z0-9\s+-]{1,22}\b/i,
  ];

  for (const pattern of patterns) {
    const match = text.match(pattern);
    if (match) {
      return normalizeModelName(match[0]);
    }
  }

  return null;
}

function findStorage(text: string): string | null {
  const match = text.match(
    /\b(?:\d+\s*\/\s*)?(64|128|256|512|1024)\s*(?:gb|гб)\b/i,
  );

  if (!match) {
    const tbMatch = text.match(/\b(?:\d+\s*\/\s*)?(1|2)\s*(?:tb|тб)\b/i);
    return tbMatch ? `${tbMatch[1]}TB` : null;
  }

  return Number(match[1]) === 1024 ? "1TB" : `${match[1]}GB`;
}

function findBattery(text: string): number | null {
  const match = text.match(
    /(?:АКБ|батарея|battery|battery health|batareya|yomkost|ёмкость|емкость)\s*[:\-]?\s*(100|[1-9]?\d)\s*%/i,
  );

  if (match) return Number(match[1]);

  const percent = text.match(/\b(100|[6-9]\d)\s*%\b/);
  return percent ? Number(percent[1]) : null;
}

function findPrice(text: string): number | null {
  const currency = text.match(
    /(\d[\d\s.,]*)\s*(?:\$|usd|доллар(?:ов)?|у\.е\.?)/i,
  );
  if (currency?.[1]) {
    const value = Number(
      currency[1].replace(/[\s,]/g, "").replace(/\.(?=.*\.)/g, ""),
    );
    return Number.isFinite(value) && value > 10 ? value : null;
  }

  const labeled = text.match(
    /(?:narxi|цена|стоимость|price)\s*[:\-]?\s*(\d[\d\s.,]*)/i,
  );

  if (labeled?.[1]) {
    const value = Number(labeled[1].replace(/[\s,]/g, ""));
    return Number.isFinite(value) && value > 10 ? value : null;
  }

  return null;
}

function findContact(text: string): string | null {
  const match = text.match(/(?:\+?998|8)\s*[\d\s()-]{8,18}/);
  return match?.[0]?.replace(/[^\d+]/g, "") ?? null;
}

export function parsePhoneListing(input: string): PhoneListing {
  const text = cleanText(input);

  return {
    model: findModel(text),
    storage: findStorage(text),
    battery: findBattery(text),
    price: findPrice(text),
    contact: findContact(text),
    rawText: input,
  };
}
