-- ============================================================================
-- DEEDA-MART: PHASE 15 - CONTENT MANAGEMENT SYSTEM (CMS) SCHEMA
-- Migration: 002_cms_schema.sql
--
-- Features:
--   1. `public.cms_banners` (Homepage Hero, Secondary, Strip & Promotional Banners)
--   2. `public.cms_featured_categories` (Curated category showcase)
--   3. `public.cms_featured_shops` (Curated verified storefront spotlight)
--   4. `public.cms_pages` + `public.cms_page_revisions` (Static & Policy pages:
--      Terms & Conditions, Privacy Policy, Return Policy, Shipping Policy, etc.)
--   5. `public.cms_faqs` (Categorized Frequently Asked Questions)
--   6. Zero-Trust RLS (service_role only)
-- ============================================================================

CREATE OR REPLACE FUNCTION public.set_updated_at()
RETURNS TRIGGER AS $$
BEGIN
    NEW.updated_at = NOW();
    RETURN NEW;
END;
$$ LANGUAGE plpgsql;

-- ============================================================================
-- 1. CMS BANNERS (HOMEPAGE & PROMOTIONAL BANNERS)
-- ============================================================================
CREATE TABLE IF NOT EXISTS public.cms_banners (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    title TEXT NOT NULL,
    subtitle TEXT,
    badge_text VARCHAR(60),
    placement TEXT NOT NULL DEFAULT 'homepage_hero'
        CHECK (placement IN (
            'homepage_hero',
            'homepage_secondary',
            'homepage_strip',
            'promotional_banner',
            'deals_banner',
            'category_banner'
        )),
    desktop_image_url TEXT,
    desktop_public_id TEXT,
    mobile_image_url TEXT,
    mobile_public_id TEXT,
    image_alt_text TEXT,
    cta_label VARCHAR(80),
    cta_url TEXT,
    target_type TEXT NOT NULL DEFAULT 'url'
        CHECK (target_type IN ('url', 'category', 'shop', 'promotion', 'deals')),
    target_ref_id UUID,
    theme_variant VARCHAR(32) NOT NULL DEFAULT 'indigo'
        CHECK (theme_variant IN ('indigo', 'dark', 'light', 'amber', 'emerald', 'rose')),
    text_alignment VARCHAR(16) NOT NULL DEFAULT 'left'
        CHECK (text_alignment IN ('left', 'center', 'right')),
    sort_order INTEGER NOT NULL DEFAULT 0,
    starts_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    expires_at TIMESTAMPTZ,
    is_active BOOLEAN NOT NULL DEFAULT TRUE,
    click_count INTEGER NOT NULL DEFAULT 0 CHECK (click_count >= 0),
    created_by UUID REFERENCES public.users(id) ON DELETE SET NULL,
    updated_by UUID REFERENCES public.users(id) ON DELETE SET NULL,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    CONSTRAINT chk_cms_banners_window CHECK (expires_at IS NULL OR expires_at > starts_at)
);

CREATE INDEX IF NOT EXISTS idx_cms_banners_placement_active
    ON public.cms_banners (placement, is_active, sort_order ASC, created_at DESC);

DROP TRIGGER IF EXISTS trg_cms_banners_updated_at ON public.cms_banners;
CREATE TRIGGER trg_cms_banners_updated_at
    BEFORE UPDATE ON public.cms_banners
    FOR EACH ROW EXECUTE FUNCTION public.set_updated_at();

-- ============================================================================
-- 2. FEATURED CATEGORIES
-- ============================================================================
CREATE TABLE IF NOT EXISTS public.cms_featured_categories (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    category_id UUID NOT NULL REFERENCES public.categories(id) ON DELETE CASCADE,
    custom_title VARCHAR(120),
    subtitle TEXT,
    badge_text VARCHAR(40),
    cover_image_url TEXT,
    cover_public_id TEXT,
    image_alt_text TEXT,
    accent_color VARCHAR(32) DEFAULT 'indigo',
    sort_order INTEGER NOT NULL DEFAULT 0,
    starts_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    expires_at TIMESTAMPTZ,
    is_active BOOLEAN NOT NULL DEFAULT TRUE,
    created_by UUID REFERENCES public.users(id) ON DELETE SET NULL,
    updated_by UUID REFERENCES public.users(id) ON DELETE SET NULL,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    CONSTRAINT uq_cms_featured_categories_cat UNIQUE (category_id),
    CONSTRAINT chk_cms_featured_categories_window CHECK (expires_at IS NULL OR expires_at > starts_at)
);

