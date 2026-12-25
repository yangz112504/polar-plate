"use client";

import { useEffect, useId, useLayoutEffect, useRef, useState, type KeyboardEvent, type RefObject } from "react";
import { authFetch } from "@/lib/authFetch";
import { avatarColors, avatarLetter } from "@/lib/avatar";
import { findActiveMention, insertMention, type ActiveMention } from "@/lib/mentions";

/** How long typing must pause before a search is sent. */
const DEBOUNCE_MS = 200;

/** Most names suggested at once from a given list; the server's search has the same limit. */
const MAX_SUGGESTIONS = 5;

type Person = { id: string; username: string };

interface MentionTextareaProps {
  value: string;
  onChange: (value: string) => void;
  /** Lets the parent focus the box. */
  inputRef: RefObject<HTMLTextAreaElement | null>;
  label: string;
  placeholder: string;
  /** Stops typing (but keeps focus) while the text is being saved. */
  readOnly: boolean;
  /** Id of the element describing the box (the character counter). */
  describedBy: string;
  /**
   * The only people to suggest, when not everybody can be tagged. Without it the whole campus is searched. Must
   * keep its identity between renders (state or useMemo), because a new list resets the selection.
   */
  people?: Person[];
}

/**
 * A textarea that suggests usernames while an @tag is being typed. Follows the ARIA "list autocomplete"
 * pattern: focus always stays in the textarea, and `aria-activedescendant` tells screen readers which
 * suggestion is selected. Arrows move, Enter or Tab inserts, Escape closes only the list.
 *
 * Searches are *debounced* (sent after a short pause, not per letter), and an answer that arrives after
 * the text has changed is ignored. A failed search simply shows no list: tagging still works by typing the
 * full name.
 * Side effects: GET /api/users/search while a tag is being typed, unless `people` is given.
 */
