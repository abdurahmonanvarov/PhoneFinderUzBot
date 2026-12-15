import "dotenv/config";
import http from "node:http";

import { Bot, Keyboard, InlineKeyboard } from "grammy";
import Database from "better-sqlite3";
import { startMonitor } from "./collector/monitor.js";

// ==========================================
// 1. SOZLAMALAR
// ==========================================

const token = process.env.BOT_TOKEN;

if (!token) {
  throw new Error("BOT_TOKEN .env faylida topilmadi!");
}

const OWNER_ADMIN_ID = "5691120058";

const extraAdminIds = (process.env.ADMIN_IDS ?? "")
  .split(",")
  .map((id) => id.trim())
  .filter(Boolean);

const adminIds = new Set([OWNER_ADMIN_ID, ...extraAdminIds]);

const bot = new Bot(token);
const db = new Database("phonefinder.db");

db.pragma("journal_mode = WAL");
db.pragma("foreign_keys = ON");
db.pragma("busy_timeout = 5000");

// ==========================================
// 2. DATABASE
// ==========================================

db.exec(`
  CREATE TABLE IF NOT EXISTS users (
    id INTEGER PRIMARY KEY,
    username TEXT,
    first_name TEXT,
    last_name TEXT,
    first_seen TEXT DEFAULT CURRENT_TIMESTAMP,
    last_seen TEXT DEFAULT CURRENT_TIMESTAMP
  );

  CREATE TABLE IF NOT EXISTS channels (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    username TEXT UNIQUE NOT NULL,
    added_at TEXT DEFAULT CURRENT_TIMESTAMP
  );

  CREATE TABLE IF NOT EXISTS listings (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    source_username TEXT NOT NULL,
    message_id INTEGER NOT NULL,
    model TEXT,
    storage TEXT,
    battery INTEGER,
    price REAL,
    installment TEXT,
    locations TEXT,
    contact TEXT,
    raw_text TEXT NOT NULL,
    post_url TEXT,
    posted_at TEXT,
    collected_at TEXT DEFAULT CURRENT_TIMESTAMP,
    UNIQUE(source_username, message_id)
  );
`);

// ==========================================
// 3. TYPES
// ==========================================

interface SearchState {
  brand: string;
  models: string[];
  model: string;
  storage: string | null;
  batteryRange: [number, number] | null;
  offset: number;
}

interface Listing {
  id: number;
  source_username: string;
  message_id: number;
  model: string;
  storage: string | null;
  battery: number | null;
  price: number | null;
  installment: string | null;
  locations: string | null;
  contact: string | null;
  post_url: string | null;
  posted_at: string | null;
  collected_at: string;
}

const searchStates = new Map<number, SearchState>();

// ==========================================
// 4. ADMIN TEKSHIRUVI
// ==========================================

function isAdmin(userId?: number): boolean {
  return userId !== undefined && adminIds.has(String(userId));
}

// ==========================================
// 5. KEYBOARDS
// ==========================================

function userKeyboard() {
  return new Keyboard()
    .text("📱 Telefon qidirish")
    .row()
    .text("ℹ️ Yordam")
    .resized();
}

function adminKeyboard() {
  return new Keyboard()
    .text("📊 Statistika")
    .row()
    .text("📡 Kanallar ro'yxati")
    .row()
    .text("➕ Kanal qo'shish")
    .text("➖ Kanal o'chirish")
    .row()
    .text("👤 Foydalanuvchi menyusi")
    .resized();
}

// ==========================================
// 6. QIDIRUV — BRENDLAR
// ==========================================

const BRANDS = [
  { key: "iphone", label: "🍎 iPhone" },
  { key: "samsung", label: "📱 Samsung" },
  { key: "xiaomi", label: "🔴 Xiaomi" },
  { key: "redmi", label: "🔴 Redmi" },
  { key: "poco", label: "🟡 POCO" },
  { key: "other", label: "📱 Boshqa" },
];

