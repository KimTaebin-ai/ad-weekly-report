import { LoginForm } from "./login-form";

export default function LoginPage() {
  return (
    <main>
      <div className="card" style={{ maxWidth: 400 }}>
        <h1 style={{ marginBottom: 12 }}>로그인</h1>
        <LoginForm />
      </div>
    </main>
  );
}
