"use client";
import "@fontsource/noto-sans-arabic/arabic-400.css";
import "@fontsource/noto-sans-arabic/arabic-600.css";
import { useEffect, useRef, useState } from "react";
import { useAuth } from "@clerk/nextjs";
import { createLiveApi, createMockApi, OpsError } from "@/lib/ops/api";
import { verifyChain } from "@/lib/ops/audit";
import { fixtures } from "@/lib/ops/fixtures";
import { text, type CopyKey } from "@/lib/ops/copy";
import type {
  Decision,
  IngestionEvent,
  Locale,
  OpsApi,
  Snapshot,
} from "@/lib/ops/types";
import styles from "./workspace.module.css";

function Icon({
  kind = "grid",
}: {
  kind?: "grid" | "check" | "arrow" | "shield" | "wave";
}) {
  const paths = {
    grid: "M3 3h7v7H3z M14 3h7v7h-7z M3 14h7v7H3z M14 14h7v7h-7z",
    check: "m5 12 4 4L19 6",
    arrow: "M5 12h14m-5-5 5 5-5 5",
    shield: "M12 3 3 7v5c0 5 9 9 9 9s9-4 9-9V7l-9-4Z M8 12l3 3 5-6",
    wave: "M3 10v4m4-7v10m5-14v18m5-14v10m4-7v4",
  };
  return (
    <svg
      width="20"
      height="20"
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.6"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
    >
      <path d={paths[kind]} />
    </svg>
  );
}
const empty: Snapshot = { events: [], approvals: [], audit_logs: [] };
// Live API Mode is offered only where an Ops database is configured: Vercel
// Preview/development builds, or anywhere NEXT_PUBLIC_OPS_LIVE is "true".
// Production (gysm.io) shows Demo Mock Mode only until the Live roundtrip is
// verified, so a public visitor never hits an unprovisioned database.
const LIVE_ALLOWED =
  process.env.NEXT_PUBLIC_OPS_LIVE === "true" ||
  (!!process.env.NEXT_PUBLIC_VERCEL_ENV && process.env.NEXT_PUBLIC_VERCEL_ENV !== "production");
