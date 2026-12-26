import type { ReactNode } from "react";
import type { UseFormRegisterReturn } from "react-hook-form";

interface AuthFieldProps {
  label: string;
  type?: "text" | "email" | "password";
  placeholder: string;
  /** What react-hook-form's `register("name")` returns; the name is also the input's id. */
  field: UseFormRegisterReturn;
  /** The validation message; red border and text while there is one. */
  error?: string;
  /** Something small at the right end of the label's line. */
  hint?: ReactNode;
}

/** One labelled input of the login and registration forms, with its error message below. */
function AuthField({ label, type = "text", placeholder, field, error, hint }: AuthFieldProps) {
  const id = field.name;
  return (
    <div>
      <div className="mb-2 flex items-center justify-between">
        <label htmlFor={id} className="text-ink text-sm font-medium">
          {label}
        </label>
        {hint}
      </div>
      <input
        type={type}
        id={id}
        placeholder={placeholder}
        {...field}
        className={`w-full px-4 py-2 border rounded-lg bg-white focus:outline-none focus:ring-2 focus:ring-brick focus:border-transparent transition-all duration-200
                    ${error ? "border-red-500" : "border-line"}`}
        aria-invalid={error ? "true" : "false"}
        aria-describedby={error ? `${id}-error` : undefined}
      />
      {error && (
        <p id={`${id}-error`} className="text-red-700 text-xs mt-1">
          {error}
        </p>
      )}
    </div>
  );
}

export default AuthField;
