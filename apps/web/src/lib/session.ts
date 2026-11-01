// Who is signed in (set once at startup from /api/me).
export interface SessionUser {
  id: string;
  name: string;
  avatar: string | null;
}

let current: { mode: "local" | "discord"; user: SessionUser | null } = { mode: "local", user: null };

export const setSession = (s: typeof current) => {
  current = s;
};
export const getSession = () => current;

export async function signOut() {
  await fetch("/auth/logout", { method: "POST" }).catch(() => {});
  location.href = "/";
}
