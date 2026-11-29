import { SignIn } from "@clerk/nextjs";
import { AuthShell } from "@/components/auth/auth-shell";

export default function LoginPage() {
  return (
    <AuthShell prompt="Don't have an account?" linkHref="/sign-up" linkLabel="Sign up">
      <SignIn
        routing="path"
        path="/login"
        signUpUrl="/sign-up"
        fallbackRedirectUrl="/dashboard"
        appearance={{ elements: { logoBox: { display: "none" } } }}
      />
    </AuthShell>
  );
}
