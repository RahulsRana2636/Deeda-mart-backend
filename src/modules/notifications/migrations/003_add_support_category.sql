-- ============================================================================
-- DEEDA-MART: PHASE 16 - ADD 'support' NOTIFICATION CATEGORY
-- Migration: 003_add_support_category.sql
-- ============================================================================

ALTER TABLE public.notifications
    DROP CONSTRAINT IF EXISTS notifications_category_check;

ALTER TABLE public.notifications
    ADD CONSTRAINT notifications_category_check
    CHECK (category IN (
        'orders',
        'payments',
        'refunds',
        'returns',
        'inventory',
        'shops',
        'disputes',
        'platform',
        'account',
        'alerts',
        'support'
    ));

ALTER TABLE public.notification_preferences
    DROP CONSTRAINT IF EXISTS notification_preferences_category_check;

ALTER TABLE public.notification_preferences
    ADD CONSTRAINT notification_preferences_category_check
    CHECK (category IN (
        'orders',
        'payments',
        'refunds',
        'returns',
        'inventory',
        'shops',
        'disputes',
        'platform',
        'account',
        'alerts',
        'support'
    ));