CREATE INDEX IF NOT EXISTS idx_cms_featured_categories_active
    ON public.cms_featured_categories (is_active, sort_order ASC);

DROP TRIGGER IF EXISTS trg_cms_featured_categories_updated_at ON public.cms_featured_categories;
CREATE TRIGGER trg_cms_featured_categories_updated_at
    BEFORE UPDATE ON public.cms_featured_categories
    FOR EACH ROW EXECUTE FUNCTION public.set_updated_at();

-- ============================================================================
-- 3. FEATURED SHOPS
-- ============================================================================
CREATE TABLE IF NOT EXISTS public.cms_featured_shops (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    shop_id UUID NOT NULL REFERENCES public.shops(id) ON DELETE CASCADE,
    headline VARCHAR(160),
    badge_text VARCHAR(40),
    cover_image_url TEXT,
    cover_public_id TEXT,
    image_alt_text TEXT,
    sort_order INTEGER NOT NULL DEFAULT 0,
    starts_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    expires_at TIMESTAMPTZ,
    is_active BOOLEAN NOT NULL DEFAULT TRUE,
    created_by UUID REFERENCES public.users(id) ON DELETE SET NULL,
    updated_by UUID REFERENCES public.users(id) ON DELETE SET NULL,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    CONSTRAINT uq_cms_featured_shops_shop UNIQUE (shop_id),
    CONSTRAINT chk_cms_featured_shops_window CHECK (expires_at IS NULL OR expires_at > starts_at)
);

CREATE INDEX IF NOT EXISTS idx_cms_featured_shops_active
    ON public.cms_featured_shops (is_active, sort_order ASC);

DROP TRIGGER IF EXISTS trg_cms_featured_shops_updated_at ON public.cms_featured_shops;
CREATE TRIGGER trg_cms_featured_shops_updated_at
    BEFORE UPDATE ON public.cms_featured_shops
    FOR EACH ROW EXECUTE FUNCTION public.set_updated_at();

-- ============================================================================
-- 4. STATIC & POLICY PAGES
-- ============================================================================
CREATE TABLE IF NOT EXISTS public.cms_pages (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    slug VARCHAR(140) NOT NULL,
    title TEXT NOT NULL,
    page_type TEXT NOT NULL DEFAULT 'static'
        CHECK (page_type IN ('legal', 'policy', 'static')),
    summary TEXT,
    content TEXT NOT NULL,
    hero_image_url TEXT,
    hero_public_id TEXT,
    hero_alt_text TEXT,
    meta_title VARCHAR(180),
    meta_description VARCHAR(320),
    is_system_page BOOLEAN NOT NULL DEFAULT FALSE,
    is_published BOOLEAN NOT NULL DEFAULT TRUE,
    version INTEGER NOT NULL DEFAULT 1 CHECK (version >= 1),
    published_at TIMESTAMPTZ,
    created_by UUID REFERENCES public.users(id) ON DELETE SET NULL,
    updated_by UUID REFERENCES public.users(id) ON DELETE SET NULL,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    CONSTRAINT uq_cms_pages_slug UNIQUE (slug)
);

CREATE INDEX IF NOT EXISTS idx_cms_pages_published_type
    ON public.cms_pages (is_published, page_type, slug);

DROP TRIGGER IF EXISTS trg_cms_pages_updated_at ON public.cms_pages;
CREATE TRIGGER trg_cms_pages_updated_at
    BEFORE UPDATE ON public.cms_pages
    FOR EACH ROW EXECUTE FUNCTION public.set_updated_at();

