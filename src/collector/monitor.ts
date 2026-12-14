import "dotenv/config";

import { TelegramClient } from "telegram";
import { StringSession } from "telegram/sessions/index.js";
import { NewMessage } from "telegram/events/index.js";
import { EditedMessage } from "telegram/events/EditedMessage.js";
import Database from "better-sqlite3";

import { parsePhoneListing } from "../parser/parser.js";

const ttlDays = Number((process.env.LISTING_TTL_DAYS ?? "5").trim());

const db = new Database("phonefinder.db");
db.pragma("journal_mode = WAL");
db.pragma("busy_timeout = 5000");

db.exec(`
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

// Eski bazalarda yangi ustunlar yo'q bo'lsa avtomatik qo'shib qo'yamiz
const existingColumns = db.prepare("PRAGMA table_info(listings)").all() as {
  name: string;
}[];
const colNames = new Set(existingColumns.map((c) => c.name));

if (!colNames.has("installment")) {
  db.exec("ALTER TABLE listings ADD COLUMN installment TEXT;");
}
if (!colNames.has("locations")) {
  db.exec("ALTER TABLE listings ADD COLUMN locations TEXT;");
}

const upsertListing = db.prepare(`
  INSERT INTO listings (
    source_username,
    message_id,
    model,
    storage,
    battery,
    price,
    installment,
    locations,
    contact,
    raw_text,
    post_url,
    posted_at
  )
  VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
  ON CONFLICT(source_username, message_id) DO UPDATE SET
    model = excluded.model,
    storage = excluded.storage,
    battery = excluded.battery,
    price = excluded.price,
    installment = excluded.installment,
    locations = excluded.locations,
    contact = excluded.contact,
    raw_text = excluded.raw_text
`);

const deleteListing = db.prepare(`
  DELETE FROM listings
  WHERE source_username = ? AND message_id = ?
`);

const channelIdToUsername = new Map<string, string>();
const resolvedUsernames = new Set<string>();
let syncing = false;

function normalizeChannelId(rawId: unknown): string {
  const str = String(rawId);
  return str.replace(/^-100/, "").replace(/^-/, "");
}

function processMessage(
  username: string,
  messageId: number,
  rawText: string,
  dateSeconds?: number,
): boolean {
  const parsed = parsePhoneListing(rawText);

  // Agar postga "SOTILDI" deb yozilgan bo'lsa — bazadan darhol o'chiramiz!
  if (parsed.isSold) {
    const delRes = deleteListing.run(username, messageId);
    if (delRes.changes > 0) {
      console.log(
        `🗑 Sotildi deb belgilandi va bazadan o'chirildi: @${username}/${messageId}`,
      );
    }
    return false;
  }

  // Kamida model aniqlanishi shart
  if (!parsed.model) return false;

  const postUrl = `https://t.me/${username}/${messageId}`;

  const result = upsertListing.run(
    username,
    messageId,
    parsed.model,
    parsed.storage,
    parsed.battery,
    parsed.price,
    parsed.installment,
    parsed.locations,
    parsed.contact,
    rawText,
    postUrl,
    dateSeconds ? new Date(dateSeconds * 1000).toISOString() : null,
  );

  if (result.changes > 0) {
    console.log(
      `📱 Saqlandi/Yangilandi: ${parsed.model} (${parsed.storage ?? "-"}) | ${
        parsed.battery !== null ? `${parsed.battery}%` : "-"
      } | ${parsed.price ?? "Narx yo'q"}$ | @${username}`,
    );
    return true;
  }

  return false;
}

async function resolveChannel(client: TelegramClient, channelUsername: string) {
  const username = channelUsername.replace(/^@/, "").toLowerCase();

  if (resolvedUsernames.has(username)) return;

  try {
    const entity = await client.getEntity(username);
    const normalizedId = normalizeChannelId(entity.id);

    channelIdToUsername.set(normalizedId, username);
    resolvedUsernames.add(username);

    console.log(`🆕 @${username} (ID: ${normalizedId}) kuzatuvga qo'shildi!`);

    // Oxirgi 50 ta postni o'qib, barcha mavjud modellarni bazaga yuklaymiz
    const recentMessages = await client.getMessages(entity, { limit: 50 });
    let savedCount = 0;

    for (const msg of recentMessages) {
      const text = msg.message?.trim();
      if (!text) continue;
      if (processMessage(username, msg.id, text, msg.date)) {
        savedCount++;
      }
    }

    if (savedCount > 0) {
      console.log(`📥 @${username} kanalidan ${savedCount} ta e'lon yuklandi.`);
    }
  } catch (error) {
    console.error(`❌ @${username} kanaliga ulanib bo'lmadi:`, error);
  }
}

