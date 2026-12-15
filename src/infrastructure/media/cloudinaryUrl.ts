export type MediaTransformPreset =
  | 'product_thumb'
  | 'product_card'
  | 'product_detail'
  | 'product_zoom'
  | 'shop_logo'
  | 'shop_banner'
  | 'shop_gallery'
  | 'user_avatar'
  | 'review_thumb'
  | 'review_full'
  | 'return_evidence'
  | 'hero_banner_desktop'
  | 'hero_banner_mobile'
  | 'promo_banner'
  | 'category_tile';

export interface CloudinaryTransformOptions {
  width?: number;
  height?: number;
  crop?: 'fill' | 'fit' | 'limit' | 'pad' | 'scale';
  gravity?: 'auto' | 'face' | 'center';
  quality?: 'auto' | 'auto:eco' | 'auto:good' | 'auto:best';
  format?: 'auto' | 'webp' | 'avif' | 'jpg' | 'png';
  dpr?: 'auto' | number;
  background?: string;
}

const PRESET_MAP: Record<MediaTransformPreset, CloudinaryTransformOptions> = {
  product_thumb: { width: 200, height: 200, crop: 'pad', background: 'auto', quality: 'auto', format: 'auto' },
  product_card: { width: 480, height: 480, crop: 'limit', quality: 'auto:good', format: 'auto' },
  product_detail: { width: 1000, height: 1000, crop: 'limit', quality: 'auto:good', format: 'auto' },
  product_zoom: { width: 1800, height: 1800, crop: 'limit', quality: 'auto:best', format: 'auto' },
  shop_logo: { width: 240, height: 240, crop: 'fill', gravity: 'auto', quality: 'auto:good', format: 'auto' },
  shop_banner: { width: 1440, height: 420, crop: 'fill', gravity: 'auto', quality: 'auto:good', format: 'auto' },
  shop_gallery: { width: 1000, height: 750, crop: 'limit', quality: 'auto:good', format: 'auto' },
  user_avatar: { width: 200, height: 200, crop: 'fill', gravity: 'face', quality: 'auto:good', format: 'auto' },
  review_thumb: { width: 320, height: 320, crop: 'fill', gravity: 'auto', quality: 'auto', format: 'auto' },
  review_full: { width: 1400, height: 1400, crop: 'limit', quality: 'auto:good', format: 'auto' },
  return_evidence: { width: 1400, height: 1400, crop: 'limit', quality: 'auto:good', format: 'auto' },
  hero_banner_desktop: { width: 1600, height: 520, crop: 'fill', gravity: 'auto', quality: 'auto:good', format: 'auto' },
  hero_banner_mobile: { width: 800, height: 460, crop: 'fill', gravity: 'auto', quality: 'auto:good', format: 'auto' },
  promo_banner: { width: 1200, height: 400, crop: 'fill', gravity: 'auto', quality: 'auto:good', format: 'auto' },
  category_tile: { width: 400, height: 300, crop: 'fill', gravity: 'auto', quality: 'auto:good', format: 'auto' },
};

const PRESET_WIDTHS: Record<MediaTransformPreset, number[]> = {
  product_thumb: [120, 200, 320],
  product_card: [320, 480, 720],
  product_detail: [640, 960, 1280],
  product_zoom: [960, 1440, 1800],
  shop_logo: [120, 240, 360],
  shop_banner: [640, 1024, 1440],
  shop_gallery: [480, 800, 1200],
  user_avatar: [100, 200, 320],
  review_thumb: [160, 320, 480],
  review_full: [640, 1024, 1400],
  return_evidence: [480, 960, 1400],
  hero_banner_desktop: [768, 1280, 1600],
  hero_banner_mobile: [400, 640, 800],
  promo_banner: [480, 900, 1200],
  category_tile: [240, 400, 600],
};

export function isCloudinaryDeliveryUrl(url: string | null | undefined): boolean {
  if (!url) return false;
  const trimmed = url.trim();
  return /^https?:\/\/res\.cloudinary\.com\/[^/]+\/image\/upload\//i.test(trimmed);
}

export function buildTransformSegment(options: CloudinaryTransformOptions): string {
  const parts: string[] = [];
  if (options.crop) parts.push(`c_${options.crop}`);
  if (options.width) parts.push(`w_${Math.round(options.width)}`);
  if (options.height) parts.push(`h_${Math.round(options.height)}`);
  if (options.gravity) parts.push(`g_${options.gravity}`);
  if (options.background) parts.push(`b_${options.background}`);
  if (options.dpr) parts.push(`dpr_${options.dpr}`);
  parts.push(`f_${options.format || 'auto'}`);
  parts.push(`q_${options.quality || 'auto'}`);
  return parts.join(',');
}

export function buildCloudinaryTransformedUrl(
  url: string | null | undefined,
  presetOrOptions: MediaTransformPreset | CloudinaryTransformOptions = 'product_card',
): string {
  if (!url) return '';
  const trimmed = url.trim();
  if (!trimmed || trimmed.startsWith('data:') || !isCloudinaryDeliveryUrl(trimmed)) {
    return trimmed;
  }

  const options =
    typeof presetOrOptions === 'string'
      ? PRESET_MAP[presetOrOptions] || PRESET_MAP.product_card
      : presetOrOptions;

  const transformSegment = buildTransformSegment(options);
  const marker = '/image/upload/';
  const idx = trimmed.indexOf(marker);
  if (idx === -1) return trimmed;

  const prefix = trimmed.slice(0, idx + marker.length).replace(/^http:\/\//i, 'https://');
  const rest = trimmed.slice(idx + marker.length);

  // Strip any existing transformation segment before v<num>/ or publicId if present
  const segments = rest.split('/');
  const first = segments[0] || '';
  const looksLikeTransform =
    first !== '' &&
    !/^v\d+$/.test(first) &&
    /(^|,)(w_|h_|c_|f_|q_|g_|dpr_|b_|fl_)/.test(first);

  const cleanRest = looksLikeTransform ? segments.slice(1).join('/') : rest;
  return `${prefix}${transformSegment}/${cleanRest}`;
}

export function buildCloudinarySrcSet(
  url: string | null | undefined,
  preset: MediaTransformPreset = 'product_card',
): string | undefined {
  if (!url || !isCloudinaryDeliveryUrl(url)) return undefined;
  const baseOptions = PRESET_MAP[preset] || PRESET_MAP.product_card;
  const widths = PRESET_WIDTHS[preset] || [320, 640, 960];

  const entries = widths.map((w) => {
    const aspectRatio =
      baseOptions.width && baseOptions.height ? baseOptions.height / baseOptions.width : null;
    const scaledHeight = aspectRatio ? Math.round(w * aspectRatio) : baseOptions.height;
    const transformed = buildCloudinaryTransformedUrl(url, {
      ...baseOptions,
      width: w,
      ...(scaledHeight ? { height: scaledHeight } : {}),
    });
    return `${transformed} ${w}w`;
  });

  return entries.join(', ');
}

export function buildPresetDeliveryUrls(url: string | null | undefined): Record<MediaTransformPreset, string> {
  const result = {} as Record<MediaTransformPreset, string>;
  for (const preset of Object.keys(PRESET_MAP) as MediaTransformPreset[]) {
    result[preset] = buildCloudinaryTransformedUrl(url, preset);
  }
  return result;
}