CREATE TABLE IF NOT EXISTS public.cms_page_revisions (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    page_id UUID NOT NULL REFERENCES public.cms_pages(id) ON DELETE CASCADE,
    version INTEGER NOT NULL,
    title TEXT NOT NULL,
    content TEXT NOT NULL,
    change_note TEXT,
    edited_by UUID REFERENCES public.users(id) ON DELETE SET NULL,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_cms_page_revisions_page
    ON public.cms_page_revisions (page_id, version DESC);

-- ============================================================================
-- 5. FREQUENTLY ASKED QUESTIONS (FAQs)
-- ============================================================================
CREATE TABLE IF NOT EXISTS public.cms_faqs (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    category VARCHAR(40) NOT NULL DEFAULT 'general'
        CHECK (category IN ('general', 'orders', 'shipping', 'returns', 'payments', 'sellers', 'account')),
    question TEXT NOT NULL,
    answer TEXT NOT NULL,
    sort_order INTEGER NOT NULL DEFAULT 0,
    is_featured BOOLEAN NOT NULL DEFAULT FALSE,
    is_published BOOLEAN NOT NULL DEFAULT TRUE,
    created_by UUID REFERENCES public.users(id) ON DELETE SET NULL,
    updated_by UUID REFERENCES public.users(id) ON DELETE SET NULL,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_cms_faqs_published_category
    ON public.cms_faqs (is_published, category, sort_order ASC, created_at ASC);

DROP TRIGGER IF EXISTS trg_cms_faqs_updated_at ON public.cms_faqs;
CREATE TRIGGER trg_cms_faqs_updated_at
    BEFORE UPDATE ON public.cms_faqs
    FOR EACH ROW EXECUTE FUNCTION public.set_updated_at();

-- ============================================================================
-- 6. IDEMPOTENT DEFAULT CMS SEEDS
-- ============================================================================

-- Seed Homepage & Promotional Banners (only if table is empty)
INSERT INTO public.cms_banners (
    title, subtitle, badge_text, placement, cta_label, cta_url, target_type, theme_variant, sort_order, is_active
)
SELECT
    'Verified Suppliers & Everyday Essentials',
    'Explore curated products from registered retail storefronts and wholesale partners with transparent pricing, GST-ready invoicing, and buyer protection.',
    'Direct Marketplace & Bulk Sourcing',
    'homepage_hero',
    'Explore Deals',
    '/deals',
    'deals',
    'indigo',
    1,
    TRUE
WHERE NOT EXISTS (SELECT 1 FROM public.cms_banners WHERE placement = 'homepage_hero');

INSERT INTO public.cms_banners (
    title, subtitle, badge_text, placement, cta_label, cta_url, target_type, theme_variant, sort_order, is_active
)
SELECT
    'Verified Local & Nationwide Shops',
    'Browse certified multi-vendor storefronts with transparent ratings, live inventory, and hassle-free returns.',
    'Shop Spotlight',
    'promotional_banner',
    'Browse Storefronts',
    '/shops',
    'url',
    'emerald',
    1,
    TRUE
WHERE NOT EXISTS (SELECT 1 FROM public.cms_banners WHERE placement = 'promotional_banner');

-- Seed Featured Categories from existing active top-level categories
INSERT INTO public.cms_featured_categories (category_id, subtitle, sort_order, is_active)
SELECT
    c.id,
    COALESCE(c.description, 'Explore curated items in ' || c.name),
    ROW_NUMBER() OVER (ORDER BY c.sort_order ASC, c.name ASC),
    TRUE
FROM public.categories c
WHERE c.is_active = TRUE
  AND c.parent_id IS NULL
ORDER BY c.sort_order ASC, c.name ASC
LIMIT 6
ON CONFLICT (category_id) DO NOTHING;

-- Seed Core Legal, Policy & Static Pages
INSERT INTO public.cms_pages (
    slug, title, page_type, summary, content, meta_title, meta_description, is_system_page, is_published, published_at
)
VALUES
(
    'terms-and-conditions',
    'Terms & Conditions',
    'legal',
    'Platform terms governing buyer purchases, merchant storefronts, wholesale orders, payments, and acceptable use on Deeda-Mart.',
    E'# Terms & Conditions\n\nWelcome to **Deeda-Mart**. By accessing or using our marketplace, storefront portals, or wholesale services, you agree to comply with these Terms & Conditions.\n\n## 1. Marketplace Role & Verified Merchants\nDeeda-Mart connects customers with independent registered shopkeepers and verified wholesalers. Each seller is responsible for product authenticity, accurate catalog descriptions, pricing, and applicable GST compliance.\n\n## 2. Accounts & Eligibility\n- You must provide accurate registration information and maintain the security of your account credentials.\n- Misuse, fraudulent orders, or policy abuse may result in account suspension.\n\n## 3. Orders, Pricing & Taxes\n- All prices are displayed in Indian Rupees (INR) unless specified otherwise.\n- Applicable GST breakdowns and seller tax invoices are generated automatically on confirmed orders.\n\n## 4. Payments & Refunds\n- Online payments are processed securely via authorized payment gateways alongside eligible Cash on Delivery (COD) orders.\n- Approved refunds are credited back to the original payment source or eligible settlement channel according to our Return Policy.\n\n## 5. Intellectual Property & Acceptable Use\nAll platform trademarks, UI assets, and curated content remain the property of Deeda-Mart or respective rights holders.',
    'Terms & Conditions | Deeda-Mart',
    'Read the Terms and Conditions governing Deeda-Mart marketplace accounts, orders, merchants, and buyer protections.',
    TRUE,
    TRUE,
    NOW()
),
(
    'privacy-policy',
    'Privacy Policy',
    'legal',
    'How Deeda-Mart collects, uses, secures, and retains customer, merchant, and order data.',
    E'# Privacy Policy\n\nYour privacy matters to **Deeda-Mart**. This policy explains what personal data we collect and how we safeguard it.\n\n## 1. Information We Collect\n- **Account & Profile Details:** Name, email address, phone number, delivery addresses, and optional profile avatar.\n- **Order & Transaction Data:** Purchased items, GST invoices, payment status references, and shipment tracking records.\n- **Media Uploads:** Review photos, return evidence, and merchant storefront media hosted securely on Cloudinary CDN.\n\n## 2. How We Use Your Data\n- Fulfilling orders, coordinating deliveries, and processing verified returns or refunds.\n- Sending essential transactional notifications (order updates, invoices, security alerts).\n- Improving search relevance and personalized product recommendations.\n\n## 3. Data Security & Retention\n- Passwords are hashed and sessions use HTTP-only signed cookies.\n- We never sell customer personal data to third-party advertisers.\n\n## 4. Your Rights\nYou can update your profile, manage saved addresses, or contact support for account data inquiries at any time.',
    'Privacy Policy | Deeda-Mart',
    'Learn how Deeda-Mart collects, protects, and processes personal, order, and media data.',
    TRUE,
    TRUE,
    NOW()
),
(
    'return-policy',
    'Return & Refund Policy',
    'policy',
    'Eligibility windows, evidence submission, inspection workflow, and refund timelines for Deeda-Mart orders.',
    E'# Return & Refund Policy\n\nDeeda-Mart provides a transparent **7-day verified return window** (unless specified otherwise for select categories) from the date of delivery.\n\n## 1. Eligible Return Reasons\n- Damaged, defective, or broken item on arrival\n- Wrong item, size, or variant delivered\n- Missing parts or accessories\n- Item significantly differs from product listing\n\n## 2. Submitting a Return Request\n1. Open **My Orders** and select the delivered item.\n2. Choose the return reason and resolution preference (**Refund**, **Replacement**, or **Exchange**).\n3. Upload clear photo evidence showing the product condition and packaging.\n\n## 3. Pickup, Inspection & Refund Timeline\n- Once approved by the seller or platform team, reverse pickup is scheduled.\n- After item inspection, refunds are initiated within **3–5 business days** to your original payment method or selected payout destination.',
    'Return & Refund Policy | Deeda-Mart',
    'Understand Deeda-Mart return eligibility windows, evidence guidelines, replacements, and refund timelines.',
    TRUE,
    TRUE,
    NOW()
),
(
    'shipping-policy',
    'Shipping & Delivery Policy',
    'policy',
    'Dispatch SLAs, shipping fee thresholds, live shipment tracking, and delivery attempt rules.',
    E'# Shipping & Delivery Policy\n\nDeeda-Mart partners with regional and national logistics providers to deliver orders quickly and reliably across India.\n\n## 1. Processing & Dispatch\n- Most verified storefronts dispatch in-stock items within **24–48 business hours** of order confirmation.\n- Multi-seller orders may ship in separate seller packages, each with its own tracking number.\n\n## 2. Shipping Charges & Free Delivery\n- Standard shipping fees and free-shipping order thresholds are displayed clearly at checkout before payment.\n\n## 3. Live Tracking & Delivery Attempts\n- Track every shipment in real time from **My Orders** or our **Track Order** page using your tracking number.\n- Up to **3 delivery attempts** are made before a package is marked undelivered; Proof of Delivery (POD) is captured upon completion.',
    'Shipping & Delivery Policy | Deeda-Mart',
    'Review dispatch timelines, shipping fee rules, multi-seller package tracking, and delivery attempts on Deeda-Mart.',
    TRUE,
    TRUE,
    NOW()
),
(
    'about-us',
    'About Deeda-Mart',
    'static',
    'Learn about Deeda-Mart, our multi-vendor marketplace model, and verified merchant network.',
    E'# About Deeda-Mart\n\n**Deeda-Mart** is a next-generation multi-vendor marketplace connecting consumers directly with verified local shopkeepers, manufacturers, and bulk wholesalers.\n\n## Why Shop & Sell on Deeda-Mart\n- **Verified Storefronts:** Every merchant undergoes KYC and GST verification.\n- **Transparent Pricing & Invoices:** Automated GST-compliant invoices on eligible orders.\n- **Buyer Protection:** Trackable shipments, verified customer reviews, and structured dispute & return resolution.',
    'About Us | Deeda-Mart',
    'Discover how Deeda-Mart connects consumers with verified retail storefronts and wholesalers.',
    FALSE,
    TRUE,
    NOW()
)
ON CONFLICT (slug) DO NOTHING;

-- Seed FAQs (only if table is empty)
INSERT INTO public.cms_faqs (category, question, answer, sort_order, is_featured, is_published)
SELECT v.category, v.question, v.answer, v.sort_order, v.is_featured, TRUE
FROM (
    VALUES
        ('orders', 'How do I track my order after checkout?', 'Go to My Orders in your account menu or visit the Track Order page and enter your shipment tracking number to view real-time carrier milestones.', 1, TRUE),
        ('shipping', 'Why did my order arrive in multiple packages?', 'Deeda-Mart is a multi-vendor marketplace. When you buy items from different verified shops in a single checkout, each storefront fulfills and ships its own package with dedicated tracking.', 2, TRUE),
        ('returns', 'How do I request a return or replacement?', 'Open My Orders, select the delivered order item within the return window, choose your reason and resolution type (Refund, Replacement, or Exchange), and attach clear evidence photos.', 3, TRUE),
        ('payments', 'Which payment methods are supported?', 'You can pay securely using UPI, credit/debit cards, net banking via Razorpay, or Cash on Delivery (COD) on eligible orders.', 4, TRUE),
        ('sellers', 'How can I open a storefront on Deeda-Mart?', 'Register or sign in, access the Shopkeeper Portal, create your storefront profile with your logo and banner, and submit your GST/PAN KYC details for admin verification.', 5, FALSE),
        ('general', 'Where can I download my GST tax invoice?', 'Once your order is confirmed or delivered, open Order Details or visit Documents in your account to view and download the GST tax invoice PDF.', 6, FALSE)
) AS v(category, question, answer, sort_order, is_featured)
WHERE NOT EXISTS (SELECT 1 FROM public.cms_faqs);

-- ============================================================================
-- 7. ZERO-TRUST SUPABASE RLS
-- ============================================================================
ALTER TABLE public.cms_banners ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.cms_featured_categories ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.cms_featured_shops ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.cms_pages ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.cms_page_revisions ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.cms_faqs ENABLE ROW LEVEL SECURITY;

REVOKE ALL ON TABLE
    public.cms_banners,
    public.cms_featured_categories,
    public.cms_featured_shops,
    public.cms_pages,
    public.cms_page_revisions,
    public.cms_faqs
FROM PUBLIC, anon, authenticated;

GRANT ALL ON TABLE
    public.cms_banners,
    public.cms_featured_categories,
    public.cms_featured_shops,
    public.cms_pages,
    public.cms_page_revisions,
    public.cms_faqs
TO service_role;
