"use client";

import { useActionState } from "react";
import { login } from "../actions/auth";

export function LoginForm() {
  const [state, action, pending] = useActionState(login, undefined);
  return (
    <form action={action} className="stack">
      <label>
        이메일
        <input type="email" name="email" autoComplete="username" required />
      </label>
      <label>
        비밀번호
        <input type="password" name="password" autoComplete="current-password" required />
      </label>
      {state?.error && <p className="error">{state.error}</p>}
      <button type="submit" disabled={pending}>
        로그인
      </button>
    </form>
  );
}
