import type { UserRepository, UserWithProfileData } from '../ports/UserRepository.js';
import type { MediaStoragePort } from '../../../../infrastructure/media/MediaStoragePort.js';
import {
  resolveEntityImageAsset,
  cleanupReplacedCloudinaryImage,
} from '../../../../infrastructure/media/resolveMediaUrl.js';
import type { MediaUseCases } from '../../../media/application/use-cases/MediaUseCases.js';
import {
  NotFoundError,
  UnauthorizedError,
  ValidationError,
} from '../../../../shared/errors/DomainErrors.js';

export interface UpdateMyProfileInput {
  userId: string;
  name?: string;
  phone_number?: string | null;
  address?: string | null;
  avatar_url?: string | null;
}

export interface UpdateMyProfileDependencies {
  userRepository: UserRepository;
  mediaStorage?: MediaStoragePort;
  mediaUseCases?: MediaUseCases;
  cloudinaryCloudName?: string;
}

export type UpdateMyProfileUseCase = (
  input: UpdateMyProfileInput,
) => Promise<UserWithProfileData>;

export const createUpdateMyProfile =
  ({
    userRepository,
    mediaStorage,
    mediaUseCases,
    cloudinaryCloudName,
  }: UpdateMyProfileDependencies): UpdateMyProfileUseCase =>
  async (input: UpdateMyProfileInput): Promise<UserWithProfileData> => {
    if (!input.userId) {
      throw new UnauthorizedError('Authentication required.');
    }

    const [user, existingProfile] = await Promise.all([
      userRepository.findById(input.userId),
      userRepository.findProfileById(input.userId),
    ]);

    if (!user) {
      throw new NotFoundError('User account not found.');
    }

    if (input.name !== undefined && input.name.trim() === '') {
      throw new ValidationError('Full name cannot be empty.');
    }

    const resolvedAvatar =
      input.avatar_url !== undefined
        ? await resolveEntityImageAsset({
            value: input.avatar_url,
            folder: 'avatars',
            publicIdPrefix: `avatar_${input.userId.slice(0, 8)}`,
            mediaStorage,
          })
        : undefined;

    const resolvedAvatarUrl = resolvedAvatar ? resolvedAvatar.url : undefined;
    let avatarMediaAssetId: string | null | undefined;
    if (resolvedAvatar && resolvedAvatar.url && mediaUseCases) {
      const asset = await mediaUseCases.recordEntityMediaMetadata({
        secureUrl: resolvedAvatar.url,
        publicId: resolvedAvatar.uploaded?.publicId ?? resolvedAvatar.publicId ?? null,
        assetId: resolvedAvatar.uploaded?.assetId ?? null,
        provider: resolvedAvatar.uploaded?.provider,
        folder: 'avatars',
        format: resolvedAvatar.uploaded?.format ?? null,
        width: resolvedAvatar.uploaded?.width ?? null,
        height: resolvedAvatar.uploaded?.height ?? null,
        bytes: resolvedAvatar.uploaded?.bytes ?? null,
        altText: `${input.name?.trim() || existingProfile?.name || 'User'} avatar`,
        entityType: 'user',
        entityId: input.userId,
        slot: 'avatar',
        uploadedBy: input.userId,
      });
      avatarMediaAssetId = asset?.id ?? null;
    } else if (resolvedAvatar && !resolvedAvatar.url) {
      avatarMediaAssetId = null;
    }

    const updatedProfile = await userRepository.updateProfile(input.userId, {
      ...(input.name !== undefined ? { name: input.name.trim() } : {}),
      ...(input.phone_number !== undefined
        ? { phone_number: input.phone_number ? input.phone_number.trim() : null }
        : {}),
      ...(input.address !== undefined
        ? { address: input.address ? input.address.trim() : null }
        : {}),
      ...(resolvedAvatarUrl !== undefined
        ? { avatar_url: resolvedAvatarUrl || null }
        : {}),
      ...(resolvedAvatar !== undefined && mediaUseCases
        ? {
            avatar_public_id: resolvedAvatar.url ? (resolvedAvatar.publicId ?? null) : null,
            avatar_media_asset_id: avatarMediaAssetId ?? null,
          }
        : {}),
    });

    if (resolvedAvatarUrl !== undefined && existingProfile?.avatarUrl) {
      await cleanupReplacedCloudinaryImage({
        previousUrl: existingProfile.avatarUrl,
        nextUrl: resolvedAvatarUrl || '',
        cloudName: cloudinaryCloudName,
        mediaStorage,
      });
    }

    return {
      id: user.id,
      email: user.email,
      role: user.role,
      status: user.status || 'active',
      name: updatedProfile.name,
      phone_number: updatedProfile.phoneNumber ?? null,
      address: updatedProfile.address ?? null,
      avatar_url: updatedProfile.avatarUrl ?? null,
      created_at: user.createdAt ? user.createdAt.toISOString() : undefined,
    };
  };
