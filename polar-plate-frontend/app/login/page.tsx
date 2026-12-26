'use client';

import Link from 'next/link';
import { useForm } from 'react-hook-form';
import { zodResolver } from '@hookform/resolvers/zod';
import * as z from 'zod';
import AuthField from '@/components/auth/AuthField';
import AuthPage from '@/components/auth/AuthPage';
import { withNext } from '@/lib/returnPath';
import { useAuthSubmit } from '@/lib/useAuthSubmit';

const loginSchema = z.object({
  identifier: z.string().min(1, 'Username or Email is required.'),
  password: z.string().min(1, 'Password is required.'),
});

type LoginForm = z.infer<typeof loginSchema>;

/** Login form. Accepts a username or an email; what happens after sending is in `useAuthSubmit`. */
function LoginPage() {
  const { submit, returnPath, ...status } = useAuthSubmit('/api/sessions', {
    success: 'Login successful!',
    error: 'Login failed. Invalid credentials.',
  });
  const { register, handleSubmit, formState: { errors } } = useForm<LoginForm>({
    resolver: zodResolver(loginSchema),
  });

  /** Sends the name as an email if it looks like one, otherwise as a username. */
  const onSubmit = ({ identifier, password }: LoginForm) =>
    submit(/\S+@\S+\.\S+/.test(identifier) ? { email: identifier, password } : { username: identifier, password });

  return (
    <AuthPage
      title="Welcome Back!"
      subtitle="Login to continue rating meals."
      submitLabel="Login"
      onSubmit={handleSubmit(onSubmit)}
      {...status}
      footer={
        <>
          Don&apos;t have an account?{' '}
          <Link href={withNext("/register", returnPath)} className="text-brick underline-offset-2 hover:underline font-medium">
            Register here
          </Link>
        </>
      }
    >
      <AuthField label="Username or Email:" placeholder="Username or Email" field={register('identifier')} error={errors.identifier?.message} />
      <AuthField label="Password:" type="password" placeholder="Your password" field={register('password')} error={errors.password?.message} />
    </AuthPage>
  );
}

export default LoginPage;