function getBrand(model: string): string {
  const value = model.toLowerCase();

  if (value.includes("iphone")) return "iphone";

  if (value.includes("samsung") || value.includes("galaxy")) {
    return "samsung";
  }

  if (value.includes("redmi")) return "redmi";
  if (value.includes("poco")) return "poco";
  if (value.includes("xiaomi")) return "xiaomi";

  return "other";
}

function getBrandKeyboard() {
  const keyboard = new InlineKeyboard();

  for (const brand of BRANDS) {
    keyboard.text(brand.label, `pf:brand:${brand.key}`).row();
  }

  return keyboard;
}

// ==========================================
// 7. QIDIRUV — MODELLAR (BAZADA BOR MODELLAR)
// ==========================================

function getModels(brand: string): string[] {
  const rows = db
    .prepare(
      `
      SELECT DISTINCT model
      FROM listings
      WHERE model IS NOT NULL
      ORDER BY model COLLATE NOCASE
    `,
    )
    .all() as { model: string }[];

  return rows
    .map((row) => row.model)
    .filter((model) => getBrand(model) === brand);
}

function getModelKeyboard(models: string[]) {
  const keyboard = new InlineKeyboard();

  models.slice(0, 90).forEach((model, index) => {
    keyboard.text(model, `pf:model:${index}`);
    if (index % 2 === 1) {
      keyboard.row();
    }
  });

  if (models.length % 2 === 1) {
    keyboard.row();
  }

  keyboard.text("⬅️ Brendlarni tanlash", "pf:back:brands");

  return keyboard;
}

// ==========================================
// 8. QIDIRUV — XOTIRA (BAZADA SHU MODEL UCHUN BORLARI)
// ==========================================

function normalizeStorageKey(raw: string): string {
  return raw.replace(/\s+/g, "").toUpperCase();
}

function formatStorageLabel(norm: string): string {
  if (norm === "1024GB" || norm === "1TB") return "1 TB";
  if (norm === "2048GB" || norm === "2TB") return "2 TB";
  return norm.replace(/GB$/i, " GB");
}

function getAvailableStorages(model: string): string[] {
  const rows = db
    .prepare(
      `
      SELECT DISTINCT UPPER(REPLACE(storage, ' ', '')) AS norm_storage
      FROM listings
      WHERE LOWER(model) = LOWER(?)
        AND storage IS NOT NULL
        AND TRIM(storage) != ''
    `,
    )
    .all(model) as { norm_storage: string }[];

  const order = ["64GB", "128GB", "256GB", "512GB", "1TB", "1024GB", "2TB"];

  return rows
    .map((r) => normalizeStorageKey(r.norm_storage))
    .filter(Boolean)
    .sort((a, b) => {
      const ia = order.indexOf(a);
      const ib = order.indexOf(b);
      if (ia === -1 && ib === -1) return a.localeCompare(b);
      if (ia === -1) return 1;
      if (ib === -1) return -1;
      return ia - ib;
    });
}

function getDynamicStorageKeyboard(model: string) {
  const storages = getAvailableStorages(model);
  const keyboard = new InlineKeyboard();

  keyboard.text("Barchasi", "pf:storage:all").row();

  storages.forEach((st, index) => {
    keyboard.text(formatStorageLabel(st), `pf:storage:${st}`);
    if (index % 2 === 1) {
      keyboard.row();
    }
  });

  if (storages.length % 2 === 1) {
    keyboard.row();
  }

  keyboard.text("⬅️ Modellarga qaytish", "pf:back:models");

  return keyboard;
}

// ==========================================
// 9. QIDIRUV — YOMKOST (BAZADA SHU MODEL VA XOTIRA UCHUN BORLARI)
// ==========================================

interface BatteryBucket {
  key: string;
  label: string;
  min: number;
  max: number;
  count: number;
}

