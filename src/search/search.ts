import { InlineKeyboard } from "grammy";
import Database from "better-sqlite3";

interface SearchState {
  brand: string;
  models: string[];
  model: string;
  storage: string | null;
  maxPrice: number | null;
  offset: number;
}

interface Listing {
  id: number;
  model: string;
  storage: string | null;
  battery: number | null;
  color: string | null;
  condition: string | null;
  price: number | null;
  region: string | null;
  warranty: string | null;
  contact: string | null;
  source_username: string;
  post_url: string | null;
  posted_at: string | null;
}

const states = new Map<number, SearchState>();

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
  if (value.includes("samsung") || value.includes("galaxy")) return "samsung";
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

function getModels(db: Database.Database, brand: string): string[] {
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

  models.slice(0, 20).forEach((model, index) => {
    keyboard.text(model, `pf:model:${index}`).row();
  });

  keyboard.text("⬅️ Brendlarni tanlash", "pf:back:brands");

  return keyboard;
}

function getStorageKeyboard() {
  return new InlineKeyboard()
    .text("Barchasi", "pf:storage:all")
    .row()
    .text("64 GB", "pf:storage:64")
    .text("128 GB", "pf:storage:128")
    .row()
    .text("256 GB", "pf:storage:256")
    .text("512 GB", "pf:storage:512")
    .row()
    .text("1 TB", "pf:storage:1024")
    .row()
    .text("⬅️ Modellarga qaytish", "pf:back:models");
}

function getPriceKeyboard() {
  return new InlineKeyboard()
    .text("200$ gacha", "pf:price:200")
    .text("300$ gacha", "pf:price:300")
    .row()
    .text("500$ gacha", "pf:price:500")
    .text("800$ gacha", "pf:price:800")
    .row()
    .text("1000$ gacha", "pf:price:1000")
    .row()
    .text("Narx cheklanmasin", "pf:price:all")
    .row()
    .text("⬅️ Xotiraga qaytish", "pf:back:storage");
}

function buildConditions(state: SearchState) {
  const conditions = ["model = ?"];
  const values: (string | number)[] = [state.model];

  if (state.storage) {
    conditions.push("storage = ?");
    values.push(state.storage);
  }

  if (state.maxPrice !== null) {
    conditions.push("price IS NOT NULL AND price <= ?");
    values.push(state.maxPrice);
  }

  return {
    where: conditions.join(" AND "),
    values,
  };
}

function getListing(
  db: Database.Database,
  state: SearchState,
): { listing: Listing | undefined; total: number } {
  const { where, values } = buildConditions(state);

  const count = db
    .prepare(`SELECT COUNT(*) AS total FROM listings WHERE ${where}`)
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

  return { listing, total: count.total };
}

function formatListing(listing: Listing, index: number, total: number) {
  const lines = [
    `📱 ${listing.model}`,
    "",
    `💾 Xotira: ${listing.storage ?? "Ko'rsatilmagan"}`,
    `🔋 Batareya: ${listing.battery !== null ? `${listing.battery}%` : "Ko'rsatilmagan"}`,
    `🎨 Rang: ${listing.color ?? "Ko'rsatilmagan"}`,
    `📌 Holati: ${listing.condition ?? "Ko'rsatilmagan"}`,
    `💵 Narxi: ${listing.price !== null ? `${listing.price}$` : "Kelishiladi / ko'rsatilmagan"}`,
    `📍 Hudud: ${listing.region ?? "Ko'rsatilmagan"}`,
    `🛡 Kafolat: ${listing.warranty ?? "Ko'rsatilmagan"}`,
    `📞 Aloqa: ${listing.contact ?? "Ko'rsatilmagan"}`,
    "",
    `📡 Manba: @${listing.source_username}`,
    `📄 E'lon: ${index + 1} / ${total}`,
  ];

  return lines.join("\n");
}

function getResultKeyboard(hasResults: boolean) {
  const keyboard = new InlineKeyboard();

  if (hasResults) {
    keyboard.text("🔄 Yana shunga o'xshash", "pf:next");
  }

  keyboard.row().text("🔍 Yangi qidiruv", "pf:back:brands");

  return keyboard;
}

async function showResult(ctx: any, db: Database.Database) {
  const userId = ctx.from?.id;
  if (!userId) return;

  const state = states.get(userId);

  if (!state) {
    await ctx.reply("Qidiruvni qaytadan boshlang.");
    return;
  }

  const { listing, total } = getListing(db, state);

  if (!listing) {
    await ctx.reply(
      "😕 Bu filtrlarga mos e'lon topilmadi.\n\nBoshqa filtrlarni tanlab ko'ring.",
      { reply_markup: getResultKeyboard(false) },
    );
    return;
  }

  const text = formatListing(listing, state.offset % total, total);
  const keyboard = getResultKeyboard(true);

  if (listing.post_url) {
    keyboard.url("🔗 Original Telegram e'loni", listing.post_url).row();
  }

  await ctx.reply(text, { reply_markup: keyboard });
}

