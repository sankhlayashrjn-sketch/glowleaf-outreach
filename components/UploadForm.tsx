"use client";
import Link from "next/link";
import { useRef, useState } from "react";
import { Icon } from "./icons";

type Result = { ok: true; campaignId: number; invites: unknown[] } | { ok: false; errors: string[] };

/** One error may span lines; the first line is its headline (e.g. "This campaign date has already passed."). */
function ErrorItem({ text }: { text: string }) {
  const [head, ...rest] = text.split("\n");
  return <li>{rest.length ? <><strong>{head}</strong><br />{rest.join(" ")}</> : text}</li>;
}

export function UploadForm() {
  const input = useRef<HTMLInputElement>(null);
  const [file, setFile] = useState<File | null>(null);
  const [date, setDate] = useState("");
  const [over, setOver] = useState(false);
  const [busy, setBusy] = useState(false);
  const [result, setResult] = useState<Result | null>(null);

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true); setResult(null);
    const fd = new FormData();
    if (file) fd.append("file", file);
    if (date) fd.append("campaignDate", date);
    try {
      const r = await fetch("/api/upload", { method: "POST", body: fd });
      setResult(await r.json());
    } catch {
      setResult({ ok: false, errors: ["Could not reach the app. Please try again."] });
    }
    setBusy(false);
  }

  return (
    <form onSubmit={submit} className="card shine" aria-describedby="upload-help">
      <h2>Upload the creator roster</h2>
      <p className="sub" id="upload-help">One Excel file with a <b>Creators</b> sheet and an <b>Invitations</b> sheet. Nothing is sent if anything in it is wrong.</p>

      <div
        className={`drop${over ? " over" : ""}`} role="button" tabIndex={0}
        onClick={() => input.current?.click()}
        onKeyDown={(e) => (e.key === "Enter" || e.key === " ") && input.current?.click()}
        onDragOver={(e) => { e.preventDefault(); setOver(true); }}
        onDragLeave={() => setOver(false)}
        onDrop={(e) => { e.preventDefault(); setOver(false); setFile(e.dataTransfer.files[0] ?? null); setResult(null); }}
      >
        <Icon name="file" size={28} />
        <strong>{file ? <span className="file">{file.name}</span> : "Drop the .xlsx file here"}</strong>
        <span>{file ? "Click to choose a different file" : "or click to choose it"}</span>
        <input ref={input} type="file" accept=".xlsx" hidden
          onChange={(e) => { setFile(e.target.files?.[0] ?? null); setResult(null); }} />
      </div>

      <div className="row-actions" style={{ marginTop: 18, alignItems: "flex-end" }}>
        <label className="field" style={{ marginBottom: 0, flex: "1 1 220px" }}>
          <span>Campaign date (optional)</span>
          <input className="input" type="date" value={date} onChange={(e) => setDate(e.target.value)} />
          <div className="hint">Replies after this date go to Late replies. Leave empty to use each invite&apos;s posting deadline.</div>
        </label>
        <button className="btn primary" type="submit" disabled={busy || !file}>
          <Icon name="send" size={18} /> {busy ? "Checking the file…" : "Start outreach"}
        </button>
      </div>

      {result && !result.ok && (
        <div className="alert err toast" role="alert">
          <strong>Outreach not started. Nothing was sent to any creator.</strong>{" "}
          {result.errors.length > 1 ? `${result.errors.length} problems found in the file; fix all of them and upload again:` : "Fix this and upload again:"}
          <ul>{result.errors.map((e, i) => <ErrorItem key={i} text={e} />)}</ul>
        </div>
      )}
      {result && result.ok && (
        <div className="alert ok toast" role="status">
          <strong>Outreach started.</strong> {result.invites.length} invitations are being emailed now.{" "}
          <Link href={`/campaigns/${result.campaignId}`} transitionTypes={["screen"]} style={{ color: "var(--green)", fontWeight: 700 }}>
            Open campaign #{result.campaignId} →
          </Link>
        </div>
      )}
    </form>
  );
}
