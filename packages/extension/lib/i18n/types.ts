/**
 * The shape of interface text (UX-01). English is the source: every key exists in English, and its
 * placeholders (`{name}`) decide which parameters `t()` needs, so a missing key or parameter fails
 * `tsc`. Other languages may leave keys out; those show in English.
 */

/** Plural categories of `Intl.PluralRules` (CLDR). */
export type PluralCategory = 'zero' | 'one' | 'two' | 'few' | 'many' | 'other';

/**
 * Text that depends on a number: one form per plural category the language uses, chosen with
 * `Intl.PluralRules` from the `count` parameter. `other` is always required.
 */
export type Plural = { [C in PluralCategory]?: string } & { other: string };

export type Message = string | Plural;

/** A language's translation of one area's English texts: any key may be missing, none may be added. */
export type Translation<E extends Record<string, Message>> = { [K in keyof E]?: E[K] extends string ? string : Plural };

/** Placeholder names in a text: `"{n} of {total}"` gives `"n" | "total"`. */
export type Placeholders<S> = S extends `${string}{${infer P}}${infer Rest}` ? P | Placeholders<Rest> : never;

/** Parameters a message takes: its placeholders, plus `count` for plurals. */
export type ParamsOf<M> = M extends string ? Placeholders<M> : M extends Plural ? Placeholders<M[keyof M]> | 'count' : never;

export type ParamValue = string | number;
