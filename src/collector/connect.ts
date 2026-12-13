import "dotenv/config";

import { TelegramClient } from "telegram";
import { StringSession } from "telegram/sessions/index.js";
import { createInterface } from "node:readline/promises";
import { stdin, stdout } from "node:process";
import { readFile, writeFile } from "node:fs/promises";
import { resolve } from "node:path";

const apiId = Number(process.env.TELEGRAM_API_ID);
const apiHash = process.env.TELEGRAM_API_HASH;
const savedSession = process.env.TELEGRAM_SESSION ?? "";

if (!apiId || !apiHash) {
  throw new Error("TELEGRAM_API_ID yoki TELEGRAM_API_HASH topilmadi!");
}

const rl = createInterface({ input: stdin, output: stdout });
const ask = (question: string) => rl.question(question);

const client = new TelegramClient(
  new StringSession(savedSession),
  apiId,
  apiHash,
  {
    connectionRetries: 5,
  },
);

async function saveSession(session: string) {
  const envPath = resolve(process.cwd(), ".env");
  let content = await readFile(envPath, "utf8");

  if (/^TELEGRAM_SESSION=/m.test(content)) {
    content = content.replace(
      /^TELEGRAM_SESSION=.*$/m,
      `TELEGRAM_SESSION=${session}`,
    );
  } else {
    content += `\nTELEGRAM_SESSION=${session}\n`;
  }

  await writeFile(envPath, content, "utf8");
}

async function main() {
  try {
    console.log("\nPHONEFINDER UZ — TELEGRAM CONNECT\n");

    await client.start({
      phoneNumber: async () =>
        ask("Telegram telefon raqamingni kiriting (+998...): "),

      phoneCode: async () =>
        ask("Telegram yuborgan tasdiqlash kodini kiriting: "),

      password: async () =>
        ask("Agar ikki bosqichli himoya yoqilgan bo‘lsa, parolni kiriting: "),

      onError: (error) => {
        console.error("Telegram xatosi:", error.message);
      },
    });

    const me = await client.getMe();

    const session = client.session.save() as unknown as string;
    await saveSession(session);

    console.log("\n✅ Telegram akkaunt muvaffaqiyatli ulandi!");
    console.log("Akkaunt:", me.username ?? me.firstName);
    console.log("Session .env fayliga xavfsiz saqlandi.");
    console.log("Keyingi bosqichda tanlangan kanallarni tekshiramiz.");
  } catch (error) {
    console.error("\nTelegram ulanishida xatolik:", error);
  } finally {
    rl.close();
    await client.disconnect();
  }
}

main();