function getAvailableBatteryBuckets(
  model: string,
  storage: string | null,
): { buckets: BatteryBucket[]; totalCount: number } {
  const conditions = ["LOWER(model) = LOWER(?)"];
  const values: (string | number)[] = [model];

  if (storage) {
    conditions.push("UPPER(REPLACE(storage, ' ', '')) = ?");
    values.push(normalizeStorageKey(storage));
  }

  const rows = db
    .prepare(
      `
      SELECT battery
      FROM listings
      WHERE ${conditions.join(" AND ")}
    `,
    )
    .all(...values) as { battery: number | null }[];

  const totalCount = rows.length;

  const definitions = [
    { key: "70-80", label: "🔋 70% - 80%", min: 70, max: 80 },
    { key: "80-90", label: "🔋 80% - 90%", min: 80, max: 90 },
    { key: "90-100", label: "🔋 90% - 100%", min: 90, max: 100 },
  ];

  const buckets: BatteryBucket[] = definitions
    .map((def) => {
      const count = rows.filter(
        (r) =>
          r.battery !== null && r.battery >= def.min && r.battery <= def.max,
      ).length;
      return { ...def, count };
    })
    .filter((b) => b.count > 0);

  return { buckets, totalCount };
}

function getDynamicBatteryKeyboard(model: string, storage: string | null) {
  const { buckets, totalCount } = getAvailableBatteryBuckets(model, storage);
  const keyboard = new InlineKeyboard();

  for (const bucket of buckets) {
    keyboard
      .text(`${bucket.label} (${bucket.count} ta)`, `pf:bat:${bucket.key}`)
      .row();
  }

  keyboard
    .text(`Barchasi (${totalCount} ta e'lon)`, "pf:bat:all")
    .row()
    .text("⬅️ Xotiraga qaytish", "pf:back:storage");

  return keyboard;
}

// ==========================================
// 10. QIDIRUV — SQL
// ==========================================

function buildConditions(state: SearchState) {
  const conditions = ["LOWER(model) = LOWER(?)"];
  const values: (string | number)[] = [state.model];

  if (state.storage) {
    conditions.push("UPPER(REPLACE(storage, ' ', '')) = ?");
    values.push(normalizeStorageKey(state.storage));
  }

  if (state.batteryRange) {
    const [minBat, maxBat] = state.batteryRange;
    conditions.push("battery IS NOT NULL AND battery >= ? AND battery <= ?");
    values.push(minBat, maxBat);
  }

  return {
    where: conditions.join(" AND "),
    values,
  };
}

function getListing(state: SearchState) {
  const { where, values } = buildConditions(state);

  const count = db
    .prepare(
      `
      SELECT COUNT(*) AS total
      FROM listings
      WHERE ${where}
    `,
    )
    .get(...values) as { total: number };

  if (count.total === 0) {
    return { listing: undefined, total: 0 };
  }

  const offset = state.offset % count.total;

  const listing = db
    .prepare(
      `
      SELECT *
      FROM listings
      WHERE ${where}
      ORDER BY
        COALESCE(posted_at, collected_at) DESC,
        id DESC
      LIMIT 1 OFFSET ?
    `,
    )
    .get(...values, offset) as Listing | undefined;

  return {
    listing,
    total: count.total,
  };
}

// ==========================================
// 11. QIDIRUV — NATIJA FORMATI
// ==========================================

function formatListing(listing: Listing, index: number, total: number) {
  const isIphone = getBrand(listing.model) === "iphone";

  const lines = [
    `📱 ${listing.model.toUpperCase()}`,
    "",
    `🧠 Xotira: ${listing.storage ?? "Ko'rsatilmagan"}`,
  ];

  if (isIphone) {
    lines.push(
      `🔋 Yomkost: ${
        listing.battery !== null ? `${listing.battery}%` : "Ko'rsatilmagan"
      }`,
    );
  }

  lines.push(
    `💵 Narxi: ${
      listing.price !== null ? `${listing.price}$` : "Ko'rsatilmagan"
    }`,
  );

  if (listing.installment) {
    lines.push("", "📄 Muddatli to'lov bor:", listing.installment);
  }

  if (listing.locations) {
    lines.push("", `📍 ${listing.locations}`);
  }

  lines.push(
    "",
    `📞 Buyurtma uchun: ${listing.contact ?? "Ko'rsatilmagan"}`,
    `📡 Manba: @${listing.source_username}`,
    `📄 E'lon: ${index + 1} / ${total}`,
  );

  return lines.join("\n");
}

