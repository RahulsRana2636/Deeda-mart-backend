import type { SupabaseClient } from "@supabase/supabase-js";

import type { AddressRepository } from "../../application/ports/AddressRepository.js";
import type { CreateAddressInput, UpdateAddressInput } from "../../domain/entities/Address.js";
import { toAddress, type AddressRow } from "../mappers/AddressMapper.js";

export const createSupabaseAddressRepository = (
  supabase: SupabaseClient,
): AddressRepository => ({
  create: async (userId, input: CreateAddressInput) => {
    // Check if this is the user's first address
    const { count } = await supabase
      .from("addresses")
      .select("*", { count: "exact", head: true })
      .eq("user_id", userId);

    const isFirstAddress = (count ?? 0) === 0;
    const shouldBeDefault = isFirstAddress || Boolean(input.isDefault);

    // If this address should be default and user already has other addresses, unset other defaults
    if (shouldBeDefault && !isFirstAddress) {
      await supabase
        .from("addresses")
        .update({ is_default: false, updated_at: new Date().toISOString() })
        .eq("user_id", userId);
    }

    const { data, error } = await supabase
      .from("addresses")
      .insert({
        user_id: userId,
        label: input.label?.trim() || "Home",
        recipient_name: input.recipientName.trim(),
        phone: input.phone.trim(),

        house_building: input.houseBuilding.trim(),
        street: input.street?.trim() || null,
        landmark: input.landmark?.trim() || null,
        locality: input.locality?.trim() || null,
        village: input.village?.trim() || null,

        city: input.city.trim(),
        district: input.district?.trim() || null,
        state: input.state.trim(),
        postal_code: input.postalCode.trim(),
        country: input.country?.trim() || "India",

        latitude: input.latitude ?? null,
        longitude: input.longitude ?? null,

        is_default: shouldBeDefault,
      })
      .select("*")
      .single();

    if (error) {
      throw error;
    }

    return toAddress(data as AddressRow);
  },
  
  findByUserId: async (userId) => {
    const { data, error } = await supabase
      .from("addresses")
      .select("*")
      .eq("user_id", userId)
      .order("created_at", { ascending: false });

    if (error) {
      throw error;
    }

    return (data as AddressRow[]).map(toAddress);
  },

  findById: async (addressId) => {
    const { data, error } = await supabase
      .from("addresses")
      .select("*")
      .eq("id", addressId)
      .maybeSingle();

    if (error) {
      throw error;
    }

    if (!data) {
      return null;
    }

    return toAddress(data as AddressRow);
  },

  findByIdForUser: async (userId, addressId) => {
    const { data, error } = await supabase
      .from("addresses")
      .select("*")
      .eq("id", addressId)
      .eq("user_id", userId)
      .maybeSingle();

    if (error) {
      throw error;
    }

    if (!data) {
      return null;
    }

    return toAddress(data as AddressRow);
  },
  
  setDefault: async (userId, addressId) => {
    // 1. Unset existing default for this user
    const { error: resetError } = await supabase
      .from("addresses")
      .update({ is_default: false, updated_at: new Date().toISOString() })
      .eq("user_id", userId);

    if (resetError) {
      throw resetError;
    }

    // 2. Set this specific address as default
    const { data, error } = await supabase
      .from("addresses")
      .update({ is_default: true, updated_at: new Date().toISOString() })
      .eq("id", addressId)
      .eq("user_id", userId)
      .select("*")
      .single();

    if (error) {
      throw error;
    }

    if (!data) {
      throw new Error("Failed to set default address.");
    }

    return toAddress(data as AddressRow);
  },


  update: async (userId, addressId, input: UpdateAddressInput) => {
    const updatePayload: Record<string, unknown> = {};

    if (input.label !== undefined) updatePayload.label = input.label?.trim() || "Home";
    if (input.recipientName !== undefined) updatePayload.recipient_name = input.recipientName.trim();
    if (input.phone !== undefined) updatePayload.phone = input.phone.trim();
    if (input.houseBuilding !== undefined) updatePayload.house_building = input.houseBuilding.trim();
    if (input.street !== undefined) updatePayload.street = input.street ? input.street.trim() : null;
    if (input.landmark !== undefined) updatePayload.landmark = input.landmark ? input.landmark.trim() : null;
    if (input.locality !== undefined) updatePayload.locality = input.locality ? input.locality.trim() : null;
    if (input.village !== undefined) updatePayload.village = input.village ? input.village.trim() : null;
    if (input.city !== undefined) updatePayload.city = input.city.trim();
    if (input.district !== undefined) updatePayload.district = input.district ? input.district.trim() : null;
    if (input.state !== undefined) updatePayload.state = input.state.trim();
    if (input.postalCode !== undefined) updatePayload.postal_code = input.postalCode.trim();
    if (input.country !== undefined) updatePayload.country = input.country?.trim() || "India";
    if (input.latitude !== undefined) updatePayload.latitude = input.latitude ?? null;
    if (input.longitude !== undefined) updatePayload.longitude = input.longitude ?? null;

    updatePayload.updated_at = new Date().toISOString();

    const { data, error } = await supabase
      .from("addresses")
      .update(updatePayload)
      .eq("id", addressId)
      .eq("user_id", userId)
      .select("*")
      .single();

    if (error) {
      throw error;
    }

    if (!data) {
      throw new Error("Address not found or unauthorized.");
    }

    return toAddress(data as AddressRow);
  },

  delete: async (userId, addressId) => {
    const { error } = await supabase
      .from("addresses")
      .delete()
      .eq("id", addressId)
      .eq("user_id", userId);

    if (error) {
      throw error;
    }
  },
});
