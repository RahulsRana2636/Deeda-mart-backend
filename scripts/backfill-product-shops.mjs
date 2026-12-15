import dotenv from 'dotenv';
dotenv.config({ path: 'backend/.env' });
import { createClient } from '@supabase/supabase-js';

const supabase = createClient(
  process.env.SUPABASE_URL,
  process.env.SUPABASE_SERVICE_ROLE_KEY
);

async function main() {
  const isApply = process.argv.includes('--apply');
  console.log(`=== Deeda-Mart Product-to-Shop Backfill Tool (${isApply ? 'APPLY MODE' : 'DRY RUN'}) ===\n`);

  // 1. Fetch products
  const { data: products, error: pErr } = await supabase
    .from('products')
    .select('id, name, price, owner_id, shop_id, is_deleted, availability');

  if (pErr) {
    console.error('Error fetching products:', pErr);
    process.exit(1);
  }

  // 2. Fetch shops
  const { data: shops, error: sErr } = await supabase
    .from('shops')
    .select('id, name, owner_id, is_active');

  if (sErr) {
    console.error('Error fetching shops:', sErr);
    process.exit(1);
  }

  const shopMapByOwner = new Map();
  for (const shop of shops || []) {
    if (!shopMapByOwner.has(shop.owner_id)) {
      shopMapByOwner.set(shop.owner_id, []);
    }
    shopMapByOwner.get(shop.owner_id).push(shop);
  }

  const unassigned = (products || []).filter((p) => !p.shop_id);
  const assigned = (products || []).filter((p) => Boolean(p.shop_id));

  console.log(`Total Products: ${products?.length}`);
  console.log(`  Assigned with shop_id: ${assigned.length}`);
  console.log(`  Unassigned (shop_id IS NULL): ${unassigned.length}\n`);

  const exactlyOneShop = [];
  const multipleShops = [];
  const noShop = [];

  for (const p of unassigned) {
    if (!p.owner_id) {
      noShop.push({ product: p, reason: 'owner_id is NULL' });
      continue;
    }
    const ownerShops = shopMapByOwner.get(p.owner_id) || [];
    if (ownerShops.length === 1) {
      exactlyOneShop.push({ product: p, shop: ownerShops[0] });
    } else if (ownerShops.length > 1) {
      multipleShops.push({ product: p, shops: ownerShops });
    } else {
      noShop.push({ product: p, reason: 'Owner has 0 shops' });
    }
  }

  console.log('--- 1. Products Whose Owner Has EXACTLY ONE Shop (Eligible for Auto-Backfill) ---');
  if (exactlyOneShop.length === 0) {
    console.log('  None found.');
  } else {
    for (const item of exactlyOneShop) {
      console.log(`  - Product "${item.product.name}" (${item.product.id}) => Shop "${item.shop.name}" (${item.shop.id})`);
    }
  }

  console.log('\n--- 2. Products Whose Owner Has MULTIPLE Shops (Ambiguous - Manual Mapping Required) ---');
  if (multipleShops.length === 0) {
    console.log('  None found.');
  } else {
    for (const item of multipleShops) {
      console.log(`  - Product "${item.product.name}" (${item.product.id}, owner: ${item.product.owner_id})`);
      console.log(`    Available Shops: ${item.shops.map((s) => `"${s.name}" (${s.id})`).join(', ')}`);
    }
  }

  console.log('\n--- 3. Products Whose Owner Has NO Shop (Orphan Products) ---');
  if (noShop.length === 0) {
    console.log('  None found.');
  } else {
    for (const item of noShop) {
      console.log(`  - Product "${item.product.name}" (${item.product.id}, owner: ${item.product.owner_id || 'NULL'}) [${item.reason}]`);
    }
  }

  // 4. If apply mode and exactlyOneShop has items, update them
  if (isApply && exactlyOneShop.length > 0) {
    console.log('\nApplying auto-backfill for unambiguous products...');
    for (const item of exactlyOneShop) {
      const { error: upErr } = await supabase
        .from('products')
        .update({ shop_id: item.shop.id })
        .eq('id', item.product.id);

      if (upErr) {
        console.error(`  Failed to update product ${item.product.id}:`, upErr);
      } else {
        console.log(`  Updated product "${item.product.name}" -> shop "${item.shop.name}"`);
      }
    }
  }

  console.log('\n--- Status & Recommendations ---');
  if (unassigned.length > 0) {
    console.log(`* CAUTION: ${unassigned.length} products currently lack a shop_id.`);
    console.log('* "products.shop_id" MUST remain NULLABLE until all active and historical products are assigned.');
    console.log('* For products with multiple shops, merchants must select their assigned shop in the frontend product edit view.');
    console.log('* Orphan products without an owner must be deleted or assigned to an active shopkeeper.');
  } else {
    console.log('* 100% of products have shop_id assigned!');
    console.log('* You can now safely make shop_id NOT NULL by executing:');
    console.log('  ALTER TABLE public.products ALTER COLUMN shop_id SET NOT NULL;');
  }
}

main().catch(console.error);