function getResultKeyboard(listing?: Listing) {
  const keyboard = new InlineKeyboard();

  if (listing) {
    keyboard.text("🔄 Yana shunga o'xshash", "pf:next").row();

    if (listing.post_url) {
      keyboard.url("🔗 Original Telegram e'loni", listing.post_url).row();
    }
  }

  keyboard.text("🔍 Yangi qidiruv", "pf:back:brands");

  return keyboard;
}

async function renderMessage(ctx: any, text: string, keyboard: InlineKeyboard) {
  try {
    await ctx.editMessageText(text, { reply_markup: keyboard });
  } catch {
    await ctx.reply(text, { reply_markup: keyboard });
  }
}

async function showResult(ctx: any) {
  const userId = ctx.from?.id;

  if (!userId) return;

  const state = searchStates.get(userId);

  if (!state) {
    await ctx.reply("Qidiruvni qaytadan boshlang.");
    return;
  }

  const { listing, total } = getListing(state);

  if (!listing) {
    await renderMessage(
      ctx,
      "😕 Bu filtrlarga mos e'lon topilmadi.\n\n" +
        "Boshqa filtrlarni tanlab ko'ring.",
      getResultKeyboard(),
    );

    return;
  }

  const text = formatListing(listing, state.offset % total, total);

  await renderMessage(ctx, text, getResultKeyboard(listing));
}

// ==========================================
// 12. FOYDALANUVCHILARNI HISOBLASH
// ==========================================

bot.use(async (ctx, next) => {
  if (ctx.from) {
    db.prepare(
      `
      INSERT INTO users (
        id,
        username,
        first_name,
        last_name
      )
      VALUES (?, ?, ?, ?)

      ON CONFLICT(id) DO UPDATE SET
        username = excluded.username,
        first_name = excluded.first_name,
        last_name = excluded.last_name,
        last_seen = CURRENT_TIMESTAMP
    `,
    ).run(
      ctx.from.id,
      ctx.from.username ?? null,
      ctx.from.first_name,
      ctx.from.last_name ?? null,
    );
  }

  await next();
});

// ==========================================
// 13. STATISTIKA
// ==========================================

function getStatistics() {
  const totalUsers = db
    .prepare("SELECT COUNT(*) AS total FROM users")
    .get() as { total: number };

  const todayUsers = db
    .prepare(
      `
      SELECT COUNT(*) AS total
      FROM users
      WHERE date(first_seen) = date('now')
    `,
    )
    .get() as { total: number };

  const weekUsers = db
    .prepare(
      `
      SELECT COUNT(*) AS total
      FROM users
      WHERE first_seen >= datetime('now', '-7 days')
    `,
    )
    .get() as { total: number };

  const totalChannels = db
    .prepare("SELECT COUNT(*) AS total FROM channels")
    .get() as { total: number };

  const totalListings = db
    .prepare("SELECT COUNT(*) AS total FROM listings")
    .get() as { total: number };

  return {
    totalUsers: totalUsers.total,
    todayUsers: todayUsers.total,
    weekUsers: weekUsers.total,
    totalChannels: totalChannels.total,
    totalListings: totalListings.total,
  };
}

async function showStatistics(ctx: any) {
  const stats = getStatistics();

  await ctx.reply(
    "📊 PHONEFINDER UZ — STATISTIKA\n\n" +
      `👥 Jami foydalanuvchilar: ${stats.totalUsers}\n` +
      `🆕 Bugun qo'shilganlar: ${stats.todayUsers}\n` +
      `📅 Oxirgi 7 kun: ${stats.weekUsers}\n` +
      `📡 Kanallar soni: ${stats.totalChannels}\n` +
      `📱 Telefon e'lonlari: ${stats.totalListings}`,
    {
      reply_markup: adminKeyboard(),
    },
  );
}

// ==========================================
// 14. KANALLAR RO'YXATI
// ==========================================

