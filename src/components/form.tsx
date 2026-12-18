import type { ComponentChildren } from 'preact';

// Labelled form controls shared by the New code and Labels screens.

export function Row({ label, children }: { label: string; children: ComponentChildren }) {
  return (
    <label class="compose-row">
      <span class="compose-label">{label}</span>
      {children}
    </label>
  );
}

export type InputProps = {
  label: string;
  value: string;
  onValue: (v: string) => void;
  type?: 'text' | 'url' | 'email' | 'tel' | 'date' | 'datetime-local';
  inputMode?: 'numeric' | 'decimal';
  placeholder?: string;
  multiline?: boolean;
  plain?: boolean; // no autocorrect / autocapitalise (addresses, codes)
};

export function Input({ label, value, onValue, type = 'text', inputMode, placeholder, multiline, plain }: InputProps) {
  const common = {
    value,
    placeholder,
    inputMode,
    spellcheck: plain ? false : undefined,
    autocapitalize: plain ? ('off' as const) : undefined,
    autocomplete: 'off',
    onInput: (ev: Event) => onValue((ev.target as HTMLInputElement).value)
  };
  return (
    <Row label={label}>
      {multiline ? (
        <textarea rows={4} {...common} />
      ) : (
        // Preact types `type` as a union of per-type attribute sets; ours are all text-like.
        <input {...common} type={type as 'text'} />
      )}
    </Row>
  );
}