export default function OpsWorkspace() {
  const { getToken, isLoaded, isSignedIn } = useAuth();
  const [locale, setLocale] = useState<Locale>("en");
  const [mock] = useState(createMockApi);
  const [api, setApi] = useState<OpsApi>(mock);
  const [live, setLive] = useState(false);
  const [base, setBase] = useState("/api/ops");
  const [state, setState] = useState<Snapshot>(empty);
  const [busy, setBusy] = useState(true);
  const [notice, setNotice] = useState<CopyKey | null>(null);
  const [portal, setPortal] = useState(false);
  const [selected, setSelected] = useState<string | null>(null);
  const [reasons, setReasons] = useState<Record<string, string>>({});
  const [chain, setChain] = useState<boolean | null>(null);
  const initialized = useRef(false);
  const t = (key: CopyKey) => text(locale, key);
  const aed = (fils: number) =>
    new Intl.NumberFormat(locale === "ar" ? "ar-AE" : "en-AE", {
      style: "currency",
      currency: "AED",
    }).format(fils / 100);
  useEffect(() => {
    const html = document.documentElement;
    const oldDir = html.dir,
      oldLang = html.lang;
    html.dir = locale === "ar" ? "rtl" : "ltr";
    html.lang = locale;
    return () => {
      html.dir = oldDir;
      html.lang = oldLang;
    };
  }, [locale]);
  useEffect(() => {
    if (initialized.current) return;
    initialized.current = true;
    mock
      .ingest(fixtures[0])
      .then(setState)
      .catch(() => setNotice("error"))
      .finally(() => setBusy(false));
  }, [mock]);
  async function run(work: () => Promise<Snapshot>) {
    setBusy(true);
    setNotice(null);
    try {
      setState(await work());
      setChain(null);
      setNotice("success");
    } catch (error) {
      setNotice(
        error instanceof OpsError && error.status === 409
          ? "conflict"
          : "error",
      );
    } finally {
      setBusy(false);
    }
  }
  async function changeMode() {
    setBusy(true);
    setNotice(null);
    try {
      const next = live ? mock : createLiveApi(base, () => isLoaded && isSignedIn ? getToken() : Promise.resolve(null));
      const data = await next.list();
      setApi(next);
      setLive(!live);
      setState(data);
      setSelected(null);
      setChain(null);
    } catch {
      setNotice("error");
    } finally {
      setBusy(false);
    }
  }
  const active = state.events.find((e) => e.id === selected) || state.events[0];
  const pending = state.approvals.filter((a) => a.status === "pending");
  const history = state.approvals.filter((a) => a.status !== "pending");
  function badges(event: IngestionEvent) {
    return (
      <div className={styles.badges}>
        <span className={event.tax.trn_valid ? styles.green : styles.rose}>
          {t(event.tax.trn_valid ? "trn" : "trnBad")}
        </span>
        {event.tax.above_threshold && (
          <span className={styles.amber}>{t("threshold")}</span>
        )}
        {event.tax.warnings.map((w) => (
          <span
            className={
              w === "invalid_trn" || w === "non_deductible"
                ? styles.rose
                : styles.amber
            }
            key={w}
          >
            {t(w)}
          </span>
        ))}
      </div>
    );
  }
  async function decide(id: string, decision: Decision["decision"]) {
    await run(() => api.decide(id, { decision, reason: reasons[id] }));
  }
  return (
    <main
      className={styles.shell}
      dir={locale === "ar" ? "rtl" : "ltr"}
      lang={locale}
    >
      <header className={styles.topbar}>
        <div className={styles.brand}>
          <span className={styles.logo}>
            <Icon />
          </span>
          <strong>{t("brand")}</strong>
          <span className={styles.version}>V1</span>
        </div>
        <div className={styles.headerRight}>
          <span className={styles.liveDot}>{t(live ? "live" : "demo")}</span>
          <div className={styles.languages} aria-label="Language / اللغة">
            <button
              aria-pressed={locale === "en"}
              onClick={() => setLocale("en")}
            >
              EN
            </button>
            <button
              aria-pressed={locale === "ar"}
              onClick={() => setLocale("ar")}
            >
              العربية
            </button>
          </div>
        </div>
      </header>
      <div className={styles.content}>
        <section className={styles.heading}>
          <div>
            <p className={styles.eyebrow}>{t("championship")}</p>
            <h1>
              {t("workspace")}
              <span className={styles.spark}>
                <Icon kind="shield" />
              </span>
            </h1>
            <p className={styles.muted}>{t("subtitle")}</p>
          </div>
          <span className={styles.engine}>
            <Icon kind="shield" />
            {t("engine")}
          </span>
        </section>
        <div className={styles.modebar}>
          {LIVE_ALLOWED && (<>
          <label>
            {t("base")}
            <input
              value={base}
              onChange={(e) => setBase(e.target.value)}
              disabled={busy || live}
              dir="ltr"
            />
          </label>
          <button
            className={styles.secondary}
            disabled={busy}
            onClick={changeMode}
          >
            {t(live ? "demo" : "live")}
          </button>
          </>)}
          <button
            className={styles.textButton}
            disabled={busy}
            onClick={() => run(() => api.list())}
          >
            {t("refresh")}
          </button>
          <small>{t(live ? "liveNote" : "session")}</small>
        </div>
        <div className={styles.stats}>
          {(
            [
              [
                "amount",
                aed(state.events.reduce((sum, e) => sum + e.tax.total_fils, 0)),
              ],
              ["queue", pending.length.toString().padStart(2, "0")],
              ["decisions", history.length.toString().padStart(2, "0")],
              ["events", state.audit_logs.length.toString().padStart(2, "0")],
            ] as [CopyKey, string][]
          ).map(([label, value]) => (
            <div key={label}>
              <span>{t(label)}</span>
              <strong className={label === "queue" ? styles.amberText : ""}>
                {value}
              </strong>
            </div>
          ))}
        </div>
        <div role="status" aria-live="polite" className={styles.notice}>
          {busy ? t("busy") : notice ? t(notice) : "\u00a0"}
        </div>
        <div className={styles.workflow}>
          <section className={styles.panel} aria-labelledby="ingestion-title">
            <div className={styles.panelHead}>
              <div>
                <p className={styles.step}>{t("inputStep")}</p>
                <h2 id="ingestion-title">{t("ingestion")}</h2>
                <p>{t("replayHint")}</p>
              </div>
              <Icon kind="wave" />
            </div>
            <div className={styles.replays}>
              {fixtures.map((invoice, index) => (
                <button
                  className={styles.replay}
                  disabled={busy}
                  key={invoice.fixture_id}
                  onClick={() =>
                    run(async () => {
                      const data = await api.ingest(invoice);
                      setSelected(data.events[0]?.id);
                      return data;
                    })
                  }
                >
                  <span className={styles.source}>
                    {t(invoice.source)}
                    <span>0{index + 1}</span>
                  </span>
                  <strong>
                    {aed(invoice.net_fils)}
                    <small>{t("net")}</small>
                  </strong>
                  <span>{invoice.description[locale]}</span>
                  <span className={styles.replayAction}>
                    {t("replay")}
                    <Icon kind="arrow" />
                  </span>
                </button>
              ))}
            </div>
            {active && (
              <div className={styles.transcript}>
                <div className={styles.source}>
                  {t(active.invoice.source)}
                  <bdi>{active.invoice.fixture_id}</bdi>
                </div>
                <p>{active.invoice.transcript[locale]}</p>
              </div>
            )}
          </section>
          <section className={styles.panel} aria-labelledby="queue-title">
            <div className={styles.panelHead}>
              <div>
                <p className={styles.step}>{t("humanStep")}</p>
                <h2 id="queue-title">
                  {t("queue")}{" "}
                  <span className={styles.count}>{pending.length}</span>
                </h2>
                <p>{t("queueHint")}</p>
              </div>
              <Icon kind="shield" />
            </div>
            <div className={styles.queue}>
              {pending.length === 0 && (
                <div className={styles.empty}>
                  <Icon kind="check" />
                  <p>{t("empty")}</p>
                </div>
              )}
              {pending.map((request) => {
                const event = state.events.find(
                  (e) => e.id === request.ingestion_event_id,
                )!;
                return (
                  <article className={styles.approval} key={request.id}>
                    <div className={styles.approvalTop}>
                      <div>
                        <h3>{event.invoice.supplier[locale]}</h3>
                        <small>
                          <bdi>
                            {event.invoice.fixture_id} · {event.id.slice(0, 8)}
                          </bdi>
                        </small>
                      </div>
                      <strong>{aed(event.tax.total_fils)}</strong>
                    </div>
                    {badges(event)}
                    <div className={styles.calculation}>
                      <span>
                        {t("net")}
                        <b>{aed(event.invoice.net_fils)}</b>
                      </span>
                      <span>
                        {t("vat")}
                        <b>{aed(event.tax.vat_fils)}</b>
                      </span>
                      <span>
                        {t("deductible")}
                        <b>
                          {event.tax.deductiblePercent}% ·{" "}
                          {aed(event.tax.deductible_fils)}
                        </b>
                      </span>
                    </div>
                    <label className={styles.reasonLabel}>
                      {t("reason")}
                      <input
                        maxLength={500}
                        value={reasons[request.id] || ""}
                        onChange={(e) =>
                          setReasons({
                            ...reasons,
                            [request.id]: e.target.value,
                          })
                        }
                      />
                    </label>
                    <div className={styles.actions}>
                      <button
                        disabled={busy}
                        className={styles.primary}
                        onClick={() => decide(request.id, "approved")}
                      >
                        <Icon kind="check" />
                        {t("approve")}
                      </button>
                      <button
                        disabled={busy}
                        className={styles.reject}
                        onClick={() => decide(request.id, "rejected")}
                      >
                        {t("reject")}
                      </button>
                    </div>
                  </article>
                );
              })}
            </div>
          </section>
        </div>
        <section className={styles.panel} aria-labelledby="ledger-title">
          <div className={styles.panelHead}>
            <div>
              <p className={styles.step}>{t("reconcileStep")}</p>
              <h2 id="ledger-title">{t("ledger")}</h2>
              <p>{t("ledgerHint")}</p>
            </div>
            <button
              disabled={!active}
              className={styles.secondary}
              aria-expanded={portal}
              onClick={() => setPortal(!portal)}
            >
              {t(portal ? "close" : "portalToggle")}
            </button>
          </div>
          <div className={styles.tableWrap}>
            <table>
              <thead>
                <tr>
                  {(
                    [
                      "supplier",
                      "net",
                      "vat",
                      "total",
                      "compliance",
                      "status",
                    ] as CopyKey[]
                  ).map((k) => (
                    <th key={k}>{t(k)}</th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {state.events.map((event) => (
                  <tr key={event.id}>
                    <td>
                      <button
                        className={styles.supplierButton}
                        onClick={() => setSelected(event.id)}
                        aria-pressed={active?.id === event.id}
                      >
                        {event.invoice.supplier[locale]}
                      </button>
                      <small>
                        <bdi>
                          {event.invoice.fixture_id} · {event.id.slice(0, 8)}
                        </bdi>
                      </small>
                    </td>
                    <td className={styles.numeric}>
                      {aed(event.invoice.net_fils)}
                    </td>
                    <td className={styles.numeric}>
                      {aed(event.tax.vat_fils)}
                    </td>
                    <td className={styles.numeric}>
                      <strong>{aed(event.tax.total_fils)}</strong>
                    </td>
                    <td>
                      <span
                        className={
                          event.tax.trn_valid ? styles.green : styles.rose
                        }
                      >
                        {t(event.tax.trn_valid ? "trn" : "trnBad")}
                      </span>
                      <small>
                        {t("ct")} · {event.tax.deductiblePercent}%
                      </small>
                      <small>
                        {t("deductible")}: {aed(event.tax.deductible_fils)}
                      </small>
                    </td>
                    <td>
                      <span
                        className={
                          event.status === "pending"
                            ? styles.amber
                            : event.status === "rejected"
                              ? styles.rose
                              : styles.green
                        }
                      >
                        {t(
                          live && event.status === "approved"
                            ? "approvedLive"
                            : event.status,
                        )}
                      </span>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <p className={styles.footnote}>{t("formatOnly")}</p>
          {portal && active && (
            <section className={styles.portal} aria-label={t("portal")}>
              <div>
                <span className={styles.green}>{t("preview")}</span>
                <h3>{t("portal")}</h3>
                <p>{t("portalNote")}</p>
              </div>
              <div>
                <h3>{active.invoice.supplier[locale]}</h3>
                <p>
                  <bdi>{active.invoice.trn}</bdi> · {aed(active.tax.total_fils)}
                </p>
                <p>
                  {t(
                    active.tax.warnings.some((w) =>
                      ["invalid_trn", "missing_vat", "vat_mismatch"].includes(
                        w,
                      ),
                    )
                      ? "portalRequest"
                      : "portalOK",
                  )}
                </p>
                {badges(active)}
              </div>
            </section>
          )}
        </section>
        {history.length > 0 && (
          <section className={styles.history}>
            <h2>{t("history")}</h2>
            {history.map((request) => {
              const event = state.events.find(
                (e) => e.id === request.ingestion_event_id,
              )!;
              return (
                <div key={request.id}>
                  <span>
                    {event.invoice.supplier[locale]}{" "}
                    <bdi>· {event.id.slice(0, 8)}</bdi>
                  </span>
                  <span
                    className={
                      request.status === "approved" ? styles.green : styles.rose
                    }
                  >
                    {t(
                      live && request.status === "approved"
                        ? "approvedLive"
                        : request.status,
                    )}
                  </span>
                  {request.reason && <span>{request.reason}</span>}
                  {!live && (
                    <button
                      className={styles.textButton}
                      disabled={busy}
                      onClick={() =>
                        decide(
                          request.id,
                          request.status as Decision["decision"],
                        )
                      }
                    >
                      {t("duplicate")}
                    </button>
                  )}
                </div>
              );
            })}
          </section>
        )}
        <section className={styles.panel} aria-labelledby="audit-title">
          <div className={styles.panelHead}>
            <div>
              <p className={styles.step}>{t("trustStep")}</p>
              <h2 id="audit-title">{t("audit")}</h2>
              <p>{t("auditNote")}</p>
            </div>
            <button
              className={styles.secondary}
              disabled={busy}
              onClick={async () => {
                try {
                  setChain(await verifyChain(state.audit_logs));
                } catch {
                  setChain(false);
                }
              }}
            >
              {t("verify")}
            </button>
          </div>
          {chain !== null && (
            <p role="status" className={styles.chainResult}>
              {t(chain ? "chainOK" : "chainBad")}
            </p>
          )}
          <div className={styles.tableWrap}>
            <table className={styles.auditTable}>
              <thead>
                <tr>
                  {(
                    [
                      "action",
                      "actor",
                      "target",
                      "payloadHash",
                      "prevHash",
                      "entryHash",
                    ] as CopyKey[]
                  ).map((k) => (
                    <th key={k}>
                      {t(k)}
                      <small dir="ltr">
                        {
                          {
                            action: "action",
                            actor: "actor",
                            target: "target_ref",
                            payloadHash: "payload_hash",
                            prevHash: "prev_hash",
                            entryHash: "entry_hash",
                          }[k]
                        }
                      </small>
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {state.audit_logs.map((entry) => (
                  <tr key={entry.id}>
                    <td>{t(entry.action as CopyKey)}</td>
                    <td>{t(entry.actor as CopyKey)}</td>
                    {[
                      entry.target_ref,
                      entry.payload_hash,
                      entry.prev_hash,
                      entry.entry_hash,
                    ].map((hash, i) => (
                      <td key={i}>
                        <code dir="ltr" title={hash}>
                          {hash}
                        </code>
                      </td>
                    ))}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </section>
        <footer className={styles.footer}>
          <span>{t("brand")} / V1</span>
          <p>{t("policy")}</p>
        </footer>
      </div>
    </main>
  );
}