async function showChannels(ctx: any) {
  const channels = db
    .prepare(
      `
      SELECT username, added_at
      FROM channels
      ORDER BY id DESC
    `,
    )
    .all() as {
    username: string;
    added_at: string;
  }[];

  if (channels.length === 0) {
    await ctx.reply("📡 Hozircha kanallar qo'shilmagan.", {
      reply_markup: adminKeyboard(),
    });

    return;
  }

  const channelList = channels
    .map((channel, index) => `${index + 1}. @${channel.username}`)
    .join("\n");

  await ctx.reply(
    `📡 KANALLAR RO'YXATI\n\n${channelList}\n\nJami: ${channels.length} ta`,
    {
      reply_markup: adminKeyboard(),
    },
  );
}

// ==========================================
// 15. ADMIN PANEL
// ==========================================

async function showAdminPanel(ctx: any) {
  if (!isAdmin(ctx.from?.id)) {
    await ctx.reply("⛔ Sizda admin huquqi mavjud emas.");
    return;
  }

  const stats = getStatistics();

  await ctx.reply(
    "🛠 PHONEFINDER UZ — ADMIN PANEL\n\n" +
      `👥 Foydalanuvchilar: ${stats.totalUsers}\n` +
      `📡 Kanallar: ${stats.totalChannels}\n` +
      `📱 E'lonlar: ${stats.totalListings}\n\n` +
      "Kerakli bo'limni tanlang:",
    {
      reply_markup: adminKeyboard(),
    },
  );
}

bot.command("admin", showAdminPanel);

// ==========================================
// 16. START
// ==========================================

bot.command("start", async (ctx) => {
  if (isAdmin(ctx.from?.id)) {
    await ctx.reply(
      "Assalomu alaykum, administrator! 👋\n\n" +
        "PhoneFinder UZ boshqaruv paneliga xush kelibsiz.",
      {
        reply_markup: adminKeyboard(),
      },
    );

    return;
  }

  await ctx.reply(
    "Assalomu alaykum! PhoneFinder UZ botiga xush kelibsiz! 📱\n\n" +
      "Bu yerda telefon e'lonlarini qidirishingiz mumkin.",
    {
      reply_markup: userKeyboard(),
    },
  );
});

// ==========================================
// 17. ADMIN TUGMALARI
// ==========================================

bot.hears("📊 Statistika", async (ctx) => {
  if (!isAdmin(ctx.from?.id)) return;
  await showStatistics(ctx);
});

bot.hears("📡 Kanallar ro'yxati", async (ctx) => {
  if (!isAdmin(ctx.from?.id)) return;
  await showChannels(ctx);
});

bot.hears("➕ Kanal qo'shish", async (ctx) => {
  if (!isAdmin(ctx.from?.id)) return;

  await ctx.reply(
    "➕ KANAL QO'SHISH\n\n" +
      "Quyidagi buyruqdan foydalan:\n" +
      "/addchannel @kanal_username",
    {
      reply_markup: adminKeyboard(),
    },
  );
});

bot.hears("➖ Kanal o'chirish", async (ctx) => {
  if (!isAdmin(ctx.from?.id)) return;

  await ctx.reply(
    "➖ KANALNI O'CHIRISH\n\n" +
      "Quyidagi buyruqdan foydalan:\n" +
      "/removechannel @kanal_username",
    {
      reply_markup: adminKeyboard(),
    },
  );
});

bot.hears("👤 Foydalanuvchi menyusi", async (ctx) => {
  if (!isAdmin(ctx.from?.id)) return;

  await ctx.reply("Foydalanuvchi menyusi:", {
    reply_markup: userKeyboard(),
  });
});

// ==========================================
// 18. TELEFON QIDIRISHNI BOSHLASH
// ==========================================

bot.hears("📱 Telefon qidirish", async (ctx) => {
  if (!ctx.from) return;

  searchStates.set(ctx.from.id, {
    brand: "",
    models: [],
    model: "",
    storage: null,
    batteryRange: null,
    offset: 0,
  });

  await ctx.reply("📱 PHONEFINDER UZ\n\nTelefon brendini tanlang:", {
    reply_markup: getBrandKeyboard(),
  });
});

