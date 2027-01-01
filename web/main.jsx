import React, { useEffect, useState } from "react";
import { createRoot } from "react-dom/client";
import { Provider, useDispatch, useSelector } from "react-redux";
import { configureStore, createSlice } from "@reduxjs/toolkit";
import { HashRouter, Routes, Route, NavLink, Navigate } from "react-router-dom";
import { enqueue, remove, pending } from "./queue";
import "bootstrap/dist/css/bootstrap.min.css";
import "./style.css";

const slice = createSlice({
  name: "dream",
  initialState: {},
  reducers: { load: (s, a) => ({ ...s, ...a.payload }) },
});
const store = configureStore({ reducer: slice.reducer });

function Download({ name, data }) {
  return (
    <a
      download={name + ".json"}
      href={
        "data:application/json;charset=utf-8," +
        encodeURIComponent(JSON.stringify(data, null, 2))
      }
    >
      Export {name}
    </a>
  );
}

function Wave({ bits, label, seat }) {
  const describe = (b) => {
    if (seat === "iris") return b === "1" ? "Light (1)" : "Shade (0)";
    if (seat === "echo") return b === "1" ? "Sound (1)" : "Quiet (0)";
    return b === "1" ? "Release (1)" : "Hold (0)";
  };
  return (
    <div>
      <b>{label}</b>
      <div className="wave" role="list" aria-label={label}>
        {[...bits].map((b, i) => (
          <span
            key={i}
            role="listitem"
            className={b === "1" ? "high" : "low"}
            title={describe(b)}
            aria-label={`Beat ${i + 1}: ${describe(b)}`}
          >
            {b} <small>({describe(b)})</small>
          </span>
        ))}
      </div>
    </div>
  );
}

