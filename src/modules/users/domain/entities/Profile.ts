export interface Profile {
  id: string;
  name: string | null;
  phoneNumber: string | null;
  address: string | null;
  avatarUrl: string | null;
  createdAt?: Date;
}
