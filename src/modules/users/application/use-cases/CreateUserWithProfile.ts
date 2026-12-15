import { UserRepository, CreateUserData, CreateProfileData } from '../ports/UserRepository.js';
import { User } from '../../domain/entities/User.js';
import { Profile } from '../../domain/entities/Profile.js';

export interface CreateUserWithProfileInput {
  userData: CreateUserData;
  profileData: Omit<CreateProfileData, 'id'>;
}

export interface CreateUserWithProfileDependencies {
  userRepository: UserRepository;
}

export const createCreateUserWithProfile =
  ({ userRepository }: CreateUserWithProfileDependencies) =>
  async (input: CreateUserWithProfileInput): Promise<{ user: User; profile: Profile }> => {
    const newUser = await userRepository.createUser(input.userData);
    const newProfile = await userRepository.createProfile({
      ...input.profileData,
      id: newUser.id,
    });

    return { user: newUser, profile: newProfile };
  };