// ==========================================
// 19. BREND TANLASH
// ==========================================

bot.callbackQuery(/^pf:brand:(.+)$/, async (ctx) => {
  const state = searchStates.get(ctx.from.id);
  const brand = ctx.match[1];

  if (!brand) {
    await ctx.answerCallbackQuery({
      text: "Brend tanlanmadi.",
      show_alert: true,
    });
    return;
  }

  if (!state) {
    await ctx.answerCallbackQuery({
      text: "Qidiruvni qaytadan boshlang.",
      show_alert: true,
    });
    return;
  }

  const models = getModels(brand);

  if (models.length === 0) {
    await ctx.answerCallbackQuery({
      text: "Bu brend bo'yicha hozircha e'lon yo'q.",
      show_alert: true,
    });
    return;
  }

  state.brand = brand;
  state.models = models;

  await ctx.answerCallbackQuery();

  const brandLabel = BRANDS.find((item) => item.key === brand)?.label ?? brand;

  await renderMessage(
    ctx,
    `${brandLabel} (${models.length} xil model mavjud)\n\nModelni tanlang:`,
    getModelKeyboard(models),
  );
});

// ==========================================
// 20. MODEL TANLASH -> BAZADA BOR XOTIRALARNI CHIQARISH
// ==========================================

bot.callbackQuery(/^pf:model:(\d+)$/, async (ctx) => {
  const state = searchStates.get(ctx.from.id);
  const index = Number(ctx.match[1]);

  if (!state || !state.models[index]) {
    await ctx.answerCallbackQuery({
      text: "Qidiruv eskirgan. Qaytadan boshlang.",
      show_alert: true,
    });
    return;
  }

  state.model = state.models[index];
  state.storage = null;
  state.batteryRange = null;
  state.offset = 0;

  await ctx.answerCallbackQuery();

  const availableStorages = getAvailableStorages(state.model);

  if (availableStorages.length === 0) {
    if (state.brand === "iphone") {
      await renderMessage(
        ctx,
        `📱 Model: ${state.model}\n\n🔋 Batareya yomkostini tanlang:`,
        getDynamicBatteryKeyboard(state.model, null),
      );
      return;
    }

    await showResult(ctx);
    return;
  }

  await renderMessage(
    ctx,
    `📱 Model: ${state.model}\n\n🧠 Bazada mavjud xotirani tanlang:`,
    getDynamicStorageKeyboard(state.model),
  );
});

// ==========================================
// 21. XOTIRA TANLASH -> BAZADA BOR YOMKOSTLARNI CHIQARISH
// ==========================================

bot.callbackQuery(/^pf:storage:(.+)$/, async (ctx) => {
  const state = searchStates.get(ctx.from.id);

  if (!state?.model) {
    await ctx.answerCallbackQuery("Avval modelni tanlang.");
    return;
  }

  const storage = ctx.match[1];

  if (!storage) {
    await ctx.answerCallbackQuery("Xotira tanlanmadi.");
    return;
  }

  state.storage = storage === "all" ? null : normalizeStorageKey(storage);
  state.batteryRange = null;
  state.offset = 0;

  await ctx.answerCallbackQuery();

  if (state.brand === "iphone") {
    const { buckets } = getAvailableBatteryBuckets(state.model, state.storage);

    if (buckets.length === 0) {
      await showResult(ctx);
      return;
    }

    await renderMessage(
      ctx,
      `📱 Model: ${state.model}\n🧠 Xotira: ${state.storage ? formatStorageLabel(state.storage) : "Barchasi"}\n\n🔋 Bazada mavjud batareya yomkostini tanlang:`,
      getDynamicBatteryKeyboard(state.model, state.storage),
    );
    return;
  }

  await showResult(ctx);
});

// ==========================================
// 22. YOMKOST TANLASH (IPHONE UCHUN)
// ==========================================

