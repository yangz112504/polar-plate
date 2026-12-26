import { useRouter } from "next/navigation";

/**
 * Gives the function behind every "Log out" button.
 * @returns A function that removes the saved login and goes to /login. `replace`, so Back doesn't return to a page
 *          that needs a login.
 */
export function useLogout(): () => void {
  const router = useRouter();
  return () => {
    localStorage.removeItem("authToken");
    router.replace("/login");
  };
}
