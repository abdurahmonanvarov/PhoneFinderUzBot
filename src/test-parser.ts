import { parsePhoneListing } from "./parser/parser.js";

const examples = [
  `Модель: iPhone 16 Pro Max
Память: 256GB
АКБ: 100%
Цвет: Desert Titanium
Цена: 1020$`,

  `IPHONE 11
Xotira: 128 GB
Batareya: 73%
Holati: IDEAL
Narxi: 200$`,

  `Samsung A57
Holati yangi
8/128GB
Narxi 360$
Tel +99850 105 09 01`,
];

for (const example of examples) {
  console.log("\n========== NATIJA ==========");
  console.log(parsePhoneListing(example));
}
