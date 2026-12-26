import Link from "next/link";
import type { FormEventHandler, ReactNode } from "react";

interface AuthPageProps {
  title: string;
  subtitle: string;
  /** Messages above the form; "" shows nothing. */
  error: string;
  success: string;
  onSubmit: FormEventHandler;
  /** The form's fields. */
  children: ReactNode;
  submitLabel: string;
  /** While true, the button is disabled and shows a spinner. */
  loading: boolean;
  /** The line below the form that leads to the other page. */
  footer: ReactNode;
}

/** The frame shared by the login and registration pages: "Back to Home", and a card with the messages, form and button. */
function AuthPage({ title, subtitle, error, success, onSubmit, children, submitLabel, loading, footer }: AuthPageProps) {
  return (
    <main className="relative flex min-h-dvh items-center justify-center bg-cream p-4 pt-20 md:p-8 text-ink">
      <Link href="/" className="absolute left-4 top-4 z-50 inline-flex items-center rounded-md border border-line bg-cream-light px-4 py-2 font-medium text-brick transition-colors hover:bg-brick/10 focus-visible:outline-2 focus-visible:outline-brick">
        <svg xmlns="http://www.w3.org/2000/svg" className="h-4 w-4 mr-1" fill="none" viewBox="0 0 24 24" stroke="currentColor">
          <path strokeLinecap="round" strokeLinejoin="round" strokeWidth="2" d="M10 19l-7-7m0 0l7-7m-7 7h18" />
        </svg>
        Back to Home
      </Link>

      <div className="w-full max-w-md rounded-lg border border-line bg-cream-light p-6 md:p-10">
        <h1 className="mb-3 text-center text-4xl font-semibold text-brick">{title}</h1>
        <p className="text-ink-soft text-center mb-6">{subtitle}</p>

        {error && (
          <p role="alert" className="text-red-700 text-sm text-center mb-4 p-2 bg-red-100 border border-red-200 rounded-md">
            {error}
          </p>
        )}
        {success && (
          <p role="status" className="text-green-800 text-sm text-center mb-4 p-2 bg-green-100 border border-green-200 rounded-md">
            {success}
          </p>
        )}

        <form onSubmit={onSubmit} className="space-y-5">
          {children}
          <button
            type="submit"
            className="w-full bg-brick text-cream py-3 px-4 rounded-md font-medium
                       hover:bg-brick-dark disabled:opacity-60 transition-colors duration-300 ease-in-out
                       flex items-center justify-center cursor-pointer"
            disabled={loading}
          >
            {loading ? (
              <svg aria-label="Loading" className="animate-spin h-5 w-5 text-white" xmlns="http://www.w3.org/2000/svg" fill="none" viewBox="0 0 24 24">
                <circle className="opacity-25" cx="12" cy="12" r="10" stroke="currentColor" strokeWidth="4"></circle>
                <path className="opacity-75" fill="currentColor" d="M4 12a8 8 0 018-8V0C5.373 0 0 5.373 0 12h4zm2 5.291A7.962 7.962 0 014 12H0c0 3.042 1.135 5.824 3 7.938l3-2.647z"></path>
              </svg>
            ) : (
              submitLabel
            )}
          </button>
        </form>

        <p className="text-center text-sm text-ink-soft mt-6">{footer}</p>
      </div>
    </main>
  );
}

export default AuthPage;
