import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { createApi, type Api } from './api.js';
import { Codebook } from './components/Codebook.js';
import { Controls } from './components/Controls.js';
import { Observability } from './components/Observability.js';
import { Pager } from './components/Pager.js';
import { Storm } from './components/Storm.js';
import { Timeline } from './components/Timeline.js';
import { beepPattern, playPattern, vibratePattern } from './lib/beep.js';
import { clock } from './lib/format.js';
import { useShift } from './lib/useShift.js';
import type { InboxEntry, ShiftSettings, SpendStatus } from './types.js';

export function App({ api: injected, pollMs }: { api?: Api; pollMs?: number }) {
  const api = useMemo(() => injected ?? createApi(), [injected]);
  const [muted, setMuted] = useState(false);
  // The page on the LCD. Null means follow the newest page, like a real pager.
  const [pinned, setPinned] = useState<string | null>(null);
  const [spend, setSpend] = useState<SpendStatus | null>(null);
  const [buzzing, setBuzzing] = useState(false);
  const buzzTimer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  useEffect(
    () => () => {
      clearTimeout(buzzTimer.current);
    },
    [],
  );
  const audio = useRef<AudioContext | null>(null);
  const mutedRef = useRef(muted);
  useEffect(() => {
    mutedRef.current = muted;
  }, [muted]);

  const onNewPages = useCallback((fresh: InboxEntry[]) => {
    const worst = fresh.map((e) => e.page.severity).sort()[0];
    if (worst && audio.current && !mutedRef.current) playPattern(audio.current, beepPattern(worst));
    setPinned(null);
    // A real pager buzzes on your belt. Muted means silent and still.
    if (!worst || mutedRef.current) return;
    const still =
      typeof window.matchMedia === 'function' &&
      window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    if (still) return;
    if (typeof navigator.vibrate === 'function') navigator.vibrate(vibratePattern(worst));
    setBuzzing(true);
    clearTimeout(buzzTimer.current);
    buzzTimer.current = setTimeout(() => {
      setBuzzing(false);
    }, 1200);
  }, []);
  const shift = useShift(api, onNewPages, pollMs);
  const snap = shift.snapshot;
  const inbox = snap?.inbox ?? [];
  const pinnedIndex = pinned === null ? -1 : inbox.findIndex((e) => e.page.pageId === pinned);
  const selected = pinnedIndex >= 0 ? pinnedIndex : Math.max(0, inbox.length - 1);

  useEffect(() => {
    api.spend().then(setSpend, () => {
      setSpend(null);
    });
  }, [api, snap?.id]);

  const start = (settings: ShiftSettings) => {
    // Browsers only allow sound after a click, so the audio context starts here.
    if (!audio.current && typeof AudioContext !== 'undefined') audio.current = new AudioContext();
    void shift.start(settings);
  };

  return (
    <div className="app">
      <header className="masthead">
        <h1>Graveyard Shift</h1>
        <p>An on-call service that explains what broke and pages you like it is 1996.</p>
        {snap && (
          <p className="shift-clock" aria-label="Shift clock">
            {clock(snap.now)} UTC {snap.done ? 'shift over' : 'on shift'}
          </p>
        )}
      </header>
      {shift.error && (
        <p role="alert" className="error">
          {shift.error}
        </p>
      )}
      <main className="grid">
        <div className="col-left">
          <Pager
            pages={inbox}
            incidents={snap?.incidents ?? []}
            selected={selected}
            busy={shift.busy}
            buzzing={buzzing}
            onSelect={(i) => {
              setPinned(inbox[i]?.page.pageId ?? null);
            }}
            onAck={(id) => void shift.acknowledge(id)}
            onResolve={(id) => void shift.resolve(id)}
          />
          <Codebook code={inbox[selected]?.page.code} />
        </div>
        <div className="col-right">
          <Controls
            busy={shift.busy}
            running={!!snap && !snap.done}
            muted={muted}
            onStart={start}
            onFastForward={(m) => void shift.fastForward(m)}
            onToggleMute={() => {
              setMuted((m) => !m);
            }}
          />
          {snap ? (
            <>
              <Storm snapshot={snap} />
              <Timeline snapshot={snap} />
              <Observability snapshot={snap} spend={spend} />
            </>
          ) : (
            <section className="panel intro">
              <h2>How it works</h2>
              <p>
                Pick a scenario and start a shift. Synthetic telemetry streams in, rules open an
                incident, the explainer names a likely cause and cites the exact events behind it,
                and the pager beeps with a numeric code. Acknowledge to stop escalation. Ignore it
                and the page climbs to the next person on call.
              </p>
            </section>
          )}
        </div>
      </main>
      <footer className="foot muted">All services, people and telemetry here are synthetic.</footer>
    </div>
  );
}
