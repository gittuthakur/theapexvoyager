"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import { Button, ButtonLink } from "@/components/ui/Button";
import { RefreshCw, MessageCircle, Bot, UserRound, ShieldCheck } from "lucide-react";

interface Message {
  id: string;
  direction: string;
  source: string;
  type: string;
  text?: string;
  at: string;
}
interface Conversation {
  id: string;
  waId: string;
  profileName?: string;
  leadId?: string;
  state: "AI_ACTIVE" | "HUMAN" | "CLOSED" | string;
  followUpConsent: string;
  salesStage?: string;
  selectedPackageName?: string;
  lastInboundAt?: string;
  lastOutboundAt?: string;
  serviceWindowExpiresAt?: string;
  nextFollowUpAt?: string;
  followUpStep: number;
  messages: Message[];
}

async function api<T>(url: string, init?: RequestInit): Promise<T> {
  const response = await fetch(url, { cache: "no-store", ...init });
  if (response.status === 401) {
    window.location.href = "/internal/login";
    throw new Error("Your session has expired. Please sign in again.");
  }
  const body = await response.json();
  if (!response.ok) throw new Error(typeof body.error === "string" ? body.error : "Request failed");
  return body as T;
}

function dateTime(value?: string): string {
  if (!value) return "—";
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? "—" : date.toLocaleString("en-IN", { dateStyle: "medium", timeStyle: "short" });
}
function stateLabel(state: string): string {
  return state === "AI_ACTIVE" ? "AI active" : state === "HUMAN" ? "Human takeover" : "Closed";
}
function sourceLabel(source: string): string {
  if (source === "AI") return "AI assistant";
  if (source === "AI_TEMPLATE") return "Approved follow-up template";
  if (source === "BUSINESS_APP") return "Business App";
  return "Customer";
}

function salesStageLabel(stage?: string): string {
  if (stage === "OWNER_PRICING_PENDING") return "Owner pricing pending";
  if (stage === "PACKAGES_RECOMMENDED") return "Packages recommended";
  return "Collecting requirements";
}

