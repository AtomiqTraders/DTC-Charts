export interface ScriptDoc {
  id: string;
  name: string;
  description: string;
  visibility: "private" | "public";
  author: string;
  mine: boolean;
  forkedFrom: string | null;
  updatedAt: number;
  source: string;
  /** Public script by the site owner (shown as "By Grimm"). */
  official?: boolean;
}

export type ScriptDraft = Pick<ScriptDoc, "name" | "description" | "source" | "visibility">;

async function call<T>(path: string, init?: RequestInit): Promise<T> {
  const r = await fetch(`/api/scripts${path}`, {
    ...init,
    headers: init?.body ? { "content-type": "application/json" } : undefined,
  });
  const body = await r.json().catch(() => ({}));
  if (!r.ok) throw new Error((body as { error?: string }).error ?? `Request failed (${r.status})`);
  return body as T;
}

export const scriptsApi = {
  mine: () => call<ScriptDoc[]>("?scope=mine"),
  library: (q = "") => call<ScriptDoc[]>(`?scope=public&q=${encodeURIComponent(q)}`),
  get: (id: string) => call<ScriptDoc>(`/${encodeURIComponent(id)}`),
  create: (d: ScriptDraft) => call<ScriptDoc>("", { method: "POST", body: JSON.stringify(d) }),
  update: (id: string, d: ScriptDraft) => call<ScriptDoc>(`/${encodeURIComponent(id)}`, { method: "PUT", body: JSON.stringify(d) }),
  remove: (id: string) => call<{ ok: true }>(`/${encodeURIComponent(id)}`, { method: "DELETE" }),
  fork: (id: string) => call<ScriptDoc>(`/${encodeURIComponent(id)}/fork`, { method: "POST", body: "{}" }),
};

export const NEW_SCRIPT = `//@version=5
indicator("My indicator", overlay=true)

length = input.int(20, "Length", minval=1)
src = input.source(close, "Source")

basis = ta.sma(src, length)
plot(basis, "Basis", color=color.orange, linewidth=2)
`;
