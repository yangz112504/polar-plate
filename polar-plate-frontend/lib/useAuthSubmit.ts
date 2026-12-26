import { useRouter } from "next/navigation";
import { useState } from "react";
import { API_URL } from "@/lib/apiUrl";
import { useReturnPath } from "@/lib/useReturnPath";

/**
 * Sends the login or registration form. Both answer with a login token, which is saved; then the user goes to the
 * page they came from (`?next=`), else the dashboard.
 * @param path API path to POST to.
 * @param fallback Messages for when the server sends none.
 * @returns `submit` (takes the request body), `loading`, the `success` and `error` messages ("" when there is none),
 *          and `returnPath`, for the link to the other form.
 */
export function useAuthSubmit(path: string, fallback: { success: string; error: string }) {
  const router = useRouter();
  const returnPath = useReturnPath();
  const [loading, setLoading] = useState(false);
  const [success, setSuccess] = useState("");
  // Server and network errors are not tied to one field, so they live outside react-hook-form.
  const [error, setError] = useState("");

  const submit = async (body: object) => {
    setLoading(true);
    setSuccess("");
    setError("");
    try {
      // Plain fetch: there is no login to send yet.
      const res = await fetch(`${API_URL}${path}`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(body),
      });
      const data: { message?: string; token?: string } = await res.json();
      if (!res.ok) {
        setError(data.message || fallback.error);
        return;
      }
      setSuccess(data.message || fallback.success);
      localStorage.setItem("authToken", data.token ?? "");
      router.replace(returnPath ?? "/dashboard"); // replace: Back shouldn't show the form again
    } catch (err) {
      console.error(`Error sending ${path}:`, err);
      setError("Network error or server unavailable. Please try again later.");
    } finally {
      setLoading(false);
    }
  };

  return { submit, loading, success, error, returnPath };
}