export default function WhatsAppInbox({ adminEmail }: { adminEmail: string }) {
  const [rows, setRows] = useState<Conversation[]>([]);
  const [selectedId, setSelectedId] = useState("");
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");

  const selected = useMemo(() => rows.find(row => row.id === selectedId) ?? rows[0] ?? null, [rows, selectedId]);

  const load = useCallback(async () => {
    setLoading(true);
    setError("");
    try {
      const data = await api<{ conversations: Conversation[] }>("/api/internal/whatsapp/conversations");
      setRows(data.conversations);
      setSelectedId(current => data.conversations.some(row => row.id === current) ? current : data.conversations[0]?.id ?? "");
    } catch (e) {
      setError(e instanceof Error ? e.message : "Could not load WhatsApp conversations");
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => { void load(); }, [load]);

  async function act(action: "resume_ai" | "handoff" | "close") {
    if (!selected) return;
    setBusy(true);
    setError("");
    setNotice("");
    try {
      await api("/api/internal/whatsapp/conversations/" + selected.id, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action })
      });
      setNotice(action === "resume_ai" ? "AI replies resumed. The next customer message will start the assistant." : action === "handoff" ? "AI replies paused. Your team owns this conversation." : "Conversation closed. Follow-ups are cancelled.");
      await load();
    } catch (e) {
      setError(e instanceof Error ? e.message : "Action failed");
    } finally {
      setBusy(false);
    }
  }

  const orderedMessages = selected ? [...selected.messages].reverse() : [];

  return (
    <main className="mx-auto w-full min-w-0 max-w-7xl space-y-6 px-4 py-6 text-slate-900 sm:px-6">
      <header className="flex flex-wrap items-start justify-between gap-4">
        <div className="min-w-0">
          <p className="text-xs font-semibold uppercase tracking-wide text-apex-500">The Apex Voyager India · Internal CRM</p>
          <h1 className="mt-1 text-2xl font-bold sm:text-3xl">WhatsApp Inbox</h1>
          <p className="mt-2 max-w-2xl text-sm text-slate-600">AI and human conversation handoff, follow-up consent and message history.</p>
          <p className="mt-1 break-all text-xs text-slate-500">Signed in as {adminEmail}</p>
        </div>
        <div className="flex flex-wrap gap-2">
          <ButtonLink variant="secondary" size="sm" href="/internal/leads">Leads</ButtonLink>
          <ButtonLink variant="secondary" size="sm" href="/internal/agents">AI Agents</ButtonLink>
          <Button variant="secondary" size="sm" disabled={loading || busy} onClick={() => void load()}><RefreshCw size={15} />Refresh</Button>
        </div>
      </header>

      <section className="rounded-xl border border-slate-200 bg-slate-50 p-4 text-sm text-slate-700">
        <div className="flex items-start gap-2"><ShieldCheck size={18} className="mt-0.5 shrink-0 text-slate-600" /><p><strong>Human safety:</strong> when you or your staff send a message from the WhatsApp Business App, the coexistence echo pauses AI for that customer. You can resume AI here. No customer follow-up is sent unless the customer explicitly replied YES to the consent prompt.</p></div>
      </section>

      {error ? <p role="alert" className="rounded-lg bg-rose-50 p-3 text-sm text-rose-800">{error}</p> : null}
      {notice ? <p role="status" className="rounded-lg bg-slate-100 p-3 text-sm text-slate-700">{notice}</p> : null}

      <div className="grid min-h-[65vh] gap-4 lg:grid-cols-[340px_minmax(0,1fr)]">
        <aside className="overflow-hidden rounded-2xl border border-slate-200 bg-white">
          <div className="border-b border-slate-200 p-4">
            <h2 className="font-semibold">Conversations <span className="text-sm font-normal text-slate-500">({rows.length})</span></h2>
            <p className="mt-1 text-xs text-slate-500">Latest activity first · last 100</p>
          </div>
          {loading && rows.length === 0 ? <p className="p-4 text-sm text-slate-500">Loading conversations…</p> : rows.length === 0 ? <p className="p-4 text-sm text-slate-500">No WhatsApp messages received yet.</p> : (
            <ul className="max-h-[65vh] divide-y divide-slate-100 overflow-y-auto">
              {rows.map(row => (
                <li key={row.id}>
                  <button type="button" onClick={() => setSelectedId(row.id)} className={"w-full min-w-0 p-4 text-left transition hover:bg-slate-50 " + (selected?.id === row.id ? "bg-slate-100" : "")}>
                    <span className="flex items-start justify-between gap-2">
                      <span className="min-w-0 truncate font-semibold">{row.profileName || row.waId}</span>
                      <span className="shrink-0 rounded-full bg-slate-100 px-2 py-0.5 text-[10px] text-slate-600">{stateLabel(row.state)}</span>
                    </span>
                    <span className="mt-1 block truncate text-xs text-slate-500">{row.waId}</span>
                    <span className="mt-2 block text-xs text-slate-500">{dateTime(row.lastInboundAt || row.lastOutboundAt)}</span>
                    <span className="mt-1 block text-[11px] text-slate-500">{salesStageLabel(row.salesStage)}</span>
                    {row.selectedPackageName ? <span className="mt-1 block truncate text-[11px] font-medium text-slate-700">{row.selectedPackageName}</span> : null}
                    <span className="mt-1 block text-[11px] text-slate-500">Follow-up: {row.followUpConsent}</span>
                  </button>
                </li>
              ))}
            </ul>
          )}
        </aside>

        <section className="flex min-w-0 flex-col overflow-hidden rounded-2xl border border-slate-200 bg-white">
          {selected ? <>
            <header className="flex flex-wrap items-start justify-between gap-3 border-b border-slate-200 p-4">
              <div className="min-w-0">
                <h2 className="break-words text-lg font-semibold">{selected.profileName || selected.waId}</h2>
                <p className="text-sm text-slate-500">{selected.waId}{selected.leadId ? <span> · Lead {selected.leadId}</span> : null}</p>
                <p className="mt-1 text-xs text-slate-500">State: {stateLabel(selected.state)} · Sales: {salesStageLabel(selected.salesStage)} · Consent: {selected.followUpConsent}</p>
              {selected.selectedPackageName ? <p className="mt-1 text-sm font-semibold text-apex-700">Selected package: {selected.selectedPackageName} · Final pricing pending from Owner</p> : null}
              </div>
              <div className="flex flex-wrap gap-2">
                {selected.state !== "CLOSED" && selected.state !== "AI_ACTIVE" ? <Button size="sm" disabled={busy} onClick={() => void act("resume_ai")}><Bot size={14} />Resume AI</Button> : null}
                {selected.state === "AI_ACTIVE" ? <Button size="sm" variant="secondary" disabled={busy} onClick={() => void act("handoff")}><UserRound size={14} />Pause AI</Button> : null}
                {selected.state !== "CLOSED" ? <Button size="sm" variant="secondary" disabled={busy} onClick={() => void act("close")}>Close</Button> : null}
              </div>
            </header>

            <div className="grid gap-3 border-b border-slate-100 bg-slate-50 p-4 text-xs text-slate-600 sm:grid-cols-2">
              <p>24-hour service window expires: <strong className="block font-medium text-slate-800">{dateTime(selected.serviceWindowExpiresAt)}</strong></p>
              <p>Next opted-in reminder: <strong className="block font-medium text-slate-800">{dateTime(selected.nextFollowUpAt)}</strong></p>
            </div>

            <div className="flex-1 space-y-3 overflow-y-auto bg-slate-50/50 p-4">
              {orderedMessages.length ? orderedMessages.map(message => (
                <article key={message.id} className={"flex " + (message.direction === "OUTBOUND" ? "justify-end" : "justify-start")}>
                  <div className={"max-w-[92%] rounded-2xl border p-3 sm:max-w-[80%] " + (message.direction === "OUTBOUND" ? "border-apex-100 bg-apex-50" : "border-slate-200 bg-white")}>
                    <div className="mb-1 flex items-center gap-2 text-[10px] text-slate-500">
                      <span>{message.direction === "OUTBOUND" ? <MessageCircle size={12} /> : <UserRound size={12} />}</span>
                      <span>{sourceLabel(message.source)}</span>
                      <span>· {dateTime(message.at)}</span>
                    </div>
                    <p className="whitespace-pre-wrap break-words text-sm text-slate-800">{message.text || "[ " + message.type + " message ]"}</p>
                  </div>
                </article>
              )) : <p className="py-10 text-center text-sm text-slate-500">No retained text messages in the last 90 days.</p>}
            </div>
          </> : <div className="flex flex-1 flex-col items-center justify-center p-8 text-center text-slate-500"><MessageCircle size={28} /><p className="mt-3 text-sm">{loading ? "Loading…" : "Select a conversation to review its history."}</p></div>}
        </section>
      </div>
    </main>
  );
}
