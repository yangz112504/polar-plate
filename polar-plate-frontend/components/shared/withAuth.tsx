'use client';

import { useRouter } from 'next/navigation';
import { useEffect, useState, type ComponentType } from 'react';
import { jwtDecode } from 'jwt-decode';
import { loginPathFromHere } from '@/lib/returnPath';

/**
 * Wraps a page so it only renders for a logged-in user. Reads the JWT from localStorage; a missing,
 * malformed or expired token is removed and the user is sent to /login, which brings them back here
 * afterwards. Shows a short message while the check runs.
 * @param WrappedComponent The page to protect.
 * @returns A component that renders `WrappedComponent` once the token is accepted.
 */
export default function withAuth<P extends object>(WrappedComponent: ComponentType<P>) {
  return function ProtectedRoute(props: P) {
    const router = useRouter();
    const [authorized, setAuthorized] = useState(false);

    useEffect(() => {
      // replace, not push: otherwise Back on the login page returns here, which sends you to /login again.
      const goToLogin = () => router.replace(loginPathFromHere());
      const token = localStorage.getItem('authToken');
      if (!token) {
        goToLogin();
        return;
      }

      try {
        const decoded = jwtDecode(token);
        const now = Date.now() / 1000;

        if (decoded.exp && decoded.exp < now) {
          localStorage.removeItem('authToken');
          goToLogin();
        } else {
          setAuthorized(true);
        }
      } catch (err) {
        localStorage.removeItem('authToken');
        goToLogin();
      }
    }, [router]);
    

    if (!authorized) {
      return <p className="p-4">Checking authentication...</p>;
    }

    return <WrappedComponent {...props} />;
  };
}
