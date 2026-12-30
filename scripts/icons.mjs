// Regenerate the app icons after editing public/icon.svg: node scripts/icons.mjs
import sharp from "sharp";
for (const size of [192, 512]) await sharp("public/icon.svg").resize(size).png().toFile(`public/icon-${size}.png`);
