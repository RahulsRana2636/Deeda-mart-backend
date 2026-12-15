import { UserRepository } from '../ports/UserRepository.js';
import { User } from '../../domain/entities/User.js';
import { Profile } from '../../domain/entities/Profile.js';

export interface UserProfileResult {
  user: User;
  profile: Profile | null;
}

export interface GetUserByIdDependencies {
  userRepository: UserRepository;
}

export const createGetUserById =
  ({ userRepository }: GetUserByIdDependencies) =>
  async (id: string): Promise<UserProfileResult | null> => {
    const user = await userRepository.findById(id);
    if (!user) return null;

    const profile = await userRepository.findProfileById(id);
    return { user, profile };
  };
