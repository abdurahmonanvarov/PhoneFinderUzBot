import "dotenv/config";

import { TelegramClient } from "telegram";
import { StringSession } from "telegram/sessions/index.js";
import { NewMessage } from "telegram/events/index.js";
import Database from "better-sqlite3";

import { parsePhoneListing } from "../parser/parser.js";

const apiId = Number(process.env.TELEGRAM_API_ID);
const apiHash = process.env.TELEGRAM_API_HASH;
const session = process.env.TELEGRAM_SESSION;
const ttlDays = Number(process.env.LISTING_TTL_DAYS ?? 14);

if (!apiId || !apiHash || !session) {
  throw new Error("Telegram sozlamalari .env faylida to'liq emas!");
}

const db = new Database("phonefinder.db");
db.pragma("journal_mode = WAL");
db.pragma("busy_timeout = 5000");

// Jadvallar mavjudligini darhol ta'minlaymiz (Render yangi diskda xato bermasligi uchun)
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
    contact TEXT,
    raw_text TEXT NOT NULL,
    post_url TEXT,
    posted_at TEXT,
    collected_at TEXT DEFAULT CURRENT_TIMESTAMP,
    UNIQUE(source_username, message_id)
  );
`);

const client = new TelegramClient(new StringSession(session), apiId, apiHash, {
  connectionRetries: 5,
});

const saveListing = db.prepare(`
  INSERT OR IGNORE INTO listings (
    source_username,
    message_id,
    model,
    storage,
    battery,
    price,
    contact,
    raw_text,
    post_url,
    posted_at
  )
  VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
`);

const channelIdToUsername = new Map<string, string>();
const resolvedUsernames = new Set<string>();
let syncing = false;

function normalizeChannelId(rawId: unknown): string {
  const str = String(rawId);
  return str.replace(/^-100/, "").replace(/^-/, "");
}

function storeMessage(
  username: string,
  messageId: number,
  rawText: string,
  dateSeconds?: number,
): boolean {
  const parsed = parsePhoneListing(rawText);
  if (!parsed.model) return false;

  const postUrl = `https://t.me/${username}/${messageId}`;

  const result = saveListing.run(
    username,
    messageId,
    parsed.model,
    parsed.storage,
    parsed.battery,
    parsed.price,
    parsed.contact,
    rawText,
    postUrl,
    dateSeconds ? new Date(dateSeconds * 1000).toISOString() : null,
  );

  if (result.changes > 0) {
    console.log(
      `📱 Saqlandi: ${parsed.model} (${parsed.storage ?? "-"}) | ${
        parsed.battery !== null ? `${parsed.battery}%` : "-"
      } | ${parsed.price ?? "Narx yo'q"}$ | @${username}`,
    );
    return true;
  }

  return false;
}

async function resolveChannel(channelUsername: string) {
  const username = channelUsername.replace(/^@/, "").toLowerCase();

  if (resolvedUsernames.has(username)) return;

  try {
    const entity = await client.getEntity(username);
    const normalizedId = normalizeChannelId(entity.id);

    channelIdToUsername.set(normalizedId, username);
    resolvedUsernames.add(username);

    console.log(`🆕 @${username} (ID: ${normalizedId}) kuzatuvga qo'shildi!`);

    const recentMessages = await client.getMessages(entity, { limit: 30 });
    let savedCount = 0;

    for (const msg of recentMessages) {
      const text = msg.message?.trim();
      if (!text) continue;
      if (storeMessage(username, msg.id, text, msg.date)) {
        savedCount++;
      }
    }

    if (savedCount > 0) {
      console.log(
        `📥 @${username} kanalidan ${savedCount} ta oldingi e'lon yuklandi.`,
      );
    }
  } catch (error) {
    console.error(`❌ @${username} kanaliga ulanib bo'lmadi:`, error);
  }
}

async function syncChannels() {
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
      await resolveChannel(uname);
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
  console.log("PhoneFinder UZ kuzatuvchisi ishga tushmoqda...");

  await client.connect();
  console.log("✅ Telegram akkauntiga ulandi!");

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

      storeMessage(username, message.id, rawText, message.date);
    } catch (error) {
      console.error("Yangi xabarni qayta ishlashda xato:", error);
    }
  }, new NewMessage({}));

  await syncChannels();
  cleanupOldListings();

  setInterval(() => {
    void syncChannels();
  }, 10_000);

  setInterval(
    () => {
      cleanupOldListings();
    },
    60 * 60 * 1000,
  );

  console.log("🟢 PhoneFinder UZ kuzatuvda!");
}