function AtlasPage({ atlas, api, task, busy, refresh, keeper }) {
  const [rawJson, setRawJson] = useState("");
  const [uploadRes, setUploadRes] = useState(null);
  const [corrections, setCorrections] = useState([]);
  const [cWorld, setCWorld] = useState(atlas.worlds[0]?.id || "A");
  const [cFrom, setCFrom] = useState(1);
  const [cTo, setCTo] = useState(2);
  const [cTiles, setCTiles] = useState("+--+");
  const [cReason, setCReason] = useState("");

  useEffect(() => {
    api("api/atlas/corrections")
      .then(setCorrections)
      .catch(() => {});
  }, []);

  return (
    <>
      <section>
        <h2>Atlas · {atlas.title}</h2>
        {atlas.revision && (
          <p>
            Revision: <code>{atlas.revision}</code>
          </p>
        )}
        <div className="scroll">
          <table>
            <thead>
              <tr>
                {["World", "Place", "Iris", "Echo", "Link", "Tiles"].map(
                  (x) => (
                    <th key={x}>{x}</th>
                  ),
                )}
              </tr>
            </thead>
            <tbody>
              {atlas.worlds.map((w) => (
                <tr key={w.id}>
                  <td>{w.id}</td>
                  <td>{w.place}</td>
                  <td>{w.iris}</td>
                  <td>{w.echo}</td>
                  <td>{w.link}</td>
                  <td>
                    <code>{w.tiles.join(" / ")}</code>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        <p>
          Weights {atlas.weights.join(" · ")} / Signal after beat{" "}
          {atlas.sendAfter}
        </p>
      </section>

      <section>
        <h2>Upload Third Atlas</h2>
        <label>
          Atlas JSON
          <textarea
            rows={5}
            style={{ width: "100%", background: "#293650", color: "#f0f4fb" }}
            value={rawJson}
            onChange={(e) => setRawJson(e.target.value)}
            placeholder='{"title":"...","weights":[1,2],"sendAfter":1,"worlds":[...]}'
          />
        </label>
        <button
          disabled={busy || !rawJson.trim()}
          onClick={() =>
            task(async () => {
              const res = await api("api/atlas/upload", JSON.parse(rawJson));
              setUploadRes(res);
              await refresh();
            })
          }
        >
          Validate &amp; Register Atlas
        </button>
        {uploadRes && (
          <p>
            Registered revision <code>{uploadRes.revision}</code>
          </p>
        )}
      </section>

      <section>
        <h2>Bitemporal Corrections ({corrections.length})</h2>
        {corrections.map((c) => (
          <p key={c.seq}>
            seq {c.seq} · World {c.world} · [{c.fromBeat}, {c.toBeat}) ·{" "}
            <code>{c.tiles.join(" / ")}</code> · {c.reason}
          </p>
        ))}
        {keeper && (
          <div>
            <label>
              World
              <select
                value={cWorld}
                onChange={(e) => setCWorld(e.target.value)}
              >
                {atlas.worlds.map((w) => (
                  <option key={w.id} value={w.id}>
                    {w.id} / {w.place}
                  </option>
                ))}
              </select>
            </label>
            <label>
              From beat (inclusive)
              <input
                type="number"
                min={1}
                value={cFrom}
                onChange={(e) => setCFrom(Number(e.target.value))}
              />
            </label>
            <label>
              To beat (exclusive)
              <input
                type="number"
                min={2}
                value={cTo}
                onChange={(e) => setCTo(Number(e.target.value))}
              />
            </label>
            <label>
              Replacement tiles (comma-separated)
              <input
                value={cTiles}
                onChange={(e) => setCTo && setCTiles(e.target.value)}
              />
            </label>
            <label>
              Reason
              <input
                value={cReason}
                onChange={(e) => setCReason(e.target.value)}
              />
            </label>
            <button
              disabled={busy}
              onClick={() =>
                task(async () => {
                  await api("api/atlas/corrections", {
                    world: cWorld,
                    fromBeat: cFrom,
                    toBeat: cTo,
                    tiles: cTiles.split(",").map((x) => x.trim()),
                    reason: cReason,
                  });
                  setCorrections(await api("api/atlas/corrections"));
                })
              }
            >
              Append Correction
            </button>
          </div>
        )}
      </section>
    </>
  );
}

function LabPage({ atlas, api, path, task, busy }) {
  const [channel, C] = useState("silent"),
    [plan, P] = useState(),
    [selectedRun, setSelectedRun] = useState(null),
    [compareA, setCompareA] = useState(0),
    [compareB, setCompareB] = useState(1);

  return (
    <section>
      <h2>Policy Laboratory</h2>
      <label>
        Channel
        <select
          value={channel}
          onChange={(e) => {
            C(e.target.value);
            P(null);
            setSelectedRun(null);
          }}
        >
          {["silent", "iris", "echo"].map((x) => (
            <option key={x}>{x}</option>
          ))}
        </select>
      </label>
      <button
        disabled={busy}
        onClick={() =>
          task(async () => P(await api(path + "/plan?channel=" + channel)))
        }
      >
        Search policies
      </button>

      {plan && (
        <>
          <p>
            {plan.explored} branches / {plan.count} classes
            {plan.message ? ` · ${plan.message}` : ""}
          </p>
          {plan.leaders.length > 0 && (
            <>
              <h3>Policy × World Matrix (click a score to inspect run)</h3>
              <div className="scroll">
                <table>
                  <thead>
                    <tr>
                      <th>Policy</th>
                      <th>Floor</th>
                      <th>Sum</th>
                      {atlas.worlds
                        .slice()
                        .sort((a, b) => (a.id < b.id ? -1 : 1))
                        .map((w) => (
                          <th key={w.id}>{w.id}</th>
                        ))}
                    </tr>
                  </thead>
                  <tbody>
                    {plan.leaders.map((p, i) => (
                      <tr key={i}>
                        <td>Plan {i + 1}</td>
                        <td>{p.floor}</td>
                        <td>{p.sum}</td>
                        {p.rows.map((r) => (
                          <td key={r.world}>
                            <button
                              type="button"
                              onClick={() =>
                                setSelectedRun({ planIndex: i + 1, ...r })
                              }
                            >
                              {r.total}
                            </button>
                          </td>
                        ))}
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>

              {selectedRun && (
                <section>
                  <h3>
                    Supporting Run · Plan {selectedRun.planIndex} · World{" "}
                    {selectedRun.world}
                  </h3>
                  <p>
                    Eligible score:{" "}
                    {selectedRun.broken ? "Fractured" : selectedRun.total}
                  </p>
                  {selectedRun.log.map((row) => (
                    <p key={row.beat}>
                      Beat {row.beat} · Tile {row.tile} (pos {row.pos}) · +
                      {row.points} = {row.total}
                    </p>
                  ))}
                </section>
              )}

              <h3>Side-by-Side Policy Comparison</h3>
              <div className="columns">
                <label>
                  Left Plan
                  <select
                    value={compareA}
                    onChange={(e) => setCompareA(Number(e.target.value))}
                  >
                    {plan.leaders.map((_, i) => (
                      <option key={i} value={i}>
                        Plan {i + 1}
                      </option>
                    ))}
                  </select>
                </label>
                <label>
                  Right Plan
                  <select
                    value={compareB}
                    onChange={(e) => setCompareB(Number(e.target.value))}
                  >
                    {plan.leaders.map((_, i) => (
                      <option key={i} value={i}>
                        Plan {i + 1}
                      </option>
                    ))}
                  </select>
                </label>
              </div>
              <div className="compare-grid">
                {[compareA, compareB].map((idx, pos) => {
                  const p = plan.leaders[idx];
                  if (!p) return null;
                  return (
                    <article key={pos}>
                      <h4>
                        Plan {idx + 1} · floor {p.floor} · sum {p.sum}
                      </h4>
                      <pre>{p.canonical}</pre>
                    </article>
                  );
                })}
              </div>
              <Download name="policies" data={plan} />
            </>
          )}
        </>
      )}
    </section>
  );
}

function CertificatesPage({ api, path, task, busy }) {
  const [channel, setChannel] = useState("silent");
  const [cert, setCert] = useState(null);
  const [uw, setUw] = useState(null);

  return (
    <section>
      <h2>Certificates &amp; Exact Lottery</h2>
      <label>
        Channel
        <select value={channel} onChange={(e) => setChannel(e.target.value)}>
          {["silent", "iris", "echo"].map((x) => (
            <option key={x}>{x}</option>
          ))}
        </select>
      </label>
      <button
        disabled={busy}
        onClick={() =>
          task(async () =>
            setCert(await api(`${path}/lottery?channel=${channel}`)),
          )
        }
      >
        Compute Exact Lottery
      </button>
      <button
        disabled={busy}
        onClick={() =>
          task(async () =>
            setUw(await api(`${path}/underwater?channel=${channel}`)),
          )
        }
      >
        Compute Underwater Certificate
      </button>

      {[
        { label: "Standard Lottery", data: cert },
        { label: "Underwater Experiment", data: uw },
      ].map(
        ({ label, data }) =>
          data && (
            <article key={label}>
              <h3>{label}</h3>
              <p>
                Value: <strong>{data.value}</strong> ({data.valueNumber}) ·
                Total Tickets: {data.totalTickets} · Safe classes:{" "}
                {data.allSafeCount}
              </p>
              <h4>Support ({data.support.length} policies)</h4>
              {data.support.map((s, i) => (
                <p key={i}>
                  p = {s.probability} ({s.tickets} tickets) · [
                  {s.pay.join(", ")}]
                </p>
              ))}
              <h4>Dual Distribution q</h4>
              {data.dual.map((d) => (
                <p key={d.caseId}>
                  {d.caseId}: q = {d.weight} · expected = {d.expectedScore}{" "}
                  {d.tight ? "(TIGHT)" : ""}
                </p>
              ))}
              <Download
                name={label.toLowerCase().replace(/\s+/g, "-")}
                data={data}
              />
            </article>
          ),
      )}
    </section>
  );
}

function ArchivePage({
  s,
  atlas,
  events,
  notes,
  bulletins,
  keeper,
  id,
  note,
  setNote,
  noteBeat,
  setNoteBeat,
  annotate,
  sync,
  drafts,
  task,
  setAt,
  api,
  path,
}) {
  const [replayStep, setReplayStep] = useState(0);
  const [playing, setPlaying] = useState(false);
  const [interpSeq, setInterpSeq] = useState(0);
  const [interpData, setInterpData] = useState(null);

  const traceLen = s.trace ? s.trace.length : 0;
  useEffect(() => {
    if (!playing || traceLen === 0) return;
    const t = setInterval(() => {
      setReplayStep((prev) => {
        if (prev >= traceLen) {
          setPlaying(false);
          return prev;
        }
        return prev + 1;
      });
    }, 900);
    return () => clearInterval(t);
  }, [playing, traceLen]);

  const worldObj = atlas.worlds.find((w) => w.id === s.world);

  return (
    <>
      <section>
        <h2>Archive &amp; Linked Replay</h2>
        {events.length ? (
          <Download name={id} data={events} />
        ) : (
          <p>No public record available</p>
        )}
        {events.map((e) => (
          <div key={e.version}>
            <button onClick={() => setAt(String(e.version))}>
              v{e.version}
            </button>{" "}
            {e.actor} / {e.command.action} {e.command.bit}
          </div>
        ))}
        {keeper && <p>Projections · {bulletins.length}</p>}
      </section>

      {s.trace && worldObj && (
        <section>
          <h2>Public Replay &amp; Linked Private Histories</h2>
          <button onClick={() => setPlaying((p) => !p)}>
            {playing ? "Pause" : "Play"}
          </button>
          <button
            onClick={() => {
              setPlaying(false);
              setReplayStep((x) => Math.max(0, x - 1));
            }}
          >
            Step Back
          </button>
          <button
            onClick={() => {
              setPlaying(false);
              setReplayStep((x) => Math.min(traceLen, x + 1));
            }}
          >
            Step Forward
          </button>
          <p>
            Showing {replayStep} / {traceLen} beats
          </p>
          <div className="columns">
            <Wave
              bits={worldObj.iris.slice(0, replayStep)}
              label="Iris Cues"
              seat="iris"
            />
            <Wave
              bits={worldObj.echo.slice(0, replayStep)}
              label="Echo Cues"
              seat="echo"
            />
          </div>
          {s.trace.slice(0, replayStep).map((f, i) => (
            <p key={i}>
              Beat {i + 1}: Iris {f.iris}, Echo {f.echo} → Tile{" "}
              {s.result.log[i].tile} (pos {s.result.log[i].pos}) · Score{" "}
              {s.result.log[i].total}
              {s.result.log[i].reason ? ` · ${s.result.log[i].reason}` : ""}
            </p>
          ))}
        </section>
      )}

      {s.phase === "Published" && (
        <>
          <section>
            <h2>Reinterpretation</h2>
            <label>
              Archive Sequence
              <input
                type="number"
                min={0}
                value={interpSeq}
                onChange={(e) => setInterpSeq(Number(e.target.value))}
              />
            </label>
            <button
              onClick={() =>
                task(async () =>
                  setInterpData(
                    await api(`${path}/interpretation?seq=${interpSeq}`),
                  ),
                )
              }
            >
              Load Interpretation
            </button>
            {interpData && (
              <div>
                <p>
                  Seq {interpData.sequence} ·{" "}
                  {interpData.broken
                    ? `Fractured at beat ${interpData.fractureBeat}`
                    : `Eligible ${interpData.eligibleScore}`}
                </p>
                {interpData.log.map((row) => (
                  <p key={row.beat}>
                    Beat {row.beat}: {row.effectiveTile} ({row.sourceInterval})
                    · {row.cumulativeScore}
                  </p>
                ))}
              </div>
            )}
          </section>

          <section>
            <h2>Restoration Notes (OR-Set)</h2>
            <label>
              Resolved Beat
              <input
                type="number"
                min={1}
                max={atlas.weights.length}
                value={noteBeat}
                onChange={(e) => setNoteBeat(Number(e.target.value))}
              />
            </label>
            <label>
              Note
              <input
                value={note}
                maxLength={90}
                onChange={(e) => setNote(e.target.value)}
              />
            </label>
            <button
              disabled={!note.trim()}
              onClick={() => task(() => annotate(note, "add"))}
            >
              Add note
            </button>
            <button onClick={() => task(sync)}>Sync drafts</button>
            {drafts.map((r) => (
              <p key={r.tag}>
                Drafted · Beat {r.payload.version} · {r.payload.text}
              </p>
            ))}
            {notes.visible.map((n) => (
              <p key={n.tag}>
                Beat {n.version} · {n.text} ({n.actor || "reader"}){" "}
                <button
                  onClick={() =>
                    task(() => annotate(n.text, "remove", n.version))
                  }
                >
                  Remove
                </button>
              </p>
            ))}
          </section>
        </>
      )}
    </>
  );
}

function Theatre() {
  const dispatch = useDispatch(),
    { s, atlas, events, notes, bulletins } = useSelector((x) => x);
  const [role, R] = useState("keeper"),
    [password, P] = useState(""),
    [id, I] = useState("arch"),
    [token, T] = useState(""),
    [at, A] = useState(""),
    [error, E] = useState(""),
    [busy, B] = useState(false),
    [world, W] = useState(""),
    [channel, C] = useState("silent"),
    [mode, M] = useState("rehearsal"),
    [note, N] = useState(""),
    [noteBeat, NB] = useState(1),
    [drafts, Q] = useState([]),
    [draftStatus, DS] = useState("");

  const path = "api/dive/" + id;
  const keeper = role === "keeper";

  async function api(url, data) {
    const res = await fetch("/" + url, {
      method: data ? "POST" : "GET",
      headers: {
        Authorization: "Bearer " + token,
        "Content-Type": "application/json",
      },
      body: data && JSON.stringify(data),
    });
    const json = await res.json();
    if (!res.ok) throw Error(json.message || res.status);
    return json;
  }

  async function task(fn) {
    B(true);
    E("");
    try {
      await fn();
    } catch (e) {
      E(e.message);
    } finally {
      B(false);
    }
  }

  async function refresh() {
    const [s, atlas] = await Promise.all([
      api(path + (at === "" ? "" : "?at=" + at)),
      api("api/atlas"),
    ]);
    const events =
      keeper || s.phase === "Published" ? await api(path + "/events") : [];
    const notes =
      s.phase === "Published" ? await api(path + "/notes") : { visible: [] };
    const bulletins = keeper ? await api(path + "/bulletins") : [];
    dispatch(slice.actions.load({ s, atlas, events, notes, bulletins }));
  }

  async function sync() {
    const list = (await pending()).filter(
      (x) => x.role === role && x.id === id,
    );
    for (const row of list) {
      if (row.kind === "choice") {
        await api(path, row.payload);
        DS("resolved");
      } else {
        await api(path + "/notes", row.payload);
      }
      await remove(row.tag);
    }
    Q([]);
    await refresh();
  }

  async function annotate(text, op, targetBeat = noteBeat) {
    const tag = crypto.randomUUID(),
      seen = notes.visible
        .filter((n) => n.text === text && n.version === targetBeat)
        .map((n) => n.tag);
    await enqueue({
      tag,
      id,
      role,
      kind: "note",
      payload: { tag, version: targetBeat, text, op, seen },
    });
    N("");
    Q((await pending()).filter((x) => x.role === role && x.id === id));
    if (navigator.onLine) await sync();
  }

  useEffect(() => {
    if (!token) return;
    task(refresh);
    const timer = setInterval(() => refresh().catch((e) => E(e.message)), 2400);
    const connect = () => task(sync);
    window.addEventListener("online", connect);
    return () => {
      clearInterval(timer);
      window.removeEventListener("online", connect);
    };
  }, [token, at]);

  const command = (action, extra = {}) =>
    task(async () => {
      const key = crypto.randomUUID();
      const payload = {
        action,
        ...extra,
        key,
        ...(action === "choose" ? { beat: s.beat } : { version: s.version }),
      };
      if (!navigator.onLine && action === "choose") {
        await enqueue({ tag: key, id, role, kind: "choice", payload });
        DS("drafted");
        Q((await pending()).filter((x) => x.role === role && x.id === id));
        return;
      }
      try {
        await api(path, payload);
        DS(action === "choose" ? "sealed" : "");
      } catch (err) {
        DS("rejected");
        throw err;
      }
      await refresh();
    });

  const alert = (
    <div role="alert" aria-live="polite">
      {error}
    </div>
  );

  if (!token)
    return (
      <main className="login">
        <b>MEMORY THEATRE / 01</b>
        <h1>Lucid</h1>
        <p>One city · two guides</p>
        <form
          onSubmit={(e) => {
            e.preventDefault();
            task(async () => {
              T((await api("login", { name: role, password })).token);
              P("");
            });
          }}
        >
          <label>
            Seat
            <select value={role} onChange={(e) => R(e.target.value)}>
              {["keeper", "iris", "echo"].map((x) => (
                <option key={x}>{x}</option>
              ))}
            </select>
          </label>
          <label>
            Passphrase
            <input
              type="password"
              value={password}
              onChange={(e) => P(e.target.value)}
              required
            />
          </label>
          <label>
            Dive
            <input required value={id} onChange={(e) => I(e.target.value)} />
          </label>
          <button>Enter theatre</button>
        </form>
        {alert}
      </main>
    );

  if (!s) return <main>Opening…{alert}</main>;

  return (
    <main>
      <header>
        <b>
          LUCID / {id} / {role}
        </b>
        <button
          onClick={() => {
            api("logout", {}).catch(() => {});
            location.reload();
          }}
        >
          Exit
        </button>
      </header>
      <h1>{s.title}</h1>
      <div className="bar">
        <strong>
          {s.phase}{" "}
          {s.version !== undefined
            ? `· v${s.version}`
            : `· Beat ${s.beat || 0}`}
        </strong>
        <span>
          {s.channel} · {s.mode || "rehearsal"}
        </span>
        {(keeper || s.phase === "Published") && (
          <select
            aria-label="Version"
            value={at}
            onChange={(e) => A(e.target.value)}
          >
            <option value="">Live</option>
            {[0, ...events.map((e) => e.version)].map((x) => (
              <option key={x} value={x}>
                Version {x}
              </option>
            ))}
          </select>
        )}
      </div>

      <nav aria-label="Primary">
        <NavLink to="/theatre">Theatre</NavLink>
        <NavLink to="/atlas">Atlas</NavLink>
        <NavLink to="/lab">Policy Lab</NavLink>
        <NavLink to="/certificates">Certificates</NavLink>
        <NavLink to="/archive">Archive</NavLink>
        <button onClick={() => task(refresh)}>Refresh</button>
      </nav>
      {alert}

      <Routes>
        <Route
          path="/theatre"
          element={
            <fieldset disabled={busy || at !== ""}>
              {s.phase === "Asleep" &&
                (keeper ? (
                  <section>
                    <h2>Choose a memory</h2>
                    <label>
                      World
                      <select onChange={(e) => W(e.target.value)}>
                        {atlas.worlds.map((w) => (
                          <option key={w.id} value={w.id}>
                            {w.id} / {w.place}
                          </option>
                        ))}
                      </select>
                    </label>
                    <label>
                      Signal source
                      <select onChange={(e) => C(e.target.value)}>
                        {["silent", "iris", "echo"].map((x) => (
                          <option key={x}>{x}</option>
                        ))}
                      </select>
                    </label>
                    <label>
                      Mode
                      <select value={mode} onChange={(e) => M(e.target.value)}>
                        <option value="rehearsal">Rehearsal</option>
                        <option value="official">Official</option>
                      </select>
                    </label>
                    <button
                      onClick={() =>
                        command("open", {
                          world: world || atlas.worlds[0].id,
                          channel,
                          mode,
                        })
                      }
                    >
                      Open dive
                    </button>
                  </section>
                ) : (
                  <p>Waiting for the keeper</p>
                ))}
              {s.signal && (
                <section>
                  <h2>
                    {s.phase === "Awake"
                      ? "Waiting for publication"
                      : "Beat " + s.beat}
                  </h2>
                  <div className="columns">
                    <Wave
                      bits={s.signal.prefix}
                      label="Private signal"
                      seat={role}
                    />
                    <Wave bits={s.signal.own} label="Your decisions" />
                  </div>
                  <p>
                    Whisper · {s.signal.message}{" "}
                    {s.signal.message === "?"
                      ? "(Link lost — no message received)"
                      : s.signal.message === "_"
                        ? "(No message available)"
                        : `(Partner sent ${s.signal.message})`}
                  </p>
                  {s.prescribed !== undefined && (
                    <p>
                      Official prescribed action:{" "}
                      <strong>{s.prescribed}</strong> (key{" "}
                      <code>{s.signal.key}</code>)
                    </p>
                  )}
                  {draftStatus && (
                    <p role="status">Draft status: {draftStatus}</p>
                  )}
                  {s.phase === "Dreaming" &&
                    (s.submitted ? (
                      <strong>Choice sealed</strong>
                    ) : (
                      [0, 1].map((bit) => (
                        <button
                          key={bit}
                          onClick={() => command("choose", { seat: role, bit })}
                        >
                          Choose {bit} ({bit === 0 ? "Hold" : "Release"})
                        </button>
                      ))
                    ))}
                </section>
              )}
              {s.trace && (
                <section>
                  <h2>
                    World {s.world} · {s.result.total} points
                  </h2>
                  <p>{s.result.broken ? "Fractured" : "Intact"}</p>
                  {s.trace.map((f, i) => (
                    <div key={i}>
                      Beat {i + 1} / Iris {f.iris} / Echo {f.echo} /{" "}
                      {s.result.log[i].tile}
                    </div>
                  ))}
                  {s.phase === "Awake" && keeper && (
                    <button onClick={() => command("publish")}>
                      Publish memory
                    </button>
                  )}
                </section>
              )}
            </fieldset>
          }
        />
        <Route
          path="/atlas"
          element={
            <AtlasPage
              atlas={atlas}
              api={api}
              task={task}
              busy={busy}
              refresh={refresh}
              keeper={keeper}
            />
          }
        />
        <Route
          path="/lab"
          element={<LabPage {...{ atlas, path, api, task, busy }} />}
        />
        <Route
          path="/certificates"
          element={<CertificatesPage {...{ api, path, task, busy }} />}
        />
        <Route
          path="/archive"
          element={
            <ArchivePage
              {...{
                s,
                atlas,
                events,
                notes,
                bulletins,
                keeper,
                id,
                note,
                setNote: N,
                noteBeat,
                setNoteBeat: NB,
                annotate,
                sync,
                drafts,
                task,
                setAt: A,
                api,
                path,
              }}
            />
          }
        />
        <Route path="*" element={<Navigate to="/theatre" replace />} />
      </Routes>
    </main>
  );
}

createRoot(document.getElementById("root")).render(
  <Provider store={store}>
    <HashRouter>
      <Theatre />
    </HashRouter>
  </Provider>,
);
