import type { ButtonHTMLAttributes } from "react";

/**
 * The filled brick button that saves or confirms something. Takes everything a <button> takes, apart from its look.
 * Its type is "submit" unless you say otherwise.
 */
function PrimaryButton({ type = "submit", ...props }: Omit<ButtonHTMLAttributes<HTMLButtonElement>, "className">) {
  return (
    <button
      type={type}
      {...props}
      className="min-h-11 cursor-pointer rounded-md bg-brick px-5 font-medium text-cream transition-colors duration-300
                 hover:bg-brick-dark disabled:cursor-not-allowed disabled:opacity-60
                 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brick"
    />
  );
}

export default PrimaryButton;
