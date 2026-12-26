'use client';

import Link from 'next/link';
import { useForm } from 'react-hook-form';
import { zodResolver } from '@hookform/resolvers/zod';
import * as z from 'zod';
import InfoOutlineIcon from '@mui/icons-material/InfoOutline';
import { Tooltip } from '@mui/material';
import AuthField from '@/components/auth/AuthField';
import AuthPage from '@/components/auth/AuthPage';
import { passwordSchema, usernameSchema } from '@/lib/credentialRules';
import { withNext } from '@/lib/returnPath';
import { useAuthSubmit } from '@/lib/useAuthSubmit';

const registerSchema = z.object({
  username: usernameSchema,
  email: z.string()
    .email('Invalid email format.'),
  password: passwordSchema,
  confirmPassword: z.string(),
}).refine((data) => data.password === data.confirmPassword, {
  message: 'Passwords do not match.',
  path: ['confirmPassword'],
});

type RegisterForm = z.infer<typeof registerSchema>;

/** Registration form. On success the user is logged in directly (see `useAuthSubmit`). */
function RegisterPage() {
  const { submit, returnPath, ...status } = useAuthSubmit('/api/users', {
    success: 'Registration successful!',
    error: 'Registration failed.',
  });
  const { register, handleSubmit, formState: { errors } } = useForm<RegisterForm>({
    resolver: zodResolver(registerSchema),
  });

  /** The confirmation is only checked here, never sent. */
  const onSubmit = ({ username, email, password }: RegisterForm) => submit({ username, email, password });

  return (
    <AuthPage
      title="Join The Polar Plate"
      subtitle="Create your account to start rating meals!"
      submitLabel="Register"
      onSubmit={handleSubmit(onSubmit)}
      {...status}
      footer={
        <>
          Already have an account?{' '}
          <Link href={withNext("/login", returnPath)} className="text-brick underline-offset-2 hover:underline font-medium">
            Login here
          </Link>
        </>
      }
    >
      <AuthField label="Username:" placeholder="e.g., foodie_bear (3-20 char)" field={register('username')} error={errors.username?.message} />
      <AuthField label="Email:" type="email" placeholder="example@domain.com" field={register('email')} error={errors.email?.message} />
      <AuthField
        label="Password:"
        type="password"
        placeholder="Minimum 8 characters"
        field={register('password')}
        error={errors.password?.message}
        hint={
          <Tooltip title="Password is securely hashed with bcrypt" placement="left">
            <InfoOutlineIcon fontSize="small" className="text-ink-soft cursor-pointer" />
          </Tooltip>
        }
      />
      <AuthField label="Confirm Password:" type="password" placeholder="Re-enter your password" field={register('confirmPassword')} error={errors.confirmPassword?.message} />
    </AuthPage>
  );
}

export default RegisterPage;
