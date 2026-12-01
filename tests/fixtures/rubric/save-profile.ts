export type Profile = { name: string };

export async function saveProfile(profile: Profile): Promise<Profile> {
  return profile;
}