bot.callbackQuery(/^pf:bat:(.+)$/, async (ctx) => {
  const state = searchStates.get(ctx.from.id);

  if (!state?.model) {
    await ctx.answerCallbackQuery("Qidiruvni qaytadan boshlang.");
    return;
  }

  const bat = ctx.match[1];

  if (bat === "70-80") {
    state.batteryRange = [70, 80];
  } else if (bat === "80-90") {
    state.batteryRange = [80, 90];
  } else if (bat === "90-100") {
    state.batteryRange = [90, 100];
  } else {
    state.batteryRange = null;
  }

  state.offset = 0;

  await ctx.answerCallbackQuery();
  await showResult(ctx);
});

// ==========================================
// 23. KEYINGI E'LON
// ==========================================

bot.callbackQuery("pf:next", async (ctx) => {
  const state = searchStates.get(ctx.from.id);

  if (!state) {
    await ctx.answerCallbackQuery("Qidiruvni qaytadan boshlang.");
    return;
  }

  state.offset += 1;

  await ctx.answerCallbackQuery();
  await showResult(ctx);
});

// ==========================================
// 24. ORQAGA QAYTISH
// ==========================================

bot.callbackQuery("pf:back:brands", async (ctx) => {
  searchStates.set(ctx.from.id, {
    brand: "",
    models: [],
    model: "",
    storage: null,
    batteryRange: null,
    offset: 0,
  });

  await ctx.answerCallbackQuery();

  await renderMessage(ctx, "📱 Telefon brendini tanlang:", getBrandKeyboard());
});

bot.callbackQuery("pf:back:models", async (ctx) => {
  const state = searchStates.get(ctx.from.id);

  if (!state) {
    await ctx.answerCallbackQuery("Qidiruvni qaytadan boshlang.");
    return;
  }

  await ctx.answerCallbackQuery();

  await renderMessage(ctx, "Modelni tanlang:", getModelKeyboard(state.models));
});

bot.callbackQuery("pf:back:storage", async (ctx) => {
  const state = searchStates.get(ctx.from.id);

  if (!state) {
    await ctx.answerCallbackQuery("Qidiruvni qaytadan boshlang.");
    return;
  }

  await ctx.answerCallbackQuery();

  await renderMessage(
    ctx,
    `📱 Model: ${state.model}\n\n🧠 Bazada mavjud xotirani tanlang:`,
    getDynamicStorageKeyboard(state.model),
  );
});

// ==========================================
// 25. YORDAM
// ==========================================

bot.hears("ℹ️ Yordam", async (ctx) => {
  await ctx.reply(
    "📱 PHONEFINDER UZ\n\n" +
      "Telefon e'lonlarini qidirish uchun:\n" +
      "1. Telefon qidirish tugmasini bosing.\n" +
      "2. Brend va modelni tanlang.\n" +
      "3. Bazada mavjud xotirani belgilang (iPhone uchun yomkostni ham).\n" +
      "4. Mos e'lonlar, narxlar, muddatli to'lov va manzillarni ko'ring.\n\n" +
      "Sotilgan telefonlar bazadan avtomatik o'chiriladi.",
    {
      reply_markup: userKeyboard(),
    },
  );
});

// ==========================================
// 26. KANAL QO'SHISH
// ==========================================

bot.command("addchannel", async (ctx) => {
  if (!isAdmin(ctx.from?.id)) {
    await ctx.reply("⛔ Admin huquqi kerak.");
    return;
  }

  const username = ctx.match.trim().replace(/^@/, "").toLowerCase();

  if (!/^[a-zA-Z0-9_]{5,32}$/.test(username)) {
    await ctx.reply("❌ Username noto'g'ri.\n\nNamuna: /addchannel @iphone_uz");
    return;
  }

  try {
    db.prepare(
      `
      INSERT INTO channels (username)
      VALUES (?)
    `,
    ).run(username);

    await ctx.reply(`✅ @${username} muvaffaqiyatli qo'shildi!`, {
      reply_markup: adminKeyboard(),
    });
  } catch {
    await ctx.reply("⚠️ Bu kanal oldin qo'shilgan.");
  }
});

