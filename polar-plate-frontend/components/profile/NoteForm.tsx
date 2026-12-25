import { useEffect, useId, useRef, useState, type FormEvent } from "react";
import { authFetch } from "@/lib/authFetch";

/** Longest note, counted after trimming. The server and the database enforce the same limit. */
const NOTE_MAX = 500;

interface NoteFormProps {
  /** The rated meal the note belongs to. */
  mealId: string;
  /** The saved note, or null for none; Save stays off until the text differs from it. */
  currentNote: string | null;
  /** Called with what the server stored (null = removed). */
  onSaved: (note: string | null) => void;
  /** Called when the user presses Cancel. */
  onCancel: () => void;
}

/**
 * The box to write, change or remove the private note on one rating, shown in place on its History card.
 * Text over the limit is kept (so it can be shortened) but can't be saved, and a failed save keeps the text.
 * Side effects: takes keyboard focus when it appears; PUT /api/ratings/:mealId/note when saved.
 */
function NoteForm({ mealId, currentNote, onSaved, onCancel }: NoteFormProps) {
  const [text, setText] = useState(currentNote ?? "");
  const [busy, setBusy] = useState(false);
  const [serverError, setServerError] = useState<string | null>(null);
  const boxRef = useRef<HTMLTextAreaElement>(null);
  const id = useId(); // several cards can have their box open at once, so the ids must differ
  const frontEndUrl = process.env.NEXT_PUBLIC_FRONTEND_URL;
  const note = text.trim();
  const tooLong = note.length > NOTE_MAX;

  useEffect(() => {
    const box = boxRef.current;
    box?.focus();
    box?.setSelectionRange(box.value.length, box.value.length); // continue at the end of the saved note
  }, []);

  /** Sends the trimmed note; on failure shows the server's message and keeps the text. */
  async function save(e: FormEvent) {
    e.preventDefault();
    setBusy(true);
    setServerError(null);
    try {
      const res = await authFetch(`${frontEndUrl}/api/ratings/${mealId}/note`, {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ note }),
      });
      const data = await res.json();
      if (!res.ok) {
        setServerError(data.message || "Something went wrong. Please try again.");
        return;
      }
      onSaved(data.note);
    } catch (err) {
      console.error("Error saving note:", err instanceof Error ? err.message : err);
      setServerError("Something went wrong. Please try again.");
    } finally {
      setBusy(false);
    }
  }

  return (
    <form onSubmit={save} className="mt-4 space-y-3">
      <div>
        <label htmlFor={id} className="mb-2 block text-sm font-medium text-ink">
          Private note
        </label>
        <textarea
          ref={boxRef}
          id={id}
          rows={3}
          value={text}
          readOnly={busy}
          onChange={(e) => setText(e.target.value)}
          aria-invalid={tooLong}
          aria-describedby={`${id}-help ${id}-count`}
          className={`block w-full resize-none rounded-lg border bg-white px-4 py-2 focus:border-transparent focus:outline-none focus:ring-2 focus:ring-brick
                      ${tooLong ? "border-red-500" : "border-line"}`}
        />
        <div className="mt-1 flex justify-between gap-3 text-xs text-ink-soft">
          <span id={`${id}-help`}>Only you can see this</span>
          <span id={`${id}-count`} className={`tabular-nums ${tooLong ? "font-semibold text-red-700" : ""}`}>{`${note.length}/${NOTE_MAX}`}</span>
        </div>
      </div>
      {serverError && (
        <p role="alert" className="rounded-md border border-red-200 bg-red-100 p-2 text-sm text-red-700">
          {serverError}
        </p>
      )}
      <div className="flex flex-wrap gap-3">
        <button
          type="submit"
          disabled={busy || tooLong || note === (currentNote ?? "")}
          className="min-h-11 cursor-pointer rounded-md bg-brick px-5 font-medium text-cream transition-colors duration-300
                     hover:bg-brick-dark disabled:cursor-not-allowed disabled:opacity-60
                     focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brick"
        >
          Save note
        </button>
        <button
          type="button"
          onClick={onCancel}
          disabled={busy}
          className="min-h-11 cursor-pointer rounded-md border border-brick px-5 font-medium text-brick transition-colors
                     hover:bg-brick/10 disabled:cursor-not-allowed disabled:opacity-60
                     focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brick"
        >
          Cancel
        </button>
      </div>
    </form>
  );
}

export default NoteForm;
