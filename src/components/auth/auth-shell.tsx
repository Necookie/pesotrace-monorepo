import Link from "next/link";
import { AuthBackgroundVideo } from "@/components/auth/auth-background-video";
import { Logo } from "@/components/brand/logo";

const VALUE_PROPS = [
  "Upload screenshots, get structured data",
  "Multi-branch reporting in one place",
  "Fee tier tracking built-in",
];

interface AuthShellProps {
  children: React.ReactNode;
  prompt: string;
  linkHref: string;
  linkLabel: string;
}

/** Two-column frame shared by the login and sign-up pages. */
export function AuthShell({ children, prompt, linkHref, linkLabel }: AuthShellProps) {
  return (
    <div className="flex min-h-screen">
      <div className="relative isolate hidden overflow-hidden lg:flex lg:w-1/2 flex-col items-start justify-center bg-canvas bg-[url('/auth-background-poster.webp')] bg-cover bg-center px-16">
        <AuthBackgroundVideo />
        <Logo />
        <ul className="mt-8 space-y-4">
          {VALUE_PROPS.map((prop) => (
            <li
              key={prop}
              className="group flex w-fit items-center gap-3 text-body transition-[color,translate] duration-200 ease-out hover:text-ink motion-safe:hover:translate-x-1"
            >
              <span className="size-1.5 rounded-full bg-primary ring-0 ring-primary/15 transition-[box-shadow,scale] duration-200 ease-out group-hover:ring-4 motion-safe:group-hover:scale-125" />
              {prop}
            </li>
          ))}
        </ul>
      </div>
      <div className="flex flex-1 items-center justify-center bg-canvas px-6">
        <div className="auth-form w-full max-w-sm flex flex-col items-center">
          <div className="mb-4 text-center lg:hidden">
            <Logo className="justify-center" />
          </div>
          {children}
          <p className="mt-6 text-sm text-body">
            {prompt}{" "}
            <Link
              href={linkHref}
              className="font-medium text-primary underline decoration-transparent underline-offset-4 transition-colors duration-200 hover:text-primary-active hover:decoration-current"
            >
              {linkLabel}
            </Link>
          </p>
        </div>
      </div>
    </div>
  );
}
