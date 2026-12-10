/*
 * What a run costs. The provider bills per output image, per megapixel (rounded up per image, and
 * input images count too), per request, or (trainers) per step. A run is charged
 *   provider price × the admin multiplier
 * in USD micro-units (1 = $0.000001), before it starts. Models billed by compute time can't be
 * priced up front and are never offered.
 */

export const MICRO = 1_000_000;

/** 'image' | 'megapixel' | 'request' | 'step' | null (not priceable up front). */
export function billingKind(unit) {
  const u = String(unit || '').toLowerCase().trim();
  if (/^(images?|outputs?|generations?)$/.test(u)) return 'image';
  if (/^(mp|megapixels?)$/.test(u)) return 'megapixel';
  if (/^(requests?|runs?|calls?|trainings?|jobs?|units?)$/.test(u)) return 'request';
  if (/^(steps?|training steps?)$/.test(u)) return 'step';
  return null;
}

// Named sizes most image models accept.
const PRESETS = {
  square_hd: [1024, 1024],
  square: [512, 512],
  portrait_4_3: [768, 1024],
  portrait_16_9: [576, 1024],
  landscape_4_3: [1024, 768],
  landscape_16_9: [1024, 576],
};

const RES_TIERS = { '0.5k': 0.25, '1k': 1, '2k': 2, '4k': 4 };

/** Output size in pixels from a run's input (best guess when the model only takes an aspect ratio). */
export function outputPixels(input, field) {
  const s = input?.image_size ?? field?.default;
  if (s && typeof s === 'object' && Number(s.width) > 0 && Number(s.height) > 0) return Number(s.width) * Number(s.height);
  if (typeof s === 'string' && PRESETS[s]) return PRESETS[s][0] * PRESETS[s][1];
  if (Number(input?.width) > 0 && Number(input?.height) > 0) return Number(input.width) * Number(input.height);
  const tier = RES_TIERS[String(input?.resolution ?? '').toLowerCase()];
  if (tier) return 1024 * 1024 * tier;
  return 1024 * 1024;
}

export const UPSCALE_KEYS = ['upscale_factor', 'upscaling_factor', 'scale_factor', 'scale'];

/** An upscaler's factor (1 for every other model). */
export function upscaleFactor(model, input) {
  const f = model?.fields?.find((x) => UPSCALE_KEYS.includes(x.key) && (x.type === 'number' || x.type === 'integer' || x.type === 'enum'));
  if (!f) return 1;
  const v = Number(input?.[f.key] ?? f.default);
  return Number.isFinite(v) && v > 1 ? Math.min(16, v) : 1;
}

export const imageCount = (input, model) => {
  const f = model?.fields?.find((x) => x.key === 'num_images');
  if (!f) return 1;
  const n = Math.round(Number(input?.num_images ?? f.default ?? 1));
  return Math.max(1, Math.min(Number(f.max) || 8, Number.isFinite(n) ? n : 1));
};

/**
 * Provider cost of one run in USD micro, or throws when it can't be priced.
 * `inputPixels` = total pixels of the images sent with the run.
 */
export function providerCost(model, input, { inputPixels = 0 } = {}) {
  const kind = billingKind(model?.unit);
  const price = Number(model?.unitPrice);
  if (!kind || !(price > 0)) throw new Error("This model can't be priced");
  const n = imageCount(input, model);
  let units;
  if (kind === 'image') {
    // Higher resolution tiers are billed as more images by models that have them.
    const tier = RES_TIERS[String(input?.resolution ?? '').toLowerCase()] ?? 1;
    units = n * Math.max(1, tier);
  } else if (kind === 'megapixel') {
    // A model with no size setting (background removal, upscalers at 1×) returns its input's size.
    const sized = model.fields?.some((f) => ['image_size', 'width', 'aspect_ratio', 'resolution'].includes(f.key));
    // Upscalers return the input times their factor (2× = 4 times the pixels).
    const fac = upscaleFactor(model, input);
    const out = !sized && inputPixels > 0 ? inputPixels * fac * fac : outputPixels(input, model.fields?.find((f) => f.key === 'image_size'));
    const per = Math.ceil(out / 1_000_000);
    units = n * Math.max(1, per) + Math.ceil(inputPixels / 1_000_000);
  } else if (kind === 'step') {
    const f = model.fields?.find((x) => x.key === 'steps');
    units = Math.max(1, Math.round(Number(input?.steps ?? f?.default ?? 1000)));
  } else {
    units = 1;
  }
  // Rounded first so float noise (0.003 × 3 = 0.009000000000000001) doesn't add a micro-dollar.
  return Math.ceil(Math.round(price * units * MICRO * 1000) / 1000);
}

/** What the user is charged for a provider cost. */
export const chargeFor = (cost, multiplier) => Math.ceil(cost * Math.max(1, Number(multiplier) || 3));

/** Price per unit shown in the studio: { label: '$0.12 / image' }. */
export function unitLabel(model, multiplier) {
  const kind = billingKind(model?.unit);
  if (!kind) return null;
  const per = (Number(model.unitPrice) * Math.max(1, Number(multiplier) || 3));
  const name = { image: 'image', megapixel: 'megapixel', request: 'run', step: 'step' }[kind];
  return `${usdText(per * MICRO)} / ${name}`;
}

/** USD micro → "$0.123" (more decimals for tiny amounts). */
export function usdText(micro) {
  const d = Number(micro) / MICRO;
  if (d === 0) return '$0';
  if (Math.abs(d) < 0.01) return `$${d.toFixed(4)}`;
  if (Math.abs(d) < 1) return `$${d.toFixed(3)}`;
  return `$${d.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
}
