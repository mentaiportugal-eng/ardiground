import { DOCUMENT } from '@angular/common';
import { ChangeDetectionStrategy, Component, effect, inject, Injectable, Pipe, PipeTransform, signal } from '@angular/core';
import { Title } from '@angular/platform-browser';
import { RouterStateSnapshot, TitleStrategy } from '@angular/router';
import { desktopBridge } from './desktop';
import { PT_BR } from './i18n-pt-br';
import { PT_PT } from './i18n-pt-pt';

export type Lang = 'en' | 'pt-BR' | 'pt-PT';
export type Params = Record<string, string | number>;

const STORAGE_KEY = 'ardiground.lang';
export const LANGUAGES: { id: Lang; label: string }[] = [
  { id: 'en', label: 'English' },
  { id: 'pt-BR', label: 'Português (Brasil)' },
  { id: 'pt-PT', label: 'Português (Portugal)' },
];

function isLang(value: unknown): value is Lang {
  return LANGUAGES.some((l) => l.id === value);
}

function fill(text: string, params: Params): string {
  return text.replace(/\{(\w+)\}/g, (match, key: string) => (key in params ? String(params[key]) : match));
}

interface Pattern {
  re: RegExp;
  names: string[];
  text: string;
}

/** Keys such as "{name} could not be built." become patterns that match the filled-in sentence. */
function patternsOf(dictionary: Record<string, string>): Pattern[] {
  return Object.entries(dictionary)
    .filter(([key]) => /\{\w+\}/.test(key))
    .map(([key, text]) => {
      const names: string[] = [];
      const source = key
        .split(/(\{\w+\})/)
        .map((part) => {
          const name = /^\{(\w+)\}$/.exec(part);
          if (name) {
            names.push(name[1]);
            return '(.+?)';
          }
          return part.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
        })
        .join('');
      return { re: new RegExp(`^${source}$`, 's'), names, text };
    });
}

// European Portuguese stores only what differs from Brazilian.
const DICTIONARIES: Record<Exclude<Lang, 'en'>, { words: Record<string, string>; patterns: Pattern[] }> = {
  'pt-BR': { words: PT_BR, patterns: patternsOf(PT_BR) },
  'pt-PT': { words: { ...PT_BR, ...PT_PT }, patterns: patternsOf({ ...PT_BR, ...PT_PT }) },
};

function startingLanguage(): Lang {
  try {
    const saved = localStorage.getItem(STORAGE_KEY);
    if (isLang(saved)) return saved;
  } catch {
    // Storage can be blocked; the browser's language decides instead.
  }
  const browser = typeof navigator !== 'undefined' ? (navigator.language ?? '').toLowerCase() : '';
  if (browser === 'pt-pt' || browser === 'pt-ao' || browser === 'pt-mz') return 'pt-PT';
  return browser.startsWith('pt') ? 'pt-BR' : 'en';
}

/**
 * The interface language. English text is the key, so a string with no Portuguese entry simply
 * stays in English rather than showing a placeholder. Names, models and catalogue values are data
 * and pass through unchanged.
 */
@Injectable({ providedIn: 'root' })
export class I18n {
  readonly lang = signal<Lang>(startingLanguage());
  private readonly document = inject(DOCUMENT);
  private readonly matched = new Map<string, string>();

  constructor() {
    const desktop = desktopBridge();
    effect(() => {
      this.document.documentElement.lang = this.lang();
      // In the desktop app, its menu follows the workspace's language.
      void desktop?.setLanguage?.(this.lang());
    });
  }

  /**
   * Switches language, ignoring anything that isn't one of LANGUAGES. Only a choice someone makes
   * is remembered, so the app stores nothing in the browser until then.
   */
  use(value: unknown): void {
    if (!isLang(value)) return;
    this.lang.set(value);
    try {
      localStorage.setItem(STORAGE_KEY, value);
    } catch {
      // Not remembered, but still applied.
    }
  }

  /** A locale for date and number formatting. */
  locale(): string {
    const lang = this.lang();
    return lang === 'en' ? 'en-US' : lang;
  }

  t(text: string, params?: Params): string {
    const lang = this.lang();
    const out = lang === 'en' ? text : this.translate(text, lang);
    return params ? fill(out, params) : out;
  }

