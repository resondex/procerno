"use client";

import { useState } from "react";

export default function DevLogin() {
  const [password, setPassword] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true);
    setError(null);
    const res = await fetch("/api/dev-login", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ password }),
    });
    if (res.ok) {
      window.location.href = "/app";
      return;
    }
    setBusy(false);
    setError(res.status === 401 ? "Wrong password" : "The dev password is not set up here");
  }

  return (
    <main className="mx-auto max-w-sm px-4 py-16">
      <h1 className="text-xl font-semibold">Dev site</h1>
      <p className="mt-1 text-sm opacity-70">Enter the dev password.</p>
      <form onSubmit={submit} className="mt-6 space-y-3">
        <input
          type="password"
          autoFocus
          value={password}
          onChange={(e) => setPassword(e.target.value)}
          className="w-full rounded-md border px-3 py-2"
          aria-label="Dev password"
        />
        {error && <p className="text-sm text-red-600">{error}</p>}
        <button type="submit" disabled={busy || !password} className="rounded-md border px-4 py-2 font-medium">
          {busy ? "Checking" : "Open the dev site"}
        </button>
      </form>
    </main>
  );
}
