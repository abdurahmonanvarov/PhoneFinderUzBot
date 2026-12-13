import "dotenv/config";

import { TelegramClient } from "telegram";
import { StringSession } from "telegram/sessions/index.js";
import Database from "better-sqlite3";

const apiId = Number(process.env.TELEGRAM_API_ID);
const apiHash = process.env.TELEGRAM_API_HASH;
const session = process.env.TELEGRAM_SESSION;

if (!apiId || !apiHash || !session) {
  throw new Error("Telegram sozlamalari .env faylida to'liq emas!");
}

const db = new Database("phonefinder.db");

const client = new TelegramClient(new StringSession(session), apiId, apiHash, {
  connectionRetries: 5,
});

async function main() {
  try {
    console.log("Telegram akkauntiga ulanmoqda...");

    await client.connect();

    const channels = db
      .prepare("SELECT username FROM channels ORDER BY id DESC")
      .all() as { username: string }[];

    if (channels.length === 0) {
      console.log("Hozircha admin panelga kanal qo'shilmagan.");
      return;
    }

    console.log(`\nJami tekshiriladigan kanallar: ${channels.length}\n`);

    for (const channel of channels) {
      try {
        const entity = await client.getEntity(channel.username);

        console.log(`✅ @${channel.username} — kanal topildi`);
        console.log("   Nomi:", "title" in entity ? entity.title : "Noma'lum");
      } catch {
        console.log(
          `❌ @${channel.username} — topilmadi yoki kirish imkoni yo'q`,
        );
      }
    }
  } catch (error) {
    console.error("Xatolik:", error);
  } finally {
    await client.disconnect();
    db.close();
  }
}

main();
