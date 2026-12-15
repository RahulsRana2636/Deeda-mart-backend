-- ============================================================================
-- DEEDA-MART: PHASE 15 - MEDIA MANAGEMENT SCHEMA
-- Migration: 001_media_management_schema.sql
--
-- Features:
--   1. Centralized `public.media_assets` metadata registry (Cloudinary refs only, no binaries)
--   2. Multi-image `public.product_images` with ordering, alt_text & primary sync trigger
--   3. Shop `logo_url`, `banner_url` metadata & `public.shop_gallery_images`
--   4. Metadata columns on `profiles`, `product_review_images`, `return_evidence`,
--      `categories`, `brands`, and `promotions`
--   5. Zero-Trust RLS (service_role only)
-- ============================================================================

CREATE OR REPLACE FUNCTION public.set_updated_at()
RETURNS TRIGGER AS $$
BEGIN
    NEW.updated_at = NOW();
    RETURN NEW;
END;
$$ LANGUAGE plpgsql;

-- ============================================================================
-- 1. CENTRALIZED MEDIA ASSETS REGISTRY
-- ============================================================================
CREATE TABLE IF NOT EXISTS public.media_assets (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    public_id TEXT,
    secure_url TEXT NOT NULL,
    asset_id TEXT,
    provider TEXT NOT NULL DEFAULT 'cloudinary'
        CHECK (provider IN ('cloudinary', 'external', 'mock_fallback')),
    folder TEXT NOT NULL DEFAULT 'general',
    resource_type TEXT NOT NULL DEFAULT 'image',
    format TEXT,
    width INTEGER CHECK (width IS NULL OR width > 0),
    height INTEGER CHECK (height IS NULL OR height > 0),
    bytes BIGINT CHECK (bytes IS NULL OR bytes >= 0),
    alt_text TEXT,
    entity_type TEXT NOT NULL DEFAULT 'unassigned'
        CHECK (entity_type IN (
            'product',
            'shop',
            'user',
            'review',
            'return',
            'category',
            'brand',
            'cms_banner',
            'cms_page',
            'promotion',
            'wholesaler',
            'unassigned'
        )),
    entity_id UUID,
    slot TEXT,
    uploaded_by UUID REFERENCES public.users(id) ON DELETE SET NULL,
    is_active BOOLEAN NOT NULL DEFAULT TRUE,
    metadata JSONB NOT NULL DEFAULT '{}'::JSONB,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE UNIQUE INDEX IF NOT EXISTS uq_media_assets_active_public_id
    ON public.media_assets (public_id)
    WHERE public_id IS NOT NULL AND is_active = TRUE;

CREATE INDEX IF NOT EXISTS idx_media_assets_entity
    ON public.media_assets (entity_type, entity_id, slot)
    WHERE is_active = TRUE;

CREATE INDEX IF NOT EXISTS idx_media_assets_folder_created
    ON public.media_assets (folder, created_at DESC)
    WHERE is_active = TRUE;

CREATE INDEX IF NOT EXISTS idx_media_assets_uploaded_by
    ON public.media_assets (uploaded_by, created_at DESC);

DROP TRIGGER IF EXISTS trg_media_assets_updated_at ON public.media_assets;
CREATE TRIGGER trg_media_assets_updated_at
    BEFORE UPDATE ON public.media_assets
    FOR EACH ROW EXECUTE FUNCTION public.set_updated_at();

-- ============================================================================
-- 2. MULTI-IMAGE PRODUCT GALLERY (PRIMARY, ORDERING, ALT TEXT)
-- ============================================================================
CREATE TABLE IF NOT EXISTS public.product_images (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    product_id UUID NOT NULL REFERENCES public.products(id) ON DELETE CASCADE,
    media_asset_id UUID REFERENCES public.media_assets(id) ON DELETE SET NULL,
    image_url TEXT NOT NULL,
    public_id TEXT,
    alt_text TEXT,
    is_primary BOOLEAN NOT NULL DEFAULT FALSE,
    sort_order INTEGER NOT NULL DEFAULT 0 CHECK (sort_order >= 0),
    width INTEGER CHECK (width IS NULL OR width > 0),
    height INTEGER CHECK (height IS NULL OR height > 0),
    format TEXT,
    bytes BIGINT CHECK (bytes IS NULL OR bytes >= 0),
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE UNIQUE INDEX IF NOT EXISTS uq_product_images_one_primary
    ON public.product_images (product_id)
    WHERE is_primary = TRUE;

CREATE INDEX IF NOT EXISTS idx_product_images_product_order
    ON public.product_images (product_id, is_primary DESC, sort_order ASC, created_at ASC);

DROP TRIGGER IF EXISTS trg_product_images_updated_at ON public.product_images;
CREATE TRIGGER trg_product_images_updated_at
    BEFORE UPDATE ON public.product_images
    FOR EACH ROW EXECUTE FUNCTION public.set_updated_at();

CREATE OR REPLACE FUNCTION public.enforce_product_image_primary_uniqueness()
RETURNS TRIGGER AS $$
BEGIN
    IF NEW.is_primary = TRUE THEN
        UPDATE public.product_images
        SET is_primary = FALSE
        WHERE product_id = NEW.product_id
          AND id <> NEW.id
          AND is_primary = TRUE;
    END IF;
    RETURN NEW;
END;
$$ LANGUAGE plpgsql;

DROP TRIGGER IF EXISTS trg_product_images_before_primary ON public.product_images;
CREATE TRIGGER trg_product_images_before_primary
    BEFORE INSERT OR UPDATE OF is_primary ON public.product_images
    FOR EACH ROW EXECUTE FUNCTION public.enforce_product_image_primary_uniqueness();

CREATE OR REPLACE FUNCTION public.sync_product_primary_image()
RETURNS TRIGGER AS $$
DECLARE
    v_product_id UUID;
    v_primary_url TEXT;
    v_has_primary BOOLEAN;
    v_next_id UUID;
BEGIN
    v_product_id := COALESCE(NEW.product_id, OLD.product_id);

    -- If product itself no longer exists (e.g. cascade delete), exit cleanly
    IF NOT EXISTS (SELECT 1 FROM public.products WHERE id = v_product_id) THEN
        RETURN NULL;
    END IF;

    SELECT EXISTS (
        SELECT 1 FROM public.product_images
        WHERE product_id = v_product_id AND is_primary = TRUE
    ) INTO v_has_primary;

    IF NOT v_has_primary THEN
        SELECT id INTO v_next_id
        FROM public.product_images
        WHERE product_id = v_product_id
        ORDER BY sort_order ASC, created_at ASC
        LIMIT 1;

        IF v_next_id IS NOT NULL THEN
            UPDATE public.product_images
            SET is_primary = TRUE
            WHERE id = v_next_id;
        END IF;
    END IF;

    SELECT image_url INTO v_primary_url
    FROM public.product_images
    WHERE product_id = v_product_id
    ORDER BY is_primary DESC, sort_order ASC, created_at ASC
    LIMIT 1;

    UPDATE public.products
    SET image_url = v_primary_url
    WHERE id = v_product_id
      AND image_url IS DISTINCT FROM v_primary_url;

    RETURN NULL;
END;
$$ LANGUAGE plpgsql;

DROP TRIGGER IF EXISTS trg_product_images_sync_primary ON public.product_images;
CREATE TRIGGER trg_product_images_sync_primary
    AFTER INSERT OR UPDATE OR DELETE ON public.product_images
    FOR EACH ROW EXECUTE FUNCTION public.sync_product_primary_image();

-- Backfill existing products.image_url into product_images idempotently
INSERT INTO public.product_images (
    product_id,
    image_url,
    alt_text,
    is_primary,
    sort_order
)
SELECT
    p.id,
    TRIM(p.image_url),
    p.name,
    TRUE,
    0
FROM public.products p
WHERE p.image_url IS NOT NULL
  AND TRIM(p.image_url) <> ''
  AND NOT EXISTS (
      SELECT 1 FROM public.product_images pi WHERE pi.product_id = p.id
  );

-- ============================================================================
-- 3. SHOP LOGOS, BANNER METADATA & SHOP GALLERY
-- ============================================================================
ALTER TABLE public.shops
    ADD COLUMN IF NOT EXISTS logo_url TEXT,
    ADD COLUMN IF NOT EXISTS logo_public_id TEXT,
    ADD COLUMN IF NOT EXISTS logo_alt_text TEXT,
    ADD COLUMN IF NOT EXISTS banner_public_id TEXT,
    ADD COLUMN IF NOT EXISTS banner_alt_text TEXT;

CREATE TABLE IF NOT EXISTS public.shop_gallery_images (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    shop_id UUID NOT NULL REFERENCES public.shops(id) ON DELETE CASCADE,
    media_asset_id UUID REFERENCES public.media_assets(id) ON DELETE SET NULL,
    image_url TEXT NOT NULL,
    public_id TEXT,
    alt_text TEXT,
    caption TEXT,
    sort_order INTEGER NOT NULL DEFAULT 0 CHECK (sort_order >= 0),
    width INTEGER CHECK (width IS NULL OR width > 0),
    height INTEGER CHECK (height IS NULL OR height > 0),
    format TEXT,
    bytes BIGINT CHECK (bytes IS NULL OR bytes >= 0),
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_shop_gallery_images_shop_order
    ON public.shop_gallery_images (shop_id, sort_order ASC, created_at ASC);

DROP TRIGGER IF EXISTS trg_shop_gallery_images_updated_at ON public.shop_gallery_images;
CREATE TRIGGER trg_shop_gallery_images_updated_at
    BEFORE UPDATE ON public.shop_gallery_images
    FOR EACH ROW EXECUTE FUNCTION public.set_updated_at();

-- ============================================================================
-- 4. METADATA EXTENSIONS FOR AVATARS, REVIEWS, RETURNS, CATALOG & PROMOTIONS
-- ============================================================================
ALTER TABLE public.profiles
    ADD COLUMN IF NOT EXISTS avatar_public_id TEXT,
    ADD COLUMN IF NOT EXISTS avatar_media_asset_id UUID REFERENCES public.media_assets(id) ON DELETE SET NULL;

ALTER TABLE public.product_review_images
    ADD COLUMN IF NOT EXISTS media_asset_id UUID REFERENCES public.media_assets(id) ON DELETE SET NULL,
    ADD COLUMN IF NOT EXISTS alt_text TEXT,
    ADD COLUMN IF NOT EXISTS width INTEGER,
    ADD COLUMN IF NOT EXISTS height INTEGER,
    ADD COLUMN IF NOT EXISTS format TEXT,
    ADD COLUMN IF NOT EXISTS bytes BIGINT;

ALTER TABLE public.return_evidence
    ADD COLUMN IF NOT EXISTS media_asset_id UUID REFERENCES public.media_assets(id) ON DELETE SET NULL,
    ADD COLUMN IF NOT EXISTS alt_text TEXT,
    ADD COLUMN IF NOT EXISTS sort_order SMALLINT NOT NULL DEFAULT 0,
    ADD COLUMN IF NOT EXISTS width INTEGER,
    ADD COLUMN IF NOT EXISTS height INTEGER,
    ADD COLUMN IF NOT EXISTS format TEXT,
    ADD COLUMN IF NOT EXISTS bytes BIGINT;

ALTER TABLE public.categories
    ADD COLUMN IF NOT EXISTS image_public_id TEXT,
    ADD COLUMN IF NOT EXISTS image_alt_text TEXT;

ALTER TABLE public.brands
    ADD COLUMN IF NOT EXISTS logo_public_id TEXT,
    ADD COLUMN IF NOT EXISTS logo_alt_text TEXT;

ALTER TABLE public.promotions
    ADD COLUMN IF NOT EXISTS banner_public_id TEXT,
    ADD COLUMN IF NOT EXISTS banner_alt_text TEXT;

-- ============================================================================
-- 5. ZERO-TRUST SUPABASE RLS
-- ============================================================================
ALTER TABLE public.media_assets ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.product_images ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.shop_gallery_images ENABLE ROW LEVEL SECURITY;

REVOKE ALL ON TABLE
    public.media_assets,
    public.product_images,
    public.shop_gallery_images
FROM PUBLIC, anon, authenticated;

GRANT ALL ON TABLE
    public.media_assets,
    public.product_images,
    public.shop_gallery_images
TO service_role;