  /**
   * Exact entries first. Then entries such as "{name} could not be built." match sentences that
   * have values inside them; each captured value is itself translated, so "This board" in
   * "This board can't be simulated yet." still becomes Portuguese.
   */
  private translate(text: string, lang: Exclude<Lang, 'en'>): string {
    // Phrases joined to a value, such as "Show properties of " + name, keep their spacing.
    const core = text.trim();
    if (core !== text && core) {
      const start = text.indexOf(core);
      return text.slice(0, start) + this.translate(core, lang) + text.slice(start + core.length);
    }
    const { words, patterns } = DICTIONARIES[lang];
    const exact = words[text];
    if (exact !== undefined) return exact;
    const cacheKey = `${lang}\u0000${text}`;
    const cached = this.matched.get(cacheKey);
    if (cached !== undefined) return cached;
    let out = text;
    for (const pattern of patterns) {
      const m = pattern.re.exec(text);
      if (m) {
        const values: Params = {};
        pattern.names.forEach((name, i) => (values[name] = this.translate(m[i + 1], lang)));
        out = fill(pattern.text, values);
        break;
      }
    }
    if (this.matched.size > 5000) this.matched.clear();
    this.matched.set(cacheKey, out);
    return out;
  }
}

/** Translates English interface text. Anything that isn't a known string is shown unchanged. */
@Pipe({ name: 't', pure: false })
export class TranslatePipe implements PipeTransform {
  private readonly i18n = inject(I18n);

  transform<T>(value: T, params?: Params): T | string {
    return typeof value === 'string' ? this.i18n.t(value, params) : value;
  }
}

/** Dates in the reader's language: `{{ when | localDate: 'MMM d, y' }}`. */
@Pipe({ name: 'localDate', pure: false })
export class LocalDatePipe implements PipeTransform {
  private readonly i18n = inject(I18n);
  private readonly cache = new Map<string, Intl.DateTimeFormat>();

  transform(value: string | number | Date | null | undefined, format = 'MMM d, y'): string {
    if (value === null || value === undefined || value === '') return '';
    const date = value instanceof Date ? value : new Date(value);
    if (Number.isNaN(date.getTime())) return '';
    const locale = this.i18n.locale();
    const key = `${locale}|${format}`;
    let formatter = this.cache.get(key);
    if (!formatter) {
      const time = format.includes('HH');
      const year = format.includes('y');
      const weekday = format.includes('EEEE');
      formatter = new Intl.DateTimeFormat(locale, {
        ...(weekday ? { weekday: 'long' } : {}),
        month: 'short',
        day: 'numeric',
        ...(year ? { year: 'numeric' } : {}),
        ...(time ? { hour: '2-digit', minute: '2-digit', hour12: false } : {}),
      });
      this.cache.set(key, formatter);
    }
    return formatter.format(date);
  }
}

/** Page titles in the chosen language, updated when the language changes. */
@Injectable({ providedIn: 'root' })
export class TranslatedTitle extends TitleStrategy {
  private readonly title = inject(Title);
  private readonly i18n = inject(I18n);
  private current: string | undefined;

  constructor() {
    super();
    effect(() => {
      this.i18n.lang();
      if (this.current) this.apply(this.current);
    });
  }

  override updateTitle(snapshot: RouterStateSnapshot): void {
    this.current = this.buildTitle(snapshot) ?? undefined;
    if (this.current) this.apply(this.current);
  }

  private apply(title: string): void {
    const [page, brand] = title.split(' · ');
    this.title.setTitle(brand ? `${this.i18n.t(page)} · ${brand}` : this.i18n.t(page));
  }
}

/** The language switcher. */
@Component({
  selector: 'app-language-picker',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [TranslatePipe],
  template: `
    <label class="pick">
      <span>{{ 'Language' | t }}</span>
      <select data-testid="language" [value]="i18n.lang()" (change)="choose($any($event.target).value)">
        @for (l of languages; track l.id) {
          <option [value]="l.id" [selected]="l.id === i18n.lang()">{{ l.label }}</option>
        }
      </select>
    </label>
  `,
  styles: `
    .pick { display: inline-flex; align-items: center; gap: 8px; font-size: 12.5px; color: var(--text-2); }
    /* The look comes from the design system's select styles; this one is compact, sized to its text. */
    select { width: auto; min-width: 0; min-height: 30px; padding-top: 4px; padding-bottom: 4px; font-size: 13px; }
  `,
})
export class LanguagePicker {
  protected readonly i18n = inject(I18n);
  protected readonly languages = LANGUAGES;

  protected choose(value: string): void {
    this.i18n.use(value);
  }
}
