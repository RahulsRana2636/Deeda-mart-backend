import { UserRepository } from '../ports/UserRepository.js';
import { User } from '../../domain/entities/User.js';

export interface GetUserByEmailDependencies {
  userRepository: UserRepository;
}

export const createGetUserByEmail =
  ({ userRepository }: GetUserByEmailDependencies) =>
  async (email: string): Promise<User | null> => {
    return userRepository.findByEmail(email);
  };
