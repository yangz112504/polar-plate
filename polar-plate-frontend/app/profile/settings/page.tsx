'use client';

import type { ReactNode } from "react";
import BioForm from "@/components/profile/BioForm";
import PasswordForm from "@/components/profile/PasswordForm";
import ProfileShell from "@/components/profile/ProfileShell";
import UsernameForm from "@/components/profile/UsernameForm";
import ErrorNote from "@/components/shared/ErrorNote";
import withAuth from "@/components/shared/withAuth";
import { useApiData } from "@/lib/useApiData";

/** A titled card, styled like the login card (cream-light panel, thin line border). */
function Section({ title, children }: { title: string; children: ReactNode }) {
  return (
    <section className="rounded-lg border border-line bg-cream-light p-6 md:p-8">
      <h2 className="mb-5 text-2xl font-semibold text-brick">{title}</h2>
      {children}
    </section>
  );
}

type Account = { username: string; bio: string | null };

/**
 * Edit profile: change bio, username and password (SystemDesign.md #43), one card per form. Reached from your own
 * profile; the address is still /profile/settings, so old links keep working.
 * Loads the current username and bio from GET /api/users/me.
 */
function EditProfilePage() {
  const { data, failed, setData } = useApiData<{ user: Account }>("/api/users/me");
  const user = data?.user;
  /** Keeps what a form just saved, so the other forms and the account menu show it too. */
  const saved = (change: Partial<Account>) => setData((d) => d && { user: { ...d.user, ...change } });

  return (
    <ProfileShell title="Edit profile" narrow accountKey={user?.username}>
      {failed && <ErrorNote>Couldn&apos;t load your account. Please refresh the page.</ErrorNote>}
      {user && (
        <>
          <Section title="Bio">
            <BioForm currentBio={user.bio} onChanged={(bio) => saved({ bio })} />
          </Section>
          <Section title="Username">
            <UsernameForm currentUsername={user.username} onChanged={(username) => saved({ username })} />
          </Section>
          <Section title="Password">
            <PasswordForm />
          </Section>
        </>
      )}
    </ProfileShell>
  );
}

export default withAuth(EditProfilePage);
