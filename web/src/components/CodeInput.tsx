import { Field, inputClass } from "./ui";

export const CodeInput = ({
  value,
  onChange,
  className = "",
}: {
  value: string;
  onChange: (value: string) => void;
  className?: string;
}) => (
  <Field label="Code" hint="Six digits from your app, or one of your recovery codes.">
    <input
      required
      autoComplete="one-time-code"
      autoCapitalize="none"
      spellCheck={false}
      maxLength={24}
      className={`${inputClass} font-mono tracking-[0.12em] ${className}`}
      value={value}
      onChange={(e) => onChange(e.target.value)}
    />
  </Field>
);
