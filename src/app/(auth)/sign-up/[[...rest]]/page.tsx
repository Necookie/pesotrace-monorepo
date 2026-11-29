import { SignUp } from "@clerk/nextjs";
import { AuthShell } from "@/components/auth/auth-shell";

export default function SignUpPage() {
  return (
    <AuthShell prompt="Already have an account?" linkHref="/login" linkLabel="Log in">
      <SignUp
        routing="path"
        path="/sign-up"
        signInUrl="/login"
        fallbackRedirectUrl="/dashboard"
        appearance={{ elements: { logoBox: { display: "none" } } }}
      />
    </AuthShell>
  );
}