export function registerSearchHandlers(bot: any, db: Database.Database) {
  // Telefon qidirishni boshlash.
  bot.hears("📱 Telefon qidirish", async (ctx: any) => {
    if (!ctx.from) return;

    states.set(ctx.from.id, {
      brand: "",
      models: [],
      model: "",
      storage: null,
      maxPrice: null,
      offset: 0,
    });

    await ctx.reply("📱 PHONEFINDER UZ\n\nTelefon brendini tanlang:", {
      reply_markup: getBrandKeyboard(),
    });
  });

  // Brend tanlash.
  bot.callbackQuery(/^pf:brand:(.+)$/, async (ctx: any) => {
    const userId = ctx.from.id;
    const state = states.get(userId);

    if (!state) {
      await ctx.answerCallbackQuery();
      await ctx.reply("Qidiruvni qaytadan boshlang.");
      return;
    }

    const brand = ctx.match[1];
    const models = getModels(db, brand);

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

    await ctx.reply(
      `📱 ${BRANDS.find((item) => item.key === brand)?.label ?? brand}\n\nModelni tanlang:`,
      { reply_markup: getModelKeyboard(models) },
    );
  });

  // Model tanlash.
  bot.callbackQuery(/^pf:model:(\d+)$/, async (ctx: any) => {
    const state = states.get(ctx.from.id);
    const index = Number(ctx.match[1]);

    if (!state || !state.models[index]) {
      await ctx.answerCallbackQuery({
        text: "Qidiruv eskirgan. Qaytadan boshlang.",
        show_alert: true,
      });
      return;
    }

    state.model = state.models[index];
    await ctx.answerCallbackQuery();

    await ctx.reply(`📱 Model: ${state.model}\n\nXotirani tanlang:`, {
      reply_markup: getStorageKeyboard(),
    });
  });

  // Xotira tanlash.
  bot.callbackQuery(/^pf:storage:(.+)$/, async (ctx: any) => {
    const state = states.get(ctx.from.id);

    if (!state?.model) {
      await ctx.answerCallbackQuery("Avval modelni tanlang.");
      return;
    }

    const storage = ctx.match[1];

    state.storage =
      storage === "all" ? null : storage === "1024" ? "1TB" : `${storage}GB`;

    await ctx.answerCallbackQuery();

    await ctx.reply("💵 Maksimal narxni tanlang:", {
      reply_markup: getPriceKeyboard(),
    });
  });

  // Narx tanlash va qidiruv.
  bot.callbackQuery(/^pf:price:(.+)$/, async (ctx: any) => {
    const state = states.get(ctx.from.id);

    if (!state?.model) {
      await ctx.answerCallbackQuery("Qidiruvni qaytadan boshlang.");
      return;
    }

    const price = ctx.match[1];

    state.maxPrice = price === "all" ? null : Number(price);
    state.offset = 0;

    await ctx.answerCallbackQuery();
    await showResult(ctx, db);
  });

  // Keyingi o'xshash e'lon.
  bot.callbackQuery("pf:next", async (ctx: any) => {
    const state = states.get(ctx.from.id);

    if (!state) {
      await ctx.answerCallbackQuery("Qidiruvni qaytadan boshlang.");
      return;
    }

    state.offset += 1;

    await ctx.answerCallbackQuery();
    await showResult(ctx, db);
  });

  // Orqaga qaytish va yangi qidiruv.
  bot.callbackQuery("pf:back:brands", async (ctx: any) => {
    if (!ctx.from) return;

    states.set(ctx.from.id, {
      brand: "",
      models: [],
      model: "",
      storage: null,
      maxPrice: null,
      offset: 0,
    });

    await ctx.answerCallbackQuery();

    await ctx.reply("📱 Telefon brendini tanlang:", {
      reply_markup: getBrandKeyboard(),
    });
  });

  bot.callbackQuery("pf:back:models", async (ctx: any) => {
    const state = states.get(ctx.from.id);

    if (!state) {
      await ctx.answerCallbackQuery("Qidiruvni qaytadan boshlang.");
      return;
    }

    await ctx.answerCallbackQuery();

    await ctx.reply("Modelni tanlang:", {
      reply_markup: getModelKeyboard(state.models),
    });
  });

  bot.callbackQuery("pf:back:storage", async (ctx: any) => {
    await ctx.answerCallbackQuery();

    await ctx.reply("Xotirani tanlang:", {
      reply_markup: getStorageKeyboard(),
    });
  });
}