async function syncChannels(client: TelegramClient) {
  if (syncing) return;
  syncing = true;

  try {
    const channels = db
      .prepare("SELECT username FROM channels ORDER BY id DESC")
      .all() as { username: string }[];

    const dbSet = new Set(
      channels.map((c) => c.username.replace(/^@/, "").toLowerCase()),
    );

    for (const [id, uname] of channelIdToUsername.entries()) {
      if (!dbSet.has(uname)) {
        channelIdToUsername.delete(id);
        resolvedUsernames.delete(uname);
        console.log(`🗑 @${uname} kuzatuvdan olib tashlandi.`);
      }
    }

    for (const uname of dbSet) {
      await resolveChannel(client, uname);
    }
  } catch (error) {
    console.error("Kanallarni sinxronlashda xato:", error);
  } finally {
    syncing = false;
  }
}

function cleanupOldListings() {
  try {
    const result = db
      .prepare(
        `DELETE FROM listings WHERE collected_at < datetime('now', '-' || ? || ' days')`,
      )
      .run(ttlDays);

    if (result.changes > 0) {
      console.log(`🧹 ${result.changes} ta eski e'lon bazadan tozalandi.`);
    }
  } catch (error) {
    console.error("Eski e'lonlarni tozalashda xato:", error);
  }
}

export async function startMonitor() {
  const apiId = Number((process.env.TELEGRAM_API_ID ?? "").trim());
  const apiHash = (process.env.TELEGRAM_API_HASH ?? "").trim();
  const session = (process.env.TELEGRAM_SESSION ?? "").trim();

  if (!apiId || !apiHash || !session) {
    throw new Error(
      `Telegram sozlamalari yetishmayapti! API_ID=${Boolean(apiId)}, API_HASH=${Boolean(apiHash)}, SESSION=${Boolean(session)}`,
    );
  }

  const client = new TelegramClient(
    new StringSession(session),
    apiId,
    apiHash,
    {
      connectionRetries: 5,
    },
  );

  console.log("PhoneFinder UZ kuzatuvchisi ishga tushmoqda...");

  await client.connect();
  console.log("✅ Telegram akkauntiga ulandi!");

  // 1. Yangi xabarlarni ushlash
  client.addEventHandler(async (event) => {
    try {
      const message = event.message;
      if (!message) return;

      const rawChatId =
        event.chatId ??
        (message.peerId && "channelId" in message.peerId
          ? message.peerId.channelId
          : null);

      if (!rawChatId) return;

      const normalizedId = normalizeChannelId(rawChatId);
      const username = channelIdToUsername.get(normalizedId);
      if (!username) return;

      const rawText = message.message?.trim();
      if (!rawText) return;

      processMessage(username, message.id, rawText, message.date);
    } catch (error) {
      console.error("Yangi xabarni qayta ishlashda xato:", error);
    }
  }, new NewMessage({}));

  // 2. Tahrirlangan xabarlarni ushlash (agar postga "SOTILDI" deb qo'shilsa darhol o'chirish uchun)
  client.addEventHandler(async (event) => {
    try {
      const message = event.message;
      if (!message) return;

      const rawChatId =
        event.chatId ??
        (message.peerId && "channelId" in message.peerId
          ? message.peerId.channelId
          : null);

      if (!rawChatId) return;

      const normalizedId = normalizeChannelId(rawChatId);
      const username = channelIdToUsername.get(normalizedId);
      if (!username) return;

      const rawText = message.message?.trim();
      if (!rawText) return;

      processMessage(username, message.id, rawText, message.date);
    } catch (error) {
      console.error("Tahrirlangan xabarni qayta ishlashda xato:", error);
    }
  }, new EditedMessage({}));

  await syncChannels(client);
  cleanupOldListings();

  setInterval(() => {
    void syncChannels(client);
  }, 10_000);

  setInterval(
    () => {
      cleanupOldListings();
    },
    60 * 60 * 1000,
  );

  console.log("🟢 PhoneFinder UZ kuzatuvda!");
}
