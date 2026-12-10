import { UserProfile } from "@clerk/nextjs";

export default function AccountPage() {
  return (
    <main className="flex min-h-screen items-center justify-center">
      <UserProfile path="/account" />
    </main>
  );
}
