type Locale = "en" | "ru";
export function wrongLanguage(text:string, locale:Locale) {
  return locale === "ru" ? /[a-z]{3,}/i.test(text) && !/[а-яё]/i.test(text)
    : /[а-яё]{3,}/i.test(text) && !/[a-z]{3,}/i.test(text);
}

export function translated(value: Partial<Record<Locale,string|null>> | null | undefined,locale:Locale) {
  const preferred = value?.[locale]?.trim();
  return preferred && !wrongLanguage(preferred,locale) ? preferred : "";
}
