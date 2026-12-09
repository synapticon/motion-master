import { defineConfig, minimalPreset } from '@vite-pwa/assets-generator/config';

// The logo is a rounded tile of its own. The transparent icons get no padding, so the tile fills
// them. The maskable and the Apple icons get the slate of the tile as background in place of
// white, so their padding looks like part of the tile.
const SLATE = '#2f363c';

export default defineConfig({
  preset: {
    ...minimalPreset,
    transparent: { ...minimalPreset.transparent, padding: 0 },
    maskable: { ...minimalPreset.maskable, resizeOptions: { background: SLATE } },
    apple: { ...minimalPreset.apple, resizeOptions: { background: SLATE } },
  },
  images: ['public/icon.svg'],
});
