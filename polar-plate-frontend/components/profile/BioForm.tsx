import { useState, type FormEvent } from "react";
import { toast } from "react-toastify";
import { authFetch } from "@/lib/authFetch";
import ErrorNote from "@/components/shared/ErrorNote";
import PrimaryButton from "@/components/shared/PrimaryButton";

/** Longest bio, counted after trimming. The server and the database enforce the same limit. */
const BIO_MAX = 160;

interface BioFormProps {
  /** The saved bio, or null for none; Save stays off until the text differs from it. */
  currentBio: string | null;
  /** Called with what the server stored (null = cleared). */
  onChanged: (bio: string | null) => void;
}

/**
 * Form to write, change or clear the bio on your profile page. Text over the limit is kept (so it can be
 * shortened, rather than being cut off silently) but can't be saved.
 * Side effects: PUT /api/users/me/bio when saved; a success toast.
 */
function BioForm({ currentBio, onChanged }: BioFormProps) {
  const [text, setText] = useState(currentBio ?? "");
  const [busy, setBusy] = useState(false);
  const [serverError, setServerError] = useState<string | null>(null);
  const bio = text.trim();
  const tooLong = bio.length > BIO_MAX;

  /** Sends the trimmed bio; on failure shows the server's message and keeps the text. */
  async function save(e: FormEvent) {
    e.preventDefault();
    setBusy(true);
    setServerError(null);
    try {
      const res = await authFetch("/api/users/me/bio", {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ bio }),
      });
      const data = await res.json();
      if (!res.ok) {
        setServerError(data.message || "Something went wrong. Please try again.");
        return;
      }
      setText(data.bio ?? "");
      toast.success("Bio updated.");
      onChanged(data.bio);
    } catch (err) {
      console.error("Error saving bio:", err instanceof Error ? err.message : err);
      setServerError("Something went wrong. Please try again.");
    } finally {
      setBusy(false);
    }
  }

  return (
    <form onSubmit={save} className="space-y-4">
      <div>
        <label htmlFor="bio" className="mb-2 block text-sm font-medium text-ink">
          Bio
        </label>
        <textarea
          id="bio"
          rows={3}
          value={text}
          readOnly={busy}
          onChange={(e) => setText(e.target.value)}
          aria-invalid={tooLong}
          aria-describedby="bio-help bio-count"
          className={`block w-full resize-none rounded-lg border bg-white px-4 py-2 focus:border-transparent focus:outline-none focus:ring-2 focus:ring-brick
                      ${tooLong ? "border-red-500" : "border-line"}`}
        />
        <div className="mt-1 flex justify-between gap-3 text-xs text-ink-soft">
          <span id="bio-help">Optional. Everyone who is logged in can see it.</span>
          <span id="bio-count" className={`tabular-nums ${tooLong ? "font-semibold text-red-700" : ""}`}>{`${bio.length}/${BIO_MAX}`}</span>
        </div>
      </div>
      {serverError && (
        <ErrorNote>
          {serverError}
        </ErrorNote>
      )}
      <PrimaryButton
        disabled={busy || tooLong || bio === (currentBio ?? "")}
      >
        Save bio
      </PrimaryButton>
    </form>
  );
}

export default BioForm;
