import { UserRepository, UserWithProfileData } from '../ports/UserRepository.js';

export interface GetAllUsersWithProfilesDependencies {
  userRepository: UserRepository;
}

export const createGetAllUsersWithProfiles =
  ({ userRepository }: GetAllUsersWithProfilesDependencies) =>
  async (): Promise<UserWithProfileData[]> => {
    return userRepository.findAllUsersWithProfiles();
  };
