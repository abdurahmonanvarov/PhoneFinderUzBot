export interface PhoneListing {
  model: string | null;
  storage: string | null;
  battery: number | null;
  price: number | null;
  installment: string | null;
  locations: string | null;
  contact: string | null;
  isSold: boolean;
  rawText: string;
}

function cleanLine(text: string): string {
  return text
    .replace(/&nbsp;/gi, " ")
    .replace(/&amp;/gi, "&")
    .replace(/&#\d+;/g, " ")
    .replace(/[\u200B-\u200D\uFEFF]/g, "")
    .trim();
}

// Kompyuter, noutbuk, planshet, soat va aksessuarlarni filtrlab tashlaydigan qoida
function isNonPhoneDevice(text: string): boolean {
  const nonPhoneRegex =
    /\b(macbook|макбук|noutbuk|ноутбук|laptop|ultrabook|monoblok|моноблок|kompyuter|компьютер|pc|core\s*i[3579]|intel\s*core|ryzen|celeron|pentium|rtx\s*\d+|gtx\s*\d+|geforce|radeon|ssd|hdd|ddr[345]|videokarta|видеокарта|monitor|монитор|klaviatura|клавиатура|mishka|мышка|printer|принтер|ipad|айпад|planshet|планшет|galaxy\s*tab|mi\s*pad|apple\s*watch|galaxy\s*watch|smart\s*watch|airpods|earbuds|naushnik|наушник|playstation|ps4|ps5|xbox)\b/i;

  return nonPhoneRegex.test(text);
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

function checkIsSold(text: string): boolean {
  return /(?:^|\s|[^\p{L}])(sotildi|сотилди|продано|продан|sold|sotilgan|сотилган)(?:$|\s|[^\p{L}])/iu.test(
    text,
  );
}

function findModel(text: string): string | null {
  // Avval kompyuter/noutbuk/aksessuar ekanligini tekshiramiz — shunday bo'lsa darhol rad etamiz
  if (isNonPhoneDevice(text)) {
    return null;
  }

  const flatText = text.replace(/\s+/g, " ");

  const patterns = [
    // iPhone modellari (iPhone 11 - iPhone 17 Pro Max, SE, XR, XS)
    /\biphone\s*(?:\d{1,2}|se|xr|xs|x)\s*(?:pro\s*max|pro|max|plus|mini|e)?\b/i,

    // Aniq Samsung yoki Galaxy nomi bilan kelgan modellar (Samsung S24 Ultra, Galaxy A55, Samsung M31 va h.k.)
    /\b(?:samsung\s+|galaxy\s+)(?:s|a|z|m|note|j)\s*\d{1,3}\s*(?:ultra|plus|fe|5g)?\b/i,

    // "Samsung" so'zisiz keladigan mashhur Galaxy seriyalari (faqat 2 xonali S20-S25, A10-A73, Note 10/20, Z Fold/Flip)
    /\b(?:s2[0-6]|a[1-7]\d|note\s*(?:10|20)|z\s*(?:fold|flip)\s*\d?)\s*(?:ultra|plus|fe|5g)?\b/i,

    // Redmi modellari
    /\b(?:redmi\s+(?:note\s*)?|redmi\s*note\s*)\d{1,2}[a-z]?\s*(?:pro\s*plus|pro\s*\+|pro|max|plus|s|c)?\b/i,

    // Boshqa telefon brendlari
    /\b(?:xiaomi|poco|oppo|vivo|realme|honor|google\s*pixel|oneplus|huawei)\s+[a-z0-9][a-z0-9\s+-]{1,22}\b/i,
  ];

  for (const pattern of patterns) {
    const match = flatText.match(pattern);
    if (match) {
      return normalizeModelName(match[0]);
    }
  }

  // Fallback: Birinchi qator aniq telefon brendi bilan boshlansa
  const firstLine = text
    .split("\n")
    .map((l) => l.replace(/[^\p{L}\p{N}\s+-]/gu, "").trim())
    .find((l) => l.length >= 4 && l.length <= 35);

  if (
    firstLine &&
    /^(iphone|samsung|galaxy|redmi|xiaomi|poco|pixel|honor|huawei|oppo|vivo|realme)\b/i.test(
      firstLine,
    )
  ) {
    return normalizeModelName(firstLine);
  }

  return null;
}

function findStorage(text: string): string | null {
  const emojiMatch = text.match(
    /🧠\s*(?:\d+\s*\/\s*)?(64|128|256|512|1024)\s*(?:gb|гб)?/i,
  );
  if (emojiMatch?.[1]) {
    return Number(emojiMatch[1]) === 1024 ? "1TB" : `${emojiMatch[1]}GB`;
  }

  const match = text.match(
    /\b(?:\d+\s*\/\s*)?(64|128|256|512|1024)\s*(?:gb|гб)\b/i,
  );
  if (match?.[1]) {
    return Number(match[1]) === 1024 ? "1TB" : `${match[1]}GB`;
  }

  const tbMatch = text.match(/\b(?:\d+\s*\/\s*)?(1|2)\s*(?:tb|тб)\b/i);
  return tbMatch ? `${tbMatch[1]}TB` : null;
}

function findBattery(text: string): number | null {
  const emojiMatch = text.match(/🔋\s*(100|[1-9]?\d)\s*%?/);
  if (emojiMatch?.[1]) {
    return Number(emojiMatch[1]);
  }

  const match = text.match(
    /(?:АКБ|батарея|battery|battery health|batareya|yomkost|ёмкость|емкость)\s*[:\-]?\s*(100|[1-9]?\d)\s*%/i,
  );
  if (match?.[1]) return Number(match[1]);

  const percent = text.match(/\b(100|[6-9]\d)\s*%\b/);
  return percent?.[1] ? Number(percent[1]) : null;
}

function findPrice(text: string): number | null {
  const emojiPrice = text.match(/(?:💵|💰|💲)\s*(\d[\d\s.,]*)\s*(?:\$|usd)?/i);
  if (emojiPrice?.[1]) {
    const val = Number(emojiPrice[1].replace(/[\s,]/g, ""));
    if (Number.isFinite(val) && val > 20) return val;
  }

  const linesWithoutInstallment = text
    .split("\n")
    .filter(
      (line) =>
        !/(бошига|boshiga|ой|oy|месяц|муддатли|muddatli|рассрочка)/i.test(line),
    )
    .join(" ");

  const currency = linesWithoutInstallment.match(
    /(\d[\d\s.,]*)\s*(?:\$|usd|доллар(?:ов)?|у\.е\.?)/i,
  );
  if (currency?.[1]) {
    const value = Number(
      currency[1].replace(/[\s,]/g, "").replace(/\.(?=.*\.)/g, ""),
    );
    if (Number.isFinite(value) && value > 20) return value;
  }

  const labeled = linesWithoutInstallment.match(
    /(?:narxi|нархи|цена|стоимость|price)\s*[:\-]?\s*(\d[\d\s.,]*)/i,
  );
  if (labeled?.[1]) {
    const value = Number(labeled[1].replace(/[\s,]/g, ""));
    if (Number.isFinite(value) && value > 20) return value;
  }

  return null;
}

function findInstallment(text: string): string | null {
  const lines = text
    .split("\n")
    .map((l) => l.trim())
    .filter(Boolean);
  const installmentLines: string[] = [];
  let inInstallmentBlock = false;

  for (const line of lines) {
    if (
      /(муддатли\s*т[уўo'o]лов|muddatli\s*to['‘’]?lov|рассрочка|nasiya)/i.test(
        line,
      )
    ) {
      if (/(yo['‘’]?q|й[уў]қ|нет)/i.test(line)) {
        return null;
      }
      inInstallmentBlock = true;
      continue;
    }

    if (
      /^(?:бошига|boshiga|первоначальный)\s*[:\-]?\s*\d+/i.test(line) ||
      /^\d{1,2}\s*(?:ой|oy|месяц\w*)\s*[:\-]?\s*\d+/i.test(line)
    ) {
      inInstallmentBlock = true;
      installmentLines.push(line);
      continue;
    }

    if (inInstallmentBlock && (line.includes("📍") || /\+?998/.test(line))) {
      inInstallmentBlock = false;
    }
  }

  if (installmentLines.length === 0) return null;
  return installmentLines.join("\n");
}

function findLocations(text: string): string | null {
  const lines = text.split("\n");
  const locations: string[] = [];

  for (const line of lines) {
    if (
      line.includes("📍") ||
      /(?:fillial|filial|филиал|manzil|манзил|адрес)\s*[:\-]/i.test(line)
    ) {
      const cleaned = line
        .replace(/\(https?:\/\/[^\s)]+\)/gi, "")
        .replace(/https?:\/\/\S+/gi, "")
        .replace(/📍/g, "")
        .trim();

      if (cleaned.length >= 3) {
        locations.push(cleaned);
      }
    }
  }

  if (locations.length === 0) return null;
  return Array.from(new Set(locations)).join("\n📍 ");
}

function findContact(text: string): string | null {
  const matches = text.match(
    /(?:\+?998|8)[\s()-]*\d{2}[\s()-]*\d{3}[\s()-]*\d{2}[\s()-]*\d{2}/g,
  );
  if (!matches || matches.length === 0) return null;

  const formatted = matches.map((m) => {
    const digits = m.replace(/\D/g, "");
    if (digits.length === 12 && digits.startsWith("998")) {
      return `+${digits.slice(0, 3)}-${digits.slice(3, 5)}-${digits.slice(5, 8)}-${digits.slice(8, 10)}-${digits.slice(10, 12)}`;
    }
    if (digits.length === 9) {
      return `+998-${digits.slice(0, 2)}-${digits.slice(2, 5)}-${digits.slice(5, 7)}-${digits.slice(7, 9)}`;
    }
    return m.trim();
  });

  return Array.from(new Set(formatted)).join(", ");
}

export function parsePhoneListing(input: string): PhoneListing {
  const cleanedLines = input
    .split("\n")
    .map(cleanLine)
    .filter(Boolean)
    .join("\n");

  return {
    model: findModel(cleanedLines),
    storage: findStorage(cleanedLines),
    battery: findBattery(cleanedLines),
    price: findPrice(cleanedLines),
    installment: findInstallment(cleanedLines),
    locations: findLocations(cleanedLines),
    contact: findContact(cleanedLines),
    isSold: checkIsSold(cleanedLines),
    rawText: input,
  };
}