// ==========================================
// 27. KANALNI O'CHIRISH
// ==========================================

bot.command("removechannel", async (ctx) => {
  if (!isAdmin(ctx.from?.id)) {
    await ctx.reply("⛔ Admin huquqi kerak.");
    return;
  }

  const username = ctx.match.trim().replace(/^@/, "").toLowerCase();

  if (!/^[a-zA-Z0-9_]{5,32}$/.test(username)) {
    await ctx.reply("Username noto'g'ri.\n\nNamuna: /removechannel @iphone_uz");
    return;
  }

  const result = db
    .prepare(
      `
      DELETE FROM channels
      WHERE username = ?
    `,
    )
    .run(username);

  await ctx.reply(
    result.changes
      ? `🗑 @${username} o'chirildi.`
      : "⚠️ Bunday kanal topilmadi.",
    {
      reply_markup: adminKeyboard(),
    },
  );
});

// ==========================================
// 28. BUYRUQLAR MENYUSI
// ==========================================

bot.api
  .setMyCommands([
    { command: "start", description: "Botni boshlash" },
    { command: "admin", description: "Admin panel" },
    { command: "addchannel", description: "Kanal qo'shish" },
    { command: "removechannel", description: "Kanalni o'chirish" },
  ])
  .catch((err) => {
    console.error(
      "Buyruqlar menyusini o'rnatishda vaqtinchalik xato:",
      err.message,
    );
  });

// ==========================================
// 29. XATOLARNI USHLASH
// ==========================================

bot.catch((error) => {
  console.error("Bot xatosi:", error);
});

// ==========================================
// 30. BOTNI ISHGA TUSHIRISH
// ==========================================

process.on("uncaughtException", (err) => {
  console.error("❌ Uncaught Exception:", err);
});

process.on("unhandledRejection", (reason) => {
  console.error("❌ Unhandled Rejection:", reason);
});

async function startBotWithRetry(retries = 5) {
  for (let attempt = 1; attempt <= retries; attempt++) {
    try {
      await bot.start({
        drop_pending_updates: false,
        onStart: (botInfo) => {
          console.log("✅ Bot muvaffaqiyatli ishga tushdi!");
          console.log(`Bot: @${botInfo.username}`);
          console.log(`Admin ID: ${OWNER_ADMIN_ID}`);
        },
      });
      break;
    } catch (err: any) {
      console.error(
        `⚠️ bot.start() urinish #${attempt} xato berdi:`,
        err?.message ?? err,
      );
      if (attempt === retries) throw err;
      await new Promise((r) => setTimeout(r, 3000));
    }
  }
}

async function startBot() {
  try {
    const port = Number(process.env.PORT ?? 3000);
    http
      .createServer((_req, res) => {
        res.writeHead(200, { "Content-Type": "text/plain" });
        res.end("PhoneFinder UZ is running");
      })
      .listen(port, "0.0.0.0", () => {
        console.log(`🌐 Health-check server ${port}-portda ishga tushdi`);
      });

    const envChannels = (process.env.CHANNELS ?? "")
      .split(",")
      .map((ch) => ch.trim().replace(/^@/, "").toLowerCase())
      .filter((ch) => /^[a-zA-Z0-9_]{5,32}$/.test(ch));

    if (envChannels.length > 0) {
      const insertChannel = db.prepare(
        "INSERT OR IGNORE INTO channels (username) VALUES (?)",
      );
      for (const ch of envChannels) {
        insertChannel.run(ch);
      }

      const placeholders = envChannels.map(() => "?").join(", ");
      db.prepare(
        `DELETE FROM channels WHERE LOWER(username) NOT IN (${placeholders})`,
      ).run(...envChannels);
    }

    console.log("🚀 PhoneFinder UZ ishga tushmoqda...");

    startMonitor().catch((err) => {
      console.error("❌ Monitor xatosi (bot ishlashda davom etadi):", err);
    });

    await startBotWithRetry();
  } catch (error) {
    console.error("❌ Botni ishga tushirishda jiddiy xatolik:", error);
  }
}

startBot();
