-- ============================================================================
-- DEEDA-MART: PHASE 16 - ADD 'support_ticket' MEDIA ENTITY TYPE
-- Migration: 002_add_support_entity_type.sql
-- ============================================================================

ALTER TABLE public.media_assets
    DROP CONSTRAINT IF EXISTS media_assets_entity_type_check;

ALTER TABLE public.media_assets
    ADD CONSTRAINT media_assets_entity_type_check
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
        'support_ticket',
        'unassigned'
    ));
