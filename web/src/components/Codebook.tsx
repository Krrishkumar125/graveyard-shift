import { CODEBOOK, explainCode } from '../lib/format.js';

/** Decodes the code on the pager, and keeps the full legend one glance away. */
export function Codebook({ code }: { code: string | undefined }) {
  const segments = code ? explainCode(code) : null;
  return (
    <section className="panel codebook" aria-label="Codebook">
      <h2>Codebook</h2>
      {segments ? (
        <ol className="decoded" aria-label="Current code decoded">
          {segments.map((s) => (
            <li key={s.role} className={`seg seg-${s.role}`}>
              <span className="seg-digits">{s.digits}</span>
              <span className="seg-meaning">{s.meaning}</span>
            </li>
          ))}
        </ol>
      ) : (
        <p className="muted">A page reads SEV*KIND*SVC*NNNN*L. Start a shift to get one.</p>
      )}
      <div className="legend">
        {(['severity', 'kind', 'service'] as const).map((group) => (
          <dl key={group}>
            <dt>{group}</dt>
            {CODEBOOK[group].map((row) => (
              <dd key={row.digits}>
                <code>{row.digits}</code> {row.meaning}
              </dd>
            ))}
          </dl>
        ))}
      </div>
    </section>
  );
}
