'use client';

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useState } from "react";
import BackButton from "@/components/shared/BackButton";
import BrickPattern from "@/components/shared/BrickPattern";
import PolarBearMark from "@/components/shared/PolarBearMark";
import BioForm from "@/components/profile/BioForm";
import PasswordForm from "@/components/profile/PasswordForm";
import UsernameForm from "@/components/profile/UsernameForm";
import UserBadge from "@/components/shared/UserBadge";
import withAuth from "@/components/shared/withAuth";
import { authFetch } from "@/lib/authFetch";

/** A titled card, styled like the login card (cream-light panel, thin line border). */
function Section({ title, children }: { title: string; children: React.ReactNode }) {
  return (
    <section className="rounded-lg border border-line bg-cream-light p-6 md:p-8">
      <h2 className="mb-5 text-2xl font-semibold text-brick">{title}</h2>
      {children}
    </section>
  );
}

/**
 * Edit profile: change bio, username and password (SystemDesign.md #43). Reached from your own profile; the
 * address is still /profile/settings, so old links keep working. Same brick header as the dashboard (with the
 * account menu), then one card per form on the cream background.
 * Loads the current username and bio from GET /api/users/me.
 */
function EditProfilePage() {
  const router = useRouter();
  const [username, setUsername] = useState<string | null>(null);
  const [bio, setBio] = useState<string | null>(null);
  const [loadFailed, setLoadFailed] = useState(false);
  const frontEndUrl = process.env.NEXT_PUBLIC_FRONTEND_URL;

  useEffect(() => {
    let cancelled = false;
    async function load() {
      try {
        const res = await authFetch(`${frontEndUrl}/api/users/me`);
        const data = await res.json();
        if (!res.ok) throw new Error(data.message || `HTTP error! status ${res.status}`);
        if (cancelled) return;
        // Set together, so the bio form (which reads its start value once) never appears without the bio.
        setBio(data.user.bio);
        setUsername(data.user.username);
      } catch (err) {
        console.error("Error loading account:", err instanceof Error ? err.message : err);
        if (!cancelled) setLoadFailed(true);
      }
    }
    load();
    return () => {
      cancelled = true;
    };
  }, [frontEndUrl]);

  const handleLogout = () => {
    localStorage.removeItem("authToken");
    router.replace("/login");
  };

  return (
    <div className="min-h-dvh bg-cream text-ink">
      <header className="relative bg-brick px-5 py-4 text-cream lg:px-12 lg:py-[18px]">
        <BrickPattern />
        <div className="relative mx-auto flex max-w-[1120px] items-center justify-between">
          <Link
            href="/dashboard"
            className="flex items-center gap-2.5 rounded-md focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-cream lg:gap-3"
          >
            <PolarBearMark className="h-11 w-11 lg:h-13 lg:w-13" />
            <span className="font-heading text-xl font-extrabold lg:text-[26px]">The Polar Plate</span>
          </Link>
          {/* key: remounting after a rename makes the badge load the new name (it only loads on mount). */}
          <UserBadge key={username ?? ""} onLogout={handleLogout} />
        </div>
      </header>

      <main className="mx-auto max-w-xl space-y-6 px-4 py-8 md:py-12">
        <div>
          <BackButton />
          <h1 className="mt-3 text-4xl font-semibold text-brick">Edit profile</h1>
        </div>

        {loadFailed && (
          <p role="alert" className="rounded-md border border-red-200 bg-red-100 p-2 text-sm text-red-700">
            Couldn&apos;t load your account. Please refresh the page.
          </p>
        )}

        {username !== null && (
          <>
            <Section title="Bio">
              <BioForm currentBio={bio} onChanged={setBio} />
            </Section>
            <Section title="Username">
              <UsernameForm currentUsername={username} onChanged={setUsername} />
            </Section>
            <Section title="Password">
              <PasswordForm />
            </Section>
          </>
        )}
      </main>
    </div>
  );
}

export default withAuth(EditProfilePage);
