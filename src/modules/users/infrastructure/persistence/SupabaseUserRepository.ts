import { SupabaseClient } from '@supabase/supabase-js';
import {
  UserRepository,
  CreateUserData,
  CreateProfileData,
  UpdateProfileData,
  UserWithProfileData,
  AdminUpdateUserData,
  AdminUserDetailData,
} from '../../application/ports/UserRepository.js';
import { User, UserStatus } from '../../domain/entities/User.js';
import { Profile } from '../../domain/entities/Profile.js';
import { toDomainUser, toDomainProfile } from '../mappers/UserMapper.js';
import { AppError } from '../../../../shared/errors/AppError.js';
import { ConflictError, NotFoundError } from '../../../../shared/errors/DomainErrors.js';

export const createSupabaseUserRepository = (supabase: SupabaseClient): UserRepository => ({
  async findById(id: string): Promise<User | null> {
    const { data, error } = await supabase
      .from('users')
      .select('*')
      .eq('id', id)
      .maybeSingle();

    if (error) throw new AppError(`Failed to find user by id: ${error.message}`, 500);
    if (!data) return null;
    return toDomainUser(data);
  },

  async findByEmail(email: string): Promise<User | null> {
    const { data, error } = await supabase
      .from('users')
      .select('*')
      .eq('email', email)
      .maybeSingle();

    if (error) throw new AppError(`Failed to find user by email: ${error.message}`, 500);
    if (!data) return null;
    return toDomainUser(data);
  },

  async findProfileById(id: string): Promise<Profile | null> {
    const { data, error } = await supabase
      .from('profiles')
      .select('*')
      .eq('id', id)
      .maybeSingle();

    if (error) throw new AppError(`Failed to find profile: ${error.message}`, 500);
    if (!data) return null;
    return toDomainProfile(data);
  },

  async createUser(data: CreateUserData): Promise<User> {
    const { data: newUser, error } = await supabase
      .from('users')
      .insert([{
        email: data.email,
        password: data.password ?? null,
        role: data.role || 'user',
        ...(data.email_verified !== undefined ? { email_verified: data.email_verified } : {}),
        ...(data.email_verified_at !== undefined ? { email_verified_at: data.email_verified_at } : {}),
      }])
      .select()
      .single();

    if (error) throw new AppError(`Failed to create user: ${error.message}`, 500);
    return toDomainUser(newUser);
  },

  async createProfile(data: CreateProfileData): Promise<Profile> {
    const { data: newProfile, error } = await supabase
      .from('profiles')
      .insert([{
        id: data.id,
        name: data.name,
        phone_number: data.phone_number || null,
        address: data.address || null,
        avatar_url: data.avatar_url || null,
      }])
      .select()
      .single();

    if (error) throw new AppError(`Failed to create profile: ${error.message}`, 500);
    return toDomainProfile(newProfile);
  },

  async updateProfile(userId: string, data: UpdateProfileData): Promise<Profile> {
    const existing = await this.findProfileById(userId);
    if (!existing) {
      const { data: inserted, error: insertError } = await supabase
        .from('profiles')
        .insert([{
          id: userId,
          name: data.name ?? 'User',
          phone_number: data.phone_number ?? null,
          address: data.address ?? null,
          avatar_url: data.avatar_url ?? null,
          ...(data.avatar_public_id !== undefined ? { avatar_public_id: data.avatar_public_id } : {}),
          ...(data.avatar_media_asset_id !== undefined ? { avatar_media_asset_id: data.avatar_media_asset_id } : {}),
        }])
        .select()
        .single();

      if (insertError) throw new AppError(`Failed to create profile: ${insertError.message}`, 500);
      return toDomainProfile(inserted);
    }

    const patch: Record<string, any> = {};
    if (data.name !== undefined) patch.name = data.name;
    if (data.phone_number !== undefined) patch.phone_number = data.phone_number;
    if (data.address !== undefined) patch.address = data.address;
    if (data.avatar_url !== undefined) patch.avatar_url = data.avatar_url;
    if (data.avatar_public_id !== undefined) patch.avatar_public_id = data.avatar_public_id;
    if (data.avatar_media_asset_id !== undefined) patch.avatar_media_asset_id = data.avatar_media_asset_id;

    const { data: updated, error } = await supabase
      .from('profiles')
      .update(patch)
      .eq('id', userId)
      .select()
      .single();

    if (error) throw new AppError(`Failed to update profile: ${error.message}`, 500);
    return toDomainProfile(updated);
  },

  async findAllUsersWithProfiles(): Promise<UserWithProfileData[]> {
    const { data: users, error: usersError } = await supabase
      .from('users')
      .select('id, email, role, status, suspended_reason, suspended_at, last_login_at, created_at')
      .order('created_at', { ascending: false });

    if (usersError) throw new AppError(`Failed to fetch users: ${usersError.message}`, 500);

    const { data: profiles, error: profilesError } = await supabase
      .from('profiles')
      .select('id, name, phone_number, address, avatar_url');

    if (profilesError) throw new AppError(`Failed to fetch profiles: ${profilesError.message}`, 500);

    const profileMap = new Map((profiles || []).map((p) => [p.id, p]));

    return (users || []).map((user) => {
      const profile = profileMap.get(user.id);
      return {
        id: user.id,
        email: user.email,
        role: user.role,
        status: (user.status || 'active') as UserStatus,
        suspended_reason: user.suspended_reason ?? null,
        suspended_at: user.suspended_at ?? null,
        last_login_at: user.last_login_at ?? null,
        created_at: user.created_at,
        name: profile?.name || null,
        phone_number: profile?.phone_number || null,
        address: profile?.address || null,
        avatar_url: profile?.avatar_url || null,
      };
    });
  },

  async findUserDetailById(userId: string): Promise<AdminUserDetailData | null> {
    const { data: user, error: userErr } = await supabase
      .from('users')
      .select('id, email, role, status, suspended_reason, suspended_at, last_login_at, created_at')
      .eq('id', userId)
      .maybeSingle();

    if (userErr) throw new AppError(`Failed to fetch user detail: ${userErr.message}`, 500);
    if (!user) return null;

    const [{ data: profile }, { data: orders }, { count: shopsCount }, { count: addressesCount }] =
      await Promise.all([
        supabase
          .from('profiles')
          .select('id, name, phone_number, address, avatar_url')
          .eq('id', userId)
          .maybeSingle(),
        supabase
          .from('orders')
          .select('id, grand_total, status')
          .eq('user_id', userId),
        supabase
          .from('shops')
          .select('*', { count: 'exact', head: true })
          .eq('owner_id', userId),
        supabase
          .from('addresses')
          .select('*', { count: 'exact', head: true })
          .eq('user_id', userId),
      ]);

    const validOrders = (orders || []).filter((o: any) => o.status !== 'payment_failed');
    const totalSpend = validOrders.reduce((sum: number, o: any) => sum + Number(o.grand_total || 0), 0);

    return {
      id: user.id,
      email: user.email,
      role: user.role,
      status: (user.status || 'active') as UserStatus,
      suspended_reason: user.suspended_reason ?? null,
      suspended_at: user.suspended_at ?? null,
      last_login_at: user.last_login_at ?? null,
      created_at: user.created_at,
      name: profile?.name || null,
      phone_number: profile?.phone_number || null,
      address: profile?.address || null,
      avatar_url: profile?.avatar_url || null,
      ordersCount: validOrders.length,
      totalSpend,
      shopsCount: shopsCount || 0,
      addressesCount: addressesCount || 0,
    };
  },

  async updateUserByAdmin(userId: string, data: AdminUpdateUserData): Promise<UserWithProfileData> {
    const existing = await this.findById(userId);
    if (!existing) {
      throw new NotFoundError('User not found');
    }

    const userPatch: Record<string, any> = {};
    if (data.email !== undefined) userPatch.email = data.email.trim().toLowerCase();
    if (data.role !== undefined) userPatch.role = data.role;

    if (Object.keys(userPatch).length > 0) {
      const { error: uErr } = await supabase
        .from('users')
        .update(userPatch)
        .eq('id', userId);
      if (uErr) throw new AppError(`Failed to update user account: ${uErr.message}`, 500);
    }

    const profilePatch: UpdateProfileData = {};
    if (data.name !== undefined) profilePatch.name = data.name;
    if (data.phone_number !== undefined) profilePatch.phone_number = data.phone_number;
    if (data.address !== undefined) profilePatch.address = data.address;
    if (data.avatar_url !== undefined) profilePatch.avatar_url = data.avatar_url;

    if (Object.keys(profilePatch).length > 0) {
      await this.updateProfile(userId, profilePatch);
    }

    const detail = await this.findUserDetailById!(userId);
    if (!detail) throw new NotFoundError('User not found after update');
    return detail;
  },

  async updateUserStatus(
    userId: string,
    status: UserStatus,
    reason: string | null,
    actorId: string,
  ): Promise<UserWithProfileData> {
    const existing = await this.findById(userId);
    if (!existing) throw new NotFoundError('User not found');

    const patch: Record<string, any> = {
      status,
      suspended_reason: status === 'active' ? null : (reason || null),
      suspended_at: status === 'active' ? null : new Date().toISOString(),
      suspended_by: status === 'active' ? null : actorId,
    };

    const { error } = await supabase.from('users').update(patch).eq('id', userId);
    if (error) throw new AppError(`Failed to update user status: ${error.message}`, 500);

    const detail = await this.findUserDetailById!(userId);
    if (!detail) throw new NotFoundError('User not found after status update');
    return detail;
  },

  async updateLastLogin(userId: string): Promise<void> {
    await supabase
      .from('users')
      .update({ last_login_at: new Date().toISOString() })
      .eq('id', userId);
  },

  async updatePassword(userId: string, hashedPassword: string): Promise<void> {
    const { error } = await supabase
      .from('users')
      .update({ password: hashedPassword })
      .eq('id', userId);
    if (error) throw new AppError(`Failed to update password: ${error.message}`, 500);
  },

  async markEmailVerified(userId: string): Promise<void> {
    const { error } = await supabase
      .from('users')
      .update({
        email_verified: true,
        email_verified_at: new Date().toISOString(),
      })
      .eq('id', userId);
    if (error) throw new AppError(`Failed to mark email verified: ${error.message}`, 500);
  },

  async deactivateAccount(userId: string, reason: string | null): Promise<void> {
    const { error } = await supabase
      .from('users')
      .update({
        status: 'deactivated',
        deactivated_at: new Date().toISOString(),
        deactivation_reason: reason,
      })
      .eq('id', userId);
    if (error) throw new AppError(`Failed to deactivate account: ${error.message}`, 500);
  },

  async deleteUserById(userId: string): Promise<void> {
    const existing = await this.findById(userId);
    if (!existing) throw new NotFoundError('User not found');

    const [{ count: ordersCount }, { count: shopsCount }] = await Promise.all([
      supabase.from('orders').select('*', { count: 'exact', head: true }).eq('user_id', userId),
      supabase.from('shops').select('*', { count: 'exact', head: true }).eq('owner_id', userId),
    ]);

    if ((ordersCount || 0) > 0 || (shopsCount || 0) > 0) {
      throw new ConflictError(
        'Cannot delete user with existing orders or shops. Suspend or ban the account instead to preserve financial audit integrity.',
      );
    }

    const { error } = await supabase.from('users').delete().eq('id', userId);
    if (error) throw new AppError(`Failed to delete user: ${error.message}`, 500);
  },

  async countUsers(): Promise<number> {
    const { count, error } = await supabase
      .from('users')
      .select('*', { count: 'exact', head: true });

    if (error) throw new AppError(`Failed to count users: ${error.message}`, 500);
    return count || 0;
  },

  async countActiveUsers(): Promise<number> {
    const { count, error } = await supabase
      .from('users')
      .select('*', { count: 'exact', head: true })
      .eq('status', 'active');

    if (error) throw new AppError(`Failed to count active users: ${error.message}`, 500);
    return count || 0;
  },
});
