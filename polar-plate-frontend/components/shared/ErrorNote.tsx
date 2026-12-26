import type { ReactNode } from "react";

/** A red box with an error message, read out by screen readers when it appears. */
function ErrorNote({ children }: { children: ReactNode }) {
  return (
    <p role="alert" className="rounded-md border border-red-200 bg-red-100 p-2 text-sm text-red-700">
      {children}
    </p>
  );
}

export default ErrorNote;
