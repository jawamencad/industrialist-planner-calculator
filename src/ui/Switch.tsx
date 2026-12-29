/** A choice between a few options, in the style of the calculator's version switch. */
export const Switch = <T extends string>({ label, title, options, value, onChange }: { label: string; title?: string; options: readonly (readonly [T, string])[]; value: T; onChange: (v: T) => void }) => (
  <div className="switch" role="group" aria-label={label} title={title}>
    <span>{label}</span>
    <div>{options.map(([id, text]) => <button key={id} aria-pressed={id === value} onClick={(e) => { if (id !== value) onChange(id); e.currentTarget.blur(); }}>{text}</button>)}</div>
  </div>
);
