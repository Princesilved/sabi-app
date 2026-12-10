// Languages Sabi can speak. "beta" languages work, but the AI is less fluent
// in them than in the core ones, so the app says so honestly.

export type LanguageOption = { value: string; label: string; beta?: boolean };

export const LANGUAGES: LanguageOption[] = [
  { value: "english", label: "English" },
  { value: "pidgin", label: "Nigerian Pidgin" },
  { value: "yoruba", label: "Yorùbá" },
  { value: "igbo", label: "Igbo" },
  { value: "hausa", label: "Hausa" },
  { value: "fulfulde", label: "Fulfulde (Fulani)", beta: true },
  { value: "kanuri", label: "Kanuri", beta: true },
  { value: "tiv", label: "Tiv", beta: true },
  { value: "efik", label: "Efik / Ibibio", beta: true },
  { value: "edo", label: "Edo (Bini)", beta: true },
  { value: "urhobo", label: "Urhobo", beta: true },
  { value: "ijaw", label: "Ijaw (Izon)", beta: true },
  { value: "igala", label: "Igala", beta: true },
  { value: "nupe", label: "Nupe", beta: true },
  { value: "chinese", label: "简体中文 (Chinese, Simplified)" },
  { value: "chinese_traditional", label: "繁體中文 (Chinese, Traditional)" },
];

export function languageLabel(value: string | undefined | null): string {
  return LANGUAGES.find((l) => l.value === value)?.label || "English";
}