function MentionTextarea({ value, onChange, inputRef, label, placeholder, readOnly, describedBy, people: candidates }: MentionTextareaProps) {
  const [mention, setMention] = useState<ActiveMention | null>(null);
  const [people, setPeople] = useState<Person[]>([]);
  const [index, setIndex] = useState(0);
  const listId = useId();
  // Where the caret must go once React has put an inserted name into the textarea.
  const caretAfterInsert = useRef<number | null>(null);
  const frontEndUrl = process.env.NEXT_PUBLIC_FRONTEND_URL;
  const query = mention?.query;

  useEffect(() => {
    if (query === undefined) {
      setPeople([]);
      return;
    }
    if (candidates) {
      setPeople(candidates); // `shown` below picks the ones that fit
      setIndex(0);
      return;
    }
    // Set when the query changes or the component goes away, so a late answer is dropped.
    let cancelled = false;
    const timer = setTimeout(async () => {
      let found: Person[] = [];
      try {
        const res = await authFetch(`${frontEndUrl}/api/users/search?q=${encodeURIComponent(query)}`);
        if (!res.ok) throw new Error(`HTTP ${res.status}`);
        found = (await res.json()).users;
      } catch (err) {
        console.error("Error searching users:", err instanceof Error ? err.message : err);
      }
      if (cancelled) return;
      setPeople(found);
      setIndex(0);
    }, DEBOUNCE_MS);
    return () => {
      cancelled = true;
      clearTimeout(timer);
    };
  }, [query, candidates, frontEndUrl]);

  // React moves the caret to the end when it sets a new value, so put it back behind the inserted name.
  // A layout effect runs before the browser paints, so the caret never visibly jumps.
  useLayoutEffect(() => {
    if (caretAfterInsert.current === null) return;
    inputRef.current?.setSelectionRange(caretAfterInsert.current, caretAfterInsert.current);
    caretAfterInsert.current = null;
  }, [value, inputRef]);

  // While the next answer is on its way, keep only the old suggestions that still fit what was typed.
  const shown =
    query === undefined ? [] : people.filter((p) => p.username.toLowerCase().startsWith(query.toLowerCase())).slice(0, MAX_SUGGESTIONS);
  const open = shown.length > 0;
  const optionId = (i: number) => `${listId}-${i}`;

  /** Puts the picked name into the draft and closes the list. */
  function pick(person: Person) {
    const caret = inputRef.current?.selectionStart ?? value.length;
    const next = insertMention(value, caret, person.username);
    if (next.text === value) {
      // The name was already fully typed: no new value means no render to wait for, so move the caret now.
      inputRef.current?.setSelectionRange(next.caret, next.caret);
    } else {
      caretAfterInsert.current = next.caret;
      onChange(next.text);
    }
    setMention(null);
  }

  /** Handles the list's keys while it is open; every other key keeps its normal meaning. */
  function onKeyDown(e: KeyboardEvent<HTMLTextAreaElement>) {
    // isComposing: Enter is confirming a character in an input method (e.g. Chinese), not picking a name.
    if (!open || e.nativeEvent.isComposing) return;
    if (e.key === "ArrowDown") setIndex((i) => (i + 1) % shown.length);
    else if (e.key === "ArrowUp") setIndex((i) => (i - 1 + shown.length) % shown.length);
    else if (e.key === "Enter" || e.key === "Tab") pick(shown[index]);
    else if (e.key === "Escape") setMention(null);
    else return;
    // Also stops the browser from closing the comments sheet on Escape.
    e.preventDefault();
  }

  return (
    <div className="relative">
      {open && (
        // Above the box, because the box sits at the bottom of the sheet.
        <ul
          id={listId}
          role="listbox"
          aria-label="People to tag"
          className="absolute inset-x-0 bottom-full z-10 mb-2 overflow-hidden rounded-xl border border-line bg-white py-1 shadow-[0_4px_14px_rgba(35,31,32,0.2)]"
        >
          {shown.map((person, i) => {
            const colors = avatarColors(person.id);
            return (
              <li
                key={person.id}
                id={optionId(i)}
                role="option"
                aria-selected={i === index}
                // Keeps focus in the textarea; otherwise its blur would close the list before the click lands.
                onMouseDown={(e) => e.preventDefault()}
                onClick={() => pick(person)}
                className={`flex min-h-11 cursor-pointer items-center gap-2.5 px-3 text-[15px] font-medium text-ink ${i === index ? "bg-panel" : "hover:bg-panel"}`}
              >
                <span
                  aria-hidden="true"
                  style={{ backgroundColor: colors.bg, color: colors.fg }}
                  className="flex h-7 w-7 flex-none items-center justify-center rounded-full font-heading text-sm font-semibold"
                >
                  {avatarLetter(person.username)}
                </span>
                <span className="min-w-0 truncate">{person.username}</span>
              </li>
            );
          })}
        </ul>
      )}
      <textarea
        ref={inputRef}
        aria-label={label}
        aria-describedby={describedBy}
        aria-autocomplete="list"
        aria-controls={open ? listId : undefined}
        aria-activedescendant={open ? optionId(index) : undefined}
        placeholder={placeholder}
        value={value}
        readOnly={readOnly}
        onChange={(e) => {
          setMention(findActiveMention(e.target.value, e.target.selectionStart));
          setIndex(0);
          onChange(e.target.value);
        }}
        // The caret can leave the tag without a change (arrow keys, a click). This only ever closes the list, so
        // it can't bring back one the user dismissed with Escape.
        onSelect={(e) => {
          if (mention && !findActiveMention(value, e.currentTarget.selectionStart)) setMention(null);
        }}
        onBlur={() => setMention(null)}
        onKeyDown={onKeyDown}
        rows={2}
        className="block w-full resize-none bg-transparent text-base leading-snug text-ink placeholder:text-ink-soft focus:outline-none"
      />
    </div>
  );
}

export default MentionTextarea;
